#!/usr/bin/env node
/**
 * Weak-link acceptance A6 (remedy R6, step K7): the same rule, sentence versus structured program,
 * executed by the LLM on the same 64 audit cases. See protocol.v1.json.
 *   node _research/rule_format_v1/run.mjs plan
 *   node _research/rule_format_v1/run.mjs run NEW_OUT APPROVAL_JSON
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const hswm = resolve(here, "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const protocolPath = join(here, "protocol.v1.json")
const pre = JSON.parse(readFileSync(protocolPath, "utf8"))
const sha = data => createHash("sha256").update(data).digest("hex")
const need = (ok, message) => { if (!ok) throw new Error(message) }
const domain = await import(pathToFileURL(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts")).href)
const { followupProtocol } = await import(pathToFileURL(join(likeness, "dist/continuous-learning-v2.js")).href)
const { actorEvent, assessBits } = await import(pathToFileURL(join(likeness, "dist/continuous-learning.js")).href)
const { renderAssistedTask } = await import(pathToFileURL(join(likeness, "dist/continuous-learning-induction.js")).href)
const template = JSON.parse(readFileSync(join(likeness, ".local/continuous-learning-2026-10-15/assisted-experiment/seed-17/wire/call-000.request.json"))).payload
const FORMATS = ["SENTENCE", "PROGRAM"]

function plan() {
  const protocol = followupProtocol()
  need(sha(JSON.stringify(protocol, null, 2) + "\n") === "cf9d2335920828c5f669c7148f3919bb8d2b9543d230f6cae722f3cd2ed4c408", "NOT_READY: continual protocol changed")
  const parsed = FORMATS.map(f => domain.parseStoredRule(pre.rule[f]))
  need(parsed.every(p => p._tag === "Right"), "NOT_READY: a rule format does not parse")
  const same = domain.sameBooleanFunction(parsed[0].right, parsed[1].right)
  need(same._tag === "Right" && same.right === true, "NOT_READY: the two formats are not the same Boolean function")
  const cases = protocol.cases.filter(c => c.split === "audit")
  need(cases.length === 64, "NOT_READY: expected 64 audit cases")
  const ruleValue = cases.map(c => domain.evaluateBooleanRule(parsed[0].right, c.input).right)
  const chunks = []
  for (let i = 0; i < cases.length; i += 8) chunks.push(cases.slice(i, i + 8))
  const message = (format, chunk) => {
    const payload = structuredClone(template)
    payload.frame.event = actorEvent(chunk)
    payload.frame.relation.semantic.semanticText = pre.rule[format]
    const view = renderAssistedTask(payload)
    need(!view.learning && view.count === chunk.length && view.message.includes(JSON.stringify(pre.rule[format]).slice(1, 30)), "NOT_READY: prompt view does not carry the rule")
    return view.message
  }
  const calls = pre.seeds.length * FORMATS.length * chunks.length
  need(calls <= pre.provider_call_cap_total, "planned calls exceed the registered cap")
  return { protocolSha256: sha(readFileSync(protocolPath)), cases, chunks, ruleValue, message, calls }
}

async function run(out, approvalPath) {
  const p = plan()
  const approval = JSON.parse(readFileSync(approvalPath, "utf8"))
  need(approval.purpose.startsWith(pre.approval_purpose) && approval.endpoint === pre.endpoint && approval.model === pre.model &&
       approval.perExperimentCaps?.A6 >= p.calls && Date.parse(approval.expiresAt) > Date.now(), "NOT_READY: approval missing, expired or out of scope")
  need(!existsSync(out), "output directory must be new")
  mkdirSync(join(out, "wire"), { recursive: true, mode: 0o700 })
  const results = []
  let n = 0
  for (const [si, seed] of pre.seeds.entries()) {
    for (const format of si % 2 ? [...FORMATS].reverse() : FORMATS) {
      const bits = []
      for (const chunk of p.chunks) {
        need(n < pre.provider_call_cap_total && Date.parse(approval.expiresAt) > Date.now(), "cap or approval exhausted")
        const request = { model: pre.model, temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, seed, max_tokens: 256, chat_template_kwargs: { enable_thinking: false },
          structured_outputs: { json: { type: "object", additionalProperties: false, required: ["prediction", "uncertainty"],
            properties: { prediction: { type: "string", pattern: `^[01]{${chunk.length}}$` }, uncertainty: { type: "string" } } } },
          messages: [{ role: "user", content: p.message(format, chunk) }] }
        const id = `call-${String(n++).padStart(3, "0")}`
        let prediction = null, failure = null, raw = null
        try {
          const r = await fetch(pre.endpoint + "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal: AbortSignal.timeout(30000) })
          raw = await r.json()
          need(r.ok && raw.model === pre.model, `HTTP ${r.status}`)
          const value = JSON.parse(raw.choices[0].message.content).prediction
          prediction = new RegExp(`^[01]{${chunk.length}}$`).test(value) ? value : null
        } catch (e) { failure = String(e) }
        writeFileSync(join(out, "wire", `${id}.json`), JSON.stringify({ seed, format, uids: chunk.map(c => c.uid), request, response: raw, failure }, null, 2) + "\n", { mode: 0o600 })
        console.log(JSON.stringify({ seed, format, call: id, ok: prediction !== null }))
        bits.push(prediction ?? null)
      }
      const rows = p.cases.map((c, i) => { const chunk = bits[Math.floor(i / 8)]; return chunk === null ? null : chunk[i % 8] === "1" })
      const correct = rows.filter((v, i) => v !== null && v === p.cases[i].expected).length
      const fidelity = rows.filter((v, i) => v !== null && v === p.ruleValue[i]).length
      results.push({ seed, format, correct, fidelity, invalidChunks: bits.filter(b => b === null).length, denominator: 64, predictions: rows })
    }
  }
  const delta = seed => results.find(r => r.seed === seed && r.format === "PROGRAM").correct - results.find(r => r.seed === seed && r.format === "SENTENCE").correct
  const summary = { schema: "hswm-rule-format-result/v1", preregistrationSha256: p.protocolSha256, providerCalls: n,
    ruleValueCorrect: p.ruleValue.filter((v, i) => v === p.cases[i].expected).length,
    seeds: pre.seeds.map(seed => ({ seed, programMinusSentence: delta(seed), ...Object.fromEntries(results.filter(r => r.seed === seed).map(r => [r.format, { correct: r.correct, fidelity: r.fidelity, invalidChunks: r.invalidChunks }])) })),
    acceptance: { A6: pre.seeds.every(s => delta(s) >= pre.criterion.minimum_program_minus_sentence) ? "PASSED" : "FAILED" }, results }
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 })
  console.log(JSON.stringify({ ...summary, results: undefined }, null, 2))
}

const [action, out, approval] = process.argv.slice(2)
if (action === "plan") { const p = plan(); console.log(JSON.stringify({ protocolSha256: p.protocolSha256, calls: p.calls, ruleValueCorrect: p.ruleValue.filter((v, i) => v === p.cases[i].expected).length })) }
else if (action === "run" && out && approval) await run(resolve(out), resolve(approval))
else { console.error("usage: plan | run NEW_OUT APPROVAL_JSON"); process.exitCode = 2 }

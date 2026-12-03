#!/usr/bin/env node
/**
 * Acceptance A9 (remedy R9), offline: the split criterion applied to the recorded A1 run.
 *   cumulative  = audit(final) - audit(before learning)
 *   round r     = audit(effective after r) - audit(control-r)   (control-2 inherits round 1)
 * A9 passes when the A8 preregistration names both contrasts and, on the recorded A1 rules executed
 * deterministically, cumulative = +2/64 and the round-2 effect = 0 in both seeds. No model call.
 *   node _research/controller_composition_v1/a9.mjs > _research/controller_composition_v1/a9.result.v1.json
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url)), hswm = resolve(here, "../.."), likeness = resolve(hswm, "../HSWM_LIKENESS")
const sha = d => createHash("sha256").update(d).digest("hex")
const domain = await import(pathToFileURL(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts")).href)
const { followupProtocol } = await import(pathToFileURL(join(likeness, "dist/continuous-learning-v2.js")).href)
const audit = followupProtocol().cases.filter(c => c.split === "audit")
const score = text => audit.filter(c => domain.evaluateBooleanRule(domain.parseStoredRule(text, c.task).right, c.input).right === c.expected).length
const a1Path = join(hswm, "_research/deterministic_continual_v1/result.v1.json"), a8Path = join(here, "protocol.v1.json")
const a1 = JSON.parse(readFileSync(a1Path)), a8 = JSON.parse(readFileSync(a8Path))
const seeds = a1.seeds.map(s => {
  const [r1, r2] = s.rounds
  const initial = r1.parentRule, after1 = r2.parentRule, final = s.rules.GATED
  return { seed: s.seed, audit: { initial: score(initial), afterRound1: score(after1), final: score(final), control1: score(initial), control2: score(s.rules.CONTROL) },
    cumulative: score(final) - score(initial), round1: score(after1) - score(initial), round2: score(final) - score(s.rules.CONTROL) }
})
const named = Boolean(a8.contrasts?.cumulative && a8.contrasts?.round)
const pass = named && seeds.every(s => s.cumulative === 2 && s.round2 === 0)
console.log(JSON.stringify({ schema: "hswm-split-criterion-a9/v1", modelCalls: 0,
  inputs: { a1ResultSha256: sha(readFileSync(a1Path)), a8PreregistrationSha256: sha(readFileSync(a8Path)) },
  a8NamesBothContrasts: named, seeds, acceptance: { A9: pass ? "PASSED" : "FAILED" } }, null, 2))

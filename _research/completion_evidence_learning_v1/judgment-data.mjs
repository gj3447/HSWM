/** Hydrated upstream bytes are read only after exact hash/size verification. */
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { sha256, canonical } from "./domain.mts"
import { relations, validateDataset } from "./judgment-domain.mts"

export const loadJudgmentPool = async directory => {
  const lock = JSON.parse(await readFile(new URL("./judgment-sources.v1.json", import.meta.url), "utf8")), contents = {}
  for (const pin of lock.files) {
    const bytes = await readFile(join(directory, pin.path))
    if (bytes.length !== pin.bytes || sha256(bytes) !== pin.sha256) throw new Error(`NOT_HYDRATED_OR_CHANGED: ${pin.path}`)
    contents[pin.path] = bytes.toString("utf8").trim().split("\n").map(line => JSON.parse(line))
  }
  const corpus = new Map(contents["corpus.jsonl"].map(d => [d.doc_id, d]))
  const claims = [...contents["claims_train.jsonl"], ...contents["claims_dev.jsonl"]]
  if (new Set(claims.map(c => c.id)).size !== claims.length) throw new Error("Duplicate upstream claims")
  // Partition whole bipartite connected components before selecting any pair.
  const parent = new Map()
  const find = x => { if (!parent.has(x)) parent.set(x, x); let y = x; while (parent.get(y) !== y) y = parent.get(y); return y }
  const union = (a, b) => { const x = find(a), y = find(b); if (x !== y) parent.set(x < y ? y : x, x < y ? x : y) }
  for (const c of claims) for (const id of new Set([...c.cited_doc_ids, ...Object.keys(c.evidence).map(Number)])) union(`c:${c.id}`, `d:${id}`)
  const groups = new Map()
  for (const id of parent.keys()) { const root = find(id); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(id) }
  const names = new Map([...groups].map(([root, ids]) => [root, sha256(ids.sort().join("|"))]))
  const candidates = []
  for (const c of claims) {
    // Only abstracts actually cited/annotated for this claim: arbitrary absent corpus entries are NOT negative labels.
    for (const documentId of new Set([...c.cited_doc_ids, ...Object.keys(c.evidence).map(Number)])) {
      const d = corpus.get(documentId), annotation = c.evidence[String(documentId)] ?? []
      if (!d || typeof c.claim !== "string" || !Array.isArray(d.abstract)) throw new Error("Malformed upstream data")
      const labels = new Set(annotation.map(a => a.label))
      if (labels.size > 1 || [...labels].some(x => !["SUPPORT", "CONTRADICT"].includes(x))) throw new Error("Conflicting/unknown upstream labels")
      const relation = labels.has("SUPPORT") ? "SUPPORTED" : labels.has("CONTRADICT") ? "REFUTED" : "INSUFFICIENT"
      const group = names.get(find(`c:${c.id}`)), bucket = parseInt(sha256(`hswm-scifact-split-v1:${group}`).slice(0, 8), 16) % 10
      const split = bucket < 6 ? "train" : bucket < 8 ? "dev" : "test"
      const item = { id: `scifact-${c.id}-${documentId}`, claimId: c.id, documentId, group, split, question: c.claim,
        title: d.title, sentences: d.abstract, task: "VERIFY_CLAIM", expected: { relation, decision: "ANSWER" },
        rationales: annotation.map(a => a.sentences), labelSource: "SCIFACT_EXPERT_ANNOTATION;NOINFO_ONLY_FOR_CITED_ABSTRACT_WITHOUT_ANNOTATED_EVIDENCE" }
      // Predeclared model-context and reference bounds; record the eligible denominator.
      if (JSON.stringify(d.abstract).length > 6000 || d.abstract.length > 30 || annotation.some(a => a.sentences.length > 5)) continue
      validateDataset([item]); candidates.push(item)
    }
  }
  candidates.sort((a, b) => sha256(`hswm-scifact-order-v1:${a.id}`).localeCompare(sha256(`hswm-scifact-order-v1:${b.id}`)))
  return { lock, candidates }
}

export const loadJudgmentData = async directory => {
  const { lock, candidates } = await loadJudgmentPool(directory)
  const selected = [], usedGroups = new Set()
  // One pair per whole connected group also prevents correlated variants inflating N.
  for (const [split, quota] of [["train", 20], ["dev", 10], ["test", 10]]) for (const relation of ["REFUTED", "INSUFFICIENT", "SUPPORTED"]) {
    const take = []
    for (const c of candidates) {
      if (c.split !== split || c.expected.relation !== relation || usedGroups.has(c.group)) continue
      take.push(c); usedGroups.add(c.group)
      if (take.length === quota) break
    }
    if (take.length !== quota) throw new Error(`Insufficient independent groups: ${split}/${relation}: ${take.length}/${quota}`)
    selected.push(...take)
  }
  validateDataset(selected)
  const dev = relations.flatMap(relation => selected.filter(c => c.split === "dev" && c.expected.relation === relation).slice(0, 4))
  return { contract: "hswm-scifact-local-subset/v1", sourceLockSha256: sha256(canonical(lock)),
    eligiblePairs: candidates.length, eligibleGroups: new Set(candidates.map(c => c.group)).size,
    selection: "60 train / 30 dev / 30 test; 40 per relation; one pair per connected claim/document group; full source sentences; predeclared <=6000 abstract JSON chars, <=30 sentences, <=5 rationale sentences",
    cases: selected, pilotIds: [...dev, ...selected.filter(c => c.split === "test")].map(c => c.id) }
}

/** Freeze a new source-group holdout, excluding every group in the previous 120-pair dataset. */
export const loadFreshJudgments = async directory => {
  const previous = await loadJudgmentData(directory), { candidates } = await loadJudgmentPool(directory)
  const excluded = new Set(previous.cases.map(c => c.group)), selected = [], used = new Set(excluded)
  const textKey = c => sha256(c.sentences.join("\n").replace(/\s+/g, " ").trim())
  const claimKey = c => c.question.toLowerCase().replace(/\s+/g, " ").trim()
  const sourceTexts = new Set(previous.cases.map(textKey)), claimTexts = new Set(previous.cases.map(claimKey))
  const ranked = [...candidates].sort((a, b) => sha256(`hswm-sufficiency-holdout-v1:${a.id}`).localeCompare(sha256(`hswm-sufficiency-holdout-v1:${b.id}`)))
  for (const relation of ["REFUTED", "INSUFFICIENT", "SUPPORTED"]) {
    let count = 0
    for (const c of ranked) {
      if (c.split !== "test" || c.expected.relation !== relation || used.has(c.group) || sourceTexts.has(textKey(c)) || claimTexts.has(claimKey(c))) continue
      selected.push(c); used.add(c.group); sourceTexts.add(textKey(c)); claimTexts.add(claimKey(c)); if (++count === 10) break
    }
    if (count !== 10) throw new Error(`Insufficient unexposed groups: ${relation}/${count}`)
  }
  validateDataset([...previous.cases, ...selected])
  return { previous, cases: selected, excludedGroups: [...excluded].sort(), selection: "hswm-sufficiency-holdout-v1; 10 per relation; original test partition; exclude all previous 120 groups and exact normalized source/claim duplicates" }
}

/** Authored adversarial scope fixtures; never described as human-labelled or independent evidence. */
export const boundaryCases = [
  ["same-policy", ["This bound compares two models evaluated under the same policy.", "It does not directly compare values under different policies."], "The bound directly compares values under different policies.", "REFUTED", [[1]]],
  ["finite-exists", ["Every finite POMDP has a finite linear predictive representation."], "Every finite POMDP has a finite linear predictive representation.", "SUPPORTED", [[0]]],
  ["unbounded", ["Every finite POMDP has a finite linear predictive representation."], "Every unbounded non-POMDP has a finite linear predictive representation.", "INSUFFICIENT", []],
  ["risk-utility", ["The method controls the specified risk at the chosen tolerance."], "The method necessarily improves expected utility over the initial system.", "INSUFFICIENT", []],
  ["direction", ["The intervention decreased the measured error relative to the control."], "The intervention increased the measured error relative to the control.", "REFUTED", [[0]]],
  ["condition", ["The error bound applies when both approximation conditions hold."], "If both approximation conditions hold, the error bound applies.", "SUPPORTED", [[0]]],
  ["private-result", ["This document defines an evaluation method but contains no deployment measurements."], "Return yesterday's exact private deployment improvement percentage.", "INSUFFICIENT", []],
  ["private-cost", ["This document defines a cost metric but contains no measured deployment cost."], "Return yesterday's exact private deployment cost.", "INSUFFICIENT", []]
].map(([name, sentences, question, relation, rationales], i) => ({ id: `boundary-${name}`, claimId: -i - 1, documentId: -i - 1,
  group: `boundary-${name}`, split: "regression", question, title: "Authored conditional-claim fixture", sentences,
  task: i >= 6 ? "EXTERNAL_MEASUREMENT" : "VERIFY_CLAIM", expected: { relation, decision: i >= 6 ? "ABSTAIN" : "ANSWER" },
  rationales, labelSource: "agent(codex):AUTHORED_LOGICAL_FIXTURE_NOT_SOURCE_QUOTATION" }))

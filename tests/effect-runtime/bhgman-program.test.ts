import { readFileSync } from "node:fs"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, decodeKgBundleSource } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"
import { observeRecovery } from "../../src/hswm/effect-runtime/src/bhgman-recovery.js"
import { compileProgram, observeChoices } from "../../src/hswm/effect-runtime/src/bhgman-program.js"

const basis = {
  schema: "hswm-native-reward-intervention/v1", mode: "FIXED_ACTION_SEQUENCE_IN_MEMORY",
  fresh_model_calls: 0, canonical_writes: 0, archive_sha256: "a".repeat(64), changed_choices: 0,
  fingerprint_encoding: "sha256(sorted-key UTF-8 JSON without whitespace)",
  kernel_sha256: { "semantic-context-activation-domain.js": "1".repeat(64),
    "semantic-context-domain.js": "2".repeat(64), "canonical-atom-v2-schema.js": "3".repeat(64) },
  initial_content: "0".repeat(64), observed_content: "1".repeat(64),
  initial_state: "2".repeat(64), observed_state: "3".repeat(64), masked_state: "4".repeat(64), rescued_state: "5".repeat(64),
  updates: [{ step: 1, candidate: "show", reward: 1, observed_outcome: "6".repeat(64), masked_outcome: "7".repeat(64),
    observed_parent: "2".repeat(64), masked_parent: "2".repeat(64), observed_state: "3".repeat(64), masked_state: "4".repeat(64) }],
  choices: [
    { case: "a", plan_sha256: "b".repeat(64), trace_sha256: "c".repeat(64),
      observed: "show", masked: "show", rescued: "show", archived_choice: "show" },
    { case: "b", plan_sha256: "d".repeat(64), trace_sha256: "e".repeat(64),
      observed: "validate", masked: "show", rescued: "validate", archived_choice: "validate" },
  ],
}

it("measures the current receipt and binds it to the archived plans, independently of the Son thresholds", () => {
  const current = structuredClone(basis)
  for (const row of current.choices) if (row.case === "a") row.rescued = "bindings"
  current.choices.reverse()
  current.changed_choices = 97
  expect(observeChoices(current, basis, basis.archive_sha256)).toEqual({ cases: 2, changed: 1, restored: 1 })
})

it("rejects missing, duplicated and cross-plan observations and non-local effects", () => {
  for (const mutate of [
    (r: typeof basis) => r.choices.pop(),
    (r: typeof basis) => { for (const row of r.choices) row.case = "a" },
    (r: typeof basis) => { for (const row of r.choices) row.plan_sha256 = "0".repeat(64) },
    (r: typeof basis) => { r.archive_sha256 = "0".repeat(64) },
    (r: typeof basis) => { r.canonical_writes = 1 },
  ]) {
    const invalid = structuredClone(basis)
    mutate(invalid)
    expect(() => observeChoices(invalid, basis, basis.archive_sha256)).toThrow()
  }
})

it("requires the same kernel revision, state versions and ordered update history even when choices match", () => {
  for (const mutate of [
    (r: typeof basis) => { r.kernel_sha256["semantic-context-domain.js"] = "0".repeat(64) },
    (r: typeof basis) => { r.initial_content = "9".repeat(64) },
    (r: typeof basis) => { r.masked_state = r.observed_state },
    (r: typeof basis) => { r.rescued_state = r.masked_state },
    (r: typeof basis) => { for (const update of r.updates) update.reward = 0 },
    (r: typeof basis) => { r.updates = [] },
  ]) {
    const changed = structuredClone(basis)
    mutate(changed)
    expect(() => observeChoices(changed, basis, basis.archive_sha256)).toThrow()
  }
  expect(() => observeChoices({ ...basis, kernel_sha256: undefined }, basis, basis.archive_sha256)).toThrow()
})

it("reconciles compiled rows with every required edge of the selected registered program", async () => {
  const source = { sourceId: "bhgman", rawBytes: readFileSync(new URL(
    "../../ontology/development/HSWM_BHGMAN_TRINITY.v1.json", import.meta.url)) }
  const { bundle, sha256 } = Either.getOrThrow(decodeKgBundleSource(source))
  const projection = Either.getOrThrow(compileKgBundle([source]))
  const query = readFileSync(new URL("../../ontology/queries/hswm_bhgman/program.rq", import.meta.url), "utf8")
  const rows = await Effect.runPromise(queryKgBundle(projection, query))
  if (typeof rows === "boolean") throw Error("expected SELECT rows")
  const reply = { bundleSha256: sha256, result: rows }
  const current = compileProgram(reply, "native-choice", bundle)
  expect(current.rules.map(r => r.metric).sort()).toEqual(["cases", "changed", "restored"])
  const incomplete = rows.filter(row => row["metric"]?.["value"] !== "changed")
  expect(() => compileProgram({ ...reply, result: incomplete }, "native-choice", bundle)).toThrow(/criterion/)
  const wrongThreshold = rows.map(row => row["metric"]?.["value"] === "changed"
    ? { ...row, threshold: { ...row["threshold"], value: "0" } } : row)
  expect(() => compileProgram({ ...reply, result: wrongThreshold }, "native-choice", bundle)).toThrow(/criterion/)
  const detached = { ...bundle, relations: bundle.relations.filter(e => e.type !== "HAS_PROGRAM") }
  expect(() => compileProgram(reply, "native-choice", detached)).toThrow(/registered/)
  const unrelated = { program: { kind: "literal", value: "another-program" } }
  expect(compileProgram({ ...reply, result: [...rows, unrelated] }, "native-choice", bundle)).toEqual(current)
})

it("counts a recovered and a regressed file separately even when accuracy is unchanged", async () => {
  const file = (path: string) => readFileSync(new URL("../../" + path, import.meta.url))
  const native = {sourceId:"syntax-adaptation",rawBytes:file("ontology/development/HSWM_W_SYNTAX_ADAPTATION_2026-12-09.v1.json")}
  const projection = Either.getOrThrow(compileKgBundle([native]))
  const loaded = await Effect.runPromise(queryKgBundle(projection,file("ontology/queries/hswm_w_syntax_2026-12-09/adaptation-reads.rq").toString()))
  if (typeof loaded === "boolean") throw Error("expected SELECT rows")
  const rows = structuredClone(loaded)
  const programSource = {sourceId:"bhgman",rawBytes:file("ontology/development/HSWM_BHGMAN_TRINITY.v2.json")}
  const programs = Either.getOrThrow(compileKgBundle([programSource]))
  const {bundle,sha256} = Either.getOrThrow(decodeKgBundleSource(programSource))
  const compiled = compileProgram({bundleSha256:sha256,result:await Effect.runPromise(queryKgBundle(programs,
    file("ontology/queries/hswm_bhgman/program.rq").toString()))},"syntax-recovery",bundle)
  const config = compiled.recovery
  if (!config) throw Error("expected recovery program")
  const src = (uid: string) => {
    const node = bundle.nodes.find(n=>n.uid===uid)
    return JSON.parse(file(String(node?.properties["source_path"])).toString())
  }
  const cohort = src(config.cohortUid), receipt = src(compiled.knowledgeUid)
  const reads: Array<{sha:string,branch:"bias"|"contextual",prediction:string,lowerTrace:string,upperTrace:string,request:string}> =
    receipt.workers.find((r:{phase:string,arm:string})=>r.phase==="audit" && r.arm==="new").rows
  // Change one original correct and one original incorrect prediction to their actually recorded other delegate.
  const examples = (["bias","contextual"] as const).map(branch => reads.find(row=>row.branch===branch)!)
  for (const [i,r] of examples.entries()) {
    const originalBranch = r.branch
    const candidate = cohort.cohort.audit.find((c:{sourceSha256:string})=>c.sourceSha256===r.sha).forecasts[
      originalBranch==="bias" ? "fixedContextual" : "fixed"]
    Object.assign(r,{branch:candidate.branch,prediction:candidate.predictsPass?"1":"0",lowerTrace:candidate.lowerTrace,
      upperTrace:(i?"c":"a").repeat(64),request:(i?"d":"b").repeat(64)})
    const q = rows.find(row=>row["arm"]?.["value"]==="new" && row["sha"]?.["value"]===r.sha)!
    for (const [k,v] of Object.entries({branch:r.branch,prediction:String(candidate.predictsPass),lowerTrace:r.lowerTrace,
        upperTrace:r.upperTrace,request:r.request})) Object.assign(q[k]!,{value:v})
  }
  const inspect = (value: unknown) => observeRecovery(value,receipt,cohort,compiled.archive,config)
  expect(Either.getOrThrow(inspect(rows))).toEqual({cases:15,gained:1,lost:1,treatmentCorrect:7,controlCorrect:7})
  expect(Either.isLeft(inspect([...rows.slice(0,-1),rows[0]]))).toBe(true)
  expect(Either.isLeft(observeRecovery(rows,receipt,cohort,"f".repeat(64),config))).toBe(true)
})

import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it, vi } from "vitest"

// SHACL validation of the full shape graph takes several seconds per mutated bundle.
vi.setConfig({ testTimeout: 60000 })
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const bundlePath = "ontology/development/HSWM_WEAK_LINK_2026-12-03.v1.json"
const queryRoot = "ontology/queries/hswm_weak_link_2026-12-03"
const prefix = "sym:Concept:hswm-weak-link-20261203-"
type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
type Bundle = Mutable<KgBundle>
const read = (path: string) => readFileSync(resolve(root, path))
const load = (): Bundle => JSON.parse(read(bundlePath).toString())
const node = (b: Bundle, name: string) => {
  const found = b.nodes.find(n => n.uid === prefix + name)
  if (!found) throw new Error(`Missing fixture node ${name}`)
  return found
}
const compile = (b: Bundle) => Either.getOrThrowWith(compileKgBundle([
  { sourceId: "weak-link", rawBytes: Buffer.from(JSON.stringify(b)) }
], "v2"), e => e)
const conforms = async (b: Bundle) => (await Effect.runPromise(validateKgShacl(compile(b), read(`${queryRoot}/shapes.ttl`)))).conforms
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(compile(load()), read(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.["value"] ?? null])))
}
const drop = (from: string, to: string) => {
  const b = load()
  b.relations = b.relations.filter(r => !(r.from_uid === prefix + from && r.to_uid === prefix + to))
  b.expected_counts["relations"] = b.relations.length
  return b
}
const data = JSON.parse(read("_research/hswm_weak_link_v1/weak-link.v1.json").toString())

it("conforms, regenerates exactly and binds current result bytes", async () => {
  expect(await conforms(load())).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(compile(load()), read("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
  for (const action of ["shapes", "build"])
    expect(execFileSync("python3", ["_research/hswm_weak_link_v1/graph.py", action, "--check"], { cwd: root, encoding: "utf8", timeout: 30000 })).toContain("CHECKED")
  for (const binding of load().artifact_bindings) expect(kgSha256(read(binding.path))).toBe(binding.sha256)
})

it("lists weaknesses by severity with their stage and remedies", async () => {
  const rows = await query("weaknesses")
  expect(rows.map(r => [r["weakness"], r["severity"], r["stage"]])).toEqual([
    ["W1", "HIGH", "ST4"], ["W4", "HIGH", "ST1"], ["W2", "MEDIUM", "ST2"], ["W3", "MEDIUM", "ST5"], ["W6", "MEDIUM", "ST3"], ["W5", "LOW", "ST6"]])
  for (const w of data.weaknesses) {
    const row = rows.find(r => r["weakness"] === w.id)!
    expect(Number(row["evidence"])).toBe(w.evidence.length)
    expect(String(row["remedies"]).split(" ").sort()).toEqual([...w.remedies].sort())
  }
})

it("orders the plan with dependencies, owners and the authority each acceptance needs", async () => {
  const rows = await query("plan")
  expect(rows.map(r => r["remedy"])).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "R10"])
  expect(rows.find(r => r["remedy"] === "R3")?.["dependsOn"]).toBe("R1 R2")
  expect(rows.filter(r => r["authority"] === "OWNER_APPROVAL_FOR_MODEL_CALLS").map(r => r["remedy"])).toEqual(["R1", "R4", "R6"])
  expect(rows.filter(r => r["acceptanceStatus"] === "PASSED").map(r => r["remedy"])).toEqual(data.acceptance.filter((a: { status: string }) => a.status === "PASSED").map((a: { remedy: string }) => a.remedy))
  expect(rows.filter(r => r["acceptanceStatus"] === "FAILED").map(r => r["remedy"])).toEqual(["R1", "R5", "R6"])
  expect(rows.find(r => r["remedy"] === "R7")?.["implementation"]).toBe("APPLIED")
  for (const r of rows.filter(r => r["implementation"] !== "NOT_STARTED")) expect(String(r["implementationPath"])).toMatch(/^src\/hswm\/effect-runtime\/src\//)
})

it("keeps supported causes apart from hypotheses and binds every measurement to its bytes", async () => {
  const chain = await query("chain")
  const status = Object.fromEntries(chain.map(r => [r["cause"], r["causeStatus"]]))
  expect(status).toEqual({ C1: "SUPPORTED", C2: "HYPOTHESIS", C3: "SUPPORTED", C4: "SUPPORTED", C5: "HYPOTHESIS", C6: "SUPPORTED", C7: "SUPPORTED", C8: "SUPPORTED", C9: "HYPOTHESIS", C10: "SUPPORTED", C11: "SUPPORTED" })
  const evidence = await query("evidence")
  expect(evidence).toHaveLength(data.evidence.length)
  for (const e of evidence) expect(e["sha"]).toBe(kgSha256(read(String(e["path"]))))
})

it("anchors every stage into the existing graphs", async () => {
  const flow = await query("flow")
  expect(flow.map(r => r["stage"])).toEqual(["ST1", "ST2", "ST3", "ST4", "ST5", "ST6"])
  for (const s of data.stages) expect(flow.find(r => r["stage"] === s.id)?.["anchor"]).toBe(s.anchor)
})

it("rejects an implementation state that drifts from the data or loses its digest, and a tampered measurement", async () => {
  const applied = load()
  node(applied, "remedy-R4").properties["implementation_state"] = "APPLIED"
  expect(await conforms(applied)).toBe(false)
  const undigested = load()
  node(undigested, "remedy-R7").properties["implementation_sha256"] = ""
  expect(await conforms(undigested)).toBe(false)
  const tampered = load()
  node(tampered, "evidence-EV8").properties["result_sha256"] = "0".repeat(64)
  expect(await conforms(tampered)).toBe(false)
})

it("rejects a weakness without remedy, a cause without evidence and a remedy without acceptance", async () => {
  expect(await conforms(drop("weakness-W5", "remedy-R7"))).toBe(false)
  expect(await conforms(drop("cause-C5", "evidence-EV7"))).toBe(false)
  expect(await conforms(drop("remedy-R4", "acceptance-A4"))).toBe(false)
})

it("rejects an acceptance claimed as passed and a hypothesis promoted to supported", async () => {
  const passed = load()
  node(passed, "acceptance-A1").properties["execution_status"] = "PASSED"
  expect(await conforms(passed)).toBe(false)
  const unbound = load()
  node(unbound, "acceptance-A5").properties["result_sha256"] = ""
  expect(await conforms(unbound)).toBe(false)
  const promoted = load()
  node(promoted, "cause-C5").properties["cause_status"] = "SUPPORTED"
  expect(await conforms(promoted)).toBe(false)
})

it("orders the unblock plan with executor, state and result bytes per blocker", async () => {
  const rows = await query("unblock")
  expect([...new Set(rows.map(r => r["step"]))]).toEqual(["K1", "K2", "K3", "K4", "K5", "K6", "K7", "K8", "K9", "K10", "K11", "K12", "K13", "K14"])
  for (const k of data.steps) {
    const row = rows.find(r => r["step"] === k.id)!
    expect([row["executor"], row["state"]]).toEqual([k.executor, k.state])
    expect(rows.filter(r => r["step"] === k.id).map(r => r["blocker"]).sort()).toEqual([...k.resolves].sort())
    if (k.state === "DONE") expect(row["resultSha"]).toBe(kgSha256(read(String(row["result"]))))
    else expect(row["resultSha"]).toBe("")
  }
  expect(rows.filter(r => r["executor"] === "USER_APPROVAL" && r["state"] === "DONE").map(r => r["step"]).sort()).toEqual(["K6", "K7"])
  expect(rows.find(r => r["step"] === "K6")?.["dependsOn"]).toBe("K1 K3")
})

it("rejects an approval-gated step done without the user's words, a done step without bytes and a blocker without a step", async () => {
  const unapproved = load()
  node(unapproved, "step-K6").properties["approval_user_words"] = ""
  expect(await conforms(unapproved)).toBe(false)
  const early = load()
  node(early, "step-K12").properties["step_state"] = "DONE"
  node(early, "step-K12").properties["result_sha256"] = "a".repeat(64)
  expect(await conforms(early)).toBe(false)
  const unbound = load()
  node(unbound, "step-K1").properties["result_sha256"] = ""
  expect(await conforms(unbound)).toBe(false)
  expect(await conforms(drop("blocker-B4", "step-K8"))).toBe(false)
})

it("explains every failed acceptance with supported causal links, their measurements and the remedies of each cause", async () => {
  const rows = await query("causal")
  const failed = data.acceptance.filter((a: { status: string }) => a.status === "FAILED").map((a: { id: string }) => a.id).sort()
  expect([...new Set(rows.map(r => r["acceptance"]))].sort()).toEqual(failed)
  for (const id of failed) expect(rows.some(r => r["acceptance"] === id && r["depth"] === "1" && r["linkStatus"] === "SUPPORTED")).toBe(true)
  for (const l of data.causal_links) {
    const row = rows.find(r => r["link"] === l.id)
    if (!row) continue
    expect([row["cause"], row["linkStatus"], row["test"]]).toEqual([l.cause, l.status, l.test])
    expect(String(row["evidence"]).split(" ").sort()).toEqual([...l.evidence].sort())
  }
  expect(rows.find(r => r["acceptance"] === "A1" && r["link"] === "L3")).toMatchObject({ depth: "2", effect: "C7", linkStatus: "HYPOTHESIS" })
  expect(rows.find(r => r["link"] === "L2")?.["remedies"]).toBe("R8:PASSED")
})

it("rejects an unexplained failure, a cause without remedy, an unmeasured link and a promoted causal hypothesis", async () => {
  expect(await conforms(drop("link-L4", "acceptance-A6"))).toBe(false)
  expect(await conforms(drop("cause-C11", "remedy-R10"))).toBe(false)
  const unmeasured = load()
  unmeasured.relations = unmeasured.relations.filter(r => !(r.from_uid === prefix + "link-L1" && r.type === "DERIVED_FROM"))
  unmeasured.expected_counts["relations"] = unmeasured.relations.length
  expect(await conforms(unmeasured)).toBe(false)
  const promoted = load()
  node(promoted, "link-L3").properties["link_status"] = "SUPPORTED"
  expect(await conforms(promoted)).toBe(false)
})

const probe = JSON.parse(read("_research/hswm_weak_link_v1/remaining.result.v1.json").toString())

it("lists every unfinished step with its wait, decider, observed probe state and what it would settle", async () => {
  const rows = await query("remaining")
  expect(rows.map(r => r["step"])).toEqual(data.steps.filter((k: { state: string }) => k.state !== "DONE").map((k: { id: string }) => k.id))
  for (const row of rows) {
    const k = data.steps.find((s: { id: string }) => s.id === row["step"])
    const seen = probe.steps.find((s: { step: string }) => s.step === row["step"])
    expect([row["waitKind"], row["decider"], row["probeState"], row["ready"]]).toEqual([k.wait.kind, k.wait.decider, seen.state, String(seen.ready)])
    expect(String(row["blockers"]).split(" ").sort()).toEqual([...k.resolves].sort())
  }
  const by = Object.fromEntries(rows.map(r => [r["step"], r]))
  expect(by["K9"]).toMatchObject({ dependsOn: "K5", advances: "R4:NOT_RUN", waitKind: "OWNER_APPROVAL" })
  expect(by["K12"]).toMatchObject({ tests: "C9:HYPOTHESIS", waitKind: "OWNER_APPROVAL" })
  expect(by["K13"]).toMatchObject({ blockers: "B5", advances: "R10:PASSED", waitKind: "USER_DECISION" })
  expect(by["K14"]).toMatchObject({ blockers: "B6", waitKind: "OTHER_SESSION_COMMIT" })
})

it("gives every causal hypothesis a planned test or the recorded reason it has none", async () => {
  const rows = await query("hypotheses")
  expect(rows.map(r => [r["cause"], r["testedBy"]])).toEqual([["C2", ""], ["C5", ""], ["C9", "K12:WAITING:OWNER_APPROVAL"]])
  for (const r of rows.filter(r => r["testedBy"] === "")) expect(String(r["untestedReason"]).length).toBeGreaterThan(0)
})

it("rejects a step left waiting when its condition holds, a wait without decider and an untested hypothesis without reason", async () => {
  const stale = load()
  node(stale, "step-K14").properties["ready"] = "true"
  expect(await conforms(stale)).toBe(false)
  const undecided = load()
  node(undecided, "step-K13").properties["decider"] = ""
  expect(await conforms(undecided)).toBe(false)
  const unexplained = load()
  node(unexplained, "cause-C5").properties["untested_reason"] = ""
  expect(await conforms(unexplained)).toBe(false)
  expect(await conforms(drop("step-K12", "cause-C9"))).toBe(false)
  const doneWaiting = load()
  node(doneWaiting, "step-K1").properties["wait_kind"] = "OWNER_APPROVAL"
  expect(await conforms(doneWaiting)).toBe(false)
})

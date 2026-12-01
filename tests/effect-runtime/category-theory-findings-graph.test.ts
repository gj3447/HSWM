import { existsSync, readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const bundlePath = "ontology/development/HSWM_CATEGORY_THEORY_FINDINGS_2026-12-01.v1.json"
const queryRoot = "ontology/queries/hswm_category_theory_findings_2026-12-01"
const prefix = "sym:Concept:hswm-category-theory-findings-20261201-"
const base = "sym:Concept:hswm-category-theory-world-model-20261201-"
type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
type Bundle = Mutable<KgBundle>
type Finding = { finding_id: string; strength: string; reader_strength: string; review_verdict: string; target_ids: string[]; excerpt_sha256: string; source_id: string }
const read = (path: string) => readFileSync(resolve(root, path))
const load = (): Bundle => JSON.parse(read(bundlePath).toString())
const doc: { findings: Finding[]; rejected: { finding_id: string; reason: string }[] } = JSON.parse(read("_research/category_theory_world_model_v1/findings.v1.json").toString())
const node = (b: Bundle, name: string) => {
  const found = b.nodes.find(n => n.uid === prefix + name)
  if (!found) throw new Error(`Missing fixture node ${name}`)
  return found
}
const compile = (b: Bundle) => Either.getOrThrowWith(compileKgBundle([
  { sourceId: "category-theory-findings", rawBytes: Buffer.from(JSON.stringify(b)) }
], "v2"), e => e)
const conforms = (b: Bundle) => Effect.runPromise(validateKgShacl(compile(b), read(`${queryRoot}/shapes.ttl`)))
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(compile(load()), read(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.["value"] ?? null])))
}
const upheld = doc.findings.find(f => f.review_verdict === "UPHOLD")
const downgraded = doc.findings.find(f => f.review_verdict === "DOWNGRADE_ANALOGY")
const unreviewed = doc.findings.find(f => f.review_verdict === "NOT_REVIEWED" && f.target_ids.length > 0)
if (!upheld || !downgraded || !unreviewed) throw new Error("Fixture findings missing")

it("validates RDF and answers the competency questions from the verified findings", async () => {
  expect((await conforms(load())).conforms).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(compile(load()), read("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
  const findings = await query("findings")
  expect(findings).toHaveLength(doc.findings.length)
  expect(findings.every(r => r["excerpt"] && r["precondition"] && r["gap"] && r["test"])).toBe(true)
  const coverage = await query("coverage")
  expect(coverage).toHaveLength(29)
  const empty = coverage.filter(r => r["direct"] === "0" && r["adaptation"] === "0").map(r => r["target"])
  expect(empty).toEqual(["T-CONTEXT-POLICY"])
  const reviews = await query("reviews")
  expect(reviews).toHaveLength(doc.findings.filter(f => f.reader_strength === "DIRECT").length)
  expect(reviews.filter(r => r["verdict"] === "UPHOLD").map(r => r["finding"]).sort()).toEqual(["G4-7", "G5-30", "G5-31", "G5-33"])
  expect(reviews.every(r => r["readerStrength"] === "DIRECT" && r["reason"])).toBe(true)
  expect(doc.rejected.filter(r => r.reason === "REVIEW_REJECTED").map(r => r.finding_id)).toEqual(["G5-19"])
  const byTarget = await query("by-target")
  expect(byTarget.filter(r => r["target"] === "CR-2" && r["strength"] === "DIRECT").map(r => r["finding"])).toEqual(["G4-7"])
  const code = await query("code")
  expect(code.every(r => String(r["codeLines"]).match(/^[0-9]+-[0-9]+$/))).toBe(true)
}, 120000)

it("binds current inputs, pinned targets and routes every anchor to the first category-theory bundle", () => {
  for (const b of load().artifact_bindings) expect(kgSha256(read(b.path)), b.path).toBe(b.sha256)
  const targets: { targets: { id: string; path: string; content_sha256: string }[] } = JSON.parse(read("_research/category_theory_world_model_v1/targets.v1.json").toString())
  expect(targets.targets).toHaveLength(29)
  for (const t of targets.targets) expect(existsSync(resolve(root, t.path)), t.path).toBe(true)
  const workspace: { entries: { id: string; bundle: string; anchor_routes?: { uid: string; entry: string; sha256: string }[] }[] } = JSON.parse(read("ontology/workspace/HSWM_WORKSPACE.v1.json").toString())
  const entry = workspace.entries.find(e => e.id === "category-theory-findings")
  const target = workspace.entries.find(e => e.id === "category-theory")
  if (!entry?.anchor_routes || !target) throw new Error("Missing workspace entries")
  const targetBundle: { nodes: { uid: string }[] } = JSON.parse(read(target.bundle).toString())
  expect(entry.anchor_routes).toHaveLength(load().anchors.length)
  for (const anchor of entry.anchor_routes) {
    expect(anchor.entry).toBe("category-theory")
    expect(anchor.sha256).toBe(kgSha256(read(target.bundle)))
    expect(targetBundle.nodes.some(n => n.uid === anchor.uid), anchor.uid).toBe(true)
  }
  for (const action of ["shapes", "build"]) {
    expect(execFileSync("python3", ["_research/category_theory_world_model_v1/findings.py", action, "--check"], { cwd: root, encoding: "utf8", timeout: 60000 })).toContain("CHECKED")
  }
})

const locatorOf = (f: Finding) => `locator-${f.source_id}-${f.excerpt_sha256.slice(0, 12)}`
const mutations: Array<[string, (b: Bundle) => void]> = [
  ["unreviewed promotion to DIRECT", b => {
    const f = node(b, "finding-" + unreviewed.finding_id)
    f.properties["strength"] = "DIRECT"
    f.properties["reader_strength"] = "DIRECT"
  }],
  ["downgraded finding restored to DIRECT", b => { node(b, "finding-" + downgraded.finding_id).properties["strength"] = "DIRECT" }],
  ["review reason removed", b => { delete (node(b, "finding-" + upheld.finding_id).properties as Record<string, unknown>)["review_reason"] }],
  ["verdict and strength disagree", b => { node(b, "finding-" + upheld.finding_id).properties["review_verdict"] = "DOWNGRADE_ANALOGY" }],
  ["excerpt digest forged", b => { node(b, locatorOf(upheld)).properties["excerpt_sha256"] = "0".repeat(64) }],
  ["locator detached from captured source", b => { b.relations = b.relations.filter(e => !(e.from_uid === prefix + locatorOf(upheld) && e.scope === "CAPTURED_SOURCE_ANCHOR")) }],
  ["locator repointed to another source", b => {
    const edge = b.relations.find(e => e.from_uid === prefix + locatorOf(upheld) && e.scope === "CAPTURED_SOURCE_ANCHOR")
    if (!edge) throw new Error("Missing fixture edge")
    edge.to_uid = base + "source-P1"
  }],
  ["target swapped", b => {
    const part = b.relations.find(e => e.from_uid.startsWith(prefix + `part-${upheld.finding_id}-`) && e.to_uid === prefix + "target-" + upheld.target_ids[0])
    if (!part) throw new Error("Missing fixture edge")
    part.to_uid = prefix + "target-T-CONTEXT-POLICY"
  }],
  ["test participation removed", b => { b.relations = b.relations.filter(e => e.to_uid !== prefix + `part-${upheld.finding_id}-4`) }],
  ["target status claimed", b => { node(b, "target-CR-2").properties["status_claim"] = "SOLVED" }],
  ["test promoted to completed", b => { node(b, "test-" + upheld.finding_id).properties["execution_status"] = "COMPLETE" }],
  ["reviewer promoted to user authority", b => { node(b, "finding-" + upheld.finding_id).properties["authority_class"] = "USER_PRIMARY" }],
  ["relation ratification invented", b => {
    const edge = b.relations[0]
    if (!edge) throw new Error("Missing fixture edge")
    edge.status = "RATIFIED"
  }],
]
it.each(mutations)("rejects %s", async (_name, mutate) => {
  const b = load()
  mutate(b)
  b.expected_counts["relations"] = b.relations.length
  expect((await conforms(b)).conforms).toBe(false)
}, 120000)

const cache = resolve(root, ".hswm-local/category-theory-world-model-20261201")
it.skipIf(!existsSync(`${cache}/sources/manifest.receipt.v1.json`))("re-finds every excerpt in the captured bytes and refuses a forged excerpt", () => {
  const check = execFileSync("python3", ["-c", `
import importlib.util, pathlib, copy
p=pathlib.Path('_research/category_theory_world_model_v1/findings.py')
s=importlib.util.spec_from_file_location('ctf',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
doc=m.load(m.ROOT/m.FINDINGS)
assert m.verify(m.ROOT/m.CACHE,doc)['status']=='VERIFIED'
bad=copy.deepcopy(doc);bad['findings'][0]['excerpt']='This sentence was never written in the cited source and must be refused.'
try: m.verify(m.ROOT/m.CACHE,bad)
except ValueError: print('FORGED_EXCERPT_REJECTED')
else: raise AssertionError('forged excerpt accepted')
`], { cwd: root, encoding: "utf8", timeout: 300000 })
  expect(check).toContain("FORGED_EXCERPT_REJECTED")
}, 320000)

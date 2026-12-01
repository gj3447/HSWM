import { existsSync, readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const bundlePath = "ontology/development/HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.v1.json"
const queryRoot = "ontology/queries/hswm_category_theory_world_model_2026-12-01"
const prefix = "sym:Concept:hswm-category-theory-world-model-20261201-"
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
  { sourceId: "category-theory", rawBytes: Buffer.from(JSON.stringify(b)) }
], "v2"), e => e)
const conforms = (b: Bundle) => Effect.runPromise(validateKgShacl(compile(b), read(`${queryRoot}/shapes.ttl`)))
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(compile(load()), read(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.["value"] ?? null])))
}

it("validates RDF and maps every paper and code archive to one world-model capability", async () => {
  expect((await conforms(load())).conforms).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(compile(load()), read("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
  const capabilities = await query("capabilities")
  expect(capabilities.map(r => r["capability"])).toEqual(["C1", "C2", "C3", "C4", "C5", "C6"])
  expect(capabilities.map(r => Number(r["claims"])).reduce((a, b) => a + b, 0)).toBe(49)
  expect(capabilities.map(r => Number(r["code_archives"])).reduce((a, b) => a + b, 0)).toBe(16)
  expect(capabilities.every(r => r["anchor"] === `sym:Concept:hswm-world-model-2026-10-26-${String(r["capability"]).toLowerCase()}`)).toBe(true)
  const claims = await query("claims")
  expect(claims).toHaveLength(49)
  const row = (id: string) => {
    const found = claims.find(r => r["id"] === id)
    if (!found) throw new Error(id)
    return found
  }
  expect(row("P1")).toMatchObject({ capability: "C4", kind: "THEOREM", version: "arXiv:2203.01032v3" })
  expect(row("P1")["condition"]).toContain("lattice")
  expect(row("P25")["limitation"]).toContain("임베딩")
  expect(row("P23")["kind"]).toBe("EMPIRICAL")
  expect(claims.some(r => r["id"] === "P13")).toBe(false)
  expect(claims.every(r => r["condition"] && r["limitation"] && r["url"] && r["sha"])).toBe(true)
  const identity = await query("identity")
  expect(identity).toHaveLength(1)
  expect(identity[0]?.["authority"]).toBe("USER_PRIMARY")
  expect(identity[0]?.["userText"]).toBe(read("docs/canon/sources/USER_PRIMARY_HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.txt").toString().trimEnd())
}, 60000)

it("matches the source lock and pins every code archive to a commit", async () => {
  const lock: { sources: { id: string; sha256: string; version: string; local_path: string }[] } = JSON.parse(read("_research/category_theory_world_model_v1/source-lock.v1.json").toString())
  const sources = await query("sources")
  expect(sources).toHaveLength(81)
  for (const source of lock.sources) {
    expect(sources.find(r => r["id"] === source.id)).toMatchObject({ sha: source.sha256, version: source.version, local: source.local_path })
  }
  const implementations = await query("implementations")
  expect(implementations).toHaveLength(16)
  expect(implementations.every(r => r["commit"]?.match(/^[a-f0-9]{40}$/) && r["status"] === "SOURCE_ARCHIVE_AND_SELECTED_FILE_MATCH")).toBe(true)
  const searches = await query("searches")
  expect(new Set(searches.map(r => r["source"])).size).toBe(65)
}, 60000)

it("binds current inputs and routes capability anchors to the current world-model bundle", () => {
  for (const b of load().artifact_bindings) expect(kgSha256(read(b.path)), b.path).toBe(b.sha256)
  const workspace: { entries: { id: string; bundle: string; anchor_routes?: { uid: string; entry: string; sha256: string }[] }[] } = JSON.parse(read("ontology/workspace/HSWM_WORKSPACE.v1.json").toString())
  const entry = workspace.entries.find(e => e.id === "category-theory")
  if (!entry?.anchor_routes) throw new Error("Missing workspace entry or anchors")
  expect(entry.bundle).toBe(bundlePath)
  expect(entry.anchor_routes).toHaveLength(6)
  const target = workspace.entries.find(e => e.id === "world-model")
  if (!target) throw new Error("Missing world-model entry")
  const targetBundle: { nodes: { uid: string }[] } = JSON.parse(read(target.bundle).toString())
  for (const anchor of entry.anchor_routes) {
    expect(anchor.entry).toBe("world-model")
    expect(kgSha256(read(target.bundle))).toBe(anchor.sha256)
    expect(targetBundle.nodes.some(n => n.uid === anchor.uid)).toBe(true)
  }
  for (const action of ["shapes", "build"]) {
    expect(execFileSync("python3", ["_research/category_theory_world_model_v1/build.py", action, "--check"], { cwd: root, encoding: "utf8", timeout: 30000 })).toContain("CHECKED")
  }
})

const mutations: Array<[string, (b: Bundle) => void]> = [
  ["missing condition", b => { b.relations = b.relations.filter(e => e.to_uid !== prefix + "part-P1-condition") }],
  ["different paper substituted", b => {
    const edge = b.relations.find(e => e.from_uid === prefix + "part-P1-source")
    if (!edge) throw new Error("Missing fixture edge")
    edge.to_uid = prefix + "source-P2"
  }],
  ["claim moved to another capability", b => {
    const edge = b.relations.find(e => e.from_uid === prefix + "part-P1-capability")
    if (!edge) throw new Error("Missing fixture edge")
    edge.to_uid = prefix + "capability-C1"
  }],
  ["source/condition role swap", b => { node(b, "part-P1-source").properties["participant_role"] = "condition" }],
  ["duplicate ordinal", b => { node(b, "part-P1-limitation").properties["ordinal"] = 2 }],
  ["changed edition", b => { node(b, "source-P1").properties["version"] = "arXiv:2203.01032v1" }],
  ["changed captured hash", b => { node(b, "source-P1").properties["external_sha256"] = "0".repeat(64) }],
  ["unknown evidence kind", b => { node(b, "claim-P23").properties["evidence_kind"] = "PROVEN_HSWM_EFFICACY" }],
  ["reviewer promoted to user authority", b => { node(b, "claim-P1").properties["authority_class"] = "USER_PRIMARY" }],
  ["proposed experiment promoted to completion", b => { node(b, "experiment-C4").properties["execution_status"] = "COMPLETE" }],
  ["capability anchor removed", b => { b.relations = b.relations.filter(e => !(e.from_uid === prefix + "capability-C4" && e.scope === "WORLD_MODEL_CAPABILITY_ANCHOR")) }],
  ["code archive detached from its capability", b => { b.relations = b.relations.filter(e => !(e.from_uid === prefix + "source-K1" && e.scope === "IMPLEMENTATION_CANDIDATE")) }],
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
}, 60000)

const cache = resolve(root, ".hswm-local/category-theory-world-model-20261201")
it.skipIf(!existsSync(`${cache}/sources/manifest.receipt.v1.json`))("rechecks all local originals and refuses a forged byte digest", () => {
  const check = execFileSync("python3", ["-c", `
import importlib.util, pathlib
p=pathlib.Path('_research/category_theory_world_model_v1/build.py')
s=importlib.util.spec_from_file_location('ct',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
lock=m.load(m.ROOT/m.LOCK)
assert m.verify(m.ROOT/m.CACHE,lock)['status']=='VERIFIED'
lock['sources'][0]['sha256']='0'*64
try: m.verify(m.ROOT/m.CACHE,lock)
except ValueError: print('FORGED_BYTES_REJECTED')
else: raise AssertionError('forged hash accepted')
`], { cwd: root, encoding: "utf8", timeout: 120000 })
  expect(check).toContain("FORGED_BYTES_REJECTED")
}, 150000)

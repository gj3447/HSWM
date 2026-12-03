import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const bundlePath = "ontology/development/HSWM_ABSTRACT_ALGEBRA_2026-12-03.v1.json"
const queryRoot = "ontology/queries/hswm_abstract_algebra_2026-12-03"
const prefix = "sym:Concept:hswm-abstract-algebra-20261203-"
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
  { sourceId: "abstract-algebra", rawBytes: Buffer.from(JSON.stringify(b)) }
], "v2"), e => e)
const conforms = async (b: Bundle) => (await Effect.runPromise(validateKgShacl(compile(b), read(`${queryRoot}/shapes.ttl`)))).conforms
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(compile(load()), read(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.["value"] ?? null])))
}
const uses = JSON.parse(read("_research/abstract_algebra_v1/uses.v1.json").toString())

it("conforms to the bundle projection and its own shapes", async () => {
  expect(await conforms(load())).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(compile(load()), read("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
})

it("is regenerated exactly from its bound inputs", () => {
  for (const action of ["shapes", "build"]) {
    expect(execFileSync("python3", ["_research/abstract_algebra_v1/graph.py", action, "--check"], { cwd: root, encoding: "utf8", timeout: 30000 })).toContain("CHECKED")
  }
  for (const binding of load().artifact_bindings) expect(kgSha256(read(binding.path))).toBe(binding.sha256)
})

it("answers which usable item goes where, in priority order, with code, papers and experiments", async () => {
  const rows = await query("uses")
  expect(rows.map(r => r["use"])).toEqual(["U1", "U3", "U4", "U2", "U5", "U6", "U7", "U8", "U9", "U10", "U11", "U12"])
  const byId = Object.fromEntries(rows.map(r => [r["use"], r]))
  for (const u of uses.uses) {
    const row = byId[u.id]
    expect(row["site"]).toBe(u.site)
    expect(row["status"]).toBe(u.status)
    expect((row["code"] ?? "").split(" ").filter(Boolean).sort()).toEqual([...u.code].sort())
    expect((row["papers"] ?? "").split(" ").filter(Boolean).sort()).toEqual([...u.papers].sort())
    expect((row["experiments"] ?? "").split(" ").filter(Boolean).sort()).toEqual([...u.experiments].sort())
  }
  expect(rows.filter(r => r["status"] === "MEASURED").map(r => r["use"]).sort()).toEqual(["U1", "U2", "U3", "U4", "U6", "U7"])
})

it("routes every HSWM site to its target in the category-theory findings graph", async () => {
  const rows = await query("sites")
  expect(rows).toHaveLength(8)
  for (const site of uses.sites) expect(rows.find(r => r["site"] === site.id)?.["anchor"]).toBe(site.anchor)
})

it("binds every run experiment to its result bytes and keeps blocked ones empty", async () => {
  const rows = await query("experiments")
  expect(rows.map(r => r["experiment"]).sort()).toEqual(["E0", "E1", "E2", "E3", "E4", "E5", "E6"])
  for (const r of rows) {
    if (r["status"] === "RUN") expect(r["sha"]).toBe(kgSha256(read(String(r["path"]))))
    else expect(r["sha"]).toBe("")
  }
})

it("keeps 33 paper claims with conditions and limitations and 53 pinned sources", async () => {
  expect(await query("claims")).toHaveLength(33)
  const sources = await query("sources")
  expect(sources).toHaveLength(53)
  const lock = JSON.parse(read("_research/abstract_algebra_v1/source-lock.v1.json").toString())
  for (const row of lock.sources) expect(sources.find(s => s["id"] === row.id)?.["sha"]).toBe(row.sha256)
})

it("rejects a measured use whose only experiment did not run", async () => {
  const b = load()
  node(b, "experiment-E1").properties["execution_status"] = "NOT_RUN"
  node(b, "experiment-E1").properties["result_sha256"] = ""
  expect(await conforms(b)).toBe(false)
})

it("rejects a run experiment without result bytes", async () => {
  const b = load()
  node(b, "experiment-E2").properties["result_sha256"] = ""
  expect(await conforms(b)).toBe(false)
})

it("rejects a use detached from its site or its paper evidence", async () => {
  // Keep expected_counts consistent so the bundle compiles and the SHACL shape is what rejects it.
  const drop = (from: string, to: string) => {
    const b = load()
    b.relations = b.relations.filter(r => !(r.from_uid === prefix + from && r.to_uid === prefix + to))
    b.expected_counts["relations"] = b.relations.length
    return b
  }
  expect(await conforms(drop("use-U1", "site-S1"))).toBe(false)
  expect(await conforms(drop("use-U12", "source-P33"))).toBe(false)
})

it("rejects a use marked as applied and a tampered source digest", async () => {
  const applied = load()
  node(applied, "use-U3").properties["applicability"] = "HSWM_CHANGE_APPLIED"
  expect(await conforms(applied)).toBe(false)
  const tampered = load()
  node(tampered, "source-K8-file").properties["external_sha256"] = "0".repeat(64)
  expect(await conforms(tampered)).toBe(false)
})

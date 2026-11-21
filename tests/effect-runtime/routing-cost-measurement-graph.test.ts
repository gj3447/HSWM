import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
type Bundle = Mutable<KgBundle>
const root = resolve(import.meta.dirname, "../..")
const graph = "ontology/development/HSWM_ROUTING_COST_MEASUREMENT_2026-11-21.v1.json"
const report = "_research/completion_evidence_learning_v1/routing-cost-measurement-20261121.json"
const queryRoot = "ontology/queries/hswm_routing_cost_measurement_2026-11-21"
const bytes = (path: string) => readFileSync(resolve(root, path))
const load = (): Bundle => JSON.parse(bytes(graph).toString())
const project = (bundle: Bundle) => Either.getOrThrowWith(
  compileKgBundle([{ sourceId: "routing-cost", rawBytes: Buffer.from(JSON.stringify(bundle)) }], "v2"), error => error)
const validate = (bundle: Bundle) => Effect.runPromise(validateKgShacl(project(bundle), bytes(`${queryRoot}/shapes.ttl`)))
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(project(load()), bytes(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT results")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value?.["value"] ?? null])))
}

it("joins each current metric to its status and exact source while preserving unavailable non-values", async () => {
  const bundle = load()
  const declared = JSON.parse(bytes(report).toString()) as { metrics: Array<{ id: string; metric: string; status: string; unit: string; value?: number }> }
  expect((await validate(bundle)).conforms).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(project(bundle), bytes("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
  const metrics = await query("metrics")
  const availability = await query("availability")
  const unavailable = declared.metrics.filter(metric => metric.status !== "MEASURED")
  expect(metrics).toHaveLength(declared.metrics.length)
  expect(availability).toHaveLength(unavailable.length)
  expect(availability.every(row => (row["status"] === "NOT_MEASURED" || row["status"] === "BLOCKED") && row["value"] === null && typeof row["reason"] === "string")).toBe(true)
  const byId = new Map(metrics.map(row => [row["id"], row]))
  for (const expected of declared.metrics) {
    const actual = byId.get(expected.id)
    expect(actual).toMatchObject({ metric: expected.metric, status: expected.status, unit: expected.unit })
    if (expected.status === "MEASURED") expect(Number(actual?.["value"])).toBeCloseTo(expected.value!, 6)
    else expect(actual?.["value"]).toBeNull()
  }
  expect(metrics.every(row => typeof row["sourcePath"] === "string" && String(row["sourceSha"]).match(/^[a-f0-9]{64}$/))).toBe(true)
}, 30000)

it("rejects zero-filled unavailable billing, nonnumeric measured values, and an authority promotion", async () => {
  const zeroFilled = load()
  const billing = zeroFilled.nodes.find(node => node.properties["metric_id"] === "billing_currency_amount")
  if (!billing) throw new Error("Missing billing metric")
  billing.properties["value"] = 0
  expect((await validate(zeroFilled)).conforms).toBe(false)

  const nonnumeric = load()
  const measured = nonnumeric.nodes.find(node => node.properties["standard_graph_role"] === "RCM_METRIC" && node.properties["measurement_status"] === "MEASURED")
  if (!measured) throw new Error("Missing measured metric")
  measured.properties["value"] = true
  expect((await validate(nonnumeric)).conforms).toBe(false)

  const promoted = load()
  const metric = promoted.nodes.find(node => node.properties["standard_graph_role"] === "RCM_METRIC")
  if (!metric) throw new Error("Missing metric")
  metric.properties["authority_class"] = "USER_PRIMARY"
  expect((await validate(promoted)).conforms).toBe(false)
}, 30000)

it("binds every declared local source byte and registers the workspace entry", () => {
  for (const binding of load().artifact_bindings) expect(kgSha256(bytes(binding.path))).toBe(binding.sha256)
  const workspace: { entries: Array<{ id: string; bundle: string; queries: Array<{ id: string }> }> } = JSON.parse(bytes("ontology/workspace/HSWM_WORKSPACE.v1.json").toString())
  const entry = workspace.entries.find(candidate => candidate.id === "routing-cost-measurement")
  expect(entry).toMatchObject({ bundle: graph })
  expect(entry?.queries.map(query => query.id)).toEqual(["run", "segments", "metrics", "savings", "availability"])
})

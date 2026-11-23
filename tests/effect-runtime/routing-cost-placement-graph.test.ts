import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }
type Bundle = Mutable<KgBundle>
const root = resolve(import.meta.dirname, "../..")
const graph = "ontology/development/HSWM_ROUTING_COST_PLACEMENT_2026-11-22.v1.json"
const queryRoot = "ontology/queries/hswm_routing_cost_placement_2026-11-22"
const bytes = (path: string) => readFileSync(resolve(root, path))
const load = (): Bundle => JSON.parse(bytes(graph).toString())
const project = (bundle: Bundle) => Either.getOrThrowWith(
  compileKgBundle([{ sourceId: "routing-placement", rawBytes: Buffer.from(JSON.stringify(bundle)) }], "v2"), error => error)
const validate = (bundle: Bundle) => Effect.runPromise(validateKgShacl(project(bundle), bytes(`${queryRoot}/shapes.ttl`)))
const query = async (name: string) => {
  const result = await Effect.runPromise(queryKgBundle(project(load()), bytes(`${queryRoot}/${name}.rq`).toString()))
  if (typeof result === "boolean") throw new Error("Expected SELECT results")
  return result.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value?.["value"] ?? null])))
}

it("returns candidate-specific conjunctive requirements and current blocked placement", async () => {
  const bundle = load()
  expect((await validate(bundle)).conforms).toBe(true)
  expect((await Effect.runPromise(validateKgShacl(project(bundle), bytes("schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl")))).conforms).toBe(true)
  const requirements = await query("requirements")
  const candidates = await query("candidates")
  const intents = await query("intents")
  expect(new Set(requirements.map(row => row["candidate"]))).toEqual(new Set(["dev01-hswm-native", "dgx-qwen-receiver"]))
  expect(requirements.filter(row => row["candidate"] === "dev01-hswm-native").map(row => row["kind"])).toEqual(expect.arrayContaining(["CPU", "RAM", "STORAGE", "MODEL", "SCOPE"]))
  expect(candidates.find(row => row["candidate"] === "dev01-hswm-native")?.["candidateStatus"]).toBe("NOT_ELIGIBLE")
  expect(candidates.find(row => row["candidate"] === "dgx-qwen-receiver")?.["candidateStatus"]).toBe("NOT_ELIGIBLE")
  expect(candidates.find(row => row["candidate"] === "dgx-qwen-receiver" && row["observation"] === "dgx-receiver-20261122")?.["observationStatus"]).toBe("STALE")
  expect(intents).toEqual([expect.objectContaining({ intent: "hswm-resume-e4256", status: "WAITING", originalResponses: "78", remainingCalls: "42", newCalls: "0" })])
})

it("rejects a candidate promoted while its own requirements remain unmet", async () => {
  const mismatch = load()
  const dgx = mismatch.nodes.find(node => node.properties["standard_graph_role"] === "RCP_CANDIDATE" && node.properties["candidate_id"] === "dgx-qwen-receiver")
  if (!dgx) throw new Error("Missing DGX candidate")
  dgx.properties["candidate_status"] = "ELIGIBLE"
  expect((await validate(mismatch)).conforms).toBe(false)
}, 30000)

it("rejects duplicate requirement kinds within one candidate", async () => {
  const mismatch = load()
  const requirement = mismatch.nodes.find(node => node.properties["standard_graph_role"] === "RCP_REQUIREMENT" && node.properties["candidate_id"] === "dev01-hswm-native" && node.properties["requirement_kind"] === "RAM")
  if (!requirement) throw new Error("Missing RAM requirement")
  requirement.properties["requirement_kind"] = "CPU"
  expect((await validate(mismatch)).conforms).toBe(false)
}, 30000)

it("rejects eligible placement without an eligible client", async () => {
  const mismatch = load()
  const placement = mismatch.nodes.find(node => node.properties["standard_graph_role"] === "RCP_PLACEMENT")
  if (!placement) throw new Error("Missing placement")
  placement.properties["placement_status"] = "ELIGIBLE"
  expect((await validate(mismatch)).conforms).toBe(false)
}, 30000)

it("binds every declared source byte and registers the placement entry", () => {
  for (const binding of load().artifact_bindings) expect(kgSha256(bytes(binding.path))).toBe(binding.sha256)
  const workspace: { entries: Array<{ id: string; bundle: string; queries: Array<{ id: string }> }> } = JSON.parse(bytes("ontology/workspace/HSWM_WORKSPACE.v1.json").toString())
  const entry = workspace.entries.find(candidate => candidate.id === "routing-cost-placement")
  expect(entry).toMatchObject({ bundle: graph })
  expect(entry?.queries.map(query => query.id)).toEqual(["requirements", "candidates", "intents"])
})

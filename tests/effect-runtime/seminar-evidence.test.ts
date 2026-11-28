import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle, kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle, validateKgShacl } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const queryDir = resolve(root, "ontology/queries/hswm_seminar_research_evidence")
const source = readFileSync(resolve(root, "ontology/development/HSWM_SEMINAR_RESEARCH_EVIDENCE.v2.json"))
const commanderContractBytes = readFileSync(resolve(queryDir, "commander-mapping.v1.json"))
const project = (rawBytes: Uint8Array) =>
  Either.getOrThrow(compileKgBundle([{ sourceId: "seminar-evidence", rawBytes }], "v2"))

type CommanderMappingContract = {
  readonly mapping_attribution: string
  readonly source: { readonly uri: string; readonly sha256: string }
  readonly mappings: readonly {
    readonly method_uid: string
    readonly primary_commander_uid: string
    readonly support_commander_uids: readonly string[]
  }[]
}
const commanderContract = JSON.parse(commanderContractBytes.toString()) as CommanderMappingContract

const assertCommanderMappingContract = (bundle: KgBundle) => {
  expect(commanderContract.mapping_attribution).toBe("SECONDARY_AI")
  expect(commanderContract.source.sha256).toBe("2c21c3de59d45eb777493070c6483f65726dbe6ab3a2b21a03de4c1e1ec6a901")
  expect(bundle.artifact_bindings.find(binding => binding.path === "ontology/queries/hswm_seminar_research_evidence/commander-mapping.v1.json")?.sha256).toBe(kgSha256(commanderContractBytes))
  const nodes = new Map(bundle.nodes.map(node => [node.uid, node]))
  const mappings = bundle.relations.filter(edge => edge.scope === "METHOD_COMMANDER_INTERPRETATION")
  for (const expected of commanderContract.mappings) {
    const method = nodes.get(expected.method_uid)
    const primary = nodes.get(expected.primary_commander_uid)
    if (!method || !primary) throw new Error("missing commander contract endpoint")
    expect(method.properties["mapping_attribution"]).toBe(commanderContract.mapping_attribution)
    expect(primary.properties["commander_name"]).toBe(method.properties["primary_commander"])
    expect(primary.properties["source_uri"]).toBe(commanderContract.source.uri)
    expect(primary.properties["source_sha256"]).toBe(commanderContract.source.sha256)
    const actual = mappings.filter(edge => edge.from_uid === expected.method_uid)
    expect(actual.filter(edge => edge.type === "REPRESENTS").map(edge => edge.to_uid)).toEqual([expected.primary_commander_uid])
    expect(actual.filter(edge => edge.type === "SUPPORTS").map(edge => edge.to_uid).sort()).toEqual([...expected.support_commander_uids].sort())
    expect(actual.every(edge => edge.authority_class === "SECONDARY_AI" && edge.status === "PROPOSED")).toBe(true)
  }
  expect(new Set(commanderContract.mappings.map(mapping => mapping.primary_commander_uid)).size).toBe(7)
}

it("retrieves all seven practices and distinguishes representative from supporting tool-connection roles", async () => {
  const result = await Effect.runPromise(queryKgBundle(project(source), readFileSync(resolve(queryDir, "methods.rq"), "utf8")))
  if (typeof result === "boolean") throw new Error("Expected SELECT results")
  expect(new Set(result.map(row => row["methodNo"]?.["value"]))).toEqual(new Set(["1", "2", "3", "4", "5", "6", "7"]))
  const toolRoles = result.filter(row => row["methodNo"]?.["value"] === "2")
  expect(new Set(toolRoles.map(row => row["representative"]?.["value"]))).toEqual(new Set(["하데스"]))
  expect(new Set(toolRoles.map(row => row["support"]?.["value"]))).toEqual(new Set(["롱기누스", "재배맨"]))
})

it("keeps the source-pinned representative and supporting commander roles distinct", async () => {
  const shapes = readFileSync(resolve(queryDir, "shapes.roles.ttl"))
  const check = (bytes: Uint8Array) => Effect.runPromise(validateKgShacl(project(bytes), shapes))
  const standardShapes = readFileSync(resolve(root, "schemas/HSWM_KG_BUNDLE_RDF_PROJECTION_SHACL_1_0_V2.ttl"))
  expect((await Effect.runPromise(validateKgShacl(project(source), standardShapes))).conforms).toBe(true)
  expect((await check(source)).conforms).toBe(true)
  const original: KgBundle = JSON.parse(source.toString())
  assertCommanderMappingContract(original)
  const swapped = {
    ...original,
    relations: original.relations.map(edge => edge.from_uid !== "sym:Concept:seminar-method-02-agent-native-tools"
      ? edge
      : edge.to_uid === "sym:Concept:commander-hades-seminar-20261119"
        ? { ...edge, type: "SUPPORTS" }
        : edge.to_uid === "sym:Concept:commander-longinus-seminar-20261119"
          ? { ...edge, type: "REPRESENTS" }
          : edge)
  }
  expect((await check(Buffer.from(JSON.stringify(swapped)))).conforms).toBe(false)
  expect(() => assertCommanderMappingContract(swapped)).toThrow()
  const hades = "sym:Concept:commander-hades-seminar-20261119"
  const longinus = "sym:Concept:commander-longinus-seminar-20261119"
  const worldData = "sym:Concept:seminar-method-03-world-data-binding"
  const tools = "sym:Concept:seminar-method-02-agent-native-tools"
  const coordinated = {
    ...swapped,
    nodes: original.nodes.map(node => node.uid === tools || node.uid === worldData
      ? { ...node, properties: { ...node.properties, primary_commander: node.uid === tools ? "롱기누스" : "하데스" } }
      : node),
    relations: swapped.relations.map(edge => edge.from_uid === worldData && edge.to_uid === longinus
      ? { ...edge, to_uid: hades }
      : edge)
  }
  expect((await check(Buffer.from(JSON.stringify(coordinated)))).conforms).toBe(false)
  expect(() => assertCommanderMappingContract(coordinated)).toThrow()
  const renamed = {
    ...original,
    nodes: original.nodes.map(node => node.uid === "sym:Concept:seminar-method-02-agent-native-tools"
      ? { ...node, properties: { ...node.properties, primary_commander: "롱기누스" } }
      : node)
  }
  expect((await check(Buffer.from(JSON.stringify(renamed)))).conforms).toBe(false)
  expect(() => assertCommanderMappingContract(renamed)).toThrow()
  const wrongProvenance = {
    ...original,
    nodes: original.nodes.map(node => node.uid === "sym:Concept:commander-hades-seminar-20261119"
      ? { ...node, properties: { ...node.properties, source_sha256: "0".repeat(64) } }
      : node)
  }
  expect((await check(Buffer.from(JSON.stringify(wrongProvenance)))).conforms).toBe(false)
  expect(() => assertCommanderMappingContract(wrongProvenance)).toThrow()
  const missingSupportRelations = original.relations.filter(edge =>
    !(edge.from_uid === "sym:Concept:seminar-method-02-agent-native-tools"
      && edge.to_uid === "sym:Concept:commander-jaebaeman-seminar-20261119"))
  const missingSupport = {
    ...original,
    expected_counts: { ...original.expected_counts, relations: missingSupportRelations.length },
    relations: missingSupportRelations
  }
  expect((await check(Buffer.from(JSON.stringify(missingSupport)))).conforms).toBe(false)
  expect(() => assertCommanderMappingContract(missingSupport)).toThrow()
  const relations = original.relations.map(edge => edge.scope === "METHOD_COMMANDER_INTERPRETATION"
    ? { ...edge, authority_class: "USER_PRIMARY" } : edge)
  const promoted = Buffer.from(JSON.stringify({ ...original, relations }))
  expect((await check(promoted)).conforms).toBe(false)
})

it("retains the inputs of the November 19 reproduction byte for byte", () => {
  expect(kgSha256(readFileSync(resolve(root, "ontology/development/HSWM_SEMINAR_RESEARCH_EVIDENCE.v1.json"))))
    .toBe("6c2ec4d8ebfecae75105923cba484b29c8f925f4cd330906647fd28ed7b9fffa")
  expect(kgSha256(readFileSync(resolve(queryDir, "shapes.ttl"))))
    .toBe("88d6ff8b50a69fea436cf1b0681f0212d4fb393347f782d377700c6a917c9a8c")
})

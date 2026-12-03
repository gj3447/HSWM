import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { compileKgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { queryKgBundle } from "../../src/hswm/effect-runtime/src/native-kg-standards.js"

const root = resolve(import.meta.dirname, "../..")
const projection = Either.getOrThrowWith(compileKgBundle([{ sourceId: "abstract-algebra",
  rawBytes: readFileSync(resolve(root, "ontology/development/HSWM_ABSTRACT_ALGEBRA_2026-12-03.v1.json")) }], "v2"), e => e)
const ids = async (query: string) => {
  const rows = await Effect.runPromise(queryKgBundle(projection, query))
  if (typeof rows === "boolean") throw new Error("Expected SELECT")
  return rows.map(r => r["id"]?.["value"])
}
const head = `PREFIX p: <https://hswm.invalid/kg-bundle-rdf/v1/prop/>
PREFIX role: <https://hswm.invalid/kg-bundle-rdf/v1/role/>
SELECT ?id ?priority WHERE { ?u a role:AA_USE ; p:use_id ?id ; p:priority ?priority . }`

it("keeps an explicit ORDER BY, including numeric and descending keys", async () => {
  const byPriority = await ids(`${head} ORDER BY ?priority ?id`)
  expect(byPriority.slice(0, 4)).toEqual(["U1", "U3", "U4", "U2"])
  expect(await ids(`${head} ORDER BY DESC(?id)`)).toEqual([...byPriority].sort().reverse())
})

it("sorts by canonical JSON when the query has no ORDER BY, and ignores ORDER BY inside comments or strings", async () => {
  const canonical = await ids(head)
  expect(canonical).toEqual(["U1", "U10", "U11", "U12", "U2", "U3", "U4", "U5", "U6", "U7", "U8", "U9"])
  expect(await ids(`# ORDER BY ?priority\n${head}`)).toEqual(canonical)
  expect(await ids(head.replace("WHERE {", `WHERE { FILTER("ORDER BY" != "") `))).toEqual(canonical)
})

it("orders derived XSD numeric literals by value, which the engine treats as incomparable", async () => {
  const q = `PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?id ?n WHERE { VALUES (?id ?n) { ("a" "10"^^xsd:nonNegativeInteger) ("b" "9"^^xsd:nonNegativeInteger) ("c" "2"^^xsd:nonNegativeInteger) } }`
  expect(await ids(`${q} ORDER BY ?n`)).toEqual(["c", "b", "a"])
  expect(await ids(`${q} ORDER BY DESC(?n)`)).toEqual(["a", "b", "c"])
})

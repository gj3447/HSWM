import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { test } from "node:test"
import { auditFrozenRoutingBatches } from "./routing-frozen-batch-audit.mjs"

const hash = value => value.repeat(64)
const design = () => ({
  study: { plan: { cases: [{}, {}, {}] } },
  rehearsal: { batches: [{ start: 0, cases: 2, stateSha256: hash("a") }, { start: 2, cases: 1, stateSha256: hash("b") }] }
})
const fixture = async t => {
  const directory = await mkdtemp(join(tmpdir(), "frozen-routing-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await Promise.all(["batch-0", "batch-2"].map(name => mkdir(join(directory, name))))
  return directory
}
const result = (id, nativeSubmissions = 0) => ({
  result: { stateSha256: hash(id), journalHeadSha256: hash("c"), stateRevision: 3, atoms: 5 },
  reads: { nativeSubmissions }
})

test("checks every frozen batch in order and accounts for the whole cohort", async t => {
  const directory = await fixture(t), order = []
  const checked = await auditFrozenRoutingBatches(directory, design(), async path => {
    const name = basename(path)
    order.push(name)
    return result(name === "batch-0" ? "a" : "b")
  })
  assert.deepEqual(order, ["batch-0", "batch-2"])
  assert.equal(checked.cases, 3)
  assert.equal(checked.atoms, 10)
  assert.equal(checked.batches.length, 2)
  assert.equal(checked.nativeSubmissions, 0)
})

test("rejects a later changed graph, failed native read or reported write", async t => {
  const directory = await fixture(t)
  const second = reader => path => basename(path) === "batch-0" ? Promise.resolve(result("a")) : reader()
  for (const bad of [
    async () => result("f"),
    async () => result("b", 1),
    async () => { throw Error("native record changed") }
  ]) await assert.rejects(auditFrozenRoutingBatches(directory, design(), second(bad)), /batch 2/)
})

test("requires an exact plain directory inventory and contiguous plan before asking the native reader", async t => {
  const directory = await fixture(t)
  const broken = design()
  broken.rehearsal.batches[1].start = 1
  const noRead = async () => assert.fail("invalid plan must not ask for a graph")
  await assert.rejects(auditFrozenRoutingBatches(directory, broken, noRead), /order or size/)
  await symlink(join(directory, "batch-2"), join(directory, "additional"))
  await assert.rejects(auditFrozenRoutingBatches(directory, design(), noRead), /inventory/)
})

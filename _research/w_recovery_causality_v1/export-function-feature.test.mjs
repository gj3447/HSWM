import assert from "node:assert/strict"
import test from "node:test"
import { spawnSync } from "node:child_process"
import { exportFeatures } from "./export-function-feature.mjs"

test("recognizes direct top-level functions including default, async and generator declarations", () => {
  for (const text of ["export function f() {}", "export default function* () {}", "export async function f() {}"])
    assert.deepEqual(exportFeatures(text), { exportInCjs:1, inside:0, directFunction:1 })
})
test("does not promote an export list, arrow, comment or template into a function declaration", () => {
  for (const source of ["function f() {}\nexport { f };", "export const f = () => 1;", "/*\nexport function f() {}\n*/"])
    assert.equal(exportFeatures(source).directFunction,0)
  assert.deepEqual(exportFeatures(String.fromCharCode(96)+"\nexport function f() {}\n"+String.fromCharCode(96)), {
    exportInCjs:1, inside:1, directFunction:0
  })
})
test("the registered feature can be present on a source that fails the independent module check", () => {
  const source = "export function f(x,x) {}"
  assert.equal(exportFeatures(source).directFunction,1)
  const checked = spawnSync(process.execPath, ["--check","--input-type=module","-"], {input:source,env:{}})
  assert.equal(checked.status,1)
  assert.match(checked.stderr.toString(),/SyntaxError:/)
})

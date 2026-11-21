import { strict as assert } from "node:assert"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const directory = await mkdtemp(join(tmpdir(), "hswm-transport-clock-"))
const output = join(directory, "clock.json")
const observer = join(process.cwd(), "_research/completion_evidence_learning_v1/routing-cost-transport-clock.mjs")
const source = `
  import { channel } from "node:diagnostics_channel";
  const request = { origin: "http://127.0.0.1:18801", path: "/v1/chat/completions", method: "POST" };
  channel("undici:request:create").publish({ request });
  channel("undici:request:headers").publish({ request, response: { statusCode: 200 } });
  channel("undici:request:trailers").publish({ request });
  channel("undici:request:create").publish({ request: { origin: "https://outside.example", path: "/v1/chat/completions", method: "POST" } });
`
const run = spawnSync(process.execPath, ["--import", observer, "--input-type=module", "--eval", source], {
  env: { ...process.env, HSWM_TRANSPORT_CLOCK_OUTPUT: output }, encoding: "utf8",
})
assert.equal(run.status, 0, run.stderr)
const report = JSON.parse(await readFile(output, "utf8"))
assert.equal(report.records.length, 1)
assert.equal(report.records[0].path, "/v1/chat/completions")
assert.equal(report.records[0].statusCode, 200)
assert.ok(report.records[0].headers && report.records[0].complete)
await rm(directory, { recursive: true, force: true })
console.log("passive transport clock records loopback diagnostics without a request")

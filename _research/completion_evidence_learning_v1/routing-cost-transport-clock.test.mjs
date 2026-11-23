import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { once } from "node:events"
import { channel } from "node:diagnostics_channel"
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
  channel("hswm:routing-transport-wire").publish({
    path: "/v1/chat/completions", arm: "always_reasoned", number: 2, label: "test-reasoned", requestSha256: "a".repeat(64)
  });
  channel("undici:request:create").publish({ request });
  for (const text of ["part A", "part B"]) {
    channel("undici:request:bodyChunkSent").publish({ request, chunk: new TextEncoder().encode(text) });
  }
  channel("undici:request:bodySent").publish({ request });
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
assert.equal(report.contract, "hswm-routing-cost-transport-clock/v2")
assert.deepEqual(report.records[0].wire, {
  arm: "always_reasoned", number: 2, label: "test-reasoned", requestSha256: "a".repeat(64)
})
assert.equal(report.records[0].bodySha256, createHash("sha256").update("part Apart B").digest("hex"))
assert.ok(!JSON.stringify(report).includes("part A"))

const chunks = []
const bodySent = ({ chunk }) => chunks.push(Buffer.from(chunk))
const diagnostic = channel("undici:request:bodyChunkSent")
const server = createServer((request, response) => {
  request.resume()
  request.on("end", () => response.end("{}"))
})
server.listen(0, "127.0.0.1")
await once(server, "listening")
diagnostic.subscribe(bodySent)
try {
  const payload = Uint8Array.from(Buffer.from('{"fixture":true}'))
  const url = `http://127.0.0.1:${server.address().port}/offline-fixture`
  const res = await fetch(url, { method: "POST", body: payload })
  await res.text()
  assert.ok(Buffer.concat(chunks).equals(Buffer.from(payload)))
} finally {
  diagnostic.unsubscribe(bodySent)
  await new Promise(resolve => server.close(resolve))
}
await rm(directory, { recursive: true, force: true })
console.log("passive transport clock records loopback diagnostics without a request")

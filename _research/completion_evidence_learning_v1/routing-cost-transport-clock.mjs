/**
 * Passive Undici transport observer for one live-routing-cost Node process.
 *
 * Load with Node's --import flag and set HSWM_TRANSPORT_CLOCK_OUTPUT to a new
 * path inside the managed artifact directory.  It subscribes only to Undici
 * diagnostics events, makes no request, and records only timing, routing wire
 * identity and streaming body digests. It persists no body contents or headers.
 */
import { createHash } from "node:crypto"
import { channel } from "node:diagnostics_channel"
import { realpathSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, resolve } from "node:path"
import { performance } from "node:perf_hooks"

const output = process.env.HSWM_TRANSPORT_CLOCK_OUTPUT
if (!output || !isAbsolute(output)) throw new Error("HSWM_TRANSPORT_CLOCK_OUTPUT must be an absolute new artifact path")

const parent = realpathSync(dirname(output))
const target = resolve(output)
if (!target.startsWith(parent + "/")) throw new Error("transport clock output must be inside its resolved parent")

const startedMonotonicMs = performance.now()
const records = new WeakMap()
const completed = []
const pendingWires = new Map()

const endpoint = request => {
  const origin = String(request?.origin ?? "")
  const path = String(request?.path ?? "").split("?", 1)[0]
  const method = String(request?.method ?? "")
  if (origin !== "http://127.0.0.1:18801") return null
  if (path !== "/v1/models" && path !== "/tokenize" && path !== "/v1/chat/completions") return null
  return { method, path }
}

const stamp = () => ({ utc: new Date().toISOString(), monotonicMs: Number((performance.now() - startedMonotonicMs).toFixed(3)) })

channel("hswm:routing-transport-wire").subscribe(({ path, arm, number, label, requestSha256 }) => {
  if (!["/tokenize", "/v1/chat/completions"].includes(path) || !["always_reasoned", "fixed_router"].includes(arm) ||
    !Number.isSafeInteger(number) || number < 1 || typeof label !== "string" || !/^[a-f0-9]{64}$/.test(requestSha256)) return
  pendingWires.set(path, { arm, number, label, requestSha256 })
})

channel("undici:request:create").subscribe(({ request }) => {
  const route = endpoint(request)
  if (route === null) return
  const wire = route.method === "POST" ? pendingWires.get(route.path) ?? null : null
  if (wire !== null) pendingWires.delete(route.path)
  const record = { ...route, wire, bodySha256: null, created: stamp(), headers: null, complete: null, error: null, statusCode: null }
  records.set(request, { record, body: route.method === "POST" ? createHash("sha256") : null, hasChunks: false })
  completed.push(record)
})
channel("undici:request:bodyChunkSent").subscribe(({ request, chunk }) => {
  const state = records.get(request)
  if (!state?.body || !ArrayBuffer.isView(chunk)) return
  state.body.update(chunk)
  state.hasChunks = true
})
channel("undici:request:bodySent").subscribe(({ request }) => {
  const state = records.get(request)
  if (!state?.body) return
  if (state.hasChunks) state.record.bodySha256 = state.body.digest("hex")
  state.body = null
})
channel("undici:request:headers").subscribe(({ request, response }) => {
  const record = records.get(request)?.record
  if (!record) return
  record.headers = stamp()
  if (Number.isInteger(response?.statusCode)) record.statusCode = response.statusCode
})
channel("undici:request:trailers").subscribe(({ request }) => {
  const record = records.get(request)?.record
  if (record) record.complete = stamp()
})
channel("undici:request:error").subscribe(({ request, error }) => {
  const record = records.get(request)?.record
  if (record) record.error = { ...stamp(), code: typeof error?.code === "string" ? error.code : null, name: typeof error?.name === "string" ? error.name : "Error" }
})

process.once("exit", () => {
  const report = {
    contract: "hswm-routing-cost-transport-clock/v2",
    scope: "PASSIVE_LOOPBACK_UNDICI_TIMING_AND_SENT_BODY_DIGESTS",
    startedAt: new Date(Date.now() - performance.now() + startedMonotonicMs).toISOString(),
    finishedAt: new Date().toISOString(),
    records: completed,
    limitation: "headers records response headers received, complete records trailers received. Missing events remain null. This is client-process transport timing, not provider compute, energy, billing, or host-wide latency.",
  }
  writeFileSync(target, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 })
})

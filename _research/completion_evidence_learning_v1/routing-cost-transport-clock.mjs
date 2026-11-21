/**
 * Passive Undici transport observer for one live-routing-cost Node process.
 *
 * Load with Node's --import flag and set HSWM_TRANSPORT_CLOCK_OUTPUT to a new
 * path inside the managed artifact directory.  It subscribes only to Undici
 * diagnostics events, makes no request, and writes no bodies, headers, prompts,
 * responses, credentials, or query text.
 */
import { channel } from "node:diagnostics_channel"
import { mkdirSync, realpathSync, writeFileSync } from "node:fs"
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

const endpoint = request => {
  const origin = String(request?.origin ?? "")
  const path = String(request?.path ?? "").split("?", 1)[0]
  const method = String(request?.method ?? "")
  if (origin !== "http://127.0.0.1:18801") return null
  if (path !== "/v1/models" && path !== "/tokenize" && path !== "/v1/chat/completions") return null
  return { method, path }
}

const stamp = () => ({ utc: new Date().toISOString(), monotonicMs: Number((performance.now() - startedMonotonicMs).toFixed(3)) })

const capture = request => {
  const existing = records.get(request)
  if (existing) return existing
  const route = endpoint(request)
  if (!route) return null
  const record = { ...route, created: stamp(), headers: null, complete: null, error: null, statusCode: null }
  records.set(request, record)
  completed.push(record)
  return record
}

channel("undici:request:create").subscribe(({ request }) => { capture(request) })
channel("undici:request:headers").subscribe(({ request, response }) => {
  const record = capture(request)
  if (!record) return
  record.headers = stamp()
  if (Number.isInteger(response?.statusCode)) record.statusCode = response.statusCode
})
channel("undici:request:trailers").subscribe(({ request }) => {
  const record = capture(request)
  if (record) record.complete = stamp()
})
channel("undici:request:error").subscribe(({ request, error }) => {
  const record = capture(request)
  if (record) record.error = { ...stamp(), code: typeof error?.code === "string" ? error.code : null, name: typeof error?.name === "string" ? error.name : "Error" }
})

process.once("exit", () => {
  const report = {
    contract: "hswm-routing-cost-transport-clock/v1",
    scope: "PASSIVE_LOOPBACK_UNDICI_EVENT_TIMING",
    startedAt: new Date(Date.now() - performance.now() + startedMonotonicMs).toISOString(),
    finishedAt: new Date().toISOString(),
    records: completed,
    limitation: "headers records response headers received, complete records trailers received. Missing events remain null. This is client-process transport timing, not provider compute, energy, billing, or host-wide latency.",
  }
  writeFileSync(target, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 })
})

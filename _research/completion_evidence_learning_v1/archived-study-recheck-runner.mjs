/** Run the archived checker without rewriting its registered path or source bytes. */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire, registerHooks, syncBuiltinESMExports } from "node:module"
import { Socket } from "node:net"
import { isAbsolute, relative, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const config = JSON.parse(await readFile(process.argv[2], "utf8"))
assert.equal(process.version, config.nodeVersion, "Use the archived Node version")
const moduleReads = new Set()
const withinMirror = path => {
  const rel = relative(config.mirror, path)
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)
}
registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const path = fileURLToPath(url)
      assert.ok(withinMirror(path), `Unexpected module outside restored archive: ${path}`)
      moduleReads.add(path)
    } else assert.ok(url.startsWith("node:"), `Unexpected module URL: ${url}`)
    return nextLoad(url, context)
  }
})

const socketsDisabled = () => { throw new Error("Network disabled during archived study recheck") }
globalThis.fetch = socketsDisabled
Socket.prototype.connect = socketsDisabled

// Historical pins use the old checkout's absolute paths. The checker reads
// exact verified bytes from the mirror while evidence paths remain untouched.
const fs = createRequire(import.meta.url)("node:fs/promises")
const originalRead = fs.readFile
const usedPins = new Set()
fs.readFile = function(path, options) {
  const archived = typeof path === "string" ? config.pins[path] : undefined
  if (archived !== undefined) usedPins.add(path)
  return originalRead(archived ?? path, options)
}
syncBuiltinESMExports()

const { Effect } = await import(pathToFileURL(resolve("src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js")))
const { check } = await import(pathToFileURL(config.check))
const audit = await Effect.runPromise(check(config.study))
const result = { audit, verifiedReadPins: usedPins.size }
if (config.activationEffects !== undefined || config.explorationSupport !== undefined) {
  assert.deepEqual(audit, config.expectedAudit, "Replayed native result differs from archived check")
}
if (config.activationEffects !== undefined) {
  const { auditActivationEffects } = await import(pathToFileURL(config.activationEffects))
  result.activationEffects = await Effect.runPromise(auditActivationEffects(config.study))
}
if (config.explorationSupport !== undefined) {
  const { auditExplorationSupport } = await import(pathToFileURL(config.explorationSupport))
  result.explorationSupport = await Effect.runPromise(auditExplorationSupport(config.study))
}
console.log(JSON.stringify({ ...result, loadedFilesInsideMirror: moduleReads.size }))

/** Read the durable suffix boundary before another provider request is eligible. */
import { randomUUID } from 'node:crypto'
import { link, open, readFile, readdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { canonical, sha256 } from './domain.mts'
import { actualTokens } from './guards.mts'

const arms = ['always_reasoned', 'fixed_router']
const parts = ['tokens.json', 'request.json', 'request.body', 'response.json', 'response.body']
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
const same = (a, b) => canonical(a) === canonical(b)
const count = value => Number.isSafeInteger(value) && value >= 0
const files = async path => {
  const entries = await readdir(path, { withFileTypes: true })
  need(entries.every(entry => entry.isFile()), 'Suffix evidence directories require regular files')
  return entries.map(entry => entry.name).sort()
}
export const resumeEventName = (sequence, arm, caseId) => `${String(sequence).padStart(3, '0')}-${arm}-${caseId}.json`

export async function publishResumeEvent(path, event) {
  const directory = dirname(path)
  const pending = join(dirname(directory), `.resume-event-${randomUUID()}`)
  const handle = await open(pending, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(JSON.stringify(event, null, 2) + '\n')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await link(pending, path)
    const parent = await open(directory, 'r')
    try { await parent.sync() } finally { await parent.close() }
  } finally {
    await unlink(pending)
  }
}

const eventTimingIsValid = event => event.recoveredFrom === 'VERIFIED_EXISTING_NATIVE_ROW'
  ? event.startUtcMs === null && event.monotonicElapsedMs === null && event.route?.elapsedMs === null
  : event.recoveredFrom === undefined && count(event.startUtcMs) &&
    Number.isFinite(event.monotonicElapsedMs) && event.monotonicElapsedMs >= 0

async function addRecordedRow(workRoot, state, item, operator, expectedDigest) {
  const { arm, c } = item
  const label = `${c.id}-${operator}`
  const row = await readJson(join(workRoot, 'rows', `${label}.json`))
  const rowSha256 = sha256(canonical(row))
  need((expectedDigest === undefined || rowSha256 === expectedDigest) && row.caseId === c.id && row.label === label &&
    row.panel === c.panel && row.split === c.split && row.operator === operator &&
    Array.isArray(row.wireIds) && [1, 2].includes(row.wireIds.length) && Array.isArray(row.stages) &&
    row.stages.length === row.wireIds.length && count(row.tokens),
  `Persisted row differs from its ${expectedDigest === undefined ? 'locked treatment' : 'event'}: ${arm}`)
  for (const wire of row.wireIds) {
    need(wire === state.wires.length + 1, `Wire sequence overlaps or skips a response for ${arm}`)
    state.wires.push(wire)
  }
  state.rows.push(row)
  return { row, rowSha256 }
}

/** All evidence here is from an already captured prefix, not a provider probe. */
export async function verifyResumePrefix(root, queue, children, operatorFor, { allowRecordedNext = false } = {}) {
  const eventRoot = join(root, 'resume-events')
  const names = await files(eventRoot)
  need(names.length <= queue.length, 'Suffix has more events than locked treatments')
  const byArm = Object.fromEntries(arms.map(arm => [arm, { rows: [], wires: [], tokens: 0, wireDigests: [] }]))
  const events = []
  for (const [sequence, name] of names.entries()) {
    const item = queue[sequence]
    const { arm, c, originalIndex } = item
    const operator = operatorFor(item)
    const label = `${c.id}-${operator}`
    need(name === resumeEventName(sequence, arm, c.id), `Event files do not form the ordered suffix at position ${sequence}`)
    const event = await readJson(join(eventRoot, name))
    need(event.sequence === sequence && event.originalIndex === originalIndex && event.arm === arm && event.caseId === c.id &&
      event.label === label && event.operator === operator && event.route?.selectedOperator === operator &&
      eventTimingIsValid(event) && typeof event.rowSha256 === 'string' && /^[a-f0-9]{64}$/.test(event.rowSha256) &&
      event.reads?.nativeSubmissions === 0, `Event differs from the locked treatment at position ${sequence}`)
    await addRecordedRow(children[arm].workRoot, byArm[arm], item, operator, event.rowSha256)
    events.push(event)
  }

  let candidate = null
  if (allowRecordedNext && queue.length > events.length) {
    const item = queue[events.length]
    const { arm, c, originalIndex } = item
    const operator = operatorFor(item), workRoot = children[arm].workRoot
    const label = `${c.id}-${operator}`
    if ((await files(join(workRoot, 'rows'))).includes(`${label}.json`)) {
      const { rowSha256 } = await addRecordedRow(workRoot, byArm[arm], item, operator)
      candidate = { sequence: events.length, originalIndex, arm, caseId: c.id, label, operator, rowSha256 }
    }
  }

  for (const arm of arms) {
    const child = children[arm].workRoot
    const state = byArm[arm]
    const expectedRows = state.rows.map(row => `${row.label}.json`).sort()
    need(same(await files(join(child, 'rows')), expectedRows), `Unbound row or missing committed row for ${arm}`)
    const expectedWires = state.wires.flatMap(id => parts.map(part => `${id}-${part}`)).sort()
    const wireDir = join(child, 'wire')
    const observedWires = await files(wireDir)
    if (!same(observedWires, expectedWires)) {
      const known = new Set(expectedWires)
      const bodies = observedWires.filter(name => !known.has(name) && /^\d+-response\.body$/.test(name)).length
      throw new Error(bodies
        ? `Uncommitted response bodies recorded for ${arm}: ${bodies}`
        : `Partial or uncommitted wire evidence for ${arm}. Request delivery remains unresolved`)
    }
    for (const row of state.rows) {
      let tokens = 0
      for (const id of row.wireIds) {
        const wire = join(wireDir, String(id))
        const bodies = await Promise.all(parts.map(part => readFile(`${wire}-${part}`)))
        const [tokenizer, request, rawRequest, response, rawResponse] = bodies.map(body => JSON.parse(body))
        const promptTokens = tokenizer.count ?? tokenizer.tokens?.length
        need(count(promptTokens) && promptTokens > 0 && response.label === row.label &&
          same(request, rawRequest) && same(response.response, rawResponse), `Raw wire does not match its row in ${arm}: ${id}`)
        tokens += actualTokens(rawResponse)
        state.wireDigests.push(...bodies.map(sha256))
      }
      need(tokens === row.tokens, `Preserved token usage differs for ${arm}: ${row.label}`)
      state.tokens += tokens
    }
  }
  need(same(await files(eventRoot), names), 'Suffix event directory changed during verification')
  return { events, candidate, byArm }
}

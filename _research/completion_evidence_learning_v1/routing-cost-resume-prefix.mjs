/** Read the durable suffix boundary before another provider request is eligible. */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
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

/** All evidence here is from an already captured prefix, not a provider probe. */
export async function verifyResumePrefix(root, queue, children, operatorFor) {
  const eventRoot = join(root, 'resume-events')
  const names = await files(eventRoot)
  need(names.length <= queue.length, 'Suffix has more events than locked treatments')
  const byArm = Object.fromEntries(arms.map(arm => [arm, { rows: [], wires: [], tokens: 0 }]))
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
      count(event.startUtcMs) && Number.isFinite(event.monotonicElapsedMs) && event.monotonicElapsedMs >= 0 &&
      event.reads?.nativeSubmissions === 0, `Event differs from the locked treatment at position ${sequence}`)
    const child = children[arm].workRoot
    const row = await readJson(join(child, 'rows', `${label}.json`))
    need(sha256(canonical(row)) === event.rowSha256 && row.caseId === c.id && row.label === label &&
      row.panel === c.panel && row.split === c.split && row.operator === operator &&
      Array.isArray(row.wireIds) && [1, 2].includes(row.wireIds.length) && Array.isArray(row.stages) &&
      row.stages.length === row.wireIds.length && count(row.tokens), `Persisted row differs from its event: ${arm} position ${sequence}`)
    const state = byArm[arm]
    for (const wire of row.wireIds) {
      need(wire === state.wires.length + 1, `Wire sequence overlaps or skips a response for ${arm}`)
      state.wires.push(wire)
    }
    state.rows.push(row)
    events.push(event)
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
        const [tokenizer, request, rawRequest, response, rawResponse] = await Promise.all(
          parts.map(part => readJson(`${wire}-${part}`)))
        const promptTokens = tokenizer.count ?? tokenizer.tokens?.length
        need(count(promptTokens) && promptTokens > 0 && response.label === row.label &&
          same(request, rawRequest) && same(response.response, rawResponse), `Raw wire does not match its row in ${arm}: ${id}`)
        tokens += actualTokens(rawResponse)
      }
      need(tokens === row.tokens, `Preserved token usage differs for ${arm}: ${row.label}`)
      state.tokens += tokens
    }
  }
  need(same(await files(eventRoot), names), 'Suffix event directory changed during verification')
  return { events, byArm }
}

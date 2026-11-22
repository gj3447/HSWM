/** Read the durable suffix boundary before another provider request is eligible. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, open, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { actualTokens } from './guards.mts'

const arms = ['always_reasoned', 'fixed_router']
const requestParts = ['tokens.json', 'request.json', 'request.body']
const parts = [...requestParts, 'response.json', 'response.body']
const timingPart = 'provider-timing.json'
export const providerTimingContract = 'hswm-direct-provider-wall/v1'
const dispatchPart = 'dispatch-intent.json'
export const dispatchIntentContract = 'hswm-provider-dispatch-intent/v1'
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

async function syncDirectory(path) {
  const handle = await open(path, 'r')
  try { await handle.sync() } finally { await handle.close() }
}

async function syncFile(path, read = false) {
  const handle = await open(path, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const source = await handle.stat({ bigint: true })
    need(source.isFile(), 'Wire or row artifact must be a regular file')
    const bytes = read ? await handle.readFile() : undefined
    await handle.sync()
    const final = await lstat(path, { bigint: true })
    need(final.isFile() && final.dev === source.dev && final.ino === source.ino &&
      final.ctimeNs === source.ctimeNs && final.size === source.size, 'Wire or row artifact changed while synchronizing')
    return bytes
  } finally {
    await handle.close()
  }
}

const syncResponse = (directory, number, providerTiming) => Promise.all(
  ['response.body', 'response.json', ...(providerTiming ? [timingPart] : [])].map(part =>
  syncFile(join(directory, `${number}-${part}`))))

/** Keep the pinned transport and add durability only at the suffix dispatch boundary. */
export function durableCompletionHttp(directory, firstNumber, delegate, confirmScope, dispatchIntent = false) {
  let number = firstNumber
  return { postJson: request => Effect.gen(function* () {
    const id = number++
    yield* Effect.tryPromise({ try: async () => {
      need(count(id) && id > 0, 'Invalid durable wire number')
      if (id !== firstNumber) await syncResponse(directory, id - 1, true)
      const names = await files(directory)
      need(!names.includes(`${id}-response.body`) && !names.includes(`${id}-response.json`) && !names.includes(`${id}-${timingPart}`),
        'A response already exists at the pending wire position')
      const [tokenRecord, envelope, raw] = await Promise.all(requestParts.map(part =>
        syncFile(join(directory, `${id}-${part}`), true)))
      const { count: inputTokens } = JSON.parse(tokenRecord)
      need(raw.equals(Buffer.from(request.body)) && same(JSON.parse(raw), JSON.parse(envelope)) &&
        count(inputTokens) && inputTokens > 0, 'Durable request bytes or token record differ at dispatch')
      await syncDirectory(directory)
    }, catch: error => error instanceof Error ? error : new Error(String(error)) })
    yield* confirmScope()
    if (dispatchIntent) {
      yield* Effect.tryPromise(() => publishResumeRecord(join(directory, `${id}-${dispatchPart}`), {
        contract: dispatchIntentContract, number: id, requestSha256: sha256(request.body)
      }))
      yield* confirmScope()
    }
    const started = performance.now()
    const response = yield* delegate.postJson(request)
    const elapsedMs = performance.now() - started
    yield* Effect.tryPromise(() => writeFile(join(directory, `${id}-${timingPart}`), JSON.stringify({
      contract: providerTimingContract, elapsedMs, requestSha256: sha256(request.body), responseSha256: sha256(response)
    }), { flag: 'wx', mode: 0o600 }))
    return response
  }) }
}

export async function syncCompletedRow(workRoot, label, ids, providerTiming) {
  const wire = join(workRoot, 'wire'), rows = join(workRoot, 'rows')
  await Promise.all([...ids.map(id => syncResponse(wire, id, providerTiming)), syncFile(join(rows, `${label}.json`))])
  await Promise.all([syncDirectory(wire), syncDirectory(rows)])
}

export async function publishResumeRecord(path, value) {
  const directory = dirname(path)
  const pending = join(dirname(directory), `.resume-event-${randomUUID()}`)
  const handle = await open(pending, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await link(pending, path)
    await syncDirectory(directory)
  } finally {
    await unlink(pending)
  }
}

function checkTimingRequest(timing, request) {
  need(timing.contract === providerTimingContract && Number.isFinite(timing.elapsedMs) && timing.elapsedMs >= 0 &&
    timing.requestSha256 === sha256(request) && /^[a-f0-9]{64}$/.test(timing.responseSha256),
  'Direct provider timing does not bind the exact request and response')
}

function checkedTiming(timing, request, response) {
  checkTimingRequest(timing, request)
  need(timing.responseSha256 === sha256(response), 'Direct provider timing does not bind the exact request and response')
  return timing.elapsedMs
}

export async function measuredProviderElapsed(directory, number) {
  const base = join(directory, String(number))
  const [timing, request, response] = await Promise.all([
    readJson(`${base}-${timingPart}`), readFile(`${base}-request.body`), readFile(`${base}-response.body`)
  ])
  return checkedTiming(timing, request, response)
}

function checkDispatchIntent(marker, number, bytes) {
  need(marker.contract === dispatchIntentContract && marker.number === number && marker.requestSha256 === sha256(bytes),
    'Dispatch intent does not bind the exact request')
}

async function readWire(directory, number, label, arm, providerTiming, dispatchIntent) {
  const base = join(directory, String(number))
  const bodies = await Promise.all(parts.map(part => readFile(`${base}-${part}`)))
  const [tokenizer, request, rawRequest, response, rawResponse] = bodies.map(body => JSON.parse(body))
  const promptTokens = tokenizer.count ?? tokenizer.tokens?.length
  need(count(promptTokens) && promptTokens > 0 && response.label === label &&
    same(request, rawRequest) && same(response.response, rawResponse), `Raw wire does not match its row in ${arm}: ${number}`)
  let elapsedMs = response.elapsedMs
  if (providerTiming) {
    const timing = await readFile(`${base}-${timingPart}`)
    elapsedMs = checkedTiming(JSON.parse(timing), bodies[2], bodies[4])
    bodies.push(timing)
  }
  if (dispatchIntent) {
    const marker = await readFile(`${base}-${dispatchPart}`)
    checkDispatchIntent(JSON.parse(marker), number, bodies[2])
    bodies.push(marker)
  }
  return { number, request, requestBody: bodies[2], response, responseBody: bodies[4], elapsedMs,
    tokens: actualTokens(rawResponse), digests: bodies.map(sha256) }
}

async function readUnfinishedDispatch(directory, expected, observed, wireParts, next, arm, number, operator, providerTiming) {
  const label = `${next.c.id}-${operator}`
  const firstNames = wireParts.map(part => `${number}-${part}`)
  const firstComplete = firstNames.every(name => observed.includes(name))
  const first = firstComplete ? await readWire(directory, number, label, arm, providerTiming, true) : null
  const known = firstComplete ? [...expected, ...firstNames] : expected
  const pendingNumber = firstComplete ? number + 1 : number
  const pendingNames = requestParts.map(part => `${pendingNumber}-${part}`)
  const markerName = `${pendingNumber}-${dispatchPart}`
  const markerPresent = observed.includes(markerName)
  const timingName = `${pendingNumber}-${timingPart}`
  const responseName = `${pendingNumber}-response.body`
  const timingPresent = observed.includes(timingName)
  const rawResponsePresent = observed.includes(responseName)
  const wires = first === null ? [] : [first]
  if (first !== null && same(observed, [...known].sort())) {
    return { evidence: 'FIRST_RESPONSE_ONLY', wireNumber: pendingNumber, observedCalls: 1, observedTokens: first.tokens, wires }
  }
  const pendingSet = [...known, ...pendingNames, ...(markerPresent ? [markerName] : []),
    ...(timingPresent ? [timingName] : []), ...(rawResponsePresent ? [responseName] : [])].sort()
  if (!same(observed, pendingSet) || (timingPresent && !markerPresent) || (rawResponsePresent && !timingPresent)) return null
  const [tokenizer, envelope, body] = await Promise.all(pendingNames.map(name => readFile(join(directory, name))))
  const promptTokens = JSON.parse(tokenizer).count
  need(same(JSON.parse(envelope), JSON.parse(body)) && count(promptTokens) && promptTokens > 0,
    'Pending request or tokenizer receipt differs')
  let evidence = 'REQUEST_STORED_NO_DISPATCH_INTENT'
  if (markerPresent) {
    checkDispatchIntent(await readJson(join(directory, markerName)), pendingNumber, body)
    evidence = 'DISPATCH_INTENT_WITHOUT_RESPONSE'
  }
  if (timingPresent) {
    const timing = await readJson(join(directory, timingName))
    checkTimingRequest(timing, body)
    evidence = 'PROVIDER_RETURN_TIMING_ONLY'
    let tokens = 0
    if (rawResponsePresent) {
      const rawResponse = await readFile(join(directory, responseName))
      checkedTiming(timing, body, rawResponse)
      tokens = actualTokens(JSON.parse(rawResponse))
      evidence = 'RESPONSE_BODY_AWAITS_ENVELOPE'
    }
    wires.push({ number: pendingNumber, tokens })
  }
  return {
    evidence, wireNumber: pendingNumber, observedCalls: wires.length,
    observedTokens: wires.reduce((sum, wire) => sum + wire.tokens, 0), requestSha256: sha256(body), wires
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
export async function verifyResumePrefix(root, queue, children, operatorFor, {
  allowRecordedNext = false, allowWireNext = false, providerTiming = false, dispatchIntent = false, inspectDispatch = false
} = {}) {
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

  let wireCandidate = null
  let unfinishedDispatch = null
  const inspectedDirectories = []
  const next = queue[events.length]
  for (const arm of arms) {
    const child = children[arm].workRoot
    const state = byArm[arm]
    const expectedRows = state.rows.map(row => `${row.label}.json`).sort()
    const rowsDir = join(child, 'rows')
    need(same(await files(rowsDir), expectedRows), `Unbound row or missing committed row for ${arm}`)
    const wireParts = [...parts, ...(providerTiming ? [timingPart] : []), ...(dispatchIntent ? [dispatchPart] : [])]
    const expectedWires = state.wires.flatMap(id => wireParts.map(part => `${id}-${part}`)).sort()
    const wireDir = join(child, 'wire')
    const observedWires = await files(wireDir)
    if (inspectDispatch) inspectedDirectories.push([rowsDir, expectedRows], [wireDir, observedWires])
    if (!same(observedWires, expectedWires)) {
      if (inspectDispatch && dispatchIntent && next?.arm === arm && candidate === null) {
        const decoded = await readUnfinishedDispatch(wireDir, expectedWires, observedWires,
          wireParts, next, arm, state.wires.length + 1, operatorFor(next), providerTiming)
        if (decoded !== null) {
          const { wires, ...evidence } = decoded
          unfinishedDispatch = { ...evidence, arm, originalIndex: next.originalIndex }
          for (const wire of wires) {
            state.tokens += wire.tokens
            state.wires.push(wire.number)
          }
        }
      }
      if (unfinishedDispatch?.arm !== arm) {
        const known = new Set(expectedWires)
        const extra = observedWires.filter(name => !known.has(name))
        const bodies = extra.filter(name => /^\d+-response\.body$/.test(name)).length
        const wireIds = [state.wires.length + 1, state.wires.length + 2]
        const completePair = [...expectedWires, ...wireIds.flatMap(id => wireParts.map(part => `${id}-${part}`))].sort()
        if (!allowWireNext || next?.arm !== arm || candidate !== null || !same(observedWires, completePair)) {
          throw new Error(bodies
            ? `Uncommitted response bodies recorded for ${arm}: ${bodies}`
            : `Partial or uncommitted wire evidence for ${arm}. Request delivery remains unresolved`)
        }
        const operator = operatorFor(next), label = `${next.c.id}-${operator}`
        const wires = await Promise.all(wireIds.map(id => readWire(wireDir, id, label, arm, providerTiming, dispatchIntent)))
        need(wires.every(wire => Number.isFinite(wire.elapsedMs) && wire.elapsedMs >= 0),
          'Recorded pair has invalid provider timing')
        wireCandidate = { sequence: events.length, originalIndex: next.originalIndex, arm, caseId: next.c.id, operator, label,
          wireIds, wires, tokens: wires.reduce((sum, wire) => sum + wire.tokens, 0),
          elapsedMs: wires.reduce((sum, wire) => sum + wire.elapsedMs, 0) }
      }
    }
    for (const row of state.rows) {
      let tokens = 0, elapsedMs = 0
      for (const id of row.wireIds) {
        const wire = await readWire(wireDir, id, row.label, arm, providerTiming, dispatchIntent)
        tokens += wire.tokens
        elapsedMs += wire.elapsedMs
        state.wireDigests.push(...wire.digests)
      }
      need(tokens === row.tokens, `Preserved token usage differs for ${arm}: ${row.label}`)
      if (providerTiming) need(row.providerTiming === providerTimingContract && elapsedMs === row.elapsedMs,
        'Recorded row duration differs from its direct provider timings')
      state.tokens += tokens
    }
    if (wireCandidate?.arm === arm) {
      state.wires.push(...wireCandidate.wireIds)
      state.wireDigests.push(...wireCandidate.wires.flatMap(wire => wire.digests))
      state.tokens += wireCandidate.tokens
    }
  }
  for (const [directory, expected] of inspectedDirectories) {
    need(same(await files(directory), expected), 'Suffix artifacts changed during dispatch inspection')
  }
  need(same(await files(eventRoot), names), 'Suffix event directory changed during verification')
  return { events, candidate, wireCandidate, unfinishedDispatch, byArm }
}

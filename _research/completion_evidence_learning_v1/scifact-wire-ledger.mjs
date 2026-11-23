/** Preserve exact completion evidence across process failure. The caller owns provider authorization. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { canonical, sha256 } from './domain.mts'
import { reportedTokens } from './scifact-document-accounting.mjs'

const contract = 'hswm-scifact-completion-wire/v1'
const maximumBodyBytes = 1048576
const maximumRecordBytes = 2 * maximumBodyBytes
const safeInteger = value => Number.isSafeInteger(value) && value > 0
const same = (a, b) => canonical(a) === canonical(b)
const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const nameFor = (number, kind) => `${String(number).padStart(4, '0')}-${kind}.json`
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const bodyFor = body => ({ body: body.toString('base64'), bodySha256: sha256(body) })
const identity = (planSha256, number, episode) => ({ contract, planSha256, number, episode })

async function syncDirectory(directory) {
  const handle = await open(directory, 'r')
  try { await handle.sync() } finally { await handle.close() }
}

export async function publishCompletionRecord(directory, name, record) {
  const staged = join(directory, `.pending-${randomUUID()}`)
  const handle = await open(staged, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(JSON.stringify(record))
      await handle.chmod(0o400)
      await handle.sync()
    } finally { await handle.close() }
    await link(staged, join(directory, name))
    await syncDirectory(directory)
  } finally { await unlink(staged) }
}

export async function readCompletionRecord(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const { size, mode } = await handle.stat()
    require(size > 0 && size <= maximumRecordBytes && (mode & 0o777) === 0o400, 'Completion record has invalid size or mode')
    return decode(await handle.readFile())
  } finally { await handle.close() }
}

function recordedBody(record, allowEmpty = false) {
  require(typeof record.body === 'string', 'Completion record is missing exact wire bytes')
  const body = Buffer.from(record.body, 'base64')
  require((allowEmpty || body.byteLength > 0) && body.byteLength <= maximumBodyBytes &&
    body.toString('base64') === record.body && sha256(body) === record.bodySha256, 'Completion body differs from its digest or byte limit')
  return body
}

function reserve(limits, used, promptTokens, modelLimit) {
  const reserved = promptTokens + limits.maxOutputTokens
  require(safeInteger(promptTokens) && safeInteger(modelLimit) && safeInteger(reserved) && reserved <= modelLimit &&
    reserved <= limits.maximumTokensPerGroup && used + reserved <= limits.maximumTotalTokens,
  'Request exceeds the registered token limit')
  return reserved
}

function measure(limits, used, body, promptTokens) {
  let response, usage
  try {
    response = decode(body)
    usage = reportedTokens(response)
  } catch { usage = { status: 'INVALID', tokens: null } }
  const cost = usage.tokens
  const next = used + (cost ?? 0)
  const exact = Number.isSafeInteger(next)
  const problem = cost === null ? 'ACTUAL_USAGE_UNAVAILABLE'
    : !exact || cost > limits.maximumTokensPerGroup || next > limits.maximumTotalTokens ? 'ACTUAL_TOKEN_LIMIT_EXCEEDED'
      : response.usage.prompt_tokens !== promptTokens || response.usage.completion_tokens > limits.maxOutputTokens
        ? 'ACTUAL_USAGE_DIFFERS_FROM_RESERVATION' : null
  return { usage, next: exact ? next : null, problem }
}

const requireSkip = (registration, number, trigger, observed) => {
  const source = registration.skipDependencies?.[number - 1]
  require(safeInteger(source) && source < number && observed.has(source) && observed.get(source) === trigger,
    'Completion skip requires its registered earlier response')
  return source
}

/** A newly created ledger has one writer. A recorded intent is never resent. */
export async function createDocumentWireLedger(directory, registration) {
  await mkdir(directory, { mode: 0o700 })
  await syncDirectory(dirname(directory))
  return documentWireWriter(directory, registration, 0, 0, [])
}

export function requireContinuationBoundary(snapshot) {
  require(snapshot.unresolved === null, 'Completion delivery remains unresolved')
  require(snapshot.budgetProblem === null && Number.isSafeInteger(snapshot.observedTokens),
    'Recorded provider usage cannot support continuation')
  require(snapshot.status === 'COMPLETION_PREFIX_RECORDED' && !snapshot.complete,
    'Continuation requires an existing incomplete completion prefix')
}

export async function openDocumentWireContinuation(directory, registration, expected) {
  requireContinuationBoundary(expected)
  const observed = await inspectDocumentWire(directory, registration)
  require(same(observed, expected), 'Recorded completion boundary changed before continuation')
  return documentWireWriter(directory, registration, observed.observedResponses + (observed.skipped?.length ?? 0),
    observed.observedTokens, observed.attempts)
}

function documentWireWriter(directory, registration, completed, used, attempts) {
  const observed = new Map(attempts.map(row => [row.number, row.responseSha256]))
  let busy = false, blocked = false
  const checkEpisode = episode => {
    require(!busy && !blocked, 'Provider completion delivery or usage remains unresolved')
    require(completed < registration.schedule.length && same(episode, registration.schedule[completed]),
      'Completion differs from the registered episode order')
  }
  return { checkEpisode, skip: async (episode, trigger) => {
    checkEpisode(episode)
    const number = completed + 1
    const skippedAfter = requireSkip(registration, number, trigger, observed)
    busy = true
    blocked = true
    try {
      // A skip and dispatch must compete for the same next ordinal.
      await publishCompletionRecord(directory, nameFor(number, 'intent'), {
        ...identity(registration.planSha256, number, episode), skippedAfter, trigger
      })
      completed++
      blocked = false
    } finally { busy = false }
  }, capture: async (episode, request, tokenized, confirmScope, send) => {
    checkEpisode(episode)
    const body = Buffer.from(request)
    require(body.byteLength > 0 && body.byteLength <= maximumBodyBytes, 'Completion request exceeds the wire byte limit')
    const promptTokens = tokenized.count, modelLimit = tokenized.max_model_len
    const reservation = reserve(registration, used, promptTokens, modelLimit)
    const number = completed + 1
    const bound = identity(registration.planSha256, number, episode)
    busy = true
    blocked = true
    try {
      // Exactly one writer can publish the next intent, including on resumed ledgers.
      await publishCompletionRecord(directory, nameFor(number, 'intent'), { ...bound, promptTokens, modelLimit, reservation, ...bodyFor(body) })
      await confirmScope()
      const raw = Buffer.from(await send(body))
      require(raw.byteLength <= maximumBodyBytes, 'Completion response exceeds the wire byte limit')
      await publishCompletionRecord(directory, nameFor(number, 'response'), { ...bound, requestSha256: sha256(body), ...bodyFor(raw) })
      const measured = measure(registration, used, raw, promptTokens)
      observed.set(number, sha256(raw))
      used = measured.next
      completed++
      blocked = measured.problem !== null
      return raw
    } finally { busy = false }
  } }
}

export async function inspectDocumentWire(directory, registration) {
  const root = await lstat(directory).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  require(root === null || root.isDirectory(), 'Completion ledger must be a plain directory')
  const files = root === null ? [] : await readdir(directory, { withFileTypes: true })
  require(files.every(entry => entry.isFile()), 'Completion ledger may only contain regular files')
  const pendingFiles = files.filter(entry => /^\.pending-[a-f0-9-]{36}$/.test(entry.name))
  const names = new Set(files.map(entry => entry.name).filter(name => !/^\.pending-[a-f0-9-]{36}$/.test(name)))
  const attempts = [], skipped = [], observed = new Map()
  let used = 0, budgetProblem = null, unresolved = null
  for (const [index, episode] of registration.schedule.entries()) {
    const number = index + 1
    const intentName = nameFor(number, 'intent'), responseName = nameFor(number, 'response')
    if (!names.delete(intentName)) break
    require(budgetProblem === null, 'Completion recorded after the last observed usage became invalid')
    const expected = identity(registration.planSha256, number, episode)
    const intent = await readCompletionRecord(join(directory, intentName))
    if (Object.hasOwn(intent, 'skippedAfter')) {
      const { skippedAfter, trigger, ...bound } = intent
      require(same(bound, expected) && !names.has(responseName) &&
        skippedAfter === requireSkip(registration, number, trigger, observed), 'Completion skip differs from the registered dependency')
      skipped.push({ ...episode, number, skippedAfter, trigger })
      continue
    }
    const { body: _intentBytes, bodySha256, promptTokens, modelLimit, reservation, ...bound } = intent
    require(same(bound, expected) && reservation === reserve(registration, used, promptTokens, modelLimit),
      'Completion intent differs from the registered episode or reservation')
    recordedBody(intent)
    if (!names.delete(responseName)) {
      unresolved = { ...episode, number, requestSha256: bodySha256 }
      break
    }
    const response = await readCompletionRecord(join(directory, responseName))
    const { body: _responseBytes, bodySha256: responseSha256, requestSha256, ...linked } = response
    require(same(linked, expected) && requestSha256 === bodySha256, 'Completion response differs from its exact request')
    const measured = measure(registration, used, recordedBody(response, true), promptTokens)
    used = measured.next
    budgetProblem = measured.problem
    attempts.push({ ...episode, number, requestSha256, responseSha256, promptTokens, usage: measured.usage })
    observed.set(number, responseSha256)
  }
  require(names.size === 0, 'Completion records are out of order or unbound')
  const complete = attempts.length + skipped.length === registration.schedule.length && unresolved === null
  const status = root === null ? 'NO_COMPLETION_LEDGER' : unresolved ? 'COMPLETION_DELIVERY_UNRESOLVED' :
    budgetProblem ?? (complete ? 'ALL_COMPLETION_RESPONSES_RECORDED' : 'COMPLETION_PREFIX_RECORDED')
  return { status, complete, dispatchIntents: attempts.length + Number(unresolved !== null), observedResponses: attempts.length,
    observedTokens: used, budgetProblem, unresolved, stagedArtifacts: pendingFiles.length, attempts,
    ...(registration.skipDependencies === undefined ? {} : { skipped }), newCalls: 0 }
}

export async function readRecordedDocumentResponse(directory, registration, attempt, rebuiltRequest) {
  const { number, arm, mode, caseId } = attempt
  const episode = { arm, mode, caseId }
  require(safeInteger(number) && same(episode, registration.schedule[number - 1]), 'Replay episode differs from the registered sequence')
  const expected = identity(registration.planSha256, number, episode)
  const intent = await readCompletionRecord(join(directory, nameFor(number, 'intent')))
  const { body: _body, bodySha256, promptTokens: _prompt, modelLimit: _limit, reservation: _reservation, ...bound } = intent
  require(same(bound, expected) && bodySha256 === attempt.requestSha256 && recordedBody(intent).equals(Buffer.from(rebuiltRequest)),
    'Rebuilt request differs from the exact recorded completion request')
  const response = await readCompletionRecord(join(directory, nameFor(number, 'response')))
  const { body: _reply, bodySha256: responseSha256, requestSha256, ...linked } = response
  require(same(linked, expected) && requestSha256 === attempt.requestSha256 && responseSha256 === attempt.responseSha256,
    'Recorded completion response changed during replay')
  return recordedBody(response, true)
}

export function verifyDocumentWireAudit(ledger, nativeWires, { allowPrefix = false } = {}) {
  const key = ({ arm, mode, caseId }) => canonical([arm, mode, caseId])
  const native = new Map(nativeWires.map(wire => [key(wire), wire]))
  require((ledger.complete || allowPrefix) && native.size === nativeWires.length && native.size === ledger.attempts.length,
    'Native audit differs from the verified provider ledger')
  for (const attempt of ledger.attempts) {
    const wire = native.get(key(attempt))
    require(wire && wire.requestSha256 === attempt.requestSha256 && wire.responseSha256 === attempt.responseSha256 &&
      same(wire.usage, attempt.usage), 'Native audit does not preserve the exact request, response and usage')
    native.delete(key(attempt))
  }
}

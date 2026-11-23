/** Preserve exact completion evidence across process failure. The caller owns provider authorization. */
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { canonical, sha256 } from './domain.mts'
import { reportedTokens } from './scifact-document-accounting.mjs'
import { publishCompletionRecord, readCompletionRecord, syncDirectory } from './completion-immutable-record.mjs'

export { publishCompletionRecord, readCompletionRecord } from './completion-immutable-record.mjs'

const contract = 'hswm-scifact-completion-wire/v1'
const maximumBodyBytes = 1048576
const safeInteger = value => Number.isSafeInteger(value) && value > 0
const same = (a, b) => canonical(a) === canonical(b)
const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const padded = number => String(number).padStart(4, '0')
const nameFor = (number, kind, retry) => `${padded(number)}${retry ? '-retry-' + padded(retry) : ''}-${kind}.json`
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const bodyFor = body => ({ body: body.toString('base64'), bodySha256: sha256(body) })
const retryIdentity = retry => retry ? { retry } : {}
const identity = (planSha256, number, episode, retry) => ({ contract, planSha256, number, episode, ...retryIdentity(retry) })
const refusalFor = (bound, requestSha256) => ({ ...bound, requestSha256, status: 'SCOPE_UNCONFIRMED_BEFORE_DISPATCH' })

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
  const completed = observed.observedResponses + (observed.skipped?.length ?? 0)
  const lastRefusal = observed.preDispatchRefusals?.at(-1)
  return documentWireWriter(directory, registration, completed, observed.observedTokens,
    observed.attempts, lastRefusal?.number === completed + 1 ? lastRefusal : null)
}

function documentWireWriter(directory, registration, completed, used, attempts, previousRefusal = null) {
  const observed = new Map(attempts.map(row => [row.number, row.responseSha256]))
  const nextRetry = () => previousRefusal === null ? 0 : (previousRefusal.retry ?? 0) + 1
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
    const retry = nextRetry()
    busy = true
    blocked = true
    try {
      // A skip and dispatch must compete for the same next ordinal.
      await publishCompletionRecord(directory, nameFor(number, 'intent', retry), {
        ...identity(registration.planSha256, number, episode, retry), skippedAfter, trigger
      })
      completed++
      previousRefusal = null
      blocked = false
    } finally { busy = false }
  }, capture: async (episode, request, tokenized, confirmScope, send) => {
    checkEpisode(episode)
    const body = Buffer.from(request)
    require(body.byteLength > 0 && body.byteLength <= maximumBodyBytes, 'Completion request exceeds the wire byte limit')
    const bodyRecord = bodyFor(body)
    require(previousRefusal === null || previousRefusal.requestSha256 === bodyRecord.bodySha256,
      'Continuation must use the exact refused request')
    const promptTokens = tokenized.count, modelLimit = tokenized.max_model_len
    const reservation = reserve(registration, used, promptTokens, modelLimit)
    const number = completed + 1
    const retry = nextRetry()
    const bound = identity(registration.planSha256, number, episode, retry)
    busy = true
    blocked = true
    try {
      // Exactly one writer can publish the next intent, including on resumed ledgers.
      await publishCompletionRecord(directory, nameFor(number, 'intent', retry), { ...bound, promptTokens, modelLimit, reservation, ...bodyRecord })
      try { await confirmScope() } catch (error) {
        // Only this boundary proves the transport was never invoked. Keep an
        // immutable refusal, and require a fresh, authorized continuation.
        await publishCompletionRecord(directory, nameFor(number, 'not-dispatched', retry), refusalFor(bound, bodyRecord.bodySha256))
        throw error
      }
      const raw = Buffer.from(await send(body))
      require(raw.byteLength <= maximumBodyBytes, 'Completion response exceeds the wire byte limit')
      await publishCompletionRecord(directory, nameFor(number, 'response', retry), { ...bound, requestSha256: bodyRecord.bodySha256, ...bodyFor(raw) })
      const measured = measure(registration, used, raw, promptTokens)
      observed.set(number, sha256(raw))
      used = measured.next
      completed++
      previousRefusal = null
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
  const attempts = [], skipped = [], preDispatchRefusals = [], observed = new Map()
  let used = 0, budgetProblem = null, unresolved = null
  episodes: for (const [index, episode] of registration.schedule.entries()) {
    const number = index + 1
    let refusedRequest = null
    for (let retry = 0; ; retry++) {
      const intentName = nameFor(number, 'intent', retry), responseName = nameFor(number, 'response', retry)
      const refusalName = nameFor(number, 'not-dispatched', retry)
      if (!names.delete(intentName)) break episodes
      require(budgetProblem === null, 'Completion recorded after the last observed usage became invalid')
      const expected = identity(registration.planSha256, number, episode, retry)
      const intent = await readCompletionRecord(join(directory, intentName))
      if (Object.hasOwn(intent, 'skippedAfter')) {
        const { skippedAfter, trigger, ...bound } = intent
        require(same(bound, expected) && !names.has(responseName) && !names.has(refusalName) &&
          skippedAfter === requireSkip(registration, number, trigger, observed), 'Completion skip differs from the registered dependency')
        skipped.push({ ...episode, number, skippedAfter, trigger })
        continue episodes
      }
      const { body: _intentBytes, bodySha256, promptTokens, modelLimit, reservation, ...bound } = intent
      require(same(bound, expected) && reservation === reserve(registration, used, promptTokens, modelLimit) &&
        (refusedRequest === null || refusedRequest === bodySha256),
      'Completion intent differs from the registered episode, reservation or refused request')
      recordedBody(intent)
      const binding = { ...episode, number, requestSha256: bodySha256, ...retryIdentity(retry) }
      if (names.delete(refusalName)) {
        const refusal = await readCompletionRecord(join(directory, refusalName))
        require(!names.has(responseName) && same(refusal, refusalFor(expected, bodySha256)),
          'Pre-dispatch refusal differs from its intent or conflicts with a response')
        preDispatchRefusals.push(binding)
        refusedRequest = bodySha256
        continue
      }
      if (!names.delete(responseName)) {
        unresolved = binding
        break episodes
      }
      const response = await readCompletionRecord(join(directory, responseName))
      const { body: _responseBytes, bodySha256: responseSha256, requestSha256, ...linked } = response
      require(same(linked, expected) && requestSha256 === bodySha256, 'Completion response differs from its exact request')
      const measured = measure(registration, used, recordedBody(response, true), promptTokens)
      used = measured.next
      budgetProblem = measured.problem
      attempts.push({ ...binding, responseSha256, promptTokens, usage: measured.usage })
      observed.set(number, responseSha256)
      continue episodes
    }
  }
  require(names.size === 0, 'Completion records are out of order or unbound')
  const complete = attempts.length + skipped.length === registration.schedule.length && unresolved === null
  const status = root === null ? 'NO_COMPLETION_LEDGER' : unresolved ? 'COMPLETION_DELIVERY_UNRESOLVED' :
    budgetProblem ?? (complete ? 'ALL_COMPLETION_RESPONSES_RECORDED' : 'COMPLETION_PREFIX_RECORDED')
  return { status, complete, dispatchIntents: attempts.length + Number(unresolved !== null), observedResponses: attempts.length,
    observedTokens: used, budgetProblem, unresolved, stagedArtifacts: pendingFiles.length, attempts,
    ...(preDispatchRefusals.length === 0 ? {} : { preDispatchRefusals }),
    ...(registration.skipDependencies === undefined ? {} : { skipped }), newCalls: 0 }
}

export async function readRecordedDocumentResponse(directory, registration, attempt, rebuiltRequest) {
  const { number, arm, mode, caseId, retry = 0 } = attempt
  const episode = { arm, mode, caseId }
  require(safeInteger(number) && (retry === 0 || safeInteger(retry)) &&
    same(episode, registration.schedule[number - 1]), 'Replay episode differs from the registered sequence')
  const expected = identity(registration.planSha256, number, episode, retry)
  const intent = await readCompletionRecord(join(directory, nameFor(number, 'intent', retry)))
  const { body: _body, bodySha256, promptTokens: _prompt, modelLimit: _limit, reservation: _reservation, ...bound } = intent
  require(same(bound, expected) && bodySha256 === attempt.requestSha256 && recordedBody(intent).equals(Buffer.from(rebuiltRequest)),
    'Rebuilt request differs from the exact recorded completion request')
  const response = await readCompletionRecord(join(directory, nameFor(number, 'response', retry)))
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

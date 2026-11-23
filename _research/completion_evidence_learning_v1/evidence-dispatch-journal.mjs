/** Bound exact request and response bytes without relying on the worker's error handler. */
import { lstat, readFile, readdir } from "node:fs/promises"
import { hostname } from "node:os"
import { join } from "node:path"
import { canonical, sha256 } from "./domain.mts"
import { validateEpisode, validateTokenBudget, actualTokens } from "./guards.mts"
import { publishCompletionBytes, publishCompletionRecord, readCompletionRecord } from "./completion-immutable-record.mjs"

export const evidenceDispatchContract = "hswm-evidence-dispatch/v1"
export const evidenceDispatchDirectory = "wire-dispatch"
const maximumBodyBytes = 1048576
const decode = bytes => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
const require = (ok, detail) => { if (!ok) throw new Error(detail) }
const journal = root => join(root, evidenceDispatchDirectory)
const nameFor = (ordinal, kind) => `${ordinal}-${kind}.json`
const identity = ({ planSha256, ordinal, episode }) => {
  require(typeof planSha256 === "string" && /^[a-f0-9]{64}$/.test(planSha256) &&
    Number.isSafeInteger(ordinal) && ordinal >= 1 && ordinal <= 999, "Invalid dispatch identity")
  return { contract: evidenceDispatchContract, planSha256, ordinal, episode }
}
const encoded = (raw, allowEmpty = false) => {
  const body = Buffer.from(raw)
  require((allowEmpty || body.length > 0) && body.length <= maximumBodyBytes, "Dispatch body outside byte bounds")
  return { body: body.toString("base64"), bodySha256: sha256(body), byteLength: body.length }
}
const recordedBytes = (record, allowEmpty = false) => {
  const bytes = Buffer.from(record.body, "base64")
  const bound = encoded(bytes, allowEmpty)
  require(bound.body === record.body && bound.bodySha256 === record.bodySha256 && bound.byteLength === record.byteLength,
    "Dispatch body does not match its recorded bytes and digest")
  return bytes
}

const checkpointContract = "application/vnd.hswm.evidence-hop-checkpoint-v1+json"
const checkpointRecord = (checkpoint, worker) => {
  require(checkpoint?.mediaType === checkpointContract && Number.isSafeInteger(checkpoint.byteLength) &&
    checkpoint.byteLength > 0 && checkpoint.byteLength <= 262144 && /^[a-f0-9]{64}$/.test(checkpoint.sha256) &&
    typeof worker?.host === "string" && worker.host.length > 0 && Number.isSafeInteger(worker.pid) && worker.pid > 1,
  "Invalid native dispatch checkpoint or worker identity")
  return { checkpoint, worker }
}

export async function publishEvidenceIntent(root, next, raw, tokenized, observedTokens, checkpoint) {
  const request = decode(raw)
  validateEpisode(next.episode)
  validateTokenBudget(tokenized, observedTokens, request.max_tokens)
  const record = { ...identity(next), ...encoded(raw), count: tokenized.count, max_model_len: tokenized.max_model_len,
    reservedTokens: tokenized.count + request.max_tokens,
    ...(checkpoint === undefined ? {} : checkpointRecord(checkpoint, { host: hostname(), pid: process.pid })) }
  await publishCompletionRecord(journal(root), nameFor(next.ordinal, "intent"), record)
  return record.bodySha256
}

const responseElapsed = elapsedMs => {
  if (elapsedMs === undefined) return null
  require(elapsedMs === null || Number.isFinite(elapsedMs) && elapsedMs >= 0, "Invalid recorded response time")
  return elapsedMs
}

export async function publishEvidenceResponse(root, next, requestSha256, raw, elapsedMs) {
  await publishCompletionRecord(journal(root), nameFor(next.ordinal, "response"), {
    ...identity(next), requestSha256, ...encoded(raw, true), elapsedMs: responseElapsed(elapsedMs)
  })
}

/** Reads only finalized log records. An absent response is not authority to resend the intent. */
export async function inspectEvidenceDispatch(root, plan, planSha256) {
  require(plan.dispatchJournal === evidenceDispatchContract, "Plan has no registered durable evidence dispatch journal")
  const directory = journal(root)
  const stat = await lstat(directory)
  require(stat.isDirectory() && (stat.mode & 0o077) === 0, "Dispatch journal must be a private directory")
  const files = await readdir(directory, { withFileTypes: true })
  require(files.length <= 2 * plan.maximumCalls + 2 && files.every(file => file.isFile()), "Invalid dispatch journal inventory")
  const pending = files.filter(file => /^\.pending-[a-f0-9-]{36}$/.test(file.name)).length
  const finalized = files.map(file => file.name).filter(name => !/^\.pending-[a-f0-9-]{36}$/.test(name))
  const matches = finalized.map(name => /^([1-9][0-9]{0,2})-(intent|response)\.json$/.exec(name))
  require(matches.every(match => match && Number(match[1]) <= plan.maximumCalls), "Foreign dispatch artifact")
  const ordinals = [...new Set(matches.map(match => Number(match[1])))].sort((a, b) => a - b)
  require(ordinals.every((number, index) => number === index + 1), "Noncontiguous dispatch ordinals")
  const present = new Set(finalized)
  const completed = []
  let unresolved = null, budgetProblem = null, observedTokens = 0
  for (const ordinal of ordinals) {
    require(unresolved === null && budgetProblem === null && present.has(nameFor(ordinal, "intent")),
      "Provider record follows an unresolved intent or budget failure")
    const source = await readCompletionRecord(join(directory, nameFor(ordinal, "intent")))
    const episode = validateEpisode(source.episode)
    const expected = identity({ planSha256, ordinal, episode })
    require(canonical(identity(source)) === canonical(expected) && source.contract === expected.contract, "Wrong dispatch intent identity")
    const request = decode(recordedBytes(source))
    validateTokenBudget(source, observedTokens, request.max_tokens)
    require(source.reservedTokens === source.count + request.max_tokens && typeof request.model === "string" &&
      (plan.model === "UNIQUE_REGISTERED_MODEL" || request.model === plan.model), "Dispatch reservation or model mismatch")
    const row = { ordinal, episode, requestSha256: source.bodySha256, requestBytes: source.byteLength, reservedTokens: source.reservedTokens,
      ...(source.checkpoint === undefined ? {} : checkpointRecord(source.checkpoint, source.worker)) }
    if (!present.has(nameFor(ordinal, "response"))) {
      unresolved = row
      continue
    }
    const response = await readCompletionRecord(join(directory, nameFor(ordinal, "response")))
    require(canonical(identity(response)) === canonical(expected) && response.contract === expected.contract &&
      response.requestSha256 === source.bodySha256, "Response is not bound to the dispatch intent")
    const raw = recordedBytes(response, true)
    let tokens = null
    try { tokens = actualTokens(decode(raw)) } catch { budgetProblem = "RESPONSE_USAGE_UNKNOWN" }
    if (tokens === null) observedTokens = null
    else {
      observedTokens += tokens
      if (!Number.isSafeInteger(observedTokens) || observedTokens > plan.maximumTotalTokens) budgetProblem = "RESPONSE_TOKEN_BUDGET_EXCEEDED"
    }
    completed.push({ ...row, responseSha256: response.bodySha256, responseBytes: response.byteLength, tokens,
      elapsedMs: responseElapsed(response.elapsedMs) })
  }
  return {
    status: unresolved ? "DISPATCH_OUTCOME_UNKNOWN" : budgetProblem ?? (completed.length ? "RESPONSE_PREFIX_RECORDED" : "NO_DISPATCH_INTENT"),
    planSha256, observedTokens, completed, unresolved, budgetProblem, pending
  }
}

/** Publish only material derived from the recorded response. Both the live worker and
 * offline recovery use the same projection, so a matching concurrent publication is safe. */
export async function projectEvidenceResponse(root, { ordinal, episode, elapsedMs }, raw) {
  const directory = join(root, "wire")
  const info = await lstat(directory)
  require(info.isDirectory() && (info.mode & 0o077) === 0, "Wire projection must use the private study directory")
  const body = Buffer.from(raw)
  const { arm, caseId, label } = episode
  const summary = { arm, caseId, label, elapsedMs, response: decode(body) }
  const outputs = [
    { name: `${ordinal}-response.body`, bytes: body, matches: value => body.equals(value) },
    { name: nameFor(ordinal, "response"), bytes: Buffer.from(JSON.stringify(summary, null, 2) + "\n"),
      matches: value => {
        const previous = decode(value)
        if (elapsedMs === null) {
          responseElapsed(previous.elapsedMs)
          return canonical({ ...previous, elapsedMs: null }) === canonical(summary)
        }
        return canonical(previous) === canonical(summary)
      } }
  ]
  const check = async output => {
    const path = join(directory, output.name)
    const info = await lstat(path).catch(error => { if (error.code === "ENOENT") return null; throw error })
    if (info === null) return false
    require(info.isFile() && (info.mode & 0o077) === 0 && info.size <= 2 * maximumBodyBytes &&
      output.matches(await readFile(path)), `Existing response projection differs: ${output.name}`)
    return true
  }
  const present = await Promise.all(outputs.map(check))
  const restored = []
  for (const [index, output] of outputs.entries()) {
    if (present[index]) continue
    try {
      await publishCompletionBytes(directory, output.name, output.bytes, 0o600)
      restored.push(output.name)
    } catch (error) {
      if (error.code !== "EEXIST" || !await check(output)) throw error
    }
  }
  return restored
}

export async function recoverEvidenceResponseProjection(root, plan, planSha256, ordinal) {
  const snapshot = await inspectEvidenceDispatch(root, plan, planSha256)
  const entry = snapshot.completed.find(row => row.ordinal === ordinal)
  require(entry && entry.tokens !== null, "No exact archived response with known usage for this dispatch")
  const archived = await readCompletionRecord(join(journal(root), nameFor(ordinal, "response")))
  const expected = identity({ planSha256, ordinal, episode: entry.episode })
  require(archived.contract === expected.contract && canonical(identity(archived)) === canonical(expected) &&
    archived.requestSha256 === entry.requestSha256 && archived.bodySha256 === entry.responseSha256 &&
    responseElapsed(archived.elapsedMs) === entry.elapsedMs, "Archived response changed during reconstruction")
  const restored = await projectEvidenceResponse(root, entry, recordedBytes(archived))
  return { status: "RESPONSE_PROJECTION_VERIFIED", ordinal, responseSha256: entry.responseSha256,
    elapsedMs: entry.elapsedMs, tokens: entry.tokens, restored, workerState: "UNMODIFIED" }
}

export async function readEvidenceHopForReplay(root, plan, planSha256, ordinal) {
  const snapshot = await inspectEvidenceDispatch(root, plan, planSha256)
  const entry = snapshot.completed.at(-1)
  require(snapshot.unresolved === null && snapshot.budgetProblem === null && snapshot.pending === 0 &&
    entry?.ordinal === ordinal && entry.checkpoint !== undefined, "Replay requires the last settled response and its exact native checkpoint")
  const archived = await readCompletionRecord(join(journal(root), nameFor(ordinal, "response")))
  const expected = identity({ planSha256, ordinal, episode: entry.episode })
  require(archived.contract === expected.contract && canonical(identity(archived)) === canonical(expected) &&
    archived.requestSha256 === entry.requestSha256 && archived.bodySha256 === entry.responseSha256, "Archived response changed before replay")
  return { entry, response: recordedBytes(archived), completed: snapshot.completed }
}

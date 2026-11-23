/** Calibrate the local single-user Qwen prompt encoder against preserved wire IDs. */
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Tokenizer } from '../../src/hswm/effect-runtime/node_modules/@huggingface/tokenizers/dist/tokenizers.mjs'
import { sha256 } from './domain.mts'

const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const integer = value => Number.isSafeInteger(value) && value >= 0
export const tokenizerIdentity = Object.freeze({
  repository: 'Qwen/Qwen3-4B',
  revision: '1cfa9a7208912126459214e8b04321603b3df60c',
  sdk: '@huggingface/tokenizers@0.1.3',
  artifacts: {
    'tokenizer.json': { bytes: 11422654, sha256: 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4' },
    'tokenizer_config.json': { bytes: 9732, sha256: 'd5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101' }
  }
})

export function renderRecordedChat(request) {
  const [message] = request.messages
  need(request.messages.length === 1 && message.role === 'user' && typeof message.content === 'string' &&
    !Object.hasOwn(request, 'tools') && !Object.hasOwn(request, 'chat_template_kwargs'),
  'Request is outside the recorded single-user chat profile')
  return `<|im_start|>user\n${message.content}<|im_end|>\n<|im_start|>assistant\n`
}

export async function loadRoutingTokenizer(directory) {
  const version = JSON.parse(await readFile(new URL(
    '../../src/hswm/effect-runtime/node_modules/@huggingface/tokenizers/package.json', import.meta.url)))
  need(`${version.name}@${version.version}` === tokenizerIdentity.sdk, 'Tokenizer SDK version differs')
  const values = await Promise.all(Object.entries(tokenizerIdentity.artifacts).map(async ([name, expected]) => {
    const path = join(directory, name)
    const info = await lstat(path)
    need(info.isFile() && info.size === expected.bytes, `Tokenizer artifact size differs: ${name}`)
    const bytes = await readFile(path)
    need(bytes.byteLength === expected.bytes && sha256(bytes) === expected.sha256, `Tokenizer artifact hash differs: ${name}`)
    return JSON.parse(bytes)
  }))
  const tokenizer = new Tokenizer(...values)
  return request => {
    const { ids } = tokenizer.encode(renderRecordedChat(request))
    need(Array.isArray(ids) && ids.length > 0 && ids.every(integer), 'Tokenizer returned invalid IDs')
    return ids
  }
}

export function verifyObservedPromptTokens(tokenize, request, archived, observedPromptUsage) {
  need(integer(archived.count) && archived.count > 0 && Array.isArray(archived.tokens) &&
    archived.tokens.length === archived.count && observedPromptUsage === archived.count &&
    integer(archived.max_model_len) && archived.max_model_len >= archived.count,
  'Archived tokenizer count is not bound to provider input usage')
  const reproduced = tokenize(request)
  need(reproduced.length === archived.count && reproduced.every((token, i) => token === archived.tokens[i]),
  'Local tokenizer IDs differ from the archived sequence')
  return archived.max_model_len
}

/** Under the calibrated encoder, all other suffix tokens remain unknown. */
export function remainingTokenThreshold(pastBaseline, pastRouter, firstBaseline, firstRouter) {
  need([pastBaseline, pastRouter, firstBaseline, firstRouter].every(integer), 'Invalid token counts for the suffix threshold')
  return pastRouter - pastBaseline + firstRouter - firstBaseline + 1
}

/** Reserve exactly one common analysis and both judgments using the measured encoder. */
export function sharedAnalysisTokenBudget(analysis, reasoned, direct, historicalContextLimit) {
  const parts = [analysis, reasoned, direct]
  need(integer(historicalContextLimit) && historicalContextLimit > 0 &&
    parts.every(part => integer(part.inputTokens) && part.inputTokens > 0 && integer(part.outputCap) && part.outputCap > 0),
  'Invalid shared-analysis budget inputs')
  const inputTokens = parts.reduce((sum, part) => sum + part.inputTokens, 0)
  const outputReservation = parts.reduce((sum, part) => sum + part.outputCap, 0)
  const reservedTokens = inputTokens + outputReservation
  need(Number.isSafeInteger(reservedTokens), 'Shared-analysis reservation exceeds exact integer counts')
  const judgmentInputSavings = reasoned.inputTokens - direct.inputTokens
  return {
    analysis, reasoned, direct, calls: parts.length, inputTokens, outputReservation, reservedTokens,
    withinHistoricalContextLimit: parts.every(part => part.inputTokens + part.outputCap <= historicalContextLimit),
    judgmentInputSavings,
    directJudgmentSavingsUnderOutputCaps: { lower: judgmentInputSavings - direct.outputCap, upper: judgmentInputSavings + reasoned.outputCap }
  }
}

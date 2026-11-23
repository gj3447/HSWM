import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remainingTokenThreshold, renderRecordedChat, sharedAnalysisTokenBudget, verifyObservedPromptTokens } from './routing-cost-local-tokenizer.mjs'

const request = { messages: [{ role: 'user', content: 'A prompt with a newline\nNext line' }] }

test('uses the recorded single-user prompt framing and preserves literal input', () => {
  assert.equal(renderRecordedChat(request),
    '<|im_start|>user\nA prompt with a newline\nNext line<|im_end|>\n<|im_start|>assistant\n')
  assert.throws(() => renderRecordedChat({ ...request, tools: [] }), /outside the recorded/)
  assert.throws(() => renderRecordedChat({ messages: [{ role: 'system', content: 'hidden' }, ...request.messages] }),
    /outside the recorded/)
})

test('requires every token ID in order plus the independently observed input usage', () => {
  const recorded = { count: 3, max_model_len: 8192, tokens: [151644, 872, 198] }
  assert.equal(verifyObservedPromptTokens(() => [151644, 872, 198], request, recorded, 3), 8192)
  assert.throws(() => verifyObservedPromptTokens(() => [151644, 198, 872], request, recorded, 3), /IDs differ/)
  assert.throws(() => verifyObservedPromptTokens(() => [151644, 872], request, recorded, 3), /IDs differ/)
  assert.throws(() => verifyObservedPromptTokens(() => [151644, 872, 198], request, recorded, 4), /provider input usage/)
})

test('does not accept a malformed historical context or a missing ID ledger', () => {
  for (const record of [{ count: 3, tokens: [1, 2, 3], max_model_len: 2 }, { count: 3, max_model_len: 8192 }]) {
    assert.throws(() => verifyObservedPromptTokens(() => [1, 2, 3], request, record, 3), /provider input usage/)
  }
})

test('strict cost savings count the remaining input and leave other tokens unknown', () => {
  assert.equal(remainingTokenThreshold(114181, 117835, 10760, 8739), 1634)
  assert.equal(remainingTokenThreshold(0, 0, 5, 3), -1)
  assert.throws(() => remainingTokenThreshold(0, -1, 5, 3), /Invalid token counts/)
})

test('counts shared analysis once and holds both judgments within their individual context limits', () => {
  const analysis = { inputTokens: 1000, outputCap: 200 }
  const reasoned = { inputTokens: 1600, outputCap: 384 }
  const direct = { inputTokens: 1000, outputCap: 384 }
  assert.deepEqual(sharedAnalysisTokenBudget(analysis, reasoned, direct, 1984), {
    analysis, reasoned, direct, calls: 3, inputTokens: 3600, outputReservation: 968, reservedTokens: 4568,
    withinHistoricalContextLimit: true, judgmentInputSavings: 600,
    directJudgmentSavingsUnderOutputCaps: { lower: 216, upper: 984 }
  })
  assert.equal(sharedAnalysisTokenBudget(analysis, reasoned, direct, 1983).withinHistoricalContextLimit, false)
  assert.throws(() => sharedAnalysisTokenBudget(analysis, reasoned, { ...direct, outputCap: 0 }, 1984), /Invalid shared-analysis/)
})

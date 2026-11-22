import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareObservedReasonedPairs, projectClassificationRequest } from './routing-cost-pair-diagnostics.mjs'

const title = 'Execute EVENT using the complete source-bound frames below. Return JSON with prediction and uncertainty strings.'
const encode = value => Buffer.from(JSON.stringify(value))
const id = char => char.repeat(64)
const response = (prompt, completion, prediction, uncertainty) => ({
  system_fingerprint: 'fixture-model',
  usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
  choices: [{ message: { role: 'assistant', content: JSON.stringify({ prediction, uncertainty }) } }]
})

function fixture({ trace, selection, frame, source = id('b'), text = 'Compare evidence', prompt = 11, output = 2, uncertainty = 'EVIDENCE: 0' }) {
  const event = JSON.stringify({ phase: 'JUDGE', question: 'Claim', analysis: { text, traceSha256: trace } })
  const savedFrame = { event, frameSha256: frame, roles: [{ role: 'evidence', contentUtf8: source }] }
  const payload = { contract: 'hswm-semantic-context-predict/v1', event, selectionSha256: selection, frames: [savedFrame] }
  const body = { model: 'fixture', messages: [{ role: 'user',
    content: [title, JSON.stringify(payload), 'RULES', 'EVENT', event, 'Apply rules.'].join('\n') }] }
  const analysis = { model: 'fixture', messages: [{ role: 'user', content: 'Analyze the source.' }] }
  const row = {
    status: 'COMPLETE', caseId: 'pair', operator: 'reasoned', wireIds: [1, 2], analysis: { traceSha256: trace, text },
    stages: [
      { phase: 'ANALYZE', result: { execution: { trace: { traceContent: { sha256: trace }, uncertainty: text } } } },
      { phase: 'CLASSIFY', result: { execution: { trace: { selectionSha256: selection }, assembly: { payload } } } }
    ]
  }
  return { row, body, rows: [row], raw: [
    { number: 1, request: analysis, requestBody: encode(analysis), response: { response: response(5, 4, 'ANALYSIS_COMPLETE', text) } },
    { number: 2, request: body, requestBody: encode(body), response: { response: response(prompt, output, 'SUPPORTED', uncertainty) } }
  ] }
}

const left = () => fixture({ trace: id('a'), selection: id('c'), frame: id('d') })
const right = extra => fixture({ trace: id('e'), selection: id('f'), frame: id('7'), ...extra })

test('removes only the three names of verified provenance metadata', () => {
  const base = left(), other = right()
  assert.notDeepEqual(base.body, other.body)
  assert.deepEqual(projectClassificationRequest(base.body, base.row), projectClassificationRequest(other.body, other.row))
  for (const change of [{ source: id('8') }, { text: 'Different semantic analysis' }]) {
    const changed = right(change)
    assert.notDeepEqual(projectClassificationRequest(base.body, base.row), projectClassificationRequest(changed.body, changed.row))
  }
  base.row.analysis.traceSha256 = id('9')
  assert.throws(() => projectClassificationRequest(base.body, base.row), /not exactly bound/)
})

test('accounts for same-operator token differences by stage and keeps response distinctions', () => {
  const observed = compareObservedReasonedPairs(left(), right({ prompt: 10, output: 1, uncertainty: 'EVIDENCE: 1' }))
  const [analysis, classification] = observed.stages
  assert.equal(observed.observedReasonedPairs, 1)
  assert.equal(analysis.requestBytesEqual, 1)
  assert.equal(analysis.messagesEqual, 1)
  assert.deepEqual(analysis.routerMinusBaseline, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 })
  assert.equal(classification.requestBytesEqual, 0)
  assert.equal(classification.provenanceProjectedRequestsEqual, 1)
  assert.equal(classification.messagesEqual, 0)
  assert.equal(classification.predictionsEqual, 1)
  assert.equal(classification.uncertaintyEqual, 0)
  assert.deepEqual(classification.routerMinusBaseline, { prompt_tokens: -1, completion_tokens: -1, total_tokens: -2 })
  assert.deepEqual(classification.pairedTokenDifference, { minimum: -2, maximum: -2 })
})

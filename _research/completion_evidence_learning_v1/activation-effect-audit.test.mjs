import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstDivergence, semanticRequest } from './activation-effect-audit.mjs'

function request({ previous = null, revision = 0, rule = 'Use the source.', options = ['SUPPORTED', 'ABSTAIN'] } = {}) {
  const event = JSON.stringify({ question: 'Which claim follows?', hop: 1, previous })
  const payload = {
    contract: 'hswm-context-role-pool/v1', event, selectionSha256: `selection-${revision}`,
    frames: [{ event, stateRevision: revision, frameSha256: `frame-${revision}`, relation: { semantic: rule }, roles: [] }],
    rolePool: []
  }
  return {
    model: 'same-model', max_tokens: 256, response_format: options,
    messages: [{ role: 'user', content: ['Execute EVENT.', JSON.stringify(payload), 'RULES', rule, 'EVENT', event, 'Return JSON.'].join('\n') }]
  }
}

test('compares semantics while accounting for independently generated trace pointers and state revisions', () => {
  const original = request({ previous: 'a'.repeat(64), revision: 2 })
  const learned = request({ previous: 'b'.repeat(64), revision: 8 })

  assert.notDeepEqual(original, learned)
  assert.deepEqual(semanticRequest(original, 'a'.repeat(64)), semanticRequest(learned, 'b'.repeat(64)))
  assert.throws(() => semanticRequest(learned, 'a'.repeat(64)), /previous trace/)
})

test('retains the executed rule and the permitted model outputs when comparing prompts', () => {
  const source = semanticRequest(request(), null)

  assert.notDeepEqual(source, semanticRequest(request({ rule: 'Abstain when premises are missing.' }), null))
  assert.notDeepEqual(source, semanticRequest(request({ options: ['ABSTAIN'] }), null))
})

const hop = (overrides = {}) => ({ step: 'step:root', operator: 'direct', policySha256: 'first-W',
  semanticSha256: 'semantic-input', wireSha256: 'raw-wire', providerContentSha256: 'response', ...overrides })

test('a different response ends the common history before a later operator switch', () => {
  const baseline = [hop(), hop({ step: 'step:S8' })]
  const candidate = [hop({ policySha256: 'learned-W', providerContentSha256: 'different-response', wireSha256: 'new-wire' }),
    hop({ step: 'step:S8', operator: 'premises' })]
  assert.deepEqual(firstDivergence(baseline, candidate),
    { kind: 'SAME_SEMANTIC_INPUT_DIFFERENT_RESPONSE', hop: 1, step: 'step:root' })
  candidate[0] = { ...candidate[0], wireSha256: 'raw-wire' }
  assert.equal(firstDivergence(baseline, candidate).kind, 'SAME_WIRE_DIFFERENT_RESPONSE')
})

test('reports a different operator or semantic input before the response differs', () => {
  const baseline = [hop(), hop({ step: 'step:S8' })]
  const candidate = [hop({ policySha256: 'learned-W', wireSha256: 'new-wire' }),
    hop({ step: 'step:S8', operator: 'premises', providerContentSha256: 'changed' })]
  assert.deepEqual(firstDivergence(baseline, candidate),
    { kind: 'OPERATOR_CHANGED', hop: 2, step: 'step:S8', before: 'direct', after: 'premises' })
  candidate[1] = hop({ step: 'step:S8', semanticSha256: 'changed-input' })
  assert.equal(firstDivergence(baseline, candidate).kind, 'SEMANTIC_INPUT_CHANGED')
})

test('does not count a different W hash or invocation metadata as an action difference', () => {
  const baseline = [hop()]
  const candidate = [hop({ policySha256: 'learned-W', wireSha256: 'new-wire' })]
  assert.deepEqual(firstDivergence(baseline, candidate), { kind: 'MATCHED_INPUT_AND_RESPONSE' })
  assert.deepEqual(firstDivergence(baseline, [...candidate, hop()]), { kind: 'PATH_LENGTH_CHANGED', hop: 2 })
})

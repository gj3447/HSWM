import assert from 'node:assert/strict'
import { test } from 'node:test'
import { semanticRequest } from './activation-effect-audit.mjs'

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

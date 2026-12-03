import assert from 'node:assert/strict'
import test from 'node:test'
import { routeRefutation } from './refutation_review_queue.mjs'

const signal = (category, certificateValid, indices) => ({category, certificateValid, indices})
test('routes agreement and preserves union without common-citation demand', () => {
  assert.deepEqual(routeRefutation(signal('REFUTED',true,[3]),signal('REFUTED',true,[1,3])), {status:'PRIORITY_BOTH_R',cited:[1,3]})
})
test('holds one-arm R and refuses invalid certificates', () => {
  assert.equal(routeRefutation(signal('SUPPORTED',true,[]),signal('REFUTED',true,[2])).status,'HOLD_DISAGREE_REASONED_ONLY')
  assert.equal(routeRefutation(signal('REFUTED',false,[2]),signal('SUPPORTED',true,[])).status,'NOT_ROUTED')
})
test('disjoint citations can agree and an empty, malformed, or duplicate proof cannot', () => {
  const valid = signal('REFUTED', true, [0])
  assert.deepEqual(routeRefutation(valid, signal('REFUTED', true, [2])), {status:'PRIORITY_BOTH_R',cited:[0,2]})
  for (const indices of [[], undefined, [1,1], [-1], [0,1,2,3,4,5]]) {
    assert.equal(routeRefutation(valid, signal('REFUTED', true, indices)).status, 'HOLD_DISAGREE_DIRECT_ONLY')
  }
})

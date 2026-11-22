import assert from 'node:assert/strict'
import { test } from 'node:test'
import { screenTrainingPartition } from './scifact-availability.mjs'

const item = (id, fields = {}) => ({ id, group: `group-${id}`, split: 'train', question: `Claim ${id}`, sentences: [`Source ${id}`], ...fields })

test('excludes pending groups and exact normalized text from all historical and reserved cases', () => {
  const prior = item('known')
  const candidates = [
    item('group-overlap', { group: prior.group }),
    item('claim-overlap', { question: '  CLAIM\nknown ' }),
    item('reserved', { split: 'test' }),
    item('reserved-source', { sentences: ['Source\treserved'] }),
    item('fresh'),
  ]
  const result = screenTrainingPartition(candidates, [prior])
  assert.equal(result.eligiblePairs, 1)
  assert.deepEqual(result.selected.map(value => value.id), ['fresh'])
})

test('rank is deterministic and keeps exactly one pair per group and normalized claim/source', () => {
  const candidates = [
    item('first', { group: 'shared' }), item('second', { group: 'shared' }),
    item('third', { question: 'Claim duplicate' }), item('fourth', { question: 'Claim duplicate' }),
    item('fifth', { sentences: ['same source'] }), item('sixth', { sentences: ['same source'] }),
  ]
  const result = screenTrainingPartition(candidates, [])
  assert.equal(result.eligiblePairs, 6)
  assert.equal(result.eligibleGroups, 5)
  assert.equal(result.selected.length, 3)
  assert.deepEqual(result, screenTrainingPartition([...candidates].reverse(), []))
})

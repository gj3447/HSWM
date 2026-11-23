import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeCreditViews, rollupCredit } from './coalition-credit-rollup.mjs'

const subsets = ['base', 'a', 'b', 'ab', 'c', 'ac', 'bc', 'abc']
const basis = { receiptSha256: 'a'.repeat(64), scopeSha256: 'b'.repeat(64), eventSha256: 'c'.repeat(64) }

test('direct and all three nested layouts recover the effect for all 256 binary cubes', () => {
  for (let cube = 0; cube < 256; cube++) {
    const values = Object.fromEntries(subsets.map((name, index) => [name, (cube >> index) & 1]))
    const result = rollupCredit(values, basis)
    const expected = values.abc - values.base
    assert.equal(result.direct.mergedTotal, expected)
    for (const layout of Object.values(result.nested)) {
      assert.equal(layout.mergedTotal, expected)
      assert.equal(layout.duplicateReferences, 4)
    }
    assert.deepEqual(result.pairScores, { ab: values.ab, ac: values.ac, bc: values.bc })
    assert.equal(result.terms.length, 7)
    assert.equal(result.direct.duplicateReferences, 3)
  }
})

test('opposite signed duplication can be invisible in the net total', () => {
  const result = rollupCredit({ base: 0, a: 1, b: 0, c: 0, ab: 0, ac: 1, bc: 0, abc: 1 }, basis)
  assert.equal(result.nested.ab.totalWithoutMerge, result.expectedEffect)
  assert.equal(result.nested.ab.mergedTotal, result.expectedEffect)
  assert.equal(result.nested.ab.repeatedAbsoluteCredit, 2)
})

test('overlap distorts an unmerged total and retains signed credit', () => {
  const result = rollupCredit({ base: 0, a: 1, b: 1, c: 0, ab: 1, ac: 1, bc: 1, abc: 1 }, basis)
  assert.equal(result.terms.find(term => term.subset === 'ab').amount, -1)
  assert.equal(result.direct.totalWithoutMerge, 3)
  assert.equal(result.direct.mergedTotal, 1)
  assert.deepEqual(mergeCreditViews([result.terms, [...result.terms].reverse()]), result.terms)
})

test('refuses conflicting copies of a term and keeps different scopes distinct', () => {
  const values = { base: 0, a: 1, b: 0, c: 0, ab: 1, ac: 1, bc: 0, abc: 1 }
  const first = rollupCredit(values, basis).terms
  assert.throws(() => mergeCreditViews([first, [{ ...first[0], amount: 9 }]]), /Conflicting credit/)
  const other = rollupCredit(values, { ...basis, scopeSha256: 'd'.repeat(64) }).terms
  assert.equal(mergeCreditViews([first, other]).length, 14)
  const { abc: _abc, ...incomplete } = values
  assert.throws(() => rollupCredit(incomplete, basis), /complete binary outcome/)
})

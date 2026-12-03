import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewRefutation } from './refutation_scope_check.mjs'

const claim = 'At day 30, line A had a higher error rate than line B.'
const opposed = 'At day 30, the error rate was lower in line A than in line B.'
const review = (question, sentences, cited = [0]) => reviewRefutation({question, sentences, cited})

test('cited opposition and reversed comparisons are equivalent', () => {
  for (const source of [opposed, 'Line B had a higher error rate than line A on day 30.']) {
    const result = review(claim, [source])
    assert.equal(result.status, 'CONFIRMED_IN_SCOPE')
    assert.deepEqual(result.indices, [0])
    assert.equal(result.claimSha256.length, 64)
    assert.deepEqual(result.checks, {groups:true,metric:true,observationScope:true,unit:true,axis:true})
  }
  assert.equal(review(claim, ['At day 30, line B had a lower error rate than line A.']).reason,
    'EVIDENCE_SUPPORTS_CLAIM')
})
test('control group, endpoint, time, conditional and statistical qualifications matter', () => {
  for (const source of [opposed.replace('30','7'), opposed.replace('rate','count'),
    opposed.replace('line B','line C'), opposed.replace('At day','By day'), opposed.replace('was','might be'),
    opposed.replace('was lower','was not significantly higher'), opposed.replace('line B.', 'line B if staffed.')]) {
    assert.equal(review(claim, [source]).status, 'HOLD')
  }
  assert.equal(review(claim, ['There was no significant difference in error rate.', opposed], [1]).status, 'HOLD')
})
test('uncited opposition and an uncited conflicting result cannot establish a contradiction', () => {
  assert.equal(review(claim, ['No further data.', opposed]).status, 'HOLD')
  assert.equal(review(claim, [opposed, claim]).reason, 'CONFLICTING_SOURCE')
  assert.equal(review(claim, [opposed, 'These readings were withdrawn.']).status, 'HOLD')
  for (const cited of [[], [1], [-1], [0, 0], [false]]) assert.equal(review(claim, [opposed], cited).status, 'HOLD')
})
test('interprets two explicit readings conservatively', () => {
  const question = 'At day 5, route A had a lower mean delay than route B.'
  const source = 'At day 5, mean delay was 7 minutes for route A and 2 minutes for route B.'
  assert.equal(review(question, [source]).status, 'CONFIRMED_IN_SCOPE')
  assert.equal(review(question,[source.replace('2 minutes','2 hours')]).status, 'HOLD')
  assert.equal(review(question,[source.replace('2 minutes','7 minutes')]).status, 'HOLD')
})
test('a dated categorical statement requires the same subject, predicate and target', () => {
  const q = 'At day 9, card A was eligible for tier B.'
  const s = 'At day 9, card A was not eligible for tier B.'
  assert.equal(review(q,[s]).reason, 'EXPLICIT_NEGATION_AT_SAME_SCOPE')
  for (const alt of [s.replace('card A','card B'),s.replace('tier B','tier C'),s.replace('9','8'),s.replace('not ','')]) {
    assert.equal(review(q,[alt]).status, 'HOLD')
  }
})
test('event year must concern the same named subject and the same unique event', () => {
  const q = 'Adrian Cole was born in 1980.'
  const s = 'Adrian Cole was born on May 16, 1981.'
  assert.equal(review(q,[s]).reason,'INCOMPATIBLE_YEAR_OF_SAME_EVENT')
  for (const alt of [s.replace('May 16','May 99'),s.replace('was born','died'),s.replace('Adrian','Andrea'),s.replace('1981','1980')]) {
    assert.equal(review(q,[alt]).status,'HOLD')
  }
  assert.equal(review(q,[s, q]).reason,'CONFLICTING_SOURCE')
})

test('scope notation preserves observation window and units', () => {
  const q = 'At day-10, route A had higher average wait than route B in minutes.'
  const s = 'On day 10, route A had lower average wait than route B in minutes.'
  assert.equal(review(q,[s]).status, 'CONFIRMED_IN_SCOPE')
  for (const alternative of [s.replace('minutes', 'hours'), s.replace('On', 'By'), s.replace('day 10','day 1')]) {
    assert.equal(review(q,[alternative]).status, 'HOLD')
  }
  const year = 'In 2020, route A had a higher average wait than route B.'
  assert.equal(review(year,[year.replace('higher','lower')]).status,'CONFIRMED_IN_SCOPE')
  const condition = 'Under condition Z, route A had a higher average wait than route B.'
  assert.equal(review(condition,[condition.replace('higher','lower')]).scopeKind,'CONDITION')
})

test('both dated readings must be cited with consistent units and groups', () => {
  const question = 'In 2021, depot X had higher mean wait than depot Y in minutes.'
  const readings = ['In 2021, mean wait at depot X was 2 minutes.', 'In 2021, mean wait at depot Y was 4 minutes.']
  assert.deepEqual(review(question, readings, [0,1]).indices, [0,1])
  assert.equal(review(question,readings,[0,1]).status, 'CONFIRMED_IN_SCOPE')
  assert.equal(review(question,readings,[0]).status, 'HOLD')
  assert.equal(review(question,[readings[0], readings[1].replace('minutes','seconds')],[0,1]).status,'HOLD')
  assert.equal(review(question,[...readings,readings[0].replace('2 minutes','7 minutes')],[0,1]).status,'HOLD')
})

test('polar measurement queries use the same period, value, unit and source group', () => {
  const a = 'The recorded total tickets of hall A in 2018 was 2,080 tickets.'
  const b = 'The recorded total tickets of hall B in 2018 was 1,030 tickets.'
  const compare = 'Was the total tickets of hall A smaller than that of hall B in 2018?'
  assert.equal(review(compare,[a,b],[0,1]).reason, 'CONTRADICTED_BY_REPORTED_VALUES')
  assert.equal(review(compare,[a,b],[0]).reason, 'MISSING_GROUP_OR_PERIOD')
  assert.equal(review(compare,[a,b.replace('2018','2019')],[0,1]).status, 'HOLD')
  assert.equal(review(compare,[a,b,a.replace('2,080','980')],[0,1]).status, 'HOLD')
  assert.equal(review('Was the total tickets of hall A 2,080 tickets in 2018?',[a]).reason,'EVIDENCE_SUPPORTS_CLAIM')
  assert.equal(review('Was the total tickets of hall A 980 tickets in 2018?',[a]).status, 'CONFIRMED_IN_SCOPE')
  assert.equal(review('Was the total tickets of hall A 980 passengers in 2018?',[a]).status, 'HOLD')
  assert.equal(review('Was the total tickets of hall A 2,08 tickets in 2018?',[a]).status,'HOLD')
})

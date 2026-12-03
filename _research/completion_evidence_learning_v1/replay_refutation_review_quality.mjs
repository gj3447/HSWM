/** Read-only historical regression replay; never an independent heldout result. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { routeRefutation } from './refutation_review_queue.mjs'
import { reviewRefutation } from './refutation_scope_check.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const normalized = value => value.replace(/\s+/g, ' ').trim().toLowerCase()
const [qualityArg, scifactArg, cohortArg] = process.argv.slice(2)
const quality = resolve(qualityArg ?? '.hswm-local/judgment-quality-v2')
const scifact = resolve(scifactArg ?? '.hswm-local/judgment-scifact-v1')
const cohortPath = resolve(cohortArg ?? '_research/completion_evidence_learning_v1/refutation-reach-cohort-20261202.json')
const planBytes = readFileSync(join(quality, 'plan.json'))
const summaryBytes = readFileSync(join(quality, 'summary.json'))
assert.equal(hash(planBytes), 'e72f1cada2ed5e903f24f57f11d2031cfc15c831cecfa72f6fa5a32eda88d052')
assert.equal(hash(summaryBytes), '7d30ee78c25948e22f2c4c8ffd023d814fd1baaf65b0e9218ac9164e46e37921')
const plan = JSON.parse(planBytes), summary = JSON.parse(summaryBytes)
assert.equal(summary.status, 'VERIFIED_NATIVE_SHORT_JUDGMENT')
assert.equal(summary.frozenState, true)
const testCases = plan.cases.filter(item => item.split === 'test')
assert.equal(testCases.length, 30)
const pinNames = new Set(plan.pins.map(pin => pin.path.split('/').at(-1)))
for (const name of ['judgment-domain.mts', 'quality-run.mjs', 'short-judgment.mts', 'judgment-sources.v1.json']) assert(pinNames.has(name))

function boundSignal(row, item) {
  if (row.status !== 'COMPLETE') return {category: 'INVALID', indices: [], certificateValid: false}
  const trace = row.stages.at(-1).result.execution.trace
  const wire = JSON.parse(readFileSync(join(quality, 'wire', row.wireIds.at(-1) + '-response.json')))
  const raw = JSON.parse(wire.response.choices[0].message.content)
  for (const ref of [trace.traceContent, trace.responseContent]) {
    const bytes = readFileSync(join(quality, 'stores/frozen/objects', ref.sha256))
    assert.equal(hash(bytes), ref.sha256)
    if (ref === trace.responseContent) assert.deepEqual(JSON.parse(bytes), raw)
    else {
      const {traceContent, ...original} = trace
      assert.deepEqual(JSON.parse(bytes), original)
    }
  }
  assert.equal(trace.prediction, raw.prediction)
  assert.equal(trace.uncertainty, raw.uncertainty)
  const category = row.operator === 'direct' ? JSON.parse(raw.prediction).relation : {S:'SUPPORTED',R:'REFUTED',U:'INSUFFICIENT'}[raw.prediction]
  assert.equal(category, JSON.parse(row.prediction).relation)
  const match = /^EVIDENCE: (none|\d+(?:,\d+)*)$/.exec(raw.uncertainty.trim())
  const indices = !match || match[1] === 'none' ? [] : match[1].split(',').map(Number)
  return {category, indices, certificateValid: !!match && indices.length <= 5 &&
    new Set(indices).size === indices.length && indices.every(i => i < item.sentences.length)}
}
const rows = new Map()
for (const name of readdirSync(join(quality, 'rows')).sort()) {
  if (!name.endsWith('.json')) continue
  const row = JSON.parse(readFileSync(join(quality, 'rows', name)))
  if (row.split !== 'test' || !['direct', 'reasoned'].includes(row.operator)) continue
  const key = row.caseId + '/' + row.operator
  assert(!rows.has(key))
  rows.set(key, row)
}
assert.equal(rows.size, 60)
const cohortBytes = readFileSync(cohortPath), cohort = JSON.parse(cohortBytes)
assert.equal(cohort.sourceLockSha256, '091db2f3a780334d48090413d1860b23f8224af6b1191777fb28ad87cfca5a78')
const sourceFiles = {}
for (const pin of cohort.files) {
  const raw = readFileSync(join(scifact, pin.path))
  assert.equal(raw.length, pin.bytes)
  assert.equal(hash(raw), pin.sha256)
  sourceFiles[pin.path] = raw.toString('utf8').trim().split('\n').map(JSON.parse)
}
const corpus = new Map(sourceFiles['corpus.jsonl'].map(row => [row.doc_id, row]))
const claims = new Map([...sourceFiles['claims_train.jsonl'], ...sourceFiles['claims_dev.jsonl']].map(row => [row.id, row]))
const candidateIds = new Set(cohort.caseIds)
assert.equal(candidateIds.size, 243)
const candidate = new Map()
for (const id of candidateIds) {
  const parts = id.split('-'), claim = claims.get(Number(parts[1])), document = corpus.get(Number(parts[2]))
  assert(claim && document)
  candidate.set(id, { group: undefined, claim: normalized(claim.claim), source: normalized(document.abstract.join(' ')) })
}
const parent = new Map()
const find = value => { if (!parent.has(value)) parent.set(value, value); let root = value; while (parent.get(root) !== root) root = parent.get(root); return root }
const union = (left, right) => { const a = find(left), b = find(right); if (a !== b) parent.set(a < b ? b : a, a < b ? a : b) }
for (const claim of claims.values()) for (const id of new Set([...claim.cited_doc_ids, ...Object.keys(claim.evidence).map(Number)])) union('c:' + claim.id, 'd:' + id)
const names = new Map()
for (const id of parent.keys()) { const group = find(id); if (!names.has(group)) names.set(group, []); names.get(group).push(id) }
const groups = new Map([...names].map(([group, ids]) => [group, hash(ids.sort().join('|'))]))
for (const [id, item] of candidate) item.group = groups.get(find('c:' + id.split('-')[1]))

const candidateGroups = new Set([...candidate.values()].map(item => item.group))
const candidateClaims = new Set([...candidate.values()].map(item => item.claim))
const candidateSources = new Set([...candidate.values()].map(item => item.source))
const counts = () => ({selected: 0, correct: 0, falseRefutations: 0})
const grade = { cases: testCases.length, actualRefutations: 0, baseline: counts(), agree: counts(), confirmed: counts() }
for (const item of testCases) {
  assert(!candidateIds.has(item.id))
  assert(!candidateGroups.has(item.group))
  assert(!candidateClaims.has(normalized(item.question)))
  assert(!candidateSources.has(normalized(item.sentences.join(' '))))
  const direct = boundSignal(rows.get(item.id + '/direct'), item), reasoned = boundSignal(rows.get(item.id + '/reasoned'), item)
  const baseline = reasoned.category === 'REFUTED' && reasoned.certificateValid && reasoned.indices.length > 0
  const routed = routeRefutation(direct, reasoned)
  const agree = routed.status === 'PRIORITY_BOTH_R'
  const reviewed = agree ? reviewRefutation({ question: item.question, sentences: item.sentences, cited: routed.cited }) : { status: 'NOT_ROUTED' }
  const confirmed = reviewed.status === 'CONFIRMED_IN_SCOPE'
  const goldR = item.expected.relation === 'REFUTED'
  grade.actualRefutations += Number(goldR)
  for (const [key, selected] of Object.entries({baseline, agree, confirmed})) {
    if (selected) {
      grade[key].selected++
      grade[key].correct += Number(goldR)
      grade[key].falseRefutations += Number(!goldR)
    }
  }
}
console.log(JSON.stringify({
  contract: 'hswm-historical-quality-refutation-regression/v1',
  status: 'HISTORICAL_REGRESSION_ONLY_NOT_FRESH_HELDOUT',
  qualityPlanSha256: hash(planBytes), qualitySummarySha256: hash(summaryBytes),
  refutationReachCohortSha256: hash(cohortBytes), sourceLockSha256: cohort.sourceLockSha256,
  disjointness: { ids: true, groups: true, normalizedClaims: true, normalizedSources: true },
  grade, modelCalls: 0, writes: 0,
}, null, 2))

// Read the settled local ledger and apply its frozen SciFact scorers. No dispatch.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [prepared, data] = process.argv.slice(2)
if (process.argv.length !== 4) throw Error('Usage: node score_paired_accuracy_20261202.mjs PREPARED_ROOT HYDRATED_SCIFACT_ROOT')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
function pinned(path, digest) {
  const bytes = readFileSync(path)
  assert.equal(hash(bytes), digest, String(path))
  return bytes
}
const seal = JSON.parse(pinned(join(prepared, 'plan.json'), 'd9707512a266745e1a096777b3821b72e5ad06a234fdfccb3ace8199096e6042'))
const { study } = JSON.parse(pinned(join(prepared, 'design.json'), seal.designSha256))
const cohort = JSON.parse(readFileSync(new URL('./refutation-reach-cohort-20261202.json', import.meta.url)))
const ledger = '77f257d2f9ff6b845be2599967cc7569d77b5703a1746fbd5f95f1e3309cd6c5'
const scorerDir = resolve(prepared, '../runner/_research/completion_evidence_learning_v1')
// Check all three interacting modules before importing either evaluator.
for (const name of ['domain.mts', 'judgment-domain.mts', 'short-judgment.mts']) {
  const matches = seal.pins.filter(pin => basename(pin.path) === name)
  assert.equal(matches.length, 1)
  pinned(join(scorerDir, name), matches[0].sha256)
}
const { canonical, normal } = await import(pathToFileURL(join(scorerDir, 'domain.mts')))
const { judge, parseJudgment, sourceFor } = await import(pathToFileURL(join(scorerDir, 'judgment-domain.mts')))
const { assessShort } = await import(pathToFileURL(join(scorerDir, 'short-judgment.mts')))
assert.equal(hash(canonical(study.plan)), seal.studyPlanSha256)
assert.equal(study.plan.screenedPoolSha256, cohort.candidateGroupsSha256)
assert.deepEqual(study.plan.cases.map(c => c.id).sort(), [...cohort.caseIds].sort())
const sourceFiles = Object.fromEntries(cohort.files.map(pin => {
  const raw = pinned(join(data, pin.path), pin.sha256)
  return [pin.path, raw.toString().trim().split('\n').map(JSON.parse)]
}))
const documents = new Map(sourceFiles['corpus.jsonl'].map(c => [c.doc_id, c]))
const claims = new Map([...sourceFiles['claims_train.jsonl'], ...sourceFiles['claims_dev.jsonl']].map(c => [c.id, c]))
const cases = new Map()
for (const row of study.plan.cases) {
  const [, cid, did] = row.id.split('-')
  const claim = claims.get(Number(cid))
  const doc = documents.get(Number(did))
  const annotations = claim.evidence[did] ?? []
  assert(claim.cited_doc_ids.includes(Number(did)) || annotations.length > 0)
  const labels = [...new Set(annotations.map(a => a.label))]
  assert(labels.length <= 1 && labels.every(l => ['SUPPORT', 'CONTRADICT'].includes(l)))
  const expected = { relation: !labels.length ? 'INSUFFICIENT' : labels[0] === 'SUPPORT' ? 'SUPPORTED' : 'REFUTED', decision: 'ANSWER' }
  const reference = { expected, rationales: annotations.map(a => a.sentences), labelSource: 'SCIFACT_EXPERT_ANNOTATION;NOINFO_ONLY_FOR_CITED_ABSTRACT_WITHOUT_ANNOTATED_EVIDENCE' }
  assert.equal(hash(canonical(reference)), row.referenceSha256)
  const item = { ...reference, documentId: doc.doc_id, title: doc.title, sentences: doc.abstract, task: 'VERIFY_CLAIM' }
  assert.equal(hash(canonical({contract: 'hswm-claim-source-input/v1', claim: normal(claim.claim).normalize('NFC'), sourceSha256: hash(sourceFor(item))})), row.inputSha256)
  cases.set(row.id, item)
}

function score(item, operator, response, request) {
  const schema = request.response_format.json_schema.schema.properties
  let value
  try { value = JSON.parse(response.choices[0].message.content) } catch { value = null }
  const valid = value && typeof value === 'object' && Object.keys(value).sort().join(',') === 'prediction,uncertainty'
    && schema.prediction.enum.includes(value.prediction) && typeof value.uncertainty === 'string'
    && value.uncertainty.length <= schema.uncertainty.maxLength && !value.uncertainty.includes('\n')
    && new RegExp(schema.uncertainty.pattern).test(value.uncertainty)
  if (!valid) return { category: 'INVALID', labelCorrect: false, grounded: false }
  const {prediction, uncertainty} = value
  const assessment = operator === 'direct' ? judge(item, prediction, uncertainty) : assessShort(item, prediction, uncertainty)
  const decoded = operator === 'direct' ? parseJudgment(prediction) : assessment.decoded
  return {category: decoded?.relation ?? 'INVALID', certificateValid: assessment.certificateValid,
    labelCorrect: assessment.labelCorrect, grounded: assessment.correct}
}

const wire = join(prepared, 'live/wire')
const files = new Set(readdirSync(wire))
const metrics = {}, confusion = {}, byCase = new Map(), responseHashes = new Map()
let responses = 0, skips = 0
for (const [index, stage] of study.plan.schedule.entries()) {
  const number = index + 1, stem = String(number).padStart(4, '0')
  const intentFile = stem + '-intent.json', responseFile = stem + '-response.json'
  assert(files.delete(intentFile))
  const intent = JSON.parse(readFileSync(join(wire, intentFile)))
  const episode = {caseId: stage.caseId, arm: stage.arm, mode: stage.phase + '_' + stage.operator}
  assert.deepEqual(intent.episode, episode)
  assert.equal(intent.number, number)
  assert.equal(intent.planSha256, ledger)
  const item = cases.get(stage.caseId)
  let outcome
  if (Object.hasOwn(intent, 'skippedAfter')) {
    assert(!files.has(responseFile) && stage.phase === 'JUDGE')
    const ancestor = study.plan.schedule[intent.skippedAfter - 1]
    assert(ancestor.phase === 'ANALYZE' && ancestor.arm === stage.arm && ancestor.caseId === stage.caseId)
    assert.equal(intent.trigger, responseHashes.get(intent.skippedAfter))
    outcome = { category: 'SKIPPED', labelCorrect: false, grounded: false }
    skips++
  } else {
    assert(files.delete(responseFile))
    const record = JSON.parse(readFileSync(join(wire, responseFile)))
    const req = Buffer.from(intent.body, 'base64'), raw = Buffer.from(record.body, 'base64')
    assert.equal(hash(req), intent.bodySha256)
    assert.equal(record.requestSha256, intent.bodySha256)
    assert.equal(hash(raw), record.bodySha256)
    assert.equal(record.number, number)
    assert.equal(record.planSha256, ledger)
    assert.deepEqual(record.episode, episode)
    responseHashes.set(number, record.bodySha256)
    responses++
    if (stage.phase !== 'JUDGE') continue
    outcome = score(item, stage.operator, JSON.parse(raw), JSON.parse(req))
  }
  const key = stage.arm + '/' + stage.operator
  const metricsRow = metrics[key] ??= {total: 0, labelCorrect: 0, grounded: 0, invalid: 0, skipped: 0}
  metricsRow.total++
  metricsRow.labelCorrect += Number(outcome.labelCorrect)
  metricsRow.grounded += Number(outcome.grounded)
  metricsRow.invalid += Number(outcome.category === 'INVALID' || outcome.certificateValid === false)
  metricsRow.skipped += Number(outcome.category === 'SKIPPED')
  const outcomes = byCase.get(stage.caseId) ?? {}
  assert(!Object.hasOwn(outcomes, key))
  outcomes[key] = outcome.grounded
  byCase.set(stage.caseId, outcomes)
  if (key === 'independent/reasoned') {
    const row = confusion[item.expected.relation] ??= {}
    row[outcome.category] = (row[outcome.category] ?? 0) + 1
  }
}
assert.equal(files.size, 0)
assert.equal(responses, 1694)
assert.equal(skips, 7)
assert(Object.values(metrics).every(row => row.total === cases.size))
const jointlyGrounded = Object.fromEntries(['independent', 'shared'].map(arm => [arm,
  [...byCase.values()].filter(r => r[arm + '/direct'] && r[arm + '/reasoned']).length]))
console.log(JSON.stringify({study: seal.studyPlanSha256, cases: cases.size, responses, skips, metrics, jointlyGrounded, independentReasonedConfusion: confusion}, null, 2))

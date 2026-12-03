// Read the settled local ledger and apply its frozen SciFact scorers. No dispatch.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [prepared, data, ...flags] = process.argv.slice(2)
const reviewCase = flags.length === 2 && flags[0] === '--review-case' ? flags[1] : null
const refutationReview = flags.length === 1 && flags[0] === '--refutation-review'
const operatorDecisions = flags.length === 1 && flags[0] === '--operator-decisions'
const operatorDecisionAnalysis = flags.length === 1 && flags[0] === '--operator-decision-analysis'
if (!prepared || !data || !(flags.length === 0 || refutationReview || reviewCase || operatorDecisions || operatorDecisionAnalysis)) throw Error('Usage: node score_paired_accuracy_20261202.mjs PREPARED_ROOT HYDRATED_SCIFACT_ROOT [--refutation-review | --review-case CASE_ID | --operator-decisions | --operator-decision-analysis]')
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
const { judge, parseJudgment, parseCertificate, sourceFor } = await import(pathToFileURL(join(scorerDir, 'judgment-domain.mts')))
const { assessShort, decodeShort } = await import(pathToFileURL(join(scorerDir, 'short-judgment.mts')))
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
  const item = { ...reference, question: claim.claim, documentId: doc.doc_id, title: doc.title, sentences: doc.abstract, task: 'VERIFY_CLAIM' }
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
  if (!valid) return { category: 'INVALID', certificateValid: false, indices: [], labelCorrect: false, grounded: false }
  const {prediction, uncertainty} = value
  const proof = parseCertificate(uncertainty, item.sentences.length)
  const decoded = operator === 'direct' ? parseJudgment(prediction) : decodeShort(prediction, uncertainty, item)
  const assessment = operator === 'direct' ? judge(item, prediction, uncertainty) : assessShort(item, prediction, uncertainty)
  return {category: decoded?.relation ?? 'INVALID', certificateValid: proof !== null, indices: proof?.evidence ?? [],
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
  outcomes[key] = outcome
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
  [...byCase.values()].filter(r => r[arm + '/direct']?.grounded && r[arm + '/reasoned']?.grounded).length]))
const baseOutput = {study: seal.studyPlanSha256, cases: cases.size, responses, skips, metrics, jointlyGrounded, independentReasonedConfusion: confusion}
function publicSignal(outcome) {
  return {category: outcome.category, certificateValid: outcome.certificateValid === true, indices: outcome.indices ?? []}
}
function decisionsForOperators() {
  const result = {}
  for (const [caseId, outcomes] of byCase) {
    const item = cases.get(caseId)
    result[caseId] = {
      sourceSha256: hash(sourceFor(item)),
      questionSha256: hash(item.question),
      independent: {direct: publicSignal(outcomes['independent/direct']), reasoned: publicSignal(outcomes['independent/reasoned'])},
      shared: {direct: publicSignal(outcomes['shared/direct']), reasoned: publicSignal(outcomes['shared/reasoned'])},
    }
  }
  return result
}
if (operatorDecisions) {
  // Deliberately label-blind: no question, sentence, reference, or gold field is emitted.
  console.log(JSON.stringify({study: seal.studyPlanSha256, cases: cases.size, responses, skips,
    operatorDecisions: decisionsForOperators()}, null, 2))
} else if (operatorDecisionAnalysis) {
  const {analyzeOperatorDecisions} = await import('./operator_decision_analysis.mjs')
  const decisions = decisionsForOperators()
  const goldById = Object.fromEntries([...cases].map(([id, item]) => [id, item.expected.relation]))
  // Aggregate only: decision JSON and gold are never co-emitted at per-case granularity.
  console.log(JSON.stringify({study: seal.studyPlanSha256, cases: cases.size, responses, skips,
    operatorDecisionAnalysis: analyzeOperatorDecisions(decisions, goldById)}, null, 2))
} else if (!refutationReview && !reviewCase) {
  console.log(JSON.stringify(baseOutput, null, 2))
} else {
  const {routeRefutation} = await import('./refutation_review_queue.mjs')
  const {reviewRefutation} = await import('./refutation_scope_check.mjs')
  const queue = {}, reviewed = {}, routeCounts = {}, holdCauses = {}
  for (const [id, outcomes] of byCase) {
    const direct = publicSignal(outcomes['independent/direct'])
    const reasoned = publicSignal(outcomes['independent/reasoned'])
    const route = routeRefutation(direct, reasoned)
    routeCounts[route.status] = (routeCounts[route.status] ?? 0) + 1
    if (route.status === 'NOT_ROUTED') continue
    const item = cases.get(id)
    queue[id] = {...route, sourceSha256: hash(sourceFor(item)), questionSha256: hash(item.question), direct, reasoned}
    if (route.status !== 'PRIORITY_BOTH_R') continue
    const result = reviewRefutation({question: item.question, sentences: item.sentences, cited: route.cited})
    reviewed[id] = result
    if (result.status === 'HOLD') holdCauses[result.reason] = (holdCauses[result.reason] ?? 0) + 1
  }
  if (reviewCase) {
    const entry = queue[reviewCase]
    if (!entry) throw Error('Case is outside the refutation review queue')
    const item = cases.get(reviewCase)
    console.log(JSON.stringify({caseId: reviewCase, ...entry, question: item.question,
      evidence: entry.cited.map(index => ({index, text: item.sentences[index]})),
      scopeReview: reviewed[reviewCase] ?? null}, null, 2))
  } else {
    // Join the references after prioritization and scope review. The case view stays label-blind.
    const refuted = [...cases.values()].filter(item => item.expected.relation === 'REFUTED').length
    function evaluate(ids) {
      const correct = ids.filter(id => cases.get(id).expected.relation === 'REFUTED').length
      return {selected: ids.length, correct, falseRefutations: ids.length - correct, missedRefutations: refuted - correct,
        precision: ids.length ? correct / ids.length : null, recall: refuted ? correct / refuted : null}
    }
    const baseline = Object.keys(queue).filter(id => queue[id].reasoned.category === 'REFUTED' && queue[id].reasoned.indices.length)
    const confirmed = Object.keys(reviewed).filter(id => reviewed[id].status === 'CONFIRMED_IN_SCOPE')
    const evaluation = {baseline: evaluate(baseline), priority: evaluate(Object.keys(reviewed)), confirmed: evaluate(confirmed)}
    console.log(JSON.stringify({...baseOutput, routeCounts, refutationQueue: queue, refutationReview: reviewed,
      holdCauses, evaluation, modelCalls: 0}, null, 2))
  }
}

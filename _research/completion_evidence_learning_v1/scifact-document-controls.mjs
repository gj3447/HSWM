/** Run the five document study conditions in separate native stores using caller-supplied transport. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { documentObservationsMedia } from './document-activation.mjs'
import { cloneNativeStore, io, need, policies, policyHash, withStore } from './run.mjs'
import { executeDocumentStudyCase, initializeDocumentStudy, stageCaseSource } from './scifact-document-study.mjs'
import { arms } from './efficacy-certificate.mts'

const store = (root, arm) => join(root, 'stores', arm)
const copy = (root, from, to) => io(async () => ({ from, to, ...await cloneNativeStore(store(root, from), store(root, to)) }))
const nativeStore = (r, root, arm, use) => withStore(r, root, arm,
  r.CanonicalAtomV2DurableRuntime.pipe(Effect.flatMap(use)))

const rotatedArms = index => [...arms.slice(index % arms.length), ...arms.slice(0, index % arms.length)]

export const documentWireSchedule = schedule => [
  ...schedule.filter(row => row.mode === 'TRAIN').map(row => ({ arm: 'learned', mode: row.mode, caseId: row.id })),
  ...schedule.filter(row => row.mode === 'AUDIT').flatMap((row, index) =>
    rotatedArms(index).map(arm => ({ arm, mode: row.mode, caseId: row.id })))
]

export function documentStudyPrefix(schedule, limit) {
  const ordered = documentWireSchedule(schedule)
  const count = limit ?? ordered.length
  if (!Number.isSafeInteger(count) || count < 1 || count > ordered.length) throw new Error('Invalid verified completion prefix length')
  const prefix = ordered.slice(0, count)
  const training = prefix.filter(episode => episode.mode === 'TRAIN')
  const audit = prefix.filter(episode => episode.mode === 'AUDIT')
  const trainingComplete = training.length === schedule.filter(row => row.mode === 'TRAIN').length
  return { training, audit, trainingComplete, complete: count === ordered.length,
    stores: trainingComplete ? arms : arms.filter(arm => arm !== 'removed' && arm !== 'restored') }
}

/** No dispatch policy is added here. The caller's transport supplies authorization and metering. */
export const runDocumentControls = (r, root, study, cell, httpFor, limit) => Effect.gen(function* () {
  const cases = new Map(study.cases.map(item => [item.id, item]))
  const schedule = study.plan.schedule
  yield* need(study.planSha256 === sha256(canonical(study.plan)) && cases.size === schedule.length &&
    schedule.length === new Set(schedule.map(episode => episode.id)).size && schedule.every(episode => cases.has(episode.id)),
    'Study cases differ from their registered schedule')
  const trainingCount = schedule.filter(episode => episode.mode === 'TRAIN').length
  const auditCount = schedule.filter(episode => episode.mode === 'AUDIT').length
  yield* need(trainingCount && auditCount && trainingCount + auditCount === schedule.length, 'Study needs independent training and audit cases')
  const prefix = yield* io(async () => documentStudyPrefix(schedule, limit))
  const entries = new Map(schedule.map(entry => [entry.id, entry]))
  yield* io(() => mkdir(root, { mode: 0o700 }))
  yield* io(() => mkdir(join(root, 'stores'), { mode: 0o700 }))
  const initial = yield* nativeStore(r, root, 'parent', runtime => initializeDocumentStudy(r, runtime))
  const copies = [yield* copy(root, 'parent', 'learned'), yield* copy(root, 'parent', 'observations')]

  const learned = yield* nativeStore(r, root, 'learned', runtime => Effect.gen(function* () {
    let policy = initial
    const rows = []
    const receipts = []
    for (const { caseId } of prefix.training) {
      const entry = entries.get(caseId), item = cases.get(caseId)
      const result = yield* executeDocumentStudyCase(r, runtime, study, item, policy, cell,
        httpFor({ arm: 'learned', mode: 'TRAIN', item }))
      yield* need(result.status === 'UPDATED' && result.readback?.atom.key && result.receipt.trace, 'Training did not admit and read its successor')
      policy = result.readback.atom.key
      receipts.push({ caseId: entry.id, inputSha256: entry.inputSha256, receipt: result.receipt })
      rows.push({ caseId: entry.id, question: item.question, document: result.receipt.evidence.content.sha256,
        operator: result.execution.selection.candidateId, prediction: result.execution.trace.prediction,
        evidence: result.execution.trace.uncertainty, reward: result.assessment.reward, trace: result.receipt.trace.sha256 })
    }
    if (!prefix.trainingComplete) return { policy, rows, receipts, observations: null, content: null }
    const content = Buffer.from(canonical({ contract: 'hswm-document-training-observations/v1',
      studyPlanSha256: study.planSha256, episodes: rows }))
    const observations = yield* runtime.stageContent(documentObservationsMedia, content)
    return { policy, rows, receipts, observations, content }
  }))
  let observed = null
  if (prefix.trainingComplete) {
    observed = yield* nativeStore(r, root, 'observations', runtime => Effect.gen(function* () {
      for (const { caseId } of prefix.training) yield* stageCaseSource(r, runtime, cases.get(caseId))
      return yield* runtime.stageContent(documentObservationsMedia, learned.content)
    }))
    yield* need(canonical(observed) === canonical(learned.observations), 'Matched control did not receive the identical training observations')
    copies.push(yield* copy(root, 'observations', 'removed'), yield* copy(root, 'learned', 'restored'))
  }

  const expectedRevision = { parent: initial, observations: initial, removed: initial,
    learned: learned.policy, restored: learned.policy }
  const phases = {}
  for (const arm of prefix.stores) {
    phases[arm] = yield* nativeStore(r, root, arm, runtime => Effect.gen(function* () {
      const policy = yield* policies(runtime)
      yield* need(policy.length === 1 && canonical(policy[0].key) === canonical(expectedRevision[arm]), `Policy revision differs for ${arm}`)
      return { policySha256: policy[0].content.sha256, policiesSha256: policyHash(policy) }
    }))
  }
  yield* need(phases.parent.policiesSha256 === phases.observations.policiesSha256 && (!prefix.trainingComplete ||
    phases.removed.policiesSha256 === phases.observations.policiesSha256 && phases.learned.policiesSha256 === phases.restored.policiesSha256) &&
    phases.learned.policiesSha256 !== phases.observations.policiesSha256, 'Paired control policy hashes do not match removal and restoration')

  const rows = []
  for (const { arm, caseId } of prefix.audit) {
    const entry = entries.get(caseId), item = cases.get(caseId)
    const result = yield* nativeStore(r, root, arm, runtime => executeDocumentStudyCase(r, runtime, study, item,
      expectedRevision[arm], cell, httpFor({ arm, mode: 'AUDIT', item }), arm === 'parent' ? undefined : observed))
    yield* need(result.status === 'AUDITED' && result.receipt.trace && result.receipt.policyAfter === null &&
      result.receipt.policyContentSha256 === phases[arm].policySha256 &&
      result.receipt.observationsSha256 === (arm === 'parent' ? undefined : observed.sha256), 'AUDIT used a different policy or observation packet')
    rows.push({ arm, caseId, inputSha256: entry.inputSha256, receipt: result.receipt,
      correct: result.assessment.reward === 1, modelUsage: result.execution.trace?.modelUsage ?? null })
  }
  return { studyPlanSha256: study.planSha256, copies, phases, training: learned.rows, trainingReceipts: learned.receipts, observations: observed,
    audit: rows, callsInCompletedSchedule: prefix.training.length + prefix.audit.length }
})

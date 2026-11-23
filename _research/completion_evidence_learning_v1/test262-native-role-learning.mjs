#!/usr/bin/env node
/** Outcome-driven native activation with an exact observation-only control. */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js'
import { canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js'
import { HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js'
import { executeSelectedSemanticContext, prepareSemanticContext } from '../../src/hswm/effect-runtime/dist/semantic-context-runtime.js'
import { prepareActivationInitialization, readActivationPolicy } from '../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js'
import { executeActivationLoop } from '../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js'
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js'
import { selectedGoal } from './test262-role-ablation.mjs'

const costStudy = ['run-cost', 'audit-cost'].includes(process.argv[2])
const contract = costStudy ? 'hswm-test262-native-role-cost-learning/v1' : 'hswm-test262-native-role-learning/v1'
const contextScaleBytes = 1024
const json = JSON.stringify
const encode = value => Buffer.from(json(value))
const decode = data => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
const sha = data => createHash('sha256').update(data).digest('hex')
const hash = value => sha(json(value))
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const equal = (a, b) => json(a) === json(b)
const write = (path, value) => writeFileSync(path, json(value) + '\n', { flag: 'wx', mode: 0o600 })
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const checkedRead = (path, expected) => {
  const bytes = readFileSync(path)
  need(sha(bytes) === expected, 'Input evidence differs from its registered commitment')
  return JSON.parse(decode(bytes))
}
const right = value => {
  if (Either.isLeft(value)) throw new Error(value.left.detail ?? String(value.left))
  return value.right
}

const schemaVersion = costStudy ? 'hswm:test262:cost-activation:v1' : 'hswm:test262:activation:v1'
const journalLineageId = 'journal:test262-activation'
const owner = 'owner:test262-activation'
const authorizationRef = 'authorization:test262-activation'
const scope = 'scope:test262-activation'
const config = costStudy
  ? { encoderRevision: 'test262/parse-context-one-hot/v1', featureNames: ['script', 'module'], alpha: 1 }
  : { encoderRevision: 'test262/parse-goal-fields/v1', featureNames: ['bias', 'moduleOverride'], alpha: 1 }
const cell = { base_url: 'https://fixture.invalid/v1', model: 'local-node-activation-probe', max_tokens: 64 }
const key = (atomUid, revisionId = 0) => ({ schemaVersion, lineageId: 'lineage:test262-activation', atomUid, revisionId })
const policyKey = revision => key('policy:role-preservation', revision)
const target = revision => ({ key: policyKey(revision), owner, authorizationRef, scope, decidedAt: '2026-11-23T00:00:00.000Z' })
const candidates = [
  { id: 'omit', summary: 'Read the default parse goal only.', relationUids: ['rule:omit'] },
  { id: 'preserve', summary: 'Use the declared parse-goal override when present.', relationUids: ['rule:preserve'] },
]
const spec = event => ({ contract: 'hswm-semantic-context-spec/v1', event, candidates,
  mandatoryRelationUids: [], maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0 })
const schema = {
  _tag: 'HSWMCanonicalSchemaV2', contractVersion: 'hswm-canonical-schema-contract/v2', schemaVersion,
  scientificStatus: 'UNJUDGED', bootstrapTrustStatement: 'Local compile-only policy learning probe.',
  owners: [{ address: owner, obligation: 'Owns the two parse selectors and their activation policy.' }],
  kinds: [
    { kind: 'semantic_participant', form: 'ENTITY', revisionPolicy: 'SINGLETON',
      allowedOwners: [owner], minimumArity: 0, referenceContracts: [] },
    { kind: 'semantic_relation', form: 'RELATION', revisionPolicy: 'SINGLETON',
      allowedOwners: [owner], minimumArity: 3, referenceContracts: [{
        referenceType: 'hswm:semantic:role',
        roles: (costStudy ? ['subject', 'context', 'evidence', 'exception'] : ['subject', 'context', 'evidence'])
          .map(role => ({ role, minimum: role === 'exception' ? 0 : 1, maximum: 1, targetKinds: ['semantic_participant'] })),
      }] },
    { kind: 'semantic_context_policy', form: 'RELATION', revisionPolicy: 'LINEAR',
      allowedOwners: [owner], minimumArity: 1, referenceContracts: [
        { referenceType: 'hswm:context-policy:scope', roles: [
          { role: 'candidate-root', minimum: 1, maximum: 72, targetKinds: ['semantic_relation'] },
        ] },
        { referenceType: 'hswm:reference:supersedes', roles: [
          { role: 'hswm:role:predecessor', minimum: 0, maximum: 1, targetKinds: ['semantic_context_policy'] },
        ] },
      ] },
  ],
}
const schemaBytes = right(canonicalAtomV2SchemaContentBytes(schema))
const schemaSha256 = sha(schemaBytes)
const grants = [{ authorizationRef, schemaVersion, schemaContentSha256: schemaSha256, scopes: [scope], allowedWriteOwners: [owner] }]
const runEffect = (fn, directory) => Effect.runPromise(fn.pipe(
  Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(directory, journalLineageId, schemaBytes, grants)),
  Effect.provide(NodePosixServicesLive),
))

function study(prepared, source, sourcePin, previousPin) {
  const { plan, planSha256 } = prepared.frozen
  need(hash(plan) === planSha256 && prepared.newProviderCalls === 0 && plan.evidenceSha256 === sourcePin &&
    source.measurement.retained === 51, 'Input plans do not belong to the same frozen cohort')
  const refs = new Map(source.plan.cases.map(row => [row.id, row]))
  const rows = plan.requests.filter(row => row.arm === 'intact').map(row => {
    const ref = refs.get(row.caseId), assigned = plan.comparison[row.slot]
    const original = source.offlinePublicSourceTextBySha256[ref.sha256]
    need(sha(row.requestBytes) === row.requestSha256 && assigned.requestSha256 === row.requestSha256 &&
      sha(original) === ref.sha256, 'Frozen case bytes changed')
    const content = JSON.parse(row.requestBytes).messages[0].content
    const event = content.slice(content.indexOf('\n') + 1)
    const packet = JSON.parse(event)
    const sourceSha256 = sha(packet.source)
    const expected = assigned.reference
    need(selectedGoal(packet) === expected.goal && event.length < 8192 &&
      equal(expected, ref.reference), 'Original expected parse task changed')
    return { id: row.caseId, event, sourceSha256, originalSha256: ref.sha256, original,
      group: ref.path.slice(0, ref.path.lastIndexOf('/')), expected }
  })
  const trainingDir = 'test/language/module-code'
  let train, audit, splitBasis
  if (costStudy) {
    const selected = module => rows.filter(row => hasOverride(row.event) === module)
      .sort((a, b) => sha(contract + ':' + a.id).localeCompare(sha(contract + ':' + b.id))).slice(0, 8)
    const script = selected(false), module = selected(true)
    need(script.length === 8 && module.length === 8, 'Need eight candidates per observed role context')
    train = script.flatMap((row, i) => [row, module[i]])
    const ids = new Set(train.map(row => row.id))
    audit = rows.filter(row => !ids.has(row.id))
    splitBasis = { rankedBy: 'SHA256(protocol + colon + case ID), taken within each role context', trainingPerContext: 8 }
  } else {
    train = rows.filter(row => row.group === trainingDir).sort((a, b) => a.id < b.id ? -1 : 1).slice(0, 8)
    audit = rows.filter(row => row.group !== trainingDir)
    splitBasis = { trainingDirectory: trainingDir }
  }
  const hashes = new Set(train.flatMap(row => [row.sourceSha256, row.originalSha256]))
  need(audit.length === (costStudy ? 35 : 27) &&
    audit.every(row => !hashes.has(row.sourceSha256) && !hashes.has(row.originalSha256)), 'Holdout overlaps training')
  const reward = costStudy ? 'ZERO_IF_WRONG_ELSE_ONE_DIVIDED_BY_ONE_PLUS_ACTUAL_BOUND_FRAME_BYTES_OVER_1024'
    : 'EXACT_GOAL_AND_OUTCOME_AGAINST_OFFICIAL_PARSE'
  const planLock = { contract, sourcePin, previousPin, planSha256,
    split: { ...splitBasis, training: train.map(row => row.id), audit: audit.map(row => row.id) },
    config, candidateIds: candidates.map(item => item.id), reward, nativeModelCalls: 0 }
  return { planLock, train, audit }
}

function parse(source, goal) {
  try {
    if (goal === 'Module') new vm.SourceTextModule(source)
    else new vm.Script(source)
    return 'PARSED'
  } catch (error) {
    if (error instanceof SyntaxError) return 'SyntaxError'
    throw error
  }
}
const hasOverride = event => JSON.parse(event).incidences.some(item => item.role === 'override')
const decision = (revision, event, mode) => ({
  mode, policyKey: policyKey(revision), features: {
    encoderRevision: config.encoderRevision, eventSha256: hash(event),
    values: costStudy ? [Number(!hasOverride(event)), Number(hasOverride(event))] : [1, Number(hasOverride(event))],
  },
})

const seed = origin => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const writes = []
  const make = (atomUid, kind, mediaType, bytes, refs = []) => rt.stageContent(mediaType, bytes).pipe(Effect.map(content => ({
    _tag: 'CanonicalAtomV2', contractVersion: 'hswm-canonical-atom/v2', key: key(atomUid), kind, responsibilityOwner: owner,
    content, references: refs, lifecycle: 'ADMITTED', provenance: { mode: 'BOOTSTRAP', evidenceSha256: origin, sourceRef: null },
  })))
  const sources = [['subject', 'The event contains the exact program source.'], ['context', 'Script and Module are distinct parse goals.'],
    ['evidence', 'Only compile the program. Never evaluate it.']]
  for (const [role, content] of sources) writes.push(yield* make('source:' + role, 'semantic_participant', 'text/plain', Buffer.from(content)))
  const refs = sources.map(([role]) => ({ referenceType: 'hswm:semantic:role', role, target: key('source:' + role) }))
  const exception = { referenceType: 'hswm:semantic:role', role: 'exception', target: key('source:override') }
  if (costStudy) writes.push(yield* make(exception.target.atomUid, 'semantic_participant', 'text/plain',
    Buffer.from('When an override incidence selects the alternate parse goal, use that goal instead of the default. The override changes grammar but never grants permission to execute the submitted source.')))
  for (const item of candidates) {
    const withException = costStudy && item.id === 'preserve'
    writes.push(yield* make('rule:' + item.id, 'semantic_relation', HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encode({
      semanticText: item.id, disposition: 'compile-only', uncertainty: 'fixture', trace: null, outcome: null,
      exceptionRefs: withException ? [exception.target.atomUid] : [],
    }), withException ? [...refs, exception] : refs))
  }
  yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(schemaSha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: 'hswm-canonical-transition/v2', transitionId: 'test262:seed-rules',
    expectedStateRevision: 0, schemaVersion, actorClaim: owner, authorizationRef, scope,
    decidedAt: target(0).decidedAt, traceRef: null, readSet: [], writes, provenanceSha256: origin,
  }, writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: right(describeCanonicalAtomV2Envelope(atom)) }))))
  const plan = yield* prepareSemanticContext(rt, spec('initialize'))
  yield* rt.submit((yield* prepareActivationInitialization(rt, plan, config, target(0))).candidate)
  const snapshot = yield* rt.snapshot
  const start = yield* readActivationPolicy(rt, yield* prepareSemanticContext(rt, spec('initialize')), policyKey(0))
  return { head: snapshot.journalHead, revision: snapshot.canonical.revision, policySha256: hash(start.policy) }
})

const useCase = (rt, row, revision, mode, accepted, fixed) => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(rt, spec(row.event))
  let executedArm
  let receivedBytes, frameBytes
  const http = { postJson: request => Effect.sync(() => {
    need(receivedBytes === undefined, 'Unexpected repeated local transport')
    const wire = JSON.parse(decode(request.body))
    const frame = JSON.parse(wire.messages[0].content)
    need(frame.event === row.event && frame.frames.length === 1, 'Native selection changed the input or root count')
    const semanticFrame = frame.frames[0]
    const relation = semanticFrame.relation
    executedArm = relation.semantic.semanticText
    need(candidates.some(item => item.id === executedArm) && relation.key.atomUid === 'rule:' + executedArm,
      'Runtime sent a different role rule')
    if (costStudy) {
      const exceptions = semanticFrame.roles.filter(role => role.role === 'exception')
      need(exceptions.length === Number(executedArm === 'preserve') &&
        equal(exceptions.map(item => item.key.atomUid), relation.semantic.exceptionRefs),
        'Executed role scope differs from the selected rule')
    }
    frameBytes = Buffer.byteLength(json(frame.frames))
    const packet = JSON.parse(frame.event)
    const source = packet.source
    need(sha(source) === row.sourceSha256, 'Bound code source drift')
    const goal = selectedGoal(executedArm === 'omit' ? { ...packet,
      incidences: packet.incidences.filter(item => item.role !== 'override') } : packet)
    receivedBytes = request.body.byteLength
    return encode({ choices: [{ message: { content: json({ prediction: goal + ':' + parse(source, goal),
      uncertainty: 'compiled-by-node-vm' }) } }] })
  }) }
  let acceptedRecord
  const evaluate = execution => Effect.sync(() => {
    need(sha(row.original) === row.originalSha256, 'Independent Test262 source drift')
    const observed = parse(row.original, row.expected.goal)
    need(observed === row.expected.outcome && execution.trace !== null && Number.isSafeInteger(frameBytes),
      'Independent parse outcome or measured input missing')
    const correct = execution.trace.prediction === row.expected.goal + ':' + observed
    const reward = !correct ? 0 : costStudy ? 1 / (1 + frameBytes / contextScaleBytes) : 1
    return { reward, observed: row.expected.goal + ':' + observed,
      source: 'test262:published-parse:' + row.originalSha256, continue: true }
  })
  let result
  if (fixed) {
    const candidateId = fixed === 'contextual' ? hasOverride(row.event) ? 'preserve' : 'omit' : fixed
    const execution = yield* executeSelectedSemanticContext(rt, plan,
      { planSha256: plan.planSha256, status: 'SELECTED', candidateId }, cell, http, 'semantic_fields_v1')
    result = { execution, assessment: yield* evaluate(execution), status: 'AUDITED' }
  } else {
    result = yield* executeActivationLoop(rt, plan, {
      mode, decision: decision(revision, row.event, mode === 'TRAIN' ? 'EXPLORE' : 'EXPLOIT'),
      cell, target: target(revision + 1), presentation: 'semantic_fields_v1',
    }, {
      http, evaluate,
      admit: proposal => Effect.gen(function* () {
        need(accepted && mode === 'TRAIN', 'Audit attempted an owner write')
        acceptedRecord = (yield* rt.submit(proposal.candidate)).receipt.record
      }),
    })
  }
  const trace = result.execution.trace
  need(trace && trace.transport && result.execution.selection.candidateId === executedArm && receivedBytes !== undefined,
    'Selected rule differs from actual local execution')
  const parsed = trace.prediction.split(':')
  return { id: row.id, group: row.group, sourceSha256: row.sourceSha256, policyRead: fixed ? null : policyKey(revision),
    policySha256: result.execution.selection.policySha256, candidate: executedArm,
    prediction: trace.prediction, observed: result.assessment.observed,
    roleContext: hasOverride(row.event) ? 'module' : 'script', frameBytes,
    reward: result.assessment.reward, parseOutcomeCorrect: parsed[1] === row.expected.outcome,
    trace: trace.traceContent, request: trace.requestContent, response: trace.responseContent, transport: trace.transport, wireBytes: receivedBytes,
    update: result.status === 'UPDATED' ? {
      record: acceptedRecord, policyKey: result.proposal.policyKey, outcome: result.proposal.outcomeContent,
      policySha256: hash(result.readback.policy), arms: result.readback.policy.arms,
    } : null }
})

const trainStore = (rows, origin) => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const results = []
  const mirrored = new Map()
  for (const [revision, row] of rows.entries()) {
    const measured = yield* useCase(rt, row, revision, 'TRAIN', true)
    need(measured.update?.policyKey.revisionId === revision + 1 && measured.update.outcome &&
      measured.update.policySha256 !== measured.policySha256, 'TRAIN did not read back an updated policy')
    const descriptors = [measured.trace, measured.update.outcome, measured.request, measured.response,
      measured.transport.request, measured.transport.response]
    for (const descriptor of descriptors) {
      const content = yield* rt.readContent(descriptor)
      need(sha(content) === descriptor.sha256, 'Observation bytes changed during readback')
      mirrored.set(descriptor.sha256, { descriptor, body: Buffer.from(content).toString('base64') })
    }
    results.push(measured)
  }
  const snapshot = yield* rt.snapshot
  need(results.length === rows.length, 'Training incompletely executed')
  return { origin, results, mirrored: [...mirrored.values()], head: snapshot.journalHead, revision: snapshot.canonical.revision }
})

const mirrorObservations = (records, parent) => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  for (const { descriptor, body } of records) {
    const staged = yield* rt.stageContent(descriptor.mediaType, Buffer.from(body, 'base64'))
    need(equal(staged, descriptor), 'Observation-only control received different bytes')
  }
  const state = yield* rt.snapshot
  need(equal(state.journalHead, parent.head), 'Observation staging modified the control journal')
  return records.map(row => row.descriptor)
})

const audit = config => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const starting = yield* rt.snapshot
  need(equal(starting.journalHead, config.head), 'Reopened journal is not the frozen branch')
  const active = yield* readActivationPolicy(rt, yield* prepareSemanticContext(rt, spec('initialize')), policyKey(config.revision))
  need(hash(active.policy) === config.policySha256, 'Reopened policy differs from the committed branch')
  for (const descriptor of config.observations) {
    const data = yield* rt.readContent(descriptor)
    need(sha(data) === descriptor.sha256, 'Observation-only readback drifted')
  }
  const rows = yield* Effect.forEach(config.rows, row => useCase(rt, row, config.revision, 'AUDIT', false, config.fixed))
  const ending = yield* rt.snapshot
  need(equal(ending.journalHead, starting.journalHead) && rows.every(row => row.update === null &&
    (config.fixed ? row.policyRead === null : row.policySha256 === config.policySha256)), 'Held-out audit changed or ignored a policy')
  return { pid: process.pid, journalHead: starting.journalHead, policyKey: policyKey(config.revision),
    policySha256: config.policySha256, observationObjects: config.observations.length, rows,
    exactTask: rows.filter(row => row.prediction === row.observed).length,
    exactParseOutcome: rows.filter(row => row.parseOutcomeCorrect).length,
    totalWireBytes: rows.reduce((sum, row) => sum + row.wireBytes, 0),
    totalFrameBytes: rows.reduce((sum, row) => sum + row.frameBytes, 0) }
})

async function main([command, first, second, third, fourth, fifth]) {
  need(typeof vm.SourceTextModule === 'function', 'Run Node with --experimental-vm-modules')
  if ((command === 'audit' || command === 'audit-cost') && first && second && third === undefined) {
    process.stdout.write(json(await runEffect(audit(read(second)), first)) + '\n')
    return
  }
  need((command === 'run' || command === 'run-cost') && first && second && third && fourth && fifth,
    'Usage: test262-native-role-learning.mjs run|run-cost PREPARATION PREPARATION_SHA SOURCE_EVIDENCE SOURCE_SHA NEW_DIRECTORY')
  const { planLock, train, audit: held } = study(checkedRead(first, second), checkedRead(third, fourth), fourth, second)
  const output = resolve(fifth)
  mkdirSync(output, { mode: 0o700 })
  const planSha256 = hash(planLock)
  write(join(output, 'frozen-split.json'), { planLock, planSha256 })
  const trainedDir = join(output, 'learned'), parentDir = join(output, 'parent'), obsDir = join(output, 'observation-only')
  mkdirSync(trainedDir, { mode: 0o700 })
  const parent = await runEffect(seed(planSha256), trainedDir)
  // Journal slots and their objects must stay hard-linked within each private fork.
  const fixedBranches = costStudy ? [{ branch: 'fixed-preserve', fixed: 'preserve' },
    { branch: 'contextual-rule', fixed: 'contextual' }] : []
  for (const destination of [parentDir, obsDir, ...fixedBranches.map(({ branch }) => join(output, branch))]) {
    execFileSync('cp', ['-a', '--', trainedDir, destination], { timeout: 10_000 })
  }
  const trained = await runEffect(trainStore(train, planSha256), trainedDir)
  const observed = await runEffect(mirrorObservations(trained.mirrored, parent), obsDir)
  const finalPolicy = trained.results.at(-1).update.policySha256
  const branches = [
    { branch: 'parent', directory: parentDir, revision: 0, policySha256: parent.policySha256, head: parent.head, observations: [] },
    { branch: 'observation-only', directory: obsDir, revision: 0, policySha256: parent.policySha256, head: parent.head, observations: observed },
    { branch: 'learned', directory: trainedDir, revision: train.length, policySha256: finalPolicy, head: trained.head, observations: observed },
    ...fixedBranches.map(item => ({ ...item, directory: join(output, item.branch), revision: 0,
      policySha256: parent.policySha256, head: parent.head, observations: [] })),
  ]
  const outcomes = []
  for (const config of branches) {
    const path = join(output, config.branch + '-audit.json')
    write(path, { ...config, rows: held })
    const result = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--experimental-vm-modules',
      fileURLToPath(import.meta.url), costStudy ? 'audit-cost' : 'audit', config.directory, path], { encoding: 'utf8', timeout: 120_000 }))
    need(result.pid !== process.pid && result.rows.length === held.length, 'Audit did not execute separately')
    outcomes.push({ branch: config.branch, ...result })
    process.stderr.write('Verified ' + config.branch + ' on ' + result.rows.length + ' held-out files\n')
  }
  const signature = branch => branch.rows.map(row => [row.id, row.candidate, row.reward])
  need(equal(signature(outcomes[0]), signature(outcomes[1])), 'Read-only observations changed baseline decisions')
  const report = { contract, status: 'LOCAL_NATIVE_OUTCOME_LEARNING_VERIFIED', externalModelCalls: 0, node: process.version,
    planLock, planSha256, parent, training: { head: trained.head, rows: trained.results },
    observationOnly: { copied: observed, head: parent.head }, outcomes }
  write(join(output, 'report.json'), report)
  process.stdout.write(json({ status: report.status, updates: trained.results.length, heldOut: held.length,
    outcomes: outcomes.map(({ branch, exactTask, exactParseOutcome, observationObjects, totalWireBytes, totalFrameBytes }) =>
      ({ branch, exactTask, exactParseOutcome, observationObjects, totalWireBytes, totalFrameBytes })) }) + '\n')
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(String(error.stack ?? error) + '\n')
  process.exitCode = 2
})

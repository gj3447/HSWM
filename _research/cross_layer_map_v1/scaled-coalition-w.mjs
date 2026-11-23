/** Train and reopen an independent upper policy over exact, separately learned lower policies. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js'
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js'
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js'
import { executeSelectedSemanticContext, prepareSemanticContext } from '../../src/hswm/effect-runtime/dist/semantic-context-runtime.js'
import {
  executeContextActivation, prepareActivationInitialization, prepareActivationLearning, readActivationPolicy,
} from '../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js'
import { encodePairedActivationFeatures } from '../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js'

const owner = 'owner:scaled-syntax-upper'
const observer = 'owner:context-test'
const authorizationRef = 'authorization:scaled-syntax-upper'
const observerRef = 'authorization:scaled-syntax-lower-observer'
const scope = 'scope:scaled-syntax'
const schemaVersion = 'hswm:scaled-coalition-syntax:v1'
const lineage = 'lineage:scaled-coalition-upper'
const decidedAt = '2026-11-23T00:00:00.000Z'
const branches = ['bias', 'contextual']
const roleRef = 'hswm:semantic:role'
const policyScope = 'hswm:context-policy:scope'
const supersedes = 'hswm:reference:supersedes'
const priorRole = 'hswm:role:predecessor'
const config = { encoderRevision: 'scaled/node-delegation/v1', featureNames: ['bias', 'exportInCjs'], alpha: 1 }
const configFor = input => input.exportTemplate ? {
  ...config, encoderRevision: 'scaled/node-export-template-delegation/v1',
  featureNames: [...config.featureNames, 'exportInsideTemplate'],
} : config
const cell = { base_url: 'https://fixture.invalid/v1', model: 'local-upper-delegation', max_tokens: 32 }
const schema = {
  _tag: 'HSWMCanonicalSchemaV2', contractVersion: 'hswm-canonical-schema-contract/v2',
  schemaVersion, scientificStatus: 'UNJUDGED', bootstrapTrustStatement: 'Local scoped syntax observations and delegation.',
  owners: [{ address: owner, obligation: 'Own the upper routing policy.' },
    { address: observer, obligation: 'Observe but do not admit upper policy revisions.' }],
  kinds: [
    { kind: 'semantic_participant', form: 'ENTITY', revisionPolicy: 'SINGLETON', allowedOwners: [owner],
      minimumArity: 0, referenceContracts: [] },
    { kind: 'semantic_relation', form: 'RELATION', revisionPolicy: 'SINGLETON', allowedOwners: [owner],
      minimumArity: 3, referenceContracts: [{ referenceType: roleRef, roles: ['subject', 'context', 'evidence'].map(role => ({
        role, minimum: 1, maximum: 1, targetKinds: ['semantic_participant'],
      })) }] },
    { kind: 'semantic_context_policy', form: 'RELATION', revisionPolicy: 'LINEAR', allowedOwners: [owner],
      minimumArity: 1, referenceContracts: [
        { referenceType: policyScope, roles: [{ role: 'candidate-root', minimum: 1, maximum: 2, targetKinds: ['semantic_relation'] }] },
        { referenceType: supersedes, roles: [{ role: priorRole, minimum: 0, maximum: 1, targetKinds: ['semantic_context_policy'] }] },
      ] },
  ],
}

const need = (condition, detail) => { if (!condition) throw new Error(detail) }
const digest = raw => createHash('sha256').update(raw).digest('hex')
const bytes = value => Buffer.from(JSON.stringify(value))
const parse = raw => JSON.parse(Buffer.from(raw).toString('utf8'))
const same = (a, b) => bytes(a).equals(bytes(b))
const unwrap = value => {
  if (Either.isLeft(value)) throw new Error(value.left.detail ?? String(value.left))
  return value.right
}
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(schema))
const schemaPin = digest(schemaBytes)
const key = (atomUid, revisionId = 0) => ({ schemaVersion, lineageId: lineage, atomUid, revisionId })
const learnedKey = revision => key('policy:upper-learned', revision)
const target = key => ({ key, owner, authorizationRef, scope, decidedAt })
const grant = (authorizationRef, allowedWriteOwners) => ({
  authorizationRef, allowedWriteOwners, schemaVersion, schemaContentSha256: schemaPin, scopes: [scope],
})
const layer = (root, role = owner) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, 'journal:scaled-coalition-upper',
  schemaBytes, [role === owner ? grant(authorizationRef, [owner]) : grant(observerRef, [observer])])

const spec = event => ({
  contract: 'hswm-semantic-context-spec/v1', event, mandatoryRelationUids: [],
  candidates: branches.map(id => ({ id, summary: 'Delegate to ' + id, relationUids: ['delegate:' + id] })),
  maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0,
})
const binds = child => ({ key: child.policyKey, owner: child.owner, journalHeadSha256: child.head, evidenceSha256: child.evidenceSha256 })
const rawFile = file => {
  const source = readFileSync(file.path)
  need(digest(source) === file.sha256 && parse(file.event).sourceSha256 === file.sha256, 'Incorrect upper source bytes or event')
  return source
}

function measureNode(file) {
  const raw = rawFile(file)
  const result = spawnSync(process.execPath, ['--check', file.path], { env: {}, timeout: 3000, maxBuffer: 262144, encoding: 'utf8' })
  need(!result.error && result.signal === null && (result.status === 0 || result.status === 1), 'Upper Node syntax observation unavailable')
  need(raw.equals(rawFile(file)), 'Upper source changed during syntax observation')
  return result.status
}

function runLower(input, branch, file) {
  const child = input.lower[branch]
  const lower = spawnSync(process.execPath, ['--input-type=module', '-e', input.lowerScript, JSON.stringify({
    ...input.lowerCommon, ...child, expectedJournalHead: child.head, files: [file], independentRules: false
  })], { cwd: input.lowerCwd, env: {}, encoding: 'utf8', timeout: 20000, maxBuffer: 65536 })
  need(!lower.error && lower.signal === null && lower.status === 0, 'Lower scoped execution failed: ' + lower.stderr?.slice(-1000))
  const [observed, ...extra] = JSON.parse(lower.stdout)
  need(observed && !extra.length && observed.exit === null && observed.processId !== process.pid && observed.id === file.id &&
    observed.sourceSha256 === file.sha256 && observed.eventSha256 === digest(bytes(file.event)) &&
    same(observed.policyKey, child.policyKey) && observed.evidenceSha256 === child.evidenceSha256 &&
    observed.journalHeadSha256 === child.head && observed.policyOwner === child.owner && ['0', '1'].includes(observed.prediction),
  'Lower result escaped its exact source, owner policy or journal head')
  return {
    branch, policyKey: observed.policyKey, owner: observed.policyOwner, journalHeadSha256: observed.journalHeadSha256,
    evidenceSha256: observed.evidenceSha256, prediction: observed.prediction,
    sourceSha256: observed.sourceSha256, traceSha256: observed.traceSha256,
    processId: observed.processId, bodyBytes: observed.bodyBytes,
  }
}

const stageAtom = (runtime, id, kind, payload, seedSha256, references = [], mediaType = 'application/json') =>
  runtime.stageContent(mediaType, bytes(payload)).pipe(Effect.map(content => ({
    _tag: 'CanonicalAtomV2', contractVersion: 'hswm-canonical-atom/v2', key: key(id), kind, responsibilityOwner: owner,
    content, references, provenance: { mode: 'BOOTSTRAP', sourceRef: null, evidenceSha256: seedSha256 }, lifecycle: 'ADMITTED',
  })))

const seedUpper = (runtime, input, lock) => Effect.gen(function* () {
  const subject = yield* stageAtom(runtime, 'current-test', 'semantic_participant', { condition: 'Node syntax only' }, lock.sha256)
  const context = yield* stageAtom(runtime, 'scope', 'semantic_participant', { maximumDelegations: 1, lock }, lock.sha256)
  const delegates = yield* Effect.forEach(branches, branch => Effect.gen(function* () {
    const scoped = yield* stageAtom(runtime, 'lower:' + branch, 'semantic_participant', binds(input.lower[branch]), lock.sha256)
    const references = [['subject', subject], ['context', context], ['evidence', scoped]].map(([role, atom]) => ({
      referenceType: roleRef, role, target: atom.key,
    }))
    const relation = yield* stageAtom(runtime, 'delegate:' + branch, 'semantic_relation', {
      semanticText: 'Request one exact policy to forecast the scoped syntax outcome.', disposition: 'delegate',
      uncertainty: 'observed only in separate Node check', exceptionRefs: [], trace: null, outcome: null,
    }, lock.sha256, references, 'application/vnd.hswm.llm-semantic-relation-v1+json')
    return [scoped, relation]
  }))
  const writes = [subject, context, ...delegates.flat()]
  return yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(schemaPin, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: 'hswm-canonical-transition/v2',
    transitionId: 'seed:scaled-coalition-upper', expectedStateRevision: 0, schemaVersion, actorClaim: owner,
    authorizationRef, scope, decidedAt, traceRef: null, readSet: [], writes, provenanceSha256: lock.sha256,
  }, writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: unwrap(describeCanonicalAtomV2Envelope(atom)) }))))
})

const forecast = (runtime, input, policyKey, file, mode, fixedBranch) => Effect.gen(function* () {
  rawFile(file)
  const plan = yield* prepareSemanticContext(runtime, spec(file.event))
  const calls = []
  let upperBytes = 0
  const http = { postJson: request => Effect.sync(() => {
    need(calls.length === 0, 'Exceeded the upper delegation budget')
    upperBytes = request.body.byteLength
    const wire = parse(request.body)
    const prompt = JSON.parse(wire.messages[0].content)
    need(prompt.event === file.event && prompt.frames.length === 1, 'Unexpected upper scope or source')
    const frame = prompt.frames[0]
    const branch = frame.relation.key.atomUid.split(':')[1]
    need(branches.includes(branch), 'Upper selected an unknown lower scope')
    const evidence = frame.roles.find(role => role.role === 'evidence')
    need(evidence && same(JSON.parse(evidence.contentUtf8), binds(input.lower[branch])),
      'Upper request did not bind the correct lower journal and policy')
    calls.push(runLower(input, branch, file))
    return bytes({ choices: [{ message: { content: JSON.stringify({
      prediction: calls[0].prediction, uncertainty: 'one pinned local delegate',
    }) } }] })
  }) }
  const execution = fixedBranch
    ? yield* executeSelectedSemanticContext(runtime, plan, { planSha256: plan.planSha256, status: 'SELECTED',
      candidateId: fixedBranch }, cell, http)
    : yield* executeContextActivation(runtime, plan, {
      policyKey, mode, features: yield* encodePairedActivationFeatures(configFor(input), file.event),
    }, cell, http)
  need(calls.length === 1 && execution.trace && execution.selection.candidateId === calls[0].branch,
    'Upper forecast has no exact lower trace')
  const exit = measureNode(file)
  const expected = exit === 0 ? '1' : '0'
  const result = {
    id: file.id, sourceSha256: file.sha256, policyKey, exit, prediction: execution.trace.prediction,
    upperTraceSha256: execution.trace.traceContent.sha256, upperBytes, lower: calls[0],
    correct: execution.trace.prediction === expected,
  }
  return { plan, trace: execution.trace, result, expected }
})

const partition = input => ({
  manifestSha256: input.manifestSha256,
  train: input.train.map(({ id, sha256, event }) => ({ id, sha256, event })),
  audit: input.audit.map(({ id, sha256, event }) => ({ id, sha256, event })),
  lower: Object.fromEntries(branches.map(branch => [branch, binds(input.lower[branch])])),
  encoder: configFor(input),
  auditPolicies: ['learned', 'fixed-bias', 'fixed-contextual', ...(input.exportTemplate ? ['template-rule'] : [])],
  maximumDelegations: 1, lowerMaximumRules: 2,
})
const trainUpper = input => Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime
  const lock = yield* runtime.stageContent('application/json', bytes(partition(input)))
  yield* seedUpper(runtime, input, lock)
  const current = yield* prepareSemanticContext(runtime, spec(input.train[0].event))
  const initial = yield* prepareActivationInitialization(runtime, current, configFor(input), target(learnedKey(0)))
  yield* runtime.submit(initial.candidate)
  const observed = yield* Effect.forEach(input.train, (file, index) => Effect.gen(function* () {
    const { plan, trace, expected, result } = yield* forecast(runtime, input, learnedKey(index), file, 'EXPLORE')
    const measurement = yield* runtime.stageContent('application/json', bytes({
      contract: 'hswm-scaled-coalition-upper-observation/v1', lock, result,
    }))
    const proposal = yield* prepareActivationLearning(runtime, plan, {
      traceContent: trace.traceContent, reward: Number(result.correct), observed: expected,
      source: 'node:--check:sha256:' + measurement.sha256,
    }, target(learnedKey(index + 1)))
    if (index === 0) {
      const unauthorized = makeCanonicalAtomV2ContentBoundInput(schemaPin, {
        ...proposal.candidate.command, authorizationRef: observerRef,
      }, proposal.candidate.writeBindings)
      const refused = yield* Effect.gen(function* () {
        const limited = yield* CanonicalAtomV2DurableRuntime
        return yield* limited.submit(unauthorized)
      }).pipe(Effect.provide(layer(input.upperRoot, observer)), Effect.either)
      need(Either.isLeft(refused) && refused.left.reason === 'OWNER_DENIED', 'Lower observer could write upper W')
    }
    const committed = yield* runtime.submit(proposal.candidate)
    need(committed.receipt.commit.receipt.writeSet.length === 1 &&
      same(committed.receipt.commit.receipt.writeSet[0], learnedKey(index + 1)), 'Upper admission changed another scope')
    return { ...result, outcomeSha256: measurement.sha256, feedbackSha256: proposal.outcomeContent.sha256 }
  }))
  const final = yield* runtime.snapshot
  return { pid: process.pid, lock, trained: learnedKey(input.train.length), journalHeadSha256: final.journalHead.sha256,
    observed, observerDenied: 'OWNER_DENIED', modelCalls: 0 }
})

const auditUpper = input => Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime
  const opening = yield* runtime.snapshot
  const saved = input.trained
  need(process.pid !== saved.pid && opening.journalHead.sha256 === saved.journalHeadSha256 &&
    same(saved.trained, learnedKey(input.train.length)), 'Upper W could not be reopened at its original lineage')
  const raw = yield* runtime.readContent(saved.lock)
  need(Buffer.from(raw).equals(bytes(partition(input))), 'Upper assessment partition differs from its lock')
  const plan = yield* prepareSemanticContext(runtime, spec(input.audit[0].event))
  const { policy } = yield* readActivationPolicy(runtime, plan, saved.trained)
  need(same(policy.config, configFor(input)), 'Upper input representation changed at reopening')
  need(policy.arms.reduce((total, arm) => total + arm.observations, 0) === input.train.length &&
    policy.feedbackSha256 === saved.observed.at(-1)?.feedbackSha256, 'Reopened upper W did not consume its own observations')
  const evaluate = (policyKey, selectBranch = () => undefined) => Effect.forEach(input.audit, file =>
    forecast(runtime, input, policyKey, file, 'EXPLOIT', selectBranch(file)).pipe(Effect.map(({ result }) => result)))
  const learned = yield* evaluate(saved.trained)
  const fixed = yield* evaluate(null, () => 'bias')
  const fixedContextual = yield* evaluate(null, () => 'contextual')
  const rule = input.exportTemplate ? yield* evaluate(null, file => {
    const marker = parse(file.event).exportInsideTemplate
    need(marker === 0 || marker === 1, 'Missing parsed template scope for the manual rule')
    return marker === 1 ? 'bias' : 'contextual'
  }) : undefined
  const outcomes = rows => rows.map(row => [row.sourceSha256, row.exit])
  need(same(outcomes(learned), outcomes(fixed)) && same(outcomes(learned), outcomes(fixedContextual)) &&
    (!rule || same(outcomes(learned), outcomes(rule))),
    'Upper policies were not checked against the same independent sources')
  const controls = { bias: fixed, contextual: fixedContextual }
  need([learned, ...(rule ? [rule] : [])].every(rows => rows.every((row, index) =>
    controls[row.lower.branch][index].prediction === row.prediction)),
  'A conditional route did not reproduce its selected fixed delegate')
  need((yield* runtime.snapshot).journalHead.sha256 === opening.journalHead.sha256, 'Audit wrote to the upper journal')
  return { pid: process.pid, key: saved.trained, journalHeadSha256: opening.journalHead.sha256,
    armObservations: policy.arms.map(({ candidateId, observations }) => ({ candidateId, observations })),
    learned, fixed, fixedContextual, ...(rule ? { rule } : {}), featureNames: policy.config.featureNames, modelCalls: 0 }
})

if (import.meta.main) {
  const [phase, ...extra] = process.argv.slice(2)
  need(['train','audit'].includes(phase) && extra.length === 0, 'Usage: scaled-coalition-w.mjs train|audit < INPUT.json')
  const input = parse(readFileSync(0))
  const sourceHashes = [...input.train, ...input.audit].map(file => file.sha256)
  const expectedAuditSize = input.naturalTemplate === true
    ? input.exportTemplate === true && input.audit.length >= 12 && input.audit.length <= 16
    : input.audit.length === 16
  need(input.train.length === 8 && expectedAuditSize && new Set(sourceHashes).size === sourceHashes.length,
    'Expected disjoint sealed upper TRAIN and AUDIT')
  if (phase === 'train') mkdirSync(input.upperRoot, { mode: 0o700 })
  const result = await Effect.runPromise((phase === 'train' ? trainUpper(input) : auditUpper(input)).pipe(
    Effect.provide(layer(input.upperRoot)), Effect.provide(NodePosixServicesLive)))
  console.log(JSON.stringify(result))
}

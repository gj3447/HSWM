import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { executeActivationLoop } from '../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js'
import { cloneNativeStore, inventory, loadRuntime, matchedEntryContrast, policies, unwrap, withStore } from './run.mjs'
import { exploreActionSupport, explorePrefix } from './activation-exploration-audit.mjs'
import { config as studyConfig, key, seed, target as studyTarget } from './bootstrap.mjs'
import { sourceIds } from './corpus.mjs'
import { allowedResources, cases, features as studyFeatures } from './domain.mts'
import { controlledProtocol, projectTrainingObservations } from './matched-observations.mts'

const native = await Effect.runPromise(loadRuntime())
const config = { encoderRevision: 'exploration-audit-test/v1', featureNames: ['bias'], alpha: 0.5 }
const features = plan => ({ encoderRevision: config.encoderRevision, eventSha256: native.contextHash(plan.spec.event), values: [1] })

test('exploration audit checks all binary reward histories, including early rewards that suppress a rival', () => {
  const plan = { planSha256: 'fixture', spec: { event: 'fixture', mandatoryRelationUids: [], maximumContextBytes: 4096,
    candidates: [{ id: 'left' }, { id: 'right' }] }, bindings: [] }
  const visits = Array.from({ length: 4 }, () => ({ plan, features: features(plan) }))
  const cold = unwrap(native.initializeActivation(plan, config))

  const baseline = explorePrefix(native, cold, visits, 0.5)
  const candidate = explorePrefix(native, cold, visits, 6)
  assert.equal(baseline.rewardHistories, 16)
  assert.equal(baseline.minimumObservations, 0)
  assert.equal(candidate.rewardHistories, 16)
  assert.equal(candidate.minimumObservations, 2)
  assert.deepEqual(candidate.exampleCounts, { left: 2, right: 2 })
  assert.throws(() => explorePrefix(native, cold, visits.slice(0, 3), 6), /four visits/)
})

test('native TRAIN exposes both operators and paired AUDIT calls read the same training observations', async () => {
  const schema = native.traversalExampleSchema
  const bytes = unwrap(native.canonicalAtomV2SchemaContentBytes(schema))
  const decoded = unwrap(native.decodeCanonicalAtomV2SchemaContent(bytes))
  const grants = [{ authorizationRef: 'traversal-example', schemaVersion: schema.schemaVersion,
    schemaContentSha256: decoded.binding.content.sha256, scopes: ['isolated-example'] }]
  const memory = native.makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest('exploration-fixture', bytes, grants)
  const spec = native.traversalExampleStep('entry').spec
  const cell = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NO_NETWORK', max_tokens: 32 }
  const target = (arm, revision) => native.traversalExampleTarget(`policy:exploration:${arm}`, revision)
  const prepare = (runtime, input) => native.prepareSemanticContext(runtime, { ...spec, event: native.contextJson(input) })
  const prompts = []
  const http = { postJson: call => Effect.sync(() => {
    const wire = JSON.parse(new TextDecoder().decode(call.body))
    prompts.push(JSON.parse(wire.messages[0].content))
    return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: 'fixture', uncertainty: 'scripted' }) } }] }))
  }) }

  await Effect.runPromise(Effect.gen(function* () {
    const runtime = yield* native.CanonicalAtomV2DurableRuntime
    yield* native.seedTraversalExample(runtime)
    for (const arm of ['observations', 'learned']) {
      const plan = yield* prepare(runtime, { task: 'initialize' })
      const proposal = yield* native.prepareActivationInitialization(runtime, plan, { ...config, alpha: 6 }, target(arm, 0))
      yield* runtime.submit(proposal.candidate)
    }

    const observations = []
    const ports = {
      http,
      evaluate: execution => Effect.succeed({ reward: Number(execution.selection.candidateId === 'right'),
        observed: execution.selection.candidateId, source: 'SCRIPTED_TRAINING_ENVIRONMENT', continue: true }),
      admit: proposal => runtime.submit(proposal.candidate)
    }
    for (let i = 0; i < 4; i++) {
      const plan = yield* prepare(runtime, { task: 'train', visit: i })
      const result = yield* executeActivationLoop(runtime, plan, {
        cell, mode: 'TRAIN', presentation: 'canonical_json',
        decision: { policyKey: target('learned', i).key, features: features(plan), mode: 'EXPLORE' },
        target: target('learned', i + 1)
      }, ports)
      assert.equal(result.status, 'UPDATED')
      observations.push({ action: result.assessment.observed, reward: result.assessment.reward, trace: result.execution.trace.traceContent.sha256 })
      if (i === 3) assert.deepEqual(result.readback.policy.arms.map(arm => arm.observations), [2, 2])
    }

    const paired = yield* prepare(runtime, { task: 'evaluate', trainingObservations: observations })
    const selections = []
    for (const [arm, revision] of [['observations', 0], ['learned', 4]]) {
      const result = yield* executeActivationLoop(runtime, paired, {
        cell, mode: 'AUDIT', presentation: 'canonical_json',
        decision: { policyKey: target(arm, revision).key, features: features(paired), mode: 'EXPLOIT' },
        target: target(arm, revision + 1)
      }, { ...ports, admit: () => Effect.die('AUDIT must not admit a change') })
      assert.equal(result.status, 'AUDITED')
      assert.equal(result.execution.selection.policyKey.revisionId, revision)
      selections.push(result.execution.selection.candidateId)
    }
    assert.deepEqual(selections, ['left', 'right'])
    assert.equal(prompts.length, 6)
    const [control, learned] = prompts.slice(-2).map(prompt => JSON.parse(prompt.event))
    assert.deepEqual(control, learned)
    assert.deepEqual(learned.trainingObservations, observations)
  }).pipe(Effect.provide(memory)))
})

test('matched AUDIT entry compares durable W on identical inputs without issuing a request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'matched-entry-'))
  const stores = join(root, 'stores')
  const inStore = (arm, f, readOnly = false) => withStore(native, root, arm,
    Effect.flatMap(native.CanonicalAtomV2DurableRuntime, f), readOnly)
  const nodes = ['root', ...sourceIds].map(id => ({ id, ancestors: [], edges: [], source: `Fixture source for ${id}.`,
    navigation: { schema: 'usl-agent-context/v1', focus: id, planDigest: `sha256:${'a'.repeat(64)}`,
      links: [], meanings: [], paths: [], interpretation: { semanticTruth: 'NOT_EVALUATED', reachability: 'NOT_OBSERVED', execution: 'NOT_PLANNED' } }
  }))
  const p = { ...controlledProtocol, cases }
  const arms = ['observations', 'learned', 'removed', 'restored']
  const cell = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NO_NETWORK', max_tokens: 64 }
  const action = { action: 'ABSTAIN', reason: 'scripted' }
  let calls = 0
  try {
    await mkdir(stores, { mode: 0o700 })
    const contrast = await Effect.runPromise(Effect.gen(function* () {
      yield* inStore('observations', runtime => seed(native, runtime, nodes, { ...studyConfig, alpha: p.explorationAlpha }))
      for (const arm of ['learned', 'removed']) {
        yield* Effect.promise(() => cloneNativeStore(join(stores, 'observations'), join(stores, arm)))
      }
      const observations = yield* inStore('learned', runtime => Effect.gen(function* () {
        const attempts = []
        for (let round = 0; round < p.rounds; round++) for (const c of cases.filter(c => c.split === 'train')) {
          const result = yield* native.executeEvidenceTraversal(runtime, {
            entry: key('step:root'), question: c.question, mode: 'TRAIN', cell, allowedResources: allowedResources(c),
            maximumHops: p.maximumHops, maximumEvidenceBytes: p.maximumEvidenceBytes, maximumWireBytes: p.maximumWireBytes
          }, {
            features: (plan, step) => Effect.succeed({ encoderRevision: studyConfig.encoderRevision,
              eventSha256: native.contextHash(plan.spec.event), values: studyFeatures(c.question, 0, step.edges.length) }),
            predictionOptions: () => Effect.succeed([JSON.stringify(action)]),
            http: { postJson: () => Effect.sync(() => {
              calls++
              return Buffer.from(JSON.stringify({ choices: [{ message: {
                content: JSON.stringify({ prediction: JSON.stringify(action), uncertainty: 'scripted' })
              } }] }))
            }) },
            target: k => studyTarget(k.atomUid, k.revisionId + 1),
            evaluate: execution => Effect.succeed({ reward: Number(execution.selection.candidateId === 'premises'),
              observed: 'scripted', source: 'SCRIPTED_TRAINING_ENVIRONMENT', continue: true }),
            admit: proposal => runtime.submit(proposal.candidate)
          })
          const hop = result.hops[0]
          assert.equal(hop.result.status, 'UPDATED')
          attempts.push({ caseId: c.id, question: c.question, hops: [{
            step: hop.stepKey, action: hop.decision, selectedOperator: hop.result.execution.selection.candidateId,
            assessment: hop.result.assessment
          }] })
        }
        return attempts
      }))
      const bytes = new TextEncoder().encode(projectTrainingObservations(observations))
      let content
      for (const arm of ['observations', 'learned', 'removed']) {
        content = yield* inStore(arm, runtime => runtime.stageContent('application/vnd.hswm.matched-train-observations-v1+json', bytes))
      }
      yield* Effect.promise(() => cloneNativeStore(join(stores, 'learned'), join(stores, 'restored')))
      const snapshots = {}
      for (const arm of arms) snapshots[arm] = yield* inStore(arm, policies, true)
      const before = yield* Effect.promise(() => inventory(stores))
      const result = yield* matchedEntryContrast(native, root, p, content, snapshots)
      assert.deepEqual(yield* Effect.promise(() => inventory(stores)), before)
      assert.equal(calls, observations.length)
      return result
    }))
    assert.equal(contrast.rows.length, cases.filter(c => c.split === 'test').length)
    assert.equal(contrast.firstOperatorChanges, contrast.rows.length)
    for (const row of contrast.rows) {
      assert.equal(row.scopeBound, true)
      assert.deepEqual(row.arms.removed, row.arms.observations)
      assert.deepEqual(row.arms.restored, row.arms.learned)
      assert.equal(row.arms.observations.candidateId, 'direct')
      assert.equal(row.arms.learned.candidateId, 'premises')
      assert.equal(row.arms.learned.policyKey.revisionId, calls)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('balanced training can leave evaluation choices unchanged or switch them under different rewards', () => {
  const plan = { planSha256: 'fixture', spec: { event: 'fixture', mandatoryRelationUids: [], maximumContextBytes: 4096,
    candidates: [{ id: 'left' }, { id: 'right' }] }, bindings: [] }
  const anchor = { plan, features: features(plan) }
  const visits = Array(4).fill(anchor)
  const cold = unwrap(native.initializeActivation(plan, config))
  const support = exploreActionSupport(native, cold, visits, [anchor], 6)
  assert.equal(support.rewardHistories, 16)
  assert.equal(support.minimumObservations, 2)
  assert.deepEqual(support.initialChoices, ['left'])
  assert.ok(support.historiesByChangedAnchors[0] > 0)
  assert.ok(support.historiesByChangedAnchors[1] > 0)
  assert.equal(support.historiesByChangedAnchors[0] + support.historiesByChangedAnchors[1], 16)
  assert.deepEqual(support.unchangedExample, [0, 0, 0, 0])
  assert.deepEqual(support.changedExample.selected, ['right'])
  assert.throws(() => exploreActionSupport(native, cold, Array(13).fill(anchor), [anchor], 6), /bounded TRAIN/)
})

#!/usr/bin/env node
/** Select a development exploration setting from archived TRAIN contexts only. */
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { io, json, loadRuntime, need, unwrap, withStore } from './run.mjs'

const nativeDomain = new URL('../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js', import.meta.url)
const prefixLength = 4
const minimumPerOperator = 2
const alphaGrid = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const same = (a, b) => canonical(a) === canonical(b)

/** Exhaust the bounded binary reward space without imputing an outcome for any unchosen operator. */
export function explorePrefix(native, initial, visits, alpha) {
  if (visits.length < prefixLength || initial.arms.length !== 2 || initial.arms.some(arm => arm.observations !== 0)) {
    throw new Error('A cold two-operator policy and four visits are required')
  }
  const config = { ...initial.config, alpha }
  const cold = unwrap(native.initializeActivation(visits[0].plan, config))
  let states = [{ policy: cold, rewards: [] }]
  for (const { plan, features } of visits.slice(0, prefixLength)) {
    states = states.flatMap(({ policy, rewards }) => {
      const selected = unwrap(native.chooseActivation(plan, policy, features, 'EXPLORE'))
      return [0, 1].map(reward => {
        const history = [...rewards, reward]
        const feedback = sha256(canonical({ fixture: 'exhaustive binary exploration', history }))
        return { policy: unwrap(native.updateActivation(policy, selected.candidateId, features, reward, feedback)), rewards: history }
      })
    })
  }
  const worst = states.reduce((lowest, current) => {
    const minimum = state => Math.min(...state.policy.arms.map(arm => arm.observations))
    return minimum(current) < minimum(lowest) ? current : lowest
  })
  return {
    rewardHistories: states.length,
    minimumObservations: Math.min(...worst.policy.arms.map(arm => arm.observations)),
    exampleRewards: worst.rewards,
    exampleCounts: Object.fromEntries(worst.policy.arms.map(arm => [arm.candidateId, arm.observations]))
  }
}

const readTraining = (native, root, archive, frozen) => withStore(native, root, 'frozen', Effect.gen(function* () {
  const store = yield* native.CanonicalAtomV2DurableRuntime
  const contexts = new Map()
  const seen = new Set()
  for (const episode of archive.schedule.filter(episode => episode.mode === 'TRAIN')) {
    yield* need(!seen.has(episode.label) && archive.cases.some(c => c.split === 'train' && c.id === episode.caseId), 'Non-training or duplicate episode in exploration input')
    seen.add(episode.label)
    const row = yield* json(join(root, 'rows', `${episode.label}.json`))
    yield* need(row.mode === 'TRAIN' && row.arm === 'learned' && row.label === episode.label && row.caseId === episode.caseId, 'Archived training schedule differs')
    for (const hop of row.result.hops) {
      const stepUid = hop.stepKey.atomUid
      const { step } = yield* native.readEvidenceStep(store, hop.stepKey)
      const { selection, assembly, trace } = hop.result.execution
      const reward = hop.result.assessment.reward
      yield* need(selection.mode === 'EXPLORE' && (reward === 0 || reward === 1) && hop.result.status === 'UPDATED' && !!trace &&
        ['root', ...archive.trainingSources].includes(step.resource), 'Training exposure is outside the binary, admitted source scope')
      const event = assembly.payload.event
      const plan = yield* native.prepareSemanticContext(store, { ...step.spec, event })
      const genesis = frozen.find(item => item.key.atomUid === selection.policyKey.atomUid)
      yield* need(!!genesis && genesis.key.revisionId === 0 && !!hop.result.proposal && !!hop.result.readback, 'Missing cold policy or admitted successor')
      const entry = contexts.get(stepUid) ?? { initial: genesis.policy, visits: [] }
      entry.visits.push({ plan, features: selection.features, selected: selection.candidateId,
        policySha256: selection.policySha256, reward, feedback: hop.result.proposal.outcomeContent.sha256,
        readback: hop.result.readback.policy })
      contexts.set(stepUid, entry)
    }
  }
  yield* need(same([...contexts.keys()].sort(), ['root', ...archive.trainingSources].map(id => `step:${id}`).sort()), 'Missing visits to a declared training scope')
  return contexts
}), true)

const replayTraining = (native, context) => {
  let policy = context.initial
  for (const { plan, features, selected, policySha256, reward, feedback, readback } of context.visits) {
    const choice = unwrap(native.chooseActivation(plan, policy, features, 'EXPLORE'))
    if (choice.candidateId !== selected || choice.policySha256 !== policySha256) {
      throw new Error('Native replay selected a different historical operator or policy')
    }
    policy = unwrap(native.updateActivation(policy, selected, features, reward, feedback))
    if (!same(policy, readback)) throw new Error('Native replay differs from the archived admitted readback')
  }
  return Object.fromEntries(policy.arms.map(arm => [arm.candidateId, arm.observations]))
}

const audit = root => Effect.gen(function* () {
  const native = yield* loadRuntime()
  const bytes = yield* io(() => readFile(join(root, 'plan.json')))
  const archive = JSON.parse(bytes.toString('utf8'))
  const access = yield* json(join(root, 'access.json'))
  const planSha256 = sha256(bytes)
  yield* need(archive.contract === 'hswm-completion-evidence-study/v3' && archive.root === root && access.planSha256 === planSha256, 'v3 plan does not match the archive')
  const implementationSha256 = sha256(yield* io(() => readFile(nativeDomain)))
  yield* need(archive.pins.some(pin => pin.path === fileURLToPath(nativeDomain) && pin.sha256 === implementationSha256), 'Native activation kernel differs from the archived implementation')
  const pre = yield* json(join(root, 'pre-evaluation.json'))
  const contexts = yield* readTraining(native, root, archive, pre.snapshots.frozen)
  const history = Object.fromEntries([...contexts].map(([step, context]) => [step, replayTraining(native, context)]))
  const trials = alphaGrid.map(alpha => ({
    alpha,
    coverage: Object.fromEntries([...contexts].map(([step, { initial, visits }]) => [step, explorePrefix(native, initial, visits, alpha)]))
  }))
  const candidate = trials.find(trial => Object.values(trial.coverage).every(step => step.minimumObservations >= minimumPerOperator))
  return {
    status: candidate ? 'DEVELOPMENT_EXPLORATION_CANDIDATE' : 'NO_CANDIDATE_ON_TESTED_GRID',
    planSha256, implementationSha256, history,
    trainingVisits: Object.fromEntries([...contexts].map(([step, { visits }]) => [step, visits.length])),
    prefixLength, minimumPerOperator, trials, candidateAlpha: candidate?.alpha ?? null,
    newModelCalls: 0, scope: 'RECORDED_TRAIN_FEATURE_ORDER; NO_EFFICACY_OR_LIVE_W_UPDATE'
  }
})

if (import.meta.main) {
  const [, , directory, ...extra] = process.argv
  if (!directory || directory === '--help' || extra.length) {
    process.stdout.write('Usage: node _research/completion_evidence_learning_v1/activation-exploration-audit.mjs ARCHIVED_V3_STUDY\n')
    process.exitCode = directory === '--help' ? 0 : 2
  } else {
    try {
      const result = await Effect.runPromise(audit(await realpath(directory)))
      process.stdout.write(`${JSON.stringify(result)}\n`)
    } catch (error) {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
    }
  }
}

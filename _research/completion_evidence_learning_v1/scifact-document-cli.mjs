#!/usr/bin/env node
/** Prepare, rehearse, run and independently check a bounded SciFact document study. */
import { mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { actualTokens } from './guards.mts'
import { describeEfficacyDesign, arms } from './efficacy-certificate.mts'
import { boundedJson, io, loadRuntime, save, verifyNativeStorage } from './run.mjs'
import { pinsFor } from './judgment-run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { planDocumentStudy } from './scifact-document-study.mjs'
import { runDocumentControls } from './scifact-document-controls.mjs'
import { assessDocumentControls } from './scifact-document-accounting.mjs'

const self = fileURLToPath(import.meta.url)
const contract = 'hswm-scifact-document-run/v1'
const target = { base_url: 'http://127.0.0.1:18801/v1', model: 'qwen3-4b-real', max_tokens: 384 }
const scopeContract = 'hswm-scifact-document-scope/v1'
const pending = 'AUTHORIZATION_REQUIRED_FOR_PAST_TRAINING_RESULTS_IN_MODEL_INPUT'
const recipient = 'designated gj3447 HSWM maintainer/operator'
const transmitted = ['selected public claims and abstracts', 'fixed programs', 'prior TRAIN attempts and observed rewards', 'exact native content identities']
const usage = 'prepare ROOT HYDRATED_SCIFACT ARCHIVE_ROOT SETTINGS_JSON | rehearse ROOT | run ROOT | check ROOT rehearsal|live'
const run = effect => Effect.runPromise(effect)
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const load = async path => parse(await readFile(path))
const insist = (ok, message) => { if (!ok) throw new Error(message) }
const positive = value => Number.isSafeInteger(value) && value > 0
const bytesFor = value => Buffer.from(canonical(value))

async function prepare(input, dataset, archive, settingsPath) {
  const root = join(await realpath(dirname(resolve(input))), basename(input))
  const options = await load(settingsPath)
  insist(positive(options.maximumTotalTokens), 'A positive frozen total token budget is required')
  const available = await loadAvailableSciFact(dataset, archive)
  const study = planDocumentStudy(available, options.trainCount, options.auditCount)
  const design = { contract: 'hswm-paired-source-groups/v1', phase: options.phase, familyAlpha: options.familyAlpha,
    ...(options.qualityMethod ? { qualityMethod: options.qualityMethod } : {}),
    noninferiorityMargin: options.noninferiorityMargin, minimumTokenReduction: options.minimumTokenReduction,
    maximumEvaluationTokensPerGroup: options.maximumEvaluationTokensPerGroup,
    groups: study.plan.schedule.filter(row => row.mode === 'AUDIT').map(row => ({ id: row.group,
      cases: [{ id: row.id, inputSha256: row.inputSha256 }] })), knownExposureDigests: available.excludedInputDigests }
  describeEfficacyDesign(design)
  const maximumCalls = options.trainCount + arms.length * options.auditCount
  insist(options.maximumTotalTokens >= maximumCalls * target.max_tokens &&
    design.maximumEvaluationTokensPerGroup >= target.max_tokens, 'Frozen budget cannot cover even the output ceilings')
  const plan = { contract, root, target, design, designSha256: sha256(bytesFor(design)), study,
    maximumCalls, maximumTotalTokens: options.maximumTotalTokens, externalStages: options.externalStages ?? {}, pins: await pinsFor([self]) }
  await mkdir(root, { mode: 0o700 })
  const planPath = join(root, 'plan.json')
  await run(save(planPath, plan))
  const planSha256 = sha256(await readFile(planPath))
  await run(save(join(root, 'access.json'), { contract: scopeContract, planSha256, revoked: true, expiresAt: null,
    approvalBasis: pending, recipient, destination: target, purpose: 'Bounded native SciFact document study',
    visibility: 'REGISTERED_PRIVATE_MODEL_ROUTE', scope: transmitted,
    authority: 'Local preparation receipt does not grant provider execution', revocation: 'Set revoked=true before the next request' }))
  return { status: 'PREPARED', planSha256, designSha256: plan.designSha256, maximumCalls, modelCalls: 0 }
}

async function readPlan(path) {
  const root = await realpath(path)
  const bytes = await readFile(join(root, 'plan.json'))
  const plan = parse(bytes)
  insist(plan.contract === contract && plan.root === root && sha256(bytesFor(plan.design)) === plan.designSha256 &&
    sha256(bytesFor(plan.study.plan)) === plan.study.planSha256 && canonical(plan.target) === canonical(target) &&
    Number.isSafeInteger(plan.maximumCalls) && plan.maximumCalls === plan.study.plan.schedule.reduce((count, episode) => count + (episode.mode === 'TRAIN' ? 1 : arms.length), 0) &&
    positive(plan.maximumTotalTokens), 'Plan or source/design binding differs')
  describeEfficacyDesign(plan.design)
  const expected = await pinsFor([self])
  insist(canonical(expected) === canonical(plan.pins), 'Bound implementation or dependency bytes changed')
  return { root, plan, planSha256: sha256(bytes) }
}

async function access(prepared) {
  const registration = await load(join(prepared.root, 'access.json'))
  insist(registration.contract === scopeContract && registration.revoked === false && registration.planSha256 === prepared.planSha256 &&
    sha256(await readFile(join(prepared.root, 'plan.json'))) === prepared.planSha256 && registration.recipient === recipient &&
    canonical(registration.scope) === canonical(transmitted) && registration.visibility === 'REGISTERED_PRIVATE_MODEL_ROUTE' &&
    canonical(registration.destination) === canonical(target) && Date.now() < Date.parse(registration.expiresAt) &&
    typeof registration.approvalBasis === 'string' && registration.approvalBasis.trim() && registration.approvalBasis !== pending,
  'NOT_READY: missing, revoked, expired or changed provider authorization')
}

const verifyModel = async () => {
  const response = await fetch(`${target.base_url}/models`, { signal: AbortSignal.timeout(8000) })
  insist(response.ok, 'NOT_READY: model registration lookup failed')
  const catalog = await boundedJson(response)
  insist(catalog.data?.length === 1 && catalog.data[0].id === target.model, 'NOT_READY: registered model differs')
}

function measuredTransport(native, prepared) {
  let calls = 0, used = 0, problem = null
  const http = { postJson: request => io(async () => {
    await access(prepared)
    const plan = prepared.plan
    insist(calls < plan.maximumCalls && !problem, 'Provider budget or last usage unresolved')
    const body = parse(request.body)
    insist(request.url === `${target.base_url}/chat/completions` && body.model === target.model &&
      body.max_tokens === target.max_tokens, 'Provider request differs from its registration')
    const response = await fetch('http://127.0.0.1:18801/tokenize', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: body.model, messages: body.messages }),
      signal: AbortSignal.timeout(8000) })
    insist(response.ok, 'Tokenizer unavailable')
    const tokenized = await boundedJson(response)
    const bound = tokenized.count + target.max_tokens
    insist(positive(tokenized.count) && positive(tokenized.max_model_len) && bound <= tokenized.max_model_len &&
      bound <= plan.design.maximumEvaluationTokensPerGroup && used + bound <= plan.maximumTotalTokens,
    'Request exceeds the registered token limit')
    await access(prepared)
    calls++
    const raw = await run(native.NativeAdaptiveHttpClient.postJson({ ...request, timeoutMs: 60000 }))
    try {
      const cost = actualTokens(parse(raw))
      used += cost
      if (cost > plan.design.maximumEvaluationTokensPerGroup || used > plan.maximumTotalTokens) problem = 'ACTUAL_TOKEN_LIMIT_EXCEEDED'
    } catch {
      problem = 'ACTUAL_USAGE_UNAVAILABLE'
    }
    // Return the original bytes so native evidence keeps the response even if usage is unresolved.
    return raw
  }).pipe(Effect.mapError(error => new native.AdaptiveExecutorError({ code: 'HTTP_FAILED', detail: String(error) }))) }
  return { httpFor: () => http, state: () => ({ modelCalls: calls, meteredTokens: used, budgetProblem: problem }) }
}

const scripted = ({ item }) => ({ postJson: () => Effect.sync(() => {
  const prediction = { SUPPORTED: 'S', REFUTED: 'R', INSUFFICIENT: 'U' }[item.expected.relation]
  const indices = prediction === 'U' ? 'none' : item.rationales[0].join(',')
  return bytesFor({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: `EVIDENCE: ${indices}` }) } }] })
}) })

async function execute(input, mode) {
  const prepared = await readPlan(input), plan = prepared.plan
  let runtime
  if (mode === 'live') {
    await access(prepared)
    insist(process.env.STORAGE_ARTIFACT_DIR && dirname(prepared.root) === await realpath(process.env.STORAGE_ARTIFACT_DIR),
      'Live study must be an immediate child of the managed artifact directory')
    runtime = await run(loadRuntime())
  } else {
    insist(plan.design.phase === 'DEVELOPMENT', 'Rehearsal requires a DEVELOPMENT plan')
    runtime = await run(loadRuntime())
  }
  const root = join(prepared.root, mode)
  await run(save(join(prepared.root, `${mode}-started.json`), { planSha256: prepared.planSha256, startedAt: new Date().toISOString() }))
  if (mode === 'live') {
    await run(verifyNativeStorage(prepared.root, runtime.NodePosixFileSystem))
    await access(prepared)
    await verifyModel()
  }
  const meter = mode === 'live' ? measuredTransport(runtime, prepared) : null
  const result = await run(runDocumentControls(runtime, root, plan.study, target, meter?.httpFor ?? scripted))
  await run(save(join(root, 'result.json'), { planSha256: prepared.planSha256, mode, result,
    execution: meter?.state() ?? { modelCalls: 0, meteredTokens: null, budgetProblem: null } }))
  return check(input, mode)
}

async function check(input, mode) {
  insist(mode === 'rehearsal' || mode === 'live', 'Choose rehearsal or live')
  const prepared = await readPlan(input), plan = prepared.plan, root = join(prepared.root, mode)
  const recorded = await load(join(root, 'result.json'))
  insist(recorded.planSha256 === prepared.planSha256 && recorded.mode === mode, 'Saved result differs from the prepared run')
  const runtime = await run(loadRuntime())
  const outcome = await run(assessDocumentControls(runtime, root, plan.study, recorded.result,
    bytesFor(plan.design), plan.designSha256, plan.externalStages))
  if (mode === 'live') insist(recorded.execution.modelCalls === outcome.wireEvidence.length,
    'Recorded provider calls differ from the actual wire evidence')
  const costs = outcome.wireEvidence.map(item => item.usage.tokens)
  const known = costs.every(value => value !== null)
  const total = known ? costs.reduce((sum, value) => sum + value, 0) : null
  const budgetProblem = mode === 'live' && known && total > plan.maximumTotalTokens ? 'ACTUAL_TOKEN_LIMIT_EXCEEDED' : recorded.execution.budgetProblem
  return { mode, registeredDesignSha256: plan.designSha256, modelCalls: recorded.execution.modelCalls,
    verifiedWireCount: outcome.wireEvidence.length, verifiedTokens: total,
    verifiedPolicyUpdates: outcome.verifiedUpdates.length,
    verdict: budgetProblem ?? outcome.verdict.status }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === '--help' && !args.length) process.stdout.write(`${usage}\n`)
    else {
      let result
      if (command === 'prepare' && args.length === 4) result = await prepare(...args)
      else if (command === 'rehearse' && args.length === 1) result = await execute(args[0], 'rehearsal')
      else if (command === 'run' && args.length === 1) result = await execute(args[0], 'live')
      else if (command === 'check' && args.length === 2) result = await check(...args)
      else throw new Error(usage)
      process.stdout.write(`${JSON.stringify(result)}\n`)
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}

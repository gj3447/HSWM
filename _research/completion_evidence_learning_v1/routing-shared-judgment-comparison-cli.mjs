#!/usr/bin/env node
/** Managed transport boundary for the sealed paired routing comparison. */
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { pinsFor } from './judgment-run.mjs'
import { inStore, runtime, stateHash } from './quality-native.mjs'
import { runRoutingComparison, validateRoutingComparison } from './routing-shared-judgment-comparison.mjs'
import { seedNativeComparisonBatch } from './routing-shared-judgment-design.mjs'
import { loadRoutingTokenizer } from './routing-cost-local-tokenizer.mjs'
import { boundedJson, boundedResponseBytes, cloneNativeStore, verifyNativeStorage } from './run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { inspectDocumentWire } from './scifact-wire-ledger.mjs'
import { auditFrozenRoutingBatches, nativeBatchReader } from './routing-frozen-batch-audit.mjs'

const self = fileURLToPath(import.meta.url)
const contract = 'hswm-paired-routing-managed-run/v1'
const scopeContract = 'hswm-paired-routing-managed-scope/v1'
const pending = 'OWNER_AUTHORIZATION_REQUIRED'
const maxDesignBytes = 2 * 1024 * 1024
const recipient = 'designated gj3447 HSWM maintainer/operator'
const purpose = 'Bounded paired native AUDIT with shared or independent analyses'
const transmitted = ['selected public claims and abstracts', 'fixed programs and native content identities',
  'the current arm’s own analysis in its dependent judgment request']
const usage = `prepare NEW_MANAGED_ROOT DESIGN_JSON HYDRATED_SCIFACT ARCHIVE_ROOT TOKENIZER_DIRECTORY MAXIMUM_TOTAL_TOKENS
inspect ROOT
run-live ROOT
check ROOT

prepare reads the sealed offline design and creates a revoked access draft. The owner controls access.json.
run-live accepts a fresh run or a resolved prefix within the same registered managed project.
check replays a complete managed ledger locally.`
const run = effect => Effect.runPromise(effect)
const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const matches = (a, b) => canonical(a) === canonical(b)
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const encode = value => JSON.stringify(value, null, 2) + '\n'
const proofBudget = design => design.rehearsal.requests.reduce((sum, request) =>
  sum + (request.phase === 'ANALYZE' ? request.reservedTokens : design.study.plan.budget.maximumTokensPerCall), 0)

async function readBounded(path, limit, mode = undefined) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat()
    require(stat.isFile() && stat.size > 0 && stat.size <= limit &&
      (mode === undefined || ((stat.mode & 0o777) === mode && stat.uid === process.getuid())),
    'Invalid file size, ownership or mode for paired routing')
    const content = await handle.readFile()
    require(content.length === stat.size, 'Paired routing input changed during read')
    return content
  } finally { await handle.close() }
}
const readPlanBytes = root => readBounded(join(root, 'plan.json'), maxDesignBytes, 0o400)
const inputPlan = root => readBounded(join(root, 'design.json'), maxDesignBytes, 0o400)
const currentPins = () => pinsFor([self])
const runOptions = (plan, planSha256) => ({ kind: 'MANAGED_PROVIDER', scopeRunSha256: planSha256,
  designSha256: plan.designSha256, maximumTotalTokens: plan.maximumTotalTokens })
const scopeFor = (plan, planSha256) => ({
  contract: scopeContract, planSha256, recipient, purpose, visibility: 'REGISTERED_PRIVATE_MODEL_ROUTE',
  mappings: [
    { resource: 'urn:hswm:paired-routing-comparison', workspace: 'selected-hswm-project', representation: plan.root,
      capability: 'SEALED_NATIVE_AUDIT_AND_DURABLE_CONTINUATION' },
    { resource: 'urn:scifact:source-pinned-v1', workspace: 'selected-public-dataset', representation: plan.dataset,
      capability: 'PINNED_READ_ONLY' },
    { resource: 'urn:hswm:existing-model', workspace: 'existing-loopback', representation: plan.target.baseUrl,
      capability: 'BOUNDED_MODELS_GET_AND_ORDERED_COMPLETIONS' }
  ],
  transmitted, target: plan.target, maximumCalls: plan.maximumCalls, maximumTotalTokens: plan.maximumTotalTokens,
  revocation: 'Set revoked=true. Scope is rechecked immediately before every new completion.'
})

async function currentManagedArtifacts() {
  require(!!process.env.STORAGE_ARTIFACT_DIR, 'NOT_READY: managed artifact directory is required')
  const artifacts = await realpath(process.env.STORAGE_ARTIFACT_DIR)
  require(basename(artifacts) === 'artifacts' && basename(dirname(dirname(artifacts))) === 'runs',
    'NOT_READY: artifact directory is outside a managed project')
  return artifacts
}

async function seedFrozenBatches(native, frozen, design, selected) {
  const memory = process.env.STORAGE_MEMORY_TMPDIR
  const staging = memory ? await mkdtemp(join(await realpath(memory), 'paired-seed-')) : frozen
  const seed = async ({ start, cases, stateSha256 }) => {
    const name = `batch-${start}`
    const local = join(staging, name), destination = join(frozen, name)
    const actual = await run(seedNativeComparisonBatch(native, local, design.study, selected.slice(start, start + cases)))
    require(actual === stateSha256, 'Fresh native graph differs from the sealed preflight')
    if (memory) {
      await cloneNativeStore(local, destination)
      const verified = await run(inStore(native, destination, rt => rt.snapshot.pipe(
        Effect.map(snapshot => stateHash(native, snapshot))), true))
      require(verified.result === stateSha256 && verified.reads.nativeSubmissions === 0,
        'Prepared frozen copy differs from the sealed preflight')
    }
  }
  const batches = design.rehearsal.batches
  const width = memory ? 3 : 1
  try {
    for (let offset = 0; offset < batches.length; offset += width) {
      const results = await Promise.allSettled(batches.slice(offset, offset + width).map(seed))
      for (const result of results) if (result.status === 'rejected') throw result.reason
    }
  } finally {
    if (memory) await rm(staging, { recursive: true, force: true })
  }
}

async function prepare(input, designPath, datasetPath, archivePath, tokenizerPath, cap) {
  const artifacts = await currentManagedArtifacts()
  require(await realpath(dirname(resolve(input))) === artifacts, 'Prepare requires a new immediate managed artifact child')
  const root = join(artifacts, basename(resolve(input)))
  const [dataset, archive, tokenizerDirectory, sealedBytes, pins] = await Promise.all([
    realpath(datasetPath), realpath(archivePath), realpath(tokenizerPath), readBounded(resolve(designPath), maxDesignBytes), currentPins()
  ])
  const available = await loadAvailableSciFact(dataset, archive)
  const designSha256 = sha256(sealedBytes)
  require(/^[1-9][0-9]*$/.test(cap), 'Plan requires an explicit positive integer token cap')
  const maximumTotalTokens = Number(cap)
  const { design, analysisInputFloor } = validateRoutingComparison(sealedBytes, available,
    { kind: 'FIXTURE', designSha256, maximumTotalTokens })
  await loadRoutingTokenizer(tokenizerDirectory)
  const study = design.study.plan
  const target = { baseUrl: study.nativePlan.transport, model: study.model, contextLimit: study.budget.maximumTokensPerCall }
  const plan = { contract, root, dataset, archive, tokenizerDirectory, designSha256, studyPlanSha256: design.study.planSha256, target,
    maximumCalls: study.budget.completionCalls, maximumTotalTokens, analysisInputFloor, contextBoundTokenCeiling: proofBudget(design), pins }
  const frozen = join(root, 'frozen')
  const native = await run(runtime())
  await mkdir(root, { mode: 0o700 })
  await mkdir(frozen, { mode: 0o700 })
  await seedFrozenBatches(native, frozen, design, available.selected)
  const bytes = encode(plan)
  const planSha256 = sha256(bytes)
  await writeFile(join(root, 'design.json'), sealedBytes, { flag: 'wx', mode: 0o400 })
  await writeFile(join(root, 'access.json'), encode({ ...scopeFor(plan, planSha256), revoked: true, expiresAt: null, approvalBasis: pending }),
    { flag: 'wx', mode: 0o600 })
  await writeFile(join(root, 'plan.json'), bytes, { flag: 'wx', mode: 0o400 })
  return { status: 'PREPARED_AWAITING_OWNER_AUTHORIZATION', planSha256, designSha256, studyPlanSha256: plan.studyPlanSha256,
    maximumCalls: plan.maximumCalls, maximumTotalTokens, analysisInputFloor, contextBoundTokenCeiling: plan.contextBoundTokenCeiling,
    modelCalls: 0 }
}

async function load(input) {
  const root = await realpath(input)
  require(root === resolve(input) && basename(dirname(root)) === 'artifacts', 'Prepared root must be a physical artifact child')
  const [bytes, sealedBytes, pins] = await Promise.all([readPlanBytes(root), inputPlan(root), currentPins()])
  const plan = decode(bytes), planSha256 = sha256(bytes)
  require(plan.contract === contract && plan.root === root && matches(plan.pins, pins), 'Prepared path or implementation pins changed')
  const available = await loadAvailableSciFact(plan.dataset, plan.archive)
  const options = runOptions(plan, planSha256)
  const { design, registration, analysisInputFloor } = validateRoutingComparison(sealedBytes, available, options)
  const study = design.study.plan
  require(plan.studyPlanSha256 === design.study.planSha256 && plan.maximumCalls === study.budget.completionCalls &&
    plan.analysisInputFloor === analysisInputFloor && plan.contextBoundTokenCeiling === proofBudget(design) &&
    matches(plan.target, { baseUrl: study.nativePlan.transport, model: study.model, contextLimit: study.budget.maximumTokensPerCall }),
  'Prepared limits or destination differ from the sealed comparison')
  const ledgerRoot = join(root, 'live')
  const ledgerInfo = await lstat(ledgerRoot).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  require(ledgerInfo === null || ledgerInfo.isDirectory(), 'Comparison ledger root must be a plain directory')
  return { plan, planSha256, available, design, sealedBytes, options, ledgerRoot,
    inspect: () => inspectDocumentWire(join(ledgerRoot, 'wire'), registration) }
}

async function confirmAccess(prepared) {
  const { plan, planSha256 } = prepared
  const unavailable = 'NOT_READY: missing, changed, expired or revoked paired routing authorization'
  const raw = await readBounded(join(plan.root, 'access.json'), 16384, 0o600).then(decode)
    .catch(() => { throw new Error(unavailable) })
  require(raw !== null && typeof raw === 'object', unavailable)
  const { revoked, expiresAt, approvalBasis, ...registered } = raw
  const expiry = Date.parse(expiresAt)
  require(revoked === false && typeof expiresAt === 'string' && Number.isFinite(expiry) && Date.now() < expiry &&
    typeof approvalBasis === 'string' && approvalBasis.trim() && approvalBasis !== pending &&
    matches(registered, scopeFor(plan, planSha256)) && sha256(await readPlanBytes(plan.root)) === planSha256,
  unavailable)
  return expiry
}

async function dispatch(prepared, request) {
  const expiry = await confirmAccess(prepared)
  const { target } = prepared.plan
  const timeout = Math.min(expiry - Date.now(), 60000, request.timeoutMs)
  require(request.url === `${target.baseUrl}/chat/completions` && Number.isSafeInteger(timeout) && timeout > 0 &&
    Number.isSafeInteger(request.maximumResponseBytes) && request.maximumResponseBytes > 0,
  'NOT_READY: completion differs from the registered destination or bounds')
  const response = await fetch(request.url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
    body: request.body, signal: AbortSignal.timeout(timeout) })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Provider completion failed with HTTP ${response.status}`)
  }
  return boundedResponseBytes(response, Math.min(request.maximumResponseBytes, 1048576))
}

async function execute(root, readOnly) {
  const prepared = await load(root)
  const { plan, ledgerRoot } = prepared
  const snapshot = await prepared.inspect()
  require(snapshot.unresolved === null && snapshot.budgetProblem === null, 'NOT_READY: unresolved provider delivery or usage')
  const replayOnly = readOnly || snapshot.complete
  if (replayOnly) require(snapshot.complete, 'Read-only comparison requires the entire settled ledger')
  else {
    const artifacts = await currentManagedArtifacts()
    const preparedArtifacts = dirname(plan.root)
    require(dirname(dirname(preparedArtifacts)) === dirname(dirname(artifacts)) &&
      (await lstat(preparedArtifacts)).isDirectory(), 'NOT_READY: prepared root is outside this registered managed project')
    await confirmAccess(prepared)
  }
  const [native, tokenize] = await Promise.all([run(runtime()), loadRoutingTokenizer(plan.tokenizerDirectory)])
  if (!replayOnly) {
    await auditFrozenRoutingBatches(join(plan.root, 'frozen'), prepared.design, nativeBatchReader(native, inStore, stateHash, Effect))
    const probe = await mkdtemp(join(plan.root, 'storage-check-'))
    try { await run(verifyNativeStorage(probe, native.NodePosixFileSystem)) }
    finally { await rm(probe, { recursive: true, force: true }) }
    const expiry = await confirmAccess(prepared)
    const timeout = Math.min(expiry - Date.now(), 8000)
    require(timeout > 0, 'NOT_READY: expired paired routing authorization')
    const response = await fetch(`${plan.target.baseUrl}/models`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeout) })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('NOT_READY: registered model lookup failed')
    }
    const catalog = await boundedJson(response)
    require(catalog.data?.length === 1 && catalog.data[0].id === plan.target.model &&
      catalog.data[0].max_model_len === plan.target.contextLimit, 'NOT_READY: registered model or context differs')
  }
  const deny = () => { throw new Error('Read-only comparison cannot dispatch a new completion') }
  return run(runRoutingComparison(native, join(plan.root, 'frozen'), prepared.sealedBytes, prepared.available, ledgerRoot, {
    ...prepared.options, tokenize, replayOnly,
    confirmScope: replayOnly ? deny : () => confirmAccess(prepared),
    send: replayOnly ? deny : request => dispatch(prepared, request)
  }))
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === '--help' && args.length === 0) process.stdout.write(usage + '\n')
    else {
      let result
      if (command === 'prepare' && args.length === 6) result = await prepare(...args)
      else if (command === 'inspect' && args.length === 1) {
        const { inspect, planSha256 } = await load(args[0])
        const snapshot = await inspect()
        result = { planSha256, status: snapshot.status, complete: snapshot.complete, responses: snapshot.observedResponses,
          skipped: snapshot.skipped.length, tokens: snapshot.observedTokens, unresolved: snapshot.unresolved,
          ...(snapshot.preDispatchRefusals === undefined ? {} : { preDispatchRefusals: snapshot.preDispatchRefusals }),
          budgetProblem: snapshot.budgetProblem, modelCalls: 0 }
      } else if (['run-live', 'check'].includes(command) && args.length === 1) result = await execute(args[0], command === 'check')
      else throw new Error(usage)
      process.stdout.write(JSON.stringify(result) + '\n')
    }
  } catch (error) {
    process.stderr.write((error?.message || error?.detail || String(error)) + '\n')
    process.exitCode = 1
  }
}

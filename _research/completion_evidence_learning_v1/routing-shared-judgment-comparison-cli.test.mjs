import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { validateRoutingComparison } from './routing-shared-judgment-comparison.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'

const execute = promisify(execFile)
const cli = fileURLToPath(new URL('./routing-shared-judgment-comparison-cli.mjs', import.meta.url))
const workspace = resolve(new URL('../..', import.meta.url).pathname)
const archive = process.env.HSWM_PAIRED_CLI_TEST_ARCHIVE
const design = process.env.HSWM_PAIRED_CLI_TEST_DESIGN
const tokenizer = process.env.HSWM_PAIRED_CLI_TEST_TOKENIZER
const fixtureScript = `
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { Socket } from 'node:net'
import { loadRoutingTokenizer } from ${JSON.stringify(pathToFileURL(resolve(workspace, '_research/completion_evidence_learning_v1/routing-cost-local-tokenizer.mjs')).href)}
Socket.prototype.connect = () => { throw new Error('unexpected network') }
const trace = process.env.HSWM_PAIRED_MOCK_TRACE
const access = process.env.HSWM_PAIRED_MOCK_ACCESS
const mode = process.env.HSWM_PAIRED_MOCK_MODE
const revoke = async () => {
  const current = JSON.parse(await readFile(access))
  await writeFile(access, JSON.stringify({ ...current, revoked: true }))
}
if (mode === 'revoke-on-intent') {
  const publish = fs.link
  fs.link = async (source, destination) => {
    await publish(source, destination)
    if (destination.endsWith('/wire/0002-intent.json')) await revoke()
  }
  syncBuiltinESMExports()
}
globalThis.fetch = async (url, init) => {
  const request = init.body === undefined ? null : JSON.parse(Buffer.from(init.body))
  const event = request === null ? null : JSON.parse(JSON.parse(request.messages[0].content.split('\\n')[1]).event)
  await appendFile(trace, JSON.stringify({ url, method: init.method, phase: event?.phase ?? null }) + '\\n')
  assert.equal(init.redirect, 'error')
  assert.ok(init.signal instanceof AbortSignal)
  if (mode === 'deny') assert.fail('unauthorized HTTP access')
  if (init.method === 'GET') {
    assert.equal(url, 'http://127.0.0.1:18801/v1/models')
    if (mode === 'revoke-on-model') await revoke()
    return Response.json({ data: [{ id: 'qwen3-4b-real', max_model_len: mode === 'model-drift' ? 8193 : 8192 }] })
  }
  assert.equal(url, 'http://127.0.0.1:18801/v1/chat/completions')
  assert.equal(init.method, 'POST')
  if (mode === 'lose-next') {
    assert.equal(event.phase, 'JUDGE')
    return new Response('synthetic failure', { status: 503 })
  }
  assert.equal(mode, 'revoke-on-intent')
  assert.equal(event.phase, 'ANALYZE')
  assert.equal(request.model, 'qwen3-4b-real')
  assert.equal(request.max_tokens, 384)
  assert.deepEqual(init.headers, { 'content-type': 'application/json' })
  const tokenize = await loadRoutingTokenizer(process.env.HSWM_PAIRED_CLI_TEST_TOKENIZER)
  const prompt = tokenize(request).length
  return Response.json({ model: 'qwen3-4b-real', usage: { prompt_tokens: prompt, completion_tokens: 1, total_tokens: prompt + 1 },
    choices: [{ message: { content: JSON.stringify({ prediction: 'ANALYSIS_COMPLETE',
      uncertainty: 'Test comparison of the exact claim and source. The supplied evidence has a different scope.' }) } }] })
}
`

test('CLI help exposes prepare, inspect, run/resume and completed audit', async () => {
  const { stdout } = await execute(process.execPath, [cli, '--help'], { cwd: workspace })
  assert.match(stdout, /prepare NEW_MANAGED_ROOT/)
  assert.match(stdout, /inspect ROOT\nrun-live ROOT\ncheck ROOT/)
})

test('managed CLI checks authority before probing, resumes the exact prefix, and stops on uncertain delivery', {
  skip: !(archive && design && tokenizer), timeout: 120000
}, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'hswm-paired-cli-test-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const artifacts = join(scratch, 'runs', 'prepared', 'artifacts')
  const nextArtifacts = join(scratch, 'runs', 'next', 'artifacts')
  const unrelatedArtifacts = join(scratch, 'unrelated', 'runs', 'next', 'artifacts')
  await Promise.all([artifacts, nextArtifacts, unrelatedArtifacts].map(path => mkdir(path, { recursive: true, mode: 0o700 })))
  const root = join(artifacts, 'paired')
  const accessPath = join(root, 'access.json')
  const hook = join(scratch, 'mock-http.mjs')
  const trace = join(scratch, 'calls.jsonl')
  await writeFile(hook, fixtureScript)
  await appendFile(trace, '')
  const invoke = (args, mode = 'deny', artifactDir = artifacts) => execute(process.execPath, ['--import', hook, cli, ...args], {
    cwd: workspace, env: { ...process.env, STORAGE_ARTIFACT_DIR: artifactDir, HSWM_PAIRED_MOCK_MODE: mode,
      HSWM_PAIRED_MOCK_ACCESS: accessPath, HSWM_PAIRED_MOCK_TRACE: trace }, maxBuffer: 2 * 1024 * 1024
  })
  const clear = () => writeFile(trace, '')
  const calls = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const expectRefusal = (command, detail, mode, where) => assert.rejects(invoke(command, mode, where),
    error => error.code === 1 && detail.test(error.stderr))
  const read = path => readFile(path, 'utf8').then(JSON.parse)
  const setAccess = value => writeFile(accessPath, JSON.stringify(value))
  const inspect = () => invoke(['inspect', root]).then(({ stdout }) => JSON.parse(stdout))

  await expectRefusal(['prepare', root, design, join(archive, 'judgment-scifact-v1'), archive, tokenizer, '480000'],
    /cannot cover the immutable analysis input floor/)
  const prepared = await invoke(['prepare', root, design, join(archive, 'judgment-scifact-v1'), archive, tokenizer, '9686945'])
  assert.equal(JSON.parse(prepared.stdout).status, 'PREPARED_AWAITING_OWNER_AUTHORIZATION')
  const release = JSON.parse(prepared.stdout)
  const sealed = await readFile(design)
  const available = await loadAvailableSciFact(join(archive, 'judgment-scifact-v1'), archive)
  const options = { designSha256: release.designSha256, maximumTotalTokens: release.maximumTotalTokens }
  const fixtureLedger = validateRoutingComparison(sealed, available, { ...options, kind: 'FIXTURE' }).registration
  assert.throws(() => validateRoutingComparison(sealed, available, { ...options, kind: 'MANAGED_PROVIDER' }), /exact run scope/)
  const managedLedger = validateRoutingComparison(sealed, available,
    { ...options, kind: 'MANAGED_PROVIDER', scopeRunSha256: release.planSha256 }).registration
  assert.notEqual(fixtureLedger.planSha256, managedLedger.planSha256)
  const draft = await read(accessPath)
  assert.equal(draft.revoked, true)
  assert.equal(draft.expiresAt, null)
  assert.equal((await inspect()).status, 'NO_COMPLETION_LEDGER')
  await expectRefusal(['check', root], /entire settled ledger/)
  const notReady = /missing, changed, expired or revoked/
  await expectRefusal(['run-live', root], notReady)
  const fixtureApproval = { ...draft, revoked: false, expiresAt: new Date(Date.now() + 90000).toISOString(),
    approvalBasis: 'TEST_SCOPE_SUBSTITUTED_FETCH' }
  const approve = () => setAccess({ ...fixtureApproval, expiresAt: new Date(Date.now() + 90000).toISOString() })
  await setAccess({ ...fixtureApproval, expiresAt: new Date(0).toISOString() })
  await expectRefusal(['run-live', root], notReady)
  await setAccess({ ...fixtureApproval, maximumTotalTokens: draft.maximumTotalTokens + 1 })
  await expectRefusal(['run-live', root], notReady)
  await approve()
  await expectRefusal(['run-live', root], /outside this registered managed project/, 'deny', unrelatedArtifacts)
  assert.deepEqual(await calls(), [])

  const lastBatchStart = JSON.parse(sealed).rehearsal.batches.at(-1).start
  const lastBatch = join(root, 'frozen', `batch-${lastBatchStart}`), savedBatch = join(scratch, 'saved-last-batch')
  await rename(lastBatch, savedBatch)
  await mkdir(lastBatch, { mode: 0o700 })
  try {
    await expectRefusal(['run-live', root], new RegExp(`frozen comparison batch ${lastBatchStart}`))
    assert.deepEqual(await calls(), [])
    assert.equal((await inspect()).status, 'NO_COMPLETION_LEDGER')
  } finally {
    await rm(lastBatch, { recursive: true, force: true })
    await rename(savedBatch, lastBatch)
  }

  await expectRefusal(['run-live', root], /registered model or context differs/, 'model-drift')
  assert.deepEqual((await calls()).map(call => call.method), ['GET'])
  await clear()
  await expectRefusal(['run-live', root], notReady, 'revoke-on-model')
  assert.deepEqual((await calls()).map(call => call.method), ['GET'])
  assert.equal((await inspect()).responses, 0)
  await clear()
  await approve()
  await expectRefusal(['run-live', root], notReady, 'revoke-on-intent')
  assert.deepEqual((await calls()).map(({ method, phase }) => [method, phase]), [['GET', null], ['POST', 'ANALYZE']])
  const denied = await inspect()
  const prior = await readFile(join(root, 'live/wire/0001-response.json'))
  const deniedIntent = await read(join(root, 'live/wire/0002-intent.json'))
  assert.equal(denied.status, 'COMPLETION_PREFIX_RECORDED')
  assert.equal(denied.responses, 1)
  assert.equal(denied.tokens, JSON.parse(Buffer.from(JSON.parse(prior).body, 'base64')).usage.total_tokens)
  assert.equal(denied.unresolved, null)
  assert.deepEqual(denied.preDispatchRefusals, [{ ...deniedIntent.episode, number: 2, requestSha256: deniedIntent.bodySha256 }])
  await clear()
  await approve()
  await expectRefusal(['run-live', root], /HTTP 503/, 'lose-next', nextArtifacts)
  assert.deepEqual((await calls()).map(({ method, phase }) => [method, phase]), [['GET', null], ['POST', 'JUDGE']])
  assert.deepEqual(await readFile(join(root, 'live/wire/0001-response.json')), prior)
  const unresolved = await inspect()
  assert.equal(unresolved.responses, 1)
  assert.equal(unresolved.unresolved.number, 2)
  assert.equal(unresolved.unresolved.retry, 1)
  assert.deepEqual((await readdir(join(root, 'live/wire'))).sort(), [
    '0001-intent.json', '0001-response.json', '0002-intent.json', '0002-not-dispatched.json', '0002-retry-0001-intent.json'
  ])
  await clear()
  await expectRefusal(['run-live', root], /unresolved provider delivery or usage/)
  assert.deepEqual(await calls(), [])
})

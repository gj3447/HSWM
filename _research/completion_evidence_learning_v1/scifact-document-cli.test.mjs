import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const archiveRoot = process.env.HSWM_SCIFACT_ARCHIVE_ROOT
const cli = fileURLToPath(new URL('./scifact-document-cli.mjs', import.meta.url))
const exec = promisify(execFile)
const call = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args], { timeout: 45000 })).stdout)

test('CLI prepares a locked plan, rehearses locally and rejects an unauthorized live run', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 100000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'study'), settings = join(directory, 'settings.json')
  await writeFile(settings, JSON.stringify({ trainCount: 2, auditCount: 2, phase: 'DEVELOPMENT', familyAlpha: 0.05,
    noninferiorityMargin: 0.05, minimumTokenReduction: 0.05, maximumTotalTokens: 20000, maximumEvaluationTokensPerGroup: 6000 }))
  const prepared = await call('prepare', root, `${archiveRoot}/judgment-scifact-v1`, archiveRoot, settings)
  assert.equal(prepared.modelCalls, 0)
  assert.equal(prepared.maximumCalls, 12)
  await assert.rejects(call('run', root), error => /NOT_READY: missing, revoked/.test(error.stderr))
  await assert.rejects(access(join(root, 'live-started.json')), error => error.code === 'ENOENT')

  const rehearsed = await call('rehearse', root)
  assert.equal(rehearsed.mode, 'rehearsal')
  assert.equal(rehearsed.modelCalls, 0)
  assert.equal(rehearsed.verifiedWireCount, 12)
  assert.equal(rehearsed.verifiedPolicyUpdates, 2)
  assert.equal(rehearsed.verifiedTokens, null)
  assert.equal(rehearsed.verdict, 'INCOMPLETE')
  assert.equal(rehearsed.registeredDesignSha256, prepared.designSha256)
  assert.deepEqual(await call('check', root, 'rehearsal'), rehearsed)
  await assert.rejects(call('rehearse', root), error => /EEXIST/.test(error.stderr))

  const registered = JSON.parse(await readFile(join(root, 'access.json'), 'utf8'))
  assert.equal(registered.revoked, true)
  assert.equal(registered.planSha256, prepared.planSha256)
})

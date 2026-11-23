import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { arms, readMetadata, rolePacket, selectedGoal } from './test262-role-ablation.mjs'

const moduleText = '/*---\nflags: [module]\nnegative:\n  phase: parse\n  type: SyntaxError\n---*/\nwith (object) {}\n'
const scriptText = '/*---\nflags: [noStrict]\n---*/\nwith (object) {}\n'

test('mode roles preserve the same program text while withholding gold parse labels', () => {
  const meta = readMetadata(moduleText)
  assert.equal(meta.expected, 'SyntaxError')
  assert.equal(meta.goal, 'Module')
  assert.equal(meta.presentation.split('\n').length, moduleText.split('\n').length)
  assert.ok(!meta.presentation.includes('SyntaxError'))
  assert.deepEqual(arms.map(arm => selectedGoal(rolePacket(meta, arm))), ['Module', 'Script', 'Script', 'Module'])
  assert.equal(new Set(arms.map(arm => rolePacket(meta, arm).source)).size, 1)
  assert.deepEqual(arms.map(arm => selectedGoal(rolePacket(readMetadata(scriptText), arm))), ['Script', 'Module', 'Script', 'Script'])
  assert.throws(() => selectedGoal({ incidences: [
    { role: 'default', value: 'Script' }, { role: 'default', value: 'Module' },
  ] }), /Invalid parse-goal incidence/)
})

test('a frozen plan is checked before measurement and each arm pairs with the same reference', () => {
  const directory = mkdtempSync(join(tmpdir(), 'test262-role-ablation-'))
  try {
    const files = [moduleText, scriptText].map((source, index) => {
      const bytes = Buffer.from(source)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const gitBlobSha1 = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
      writeFileSync(join(directory, sha256 + '.js'), bytes)
      return { path: 'test/language/local-fixture-' + index + '.js', bytes: bytes.length, sha256, gitBlobSha1 }
    })
    const lock = join(directory, 'lock.json')
    const plan = join(directory, 'plan.json')
    const report = join(directory, 'report.json')
    const executable = fileURLToPath(new URL('./test262-role-ablation.mjs', import.meta.url))
    const invoke = (command, ...args) => spawnSync(process.execPath,
      ['--experimental-vm-modules', executable, command, lock, directory, plan, ...args],
      { encoding: 'utf8' })
    writeFileSync(lock, JSON.stringify({ contract: 'hswm-test262-role-ablation/v1',
      source: 'https://github.com/tc39/test262', revision: '0'.repeat(40), files }))
    const frozen = invoke('freeze')
    assert.equal(frozen.status, 0, frozen.stderr)
    const measured = invoke('measure', report)
    assert.equal(measured.status, 0, measured.stderr)
    const results = JSON.parse(readFileSync(report, 'utf8'))
    assert.deepEqual(results.metrics.map(row => row.exactOutcome), [2, 0, 1, 2])
    assert.equal(results.metrics[1].paired.intactOnly, 2)
    const changed = JSON.parse(readFileSync(plan, 'utf8'))
    changed.cases[0].arms[0].requestSha256 = '0'.repeat(64)
    writeFileSync(plan, JSON.stringify(changed))
    const refused = invoke('measure', join(directory, 'refused.json'))
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /Frozen plan or its case\/arm binding changed/)
  } finally {
    rmSync(directory, { recursive: true })
  }
})

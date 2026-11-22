import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { canonical, sha256 } from './domain.mts'
import { buildResumeQueue, protocol } from './live-routing-resume.mjs'
import { resumeEventName, verifyResumePrefix } from './routing-cost-resume-prefix.mjs'

const arms = ['always_reasoned', 'fixed_router']
const cases = ['primary', 'trigger'].flatMap((panel, i) =>
  Array.from({ length: i === 0 ? 24 : 6 }, (_, j) => ({ id: panel + j, panel, split: 'test', question: 'Evidence here?' })))
const ids = cases.map(c => c.id)
const remaining = { always_reasoned: ids.slice(19), fixed_router: ids.slice(20) }
const queue = buildResumeQueue(cases, remaining)
const filename = fileURLToPath(new URL('./live-routing-resume.mjs', import.meta.url))
const operatorFor = item => item.arm === 'always_reasoned' ? 'reasoned' : 'direct'
const save = (path, value) => writeFile(path, JSON.stringify(value))

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'hswm-resume-boundary-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'resume-events'))
  const children = {}
  for (const arm of arms) {
    const workRoot = join(root, 'continuation', arm)
    await mkdir(join(workRoot, 'rows'), { recursive: true })
    await mkdir(join(workRoot, 'wire'))
    children[arm] = { workRoot, remainingCaseIds: remaining[arm] }
  }
  const plan = { ...protocol, root, originalCases: cases, children, originalPrefix: protocol.prefix, expiresAt: '2026-11-01T00:00:00.000Z',
    budgetByArm: { always_reasoned: { maximumCalls: 22, maximumTokens: 125819 }, fixed_router: { maximumCalls: 20, maximumTokens: 122165 } } }
  await save(join(root, 'resume-plan.json'), plan)
  await save(join(root, 'resume-access.json'), { planSha256: sha256(await readFile(join(root, 'resume-plan.json'))),
    revoked: true, expiresAt: plan.expiresAt })
  return { root, children, verify: () => verifyResumePrefix(root, queue, children, operatorFor) }
}

async function writeCommitted(data, sequence, wireIds = [1, 2]) {
  const { arm, c, originalIndex } = queue[sequence]
  const operator = operatorFor(queue[sequence]), label = `${c.id}-${operator}`
  const work = data.children[arm].workRoot
  const row = { caseId: c.id, label, operator, panel: c.panel, split: c.split, wireIds,
    tokens: wireIds.length * 7, stages: wireIds.map(() => ({})) }
  const rowPath = join(work, 'rows', label + '.json')
  await save(rowPath, row)
  for (const id of wireIds) {
    const wire = join(work, 'wire', String(id))
    const request = { model: 'fixture', messages: [] }
    const response = { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }
    await save(wire + '-tokens.json', { count: 5 })
    await save(wire + '-request.json', request)
    await save(wire + '-request.body', request)
    await save(wire + '-response.json', { label, response })
    await save(wire + '-response.body', response)
  }
  const event = { sequence, originalIndex, startUtcMs: 1, monotonicElapsedMs: 3, arm, caseId: c.id, label, operator,
    route: { selectedOperator: operator }, rowSha256: sha256(canonical(row)), reads: { nativeSubmissions: 0 } }
  const eventPath = join(data.root, 'resume-events', resumeEventName(sequence, arm, c.id))
  await save(eventPath, event)
  return { row, rowPath, event, eventPath }
}

test('a fresh process reads the exact durable checkpoint even after scope expiry', async t => {
  const data = await fixture(t)
  const run = command => promisify(execFile)(process.execPath, [filename, command, data.root], { timeout: 10000 })
  const empty = JSON.parse((await run('inspect-prefix')).stdout)
  assert.deepEqual(empty, { status: 'VERIFIED_SUFFIX_BOUNDARY', completed: 0, remaining: 21, nextOriginalIndex: 39, newCalls: 0 })
  await writeCommitted(data, 0)
  await writeCommitted(data, 1, [3, 4])
  await writeCommitted(data, 2)
  const completed = JSON.parse((await run('inspect-prefix')).stdout)
  assert.deepEqual(completed, { ...empty, completed: 3, remaining: 18, nextOriginalIndex: 42 })
  await assert.rejects(run('run'), error => /fresh scope expired or revoked/.test(JSON.parse(error.stdout).error))
})

test('out of order events, corrupt row digests and duplicate wire IDs fail closed', async t => {
  const data = await fixture(t)
  await writeCommitted(data, 2)
  await assert.rejects(data.verify(), /ordered suffix/)
  await rm(join(data.root, 'resume-events', resumeEventName(2, queue[2].arm, queue[2].c.id)))
  await rm(join(data.children[queue[2].arm].workRoot, 'rows', `${queue[2].c.id}-direct.json`))
  await rm(join(data.children[queue[2].arm].workRoot, 'wire'), { recursive: true })
  await mkdir(join(data.children[queue[2].arm].workRoot, 'wire'))
  const saved = await writeCommitted(data, 0)
  await save(saved.rowPath, { ...saved.row, tokens: 15 })
  await assert.rejects(data.verify(), /row differs from its event/)
  await save(saved.rowPath, saved.row)
  await writeCommitted(data, 1, [2, 3])
  await assert.rejects(data.verify(), /overlaps or skips/)
})

test('a crash after a row or wire write cannot advance or restart a treatment', async t => {
  const data = await fixture(t)
  const saved = await writeCommitted(data, 0)
  const wire = join(data.children.always_reasoned.workRoot, 'wire')
  await save(join(wire, '3-request.body'), { model: 'fixture' })
  await assert.rejects(data.verify(), /Request delivery remains unresolved/)
  const planPath = join(data.root, 'resume-plan.json')
  const plan = JSON.parse(await readFile(planPath))
  plan.expiresAt = '2099-01-01T00:00:00.000Z'
  plan.pins = []
  await save(planPath, plan)
  await save(join(data.root, 'resume-access.json'), { revoked: false, expiresAt: plan.expiresAt,
    planSha256: sha256(await readFile(planPath)) })
  await assert.rejects(promisify(execFile)(process.execPath, [filename, 'run', data.root], { timeout: 10000 }),
    error => /Request delivery remains unresolved/.test(JSON.parse(error.stdout).error))
  await save(join(wire, '3-response.body'), { persisted: true })
  await assert.rejects(data.verify(), /Uncommitted response bodies recorded/)
  await rm(join(wire, '3-response.body'))
  await rm(join(wire, '3-request.body'))
  await rm(saved.eventPath)
  await assert.rejects(data.verify(), /Unbound row/)
  await save(saved.eventPath, saved.event)
  await save(join(wire, '1-response.body'), { usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })
  await assert.rejects(data.verify(), /Raw wire does not match/)
})

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { loadRuntime } from './run.mjs'
import { loadAvailableSciFact } from './scifact-availability.mjs'
import { planDocumentStudy } from './scifact-document-study.mjs'
import { runDocumentControls } from './scifact-document-controls.mjs'
import { sourceFor } from './judgment-domain.mts'
import { sha256 } from './domain.mts'

const archiveRoot = process.env.HSWM_SCIFACT_ARCHIVE_ROOT

test('five journal-backed controls share only the declared experience and restore the exact W', {
  skip: !archiveRoot && 'Set HSWM_SCIFACT_ARCHIVE_ROOT to the existing hydrated archive', timeout: 90000
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-controls-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const available = await loadAvailableSciFact(`${archiveRoot}/judgment-scifact-v1`, archiveRoot)
  const study = planDocumentStudy(available, 2, 2)
  const runtime = await Effect.runPromise(loadRuntime())
  const model = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NO_NETWORK', max_tokens: 384 }
  const wire = []
  const httpFor = ({ arm, mode, item }) => ({ postJson: request => Effect.sync(() => {
    const body = JSON.parse(new TextDecoder().decode(request.body))
    const event = JSON.parse(JSON.parse(body.messages[0].content).event)
    assert.equal(event.source.contentUtf8, sourceFor(item))
    assert.equal(event.question, item.question)
    wire.push({ caseId: item.id, arm, mode, event, requestSha256: sha256(request.body) })
    // Scripted answers exercise the native paths with no external model work.
    const prediction = { SUPPORTED: 'S', REFUTED: 'R', INSUFFICIENT: 'U' }[item.expected.relation]
    const certificate = prediction === 'U' ? 'none' : item.rationales[0].join(',')
    return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction,
      uncertainty: `EVIDENCE: ${certificate}` }) } }] }))
  }) })
  const result = await Effect.runPromise(runDocumentControls(runtime, join(directory, 'study'), study, model, httpFor))
  assert.equal(result.callsInCompletedSchedule, 12)
  assert.equal(wire.length, 12)
  assert.ok(wire.filter(call => call.mode === 'TRAIN').every(call => call.arm === 'learned' && !call.event.observedTraining))
  for (const item of study.cases.slice(2)) {
    const rows = wire.filter(call => call.caseId === item.id)
    assert.equal(rows.length, 5)
    assert.ok(rows.every(row => JSON.stringify(row.event.source) === JSON.stringify(rows[0].event.source)))
    const observed = rows.filter(row => row.arm !== 'parent').map(row => row.event.observedTraining)
    assert.ok(observed.every(packet => JSON.stringify(packet) === JSON.stringify(observed[0])))
    assert.equal(observed[0].sha256, result.observations.sha256)
    assert.deepEqual(observed[0].value.episodes.map(row => row.caseId), study.cases.slice(0, 2).map(row => row.id))
    assert.equal(rows.find(row => row.arm === 'parent').event.observedTraining, undefined)
    assert.equal(rows.find(row => row.arm === 'observations').requestSha256, rows.find(row => row.arm === 'removed').requestSha256)
    assert.equal(rows.find(row => row.arm === 'learned').requestSha256, rows.find(row => row.arm === 'restored').requestSha256)
  }
  assert.equal(result.phases.observations.policySha256, result.phases.removed.policySha256)
  assert.equal(result.phases.learned.policySha256, result.phases.restored.policySha256)
  assert.notEqual(result.phases.learned.policySha256, result.phases.observations.policySha256)
  assert.ok(result.audit.every(row => row.receipt.policyAfter === null && row.receipt.trace?.sha256))
  assert.ok(result.copies.every(copy => copy.hardlinks > 0))
})

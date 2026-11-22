import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { hash } from './forecast-trajectory.mjs';

const cli = fileURLToPath(new URL('./workspace-forecast-learning.mjs', import.meta.url));
const exec = promisify(execFile);
const invoke = (flag, path) => exec(process.execPath, [cli, flag, path], { timeout: 20000 });
const report = async (flag, path) => JSON.parse((await invoke(flag, path)).stdout);
const recordsOf = text => text.trimEnd().split('\n').map(line => JSON.parse(line));

function rechain(records, linkActions = false) {
  let previous = null;
  return records.map(({ event }, index) => {
    if (linkActions && event.kind === 'ACTION_STARTED') event.predictionRecordSha256 = previous;
    if (linkActions && event.kind === 'ACTION_OBSERVED') event.startSha256 = previous;
    const body = { sequence: index + 1, previous, event };
    const sha256 = hash(JSON.stringify(body));
    previous = sha256;
    return `${JSON.stringify({ ...body, sha256 })}\n`;
  }).join('');
}

test('observed ENOENT, removal and exact restoration change fresh subprocess execution', { timeout: 50000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'hswm-tool-revision-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'fixture');
  const trained = await report('--train', root);
  assert.equal(trained.status, 'LOCAL_TOOL_REVISION_COMMITTED');
  assert.equal(trained.trainingOutcome, 'UNAVAILABLE');
  assert.equal(trained.revision.disposition, 'COMMITTED');
  assert.equal(trained.revision.relation.revisionId, 1);
  assert.equal(trained.revision.program.revisionId, 1);
  assert.equal(trained.revision.duplicate, 'FRAME_STALE');
  assert.equal(trained.revision.proposals, 1);

  const path = join(root, 'training.jsonl');
  const text = await readFile(path, 'utf8');
  const records = recordsOf(text);
  assert.deepEqual(records.map(({ event }) => event.kind), [
    'COHORT_SEALED', 'FORECASTS_ISSUED', 'ACTION_STARTED', 'ACTION_OBSERVED', 'REVISION_ADMITTED'
  ]);
  assert.equal(records[3].event.code, 'ENOENT');
  assert.equal(records[4].event.observedSha256, records[3].sha256);
  records[4].event.observedSha256 = records[2].sha256;
  await writeFile(path, rechain(records));
  await assert.rejects(invoke('--evaluate', root), /Training audit lost the causal sequence/);
  await writeFile(path, text);

  const evaluated = await report('--evaluate', root);
  assert.equal(evaluated.status, 'LOCAL_TOOL_REVISION_COMPARED');
  assert.equal(evaluated.modelCalls, 0);
  assert.deepEqual(evaluated.completed, { 'observation-only': 0, learned: 2 });
  assert.deepEqual(evaluated.rows.map(row => [row.arm, row.revision, row.selected, row.observed, row.code]), [
    ['observation-only', 0, 'OPTIONAL', 'UNAVAILABLE', 'ENOENT'],
    ['observation-only', 0, 'OPTIONAL', 'UNAVAILABLE', 'ENOENT'],
    ['learned', 1, 'VERIFIED', 'PASSED', 0],
    ['learned', 1, 'VERIFIED', 'FAILED', 1]
  ]);
  assert.deepEqual(evaluated.rows.map(row => row.programRevision), [0, 0, 1, 1]);
  const observed = recordsOf(text)[3].event.outcome.outcomeContent.sha256;
  assert.equal(evaluated.trainingObservation.outcomeSha256, observed);

  const evaluation = join(root, 'evaluation', 'trajectory.jsonl');
  const evidence = await readFile(evaluation, 'utf8');
  const dispatches = recordsOf(evidence);
  const forecasts = dispatches.filter(({ event }) => event.kind === 'FORECASTS_ISSUED').map(({ event }) => event);
  const issued = forecasts.map(event => event.trace);
  assert.equal(issued.length, 4);
  assert.equal(new Set(issued.map(trace => trace.traceSha256)).size, 4);
  assert.deepEqual(issued.slice(0, 2).map(({ event }) => event), issued.slice(2).map(({ event }) => event));
  for (const forecast of forecasts) {
    const episode = JSON.parse(forecast.trace.event);
    assert.equal(JSON.parse(episode.inputEvent).trainingObservation.outcomeSha256, observed);
    assert.equal(JSON.parse(forecast.companion.trace.event).inputEvent, episode.inputEvent);
    assert.deepEqual(forecast.path, ['workspace', 'tool', 'tool']);
    assert.deepEqual(forecast.companion.path, ['workspace', 'contract', 'contract']);
    assert.equal(forecast.companion.trace.prediction, 'SYNTAX_CHECK');
    assert.deepEqual(forecast.ancestry.map(node => node.key.revisionId), Array(3).fill(forecast.program.revisionId));
    assert.deepEqual(forecast.companion.ancestry[2], forecasts[0].companion.ancestry[2]);
  }
  const contentPaths = ['learned', 'observation-only'].map(arm => join(root, arm, 'state', 'objects'));
  const metadata = () => Promise.all(contentPaths.map(async path => {
    const { mtimeNs, ctimeNs } = await lstat(path, { bigint: true });
    return [mtimeNs, ctimeNs];
  }));
  const before = await metadata();
  const audited = await report('--audit', root);
  assert.equal(audited.status, 'LOCAL_TOOL_REVISION_AUDITED');
  assert.equal(audited.nativeTracesVerified, 8);
  assert.equal(audited.trajectorySha256, hash(evidence));
  assert.deepEqual(audited.rows, evaluated.rows);
  assert.deepEqual(audited.completed, evaluated.completed);
  assert.deepEqual(await metadata(), before);
  assert.equal(await readFile(evaluation, 'utf8'), evidence);

  const originalCompanion = structuredClone(forecasts[0].companion.ancestry[2]);
  forecasts[0].companion.ancestry[2].key.revisionId = 1;
  await writeFile(evaluation, rechain(dispatches, true));
  await assert.rejects(invoke('--audit', root), /role path or ancestry differs/);

  const changed = recordsOf(evidence);
  changed.findLast(({ event }) => event.kind === 'ACTION_OBSERVED').event.code = 0;
  await writeFile(evaluation, rechain(changed, true));
  await assert.rejects(invoke('--audit', root), /Unexpected syntax-check status or diagnostic/);
  await writeFile(evaluation, evidence);
  const candidate = join(root, 'evaluation', 'learned', 'case-1', 'candidate.mjs');
  const originalSource = await readFile(candidate);
  await writeFile(candidate, 'export const different = 1;\n');
  await assert.rejects(invoke('--audit', root), /Held-out source differs/);
  await writeFile(candidate, originalSource);
  await assert.rejects(invoke('--evaluate', root), /EEXIST/);

  const intervened = await report('--intervene', root);
  assert.equal(intervened.status, 'LOCAL_TOOL_INTERVENTION_COMPARED');
  assert.equal(intervened.sourceEvaluationSha256, audited.trajectorySha256);
  const changes = intervened.changes;
  assert.deepEqual(changes.map(change => [
    change.arm, change.phase, change.sourceRevision, change.relation.revisionId, change.program.revisionId,
    change.stateRevision - change.previousStateRevision
  ]), [
    ['removed', 'RESTORED', 0, 2, 2, 1], ['restored', 'COMMITTED', 1, 3, 3, 1]
  ]);
  assert.equal(changes[0].stateRevision, changes[1].previousStateRevision);
  assert.notEqual(changes[0].payloadSha256, changes[1].payloadSha256);
  for (const change of changes) {
    const original = change.arm === 'removed' ? 'observation-only' : 'learned';
    const archived = await readFile(join(root, original, 'state', 'objects', change.payloadSha256));
    const stored = await readFile(join(root, 'intervention', change.arm, 'state', 'objects', change.payloadSha256));
    assert.equal(hash(archived), change.payloadSha256);
    assert.deepEqual(stored, archived);
  }
  assert.deepEqual(intervened.rows.map(row => [row.arm, row.revision, row.programRevision, row.selected, row.observed]), [
    ['removed', 2, 2, 'OPTIONAL', 'UNAVAILABLE'],
    ['removed', 2, 2, 'OPTIONAL', 'UNAVAILABLE'],
    ['restored', 3, 3, 'VERIFIED', 'PASSED'],
    ['restored', 3, 3, 'VERIFIED', 'FAILED']
  ]);
  assert.deepEqual(intervened.rows.map(row => row.sourceSha256), evaluated.rows.map(row => row.sourceSha256));
  const interventionRecords = recordsOf(await readFile(join(root, 'intervention', 'trajectory.jsonl'), 'utf8'));
  const interventionForecasts = interventionRecords.filter(({ event }) => event.kind === 'FORECASTS_ISSUED').map(({ event }) => event);
  assert.deepEqual(interventionForecasts.map(event => event.trace.event), issued.map(trace => trace.event));
  for (const event of interventionForecasts) assert.deepEqual(event.companion.ancestry[2], originalCompanion);
  assert.deepEqual(await report('--audit', root), audited);
  assert.deepEqual(await metadata(), before);
});

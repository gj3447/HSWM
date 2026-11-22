import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { hash } from './forecast-trajectory.mjs';

const cli = fileURLToPath(new URL('./workspace-forecast-series.mjs', import.meta.url));
const exec = promisify(execFile);
const invoke = (flag, path) => exec(process.execPath, [cli, flag, path], { timeout: 20000 });
const report = async (flag, path) => JSON.parse((await invoke(flag, path)).stdout);

async function inspectFiles(root) {
  const entries = [];
  for (const item of ['', ...(await readdir(root, { recursive: true })).sort()]) {
    const path = join(root, item);
    const meta = await lstat(path, { bigint: true });
    const digest = meta.isFile() ? hash(await readFile(path)) : null;
    entries.push([item, String(meta.ino), String(meta.size), String(meta.mtimeNs), String(meta.ctimeNs), digest]);
  }
  return hash(JSON.stringify(entries));
}

function rechain(records) {
  let previous = null;
  return records.map(({ event }, index) => {
    const body = { sequence: index + 1, previous, event };
    const sha256 = hash(JSON.stringify(body));
    previous = sha256;
    return `${JSON.stringify({ ...body, sha256 })}\n`;
  }).join('');
}

test('scores prospective horizon forecasts against actual observations and rejects future evidence', { timeout: 50000 }, async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'hswm-workspace-horizons-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'fixture');
  const measured = await report('--output', root);
  assert.equal(measured.status, 'LOCAL_WORKSPACE_HORIZONS_VERIFIED');
  assert.equal(measured.modelCalls, 0);
  assert.equal(measured.actions, 12);
  assert.equal(measured.forecastComparisons, 24);
  assert.deepEqual(measured.outcomes.map(row => row.statuses), [
    ['FAILED', 'UNAVAILABLE', 'UNAVAILABLE', 'PASSED'],
    ['UNAVAILABLE', 'UNAVAILABLE', 'FAILED', 'PASSED'],
    ['FAILED', 'FAILED', 'UNAVAILABLE', 'FAILED']
  ]);
  assert.deepEqual(measured.scores.map(({ horizon, cases, arms }) =>
    [horizon, cases, ...Object.values(arms).map(arm => arm.brier)]), [
    [1, 12, 10 / 6, 3 / 2, 5 / 6, 0],
    [2, 9, 14 / 9, 16 / 9, 8 / 9, 0],
    [4, 3, 2 / 3, 2 / 3, 0, 0]
  ]);
  assert.equal(measured.scores[0].arms.worldOnly.logLoss, 'INFINITE');
  assert.equal(measured.scores[2].arms.worldSelf.logLoss, 0);
  const before = await inspectFiles(root);
  assert.deepEqual(await report('--audit', root), measured);
  assert.deepEqual(await inspectFiles(root), before);

  const path = join(root, 'trajectory.jsonl');
  const records = (await readFile(path, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.slice(0, 7).map(record => record.event.kind), [
    'COHORT_SEALED', 'FORECASTS_ISSUED', 'ACTION_STARTED', 'ACTION_OBSERVED',
    'FORECASTS_ISSUED', 'ACTION_STARTED', 'ACTION_OBSERVED'
  ]);
  assert.equal(records[4].event.input.precedingObservationSha256, records[3].sha256);
  records[4].event.input.precedingObservationSha256 = records[6].sha256;
  await writeFile(path, rechain(records));
  await assert.rejects(invoke('--audit', root), /wrong prior observation/);
});

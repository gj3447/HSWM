import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { auditTrajectory, hash } from './forecast-trajectory.mjs';

const cli = fileURLToPath(new URL('./branch-forecast.mjs', import.meta.url));
const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args], { timeout: 50000 })).stdout);

test('sealed forecasts, both actions and native outcomes replay with temporal and branch checks', { timeout: 100000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-forecast-trajectory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'fixture');
  const report = await run('--output', root);
  const audit = await run('--audit', root);
  assert.equal(audit.status, 'VERIFIED_ACTION_TRAJECTORY');
  assert.equal(audit.branches, 2);
  assert.equal(audit.modelCalls, 0);
  assert.equal(audit.trajectorySha256, report.trajectorySha256);
  assert.equal(audit.predictorBrier, 0);
  assert.equal(audit.noChangeBrier, 0.5);

  const forecasts = await readFile(join(root, 'forecasts.json'));
  const original = await readFile(join(root, 'trajectory.jsonl'));
  const records = original.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.map(record => record.event.kind),
    ['FORECASTS_SEALED', 'ACTION_STARTED', 'ACTION_OBSERVED', 'ACTION_STARTED', 'ACTION_OBSERVED']);
  const stopped = records.slice(0, 2).map(record => JSON.stringify(record)).join('\n') + '\n';
  assert.throws(() => auditTrajectory(forecasts, Buffer.from(stopped)), /missing or extra events/);
  const swapped = [records[1], records[0], ...records.slice(2)].map(record => JSON.stringify(record)).join('\n') + '\n';
  assert.throws(() => auditTrajectory(forecasts, Buffer.from(swapped)), /hash\/order differs/);

  records[2].event.observation = records[4].event.observation;
  let previous = null;
  const rehashed = records.map(({ event }, index) => {
    const body = { sequence: index + 1, previous, event };
    const sha256 = hash(JSON.stringify(body));
    previous = sha256;
    return JSON.stringify({ ...body, sha256 });
  }).join('\n') + '\n';
  assert.throws(() => auditTrajectory(forecasts, Buffer.from(rehashed)), /Action observation differs/);
});

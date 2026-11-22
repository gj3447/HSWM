import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { hash } from './forecast-trajectory.mjs';

const cli = fileURLToPath(new URL('./workspace-forecast.mjs', import.meta.url));
const exec = promisify(execFile);
const invoke = (...args) => exec(process.execPath, [cli, ...args], { timeout: 25000 });
const readReport = async (...args) => JSON.parse((await invoke(...args)).stdout);

function encodeChain(records) {
  let previous = null;
  return records.map(({ event }, index) => {
    const body = { sequence: index + 1, previous, event };
    const sha256 = hash(JSON.stringify(body));
    previous = sha256;
    return `${JSON.stringify({ ...body, sha256 })}\n`;
  }).join('');
}

test('sealed workspace branches capture real tool outcomes and reject inconsistent evidence', { timeout: 80000 }, async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'hswm-workspace-forecast-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'fixture');
  const path = join(root, 'trajectory.jsonl');
  const report = await readReport('--output', root);
  assert.equal(report.status, 'LOCAL_WORKSPACE_TRAJECTORY_VERIFIED');
  assert.equal(report.horizon, 1);
  assert.equal(report.modelCalls, 0);
  assert.deepEqual(report.rows.map(row => [row.action, row.status, row.code]), [
    ['keep', 'PASSED', 0], ['replace-invalid', 'FAILED', 1], ['withhold-tool', 'UNAVAILABLE', 'ENOENT']
  ]);
  assert.equal(report.scriptedBrier, 0);
  assert.equal(report.alwaysPassBrier, 4 / 3);
  assert.deepEqual(await readReport('--audit', root), report);

  const original = await readFile(path, 'utf8');
  const records = original.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.map(record => record.event.kind), [
    'FORECASTS_SEALED', 'ACTION_STARTED', 'ACTION_OBSERVED', 'ACTION_STARTED', 'ACTION_OBSERVED',
    'ACTION_STARTED', 'ACTION_OBSERVED'
  ]);
  assert.equal(records[0].event.forecastsSha256, hash(await readFile(join(root, 'forecasts.json'))));
  await assert.rejects(invoke('--output', root), /EEXIST/);
  assert.equal(await readFile(path, 'utf8'), original);

  await writeFile(path, encodeChain(records.slice(0, -1)));
  await assert.rejects(invoke('--audit', root), /missing or extra events/);

  // Even with a valid new hash chain, a native outcome from a different action
  // cannot be reused for this observation.
  records[2].event.outcome = records[6].event.outcome;
  await writeFile(path, encodeChain(records));
  await assert.rejects(invoke('--audit', root), /does not match its native outcome/);

  await writeFile(path, original);
  await writeFile(join(root, 'keep', 'candidate.mjs'), 'export const value = 2;\n');
  await assert.rejects(invoke('--audit', root), /Branch source differs from its observed bytes/);
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('./run.mjs', import.meta.url));
const exec = promisify(execFile);
const invoke = directory => exec(process.execPath, [cli, '--output', directory], { timeout: 25000 });
const items = result => result.rows.map(({ role, value, unit, status, relation }) => [role, value, unit, status, relation]);

test('joint execution preserves ordered member results, custody and withdrawal', { timeout: 50000 }, async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'hswm-composition-contract-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const directory = join(temporary, 'fixture');
  const report = JSON.parse((await invoke(directory)).stdout);
  assert.equal(report.status, 'E4A_FIXED_COMPOSITION_FIXTURE_VERIFIED');
  assert.equal(report.ownerCheck, 'OWNER_CHANGE_REJECTED');
  assert.equal(report.modelCalls, 0);
  assert.equal(report.composed.dispatches, 2);
  assert.equal(report.recomposed.dispatches, 2);
  assert.equal(report.composed.status, 'MEMBER_FAILED');
  assert.equal(report.recomposed.status, 'MEMBER_FAILED');
  assert.deepEqual(items(report.composed).map(row => row.slice(0, 4)), [
    ['clock', 2.5, 's', 'PASS'], ['current', 1.35, 'A', 'LIMIT_EXCEEDED']
  ]);
  assert.deepEqual(report.standalone.flatMap(items), items(report.composed));
  assert.deepEqual(report.separated.flatMap(items), items(report.recomposed));
  assert.deepEqual(items(report.composed), items(report.recomposed));
  assert.deepEqual(report.composed.program, report.recomposed.program);
  assert.equal(report.composed.programSha256, report.recomposed.programSha256);
  assert.deepEqual(report.composed.members.map(item => item.closureSha256), report.recomposed.members.map(item => item.closureSha256));
  assert.equal(report.composed.members[1].consentKey.revisionId, 0);
  assert.equal(report.recomposed.members[1].consentKey.revisionId, 2);
  assert.equal(report.composed.members[1].consentSha256, report.recomposed.members[1].consentSha256);
  assert.deepEqual(report.cut, { status: 'MEMBER_NOT_AUTHORIZED', member: 'current', dispatches: 0 });
  assert.deepEqual(report.expired, { status: 'MEMBER_NOT_AUTHORIZED', member: 'clock', dispatches: 0 });
  assert.deepEqual((await readdir(directory)).sort(), ['clock', 'composed', 'current', 'recomposed']);
  const allRows = [...report.standalone, report.composed, ...report.separated, report.recomposed].flatMap(result => result.rows);
  assert.equal(new Set(allRows.map(row => row.traceSha256)).size, 8);
  assert.equal(new Set(allRows.map(row => row.outcomeSha256)).size, 8);
  await assert.rejects(invoke(directory), /EEXIST/);
});

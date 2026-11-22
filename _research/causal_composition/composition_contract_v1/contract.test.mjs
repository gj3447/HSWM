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
const invoke = (directory, flag = '--output') => exec(process.execPath, [cli, flag, directory], { timeout: 25000 });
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
  assert.deepEqual((await readdir(directory)).sort(), ['clock', 'composed', 'current', 'learned', 'learning-control', 'recomposed']);
  const allRows = [...report.standalone, report.composed, ...report.separated, report.recomposed].flatMap(result => result.rows);
  assert.equal(new Set(allRows.map(row => row.traceSha256)).size, 8);
  assert.equal(new Set(allRows.map(row => row.outcomeSha256)).size, 8);

  assert.equal(report.training.status, 'COMMITTED');
  assert.equal(report.training.before.decision, 'REVIEW');
  assert.equal(report.training.before.expectedDecision, 'HOLD');
  assert.equal(report.training.afterRelation.revisionId, 1);
  assert.equal(report.training.duplicate, 'FRAME_STALE');
  assert.equal(report.training.proposals, 1);
  assert.match(report.training.proposalSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.stale, { status: 'MEMBER_NOT_AUTHORIZED', member: 'current', dispatches: 0 });
  assert.equal(report.learnedJoint.status, 'MEMBER_FAILED');
  assert.equal(report.learnedJoint.program.revisionId, 1);
  assert.equal(report.learnedJoint.members[1].consentKey.revisionId, 3);
  assert.notEqual(report.learnedJoint.members[1].consentSha256, report.recomposed.members[1].consentSha256);
  assert.equal(report.learnedJoint.members[0].closureSha256, report.recomposed.members[0].closureSha256);
  assert.notEqual(report.learnedJoint.members[1].closureSha256, report.recomposed.members[1].closureSha256);
  assert.equal(report.learnedStandalone[1].rows[0].decision, 'HOLD');
  assert.equal(report.learnedJoint.rows[1].decision, 'HOLD');
  assert.deepEqual(report.learnedJoint.rows[1].relation, report.training.afterRelation);
  assert.equal(report.nestedBefore.rows[1].decision, 'REVIEW');
  assert.equal(report.nestedAfter.rows[1].decision, 'HOLD');
  assert.equal(report.nestedAfter.status, 'MEMBER_FAILED');
  assert.equal(report.nestedAfter.dispatches, 2);
  assert.equal(report.nestedBefore.root.key.revisionId, 0);
  assert.equal(report.nestedAfter.root.key.revisionId, 1);
  assert.deepEqual(report.nestedAfter.rows.map(row => row.path), [['clock', 'unit', 'clock'], ['current', 'unit', 'current']]);
  assert.deepEqual(report.nestedAfter.rows[0].ancestry.slice(1), report.nestedBefore.rows[0].ancestry.slice(1));
  assert.deepEqual(report.nestedAfter.rows[1].ancestry.map(entry => [entry.key.revisionId, entry.owner]), [
    [1, 'owner:composition-fixture:joint'], [1, 'owner:composition-fixture:joint'], [1, 'owner:composition-fixture:current']
  ]);

  const replay = JSON.parse((await invoke(directory, '--replay')).stdout);
  assert.equal(replay.status, 'E4A_LEARNED_JOINT_REVISION_REPLAYED');
  assert.deepEqual(replay.observed.program, report.learnedJoint.program);
  assert.deepEqual(replay.observed.members, report.learnedJoint.members);
  assert.equal(replay.observed.rows[1].decision, 'HOLD');
  assert.deepEqual(replay.observed.rows[1].relation, report.training.afterRelation);
  assert.notEqual(replay.observed.rows[1].traceSha256, report.learnedJoint.rows[1].traceSha256);
  assert.deepEqual(replay.nested.rows[1].ancestry, report.nestedAfter.rows[1].ancestry);
  assert.deepEqual(replay.regrouped.rows.map(row => row.path), [['group', 'unit', 'clock'], ['group', 'unit', 'current']]);
  assert.deepEqual(replay.regrouped.rows.map(row => row.frameSha256), replay.nested.rows.map(row => row.frameSha256));
  assert.equal(replay.regrouped.rows[1].decision, 'HOLD');

  const comparison = JSON.parse((await invoke(directory, '--compare')).stdout);
  assert.equal(comparison.status, 'E4B_FIXED_COMPOSITION_COMPARISON_EXECUTED');
  assert.equal(comparison.modelCalls, 0);
  assert.equal(comparison.modelTokens, null);
  assert.ok(comparison.commonPreparationMs > 0);
  assert.deepEqual(comparison.summaries.map(({ arm, runs, dispatches, errors, outputBudget }) =>
    [arm, runs, dispatches, errors, outputBudget]), [
    ['durable-joint', 4, 8, 0, 1024], ['flat-incidence', 4, 8, 0, 1024],
    ['member-wrapper', 4, 8, 0, 1024], ['nested-joint', 4, 8, 0, 1024]
  ]);
  assert.equal(new Set(comparison.summaries.map(({ requestBytes }) => requestBytes)).size, 1);
  assert.equal(new Set(comparison.summaries.map(({ responseBytes }) => responseBytes)).size, 1);
  assert.ok(comparison.summaries.every(row => row.medianElapsedMs > 0 && row.requestBytes > 0 && row.responseBytes > 0));
  assert.deepEqual(comparison.rounds.map(runs => runs.map(({ arm }) => arm)), [
    ['durable-joint', 'flat-incidence', 'member-wrapper', 'nested-joint'],
    ['flat-incidence', 'member-wrapper', 'nested-joint', 'durable-joint'],
    ['member-wrapper', 'nested-joint', 'durable-joint', 'flat-incidence'],
    ['nested-joint', 'durable-joint', 'flat-incidence', 'member-wrapper']
  ]);
  for (const runs of comparison.rounds) {
    const byArm = Object.fromEntries(runs.map(run => [run.arm, run]));
    for (const { requests, decisions } of runs) {
      assert.deepEqual(requests.map(({ role, semanticSha256 }) => ({ role, semanticSha256 })), comparison.inputRoles);
      assert.deepEqual(decisions.map(({ decision }) => decision), ['REPORT', 'HOLD']);
    }
    const frames = arm => byArm[arm].requests.map(({ fullFrameSha256 }) => fullFrameSha256);
    assert.deepEqual(frames('durable-joint'), frames('flat-incidence'));
    assert.deepEqual(frames('nested-joint'), frames('flat-incidence'));
  }
  await assert.rejects(invoke(directory), /EEXIST/);
});

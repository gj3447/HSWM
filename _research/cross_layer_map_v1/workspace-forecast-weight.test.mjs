import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { hash } from './forecast-trajectory.mjs';
import { contextAvailabilityCounts } from './workspace-forecast-weight.mjs';

const cli = fileURLToPath(new URL('./workspace-forecast-weight.mjs', import.meta.url));
const exec = promisify(execFile);
const invoke = (flag, path) => exec(process.execPath, [cli, flag, path], { timeout: 30000 });
const report = async (flag, path) => JSON.parse((await invoke(flag, path)).stdout);
const recordsOf = text => text.trimEnd().split('\n').map(line => JSON.parse(line));

function rechain(records) {
  let previous = null;
  return records.map(({ event }, index) => {
    const body = { sequence: index + 1, previous, event };
    const sha256 = hash(JSON.stringify(body));
    previous = sha256;
    return `${JSON.stringify({ ...body, sha256 })}\n`;
  }).join('');
}

test('reconstructs regime evidence and rejects statistics outside the sealed binary design', () => {
  const arm = { observations: 5, a: [[4.32, 0.16], [0.16, 1.08]], b: [2.4, 0.2] };
  assert.deepEqual(contextAvailabilityCounts(arm), {
    normal: { observations: 3, successes: 2 },
    reversed: { observations: 2, successes: 1 }
  });
  assert.throws(() => contextAvailabilityCounts({ ...arm, b: [2.4, 0.1] }), /do not reconstruct/);
  assert.throws(() => contextAvailabilityCounts({ ...arm, a: [[4.32, 0.17], [0.17, 1.08]] }), /do not reconstruct/);
  assert.throws(() => contextAvailabilityCounts({ ...arm, observations: 1 }), /valid context-specific binary counts/);
  const extended = { observations: 2, a: [[1.32, 0.08, 0.08], [0.08, 1.04, 0], [0.08, 0, 1.04]], b: [0, 0, 0] };
  assert.deepEqual(contextAvailabilityCounts(extended, 'workspace-availability-context/v2'), {
    normal: { observations: 0, successes: 0 }, reversed: { observations: 1, successes: 0 }, isolated: { observations: 1, successes: 0 }
  });
  assert.throws(() => contextAvailabilityCounts(extended, 'workspace-availability-context/v3'), /declared contextual encoder/);
});

test('native W learns from composed execution and exposes the availability shift tradeoff', { timeout: 55000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'hswm-native-weight-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'fixture');
  const trained = await report('--train', root);
  assert.equal(trained.status, 'LOCAL_NATIVE_W_UPDATED');
  assert.equal(trained.modelCalls, 0);
  assert.deepEqual(trained.rows.map(row => [row.revision, row.policy.revisionId, row.selected, row.actual.code, row.reward]), [
    [0, 1, 'optional', 0, 1], [1, 2, 'optional', 'ENOENT', 0]
  ]);
  assert.ok(trained.rows.every(row => row.programRoot.atomUid.endsWith(':optional')));

  const path = join(root, 'training.jsonl');
  const original = await readFile(path, 'utf8');
  const records = recordsOf(original);
  records[8].event.forecastSha256 = records[2].sha256;
  await writeFile(path, rechain(records));
  await assert.rejects(invoke('--evaluate', root), /lost its exact selection, action or update order/);
  await writeFile(path, original);

  const compared = await report('--evaluate', root);
  assert.equal(compared.status, 'LOCAL_NATIVE_W_COMPARED');
  assert.equal(compared.modelCalls, 0);
  assert.deepEqual(compared.policies.map(policy => policy.revision), [1, 2]);
  assert.deepEqual(compared.policies.map(policy => policy.arms[0]), [
    { candidateId: 'optional', observations: 1, a: [[2]], b: [1] },
    { candidateId: 'optional', observations: 2, a: [[3]], b: [1] }
  ]);
  assert.deepEqual(compared.policies[0].arms[1], compared.policies[1].arms[1]);
  assert.deepEqual(compared.policies.map(policy => policy.observedFeedbackSha256), Array(2).fill(trained.rows[1].feedback.sha256));
  assert.equal(compared.policies[1].policySha256, trained.rows[1].policySha256);
  assert.deepEqual(compared.rows.map(row => [row.arm, row.selected, row.actual.status, row.reward, row.status]), [
    ['observation-only', 'optional', 'UNAVAILABLE', 0, 'AUDITED'],
    ['observation-only', 'optional', 'UNAVAILABLE', 0, 'AUDITED'],
    ['learned', 'verified', 'PASSED', 1, 'AUDITED'],
    ['learned', 'verified', 'FAILED', 1, 'AUDITED']
  ]);
  assert.deepEqual(compared.rows.map(row => row.programRoot.atomUid.split(':').at(-1)), ['optional', 'optional', 'verified', 'verified']);
  const optionalBefore = compared.rows[0].scores[0];
  const optionalAfter = compared.rows[2].scores[0];
  assert.ok(Math.abs(optionalBefore.mean - 1 / 2) < 1e-12);
  assert.ok(Math.abs(optionalAfter.mean - 1 / 3) < 1e-12);
  assert.ok(optionalBefore.score > 1 && optionalAfter.score < 1);
  const trail = recordsOf(await readFile(join(root, 'evaluation', 'trajectory.jsonl'), 'utf8'));
  const events = trail.filter(record => record.event.kind === 'ACTIVATION_ISSUED').map(record => record.event.event);
  assert.deepEqual(events.slice(0, 2), events.slice(2));
  assert.ok(events.every(event => JSON.parse(event).trainingFeedbackSha256 === compared.feedback));
  for (const [i, row] of compared.rows.entries()) {
    const start = 1 + i * 4;
    const [activation, issued, command, outcome] = trail.slice(start, start + 4);
    assert.deepEqual([activation, issued, command, outcome].map(record => record.event.kind), [
      'ACTIVATION_ISSUED', 'COMPOSED_ACTION_ISSUED', 'ACTION_STARTED', 'ACTION_OBSERVED'
    ]);
    assert.equal(issued.event.forecastSha256, activation.sha256);
    assert.equal(command.event.forecastSha256, issued.sha256);
    assert.equal(outcome.event.actual.startSha256, command.sha256);
    const program = issued.event.program;
    assert.deepEqual(program.root, row.programRoot);
    assert.ok(program.route.atomUid.endsWith(`:${row.selected}`));
    assert.deepEqual(program.leaves.map(leaf => leaf.path), [['workspace', 'contract', 'contract'], ['workspace', 'tool', 'tool']]);
    assert.deepEqual(program.leaves.map(leaf => leaf.trace.prediction), ['SYNTAX_CHECK', row.selected]);
    assert.ok(program.leaves.every(leaf => JSON.parse(leaf.trace.event).inputEvent === activation.event.event));
    assert.deepEqual(program.leaves[0].ancestry[2], trail[2].event.program.leaves[0].ancestry[2]);
  }

  const adapted = await report('--shift', root);
  assert.equal(adapted.status, 'LOCAL_NATIVE_W_SHIFT_ADMITTED');
  assert.equal(adapted.row.selected, 'verified');
  assert.equal(adapted.row.actual.code, 'ENOENT');
  assert.equal(adapted.row.reward, 0);
  assert.equal(adapted.outcome.policy.revisionId, 3);
  assert.deepEqual(adapted.outcome.arms[0], compared.policies[1].arms[0]);
  assert.deepEqual(adapted.outcome.arms[1], { candidateId: 'verified', observations: 1, a: [[2]], b: [0] });
  await assert.rejects(invoke('--shift-context-forecast', root), /requires the declared two-regime encoder/);

  const controlState = join(root, 'shift', 'shift-observation-only', 'state');
  const feedbackPath = join(controlState, 'objects', adapted.outcome.feedback.sha256);
  assert.equal(hash(await readFile(feedbackPath)), adapted.outcome.feedback.sha256);
  await rename(feedbackPath, `${feedbackPath}.held`);
  await assert.rejects(invoke('--shift-evaluate', root), error =>
    error.code === 1 && /^CanonicalAtomV2ContentStoreError:/.test(error.stderr));
  await rename(`${feedbackPath}.held`, feedbackPath);

  const shifted = await report('--shift-evaluate', root);
  assert.equal(shifted.status, 'LOCAL_NATIVE_W_SHIFT_COMPARED');
  assert.equal(shifted.modelCalls, 0);
  assert.deepEqual(shifted.completed, [
    { arm: 'observation-only', normal: 0, reversed: 2 },
    { arm: 'learned', normal: 2, reversed: 0 },
    { arm: 'shift-observation-only', normal: 2, reversed: 0 },
    { arm: 'adapted', normal: 0, reversed: 2 }
  ]);
  assert.deepEqual(shifted.matchedCompletionDelta, { normal: -2, reversed: 2 });
  assert.deepEqual(shifted.policies.map(policy => policy.revision), [1, 2, 2, 3]);
  assert.equal(shifted.policies[1].policySha256, compared.policies[1].policySha256);
  assert.equal(shifted.policies[2].policySha256, compared.policies[1].policySha256);
  assert.equal(shifted.policies[3].policySha256, adapted.outcome.policySha256);
  assert.deepEqual(shifted.policies.map(policy => policy.matchedShiftFeedbackSha256),
    [null, null, adapted.outcome.feedback.sha256, adapted.outcome.feedback.sha256]);
  assert.deepEqual(shifted.rows.filter(row => row.arm === 'adapted').map(row => row.actual.status),
    ['UNAVAILABLE', 'UNAVAILABLE', 'PASSED', 'FAILED']);
  const shiftPath = join(root, 'shift', 'evaluation', 'trajectory.jsonl');
  const activationEvents = recordsOf(await readFile(shiftPath, 'utf8'))
    .filter(record => record.event.kind === 'ACTIVATION_ISSUED').map(record => record.event.event);
  assert.equal(activationEvents.length, 16);
  assert.deepEqual(activationEvents.slice(0, 4), activationEvents.slice(4, 8));
  assert.deepEqual(activationEvents.slice(8, 12), activationEvents.slice(12));
  assert.ok(activationEvents.slice(8).every(event => JSON.parse(event).trainingFeedbackSha256 === adapted.outcome.feedback.sha256));
  assert.ok(activationEvents.every(event => JSON.parse(event).id !== 'reversal-training'));
});

test('a retained route can coexist with worse matched future availability forecasts', { timeout: 55000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'hswm-conditioned-weight-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'fixture');
  const trained = await report('--train-conditioned', root);
  assert.deepEqual(trained.rows.map(row => [row.selected, row.actual.code, row.features]), [
    ['optional', 0, [1, 0]], ['optional', 'ENOENT', [1, 0]]
  ]);
  const adapted = await report('--shift', root);
  assert.equal(adapted.row.selected, 'verified');
  assert.equal(adapted.row.actual.code, 'ENOENT');
  assert.deepEqual(adapted.row.features, [0.4, 0.2]);
  assert.equal(adapted.outcome.policy.revisionId, 3);
  assert.deepEqual(adapted.outcome.arms[0], trained.rows[1].arms[0]);
  const { a, b, observations } = adapted.outcome.arms[1];
  assert.equal(observations, 1);
  assert.deepEqual(b, [0, 0]);
  for (const [i, row] of [[1.16, 0.08], [0.08, 1.04]].entries()) {
    for (const [j, value] of row.entries()) assert.ok(Math.abs(a[i][j] - value) < 1e-12);
  }
  const compared = await report('--shift-forecast', root);
  assert.equal(compared.status, 'LOCAL_NATIVE_W_SHIFT_FORECAST_COMPARED');
  assert.equal(compared.modelCalls, 0);
  assert.deepEqual(compared.completed, [
    { arm: 'shift-observation-only', normal: 2, reversed: 0 },
    { arm: 'adapted', normal: 2, reversed: 2 }
  ]);
  assert.deepEqual(compared.matchedCompletionDelta, { normal: 0, reversed: 2 });
  assert.equal(compared.policies[0].policySha256, trained.rows[1].policySha256);
  assert.equal(compared.policies[1].policySha256, adapted.outcome.policySha256);
  assert.deepEqual(compared.rows.filter(row => row.arm === 'adapted')
    .map(row => [row.regime, row.selected, row.actual.status, row.features]), [
    ['normal', 'verified', 'PASSED', [1, 0]],
    ['normal', 'verified', 'FAILED', [1, 0]],
    ['reversed', 'optional', 'PASSED', [0.4, 0.2]],
    ['reversed', 'optional', 'FAILED', [0.4, 0.2]]
  ]);

  const directory = join(root, 'shift', 'forecast-evaluation');
  const bytes = await readFile(join(directory, 'trajectory.jsonl'));
  assert.equal(hash(bytes), compared.forecastTrajectorySha256);
  const [seal, ...events] = recordsOf(bytes.toString());
  assert.deepEqual(seal.event.forecastPlan, compared.forecastPlan);
  assert.equal(events.length, 6 * compared.rows.length);
  for (const [index, row] of compared.rows.entries()) {
    const [issued, composed, started, observed, alternateStart, alternateOutcome] = events.slice(index * 6, index * 6 + 6);
    assert.deepEqual([issued, composed, started, observed, alternateStart, alternateOutcome].map(line => line.event.kind), [
      'ACTIVATION_ISSUED', 'COMPOSED_ACTION_ISSUED', 'ACTION_STARTED', 'ACTION_OBSERVED',
      'ALTERNATE_ACTION_STARTED', 'ALTERNATE_ACTION_OBSERVED'
    ]);
    assert.deepEqual(issued.event.availabilityForecast, row.availabilityForecast);
    assert.equal(issued.event.availabilityForecast.policySha256, compared.policies.find(value => value.arm === row.arm).policySha256);
    assert.equal(composed.event.forecastSha256, issued.sha256);
    assert.equal(started.event.forecastSha256, composed.sha256);
    assert.equal(observed.event.actual.startSha256, started.sha256);
    assert.equal(alternateStart.event.forecastSha256, issued.sha256);
    assert.equal(alternateStart.event.candidateId, row.alternate.candidateId);
    assert.equal(alternateOutcome.event.actual.startSha256, alternateStart.sha256);
    assert.equal(alternateOutcome.event.actual.code, row.alternate.actual.code);
    const candidate = join(directory, row.arm, row.regime, row.id);
    const sourceSha256 = compared.forecastPlan.cases.find(value => value.id === row.id).sourceSha256;
    assert.equal(hash(await readFile(join(candidate, 'candidate.mjs'))), sourceSha256);
    assert.equal(hash(await readFile(join(candidate, 'alternate', 'candidate.mjs'))), sourceSha256);
    const store = join(root, 'shift', row.arm, 'state', 'objects');
    for (const receipt of [row.availabilityForecast.policyContent, row.actual.stderr, row.alternate.actual.stderr]) {
      assert.equal(hash(await readFile(join(store, receipt.sha256))), receipt.sha256);
    }
  }
  const delta = compared.forecastScores;
  assert.equal(delta.overall.observationsPerPolicy, 8);
  assert.ok(Math.abs(delta.byRegime.normal.adaptedMinusObservationOnly - 0.375) < 1e-12);
  assert.ok(Math.abs(delta.byRegime.reversed.adaptedMinusObservationOnly + 0.125) < 1e-12);
  assert.ok(Math.abs(delta.overall.adaptedMinusObservationOnly - 0.125) < 1e-12);

  const contextual = await report('--shift-context-forecast', root);
  assert.equal(contextual.status, 'LOCAL_NATIVE_W_SHIFT_CONTEXT_FORECAST_COMPARED');
  assert.equal(contextual.modelCalls, 0);
  assert.deepEqual(contextual.completed, compared.completed);
  assert.deepEqual(contextual.forecastPlan.betaPrior, [1, 1]);
  assert.deepEqual(contextual.forecastPlan.featuresByRegime, { normal: [1, 0], reversed: [0.4, 0.2] });
  assert.equal(contextual.forecastPlan.referenceMethod, compared.forecastPlan.method);
  assert.deepEqual(contextual.forecastPlan.policies, compared.forecastPlan.policies);
  const usedSourceHashes = new Set(compared.forecastPlan.cases.map(value => value.sourceSha256));
  assert.ok(contextual.forecastPlan.cases.every(value => !usedSourceHashes.has(value.sourceSha256)));

  for (const row of contextual.rows) {
    const verified = row.availabilityForecast.forecasts.find(value => value.candidateId === 'verified');
    const supportsReversal = row.arm === 'adapted' && row.regime === 'reversed';
    assert.deepEqual(verified, { candidateId: 'verified', observations: supportsReversal ? 1 : 0,
      successes: 0, availableProbability: supportsReversal ? 1 / 3 : 1 / 2 });
    const optional = row.availabilityForecast.forecasts.find(value => value.candidateId === 'optional');
    assert.equal(optional.availableProbability, 1 / 2);
    assert.equal(optional.observations, row.regime === 'normal' ? 2 : 0);
    assert.equal(optional.successes, row.regime === 'normal' ? 1 : 0);
  }
  assert.equal(contextual.forecastScores.overall.observationsPerPolicy, 8);
  assert.equal(contextual.forecastScores.byRegime.normal.adaptedMinusObservationOnly, 0);
  assert.ok(Math.abs(contextual.forecastScores.byRegime.reversed.adaptedMinusObservationOnly + 5 / 72) < 1e-12);
  assert.ok(Math.abs(contextual.forecastScores.overall.adaptedMinusObservationOnly + 5 / 144) < 1e-12);
  assert.ok(Math.abs(contextual.referenceForecastScores.overall.adaptedMinusObservationOnly - 0.125) < 1e-12);
});

test('an unseen regime learns exactly one observed tool failure and retains both known regimes', { timeout: 65000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'hswm-isolated-forecast-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'fixture');
  await report('--train-expanded', root);
  const reversed = await report('--shift', root);
  assert.equal(reversed.outcome.policy.revisionId, 3);
  const isolated = await report('--isolate', root);
  assert.equal(isolated.status, 'LOCAL_NATIVE_W_ISOLATION_ADMITTED');
  assert.equal(isolated.modelCalls, 0);
  assert.equal(isolated.row.selected, 'optional');
  assert.equal(isolated.row.actual.code, 'ENOENT');
  assert.equal(isolated.row.availabilityForecast.policySha256, reversed.outcome.policySha256);
  assert.deepEqual(isolated.row.availabilityForecast.forecasts.map(value => [value.candidateId, value.observations, value.availableProbability]),
    [['optional', 0, 0.5], ['verified', 0, 0.5]]);
  assert.equal(isolated.outcome.policy.revisionId, 4);
  assert.deepEqual(isolated.outcome.arms[1], reversed.outcome.arms[1]);
  const [, issued, composed, action, observed, updated] = recordsOf(await readFile(join(root, 'isolation', 'training.jsonl'), 'utf8'));
  assert.equal(composed.event.forecastSha256, issued.sha256);
  assert.equal(action.event.forecastSha256, composed.sha256);
  assert.equal(observed.event.actual.startSha256, action.sha256);
  assert.equal(updated.event.outcome.policySha256, isolated.outcome.policySha256);

  const forecast = await report('--isolation-forecast', root);
  assert.equal(forecast.status, 'LOCAL_NATIVE_W_ISOLATION_FORECAST_COMPARED');
  assert.equal(forecast.modelCalls, 0);
  assert.deepEqual(forecast.completed, [
    { arm: 'isolation-observation-only', normal: 2, reversed: 2, isolated: 0 },
    { arm: 'adapted', normal: 2, reversed: 2, isolated: 0 }
  ]);
  assert.deepEqual(forecast.policies.map(policy => policy.policySha256), [reversed.outcome.policySha256, isolated.outcome.policySha256]);
  assert.ok(forecast.policies.every(policy => policy.matchedShiftFeedbackSha256 === isolated.outcome.feedback.sha256));
  for (const row of forecast.rows.filter(value => value.regime === 'isolated')) {
    assert.equal(row.actual.code, 'ENOENT');
    assert.equal(row.alternate.actual.code, 'ENOENT');
    const [optional, verified] = row.availabilityForecast.forecasts;
    const learned = row.arm === 'adapted';
    assert.equal(optional.availableProbability, learned ? 1 / 3 : 1 / 2);
    assert.equal(optional.observations, learned ? 1 : 0);
    assert.equal(verified.availableProbability, 1 / 2);
    assert.equal(verified.observations, 0);
  }
  assert.equal(forecast.forecastScores.overall.observationsPerPolicy, 12);
  assert.equal(forecast.forecastScores.byRegime.normal.adaptedMinusObservationOnly, 0);
  assert.equal(forecast.forecastScores.byRegime.reversed.adaptedMinusObservationOnly, 0);
  assert.ok(Math.abs(forecast.forecastScores.byRegime.isolated.adaptedMinusObservationOnly + 5 / 72) < 1e-12);
  assert.ok(Math.abs(forecast.forecastScores.overall.adaptedMinusObservationOnly + 5 / 216) < 1e-12);
});

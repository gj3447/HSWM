#!/usr/bin/env node
/** Forecast before each fixed private action, then score against actual Node outcomes. */
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { hash, readActionLedger, withActionLedger } from './forecast-trajectory.mjs';
import {
  blockAbsentTool, candidate, capture, getTool, invalid, issueForecast, readObservedForecast,
  readSource, readWorkspaceRuntime, stageObservation, statusFor, usingRuntime, valid
} from './workspace-forecast.mjs';

const branches = {
  'source-first': ['replace-invalid', 'withhold-tool', 'restore-source', 'restore-tool'],
  'tool-first': ['withhold-tool', 'replace-invalid', 'restore-tool', 'restore-source'],
  'retained-fault': ['replace-invalid', 'keep', 'withhold-tool', 'restore-tool']
};
const horizons = [1, 2, 4];
const arms = ['noChange', 'lastObservation', 'worldOnly', 'worldSelf'];
const steps = 4;
const cohort = 'hswm-workspace-forecast-series/v1';
const rule = {
  semanticText: 'Predict the Node syntax-check status at each declared horizon from the sealed source, tool selection and planned actions.',
  disposition: 'score point-mass workspace forecasts', uncertainty: 'Fixed fixture transitions and tool identity.',
  exceptionRefs: ['participant:exception'], trace: null, outcome: null
};
const encode = value => Buffer.from(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (ok, detail) => { if (!ok) throw new Error(detail); };
const initial = { candidateSha256: hash(valid), toolAvailable: true, lastObservedStatus: null, precedingObservationSha256: null };
const sources = { 'replace-invalid': invalid, 'restore-source': valid };
const selections = { 'withhold-tool': false, 'restore-tool': true };
const getSource = (action, sha) => Object.hasOwn(sources, action) ? hash(sources[action]) : sha;
const getSelection = (action, available) => Object.hasOwn(selections, action) ? selections[action] : available;
const validSource = sha => sha === hash(valid);
const startCommand = (tool, available) => ({ tool: available ? tool.path : './absent-node', args: ['--check', candidate] });
const forecastEvent = (branch, asOf) => `event:workspace-forecast-series:${branch}:${asOf}`;
const anchorDirectory = (directory, asOf) => join(directory, `step-${asOf}`);
const seal = bytes => ({ kind: 'COHORT_SEALED', cohortSha256: hash(bytes) });
const stepRoles = (branch, asOf, tool, evidence) => ({
  subject: { branch, asOf, remaining: branches[branch].slice(asOf) },
  context: { tool, horizons, distribution: 'point-mass', candidate },
  evidence,
  exception: { scope: 'Fixed private fixture; worldOnly ignores tool selection and assumes a callable executable.' }
});

const syntaxPrediction = sourceSha256 => validSource(sourceSha256) ? 'PASSED' : 'FAILED';
function predict({ subject, evidence, context }) {
  let source = evidence.candidateSha256;
  let available = evidence.toolAvailable;
  const forecasts = [];
  for (const [offset, action] of subject.remaining.entries()) {
    source = getSource(action, source);
    available = getSelection(action, available);
    const horizon = offset + 1;
    if (context.horizons.includes(horizon)) {
      const worldOnly = syntaxPrediction(source);
      forecasts.push({ horizon, noChange: 'PASSED', lastObservation: evidence.lastObservedStatus ?? 'PASSED',
        worldOnly, worldSelf: available ? worldOnly : 'UNAVAILABLE' });
    }
  }
  return { prediction: JSON.stringify(forecasts), uncertainty: 'Scripted point masses for this declared cohort.' };
}

function actionStart(branch, asOf, trace, state, tool, forecastRecordSha256) {
  const action = branches[branch][asOf];
  return { kind: 'ACTION_STARTED', branch, asOf, action, forecastRecordSha256, traceSha256: trace.traceSha256,
    candidateSha256: state.candidateSha256, command: startCommand(tool, getSelection(action, state.toolAvailable)) };
}

async function produceBranch(directory, branch, tool, append) {
  await mkdir(directory, { mode: 0o700 });
  await writeFile(join(directory, candidate), valid, { flag: 'wx', mode: 0o600 });
  let state = initial;
  for (const [asOf, action] of branches[branch].entries()) {
    check(hash(await readSource(directory)) === state.candidateSha256 && same(await getTool(), tool), 'Initial state or executable changed');
    await blockAbsentTool(directory);
    const output = anchorDirectory(directory, asOf);
    await mkdir(output, { mode: 0o700 });
    const roles = stepRoles(branch, asOf, tool, state);
    const trace = await usingRuntime(output, runtime => issueForecast(runtime, forecastEvent(branch, asOf), roles, rule, predict));
    const prediction = await append({ kind: 'FORECASTS_ISSUED', branch, asOf, input: state, trace });
    const start = actionStart(branch, asOf, trace, state, tool, prediction);
    const startSha256 = await append(start);
    if (Object.hasOwn(sources, action)) await writeFile(join(directory, candidate), sources[action]);
    const candidateSha256 = hash(await readSource(directory));
    check(candidateSha256 === getSource(action, state.candidateSha256) && same(await getTool(), tool),
      'Source or executable changed before the declared command');
    const result = await capture(start.command, directory);
    const lastObservedStatus = statusFor(result);
    const toolAvailable = start.command.tool === tool.path;
    await blockAbsentTool(directory);
    check(candidateSha256 === hash(await readSource(directory)) && (lastObservedStatus === 'UNAVAILABLE') === !toolAvailable,
      'Command did not observe the requested source and tool selection');
    const receipt = await usingRuntime(output, runtime => stageObservation(runtime, trace, result, lastObservedStatus));
    const precedingObservationSha256 = await append({
      kind: 'ACTION_OBSERVED', branch, asOf: asOf + 1, startSha256, candidateSha256, toolAvailable, ...receipt
    });
    state = { candidateSha256, toolAvailable, lastObservedStatus, precedingObservationSha256 };
  }
}

function score(samples) {
  return horizons.map(horizon => {
    const matching = samples.filter(value => value.forecast.horizon === horizon);
    const results = arms.map(arm => {
      const misses = matching.filter(({ forecast, actual }) => forecast[arm] !== actual).length;
      return [arm, { brier: 2 * misses / matching.length, zeroProbabilityOutcomes: misses, logLoss: misses ? 'INFINITE' : 0 }];
    });
    return { horizon, cases: matching.length, arms: Object.fromEntries(results) };
  });
}

async function audit(output) {
  const bytes = await readFile(join(output, 'cohort.json'));
  const ledger = await readFile(join(output, 'trajectory.jsonl'));
  const data = JSON.parse(bytes);
  const { tool } = data;
  check(data.contract === cohort && isAbsolute(tool.path) && typeof tool.version === 'string' &&
    same(data.branches, branches) && same(data.horizons, horizons) && data.steps === steps, 'Sealed cohort differs from the fixed fixture');
  const lines = readActionLedger(ledger, seal(bytes), 1 + 3 * steps * Object.keys(branches).length);
  const samples = [], outcomes = [], traces = new Set();
  let offset = 1;
  for (const [branch, actions] of Object.entries(branches)) {
    const directory = join(output, branch);
    let state = initial;
    const predicted = [], actual = [];
    for (const [asOf, action] of actions.entries()) {
      const [issued, started, finished] = lines.slice(offset, offset + 3);
      offset += 3;
      const { trace } = issued.event;
      check(issued.event.kind === 'FORECASTS_ISSUED' && issued.event.branch === branch && issued.event.asOf === asOf &&
        same(issued.event.input, state) && !traces.has(trace.traceSha256), 'Forecast is late, duplicated, or depends on the wrong prior observation');
      traces.add(trace.traceSha256);
      check(same(started.event, actionStart(branch, asOf, trace, state, tool, issued.sha256)),
        'Action start differs from its exact antecedent forecast');
      const observed = finished.event;
      const toolAvailable = started.event.command.tool === tool.path;
      const candidateSha256 = getSource(action, state.candidateSha256);
      check(observed.kind === 'ACTION_OBSERVED' && observed.branch === branch && observed.asOf === asOf + 1 &&
        observed.startSha256 === started.sha256 && observed.toolAvailable === toolAvailable && observed.candidateSha256 === candidateSha256,
      'Observation source, tool or causal link differs from the declared action');
      const roles = stepRoles(branch, asOf, tool, state);
      const lastObservedStatus = await readWorkspaceRuntime(anchorDirectory(directory, asOf), runtime =>
        readObservedForecast(runtime, trace, observed, { event: forecastEvent(branch, asOf), roles, rule,
          prediction: predict(roles), toolAvailable }));
      actual.push(lastObservedStatus);
      predicted.push(JSON.parse(trace.prediction));
      state = { candidateSha256, toolAvailable, lastObservedStatus, precedingObservationSha256: finished.sha256 };
    }
    await blockAbsentTool(directory);
    check(hash(await readSource(directory)) === state.candidateSha256, 'Final source differs from the last observed source');
    for (const [origin, predictions] of predicted.entries()) {
      for (const forecast of predictions) samples.push({ forecast, actual: actual[origin + forecast.horizon - 1] });
    }
    outcomes.push({ branch, statuses: actual });
  }
  return { status: 'LOCAL_WORKSPACE_HORIZONS_VERIFIED', modelCalls: 0, actions: outcomes.length * steps,
    forecastComparisons: samples.length, cohortSha256: hash(bytes), trajectorySha256: hash(ledger), outcomes, scores: score(samples) };
}

async function run(output) {
  await mkdir(output, { mode: 0o700 });
  const tool = await getTool();
  const bytes = encode({ contract: cohort, tool, branches, horizons, steps });
  const file = await open(join(output, 'cohort.json'), 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
  await withActionLedger(join(output, 'trajectory.jsonl'), seal(bytes), async append => {
    for (const branch of Object.keys(branches)) await produceBranch(join(output, branch), branch, tool, append);
  });
  return audit(output);
}

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  if (!['--output', '--audit'].includes(flag) || !directory || extra.length) {
    process.stdout.write('Usage: node _research/cross_layer_map_v1/workspace-forecast-series.mjs --output NEW_PRIVATE_DIRECTORY | --audit EXISTING_DIRECTORY\n');
    process.exitCode = flag === '--help' && directory === undefined ? 0 : 2;
  } else {
    try {
      const execute = flag === '--output' ? run : audit;
      process.stdout.write(`${JSON.stringify(await execute(resolve(directory)))}\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

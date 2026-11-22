#!/usr/bin/env node
/** Execute real local checks through native activation and admit only observed rewards. */
import { mkdir, open, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Cause, Effect, Either, Runtime } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import { createCrossLayerMapSchema } from '../../src/hswm/effect-runtime/dist/cross-layer-map-runtime.js';
import { HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import { canonicalAtomV2KeyId } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import { prepareSemanticContext } from '../../src/hswm/effect-runtime/dist/semantic-context-runtime.js';
import { contextHash } from '../../src/hswm/effect-runtime/dist/semantic-context-domain.js';
import {
  prepareActivationInitialization, prepareActivationLearning, readActivationPolicy
} from '../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js';
import { executeActivationLoop } from '../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js';
import { copyJournal, hash, readActionLedger, withActionLedger } from './forecast-trajectory.mjs';
import {
  authorizationRef, candidate, capture, cell, commitWorkspaceAtoms, getTool, owner, readSource, readWorkspaceRuntime,
  relationUid, scope, seedWorkspaceForecast, statusFor, usingRuntime, workspaceProfile
} from './workspace-forecast.mjs';
import { readWorkspaceProgram, runWorkspaceProgram, stageWorkspaceRoutes, stepEvent, workspaceProgramKind } from './workspace-forecast-program.mjs';

const schemaVersion = nested => nested ? 'hswm:workspace-activation:fixture:v2' : 'hswm:workspace-activation:fixture:v1';
const policyKind = { kind: 'semantic_context_policy', form: 'RELATION', revisionPolicy: 'LINEAR', allowedOwners: [owner], minimumArity: 1,
  referenceContracts: [
    { referenceType: 'hswm:context-policy:scope', roles: [{ role: 'candidate-root', targetKinds: ['semantic_relation'], minimum: 1, maximum: 3 }] },
    { referenceType: 'hswm:reference:supersedes', roles: [{ role: 'hswm:role:predecessor', targetKinds: ['semantic_context_policy'], minimum: 0, maximum: 1 }] }
  ] };
const routeKind = 'workspace_activation_route';
const routeRef = 'hswm:workspace-activation:route';
const routeSchema = { kind: routeKind, form: 'RELATION', revisionPolicy: 'SINGLETON', allowedOwners: [owner], minimumArity: 2,
  referenceContracts: [{ referenceType: routeRef, roles: [['operator', 'semantic_relation'], ['program', 'semantic_program']]
    .map(([role, kind]) => ({ role, targetKinds: [kind], minimum: 1, maximum: 1 })) }] };
function profileFor(nested) {
  const base = createCrossLayerMapSchema(schemaVersion(nested), owner);
  return workspaceProfile({ ...base, kinds: [...base.kinds, policyKind, ...(nested ? [workspaceProgramKind, routeSchema] : [])] });
}
const nestedProfile = profileFor(true);
const flatProfile = profileFor(false);
const key = (atomUid, revisionId = 0, nested = true) => ({
  schemaVersion: schemaVersion(nested), lineageId: 'lineage:workspace-forecast:fixture', atomUid, revisionId
});
const target = (revision, nested = true) => ({ key: key('policy:workspace-activation', revision, nested), owner, authorizationRef, scope,
  decidedAt: '2026-11-22T00:00:00.000Z' });
const operators = ['optional', 'verified'];
const uid = operator => `relation:workspace-forecast:operator:${operator}`;
const fixedConfig = { encoderRevision: 'workspace-fixed-bias/v1', featureNames: ['bias'], alpha: 1 };
const conditionedConfig = { encoderRevision: 'workspace-availability-context/v1', featureNames: ['shared', 'reversed'], alpha: 1 };
const expandedConfig = { encoderRevision: 'workspace-availability-context/v2', featureNames: ['shared', 'reversed', 'isolated'], alpha: 1 };
// These authored fixture values permit the same training choices in both arms.
// The reversed update has limited projection onto the original context.
const conditioning = { normal: [1, 0], reversed: [0.4, 0.2] };
const expandedConditioning = { normal: [1, 0, 0], reversed: [0.4, 0.2, 0], isolated: [0.4, 0, 0.2] };
const codebooks = { [conditionedConfig.encoderRevision]: conditioning, [expandedConfig.encoderRevision]: expandedConditioning };
const codebookFor = config => codebooks[config.encoderRevision];
const encode = value => Buffer.from(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameKey = (a, b) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b);
const check = (ok, detail) => { if (!ok) throw new Error(detail); };
const seal = bytes => ({ kind: 'COHORT_SEALED', cohortSha256: hash(bytes) });
const training = [
  { id: 'warmup', source: 'export const warmup = 1;\n', optionalAvailable: true },
  { id: 'loss', source: 'export const loss = 2;\n', optionalAvailable: false }
];
const heldout = [
  { id: 'heldout-1', source: 'export const current = 3;\n', expected: 'PASSED' },
  { id: 'heldout-2', source: 'export const current = ;\n', expected: 'FAILED' }
];
const forecastCases = [
  { id: 'forecast-1', source: 'export function current() { return 5; }\n', expected: 'PASSED' },
  { id: 'forecast-2', source: 'export function current() { return +; }\n', expected: 'FAILED' }
];
const contextForecastCases = [
  { id: 'context-forecast-1', source: 'export const readings = [2, 4, 6];\n', expected: 'PASSED' },
  { id: 'context-forecast-2', source: 'export const readings = [2, 4, ;\n', expected: 'FAILED' }
];
const isolatedForecastCases = [
  { id: 'isolated-forecast-1', source: 'export const ready = Boolean(1);\n', expected: 'PASSED' },
  { id: 'isolated-forecast-2', source: 'export const ready = Boolean(,);\n', expected: 'FAILED' }
];
const forecastMethod = 'hswm-workspace-availability-clipped-mean/v1';
const contextForecastMethod = 'hswm-workspace-availability-context-beta/v1';
const proxyForecastStudy = { method: forecastMethod, cases: forecastCases, directory: 'forecast-evaluation' };
const contextForecastStudy = { method: contextForecastMethod, cases: contextForecastCases, directory: 'context-forecast-evaluation' };
const isolatedForecastStudy = { method: contextForecastMethod, cases: isolatedForecastCases, directory: 'forecast-evaluation', isolated: true };
const shiftTraining = { id: 'reversal-training', source: 'export const reversal = 4;\n' };
const isolationTraining = { id: 'isolation-training', source: 'export const isolated = Boolean(0);\n' };
const regimes = ['normal', 'reversed'];
const partition = cases => cases.map(({ id, source }) => ({ id, sourceSha256: hash(source) }));
const observedSource = 'fixture:workspace-activation:node-syntax/v1';

const spec = event => ({ contract: 'hswm-semantic-context-spec/v1', event, mandatoryRelationUids: [relationUid],
  candidates: operators.map(operator => ({ id: operator, summary: `Use the ${operator} executable`, relationUids: [uid(operator)] })),
  maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0 });
const eventFor = ({ id, source }, trainingFeedbackSha256 = null, regime = 'normal') =>
  JSON.stringify({ id, sourceSha256: hash(source), trainingFeedbackSha256, ...(regime !== 'normal' ? { regime } : {}) });
const decision = (event, revision, nested, config) => ({
  policyKey: target(revision, nested).key, mode: 'EXPLORE',
  features: { encoderRevision: config.encoderRevision, eventSha256: contextHash(event),
    values: codebookFor(config)?.[JSON.parse(event).regime ?? 'normal'] ?? [1] }
});
const rule = semanticText => ({ semanticText, disposition: 'select syntax checker', uncertainty: 'Fixed local fixture.',
  exceptionRefs: ['participant:exception'], trace: null, outcome: null });

const initialize = (runtime, config) => Effect.gen(function* () {
  yield* seedWorkspaceForecast(runtime, {
    subject: { action: 'syntax-check', candidate },
    context: { allowedChoices: operators, scope: 'local fixtures' },
    evidence: { source: observedSource },
    exception: { boundary: 'No arbitrary commands, paths, or execution of candidate code.' }
  }, rule('Always use the declared Node syntax-check operation.'));
  const { canonical } = yield* runtime.snapshot;
  const requirement = canonical.atoms.find(atom => atom.key.atomUid === relationUid);
  const writes = yield* Effect.forEach(operators, operator => Effect.gen(function* () {
    const semantic = rule(`Select the declared ${operator} executable.`);
    const content = yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encode(semantic));
    return { ...requirement, key: key(uid(operator)), content,
      provenance: { mode: 'OBSERVATION', evidenceSha256: content.sha256, sourceRef: null } };
  }));
  const { companion, routes } = yield* stageWorkspaceRoutes(runtime, requirement,
    operators.map((id, i) => ({ id, relation: writes[i] })));
  const registrations = yield* Effect.forEach(routes, ({ id, relation, root }) => Effect.gen(function* () {
    const content = yield* runtime.stageContent('application/json', encode({ contract: 'hswm-workspace-activation-route/v1', id }));
    return { ...requirement, key: key(`route:workspace-activation:${id}`), kind: routeKind, content,
      provenance: { mode: 'OBSERVATION', evidenceSha256: content.sha256, sourceRef: null },
      references: [
        { referenceType: routeRef, role: 'operator', target: relation.key },
        { referenceType: routeRef, role: 'program', target: root.key }
      ] };
  }));
  yield* commitWorkspaceAtoms(runtime, 'workspace:seed-activation-operators', canonical.revision,
    [...writes, companion, ...routes.flatMap(route => route.writes), ...registrations], canonical.atoms.map(atom => atom.key));
  const plan = yield* prepareSemanticContext(runtime, spec(eventFor(training[0])));
  const initial = yield* prepareActivationInitialization(runtime, plan, config, target(0));
  yield* runtime.submit(initial.candidate);
});

function script(event) {
  return { postJson: request => Effect.sync(() => {
    const wire = decode(request.body);
    const prompt = JSON.parse(wire.messages[0].content);
    const ids = prompt.frames.map(frame => frame.relation.key.atomUid);
    const selected = operators.find(operator => uid(operator) === ids[1]);
    check(prompt.event === event && ids.length === 2 && ids[0] === relationUid && selected !== undefined,
      'Activation did not send the declared operation and exact selected tool relation');
    const content = JSON.stringify({ prediction: selected, uncertainty: 'Scripted relation interpreter.' });
    return encode({ choices: [{ message: { content } }] });
  }) };
}

const using = (path, use, nested = true) => usingRuntime(path, use, nested ? nestedProfile : flatProfile);
const read = (path, use, nested = true) => readWorkspaceRuntime(path, use, nested ? nestedProfile : flatProfile);

const runSelectedProgram = (runtime, execution, selected, event) => Effect.gen(function* () {
  const [contract, operator] = execution.assembly.payload.frames;
  check(contract.relation.key.atomUid === relationUid && operator.relation.key.atomUid === uid(selected),
    'Exact activation relation is missing from the selected context');
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const routes = atoms.filter(atom => atom.kind === routeKind && atom.references.some(ref =>
    ref.referenceType === routeRef && ref.role === 'operator' && sameKey(ref.target, operator.relation.key)));
  check(routes.length === 1 && routes[0].responsibilityOwner === owner, 'Selected relation must have one owner-bound program route');
  const route = routes[0];
  const payload = decode(yield* runtime.readContent(route.content));
  check(same(payload, { contract: 'hswm-workspace-activation-route/v1', id: selected }), 'Route payload differs from the selected candidate');
  const bound = route.references.find(ref => ref.referenceType === routeRef && ref.role === 'program').target;
  const declaration = yield* readWorkspaceProgram(runtime, bound.atomUid);
  check(sameKey(declaration.root, bound) && sameKey(declaration.leaves[0].step.target, contract.relation.key) &&
    sameKey(declaration.leaves[1].step.target, operator.relation.key), 'Registered program lost the activation read-set');
  const http = { postJson: request => Effect.sync(() => {
    const { frame } = JSON.parse(decode(request.body).messages[0].content);
    const input = JSON.parse(frame.event);
    check(input.contract === 'hswm-composed-episode-event/v1' && input.inputEvent === event,
      'Nested program lost the exact activation input');
    const isContract = sameKey(frame.relation.key, contract.relation.key);
    check(isContract ? input.stepEvent === stepEvent('contract') :
      input.stepEvent === stepEvent('tool') && sameKey(frame.relation.key, operator.relation.key),
    'Nested program sent an unbound member');
    const prediction = isContract ? 'SYNTAX_CHECK' : selected;
    return encode({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: 'Scripted relation interpreter.' }) } }] });
  }) };
  const program = yield* runWorkspaceProgram(event, http, bound.atomUid);
  const [operation, tool] = program.traces;
  check(program.traces.length === 2 && sameKey(program.root.key, bound) && operation.trace.prediction === 'SYNTAX_CHECK' &&
    tool.trace.prediction === selected && sameKey(tool.target, operator.relation.key),
  'Nested result did not authorize the exact syntax-check action');
  return { route: route.key, root: program.root.key,
    leaves: program.traces.map(item => ({ path: item.path, ancestry: item.ancestry, trace: item.trace })) };
});

const commandFor = (selected, tool, regime) => {
  const verified = regime === 'normal' ? tool.path : './verified-node';
  return { tool: selected === 'optional' ? './absent-node' : verified, args: ['--check', candidate] };
};

async function runCheck(path, testcase, command, tool, regime) {
  await mkdir(path, { mode: 0o700 });
  await writeFile(join(path, candidate), testcase.source, { flag: 'wx', mode: 0o600 });
  // Provision the optional tool only in the declared private environments.
  if (testcase.optionalAvailable || regime === 'reversed') await symlink(tool.path, join(path, 'absent-node'));
  check(same(await getTool(), tool) && hash(await readSource(path)) === hash(testcase.source), 'Executable or held-out source changed');
  const result = await capture(command, path);
  check(hash(await readSource(path)) === hash(testcase.source), 'Node check changed the candidate source');
  return result;
}

const observeCheck = (runtime, startSha256, path, testcase, command, tool, regime) => Effect.gen(function* () {
  const result = yield* Effect.promise(() => runCheck(path, testcase, command, tool, regime));
  return { startSha256, status: statusFor(result), code: result.code,
    stdout: yield* runtime.stageContent('application/octet-stream', result.stdout),
    stderr: yield* runtime.stageContent('application/octet-stream', result.stderr) };
});

/** Recover counts for the declared feature designs, which have one unique coordinate per shifted context. */
export function contextAvailabilityCounts(arm, encoder = conditionedConfig.encoderRevision) {
  check(Object.hasOwn(codebooks, encoder), 'Availability counts require a declared contextual encoder');
  const codebook = codebooks[encoder];
  const entries = Object.entries(codebook);
  check(arm.b.length === entries.length && arm.a.length === entries.length && arm.a.every(row => row.length === entries.length),
    'Activation statistics differ from the declared feature dimension');
  const shifted = entries.slice(1).map(([name, vector], offset) => {
    const index = offset + 1, value = vector[index];
    return [name, {
      observations: Math.round((arm.a[index][index] - 1) / (value * value)),
      successes: Math.round(arm.b[index] / value)
    }];
  });
  const observations = arm.observations - shifted.reduce((sum, [, counts]) => sum + counts.observations, 0);
  const successes = Math.round(arm.b[0] - shifted.reduce((sum, [name, counts]) =>
    sum + codebook[name][0] * counts.successes, 0));
  const counts = Object.fromEntries([['normal', { observations, successes }], ...shifted]);
  check(Object.values(counts).every(({ observations, successes }) =>
    Number.isSafeInteger(observations) && Number.isSafeInteger(successes) && successes >= 0 && successes <= observations),
    'Activation statistics do not give valid context-specific binary counts');
  const close = (actual, expected) => Math.abs(actual - expected) <= 1e-9;
  const matrixMatches = arm.a.every((row, i) => row.every((actual, j) => close(actual,
    entries.reduce((sum, [name, vector]) => sum + counts[name].observations * vector[i] * vector[j], Number(i === j)))));
  const rewardMatches = arm.b.every((actual, i) => close(actual,
    entries.reduce((sum, [name, vector]) => sum + counts[name].successes * vector[i], 0)));
  check(matrixMatches && rewardMatches, 'Activation statistics do not reconstruct the declared binary observations');
  return counts;
}

const forecastAvailability = (runtime, plan, selection, regime, method) => Effect.gen(function* () {
  const { atom, policy } = yield* readActivationPolicy(runtime, plan, selection.policyKey);
  const policySha256 = contextHash(policy);
  check(same(atom.content, selection.policyContent) && policySha256 === selection.policySha256 && selection.scores.length === operators.length,
    'Forecast must use the exact admitted activation policy');
  const referenceForecasts = operators.map(candidateId => {
    const score = selection.scores.find(value => value.candidateId === candidateId);
    const arm = policy.arms.find(value => value.candidateId === candidateId);
    check(score && arm, 'Forecast must include both executable branches');
    // Treat the clipped reward mean as this study's probability estimate; give unobserved tools a neutral forecast.
    const availableProbability = arm.observations === 0 ? 0.5 : Math.max(0, Math.min(1, score.mean));
    return { candidateId, availableProbability, observations: arm.observations };
  });
  if (method === forecastMethod) return { policyContent: atom.content, policySha256, forecasts: referenceForecasts };
  const codebook = codebookFor(policy.config);
  check(method === contextForecastMethod && policy.algorithm === 'DISJOINT_LINUCB_RIDGE_1' && codebook &&
    [conditionedConfig, expandedConfig].some(config => same(policy.config, config)) && Object.hasOwn(codebook, regime) &&
    same(selection.features.values, codebook[regime]), 'Context forecast requires the exact declared encoder and regime');
  const forecasts = policy.arms.map(arm => {
    const { observations, successes } = contextAvailabilityCounts(arm, policy.config.encoderRevision)[regime];
    return { candidateId: arm.candidateId, observations, successes, availableProbability: (successes + 1) / (observations + 2) };
  });
  return { policyContent: atom.content, policySha256, forecasts, referenceForecasts };
});

function runCase(runtime, testcase, options) {
  const { revision, mode, tool, path, append, feedback, admit, config, nested = true, regime = 'normal', method = null } = options;
  const measureForecasts = method !== null;
  return Effect.gen(function* () {
    const event = eventFor(testcase, feedback, regime);
    const plan = yield* prepareSemanticContext(runtime, spec(event));
    let actual, program, availabilityForecast, alternate;
    const run = yield* executeActivationLoop(runtime, plan, {
      mode, decision: decision(event, revision, nested, config), target: target(revision + 1, nested), cell, presentation: 'canonical_json'
    }, {
      http: script(event),
      admit,
      evaluate: execution => Effect.gen(function* () {
        const selected = execution.selection.candidateId;
        const trace = execution.trace;
        check(operators.includes(selected) && trace?.prediction === selected, 'Trace did not bind the selected executable');
        if (measureForecasts) availabilityForecast = yield* forecastAvailability(runtime, plan, execution.selection, regime, method);
        const forecastSha256 = yield* Effect.promise(() => append({ kind: 'ACTIVATION_ISSUED', mode, event,
          selected, policy: target(revision, nested).key, features: execution.selection.features.values, trace: trace.traceContent,
          ...(measureForecasts ? { availabilityForecast } : {}) }));
        let actionSha256 = forecastSha256;
        if (nested) {
          program = yield* runSelectedProgram(runtime, execution, selected, event);
          actionSha256 = yield* Effect.promise(() => append({ kind: 'COMPOSED_ACTION_ISSUED', forecastSha256, program }));
        }
        const command = commandFor(selected, tool, regime);
        const startSha256 = yield* Effect.promise(() => append({ kind: 'ACTION_STARTED', forecastSha256: actionSha256, command }));
        actual = yield* observeCheck(runtime, startSha256, path, testcase, command, tool, regime);
        yield* Effect.promise(() => append({ kind: 'ACTION_OBSERVED', actual }));
        if (measureForecasts && mode === 'AUDIT') {
          const candidateId = operators.find(operator => operator !== selected);
          const command = commandFor(candidateId, tool, regime);
          const startSha256 = yield* Effect.promise(() => append({ kind: 'ALTERNATE_ACTION_STARTED', forecastSha256, candidateId, command }));
          const actual = yield* observeCheck(runtime, startSha256, join(path, 'alternate'), testcase, command, tool, regime);
          alternate = { candidateId, actual };
          yield* Effect.promise(() => append({ kind: 'ALTERNATE_ACTION_OBSERVED', ...alternate }));
        }
        // A syntax error is an executed check. Reward the tool's ability to check.
        return { reward: Number(actual.status !== 'UNAVAILABLE'), observed: JSON.stringify(actual), source: observedSource, continue: true };
      })
    });
    const row = { id: testcase.id, selected: run.execution.selection.candidateId, revision,
      scores: run.execution.selection.scores, features: run.execution.selection.features.values,
      actual, reward: run.assessment.reward, status: run.status,
      ...(measureForecasts ? { availabilityForecast, alternate } : {}),
      ...(program === undefined ? {} : { programRoot: program.root }) };
    return { row, plan, run };
  });
}

async function train(output, config = fixedConfig) {
  await mkdir(output, { mode: 0o700 });
  const tool = await getTool();
  const codebook = codebookFor(config);
  const bytes = encode({ contract: 'hswm-workspace-native-w/v2', tool, train: partition(training), heldout: partition(heldout), config,
    ...(codebook ? { conditioning: codebook } : {}) });
  const file = await open(join(output, 'cohort.json'), 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  const path = join(output, 'learned');
  const baseline = join(output, 'observation-only');
  await mkdir(path, { mode: 0o700 });
  return withActionLedger(join(output, 'training.jsonl'), seal(bytes), append => using(path, runtime => Effect.gen(function* () {
    yield* initialize(runtime, config);
    const rows = [];
    for (const [revision, testcase] of training.entries()) {
      const { row, plan, run } = yield* runCase(runtime, testcase, { revision, mode: 'TRAIN', tool, config,
        path: join(output, testcase.id), append,
        admit: proposal => Effect.gen(function* () {
          if (revision === 1) {
            // Both arms retain the same exact staged feedback before this change is admitted.
            yield* Effect.promise(() => mkdir(baseline, { mode: 0o700 }));
            yield* Effect.promise(() => copyJournal(join(path, 'state'), join(baseline, 'state')));
          }
          return yield* runtime.submit(proposal.candidate);
        }) });
      check(run.status === 'UPDATED' && row.selected === 'optional', 'Declared training allocation did not produce an admitted update');
      const feedback = { traceContent: run.execution.trace.traceContent, reward: run.assessment.reward,
        observed: run.assessment.observed, source: run.assessment.source };
      const fresh = yield* prepareSemanticContext(runtime, plan.spec);
      const duplicate = yield* prepareActivationLearning(runtime, fresh, feedback, target(revision + 2)).pipe(Effect.either);
      check(Either.isLeft(duplicate), 'Duplicate outcome was accepted');
      const outcome = { policy: run.readback.atom.key, policySha256: contextHash(run.readback.policy),
        feedback: run.proposal.outcomeContent, arms: run.readback.policy.arms };
      yield* Effect.promise(() => append({ kind: 'POLICY_UPDATED', outcome }));
      rows.push({ ...row, ...outcome });
    }
    check(rows[0].actual.code === 0 && rows[1].actual.code === 'ENOENT', 'Training did not observe the declared tool availability change');
    return { status: 'LOCAL_NATIVE_W_UPDATED', modelCalls: 0, rows };
  })));
}

const verifyStoredTrace = (runtime, receipt) => Effect.gen(function* () {
  const bytes = yield* runtime.readContent(receipt.traceContent);
  const { contract, request, response, ...trace } = decode(bytes);
  const { traceSha256, traceContent, ...expected } = receipt;
  check(contract === 'hswm-llm-semantic-trace/v1' && hash(bytes) === traceSha256 &&
    traceContent.sha256 === traceSha256 && same(trace, expected),
    'Stored native composed trace differs from its reference');
  const sent = decode(yield* runtime.readContent(request));
  const answer = decode(yield* runtime.readContent(response));
  check(sent.frame.frameSha256 === receipt.frameSha256 && sent.frame.event === receipt.event &&
    sameKey(sent.frame.relation.key, receipt.relationKey) && answer.prediction === receipt.prediction,
  'Stored composed request or response differs from its issued result');
});

const verifyObservedProgram = (runtime, issued, composed) => Effect.gen(function* () {
  const { program } = composed.event;
  const declared = yield* readWorkspaceProgram(runtime, program.root.atomUid);
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const route = atoms.find(atom => sameKey(atom.key, program.route));
  check(route?.kind === routeKind && route.responsibilityOwner === owner &&
    route.references.some(ref => ref.referenceType === routeRef && ref.role === 'program' && sameKey(ref.target, program.root)) &&
    route.references.some(ref => ref.referenceType === routeRef && ref.role === 'operator' && sameKey(ref.target, declared.leaves[1].step.target)) &&
    sameKey(declared.root, program.root) && declared.leaves[1].step.target.atomUid === uid(issued.event.selected) &&
    program.leaves.length === 2, 'Stored action differs from the selected native route');
  for (const [i, leaf] of declared.leaves.entries()) {
    const item = program.leaves[i];
    const recorded = JSON.parse(item.trace.event);
    check(same(item.path, leaf.path) && same(item.ancestry, leaf.ancestry) && sameKey(item.trace.relationKey, leaf.step.target) &&
      recorded.contract === 'hswm-composed-episode-event/v1' && recorded.inputEvent === issued.event.event &&
      recorded.stepEvent === leaf.step.event && item.trace.prediction === (i === 0 ? 'SYNTAX_CHECK' : issued.event.selected),
    'Composed training evidence lost its role or input');
    yield* verifyStoredTrace(runtime, item.trace);
  }
});

async function readStudy(output) {
  const bytes = await readFile(join(output, 'cohort.json'));
  const cohort = decode(bytes);
  const nested = cohort.contract === 'hswm-workspace-native-w/v2';
  const config = [fixedConfig, conditionedConfig, expandedConfig].find(candidate => same(candidate, cohort.config));
  check((nested || cohort.contract === 'hswm-workspace-native-w/v1') && same(cohort.train, partition(training)) &&
    same(cohort.heldout, partition(heldout)) && config !== undefined &&
    same(cohort.conditioning, codebookFor(config)) && (config === fixedConfig || nested),
  'Cohort differs from the sealed fixture');
  const width = nested ? 5 : 4;
  const records = readActionLedger(await readFile(join(output, 'training.jsonl')), seal(bytes), 1 + training.length * width);
  for (const [i, testcase] of training.entries()) {
    const start = 1 + i * width;
    const [issued, ...middle] = records.slice(start, start + width);
    const [started, observed, updated] = nested ? middle.slice(1) : middle;
    const composed = nested ? middle[0] : null;
    if (composed !== null) check(composed.event.kind === 'COMPOSED_ACTION_ISSUED' && composed.event.forecastSha256 === issued.sha256,
      'Training trail lost its issued composed action');
    check(issued.event.kind === 'ACTIVATION_ISSUED' && issued.event.mode === 'TRAIN' &&
      issued.event.event === eventFor(testcase) && issued.event.selected === 'optional' && same(issued.event.policy, target(i, nested).key) &&
      (issued.event.features === undefined ? config === fixedConfig :
        same(issued.event.features, decision(issued.event.event, i, nested, config).features.values)) &&
      started.event.kind === 'ACTION_STARTED' && started.event.forecastSha256 === (composed ?? issued).sha256 &&
      same(started.event.command, { tool: './absent-node', args: ['--check', candidate] }) &&
      observed.event.kind === 'ACTION_OBSERVED' && observed.event.actual.startSha256 === started.sha256 &&
      updated.event.kind === 'POLICY_UPDATED' && same(updated.event.outcome.policy, target(i + 1, nested).key),
    'Training trail lost its exact selection, action or update order');
  }
  const loss = { issued: records[1 + width], composed: nested ? records[2 + width] : null,
    actual: records.at(-2).event.actual, updated: records.at(-1).event.outcome };
  check(records.at(-1).event.kind === 'POLICY_UPDATED' && records.at(-2).event.kind === 'ACTION_OBSERVED' &&
    loss.actual.code === 'ENOENT' && loss.updated.policy.revisionId === 2, 'Training lacks a completed failure update');
  return { bytes, cohort, config, nested, loss, before: records[width].event.outcome };
}

const verifyFailure = (runtime, failure) => Effect.gen(function* () {
  const { actual, issued, composed, updated } = failure;
  const bytes = yield* runtime.readContent(updated.feedback);
  const record = decode(bytes);
  const observed = JSON.parse(record.observed);
  const stdout = yield* runtime.readContent(observed.stdout);
  const stderr = yield* runtime.readContent(observed.stderr);
  check(hash(bytes) === updated.feedback.sha256 && record.contract === 'hswm-context-activation-feedback/v1' &&
    record.reward === 0 && record.source === observedSource && sameKey(record.policyKey, issued.event.policy) &&
    record.candidateId === issued.event.selected && same(record.traceContent, issued.event.trace) && same(observed, actual) &&
    statusFor({ code: observed.code, stdout, stderr }) === 'UNAVAILABLE', 'Holdout arm lost the common actual training feedback');
  if (composed !== null) yield* verifyObservedProgram(runtime, issued, composed);
});

async function evaluate(output) {
  const { bytes, cohort, config, nested, loss, before: frozen } = await readStudy(output);
  const final = loss.updated;
  const feedback = final.feedback.sha256;
  const evaluation = join(output, 'evaluation');
  await mkdir(evaluation, { mode: 0o700 });
  const rows = [], policies = [];
  await withActionLedger(join(evaluation, 'trajectory.jsonl'), { ...seal(bytes), trainingFeedbackSha256: feedback }, async append => {
    for (const [arm, revision] of [['observation-only', 1], ['learned', 2]]) {
      const path = join(output, arm);
      await read(path, runtime => verifyFailure(runtime, loss), nested);
      const parent = join(evaluation, arm);
      await mkdir(parent, { mode: 0o700 });
      await using(path, runtime => Effect.gen(function* () {
        const plan = yield* prepareSemanticContext(runtime, spec(eventFor(heldout[0], feedback)));
        const before = yield* readActivationPolicy(runtime, plan, target(revision, nested).key);
        const policySha256 = contextHash(before.policy);
        check(policySha256 === (revision === 2 ? final : frozen).policySha256 &&
          (revision !== 2 || before.policy.feedbackSha256 === feedback), 'Holdout arm did not reopen its exact admitted policy');
        policies.push({ arm, revision, policySha256, arms: before.policy.arms, observedFeedbackSha256: feedback });
        for (const testcase of heldout) {
          const { row } = yield* runCase(runtime, testcase, { revision, mode: 'AUDIT', tool: cohort.tool, feedback, nested, config,
            path: join(parent, testcase.id), append, admit: () => Effect.die('Held-out cases must not update the policy') });
          rows.push({ arm, expected: testcase.expected, ...row });
        }
        const after = yield* readActivationPolicy(runtime, plan, target(revision, nested).key);
        check(contextHash(after.policy) === policySha256, 'Held-out evaluation changed the policy');
      }), nested);
    }
  });
  return { status: 'LOCAL_NATIVE_W_COMPARED', modelCalls: 0, feedback, policies, rows };
}

const shiftContract = 'hswm-workspace-availability-shift/v2';
const legacyShiftContract = 'hswm-workspace-availability-shift/v1';
const isolationContract = 'hswm-workspace-availability-isolation/v1';
const shiftStage = { directory: 'shift', regime: 'reversed', testcase: shiftTraining, selected: 'verified', control: 'shift-observation-only' };
const isolationStage = { directory: 'isolation', regime: 'isolated', testcase: isolationTraining, selected: 'optional',
  control: 'isolation-observation-only', method: contextForecastMethod };
const shiftPlan = (study, contract = shiftContract) => ({ contract, priorCohortSha256: hash(study.bytes),
  priorPolicySha256: study.loss.updated.policySha256, training: partition([shiftTraining]), heldout: partition(heldout), regimes });
const isolationPlan = shift => ({ contract: isolationContract, priorCohortSha256: hash(shift.bytes), priorPolicySha256: shift.final.policySha256,
  training: partition([isolationTraining]), heldout: partition(isolatedForecastCases), regimes: Object.keys(expandedConditioning),
  trainingForecast: contextForecastMethod, featuresByRegime: expandedConditioning });

async function trainAdaptation(output, study, stage, original, source, sealedPlan) {
  const { cohort, config } = study;
  const { testcase, regime, selected, method } = stage;
  const root = join(output, stage.directory);
  await mkdir(root, { mode: 0o700 });
  const bytes = encode(sealedPlan);
  const file = await open(join(root, 'cohort.json'), 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  const adapted = join(root, 'adapted');
  await mkdir(adapted, { mode: 0o700 });
  await copyJournal(join(original, 'state'), join(adapted, 'state'));
  const feedback = source.feedback.sha256;
  const revision = source.policy.revisionId;
  return withActionLedger(join(root, 'training.jsonl'), seal(bytes), append => using(adapted, runtime => Effect.gen(function* () {
    const event = eventFor(testcase, feedback, regime);
    const plan = yield* prepareSemanticContext(runtime, spec(event));
    const prior = yield* readActivationPolicy(runtime, plan, source.policy);
    check(contextHash(prior.policy) === source.policySha256, 'Adaptation did not start with the previously accepted policy');
    const { row, run } = yield* runCase(runtime, testcase, { revision, mode: 'TRAIN', tool: cohort.tool, config, regime, method,
      path: join(root, testcase.id), append, feedback, admit: proposal => Effect.gen(function* () {
        const observationOnly = join(root, stage.control);
        yield* Effect.promise(() => mkdir(observationOnly, { mode: 0o700 }));
        yield* Effect.promise(() => copyJournal(join(adapted, 'state'), join(observationOnly, 'state')));
        return yield* runtime.submit(proposal.candidate);
      }) });
    check(row.selected === selected && row.actual.code === 'ENOENT' && run.status === 'UPDATED', 'Did not observe and admit the declared tool failure');
    const outcome = { policy: run.readback.atom.key, policySha256: contextHash(run.readback.policy),
      feedback: run.proposal.outcomeContent, arms: run.readback.policy.arms };
    yield* Effect.promise(() => append({ kind: 'POLICY_UPDATED', outcome }));
    return { status: stage === isolationStage ? 'LOCAL_NATIVE_W_ISOLATION_ADMITTED' : 'LOCAL_NATIVE_W_SHIFT_ADMITTED', modelCalls: 0, row, outcome };
  })));
}

async function adapt(output) {
  const study = await readStudy(output);
  check(study.nested, 'Availability shift requires the composed workspace study');
  const original = join(output, 'learned');
  await read(original, runtime => verifyFailure(runtime, study.loss));
  return trainAdaptation(output, study, shiftStage, original, study.loss.updated, shiftPlan(study));
}

function scoreAvailability(rows, controlArm, evaluationRegimes, field = 'forecasts') {
  const observations = rows.flatMap(row => {
    const outcomes = { [row.selected]: row.actual.status, [row.alternate.candidateId]: row.alternate.actual.status };
    return row.availabilityForecast[field].map(({ candidateId, availableProbability }) => {
      const actual = outcomes[candidateId];
      check(['PASSED', 'FAILED', 'UNAVAILABLE'].includes(actual), 'Forecast lacks a matching executable observation');
      const squaredError = (availableProbability - Number(actual !== 'UNAVAILABLE')) ** 2;
      return { arm: row.arm, regime: row.regime, id: row.id, candidateId, actual, squaredError };
    });
  });
  const forArm = arm => observations.filter(item => item.arm === arm);
  const control = forArm(controlArm), adapted = forArm('adapted');
  const observed = items => items.map(({ regime, id, candidateId, actual }) => [regime, id, candidateId, actual]);
  check(control.length * 2 === rows.length * operators.length && same(observed(control), observed(adapted)),
    'Control and adapted policy must observe the same outcome for every executable branch');
  const average = items => items.reduce((sum, item) => sum + item.squaredError, 0) / items.length;
  const summarize = (before, after) => ({ observationsPerPolicy: before.length, observationOnly: average(before),
    adapted: average(after), adaptedMinusObservationOnly: average(after) - average(before) });
  return {
    overall: summarize(control, adapted),
    byRegime: Object.fromEntries(evaluationRegimes.map(regime => [regime,
      summarize(control.filter(item => item.regime === regime), adapted.filter(item => item.regime === regime))]))
  };
}

async function readAdaptation(output, study, stage, source, currentContract, planForContract) {
  const { testcase, regime, selected } = stage;
  const root = join(output, stage.directory);
  const bytes = await readFile(join(root, 'cohort.json'));
  const registered = decode(bytes);
  const matched = registered.contract === currentContract;
  check((matched || stage === shiftStage && registered.contract === legacyShiftContract) &&
    same(registered, planForContract(registered.contract)),
    'Availability-shift cohort differs from the declared plan');
  const records = readActionLedger(await readFile(join(root, 'training.jsonl')), seal(bytes), 6);
  const [, issued, composed, started, observed, updated] = records;
  const feedback = source.feedback.sha256;
  const revision = source.policy.revisionId;
  check(issued.event.kind === 'ACTIVATION_ISSUED' && issued.event.mode === 'TRAIN' && issued.event.selected === selected &&
    issued.event.event === eventFor(testcase, feedback, regime) && same(issued.event.policy, source.policy) &&
    (issued.event.features === undefined ? study.config === fixedConfig :
      same(issued.event.features, decision(issued.event.event, revision, true, study.config).features.values)) &&
    composed.event.kind === 'COMPOSED_ACTION_ISSUED' && composed.event.forecastSha256 === issued.sha256 &&
    started.event.kind === 'ACTION_STARTED' && started.event.forecastSha256 === composed.sha256 &&
    same(started.event.command, commandFor(selected, study.cohort.tool, regime)) &&
    observed.event.kind === 'ACTION_OBSERVED' && observed.event.actual.startSha256 === started.sha256 &&
    updated.event.kind === 'POLICY_UPDATED' && same(updated.event.outcome.policy, target(revision + 1).key),
  'Availability-shift chronology or policy identity differs');
  const final = updated.event.outcome;
  const adapted = join(root, 'adapted');
  const control = join(root, stage.control);
  const failure = { issued, composed, actual: observed.event.actual, updated: final };
  const verifyTraining = path => read(path, runtime => Effect.gen(function* () {
    yield* verifyFailure(runtime, failure);
    if (stage === isolationStage) {
      const forecast = issued.event.availabilityForecast;
      check(forecast?.policyContent && forecast.policySha256 === source.policySha256,
        'First isolated action lacks a forecast from the prior policy');
      const policyBytes = yield* runtime.readContent(forecast.policyContent);
      const policy = decode(policyBytes);
      check(hash(policyBytes) === forecast.policyContent.sha256 && contextHash(policy) === source.policySha256 &&
        same(forecast.forecasts, operators.map(candidateId =>
          ({ candidateId, observations: 0, successes: 0, availableProbability: 0.5 }))) &&
        policy.arms.every(arm => contextAvailabilityCounts(arm, study.config.encoderRevision).isolated.observations === 0),
      'First isolated action lacks an unobserved forecast from the prior policy');
    }
    return (yield* runtime.snapshot).canonical;
  }));
  const afterAdmission = await verifyTraining(adapted);
  if (matched) {
    const beforeAdmission = await verifyTraining(control);
    check(afterAdmission.atoms.length === beforeAdmission.atoms.length + 1 && same(beforeAdmission, {
      ...afterAdmission, revision: afterAdmission.revision - 1,
      atoms: afterAdmission.atoms.filter(atom => !sameKey(atom.key, final.policy)),
      acceptedTransitionIds: afterAdmission.acceptedTransitionIds.slice(0, -1)
    }), 'Reversal control differs beyond the admitted policy update');
  }
  return { root, bytes, matched, adapted, control, final, failure, source };
}

const readShift = (output, study) => readAdaptation(output, study, shiftStage, study.loss.updated, shiftContract,
  contract => shiftPlan(study, contract));

async function isolate(output) {
  const study = await readStudy(output);
  check(study.config === expandedConfig, 'Isolated adaptation requires the declared three-regime encoder');
  const shift = await readShift(output, study);
  check(shift.matched, 'Isolated adaptation requires the matched reversal control');
  return trainAdaptation(output, study, isolationStage, shift.adapted, shift.final, isolationPlan(shift));
}

async function evaluateShift(output, forecastStudy = null) {
  const study = await readStudy(output);
  const measureForecasts = forecastStudy !== null;
  const contextual = forecastStudy?.method === contextForecastMethod;
  const isolated = forecastStudy?.isolated === true;
  check(study.nested, 'Availability shift requires the composed workspace study');
  check(!isolated || study.config === expandedConfig, 'Isolated forecast requires the declared three-regime encoder');
  check(!contextual || isolated || study.config === conditionedConfig, 'Context forecast requires the declared two-regime encoder');
  const shift = await readShift(output, study);
  check(!measureForecasts || shift.matched, 'Forecast comparison requires the matched reversal control');
  const stage = isolated ? isolationStage : shiftStage;
  const { root, bytes, matched, adapted, control, final, source } = isolated
    ? await readAdaptation(output, study, stage, shift.final, isolationContract, () => isolationPlan(shift)) : shift;
  const feedback = source.feedback.sha256;
  const evaluationRegimes = isolated ? Object.keys(expandedConditioning) : regimes;
  const evaluation = join(root, forecastStudy?.directory ?? 'evaluation');
  await mkdir(evaluation, { mode: 0o700 });
  const rows = [], policies = [];
  const cases = forecastStudy?.cases ?? heldout;
  const states = [
    ...(!measureForecasts ? [
      { arm: 'observation-only', path: join(output, 'observation-only'), source: study.before },
      { arm: 'learned', path: join(output, 'learned'), source: study.loss.updated }
    ] : []),
    ...(matched ? [{ arm: stage.control, path: control, source, matchedFeedback: final.feedback.sha256 }] : []),
    { arm: 'adapted', path: adapted, source: final, matchedFeedback: matched ? final.feedback.sha256 : null }
  ];
  const forecastPlan = measureForecasts ? { method: forecastStudy.method, cases: partition(cases), regimes: evaluationRegimes, operators,
    ...(contextual ? { referenceMethod: forecastMethod, betaPrior: [1, 1], featuresByRegime: codebookFor(study.config) } : {}),
    policies: states.map(({ arm, source }) => ({ arm, key: source.policy, sha256: source.policySha256 })) } : null;
  const trajectory = join(evaluation, 'trajectory.jsonl');
  const initial = { ...seal(bytes), trainingFeedbackSha256: feedback,
    ...(forecastPlan ? { forecastPlan } : {}),
    ...(matched ? { matchedShiftFeedbackSha256: final.feedback.sha256 } : {}) };
  await withActionLedger(trajectory, initial, async append => {
    for (const { arm, path, source, matchedFeedback } of states) {
      await read(path, runtime => Effect.gen(function* () {
        yield* verifyFailure(runtime, study.loss);
        if (isolated) yield* verifyFailure(runtime, shift.failure);
      }));
      await using(path, runtime => Effect.gen(function* () {
        const revision = source.policy.revisionId;
        const caseFeedback = matchedFeedback ?? feedback;
        const plan = yield* prepareSemanticContext(runtime, spec(eventFor(cases[0], caseFeedback)));
        const before = yield* readActivationPolicy(runtime, plan, source.policy);
        check(contextHash(before.policy) === source.policySha256 && before.policy.feedbackSha256 === source.feedback.sha256,
          'Shift evaluation opened a different policy');
        policies.push({ arm, revision, policySha256: source.policySha256, arms: before.policy.arms,
          ...(matched ? { matchedShiftFeedbackSha256: matchedFeedback ?? null } : {}) });
        for (const regime of evaluationRegimes) {
          const directory = join(evaluation, arm, regime);
          yield* Effect.promise(() => mkdir(directory, { recursive: true, mode: 0o700 }));
          for (const testcase of cases) {
            const { row } = yield* runCase(runtime, testcase, { revision, mode: 'AUDIT', tool: study.cohort.tool, config: study.config,
              feedback: caseFeedback, regime, method: forecastStudy?.method, path: join(directory, testcase.id), append,
              admit: () => Effect.die('Shift evaluation must not update the policy') });
            rows.push({ arm, regime, expected: testcase.expected, ...row });
          }
        }
        const after = yield* readActivationPolicy(runtime, plan, source.policy);
        check(contextHash(after.policy) === source.policySha256, 'Shift evaluation changed the policy');
      }));
    }
  });
  const completed = states.map(({ arm }) => ({ arm, ...Object.fromEntries(evaluationRegimes.map(regime =>
    [regime, rows.filter(row => row.arm === arm && row.regime === regime && row.actual.status === row.expected).length])) }));
  const observationOnly = completed.find(row => row.arm === stage.control);
  const matchedCompletionDelta = matched
    ? Object.fromEntries(evaluationRegimes.map(regime => [regime, completed.at(-1)[regime] - observationOnly[regime]])) : null;
  let forecastEvidence = {};
  if (forecastPlan) {
    const captured = await readFile(trajectory);
    readActionLedger(captured, initial, 1 + rows.length * 6);
    forecastEvidence = { forecastPlan, forecastScores: scoreAvailability(rows, stage.control, evaluationRegimes),
      forecastTrajectorySha256: hash(captured) };
    if (contextual) forecastEvidence.referenceForecastScores = scoreAvailability(rows, stage.control, evaluationRegimes, 'referenceForecasts');
  }
  const status = isolated ? 'LOCAL_NATIVE_W_ISOLATION_FORECAST_COMPARED' : contextual ? 'LOCAL_NATIVE_W_SHIFT_CONTEXT_FORECAST_COMPARED' :
    measureForecasts ? 'LOCAL_NATIVE_W_SHIFT_FORECAST_COMPARED' : 'LOCAL_NATIVE_W_SHIFT_COMPARED';
  return { status,
    modelCalls: 0, completed, policies, rows, matchedCompletionDelta, ...forecastEvidence };
}

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  const commands = { '--train': train, '--train-conditioned': output => train(output, conditionedConfig),
    '--train-expanded': output => train(output, expandedConfig), '--isolate': isolate,
    '--evaluate': evaluate, '--shift': adapt, '--shift-evaluate': evaluateShift,
    '--shift-forecast': output => evaluateShift(output, proxyForecastStudy),
    '--shift-context-forecast': output => evaluateShift(output, contextForecastStudy),
    '--isolation-forecast': output => evaluateShift(output, isolatedForecastStudy) };
  if (!Object.hasOwn(commands, flag) || !directory || extra.length) {
    process.stdout.write('Usage: node _research/cross_layer_map_v1/workspace-forecast-weight.mjs --train NEW_PRIVATE_DIRECTORY | --train-conditioned NEW_PRIVATE_DIRECTORY | --train-expanded NEW_PRIVATE_DIRECTORY | --evaluate EXISTING_DIRECTORY | --shift EXISTING_DIRECTORY | --shift-evaluate EXISTING_DIRECTORY | --shift-forecast EXISTING_DIRECTORY | --shift-context-forecast EXISTING_DIRECTORY | --isolate EXISTING_DIRECTORY | --isolation-forecast EXISTING_DIRECTORY\n');
    process.exitCode = flag === '--help' && directory === undefined ? 0 : 2;
  } else {
    try {
      process.stdout.write(`${JSON.stringify(await commands[flag](resolve(directory)))}\n`);
    } catch (error) {
      const detail = Runtime.isFiberFailure(error) ? Cause.pretty(error[Runtime.FiberFailureCauseId]) : error.message;
      process.stderr.write(`${detail}\n`);
      process.exitCode = 1;
    }
  }
}

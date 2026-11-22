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
const config = { encoderRevision: 'workspace-fixed-bias/v1', featureNames: ['bias'], alpha: 1 };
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
const partition = cases => cases.map(({ id, source }) => ({ id, sourceSha256: hash(source) }));
const observedSource = 'fixture:workspace-activation:node-syntax/v1';

const spec = event => ({ contract: 'hswm-semantic-context-spec/v1', event, mandatoryRelationUids: [relationUid],
  candidates: operators.map(operator => ({ id: operator, summary: `Use the ${operator} executable`, relationUids: [uid(operator)] })),
  maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0 });
const eventFor = ({ id, source }, trainingFeedbackSha256 = null) => JSON.stringify({ id, sourceSha256: hash(source), trainingFeedbackSha256 });
const decision = (event, revision, nested) => ({ policyKey: target(revision, nested).key, mode: 'EXPLORE',
  features: { encoderRevision: config.encoderRevision, eventSha256: contextHash(event), values: [1] } });
const rule = semanticText => ({ semanticText, disposition: 'select syntax checker', uncertainty: 'Fixed local fixture.',
  exceptionRefs: ['participant:exception'], trace: null, outcome: null });

const initialize = runtime => Effect.gen(function* () {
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

async function runCheck(path, testcase, command, tool) {
  await mkdir(path, { mode: 0o700 });
  await writeFile(join(path, candidate), testcase.source, { flag: 'wx', mode: 0o600 });
  // The same optional relative path exists only in the private warmup directory.
  if (testcase.optionalAvailable) await symlink(tool.path, join(path, 'absent-node'));
  check(same(await getTool(), tool) && hash(await readSource(path)) === hash(testcase.source), 'Executable or held-out source changed');
  const result = await capture(command, path);
  check(hash(await readSource(path)) === hash(testcase.source), 'Node check changed the candidate source');
  return result;
}

function runCase(runtime, testcase, options) {
  const { revision, mode, tool, path, append, feedback, admit, nested = true } = options;
  return Effect.gen(function* () {
    const event = eventFor(testcase, feedback);
    const plan = yield* prepareSemanticContext(runtime, spec(event));
    let actual, program;
    const run = yield* executeActivationLoop(runtime, plan, {
      mode, decision: decision(event, revision, nested), target: target(revision + 1, nested), cell, presentation: 'canonical_json'
    }, {
      http: script(event),
      admit,
      evaluate: execution => Effect.gen(function* () {
        const selected = execution.selection.candidateId;
        const trace = execution.trace;
        check(operators.includes(selected) && trace?.prediction === selected, 'Trace did not bind the selected executable');
        const forecastSha256 = yield* Effect.promise(() => append({ kind: 'ACTIVATION_ISSUED', mode, event,
          selected, policy: target(revision, nested).key, trace: trace.traceContent }));
        let actionSha256 = forecastSha256;
        if (nested) {
          program = yield* runSelectedProgram(runtime, execution, selected, event);
          actionSha256 = yield* Effect.promise(() => append({ kind: 'COMPOSED_ACTION_ISSUED', forecastSha256, program }));
        }
        const command = { tool: selected === 'optional' ? './absent-node' : tool.path, args: ['--check', candidate] };
        const startSha256 = yield* Effect.promise(() => append({ kind: 'ACTION_STARTED', forecastSha256: actionSha256, command }));
        const result = yield* Effect.promise(() => runCheck(path, testcase, command, tool));
        actual = { startSha256, status: statusFor(result), code: result.code,
          stdout: yield* runtime.stageContent('application/octet-stream', result.stdout),
          stderr: yield* runtime.stageContent('application/octet-stream', result.stderr) };
        yield* Effect.promise(() => append({ kind: 'ACTION_OBSERVED', actual }));
        // A syntax error is an executed check. Reward the tool's ability to check.
        return { reward: Number(actual.status !== 'UNAVAILABLE'), observed: JSON.stringify(actual), source: observedSource, continue: true };
      })
    });
    const row = { id: testcase.id, selected: run.execution.selection.candidateId, revision,
      scores: run.execution.selection.scores, actual, reward: run.assessment.reward, status: run.status,
      ...(program === undefined ? {} : { programRoot: program.root }) };
    return { row, plan, run };
  });
}

async function train(output) {
  await mkdir(output, { mode: 0o700 });
  const tool = await getTool();
  const bytes = encode({ contract: 'hswm-workspace-native-w/v2', tool, train: partition(training), heldout: partition(heldout), config });
  const file = await open(join(output, 'cohort.json'), 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  const path = join(output, 'learned');
  const baseline = join(output, 'observation-only');
  await mkdir(path, { mode: 0o700 });
  return withActionLedger(join(output, 'training.jsonl'), seal(bytes), append => using(path, runtime => Effect.gen(function* () {
    yield* initialize(runtime);
    const rows = [];
    for (const [revision, testcase] of training.entries()) {
      const { row, plan, run } = yield* runCase(runtime, testcase, { revision, mode: 'TRAIN', tool,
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

async function evaluate(output) {
  const bytes = await readFile(join(output, 'cohort.json'));
  const cohort = decode(bytes);
  const nested = cohort.contract === 'hswm-workspace-native-w/v2';
  check((nested || cohort.contract === 'hswm-workspace-native-w/v1') && same(cohort.train, partition(training)) &&
    same(cohort.heldout, partition(heldout)) && same(cohort.config, config), 'Cohort differs from the sealed fixture');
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
      started.event.kind === 'ACTION_STARTED' && started.event.forecastSha256 === (composed ?? issued).sha256 &&
      same(started.event.command, { tool: './absent-node', args: ['--check', candidate] }) &&
      observed.event.kind === 'ACTION_OBSERVED' && observed.event.actual.startSha256 === started.sha256 &&
      updated.event.kind === 'POLICY_UPDATED' && same(updated.event.outcome.policy, target(i + 1, nested).key),
    'Training trail lost its exact selection, action or update order');
  }
  const loss = records[1 + width];
  const failureTrace = loss.event.trace;
  const { outcome: final } = records.at(-1).event;
  const stage = records.at(-2).event.actual;
  check(records.at(-1).event.kind === 'POLICY_UPDATED' && records.at(-2).event.kind === 'ACTION_OBSERVED' &&
    stage.code === 'ENOENT' && final.policy.revisionId === 2, 'Training lacks a completed failure update');
  const feedback = final.feedback.sha256;
  const evaluation = join(output, 'evaluation');
  await mkdir(evaluation, { mode: 0o700 });
  const rows = [], policies = [];
  await withActionLedger(join(evaluation, 'trajectory.jsonl'), { ...seal(bytes), trainingFeedbackSha256: feedback }, async append => {
    for (const [arm, revision] of [['observation-only', 1], ['learned', 2]]) {
      const path = join(output, arm);
      const durable = await read(path, runtime => Effect.gen(function* () {
        const stored = yield* runtime.readContent(final.feedback);
        const record = decode(stored);
        const observed = JSON.parse(record.observed);
        const stdout = yield* runtime.readContent(observed.stdout);
        const stderr = yield* runtime.readContent(observed.stderr);
        check(hash(stored) === feedback && record.reward === 0 && record.source === observedSource &&
          record.candidateId === 'optional' && same(record.traceContent, failureTrace) && same(observed, stage) &&
          statusFor({ code: observed.code, stdout, stderr }) === 'UNAVAILABLE', 'Holdout arm lost the common actual training feedback');
        if (nested) yield* verifyObservedProgram(runtime, loss, records[2 + width]);
        return { storedSha256: hash(stored) };
      }), nested);
      const parent = join(evaluation, arm);
      await mkdir(parent, { mode: 0o700 });
      await using(path, runtime => Effect.gen(function* () {
        const plan = yield* prepareSemanticContext(runtime, spec(eventFor(heldout[0], feedback)));
        const before = yield* readActivationPolicy(runtime, plan, target(revision, nested).key);
        const policySha256 = contextHash(before.policy);
        check(revision !== 2 || policySha256 === final.policySha256 && before.policy.feedbackSha256 === feedback,
          'Learned arm did not reopen the exact admitted policy');
        policies.push({ arm, revision, policySha256, arms: before.policy.arms, observedFeedbackSha256: durable.storedSha256 });
        for (const testcase of heldout) {
          const { row } = yield* runCase(runtime, testcase, { revision, mode: 'AUDIT', tool: cohort.tool, feedback, nested,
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

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  const commands = { '--train': train, '--evaluate': evaluate };
  if (!Object.hasOwn(commands, flag) || !directory || extra.length) {
    process.stdout.write('Usage: node _research/cross_layer_map_v1/workspace-forecast-weight.mjs --train NEW_PRIVATE_DIRECTORY | --evaluate EXISTING_DIRECTORY\n');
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

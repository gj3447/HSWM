#!/usr/bin/env node
/** One real tool failure, one local semantic revision, and paired Node readback. */
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Effect, Either, Layer } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import {
  executeLlmSemanticRelation, learnLlmSemanticRelation, readLlmSemanticFrame
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import { makeLlmSemanticGraphLoopAdmission } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-graph-loop-admission.js';
import {
  GraphLoopEngineeringController, makeGraphLoopControlJournalFileLayer, makeGraphLoopEngineeringControllerLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-graph-loop-engineering.js';
import { copyJournal, hash, readActionLedger, withActionLedger } from './forecast-trajectory.mjs';
import {
  authorizationRef, blockAbsentTool, candidate, capture, cell, getTool, issueForecast, owner, readObservedForecast,
  readSource, readWorkspaceRuntime, relationUid, scope, stageObservation, statusFor, usingLayer, usingRuntime, valid, workspaceLayer
} from './workspace-forecast.mjs';
import {
  bindWorkspaceProgram, composedProfile, contractText, contractUid, runWorkspaceProgram, stepEvent
} from './workspace-forecast-program.mjs';

const priorRule = {
  semanticText: 'Select the optional executable for the syntax check.',
  disposition: 'select one declared executable', uncertainty: 'Fixed private fixture.',
  exceptionRefs: ['participant:exception'], trace: null, outcome: null
};
const nextText = 'Select the verified executable for the syntax check after the optional executable returned ENOENT.';
const trainingEvent = 'event:workspace-learning:optional-tool';
const trainingPrediction = { prediction: 'OPTIONAL', uncertainty: 'Scripted tool choice.' };
const heldout = [
  { id: 'case-1', bytes: 'export const followup = 27;\n', expected: 'PASSED' },
  { id: 'case-2', bytes: 'export const followup = ;\n', expected: 'FAILED' }
];
const cases = heldout.map(({ id, bytes }) => ({ id, sourceSha256: hash(bytes) }));
const encode = value => Buffer.from(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (ok, message) => { if (!ok) throw new Error(message); };
const response = value => encode({ choices: [{ message: { content: JSON.stringify(value) } }] });
const seal = bytes => ({ kind: 'COHORT_SEALED', cohortSha256: hash(bytes) });
const rolesFor = tool => ({
  subject: { candidate, action: 'check', phase: 'training' },
  context: { verified: tool, optional: './absent-node', choices: ['OPTIONAL', 'VERIFIED'] },
  evidence: { sourceSha256: hash(valid) },
  exception: { scope: 'Use only declared local executables and the fixed source fixture.' }
});

const commandFor = (tool, selection) => {
  check(selection === 'OPTIONAL' || selection === 'VERIFIED', 'Prediction selected an undeclared executable');
  return { tool: selection === 'OPTIONAL' ? './absent-node' : tool.path, args: ['--check', candidate] };
};
const action = (trace, tool, sourceSha256, predictionSha256) => ({
  kind: 'ACTION_STARTED', traceSha256: trace.traceSha256, predictionRecordSha256: predictionSha256,
  sourceSha256, command: commandFor(tool, trace.prediction)
});

async function runSelected(directory, intent, tool) {
  check(same(await getTool(), tool) && hash(await readSource(directory)) === intent.sourceSha256, 'Pinned source or executable changed');
  await blockAbsentTool(directory);
  const result = await capture(intent.command, directory);
  const status = statusFor(result);
  await blockAbsentTool(directory);
  check(hash(await readSource(directory)) === intent.sourceSha256, 'Syntax check changed the pinned source');
  check((status === 'UNAVAILABLE') === (intent.command.tool === './absent-node'), 'Observation does not match the selected executable');
  return { result, status };
}

const trainRevision = (directory, controlPath, trace, observed, observedSha256) => {
  const durable = workspaceLayer(directory, composedProfile);
  const controlLayer = makeGraphLoopEngineeringControllerLayer.pipe(
    Layer.provide([durable, makeGraphLoopControlJournalFileLayer(controlPath)])
  );
  return usingLayer(Layer.merge(durable, controlLayer), runtime => Effect.gen(function* () {
    const controller = yield* GraphLoopEngineeringController;
    const original = yield* readLlmSemanticFrame(runtime, relationUid, trainingEvent);
    let proposals = 0;
    const http = { postJson: request => Effect.sync(() => {
      const wire = decode(request.body);
      const payload = JSON.parse(wire.messages[0].content);
      check(payload.contract === 'hswm-llm-semantic-learn/v1' && payload.outcome.traceSha256 === trace.traceSha256 &&
        payload.outcome.observed === 'UNAVAILABLE' && payload.trace.prediction === 'OPTIONAL' &&
        payload.frame.relation.semantic.semanticText === priorRule.semanticText,
      'Training request lost the actual optional-tool failure');
      proposals++;
      const { disposition, uncertainty, exceptionRefs } = payload.frame.relation.semantic;
      return response({ semanticText: nextText, disposition, uncertainty, exceptionRefs });
    }) };
    const stage = data => runtime.stageContent('application/json', encode(data));
    const admission = { admit: proposal => Effect.gen(function* () {
      const sealed = yield* stage(proposal);
      const { command } = proposal.candidate;
      const [successor] = command.writes;
      const payload = decode(yield* runtime.readContent(successor.content));
      const roles = successor.references.slice(1).map(({ referenceType, role, target }) => ({ referenceType, role, target }));
      const originalRoles = original.roles.map(({ referenceType, role, key }) => ({ referenceType, role, target: key }));
      const accepted = command.writes.length === 1 && successor.responsibilityOwner === owner &&
        command.authorizationRef === authorizationRef && command.scope === scope &&
        successor.key.atomUid === relationUid && successor.key.revisionId === 1 &&
        successor.provenance.evidenceSha256 === observed.outcome.outcomeContent.sha256 &&
        proposal.trace.traceSha256 === trace.traceSha256 && proposal.outcome.observed === statusForTraining(observed) &&
        payload.semanticText === nextText && payload.disposition === priorRule.disposition &&
        payload.uncertainty === priorRule.uncertainty && same(payload.exceptionRefs, priorRule.exceptionRefs) && same(roles, originalRoles);
      const verification = yield* stage({ accepted, observedSha256, code: observed.code, outcome: observed.outcome.outcomeContent });
      const credit = yield* stage({ trace: trace.traceSha256, addressedFailure: observed.code, relation: trace.relationKey });
      const authorization = yield* stage({ owner, authorizationRef, scope });
      const invariant = yield* stage({ oneOwnedRelation: accepted, references: originalRoles });
      return yield* makeLlmSemanticGraphLoopAdmission(controller, {
        contract: { runId: 'workspace:learn-tool', triggerId: 'workspace:actual-enoent', actorId: owner,
          verifierId: 'fixture:workspace-revision-verifier', maximumAttempts: 1, maximumActions: 1 },
        transactionId: 'workspace:admit-tool-revision', action: sealed,
        verification: { decision: accepted ? 'ACCEPT' : 'REJECT', outcome: verification },
        evidence: { sealedTrajectory: sealed, outcome: verification, credit, authorization, invariant,
          authorizationStatus: 'REFERENCE_AUTHORIZATION_NOT_CANONICAL_PERMIT', conflictPolicy: 'SERIALIZABLE_COMPARE_AND_SWAP' }
      }).admit(proposal);
    }) };
    const learn = () => learnLlmSemanticRelation(runtime, trace, observed.outcome, cell, http, authorizationRef, scope,
      '2026-11-22T00:00:00.000Z', admission);
    const committed = yield* learn();
    check(committed.disposition === 'COMMITTED', 'Outcome-bound tool selection change did not commit');
    const duplicate = yield* learn().pipe(Effect.either);
    check(Either.isLeft(duplicate) && duplicate.left.code === 'FRAME_STALE' && proposals === 1,
      'Duplicate outcome attempted a second proposal');
    const program = yield* bindWorkspaceProgram(runtime);
    const after = yield* readLlmSemanticFrame(runtime, relationUid, trainingEvent);
    check(after.relation.key.revisionId === 1 && after.relation.semantic.semanticText === nextText &&
      after.relation.semantic.outcome.sha256 === observed.outcome.outcomeContent.sha256, 'Admitted revision lost its actual outcome');
    return { disposition: committed.disposition, relation: after.relation.key, program, duplicate: duplicate.left.code, proposals };
  }));
};

function statusForTraining(observed) {
  check(observed.code === 'ENOENT' && observed.outcome.observed === 'UNAVAILABLE', 'The training run did not observe executable ENOENT');
  return observed.outcome.observed;
}

const workspace = (directory, bytes) => mkdir(directory, { mode: 0o700 }).then(() =>
  writeFile(join(directory, candidate), bytes, { flag: 'wx', mode: 0o600 }));

async function training(output) {
  await mkdir(output, { mode: 0o700 });
  const tool = await getTool();
  const bytes = encode({ contract: 'hswm-workspace-tool-learning/v2', tool, cases, sourceSha256: hash(valid) });
  const file = await open(join(output, 'cohort.json'), 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  const learned = join(output, 'learned');
  const baseline = join(output, 'observation-only');
  await workspace(learned, valid);
  return withActionLedger(join(output, 'training.jsonl'), seal(bytes), async append => {
    const trace = await usingRuntime(learned, runtime => issueForecast(runtime, trainingEvent, rolesFor(tool), priorRule,
      () => trainingPrediction, bindWorkspaceProgram), composedProfile);
    const prediction = await append({ kind: 'FORECASTS_ISSUED', trace });
    const intent = action(trace, tool, hash(valid), prediction);
    const startSha256 = await append(intent);
    const checkResult = await runSelected(learned, intent, tool);
    const receipt = await usingRuntime(learned, runtime => stageObservation(runtime, trace, checkResult.result, checkResult.status), composedProfile);
    const observed = { kind: 'ACTION_OBSERVED', startSha256, ...receipt };
    statusForTraining(observed);
    const observedSha256 = await append(observed);
    await mkdir(baseline, { mode: 0o700 });
    await copyJournal(join(learned, 'state'), join(baseline, 'state'));
    const revision = await trainRevision(learned, join(output, 'training-control'), trace, observed, observedSha256);
    await append({ kind: 'REVISION_ADMITTED', observedSha256, revision });
    return { status: 'LOCAL_TOOL_REVISION_COMMITTED', modelCalls: 0, trainingOutcome: checkResult.status, revision };
  });
}

async function readTraining(output) {
  const bytes = await readFile(join(output, 'cohort.json'));
  const { tool, cases: pinnedCases, sourceSha256, contract } = decode(bytes);
  const nested = contract === 'hswm-workspace-tool-learning/v2';
  const profile = nested ? composedProfile : undefined;
  check((nested || contract === 'hswm-workspace-tool-learning/v1') && same(pinnedCases, cases) && sourceSha256 === hash(valid),
    'Held-out fixture differs from the pre-training cohort');
  const records = readActionLedger(await readFile(join(output, 'training.jsonl')), seal(bytes), 5);
  const [, issued, started, finished, admitted] = records;
  const { trace } = issued.event;
  const observed = finished.event;
  check(issued.event.kind === 'FORECASTS_ISSUED' && same(started.event, action(trace, tool, sourceSha256, issued.sha256)) &&
    observed.kind === 'ACTION_OBSERVED' && observed.startSha256 === started.sha256 &&
    admitted.event.kind === 'REVISION_ADMITTED' && admitted.event.observedSha256 === finished.sha256 &&
    admitted.event.revision.disposition === 'COMMITTED' && admitted.event.revision.duplicate === 'FRAME_STALE',
  'Training audit lost the causal sequence');
  await readWorkspaceRuntime(join(output, 'observation-only'), runtime => readObservedForecast(runtime, trace, observed, {
    event: trainingEvent, roles: rolesFor(tool), rule: priorRule, prediction: trainingPrediction, toolAvailable: false
  }), profile);
  const { outcomeContent } = observed.outcome;
  const trainingObservation = { code: observed.code, status: statusForTraining(observed), outcomeSha256: outcomeContent.sha256 };
  return { tool, nested, profile, initialSeal: seal(bytes), trainingObservation,
    learned: admitted.event.revision.relation, program: admitted.event.revision.program };
}

const latestFrame = (directory, event, profile) =>
  readWorkspaceRuntime(directory, runtime => readLlmSemanticFrame(runtime, relationUid, event), profile);

async function heldoutSelection(stored, event, original, data) {
  const http = { postJson: request => Effect.sync(() => {
    const { frame } = JSON.parse(decode(request.body).messages[0].content);
    if (data.nested) {
      const episode = JSON.parse(frame.event);
      check(episode.contract === 'hswm-composed-episode-event/v1' && episode.inputEvent === event,
        'Native composition lost the matched held-out input');
      if (frame.relation.key.atomUid === contractUid) {
        check(episode.stepEvent === stepEvent('contract') && frame.relation.semantic.semanticText === contractText,
          'The companion relation lost the declared syntax contract');
        return response({ prediction: 'SYNTAX_CHECK', uncertainty: 'Scripted action contract.' });
      }
      check(episode.stepEvent === stepEvent('tool'), 'Native program delivered the wrong tool role');
    } else check(frame.event === event, 'Held-out request lost its matched context');
    check(same(frame.relation.key, original.relation.key), 'Held-out request lost its admitted revision');
    const semantic = frame.relation.semantic.semanticText;
    check(semantic === priorRule.semanticText || semantic === nextText, 'Unexpected tool-selection rule');
    return response({ prediction: semantic === nextText ? 'VERIFIED' : 'OPTIONAL', uncertainty: 'Scripted tool choice.' });
  }) };
  if (!data.nested) {
    const trace = await usingRuntime(stored, runtime => executeLlmSemanticRelation(runtime, relationUid, event, cell, http));
    return { trace };
  }
  const run = await usingRuntime(stored, () => runWorkspaceProgram(event, http), data.profile);
  const [contract, tool] = run.traces;
  check(run.traces.length === 2 && same(contract.path, ['workspace', 'contract', 'contract']) &&
    same(tool.path, ['workspace', 'tool', 'tool']) && contract.ancestry.length === 3 && tool.ancestry.length === 3 &&
    contract.trace.prediction === 'SYNTAX_CHECK' && same(tool.target, original.relation.key) &&
    run.root.key.revisionId === original.relation.key.revisionId &&
    (run.root.key.revisionId === 0 || same(run.root.key, data.program)), 'The composed program lost its action or tool lineage');
  return { trace: tool.trace, program: run.root.key, path: tool.path, ancestry: tool.ancestry,
    companion: { trace: contract.trace, path: contract.path, ancestry: contract.ancestry } };
}

async function evaluate(output) {
  const data = await readTraining(output);
  const evaluation = join(output, 'evaluation');
  await mkdir(evaluation, { mode: 0o700 });
  const rows = [];
  await withActionLedger(join(evaluation, 'trajectory.jsonl'), data.initialSeal, async append => {
    for (const arm of ['observation-only', 'learned']) {
      const stored = join(output, arm);
      const original = await latestFrame(stored, trainingEvent, data.profile);
      const isLearned = arm === 'learned';
      check(original.relation.key.revisionId === Number(isLearned) &&
        (!isLearned || same(original.relation.key, data.learned) &&
          original.relation.semantic.outcome.sha256 === data.trainingObservation.outcomeSha256),
      'Evaluation did not reopen the expected relation and outcome binding');
      const armPath = join(evaluation, arm);
      await mkdir(armPath, { mode: 0o700 });
      for (const { id, bytes, expected } of heldout) {
        const sourceSha256 = hash(bytes);
        const event = JSON.stringify({ phase: 'heldout', id, sourceSha256, trainingObservation: data.trainingObservation });
        const directory = join(armPath, id);
        await workspace(directory, bytes);
        const selection = await heldoutSelection(stored, event, original, data);
        const { trace } = selection;
        const predictionSha256 = await append({ kind: 'FORECASTS_ISSUED', arm, id, ...selection });
        const intent = action(trace, data.tool, sourceSha256, predictionSha256);
        const startSha256 = await append(intent);
        const observed = await runSelected(directory, intent, data.tool);
        const receipt = await usingRuntime(stored,
          runtime => stageObservation(runtime, trace, observed.result, observed.status), data.profile);
        await append({ kind: 'ACTION_OBSERVED', startSha256, ...receipt });
        rows.push({ arm, id, sourceSha256, expected, observed: observed.status, code: observed.result.code, selected: trace.prediction,
          revision: trace.relationKey.revisionId, programRevision: selection.program?.revisionId ?? null,
          traceSha256: trace.traceSha256, outcomeSha256: receipt.outcome.outcomeContent.sha256 });
      }
      check(same(original, await latestFrame(stored, trainingEvent, data.profile)), 'Held-out evaluation changed the admitted frame');
    }
  });
  const completed = Object.fromEntries(['observation-only', 'learned'].map(arm =>
    [arm, rows.filter(row => row.arm === arm && row.observed === row.expected).length]));
  return { status: 'LOCAL_TOOL_REVISION_COMPARED', modelCalls: 0, trainingObservation: data.trainingObservation, completed, rows };
}

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  const commands = { '--train': training, '--evaluate': evaluate };
  if (!Object.hasOwn(commands, flag) || !directory || extra.length) {
    process.stdout.write('Usage: node _research/cross_layer_map_v1/workspace-forecast-learning.mjs --train NEW_PRIVATE_DIRECTORY | --evaluate EXISTING_DIRECTORY\n');
    process.exitCode = flag === '--help' && directory === undefined ? 0 : 2;
  } else {
    try {
      process.stdout.write(`${JSON.stringify(await commands[flag](resolve(directory)))}\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

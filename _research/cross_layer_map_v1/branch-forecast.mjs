#!/usr/bin/env node
/**
 * Run after building the existing Effect runtime:
 *   node _research/cross_layer_map_v1/branch-forecast.mjs --output NEW_PRIVATE_DIRECTORY
 *
 * Two isolated, one-tick forks use the learned relation from the same fixture
 * state. The scripted transport exercises the execution and readback contracts.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Effect, Either, Layer } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import { makeToyInputPacket, transitionToyState } from '../../src/hswm/effect-runtime/dist/cross-layer-map-domain.js';
import {
  createCrossLayerMapSchema, executeCrossLayerMapRelation, prepareCrossLayerMapBindingSuccessor,
  readCrossLayerMapFrame, stageCrossLayerMapInput
} from '../../src/hswm/effect-runtime/dist/cross-layer-map-runtime.js';
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer, makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js';
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js';
import {
  canonicalAtomV2KeyId, HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import { stageLlmSemanticOutcome } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import {
  GraphLoopEngineeringController, makeGraphLoopControlJournalFileLayer, makeGraphLoopEngineeringControllerLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-graph-loop-engineering.js';
import { runCrossLayerMapRehearsal } from './run.mjs';
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js';
import { actionIntent, auditTrajectory, withTrajectory } from './forecast-trajectory.mjs';

const actions = ['pulse', 'wait'];
const authorizationRef = 'authorization:cross-layer-map:local-rehearsal';
const scope = 'scope:cross-layer-map:local-rehearsal';
const decidedAt = '2026-09-27T00:00:00.000Z';
const cell = { base_url: 'https://fixture.invalid/v1', model: 'cross-layer-branch-fixture', max_tokens: 256 };
const copy = promisify(execFile);
const encode = value => Buffer.from(JSON.stringify(value));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw new Error(message); };
const right = value => {
  if (Either.isLeft(value)) throw new Error(JSON.stringify(value.left));
  return value.right;
};

const save = async (directory, name, value) => {
  const bytes = encode(value);
  const file = await open(join(directory, name), 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally { await file.close(); }
  const parent = await open(directory, 'r');
  try { await parent.sync(); } finally { await parent.close(); }
  return sha(bytes);
};

const branchLayer = (directory, schema, grant) => {
  const runtime = makeCanonicalAtomV2DurableRuntimeFileLayer(join(directory, 'state'), 'journal:cross-layer-map:rehearsal', schema, [grant]);
  const journal = makeGraphLoopControlJournalFileLayer(join(directory, 'control'));
  const controller = makeGraphLoopEngineeringControllerLayer.pipe(Layer.provide([runtime, journal]));
  return Layer.mergeAll(runtime, controller);
};

const bindAction = (runtime, controller, parent, packet, action) => Effect.gen(function* () {
  const { key, owner } = parent.relation;
  const newKey = role => ({ ...key, atomUid: `branch:${action}:${role}`, revisionId: 0 });
  const keys = {
    subject: newKey('subject'), evidence: newKey('evidence'), context: parent.roles.find(role => role.role === 'context').key
  };
  const staged = yield* stageCrossLayerMapInput(runtime, packet, keys, owner);
  const state = yield* runtime.snapshot;
  const writes = [staged.participants.subject, staged.participants.evidence];
  const content = writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: right(describeCanonicalAtomV2Envelope(atom)) }));
  yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION,
    transitionId: `map:forecast-input:${action}`, expectedStateRevision: state.canonical.revision,
    schemaVersion: key.schemaVersion, actorClaim: 'fixture:cross-layer-map', authorizationRef, scope, decidedAt,
    traceRef: null, readSet: [], writes, provenanceSha256: sha(encode(writes))
  }, content));

  const proposal = yield* prepareCrossLayerMapBindingSuccessor(runtime, { relationUid: key.atomUid, ...keys, authorizationRef, scope, decidedAt });
  const runId = `map:forecast-bind:${action}`;
  const command = yield* runtime.stageContent('application/json', encode({ action, window: packet.subject.requested.window }));
  const verification = staged.participants.evidence.content;
  yield* controller.trigger({ runId, triggerId: `${runId}:trigger`, actorId: owner, verifierId: 'fixture:structural-check', maximumAttempts: 1, maximumActions: 1 });
  yield* controller.sealAction(runId, command);
  yield* controller.recordVerification(runId, 'ACCEPT', verification);
  const result = yield* controller.submitDelta({ runId, transactionId: `${runId}:commit`, affectedKeys: proposal.affectedKeys, candidate: proposal.candidate,
    evidence: { sealedTrajectory: command, outcome: verification, credit: verification, authorization: verification, invariant: verification,
      authorizationStatus: 'REFERENCE_AUTHORIZATION_NOT_CANONICAL_PERMIT', conflictPolicy: 'SERIALIZABLE_COMPARE_AND_SWAP' } });
  check(result.disposition === 'COMMITTED', 'forecast input binding did not commit');
  return proposal.nextRelation;
});

const forecast = (layer, expectedParent, packet, action) => Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  const controller = yield* GraphLoopEngineeringController;
  const relationUid = expectedParent.relation.key.atomUid;
  const parent = (yield* readCrossLayerMapFrame(runtime, relationUid, expectedParent.event)).frame;
  check(parent.frameSha256 === expectedParent.frameSha256, 'forecast branch does not share the same reopened parent');
  const expectedKey = yield* bindAction(runtime, controller, parent, packet, action);
  const http = { postJson: request => Effect.sync(() => {
    const wire = JSON.parse(new TextDecoder().decode(request.body));
    const { frame } = JSON.parse(wire.messages[0].content);
    const { subject } = JSON.parse(frame.roles.find(role => role.role === 'subject').contentUtf8);
    check(canonicalAtomV2KeyId(frame.relation.key) === canonicalAtomV2KeyId(expectedKey), 'forecast wire did not read the admitted branch revision');
    check(frame.relation.semantic.semanticText === expectedParent.relation.semantic.semanticText, 'forecast wire lost the learned relation');
    check(subject.requested.action === action, 'forecast wire saw the other action');
    const { h, r } = subject.observation;
    const prediction = String(Number(subject.requested.action === 'pulse' && h === 0 && r === 0));
    return encode({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: 'scripted forecast' }) } }] });
  }) };
  return yield* executeCrossLayerMapRelation(runtime, relationUid, `event:forecast:${action}`, cell, http);
}).pipe(Effect.provide(layer)));

async function run(output) {
  await mkdir(output, { mode: 0o700 });
  const base = join(output, 'base');
  const result = await runCrossLayerMapRehearsal(base);
  const { frame: parent, packet: previous } = result.frames.rebound;
  const schema = right(canonicalAtomV2SchemaContentBytes(createCrossLayerMapSchema(parent.relation.key.schemaVersion, parent.relation.owner)));
  const grant = { authorizationRef, scopes: [scope], schemaVersion: parent.relation.key.schemaVersion, schemaContentSha256: sha(schema) };
  const lastAction = previous.subject.requested.action;
  const immediatelyAfter = transitionToyState(previous.subject.observation, lastAction);
  const observation = transitionToyState(immediatelyAfter, 'wait');
  const asOf = previous.subject.requested.window.end + 1;
  const commonHistory = [
    { action: lastAction, observedAt: asOf - 1, observation: immediatelyAfter },
    { action: 'wait', observedAt: asOf, observation }
  ];
  const layers = new Map();
  const forecasts = [];
  for (const action of actions) {
    const branch = join(output, action);
    await mkdir(branch, { mode: 0o700 });
    await copy('cp', ['-a', '--', join(base, 'state'), join(branch, 'state')], { timeout: 5000 });
    const layer = branchLayer(branch, schema, grant);
    layers.set(action, layer);
    const packet = right(makeToyInputPacket(previous.context, observation, asOf, action));
    const trace = await forecast(layer, parent, packet, action);
    forecasts.push({ action, packet, trace });
  }
  const sealed = await save(output, 'forecasts.json', { parentFrameSha256: parent.frameSha256, parentOwner: parent.relation.owner,
    parentRelation: parent.relation.key, commonHistory, forecasts });
  const stored = await readFile(join(output, 'forecasts.json'));
  check(sha(stored) === sealed, 'stored forecasts differ from the pre-outcome receipt');
  const rows = [];
  const trajectoryPath = join(output, 'trajectory.jsonl');
  await withTrajectory(trajectoryPath, sealed, async append => {
    for (const forecast of JSON.parse(stored).forecasts) {
      const { action, packet, trace } = forecast;
      const observed = await Effect.runPromise(Effect.gen(function* () {
        const runtime = yield* CanonicalAtomV2DurableRuntime;
        const persisted = yield* runtime.readContent(trace.traceContent);
        check(sha(persisted) === trace.traceSha256, 'forecast trace failed durable readback');
        const current = yield* readCrossLayerMapFrame(runtime, trace.relationKey.atomUid, trace.event);
        check(current.frame.frameSha256 === trace.frameSha256, 'forecast frame changed before action observation');
        const startSha256 = yield* Effect.promise(() => append(actionIntent(forecast)));
        const nextState = transitionToyState(packet.subject.observation, action);
        const outcome = yield* stageLlmSemanticOutcome(runtime, trace, String(nextState.r), 'fixture:finite-toy-rh/v1');
        return { kind: 'ACTION_OBSERVED', action, startSha256, observedAtTick: packet.subject.requested.window.end,
          observation: nextState, nativeOutcome: outcome };
      }).pipe(Effect.provide(layers.get(action))));
      await append(observed);
      const outcome = observed.nativeOutcome;
      rows.push({ action, observation: observed.observation, prediction: trace.prediction, relationKey: trace.relationKey,
        frameSha256: trace.frameSha256, traceSha256: outcome.traceSha256, outcomeStatus: outcome.status,
        outcomeSha256: outcome.outcomeContent.sha256, correct: trace.prediction === outcome.observed });
    }
  });
  const trajectory = auditTrajectory(stored, await readFile(trajectoryPath));
  check(rows.every(row => row.correct) && new Set(rows.map(row => row.prediction)).size === actions.length,
    'scripted control did not distinguish the two actions');
  check(new Set(rows.map(row => row.frameSha256)).size === actions.length, 'action frames are ambiguous');
  const report = {
    status: 'SCRIPTED_ACTION_BRANCHES_VERIFIED', horizon: 1, asOf, observation, forecastSha256: sealed,
    trajectorySha256: trajectory.trajectorySha256, predictorBrier: trajectory.predictorBrier, noChangeBrier: trajectory.noChangeBrier,
    parentRelation: parent.relation.key, parentFrameSha256: parent.frameSha256,
    implementationSha256: sha(await readFile(new URL(import.meta.url))), modelCalls: 0, rows
  };
  await save(output, 'report.json', report);
  return report;
}

async function audit(output) {
  const forecasts = await readFile(join(output, 'forecasts.json'));
  const plan = JSON.parse(forecasts);
  const report = JSON.parse(await readFile(join(output, 'report.json')));
  const trajectory = auditTrajectory(forecasts, await readFile(join(output, 'trajectory.jsonl')));
  check(trajectory.forecastSha256 === report.forecastSha256 && trajectory.trajectorySha256 === report.trajectorySha256 &&
    trajectory.predictorBrier === report.predictorBrier && trajectory.noChangeBrier === report.noChangeBrier &&
    JSON.stringify(plan.forecasts.map(forecast => forecast.action)) === JSON.stringify(actions), 'Reported trajectory differs from its sealed evidence');
  const schemaVersion = plan.parentRelation.schemaVersion;
  const schema = right(canonicalAtomV2SchemaContentBytes(createCrossLayerMapSchema(schemaVersion, plan.parentOwner)));
  const grant = { authorizationRef, scopes: [scope], schemaVersion, schemaContentSha256: sha(schema) };
  for (const { forecast, observed } of trajectory.audited) {
    const layer = makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer(
      join(output, forecast.action, 'state'), 'journal:cross-layer-map:rehearsal', schema, [grant]);
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime;
      const trace = yield* runtime.readContent(forecast.trace.traceContent);
      const outcome = yield* runtime.readContent(observed.nativeOutcome.outcomeContent);
      const nativeTrace = JSON.parse(new TextDecoder().decode(trace));
      const decoded = JSON.parse(new TextDecoder().decode(outcome));
      check(sha(trace) === forecast.trace.traceSha256 && sha(outcome) === observed.nativeOutcome.outcomeContent.sha256 &&
        nativeTrace.event === forecast.trace.event && nativeTrace.frameSha256 === forecast.trace.frameSha256 &&
        canonicalAtomV2KeyId(nativeTrace.relationKey) === canonicalAtomV2KeyId(forecast.trace.relationKey) &&
        nativeTrace.prediction === forecast.trace.prediction && nativeTrace.predictionSha256 === forecast.trace.predictionSha256 &&
        decoded.traceSha256 === observed.nativeOutcome.traceSha256 && decoded.predictionSha256 === observed.nativeOutcome.predictionSha256 &&
        decoded.observed === observed.nativeOutcome.observed && decoded.source === observed.nativeOutcome.source && decoded.status === observed.nativeOutcome.status,
      'Stored native forecast or outcome differs from the action evidence');
      const request = yield* runtime.readContent(nativeTrace.request);
      const frame = JSON.parse(new TextDecoder().decode(request)).frame;
      const subject = JSON.parse(frame.roles.find(role => role.role === 'subject').contentUtf8).subject;
      const expected = forecast.packet.subject;
      check(sha(request) === nativeTrace.request.sha256 && frame.frameSha256 === forecast.trace.frameSha256 &&
        subject.asOf === expected.asOf && subject.observation.r === expected.observation.r && subject.observation.h === expected.observation.h &&
        subject.requested.action === forecast.action && subject.requested.horizon === expected.requested.horizon &&
        subject.requested.window.start === expected.requested.window.start && subject.requested.window.end === expected.requested.window.end,
      'Native request differs from the sealed action, source or horizon');
    }).pipe(Effect.provide(layer), Effect.provide(NodePosixServicesLive)));
  }
  return { status: 'VERIFIED_ACTION_TRAJECTORY', branches: trajectory.audited.length,
    forecastSha256: trajectory.forecastSha256, trajectorySha256: trajectory.trajectorySha256,
    predictorBrier: trajectory.predictorBrier, noChangeBrier: trajectory.noChangeBrier, modelCalls: 0 };
}

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  if (!['--output', '--audit'].includes(flag) || !directory || extra.length !== 0) {
    process.stderr.write('Usage: node _research/cross_layer_map_v1/branch-forecast.mjs --output NEW_PRIVATE_DIRECTORY | --audit EXISTING_DIRECTORY\n');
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

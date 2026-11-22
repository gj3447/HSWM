#!/usr/bin/env node
/** A scripted one-step forecast followed by a real, private Node syntax check. */
import { execFile } from 'node:child_process';
import { lstat, mkdir, open, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import {
  createCrossLayerMapSchema, CROSS_LAYER_MAP_ROLE_REFERENCE_TYPE
} from '../../src/hswm/effect-runtime/dist/cross-layer-map-runtime.js';
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js';
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js';
import {
  HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import {
  executeLlmSemanticRelation, HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, readLlmSemanticFrame, stageLlmSemanticOutcome
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js';
import { hash, readActionChain, readJournal, withTrajectory } from './forecast-trajectory.mjs';

const actions = ['keep', 'replace-invalid', 'withhold-tool'];
const statuses = ['PASSED', 'FAILED', 'UNAVAILABLE'];
export const candidate = 'candidate.mjs';
export const valid = 'export const value = 1;\n';
export const invalid = 'export const value = ;\n';
const timeout = 5000;
const maxBuffer = 64 * 1024;
export const owner = 'owner:workspace-forecast:fixture';
const schemaVersion = 'hswm:workspace-forecast:fixture:v1';
export const authorizationRef = 'authorization:workspace-forecast:local-fixture';
export const scope = 'scope:workspace-forecast:local-fixture';
const journalId = 'journal:workspace-forecast:fixture';
export const relationUid = 'relation:workspace-forecast:syntax-check';
export const source = 'fixture:node-syntax-check/v1';
const outcomeStatus = 'CALLER_DECLARED_NOT_INDEPENDENTLY_VERIFIED';
export const cell = Object.freeze({ base_url: 'https://fixture.invalid/v1', model: 'workspace-scripted-fixture', max_tokens: 256 });
const runChild = promisify(execFile);
const encode = value => Buffer.from(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);
const check = (ok, detail) => { if (!ok) throw new Error(detail); };
const right = value => {
  if (Either.isLeft(value)) throw new Error(JSON.stringify(value.left));
  return value.right;
};

export function workspaceProfile(definition) {
  const schema = right(canonicalAtomV2SchemaContentBytes(definition));
  const grants = [{ authorizationRef, scopes: [scope], schemaVersion: definition.schemaVersion, schemaContentSha256: hash(schema) }];
  return { schema, grants };
}
const plain = workspaceProfile(createCrossLayerMapSchema(schemaVersion, owner));
export const workspaceLayer = (directory, { schema, grants } = plain) =>
  makeCanonicalAtomV2DurableRuntimeFileLayer(join(directory, 'state'), journalId, schema, grants);
export const usingLayer = (layer, use) => Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  return yield* use(runtime);
}).pipe(Effect.provide(layer), Effect.provide(NodePosixServicesLive)));
export const usingRuntime = (directory, use, profile) => usingLayer(workspaceLayer(directory, profile), use);
export const readWorkspaceRuntime = (directory, use, { schema, grants } = plain) =>
  readJournal(join(directory, 'state'), journalId, schema, grants, use);

export async function getTool() {
  const path = await realpath(process.execPath);
  const { dev, ino, size, mtimeMs } = await stat(path);
  return { path, version: process.version, dev, ino, size, mtimeMs };
}

const resultingSource = action => action === 'replace-invalid' ? invalid : valid;
const subjects = action => ({ action, window: { start: 0, end: 1 }, candidate });
const plannedCommand = (action, tool) => ({
  tool: action === 'withhold-tool' ? './absent-node' : tool.path,
  args: ['--check', candidate]
});
const rolesFor = (action, tool) => ({
  subject: { ...subjects(action), plannedSource: resultingSource(action), command: plannedCommand(action, tool) },
  context: { tool, timeout, maxBuffer, statuses, distribution: 'point-mass' },
  evidence: { source: valid, sha256: hash(valid) },
  exception: { scope: 'Fixed private fixture; no model I/O or repository execution.' }
});
const semantic = {
  semanticText: 'Predict the bounded Node syntax check after the requested action. Keeping the valid source should pass, replacing it with the fixed invalid source should fail, and selecting the absent tool should make the check unavailable.',
  disposition: 'predict execution status', uncertainty: 'One fixed fixture and one tool invocation.',
  exceptionRefs: ['participant:exception'], trace: null, outcome: null
};
const atom = (schemaVersion, atomUid, kind, content, references = []) => ({
  _tag: 'CanonicalAtomV2', contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
  key: { schemaVersion, lineageId: 'lineage:workspace-forecast:fixture', atomUid, revisionId: 0 },
  kind, responsibilityOwner: owner, content, references, lifecycle: 'ADMITTED',
  provenance: { mode: 'BOOTSTRAP', evidenceSha256: content.sha256, sourceRef: null }
});

export const seedWorkspaceForecast = (runtime, roles, rule) => Effect.gen(function* () {
  const { schemaVersion } = runtime.schema;
  const participants = yield* Effect.forEach(Object.entries(roles), ([role, body]) => Effect.gen(function* () {
    const content = yield* runtime.stageContent('application/json', encode(body));
    return [role, atom(schemaVersion, `participant:${role}`, 'semantic_participant', content)];
  }));
  const references = participants.map(([role, participant]) => ({ referenceType: CROSS_LAYER_MAP_ROLE_REFERENCE_TYPE, role, target: participant.key }));
  const content = yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encode(rule));
  const writes = [...participants.map(([, participant]) => participant), atom(schemaVersion, relationUid, 'semantic_relation', content, references)];
  return yield* commitWorkspaceAtoms(runtime, 'workspace:seed', 0, writes);
});

export const workspaceCommand = (runtime, transitionId, expectedStateRevision, writes, readSet = []) => {
  const bindings = writes.map(value => ({ key: value.key, payload: value.content, envelope: right(describeCanonicalAtomV2Envelope(value)) }));
  return makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION,
    transitionId, expectedStateRevision, schemaVersion: runtime.schema.schemaVersion, actorClaim: 'fixture:workspace-forecast',
    authorizationRef, scope, decidedAt: new Date().toISOString(), traceRef: null, readSet, writes,
    provenanceSha256: hash(encode(writes))
  }, bindings);
};
export const commitWorkspaceAtoms = (runtime, transitionId, expectedStateRevision, writes, readSet) =>
  runtime.submit(workspaceCommand(runtime, transitionId, expectedStateRevision, writes, readSet));

const frameRoles = frame => Object.fromEntries(frame.roles.map(role => [role.role, JSON.parse(role.contentUtf8)]));
const eventFor = action => `event:workspace-forecast:${action}`;
const scriptedPrediction = action => {
  const prediction = statuses[actions.indexOf(action)];
  check(prediction !== undefined, 'Unknown action in forecast frame');
  return { prediction, uncertainty: 'Scripted point mass for the declared fixture and tool.' };
};

export const issueForecast = (runtime, event, expected, rule, predict, prepare) => Effect.gen(function* () {
  yield* seedWorkspaceForecast(runtime, expected, rule);
  if (prepare) yield* prepare(runtime);
  const http = { postJson: request => Effect.sync(() => {
    const wire = decode(request.body);
    const { frame } = JSON.parse(wire.messages[0].content);
    const roles = frameRoles(frame);
    check(same(roles, expected) && frame.priorEvidence === null && same(frame.relation.semantic, rule),
      'Forecast request did not contain the sealed inputs for this fixture');
    const content = JSON.stringify(predict(roles));
    return encode({ choices: [{ message: { content } }] });
  }) };
  return yield* executeLlmSemanticRelation(runtime, relationUid, event, cell, http);
});

async function makeForecast(directory, action, tool) {
  await mkdir(directory, { mode: 0o700 });
  await writeFile(join(directory, candidate), valid, { flag: 'wx', mode: 0o600 });
  const trace = await usingRuntime(directory, runtime =>
    issueForecast(runtime, eventFor(action), rolesFor(action, tool), semantic, roles => scriptedPrediction(roles.subject.action)));
  return { action, trace };
}

export const readSource = async directory => {
  const path = join(directory, candidate);
  check((await lstat(path)).isFile(), 'Candidate must be a regular file in its branch');
  return readFile(path);
};

const startEvent = ({ action, trace }, tool) => ({
  kind: 'ACTION_STARTED', action, traceSha256: trace.traceSha256, frameSha256: trace.frameSha256,
  inputSha256: hash(valid), command: plannedCommand(action, tool), window: subjects(action).window
});

export const capture = async (command, directory) => {
  try {
    const streams = await runChild(command.tool, command.args, { cwd: directory, env: {}, timeout, maxBuffer, encoding: 'buffer' });
    return { code: 0, ...streams };
  } catch (error) {
    const expectedMissing = ['./absent-node', './verified-node'].includes(command.tool) && error.code === 'ENOENT';
    if (!error.killed && error.signal == null && (error.code === 1 || expectedMissing)) {
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
    throw new Error(`Syntax check produced no usable observation (${error.code ?? error.signal ?? error.name})`, { cause: error });
  }
};

export const statusFor = ({ code, stdout, stderr }) => {
  check(stdout.byteLength === 0, 'Unexpected syntax-check stdout');
  if (code === 1 && Buffer.from(stderr).includes('SyntaxError:')) return 'FAILED';
  if (code === 0 && stderr.byteLength === 0) return 'PASSED';
  if (code === 'ENOENT' && stderr.byteLength === 0) return 'UNAVAILABLE';
  throw new Error('Unexpected syntax-check status or diagnostic');
};

export const blockAbsentTool = async directory => {
  try {
    await lstat(join(directory, 'absent-node'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Tool-unavailable branch contains the withheld executable');
};

async function observe(directory, tool, forecast, append) {
  const { action, trace } = forecast;
  check(same(await getTool(), tool), 'Node executable changed after forecasts were sealed');
  check(hash(await readSource(directory)) === hash(valid), 'Action start differs from the pre-forecast source');
  await blockAbsentTool(directory);
  const started = startEvent(forecast, tool);
  const startSha256 = await append(started);
  if (action === 'replace-invalid') await writeFile(join(directory, candidate), invalid);
  const expectedSha256 = hash(resultingSource(action));
  check(hash(await readSource(directory)) === expectedSha256, 'Syntax check input differs from the requested action');
  const result = await capture(started.command, directory);
  await blockAbsentTool(directory);
  const candidateSha256 = hash(await readSource(directory));
  check(candidateSha256 === expectedSha256, 'Syntax check changed the requested source');
  const status = statusFor(result);
  const receipt = await usingRuntime(directory, runtime => stageObservation(runtime, trace, result, status));
  const observed = { kind: 'ACTION_OBSERVED', action, startSha256, observedAtStep: 1, candidateSha256, ...receipt };
  await append(observed);
}

export const stageObservation = (runtime, trace, result, status) => Effect.gen(function* () {
  const frame = yield* readLlmSemanticFrame(runtime, relationUid, trace.event);
  const traceBytes = yield* runtime.readContent(trace.traceContent);
  check(hash(traceBytes) === trace.traceSha256 && frame.frameSha256 === trace.frameSha256, 'Observed action lost its native forecast');
  const stdout = yield* runtime.stageContent('application/octet-stream', result.stdout);
  const stderr = yield* runtime.stageContent('application/octet-stream', result.stderr);
  const outcome = yield* stageLlmSemanticOutcome(runtime, trace, status, source);
  return { code: result.code, stdout, stderr, outcome };
});

const readBytes = (runtime, descriptor) => Effect.gen(function* () {
  const bytes = yield* runtime.readContent(descriptor);
  check(bytes.byteLength === descriptor.byteLength && hash(bytes) === descriptor.sha256, 'Native content differs from its descriptor');
  return bytes;
});

export const readNativeForecast = (runtime, trace) => Effect.gen(function* () {
  const nativeTrace = decode(yield* readBytes(runtime, trace.traceContent));
  const { contract, request, response, ...receipt } = nativeTrace;
  const { traceSha256, traceContent, ...sealedTrace } = trace;
  check(contract === 'hswm-llm-semantic-trace/v1' && traceSha256 === traceContent.sha256 &&
    same(receipt, sealedTrace) && trace.predictionSha256 === hash(trace.prediction),
  'Native forecast differs from the sealed trace');
  const nativeRequest = decode(yield* readBytes(runtime, request));
  const nativeResponse = decode(yield* readBytes(runtime, response));
  const frame = yield* readLlmSemanticFrame(runtime, trace.relationKey.atomUid, trace.event);
  check(nativeRequest.contract === 'hswm-llm-semantic-predict/v1' && nativeRequest.executionId === trace.executionId &&
    same(nativeRequest.frame, frame) && frame.frameSha256 === trace.frameSha256 && same(frame.relation.key, trace.relationKey) &&
    nativeResponse.prediction === trace.prediction && nativeResponse.uncertainty === trace.uncertainty,
  'Native request or response differs from the branch forecast');
  return { frame, response: nativeResponse };
});

export const readNativeObservation = (runtime, trace, observed, toolAvailable) => Effect.gen(function* () {
  const stdout = yield* readBytes(runtime, observed.stdout);
  const stderr = yield* readBytes(runtime, observed.stderr);
  const status = statusFor({ code: observed.code, stdout, stderr });
  const { outcomeContent, ...record } = observed.outcome;
  const expected = { traceSha256: trace.traceSha256, predictionSha256: trace.predictionSha256, observed: status, source, status: outcomeStatus };
  check((status === 'UNAVAILABLE') === !toolAvailable && same(record, expected),
    'Raw process observation does not match its native outcome');
  const nativeOutcome = decode(yield* readBytes(runtime, outcomeContent));
  check(same(nativeOutcome, { contract: 'hswm-llm-semantic-outcome/v1', ...expected }), 'Stored native outcome differs from the observed branch');
  return status;
});

export const readObservedForecast = (runtime, trace, observed, { event, roles, rule, prediction, toolAvailable }) => Effect.gen(function* () {
  const native = yield* readNativeForecast(runtime, trace);
  const { frame } = native;
  check(trace.event === event && frame.priorEvidence === null && same(frame.relation.semantic, rule) &&
    same(frameRoles(frame), roles) && same(native.response, prediction), 'Stored forecast differs from its declared fixture');
  return yield* readNativeObservation(runtime, trace, observed, toolAvailable);
});

async function audit(output) {
  const forecastsBytes = await readFile(join(output, 'forecasts.json'));
  const trajectoryBytes = await readFile(join(output, 'trajectory.jsonl'));
  const { sealed: { tool, forecasts }, lines } = readActionChain(forecastsBytes, trajectoryBytes);
  check(same(forecasts.map(({ action }) => action), actions) && isAbsolute(tool.path) && typeof tool.version === 'string',
    'Sealed action set or tool is invalid');
  const rows = [];
  for (const [index, forecast] of forecasts.entries()) {
    const { action, trace } = forecast;
    const directory = join(output, action);
    const started = lines[1 + 2 * index];
    const observed = lines[2 + 2 * index].event;
    check(same(started.event, startEvent(forecast, tool)) && observed.kind === 'ACTION_OBSERVED' && observed.action === action &&
      observed.startSha256 === started.sha256 && observed.observedAtStep === 1, 'Action observation does not follow its own forecast and start');
    check(observed.candidateSha256 === hash(resultingSource(action)) && hash(await readSource(directory)) === observed.candidateSha256,
      'Branch source differs from its observed bytes');
    await blockAbsentTool(directory);
    const status = await readWorkspaceRuntime(directory, runtime => readObservedForecast(runtime, trace, observed, {
      event: eventFor(action), roles: rolesFor(action, tool), rule: semantic,
      prediction: scriptedPrediction(action), toolAvailable: action !== 'withhold-tool'
    }));
    rows.push({ action, prediction: trace.prediction, status, code: observed.code });
  }
  const brier = predict => rows.reduce((loss, row) => loss + (predict(row) === row.status ? 0 : 2), 0) / rows.length;
  return { status: 'LOCAL_WORKSPACE_TRAJECTORY_VERIFIED', horizon: 1, modelCalls: 0, forecastSha256: hash(forecastsBytes),
    trajectorySha256: hash(trajectoryBytes), scriptedBrier: brier(row => row.prediction), alwaysPassBrier: brier(() => 'PASSED'), rows };
}

async function run(output) {
  await mkdir(output, { mode: 0o700 });
  const tool = await getTool();
  const forecasts = [];
  for (const action of actions) forecasts.push(await makeForecast(join(output, action), action, tool));
  const bytes = encode({ tool, forecasts });
  const file = await open(join(output, 'forecasts.json'), 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
  await withTrajectory(join(output, 'trajectory.jsonl'), hash(bytes), async append => {
    for (const forecast of forecasts) await observe(join(output, forecast.action), tool, forecast, append);
  });
  return audit(output);
}

if (import.meta.main) {
  const [, , flag, directory, ...extra] = process.argv;
  if (!['--output', '--audit'].includes(flag) || !directory || extra.length) {
    process.stdout.write('Usage: node _research/cross_layer_map_v1/workspace-forecast.mjs --output NEW_PRIVATE_DIRECTORY | --audit EXISTING_DIRECTORY\n');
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

/** Apply exact historical tool payloads in a private fork of the nested workspace study. */
import { Effect, Layer } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import {
  GraphLoopEngineeringController, makeGraphLoopControlJournalFileLayer, makeGraphLoopEngineeringControllerLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-graph-loop-engineering.js';
import {
  canonicalAtomV2KeyId, HSWM_SUPERSEDES_REFERENCE_TYPE, HSWM_SUPERSEDES_REFERENCE_ROLE
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import { hash } from './forecast-trajectory.mjs';
import { owner, relationUid, usingLayer, workspaceCommand, workspaceLayer } from './workspace-forecast.mjs';
import { composedProfile, readWorkspaceProgram, stageWorkspaceProgram } from './workspace-forecast-program.mjs';

export const trainingRun = Object.freeze({ runId: 'workspace:learn-tool', transactionId: 'workspace:admit-tool-revision' });
const reapplyRun = Object.freeze({ runId: 'workspace:reapply-tool', transactionId: 'workspace:reapply-tool-payload' });
const encode = value => Buffer.from(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (ok, detail) => { if (!ok) throw new Error(detail); };

export function withWorkspaceController(directory, controlPath, use) {
  const durable = workspaceLayer(directory, composedProfile);
  const controller = makeGraphLoopEngineeringControllerLayer.pipe(
    Layer.provide([durable, makeGraphLoopControlJournalFileLayer(controlPath)])
  );
  return usingLayer(Layer.merge(durable, controller), runtime => Effect.gen(function* () {
    return yield* use(runtime, yield* GraphLoopEngineeringController);
  }));
}

const transitions = {
  removed: { source: 0, prior: 1, run: trainingRun, phase: 'RESTORED', transition: 'workspace:remove-tool-payload' },
  restored: { source: 1, prior: 2, run: reapplyRun, phase: 'COMMITTED', transition: 'workspace:restore-tool-payload' }
};

const reapply = (runtime, controller, plan) => Effect.gen(function* () {
  const { runId, transactionId } = reapplyRun;
  const stage = value => runtime.stageContent('application/json', encode(value));
  const intent = yield* stage({ transition: plan.candidate.command.transitionId, historical: plan.source.key,
    payloadSha256: plan.source.content.sha256, predecessor: plan.prior.key, root: plan.program });
  const verification = yield* stage({ exactPayload: plan.payloadSha256 === plan.source.content.sha256, owner,
    readSet: plan.readSet, authority: plan.candidate.command.authorizationRef });
  yield* controller.trigger({ runId, triggerId: 'workspace:reapply-closed-intervention', actorId: owner,
    verifierId: 'fixture:historical-payload-verifier', maximumAttempts: 1, maximumActions: 1 });
  yield* controller.sealAction(runId, intent);
  yield* controller.recordVerification(runId, 'ACCEPT', verification);
  return yield* controller.submitDelta({ runId, transactionId, affectedKeys: plan.readSet, candidate: plan.candidate,
    evidence: { sealedTrajectory: intent, outcome: verification, credit: intent, authorization: verification, invariant: verification,
      authorizationStatus: 'REFERENCE_AUTHORIZATION_NOT_CANONICAL_PERMIT', conflictPolicy: 'SERIALIZABLE_COMPARE_AND_SWAP' } });
});

export function applyWorkspaceIntervention(directory, controlPath, arm) {
  check(Object.hasOwn(transitions, arm), 'Unknown workspace intervention');
  const model = transitions[arm];
  return withWorkspaceController(directory, controlPath, (runtime, controller) => Effect.gen(function* () {
    const { canonical } = yield* runtime.snapshot;
    const relations = canonical.atoms.filter(atom => atom.key.atomUid === relationUid);
    const source = relations.find(atom => atom.key.revisionId === model.source);
    const prior = relations.find(atom => atom.key.revisionId === model.prior);
    check(relations.length === model.prior + 1 && source?.responsibilityOwner === owner && prior?.responsibilityOwner === owner,
      'Intervention does not start from the expected exact owner and relation history');
    const payload = yield* runtime.readContent(source.content);
    const payloadSha256 = hash(payload);
    check(payloadSha256 === source.content.sha256 && payload.byteLength === source.content.byteLength, 'Historical payload is corrupt');
    const successor = {
      ...source, key: { ...prior.key, revisionId: model.prior + 1 },
      provenance: { mode: 'DERIVATION', evidenceSha256: payloadSha256, sourceRef: source.key },
      references: [...source.references.filter(ref => ref.referenceType !== HSWM_SUPERSEDES_REFERENCE_TYPE),
        { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: prior.key }]
    };
    const { root, writes } = yield* stageWorkspaceProgram(runtime, canonical.atoms, successor);
    const readSet = canonical.atoms.map(atom => atom.key);
    const candidate = workspaceCommand(runtime, model.transition, canonical.revision, [successor, ...writes], readSet);
    const change = arm === 'removed'
      ? yield* controller.restore({ ...model.run, sourceKeys: [source.key], candidate })
      : yield* reapply(runtime, controller, { candidate, readSet, source, prior, payloadSha256, program: root.key });
    const run = (yield* controller.recover).get(model.run.runId);
    check(change.disposition === 'COMMITTED' && run?.phase === model.phase, 'Native graph loop did not admit the intervention');
    const state = yield* runtime.snapshot;
    const stored = state.canonical.atoms.find(atom => canonicalAtomV2KeyId(atom.key) === canonicalAtomV2KeyId(successor.key));
    const program = yield* readWorkspaceProgram(runtime);
    check(state.canonical.revision === canonical.revision + 1 && same(stored, successor) &&
      same(program.root, root.key) && same(program.leaves[1].step.target, successor.key),
    'Intervention did not preserve the payload and rebind the root in one transition');
    const after = yield* runtime.readContent(stored.content);
    check(hash(after) === payloadSha256, 'Intervention did not preserve the historical bytes');
    return { arm, phase: run.phase, relation: successor.key, program: program.root, sourceRevision: model.source,
      payloadSha256, stateRevision: state.canonical.revision, previousStateRevision: canonical.revision };
  }));
}

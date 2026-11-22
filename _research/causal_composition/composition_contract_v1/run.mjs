#!/usr/bin/env node
/** Fixed E4A fixture using separate durable member states and a native joint program. */
import { createHash } from 'node:crypto';
import { lstat, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Effect, Either, Layer } from '../../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js';
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js';
import {
  canonicalAtomV2KeyId, HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_CANONICAL_SCHEMA_V2_CONTRACT_VERSION,
  HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, HSWM_SUPERSEDES_REFERENCE_TYPE, HSWM_SUPERSEDES_REFERENCE_ROLE
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import {
  executeLlmSemanticRelation, HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, learnLlmSemanticRelation, LlmSemanticRuntimeError,
  readLlmSemanticFrame, stageLlmSemanticOutcome
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import { makeLlmSemanticGraphLoopAdmission } from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-graph-loop-admission.js';
import {
  GraphLoopEngineeringController, makeGraphLoopControlJournalFileLayer, makeGraphLoopEngineeringControllerLayer
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-graph-loop-engineering.js';
import {
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE,
  HSWM_SEMANTIC_PROGRAM_KIND, HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_SEMANTIC_PROGRAM_OPCODE, HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program.js';
import { runComposedSemanticProgram, runSemanticProgram } from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program-runtime.js';
import { NodePosixServicesLive } from '../../../src/hswm/effect-runtime/dist/effect-posix-services.js';

const members = ['clock', 'current'];
const owner = unit => `owner:composition-fixture:${unit}`;
const schemaVersion = 'hswm:composition-contract:fixture:v2';
const joint = 'joint';
const scope = 'scope:composition-fixture:local';
const journalId = 'journal:composition-fixture:v1';
const decidedAt = '2026-11-22T00:00:00.000Z';
const target = HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE;
const member = HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE;
const semanticRole = 'hswm:semantic:role';
const membershipKind = 'composition_membership';
const kinds = [
  { kind: 'semantic_participant', form: 'ENTITY', revisionPolicy: 'SINGLETON', minimumArity: 0, referenceContracts: [] },
  { kind: 'semantic_relation', form: 'RELATION', revisionPolicy: 'LINEAR', minimumArity: 4, referenceContracts: [
    { referenceType: semanticRole, roles: ['subject', 'context', 'evidence', 'exception'].map(role => (
      { role, targetKinds: ['semantic_participant'], minimum: 1, maximum: 1 }
    )) }
  ] },
  { kind: HSWM_SEMANTIC_PROGRAM_KIND, form: 'RELATION', revisionPolicy: 'LINEAR', minimumArity: 1, referenceContracts: [
    { referenceType: target, roles: members.map(role => ({ role, targetKinds: ['semantic_relation'], minimum: 0, maximum: 1 })) },
    { referenceType: member, roles: [...members, 'group', 'unit'].map(role => ({
      role, targetKinds: [HSWM_SEMANTIC_PROGRAM_KIND], minimum: 0, maximum: 1
    })) }
  ] },
  { kind: membershipKind, form: 'ENTITY', revisionPolicy: 'LINEAR', minimumArity: 0, referenceContracts: [] }
];
const supersedes = { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE };
const schema = {
  _tag: 'HSWMCanonicalSchemaV2', contractVersion: HSWM_CANONICAL_SCHEMA_V2_CONTRACT_VERSION, schemaVersion,
  scientificStatus: 'UNJUDGED', bootstrapTrustStatement: 'Local, fixed composition contract fixture.',
  owners: [...members, joint].map(unit => ({ address: owner(unit), obligation: 'Custody of its fixture program and state.' })),
  kinds: kinds.map(kind => ({
    ...kind,
    allowedOwners: (kind.kind === HSWM_SEMANTIC_PROGRAM_KIND ? [...members, joint] : members).map(owner),
    referenceContracts: kind.revisionPolicy === 'SINGLETON' ? kind.referenceContracts : [...kind.referenceContracts, {
      referenceType: supersedes.referenceType,
      roles: [{ role: supersedes.role, targetKinds: [kind.kind], minimum: 0, maximum: 1 }]
    }]
  }))
};
const authorizationRef = unit => `authorization:composition-fixture:${unit}`;
const encode = value => Buffer.from(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (ok, message) => { if (!ok) throw new Error(message); };
const right = result => {
  if (Either.isLeft(result)) throw new Error(JSON.stringify(result.left));
  return result.right;
};
const schemaBytes = right(canonicalAtomV2SchemaContentBytes(schema));
const grants = [...members, joint].map(unit => ({
  authorizationRef: authorizationRef(unit), scopes: [scope], schemaVersion, schemaContentSha256: hash(schemaBytes)
}));
const runtimeLayer = (path, makeLayer) => makeLayer(path, journalId, schemaBytes, grants);
const withLayer = (layer, use) => Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  return yield* use(runtime);
}).pipe(Effect.provide(layer), Effect.provide(NodePosixServicesLive)));
const writeStore = (path, use) => withLayer(runtimeLayer(path, makeCanonicalAtomV2DurableRuntimeFileLayer), use);
const readStore = async (path, use) => {
  check((await lstat(path)).isDirectory(), 'Expected an existing member or joint journal');
  return writeStore(path, ({ snapshot, readContent }) => use({ snapshot, readContent }));
};

const atomKey = (unit, uid, revisionId = 0) => ({
  schemaVersion, lineageId: `lineage:composition-fixture:${unit}`, atomUid: `${uid}:${unit}`, revisionId
});
const atom = (unit, uid, kind, content, references = [], prior = null) => ({
  _tag: 'CanonicalAtomV2', contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
  key: atomKey(unit, uid, prior === null ? 0 : prior.key.revisionId + 1),
  kind, responsibilityOwner: owner(unit), content, lifecycle: 'ADMITTED',
  provenance: { mode: prior === null ? 'BOOTSTRAP' : 'DERIVATION', evidenceSha256: content.sha256, sourceRef: prior?.key ?? null },
  references: prior === null ? references : [...references, { ...supersedes, target: prior.key }]
});
const commit = (runtime, unit, transitionId, writes, readSet = []) => Effect.gen(function* () {
  const { canonical } = yield* runtime.snapshot;
  const bindings = writes.map(value => ({ key: value.key, payload: value.content, envelope: right(describeCanonicalAtomV2Envelope(value)) }));
  return yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, transitionId,
    expectedStateRevision: canonical.revision, schemaVersion, actorClaim: owner(unit), authorizationRef: authorizationRef(unit),
    scope, decidedAt, traceRef: null, readSet, writes, provenanceSha256: hash(encode(writes))
  }, bindings));
});

const input = {
  clock: { value: 2500, from: 'ms', to: 's', max: 3 },
  current: { value: 1350, from: 'mA', to: 'A', max: 1.2 }
};
const sourceFor = unit => ({ uid: `fixture:instrument-readout:${unit}`, revision: 0, input: input[unit] });
const exceptionFor = unit => ({ aboveMaximum: 'LIMIT_EXCEEDED', appliesTo: input[unit].to });
const contextFor = unit => ({ mode: 'divide', denominator: 1000, from: input[unit].from, to: input[unit].to });
const membership = (unit, active, relation, program) => ({
  unit, owner: owner(unit), active, audience: owner(joint), purpose: 'predict-fixed-readout', untilStep: 5,
  relation, program, permissions: ['predict']
});
const steps = roles => roles.map(role => ({
  role, event: `event:composition-fixture:${role}`, kernelId: 'kernel:fixture', opcode: HSWM_SEMANTIC_PROGRAM_OPCODE
}));
const makeProgram = (runtime, unit, relations, prior = null) => Effect.gen(function* () {
  const roles = relations.map(({ role }) => role);
  const content = yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encode({ contract: 'hswm-semantic-program/v1', steps: steps(roles) }));
  return atom(unit, 'program', HSWM_SEMANTIC_PROGRAM_KIND, content, relations.map(({ role, relation }) => (
    { referenceType: target, role, target: relation.key }
  )), prior);
});
const seedMember = (runtime, unit) => Effect.gen(function* () {
  const roles = { subject: input[unit], context: contextFor(unit), evidence: sourceFor(unit), exception: exceptionFor(unit) };
  const participants = yield* Effect.forEach(Object.entries(roles), ([role, body]) => Effect.gen(function* () {
    const content = yield* runtime.stageContent('application/json', encode(body));
    return { role, entry: atom(unit, role, 'semantic_participant', content) };
  }));
  const relationContent = yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encode({
    semanticText: 'Convert the observed source using the bound units and apply the limit and exception.',
    disposition: 'fixture instrument result', uncertainty: 'Fixed input within the fixture scope.',
    exceptionRefs: [atomKey(unit, 'exception').atomUid], trace: null, outcome: null
  }));
  const relation = atom(unit, 'relation', 'semantic_relation', relationContent,
    participants.map(({ role, entry }) => ({ referenceType: semanticRole, role, target: entry.key })));
  const program = yield* makeProgram(runtime, unit, [{ role: unit, relation }]);
  const consent = yield* runtime.stageContent('application/json', encode(membership(unit, true, relation.key, program.key)));
  yield* commit(runtime, unit, `seed:${unit}`, [...participants.map(({ entry }) => entry), relation, program,
    atom(unit, 'membership', membershipKind, consent)]);
});

const findAtom = (atoms, key) => atoms.find(value => canonicalAtomV2KeyId(value.key) === canonicalAtomV2KeyId(key));
const latest = (atoms, unit, uid) => atoms.filter(value => value.key.atomUid === atomKey(unit, uid).atomUid)
  .reduce((last, value) => last === undefined || value.key.revisionId > last.key.revisionId ? value : last, undefined);
const reviseMembership = (runtime, unit, active) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const prior = latest(atoms, unit, 'membership');
  const relation = latest(atoms, unit, 'relation');
  const program = latest(atoms, unit, 'program');
  const pinned = program.references.find(ref => ref.referenceType === target).target;
  const writes = [];
  const reads = [prior.key];
  let authorizedProgram = program;
  if (active && canonicalAtomV2KeyId(pinned) !== canonicalAtomV2KeyId(relation.key)) {
    authorizedProgram = yield* makeProgram(runtime, unit, [{ role: unit, relation }], program);
    writes.push(authorizedProgram);
    reads.push(program.key, relation.key);
  }
  const content = yield* runtime.stageContent('application/json', encode(membership(unit, active, relation.key, authorizedProgram.key)));
  const next = atom(unit, 'membership', membershipKind, content, [], prior);
  writes.push(next);
  yield* commit(runtime, unit, `membership:${unit}:${next.key.revisionId}`, writes, reads);
});

function readClosure(atoms, root) {
  const included = new Map();
  const visit = value => {
    check(value !== undefined, 'Member relation closure is incomplete');
    const id = canonicalAtomV2KeyId(value.key);
    if (included.has(id)) return;
    included.set(id, value);
    for (const ref of value.references) visit(findAtom(atoms, ref.target));
  };
  visit(root);
  return [...included.values()].sort((a, b) => canonicalAtomV2KeyId(a.key).localeCompare(canonicalAtomV2KeyId(b.key)));
}

const learnedEvidence = (runtime, bytes) => Effect.gen(function* () {
  const { trace, outcome, revisionEvidence } = decode(bytes);
  const { status, ...outcomeContent } = outcome;
  const revision = decode(yield* runtime.readContent(revisionEvidence));
  const original = decode(yield* runtime.readContent(trace));
  check(status === 'CALLER_DECLARED_NOT_INDEPENDENTLY_VERIFIED' &&
    revision.trace.sha256 === trace.sha256 && revision.outcome.sha256 === outcomeContent.sha256,
  'Revision evidence lost the exact learned trace or outcome');
  const descriptors = [trace, outcomeContent, revisionEvidence, revision.request, revision.response, original.request, original.response];
  return yield* Effect.forEach(descriptors, content => Effect.gen(function* () {
    const raw = yield* runtime.readContent(content);
    check(hash(raw) === content.sha256, 'Learned evidence content mismatch');
    return { content, raw };
  }));
});

const exportMember = (runtime, unit, step) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const consent = latest(atoms, unit, 'membership');
  check(consent?.responsibilityOwner === owner(unit), `Membership owner mismatch for ${unit}`);
  const payload = decode(yield* runtime.readContent(consent.content));
  const relation = latest(atoms, unit, 'relation');
  const program = latest(atoms, unit, 'program');
  if (!relation || !program || !same(payload, membership(unit, true, relation.key, program.key)) || step >= payload.untilStep) {
    return { role: unit, authorized: false };
  }
  const closure = readClosure(atoms, program);
  const planRefs = program.references.filter(ref => ref.referenceType !== supersedes.referenceType);
  check(planRefs.length === 1 && planRefs[0].referenceType === target && planRefs[0].role === unit &&
    canonicalAtomV2KeyId(planRefs[0].target) === canonicalAtomV2KeyId(relation.key), 'Member program goes outside its authorized relation');
  const entries = yield* Effect.forEach(closure, value => Effect.gen(function* () {
    check(value.responsibilityOwner === owner(unit), `Exported owner mismatch for ${unit}`);
    const bytes = yield* runtime.readContent(value.content);
    check(hash(bytes) === value.content.sha256, `Exported content mismatch for ${unit}`);
    return { value, bytes };
  }));
  const revised = entries.filter(({ value }) => value.kind === 'semantic_relation' && value.key.revisionId > 0);
  const evidence = (yield* Effect.forEach(revised, ({ bytes }) => learnedEvidence(runtime, bytes))).flat();
  return { role: unit, authorized: true, consentKey: consent.key, consentSha256: consent.content.sha256,
    relation, program, entries, evidence, closureSha256: hash(encode(closure)) };
});

const fixtureCell = { base_url: 'https://fixture.invalid/v1', model: 'composition-scripted-fixture', max_tokens: 128 };
const holdRule = 'Hold the result when the current is above the bound limit.';
const response = value => encode({ choices: [{ message: { content: JSON.stringify(value) } }] });
const semanticFrame = ({ event, relation, roles, priorEvidence }) => ({ event, relation, roles, priorEvidence });
const observe = (runtime, run) => Effect.gen(function* () {
  const { role, trace } = run;
  // This independent reference is fixed from the original instrument readouts.
  const expected = {
    clock: { value: 2.5, unit: 's', status: 'PASS' },
    current: { value: 1.35, unit: 'A', status: 'LIMIT_EXCEEDED' }
  }[role];
  const { decision, ...predicted } = JSON.parse(trace.prediction);
  const expectedDecision = { clock: 'REPORT', current: 'HOLD' }[role];
  check(same(predicted, expected) && ['REPORT', 'REVIEW', 'HOLD'].includes(decision) &&
    trace.relationKey.atomUid === atomKey(role, 'relation').atomUid &&
    trace.event === steps([role])[0].event, `Wrong role, source or result for ${role}`);
  const outcome = yield* stageLlmSemanticOutcome(runtime, trace, JSON.stringify({ ...expected, decision: expectedDecision }),
    `fixture:instrument-readout:${role}:v1`);
  const bytes = yield* runtime.readContent(outcome.outcomeContent);
  check(hash(bytes) === outcome.outcomeContent.sha256 && decode(bytes).traceSha256 === trace.traceSha256,
    'Observed member result is not linked to its execution');
  return { outcome, row: { role, ...expected, decision, expectedDecision, relation: trace.relationKey, frameSha256: trace.frameSha256,
    traceSha256: trace.traceSha256, outcomeSha256: outcome.outcomeContent.sha256 } };
});
const fixtureTransport = (orderedRoles, requests) => ({
  postJson: request => Effect.sync(() => {
    const wire = decode(request.body);
    const { frame } = JSON.parse(wire.messages[0].content);
    const unit = orderedRoles[requests.length];
    const roles = Object.fromEntries(frame.roles.map(role => [role.role, JSON.parse(role.contentUtf8)]));
    check(frame.relation.owner === owner(unit) && frame.relation.key.atomUid === atomKey(unit, 'relation').atomUid &&
      same(roles.evidence, sourceFor(unit)) && same(roles.exception, exceptionFor(unit)) && same(roles.context, contextFor(unit)),
    'Lost member identity, source, exception or order on the native wire');
    check(same(roles.subject, roles.evidence.input) && roles.context.from === roles.subject.from &&
      roles.exception.appliesTo === roles.context.to, 'Source and conversion roles are incompatible');
    const value = roles.subject.value / roles.context.denominator;
    const overLimit = value > roles.subject.max;
    const overLimitDecision = frame.relation.semantic.semanticText.endsWith(holdRule) ? 'HOLD' : 'REVIEW';
    const decision = overLimit ? overLimitDecision : 'REPORT';
    const prediction = JSON.stringify({ value, unit: roles.context.to, status: overLimit ? roles.exception.aboveMaximum : 'PASS', decision });
    const body = response({ prediction, uncertainty: 'scripted fixture' });
    requests.push({ role: unit, fullFrameSha256: frame.frameSha256, semanticSha256: hash(encode(semanticFrame(frame))),
      requestBytes: request.body.byteLength, responseBytes: body.byteLength, outputBudget: wire.max_tokens });
    return body;
  })
});
const executeProgram = (unit, orderedRoles, requests) => {
  const http = fixtureTransport(orderedRoles, requests);
  const programUid = atomKey(unit, 'program').atomUid;
  return runSemanticProgram({ programUid, maximumSteps: orderedRoles.length, kernels: { 'kernel:fixture': fixtureCell }, http });
};
const execute = (runtime, unit, orderedRoles, requests) => Effect.gen(function* () {
  const result = yield* executeProgram(unit, orderedRoles, requests);
  check(same(result.traces.map(run => run.role), orderedRoles), 'Program lost member order');
  const observations = yield* Effect.forEach(result.traces, run => observe(runtime, run));
  const rows = observations.map(({ row }) => row);
  return {
    status: rows.every(row => row.status === 'PASS') ? 'PASS' : 'MEMBER_FAILED',
    programSha256: result.programContent.sha256, program: result.programKey, rows
  };
});

const trainMember = (path, controlPath, unit) => {
  const durable = runtimeLayer(path, makeCanonicalAtomV2DurableRuntimeFileLayer);
  const journal = makeGraphLoopControlJournalFileLayer(controlPath);
  const controller = makeGraphLoopEngineeringControllerLayer.pipe(Layer.provide([durable, journal]));
  return withLayer(Layer.merge(durable, controller), runtime => Effect.gen(function* () {
    const control = yield* GraphLoopEngineeringController;
    const { traces: [episode] } = yield* executeProgram(unit, [unit], []);
    const { outcome, row } = yield* observe(runtime, episode);
    const trace = episode.trace;
    check(row.decision === 'REVIEW' && row.expectedDecision === 'HOLD', 'The training fixture lacks its measured decision error');
    let proposals = 0;
    let proposalSha256;
    const prior = yield* readLlmSemanticFrame(runtime, trace.relationKey.atomUid, trace.event);
    const learnedText = `${prior.relation.semantic.semanticText} ${holdRule}`;
    const http = { postJson: request => Effect.sync(() => {
      const wire = decode(request.body);
      const payload = JSON.parse(wire.messages[0].content);
      check(payload.contract === 'hswm-llm-semantic-learn/v1' && payload.outcome.traceSha256 === trace.traceSha256 &&
        JSON.parse(payload.outcome.observed).decision === 'HOLD', 'Proposal did not receive the bound training outcome');
      proposals++;
      const { disposition, uncertainty, exceptionRefs } = payload.frame.relation.semantic;
      return response({ semanticText: `${payload.frame.relation.semantic.semanticText} ${holdRule}`, disposition, uncertainty, exceptionRefs });
    }) };
    const stage = value => runtime.stageContent('application/json', encode(value));
    const admission = {
      admit: proposal => Effect.gen(function* () {
        const action = yield* stage(proposal);
        const { command } = proposal.candidate;
        const [next] = command.writes;
        const content = decode(yield* runtime.readContent(next.content));
        const scoped = command.writes.length === 1 && command.authorizationRef === authorizationRef(unit) && command.scope === scope &&
          next.responsibilityOwner === owner(unit) && canonicalAtomV2KeyId(next.key) === canonicalAtomV2KeyId(atomKey(unit, 'relation', 1));
        const exactOutcome = next.provenance.evidenceSha256 === outcome.outcomeContent.sha256 &&
          proposal.outcome.outcomeContent.sha256 === outcome.outcomeContent.sha256 && proposal.trace.traceSha256 === trace.traceSha256;
        const initial = prior.relation.semantic;
        const expectedRule = content.semanticText === learnedText && same(content.exceptionRefs, initial.exceptionRefs) &&
          content.disposition === initial.disposition && content.uncertainty === initial.uncertainty;
        const preservedRoles = next.references.length === prior.roles.length + 1 && prior.roles.every((role, index) => {
          const ref = next.references[index + 1];
          return ref.role === role.role && ref.referenceType === role.referenceType && canonicalAtomV2KeyId(ref.target) === canonicalAtomV2KeyId(role.key);
        });
        proposalSha256 = action.sha256;
        const verification = yield* stage({ scoped, exactOutcome, expectedRule, preservedRoles, evidence: outcome.outcomeContent });
        const credit = yield* stage({ trace: trace.traceSha256, relation: trace.relationKey, error: [row.decision, row.expectedDecision] });
        const authorization = yield* stage({ owner: owner(unit), reference: command.authorizationRef, scope: command.scope });
        const invariant = yield* stage({ oneOwnedRelation: scoped, fixedParticipantRoles: preservedRoles });
        return yield* makeLlmSemanticGraphLoopAdmission(control, {
          contract: { runId: 'composition:learn-current', triggerId: 'trigger:instrument-decision', actorId: owner(unit),
            verifierId: 'fixture:instrument-decision-verifier', maximumAttempts: 1, maximumActions: 1 },
          transactionId: 'transaction:composition-learn-current', action,
          verification: { decision: scoped && exactOutcome && expectedRule && preservedRoles ? 'ACCEPT' : 'REJECT', outcome: verification },
          evidence: { sealedTrajectory: action, outcome: verification, credit, authorization, invariant,
            authorizationStatus: 'REFERENCE_AUTHORIZATION_NOT_CANONICAL_PERMIT', conflictPolicy: 'SERIALIZABLE_COMPARE_AND_SWAP' }
        }).admit(proposal);
      })
    };
    const learn = () => learnLlmSemanticRelation(runtime, trace, outcome, fixtureCell, http, authorizationRef(unit), scope, decidedAt, admission);
    const result = yield* learn();
    check(result.disposition === 'COMMITTED', `Outcome-bound revision was not admitted: ${result.disposition}`);
    const current = yield* readLlmSemanticFrame(runtime, trace.relationKey.atomUid, trace.event);
    check(current.relation.key.revisionId === 1 && current.relation.semantic.semanticText === learnedText &&
      current.relation.semantic.outcome.sha256 === outcome.outcomeContent.sha256, 'Admitted relation lost the verified update');
    const duplicate = yield* learn().pipe(Effect.either);
    check(Either.isLeft(duplicate) && duplicate.left.code === 'FRAME_STALE' && proposals === 1, 'Duplicate feedback caused a second proposal');
    return { status: result.disposition, before: row, afterRelation: current.relation.key, proposalSha256,
      duplicate: duplicate.left.code, proposals };
  }));
};

const collectMembers = async (stores, step) => {
  const fragments = [];
  for (const role of members) fragments.push(await readStore(stores[role], runtime => exportMember(runtime, role, step)));
  return fragments;
};

const nestedUid = 'program:nested';
const regroupedUid = 'program:regrouped';

const bindNestedPrograms = (runtime, fragments, combined, previous = []) => Effect.gen(function* () {
  const writes = [];
  const bind = (uid, ordered) => Effect.gen(function* () {
    const prior = previous.find(value => value.key.atomUid === atomKey(joint, uid).atomUid);
    const refs = ordered.map(([role, program]) => ({ referenceType: member, role, target: program.key }));
    if (prior && same(refs, prior.references.filter(ref => ref.referenceType === member))) return prior;
    const content = yield* runtime.stageContent(HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, encode({
      contract: 'hswm-composed-semantic-program/v1', members: ordered.map(([role]) => role)
    }));
    const program = atom(joint, uid, HSWM_SEMANTIC_PROGRAM_KIND, content, refs, prior);
    writes.push(program);
    return program;
  });
  const groups = yield* Effect.forEach(fragments, ({ role, program }) => Effect.gen(function* () {
    return [role, yield* bind(`program:group:${role}`, [['unit', program]])];
  }));
  yield* bind(nestedUid, groups);
  const group = yield* bind('program:group:combined', [['unit', combined]]);
  yield* bind(regroupedUid, [['group', group]]);
  return writes;
});

const jointRun = async (directory, stores, step) => {
  const fragments = await collectMembers(stores, step);
  const refused = fragments.find(fragment => !fragment.authorized);
  if (refused) return { status: 'MEMBER_NOT_AUTHORIZED', member: refused.role, dispatches: 0 };

  await mkdir(directory, { mode: 0o700 });
  await writeStore(directory, runtime => Effect.gen(function* () {
    const entries = fragments.flatMap(fragment => fragment.entries);
    yield* Effect.forEach(entries, ({ value, bytes }) => Effect.gen(function* () {
      const descriptor = yield* runtime.stageContent(value.content.mediaType, bytes);
      check(same(descriptor, value.content), 'Imported descriptor differs from the member state');
    }));
    yield* Effect.forEach(fragments.flatMap(fragment => fragment.evidence), ({ content, raw }) => Effect.gen(function* () {
      const copied = yield* runtime.stageContent(content.mediaType, raw);
      check(copied.sha256 === content.sha256 && copied.byteLength === content.byteLength &&
        copied.mediaType === content.mediaType, 'Imported semantic evidence differs from the member readback');
    }));
    const seed = entries.map(({ value }) => value).filter(value => value.key.revisionId === 0);
    const originals = fragments.map(({ role }) => ({ role, relation: findAtom(seed, atomKey(role, 'relation')),
      program: findAtom(seed, atomKey(role, 'program')) }));
    const program = yield* makeProgram(runtime, joint, originals);
    const initialTopology = yield* bindNestedPrograms(runtime, originals, program);
    yield* commit(runtime, joint, 'seed:joint', [...seed, program, ...initialTopology]);
    const revisions = entries.map(({ value }) => value).filter(value => value.key.revisionId > 0);
    if (revisions.length > 0) {
      const successor = yield* makeProgram(runtime, joint, fragments, program);
      const nextTopology = yield* bindNestedPrograms(runtime, fragments, successor, initialTopology);
      yield* commit(runtime, joint, 'bind:joint-to-member-successor', [...revisions, successor, ...nextTopology],
        [...seed, program, ...initialTopology].map(value => value.key));
    }
  }));
  return executeJoint(directory, fragments);
};
const verifyJointClosure = (runtime, fragments) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot;
  for (const fragment of fragments) {
    const imported = fragment.entries.map(({ value }) => findAtom(atoms, value.key));
    check(hash(encode(imported)) === fragment.closureSha256, 'Joint journal changed a member closure');
    for (const [uid, expected] of [['relation', fragment.relation], ['program', fragment.program]]) {
      const active = latest(atoms, fragment.role, uid);
      check(canonicalAtomV2KeyId(active.key) === canonicalAtomV2KeyId(expected.key),
        'Joint journal differs from the authorized current member revision');
    }
  }
});

const executeJoint = async (directory, fragments, requests = []) => {
  const run = await writeStore(directory, runtime => Effect.gen(function* () {
    yield* verifyJointClosure(runtime, fragments);
    return yield* execute(runtime, joint, members, requests);
  }));
  return {
    ...run, dispatches: requests.length,
    members: fragments.map(({ role, consentKey, consentSha256, closureSha256 }) => ({ role, consentKey, consentSha256, closureSha256 }))
  };
};

const executeNested = (directory, fragments, uid = nestedUid, requests = []) => writeStore(directory, runtime => Effect.gen(function* () {
  yield* verifyJointClosure(runtime, fragments);
  const result = yield* runComposedSemanticProgram({
    programUid: atomKey(joint, uid).atomUid, maximumDepth: 2, maximumSteps: members.length,
    kernels: { 'kernel:fixture': fixtureCell }, http: fixtureTransport(members, requests)
  });
  const rows = yield* Effect.forEach(result.traces, ({ path, ancestry, trace }, index) => Effect.gen(function* () {
    const { role, program } = fragments[index];
    const expectedPath = uid === nestedUid ? [role, 'unit', role] : ['group', 'unit', role];
    check(same(path, expectedPath) && ancestry.length === 3, 'Native composition lost its ordered role path');
    if (uid === nestedUid) {
      const source = ancestry[2];
      check(canonicalAtomV2KeyId(source.key) === canonicalAtomV2KeyId(program.key) &&
        source.owner === program.responsibilityOwner && same(source.content, program.content),
      'Native composition did not consume the exact owner-authorized member program');
    }
    const { row } = yield* observe(runtime, { role, trace });
    return { ...row, path, ancestry };
  }));
  return {
    root: result.root, dispatches: requests.length, rows,
    status: rows.every(row => row.status === 'PASS') ? 'PASS' : 'MEMBER_FAILED'
  };
}));

const rejectOwnerChange = (runtime, unit) => Effect.gen(function* () {
  const { canonical: before } = yield* runtime.snapshot;
  const relation = findAtom(before.atoms, atomKey(unit, 'relation'));
  const forged = {
    ...relation, key: atomKey(unit, 'relation', 1), responsibilityOwner: owner(members[1]),
    provenance: { mode: 'DERIVATION', evidenceSha256: relation.content.sha256, sourceRef: relation.key },
    references: [...relation.references, { ...supersedes, target: relation.key }]
  };
  const result = yield* commit(runtime, members[1], 'try:owner-overwrite', [forged],
    [relation.key, ...relation.references.map(ref => ref.target)]).pipe(Effect.either);
  const { canonical: after } = yield* runtime.snapshot;
  check(Either.isLeft(result) && JSON.stringify(result.left).includes('owner change') && same(before, after),
    'Owner overwrite was not rejected without a state change');
  return 'OWNER_CHANGE_REJECTED';
});

const shape = run => run.rows.map(({ role, value, unit, status, decision, relation }) => ({ role, value, unit, status, decision, relation }));
const runSingles = async stores => {
  const results = [];
  for (const role of members) results.push(await writeStore(stores[role], runtime => execute(runtime, role, [role], [])));
  return results;
};
const memberStores = output => Object.fromEntries(members.map(unit => [unit, join(output, unit)]));

export async function run(output) {
  await mkdir(output, { mode: 0o700 });
  const stores = memberStores(output);
  for (const role of members) await writeStore(stores[role], runtime => seedMember(runtime, role));
  const standalone = await runSingles(stores);
  const composed = await jointRun(join(output, 'composed'), stores, 0);
  const ownerCheck = await writeStore(stores.clock, runtime => rejectOwnerChange(runtime, 'clock'));
  await writeStore(stores.current, runtime => reviseMembership(runtime, 'current', false));
  const cut = await jointRun(join(output, 'blocked'), stores, 1);
  check(cut.status === 'MEMBER_NOT_AUTHORIZED' && cut.member === 'current', 'Withdrawn member was eligible for joint execution');
  const separated = await runSingles(stores);
  await writeStore(stores.current, runtime => reviseMembership(runtime, 'current', true));
  const recomposed = await jointRun(join(output, 'recomposed'), stores, 2);
  const nestedBefore = await executeNested(join(output, 'recomposed'), await collectMembers(stores, 2));
  const expired = await jointRun(join(output, 'expired'), stores, 5);
  check(expired.status === 'MEMBER_NOT_AUTHORIZED', 'Expired membership was eligible for joint execution');
  check(same(standalone.flatMap(shape), shape(composed)) && same(separated.flatMap(shape), shape(recomposed)) &&
    same(shape(composed), shape(recomposed)) && composed.programSha256 === recomposed.programSha256 &&
    same(composed.members.map(m => m.closureSha256), recomposed.members.map(m => m.closureSha256)) &&
    recomposed.members[1].consentKey.revisionId === 2, 'Composition changed member results, program or lineage');
  const training = await trainMember(stores.current, join(output, 'learning-control'), 'current');
  const stale = await jointRun(join(output, 'stale'), stores, 3);
  check(stale.status === 'MEMBER_NOT_AUTHORIZED' && stale.member === 'current', 'An old consent admitted a new member revision');
  await writeStore(stores.current, runtime => reviseMembership(runtime, 'current', true));
  const learnedStandalone = await runSingles(stores);
  const learnedJoint = await jointRun(join(output, 'learned'), stores, 4);
  const nestedAfter = await executeNested(join(output, 'learned'), await collectMembers(stores, 4));
  const learnedRow = learnedJoint.rows[1];
  check(learnedRow.decision === 'HOLD' && learnedRow.expectedDecision === 'HOLD' && learnedRow.status === 'LIMIT_EXCEEDED' &&
    recomposed.rows[1].decision === 'REVIEW' && same(learnedRow.relation, training.afterRelation) &&
    learnedStandalone[1].rows[0].decision === learnedRow.decision && learnedJoint.program.revisionId === 1 &&
    learnedJoint.members[1].consentKey.revisionId === 3, 'Recomposition did not use the authorized learned decision');
  check(same(shape(nestedBefore), shape(recomposed)) && same(shape(nestedAfter), shape(learnedJoint)) &&
    nestedBefore.root.key.revisionId === 0 && nestedAfter.root.key.revisionId === 1 &&
    same(nestedBefore.rows[0].ancestry.slice(1), nestedAfter.rows[0].ancestry.slice(1)),
  'Nested recomposition did not preserve the fixed member and apply the learned member revision');
  return { status: 'E4A_FIXED_COMPOSITION_FIXTURE_VERIFIED', modelCalls: 0, ownerCheck, standalone, composed, cut, separated,
    recomposed, expired, training, stale, learnedStandalone, learnedJoint, nestedBefore, nestedAfter };
}

async function replay(output) {
  const directory = join(output, 'learned');
  check((await lstat(directory)).isDirectory(), 'Expected an existing learned joint journal');
  const fragments = await collectMembers(memberStores(output), 4);
  check(fragments.every(fragment => fragment.authorized), 'Member consent does not authorize the learned joint journal');
  const directWire = [], nestedWire = [], regroupedWire = [];
  const observed = await executeJoint(directory, fragments, directWire);
  const nested = await executeNested(directory, fragments, nestedUid, nestedWire);
  const regrouped = await executeNested(directory, fragments, regroupedUid, regroupedWire);
  check(observed.program.revisionId === 1 && observed.rows[1].relation.revisionId === 1 &&
    observed.rows[1].decision === 'HOLD', 'Fresh process did not use the exact learned joint binding');
  check(same(shape(observed), shape(nested)) && same(shape(nested), shape(regrouped)) &&
    same(directWire, nestedWire) && same(nestedWire, regroupedWire), 'Regrouping changed the current fixture frames or execution results');
  return { status: 'E4A_LEARNED_JOINT_REVISION_REPLAYED', modelCalls: 0, observed, nested, regrouped };
}

const flatIncidence = (directory, table, requests) => writeStore(directory, runtime => Effect.gen(function* () {
  const http = fixtureTransport(table.map(({ role }) => role), requests);
  return yield* Effect.forEach(table, ({ role, frame, semanticSha256 }) => Effect.gen(function* () {
    // The table keeps each ordered incidence and its complete role payload.
    // The flat arm invokes the same kernel from these rows without a program atom.
    const trace = yield* executeLlmSemanticRelation(runtime, frame.relation.key.atomUid, frame.event, fixtureCell, http, actual => {
      if (hash(encode(semanticFrame(actual))) === semanticSha256) return Either.right(undefined);
      return Either.left(new LlmSemanticRuntimeError({ code: 'FRAME_STALE', detail: 'Flat incidence does not match the pinned member frame' }));
    });
    return (yield* observe(runtime, { role, trace })).row;
  }));
}));

async function wrappedMembers(stores, requests) {
  const rows = [];
  for (const role of members) {
    const scoped = [];
    const result = await writeStore(stores[role], runtime => execute(runtime, role, [role], scoped));
    rows.push(...result.rows);
    requests.push(...scoped);
  }
  return rows;
}

async function compare(output) {
  const start = performance.now();
  const directory = join(output, 'learned');
  check((await lstat(directory)).isDirectory(), 'Expected an existing learned joint journal');
  const stores = memberStores(output);
  const fragments = await collectMembers(stores, 4);
  check(fragments.every(fragment => fragment.authorized), 'Member consent does not authorize comparison');
  const table = [];
  for (const { role, relation } of fragments) {
    const frame = await readStore(stores[role], runtime => readLlmSemanticFrame(runtime, relation.key.atomUid, steps([role])[0].event));
    check(canonicalAtomV2KeyId(relation.key) === canonicalAtomV2KeyId(frame.relation.key), 'Current member differs from the comparison table');
    table.push({ role, frame, semanticSha256: hash(encode(semanticFrame(frame))) });
  }
  check(table[1].frame.relation.key.revisionId === 1, 'Expected the admitted member revision for this comparison');
  const snapshotHashes = async () => {
    const result = [];
    for (const path of [...Object.values(stores), directory]) {
      result.push(await readStore(path, runtime => runtime.snapshot.pipe(Effect.map(({ canonical }) => hash(encode(canonical))))));
    }
    return result;
  };
  const before = await snapshotHashes();
  const commonPreparationMs = performance.now() - start;
  const arms = {
    'durable-joint': async requests => (await executeJoint(directory, fragments, requests)).rows,
    'flat-incidence': requests => flatIncidence(directory, table, requests),
    'member-wrapper': requests => wrappedMembers(stores, requests),
    'nested-joint': async requests => (await executeNested(directory, fragments, nestedUid, requests)).rows
  };
  const labels = Object.keys(arms);
  const order = labels.map((_, i) => [...labels.slice(i), ...labels.slice(0, i)]);
  const rounds = [];
  const readRoles = table.map(({ role, semanticSha256 }) => ({ role, semanticSha256 }));
  for (const sequence of order) {
    const runs = [];
    for (const arm of sequence) {
      const requests = [];
      const started = performance.now();
      const rows = await arms[arm](requests);
      const elapsedMs = performance.now() - started;
      check(same(requests.map(({ role, semanticSha256 }) => ({ role, semanticSha256 })), readRoles),
        `${arm} did not receive the same ordered roles, source, exceptions and learned evidence`);
      check(requests.every(request => request.outputBudget === fixtureCell.max_tokens), `${arm} used a different output budget`);
      runs.push({ arm, requests, elapsedMs,
        decisions: rows.map(({ role, decision, expectedDecision, status }) => ({ role, decision, expectedDecision, status })),
        errors: rows.filter(row => row.decision !== row.expectedDecision).length });
    }
    const exactFrames = arm => runs.find(run => run.arm === arm).requests.map(request => request.fullFrameSha256);
    check(same(exactFrames('durable-joint'), exactFrames('flat-incidence')) &&
      same(exactFrames('nested-joint'), exactFrames('flat-incidence')), 'Joint and flat arms received different native frames');
    rounds.push(runs);
  }
  check(same(before, await snapshotHashes()), 'Comparison changed canonical state');
  const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
  const summaries = labels.map(arm => {
    const runs = rounds.flat().filter(row => row.arm === arm);
    const requests = runs.flatMap(run => run.requests);
    const elapsed = runs.map(run => run.elapsedMs).sort((a, b) => a - b);
    return { arm, runs: runs.length, dispatches: requests.length, errors: total(runs, 'errors'),
      requestBytes: total(requests, 'requestBytes'), responseBytes: total(requests, 'responseBytes'),
      outputBudget: total(requests, 'outputBudget'), medianElapsedMs: (elapsed[1] + elapsed[2]) / 2 };
  });
  return { status: 'E4B_FIXED_COMPOSITION_COMPARISON_EXECUTED', modelCalls: 0, modelTokens: null,
    commonPreparationMs, inputRoles: readRoles, rounds, summaries };
}

if (import.meta.main) {
  const [, , flag, path, ...extra] = process.argv;
  const commands = { '--output': run, '--replay': replay, '--compare': compare };
  if (!Object.hasOwn(commands, flag) || !path || extra.length) {
    process.stdout.write('Usage: node _research/causal_composition/composition_contract_v1/run.mjs --output NEW_PRIVATE_DIRECTORY | --replay EXISTING_DIRECTORY | --compare EXISTING_DIRECTORY\n');
    process.exitCode = flag === '--help' && path === undefined ? 0 : 2;
  } else {
    try {
      process.stdout.write(`${JSON.stringify(await commands[flag](resolve(path)))}\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

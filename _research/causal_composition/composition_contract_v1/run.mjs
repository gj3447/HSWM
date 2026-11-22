#!/usr/bin/env node
/** Fixed E4A fixture using separate durable member states and a native joint program. */
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Effect, Either } from '../../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer, makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js';
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js';
import {
  canonicalAtomV2KeyId, HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_CANONICAL_SCHEMA_V2_CONTRACT_VERSION,
  HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, HSWM_SUPERSEDES_REFERENCE_TYPE, HSWM_SUPERSEDES_REFERENCE_ROLE
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import {
  HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, stageLlmSemanticOutcome
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import {
  HSWM_SEMANTIC_PROGRAM_KIND, HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_SEMANTIC_PROGRAM_OPCODE, HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE
} from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program.js';
import { runSemanticProgram } from '../../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program-runtime.js';
import { NodePosixServicesLive } from '../../../src/hswm/effect-runtime/dist/effect-posix-services.js';

const members = ['clock', 'current'];
const owner = unit => `owner:composition-fixture:${unit}`;
const schemaVersion = 'hswm:composition-contract:fixture:v1';
const joint = 'joint';
const scope = 'scope:composition-fixture:local';
const target = HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE;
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
    { referenceType: target, roles: members.map(role => ({ role, targetKinds: ['semantic_relation'], minimum: 0, maximum: 1 })) }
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
const withStore = (path, makeLayer, use) => Effect.runPromise(Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  return yield* use(runtime);
}).pipe(Effect.provide(makeLayer(path, 'journal:composition-fixture:v1', schemaBytes, grants)), Effect.provide(NodePosixServicesLive)));
const writeStore = (path, use) => withStore(path, makeCanonicalAtomV2DurableRuntimeFileLayer, use);
const readStore = (path, use) => withStore(path, makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer, use);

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
    scope, decidedAt: '2026-11-22T00:00:00.000Z', traceRef: null, readSet, writes, provenanceSha256: hash(encode(writes))
  }, bindings));
});

const input = {
  clock: { value: 2500, from: 'ms', to: 's', max: 3 },
  current: { value: 1350, from: 'mA', to: 'A', max: 1.2 }
};
const sourceFor = unit => ({ uid: `fixture:instrument-readout:${unit}`, revision: 0, input: input[unit] });
const exceptionFor = unit => ({ aboveMaximum: 'LIMIT_EXCEEDED', appliesTo: input[unit].to });
const contextFor = unit => ({ mode: 'divide', denominator: 1000, from: input[unit].from, to: input[unit].to });
const membership = (unit, active) => ({
  unit, owner: owner(unit), active, audience: owner(joint), purpose: 'predict-fixed-readout', untilStep: 5,
  relation: atomKey(unit, 'relation'), permissions: ['predict']
});
const steps = roles => roles.map(role => ({
  role, event: `event:composition-fixture:${role}`, kernelId: 'kernel:fixture', opcode: HSWM_SEMANTIC_PROGRAM_OPCODE
}));
const makeProgram = (runtime, unit, relations) => Effect.gen(function* () {
  const roles = relations.map(({ role }) => role);
  const content = yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encode({ contract: 'hswm-semantic-program/v1', steps: steps(roles) }));
  return atom(unit, 'program', HSWM_SEMANTIC_PROGRAM_KIND, content, relations.map(({ role, relation }) => (
    { referenceType: target, role, target: relation.key }
  )));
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
  const consent = yield* runtime.stageContent('application/json', encode(membership(unit, true)));
  yield* commit(runtime, unit, `seed:${unit}`, [...participants.map(({ entry }) => entry), relation, program,
    atom(unit, 'membership', membershipKind, consent)]);
});

const findAtom = (atoms, key) => atoms.find(value => canonicalAtomV2KeyId(value.key) === canonicalAtomV2KeyId(key));
const latestMembership = (atoms, unit) => atoms.filter(value => value.key.atomUid === atomKey(unit, 'membership').atomUid)
  .reduce((last, value) => last === undefined || value.key.revisionId > last.key.revisionId ? value : last, undefined);
const reviseMembership = (runtime, unit, active) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const prior = latestMembership(atoms, unit);
  const content = yield* runtime.stageContent('application/json', encode(membership(unit, active)));
  const next = atom(unit, 'membership', membershipKind, content, [], prior);
  yield* commit(runtime, unit, `membership:${unit}:${next.key.revisionId}`, [next], [prior.key]);
});

const exportMember = (runtime, unit, step) => Effect.gen(function* () {
  const { canonical: { atoms } } = yield* runtime.snapshot;
  const consent = latestMembership(atoms, unit);
  check(consent?.responsibilityOwner === owner(unit), `Membership owner mismatch for ${unit}`);
  const payload = decode(yield* runtime.readContent(consent.content));
  if (!same(payload, membership(unit, true)) || step >= payload.untilStep) return { role: unit, authorized: false };

  const relation = findAtom(atoms, payload.relation);
  if (!relation || atoms.some(value => value.key.atomUid === relation.key.atomUid && value.key.revisionId > relation.key.revisionId)) {
    return { role: unit, authorized: false };
  }
  const closure = [...relation.references.map(ref => findAtom(atoms, ref.target)), relation];
  const entries = yield* Effect.forEach(closure, value => Effect.gen(function* () {
    check(value.responsibilityOwner === owner(unit), `Exported owner mismatch for ${unit}`);
    const bytes = yield* runtime.readContent(value.content);
    check(hash(bytes) === value.content.sha256, `Exported content mismatch for ${unit}`);
    return { value, bytes };
  }));
  return { role: unit, authorized: true, consentKey: consent.key, consentSha256: consent.content.sha256,
    relation, entries, closureSha256: hash(encode(closure)) };
});

const fixtureCell = { base_url: 'https://fixture.invalid/v1', model: 'composition-scripted-fixture', max_tokens: 128 };
const observe = (runtime, run) => Effect.gen(function* () {
  const { role, trace } = run;
  // This independent reference is fixed from the original instrument readouts.
  const expected = {
    clock: { value: 2.5, unit: 's', status: 'PASS' },
    current: { value: 1.35, unit: 'A', status: 'LIMIT_EXCEEDED' }
  }[role];
  const predicted = JSON.parse(trace.prediction);
  check(same(predicted, expected) && trace.relationKey.atomUid === atomKey(role, 'relation').atomUid &&
    trace.event === steps([role])[0].event, `Wrong role, source or result for ${role}`);
  const outcome = yield* stageLlmSemanticOutcome(runtime, trace, JSON.stringify(expected), `fixture:instrument-readout:${role}:v1`);
  const bytes = yield* runtime.readContent(outcome.outcomeContent);
  check(hash(bytes) === outcome.outcomeContent.sha256 && decode(bytes).traceSha256 === trace.traceSha256,
    'Observed member result is not linked to its execution');
  return { role, ...expected, relation: trace.relationKey, frameSha256: trace.frameSha256,
    traceSha256: trace.traceSha256, outcomeSha256: outcome.outcomeContent.sha256 };
});
const execute = (runtime, unit, orderedRoles, requests) => Effect.gen(function* () {
  const http = { postJson: request => Effect.sync(() => {
    const wire = decode(request.body);
    const { frame } = JSON.parse(wire.messages[0].content);
    const unit = orderedRoles[requests.length];
    const roles = Object.fromEntries(frame.roles.map(role => [role.role, JSON.parse(role.contentUtf8)]));
    check(frame.relation.owner === owner(unit) && frame.relation.key.atomUid === atomKey(unit, 'relation').atomUid &&
      same(roles.evidence, sourceFor(unit)) && same(roles.exception, exceptionFor(unit)) && same(roles.context, contextFor(unit)),
    'Lost member identity, source, exception or order on the native wire');
    check(same(roles.subject, roles.evidence.input) && roles.context.from === roles.subject.from &&
      roles.exception.appliesTo === roles.context.to, 'Source and conversion roles are incompatible');
    requests.push(frame.event);
    const value = roles.subject.value / roles.context.denominator;
    const prediction = JSON.stringify({ value, unit: roles.context.to,
      status: value > roles.subject.max ? roles.exception.aboveMaximum : 'PASS' });
    return encode({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: 'scripted fixture' }) } }] });
  }) };
  const programUid = atomKey(unit, 'program').atomUid;
  const result = yield* runSemanticProgram({ programUid, maximumSteps: orderedRoles.length, kernels: { 'kernel:fixture': fixtureCell }, http });
  check(same(result.traces.map(run => run.role), orderedRoles), 'Program lost member order');
  const rows = yield* Effect.forEach(result.traces, run => observe(runtime, run));
  return {
    status: rows.every(row => row.status === 'PASS') ? 'PASS' : 'MEMBER_FAILED',
    programSha256: result.programContent.sha256, program: result.programKey, rows
  };
});

const jointRun = async (directory, stores, step) => {
  const fragments = [];
  for (const role of members) fragments.push(await readStore(stores[role], runtime => exportMember(runtime, role, step)));
  const refused = fragments.find(fragment => !fragment.authorized);
  if (refused) return { status: 'MEMBER_NOT_AUTHORIZED', member: refused.role, dispatches: 0 };

  await mkdir(directory, { mode: 0o700 });
  await writeStore(directory, runtime => Effect.gen(function* () {
    const entries = fragments.flatMap(fragment => fragment.entries);
    yield* Effect.forEach(entries, ({ value, bytes }) => Effect.gen(function* () {
      const descriptor = yield* runtime.stageContent(value.content.mediaType, bytes);
      check(same(descriptor, value.content), 'Imported descriptor differs from the member state');
    }));
    const program = yield* makeProgram(runtime, joint, fragments);
    yield* commit(runtime, joint, 'seed:joint', [...entries.map(({ value }) => value), program]);
  }));
  const requests = [];
  const run = await writeStore(directory, runtime => Effect.gen(function* () {
    const { canonical: { atoms } } = yield* runtime.snapshot;
    for (const fragment of fragments) {
      const imported = fragment.entries.map(({ value }) => findAtom(atoms, value.key));
      check(hash(encode(imported)) === fragment.closureSha256, 'Joint journal changed a member closure');
    }
    return yield* execute(runtime, joint, members, requests);
  }));
  return {
    ...run, dispatches: requests.length,
    members: fragments.map(({ role, consentKey, consentSha256, closureSha256 }) => ({ role, consentKey, consentSha256, closureSha256 }))
  };
};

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

const shape = run => run.rows.map(({ role, value, unit, status, relation }) => ({ role, value, unit, status, relation }));
const runSingles = async stores => {
  const results = [];
  for (const role of members) results.push(await writeStore(stores[role], runtime => execute(runtime, role, [role], [])));
  return results;
};

export async function run(output) {
  await mkdir(output, { mode: 0o700 });
  const stores = Object.fromEntries(members.map(unit => [unit, join(output, unit)]));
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
  const expired = await jointRun(join(output, 'expired'), stores, 5);
  check(expired.status === 'MEMBER_NOT_AUTHORIZED', 'Expired membership was eligible for joint execution');
  check(same(standalone.flatMap(shape), shape(composed)) && same(separated.flatMap(shape), shape(recomposed)) &&
    same(shape(composed), shape(recomposed)) && composed.programSha256 === recomposed.programSha256 &&
    same(composed.members.map(m => m.closureSha256), recomposed.members.map(m => m.closureSha256)) &&
    recomposed.members[1].consentKey.revisionId === 2, 'Composition changed member results, program or lineage');
  return { status: 'E4A_FIXED_COMPOSITION_FIXTURE_VERIFIED', modelCalls: 0, ownerCheck, standalone, composed, cut, separated, recomposed, expired };
}

if (import.meta.main) {
  const [, , flag, path, ...extra] = process.argv;
  if (flag !== '--output' || !path || extra.length) {
    process.stdout.write('Usage: node _research/causal_composition/composition_contract_v1/run.mjs --output NEW_PRIVATE_DIRECTORY\n');
    process.exitCode = flag === '--help' && path === undefined ? 0 : 2;
  } else {
    try {
      process.stdout.write(`${JSON.stringify(await run(resolve(path)))}\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

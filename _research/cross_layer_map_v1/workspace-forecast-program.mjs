/** Bind the workspace tool relation into a depth-two native program in its own journal. */
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import { createCrossLayerMapSchema } from '../../src/hswm/effect-runtime/dist/cross-layer-map-runtime.js';
import { HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js';
import {
  HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_SUPERSEDES_REFERENCE_TYPE, HSWM_SUPERSEDES_REFERENCE_ROLE
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js';
import {
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE,
  HSWM_SEMANTIC_PROGRAM_KIND, HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_SEMANTIC_PROGRAM_OPCODE, HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE,
  resolveComposedSemanticProgramMembers, resolveSemanticProgram
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program.js';
import { runComposedSemanticProgram } from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program-runtime.js';
import { cell, commitWorkspaceAtoms, owner, relationUid, workspaceProfile } from './workspace-forecast.mjs';

const schemaVersion = 'hswm:workspace-composition:fixture:v1';
const base = createCrossLayerMapSchema(schemaVersion, owner);
const leafRef = HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE;
const memberRef = HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE;
const targetRole = (role, kind) => ({ role, targetKinds: [kind], minimum: 0, maximum: 1 });
const supersedes = { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE };
export const workspaceProgramKind = {
  kind: HSWM_SEMANTIC_PROGRAM_KIND, form: 'RELATION', revisionPolicy: 'LINEAR', allowedOwners: [owner], minimumArity: 1,
  referenceContracts: [
    { referenceType: leafRef, roles: ['contract', 'tool'].map(role => targetRole(role, 'semantic_relation')) },
    { referenceType: memberRef, roles: ['workspace', 'contract', 'tool'].map(role => targetRole(role, HSWM_SEMANTIC_PROGRAM_KIND)) },
    { referenceType: supersedes.referenceType, roles: [targetRole(supersedes.role, HSWM_SEMANTIC_PROGRAM_KIND)] }
  ]
};
export const composedProfile = workspaceProfile({ ...base, kinds: [...base.kinds, workspaceProgramKind] });
export const contractUid = 'relation:workspace-forecast:check-contract';
export const contractText = 'Only run the Node syntax check on the declared held-out source.';
const rootUid = 'program:workspace-forecast:root';
const groupUid = 'program:workspace-forecast:group';
const toolUid = 'program:workspace-forecast:tool';
const contractProgramUid = 'program:workspace-forecast:contract';
const encode = value => Buffer.from(JSON.stringify(value));
const current = (atoms, uid) => atoms.filter(atom => atom.key.atomUid === uid)
  .reduce((last, item) => last === undefined || item.key.revisionId > last.key.revisionId ? item : last, undefined);
export const stepEvent = role => `event:workspace-composition:${role}`;

const stageAtom = (runtime, uid, kind, mediaType, body, references, prior) => Effect.gen(function* () {
  const content = yield* runtime.stageContent(mediaType, encode(body));
  return { _tag: 'CanonicalAtomV2', contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
    key: { schemaVersion: runtime.schema.schemaVersion, lineageId: 'lineage:workspace-forecast:fixture',
      atomUid: uid, revisionId: prior ? prior.key.revisionId + 1 : 0 },
    kind, responsibilityOwner: owner, content, lifecycle: 'ADMITTED',
    provenance: { mode: prior ? 'DERIVATION' : 'OBSERVATION', evidenceSha256: content.sha256, sourceRef: prior?.key ?? null },
    references: prior ? [...references, { ...supersedes, target: prior.key }] : references };
});
const stageLeaf = (runtime, uid, role, relation, prior) => stageAtom(runtime, uid, HSWM_SEMANTIC_PROGRAM_KIND,
  HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, { contract: 'hswm-semantic-program/v1',
    steps: [{ role, event: stepEvent(role), kernelId: 'kernel:fixture', opcode: HSWM_SEMANTIC_PROGRAM_OPCODE }] },
  [{ referenceType: leafRef, role, target: relation.key }], prior);
const stageGroup = (runtime, uid, ordered, prior) => stageAtom(runtime, uid, HSWM_SEMANTIC_PROGRAM_KIND,
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, { contract: 'hswm-composed-semantic-program/v1', members: ordered.map(([role]) => role) },
  ordered.map(([role, atom]) => ({ referenceType: memberRef, role, target: atom.key })), prior);

export const stageWorkspaceProgram = (runtime, atoms, relation) => Effect.gen(function* () {
  const priorTool = current(atoms, toolUid);
  const writes = [];
  let companion = current(atoms, contractProgramUid);
  if (companion === undefined) {
    const contract = yield* stageAtom(runtime, contractUid, 'semantic_relation', HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, {
      semanticText: contractText, disposition: 'declare syntax check', uncertainty: 'Fixed local fixture.',
      exceptionRefs: ['participant:exception'], trace: null, outcome: null
    }, relation.references);
    companion = yield* stageLeaf(runtime, contractProgramUid, 'contract', contract);
    writes.push(contract, companion);
  }
  const tool = yield* stageLeaf(runtime, toolUid, 'tool', relation, priorTool);
  const group = yield* stageGroup(runtime, groupUid, [['contract', companion], ['tool', tool]], current(atoms, groupUid));
  const root = yield* stageGroup(runtime, rootUid, [['workspace', group]], current(atoms, rootUid));
  return { root, writes: [...writes, tool, group, root] };
});

export const bindWorkspaceProgram = runtime => Effect.gen(function* () {
  const { canonical } = yield* runtime.snapshot;
  const atoms = canonical.atoms;
  const { root, writes } = yield* stageWorkspaceProgram(runtime, atoms, current(atoms, relationUid));
  yield* commitWorkspaceAtoms(runtime, `workspace:bind-program:${root.key.revisionId}`, canonical.revision,
    writes, atoms.map(atom => atom.key));
  return root.key;
});

/** Each activation candidate has a different tool leaf and shares the same check contract. */
export const stageWorkspaceRoutes = (runtime, contract, choices) => Effect.gen(function* () {
  const companion = yield* stageLeaf(runtime, contractProgramUid, 'contract', contract);
  const routes = yield* Effect.forEach(choices, ({ id, relation }) => Effect.gen(function* () {
    const tool = yield* stageLeaf(runtime, `${toolUid}:${id}`, 'tool', relation);
    const group = yield* stageGroup(runtime, `${groupUid}:${id}`, [['contract', companion], ['tool', tool]]);
    const root = yield* stageGroup(runtime, `${rootUid}:${id}`, [['workspace', group]]);
    return { id, relation, root, writes: [tool, group, root] };
  }));
  return { companion, routes };
});

export const runWorkspaceProgram = (inputEvent, http, programUid = rootUid) => runComposedSemanticProgram({
  programUid, maximumDepth: 2, maximumSteps: 2, inputEvent, kernels: { 'kernel:fixture': cell }, http
});

const describe = atom => ({ key: atom.key, owner: atom.responsibilityOwner, content: atom.content });
export const readWorkspaceProgram = (runtime, programUid = rootUid) => Effect.gen(function* () {
  const state = yield* runtime.snapshot;
  const { atoms } = state.canonical;
  const root = current(atoms, programUid);
  if (root === undefined) throw new Error('Workspace program root is missing from the durable state');
  const rootChildren = yield* resolveComposedSemanticProgramMembers(atoms, root, yield* runtime.readContent(root.content));
  const [outer] = rootChildren;
  if (rootChildren.length !== 1 || outer.role !== 'workspace') throw new Error('Workspace program has an unexpected outer role');
  const group = outer.program;
  const children = yield* resolveComposedSemanticProgramMembers(atoms, group, yield* runtime.readContent(group.content));
  const leaves = yield* Effect.forEach(children, ({ role, program }) => Effect.gen(function* () {
    const { steps } = yield* resolveSemanticProgram(state, program.key.atomUid, yield* runtime.readContent(program.content));
    if (steps.length !== 1 || steps[0].role !== role) throw new Error('Workspace program has an unexpected leaf role');
    return { role, path: [outer.role, role, steps[0].role], ancestry: [root, group, program].map(describe), step: steps[0] };
  }));
  if (leaves.map(({ role }) => role).join(',') !== 'contract,tool') throw new Error('Workspace program has unexpected member order');
  return { root: root.key, leaves };
});

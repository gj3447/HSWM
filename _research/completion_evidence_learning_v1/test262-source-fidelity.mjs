#!/usr/bin/env node
/** Bind exact published Test262 bytes to an observed parse and reopen the native journal. */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve as absolutePath } from 'node:path'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js'
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer,
  makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js'
import {
  canonicalAtomV2KeyId, HSWM_SUPERSEDES_REFERENCE_ROLE, HSWM_SUPERSEDES_REFERENCE_TYPE,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-schema.js'
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js'
import { readMetadata } from './test262-role-ablation.mjs'

const contract = 'hswm-test262-source-fidelity/v1'
const schemaVersion = 'hswm:test262:source-fidelity:v1'
const sourceOwner = 'owner:test262:source'
const observer = 'owner:test262:parse-observer'
const scope = 'scope:test262:source-fidelity'
const bootstrapGrant = 'authorization:test262:source-fidelity-bootstrap'
const sourceGrant = 'authorization:test262:source-fidelity-source-only'
const observerGrant = 'authorization:test262:source-fidelity-observation'
const kinds = { manifest: 'publisher_manifest', source: 'source_artifact', observation: 'parse_observation' }
const manifestReference = 'test262:published-in'
const sourceReference = 'test262:observed-source'
const referenceContract = (type, role, kind) => ({
  referenceType: type, roles: [{ role, minimum: 1, maximum: 1, targetKinds: [kind] }],
})
const schema = {
  _tag: 'HSWMCanonicalSchemaV2', contractVersion: 'hswm-canonical-schema-contract/v2', schemaVersion,
  scientificStatus: 'UNJUDGED', bootstrapTrustStatement: 'Pinned public Test262 files and a separate Node parse-only process.',
  owners: [
    { address: sourceOwner, obligation: 'Assembles the exact source identities from the public Test262 release tree.' },
    { address: observer, obligation: 'Binds each syntax observation to the exact read source and predecessor.' },
  ],
  kinds: [
    { kind: kinds.manifest, form: 'ENTITY', revisionPolicy: 'SINGLETON', allowedOwners: [sourceOwner],
      minimumArity: 0, referenceContracts: [] },
    { kind: kinds.source, form: 'RELATION', revisionPolicy: 'SINGLETON', allowedOwners: [sourceOwner],
      minimumArity: 1, referenceContracts: [referenceContract(manifestReference, 'manifest', kinds.manifest)] },
    { kind: kinds.observation, form: 'RELATION', revisionPolicy: 'LINEAR', allowedOwners: [observer],
      minimumArity: 1, referenceContracts: [
        referenceContract(sourceReference, 'source', kinds.source),
        { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [{
          role: HSWM_SUPERSEDES_REFERENCE_ROLE, minimum: 0, maximum: 1, targetKinds: [kinds.observation],
        }] },
      ] },
  ],
}

const need = (condition, detail) => { if (!condition) throw new Error(detail) }
const digest = value => createHash('sha256').update(value).digest('hex')
const bytes = value => Buffer.from(JSON.stringify(value))
const same = (left, right) => bytes(left).equals(bytes(right))
const parse = raw => JSON.parse(Buffer.from(raw).toString('utf8'))
const right = result => {
  if (Either.isLeft(result)) throw new Error(result.left.detail ?? String(result.left))
  return result.right
}
const schemaBytes = right(canonicalAtomV2SchemaContentBytes(schema))
const schemaPin = digest(schemaBytes)
const grants = [
  { authorizationRef: bootstrapGrant, allowedWriteOwners: [sourceOwner] },
  { authorizationRef: sourceGrant, allowedWriteOwners: [sourceOwner] },
  { authorizationRef: observerGrant, allowedWriteOwners: [observer] },
].map(grant => ({ ...grant, schemaVersion, schemaContentSha256: schemaPin, scopes: [scope] }))

const key = (atomUid, revisionId = 0) => ({ schemaVersion, lineageId: 'lineage:test262:external-sources', atomUid, revisionId })
const reference = (referenceType, role, target) => ({ referenceType, role, target })
const manifestKey = key('publisher:test262')
const sourceKey = row => key('source:' + row.id)
const observationKey = (row, version = 0) => key('parse:' + row.id, version)
const bootstrap = evidenceSha256 => ({ mode: 'BOOTSTRAP', evidenceSha256, sourceRef: null })

function loadCapture(path, pin) {
  const raw = readFileSync(path)
  need(/^[0-9a-f]{64}$/u.test(pin) && digest(raw) === pin, 'Wrong frozen Test262 evidence digest')
  const capture = parse(raw)
  const lock = capture.sourceLock
  need(capture.schema === 'hswm-test262-role-ablation-runtime/v1' &&
    lock.source === 'https://github.com/tc39/test262' && /^[0-9a-f]{40}$/u.test(lock.revision) &&
    capture.plan.revision === lock.revision && digest(bytes(lock)) === capture.plan.sourceLockSha256,
  'Invalid upstream source plan')
  const identities = new Map(lock.files.map(row => [row.path, row]))
  need(identities.size === lock.files.length && capture.plan.cases.length === identities.size, 'Incomplete source inventory')
  const cases = new Map()
  const excluded = []
  for (const item of capture.plan.cases) {
    const origin = identities.get(item.path)
    need(origin && item.id === digest(lock.revision + '\x00' + origin.path) &&
      item.sha256 === origin.sha256 && !cases.has(item.id) && !excluded.some(row => row.id === item.id),
    'A case does not identify its exact published path')
    const text = capture.offlinePublicSourceTextBySha256[origin.sha256]
    need(typeof text === 'string', 'Missing published source bytes')
    const rawSource = Buffer.from(text)
    const gitBlobSha1 = createHash('sha1').update('blob ' + rawSource.length + '\x00').update(rawSource).digest('hex')
    need(digest(rawSource) === origin.sha256 && gitBlobSha1 === origin.gitBlobSha1 &&
      rawSource.length === origin.bytes, 'Published source differs from its lock')
    if (item.exclusion !== undefined) {
      excluded.push({ id: item.id, path: item.path, reason: item.exclusion })
      continue
    }
    const meta = readMetadata(text)
    need(meta.goal === item.reference?.goal && meta.expected === item.reference?.outcome &&
      digest(meta.presentation) === item.presentationSha256, 'Published case metadata differs from the frozen expectation')
    const published = { repository: lock.source, revision: lock.revision, ...origin }
    cases.set(item.id, { id: item.id, published, rawSource, expected: item.reference })
  }
  need(cases.size > 0, 'No supported Test262 parse cases')
  const manifest = {
    contract, captureSha256: pin, sourceLockSha256: capture.plan.sourceLockSha256, revision: lock.revision,
    cases: [...cases.values()].map(({ id, published, expected }) => ({ id, published, expected })), excluded,
  }
  return { manifest, cases: [...cases.values()] }
}

function stage(rt, { key, kind, responsibilityOwner, provenance, references, mediaType, payload }) {
  return rt.stageContent(mediaType, payload).pipe(Effect.map(content => ({
    _tag: 'CanonicalAtomV2', contractVersion: 'hswm-canonical-atom/v2', key, kind, responsibilityOwner,
    provenance, references, content, lifecycle: 'ADMITTED',
  })))
}

function submit(rt, transitionId, expectedStateRevision, authorizationRef, readSet, writes, originPin) {
  const command = {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: 'hswm-canonical-transition/v2',
    transitionId, expectedStateRevision, schemaVersion, actorClaim: 'local-test262-source-fidelity',
    authorizationRef, scope, decidedAt: new Date().toISOString(),
    traceRef: null, readSet, writes, provenanceSha256: originPin,
  }
  const bindings = writes.map(atom => ({
    key: atom.key, payload: atom.content, envelope: right(describeCanonicalAtomV2Envelope(atom)),
  }))
  return rt.submit(makeCanonicalAtomV2ContentBoundInput(schemaPin, command, bindings))
}

function observe(raw, goal) {
  need(goal === 'Script' || goal === 'Module', 'Unrecognized parse goal')
  const args = ['--input-type=' + (goal === 'Module' ? 'module' : 'commonjs'), '--check']
  const run = spawnSync(process.execPath, args, { input: raw, timeout: 5000, encoding: 'utf8', maxBuffer: 262144 })
  need(!run.error && run.signal === null && (run.status === 0 ||
    (run.status === 1 && /^SyntaxError:/mu.test(run.stderr))), 'External Node parse result is indeterminate')
  return {
    outcome: run.status === 0 ? 'PARSED' : 'SyntaxError', node: process.version,
    args, inputSha256: digest(raw), status: run.status, stderrSha256: digest(run.stderr),
  }
}

const sourceRefs = row => [reference(sourceReference, 'source', sourceKey(row))]
const predecessorRef = row => reference(HSWM_SUPERSEDES_REFERENCE_TYPE, HSWM_SUPERSEDES_REFERENCE_ROLE, observationKey(row))
const loadExact = (rt, atom, expected) => rt.readContent(atom.content).pipe(Effect.map(actual => {
  need(expected.equals(Buffer.from(actual)), 'Retrieved content differs from the pinned bytes')
  return actual
}))
const observation = (rt, row, revisionId, provenance, references, value) => stage(rt, {
  key: observationKey(row, revisionId), kind: kinds.observation, responsibilityOwner: observer,
  mediaType: 'application/json', payload: bytes(value), provenance, references,
})
const index = state => new Map(state.canonical.atoms.map(atom => [canonicalAtomV2KeyId(atom.key), atom]))
const sameKeys = (left, right) =>
  same(left.map(canonicalAtomV2KeyId).sort(), right.map(canonicalAtomV2KeyId).sort())
const refId = item => [item.referenceType, item.role, canonicalAtomV2KeyId(item.target)].join('\x00')
const sameReferences = (left, right) => same(left.map(refId).sort(), right.map(refId).sort())
const resolve = (lookup, requested, owner, kind) => {
  const atom = lookup.get(canonicalAtomV2KeyId(requested))
  need(atom?.responsibilityOwner === owner && atom.kind === kind, 'Exact atom key, owner or kind differs')
  return atom
}

const measure = input => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const { manifest, cases } = input
  const manifestBytes = bytes(manifest)
  const publisher = yield* stage(rt, {
    key: manifestKey, kind: kinds.manifest, responsibilityOwner: sourceOwner,
    mediaType: 'application/json', payload: manifestBytes, provenance: bootstrap(manifest.captureSha256), references: [],
  })
  const sources = yield* Effect.forEach(cases, row => stage(rt, {
    key: sourceKey(row), kind: kinds.source, responsibilityOwner: sourceOwner,
    mediaType: 'text/javascript', payload: row.rawSource, provenance: bootstrap(digest(bytes(row.published))),
    references: [reference(manifestReference, 'manifest', manifestKey)],
  }))
  const first = yield* submit(rt, 'test262:bootstrap', 0, bootstrapGrant, [], [publisher, ...sources], manifest.captureSha256)
  const expectations = yield* Effect.forEach(cases, row => observation(rt, row, 0, {
    mode: 'OBSERVATION', evidenceSha256: digest(bytes(row.published)), sourceRef: sourceKey(row),
  }, sourceRefs(row), { status: 'EXPECTED', expected: row.expected }))
  const registered = yield* submit(rt, 'test262:register-expected', first.state.canonical.revision, observerGrant,
    cases.map(sourceKey), expectations, digest(manifestBytes))
  const admitted = index(registered.state)
  const observations = yield* Effect.forEach(cases, row => Effect.gen(function* () {
    const source = resolve(admitted, sourceKey(row), sourceOwner, kinds.source)
    const actual = yield* loadExact(rt, source, row.rawSource)
    const observed = observe(actual, row.expected.goal)
    return yield* observation(rt, row, 1, { mode: 'DERIVATION', evidenceSha256: digest(bytes(observed)),
      sourceRef: source.key }, [...sourceRefs(row), predecessorRef(row)],
    { status: 'OBSERVED', expected: row.expected, observed })
  }))

  const version = registered.state.canonical.revision
  const readSet = cases.flatMap(row => [sourceKey(row), observationKey(row)])
  const noSourceRead = yield* Effect.either(submit(rt, 'test262:without-source-read', version, observerGrant,
    readSet.slice(1), observations, digest(manifestBytes)))
  const wrongGrant = yield* Effect.either(submit(rt, 'test262:wrong-owner', version, sourceGrant,
    readSet, observations, digest(manifestBytes)))
  const unchanged = yield* rt.snapshot
  need(Either.isLeft(noSourceRead) && noSourceRead.left.code === 'READ_SET_INVALID' &&
    Either.isLeft(wrongGrant) && wrongGrant.left._tag === 'CanonicalAtomV2ContentAuthorizationDenied' &&
    wrongGrant.left.reason === 'OWNER_DENIED' &&
    same(registered.state.journalHead, unchanged.journalHead), 'The source read or observer owner was not enforced')
  const stored = yield* submit(rt, 'test262:store-observations', version, observerGrant,
    readSet, observations, digest(manifestBytes))
  return {
    contract, process: process.pid, schemaPin, capturedSourceManifestSha256: digest(manifestBytes),
    firstCommit: first.receipt.record, head: stored.state.journalHead,
    stateRevision: stored.state.canonical.revision,
    nativeCommits: [first.receipt, registered.receipt, stored.receipt].map(row => row.commit.receipt.transitionId),
    refusal: { missingSourceRead: noSourceRead.left.code, wrongOwner: wrongGrant.left.reason },
  }
})

const reopen = (input, receipt) => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const snapshot = yield* rt.snapshot
  const history = yield* rt.history
  need(receipt.contract === contract && receipt.process !== process.pid && receipt.schemaPin === schemaPin &&
    history.length === 3 && same(history[0].record, receipt.firstCommit) &&
    same(snapshot.journalHead, receipt.head) && snapshot.canonical.revision === receipt.stateRevision,
  'Readback does not reopen the recorded history in a fresh process')
  const recorded = history.map(row => row.commit.receipt)
  need(same(recorded.map(row => row.transitionId), ['test262:bootstrap', 'test262:register-expected', 'test262:store-observations']) &&
    same(receipt.nativeCommits, recorded.map(row => row.transitionId)) &&
    same(recorded.map(row => row.authorizationRef), [bootstrapGrant, observerGrant, observerGrant]) &&
    sameKeys(recorded[0].writeSet, [manifestKey, ...input.cases.map(sourceKey)]) &&
    sameKeys(recorded[1].readSet, input.cases.map(sourceKey)) &&
    sameKeys(recorded[1].writeSet, input.cases.map(row => observationKey(row))) &&
    sameKeys(recorded[2].readSet, input.cases.flatMap(row => [sourceKey(row), observationKey(row)])) &&
    sameKeys(recorded[2].writeSet, input.cases.map(row => observationKey(row, 1))),
  'Reopened commit differs in authorization, reads or written revisions')
  const atoms = index(snapshot)
  const publisher = resolve(atoms, manifestKey, sourceOwner, kinds.manifest)
  yield* loadExact(rt, publisher, bytes(input.manifest))
  need(publisher.content.sha256 === receipt.capturedSourceManifestSha256, 'Reopened publisher manifest differs')
  const rows = yield* Effect.forEach(input.cases, row => Effect.gen(function* () {
    const source = resolve(atoms, sourceKey(row), sourceOwner, kinds.source)
    const expected = resolve(atoms, observationKey(row), observer, kinds.observation)
    const result = resolve(atoms, observationKey(row, 1), observer, kinds.observation)
    need(sameReferences(source.references, [reference(manifestReference, 'manifest', manifestKey)]) &&
      source.provenance.evidenceSha256 === digest(bytes(row.published)) &&
      sameReferences(expected.references, sourceRefs(row)) &&
      expected.provenance.mode === 'OBSERVATION' && same(expected.provenance.sourceRef, source.key) &&
      expected.provenance.evidenceSha256 === source.provenance.evidenceSha256 &&
      sameReferences(result.references, [...sourceRefs(row), predecessorRef(row)]) &&
      same(result.provenance.sourceRef, source.key), 'Source, outcome or predecessor role is detached')
    yield* loadExact(rt, expected, bytes({ status: 'EXPECTED', expected: row.expected }))
    const raw = yield* loadExact(rt, source, row.rawSource)
    const observed = observe(raw, row.expected.goal)
    yield* loadExact(rt, result, bytes({ status: 'OBSERVED', expected: row.expected, observed }))
    need(result.provenance.mode === 'DERIVATION' && result.provenance.evidenceSha256 === digest(bytes(observed)),
      'Observation provenance differs from the separate process result')
    return {
      caseId: row.id, published: row.published, sourceKey: source.key, expectedKey: expected.key,
      observationKey: result.key, sourceContentSha256: source.content.sha256,
      observationContentSha256: result.content.sha256, expected: row.expected, observed,
      matched: row.expected.outcome === observed.outcome,
    }
  }))
  return {
    contract, status: 'PUBLISHED_SOURCE_AND_REOPENED_OBSERVATION_MEASURED', externalModelCalls: 0,
    process: process.pid, manifest: input.manifest, receipt,
    exactSourceCases: rows.length, measuredMatches: rows.filter(row => row.matched).length, rows,
  }
})

const [command, capturePath, pin, directory, ...outputs] = process.argv.slice(2)
need(capturePath && directory && ((command === 'measure' && outputs.length === 1) ||
  (command === 'reopen' && outputs.length === 2)),
'Usage: test262-source-fidelity.mjs measure CAPTURE SHA256 NEW_STORE RECEIPT | reopen CAPTURE SHA256 STORE RECEIPT REPORT')
const input = loadCapture(capturePath, pin)
const readOnly = command === 'reopen'
const storeDirectory = absolutePath(directory)
if (!readOnly) mkdirSync(storeDirectory, { mode: 0o700 })
const factory = readOnly ? makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer : makeCanonicalAtomV2DurableRuntimeFileLayer
const layer = factory(storeDirectory, 'journal:test262:source-fidelity', schemaBytes, grants)
const execution = readOnly ? reopen(input, parse(readFileSync(outputs[0]))) : measure(input)
const result = await Effect.runPromise(execution.pipe(Effect.provide(layer), Effect.provide(NodePosixServicesLive)))
writeFileSync(outputs.at(-1), JSON.stringify(result) + '\n', { mode: 0o600, flag: 'wx' })
console.log(result.status ?? 'SOURCE_OBSERVATIONS_COMMITTED', result.exactSourceCases ?? result.stateRevision)

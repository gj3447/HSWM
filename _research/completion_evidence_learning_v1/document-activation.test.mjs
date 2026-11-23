import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { executeDocumentActivation } from './document-activation.mjs'
import { loadRuntime, unwrap } from './run.mjs'
import { sha256 } from './domain.mts'

const r = await Effect.runPromise(loadRuntime())
const schema = r.traversalExampleSchema
const schemaBytes = unwrap(r.canonicalAtomV2SchemaContentBytes(schema))
const schemaContent = unwrap(r.decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content
const owner = r.traversalExampleOwner
const authorization = r.traversalExampleTarget('policy:shared-documents', 0)
const target = revision => r.traversalExampleTarget('policy:shared-documents', revision)
const program = r.traversalExampleStep('entry').spec
const config = { encoderRevision: 'document-activation-test/v1', featureNames: ['bias'], alpha: 6 }
const cell = { base_url: 'https://fixture.invalid/v1', model: 'SCRIPTED_NO_NETWORK', max_tokens: 32 }
const textA = 'In the first source, the inspection result was accepted.'
const textB = 'In the newly added source, the inspection result was refused.'
const grant = { authorizationRef: authorization.authorizationRef, schemaVersion: schema.schemaVersion,
  schemaContentSha256: schemaContent.sha256, scopes: [authorization.scope] }
const open = (root, operation) => Effect.runPromise(operation.pipe(
  Effect.provide(r.makeCanonicalAtomV2DurableRuntimeFileLayer(root, 'shared-document-fixture', schemaBytes, [grant])),
  Effect.provide(r.NodePosixServicesLive)))

const stageDocument = (runtime, name, text, revision = 0) => Effect.gen(function* () {
  const key = r.traversalExampleKey(name, revision)
  const content = yield* runtime.stageContent('text/plain', Buffer.from(text))
  const snapshot = yield* runtime.snapshot
  const prior = revision ? r.traversalExampleKey(name, revision - 1) : null
  const atom = { _tag: 'CanonicalAtomV2', contractVersion: r.HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
    key, kind: 'semantic_participant', responsibilityOwner: owner, content, lifecycle: 'ADMITTED',
    provenance: { mode: 'OBSERVATION', evidenceSha256: content.sha256, sourceRef: prior },
    references: prior ? [{ referenceType: 'hswm:reference:supersedes', role: 'hswm:role:predecessor', target: prior }] : [] }
  const envelope = yield* r.describeCanonicalAtomV2Envelope(atom)
  yield* runtime.submit(r.makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: r.HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION,
    transitionId: `${name}-r${revision}`, expectedStateRevision: snapshot.canonical.revision,
    schemaVersion: schema.schemaVersion, authorizationRef: authorization.authorizationRef,
    scope: authorization.scope, decidedAt: authorization.decidedAt, actorClaim: 'fixture:document-activation',
    readSet: prior ? [prior] : [], writes: [atom], traceRef: null, provenanceSha256: content.sha256
  }, [{ key, payload: content, envelope }]))
  return { key, sha256: content.sha256 }
})

const question = 'What does this exact source say about the inspection?'
const request = (document, revision, mode) => ({ document, question, cell, mode, policyKey: target(revision).key,
  target: target(revision + 1), features: { encoderRevision: config.encoderRevision, values: [1] } })
const ports = (runtime, expected, wire, change) => ({
  http: { postJson: call => Effect.gen(function* () {
    const message = JSON.parse(new TextDecoder().decode(call.body)).messages[0].content
    const event = JSON.parse(JSON.parse(message).event)
    wire.push(event)
    assert.equal(event.source.role, 'evidence')
    assert.equal(event.source.contentUtf8, expected)
    assert.equal(event.source.content.sha256, sha256(Buffer.from(expected)))
    if (change) yield* change
    return Buffer.from(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: 'observed', uncertainty: 'scripted' }) } }] }))
  }) },
  evaluate: (actual, evidence) => Effect.sync(() => {
    assert.equal(evidence.content.sha256, sha256(Buffer.from(expected)))
    return { reward: Number(actual.selection.candidateId === 'right'), observed: 'scripted outcome',
      source: 'LOCAL_FIXTURE', continue: true }
  }),
  admit: proposal => runtime.submit(proposal.candidate)
})

if (process.argv[2] === '--read-fresh-document') {
  const result = await open(process.argv[3], Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    const before = (yield* runtime.snapshot).canonical.revision
    const wire = []
    const execution = yield* executeDocumentActivation(r, runtime, program,
      request({ key: r.traversalExampleKey('document:fresh'), sha256: sha256(Buffer.from(textB)) }, 2, 'AUDIT'),
      ports(runtime, textB, wire))
    assert.equal(execution.status, 'AUDITED')
    assert.equal((yield* runtime.snapshot).canonical.revision, before)
    assert.equal(execution.execution.selection.candidateId, 'right')
    assert.equal(wire.length, 1)
    const decode = bytes => JSON.parse(new TextDecoder().decode(bytes))
    const trace = decode(yield* runtime.readContent(execution.receipt.trace))
    const storedRequest = decode(yield* runtime.readContent(trace.requestContent))
    assert.deepEqual(JSON.parse(storedRequest.assembly.payload.event), wire[0])
    return { pid: process.pid, receipt: execution.receipt }
  }))
  process.stdout.write(`${JSON.stringify(result)}\n`)
} else {
  test('a separate process can read the same learned W on a newly registered source', { timeout: 95000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'hswm-shared-document-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const original = await open(root, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      yield* r.seedTraversalExample(runtime)
      const document = yield* stageDocument(runtime, 'document:train', textA)
      const init = yield* r.prepareSemanticContext(runtime, { ...program, event: 'initialize' })
      const initial = yield* r.prepareActivationInitialization(runtime, init, config, target(0))
      yield* runtime.submit(initial.candidate)
      let learnedContentSha256
      for (let revision = 0; revision < 2; revision++) {
        const executed = yield* executeDocumentActivation(r, runtime, program, request(document, revision, 'TRAIN'),
          ports(runtime, textA, []))
        assert.equal(executed.status, 'UPDATED')
        assert.equal(executed.receipt.policyAfter.revisionId, revision + 1)
        assert.equal(executed.receipt.evidence.content.sha256, document.sha256)
        learnedContentSha256 = executed.readback.atom.content.sha256
      }

      const replacement = stageDocument(runtime, 'document:train', 'The accepted source was revised.', 1)
      const stale = yield* Effect.either(executeDocumentActivation(r, runtime, program, request(document, 2, 'TRAIN'),
        ports(runtime, textA, [], replacement)))
      assert.ok(Either.isLeft(stale), 'changing the source during transmission must stop learning')
      const snapshot = yield* runtime.snapshot
      assert.ok(snapshot.canonical.atoms.some(atom => atom.key.atomUid === 'document:train' && atom.key.revisionId === 1))
      assert.ok(!snapshot.canonical.atoms.some(atom => atom.key.atomUid === target(3).key.atomUid && atom.key.revisionId === 3))
      const fresh = yield* stageDocument(runtime, 'document:fresh', textB)
      const rejectedWire = []
      const bad = yield* Effect.either(executeDocumentActivation(r, runtime, program,
        request({ ...fresh, sha256: document.sha256 }, 2, 'AUDIT'), ports(runtime, textB, rejectedWire)))
      assert.ok(Either.isLeft(bad), 'a different document digest cannot be used for the new source')
      const changedProgram = { ...program, maximumContextBytes: program.maximumContextBytes - 512 }
      const incompatible = yield* Effect.either(executeDocumentActivation(r, runtime, changedProgram,
        request(fresh, 2, 'AUDIT'), ports(runtime, textB, rejectedWire)))
      assert.ok(Either.isLeft(incompatible), 'a changed operator scope cannot reuse the learned policy')
      assert.deepEqual(rejectedWire, [])
      return { learnedScope: r.activationScopeHash(init), learnedContentSha256, previousDocumentSha256: document.sha256 }
    }))
    const child = await promisify(execFile)(process.execPath,
      [fileURLToPath(import.meta.url), '--read-fresh-document', root], { timeout: 35000 })
    const after = JSON.parse(child.stdout)
    assert.notEqual(after.pid, process.pid)
    assert.equal(after.receipt.scopeSha256, original.learnedScope)
    assert.equal(after.receipt.policyContentSha256, original.learnedContentSha256)
    assert.equal(after.receipt.policyBefore.revisionId, 2)
    assert.notEqual(after.receipt.evidence.content.sha256, original.previousDocumentSha256)
    assert.equal(after.receipt.policyAfter, null)
    assert.ok(after.receipt.trace.sha256)
  })
}

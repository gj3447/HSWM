#!/usr/bin/env node
/** Run the frozen role packets as local scoped graph programs and reopen their traces. */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer,
  makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js'
import {
  canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js'
import {
  HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, readLlmSemanticFrame, readLlmSemanticTraceForFrame, stageLlmSemanticOutcome,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-llm-semantic-runtime.js'
import {
  describeComposedSemanticProgramScope, runScopedComposedSemanticProgram,
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-program-runtime.js'
import { NodePosixServicesLive } from '../../src/hswm/effect-runtime/dist/effect-posix-services.js'
import { selectedGoal, arms } from './test262-role-ablation.mjs'

const CHUNK = 16
const contract = 'hswm-test262-native-role-replay/v1'
const json = JSON.stringify
const bytes = value => Buffer.from(json(value))
const decode = data => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
const sha = value => createHash('sha256').update(value).digest('hex')
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => json(a) === json(b)
const write = (path, value) => writeFileSync(path, json(value) + '\n', { flag: 'wx', mode: 0o600 })
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const schemaVersion = 'hswm:test262:scoped-parse:v1'
const journalLineageId = 'journal:test262-scoped-parse'
const owner = 'owner:test262-runtime'
const sourceOwner = 'owner:test262-source'
const authorizationRef = 'authorization:test262-syntax-probe'
const scope = 'scope:test262-syntax-probe'
const targetType = 'hswm:semantic-program:target'
const roleType = 'hswm:semantic:role'
const relationKind = 'semantic_relation'
const sourceKind = 'semantic_participant'
const programKind = 'semantic_program'
const cell = { base_url: 'https://fixture.invalid/v1', model: 'local-node-parse-probe', max_tokens: 64 }
const input = { programUid: 'program:batch', maximumDepth: 0, maximumSteps: CHUNK,
  kernels: { 'kernel:node-parse': cell } }
const schema = {
  _tag: 'HSWMCanonicalSchemaV2', contractVersion: 'hswm-canonical-schema-contract/v2', schemaVersion,
  scientificStatus: 'UNJUDGED', bootstrapTrustStatement: 'Local compile-only Node probe of exact Test262 inputs.',
  owners: [{ address: owner, obligation: 'Owns the parser role relation and program.' },
    { address: sourceOwner, obligation: 'Owns the exact source submitted for parsing.' }],
  kinds: [
    { kind: sourceKind, form: 'ENTITY', revisionPolicy: 'SINGLETON',
      allowedOwners: [owner, sourceOwner], minimumArity: 0, referenceContracts: [] },
    { kind: relationKind, form: 'RELATION', revisionPolicy: 'SINGLETON',
      allowedOwners: [owner], minimumArity: 3, referenceContracts: [{ referenceType: roleType,
        roles: ['subject', 'context', 'evidence', 'exception'].map(role => ({
          role, minimum: role === 'exception' ? 0 : 1, maximum: 1, targetKinds: [sourceKind],
        })) }] },
    { kind: programKind, form: 'RELATION', revisionPolicy: 'SINGLETON',
      allowedOwners: [owner], minimumArity: 1, referenceContracts: [{ referenceType: targetType,
        roles: Array.from({ length: CHUNK }, (_, i) => ({ role: 'step:' + i, minimum: 0, maximum: 1, targetKinds: [relationKind] })) }] },
  ],
}

const right = result => {
  if (Either.isLeft(result)) throw new Error(result.left.detail ?? String(result.left))
  return result.right
}
const schemaBytes = right(canonicalAtomV2SchemaContentBytes(schema))
const schemaSha256 = sha(schemaBytes)
const grants = [{ authorizationRef, schemaVersion, schemaContentSha256: schemaSha256, scopes: [scope],
  allowedWriteOwners: [owner, sourceOwner] }]
const layer = (directory, readOnly) => (readOnly
  ? makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer
  : makeCanonicalAtomV2DurableRuntimeFileLayer)(directory, journalLineageId, schemaBytes, grants)

const key = atomUid => ({ schemaVersion, lineageId: 'lineage:test262', atomUid, revisionId: 0 })
const incidence = (type, role, atom) => ({ referenceType: type, role, target: atom.key })
const roleNames = Object.freeze({ default: 'context', alternate: 'evidence', override: 'exception' })
const roleFromWire = Object.freeze({ context: 'default', evidence: 'alternate', exception: 'override' })
const encodeResult = value => value.goal + ':' + value.outcome

function inputRows(report, expected) {
  const frozen = report.frozen
  need(report.schema === 'hswm-test262-role-model-preparation/v1' && frozen.plan.providerCalls === 0 &&
    sha(json(frozen.plan)) === frozen.planSha256 && /^[a-f0-9]{64}$/u.test(expected), 'Invalid offline effect preparation')
  const groups = new Map()
  const list = frozen.plan.requests.map((row, i) => {
    const target = frozen.plan.comparison[i]
    need(row.slot === i && target.slot === i && row.requestSha256 === target.requestSha256 &&
      sha(row.requestBytes) === row.requestSha256 && arms.includes(row.arm), 'Frozen request/evaluation join changed')
    const message = JSON.parse(row.requestBytes).messages[0].content
    const packet = JSON.parse(message.slice(message.indexOf('\n') + 1))
    const sourceSha256 = sha(packet.source)
    const cue = frozen.plan.cues.find(item => item.id === row.caseId)
    need(packet.contract === 'parse-goal-incidence/v1' && sourceSha256 === cue?.presentationSha256 &&
      selectedGoal(packet) === target.assigned.goal, 'Frozen model packet or source changed')
    const previous = groups.get(row.caseId)
    if (previous) {
      need(previous.sha === sourceSha256 && !previous.arms.has(row.arm), 'Arms changed source or appeared twice')
      previous.arms.add(row.arm)
    } else groups.set(row.caseId, { sha: sourceSha256, arms: new Set([row.arm]) })
    return { ...row, packet, sourceSha256, reference: target.reference, assigned: target.assigned }
  })
  need(list.length === 204 && groups.size === 51 && [...groups.values()].every(item => item.arms.size === arms.length),
    'The native replay requires the complete frozen cohort')
  return list
}

const stageAtom = (rt, uid, kind, responsibilityOwner, mediaType, body, origin, references = []) =>
  rt.stageContent(mediaType, body).pipe(Effect.map(content => ({
    _tag: 'CanonicalAtomV2', contractVersion: 'hswm-canonical-atom/v2', key: key(uid), kind, responsibilityOwner,
    content, provenance: { mode: 'BOOTSTRAP', evidenceSha256: origin, sourceRef: null }, lifecycle: 'ADMITTED', references,
  })))

function parseFrame(frame) {
  const subject = frame.roles.find(role => role.role === 'subject')
  need(subject && sha(subject.contentUtf8) === subject.contentSha256, 'Executed subject differs from exact source bytes')
  const roles = frame.roles.filter(role => role.role !== 'subject')
  const packet = { contract: 'parse-goal-incidence/v1', source: subject.contentUtf8,
    incidences: roles.map(role => ({ role: roleFromWire[role.role], value: role.contentUtf8 })) }
  const exceptions = roles.filter(role => role.role === 'exception').map(role => role.key.atomUid)
  need(same(exceptions, frame.relation.semantic.exceptionRefs), 'Exception identities differ from executed roles')
  const goal = selectedGoal(packet)
  let outcome
  try {
    if (goal === 'Module') new vm.SourceTextModule(packet.source)
    else new vm.Script(packet.source)
    outcome = 'PARSED'
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    outcome = 'SyntaxError'
  }
  return { packet, goal, outcome }
}

const runBatch = (group, origin) => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const writes = [], goals = new Map(), documents = new Map(), relations = []
  for (const value of ['Script', 'Module', 'alternate']) {
    const item = yield* stageAtom(rt, 'goal:' + value, sourceKind, owner, 'text/plain', Buffer.from(value), origin)
    writes.push(item)
    goals.set(value, item)
  }
  for (const row of group) {
    let doc = documents.get(row.caseId)
    if (!doc) {
      doc = yield* stageAtom(rt, 'source:' + row.caseId, sourceKind, sourceOwner, 'text/plain', Buffer.from(row.packet.source), row.sourceSha256)
      need(doc.content.sha256 === row.sourceSha256, 'Committed source no longer matches the frozen input')
      documents.set(row.caseId, doc)
      writes.push(doc)
    }
    const references = [incidence(roleType, 'subject', doc), ...row.packet.incidences.map(({ role, value }) =>
      incidence(roleType, roleNames[role], goals.get(value)))]
    const exceptions = references.filter(ref => ref.role === 'exception').map(ref => ref.target.atomUid)
    const relation = yield* stageAtom(rt, 'relation:' + row.slot, relationKind, owner, HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE,
      bytes({ semanticText: 'Compile only under the parse goal supplied by the typed roles.',
        disposition: 'local-parse-probe', uncertainty: 'not-evaluated', exceptionRefs: exceptions, trace: null, outcome: null }),
      row.requestSha256, references)
    writes.push(relation)
    relations.push(relation)
  }
  const steps = group.map((row, index) => ({
    role: 'step:' + index, event: 'test262:slot:' + row.slot, kernelId: 'kernel:node-parse', opcode: 'LLM_SEMANTIC_PREDICT_V1',
  }))
  const program = yield* stageAtom(rt, input.programUid, programKind, owner, 'application/vnd.hswm.semantic-program-v1+json',
    bytes({ contract: 'hswm-semantic-program/v1', steps }), origin,
    relations.map((relation, index) => incidence(targetType, steps[index].role, relation)))
  writes.push(program)
  const admitted = yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(schemaSha256, {
    _tag: 'CommitCanonicalAtomsV2', contractVersion: 'hswm-canonical-transition/v2',
    transitionId: 'test262:bootstrap', expectedStateRevision: 0, schemaVersion, actorClaim: 'fixture:test262',
    authorizationRef, scope, decidedAt: '2026-11-23T00:00:00.000Z', traceRef: null,
    readSet: [], writes, provenanceSha256: origin,
  }, writes.map(atom => ({ key: atom.key, payload: atom.content, envelope: right(describeCanonicalAtomV2Envelope(atom)) }))))
  const { scope: hostScope, scopeSha256 } = yield* describeComposedSemanticProgramScope(input)
  const hostGrants = hostScope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
    owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens,
  })))
  const posts = []
  const http = { postJson: request => Effect.sync(() => {
    const row = group[posts.length]
    need(row !== undefined, 'Unexpected or repeated transport callback')
    const wire = decode(request.body)
    const frame = JSON.parse(JSON.parse(wire).messages[0].content).frame
    const result = parseFrame(frame)
    need(frame.event === 'test262:slot:' + row.slot && same(result.packet, row.packet),
      'Native scope changed the exact frozen source or ordered incidence')
    need(result.goal === row.assigned.goal && result.outcome === row.assigned.outcome, 'Published parse reference drifted')
    const response = json({ choices: [{ message: { content: json({
      prediction: encodeResult(result), uncertainty: 'compiled-by-node-vm',
    }) } }] })
    posts.push({ wire, wireSha256: sha(wire), responseSha256: sha(response),
      nativeWireBytes: Buffer.byteLength(wire), prediction: encodeResult(result) })
    return Buffer.from(response)
  }) }
  const refused = yield* Effect.either(runScopedComposedSemanticProgram({ ...input, http,
    authorization: { scopeSha256, grants: hostGrants.filter(grant => grant.owner !== sourceOwner) } }))
  need(Either.isLeft(refused) && refused.left.code === 'COMPOSITION_SCOPE_DENIED' && posts.length === 0,
    'Missing source-owner grant did not stop every transport')
  const execution = yield* runScopedComposedSemanticProgram({ ...input, http,
    authorization: { scopeSha256, grants: hostGrants } })
  need(execution.traces.length === group.length && posts.length === group.length, 'Unexpected dispatch count')
  const results = yield* Effect.forEach(execution.traces, (leaf, index) => Effect.gen(function* () {
    const row = group[index], post = posts[index]
    need(leaf.trace.prediction === post.prediction && same(leaf.path, hostScope.leaves[index].path), 'Stored prediction or scope path changed')
    const expected = encodeResult(row.reference)
    const outcome = yield* stageLlmSemanticOutcome(rt, leaf.trace, expected, 'test262:published-parse:' + row.sourceSha256)
    return {
      slot: row.slot, caseId: row.caseId, arm: row.arm, sourceSha256: row.sourceSha256,
      plannedRequestSha256: row.requestSha256, path: leaf.path, target: leaf.target,
      trace: leaf.trace, outcome, matchesPublished: expected === post.prediction,
      responseSha256: post.responseSha256, wire: post.wire, wireSha256: post.wireSha256, nativeWireBytes: post.nativeWireBytes,
    }
  }))
  const final = yield* rt.snapshot
  need(same(admitted.state.journalHead, final.journalHead), 'A read-only scoped run changed the canonical journal')
  return { pid: process.pid, journalHead: final.journalHead, scopeSha256,
    schemaSha256, sourceOwnerDenial: 'COMPOSITION_SCOPE_DENIED', results }
})

const verifyBatch = receipt => Effect.gen(function* () {
  const rt = yield* CanonicalAtomV2DurableRuntime
  const snapshot = yield* rt.snapshot
  need(same(snapshot.journalHead, receipt.journalHead), 'Reopened journal head differs')
  const planned = yield* describeComposedSemanticProgramScope(input)
  need(planned.scopeSha256 === receipt.scopeSha256, 'Reopened scoped plan differs')
  for (const [index, item] of receipt.results.entries()) {
    const leaf = planned.scope.leaves[index]
    const frame = yield* readLlmSemanticFrame(rt, item.target.atomUid, item.trace.event)
    need(frame.frameSha256 === leaf.frameSha256 && same(leaf.path, item.path) &&
      sha(item.wire) === item.wireSha256, 'Reopened leaf or captured wire differs')
    const trace = yield* readLlmSemanticTraceForFrame(rt, item.trace.traceContent, {
      target: item.target, event: item.trace.event, frameSha256: frame.frameSha256,
      frameContentSha256: sha(json(frame)), cell, wireBody: Buffer.from(item.wire),
    })
    const parsed = parseFrame(frame)
    need(trace.traceSha256 === item.trace.traceSha256 && trace.prediction === encodeResult(parsed) &&
      sha(parsed.packet.source) === item.sourceSha256, 'Reopened response or byte source differs')
    const out = yield* rt.readContent(item.outcome.outcomeContent)
    const saved = JSON.parse(decode(out))
    need(sha(out) === item.outcome.outcomeContent.sha256 && saved.traceSha256 === trace.traceSha256 &&
      saved.predictionSha256 === trace.predictionSha256 && saved.observed === item.outcome.observed &&
      saved.source === 'test262:published-parse:' + item.sourceSha256 &&
      (saved.observed === trace.prediction) === item.matchesPublished, 'Reopened observation differs from its trace')
  }
  return { pid: process.pid, observed: receipt.results.length, scopeSha256: receipt.scopeSha256,
    journalHeadSha256: snapshot.journalHead.sha256 }
})

const runEffect = (effect, directory, readOnly = false) =>
  Effect.runPromise(effect.pipe(Effect.provide(layer(directory, readOnly)), Effect.provide(NodePosixServicesLive)))

async function main([command, source, expected, output]) {
  need(typeof vm.SourceTextModule === 'function', 'Run Node with --experimental-vm-modules')
  if (command === 'verify-batch' && source && expected && !output) {
    process.stdout.write(json(await runEffect(verifyBatch(read(expected)), source, true)) + '\n')
    return
  }
  need(command === 'run' && source && expected && output,
    'Usage: test262-native-role-replay.mjs run EVIDENCE SHA256 NEW_DIRECTORY | verify-batch STORE RECEIPT')
  const evidence = readFileSync(source)
  need(sha(evidence) === expected, 'Offline preparation evidence hash differs')
  const rows = inputRows(JSON.parse(decode(evidence)), expected)
  const root = resolve(output)
  mkdirSync(root, { mode: 0o700 })
  const batches = []
  for (let start = 0; start < rows.length; start += CHUNK) {
    const directory = join(root, 'batch-' + start)
    mkdirSync(directory, { mode: 0o700 })
    const receipt = await runEffect(runBatch(rows.slice(start, start + CHUNK), expected), directory)
    const path = join(directory, 'probe-receipt.json')
    write(path, receipt)
    const reopened = JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--experimental-vm-modules',
      fileURLToPath(import.meta.url), 'verify-batch', directory, path], { encoding: 'utf8', timeout: 30_000 }))
    need(reopened.pid !== process.pid && reopened.observed === receipt.results.length, 'Reopen did not verify every executed slot')
    batches.push({ start, receipt, reopened })
    process.stderr.write('Verified native slots ' + start + ' through ' + (start + reopened.observed - 1) + '\n')
  }
  const all = batches.flatMap(batch => batch.receipt.results)
  need(all.length === rows.length && new Set(all.map(item => item.slot)).size === rows.length &&
    new Set(all.map(item => item.trace.traceSha256)).size === rows.length, 'Dispatch slots or trace identities were lost')
  const metrics = arms.map(arm => {
    const measured = all.filter(row => row.arm === arm)
    return { arm, count: measured.length, referenceCorrect: measured.filter(row => row.matchesPublished).length,
      nativeWireBytes: measured.reduce((sum, row) => sum + row.nativeWireBytes, 0) }
  })
  const report = { contract, status: 'LOCAL_NATIVE_ROLE_REPLAY_VERIFIED', evidenceSha256: expected,
    node: process.version, externalModelCalls: 0, batches, metrics, totalSlots: all.length }
  write(join(root, 'report.json'), report)
  process.stdout.write(json({ status: report.status, totalSlots: all.length, metrics }) + '\n')
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(String(error.stack ?? error) + '\n')
  process.exitCode = 2
})

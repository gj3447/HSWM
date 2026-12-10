#!/usr/bin/env node
import { createHash } from "node:crypto"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { Effect, Either, Schema } from "effect"
import { compileProgramEither, judge, observeChoicesEither } from "./bhgman-program.js"
import { BoundedSubprocess, PosixFileSystem } from "./effect-posix-services.js"
import { refuse, runArgvProcessMain } from "./effect-process-main.js"
import { observeFeatureSupport, observeRecovery } from "./bhgman-recovery.js"
import { queryKgBundle } from "./native-kg-standards.js"
import { compileKgBundle, decodeKgBundleSource } from "./native-kg-bundle-domain.js"
import { workspaceNodeSource } from "./workspace-navigation-domain.js"
import { readWorkspaceNodeSource, resolveWorkspaceAnchor } from "./workspace-navigation-runtime.js"
import { readWorkspaceFile, readWorkspaceManifest, runWorkspaceCli } from "./workspace-cli.js"

const installed = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..")
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const usage = "hswm-bhgman run PROGRAM [--checkout PROGRAM_CHECKOUT] [--hswm TRUSTED_LOCAL_HSWM]"
const validation = Schema.Struct({ conforms: Schema.Literal(true), worktreeBindingsMatch: Schema.Literal(true),
  selectedSources: Schema.Array(Schema.Struct({ id: Schema.String, bundle: Schema.String, sha256: Schema.String })) })
const guard = <A>(f: () => A) => Effect.try({ try: f, catch: error => refuse(error instanceof Error ? error.message : String(error)) })
const report = (body: unknown, exitCode: number) => ({ stdout: JSON.stringify(body, null, 2) + "\n", exitCode })

export const runBhgman = (argv: readonly string[]) => Effect.gen(function* () {
  const args = yield* guard(() => parseArgs({ args: [...argv], allowPositionals: true, strict: true,
    options: { checkout: { type: "string" }, hswm: { type: "string" }, help: { type: "boolean" } } }))
  if (args.values.help) return { stdout: usage + "\nEvaluate a registered graph program using local evidence. No model call or shared policy write.\n", exitCode: 0 }
  const [command, name] = args.positionals
  if (command !== "run" || !name || args.positionals.length !== 2) return yield* Effect.fail(refuse(usage))
  const fs = yield* PosixFileSystem
  const checkout = yield* fs.realpath(resolve(args.values.checkout ?? process.cwd()), "bhgman-workspace")
  const runtime = resolve(args.values.hswm ?? installed)
  const verify = yield* runWorkspaceCli(["validate", "bhgman", "--checkout", checkout])
  if (verify.exitCode !== 0) return yield* Effect.fail(refuse("invalid graph or role ownership"))
  const checked = yield* guard(() => Schema.decodeUnknownSync(validation)(JSON.parse(verify.stdout)))
  const primary = checked.selectedSources.find(s => s.id === "bhgman")
  if (!primary) return yield* Effect.fail(refuse("missing validated program bundle"))
  const bounded = (path: string, maximumBytes = 1_048_576) =>
    fs.readRegularBounded(path, { maximumBytes, minimumBytes: 1, operation: "bhgman-local-read" })
  const raw = yield* readWorkspaceFile(checkout, primary.bundle)
  const source = yield* decodeKgBundleSource({ sourceId: primary.id, rawBytes: raw, sha256: primary.sha256 })
  const query = yield* runWorkspaceCli(["query", "bhgman", "program", "--checkout", checkout])
  const rows = yield* guard((): unknown => JSON.parse(query.stdout))
  const program = yield* compileProgramEither(rows, name, source.bundle).pipe(Effect.mapError(error => refuse(error.message)))
  if (source.sha256 !== program.revision) return yield* Effect.fail(refuse("program revision changed after validation"))
  const localRead = (path: string) => readWorkspaceFile(checkout, path, 1_048_576)
  const read = (uid: string) => readWorkspaceNodeSource(source.bundle, uid, localRead)
  const config = program.recovery
  const acquired = yield* Effect.either(Effect.gen(function* () {
    if (!config?.dataAnchorUid) return { basis: yield* read(program.knowledgeUid), routed: null }
    const manifest = yield* readWorkspaceManifest(checkout)
    const entry = manifest.entries.find(candidate => candidate.id === primary.id)
    if (!entry || entry.bundle !== primary.bundle) return yield* Effect.fail(refuse("program entry changed during acquisition"))
    const { targetEntry, selected, target } = yield* resolveWorkspaceAnchor(manifest, entry, source.bundle, config.dataAnchorUid, localRead)
    const projection = yield* workspaceNodeSource(source.bundle, config.dataUid).pipe(Either.mapLeft(error => refuse(error.message)))
    if (selected.bundle !== projection.path || target.sha256 !== projection.sha256)
      return yield* Effect.fail(refuse("routed graph differs from the program's observation source"))
    const expected = yield* workspaceNodeSource(source.bundle, program.knowledgeUid).pipe(Either.mapLeft(error => refuse(error.message)))
    const basis = yield* readWorkspaceNodeSource(target.bundle, config.dataAnchorUid, localRead)
    if (basis.source.sha256 !== expected.sha256 || basis.source.path !== expected.path)
      return yield* Effect.fail(refuse("routed node does not bind the program's required evidence"))
    const hop = { relation: "READS_SOURCE_NODE", entry: targetEntry.id, sourceId: selected.id, bundle: selected.bundle,
      bundleSha256: target.sha256, uid: basis.source.uid, authority: basis.source.authority }
    return { basis, routed: { hop, rawBytes: target.rawBytes } }
  }))
  if (acquired._tag === "Left") {
    if (!config) return yield* Effect.fail(acquired.left)
    return report({ schema: "hswm-bhgman-judgment/v1", program: program.name, programUid: program.uid,
      programSha256: program.revision, scope: program.scope, executor: program.executor, judge: program.judge, observer: program.observer,
      monitor: program.monitor, referenceSha256: program.reference, referenceRead: null, observation: null,
      verdict: "RECHECK", reason: acquired.left.detail }, 1)
  }
  const { basis, routed } = acquired.right
  const referenceRead = { relation: "USES_KNOWLEDGE", uid: program.knowledgeUid, path: basis.source.path,
    sha256: basis.source.sha256, byteLength: basis.bytes.byteLength, ...(routed ? { via: routed.hop } : {}) }
  if (config) {
    const base = { schema: "hswm-bhgman-judgment/v1", program: program.name, programUid: program.uid,
      programSha256: program.revision, scope: program.scope, executor: program.executor, judge: program.judge,
      observer: program.observer, monitor: program.monitor, archiveSha256: program.archive,
      referenceSha256: program.reference, referenceRead, goal: config.goal, treatment: config.treatment, control: config.control }
    const parse = (bytes: Uint8Array) => guard((): unknown => JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes)))
    const checkedRecovery = yield* Effect.either(Effect.gen(function* () {
      const cohort = yield* read(config.cohortUid)
      const data = routed ? { source: { sha256: routed.hop.bundleSha256 }, bytes: routed.rawBytes } : yield* read(config.dataUid)
      const querySource = yield* read(config.queryUid)
      const graph = yield* compileKgBundle([{ sourceId: routed?.hop.sourceId ?? "syntax-adaptation", rawBytes: data.bytes, sha256: data.source.sha256 }])
      const values = yield* queryKgBundle(graph, new TextDecoder().decode(querySource.bytes))
      const execution = { capability: program.controller, querySha256: querySource.source.sha256, dataSha256: data.source.sha256,
        populationSha256: cohort.source.sha256, outputSha256: hash(Buffer.from(JSON.stringify(values))) }
      const receipt = yield* parse(basis.bytes), population = yield* parse(cohort.bytes)
      const observed = yield* observeRecovery(values, receipt, population, cohort.source.sha256, config)
        .pipe(Effect.mapError(error => refuse(error.message)))
      return { execution, observed, graph, receipt, population }
    }))
    if (checkedRecovery._tag === "Left") return report({ ...base, verdict: "RECHECK", observation: null, reason: checkedRecovery.left.detail }, 1)
    const { execution, observed, graph, receipt, population } = checkedRecovery.right
    const decision = judge(program, observed)
    const judgment = { ...base, execution, observation: observed, ...decision }
    if (decision.verdict !== "HOLD") return report(judgment, decision.verdict === "PROCEED" ? 0 : 1)
    const follow = yield* Effect.either(Effect.gen(function* () {
      const query = yield* read(config.followUp.toolUid), training = yield* read(config.followUp.trainingUid)
      const rows = yield* queryKgBundle(graph, new TextDecoder().decode(query.bytes))
      const result = yield* observeFeatureSupport(rows, yield* parse(training.bytes), training.source.sha256, population, receipt, config.goal)
        .pipe(Effect.mapError(error => refuse(error.message)))
      return { status: "OBSERVED", querySha256: query.source.sha256, trainingSha256: training.source.sha256,
        outputSha256: hash(Buffer.from(JSON.stringify(rows))), ...result }
    }))
    return report({ ...judgment, followUp: { id: config.followUp.id, ...(follow._tag === "Right" ? follow.right :
      { status: "RECHECK", reason: follow.left.detail }) } }, 1)
  }
  // The host owns the launcher. Graph values may select its capability, never a path or command.
  const folder = "_research/w_recovery_causality_v1"
  for (const file of ["native_replay.py", "native_reward.mjs"]) {
    const path = folder + "/" + file
    const binding = source.bundle.artifact_bindings.find(b => b.path === path)
    const local = yield* bounded(join(installed, path))
    if (!binding || hash(local.bytes) !== binding.sha256) return yield* Effect.fail(refuse("installed controller differs from selected tool"))
  }
  const sub = yield* BoundedSubprocess
  const run = yield* sub.observe({ argv: ["python3", "-B", join(installed, folder, "native_replay.py"),
    "--hswm", runtime, "--observe"], cwd: installed, environment: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" },
    timeoutMs: 30_000, maximumOutputBytes: 1_048_576, killProcessGroup: true })
  const execution = { capability: program.controller, exitCode: run.exitCode, timedOut: run.timedOut,
    truncated: run.outputTruncated, launchError: run.launchError, outputSha256: hash(run.stdout) }
  const base = { schema: "hswm-bhgman-judgment/v1", program: program.name, programUid: program.uid, programSha256: program.revision,
    scope: program.scope, executor: program.executor, judge: program.judge, observer: program.observer,
    archiveSha256: program.archive, referenceSha256: program.reference, referenceRead, execution, monitor: program.monitor }
  if (run.exitCode !== 0 || run.timedOut || run.outputTruncated || run.launchError !== null)
    return report({ ...base, observation: null, verdict: "RECHECK", reason: "controller did not complete" }, 1)
  const readback = yield* Effect.either(Effect.gen(function* () {
    const value = yield* guard((): unknown => JSON.parse(new TextDecoder().decode(run.stdout)))
    const reference = yield* guard((): unknown => JSON.parse(new TextDecoder().decode(basis.bytes)))
    return yield* observeChoicesEither(value, reference, program.archive).pipe(Effect.mapError(error => refuse(error.message)))
  }))
  if (readback._tag === "Left") return report({ ...base, observation: null, verdict: "RECHECK", reason: readback.left.detail }, 1)
  const result = judge(program, readback.right)
  return report({ ...base, observation: readback.right, ...result }, result.verdict === "PROCEED" ? 0 : 1)
}).pipe(Effect.mapError(e => refuse(e.detail)))

if (import.meta.main) process.exitCode = await runArgvProcessMain({ program: runBhgman, describeFailure: e => e.detail }, process.argv.slice(2))

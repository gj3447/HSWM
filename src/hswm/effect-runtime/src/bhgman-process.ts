#!/usr/bin/env node
import { createHash } from "node:crypto"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { Effect, Schema } from "effect"
import { compileProgramEither, judge, observeChoicesEither } from "./bhgman-program.js"
import { BoundedSubprocess, PosixFileSystem } from "./effect-posix-services.js"
import { refuse, runArgvProcessMain } from "./effect-process-main.js"
import { decodeKgBundleSource } from "./native-kg-bundle-domain.js"
import { readWorkspaceNodeSource } from "./workspace-navigation-runtime.js"
import { readWorkspaceFile, runWorkspaceCli } from "./workspace-cli.js"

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
  if (args.values.help) return { stdout: usage + "\nRuns one local in-memory W replay. No model call or shared policy write.\n", exitCode: 0 }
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
  // The host owns the launcher. Graph values may select its capability, never a path or command.
  const folder = "_research/w_recovery_causality_v1"
  for (const file of ["native_replay.py", "native_reward.mjs"]) {
    const path = folder + "/" + file
    const binding = source.bundle.artifact_bindings.find(b => b.path === path)
    const local = yield* bounded(join(installed, path))
    if (!binding || hash(local.bytes) !== binding.sha256) return yield* Effect.fail(refuse("installed controller differs from selected tool"))
  }
  const basis = yield* readWorkspaceNodeSource(source.bundle, program.knowledgeUid,
    path => readWorkspaceFile(checkout, path, 1_048_576))
  const referenceRead = { relation: "USES_KNOWLEDGE", uid: basis.source.uid, path: basis.source.path,
    sha256: basis.source.sha256, byteLength: basis.bytes.byteLength }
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

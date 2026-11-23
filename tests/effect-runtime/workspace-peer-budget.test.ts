import { execFile } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/src/effect-posix-filesystem.js"
import { kgSha256 } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { createWorkspacePeerBudget, openWorkspacePeerBudget, workspacePeerFilePin } from "../../src/hswm/effect-runtime/src/workspace-peer-budget.js"
import { prepareWorkspacePeerRead } from "../../src/hswm/effect-runtime/src/workspace-peer-read.js"

const body = "independent evidence"
const file = { path: "docs/observed.md", url: "https://scoped-peer.example/docs/observed.md",
  sha256: kgSha256(body), byteLength: Buffer.byteLength(body) }
const plan = { contract: "hswm-workspace-peer-budget/v1", scopeSha256: "1".repeat(64),
  maximumReadBytes: file.byteLength, maximumRequests: 3,
  files: [{ fileSha256: workspacePeerFilePin(file), byteLength: file.byteLength }] }
const exec = promisify(execFile)
const dist = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist")
const effectModule = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js")
const worker = `
import { existsSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Effect } from ${JSON.stringify(effectModule)};
import { prepareWorkspacePeerRead } from ${JSON.stringify(join(dist, "workspace-peer-read.js"))};
import { openWorkspacePeerBudget } from ${JSON.stringify(join(dist, "workspace-peer-budget.js"))};
import { NodePosixFileSystem, PosixFileSystem } from ${JSON.stringify(join(dist, "effect-posix-filesystem.js"))};
const { directory, plan, body, file, mode, race, id } = JSON.parse(process.argv[1]);
const fs = race ? { ...NodePosixFileSystem, linkNoReplace: (...args) => Effect.gen(function* () {
  yield* Effect.promise(async () => {
    writeFileSync(join(race, id), "", { flag: "wx" });
    const deadline = Date.now() + 5000;
    while (!(existsSync(join(race, "one")) && existsSync(join(race, "two")))) {
      if (Date.now() >= deadline) throw new Error("Reservation race did not reach the shared publication boundary");
      await new Promise(resolve => setTimeout(resolve,20));
    }
  });
  return yield* NodePosixFileSystem.linkNoReplace(...args);
}) } : NodePosixFileSystem;
const result = await Effect.runPromise(Effect.either(Effect.gen(function* () {
  const budget = yield* openWorkspacePeerBudget(directory, plan);
  const { read } = yield* prepareWorkspacePeerRead([file], {
    timeoutMs: 3000, authorize: () => Effect.void, reserve: budget.reserve,
    fetch: async () => {
      writeSync(1, "GET\\n");
      if (mode === "interrupt") process.exit(78);
      return new Response(body);
    }
  });
  return yield* read(file.path, 16777216);
}).pipe(Effect.provideService(PosixFileSystem,fs))));
if (result._tag === "Left") {
  console.error(result.left.detail ?? String(result.left));
  process.exitCode = 2;
}
`
const invoke = async (directory: string, mode: string, race?: string, id?: string) => {
  try {
    const outcome = await exec(process.execPath, ["--input-type=module", "-e", worker,
      JSON.stringify({ directory, mode, race, id, plan, body, file })], { timeout: 15000, env: {} })
    return { status: 0, stdout: outcome.stdout, stderr: outcome.stderr }
  } catch (error) {
    const result = error as { code: unknown; stdout: string; stderr: string }
    return { status: result.code, stdout: result.stdout, stderr: result.stderr }
  }
}
const local = <A, E>(effect: Effect.Effect<A, E, import("../../src/hswm/effect-runtime/src/effect-posix-filesystem.js").PosixFileSystem>) =>
  Effect.runPromise(effect.pipe(Effect.provide(NodePosixFileSystemLive)))

it("charges a terminated client before dispatch and keeps the charge after process restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-budget-interruption-"))
  try {
    const directory = join(root, "budget")
    await local(createWorkspacePeerBudget(directory, plan))
    const first = await invoke(directory, "interrupt")
    expect(first).toMatchObject({ status: 78, stdout: "GET\n" })
    const second = await invoke(directory, "read")
    expect(second).toMatchObject({ status: 2, stdout: "" })
    expect(second.stderr).toContain("Stored workspace peer read budget is exhausted")
    const stored = await local(openWorkspacePeerBudget(directory, plan))
    expect(await Effect.runPromise(stored.inspect())).toMatchObject({ bytes: file.byteLength, requests: 1,
      remainingBytes: 0, remainingRequests: 2 })
    if (process.env["HSWM_WORKSPACE_BUDGET_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "WORKSPACE_BUDGET_INTERRUPTION", firstExit: first.status,
        restartExit: second.status, chargedBytes: file.byteLength }))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 20000)

it("lets only one process publish the remaining budget slot", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-budget-race-"))
  try {
    const directory = join(root, "budget"), race = join(root, "race")
    mkdirSync(race, { mode: 0o700 })
    await local(createWorkspacePeerBudget(directory, plan))
    const candidates = await Promise.all([invoke(directory, "read", race, "one"), invoke(directory, "read", race, "two")])
    const success = candidates.filter(result => result.status === 0)
    const refused = candidates.filter(result => result.status === 2)
    expect(success).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect(success[0]!.stdout).toBe("GET\n")
    expect(refused[0]!.stdout).toBe("")
    expect(refused[0]!.stderr).toContain("advanced concurrently")
    const stored = await local(openWorkspacePeerBudget(directory, plan))
    expect(await Effect.runPromise(stored.inspect())).toMatchObject({ requests: 1, remainingBytes: 0 })
    if (process.env["HSWM_WORKSPACE_BUDGET_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "WORKSPACE_BUDGET_RACE", contenders: 2, getAttempts: success.length, refused: refused.length }))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 20000)

it("refuses changes in scope, record contents and the selected file pin before GET", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-budget-changes-"))
  try {
    const directory = join(root, "budget")
    const expanded = { ...plan, maximumReadBytes: 2 * file.byteLength }
    await local(createWorkspacePeerBudget(directory, expanded))
    for (const drift of [plan, { ...expanded, scopeSha256: "2".repeat(64) }]) {
      const changed = await local(Effect.either(openWorkspacePeerBudget(directory, drift)))
      expect(changed).toMatchObject({ _tag: "Left", left: { detail: "Workspace peer budget registration changed" } })
    }
    const budget = await local(openWorkspacePeerBudget(directory, expanded))
    let calls = 0
    const port = await Effect.runPromise(prepareWorkspacePeerRead([{ ...file, sha256: "a".repeat(64) }], {
      authorize: () => Effect.void, reserve: budget.reserve, timeoutMs: 3000,
      fetch: async () => { calls++; return new Response(body) }
    }))
    expect(await Effect.runPromise(Effect.either(port.read(file.path)))).toMatchObject({ _tag: "Left", left: {
      detail: "Workspace peer file is outside the registered budget"
    } })
    await Effect.runPromise(budget.reserve(file))
    await Effect.runPromise(budget.reserve(file))
    const path = join(directory, "2.json")
    const raw = JSON.parse(readFileSync(path, "utf8"))
    chmodSync(path, 0o600)
    writeFileSync(path, JSON.stringify({ ...raw, previousSha256: "0".repeat(64) }))
    chmodSync(path, 0o400)
    expect(await Effect.runPromise(Effect.either(budget.inspect()))).toMatchObject({ _tag: "Left", left: {
      detail: "Workspace peer reservation does not match its scope, predecessor or budget"
    } })
    expect(calls).toBe(0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

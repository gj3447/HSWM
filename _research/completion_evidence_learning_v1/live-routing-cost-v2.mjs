#!/usr/bin/env node
/**
 * Fresh-cohort entrypoint for live routing-cost studies.
 *
 * v1 remains immutable because it is evidence from the interrupted cohort.
 * v2 patches only a newly created, pre-inference plan.  It binds the
 * evaluator required by direct evaluation before v1 can initialize or call
 * the provider.
 */
import { createHash } from "node:crypto"
import { readFile, readdir, rename, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { judgmentProtocol } from "./judgment-domain.mts"

const here = fileURLToPath(import.meta.url)
const v1 = resolve(dirname(here), "live-routing-cost.mjs")
const arms = ["always_reasoned", "fixed_router"]
export const canonicalEvaluator = judgmentProtocol.evaluator
export const shortEvaluator = "SCIFACT_REFERENCE_AND_SHORT_CODE/v1"

const encoded = value => JSON.stringify(value, null, 2) + "\n"
const digest = value => createHash("sha256").update(value).digest("hex")

export const patchNewPlan = (rootPlan, access, childPlans) => {
  if (rootPlan?.contract !== "hswm-live-routing-cost/v1" || access?.revoked !== false)
    throw new Error("Expected an active, newly prepared v1 plan")
  const children = {}
  for (const arm of arms) {
    const child = childPlans[arm]
    if (!child || child.contract !== rootPlan.contract || child.arm !== arm)
      throw new Error("Invalid child plan: " + arm)
    if (child.model !== undefined || child.rows?.length || child.wire?.length)
      throw new Error("Child plan is no longer untouched: " + arm)
    if (child.shortEvaluator !== shortEvaluator) throw new Error("Unexpected short evaluator: " + arm)
    children[arm] = {
      ...child,
      evaluator: canonicalEvaluator,
      shortEvaluator,
      evaluatorBinding: "CANONICAL_JUDGMENT_PROTOCOL_V5",
    }
  }
  const plan = {
    ...rootPlan,
    evaluatorBinding: canonicalEvaluator,
    children: Object.fromEntries(arms.map(arm => [arm, {
      ...rootPlan.children[arm],
      planSha256: digest(encoded(children[arm])),
    }])),
  }
  return {
    plan,
    access: { ...access, planSha256: digest(encoded(plan)), evaluatorBinding: canonicalEvaluator },
    children,
  }
}

const readJson = async path => JSON.parse(await readFile(path, "utf8"))
const atomicJson = async (path, value) => {
  const temporary = path + ".v2-" + process.pid
  await writeFile(temporary, encoded(value), { flag: "wx", mode: 0o600 })
  await rename(temporary, path)
}
const childPath = (root, arm) => resolve(root, arm, "plan.json")

const patchPreparedRoot = async root => {
  const planPath = resolve(root, "plan.json")
  const plan = await readJson(planPath)
  const accessPath = resolve(root, "access.json")
  const access = await readJson(accessPath)
  if (access.planSha256 !== digest(await readFile(planPath)) || access.expiresAt !== plan.expiresAt ||
      !(Date.now() < Date.parse(access.expiresAt)))
    throw new Error("Expired scope or changed original plan")
  const wrapperBytes = await readFile(here)
  const wrapperPin = { path: here, sha256: digest(wrapperBytes) }
  const children = Object.fromEntries(await Promise.all(arms.map(async arm => {
    const bytes = await readFile(childPath(root, arm))
    if (digest(bytes) !== plan.children[arm].planSha256) throw new Error("Changed original child plan")
    const child = JSON.parse(bytes)
    for (const name of ["rows", "wire"]) {
      const files = await readdir(resolve(root, arm, name))
      if (files.length) throw new Error("Existing provider artifacts: " + arm)
    }
    return [arm, { ...child, pins: [...child.pins, wrapperPin] }]
  })))
  const patched = patchNewPlan({ ...plan, pins: [...plan.pins, wrapperPin] }, access, children)
  await writeFile(join(root, "implementation", wrapperPin.sha256), wrapperBytes, { flag: "wx", mode: 0o600 })
  for (const arm of arms) await atomicJson(childPath(root, arm), patched.children[arm])
  await atomicJson(planPath, patched.plan)
  await atomicJson(accessPath, patched.access)
  return {
    contract: "hswm-live-routing-cost/v2",
    evaluator: canonicalEvaluator,
    rootPlanSha256: digest(encoded(patched.plan)),
  }
}

const assertV2 = async root => {
  const plan = await readJson(resolve(root, "plan.json"))
  const access = await readJson(resolve(root, "access.json"))
  const wrapperHash = digest(await readFile(here))
  if (plan.evaluatorBinding !== canonicalEvaluator || access.evaluatorBinding !== canonicalEvaluator ||
      !plan.pins?.some(pin => pin.path === here && pin.sha256 === wrapperHash) ||
      access.planSha256 !== digest(encoded(plan)))
    throw new Error("v2 evaluator root binding is absent")
  for (const arm of arms) {
    const child = await readJson(childPath(root, arm))
    if (child.evaluator !== canonicalEvaluator || child.shortEvaluator !== shortEvaluator ||
        plan.children?.[arm]?.planSha256 !== digest(encoded(child)))
      throw new Error("v2 evaluator child binding is absent: " + arm)
  }
}

const executeV1 = async (command, args) => {
  // The frozen CLI checks argv before running its main. Keep it in this process
  // so the stage clock's preloaded Undici observer sees the actual requests.
  const prior = process.argv
  process.argv = [process.execPath, v1, command, ...args]
  try {
    await import(pathToFileURL(v1).href)
  } finally {
    process.argv = prior
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, rootArg, ...rest] = process.argv.slice(2)
  const root = resolve(rootArg ?? "")
  if (!command || command === "--help") {
    console.log("live-routing-cost-v2.mjs prepare NEW_ROOT HYDRATED_SCIFACT_ROOT ARCHIVED_QUALITY_ROOT | initialize ROOT | run ROOT | check ROOT")
  } else if (command === "prepare") {
    await executeV1(command, [root, ...rest])
    if (!process.exitCode) console.log(JSON.stringify(await patchPreparedRoot(root)))
  } else if (["initialize", "run", "check"].includes(command)) {
    await assertV2(root)
    await executeV1(command, [root])
  } else {
    throw new Error("Use --help")
  }
}

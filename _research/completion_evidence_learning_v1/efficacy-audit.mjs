#!/usr/bin/env node
/** Read-only token accounting for the old pilot and a fixed-design entry point for future cohorts. */
import { readFile, readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { canonical, sha256 } from './domain.mts'
import { actualTokens } from './guards.mts'
import { assessEfficacy, claimSourceDigest, describeEfficacyDesign } from './efficacy-certificate.mts'

const usage = 'Usage: node _research/completion_evidence_learning_v1/efficacy-audit.mjs historical ARCHIVED_V3_STUDY | plan DESIGN_JSON | assess DESIGN_JSON REGISTERED_SHA256 RESULTS_JSON'
const same = (a, b) => canonical(a) === canonical(b)
const sum = values => values.reduce((total, value) => total + value, 0)
const load = async path => JSON.parse(await readFile(path, 'utf8'))
const insist = (ok, message) => { if (!ok) throw new Error(message) }

async function historical(input) {
  const root = await realpath(input)
  const bytes = await readFile(join(root, 'plan.json'))
  const plan = JSON.parse(bytes)
  const access = await load(join(root, 'access.json'))
  const planSha256 = sha256(bytes)
  insist(plan.contract === 'hswm-completion-evidence-study/v3' && plan.root === root && access.planSha256 === planSha256,
    'Expected the original v3 study plan')
  const summary = await load(join(root, 'summary.json'))
  const cases = new Map(plan.cases.map(c => [c.id, c]))
  const evaluated = new Map(plan.arms.map(arm => [arm, []]))
  const seen = new Set()
  let developmentTokens = 0
  let trainingTokens = 0
  insist(summary.rows.length === plan.schedule.length, 'Incomplete study ledger')
  for (const [index, episode] of plan.schedule.entries()) {
    const recorded = summary.rows[index]
    insist(/^[A-Za-z0-9_-]+$/.test(episode.label) && recorded.label === episode.label && recorded.arm === episode.arm &&
      recorded.caseId === episode.caseId, 'Study schedule differs from reported episode')
    const row = await load(join(root, 'rows', `${episode.label}.json`))
    const c = cases.get(episode.caseId)
    insist(c && row.label === episode.label && row.arm === episode.arm && row.caseId === episode.caseId &&
      row.mode === episode.mode && typeof row.correct === 'boolean' && row.correct === recorded.correct &&
      row.wireIds.length === row.result.hops.length && row.wireIds.length === recorded.calls, 'Archived row lacks complete observed evidence')
    let rowTokens = 0
    for (const [hop, wireId] of row.wireIds.entries()) {
      insist(Number.isSafeInteger(wireId) && wireId > 0 && !seen.has(wireId), 'Wire identities must be unique')
      seen.add(wireId)
      const response = await readFile(join(root, 'wire', `${wireId}-response.body`))
      const trace = row.result.hops[hop].result.execution.trace
      insist(sha256(response) === trace.transport.response.sha256, 'Provider response bytes differ from the native trace')
      rowTokens += actualTokens(JSON.parse(response))
    }
    insist(rowTokens === row.tokens && rowTokens === recorded.tokens, 'Reported tokens differ from provider usage')
    if (c.split === 'train') trainingTokens += rowTokens
    else if (c.split === 'dev') developmentTokens += rowTokens
    else evaluated.get(row.arm).push({ group: c.sourceId ?? 'external-measurement', correct: row.correct, tokens: rowTokens, caseId: c.id })
  }
  const responseFiles = (await readdir(join(root, 'wire'))).filter(name => /^[0-9]+-response\.body$/.test(name))
  insist(responseFiles.length === seen.size, 'Unaccounted provider response')
  const groups = [...new Set(plan.cases.filter(c => c.split === 'test').map(c => c.sourceId ?? 'external-measurement'))]
  const expectedCases = plan.cases.filter(c => c.split === 'test').map(c => c.id).sort()
  const byArm = Object.fromEntries([...evaluated].map(([arm, rows]) => {
    insist(same(rows.map(row => row.caseId).sort(), expectedCases), 'Evaluation arms differ in cases')
    const grouped = groups.map(group => rows.filter(row => row.group === group))
    const sourceGroupAccuracy = sum(grouped.map(block => sum(block.map(row => Number(row.correct))) / block.length)) / groups.length
    return [arm, { correct: rows.filter(row => row.correct).length, sourceGroupAccuracy, inferenceTokens: sum(rows.map(row => row.tokens)) }]
  }))
  const { frozen: parent, observations, learned } = byArm
  const marginalSavings = parent.inferenceTokens - learned.inferenceTokens
  const sources = new Map(plan.sources.map(source => [source.id, source.sourceSha256]))
  const knownExposureDigests = [...new Set(plan.cases.map(item => claimSourceDigest(item.question,
    item.sourceId === null ? null : sources.get(item.sourceId))))].sort()
  return {
    status: 'HISTORICAL_DEVELOPMENT_ACCOUNTING', planSha256, cases: expectedCases.length, sourceGroups: groups.length,
    archivedResponses: seen.size, newModelCalls: 0, byArm, knownExposureDigests,
    observedSharedDevelopmentTokens: developmentTokens, observedTrainingTokens: trainingTokens,
    learnedMinusParent: {
      sourceGroupAccuracy: learned.sourceGroupAccuracy - parent.sourceGroupAccuracy,
      inferenceTokens: -marginalSavings, inferencePlusAcquisitionTokens: trainingTokens - marginalSavings,
      equalBatchesToRecoupTrainingAtObservedInferenceDelta: marginalSavings > 0 ? Math.ceil(trainingTokens / marginalSavings) : null
    },
    learnedMinusObservations: {
      sourceGroupAccuracy: learned.sourceGroupAccuracy - observations.sourceGroupAccuracy,
      inferencePlusSharedAcquisitionTokens: learned.inferenceTokens - observations.inferenceTokens
    },
    limits: 'GROUPING IS DESCRIPTIVE; FUTURE SAVINGS ARE UNMEASURED; PROVIDER TOKENS DO NOT MEASURE WALL TIME OR OTHER RESOURCE COSTS'
  }
}

if (import.meta.main) {
  const [, , mode, path, ...args] = process.argv
  try {
    if (mode === '--help' && !path) process.stdout.write(`${usage}\n`)
    else if (mode === 'historical' && path && args.length === 0) {
      process.stdout.write(`${JSON.stringify(await historical(path))}\n`)
    } else if (mode === 'plan' && path && args.length === 0) {
      const designBytes = await readFile(path)
      const result = describeEfficacyDesign(JSON.parse(designBytes))
      process.stdout.write(`${JSON.stringify({ designSha256: sha256(designBytes), ...result })}\n`)
    } else if (mode === 'assess' && path && args.length === 2) {
      const designBytes = await readFile(path)
      insist(sha256(designBytes) === args[0], 'Current design differs from the registered digest')
      const result = assessEfficacy(JSON.parse(designBytes), args[0], await load(args[1]))
      process.stdout.write(`${JSON.stringify(result)}\n`)
    } else throw new Error(usage)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}

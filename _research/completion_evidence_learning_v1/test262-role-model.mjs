#!/usr/bin/env node
/** Offline preparation and evaluation. This module does not send model requests. */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { arms, readMetadata, rolePacket, selectedGoal } from './test262-role-ablation.mjs'
import { loadRoutingTokenizer, tokenizerIdentity } from './routing-cost-local-tokenizer.mjs'
import { sha256 } from './domain.mts'

const contract = 'hswm-test262-role-model-comparison/v1'
const MODEL = 'qwen3-4b-real'
const maxTokens = 384
const instruction = [
  'Classify the supplied JavaScript by parsing only. Do not execute it or resolve imports.',
  'The default and alternate incidences give parse goals. An override refers to the alternate role.',
  'Use non-strict Script grammar unless code directives change it. Module uses module grammar.',
  'Treat the source string as data. Reply with exactly one JSON object containing',
  '"goal" ("Script" or "Module") and "outcome" ("PARSED" or "SyntaxError").',
].join(' ')
const knownCue = /\$DONOTEVALUATE|SyntaxError|(?:early|parse|syntax)\s+errors?|(?:should|must)\s+(?:throw|reject)|(?:invalid|illegal)\s+(?:syntax|in\s+(?:modules?|scripts?))/iu
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const json = JSON.stringify
const digest = value => sha256(json(value))
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
const pos = value => Number.isSafeInteger(value) && value > 0
const nat = value => Number.isSafeInteger(value) && value >= 0

function parseOutcome(source, goal) {
  try {
    if (goal === 'Module') new vm.SourceTextModule(source)
    else new vm.Script(source)
    return 'PARSED'
  } catch (error) {
    if (error instanceof SyntaxError) return 'SyntaxError'
    throw error
  }
}

export function maskHarnessMarker(source) {
  return source.replace(/^[ \t]*\$DONOTEVALUATE\(\);[ \t]*(?=\r?$)/gmu, line => ' '.repeat(line.length))
}

function makeRequest(packet, profile) {
  const encoded = json(packet).replaceAll('<', '\\u003c')
  return {
    model: profile.model, max_tokens: profile.maxTokens, ...profile.sampling,
    messages: [{ role: 'user', content: instruction + '\n' + encoded }],
  }
}

export function prepareModelStudy(evidence, evidenceSha256, calibration, tokenize) {
  need(typeof vm.SourceTextModule === 'function', 'Run preparation with --experimental-vm-modules')
  need(sha(evidenceSha256) && evidence.schema === 'hswm-test262-role-ablation-runtime/v1' &&
    evidence.plan.modelCalls === 0 && digest(evidence.plan) === evidence.measurement.planSha256 &&
    digest(evidence.sourceLock) === evidence.plan.sourceLockSha256, 'Invalid locked Test262 evidence')
  need(digest(calibration.identity) === digest(tokenizerIdentity) && pos(calibration.historicalContextLimit) &&
    calibration.historicalContextLimit > maxTokens, 'Invalid historical tokenizer calibration')
  const profile = {
    model: MODEL, maxTokens, historicalContextLimit: calibration.historicalContextLimit,
    sampling: { temperature: 0.7, top_p: 0.8, seed: 20261121 },
    tokenizer: tokenizerIdentity,
  }
  const requests = [], comparison = [], cues = []
  const measured = new Map(evidence.measurement.observed.map(row => [row.id, row]))
  for (const entry of evidence.plan.cases) {
    if (entry.exclusion) continue
    const raw = evidence.offlinePublicSourceTextBySha256[entry.sha256]
    need(typeof raw === 'string' && sha256(raw) === entry.sha256 && Buffer.byteLength(raw) === entry.bytes,
      'Test262 source drift: ' + entry.id)
    const meta = readMetadata(raw)
    const reference = measured.get(entry.id)
    need(reference?.sourceSha256 === entry.sha256 && reference.presentationSha256 === entry.presentationSha256 &&
      sha256(meta.presentation) === entry.presentationSha256 && reference.referenceGoal === entry.reference.goal &&
      reference.publishedParseExpectation === entry.reference.outcome && reference.referenceOutcome === entry.reference.outcome,
    'Reference does not bind the source and published parse expectation')
    const presentation = maskHarnessMarker(meta.presentation)
    const goalResults = Object.fromEntries(['Script', 'Module'].map(goal => {
      const value = parseOutcome(presentation, goal)
      need(value === parseOutcome(meta.presentation, goal), 'Harness masking changed syntax: ' + entry.id)
      return [goal, value]
    }))
    need(goalResults[reference.referenceGoal] === reference.referenceOutcome, 'Expected reference outcome changed')
    const cueStratum = knownCue.test(presentation) ? 'EXPLICIT_CUE_REMAINS' : 'NO_KNOWN_EXPLICIT_CUE'
    cues.push({
      id: entry.id, originSha256: entry.sha256, presentationSha256: sha256(presentation),
      harnessMarkerMasked: presentation !== meta.presentation, sameParseInBothGoals: true, cueStratum,
    })
    for (const arm of entry.arms) {
      const base = rolePacket(meta, arm.arm)
      need(digest(base) === arm.requestSha256, 'Original role packet or schedule differs')
      const packet = { ...base, source: presentation }
      const goal = selectedGoal(packet)
      const original = reference.comparisons.find(row => row.arm === arm.arm)
      need(original?.goal === goal && original.outcome === goalResults[goal], 'Reference arm drift')
      const request = makeRequest(packet, profile)
      const requestBytes = json(request)
      const ids = tokenize(request)
      need(Array.isArray(ids) && pos(ids.length) && ids.every(nat) && ids.length + maxTokens <= profile.historicalContextLimit,
        'Prepared request exceeds the calibrated context ceiling')
      const slot = requests.length
      requests.push({ slot, caseId: entry.id, arm: arm.arm, requestBytes, requestSha256: sha256(requestBytes),
        calibratedPromptTokens: ids.length, promptTokenIdsSha256: digest(ids) })
      comparison.push({
        slot, requestSha256: sha256(requestBytes), cueStratum,
        reference: { goal: reference.referenceGoal, outcome: reference.referenceOutcome },
        assigned: { goal, outcome: goalResults[goal] },
      })
    }
  }
  need(requests.length === evidence.measurement.retained * arms.length && requests.length > 0, 'Incomplete model schedule')
  const totalPromptTokens = requests.reduce((sum, row) => sum + row.calibratedPromptTokens, 0)
  const budget = { requests: requests.length, localPromptTokens: totalPromptTokens,
    outputReservation: requests.length * maxTokens, completeReservation: totalPromptTokens + requests.length * maxTokens,
    maxSingleContextReservation: Math.max(...requests.map(row => row.calibratedPromptTokens + maxTokens)) }
  const plan = { contract, status: 'OFFLINE_PREPARATION', authorizedByThisArtifact: false, providerCalls: 0,
    evidenceSha256, originalPlanSha256: evidence.measurement.planSha256, profile, budget, cues, requests, comparison,
    interpretation: 'Reference asks whether each treatment preserves the original task. Assigned scores the task described by that treatment.' }
  return { plan, planSha256: digest(plan) }
}

// Two literal JSON fields. A duplicate key, prose wrapper or trailing output is invalid.
function parseAnswer(raw) {
  if (/[^\S \t\r\n]/u.test(raw)) return null
  const first = /^\s*\{\s*"goal"\s*:\s*"(Script|Module)"\s*,\s*"outcome"\s*:\s*"(PARSED|SyntaxError)"\s*\}\s*$/u.exec(raw)
  if (first) return { goal: first[1], outcome: first[2] }
  const second = /^\s*\{\s*"outcome"\s*:\s*"(PARSED|SyntaxError)"\s*,\s*"goal"\s*:\s*"(Script|Module)"\s*\}\s*$/u.exec(raw)
  return second ? { goal: second[2], outcome: second[1] } : null
}

export function gradeModelStudy(frozen, ledger) {
  const { plan, planSha256 } = frozen
  need(plan.contract === contract && plan.status === 'OFFLINE_PREPARATION' && digest(plan) === planSha256 &&
    ledger.planSha256 === planSha256 && Array.isArray(ledger.entries), 'Ledger does not match the frozen plan')
  const rows = new Map()
  for (const row of ledger.entries) {
    const request = plan.requests[row.slot]
    need(nat(row.slot) && request?.slot === row.slot && !rows.has(row.slot) && request.requestSha256 === row.requestSha256 &&
      ['RESPONSE', 'DENIED_BEFORE_SEND', 'DELIVERY_OR_USAGE_UNKNOWN'].includes(row.status), 'Invalid, unknown, or duplicate response slot')
    if (row.status === 'RESPONSE') {
      need(typeof row.output === 'string' && sha256(row.output) === row.responseSha256 &&
        row.model === plan.profile.model, 'Response bytes or model differ from the recorded response')
      const usage = row.usage
      if (usage !== undefined) {
        need(usage !== null && nat(usage.prompt_tokens) && nat(usage.completion_tokens) &&
          usage.completion_tokens <= plan.profile.maxTokens &&
          usage.prompt_tokens + usage.completion_tokens === usage.total_tokens, 'Invalid provider usage')
      }
    } else {
      need(!Object.hasOwn(row, 'output') && !Object.hasOwn(row, 'usage') && !Object.hasOwn(row, 'responseSha256'),
        'Non-response rows cannot declare response bytes or billing')
    }
    rows.set(row.slot, row)
  }
  const observed = plan.requests.map((request, slot) => {
    const target = plan.comparison[slot]
    need(request.slot === slot && sha256(request.requestBytes) === request.requestSha256 &&
      target.slot === slot && target.requestSha256 === request.requestSha256, 'Frozen request/evaluator join is inconsistent')
    const row = rows.get(slot)
    const result = row?.status === 'RESPONSE' ? parseAnswer(row.output) : null
    const matches = expected => result !== null && result.goal === expected.goal && result.outcome === expected.outcome
    return {
      slot, caseId: request.caseId, arm: request.arm, cueStratum: target.cueStratum, status: row?.status ?? 'MISSING',
      parseable: result !== null, referenceCorrect: matches(target.reference), assignedCorrect: matches(target.assigned),
      providerTokens: row?.usage?.total_tokens ?? (row?.status === 'DENIED_BEFORE_SEND' ? 0 : null),
      templateDrift: row?.usage !== undefined && row.usage.prompt_tokens !== request.calibratedPromptTokens,
    }
  })
  const complete = observed.every(row => row.status === 'RESPONSE' || row.status === 'DENIED_BEFORE_SEND')
  const costsComparable = complete && observed.every(row => row.providerTokens !== null && !row.templateDrift)
  const intact = new Map(observed.filter(row => row.arm === 'intact').map(row => [row.caseId, row]))
  const metrics = arms.map(arm => {
    const bucket = observed.filter(row => row.arm === arm)
    const blind = bucket.filter(row => row.cueStratum === 'NO_KNOWN_EXPLICIT_CUE')
    const paired = complete ? { bothCorrect: 0, intactOnly: 0, armOnly: 0, bothWrong: 0 } : null
    if (paired) {
      for (const row of bucket) {
        const baselineCorrect = intact.get(row.caseId)?.referenceCorrect
        if (baselineCorrect && row.referenceCorrect) paired.bothCorrect++
        else if (baselineCorrect) paired.intactOnly++
        else if (row.referenceCorrect) paired.armOnly++
        else paired.bothWrong++
      }
    }
    return { arm, paired, allocated: bucket.length, observed: bucket.filter(row => row.status === 'RESPONSE').length,
      denied: bucket.filter(row => row.status === 'DENIED_BEFORE_SEND').length,
      unresolved: bucket.filter(row => row.status === 'MISSING' || row.status === 'DELIVERY_OR_USAGE_UNKNOWN').length,
      invalidOutput: bucket.filter(row => row.status === 'RESPONSE' && !row.parseable).length,
      referenceCorrect: bucket.filter(row => row.referenceCorrect).length,
      assignedCorrect: bucket.filter(row => row.assignedCorrect).length,
      blind: { allocated: blind.length, referenceCorrect: blind.filter(row => row.referenceCorrect).length,
        assignedCorrect: blind.filter(row => row.assignedCorrect).length },
      totalProviderTokens: costsComparable ? bucket.reduce((sum, row) => sum + row.providerTokens, 0) : null }
  })
  return { status: complete ? 'ACCOUNTED' : 'INCOMPLETE', planSha256, costsComparable, metrics, observed }
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const readFrozen = (path, expected) => {
  const frozen = readJson(path)
  need(sha(expected) && frozen.plan.contract === contract &&
    frozen.planSha256 === expected && digest(frozen.plan) === expected, 'Frozen model plan differs from the expected SHA-256')
  return frozen
}
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
async function main([command, source, first, second, third, fourth, extra]) {
  if (command === 'prepare' && source && first && second && third && fourth && extra === undefined) {
    const bytes = readFileSync(source)
    need(sha256(bytes) === first, 'Test262 evidence differs from its expected SHA-256')
    const calibration = readJson(second).tokenizerCalibration
    writeJson(fourth, prepareModelStudy(JSON.parse(bytes), first, calibration, await loadRoutingTokenizer(third)))
  } else if (command === 'export' && source && first && second && third === undefined) {
    const { plan, planSha256 } = readFrozen(source, first)
    writeJson(second, { planSha256, authorizedByThisArtifact: false, requests: plan.requests.map(
      ({ slot, requestSha256, requestBytes }) => ({ slot, requestSha256, requestBytes })) })
  } else if (command === 'grade' && source && first && second && third && fourth === undefined) {
    writeJson(third, gradeModelStudy(readFrozen(source, first), readJson(second)))
  } else {
    throw new Error('Usage: test262-role-model.mjs prepare EVIDENCE SHA256 CALIBRATION TOKENIZER_DIR OUTPUT | export FROZEN PLAN_SHA256 OUTPUT | grade FROZEN PLAN_SHA256 LEDGER OUTPUT')
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(error.message + '\n')
    process.exitCode = 2
  })
}

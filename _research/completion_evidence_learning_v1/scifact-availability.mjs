#!/usr/bin/env node
/** Exclude known or reserved examples before listing a candidate pool, without opening a study. */
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { canonical, normal, sha256 } from './domain.mts'
import { sourceFor } from './judgment-domain.mts'
import { loadJudgmentData, loadJudgmentPool } from './judgment-data.mjs'
import { claimSourceDigest } from './efficacy-certificate.mts'

const priorStudyNames = [
  'judgment-v4-final', 'judgment-v4-preflight', 'judgment-v5-final', 'judgment-quality-v2',
  'judgment-transfer-v1', 'refuted-recheck-20261116', 'repeat-sampling-20261115'
]
const insist = (ok, message) => { if (!ok) throw new Error(message) }
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const keys = item => {
  const claim = typeof item.question === 'string' ? normal(item.question).normalize('NFC').toLowerCase() : null
  const source = Array.isArray(item.sentences) && item.sentences.every(line => typeof line === 'string')
    ? normal(item.sentences.join('\n')).normalize('NFC') : null
  insist(claim && source, 'Known plan omitted the claim or complete source text')
  return { group: item.group, claim: sha256(claim), source: sha256(source) }
}

/** The locally reserved test partition contributes exclusions only, never candidates. */
export function screenTrainingPartition(candidates, prior) {
  const groups = new Set(), claims = new Set(), sources = new Set()
  const addExclusion = ({ group, claim, source }) => {
    if (group) groups.add(group)
    claims.add(claim)
    sources.add(source)
  }
  for (const item of prior) addExclusion(keys(item))
  for (const item of candidates.filter(item => item.split !== 'train')) addExclusion(keys(item))

  const eligible = candidates.filter(item => {
    if (item.split !== 'train') return false
    const { group, claim, source } = keys(item)
    return group && !groups.has(group) && !claims.has(claim) && !sources.has(source)
  })
  // Rank by identity before using labels. Avoid exact claim or source reuse across groups.
  const ordered = eligible.map(item => ({ item, rank: sha256(`hswm-scifact-availability-v1:${item.id}`) }))
    .sort((a, b) => a.rank.localeCompare(b.rank) || a.item.id.localeCompare(b.item.id))
  const selected = []
  for (const { item } of ordered) {
    const exclusion = keys(item)
    if (groups.has(exclusion.group) || claims.has(exclusion.claim) || sources.has(exclusion.source)) continue
    addExclusion(exclusion)
    selected.push(item)
  }
  return { eligiblePairs: eligible.length, eligibleGroups: new Set(eligible.map(item => item.group)).size, selected }
}

async function pinnedPlan(input, childDigest) {
  const root = await realpath(input)
  const bytes = await readFile(join(root, 'plan.json'))
  const digest = sha256(bytes)
  const plan = JSON.parse(bytes)
  const expected = childDigest ?? (await json(join(root, 'access.json'))).planSha256
  insist(expected === digest && plan.root === root, 'An archived plan differs from its registered digest or root')
  return { plan, digest }
}

async function knownPlans(archiveRoot) {
  const prior = []
  const pins = []
  for (const name of priorStudyNames) {
    const root = join(archiveRoot, name)
    const { plan, digest } = await pinnedPlan(root)
    let cases = plan.cases
    if (!cases && plan.children) {
      const children = await Promise.all(Object.entries(plan.children).map(async ([childName, child]) => {
        const { plan: subplan, digest: subDigest } = await pinnedPlan(child.root, child.planSha256)
        insist(Array.isArray(subplan.cases), 'Archived treatment lacks its pinned cohort')
        pins.push({ study: `${name}/${childName}`, sha256: subDigest, cases: subplan.cases.length })
        return subplan.cases
      }))
      cases = children.flat()
    }
    insist(Array.isArray(cases), 'Archived plan lacks a cohort')
    prior.push(...cases, ...(plan.demos ?? []))
    pins.push({ study: name, sha256: digest, cases: cases.length })
  }
  const locator = await json(join(archiveRoot, 'omc-routing-cost', 'parent.json'))
  const pending = await pinnedPlan(locator.original_root)
  insist(pending.digest === locator.original_plan_sha256 && Array.isArray(pending.plan.cases), 'Original routing cohort differs from its registered plan')
  prior.push(...pending.plan.cases)
  pins.push({ study: 'live-routing-cost', sha256: pending.digest, cases: pending.plan.cases.length })

  const literature = await pinnedPlan(join(archiveRoot, 'completion-evidence-v3-9fc9a322', 'study'))
  const sources = new Map(literature.plan.nodes.map(node => [node.id, node.source]))
  prior.push(...literature.plan.cases.map(item => ({ ...item, sentences: [sources.get(item.sourceId ?? 'root')] })))
  pins.push({ study: 'completion-evidence-v3', sha256: literature.digest, cases: literature.plan.cases.length })
  return { prior, pins: pins.sort((a, b) => a.study.localeCompare(b.study) || a.sha256.localeCompare(b.sha256)) }
}

export async function loadAvailableSciFact(dataRoot, archiveRoot) {
  const [{ lock, candidates }, previous, archives] = await Promise.all([
    loadJudgmentPool(dataRoot), loadJudgmentData(dataRoot), knownPlans(archiveRoot)
  ])
  const prior = [...previous.cases, ...archives.prior]
  const lookup = new Map(candidates.map(item => [item.id, item]))
  const knownPairs = new Set()
  for (const item of prior.filter(item => typeof item.id === 'string' && item.id.startsWith('scifact-'))) {
    const original = lookup.get(item.id)
    insist(original && canonical(keys(original)) === canonical(keys(item)), 'Known SciFact input drifted from the pinned corpus')
    knownPairs.add(original.id)
  }
  const pool = screenTrainingPartition(candidates, prior)
  const manifest = pool.selected.map(item => ({ id: item.group,
    cases: [{ id: item.id, inputSha256: claimSourceDigest(item.question, sha256(sourceFor(item))) }] }))
  const byRelation = {}
  for (const item of pool.selected) byRelation[item.expected.relation] = (byRelation[item.expected.relation] ?? 0) + 1
  const excludedInputDigests = [...new Set(candidates.filter(item => knownPairs.has(item.id) || item.split !== 'train')
    .map(item => claimSourceDigest(item.question, sha256(sourceFor(item)))))].sort()
  const excluded = new Set(excludedInputDigests)
  insist(manifest.every(group => !excluded.has(group.cases[0].inputSha256)), 'Candidate manifest overlaps the excluded inputs')
  const report = {
    status: 'LOCAL_SCIFACT_POOL_AUDITED', sourceLockSha256: sha256(canonical(lock)), priorPlans: archives.pins,
    excludedCanonicalGroups: previous.cases.length, priorSciFactPairs: knownPairs.size, eligiblePairs: pool.eligiblePairs, eligibleGroups: pool.eligibleGroups,
    disjointCandidateGroups: manifest.length, candidateGroupsSha256: sha256(canonical(manifest)), byReferenceRelation: byRelation,
    excludedInputDigestsSha256: sha256(canonical(excludedInputDigests)),
    actualProviderCalls: 0, allowedPartition: 'LOCAL_TRAIN_PARTITION_ONLY',
    limits: 'KNOWN PLAN AND EXACT TEXT OVERLAP ONLY; NO CLAIM OF PRETRAINING NON-EXPOSURE OR STATISTICAL INDEPENDENCE'
  }
  return { report, selected: pool.selected, candidateGroups: manifest, excludedInputDigests }
}

if (import.meta.main) {
  const [, , data, archive, flag, ...extra] = process.argv
  try {
    if (!data || data === '--help' || !archive || (flag && flag !== '--manifest') || extra.length) {
      process.stdout.write('Usage: node _research/completion_evidence_learning_v1/scifact-availability.mjs HYDRATED_SCIFACT_ROOT EXISTING_HSWM_ARTIFACT_ROOT [--manifest]\n')
      process.exitCode = data === '--help' ? 0 : 2
    } else {
      const available = await loadAvailableSciFact(data, archive)
      const { report, candidateGroups, excludedInputDigests } = available
      process.stdout.write(`${JSON.stringify(flag === '--manifest' ? { ...report, candidateGroups, excludedInputDigests } : report)}\n`)
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}

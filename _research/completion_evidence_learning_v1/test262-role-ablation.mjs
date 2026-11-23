#!/usr/bin/env node
/** Freeze and measure role interventions on published Test262 parse inputs. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

const protocol = 'hswm-test262-role-ablation/v1'
const digest = value => createHash('sha256').update(value).digest('hex')
const json = value => JSON.stringify(value)
const requireMatch = (condition, detail) => {
  if (!condition) throw new Error(detail)
}
const modes = ['Script', 'Module']
export const arms = Object.freeze(['intact', 'role_exchange', 'exception_deleted', 'incidence_reordered'])

export function readMetadata(text) {
  const marker = /\/\*---([\s\S]*?)---\*\//u.exec(text)
  if (!marker) return { excluded: 'NO_FRONTMATTER' }
  const header = marker[1]
  const flagLine = /^flags:[ \t]*([^\r\n]*)$/mu.exec(header)
  if (flagLine && !/^\[[A-Za-z0-9_, \t-]*\][ \t]*$/u.test(flagLine[1])) {
    return { excluded: 'UNSUPPORTED_FLAG_FORMAT' }
  }
  const flags = flagLine ? flagLine[1].trim().slice(1, -1).split(',').map(value => value.trim()).filter(Boolean) : []
  if (flags.includes('onlyStrict') || (flags.includes('module') && (flags.includes('noStrict') || flags.includes('raw')))) {
    return { excluded: 'REQUIRES_OTHER_SOURCE_PREPARATION' }
  }
  const negative = /^negative:[ \t]*\r?\n((?:[ \t]+[^\r\n]+\r?\n?)+)/mu.exec(header)
  const phase = negative && /^[ \t]+phase:[ \t]*(\w+)[ \t]*$/mu.exec(negative[1])?.[1]
  const error = negative && /^[ \t]+type:[ \t]*(\w+)[ \t]*$/mu.exec(negative[1])?.[1]
  if (/^negative:/mu.test(header) && (!['parse', 'resolution', 'runtime'].includes(phase) || !error)) {
    return { excluded: 'UNSUPPORTED_NEGATIVE_FORMAT' }
  }
  if (phase === 'parse' && error !== 'SyntaxError') return { excluded: 'OTHER_PARSE_ERROR_TYPE' }
  const blank = marker[0].replace(/[^\r\n]/gu, ' ')
  return {
    goal: flags.includes('module') ? 'Module' : 'Script',
    expected: phase === 'parse' ? 'SyntaxError' : 'PARSED',
    flags,
    presentation: text.slice(0, marker.index) + blank + text.slice(marker.index + marker[0].length),
  }
}

export function rolePacket(meta, arm) {
  requireMatch(arms.includes(arm), 'Unknown intervention')
  const modesByRole = [
    { role: 'default', value: 'Script' },
    { role: 'alternate', value: 'Module' },
  ]
  if (arm === 'role_exchange') {
    modesByRole[0].role = 'alternate'
    modesByRole[1].role = 'default'
  }
  if (meta.goal === 'Module' && arm !== 'exception_deleted') {
    modesByRole.push({ role: 'override', value: 'alternate' })
  }
  if (arm === 'incidence_reordered') modesByRole.reverse()
  return { contract: 'parse-goal-incidence/v1', source: meta.presentation, incidences: modesByRole }
}

export function selectedGoal(packet) {
  const rows = new Map(packet.incidences.map(({ role, value }) => [role, value]))
  const defaultGoal = rows.get('default')
  const alternateGoal = rows.get('alternate')
  const override = rows.get('override')
  requireMatch(rows.size === packet.incidences.length && rows.has('default') && rows.has('alternate') &&
    packet.incidences.every(({ role }) => role === 'default' || role === 'alternate' || role === 'override') &&
    modes.includes(defaultGoal) && modes.includes(alternateGoal) && defaultGoal !== alternateGoal &&
    (override === undefined || override === 'alternate'), 'Invalid parse-goal incidence')
  return override === 'alternate' ? alternateGoal : defaultGoal
}

function parse(source, goal) {
  try {
    if (goal === 'Module') new vm.SourceTextModule(source)
    else new vm.Script(source)
    return 'PARSED'
  } catch (error) {
    if (error instanceof SyntaxError) return 'SyntaxError'
    throw error
  }
}

function hydrate(lock, sourceDir) {
  requireMatch(lock.contract === protocol && lock.source === 'https://github.com/tc39/test262' &&
    /^[a-f0-9]{40}$/u.test(lock.revision) && Array.isArray(lock.files) && lock.files.length > 0,
  'Invalid source lock')
  const paths = new Set()
  return lock.files.map(ref => {
    requireMatch(typeof ref.path === 'string' && ref.path.startsWith('test/language/') && !paths.has(ref.path) &&
      /^[a-f0-9]{64}$/u.test(ref.sha256) && /^[a-f0-9]{40}$/u.test(ref.gitBlobSha1) &&
      Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && ref.bytes <= 65536, 'Invalid or duplicate source manifest entry')
    paths.add(ref.path)
    const bytes = readFileSync(join(sourceDir, ref.sha256 + '.js'))
    const blob = createHash('sha1').update('blob ' + bytes.length + '\x00').update(bytes).digest('hex')
    requireMatch(bytes.length === ref.bytes && digest(bytes) === ref.sha256 && blob === ref.gitBlobSha1,
      'Source content differs from the locked upstream blob: ' + ref.path)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return { ...ref, text, meta: readMetadata(text) }
  })
}

function makePlan(lock, records, exclusions) {
  const known = new Set(exclusions)
  const seen = new Set()
  const held = records.map(({ text, meta, ...ref }) => {
    const id = digest(lock.revision + '\x00' + ref.path)
    if (meta.excluded) return { ...ref, id, exclusion: meta.excluded }
    const presentationSha256 = digest(meta.presentation)
    if (known.has(ref.sha256) || known.has(presentationSha256)) return { ...ref, id, exclusion: 'KNOWN_EXACT_SOURCE' }
    if (seen.has(presentationSha256)) return { ...ref, id, exclusion: 'DUPLICATE_PRESENTATION' }
    seen.add(presentationSha256)
    const shift = Number.parseInt(id[0], 16) % arms.length
    const schedule = [...arms.slice(shift), ...arms.slice(0, shift)]
    return {
      ...ref, id, presentationSha256, reference: { goal: meta.goal, outcome: meta.expected },
      arms: schedule.map(arm => {
        const bytes = json(rolePacket(meta, arm))
        return { arm, requestSha256: digest(bytes), requestBytes: Buffer.byteLength(bytes, 'utf8') }
      }),
    }
  })
  requireMatch(held.some(row => row.reference?.goal === 'Script') && held.some(row => row.reference?.goal === 'Module'),
    'Need cases with both Script and Module parse goals')
  return {
    contract: protocol, sourceLockSha256: digest(json(lock)), revision: lock.revision,
    excludedKnownDigests: [...known].sort(), frozenBeforeParsing: true, modelCalls: 0,
    evaluator: 'NODE_VM_PARSE_GOAL/v1', cases: held,
  }
}

export function runPlan(lock, sourceDir, plan) {
  requireMatch(typeof vm.SourceTextModule === 'function', 'Run Node with --experimental-vm-modules')
  const records = hydrate(lock, sourceDir)
  requireMatch(json(makePlan(lock, records, plan.excludedKnownDigests)) === json(plan),
    'Frozen plan or its case/arm binding changed')
  const sources = new Map(records.map(record => [record.path, record]))
  const observed = plan.cases.filter(row => !row.exclusion).map(row => {
    const { text, meta } = sources.get(row.path)
    const referenceOutcome = parse(text, row.reference.goal)
    const comparisons = row.arms.map(({ arm, requestSha256, requestBytes }) => {
      const packet = rolePacket(meta, arm)
      requireMatch(digest(json(packet)) === requestSha256 && digest(packet.source) === row.presentationSha256,
        'Arm did not preserve its locked request and source binding')
      const goal = selectedGoal(packet)
      return { arm, goal, outcome: parse(packet.source, goal), requestBytes }
    })
    return { id: row.id, path: row.path, sourceSha256: row.sha256, presentationSha256: row.presentationSha256,
      referenceGoal: row.reference.goal, publishedParseExpectation: row.reference.outcome, referenceOutcome, comparisons }
  })
  const metrics = arms.map(arm => {
    const rows = observed.map(row => ({ row, value: row.comparisons.find(result => result.arm === arm) }))
    const paired = { bothCorrect: 0, intactOnly: 0, comparisonOnly: 0, bothWrong: 0 }
    for (const { row, value } of rows) {
      const intact = row.comparisons.find(result => result.arm === 'intact')
      const baselineCorrect = intact.outcome === row.referenceOutcome
      const comparisonCorrect = value.outcome === row.referenceOutcome
      if (baselineCorrect && comparisonCorrect) paired.bothCorrect++
      else if (baselineCorrect) paired.intactOnly++
      else if (comparisonCorrect) paired.comparisonOnly++
      else paired.bothWrong++
    }
    return {
      arm, cases: rows.length, exactGoal: rows.filter(({ row, value }) => row.referenceGoal === value.goal).length,
      exactOutcome: rows.filter(({ row, value }) => row.referenceOutcome === value.outcome).length,
      requestBytes: rows.reduce((sum, { value }) => sum + value.requestBytes, 0), paired,
    }
  })
  return {
    status: 'LOCAL_PARSE_INTERVENTIONS_MEASURED', planSha256: digest(json(plan)), node: process.version, modelCalls: 0,
    sourceLockSha256: plan.sourceLockSha256, retained: observed.length, excluded: plan.cases.filter(row => row.exclusion),
    annotationMatches: observed.filter(row => row.referenceOutcome === row.publishedParseExpectation).length,
    claimCeiling: 'EXACT_TEST262_PARSE_PROBE_AND_SERIALIZED_INPUT_BYTES_ONLY', metrics, observed,
  }
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })

function main([command, lockPath, sourceDir, planPath, finalPath, extra]) {
  requireMatch((command === 'freeze' || command === 'measure') && lockPath && sourceDir && planPath &&
    !extra && (command === 'freeze' || finalPath),
  'Usage: test262-role-ablation.mjs freeze LOCK SOURCES PLAN [EXCLUDED_DIGESTS] | measure LOCK SOURCES PLAN REPORT')
  const lock = readJson(lockPath)
  if (command === 'freeze') {
    const excluded = finalPath ? readJson(finalPath) : []
    requireMatch(Array.isArray(excluded) && excluded.every(value => /^[a-f0-9]{64}$/u.test(value)), 'Invalid known source digests')
    writeJson(planPath, makePlan(lock, hydrate(lock, sourceDir), excluded))
  } else {
    writeJson(finalPath, runPlan(lock, sourceDir, readJson(planPath)))
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)) } catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 2
  }
}

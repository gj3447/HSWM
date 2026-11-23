/** Freeze public Test262 bytes and parse goals before the coalition evaluation. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, posix } from 'node:path'

const contract = 'hswm-coalition-test262-holdout/v1'
const revision = 'ebf6ae620a0f292b4845cd4099cb9096735e64ae'
const repository = 'tc39/test262'
const moduleDirectory = 'test/language/module-code'
const returnDirectory = 'test/language/statements/return'
const functionDirectory = 'test/language/statements/function'
const groups = ['cjs-import', 'cjs-export', 'esm-return', 'esm-no-return']
const perGroup = 6
const sourceNames = [
  'node-coalition-outcomes-check.json', 'node-official-paired-holdout.json',
  'node-contextual-credit-holdout.json', 'test262-role-ablation-runtime.json',
]
const digest = raw => createHash('sha256').update(raw).digest('hex')
const need = (condition, detail) => { if (!condition) throw new Error(detail) }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const urlPath = path => path.split('/').map(encodeURIComponent).join('/')
const gitBlob = body => createHash('sha1').update('blob ' + body.length + '\x00').update(body).digest('hex')

async function get(url, maximumBytes) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'User-Agent': 'hswm-pinned-public-fixture-read' } })
  need(response.ok && response.body, 'Cannot read the pinned upstream fixture')
  const reader = response.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return Buffer.concat(chunks, bytes)
      bytes += chunk.value.length
      need(bytes <= maximumBytes, 'Upstream fixture exceeds its byte bound')
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel()
  }
}

function rawIdentity(row, body) {
  const blob = gitBlob(body)
  need(blob === row.sha && body.length === row.size, 'Public bytes differ from their exact Git blob')
  const sourceSha256 = digest(body)
  const text = decoder.decode(body)
  need(Buffer.from(text).equals(body), 'Public source does not round-trip as UTF-8')
  const source = { path: row.path, sourceSha256, gitBlobSha1: blob, bytes: body.length }
  const hasReturn = /^\s*return\s/mu.test(text)
  if (posix.dirname(row.path) !== moduleDirectory) {
    return { source, body, group: hasReturn ? 'esm-return' : null, goal: 'ESM' }
  }
  const hasImport = /^\s*import\s/mu.test(text)
  const hasExport = /^\s*export\s/mu.test(text)
  if (hasImport !== hasExport) return { source, body, group: hasImport ? 'cjs-import' : 'cjs-export', goal: 'CJS' }
  return { source, body, group: hasReturn ? null : 'esm-no-return', goal: 'ESM' }
}

async function index(directory) {
  const url = 'https://api.github.com/repos/' + repository + '/contents/' + urlPath(directory) + '?ref=' + revision
  const raw = await get(url, 1500000)
  const listing = JSON.parse(raw)
  need(Array.isArray(listing) && listing.length < 1000, 'Public directory index may be incomplete')
  const paths = listing.filter(row => row.type === 'file' && row.name.endsWith('.js') &&
    !row.name.includes('_FIXTURE') && Number.isSafeInteger(row.size) && row.size > 0 && row.size <= 8192)
  need(paths.every(row => basename(row.name) === row.name && row.path === directory + '/' + row.name &&
    /^[a-f0-9]{40}$/u.test(row.sha)), 'Public directory index contains invalid source identity')
  return { directory, url, sha256: digest(raw), paths }
}

async function excludedSources(evidenceDirectory) {
  const sources = await Promise.all(sourceNames.map(async path => {
    const raw = await readFile(join(evidenceDirectory, path))
    return { path, sha256: digest(raw), value: JSON.parse(raw) }
  }))
  const [coalition, official, contextual, test262] = sources.map(source => source.value)
  const measurement = coalition.measurement
  const known = [
    ...measurement.receipt.training.cases.map(row => JSON.parse(row.event).sourceSha256),
    ...measurement.activated.map(row => row.sourceSha256),
    ...measurement.additive.map(row => row.sourceSha256),
    ...official.manifest.files.map(row => row.sourceSha256),
    ...contextual.manifest.files.map(row => row.sourceSha256),
    ...test262.sourceLock.files.map(row => row.sha256),
  ]
  need(known.every(sha => /^[a-f0-9]{64}$/u.test(sha)), 'Historical source manifest is invalid')
  return { hashes: new Set(known), sources: sources.map(({ path, sha256 }) => ({ path, sha256 })) }
}

function crossedExportInputs(selected) {
  const fence = String.fromCharCode(96)
  const substitution = '$' + '{'
  return selected.flatMap(({ source, body, group, goal }, index) => {
    const partition = index < 4 ? 'TRAIN' : 'AUDIT'
    const original = decoder.decode(body)
    const literal = original.replaceAll('\\', '\\\\').replaceAll(fence, '\\' + fence).replaceAll(substitution, '\\' + substitution)
    const shielded = Buffer.from(fence + '\n' + literal + '\n' + fence + ';\n')
    need(/^\s*export\s/mu.test(decoder.decode(shielded)) && !/^\s*import\s/mu.test(decoder.decode(shielded)),
      'Wrapping changed the original lexical rule inputs')
    return [
      { source, body, group, goal, variant: 'active', partition, origin: source },
      { source: { path: source.path, sourceSha256: digest(shielded), gitBlobSha1: gitBlob(shielded), bytes: shielded.length },
        body: shielded, group, goal, variant: 'template', partition, origin: source },
    ]
  })
}

async function freeze(evidenceDirectory, target, priorReports, exportTemplate) {
  const excluded = await excludedSources(evidenceDirectory)
  const directories = exportTemplate ? [moduleDirectory] : [moduleDirectory, returnDirectory]
  for (const [previousName, previousPin] of priorReports) {
    need(basename(previousName) === previousName && /^[a-f0-9]{64}$/u.test(previousPin), 'Expected a local previous report and its exact SHA-256')
    const raw = await readFile(join(evidenceDirectory, previousName))
    need(digest(raw) === previousPin, 'Previous evaluation differs from its pin')
    const report = JSON.parse(raw)
    const prior = report.manifest
    need(prior.contract === contract && prior.repository === repository && prior.revision === revision &&
      digest(JSON.stringify(prior) + '\n') === report.manifestSha256, 'Previous holdout manifest is unbound')
    for (const row of prior.cases) {
      need(/^[a-f0-9]{64}$/u.test(row.sourceSha256), 'Previous holdout contains an invalid digest')
      excluded.hashes.add(row.sourceSha256)
    }
    excluded.sources.push({ path: previousName, sha256: previousPin })
  }
  if (priorReports.length > 0 && !exportTemplate) directories.push(functionDirectory)
  const excludedCount = excluded.hashes.size
  const indexes = await Promise.all(directories.map(index))
  const ranked = indexes.flatMap(source => source.paths)
    .map(row => ({ ...row, rank: digest(contract + '\x00' + revision + '\x00' + row.path) }))
    .sort((left, right) => left.rank.localeCompare(right.rank))
  const requestedGroups = exportTemplate ? ['cjs-export'] : groups
  const limit = exportTemplate ? 12 : perGroup
  const selected = new Map(requestedGroups.map(group => [group, []]))
  for (let offset = 0; offset < ranked.length; offset += 6) {
    const batch = ranked.slice(offset, offset + 6)
    const measured = await Promise.all(batch.map(async row => rawIdentity(row,
      await get('https://raw.githubusercontent.com/' + repository + '/' + revision + '/' + urlPath(row.path), row.size))))
    for (const datum of measured) {
      const choices = selected.get(datum.group)
      if (!choices || choices.length === limit || excluded.hashes.has(datum.source.sourceSha256)) continue
      excluded.hashes.add(datum.source.sourceSha256)
      choices.push(datum)
    }
    if ([...selected.values()].every(rows => rows.length === limit)) break
  }
  const bases = [...selected.values()].flat()
  need([...selected.values()].every(rows => rows.length >= 2), 'The predeclared observable input groups have insufficient fixtures')
  if (exportTemplate) need(bases.length === limit, 'Expected twelve unexposed export sources before any syntax outcome')
  const all = exportTemplate ? crossedExportInputs(bases) : bases
  need(new Set(all.map(row => row.source.sourceSha256)).size === all.length, 'Paired sources are not distinct')
  await mkdir(target, { mode: 0o700 })
  for (const { source, body } of all) await writeFile(join(target, source.sourceSha256 + '.js'), body, { mode: 0o600, flag: 'wx' })
  const manifest = {
    contract, repository, revision,
    selection: exportTemplate
      ? 'first twelve hash-ranked distinct CJS export-only inputs, each in its original bytes and a template literal; first four origins train, remaining eight evaluate'
      : 'hash-ranked direct .js files, no _FIXTURE, at most 8192 bytes, first six distinct eligible source digests per lexical input group before evaluation',
    ...(exportTemplate ? { intervention: 'export-template', origins: bases.length } : {}),
    groups: Object.fromEntries(requestedGroups.map(group => [group, all.filter(row => row.group === group).length])),
    previousSourceDigestsExcluded: excludedCount,
    exclusions: excluded.sources,
    indexes: indexes.map(({ directory, url, sha256, paths }) => ({ directory, url, sha256, eligiblePaths: paths.length })),
    cases: all.map(({ source, group, goal, variant, partition, origin }) => ({
      ...source, group, goal, ...(exportTemplate ? { variant, partition, origin } : {}),
    })),
  }
  const raw = Buffer.from(JSON.stringify(manifest) + '\n')
  await writeFile(join(target, 'manifest.json'), raw, { mode: 0o600, flag: 'wx' })
  console.log(JSON.stringify({ manifestSha256: digest(raw), groups: manifest.groups, cases: all.length, modelCalls: 0 }))
}

export { crossedExportInputs, excludedSources, get, gitBlob }

if (import.meta.main) {
  const [evidenceDirectory, target, ...references] = process.argv.slice(2)
  const exportTemplate = references[0] === '--export-template'
  if (exportTemplate) references.shift()
  need(evidenceDirectory && target && references.length % 2 === 0,
    'Usage: freeze-coalition-test262-holdout.mjs EVIDENCE_DIRECTORY NEW_DIRECTORY [--export-template] [PREVIOUS_REPORT SHA256 ...]')
  const priorReports = []
  for (let i = 0; i < references.length; i += 2) priorReports.push(references.slice(i, i + 2))
  await freeze(evidenceDirectory, target, priorReports, exportTemplate)
}

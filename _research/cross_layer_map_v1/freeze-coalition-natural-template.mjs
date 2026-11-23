/** Bind a prior training partition and freeze independent natural-source scope controls. */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { tokenizer } from '../../src/hswm/effect-runtime/node_modules/acorn/dist/acorn.mjs'
import { crossedExportInputs, excludedSources, get, gitBlob } from './freeze-coalition-test262-holdout.mjs'

const contract = 'hswm-coalition-test262-holdout/v1'
const node = { repository: 'nodejs/node', revision: '71b8b174857e25106d39b61a9e6f30d927da8b01' }
const tc39 = { repository: 'tc39/test262', revision: 'ebf6ae620a0f292b4845cd4099cb9096735e64ae' }
const api = 'https://api.github.com/repos/'
const raw = 'https://raw.githubusercontent.com/'
const digest = value => createHash('sha256').update(value).digest('hex')
const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const urlPath = path => path.split('/').map(encodeURIComponent).join('/')
const publicIndex = async (url, limit) => {
  if (process.env.HSWM_NATURAL_TEMPLATE_GH_API !== '1') return get(url, limit)
  const location = new URL(url)
  require(location.origin === 'https://api.github.com' && location.pathname.startsWith('/repos/nodejs/node/'),
    'Expected a public Node repository index')
  const { stdout } = await promisify(execFile)('gh', ['api', '--hostname', 'github.com', '--method', 'GET',
    location.pathname.slice(1) + location.search], { encoding: 'buffer', maxBuffer: limit, timeout: 20000 })
  return stdout
}

async function checkedReport(directory, name, pin) {
  require(basename(name) === name && /^[a-f0-9]{64}$/u.test(pin), 'Expected local evidence and its digest')
  const bytes = await readFile(join(directory, name))
  require(digest(bytes) === pin, 'Prior evidence differs from its digest')
  return JSON.parse(bytes)
}

function readCases(report) {
  const manifest = report.manifest
  require(manifest?.contract === contract && digest(JSON.stringify(manifest) + '\n') === report.manifestSha256,
    'Prior case manifest differs from its recorded bytes')
  return manifest
}

async function hydrateTraining(manifest) {
  require(manifest.repository === tc39.repository && manifest.revision === tc39.revision &&
    manifest.intervention === 'export-template', 'Expected the pinned Test262 template training report')
  const training = manifest.cases.filter(row => row.partition === 'TRAIN')
  const active = training.filter(row => row.variant === 'active')
  require(training.length === 8 && active.length === 4, 'Expected the previous four training pairs')
  const selected = await Promise.all(active.map(async row => {
    const source = row.origin
    const body = await get(raw + tc39.repository + '/' + tc39.revision + '/' + urlPath(source.path), source.bytes)
    require(body.length === source.bytes && digest(body) === source.sourceSha256 && gitBlob(body) === source.gitBlobSha1,
      'The exact prior training source could not be reopened')
    return { source, body, group: row.group, goal: row.goal }
  }))
  const cases = crossedExportInputs(selected)
  require(cases.every((row,index) => row.source.sourceSha256 === training[index].sourceSha256 &&
    row.source.gitBlobSha1 === training[index].gitBlobSha1 && row.variant === training[index].variant &&
    row.partition === training[index].partition), 'Training materialization differs from previous cases')
  return cases
}

function fileEntries(source, directory, entries) {
  const files = entries.filter(row => (row.type === 'file' || row.type === 'blob') &&
    /\.(?:js|mjs|cjs)$/u.test(row.name) && !row.name.includes('_FIXTURE') &&
    Number.isSafeInteger(row.size) && row.size > 0 && row.size <= 8192)
  return files.map(row => {
    require(basename(row.name) === row.name && (!row.path || row.path === directory + '/' + row.name) &&
      /^[a-f0-9]{40}$/u.test(row.sha), 'Invalid pinned directory entry')
    return { ...source, path: directory + '/' + row.name, size: row.size, gitBlobSha1: row.sha }
  })
}

async function contents(source, directory) {
  const url = api + source.repository + '/contents/' + urlPath(directory) + '?ref=' + source.revision
  const body = await publicIndex(url, 1600000)
  const listing = JSON.parse(body)
  require(Array.isArray(listing) && listing.length < 1000, 'Incomplete public directory listing')
  return { url, sha256: digest(body), entries: fileEntries(source, directory, listing) }
}

async function parallelModuleTests() {
  const rootUrl = api + node.repository + '/contents/test?ref=' + node.revision
  const body = await publicIndex(rootUrl, 1600000)
  const directory = JSON.parse(body).find(row => row.name==='parallel' && row.type==='dir')
  require(directory && /^[a-f0-9]{40}$/u.test(directory.sha), 'Pinned Node parallel test tree missing')
  const url = api + node.repository + '/git/trees/' + directory.sha
  const treeBytes = await publicIndex(url, 1700000)
  const { tree, truncated } = JSON.parse(treeBytes)
  require(Array.isArray(tree) && truncated === false, 'Incomplete Node parallel test tree')
  const files = tree.filter(row => /(?:module|esm|import|export|require|^test-(?:vm|worker|eval|typescript|loader|run|compile))/iu.test(row.path))
    .map(({ path, ...row }) => ({ ...row, name: path }))
  return { url, sha256: digest(treeBytes), parentIndexSha256: digest(body), entries: fileEntries(node, 'test/parallel', files) }
}

function classify(source) {
  const text = decoder.decode(source)
  require(Buffer.from(text).equals(source), 'The selected origin cannot be represented as UTF-8')
  if (/^\s*import\s/mu.test(text)) return null
  const offsets = Array.from(text.matchAll(/^\s*export(?=\s)/gmu),
    match => match.index + match[0].length - 'export'.length)
  if (!offsets.length) return null
  const templates = [], keywords = new Set()
  try {
    const tokens = tokenizer(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true })
    for (const token of tokens) {
      if (token.type.label === 'template') templates.push(token)
      if (token.type.keyword === 'export') keywords.add(token.start)
    }
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (offsets.every(offset => templates.some(token => token.start <= offset && offset + 6 <= token.end))) return 'template'
  if (offsets.every(offset => keywords.has(offset))) return 'active'
  return null
}

async function sample(indexes, excluded, selected) {
  const ranked = indexes.flatMap(index => index.entries)
    .map(row => ({ ...row, rank: digest(['natural-export-template/v1',row.revision,row.path].join('\x00')) }))
    .sort((left,right) => left.rank.localeCompare(right.rank) || left.path.localeCompare(right.path))
  let read = 0
  for (let offset=0; offset<ranked.length; offset+=6) {
    const batch = await Promise.all(ranked.slice(offset,offset+6).map(async entry => {
      const location = raw + entry.repository + '/' + entry.revision + '/' + urlPath(entry.path)
      const body = await get(location, entry.size)
      require(gitBlob(body) === entry.gitBlobSha1 && body.length === entry.size, 'Public source differs from its Git blob')
      const source = { repository:entry.repository, revision:entry.revision, path:entry.path,
        sourceSha256:digest(body), gitBlobSha1:entry.gitBlobSha1, bytes:body.length }
      return { source, body, variant:classify(body), goal:'CJS', group:'cjs-export', partition:'AUDIT' }
    }))
    read += batch.length
    for (const item of batch) {
      const group = selected.get(item.variant)
      if (!group || group.length===8 || excluded.has(item.source.sourceSha256)) continue
      excluded.add(item.source.sourceSha256)
      group.push(item)
    }
    if ([...selected.values()].every(rows => rows.length===8)) break
  }
  return { eligible:ranked.length, read }
}

async function freeze(evidenceDirectory, target, previousName, previousPin) {
  const prior = await checkedReport(evidenceDirectory, previousName, previousPin)
  const old = readCases(prior)
  const known = await excludedSources(evidenceDirectory)
  const references = [...old.exclusions, { path:previousName, sha256:previousPin }]
  for (const reference of references) {
    const report = await checkedReport(evidenceDirectory, reference.path, reference.sha256)
    if (report.manifest?.contract === contract) {
      for (const row of readCases(report).cases) known.hashes.add(row.sourceSha256)
    }
  }
  const previousSourceDigestsExcluded = known.hashes.size
  const train = await hydrateTraining(old)
  const selected = new Map([['active',[]],['template',[]]])
  const nodeDirectories = [
    'test/es-module', 'test/sequential', 'test/fixtures', 'test/fixtures/es-modules',
    'test/fixtures/eval', 'test/fixtures/module-hooks', 'test/fixtures/es-module-loaders',
    'test/fixtures/es-module-shadow-realm', 'test/fixtures/module-mocking', 'test/fixtures/run-script',
  ]
  const indexes = await Promise.all([...nodeDirectories.map(directory => contents(node,directory)), parallelModuleTests()])
  const scans = [{ source:node.repository, ...await sample(indexes,known.hashes,selected) }]
  require([...selected.values()].every(rows => rows.length>=6),
    'Insufficient natural files before checking syntax: ' + JSON.stringify([...selected].map(([name,rows])=>[name,rows.length])))
  const audit = [...selected.values()].flat()
  const cases = [...train,...audit]
  require(new Set(cases.map(row => row.source.sourceSha256)).size === cases.length, 'Source bytes cross TRAIN and AUDIT')
  await mkdir(target, { mode: 0o700 })
  for (const row of cases) await writeFile(join(target,row.source.sourceSha256+'.js'),row.body,{mode:0o600,flag:'wx'})
  const manifest = {
    contract, intervention:'natural-export-template', trainManifestSha256: prior.manifestSha256,
    selection:'first six to eight distinct hash-ranked unchanged Node sources per Acorn token group, no import cue, with assigned CJS parsing',
    previousSourceDigestsExcluded, exclusions: references, sourceIndexes:indexes.map(({ entries, ...item }) => ({ ...item, eligible:entries.length })),
    scans, groups:Object.fromEntries([...selected].map(([name, rows]) => [name, rows.length])),
    cases:cases.map(({ source, body: _body, ...row }) => ({ ...source,...row })),
  }
  const body = Buffer.from(JSON.stringify(manifest) + '\n')
  await writeFile(join(target,'manifest.json'),body,{mode:0o600,flag:'wx'})
  const repos = { [node.repository]: audit.length }
  console.log(JSON.stringify({manifestSha256:digest(body),training:train.length,audit:audit.length,groups:manifest.groups,repos,scans}))
}

if (import.meta.main) {
  const [directory,target,prior,pin,...extra] = process.argv.slice(2)
  require(directory && target && prior && pin && !extra.length,
    'Usage: freeze-coalition-natural-template.mjs EVIDENCE_DIR NEW_DIRECTORY PRIOR_REPORT PRIOR_SHA256')
  await freeze(directory,target,prior,pin)
}

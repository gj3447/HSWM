/** Exact, bounded PDF-derived passages. Never substitutes our review for source text. */
import { readFile } from "node:fs/promises"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import { sha256, normal, cases } from "./domain.mts"

export const sourceIds = ["S4", "S8", "S19", "S21", "S11", "S23"]
const slices = {
  S4: [["We propose Reflexion", "We release all code"]],
  S8: [["a PSR is a vector", "As an example of these points"], ["Theorem 1 For any environment", "2 Proof of Theorem 1"]],
  S19: [["Theorem 1. Suppose", "2.2 Calculating valid p-values"]],
  S21: [["Definition 3 Let", "In the sequel"]],
  S11: [["We begin by stating the conditions of the original simulation lemma.", "Let P"]],
  S23: [["Proposition 2.12 (Transformation error is compositional).", "Then error(f g) ≤ error(f ) + error(g).", true]]
}
const readJSON = async p => JSON.parse(await readFile(p, "utf8"))
export const buildCorpus = async uslRoot => {
  const lockPath = "_research/completion_foundations_v1/source-lock.v1.json"
  const catalogPath = "_research/completion_foundations_v1/sources.v1.json"
  const graphPath = "ontology/development/HSWM_COMPLETION_FOUNDATIONS_2026-11-01.v1.json"
  const lock = await readJSON(lockPath), catalog = await readJSON(catalogPath), graph = await readJSON(graphPath)
  const pins = await Promise.all([lockPath, catalogPath, graphPath].map(async path => ({ path: resolve(path), sha256: sha256(await readFile(path)) })))
  if (lock.catalog_sha256 !== pins[1].sha256) throw new Error("Source lock/catalog drift")
  const sources = []
  for (const id of sourceIds) {
    const entry = lock.sources.find(s => s.id === id)
    if (!entry || sha256(await readFile(entry.local_path)) !== entry.sha256) throw new Error(`Source PDF drift: ${id}`)
    const converted = await promisify(execFile)("pdftotext", [entry.local_path, "-"], { timeout: 30000, maxBuffer: 4194304 })
    const text = normal(converted.stdout)
    const passages = slices[id].map(([start, end, inclusive]) => {
      const from = text.indexOf(start), endAt = text.indexOf(end, from + start.length)
      if (from < 0 || endAt < 0) throw new Error(`Missing exact passage anchor ${id}: ${start} / ${end}`)
      const to = endAt + (inclusive ? end.length : 0)
      return { from, to, text: text.slice(from, to).trim() }
    })
    const source = passages.map(p => p.text).join("\n\n[Separate passage from the same source]\n\n")
    if (Buffer.byteLength(source) > 4096) throw new Error(`Passage too large: ${id}`)
    for (const c of cases.filter(c => c.sourceId === id)) for (const group of c.quoteGroups) {
      if (!group.some(s => normal(source).toLowerCase().includes(s.toLowerCase()))) throw new Error(`Reference phrase missing: ${c.id} ${group}`)
    }
    const record = catalog.sources.find(s => s.id === id)
    // The graph UID is discovered from its source ID; no invented identity or truth claim.
    const graphMatches = graph.nodes.filter(n => n.properties?.source_id === id && n.properties?.external_sha256 === entry.sha256)
    if (!record?.metadata?.title || graphMatches.length !== 1) throw new Error(`Missing unique graph/catalog identity: ${id}`)
    if (graphMatches[0].properties.name !== record.metadata.title || graphMatches[0].properties.version !== entry.version) throw new Error(`Graph/catalog metadata drift: ${id}`)
    sources.push({ id, source, title: record.metadata.title, url: entry.requested_url, version: entry.version,
      sourceSha256: sha256(source), pdfSha256: entry.sha256, pdfPath: resolve(entry.local_path),
      derivedTextSha256: sha256(converted.stdout), normalizedTextSha256: sha256(text), passages,
      derivation: "PDFTOTEXT_DEFAULT_THEN_CONTROL_AND_WHITESPACE_NORMALIZATION;NOT_LAYOUT_EQUIVALENT",
      graphBinding: { graphSha256: sha256(await readFile(graphPath)), sourceId: id, uid: graphMatches[0].uid } })
    pins.push({ path: resolve(entry.local_path), sha256: entry.sha256 })
  }
  const { compileProgram } = await import(pathToFileURL(join(uslRoot, "dist/src/language/compiler.js")).href)
  const { agentContext } = await import(pathToFileURL(join(uslRoot, "dist/src/language/navigation.js")).href)
  const unwrap = x => { if (x._tag === "Left") throw x.left; return x.right }
  const definitions = [{ id: "root", source: "Public literature directory only. It contains no confidential company benchmark or current deployment measurements.\n" + sources.map(s => `${s.id}: ${s.title}`).join("\n"), next: sourceIds },
    ...sources.map(s => ({ id: s.id, source: s.source, next: [] }))]
  const declarations = definitions.map(n => ({ tag: "resource", name: n.id, locator: `kg://hswm-completion-evidence/${n.id}` }))
  declarations.push({ tag: "resource", name: "boundary", locator: "kg://hswm-completion-evidence/boundary" })
  declarations.push({ tag: "meaning", name: "consult", roles: [{ name: "from", kind: "kg" }, { name: "to", kind: "kg" }, { name: "scope", kind: "kg" }],
    description: "Consult a pinned public literature passage. Navigation does not establish truth, entailment or access authority." })
  for (const id of sourceIds) declarations.push({ tag: "link", name: `root_${id}`, meaning: "consult", participants: [{ role: "from", resource: "root" }, { role: "to", resource: id }, { role: "scope", resource: "boundary" }] })
  const program = unwrap(compileProgram({ languageVersion: "0.1", namespace: "hswm.completion.evidence", declarations }))
  const nodes = definitions.map(n => ({ id: n.id, ancestors: n.id === "root" ? [] : ["root"], source: n.source,
    navigation: unwrap(agentContext(program, { focus: n.id, routes: [{ meaning: "consult", enter: "from", exit: "to" }], maxHops: 1, maxResources: 16, maxLinks: 16, maxVisits: 128 })),
    edges: n.next.map(id => ({ id, link: `root_${id}`, resource: id, enteredRole: "from", exitedRole: "to", next: id })) }))
  return { sources, nodes, pins }
}

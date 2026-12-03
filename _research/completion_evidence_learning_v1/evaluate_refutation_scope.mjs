// Reproduce the two evidence-only transfer checks with the frozen rule.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { reviewRefutation } from './refutation_scope_check.mjs'

function pinned(path, sha256) {
  const bytes = readFileSync(path)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, String(path))
  return bytes.toString('utf8')
}

function predict(inputs) {
  const decisions = new Map()
  for (const {uid, question, sentences, cited} of inputs) {
    assert(typeof uid === 'string' && !decisions.has(uid))
    decisions.set(uid, reviewRefutation({question, sentences, cited}))
  }
  return decisions
}
function evaluate(decisions, references) {
  const referenceIds = new Set()
  const counts = {REFUTED: 0, SUPPORTED: 0, INSUFFICIENT: 0}
  const accepted = {...counts}, holdReasons = {}
  for (const {uid, reference} of references) {
    assert(!referenceIds.has(uid) && decisions.has(uid) && Object.hasOwn(counts, reference))
    referenceIds.add(uid)
    const outcome = decisions.get(uid)
    counts[reference]++
    if (outcome.status === 'CONFIRMED_IN_SCOPE') accepted[reference]++
    else {
      assert.equal(outcome.status, 'HOLD')
      holdReasons[outcome.reason] = (holdReasons[outcome.reason] ?? 0) + 1
    }
  }
  assert.equal(referenceIds.size, decisions.size)
  const totalConfirmed = Object.values(accepted).reduce((a,b) => a+b, 0)
  return {cases: decisions.size, references: counts, confirmedByReference: accepted, holdReasons,
    held: decisions.size - totalConfirmed, precision: totalConfirmed ? accepted.REFUTED / totalConfirmed : null,
    recall: counts.REFUTED ? accepted.REFUTED / counts.REFUTED : null}
}

const [local, observationRoot, freshRoot] = process.argv.slice(2)
if (!local || ![3, 5].includes(process.argv.length)) {
  throw Error('Usage: node evaluate_refutation_scope.mjs VITAMINC_PACKET_DIRECTORY [OBSERVATIONS_DIRECTORY FRESH_OBSERVATIONS_DIRECTORY]')
}
const fixture = JSON.parse(pinned(new URL('./refutation-scope-blind-20261203.json', import.meta.url),
  'f59c14b30ec9838bdecb28198e72fdd1a5b355358651cdb865d2f383e44f4b6d'))
const synthetic = evaluate(predict(fixture.cases), fixture.cases)
const jsonLines = text => text.trimEnd().split('\n').map(line => JSON.parse(line))
const inputs = jsonLines(pinned(join(local, 'inputs.jsonl'), '37e6a60be16c55ff549ded2e859655f5575d52d00a58a63420f411fd5a3b8fae'))
const decisions = predict(inputs)
const references = jsonLines(pinned(join(local, 'references.jsonl'), '0c936335374fa769c607abea0afb8c43a7d4beb69d1d7c9adf39543f40085599'))
const output = {scope: 'EVIDENCE_ONLY_ASSUMING_CANDIDACY', synthetic, vitaminC: evaluate(decisions, references)}
function scoreObservations(root, inputHash, referenceHash) {
  const items = jsonLines(pinned(join(root, 'inputs.jsonl'), inputHash))
  const decisions = predict(items)
  const refs = jsonLines(pinned(join(root, 'references.jsonl'), referenceHash))
  return evaluate(decisions, refs.map(row => ({uid:row.uid, reference:row.gold})))
}
if (observationRoot && freshRoot) {
  output.observationDevelopment = scoreObservations(observationRoot,
    'a28636e4d7094dff1ad9b23c8c4b61f880314ca9ed08ba344ea32c21a29ff062',
    '6dc903b4c8973b50ea391d2b8651f0530ea30a8757e05d54e8fdb3c6bd350e1d')
  output.observationTransfer = scoreObservations(freshRoot,
    '624143e9ce86fca71e6e63706738ed617306505c7469b0b1e8c9cceb9ec0d3e2',
    '10dfc6e89c834b2312fcd1bac31d92a2a924b11b42a0de19a2d0f17baf69e10b')
}
console.log(JSON.stringify(output, null, 2))

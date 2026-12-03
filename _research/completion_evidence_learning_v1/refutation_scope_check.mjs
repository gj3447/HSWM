// Compare the two propositions that a cited, dated measurement actually expresses.
import { createHash } from 'node:crypto'

const hash = s => createHash('sha256').update(s).digest('hex')
const side = '(higher|lower|greater|less|smaller|larger|shorter|longer|faster|slower)'
const noun = "([a-z0-9][a-z0-9 %/°-]{0,100}?)"
const verb = '(?:was|were|is|are)'
const preposition = '(?:for|in|of|among|with|under)'
const up = new Set(['higher', 'greater', 'larger', 'longer', 'faster'])
const risk = /\b(?:if|unless|might|may|could|would|predicted|expected|projected|estimated|hypothesized|suggests?|significant(?:ly)?|noninferior|not|never|approximately|about|sometimes|only|usually|should|will|proposed|hypothetically|apparently|preliminary|adjusted for|failed to|tended to|compared to baseline)\b/
const extraClause = /\b(?:and|or|but|than|when|where|which|at|during|after|before|was|were|is|are|had|has|reported|recorded|appeared|showed|observed|increased|reduced|higher|lower|less|greater|for|in|of|by|without)\b/
const normalize = s => s.toLowerCase().replace(/\s+/g, ' ').trim()
const name = s => normalize(s).replace(/^the /, '')
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

// Keep the observation window distinct from its endpoint: "by day 30" is not "on day 30".
const timeExpr = /\b(?:(at|on|by|before|after|during|from)\s+)?(day|week|month|year|hour)s?\s+(\d+)\b|\b(at|after|before|within|for|over)\s+(\d+)\s+(day|week|month|year|hour)s?\b/g
function extractTime(s) {
  const matches = [...s.matchAll(timeExpr)]
  if (matches.length !== 1) return null
  const m = matches[0]
  const mode = m[1] ?? m[4] ?? 'at'
  const time = [mode === 'on' ? 'at' : mode, m[2] ?? m[6], m[3] ?? m[5]].join(' ')
  // Accept a sentence-level time only. An embedded modifier can belong to just one comparison group.
  const before = s.slice(0, m.index).trim()
  const after = s.slice(m.index + m[0].length).trim()
  if (before && after) return null
  const body = (before || after).replace(/^,\s*|,\s*$/g, '').trim()
  return {time, body}
}
const forms = [
  [`^${noun} (?:had|has|showed|recorded) (?:a |an )?${side} ${noun} than ${noun}$`,
    m => [m[1], m[4], m[3], m[2]]],
  [`^${noun} ${verb} ${side} ${preposition} ${noun} than (?:${preposition} )?${noun}$`,
    m => [m[3], m[4], m[1], m[2]]],
  [`^${noun} ${preposition} ${noun} ${verb} ${side} than (?:(?:that|those) )?(?:${preposition} )?${noun}$`,
    m => [m[2], m[4], m[1], m[3]]],
  [`^${noun} (?:had|has|showed|recorded) the same ${noun} as ${noun}$`,
    m => [m[1], m[3], m[2], 'equal']],
  [`^${noun} and ${noun} (?:had|have|showed|recorded) (?:the same|equal|identical) ${noun}$`,
    m => [m[1], m[2], m[3], 'equal']],
  [`^${noun} ${verb} (?:the same|equal|identical) (?:in|for|between) ${noun} and ${noun}$`,
    m => [m[2], m[3], m[1], 'equal']],
  [`^there (?:was|is) no difference in ${noun} between ${noun} and ${noun}$`,
    m => [m[2], m[3], m[1], 'equal']],
].map(([pattern, values]) => [new RegExp(pattern), values])

// A pair of explicit readings can contradict a claim about a reported measurement.
// Values must share units; never infer population equality from rounded point estimates.
const number = '(\\d{1,9}(?:\\.\\d{1,6})?)'
const unit = '(%|percent|milliseconds?|seconds?|minutes?|hours?|days?|points?|meters?|metres?|km|kg|mm|cm|ms)'
const numeric = new RegExp(`^${noun} ${verb} ${number} ?${unit} (?:in|for) ${noun} and ${number} ?${unit} (?:in|for) ${noun}$`)
const descriptive = /\b(?:mean|average|median|recorded|observed|measured|count|score)\b/
function frame(text) {
  const original = normalize(text).replace(/[.!]$/, '')
  if (risk.test(original) || /[;:"“”!?()]/.test(original)) return null
  const scoped = extractTime(original)
  if (!scoped) return null
  const {body, time} = scoped
  let parts, observation = 'DIRECTION'
  for (const [pattern, values] of forms) {
    const m = pattern.exec(body)
    if (m) { parts = values(m); break }
  }
  if (!parts) {
    const m = numeric.exec(body)
    if (!m || m[3] !== m[6] || !descriptive.test(m[1])) return null
    const direction = compare(Number(m[2]), Number(m[5]))
    if (direction === 0) return null
    parts = [m[4], m[7], m[1], direction > 0 ? 'higher' : 'lower']
    observation = 'REPORTED_READINGS'
  }
  const [left, right, metric] = parts.slice(0, 3).map(name)
  if ([left, right, metric].some(x => !x || extraClause.test(x)) || left === right) return null
  const direction = parts[3] === 'equal' ? 0 : up.has(parts[3]) ? 1 : -1
  // Faster/slower describes speed, not the direction of elapsed time. Keep its axis separate.
  const axis = ['faster', 'slower'].includes(parts[3]) ? 'speed'
    : ['shorter','longer'].includes(parts[3]) ? 'length' : 'magnitude'
  const ordered = left < right
  return {groups: ordered ? [left, right] : [right, left], metric, time, axis,
    sign: ordered ? direction : -direction, observation}
}

function align(claim, evidence) {
  return {
    groups: claim.groups.every((group, i) => group === evidence.groups[i]),
    metric: claim.metric === evidence.metric,
    time: claim.time === evidence.time,
    axis: claim.axis === evidence.axis || (claim.sign === 0 && evidence.axis === 'magnitude'),
  }
}
const all = checks => Object.values(checks).every(Boolean)
function held(reason, indices = [], checks = {}) {
  return {status: 'HOLD', reason, indices, checks}
}

// A date can also be the outcome itself. A person's birth and death each have
// one calendar year. Matching the same event avoids treating different study dates as contradictions.
const month = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const year = '([12]\\d{3})'
const datedEvent = new RegExp(`^([a-z][a-z.'’-]*(?: [a-z][a-z.'’-]*){1,5}) (was born|died) (?:in ${year}|on (?:${month} \\d{1,2},? |\\d{1,2} ${month} )${year})$`)
function originalDay(text) {
  const match = normalize(text).match(/ on (?:([a-z]+) (\d+)|(\d+) ([a-z]+))/)
  if (!match) return null
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
  return {day: Number(match[2] ?? match[3]), month: months.indexOf((match[1] ?? match[4]).slice(0, 3))}
}
function eventFact(text) {
  if (!/^\s*\p{Lu}[\p{L}.'’-]+(?:\s+\p{Lu}[\p{L}.'’-]+){1,5}\s+(?:was born|died)\s/u.test(text)) return null
  const m = datedEvent.exec(normalize(text).replace(/\.$/, ''))
  if (!m || /\b(?:no|not|someone|nobody|person|people|man|woman|one|or|and|some|every|the|a|an)\b/.test(m[1])) return null
  if (m[4]) {
    const digits = originalDay(text)
    if (!digits || digits.day < 1 || digits.day > new Date(Date.UTC(Number(m[4]), digits.month + 1, 0)).getUTCDate()) return null
  }
  return {who: m[1], event: m[2], year: m[3] ?? m[4]}
}
function compareEvent(claim, question, sentences, cited) {
  const same = sentences.map((s, i) => ({fact: eventFact(s), i}))
    .filter(({fact}) => fact && fact.who === claim.who && fact.event === claim.event)
  const opposed = same.filter(({fact, i}) => cited.includes(i) && fact.year !== claim.year)
  if (!opposed.length) return held('NO_INCOMPATIBLE_EVENT_YEAR')
  if (new Set(same.map(r => r.fact.year)).size !== 1) return held('CONFLICTING_SOURCE', same.map(r => r.i))
  if (sentences.some(s => /\b(?:disputed|uncertain|may have|might|believed|sometimes|reportedly|incorrect|mistaken|actually)\b/i.test(s))) {
    return held('QUALIFIED_SOURCE', opposed.map(r => r.i))
  }
  const indices = opposed.map(r => r.i)
  return {status: 'CONFIRMED_IN_SCOPE', reason: 'INCOMPATIBLE_YEAR_OF_SAME_EVENT', indices,
    checks: {subject: true, event: true, incompatibleYears: true}, claimSha256: hash(question),
    evidenceSha256: indices.map(i => hash(sentences[i])), roleSha256: {subject: hash(claim.who), event: hash(claim.event)}}
}

// Explicitly opposed factual predicates can also occur outside a quantitative comparison.
function predicateFact(text) {
  const original = normalize(text).replace(/\.$/, '')
  const scoped = extractTime(original)
  if (!scoped) return null
  const m = /^([a-z0-9][a-z0-9 -]{0,70}?) (is|was|are|were) (not )?(eligible for|compatible with|required for|available to|enrolled in|present in|included in|identical to) ([a-z0-9][a-z0-9 -]{0,70})$/.exec(scoped.body)
  if (!m || [m[1], m[5]].some(x => extraClause.test(x) || risk.test(x) || /\b(?:all|some|most|any|every|none|no)\b/.test(x))) return null
  return {subject: name(m[1]), outcome: m[4], target: name(m[5]), time: scoped.time, tense: m[2], negative: Boolean(m[3])}
}
function comparePredicate(claim, question, sentences, cited) {
  const relevant = []
  const relation = ['subject','outcome','target','time','tense']
  for (const [i, text] of sentences.entries()) {
    const fact = predicateFact(text)
    if (fact && relation.every(key => fact[key] === claim[key])) relevant.push({i, fact})
  }
  const observed = relevant.filter(r => cited.includes(r.i) && r.fact.negative !== claim.negative)
  if (!observed.length) return held('NO_MATCHED_OPPOSING_OBSERVATION')
  if (relevant.some(r => r.fact.negative === claim.negative)) return held('CONFLICTING_SOURCE', relevant.map(r => r.i))
  if (sentences.some(s => /\b(?:uncertain|mistaken|retracted|incorrect|preliminary|disputed)\b/i.test(s))) return held('QUALIFIED_SOURCE')
  const indices = observed.map(r => r.i)
  return {status: 'CONFIRMED_IN_SCOPE', reason: 'EXPLICIT_NEGATION_AT_SAME_SCOPE', indices,
    checks: Object.fromEntries(relation.map(key => [key, true])), claimSha256: hash(question),
    evidenceSha256: indices.map(i => hash(sentences[i])), roleSha256: Object.fromEntries(relation.map(k => [k, hash(claim[k])]))}
}
export function reviewRefutation({question, sentences, cited}) {
  if (typeof question !== 'string' || !Array.isArray(sentences) ||
      sentences.some(s => typeof s !== 'string') || !Array.isArray(cited) || !cited.length ||
      new Set(cited).size !== cited.length || cited.some(i => !Number.isInteger(i) || i < 0 || i >= sentences.length)) {
    return held('INVALID_CITATION_OR_INPUT')
  }
  if (sentences.some(s => /\b(?:retracted|withdrawn|misreported|superseded|erratum|incorrectly reported|measurements? (?:were|was) invalid)\b/i.test(s))) {
    return held('SOURCE_CORRECTION_REQUIRES_REVIEW')
  }
  const event = eventFact(question)
  if (event) return compareEvent(event, question, sentences, cited)
  const predicate = predicateFact(question)
  if (predicate) return comparePredicate(predicate, question, sentences, cited)
  const claim = frame(question)
  if (!claim) return held('CLAIM_SCOPE_UNRESOLVED')
  const stated = new Set(cited)
  const readings = sentences.map((s, i) => {
    const evidence = frame(s)
    return evidence && {i, evidence, checks: align(claim, evidence)}
  }).filter(Boolean)
  const sameScope = readings.filter(r => all(r.checks))
  const opposite = sameScope.filter(r => r.evidence.sign !== claim.sign && stated.has(r.i)
    && !(r.evidence.observation === 'REPORTED_READINGS' && (!descriptive.test(claim.metric) || claim.sign === 0)))
  const aligned = sameScope.filter(r => r.evidence.sign === claim.sign)
  if (opposite.length && (aligned.length || new Set(sameScope.map(r => r.evidence.sign)).size > 1)) {
    return held('CONFLICTING_SOURCE', sameScope.map(r => r.i), sameScope[0].checks)
  }
  if (!opposite.length) {
    if (aligned.some(r => stated.has(r.i))) return held('EVIDENCE_SUPPORTS_CLAIM', aligned.filter(r => stated.has(r.i)).map(r => r.i), aligned[0].checks)
    const candidates = readings.filter(r => stated.has(r.i))
    if (!candidates.length) return held('CITED_OBSERVATION_UNRESOLVED')
    const best = candidates.reduce((a, b) =>
      Object.values(b.checks).filter(Boolean).length > Object.values(a.checks).filter(Boolean).length ? b : a)
    return held('NO_MATCHED_OPPOSING_OBSERVATION', [best.i], best.checks)
  }
  // Explicit corrections or qualifications about the same metric need a wider reading.
  const qualified = sentences.some(text => risk.test(normalize(text)) && normalize(text).includes(claim.metric))
  if (qualified) return held('QUALIFIED_SOURCE', opposite.map(r => r.i), opposite[0].checks)
  const indices = opposite.map(r => r.i)
  return {status: 'CONFIRMED_IN_SCOPE', reason: 'OPPOSING_OBSERVATION_AT_SAME_SCOPE', indices,
    checks: opposite[0].checks, claimSha256: hash(question), evidenceSha256: indices.map(i => hash(sentences[i])),
    roleSha256: {groups: claim.groups.map(hash), metric: hash(claim.metric), time: hash(claim.time)},
    claimDirection: claim.sign, observedDirection: opposite[0].evidence.sign}
}

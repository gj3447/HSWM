/** Compare the already-observed same-operator pairs without issuing requests. */

const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const title = 'Execute EVENT using the complete source-bound frames below. Return JSON with prediction and uncertainty strings.'

/** Normalize only the bound provenance fields in the locked judgment presentation. */
export function projectClassificationRequest(request, row) {
  need(request.messages.length === 1 && request.messages[0].role === 'user', 'Unexpected classification wire shape')
  const [message] = request.messages
  const lines = message.content.split('\n')
  need(lines[0] === title && lines.at(-3) === 'EVENT', 'Unexpected classification presentation')
  const payload = JSON.parse(lines[1])
  const [frame] = payload.frames
  const event = JSON.parse(payload.event)
  const analysis = row.stages[0].result.execution.trace
  const classification = row.stages[1].result.execution
  const savedFrame = classification.assembly.payload.frames[0]
  need(payload.contract === 'hswm-semantic-context-predict/v1' && payload.frames.length === 1 &&
    JSON.stringify(payload) === lines[1] && evidenceMatches(payload.event, event, row, analysis) &&
    payload.event === lines.at(-2) && frame.event === payload.event, 'Classification event is not exactly bound to its analysis')
  need(digest(payload.selectionSha256) && payload.selectionSha256 === classification.trace.selectionSha256 &&
    digest(frame.frameSha256) && frame.frameSha256 === savedFrame.frameSha256,
  'Classification provenance fields differ from the saved native trace')

  const projectedEvent = JSON.stringify({ ...event, analysis: { ...event.analysis, traceSha256: '<analysis-trace>' } })
  lines[1] = JSON.stringify({ ...payload, event: projectedEvent, selectionSha256: '<selection>',
    frames: [{ ...frame, event: projectedEvent, frameSha256: '<frame>' }] })
  lines[lines.length - 2] = projectedEvent
  return { ...request, messages: [{ ...message, content: lines.join('\n') }] }
}

function evidenceMatches(raw, event, row, analysis) {
  return JSON.stringify(event) === raw && event.phase === 'JUDGE' &&
    digest(row.analysis?.traceSha256) && event.analysis?.traceSha256 === row.analysis.traceSha256 &&
    event.analysis.traceSha256 === analysis.traceContent.sha256 &&
    event.analysis.text === row.analysis.text && event.analysis.text === analysis.uncertainty
}

function collect(prefix) {
  const scope = new Map()
  const wires = new Map(prefix.raw.map(wire => [wire.number, wire]))
  for (const row of prefix.rows) {
    need(!scope.has(row.caseId), 'Duplicate observed case in arm')
    scope.set(row.caseId, { row, wires: row.wireIds.map(id => wires.get(id)) })
  }
  return scope
}

const fields = ['prompt_tokens', 'completion_tokens', 'total_tokens']
const emptyUsage = () => Object.fromEntries(fields.map(field => [field, 0]))

function reportStage(pairs, step) {
  const phase = step === 0 ? 'ANALYZE' : 'CLASSIFY'
  let requestBytesEqual = 0, projectedRequestsEqual = 0, messagesEqual = 0, predictionsEqual = 0, uncertaintyEqual = 0, fingerprintsEqual = 0
  const totals = { always_reasoned: emptyUsage(), fixed_router: emptyUsage() }
  const differences = []
  for (const [baseline, router] of pairs) {
    const pair = [baseline, router]
    const responses = pair.map((data, i) => {
      const wire = data.wires[step]
      const response = wire.response.response
      const usage = response.usage
      need(data.row.stages[step].phase === phase && response.choices.length === 1 && fields.every(field =>
        Number.isSafeInteger(usage[field]) && usage[field] >= 0) &&
        usage.prompt_tokens + usage.completion_tokens === usage.total_tokens, 'Invalid observed stage accounting')
      const total = i === 0 ? totals.always_reasoned : totals.fixed_router
      for (const field of fields) total[field] += usage[field]
      return response
    })
    const [b, r] = responses
    const [bm, rm] = [b.choices[0].message, r.choices[0].message]
    const [bo, ro] = [bm, rm].map(message => JSON.parse(message.content))
    requestBytesEqual += Number(Buffer.from(baseline.wires[step].requestBody).equals(Buffer.from(router.wires[step].requestBody)))
    if (step === 1) projectedRequestsEqual += Number(equal(...pair.map(data => projectClassificationRequest(data.wires[step].request, data.row))))
    messagesEqual += Number(equal(bm, rm))
    predictionsEqual += Number(bo.prediction === ro.prediction)
    uncertaintyEqual += Number(bo.uncertainty === ro.uncertainty)
    fingerprintsEqual += Number(typeof b.system_fingerprint === 'string' && b.system_fingerprint.length > 0 && b.system_fingerprint === r.system_fingerprint)
    differences.push(r.usage.total_tokens - b.usage.total_tokens)
  }
  return {
    phase, pairs: pairs.length, requestBytesEqual, ...(step === 1 ? { provenanceProjectedRequestsEqual: projectedRequestsEqual } : {}),
    messagesEqual, predictionsEqual, uncertaintyEqual, fingerprintsEqual, totals,
    routerMinusBaseline: Object.fromEntries(fields.map(field => [field, totals.fixed_router[field] - totals.always_reasoned[field]])),
    pairedTokenDifference: { minimum: Math.min(...differences), maximum: Math.max(...differences) }
  }
}

export function compareObservedReasonedPairs(basePrefix, routerPrefix) {
  const left = collect(basePrefix), right = collect(routerPrefix)
  const matched = [...left].filter(([id]) => right.has(id)).map(([id, baseline]) => [baseline, right.get(id)])
  const pairs = matched.filter(pair => pair.every(({ row, wires }) => row.operator === 'reasoned' &&
    row.status === 'COMPLETE' && row.stages.length === 2 && wires.length === 2 && wires.every(Boolean)))
  need(pairs.length > 0, 'No complete observed reasoned pairs')
  return { status: 'VERIFIED_OBSERVED_REASONED_PAIRS', matchedRows: matched.length, observedReasonedPairs: pairs.length,
    excludedMatchedRows: matched.length - pairs.length, stages: [reportStage(pairs, 0), reportStage(pairs, 1)],
    inference: 'SAME_OPERATOR_OBSERVATIONS_NOT_A_DIRECT_SWITCH_OR_CAUSAL_METADATA_EFFECT' }
}

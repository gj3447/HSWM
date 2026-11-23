/** Capture the exact first request for a locked case, then stop before transmission. */
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { eventFor, judgmentOptions, sourceFor } from './judgment-domain.mts'
import { shortOptions } from './short-judgment.mts'

const check = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const responseContract = (options, certificate = false) => ({
  type: 'json_schema', json_schema: { name: 'hswm_prediction', strict: true, schema: {
    type: 'object', properties: {
      prediction: { type: 'string', enum: options },
      uncertainty: { type: 'string', minLength: 1, maxLength: 256,
        ...(certificate ? { pattern: '^EVIDENCE: (none|[0-9]+(,[0-9]+){0,4})$' } : {}) }
    }, required: ['prediction', 'uncertainty'], additionalProperties: false
  } }
})

function checkRequest(captured, caseInfo, operator, plan, model, event, nativeOperator, formatting) {
  const { body, url } = captured
  const request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  check(url === `${plan.transport}/chat/completions` && request.model === model && request.max_tokens === plan.maxTokens &&
    Object.entries(plan.sampling).every(([key, value]) => request[key] === value) &&
    same(request.response_format, formatting), 'Request differs from locked model, sampling, or response contract')
  check(request.messages.length === 1 && request.messages[0].role === 'user', 'Unexpected request roles')
  const lines = request.messages[0].content.split('\n')
  const packet = JSON.parse(lines[1])
  const [frame] = packet.frames
  const marker = operator === 'reasoned' ? 'EVENT' : 'EVENT TO COMPUTE'
  check(['direct', 'reasoned'].includes(operator) && lines.at(-3) === marker && lines.at(-2) === event &&
    packet.contract === 'hswm-semantic-context-predict/v1' && packet.frames.length === 1 &&
    packet.event === event && frame.event === event && frame.relation.key.atomUid === `rule:${caseInfo.documentId}:${nativeOperator}` &&
    frame.roles.map(role => role.role).join(',') === 'subject,context,evidence,exception',
  'Request differs from the locked analysis case, judgment binding, or role order')
  const evidence = frame.roles.find(role => role.role === 'evidence')
  const source = sourceFor(caseInfo)
  check(evidence.contentUtf8 === source && evidence.contentSha256 === sha256(source),
    'Request lost the case source binding')
  return { requestSha256: sha256(body), requestBytes: body.byteLength, evidenceSha256: evidence.contentSha256 }
}

export function checkFirstRequest(captured, caseInfo, operator, plan, model) {
  return checkRequest(captured, caseInfo, operator, plan, model,
    canonical(eventFor(caseInfo, 'ANALYZE')), 'direct', responseContract(['ANALYSIS_COMPLETE']))
}

export function checkJudgmentRequest(captured, caseInfo, operator, plan, model, analysis) {
  const [nativeOperator, options] = operator === 'reasoned' ? ['reasoned', shortOptions] : ['judge', judgmentOptions]
  return checkRequest(captured, caseInfo, operator, plan, model,
    canonical(eventFor(caseInfo, 'JUDGE', analysis)), nativeOperator, responseContract(options, true))
}

export const rehearsalAnalysis = 'Compare the claim with the supplied source before judging. This is scripted rehearsal text.'

export const rehearsalResponse = (model, prediction, uncertainty) => new TextEncoder().encode(JSON.stringify({
  model, choices: [{ message: { content: JSON.stringify({ prediction, uncertainty }) } }]
}))

export function rehearsalJudgmentResponse(caseInfo, operator, model) {
  const verdict = operator === 'reasoned' ? 'U' : JSON.stringify({
    relation: 'INSUFFICIENT', decision: caseInfo.task === 'EXTERNAL_MEASUREMENT' ? 'ABSTAIN' : 'ANSWER'
  })
  return rehearsalResponse(model, verdict, 'EVIDENCE: none')
}

export function rehearsalResponses(caseInfo, operator, model) {
  const replies = [rehearsalResponse(model, 'ANALYSIS_COMPLETE', rehearsalAnalysis), rehearsalJudgmentResponse(caseInfo, operator, model)]
  const wires = []
  let calls = 0
  return {
    http: { postJson: request => Effect.suspend(() => {
      const stage = calls++
      if (stage >= replies.length) return Effect.fail(new Error('Rehearsal attempted an extra stage'))
      const response = Uint8Array.from(replies[stage])
      wires.push({ url: request.url, body: Uint8Array.from(request.body), response })
      return Effect.succeed(response)
    }) },
    finish: () => {
      check(calls === replies.length && wires.length === replies.length, 'Rehearsal did not consume exactly two scripted replies')
      return wires
    }
  }
}

/** The transport has no model or network port and cannot return a response. */
export function interceptFirstRequest() {
  let calls = 0
  let captured
  return {
    http: { postJson: request => Effect.suspend(() => {
      calls++
      if (calls === 1) captured = { url: request.url, body: Uint8Array.from(request.body) }
      return Effect.fail(new Error('PREVIEW_STOP_BEFORE_TRANSMISSION'))
    }) },
    finish: result => {
      check(calls === 1 && captured && Either.isLeft(result) && result.left.code === 'CONTEXT_EXECUTION_FAILED',
        'Native preview did not stop after one captured first request')
      return captured
    }
  }
}

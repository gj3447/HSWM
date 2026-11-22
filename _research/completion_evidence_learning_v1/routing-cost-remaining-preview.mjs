/** Capture the exact first request for a locked case, then stop before transmission. */
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { eventFor, sourceFor } from './judgment-domain.mts'

const check = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const analyzeResponse = {
  type: 'json_schema', json_schema: { name: 'hswm_prediction', strict: true, schema: {
    type: 'object', properties: {
      prediction: { type: 'string', enum: ['ANALYSIS_COMPLETE'] },
      uncertainty: { type: 'string', minLength: 1, maxLength: 256 }
    }, required: ['prediction', 'uncertainty'], additionalProperties: false
  } }
}

export function checkFirstRequest(captured, caseInfo, operator, plan, model) {
  const { body, url } = captured
  const request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  check(url === `${plan.transport}/chat/completions` && request.model === model && request.max_tokens === plan.maxTokens &&
    Object.entries(plan.sampling).every(([key, value]) => request[key] === value) &&
    same(request.response_format, analyzeResponse), 'First request differs from locked model, sampling, or response contract')
  check(request.messages.length === 1 && request.messages[0].role === 'user', 'Unexpected first request roles')
  const lines = request.messages[0].content.split('\n')
  const packet = JSON.parse(lines[1])
  const [frame] = packet.frames
  const event = canonical(eventFor(caseInfo, 'ANALYZE'))
  const marker = operator === 'reasoned' ? 'EVENT' : 'EVENT TO COMPUTE'
  check(['direct', 'reasoned'].includes(operator) && lines.at(-3) === marker && lines.at(-2) === event &&
    packet.contract === 'hswm-semantic-context-predict/v1' && packet.frames.length === 1 &&
    packet.event === event && frame.event === event && frame.relation.key.atomUid === `rule:${caseInfo.documentId}:direct` &&
    frame.roles.map(role => role.role).join(',') === 'subject,context,evidence,exception',
  'First request differs from the locked analysis case or role order')
  const evidence = frame.roles.find(role => role.role === 'evidence')
  const source = sourceFor(caseInfo)
  check(evidence.contentUtf8 === source && evidence.contentSha256 === sha256(source),
    'First request lost the case source binding')
  return { requestSha256: sha256(body), requestBytes: body.byteLength, evidenceSha256: evidence.contentSha256 }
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

/** Adapt the durable completion ledger to one analysis and two ordered judgments. */
import { createDocumentWireLedger, inspectDocumentWire, openDocumentWireContinuation,
  readRecordedDocumentResponse } from './scifact-wire-ledger.mjs'

const require = (condition, detail) => { if (!condition) throw new Error(detail) }

export async function openSharedJudgmentJournal(directory, registration, { measure, confirmScope, send }) {
  const scope = structuredClone(registration)
  const [analysis, ...judgments] = scope.schedule
  require(analysis?.arm === 'shared' && analysis.mode === 'ANALYZE' &&
    typeof analysis.caseId === 'string' && analysis.caseId.length > 0 && judgments.length === 2 &&
    judgments.every(item => item.caseId === analysis.caseId && item.mode === 'JUDGE') &&
    judgments.some(item => item.arm === 'direct') && judgments.some(item => item.arm === 'reasoned'),
  'Shared judgment journal requires one analysis and two registered judgments for the same case')

  const previous = await inspectDocumentWire(directory, scope)
  require(previous.unresolved === null, 'Shared judgment delivery remains unresolved')
  require(previous.budgetProblem === null, 'Recorded shared judgment usage cannot support continuation')
  const writer = previous.status === 'NO_COMPLETION_LEDGER'
    ? await createDocumentWireLedger(directory, scope)
    : previous.complete ? null : await openDocumentWireContinuation(directory, scope, previous)

  let position = 0, replayed = 0, dispatched = 0, busy = false
  return {
    previous: structuredClone(previous),
    counts: () => ({ replayed, dispatched }),
    postJson: async request => {
      require(!busy, 'Shared judgment journal already has an active request')
      const episode = scope.schedule[position]
      require(episode !== undefined && request.url === scope.endpoint, 'Shared judgment request is outside the registered scope')
      busy = true
      try {
        const body = Buffer.from(request.body)
        const endpoint = request.url
        const { model, max_tokens } = JSON.parse(body)
        require(model === scope.model && max_tokens === scope.maxOutputTokens,
          'Shared judgment model or output cap differs from the registered scope')
        const saved = previous.attempts[position]
        let response
        if (saved) {
          response = await readRecordedDocumentResponse(directory, scope, saved, body)
          replayed++
        } else {
          writer.checkEpisode(episode)
          response = await writer.capture(episode, body, await measure(Buffer.from(body)),
            () => confirmScope({ ...episode }, { url: endpoint, body: Buffer.from(body) }), raw => {
              dispatched++
              return send({ url: endpoint, body: Buffer.from(raw) }, { ...episode })
            })
        }
        position++
        return response
      } finally { busy = false }
    }
  }
}

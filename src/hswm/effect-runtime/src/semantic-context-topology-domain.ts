/** Whole-bundle finite preservation, with exact role identity. No NLP abstraction or graph writes. */
import { Either } from "effect"
import type { SemanticReadFrame } from "./canonical-atom-v2-llm-semantic-runtime.js"
import type { CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
import { contextHash, contextError, contextByteLength, decodeContextSpec, type ContextSpec } from "./semantic-context-domain.js"
import { decodeFiniteProgram, finiteProgramAccepts, type FiniteProgram } from "./semantic-context-finite-domain.js"
import { checkFiniteExecution, prepareFiniteExecutionGuard, type FiniteExecutionGuard } from "./semantic-context-finite-execution-domain.js"

const fail = (detail: string) => Either.left(contextError("TOPOLOGY_INVALID", detail))
const same = (a: unknown, b: unknown) => contextHash(a) === contextHash(b)
const roots = (spec: ContextSpec, id: string) => [...new Set([...spec.mandatoryRelationUids, ...(spec.candidates.find(c => c.id === id)?.relationUids ?? [])])]
const roleId = (frame: SemanticReadFrame, ordinal: number) => contextHash({ ordinal, role: frame.roles[ordinal] })

/** Retirement is local candidate incidence only: canonical source atoms and their revisions remain available. */
export const reviewContextRetirement = (before: ContextSpec, rawAfter: unknown, frames: readonly SemanticReadFrame[]) => Either.gen(function* () {
  const after = yield* decodeContextSpec(rawAfter)
  if (!same({ ...before, candidates: null }, { ...after, candidates: null }) ||
    !same(before.candidates.map(c => ({ ...c, relationUids: null })), after.candidates.map(c => ({ ...c, relationUids: null })))) return yield* fail("Only candidate incidence may change; mandatory rules, task, budgets and candidate identity stay fixed")
  if (after.candidates.some(c => c.relationUids.some(uid => !before.candidates.find(old => old.id === c.id)?.relationUids.includes(uid)))) return yield* fail("Retirement cannot introduce or reassign sources")
  const expected = [...new Set([...before.mandatoryRelationUids, ...before.candidates.flatMap(c => c.relationUids)])].sort()
  if (!same(frames.map(f => f.relation.key.atomUid).sort(), expected) || new Set(frames.map(f => f.stateRevision)).size !== 1 || frames.some(f => f.event !== before.event)) return yield* fail("Exact complete source frame set at one task revision is required")
  const rows = []
  for (const candidate of before.candidates) {
    const oldRoots = roots(before, candidate.id), newRoots = roots(after, candidate.id)
    const source = frames.filter(f => oldRoots.includes(f.relation.key.atomUid)), retained = source.filter(f => newRoots.includes(f.relation.key.atomUid))
    const removed = oldRoots.filter(uid => !newRoots.includes(uid))
    if (removed.length === 0) { rows.push({ candidateId: candidate.id, status: "UNCHANGED" as const, removed, assignments: 0, witness: null }); continue }
    const afterRoles = new Set(retained.flatMap(f => f.roles.map((_, i) => roleId(f, i))))
    if (source.some(f => f.roles.some((_, i) => !afterRoles.has(roleId(f, i))))) return yield* fail("Retirement loses an exact participant/owner/content/role occurrence")
    const exceptions = new Set(retained.flatMap(f => f.relation.semantic.exceptionRefs))
    if (source.some(f => f.relation.semantic.exceptionRefs.some(ref => !exceptions.has(ref)))) return yield* fail("Retirement loses a declared exception reference")
    // Unsupported natural language is UNKNOWN, never silently interpreted as a tautology.
    const decoded = yield* Either.all(source.map(f => decodeFiniteProgram(f.relation.semantic.semanticText).pipe(Either.map(program => ({ frame: f, program })),
      Either.mapLeft(e => contextError("TOPOLOGY_UNKNOWN", `Explicit finite meaning unavailable: ${e.code}`)))))
    const columns: Array<{ id: string; values: readonly string[] }> = []
    for (const { frame, program } of decoded) {
      for (const v of program.variables) {
        if (!frame.roles[v.roleOrdinal]) return yield* fail("Finite variable has no exact role")
        const id = roleId(frame, v.roleOrdinal), prior = columns.find(c => c.id === id)
        if (prior && !same(prior.values, v.values)) return yield* fail("Same role has conflicting finite domains")
        if (!prior) columns.push({ id, values: v.values })
      }
    }
    if (columns.length > 16 || columns.reduce((n, c) => n * c.values.length, 1) > 4096) return yield* Either.left(contextError("TOPOLOGY_UNKNOWN", "Whole bundle exceeds 4096 assignments or 16 variables"))
    const assignments = columns.reduce<readonly (readonly string[])[]>((xs, c) => xs.flatMap(x => c.values.map(v => [...x, v])), [[]])
    const evaluate = (uids: readonly string[], row: readonly string[]) => decoded.filter(d => uids.includes(d.frame.relation.key.atomUid)).every(({ frame, program }) =>
      finiteProgramAccepts(program, program.variables.map(v => row[columns.findIndex(c => c.id === roleId(frame, v.roleOrdinal))] ?? "")))
    if (!assignments.some(row => evaluate(oldRoots, row))) return yield* fail("Inconsistent base cannot justify retirement")
    const witness = assignments.find(row => evaluate(oldRoots, row) !== evaluate(newRoots, row))
    const uses = (uids: readonly string[]) => new Set(decoded.filter(d => uids.includes(d.frame.relation.key.atomUid)).flatMap(({ frame, program }) =>
      program.variables.filter(v => frame.roles[v.roleOrdinal]?.role === "exception" && program.expressions.some(e => e.op === "is" && e.variable === v.id)).map(v => roleId(frame, v.roleOrdinal))))
    const afterUses = uses(newRoots)
    if ([...uses(oldRoots)].some(id => !afterUses.has(id))) return yield* fail("Finite exception dependency disappears")
    rows.push({ candidateId: candidate.id, status: witness ? "CHANGED" as const : "PRESERVED" as const, removed, assignments: assignments.length,
      witness: witness ? Object.fromEntries(columns.map((c, i) => [c.id, witness[i]])) : null })
  }
  const changed = rows.some(r => r.removed.length > 0)
  const beforeBytes = before.candidates.map(c => contextByteLength(frames.filter(f => roots(before, c.id).includes(f.relation.key.atomUid))))
  const afterBytes = after.candidates.map(c => contextByteLength(frames.filter(f => roots(after, c.id).includes(f.relation.key.atomUid))))
  return { contract: "hswm-context-retirement-review/v1" as const, beforeSha256: contextHash(before), afterSha256: contextHash(after),
    sourceFramesSha256: contextHash(frames), status: rows.some(r => r.status === "CHANGED") ? "CHANGED" as const : changed ? "PRESERVED" as const : "NO_CHANGE" as const,
    rows, beforeFrameBytes: beforeBytes, afterFrameBytes: afterBytes,
    claimCeiling: "DECLARED_FINITE_CONJUNCTION_AND_ROLE_COVERAGE_NOT_NATURAL_LANGUAGE_OR_FUTURE_LEARNING_EQUIVALENCE" as const }
})

/** A single appended guard may exclude assignments while preserving the existing roles and exceptions. */
export const reviewContextRefinement = (before: ContextSpec, after: ContextSpec, frames: readonly SemanticReadFrame[]) => Either.gen(function* () {
  const changes = after.candidates.filter(candidate => !same(candidate.relationUids, before.candidates.find(old => old.id === candidate.id)?.relationUids))
  const changed = changes[0]
  const prior = before.candidates.find(candidate => candidate.id === changed?.id)
  const addedUid = changed?.relationUids.at(-1)
  if (changes.length !== 1 || !changed || !prior || !addedUid ||
      !same(changed.relationUids.slice(0, -1), prior.relationUids) ||
      before.mandatoryRelationUids.includes(addedUid) || before.candidates.some(candidate => candidate.relationUids.includes(addedUid))) {
    return yield* fail("Refinement must append one new guard root to exactly one existing bundle")
  }
  const inverse = yield* reviewContextRetirement(after, before, frames)
  const row = inverse.rows.find(entry => entry.candidateId === changed.id)
  if (!row?.witness || row.removed.length !== 1 || row.removed[0] !== addedUid) {
    return yield* fail("Guard must strictly refine the finite bundle without making it inconsistent")
  }
  return { contract: "hswm-context-refinement-review/v1" as const, status: "STRENGTHENED" as const,
    beforeSha256: inverse.afterSha256, afterSha256: inverse.beforeSha256, sourceFramesSha256: inverse.sourceFramesSha256,
    candidateId: changed.id, guardUid: addedUid, assignments: row.assignments, excludedAssignment: row.witness,
    beforeFrameBytes: inverse.afterFrameBytes, afterFrameBytes: inverse.beforeFrameBytes,
    claimCeiling: "DECLARED_FINITE_STRENGTHENING_REQUIRES_INDEPENDENT_OUTCOME_COMPARISON" as const }
})

const bindRecordedExecution = (frames: readonly SemanticReadFrame[], event: string, binding: FiniteExecutionGuard) => Either.gen(function* () {
  const selected = yield* Either.all(binding.rules.map(rule => {
    const frame = frames.find(entry => same(entry.relation.key, rule.relationKey))
    return frame ? Either.right(frame) : fail("Recorded finite role binding differs from the current sources")
  }))
  const execution = yield* prepareFiniteExecutionGuard({ event, frames: selected }, binding)
  return { selected, execution }
})

/** Generate one implication using only the observed input tuple of an existing finite frame. */
export const synthesizeObservationGuard = (frames: readonly SemanticReadFrame[], referenceKey: CanonicalAtomV2Key,
  event: string, binding: FiniteExecutionGuard, prediction: string, observedOutput: string) => Either.gen(function* () {
  const { selected, execution } = yield* bindRecordedExecution(frames, event, binding)
  const rule = execution.rules.find(entry => same(entry.relationKey, referenceKey))
  const frame = selected.find(entry => same(entry.relation.key, referenceKey))
  if (!frame || !rule || !rule.outputVariable || rule.inputs.length === 0) {
    return yield* fail("Guard synthesis requires an executed frame with bound input roles and one output")
  }
  if (prediction === observedOutput || checkFiniteExecution(execution, prediction).status !== "SATISFIED" ||
      checkFiniteExecution(execution, observedOutput).status !== "SATISFIED") {
    return yield* fail("Recorded failure must distinguish two outputs allowed by the original finite bundle")
  }
  const expressions: FiniteProgram["expressions"][number][] = rule.inputs.map(({ variable, value }) => ({ op: "is", variable, value }))
  let condition = 0
  for (let index = 1; index < rule.inputs.length; index++) {
    expressions.push({ op: "and", left: condition, right: index })
    condition = expressions.length - 1
  }
  expressions.push({ op: "not", arg: condition }, { op: "is", variable: rule.outputVariable, value: observedOutput })
  expressions.push({ op: "or", left: expressions.length - 2, right: expressions.length - 1 })
  const program = yield* decodeFiniteProgram(JSON.stringify({ contract: "hswm-finite-semantic-program/v1",
    variables: rule.program.variables, expressions, clauses: [{ id: "observed-output", expression: expressions.length - 1 }] }))
  return { frame, program }
})

/** Check the exclusion on the original input and retain at least one possible output on that input. */
export const checkRefinementOutcome = (frames: readonly SemanticReadFrame[], guardUid: string, event: string,
  binding: FiniteExecutionGuard, prediction: string) => Either.gen(function* () {
  const { selected: before, execution: original } = yield* bindRecordedExecution(frames, event, binding)
  const guard = frames.find(frame => frame.relation.key.atomUid === guardUid)
  if (!guard || before.some(frame => frame.relation.key.atomUid === guardUid)) return yield* fail("Expected one additional unobserved guard")
  if (checkFiniteExecution(original, prediction).status !== "SATISFIED") return yield* fail("Original bundle did not allow the recorded prediction")
  const slots = new Map<string, string | null>()
  for (const [index, rule] of original.rules.entries()) {
    const frame = before[index]!
    for (const variable of rule.program.variables) {
      const id = roleId(frame, variable.roleOrdinal)
      const value = variable.id === rule.outputVariable ? null : rule.inputs.find(input => input.variable === variable.id)?.value
      if (value === undefined || slots.has(id) && slots.get(id) !== value) return yield* fail("Recorded role assignments disagree")
      slots.set(id, value)
    }
  }
  const program = yield* decodeFiniteProgram(guard.relation.semantic.semanticText)
  const values = program.variables.map(variable => slots.get(roleId(guard, variable.roleOrdinal)))
  if (values.some(value => value === undefined)) return yield* fail("New guard uses an unobserved role assignment")
  const accepts = (output: string) => finiteProgramAccepts(program, values.map(value => value === null ? output : value ?? ""))
  const alternative = program.variables.find((_, index) => values[index] === null)?.values.find(output =>
    accepts(output) && checkFiniteExecution(original, output).status === "SATISFIED")
  if (accepts(prediction) || alternative === undefined) return yield* fail("Guard must exclude the recorded prediction and leave an output for the same input")
  return { eventSha256: original.eventSha256, excludedPrediction: prediction, admissibleAlternative: alternative }
})

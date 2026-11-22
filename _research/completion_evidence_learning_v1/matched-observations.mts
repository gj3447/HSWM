import { canonical, cases, protocol, type Action } from "./domain.mts"

export const controlledProtocol = Object.freeze({
  ...protocol,
  contract: "hswm-completion-evidence-study/v4",
  explorationAlpha: 6,
  observationInput: "MATCHED_TRAIN_OUTCOMES_V1",
  inferenceBoundary: "EXPOSED_DEVELOPMENT_COHORT; NO_CONFIRMATORY_EFFICACY",
})

export const sharedObservationArms = ["observations", "learned", "removed", "restored"] as const
export const usesMatchedObservations = (plan: { contract: string }, arm: string, split: string): boolean =>
  plan.contract === controlledProtocol.contract && split === "test" && sharedObservationArms.some(candidate => candidate === arm)

type ObservedHop = {
  readonly step: { readonly atomUid: string }
  readonly selectedOperator: string
  readonly action: Action | null
  readonly assessment: { readonly reward: number | null }
}
export type TrainingObservation = { readonly caseId: string; readonly question: string; readonly hops: readonly ObservedHop[] }

const allowedSteps = ["root", ...protocol.trainingSources].map(id => `step:${id}`)
const trainingCases = cases.filter(item => item.split === "train")
const compactAction = (action: Action | null): string => {
  if (action === null) return "INVALID"
  if (action.action === "ABSTAIN") return "ABSTAIN"
  if (action.action === "FOLLOW" && protocol.trainingSources.includes(action.edgeId)) return `FOLLOW ${action.edgeId}`
  if (action.action === "ANSWER" && (action.answer === "SUPPORTED" || action.answer === "NOT_ESTABLISHED")) return action.answer
  throw new Error("Observation included a result outside the registered training scope")
}

/** Preserve the ordered observed choices and rewards without citations or any evaluation labels. */
export function projectTrainingObservations(observed: readonly TrainingObservation[]): string {
  if (observed.length !== trainingCases.length * protocol.rounds) throw new Error("Incomplete training observations")
  const examples = trainingCases.map((item, index) => {
    const rounds = Array.from({ length: protocol.rounds }, (_, round) => {
      const row = observed[round * trainingCases.length + index]
      if (!row || row.caseId !== item.id || row.question !== item.question ||
          !row.hops.length || row.hops.length > protocol.maximumHops) {
        throw new Error("Observation order differs from the registered TRAIN cases")
      }
      return row.hops.map(hop => {
        const { selectedOperator, assessment } = hop
        if (!allowedSteps.includes(hop.step.atomUid) || (selectedOperator !== "direct" && selectedOperator !== "premises") ||
            (assessment.reward !== 0 && assessment.reward !== 1)) {
          throw new Error("Observation is outside the TRAIN source, operator or reward contract")
        }
        return [hop.step.atomUid.slice(5), selectedOperator, compactAction(hop.action), assessment.reward]
      })
    })
    return { question: item.question, rounds }
  })
  return canonical({ fields: ["step", "operator", "observedAction", "externalReward"], examples })
}

/** The native evidence traversal puts this exact text in the provider's EVENT question. */
export function questionWithTrainingObservations(question: string, observations: string): string {
  const input = [
    question,
    "Previous training observations follow. They describe past attempts and external rewards.",
    "Use the current source and its instructions to answer the first question.",
    observations
  ].join("\n\n")
  if (input.length > 4096) throw new Error("Complete observation context exceeds the native question limit")
  return input
}

/**
 * Deterministic public SciFact cases for a new live cost comparison.
 *
 * The semantic-repair holdout is selected only from the local `test` partition.
 * This selector therefore uses `train` candidates only.  It also removes every
 * connected group and normalized claim/source text selected by the canonical
 * 120-pair dataset.  It does not claim that a train record was never displayed
 * in an unrelated historical development session.
 *
 * `loadLiveRoutingCases(HYDRATED_DATA_ROOT)` returns 30 labelled cases for the
 * local evaluator.  `transmittedCases` omits expected labels and rationales and
 * is the only case data intended for model requests.
 */
import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { canonical } from "./domain.mts"
import { loadJudgmentData, loadJudgmentPool } from "./judgment-data.mjs"
import { validateDataset } from "./judgment-domain.mts"

const sha256 = value => createHash("sha256").update(value).digest("hex")
const textKey = item => sha256(item.sentences.join("\n").replace(/\s+/g, " ").trim())
const claimKey = item => item.question.toLowerCase().replace(/\s+/g, " ").trim()
const publicCase = item => ({
  id: item.id,
  claimId: item.claimId,
  documentId: item.documentId,
  group: item.group,
  split: "live_cost_train",
  question: item.question,
  title: item.title,
  sentences: item.sentences,
  task: item.task,
})
const directEligible = item => {
  const words = item.question.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []
  return words.length <= 8 && !/\d/.test(item.question) &&
    !/\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b/i.test(item.question)
}
const order = (panel, item) => sha256(`hswm-live-routing-${panel}-order-v1:${item.id}`)

export const loadLiveRoutingCases = async directory => {
  const previous = await loadJudgmentData(directory)
  const { lock, candidates } = await loadJudgmentPool(directory)
  const usedGroups = new Set(previous.cases.map(item => item.group))
  const usedSources = new Set(previous.cases.map(textKey))
  const usedClaims = new Set(previous.cases.map(claimKey))
  const primary = [], trigger = []
  const ranked = [...candidates].sort((left, right) =>
    sha256(`hswm-live-routing-cost-v1:${left.id}`).localeCompare(sha256(`hswm-live-routing-cost-v1:${right.id}`)))

  for (const relation of ["REFUTED", "INSUFFICIENT", "SUPPORTED"]) {
    const primaryTake = []
    for (const item of ranked) {
      if (item.split !== "train" || item.expected.relation !== relation ||
          usedGroups.has(item.group) || usedSources.has(textKey(item)) || usedClaims.has(claimKey(item))) continue
      primaryTake.push({ ...item, split: "live_cost_train" })
      usedGroups.add(item.group)
      usedSources.add(textKey(item))
      usedClaims.add(claimKey(item))
      if (primaryTake.length === 8) break
    }
    if (primaryTake.length !== 8) throw new Error(`Insufficient fresh primary train groups: ${relation}/${primaryTake.length}`)
    primary.push(...primaryTake)
  }
  for (const relation of ["REFUTED", "INSUFFICIENT", "SUPPORTED"]) {
    const triggerTake = []
    for (const item of ranked) {
      if (item.split !== "train" || item.expected.relation !== relation || !directEligible(item) ||
          usedGroups.has(item.group) || usedSources.has(textKey(item)) || usedClaims.has(claimKey(item))) continue
      triggerTake.push({ ...item, split: "live_cost_train" })
      usedGroups.add(item.group)
      usedSources.add(textKey(item))
      usedClaims.add(claimKey(item))
      if (triggerTake.length === 2) break
    }
    if (triggerTake.length !== 2) throw new Error(`Insufficient direct-eligible trigger train groups: ${relation}/${triggerTake.length}`)
    trigger.push(...triggerTake)
  }
  const panelById = Object.fromEntries([
    ...primary.map(item => [item.id, "primary"]),
    ...trigger.map(item => [item.id, "trigger"]),
  ])
  const orderedPrimary = [...primary].sort((left, right) => order("primary", left).localeCompare(order("primary", right)))
  const orderedTrigger = [...trigger].sort((left, right) => order("trigger", left).localeCompare(order("trigger", right)))
  const selected = [...orderedPrimary, ...orderedTrigger]
  validateDataset(selected)
  return {
    contract: "hswm-live-routing-cases/v1",
    sourceLockSha256: sha256(canonical(lock)),
    selection: "24 primary public train-partition pairs, first 8 per relation by fixed hash before routing eligibility; plus 6 fixed-router trigger cases, next 2 direct-eligible cases per relation after primary exclusion; exclude every canonical 120-pair group and normalized source/claim duplicate; the sealed semantic-repair holdout draws only test-partition candidates and is never read here",
    limitations: [
      "Fresh relative to the canonical 120-pair selection and the sealed test-only repair holdout.",
      "The public train partition may have appeared in an unrelated historical development session, which this selector cannot establish from source bytes alone.",
      "This is a labelled local evaluation subset, not the official SciFact hidden test or a claim of pretraining non-exposure.",
    ],
    excludedCanonicalGroups: previous.cases.map(item => item.group).sort(),
    selectedCaseIdsByPanel: {
      primary: orderedPrimary.map(item => item.id),
      trigger: orderedTrigger.map(item => item.id),
    },
    selectedCaseIdsSha256: sha256(canonical({
      primary: orderedPrimary.map(item => item.id),
      trigger: orderedTrigger.map(item => item.id),
    })),
    panelById,
    cases: selected.map(item => ({ ...item, panel: panelById[item.id] })),
    transmittedCases: selected.map(publicCase),
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  const [hydration, output] = process.argv.slice(2)
  if (!hydration || !output) throw new Error("usage: node live-routing-cases.mjs HYDRATION NEW_MANAGED_CASE_FILE")
  const target = resolve(output)
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const dataset = await loadLiveRoutingCases(resolve(hydration))
  await writeFile(target, `${JSON.stringify(dataset, null, 2)}\n`, { flag: "wx", mode: 0o600 })
  process.stdout.write(JSON.stringify({ contract: dataset.contract, cases: dataset.cases.length,
    panels: Object.values(dataset.panelById).reduce((result, panel) => ({ ...result, [panel]: (result[panel] ?? 0) + 1 }), {}),
    selectedCaseIdsSha256: dataset.selectedCaseIdsSha256, sourceLockSha256: dataset.sourceLockSha256 }) + "\n")
}

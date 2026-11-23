/** Pure pilot boundary checks; no new learning or authorization engine. */
import { cases, protocol, canonical } from "./domain.mts"
import { controlledProtocol } from "./matched-observations.mts"
export interface Episode { readonly label: string; readonly caseId: string; readonly arm: string; readonly mode: "TRAIN" | "AUDIT" }
export const schedule = (): ReadonlyArray<Episode> => {
  const rows: Episode[] = cases.filter(c => c.split === "dev").map(c => ({ label: c.id, caseId: c.id, arm: "development", mode: "AUDIT" }))
  for (let round = 0; round < protocol.rounds; round++) for (const c of cases.filter(c => c.split === "train")) rows.push({ label: `${c.id}-round-${round}`, caseId: c.id, arm: "learned", mode: "TRAIN" })
  for (const [i, c] of cases.filter(c => c.split === "test").entries()) for (const arm of [...protocol.arms.slice(i % protocol.arms.length), ...protocol.arms.slice(0, i % protocol.arms.length)]) rows.push({ label: `${arm}-${c.id}`, caseId: c.id, arm, mode: "AUDIT" })
  return rows
}
export const validateEpisode = (episode: Episode): Episode => {
  const expected = schedule().find(e => e.label === episode.label)
  if (!expected || canonical(expected) !== canonical(episode)) throw new Error("Unregistered episode identity/mode")
  return expected
}
export const validateProtocol = (raw: unknown): void => {
  if (!raw || typeof raw !== "object") throw new Error("Invalid protocol")
  const profile = Reflect.get(raw, "contract") === controlledProtocol.contract ? controlledProtocol : protocol
  for (const [key, value] of Object.entries({ ...profile, cases, schedule: schedule() })) {
    if (!Object.hasOwn(raw, key) || canonical(Reflect.get(raw, key)) !== canonical(value)) throw new Error(`Frozen protocol changed: ${key}`)
  }
}
export const actualTokens = (reply: unknown): number => {
  if (!reply || typeof reply !== "object" || !("usage" in reply) || !reply.usage || typeof reply.usage !== "object" || !("total_tokens" in reply.usage) ||
    typeof reply.usage.total_tokens !== "number" || !Number.isSafeInteger(reply.usage.total_tokens) || reply.usage.total_tokens < 1) throw new Error("Unknown/invalid actual token cost")
  return reply.usage.total_tokens
}
export const validateTokenBudget = (raw: unknown, used: number, maxOutput: number): void => {
  if (!raw || typeof raw !== "object" || !("count" in raw) || !("max_model_len" in raw) ||
    typeof raw.count !== "number" || typeof raw.max_model_len !== "number" || !Number.isSafeInteger(raw.count) || raw.count < 1 ||
    !Number.isSafeInteger(raw.max_model_len) || raw.max_model_len < 1 || !Number.isSafeInteger(used) || used < 0 ||
    maxOutput !== protocol.maxTokens)
    throw new Error("Invalid tokenizer or declared token budget")
  if (raw.count + maxOutput > raw.max_model_len || used + raw.count + maxOutput > protocol.maximumTotalTokens)
    throw new Error(`Complete context exceeds token/model budget: count=${raw.count}, output=${maxOutput}, model_limit=${raw.max_model_len}, used=${used}, study_limit=${protocol.maximumTotalTokens}; no truncation`)
}

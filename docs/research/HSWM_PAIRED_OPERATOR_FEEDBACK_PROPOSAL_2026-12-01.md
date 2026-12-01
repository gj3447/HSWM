# Proposal: paired operator feedback and behaviourally distinct workspace operators

Status: **proposal from a consumer study**, 2026-12-01. Author: Claude Code (agent judgment, SECONDARY_AI).
Not an HSWM result, canon change or efficacy claim. No HSWM source, rule atom or policy was modified.

Consumer evidence: `gj3447/HOW_TO_AGENT_UNIVERSE` @ `7b62faa`, README sections E1–E6. The runs are locked by
record SHA-256 in `research/hswm-seminar/experiments.lock.json` (310 native observations) and
`operator-probe.lock.json` (44 non-native rows). The model was local vLLM `qwen3-4b-real`, with closed-set questions
authored by an AI over a 40-page seminar transcript.

## Code under discussion

- `src/hswm/effect-runtime/src/workspace-activation-runtime.ts:116`: `workspaceActivationSpec` offers exactly two
  candidates, `extract` and `explain`, plus the mandatory `rule:required`.
- `workspace-activation-runtime.ts:150-151`: the rule texts. `rule:required` says “When the question requests an exact
  string, copy original characters…”, and `rule:extract` says “Use exact source wording when requested.”
- `semantic-context-activation-domain.ts:106`: `TANH_REWARD_SGD_COUNT_EXPLORATION`. The outcome reward updates only the arm
  that was executed.

## Observations (consumer runs, same model)

| Run | Finding |
|---|---|
| First 20 native calls | Every call selected `extract`. Each source partition starts with `extract` slightly ahead (0.482 vs 0.450). TRAIN count exploration breaks the tie toward it, so `explain` was never compared. |
| E1 (17 page items) | With the operator fixed at `extract`, wording the output contract changed accuracy 8/17 → 15/17 → 17/17 (enum-constrained decoding). The failures were format failures, e.g. a verbatim source phrase instead of the option code. This is consistent with `rule:required`/`rule:extract` asking for exact source wording; that cause is not isolated. |
| E4 (40 multi-page items) | Two training items were wrong under **both** operators. The policy nevertheless attributed the failure to `extract` and moved two partitions to `explain`. Held-out accuracy was learned 17/20 vs fixed 18/20, with one discordant pair. |
| E5 (30 harder items, paired) | A fresh partition per item and two TRAIN calls run `extract` then `explain` on the same item. Both scored 19/30 with **zero discordant pairs**. The two operators do not change answers on this task. |
| E6 (non-native, same model, evidence and enum contract) | Enumerate-then-answer scored 19/22 vs direct 16/22 (discordant 4 vs 1). On “which is NOT stated” items, direct prompting scored 9/11 while the native path (E5) scored 3/11. |

## Proposals

1. **Paired feedback for operator learning.** When TRAIN budget allows, execute two candidates on the same activation and
   learn from the reward difference, or log uniformly randomised selections for off-policy evaluation. This separates item
   difficulty from operator quality. Evidence: E4 credit misattribution, and LinUCB's requirement of randomly logged traffic for
   offline evaluation (arXiv:1003.0146). A fixed-budget best-arm variant follows TRIPLE (arXiv:2402.09723).
2. **Behaviourally distinct candidates.** `extract` and `explain` produced identical answers on 30/30 paired items. A selectable
   operator set is only learnable when its members behave differently. Candidates to test are `enumerate-then-answer`
   (structured `listed_items` before the prediction), `count-from-list` (the count derived from enumerated items rather than
   generated; E6 saw a correct 3-item list answered “TWO”) and `negation-check` (mark each option stated/not stated before choosing).
3. **Ablate the exact-wording rule on closed-set questions.** Run the same items with and without the `rule:required`/`rule:extract`
   exact-wording sentences when the event declares a code list. Measure format failures and NOT_STATED accuracy separately. The
   3/11 vs 9/11 gap should be decomposed into rule text, frame layout and archived context before any rule is changed.

## Suggested acceptance test

Same model, same pinned items (the HOW_TO_AGENT_UNIVERSE E5 set or an independent one) and the same budget. Pre-register discordant-pair
counts per operator and per question type, and report held-out accuracy with each held-out item used once. A passing structural
check or a single policy revision is not efficacy. Negative or null results are kept.

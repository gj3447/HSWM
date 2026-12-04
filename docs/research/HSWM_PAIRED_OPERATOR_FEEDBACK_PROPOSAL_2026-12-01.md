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

## Addendum (same day): E7 operator-algebra probe

Consumer evidence `gj3447/HOW_TO_AGENT_UNIVERSE` @ `2f0f45c`, `research/hswm-seminar/algebra-probe.lock.json`. It is
non-native (same model, part evidence and enum contract, called outside HSWM).

| Item type | direct | enumerate-then-answer | local judgments + computed set operation | keyed equivalence classes | native E5 |
|---|---|---|---|---|---|
| NOT_STATED | 9/11 | 10/11 | **11/11** (44/44 per-option labels) | — | 3/11 |
| COUNT | 7/11 | 9/11 | 7/11 (item-boundary errors) | **9/11** | 8/11 |

Reading: the model only fails negation when asked to resolve it in one step. Asking for a positive per-option judgment
(stated or not) and computing the complement in code removed every error on these items. For counting, `|S|` was right but `S`
was mis-segmented. Keys that collapse continued lines into one equivalence class fixed over-splitting. Two errors remain where
the parent group was taken as a single element, so a "choose the element sort first" step is next. Both designs were tuned on
the same 22 items and need fresh items before any runtime change.

Algebraic design suggested for workspace operators:

- Treat candidates as composable operators and quotient them by observational equivalence on pinned items. Equivalent
  candidates, as `extract`/`explain` were here, collapse to one choice. Equality saturation (egg, arXiv:2004.03082) and
  (G)KAT (Kozen 1997; arXiv:1907.05920) give the equational vocabulary; LLM operator equivalence can only be approximated by observation.
- Factor each operator into **neural local judgments** (per element) plus **exact algebraic steps** in code (complement,
  cardinality, quotient by key). Supporting work: PAL arXiv:2211.10435, PoT arXiv:2211.12588, Least-to-Most arXiv:2205.10625,
  semantic operators arXiv:2407.11418, negation arXiv:2306.08189 and arXiv:2310.15941.
- Learn the selection among non-equivalent operators from paired or relative feedback on the same item: dueling bandits
  arXiv:1312.3393, the counterfactual baseline in COMA arXiv:1705.08926, and leave-one-out baselines in arXiv:2402.14740.

## Addendum 2 (same day): E8 preregistered replication — correction

Consumer evidence `gj3447/HOW_TO_AGENT_UNIVERSE` @ `ef5c861`, `fresh-probe.lock.json`. The run is non-native. It used 24 fresh items whose
conditions and decision rule were committed before running (`a7bc38c`).

- **Replicated:** per-option stated/not-stated judgments plus a computed complement scored 11/12 vs 9/12 for direct answering
  on NOT_STATED items, with 3 vs 1 discordant pairs. The single miss abstained (three options marked not stated) instead of guessing.
- **Not replicated — correction to the E7 count claim:** keyed equivalence-class counting scored 7/12 and sort-first counting 6/12,
  vs 8/12 for direct answering. The E7 count gain was overfitting. Occurrence counts are **multiset** cardinalities, and keying by name
  collapsed repeated occurrences (4→1). Article counts instead need continued lines merged. The equivalence relation must depend
  on the element sort (identity by name vs identity by position). One keyed rule for all counts is wrong.

Revised suggestion: adopt the complement decomposition for negation as a candidate operator. Treat counting operators as
sort-dependent (set vs multiset) and validate the sort-selection rule on further preregistered items before proposing it.

## Addendum 3 (same day): E9 preregistered, rule-generated items

Consumer evidence `gj3447/HOW_TO_AGENT_UNIVERSE` @ `495a0dd`, `e9.lock.json`. The run is non-native: 60 items generated deterministically with
truth computed by code, and an exact two-sided sign-test rule fixed before running (`6ee8793`).

- **Occurrence counting — significant:** the model returns only the target string and code counts its occurrences in the page.
  This scored 15/15 vs 2/15 for direct answering (13 vs 0 discordant, p=0.0002). Name-keyed counting gave no gain (2/15). Counting is a
  multiset operation whose interpretation belongs in code.
- **Distinct-item counting:** keyed distinct count 11/15 and sort-dependent 10/15 vs 8/15 direct. Not decided.
- **Negation via complement — not supported on generated items:** 21/30 vs 27/30 direct (1 vs 7, p=0.07). Per-option label
  accuracy fell to 88% on short name fragments. An exact complement needs every label right, while direct answering only needs a
  relative judgment. A guarded operator (`if |complement| = 1 then complement else direct`) is the next preregistered hypothesis;
  post-hoc it never underperformed either arm on E7/E8/E9.

Updated suggestion: a candidate count operator should classify the sort and, for occurrence counts, return the target for code
counting. Negation should be guarded by a uniqueness test, not used as an unconditional complement.

## Addendum 4 (same day): E10 preregistered — guarded complement, model-listed elements

Consumer evidence `gj3447/HOW_TO_AGENT_UNIVERSE` @ `734a279`, `e10.lock.json`. The run is non-native and was preregistered at `e65fbf2`.

- **Guarded complement** (complement when it has exactly one element, else direct) matched the better arm on 30 new items:
  27/30 vs 27/30 direct and 24/30 complement. Not significant, but never worse. A guard makes the algebraic operator safe to deploy.
- **Model-listed elements fail:** asking the model to list every word occurrence for code-side de-duplication scored 3/19 vs
  7/19 direct. The small model degenerated into repeated tokens or mixed in other pages.
- **Combined with E9 (occurrence counts 15/15 when the model only names the target):** the model should emit the *predicate*
  (intension), and code should extract and count the elements (extension). Candidate operators should be "compile a query, let the
  engine evaluate it", not "generate the elements".

## Addendum 5 (same day): E11 preregistered — the model compiles a query, code evaluates it

Consumer evidence `gj3447/HOW_TO_AGENT_UNIVERSE` @ `48b8a14`, `e11.lock.json`. The run is non-native and was preregistered at `92da70f`.
It used 40 generated count items over five predicate families (prefix, suffix, contains, all-caps, minimum length). On every item,
occurrence and distinct counts differ.

- **Query compilation:** the model sees only the question and returns `{page, unit, kind, value, min_length}`, and code evaluates it on the
  page text. This scored **40/40 vs 6/40** for direct answering (34 vs 0 discordant, p=1.2e-10), with 8/8 in every family. It used 22% of
  the direct arm's tokens, because no evidence is sent.
- Strict query equality was 9/40. All 31 differences were an unused `min_length` field, and the post-hoc semantic match was 40/40.
  Compiled queries should be compared up to observational equivalence, not syntax.
- **Limits:** the questions were templated from the query language, so translation was easy. Paraphrased questions, predicates outside the
  query language, and other documents and models are untested.

Suggestion: a workspace operator for counting and set questions should be "translate into a closed query language, then evaluate
deterministically against the evidence store". It should fall back to direct answering when the query does not parse, as in the E10 guard.

## Addendum 6 (2026-12-03): E12 and native E13. Implemented as the opt-in `query` operator

- **E12** (non-native, preregistered `b083019`, consumer `d04c634`): with paraphrased questions, query compilation scored 36/40 vs direct
  3/40. The model never chose `UNSUPPORTED` on 30 out-of-language items. Instead it forced the nearest query, for example "exactly n letters"
  became `MIN_LENGTH n`. Self-reported guards therefore do not work. Wrong queries almost always produced a count outside the options (27/28).
  A code-side domain check, which answers only when the count is one of the options, was never worse than direct answering.
- **Implementation:** HSWM `ff53117`/`355cd75`, `workspace-query-domain.ts` plus the opt-in `WORKSPACE_QUERY_OPERATORS` seed.
  - The model emits one `hswm-count-query/v1` line, and the pure interpreter evaluates it on the active evidence.
  - Unsupported, malformed or out-of-option queries answer nothing and earn no reward.
  - The caller judges the interpreted answer.
  - Existing partitions are unchanged.
- **Native E13** (preregistered `a91c349`, consumer `4be643d`, 220 calls):
  - All 10 part partitions admitted outcome-bound revisions.
  - A separate AUDIT process reused them with zero writes and selected `query` on 70/70 items.
  - Guarded answers on new paraphrased items scored 34/40 vs 6/40 for the current extract/explain path (28/0, p=7.5e-9).
  - Out-of-language items scored 10/30 vs 6/30 (4/0).

Open: the query language covers only English-word counts. Partitions learn separately, and mixed question types were not tested.

## Addendum 7 (2026-12-03): query language v2 and mixed native partitions (E14)

HSWM `72a27ae` adds `SELECT ABSENT|PRESENT` over caller-declared option terms and the opt-in `workspace-intent/v2` profile. The profile adds
two features for the declared answer structure. Consumer E14 (preregistered `1963830`, 480 native calls, `1fddfd7`) mixed hand-written,
generated-negation and count items in one partition per part.

- Guarded counts scored 19/40 vs 8/40 (12/1, p=0.0034). Other kinds did not get worse: 17 vs 18, 26 vs 26 and 4 vs 4.
- The learned policy never selected `SELECT` for generated negation items in AUDIT, although it was 9/9 in TRAIN. Hand-written items share
  the "declared terms" feature (38/40), and `SELECT` failed on 13 of 14 of them. Count-based exploration is not context-conditioned, so
  `query` was tried only twice on count items.
- This makes proposal 1 concrete: same-item paired TRAIN, or context-conditioned exploration (LinUCB, arXiv:1003.0146). Features should
  separate question intent, not only answer format. The operators were accurate where selected; the gap is selection credit assignment.

## Addendum 8 (2026-12-03): context-conditioned exploration fixes count selection (E15)

HSWM `6537afa` adds the opt-in v3 workspace profile. It uses the existing `DISJOINT_LINUCB_RIDGE_1` policy, whose exploration radius
depends on the feature vector, over the v2 features plus fixed count/negation cues taken from training templates only. No shared activation
code changed. Consumer E15 (preregistered `2f6e5b1`, 480 native calls, `0bf9b7e`) repeated E14 with this profile:

- `query` was explored 28 times on count items in TRAIN (twice in E14) and selected on 29/40 in AUDIT. Guarded counts scored 23/40 vs 7/40
  (16/0, p=3.1e-5).
- On generated negation items, native `explain` was already 18/19 in TRAIN and `query` 2/4, so the policy kept `explain` (26 vs 26).
  This is correct under the reward. The preregistered selection target was not met because its premise (a weak native path, as in E5)
  did not hold.
- Open items:
  - Cue generalisation: cues fired on 24/40 paraphrased count questions.
  - An in-runtime guard that hands an unanswered query to the next arm in the same activation (it needs a forced-arm decision in the shared
    activation runtime).

## Addendum 9 (2026-12-03): second-document replication (E16) and type-directed decoding (E17)

- **E16** (preregistered `b4ee2db`, 262 native calls) replicated E15 on the HSWM atlas topic `causal_composition_experiment_spine`
  (HSWM `58f1d4f`). There the native path was weak on negation (12/30 in TRAIN).
  - The v3 policy learned `SELECT`: 16/16 in TRAIN, selected on 24/30 in AUDIT.
  - Guarded negation scored 27/30 vs 14/30 (13/0, p=2.4e-4), and counts 18/32 vs 2/32.
  - Selection therefore follows which operator is better on the document. On the seminar it rightly stayed with `explain`.
- **E17** (preregistered `d2d77d2`, HSWM `89c4a1c`) added `workspaceQueryPattern`. The declared answer structure types the grammar:
  numeric codes admit only COUNT, term codes only SELECT.
  - Counts compiled as SELECT went from 12 to 0.
  - Guarded counts scored 27/32 vs 4/32 (23/0, p=2.4e-7), and negation 27/30 vs 16/30.
  - The remaining failures are segment labels. These are a finite, caller-known set and can be typed the same way.

## Addendum 10 (2026-12-03): segment-typed decoding on the seminar (E18)

HSWM `8dc3c5d` types the `IN` label by the markers present in the evidence. Consumer E18 (preregistered `fda89d8`, 480 native calls,
`8451c03`) reran the E15 seminar design with only the decoding pattern changed: guarded counts 30/40 vs 9/40 (21/0, p=9.5e-7; E15 23/40),
unanswered in-language count queries 8 → 2, no invented labels, other kinds not worse (28 vs 26, 20 vs 19, 4 vs 4). The model still
never returns `UNSUPPORTED` for out-of-language conditions; the code-side option check remains the only defence there.

## Addendum 11 (2026-12-03): wider query language v3 (E19)

HSWM `e8175c1` adds an opt-in query language `hswm-workspace-query/v3` (`EXACT_LENGTH n`, `VOWEL_START`, `MIN_OCCURRENCE n`); the seeded
rule of a partition fixes its interpreter language. Consumer E19 (preregistered `e509b52`, 600 native calls, `894fd8c`) reran the E18
seminar design with the v3 rule and grammar and 60 added audit items. Fresh items for the new predicates: guarded 19/30 vs 7/30 (12/0,
p=4.9e-4). The earlier out-of-language items, now expressible, stayed undecided (8/30 vs 4/30, p=0.125). In-language counts 31/40 vs
7/40; other kinds not worse. All 41 queries emitted for new-predicate items had the right predicate, argument and segment; 20 chose the
wrong counting unit (OCCURRENCE vs DISTINCT) and every query with the right unit was correct. Five wrong-unit or forced queries produced
a count that happened to be an option, so the option check passed a wrong answer. `UNSUPPORTED` was still never returned (0 of 600 rows).
The results-log entry for E19 is deferred: `F1_R8_RESULTS_LOG.md` carries another session's uncommitted lines.

## Addendum 12 (2026-12-03): count unit repair, held-out second document (E20)

HSWM `3f5d7f0` adds an opt-in interpreter option `hswm-count-unit-repair/v1`: with declared numeric options, if the count under the
stated OCCURRENCE/DISTINCT unit is not a listed option and the other unit's count is exactly one listed option, the interpreter answers
with that unit and records the repair. The rule was chosen by replaying the E19 seminar queries (no calls), so consumer E20
(preregistered `d71309c`, 382 native calls, `0d91c3a`) tested it on the second document with new items: new-predicate items guarded
29/30 vs 8/30 (21/0, p=9.5e-7), in-language counts 30/32 vs 3/32, NOT_STATED 27/30 vs 16/30, inexpressible conditions 5/30 vs 5/30.
On the same queries without repair the first two are 25 and 29: the repair added 5 items (unit errors were 5 of 30 here, 20 of 41 on the
seminar). Cost: of 5 answered queries for inexpressible conditions 3 were wrong, one of them created by the repair. `UNSUPPORTED` was
never returned. The results-log entry is deferred as in Addendum 11.

## Addendum 13 (2026-12-03): query grounding guard, open numeric answers (E21)

HSWM `14616ab` adds an opt-in interpreter option `hswm-query-grounding/v1`: a count query is not answered (`UNGROUNDED`, reward 0) when
its letters are not an ASCII run of the question (answer codes excluded), its number is not written in the question as digits, or its
condition is a tautology of the word definition (`MIN_LENGTH 1..2`, `MIN_OCCURRENCE 1`). Model re-verification was tried first on the E19
rows and rejected: yes/no accepted every query (0 of 30 wrong ones refused), forced choice refused 17-18 of 30 and discarded 5-8 of 69
correct ones. Consumer E21 (preregistered `73d6767`, 496 native calls, second document, answers without options): expressible open counts
guarded 26/27 vs 0/27 (p=3.0e-8). The guard blocked 42 wrong query answers and no right one (p=4.5e-13) outside a designed cost: all 10
correct queries for questions that write the number as a word were blocked. On families written before any model output existed it
blocked 28 of 30 forced queries. Remaining hole: substitution by an argument-free predicate (`VOWEL_START` gave 17 wrong answers).
The guard does not raise accuracy (the fallback scores 0 on open counts); it reduces wrong answers issued as interpreter results from
59 to 17. `UNSUPPORTED` stayed at 0 on count items. The results-log entry is deferred as in Addendum 11.

## Addendum 14 (2026-12-04): relational queries, a negative result (E22, E23)

Addenda 4-13 showed the query operator on one domain, counting English words. HSWM `9a4f38d` adds query language v4 with
`REACH <COUNT|SELECT> <start id> <OUT|IN> <RELATION|ANY> [<OUT|IN> <RELATION|ANY>]` over evidence lines `NODE <id> = <name>` and
`EDGE <from> <RELATION> <to>`; `4bda07f` lets a caller restrict typed decoding to REACH. Both are opt-in; v2/v3 partitions are unchanged.
Consumer E22 (preregistered `b4a3b06`, amended `d9ce713`, 276 native calls) asked relational questions over the seminar's own graph
(152 nodes, 166 relations, 7 parts): expressible items guarded 26/64 vs 24/64 for the current path (5/3, p=0.73); the preregistered
primary hypotheses failed. 15 of 36 query lines were word-domain lines (`SELECT PRESENT`, `COUNT ... PREFIX`) and the policy chose
`query` on 14 of 64 audit items. Consumer E23 (preregistered `8e1f898`, post hoc, fresh items, decoding restricted to REACH, 276 calls):
19/64 vs 17/64 (3/1, p=0.63); the policy never chose `query` in AUDIT. Of 10 TRAIN query lines one equalled the gold query and 6
reversed the direction of the relation. The current path is at chance on these items too (4 options).
Reading: the division of labour holds only where the model can write the query. A 4B model compiled word predicates (Addendum 11) and
did not compile relation direction. What held in both runs is the safety property: wrong queries mostly ended as `NO_OPTION`
(8 of 9 in E23), the policy dropped the unrewarded operator, and the guarded arm was never worse than the current path.
Not measured: a larger model, a rule text with examples, more TRAIN items per partition. The results-log entry is deferred as in Addendum 11.

## Addendum 15 (2026-12-04): larger model and forced query on the relational items (E24, E25)

Consumer E24 (preregistered `8873f9e`, 276 native calls) reran E23 with `qwen3.8-27b` (thinking disabled) and nothing else changed:
the current path answered 53/64 expressible items (4B: 17/64) and the query-operator arm 49/64 (3/7, p=0.34). The policy selected
`query` on no TRAIN or AUDIT item: `extract` was rewarded from the first item and exploration never reached `query`.
Consumer E25 (preregistered `8f7392b`, non-native, 164 calls) forced one query prompt per audit item for both models (REACH-only typed
decoding, HSWM `4bda07f` interpreter with grounding):

| model | query alone | current path B | query, else B | discordant | lines equal to gold | wrong answers from an evaluated query |
|---|---|---|---|---|---|---|
| 4B | 13/64 | 17/64 | 25/64 | 9/1, p=0.021 | 12/64 | 6 |
| 27B | 38/64 | 53/64 | 57/64 | 4/0, p=0.125 | 38/64 | 0 |

Query alone is below the current path for both models; the guarded sequence "query, else the current path" is at or above it for both.
Every answered 27B query was right; its 26 wrong lines stopped at the option check (15), `UNSUPPORTED` (8) or grounding (3). The 4B model
wrote one-step OUT queries (12/17 exact) and no one-step IN or two-step query. On 18 inexpressible items the 27B model returned
`UNSUPPORTED` 16 times and the 4B model 11 times (0 in the word-count experiments).
Reading for this proposal: a policy that selects one operator per context cannot obtain this gain. In E23 and E24 it dropped `query`,
while a per-item guarded sequence over the same operators is never below the current path in these records. That combinator is computed
here from recorded rows; it is not implemented in the runtime (operator selection has no candidate exclusion or fallback step).
Not measured: the native prompt with forced query, the 27B model with thinking, other graphs. The results-log entry is deferred as in Addendum 11.

## Addendum 16 (2026-12-04): query-then-fallback as native partitions (E26)

HSWM `33ad9b5` adds `WORKSPACE_QUERY_ONLY_OPERATORS` (a partition whose only candidate is `query`) and `workspaceQueryUnanswered`.
Consumer E26 (preregistered `f3ab9bc`) ran the guarded sequence natively for both local models: per part a query-only partition Q,
a default partition F that receives only the items Q did not answer (TRAIN and AUDIT), and a default partition B that receives all
items. The sequence answer is Q's when `ANSWERED`, else F's. 64 fresh expressible audit items, 18 reused inexpressible ones.

| model | Q alone | current path B | sequence | discordant | lines equal to gold | wrong answers from an evaluated query |
|---|---|---|---|---|---|---|
| 4B (365 calls) | 24/64 | 23/64 | 40/64 | 19/2, p=2.2e-4 | 22/64 | 5 |
| 27B (305 calls) | 50/64 | 51/64 | 61/64 | 12/2, p=0.013 | 50/64 | 0 |

Both preregistered primary hypotheses held. The gain sits on the items the query answers (27B: 50 of 50 right where B had 41;
4B: 24 of 29 where B had 10); on the items handed over, F and B are alike. On the 18 inexpressible items there is no gain and a risk:
the 27B model returned `UNSUPPORTED` 10 times and issued 6 wrong interpreter answers (sequence 11 vs 12); 4B 4 vs 6 with 1 wrong answer.
Interruption: one 4B audit call returned an empty body; the request is kept and the item was sent once more.
Reading for this proposal: with E23-E25, the combinator matters more than the selector. One-of-N selection dropped `query`; a guarded
sequence over the same operators is above the current path for a small and a larger model. The sequence here joins two partitions in the
consumer port. A step inside one partition (run `query`, on a non-answer run the policy's choice among the rest, learn from both
outcomes) is not implemented: the selection and replay code it needs is under another session's uncommitted edits.
Not measured: the sequence on word-count items, other graphs, the 27B model with thinking. The results-log entry is deferred as in Addendum 11.

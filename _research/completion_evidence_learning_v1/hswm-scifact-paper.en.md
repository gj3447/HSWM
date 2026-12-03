# Which Scientific Refutation Candidates Should Be Reviewed First? A Paired Evaluation on SciFact
**공동저자**　초공동의 용사 · 라경준 · 메타휴모토닉
**연구 저장소**　[github.com/gj3447/HSWM](https://github.com/gj3447/HSWM)
3 December 2026 · Preprint v1.1

## Abstract

We study how to prioritize scientific claims for human review when a model says that a paper refutes them. On 243 public SciFact claim-abstract pairs, a reasoned HSWM program flagged 46 candidates, including 28 annotated refutations. Requiring a second program to agree and both programs to cite valid sentence indices retained 27 refutations among 37 candidates. Precision rose from 60.9% to 73.0% and recall fell from 71.8% to 69.2%. With identical per-abstract budgets totaling 206 sentences on 149 annotated pairs, HSWM recovered a complete annotated evidence set on 115 pairs and TF-IDF on 79. On 61 previously inspected development pairs, HSWM, VeriSci-SciBERT and Gemma 4 E4B correctly classified 42, 35 and 50 pairs, respectively. Gemma recovered 22 of 25 insufficient-evidence cases versus 14 for HSWM. Of 18 disagreements in correctness, Gemma alone was correct on 13 and HSWM alone on five (exact paired p=0.096). An independent November 2026 release had 107 traceable training-split pairs in common with our study and no development pairs. These findings quantify a review-workload trade-off on observed documents. Generalization and the contribution of the HSWM graph require prospective controls.

**Keywords**　scientific claim verification · review prioritization · evidence retrieval · SciFact · HSWM

## 1. Introduction

When two programs both answer “refuted,” should a reader inspect that paper first? Agreement can repeat an error, but it can also remove false alarms if disagreement is concentrated among them. This question requires more than aggregate accuracy: it requires recording which candidates leave a review queue and whether correct refutations are lost.

The Hypergraph Semantic Weight Map (HSWM) organizes local language-model computation through hypergraph relations. The evaluated object here is narrower: two fixed literature-judgment programs and a queue constructed from their outputs. We ask whether agreement improves the queue’s reference-refutation precision, whether citations recover annotated evidence under a matched budget, and how observed decisions compare with public scientific-verification systems.

## 2. Data and Methods

### 2.1 Fixed SciFact cohort

SciFact labels the relation between a claim and supplied abstract as SUPPORT, CONTRADICT, or NOT ENOUGH INFO and supplies rationale annotations where evidence is available [1]. The unit is one claim-abstract pair. The fixed public cohort contains 243 pairs, one per connected claim-document group after known prior overlaps: 182 original train pairs and 61 development pairs. Reference labels are 110 support, 39 refute, and 94 insufficient. Abstract retrieval is outside this evaluation. The source document is given and methods may select evidence within it.

The direct and reasoned programs use the same registered model name, qwen3-4b-real. Each creates its own intermediate analysis, then returns a final relation and sentence indices. Labels and rationale annotations are joined after prediction. The provider registration is not an independent attestation of identical underlying weights.

### 2.2 Agreement queue and evidence budget

The baseline queue contains reasoned predictions of REFUTED with valid citations. The agreement queue additionally requires a direct REFUTED prediction and non-empty, in-range, non-duplicated citations from both programs. The programs need not cite the same sentence. This is a human review-prioritization rule; structural citation validity does not itself prove semantic contradiction.

For 149 pairs with annotated evidence, K is the number of structurally valid HSWM citation indices. A TF-IDF selector chooses K sentences from the same abstract. K=0 pairs remain in the denominator. Success means including every sentence of at least one annotated rationale set. The lexical baseline uses fixed English stop words, tokenization, cosine similarity, and ascending sentence index for ties.

### 2.3 Public comparators

The general comparator, cross-encoder/nli-deberta-v3-small, maps entailment, contradiction, and neutral to support, refute, and insufficient. It receives title plus full abstract as premise and claim as hypothesis. Inputs exceeding 512 tokens are withheld in the primary comparison; common untruncated and truncation-permitted aggregates are reported separately. It returns no citation indices.

The specialist diagnostic excludes the 182 official train pairs. On the remaining 61 official development pairs, authors’ public VeriSci SciBERT rationale selector (SciFact-trained) scores each abstract sentence paired with the claim at threshold 0.5. Empty selection returns insufficient; otherwise selected sentences and the claim enter the FEVER-plus-SciFact label predictor. Gold labels and rationales are not supplied. This is an overlap-conditioned public-development diagnostic, not an independent heldout test.

## 3. Results

### 3.1 Review queue

| Condition | Candidates | Reference refutations | False positives | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reasoned refutation | 46 | 28 | 18 | 60.9% | 71.8% |
| Direct also refutes | 39 | 28 | 11 | 71.8% | 71.8% |
| Both citations valid | 37 | 27 | 10 | 73.0% | 69.2% |

The seven pairs removed by direct-program disagreement were baseline false positives: five reference supports and two insufficient pairs. Citation-form validation then removed one false positive and one reference refutation.

![Figure 1. Composition of refutation candidates before and after agreement and valid citations.](scifact-review-figure-20261203.en.svg)

Uniformly retaining 37 of the original 46 candidates gives an expected 22.52 correct refutations. The one-sided fixed-population hypergeometric probability of retaining at least 27 is 0.00116. This is a descriptive random-retention control only: the rule was chosen after inspection. In a shared-analysis auxiliary condition, precision changed from 30/49 to 29/43. A historical 30-pair regression selected the same nine correct refutations in both queues.

### 3.2 Labels and evidence recovery

| Task and denominator | HSWM | Public comparator |
| --- | ---: | ---: |
| Three-way label-correct, 243 pairs | 182/243 (74.9%) | DeBERTa NLI 101/243 (41.6%) |
| Label-correct, common 209 untruncated pairs | 158/209 (75.6%) | 101/209 (48.3%) |
| Actual refutations among 26 review-budget pairs | Agreement queue 19/26 | Top contradiction score 10/26 |
| Complete reference evidence recovery, 206 selections | 115/149 (77.2%) | TF-IDF 79/149 (53.0%) |

HSWM was label-, action-, and evidence-correct on 170/243 pairs. Allowing maximum-label decisions for 34 truncated NLI inputs yields 109/243 correct labels. On the evidence task, both methods succeeded for 76 pairs, HSWM only for 39, TF-IDF only for 3, and neither for 31. The 20 K=0 pairs remain failures for both. On the 36 development pairs with annotated evidence, HSWM recovered 26 sets and TF-IDF 19.

### 3.3 Specialist 61-pair diagnostic

| Official development 61 pairs | HSWM | VeriSci SciBERT |
| --- | ---: | ---: |
| Three-way label-correct | 42/61 (68.9%) | 35/61 (57.4%) |
| Label and complete evidence-citation correct | 38/61 (62.3%) | 28/61 (45.9%) |
| Support prediction among 26 supports | 22/26 | 12/26 |
| Refute prediction among 10 refutations | 6/10 | 4/10 |
| Insufficient prediction among 25 insufficient pairs | 14/25 | 19/25 |

Both labels were correct for 22 pairs; HSWM alone was correct for 20, VeriSci alone for 13, and both were incorrect for 6. The exact paired McNemar result is p=0.296, so the observed seven-pair difference does not establish consistent specialist-model superiority. On the 36 development pairs with annotated evidence, VeriSci selected 65 sentences and completely recovered 29 evidence sets, while HSWM selected 55 and recovered 26. Their sentence budgets differ.

### 3.4 A 2026 open-weight model on the same development pairs

We ran Google's instruction-tuned Gemma 4 E4B with the official QAT Q4_0 weights, a 4,096-token context, greedy decoding and a grammar restricting output to one of three labels. Gemma received the same title, full abstract and claim as the native HSWM program. No input was truncated. The comparison protocol preceded scoring. Gemma used one label-only call, whereas HSWM generated intermediate analysis and citations. This experiment does not match inference budgets or measure Gemma's evidence recovery. [Protocol](current-open-comparison-protocol-20261203.md) · [Google model](https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf) · [Inference](compare_gemma4_dev.py)

| Official dev, identical 61 pairs | HSWM reasoned | Gemma 4 E4B |
| --- | ---: | ---: |
| Label correct | 42/61 (68.9%) | 50/61 (82.0%) |
| Three-class macro-F1 | 0.669 | 0.780 |
| Support identified | 22/26 | 22/26 |
| Refutation identified | 6/10 | 6/10 |
| Insufficient evidence identified | 14/25 | 22/25 |
| Abstentions | 2/61 | 0/61 |

All eight additional net correct decisions came from insufficient-evidence cases. Both systems were correct on 37 pairs, only HSWM on five, only Gemma on 13, and neither on six (two-sided exact McNemar p=0.096). Identical counts within a class do not imply identical predictions on individual pairs.

### 3.5 Regrading independently released predictions

Lakshmi Narayanan P and colleagues compared three open language models on 2,035 SciFact and CliniFact examples in November 2026. Their standalone systems used up to five sentences selected by hybrid retrieval. We normalized label names on both sides and recovered their full-release macro-F1 scores of 0.7937 for Qwen3-8B, 0.7204 for Llama 3.1-8B, and 0.6388 for Mistral-7B. Of 448 released SciFact source pairs, 107 matched our cohort by claim and document identifiers and exact claim and abstract text. We checked the retrieved sentence indices and text against the abstracts and the labels against SciFact. All 107 came from the official training split, with 79 supports, 28 refutations and no insufficient-evidence examples. There were zero matches within our 61 development pairs. [Study, v2](https://arxiv.org/abs/2611.03093v2) · [Frozen author release](https://github.com/plan28-06/Scientific_Claim_Verification_Pipeline/tree/3a40641e15cb182c686e7fec2238348dc756744e)

| System on overlapping training pairs | Labels correct | Refutations identified |
| --- | ---: | ---: |
| HSWM reasoned, full abstract | 80/107 | 21/28 |
| Qwen3-8B, retrieved sentences | 77/107 | 22/28 |
| Llama 3.1-8B, retrieved sentences | 79/107 | 12/28 |
| Mistral-7B, retrieved sentences | 79/107 | 7/28 |

Qwen recovered one more reference refutation than HSWM despite scoring three fewer correct labels overall. The external study's rule of converting NLI/LLM disagreement to insufficient evidence also reduced macro-F1 relative to standalone Qwen. Our triage rule instead defers candidates for human review. Improving queue precision does not imply improving three-class classification.

As a reference for recent open-weight factuality systems, Cloudflare's Apache-2.0 Clef 27B scored 79.0 on LLM-AggreFact as of 3 December 2026, the mean balanced accuracy over 11 binary grounding datasets. We have no HSWM measurement on that benchmark and no Clef measurement on these 61 SciFact pairs. [Leaderboard](https://llm-aggrefact.github.io/) · [Model card](https://huggingface.co/Cloudflare/clef)

## 4. Discussion and Limitations

Most observed false-positive reduction occurs at final-label disagreement; citation-form validation has a smaller effect and loses one correct refutation. Citations can identify valid source locations while the predicted relation has the wrong direction. The cohort and agreement rule have already been viewed in development; model families, input representations, call counts, and costs differ; and agreement within one model family is not independent scientific verification. A narrow automatic scope checker recovered zero of 39 reference refutations. The appropriate current use is therefore to hand candidates and citations to a human reader, not to issue autonomous contradiction claims.

Graph-specific causal contribution requires unseen documents, a fixed base model, fixed document input and call budget, a text-only control, and predictions frozen before labels are joined.

## 5. Conclusion

On this post-hoc public SciFact cohort, agreement plus citation validity reduced a 46-item review queue to 37 while retaining 27 of 28 initially selected correct refutations. HSWM also completely recovered more annotated evidence sets than a lexical selector under a matched sentence budget. These observations concern review ordering and citation selection, not generalization or independent scientific validation.

## Data, Code, and Citation

The research repository is [github.com/gj3447/HSWM](https://github.com/gj3447/HSWM). Reproducing model calls requires separate access to the recorded local environment. The authors used AI tools in drafting the manuscript and checking code. This preprint has not undergone peer review. [Korean manuscript](hswm-scifact-paper.md) · [Aggregate comparison and source hashes](receipts/4f6df1c028f67d2976081ab75599cefb46b805dc584eee934713cf1542a4e113.json) · [Earlier VeriSci receipt](receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json)

Suggested citation: 초공동의 용사, 라경준, 메타휴모토닉 (2026). *Which Scientific Refutation Candidates Should Be Reviewed First? A Paired Evaluation on SciFact*. HSWM Research Project, Preprint v1.1.

## References

[1] Wadden, D., Lin, S., Lo, K., Wang, L. L., van Zuylen, M., Cohan, A., & Hajishirzi, H. (2020). *Fact or Fiction: Verifying Scientific Claims*. EMNLP, 7534-7550. [DOI 10.18653/v1/2020.emnlp-main.609](https://doi.org/10.18653/v1/2020.emnlp-main.609)

[2] Wadden, D., Lo, K., Wang, L. L., Cohan, A., Beltagy, I., & Hajishirzi, H. (2022). *MultiVerS: Improving scientific claim verification with weak supervision and full-document context*. Findings of NAACL, 61-76. [DOI 10.18653/v1/2022.findings-naacl.6](https://doi.org/10.18653/v1/2022.findings-naacl.6)

[3] Sentence Transformers. *cross-encoder/nli-deberta-v3-small*, revision fa2804872c3b4bd748f38c0185cc85775361e735. [Model card](https://huggingface.co/cross-encoder/nli-deberta-v3-small/blob/fa2804872c3b4bd748f38c0185cc85775361e735/README.md)

[4] Lakshmi Narayanan P, Narenkarthik K, & Naren Kumar C (2026). *An Experimental Study of Hybrid Retrieval, NLI and Open-source LLMs for Scientific Claim Verification*. [arXiv:2611.03093v2](https://arxiv.org/abs/2611.03093v2)

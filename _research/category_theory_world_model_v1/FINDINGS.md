# 범주론 원문의 어느 위치가 HSWM의 어디에 도움이 되는가 — 정독·검증·반박 검토

2026-12-01. [첫 묶음](README.md)이 "어떤 자료가 어느 월드모델 능력과 관련 있나"였다면, 이 묶음은 내려받은 논문 49편과
코드 16개를 실제로 읽어 **원문의 정확한 위치**(정의·정리 번호와 쪽, archive 안 파일과 줄)를 **HSWM의 구체적 대상**
(구현 위치, CR/FCL 의무, 기록된 공백)에 연결한다. 사용자 요청은 "좀더 꼼꼼하게 표준그래프 엔지니어링으로 구축해서
그 hswm 에 도움되는 내용이 어디있을지 찾아봐줄수 있을까"였다. 모든 대응은 `SECONDARY_AI` 제안이며 HSWM 효능을
측정하지 않았다.

## 답해야 할 질문과 모델

| 질문 | 조회 |
| --- | --- |
| HSWM 대상 X에 도움 되는 원문 위치는 어디인가, 강한 것부터 | `by-target` |
| 어떤 대상이 아직 비어 있거나 유사성만 있는가 | `coverage` |
| 각 근거가 HSWM에 요구하는 전제, 남는 공백, 판별 실험은 무엇인가 | `findings` |
| 정독자가 DIRECT라고 한 것 중 반박 검토를 통과한 것은 무엇이고 이유는 | `reviews` |
| 코드 근거의 정확한 파일·줄은 어디인가 | `code` |
| 쓸모없다고 판정된 자료는 무엇인가 | `no-use` |

근거(finding)는 n항 관계 노드다. 역할 있는 참여자를 순서대로 가진다.

```text
finding → HAS_PARTICIPATION → part(role, ordinal) → REFERENCES → target
locator(0) · capability(1) · precondition(2) · gap(3) · test(4) · target(5..7)
```

- **locator**: 검증된 원문 위치. 발췌, 발췌 SHA-256, 근거 바이트 SHA-256, 쪽 또는 코드 줄을 가진다.
  첫 묶음의 수집 자료 노드를 anchor로 참조하며 자료를 복제하지 않는다.
- **capability**: 첫 묶음의 월드모델 능력 노드(C1–C6)를 anchor로 참조한다.
- **target**: [targets.v1.json](targets.v1.json)의 29개 대상이다. 구현 10곳, 의무 16개(CR-0…7, FCL-1…8),
  기록된 공백 3개로 이루어진다. 각 대상은 파일 경로, 파일 바이트 SHA-256, git blob, owner 커밋 상태로 고정한다.
  대상 목록에 있다는 것은 현재 상태를 판정했다는 뜻이 아니다(`TARGET_LISTED_NOT_STATUS_ASSESSED`).

| predicate / scope | 방향과 개수 | 의미 |
| --- | --- | --- |
| `HAS_CONCEPT / FINDING_MEMBERSHIP, TARGET_MEMBERSHIP` | root → finding·target, 각 1 | 묶음 소속 |
| `HAS_SOURCE / VERIFIED_LOCATOR` | root → locator, 1 | 발췌가 원문 바이트에서 확인된 위치 |
| `HAS_PARTICIPATION / FINDING_ROLE` | finding → part, 5–8 | 역할 있는 결속, target 0–3 |
| `REFERENCES / PARTICIPANT_TARGET` | part → 대상, 정확히 1 | 역할에 맞는 locator·능력·전제·공백·실험·HSWM 대상 |
| `REFERENCES / CAPTURED_SOURCE_ANCHOR` | locator → 첫 묶음 source, 정확히 1 | 고정된 원본 자료로 복귀 |

## 방법과 검증

1. **대상 고정.** HSWM 코드(`src/hswm/effect-runtime/src`), 구성적 실현 의무(CR), 프랙털 연결 의무(FCL),
   HSWM_LIKENESS의 기록된 실패에서 대상 29개를 골랐다. `CONTINUOUS_LEARNING_V2.md`는 HSWM_LIKENESS에서 아직
   커밋되지 않은 파일이라 내용 해시로만 고정했다.
2. **정독.** 다섯 정독자가 자료를 나눠 원문을 읽었다(재작성·합류 / 시스템 이론·학습 / sheaf / 인과·합성 /
   LLM 의미론·Hyperon). 대상 파일도 직접 열어 대조했다. 코드 archive는 각자 빈 디렉터리에 풀기만 하고 실행하지
   않았다. 원래 출력은 해시로만 기록한다(`reader_outputs`).
3. **기계 검증.** `findings.py merge`는 모든 발췌를 공백 정규화 부분문자열로 원문과 대조한다. 논문은 pdftotext 텍스트,
   코드는 고정 archive 안 파일이다. 쪽은 페이지 구분 문자 수로, 코드 줄은 실제 파일에서 다시 계산한다.
   163건 모두 원문에서 확인됐다. 정독자가 적은 값과 다른 쪽 번호는 1건, 줄 범위는 10건이었고 재계산 값을 저장했다.
4. **반박 검토.** 정독자가 DIRECT로 표시한 42건을 두 검토자가 반으로 나눠 반박을 시도했다. 원문 맥락과 HSWM
   대상 코드를 다시 읽고, 확신이 없으면 유지하지 않도록 했다. 정독자의 원래 등급(`reader_strength`), 판정, 사유,
   확인한 HSWM 위치를 모두 보존한다.

| 단계 | 결과 |
| --- | --- |
| 정독 | 근거 163건, 자료 65개 모두 1건 이상. "쓸모없음" 판정 0건 |
| 기계 검증 | 163/163 발췌 확인, 거부 0 |
| 반박 검토 | DIRECT 42건 중 유지 4, 수정 필요로 하향 21, 유사성으로 하향 16, 거부 1 |
| 최종 | DIRECT 4 · ADAPTATION_REQUIRED 130 · ANALOGY_ONLY 28 (162건) |

정독 단계의 "쓸모없음 0건"과 DIRECT 42건은 낙관 편향이었다. 반박 검토가 그 대부분을 HSWM 코드의 사실로 되돌렸다.
남은 ADAPTATION_REQUIRED 121건은 검토하지 않은 정독자 판정이다. 같은 편향이 있을 수 있으므로
"수정하면 쓸 수 있다"는 상한 추정으로 읽는다.

## 검토가 드러낸 HSWM 쪽 사실

이번 작업에서 가장 쓸모 있는 결과는 문헌 대응보다 다음 사실들이다. 검토자가 HSWM 코드에서 확인했다.

- **정본 atom은 삭제되지 않는다.** `lifecycle`은 `ADMITTED` 하나뿐이고 `supersedes`로 추가만 한다
  (`canonical-atom-v2-schema.ts`). 그래서 DPO의 삭제 조건(no-dangling)과 삭제를 전제한 합류 결과는 그대로
  적용되지 않는다. HSWM에 맞는 쪽은 추가 전용(monotone) 재작성이다.
- **하이퍼그래프·RDF 투영은 파생 view다.** 정본에서 다시 만들어지고 write-back이 금지돼 있다. 계층 사이에
  갱신을 전파하는 이론(ReGraph, 그래프 계층)은 전파할 대상이 없다.
- **W는 실제 outcome으로 학습한다.** `adaptive-domain.ts`의 `updateModel`은 성공 여부에 대한 로지스틱 오차를
  활성 특징마다 같은 크기로 더하고 ±6으로 자른다. 그래서 "불일치만 줄이는 학습"의 반례(learning to lie,
  퇴화 임베딩)는 현재 HSWM에 해당하지 않는다. 노드 쌍 사이의 확률 행렬도 아니다.
- **의미 relation의 예측·불확실성은 JSON 문자열이다.** logprob을 요청하지 않는다. 수치 불확실성
  (magnitude·엔트로피, CTMC 예측)을 쓰려면 표현부터 설계해야 한다.
- **근거 탐색 기록은 누적 배열이다.** `semantic-context-evidence-runtime.ts`의 `visited`는 push만 한다.
  그래서 "근거 집합의 단조 확장"은 이미 구조적으로 성립한다(G5-19 거부 사유).
- **revision 잠금은 전역 정수 하나다.** `expectedStateRevision`을 상태 전체 revision과 비교한다
  (`canonical-atom-v2-current-state-permit.ts` 등). 읽기·쓰기 범위 기반의 세분화는 후보로 남지만,
  삭제가 없는 HSWM에서 합류 정리를 그대로 근거로 쓸 수는 없다.
- **요약(quotient) Lean 모듈은 결정적 전이계다.** 동치를 임의의 유한 이벤트 열에 대한 전칭 명제로 정의한다.
  확률적 lumpability 판정(P34 Theorem 8)은 일반화 방향이지 현재 정리의 직접 적용이 아니다.
- **`T-CONTEXT-POLICY`(문맥 선택 정책)를 다루는 근거는 한 건도 없다.** 이번 자료 묶음이 비운 실제 공백이다.

## 반박 검토를 통과한 4건

| finding | 원문 위치 | HSWM 대상 | 내용 |
| --- | --- | --- | --- |
| G4-7 | P21 Lorenz–Tull, Section 7.1, Figure 7 | CR-2 | 식별가능성을 "데이터와 일치하는 모든 모델이 φ에서도 일치"로 정의한다. 같은 관측에서 조건부 개입 효과는 식별되지만 전체 개입 효과는 아닐 수 있다. CR-2가 요구하는 "식별식"의 의미를 고정한다 |
| G5-30 | K11 metta-motto `motto/agents/agent.py` | G-STRING-UNCERTAINTY, T-REVISION | Hyperon/MeTTa는 LLM을 grounded atom으로 호출하고 응답을 MeTTa 식 또는 문자열로 돌려준다. HSWM 관계 실행과 비교할 구체적 대조점이다 |
| G5-31 | K11 `motto/agents/gpt_agent.py` | G-STRING-UNCERTAINTY | temperature 0, 첫 choice만 쓰고 logprob을 요청하지 않는다. 예외도 `"Error: ..."` 문자열로 정상 응답과 같은 경로에 섞인다 |
| G5-33 | K11 `examples/reason_with_structured_output.metta` | T-REVISION, CR-0 | LLM이 구조화한 사실을 검증·승인 없이 `add-atom`한다. HSWM admission 경로와 대조할 무검증 쓰기 사례다 |

DIRECT로 남은 것은 정의 하나와 Hyperon 비교 기준선 세 건뿐이다. 범주론 결과 가운데 HSWM에 손대지 않고 바로
쓸 수 있는 정리나 코드는 이번 검토에서 확인되지 않았다.

## 대상별로 먼저 볼 위치

강도는 직접/수정 필요/유사성 건수다. 위치는 DIRECT와 ADAPTATION_REQUIRED 중 앞의 세 건이다.
전체 목록은 `hswm-workspace query category-theory-findings by-target`으로 조회한다.

| 대상 | 직접/수정/유사 | 먼저 볼 위치 (finding · 원문 위치) |
| --- | --- | --- |
| `T-REVISION` | 2/29/4 | G5-30 K11 motto/agents/agent.py: get_response and Agent.__ L273-279 · G5-33 K11 examples/reason_with_structured_output.metta: fa L23-31 · G1-1 P1 Example 81 (Relabeling) p.31 |
| `T-STATE` | 0/6/2 | G1-12 P5 Section 4.3 Typed graph rewriting with slice cat p.11 · G1-16 P6 Section 4.3 functorial data migration of rewrite p.14 · G4-17 P36 Proposition 3.5.6 (any update = one regressive t p.20 |
| `T-PROJECTION` | 0/11/2 | G1-24 P10 Section 1 (descriptive vs prescriptive updates;  p.2 · G1-30 K7 chyp/rewrite.py: dpo L40-51 · G1-5 P2 Theorem 4.1 p.28 |
| `T-ACTIVATION` | 0/4/1 | G1-13 P5 Section 4.4 Open system rewriting with structure p.12 · G3-10 P29 Section 2 (LLM consistency ratings, Fig. 2 discu p.4 · G3-21 K5 pysheaf/pysheaf.py: Sheaf.ComputeStarLocalConsis L528-528 |
| `T-CONTEXT-POLICY` | 0/0/0 | 없음 |
| `T-TOPOLOGY` | 0/3/1 | G2-1 P11 Example 4.68 (Generalized cellular automata: vot p.133 · G2-25 P23 Section 2.3 Structure & Simplify (Eq. (2) Rej(T) p.5 · G2-35 K3 src/ABMs.jl: run! (incremental hom-set update af L563-573 |
| `T-EVIDENCE` | 0/19/2 | G3-1 P25 Proposition 4.1 (Harmonic Extension) p.18 · G3-10 P29 Section 2 (LLM consistency ratings, Fig. 2 discu p.4 · G3-11 P29 Section 2.1 (A harder example: three pairwise cl p.5 |
| `T-ADAPTIVE-W` | 0/20/6 | G1-1 P1 Example 81 (Relabeling) p.31 · G1-27 K1 src/rewrite/Utils.jl: Rule{T} constructor (AttrV L75-84 · G1-3 P1 Definition 76 (Graph(L,≤)) and following paragra p.30 |
| `T-KG-STANDARDS` | 0/1/1 | G1-24 P10 Section 1 (descriptive vs prescriptive updates;  p.2 |
| `T-QUOTIENT` | 0/16/5 | G1-31 K7 chyp/matcher.py: find_iso L509-519 · G1-35 K12 src/egraph.rs: EGraph::union_trusted / explain_i L1128-1129 · G1-9 P4 Theorem 3 (SqPO concurrency theorem: synthesis/a p.14 |
| `CR-0` | 1/14/4 | G5-33 K11 examples/reason_with_structured_output.metta: fa L23-31 · G1-1 P1 Example 81 (Relabeling) p.31 · G1-12 P5 Section 4.3 Typed graph rewriting with slice cat p.11 |
| `CR-1` | 0/11/4 | G2-11 P15 Example 3.13 (Gradient update in Boolean circuit p.16 · G2-13 P16 Section 6 Models, agents and environments (model p.11 · G2-24 P23 Section 2.2 Explore & Prototype (checker verdict p.4 |
| `CR-2` | 1/3/1 | G4-7 P21 Section 7.1 The problem (identifiability definit p.49 · G4-4 P20 Theorem 8.1 (single-intervention identification  p.15 · G4-6 P21 Definition 43 (intervention as modification of m p.31 |
| `CR-3` | 0/12/2 | G1-11 P5 Section 4.6 Graph processes p.12 · G1-28 K1 src/analysis/Processes.jl: find_deps L68-76 · G2-21 P18 Theorem 45 / Theorem 46 (compositionality of fre p.37 |
| `CR-4` | 0/7/2 | G2-1 P11 Example 4.68 (Generalized cellular automata: vot p.133 · G2-25 P23 Section 2.3 Structure & Simplify (Eq. (2) Rej(T) p.5 · G2-35 K3 src/ABMs.jl: run! (incremental hom-set update af L563-573 |
| `CR-5` | 0/9/1 | G1-16 P6 Section 4.3 functorial data migration of rewrite p.14 · G2-16 P17 Definition A1 (agent = generative model + contro p.12 · G2-17 P17 Section A.7 Agents' control systems are dual to  p.11 |
| `CR-6` | 0/10/0 | G4-15 P35 Theorem 51 with Definition 49 (simple / extra-si p.38 · G4-20 P37 Theorem 3.14 (Cospan_Λ is the free hypergraph ca p.22 · G4-21 P38 Theorem 4.2 (double functor between structured c p.26 |
| `CR-7` | 0/6/1 | G5-10 P43 Definition 5 (compositional model) p.22 · G5-11 P43 Definition 7 (abstract vs concrete interpretatio p.25 · G5-16 P45 Definition 4.1.2 (Agent / Admissible Realization p.13 |
| `FCL-1` | 0/13/1 | G1-11 P5 Section 4.6 Graph processes p.12 · G1-18 P7 Definition 9 (causal invariance), with Definitio p.11 · G1-28 K1 src/analysis/Processes.jl: find_deps L68-76 |
| `FCL-2` | 0/4/0 | G4-10 P33 Definition 2.11 (transformation error) with Defi p.7 · G4-14 P35 Proposition 17 (downward/upward abstractions clo p.19 · G4-2 P19 Lemma 14.4 (composite of sufficient statistics i p.85 |
| `FCL-3` | 0/7/1 | G3-11 P29 Section 2.1 (A harder example: three pairwise cl p.5 · G3-17 P32 Definition 1 / Definition 2 (cellular sheaf on a p.4 · G3-23 K6 sheaf_kg/batch_harmonic_extension.py: coboundary L14-19 |
| `FCL-4` | 0/4/2 | G2-21 P18 Theorem 45 / Theorem 46 (compositionality of fre p.37 · G2-33 P50 Remark II.2 with composition rule (U ∗ V)(p, q,  p.4 · G2-8 P14 Section 4.1 Neural Networks (weight tying via co p.9 |
| `FCL-5` | 0/6/2 | G2-1 P11 Example 4.68 (Generalized cellular automata: vot p.133 · G2-25 P23 Section 2.3 Structure & Simplify (Eq. (2) Rej(T) p.5 · G2-31 P24 Definition 6 (Verified regime transition) with P p.22 |
| `FCL-6` | 0/4/2 | G2-16 P17 Definition A1 (agent = generative model + contro p.12 · G2-20 P18 Section 3.3 Policy models p.17 · G2-22 P22 Definition II.7 (Model) / Remark II.8 p.3 |
| `FCL-7` | 0/5/0 | G1-14 P6 Section 4.2, Figure 7 (trajectory of world state p.11 · G1-16 P6 Section 4.3 functorial data migration of rewrite p.14 · G2-31 P24 Definition 6 (Verified regime transition) with P p.22 |
| `FCL-8` | 0/14/3 | G1-13 P5 Section 4.4 Open system rewriting with structure p.12 · G1-24 P10 Section 1 (descriptive vs prescriptive updates;  p.2 · G1-26 P10 Section 5.1: composable factorizations (15) and  p.17 |
| `G-CONTINUAL-NO-GAIN` | 0/5/2 | G2-10 P15 Definition 3.14 (stateful parameter update) p.16 · G2-27 P23 Appendix C.6 Using proof dependencies to find mo p.26 · G2-29 P24 Section 4.3 Builder, Breaker, and gates (MDL gat p.22 |
| `G-BOUNDED-FUTURE` | 0/16/4 | G1-15 P6 Section 4.3 Implementation (List+1 / Dist+1 mona p.13 · G1-17 P7 Definitions 5–7 (multiway system, confluence) p.8 · G1-21 P9 Theorem 4, item 4 (CTMCs via stochastic rewritin p.9 |
| `G-STRING-UNCERTAINTY` | 2/16/2 | G5-30 K11 motto/agents/agent.py: get_response and Agent.__ L273-279 · G5-31 K11 motto/agents/gpt_agent.py: ChatGPTAgent.__call__ L44-47 · G1-15 P6 Section 4.3 Implementation (List+1 / Dist+1 mona p.13 |

## 다음에 할 일 (제안, 미실행)

1. **추가 전용 재작성으로 다시 묻기.** 삭제가 없다는 사실을 반영해, PBPO+ relabeling(P1 Example 81)과
   AlgebraicRewriting의 `Rule` 경계(K1)를 "supersedes만 추가하는 갱신"에 맞게 다시 정식화한다.
   그다음 HSWM 갱신 기록 한 회차에서 동시 갱신의 충돌을 실제로 세어 본다.
2. **문자열 불확실성에 수치를 붙일지 결정.** logprob을 받을 수 있는 로컬 모델에서 magnitude·엔트로피(P41)를
   계산해, 문자열 `uncertainty`와 실제 오류가 어떻게 상관되는지 같은 사례로 비교한다.
3. **Hyperon 비교 기준선 고정.** metta-motto의 무검증 `add-atom` 경로(G5-33)를 HSWM 지속학습 실험의
   "관측만 추가" 통제와 같은 조건의 sham 기준선으로 쓴다.
4. **`T-CONTEXT-POLICY` 공백.** 문맥 선택 정책에 해당하는 문헌(bandit, 정보 가치 등)은 이번 범주론 묶음 밖이다.
   별도 검색으로 채운다.

### 진행 결과 (같은 날)

- 1번: 추가 전용 갱신으로 다시 물었다. 실제 저널 219개 갱신 중 레이블 변경이 129건이었다. 독립 쌍은 36/219였고,
  순서를 바꿔 재생해도 36/36이 통과했다. Lean 정리 `swap`도 증명했다. [REVISION_INDEPENDENCE.md](REVISION_INDEPENDENCE.md)
- 2번: 수치 불확실성 비교를 사전 등록하고 실행했다. v1은 측정 도구 실패로 무효다. 고친 v2는 `NOT_DISTINGUISHED`였다.
  문자열 AUROC 0.587, logprob 0.698, 차이 구간 [−0.003, 0.224]다. [numeric_uncertainty_v1](../numeric_uncertainty_v1/README.md)
- 3번: 사용자 승인 후 ungated sham을 실행했다. GATED, CONTROL, UNGATED가 두 seed 모두 31/64로 같았고 문항별 예측도 64/64 일치했다.
  모델 예측은 저장된 규칙과 17–19/32만 일치했다. 병목은 gate가 아니라 규칙 실행이다. [ungated_sham_v1](../ungated_sham_v1/README.md)
- 4번: `T-CONTEXT-POLICY` 공백을 bandit·오프라인 정책 평가 문헌 14건으로 채웠다.
  [context_policy_evidence_v1](../context_policy_evidence_v1/README.md)

## 조회와 재검사

```sh
src/hswm/effect-runtime/bin/hswm-workspace query category-theory-findings coverage
src/hswm/effect-runtime/bin/hswm-workspace query category-theory-findings by-target
src/hswm/effect-runtime/bin/hswm-workspace query category-theory-findings reviews
src/hswm/effect-runtime/bin/hswm-workspace query category-theory-findings findings
src/hswm/effect-runtime/bin/hswm-workspace query category-theory-findings code
src/hswm/effect-runtime/bin/hswm-workspace validate category-theory-findings
python3 _research/category_theory_world_model_v1/findings.py verify
python3 _research/category_theory_world_model_v1/findings.py shapes --check
python3 _research/category_theory_world_model_v1/findings.py build --check
```

정독자·검토자 원래 출력은 세션 임시 경로에 있었고 Git에 넣지 않았다. [findings.v1.json](findings.v1.json)에
그 출력의 SHA-256과 검증된 결과가 남는다. 같은 출력으로 다시 만들려면 `merge DIR` 다음 `review DIR`을 실행한다.

### 확인 결과

| 경계 | 관측 (2026-12-01) |
| --- | --- |
| 원문 대조 | 정독 163건 모두 발췌 확인. `findings.py verify` VERIFIED(162건, 미수화 0) |
| 반박 검토 | DIRECT 42건 → 유지 4, 수정 필요 21, 유사성 16, 거부 1(G5-19) |
| 로컬 그래프 | 1,989 nodes, 71 anchors, 2,813 relations. 공통 v2 SHACL과 본 그래프 SHACL 모두 conforms |
| 조회 | 6종 모두 반환. coverage 29행 중 근거 없는 대상은 `T-CONTEXT-POLICY` 하나, by-target 339행, reviews 41행, code 71행, no-use 0행. 첫 묶음 원문 노드로 `follow` 확인 |
| 테스트 | 관리 runner에서 이 그래프 16개와 첫 묶음 17개, **33개 모두 통과**. 변조 13종(미검토 DIRECT 승격, 하향 판정 복원, 검토 사유 삭제, 판정·등급 불일치, 발췌 해시 위조, 원문 anchor 분리·바꿔치기, 대상 교체, 실험 역할 삭제, 대상 상태 주장, 실험 완료 승격, 사용자 권위 승격, 비준 위조) 거부와 원문에 없는 발췌 거부 포함 |
| TypeScript 타입검사 | `npm run check` exit 0(관리 runner, 3GiB·힙 2816MiB). 새 테스트 파일 포함 |

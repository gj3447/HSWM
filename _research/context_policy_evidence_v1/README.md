# 문맥 선택 정책(`T-CONTEXT-POLICY`)에 필요한 근거 — 범주론 묶음이 비운 공백

2026-12-01. [범주론 원문 위치 정독](../category_theory_world_model_v1/FINDINGS.md)에서 HSWM 대상 29개 중
`T-CONTEXT-POLICY`만 근거가 0건이었다. 이 문서는 그 공백을 범주론 밖 문헌(contextual bandit, 오프라인 정책 평가,
안전한 정책 개선, LLM 문맥 선택)으로 채운다. 사용자 요청은 앞선 "다음에 할 일" 4번을 진행하라는 것이었다.
대응은 모두 `SECONDARY_AI` 제안이며 HSWM 효능을 측정하지 않았다.

## HSWM 문맥 정책이 실제로 하는 일 (코드 확인)

- **결정.** 고정된 후보 relation bundle(최대 8개, 바이트 예산 포함) 중 LLM 문맥으로 쓸 하나를 정한다.
  정확한 scope 해시 안에서 owner가 채택한 BASELINE을 유지할지, 다른 후보 하나로 바꾼 LEARNED로 갈지를 기록한다
  (`src/hswm/effect-runtime/src/semantic-context-policy-domain.ts` `ContextPolicySchema`).
- **결정적 선택.** `selectContextPolicy`는 `selectionProbability: 1`과 원-핫 `distribution`, `confidence: null`을
  돌려준다(`semantic-context-policy-runtime.ts`). 어떤 확률로 골랐는지(propensity)가 남지 않는다.
- **학습은 외부.** `bindContextLearning`이 plan을 W 그래프로 바꾸고, 학습과 held-out 평가는 외부 W learner의
  `hswm-w-report/v1`이 맡는다. 정책은 baseline→chosen 교체 제안만 받는다.
- **증거 검사의 범위.** `validateContextPolicyEvidence`는 LEARNED_CANDIDATE 1개, READY 평가 1개(coverage 위반 0),
  교체 제안 1개와 모든 해시·바인딩의 일치를 요구한다. 어떤 추정량을 썼는지, 신뢰구간이 있는지, 성향이 기록됐는지는
  요구하지 않는다. 보고서 전체는 해시로 보존되지만 그 수치는 결정에 쓰이지 않는다.
- **온라인 대응물.** 활성화 경로(`semantic-context-activation-domain.ts`)는 [-1,1] 특징 벡터(≤16차원)로
  disjoint LinUCB 또는 tanh 신경 gate를 돌리고, 실행한 arm만 보상으로 갱신한다. 여기서도 argmax로 결정적으로 고른다.

## 핵심 결론

성향이 기록되지 않으므로 표준 오프라인 평가(IPS, DR, replay)는 **지금 로그로는 쓸 수 없다**. 대체 후보의 로깅
확률이 0이기 때문이다. 문헌에서 가져올 수 있는 개선은 세 단계로 나뉜다. 모두 제안이며 구현하지 않았다.

1. **로깅 계약.** 결정마다 (특징, 후보 집합, 선택, 선택 확률)을 남긴다(Decision Service, 1606.03966v2).
   EXPLORE 단계에서 균일 또는 ε 탐색으로 확률이 0이 아닌 선택을 만들면 replay(1003.5956v2)와 DR(1103.4601v2)
   추정이 가능해진다. 후보가 8개 이하라 균일 로깅 비용이 작다.
2. **전환 규칙의 정량화.** `READY_FOR_OWNER_REVIEW`와 coverage 조건을 수치로 바꾼다. 하나는 "학습 정책의 하한(LCB)이
   baseline의 상한(UCB)보다 크다"(SEA, 2002.00467v1)이다. 다른 하나는 "arm별 관측 수가 N∧ 이상일 때만 baseline을
   대체한다"(SPIBB, 1712.06924v5)이다. 적은 로그로 baseline을 갈아치우는 과적합은 분산 패널티(CRM, 1502.02362v2)로 막는다.
3. **full-information 감독.** 고정된 LLM의 출력만으로 선택기를 학습한다(REPLUG LSR, 2301.12652v4).
   후보가 8개 이하라 모든 후보를 실행해 점수를 얻으면 bandit의 부분관측 문제를 피할 수 있다. 비용은 후보 수만큼 늘어난다.

## 자료와 HSWM 연결

| 자료 | 위치 | HSWM에서 쓸 곳 |
| --- | --- | --- |
| Li 외, LinUCB, arXiv 1003.0146v2 | §3.1, Algorithm 1 | 활성화 v1의 disjoint LinUCB와 1:1 대조 기준 |
| Li 외, Replay 평가, arXiv 1003.5956v2 | Algorithm 1, Theorem 1 | 균일 로깅 시 held-out 평가의 불편 추정 |
| Dudík 외, Doubly Robust, arXiv 1103.4601v2 | §2.2, Theorem 1 | READY 평가의 표준 추정량. 성향 로깅이 전제 |
| Swaminathan–Joachims, CRM/POEM, arXiv 1502.02362v2 | §4–5 | 교체 후보 선택의 분산 패널티 |
| Laroche 외, SPIBB, arXiv 1712.06924v5 (코드 MIT `833f32b`) | Algorithm 1, Theorem 2 | coverage 조건을 관측 수 N∧로 정량화 |
| Jagerman 외, SEA, arXiv 2002.00467v1 | Algorithm 1, Theorem 3.1 | BASELINE→LEARNED를 LCB > UCB 규칙으로 |
| Agarwal 외, Decision Service, arXiv 1606.03966v2 | Explore/Log/Learn/Deploy | (특징, 행동, 성향) 로깅 계약 |
| Bietti 외, Bake-off, arXiv 1802.04064v5 | §2.3, Table 5 | 탐색 방식(LinUCB, ε-greedy, greedy) 선택의 실증 기준 |
| Saito 외, Open Bandit Pipeline, arXiv 2008.07146v5 | App. C Algorithm 1 | 추정량이 실제 on-policy 결과와 맞는지 검증하는 절차 |
| Shi 외, REPLUG, arXiv 2301.12652v4 | §4 LSR | 고정 LLM 출력으로 선택기 학습, 후보 전수 실행 감독 |
| Tang 외, MBA-RAG, arXiv 2412.01572v4 | §2.2–2.3 | 정확도 − 비용 보상. 바이트 비용 항 설계 참고(공개 코드 미확인) |
| Zhou 외, NeuralUCB, arXiv 1911.04462v3 | Algorithm 1 | 활성화 v2의 count 반경 1/√(n+1)을 특징 의존 불확실성으로 |
| Vowpal Wabbit `00196b35`(BSD-3-Clause) | `cb_adf`, `cb_explore_adf` | 후보별 특징(ADF), 행동 확률 출력, DR 학습 |
| Open Bandit Pipeline `8cbd5fa4`(Apache-2.0) | `obp/ope/estimators.py` | DR 추정과 bootstrap 신뢰구간. hswm-w-report 어댑터는 없음 |

[sources.v1.json](sources.v1.json)에 각 자료의 판본·URL·커밋·라이선스와 HSWM 적용의 전제·남는 공백·판별 실험이 있다.
조사자가 URL 14개의 응답과 arXiv 판본을 확인했고, 논문 10편은 PDF에서 위치를 찾았다. 이번에는 원문을 내려받아
고정하지 않았다. 범주론 묶음처럼 바이트 고정·발췌 대조·반박 검토를 거치지 않았으므로 정독 결과와 같은 강도로 읽지 않는다.

## 다음 실험 (제안, 미실행)

같은 scope에서 활성화 경로에 ε=0.2 균일 탐색과 선택 확률 기록을 넣는다. 그리고 미리 정한 회차 수 동안 로그를 모은 뒤,
DR 추정으로 낸 BASELINE 대비 LEARNED 가치와 그 신뢰구간이 같은 기간의 on-policy 결과와 맞는지 비교한다.
맞지 않거나 신뢰구간이 0을 포함하면 LEARNED 전환을 보류하는 것이 올바른 결과다.

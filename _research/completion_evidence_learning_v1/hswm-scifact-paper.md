# 과학 문헌에서 어떤 반박 후보를 먼저 읽을 것인가?
**공동저자**　초공동의 용사 · 라경준 · 메타휴모토닉

**연구 저장소**　[github.com/gj3447/HSWM](https://github.com/gj3447/HSWM)

2026년 12월 3일 · 공개 연구논문 · 프리프린트 v1.1

## 초록

과학 문헌에서 잘못된 반박을 먼저 읽는 데 드는 비용은, 올바른 반박을 놓치는 비용과 함께 평가해야 한다. 본 연구는 Hypergraph Semantic Weight Map(HSWM)의 두 판정 프로그램이 같은 주장에 동의하는지를 검토 우선순위에 활용했다. 공개 SciFact의 고정된 주장–초록 243쌍에서 추론 판정이 반박으로 선택한 46건 중 공식 주석과 일치한 것은 28건이었다. 직접 판정도 반박하고 두 판정의 인용이 유효한 경우만 먼저 읽도록 했을 때, 37건 중 27건이 일치했다. 검토 후보는 19.6% 감소했고 후보 정밀도는 60.9%에서 73.0%로 상승했다. 실제 반박 39건에 대한 재현율은 71.8%에서 69.2%로 하락했다. 정답 근거가 주석된 149쌍에서는 두 방법에 총 206문장씩을 배정했을 때, 공식 근거 집합을 완전히 회수한 사례가 HSWM 115건, TF–IDF 79건이었다. 과학 문헌 전용 VeriSci의 SciBERT 구성과 같은 공식 dev 61쌍을 비교했을 때 라벨 정답은 HSWM 42건, VeriSci 35건이었다. 한쪽만 맞힌 사례는 20 대 13으로, 이 소표본에서 전용 모델에 대한 일반적 우위를 확정하기에는 불확실성이 크다. 2026년 공개 모델 Gemma 4 E4B는 같은 61쌍에서 50건을 맞혔다. HSWM과의 순차이 8건은 모두 근거 부족 범주에서 나왔다. 이 결과는 이미 관측한 문서에서 사람의 검토 순서를 개선할 가능성을 보여준다. 새 문서에서의 일반화와 그래프 자체의 기여는 별도의 확인 실험을 필요로 한다.

**핵심어**　과학적 주장 검증 · 검토 우선순위 · 근거 문장 회수 · SciFact · HSWM

## Abstract

We study how to prioritize scientific claims for human review when a model says that a paper refutes them. On 243 public SciFact claim-abstract pairs, a reasoned HSWM program flagged 46 candidates, including 28 annotated refutations. Requiring a second program to agree and both programs to cite valid sentence indices retained 27 refutations among 37 candidates. Precision rose from 60.9% to 73.0% and recall fell from 71.8% to 69.2%. With identical per-abstract budgets totaling 206 sentences on 149 annotated pairs, HSWM recovered a complete annotated evidence set on 115 pairs and TF-IDF on 79. On 61 previously inspected development pairs, HSWM, VeriSci-SciBERT and Gemma 4 E4B correctly classified 42, 35 and 50 pairs, respectively. Gemma recovered 22 of 25 insufficient-evidence cases versus 14 for HSWM. Of 18 disagreements in correctness, Gemma alone was correct on 13 and HSWM alone on five (exact paired p=0.096). An independent November 2026 release had 107 traceable training-split pairs in common with our study and no development pairs. These findings quantify a review-workload trade-off on observed documents. Generalization and the contribution of the HSWM graph require prospective controls.

## 1. 서론

두 판정기가 모두 “반박”이라고 답하면 사람이 그 문헌부터 읽어도 좋을까? 한 판정기의 실수가 다른 판정기에서도 반복된다면 합의는 잘못된 자신감만 더할 수 있다. 반대로 불일치한 사례에 오탐이 집중된다면, 적은 수의 문서를 읽으면서도 앞서 발견한 올바른 반박을 대부분 유지할 수 있다. 두 경우를 구별하려면 정확도 하나보다, 대기열에서 **어떤 사례가 빠졌는지**를 확인해야 한다.

HSWM은 언어 모델이 수행하는 국소 계산을 하이퍼그래프의 관계로 구성하는 연구 프로젝트다. 여기서 평가한 대상은 HSWM에서 고정해 실행한 두 개의 문헌 판정 프로그램과 그 출력으로 구성한 대기열이다. 첫 번째 연구 질문은 두 프로그램의 합의가 옳은 반박을 얼마나 보존하면서 오탐을 줄이는가이다. 두 번째 질문은 사람이 확인할 문장 수를 같게 했을 때 HSWM이 단어 유사도 선택기보다 공식 근거를 더 자주 회수하는가이다. [HSWM 연구 저장소](https://github.com/gj3447/HSWM)

## 2. 자료와 연구 방법

### 2.1 자료와 평가 단위

SciFact는 주어진 과학적 주장과 초록 사이의 관계를 지지, 반박, 근거 부족으로 구분하고 판단에 필요한 문장을 주석한 자료다. 분석 단위는 하나의 주장과 하나의 초록으로 이루어진 쌍이다. 고정한 표본은 이전 등록 자료와의 알려진 중복을 제외한 연결 그룹마다 한 쌍씩 선택했다. 원 배포 기준 공개 train 182쌍, 공개 dev 61쌍이며, 참조 라벨 분포는 지지 110, 반박 39, 근거 부족 94다. 모든 방법에 후보 초록을 제공했다. [SciFact 원 논문, §3–4](https://aclanthology.org/2020.emnlp-main.609/) · [고정 표본과 출처 해시](refutation-reach-cohort-20261202.json)

### 2.2 두 판정 프로그램과 합의 규칙

직접 판정과 추론 판정은 같은 등록 모델 `qwen3-4b-real`을 사용한다. 주 분석에서는 각 프로그램이 자체 중간 분석을 생성한 뒤, 원문을 다시 보고 최종 범주와 근거 문장 번호를 반환했다. 등록명은 제공자 기록이며 실제 실행 당시 Qwen 가중치 해시는 독립적으로 확인하지 못했다. 보조 조건에서는 두 프로그램이 하나의 중간 분석을 공유했다. 정답 라벨과 근거 주석은 판정 후 채점할 때 조인했다. [고정 실행과 원장 재채점](scifact-accuracy-20261202.md)

세 범주 정확도의 분모는 실행 실패·무효를 포함한 전체 문항이다. 반박 후보의 **정밀도**는 선택된 후보 중 참조가 반박인 비율이고, **재현율**은 참조 반박 전체에서 선택된 비율이다. 기준 대기열에는 추론 프로그램이 유효한 인용과 함께 반박한 쌍을 넣었다. 합의 대기열에는 직접 프로그램도 반박하고 두 프로그램 모두 중복되지 않는 원문 문장 번호를 한 개 이상 적은 쌍을 넣었다. 두 인용이 같은 문장을 지목할 필요는 없었다. 이때 확인하는 것은 인용 형식과 위치다. 인용문과 주장 사이에 실제 모순이 있는지를 확인하는 검사는 별도로 두었다. [대기열 구현](refutation_review_queue.mjs)

### 2.3 비교 모델과 근거 회수 점수

범용 비교기 `cross-encoder/nli-deberta-v3-small`은 SNLI와 MultiNLI에서 학습한 공개 추론 모델이다. 고정된 FP32 판본에 제목과 초록 전체를 전제로, 주장을 가설로 넣고 세 출력의 최댓값을 사용했다. 512토큰 제한을 넘는 경우는 주 집계에서 보류했고, 초록 전체가 들어간 공통 부분집합과 절단 후 판정값도 함께 확인했다. HSWM은 같은 문장 내용을 번호와 고정 지시문이 있는 형식으로 읽는다. [모델 카드](https://huggingface.co/cross-encoder/nli-deberta-v3-small/blob/fa2804872c3b4bd748f38c0185cc85775361e735/README.md) · [비교 기준](open-comparison-protocol-20261203.md)

근거 선택에서는 정답 근거가 있는 149쌍 각각에 대해 HSWM이 형식상 유효하게 인용한 문장 수 K를 고정하고, TF–IDF가 같은 초록에서 K문장을 고르게 했다. 각 초록에서 구한 단어 빈도와 평활화한 역문서 빈도로 벡터를 만들고, 주장과 각 문장 간의 코사인 유사도를 계산했다. 영어 불용어와 기본 토큰 패턴을 고정하고 동점은 문장 번호 오름차순으로 풀었다. K가 0인 20쌍도 분모에 포함했다. 공식 근거 집합이 여러 개라면 그중 하나의 문장을 모두 포함해야 완전 회수로 셌다. 이 방식은 필요한 문장이 포함됐는지를 측정하며, 추가로 인용한 문장이 모두 필요한지까지 평가하지는 않는다. [저자들의 TF–IDF 선택기](https://github.com/allenai/scifact/blob/68b98a56d93e0f9da0d2aab4e6c3294699a0f72e/verisci/inference/rationale_selection/tfidf.py) · [동일 예산 재구현](compare_sentence_retrieval.py)

## 3. 결과

### 3.1 어떤 후보가 빠졌는가

| 적용한 조건 | 후보 수 | 옳은 반박 | 오탐 | 정밀도 | 재현율 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 추론 판정에서 반박 | 46 | 28 | 18 | 60.9% | 71.8% |
| 직접 판정의 라벨도 반박 | 39 | 28 | 11 | 71.8% | 71.8% |
| 두 판정의 인용도 유효 | 37 | 27 | 10 | 73.0% | 69.2% |

직접 프로그램이 ‘지지’라고 답해 빠진 7건은 모두 기존 반박의 오탐이었다. 참조는 지지 5건, 근거 부족 2건이었다. 다음 단계에서 제외된 2건은 라벨은 모두 반박이었지만 직접 프로그램이 문장 번호를 중복 기입했다. 이 형식 검사에서 오탐 1건과 옳은 반박 1건이 함께 빠졌다. 최종 오탐 10건 가운데 8건은 근거 부족, 2건은 지지였다.

![그림 1. 두 판정의 합의를 적용하기 전과 후의 반박 후보 구성. 옳은 반박은 28건에서 27건, 오탐은 18건에서 10건이 되었다.](scifact-review-figure-20261203.svg)

동일한 46건에서 37건을 균등하게 무작위 추출하면, 남을 옳은 반박 수의 기대값은 22.52건이다. 고정 표본의 초기하분포에서 27건 이상이 남을 단측 확률은 0.00116이다. 이는 균등 무작위 보류를 가정한 기술적 대조다. 합의 규칙은 해당 표본의 기존 결과를 본 뒤 정했다. 두 프로그램이 분석을 공유한 보조 조건에서도 정밀도가 30/49(61.2%)에서 29/43(67.4%)으로 올랐다. 반면 별도 과거 30건에서는 단독과 합의가 같은 9건을 골랐고 모두 옳았다. [짝지은 오류 분석](open-comparison-results-20261203.md) · [30건 재생](refutation-review-results-20261203.md)

### 3.2 라벨 판정과 근거 회수

| 과제와 분모 | HSWM | 공개 비교 방식 |
| --- | ---: | ---: |
| 세 범주 라벨 정답, 전체 243쌍 | 182/243 (74.9%) | DeBERTa NLI 101/243 (41.6%) |
| 세 범주 라벨 정답, 초록이 잘리지 않은 같은 209쌍 | 158/209 (75.6%) | DeBERTa NLI 101/209 (48.3%) |
| 같은 209쌍에서 검토 후보 26개 중 실제 반박 | 합의 후보 19/26 | 반박 점수 상위 10/26 |
| 같은 206문장 예산에서 공식 근거 완전 회수 | 115/149 (77.2%) | TF–IDF 79/149 (53.0%) |

HSWM에서 라벨·응답 행동·인용 근거까지 맞힌 경우는 170/243(70.0%)였다. 공개 NLI 모델에서 절단된 34쌍도 최댓값으로 답하게 하면 정답은 109/243(44.9%)였다. 범용 모델만 맞힌 22쌍 중 18쌍의 참조는 근거 부족이었다. HSWM은 그중 12건에서 지지, 5건에서 반박을 단정했고 1건은 판정을 건너뛰었다. [재채점 코드](grade_open_comparison.py)

근거 회수 149쌍 중 두 방식 모두 성공한 경우는 76쌍, HSWM만 성공한 경우는 39쌍, TF–IDF만 성공한 경우는 3쌍, 둘 다 실패한 경우는 31쌍이었다. 문장 번호는 유효하지만 최종 HSWM 판정은 무효였던 한 쌍을 양쪽 모두 예산 0으로 다시 처리하면 결과는 114 대 79다. 원 배포 dev에서 근거가 주석된 36쌍만 보면 HSWM 26/36, TF–IDF 19/36이었다. 경계 점수 차이가 10의 −12승 이내인 문장을 모두 동점으로 보고 참조에 가장 유리하게 골라도 TF–IDF의 최대 회수는 80/149였다.

### 3.3 과학 문헌 전용 VeriSci와의 직접 비교

공식 train 182쌍을 제외하고 원 배포 dev 61쌍에서 저자 배포 SciBERT 근거 선택기(SciFact 학습)와 라벨 판정기(FEVER+SciFact 학습)를 CPU로 실행했다. 선택기는 각 초록의 모든 문장을 주장과 짝지어 점수를 냈고 0.5 이상인 문장을 골랐다. 선택 결과가 비면 근거 부족, 그 밖에는 선택 문장과 주장으로 최종 라벨을 예측했다. 모델에 정답 라벨이나 정답 문장을 제공하지 않았다. 두 단계 모두 입력 절단은 0건이었고 18쌍에서 선택 근거가 비었다. 이 61쌍은 공식 학습 주장에서는 제외됐으나 공개된 개발 자료이고, HSWM의 이전 분석에도 사용됐다. 이 비교는 저자의 SciBERT 체크포인트를 사용하며, 원 논문에 보고된 RoBERTa-large의 전체 시험 결과와 구별한다. [저자 근거 선택 코드](https://github.com/allenai/scifact/blob/68b98a56d93e0f9da0d2aab4e6c3294699a0f72e/verisci/inference/rationale_selection/transformer.py) · [저자 라벨 판정 코드](https://github.com/allenai/scifact/blob/68b98a56d93e0f9da0d2aab4e6c3294699a0f72e/verisci/inference/label_prediction/transformer.py) · [로컬 재현 코드](compare_verisci_dev.py)

| 공식 dev 61쌍 | HSWM | VeriSci–SciBERT |
| --- | ---: | ---: |
| 세 범주 라벨 정답 | 42/61 (68.9%) | 35/61 (57.4%) |
| 라벨과 인용 근거까지 정답 | 38/61 (62.3%) | 28/61 (45.9%) |
| 실제 지지 26건 중 지지로 판정 | 22/26 | 12/26 |
| 실제 반박 10건 중 반박으로 판정 | 6/10 | 4/10 |
| 실제 근거 부족 25건 중 근거 부족으로 판정 | 14/25 | 19/25 |

라벨을 양쪽 모두 맞힌 경우는 22건, HSWM만 맞힌 경우는 20건, VeriSci만 맞힌 경우는 13건, 둘 다 틀린 경우는 6건이었다. 불일치 33건에 대한 McNemar의 정확 양측 검정은 p=0.296이었다. 관측 차이는 7건이지만 한쪽의 일관된 우위를 결론내릴 수 없다. 학습 주장이 인용했던 초록이 다시 등장한 25쌍에서는 라벨 정답이 16 대 14, 그런 중복을 찾지 못한 36쌍에서는 26 대 21이었다. 뒤의 36은 학습 문서 중복에 관한 분모이고, 앞 절의 근거 주석 36쌍과 별개다.

두 방식의 강점도 달랐다. 근거가 주석된 dev 36쌍에서 VeriSci는 65문장을 골라 29개 근거 집합을 완전히 회수했고 HSWM은 55문장을 골라 26개를 회수했다. 여기서는 문장 예산이 달랐다. VeriSci에서 근거 집합을 모두 찾고도 최종 라벨이 틀린 사례는 14건, HSWM에서는 2건이었다. 근거 포함 정답의 짝지은 비교에서도 HSWM만 맞힌 경우가 21건, VeriSci만 맞힌 경우가 11건이었다(양측 p=0.110). 근거 문장을 찾는 능력과 그 근거를 해석하는 능력을 한 점수로 대신하기 어려운 이유다. [비교 결과와 실행 판본](open-comparison-results-20261203.md)

### 3.4 2026년 공개 모델과의 비교

Google의 공개 가중치 Gemma 4 E4B instruction-tuned를 4비트 QAT Q4_0 판본으로 실행했다. 공식 dev 61쌍 각각에 같은 제목·초록 전체·주장을 주고, 한 번의 호출에서 지지·반박·근거 부족 중 하나를 반환하도록 제한했다. 모델·지시문·비교 기준을 먼저 고정했다. 입력 절단이나 보류는 0건이었다. HSWM의 추론 판정에는 중간 분석과 인용 생성이 포함된다. 두 시스템의 라벨을 비교하며 호출·토큰 비용 또는 근거 회수율을 맞춘 실험은 아니다. [비교 계획](current-open-comparison-protocol-20261203.md) · [Google 모델](https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf) · [실행 코드](compare_gemma4_dev.py)

| 공식 dev의 동일한 61쌍 | HSWM 추론 판정 | Gemma 4 E4B |
| --- | ---: | ---: |
| 세 범주 정답 | 42/61 (68.9%) | 50/61 (82.0%) |
| 세 범주 macro-F1 | 0.669 | 0.780 |
| 실제 지지 중 정답 | 22/26 | 22/26 |
| 실제 반박 중 정답 | 6/10 | 6/10 |
| 실제 근거 부족 중 정답 | 14/25 | 22/25 |
| 보류 | 2/61 | 0/61 |

Gemma가 더 맞힌 8건의 순차이는 모두 근거 부족 범주에서 나왔다. 양쪽 정답 37건, HSWM만 정답 5건, Gemma만 정답 13건, 양쪽 오답 6건이었다. 양측 McNemar 정확 검정은 p=0.096이었다. 두 방법이 지지·반박에서 맞힌 총수가 같아도 개별 문항의 판정은 다를 수 있다.

2026년 11월의 독립 연구는 SciFact와 CliniFact 합계 2,035건에서 상위 다섯 근거 문장을 검색한 뒤 세 공개 언어 모델을 비교했다. 저자 공개 판정을 받아 세 범주 이름을 통일했고, 전체 macro-F1이 Qwen3-8B 0.7937, Llama 3.1-8B 0.7204, Mistral-7B 0.6388로 재현됨을 확인했다. 저자 측 SciFact 448쌍의 주장과 초록을 원자료와 대조했다. HSWM과 일치한 107쌍에는 검색 문장 번호·내용과 참조 라벨도 일치했다. 모두 공식 train에 속했고 지지 79건, 반박 28건, 근거 부족 0건이었다. 나머지 136쌍과 공식 dev 비교에는 이 예측을 전용하지 않았다. [원 논문 v2](https://arxiv.org/abs/2611.03093v2) · [고정 저자 저장소](https://github.com/plan28-06/Scientific_Claim_Verification_Pipeline/tree/3a40641e15cb182c686e7fec2238348dc756744e)

| 같은 train 107쌍에서 채점한 방식 | 전체 정답 | 실제 반박 중 정답 |
| --- | ---: | ---: |
| HSWM 추론 판정, 전체 초록 | 80/107 | 21/28 |
| Qwen3-8B, 저자 검색 문장 | 77/107 | 22/28 |
| Llama 3.1-8B, 저자 검색 문장 | 79/107 | 12/28 |
| Mistral-7B, 저자 검색 문장 | 79/107 | 7/28 |

Qwen은 전체 정답이 세 건 적었지만 실제 반박은 한 건 더 찾았다. 저자 연구에서 NLI와 언어 모델이 불일치하면 근거 부족으로 바꾼 결합 방식은 단독 Qwen보다 낮은 macro-F1을 보였다. 본 연구의 불일치는 사람의 검토 순서를 늦추는 데 쓰인다. 그러므로 합의가 검토 목록의 정밀도를 높인 관측에서 세 범주 분류 개선을 추론할 수 없다.

다른 과제에서의 최신 성능도 확인했다. 2026년 12월 3일 LLM-AggreFact 공개 순위에서 Apache-2.0 가중치를 배포한 Cloudflare Clef 27B는 79.0점을 기록했다. 이 수치는 11개 이진 근거성 자료의 균형정확도 평균이다. HSWM은 여기서 평가하지 않았고 Clef의 위 61쌍 성적도 측정하지 않았다. [공식 순위표](https://llm-aggrefact.github.io/) · [Clef 모델 카드](https://huggingface.co/Cloudflare/clef)

## 4. 논의와 한계

오탐이 줄어든 주된 지점은 최종 라벨의 불일치였다. 문장 번호 형식을 추가 검사한 효과는 작았고 실제 반박도 하나 잃었다. 문장이 올바른 위치를 가리켜도 판단 방향은 틀릴 수 있다. 지지인 문항을 반박이라고 한 8건 중 7건에서는 추론 프로그램이 공식 **지지** 근거 집합을 이미 완전히 인용했다. 반박 여부를 사람이 검토할 때에는 인용 존재 여부와 인용이 주장에 미치는 방향을 별도로 확인할 필요가 있다.

일반화에는 세 가지 제한이 있다. 첫째, 이 표본은 공개된 자료이며 합의 규칙의 개발에 사용됐다. 본문의 p값은 다중 비교 보정 없이 계산한 탐색적 수치다. 둘째, Qwen 프로그램과 DeBERTa는 가중치, 입력 형식, 호출 횟수와 계산 비용이 다르다. 셋째, 두 프로그램의 합의는 같은 계열 모델의 판단이므로 독립된 과학적 검증이 아니다. 실제 논문에서 인용과 주장 사이의 반대 관계를 자동 확정하는 별도 범위 검사기는 참조 반박 39건을 하나도 회수하지 못했다. 현재 자료가 뒷받침하는 사용처는 원문을 읽을 사람에게 후보와 인용을 건네는 일이다. [범위 검사와 실패 기록](refutation-review-results-20261203.md)

VeriSci와 MultiVerS는 과학 문헌 검증에 맞춰 학습한 관련 시스템이다. 원 논문의 시험 집합 F1과 여기서 보고한 3분류 정확도는 채점 단위와 과제가 다르다. HSWM 그래프 고유의 기여를 평가하려면 같은 기반 모델·문서·호출 예산을 고정하고, 원문만 읽는 조건과 그래프 관계를 사용하는 조건의 출력을 처음 보는 문서에서 짝지어 비교해야 한다. 이때 옳은 반박의 손실과 근거 부족에 대한 과잉 판정도 함께 기록하는 것이 후속 검증의 기준이다.

## 5. 결론

공개 SciFact 243쌍의 사후 분석에서 두 판정의 유효한 합의로 검토량을 46건에서 37건으로 줄였고, 앞서 찾은 옳은 반박 28건 중 27건을 유지했다. 같은 문장 수로 공식 근거를 회수하는 과제에서도 HSWM은 단어 유사도 선택기보다 더 많은 근거 집합을 완전히 골랐다. 이 두 관측은 사람의 검토 우선순위와 인용 선택에 관한 실증 결과다.

## 데이터·코드 및 인용

연구 저장소는 [github.com/gj3447/HSWM](https://github.com/gj3447/HSWM)이다. 공개 영수증에서 자료와 생성 코드의 해시, 분모, 짝지은 정답 수를 검산할 수 있다. [영문 전문](hswm-scifact-paper.en.md)과 [최근 모델 비교 집계](receipts/4f6df1c028f67d2976081ab75599cefb46b805dc584eee934713cf1542a4e113.json)를 제공한다. 최신 영수증과 검산 명령은 [논문 공개 안내](hswm-scifact-announcement.md)에 정리했다. 원래 HSWM 모델 호출과 응답 원장을 처음부터 재생하려면 해당 자원에 대한 별도 접근이 필요하다. 세 공동저자의 연구를 정리하는 과정에서 원고 작성·코드 점검에 AI 도구를 사용했다. 이 판본은 동료심사 전 공개 원고다. [첫 검증 기록](receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json)

권장 인용 표기 — 초공동의 용사, 라경준, 메타휴모토닉. 2026. 「과학 문헌에서 어떤 반박 후보를 먼저 읽을 것인가?」 HSWM 연구 프로젝트, 프리프린트 v1.1. [BibTeX](hswm-scifact-paper.bib)

## 참고문헌

[1] Wadden, D., Lin, S., Lo, K., Wang, L. L., van Zuylen, M., Cohan, A., & Hajishirzi, H. (2020). *Fact or Fiction: Verifying Scientific Claims*. EMNLP, 7534–7550. [DOI 10.18653/v1/2020.emnlp-main.609](https://doi.org/10.18653/v1/2020.emnlp-main.609)

[2] Wadden, D., Lo, K., Wang, L. L., Cohan, A., Beltagy, I., & Hajishirzi, H. (2022). *MultiVerS: Improving scientific claim verification with weak supervision and full-document context*. Findings of NAACL, 61–76. [DOI 10.18653/v1/2022.findings-naacl.6](https://doi.org/10.18653/v1/2022.findings-naacl.6)

[3] Sentence Transformers. *cross-encoder/nli-deberta-v3-small*. 모델 판본 `fa2804872c3b4bd748f38c0185cc85775361e735`. [모델 카드](https://huggingface.co/cross-encoder/nli-deberta-v3-small/blob/fa2804872c3b4bd748f38c0185cc85775361e735/README.md)

[4] Lakshmi Narayanan P, Narenkarthik K, & Naren Kumar C (2026). *An Experimental Study of Hybrid Retrieval, NLI and Open-source LLMs for Scientific Claim Verification*. [arXiv:2611.03093v2](https://arxiv.org/abs/2611.03093v2)

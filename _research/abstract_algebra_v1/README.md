# 추상대수학 논문·오픈소스 수집 — HSWM 구조별 근거 목록

2026-12-03. 인역강 `abstract-algebra` 주제(`HOW_TO_abstract-algebra`, 홈 요청 `abstract-algebra-home-20261202`)의 근거 수집이다.
HSWM의 규칙, 저널, 병합, 증거, 불확실성, 연산자, 대칭, 벡터 표현을 각각 어떤 대수 구조로 다룰 수 있는지 축 9개로 나눴다.
축마다 1차 논문과 커밋 고정 오픈소스를 모았다.

- **논문 33편:** arXiv 원 페이지에서 제목, 저자, 최신 판본, 철회 여부를 대조한 뒤 판본 고정 PDF로 받았다. 총 1,046쪽이다.
  33편 모두 본문 텍스트에서 해당 arXiv 판본 문자열을 확인했다.
- **오픈소스 10개:** GitHub API로 관찰한 HEAD 커밋에 고정했다. 저장소 압축본의 최상위 디렉터리가 그 커밋인지 확인했고,
  선택한 핵심 파일이 압축본 안 파일과 바이트 단위로 같은지도 확인했다. 빌드하거나 실행하지 않았다.
- **보관 위치:** 원본 바이트는 관리 실행 `hswm-abstract-algebra-sources`의 내용 주소 보관소에 있다. 로컬 링크는 무시되는
  `.hswm-local/abstract-algebra-20261203/`이다. 해시는 [source-lock.v1.json](source-lock.v1.json)이 고정한다.
- **요지의 성격:** 표의 요지는 초록 범위를 AI가 요약한 것이다. 재현이나 정독 판정이 아니다.

```sh
python3 _research/abstract_algebra_v1/sources.py          # 카탈로그 sources.v1.json 생성
# 수집: research-source-archive CLI (관리 실행), 그다음 audit-captures.py
python3 _research/abstract_algebra_v1/build.py capture    # 원본 재해시, 본문 추출, 잠금 작성
python3 _research/abstract_algebra_v1/build.py verify     # 잠금 대비 로컬 바이트 재검사 (VERIFIED 53/53)
python3 _research/abstract_algebra_v1/build.py catalog    # 아래 목록 재생성
```

## 먼저 읽을 것: HSWM 질문별 출발점

| HSWM 질문 | 먼저 볼 근거 | 바로 쓸 수 있는 코드 지점 |
| --- | --- | --- |
| 같은 의미의 규칙 후보를 문자열 대신 대수적으로 걸러낼 수 있나 ([홈의 첫 관측](../rule_executor_v1/README.md)) | P1–P3는 규칙을 연결자 구조로 다루는 방식이다 | K8 `sympy/logic/boolalg.py`의 `simplify_logic`, `to_dnf`, `bool_map`(변수 이름 바꾸기까지 허용한 동치 판정). K9 `dd/bdd.py`의 순서 BDD는 정규형 그 자체다 |
| 저널 갱신의 교환과 병합 | P4(patch 대수), P6–P8(반격자, 연산 기반 CRDT), P7(수렴의 기계 증명) | K5 Automerge. HSWM의 Lean `swap`(`formal/HSWMAppendOnlyIndependence.lean`)을 병합 수렴으로 넓힐 때 P7의 증명 구조가 기준이다 |
| 예측이 어떤 원자들로 지지되는지 기록 | P10, P11(NOT 포함 1차 논리), P12 | K3 Scallop `Provenance` trait. `zero`, `one`, `add`, `mult`, `negate`가 있고, 고정점 판정용 `saturated`도 있다. K4 ProvSQL, K10 Dolphin 벡터화 `Provenance` |
| 수치 불확실성의 결합과 다중 홉 수렴 | P14(대수적 모델 계수), P16(semiring Datalog 수렴), P17 | K6 ProbLog `Semiring`, `SemiringProbability`, `SemiringLogProbability`, `SemiringSymbolic` |
| LLM 제안을 대수 엔진이 검증 | P22(LGuess), P19(GKAT), P20, P21 | K1 egg `add`, `union`, `rebuild`. K2 egglog |
| 이름, 순서 대칭에 대한 불변성 | P23, P25 | — |
| 모델이 대수 연산을 실제로 내부화하는가 | P26–P28 | — |
| 역할 있는 n항 링크의 벡터 표현 | P29, P31 | K7 Torchhd `bind`, `bundle`, `permute`, `multiset`, `cleanup` |
| HSWM 대수 정리의 형식화 기반 | P33 | 현재 HSWM `formal/`은 Lean core만 쓴다. Mathlib 도입은 별도 결정이다 |

## 수집하지 않은 것

다음 교과서는 공개된 1차 사본이 없어 보관하지 않았다. 서지 정보만 남긴다.
- Diekert·Rozenberg 편, *The Book of Traces*(1995)
- Davey·Priestley, *Introduction to Lattices and Order*(2002)
- Ganter·Wille, *Formal Concept Analysis*(1999)
- Burris·Sankappanavar, *A Course in Universal Algebra*(1981)

다음 논문은 출판사 판본만 확인했다(Crossref DOI).
- Kozen, "Kleene algebra with tests"(TOPLAS 1997, doi:10.1145/256167.256195)
- Green·Karvounarakis·Tannen, "Provenance semirings"(PODS 2007, doi:10.1145/1265530.1265535)
- Shapiro 외, "Conflict-Free Replicated Data Types"(SSS 2011, doi:10.1007/978-3-642-24550-3_29)

검색 6건(`sources.v1.json`의 `searches`)으로 최근 논문 P9, P11, P13, P22를 찾았다. 나머지는 알려진 1차 문헌을 같은 방식으로 대조했다.
망라적 메타분석이 아니다.

## 다음 작업 결과 (2026-12-03, 모델 호출 0회)

### 실험 1: 의미 변경 판정 — 문자열 대 불 대수 정규형

[semantic_change.py](semantic_change.py)는 지속학습 기록 3건(12회차)을 읽고, 저장된 규칙을 하나의 닫힌 문법으로 파싱한다.
결과는 [semantic-change.result.v1.json](semantic-change.result.v1.json)이다.
- **파싱하는 두 형식:** 자연어 문장(`The door opens when …`)과 JSON 제어 프로그램(`hswm-controller-program/v1`)이다.
- **정규형:** 6변수 진리표 64행이다. 두 식이 불 대수에서 같은 원소일 때만 진리표가 같으므로 정확한 판정이다.

| 항목 | 값 |
| --- | --- |
| 후보가 있는 회차 | 8 (나머지 4회차는 revision 실패) |
| 문자열로 "변경됨" | 8/8 |
| 불 대수로 변경됨 | 7/8 (seed 17 round 2는 OR 교환만 한 같은 원소) |
| gate 비교 중 진리표가 같아 결과가 정해진 비교 | 4/12 |
| 그 비교에 쓴 모델 호출 | 12/36 (33%) |
| 그 4건에서 before·after 예측이 달라진 문항 | 0 |

- **하네스의 판정 방식:** 세 하네스(`continuous-learning`, `-v2/run.mjs`, `-v2/run-assisted.mjs`) 모두 `semanticText !==`로 판정한다.
- **정규형 비교를 쓰면:**
  - 같은 원소인 후보는 모델 호출 없이 `NO_SEMANTIC_CHANGE`로 거절된다.
  - 진리표가 바뀌지 않은 과제(대부분 retention 검사)는 gate 비교를 생략할 수 있다.
- **형식별 실행 결과:** 2026-10-18 실험은 JSON 제어 프로그램 형식이었고, LLM이 gate 구간 16/16을 맞혔다.
  자연어 문장 형식인 2026-10-15 실험에서는 정답 규칙(결정적 실행 64/64)을 받고도 3/8이었다.
  구조화된 규칙 형식이 실행 충실도를 높인다는 관찰과 맞는다. 다만 과제가 달라 통제된 비교는 아니다.

### 실험 2: 저널 병합 — revision 벡터 join으로 충분한가

[merge_conflicts.py](merge_conflicts.py)는 로컬 저널(저장소 171개, 고유 계보 81개)을 분류한다. 인접 갱신 쌍 142개가
동시에 쓰였다고 가정하고 어떤 병합이 필요한지 본다. 결과는 [merge-classes.result.v1.json](merge-classes.result.v1.json)이다.

| 분류 | 쌍 | 필요한 병합 |
| --- | --- | --- |
| 독립 | 36 | 원자별 revision 최댓값(join)으로 충분하다. Lean `swap`과 같은 조건이다 |
| 읽기-쓰기 | 15 | 벡터는 join되지만 읽은 쪽 guard가 오래된 판본을 봤으므로 재검증이 필요하다 |
| 쓰기-쓰기 | 91 (64%) | 같은 원자에 둘 다 r+1을 만들어 join이 정의되지 않는다. 원자 내용 병합(CRDT)이 필요하다 |

쓰기-쓰기 91쌍은 모두 같은 payload media type이다. 따라서 병렬 작성을 도입하려면 반격자 하나로는 부족하고,
원자 payload마다 병합 법칙을 정해야 한다. 그 전까지는 현재의 전역 잠금이 맞다.

### 실행하지 않은 실험

- **E5 provenance semiring 재평가는 막혀 있다.** 현재 예측은 원자 하나의 문자열 출력이다. 여러 원자의 곱·합으로
  지지되는 예측 기록이 먼저 필요하다.
- **E6 e-graph 검증은 아직 필요하지 않다.** 닫힌 문법 규칙에서는 실험 1의 진리표가 이미 정확한 동치 판정이다.
  e-graph는 변수가 많아 진리표를 만들 수 없는 규칙에서 쓴다.

## HSWM에 바로 쓸 것: 표준 그래프

[uses.v1.json](uses.v1.json)은 다음 세 가지를 저작 데이터로 둔다.
- **HSWM 적용 지점 8곳:** 파일, 심볼, 관찰 시점의 해시가 있다.
- **바로 쓸 항목 12개:** 각 항목에 적용 지점, 고정 커밋 코드·API, 논문 근거, 실험, 상태, 측정 효과가 붙는다.
- **실험 7개:** 각 실험에 결과 파일과 해시가 붙는다.

[graph.py](graph.py)는 이 데이터를 목록과 잠금과 함께 네이티브 KG 번들 v2
`ontology/development/HSWM_ABSTRACT_ALGEBRA_2026-12-03.v1.json`으로 만든다. SHACL 모양은
`ontology/queries/hswm_abstract_algebra_2026-12-03/shapes.ttl`이다. 각 적용 지점은 범주론 원문 그래프의 같은 HSWM 대상
(`category-theory-findings`의 `target-*`)에 anchor로 이어진다.

```sh
python3 _research/abstract_algebra_v1/graph.py shapes && python3 _research/abstract_algebra_v1/graph.py build
python3 _research/abstract_algebra_v1/graph.py build --check     # 입력이 바뀌면 실패
src/hswm/effect-runtime/bin/hswm-workspace validate abstract-algebra
src/hswm/effect-runtime/bin/hswm-workspace query abstract-algebra uses
```

| 질의 | 답하는 질문 |
| --- | --- |
| `uses` | 어떤 항목을 HSWM의 어디에, 어떤 코드·논문으로 쓰는가? 상태와 효과는? (우선순위 순) |
| `sites` | HSWM 지점별 anchor와 적용 항목 수, 측정된 항목 수 |
| `experiments` | 실행한 실험의 결과 해시와 결과, 막힌 실험의 이유 |
| `claims` | 축별 논문 주장, HSWM 적용 조건, 한계 |
| `sources` · `identity` | 고정 판본·해시와 사용자 원문 |

모양 규칙은 다음을 강제한다.
- "측정됨" 상태인 항목은 실제로 실행된 실험(`RUN`)에 연결돼야 한다.
- 실행된 실험은 결과 파일 해시를 가져야 한다.
- 모든 항목은 논문 근거와 적용 지점을 각각 하나 이상 가져야 한다.
- 모든 항목은 `HSWM_CHANGE_PROPOSED_NOT_APPLIED`로 표시한다. 이 그래프는 HSWM 런타임을 바꾸지 않는다.

## 목록 (sources.v1.json과 잠금에서 생성)

<!-- catalog:begin -->
### A1 불 대수와 규칙 정규형

질문: 저장된 규칙 문장을 불 대수의 원소로 정규화하면 같은 의미의 후보를 모델 호출 없이 걸러낼 수 있는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P1 | [Logical Neural Networks](https://arxiv.org/abs/2006.13155v1) (Ryan Riegel et al., 2020, 48쪽) | METHOD | 논리식의 각 연결자를 실수값 뉴런으로 두고 상한·하한 진리값을 전파해, 학습 가능한 가중 논리와 고전 논리 추론을 한 구조에서 다룬다. | HSWM 규칙 문장이 연결자 구조로 파싱될 때 적용한다. | 자연어 규칙 문장의 파싱은 다루지 않는다. |
| P2 | [Learning Explanatory Rules from Noisy Data](https://arxiv.org/abs/1711.04574v2) (Richard Evans, Edward Grefenstette, 2017, 64쪽) | METHOD | 귀납 논리 프로그래밍을 미분 가능한 규칙 선택으로 바꾸어 잡음 있는 예에서 규칙을 학습한다(∂ILP). | 후보 규칙 템플릿이 유한하게 주어질 때 적용한다. | 템플릿 공간이 커지면 메모리가 급증한다. LLM 규칙 제안과의 비교는 없다. |
| P3 | [Logic Tensor Networks](https://arxiv.org/abs/2012.13635v4) (Samy Badreddine et al., 2020, 60쪽) | METHOD | 1차 논리를 실수값 fuzzy 의미론으로 미분 가능하게 만들고, 연결자와 한정사의 선택이 학습에 주는 영향을 분석한다. | 규칙을 연결자·한정사 구조로 쓸 수 있을 때 적용한다. | fuzzy 연결자는 불 대수 법칙(예: 멱등, 배중률)을 모두 지키지 않는다. |
| K8 | [sympy/sympy](https://github.com/sympy/sympy/tree/62a9bf72e1f5fcd338e804809d83721a180aaad3) `62a9bf72e1f5` · `sympy/logic/boolalg.py` | CODE | 불 식의 정규형(DNF/CNF)과 단순화 | 정적 소스, 빌드·실행 안 함 | 라이선스 NOASSERTION (GitHub metadata; retain LICENSE), 파일 2355개 |
| K9 | [tulip-control/dd](https://github.com/tulip-control/dd/tree/cf79d143a94a7e01fce56afad8aec4e5a7e2ee91) `cf79d143a94a` · `dd/bdd.py` | CODE | 순서 BDD로 불 함수의 정규형 표현 | 정적 소스, 빌드·실행 안 함 | 라이선스 NOASSERTION (GitHub metadata; retain LICENSE), 파일 80개 |

### A2 부분 교환과 trace·patch 대수

질문: append-only 저널의 갱신을 부분 교환 모노이드로 보면 어떤 순서 변경과 병렬화가 허용되는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P4 | [A Categorical Theory of Patches](https://arxiv.org/abs/1311.3903v1) (Samuel Mimram, Cinzia Di Giusto, 2013, 25쪽) | THEORY | 버전 관리의 patch를 범주의 사상으로 보고, 충돌하는 병합도 항상 정의되도록 파일 개념을 확장하는 자유 완비화를 구성한다. | HSWM 저널 갱신을 patch로 볼 때, 병합이 정의되지 않는 경우의 처리 방식 후보로 쓴다. | 줄 단위 파일 모델이며 의미 가중치는 다루지 않는다. |

### A3 반격자와 CRDT 병합

질문: 갈라진 두 저널을 교환·결합·멱등인 병합으로 합칠 수 있는가? 같은 원자를 두 쪽이 고치면 무엇이 필요한가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P5 | [A Conflict-Free Replicated JSON Datatype](https://arxiv.org/abs/1608.03960v3) (Martin Kleppmann, Alastair R. Beresford, 2016, 17쪽) | METHOD | 중첩 JSON 문서에 대해 중앙 조정 없이 동시 수정이 수렴하는 CRDT 알고리즘과 연산 의미론을 제시한다. | HSWM 원자 payload가 JSON일 때 동시 편집 병합의 기준으로 쓴다. | 수렴만 보장하고 의도 보존이나 의미적 충돌 해소는 보장하지 않는다. |
| P6 | [Delta State Replicated Data Types](https://arxiv.org/abs/1603.01529v1) (Paulo Sérgio Almeida, Ali Shoker, Carlos Baquero, 2016, 27쪽) | THEORY | 상태 기반 CRDT의 결합 반격자 병합을 유지하면서 전체 상태 대신 변경분(delta)만 전송하는 방법을 정의한다. | 원자별 revision 벡터가 반격자를 이루는지 확인할 때 적용한다. | 반격자 구조가 없는 갱신에는 적용되지 않는다. |
| P7 | [Verifying Strong Eventual Consistency in Distributed Systems](https://arxiv.org/abs/1707.01747v3) (Victor B. F. Gomes et al., 2017, 28쪽) | THEOREM | Isabelle/HOL로 여러 CRDT의 강한 최종 일관성을 기계 증명하고, 연산의 교환성을 증명 의무로 분리한다. | HSWM의 Lean `swap` 정리를 병합 수렴 정리로 넓힐 때 증명 구조의 참고로 쓴다. | 네트워크 모델 가정 아래의 증명이며 HSWM 저널에 그대로 적용되지 않는다. |
| P8 | [Pure Operation-Based Replicated Data Types](https://arxiv.org/abs/1710.04469v1) (Carlos Baquero, Paulo Sérgio Almeida, Ali Shoker, 2017, 30쪽) | METHOD | 인과 순서로 전달된 연산 로그(부분 순서 집합) 위에서 상태를 계산하고, 중복 연산을 의미적으로 정리하는 연산 기반 CRDT를 제시한다. | append-only 저널을 연산 로그로 보고 상태를 재계산할 때 적용한다. | 로그 정리(compaction)는 데이터형별 규칙이 필요하다. |
| P9 | [Semantic Conflict Model for Collaborative Data Structures](https://arxiv.org/abs/2602.19231v1) (Georgii Semenov, Vitaly Aksenov, 2026, 7쪽) | METHOD | 복제된 저널 위에서 중앙 조정 없이 3-way 병합으로 의미적 충돌을 해소하는, 반격자 기반 CRDT의 대안 모델을 제안한다. | 같은 원자를 두 갈래가 고친 경우의 처리 방식 후보로 쓴다. | 2026년 v1 사전 인쇄본이며 재현 검토 전이다. |
| K5 | [automerge/automerge](https://github.com/automerge/automerge/tree/e68b5e631bc1c317d9f0384ce622c0fbb67004e2) `e68b5e631bc1` · `rust/automerge/src/lib.rs` | CODE | JSON CRDT 구현 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 944개 |

### A4 provenance semiring

질문: 예측 하나가 어떤 원자들의 곱과 합으로 지지되는지를 다항식으로 기록하고 다른 semiring으로 다시 평가할 수 있는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P10 | [Provenance for Aggregate Queries](https://arxiv.org/abs/1101.1110v1) (Yael Amsterdamer, Daniel Deutch, Val Tannen, 2011, 17쪽) | THEORY | semiring provenance를 합계·개수 같은 집계 질의로 확장하기 위해 semimodule과 텐서곱 구성을 쓴다. | 예측이 여러 원자의 개수나 합을 쓸 때 provenance를 기록하는 방법으로 쓴다. | 관계 대수 질의에 한정된다. |
| P11 | [Provenance Analysis and Semiring Semantics for First-Order Logic](https://arxiv.org/abs/2412.07986v1) (Erich Grädel, Val Tannen, 2024, 35쪽) | THEORY | 부정을 포함한 1차 논리 전체에 대해 semiring 의미론과 provenance 분석을 정의한다. | 규칙에 NOT이 있는 HSWM 관계(예: `NOT locked`)의 provenance를 다룰 때 적용한다. | 이론 정리이며 구현은 없다. |
| P12 | [Scallop: A Language for Neurosymbolic Programming](https://arxiv.org/abs/2304.04812v1) (Ziyang Li, Jiani Huang, Mayur Naik, 2023, 37쪽) | ARCHITECTURE | Datalog 계열 규칙 언어에 provenance semiring을 끼워 넣어, 신경망 출력 위의 논리 추론을 미분 가능하게 만든다. | HSWM 규칙 실행을 결정적 실행기와 확률적 실행기로 바꿔 끼울 때 설계 참고로 쓴다. | LLM 자연어 규칙은 다루지 않는다. |
| P13 | [Dolphin: A Programmable Framework for Scalable Neurosymbolic Learning](https://arxiv.org/abs/2410.03348v6) (Aaditya Naik et al., 2024, 23쪽) | ARCHITECTURE | 벡터화된 provenance semiring을 GPU에서 계산해 신경기호 학습의 확장성을 높이는 Python 프레임워크다. | semiring 선택(확률, top-k 등)을 플러그인으로 바꾸는 구조의 참고로 쓴다. | 학습 과제 벤치마크이며 지속 세계 모델은 다루지 않는다. |
| K3 | [scallop-lang/scallop](https://github.com/scallop-lang/scallop/tree/668bfb6d45ce302fd4ffa7f29916baf3c7ce36ef) `668bfb6d45ce` · `core/src/runtime/provenance/provenance.rs` | CODE | provenance semiring 인터페이스 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 1457개 |
| K4 | [PierreSenellart/provsql](https://github.com/PierreSenellart/provsql/tree/a85e448df9a72d5b45805c40e28e685c64599313) `a85e448df9a7` · `src/provenance_evaluate_compiled.cpp` | CODE | PostgreSQL provenance 회로의 semiring 평가 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 1274개 |
| K10 | [Dolphin-NeSy/Dolphin](https://github.com/Dolphin-NeSy/Dolphin/tree/aebddf94de3dcec46307f1ebb6563f8ac7a62cd7) `aebddf94de3d` · `dolphin/provenances/provenance.py` | CODE | 벡터화된 provenance 인터페이스 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 53개 |

### A5 semiring 불확실성과 가중 고정점

질문: 원자별 수치 불확실성을 semiring 연산으로 결합하고 다중 홉 규칙의 고정점이 수렴하는지 판정할 수 있는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P14 | [Algebraic Model Counting](https://arxiv.org/abs/1211.4475v1) (Angelika Kimmig, Guy Van den Broeck, Luc De Raedt, 2012, 15쪽) | THEORY | 가중 모델 계수를 commutative semiring 위의 문제로 일반화하고, 지식 컴파일로 효율적으로 풀리는 조건(중립성 등)을 정리한다. | 규칙 결과의 불확실성을 확률·tropical 등 semiring으로 바꿔 계산할 때 적용한다. | 명제 논리 수준이며 규칙 학습은 다루지 않는다. |
| P15 | [Semiring Programming: A Declarative Framework for Generalized Sum Product Problems](https://arxiv.org/abs/1609.06954v2) (Vaishak Belle, Luc De Raedt, 2016, 19쪽) | THEORY | 합-곱 문제 전반을 semiring 위의 선언적 프로그래밍으로 통일한다. | 여러 불확실성 결합 규칙을 같은 인터페이스로 비교할 때 쓴다. | 틀 제안이며 실측 비교는 제한적이다. |
| P16 | [Convergence of Datalog over (Pre-) Semirings](https://arxiv.org/abs/2105.14435v5) (Mahmoud Abo Khamis et al., 2021, 55쪽) | THEOREM | 부분 순서 pre-semiring(POPS) 위 Datalog의 최소 고정점 의미론을 정의하고, 모든 프로그램이 수렴하는 구조를 특성화한다. | HSWM 다중 홉 관계 실행이 재귀일 때 수렴 조건을 판정하는 근거로 쓴다. | 규칙이 고정된 경우의 정리이며, 규칙이 학습으로 바뀌는 경우는 다루지 않는다. |
| P17 | [DeepProbLog: Neural Probabilistic Logic Programming](https://arxiv.org/abs/1805.10872v2) (Robin Manhaeve et al., 2018, 14쪽) | METHOD | 신경 술어를 확률 논리 프로그램에 넣고, 지식 컴파일과 semiring 평가로 끝에서 끝까지 학습한다. | 규칙은 기호로 두고 원소 판정만 신경망이 하는 분해의 선행 사례로 쓴다. | 추론 비용이 커서 큰 상태에는 적용이 어렵다. |
| P18 | [Tropical Geometry of Deep Neural Networks](https://arxiv.org/abs/1805.07091v1) (Liwen Zhang, Gregory Naitzat, Lek-Heng Lim, 2018, 18쪽) | THEORY | ReLU 신경망이 tropical 유리 함수와 같음을 보이고, 결정 경계를 tropical 기하로 분석한다. | max-plus(tropical) semiring을 불확실성이나 최선 경로 결합으로 쓸 때 배경으로 쓴다. | LLM 규모의 분석은 아니다. |
| K6 | [ML-KULeuven/problog](https://github.com/ML-KULeuven/problog/tree/a294fa24c3cfb4bae3a2acea3a128386113889f4) `a294fa24c3cf` · `problog/evaluator.py` | CODE | 확률 논리의 semiring 평가기 | 정적 소스, 빌드·실행 안 함 | 라이선스 Apache-2.0, 파일 809개 |

### A6 방정식 추론: KAT·e-graph

질문: 연산자나 규칙 조합의 동치를 방정식으로 판정하고, LLM 제안을 e-graph로 검증할 수 있는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P19 | [Guarded Kleene Algebra with Tests: Verification of Uninterpreted Programs in Nearly Linear Time](https://arxiv.org/abs/1907.05920v4) (Steffen Smolka et al., 2019, 58쪽) | THEOREM | KAT의 조건·반복 부분(GKAT)은 거의 선형 시간에 동치가 판정되고, 그 방정식 체계가 공리화됨을 보인다. | 연산자 조합을 if/while 구조로 쓸 수 있을 때 동치 판정에 쓴다. | 해석되지 않은 원자 동작을 가정하므로 LLM 동작의 의미 동치는 관측으로만 근사된다. |
| P20 | [egg: Fast and Extensible Equality Saturation](https://arxiv.org/abs/2004.03082v3) (Max Willsey et al., 2020, 28쪽) | ARCHITECTURE | 재구축(rebuilding)과 e-class 분석으로 e-graph 동치 포화를 빠르고 확장 가능하게 만든 라이브러리다. | 규칙 문장의 동치류를 다시쓰기 규칙으로 관리할 때 쓴다. | 다시쓰기 규칙이 건전하다는 가정이 필요하다. |
| P21 | [Better Together: Unifying Datalog and Equality Saturation](https://arxiv.org/abs/2304.04332v4) (Yihong Zhang et al., 2023, 33쪽) | ARCHITECTURE | Datalog의 고정점 계산과 e-graph의 동치 포화를 한 언어(egglog)로 합친다. | 규칙 실행(Datalog)과 규칙 동치 관리(e-graph)를 한 엔진에서 다룰 때 참고한다. | 확률·불확실성은 다루지 않는다. |
| P22 | [Equality Saturation Guided by Large Language Models](https://arxiv.org/abs/2511.00403v1) (Wentao Peng, Ruyi Ji, Yingfei Xiong, 2025, 7쪽) | METHOD | LLM과 다시쓰기 시스템 사이에 e-graph를 두어 LLM 제안을 정확성이 보장된 다시쓰기로 검증하고 추출한다(LGuess). | "LLM은 제안, 대수 엔진은 검증"이라는 HSWM 분해의 직접 선행 사례다. | 다항식 인수분해 과제의 시제품 평가다. |
| K1 | [egraphs-good/egg](https://github.com/egraphs-good/egg/tree/73975c9819efb4af2f3c6c1b44fa53f8c5742574) `73975c9819ef` · `src/egraph.rs` | CODE | e-graph 자료구조와 재구축 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 47개 |
| K2 | [egraphs-good/egglog](https://github.com/egraphs-good/egglog/tree/d89bc58adc9b9a87a8f571c5b9ad75d686d226e6) `d89bc58adc9b` · `src/lib.rs` | CODE | Datalog와 동치 포화를 합친 엔진 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 643개 |

### A7 대칭·군 표현과 학습된 대수

질문: 원자 이름 바꾸기 같은 대칭에 대한 불변성을 설계에 넣을 수 있는가? 신경망은 대수 연산을 어떻게 내부 표현하는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P23 | [Geometric Deep Learning: Grids, Groups, Graphs, Geodesics, and Gauges](https://arxiv.org/abs/2104.13478v2) (Michael M. Bronstein et al., 2021, 160쪽) | THEORY_BOOK | 대칭군과 그 작용에 대한 불변성·동변성으로 CNN, GNN, Transformer 등 신경망 구조를 통일해 서술한다. | 원자 UID 바꾸기나 역할 순열에 대한 불변성 요구를 정식화할 때 쓴다. | 대칭이 알려진 영역에 대한 틀이다. |
| P24 | [Group Equivariant Convolutional Networks](https://arxiv.org/abs/1602.07576v3) (Taco S. Cohen, Max Welling, 2016, 12쪽) | METHOD | 평행이동 외의 군(회전·반사)에 동변인 합성곱을 정의해 가중치 공유를 늘린다. | 대칭을 구조에 넣는 방식의 고전 사례로 쓴다. | 이미지 격자 대상이다. |
| P25 | [Invariant and Equivariant Graph Networks](https://arxiv.org/abs/1812.09902v2) (Haggai Maron et al., 2018, 14쪽) | THEOREM | 노드 순열에 불변·동변인 선형층의 공간을 완전히 특성화한다(차원은 벨 수). | HSWM 원자 순서나 UID에 의존하지 않는 연산자를 설계할 때 기준으로 쓴다. | 하이퍼그래프 텐서 차수가 크면 비용이 커진다. |
| P26 | [Grokking: Generalization Beyond Overfitting on Small Algorithmic Datasets](https://arxiv.org/abs/2201.02177v1) (Alethea Power et al., 2022, 10쪽) | EMPIRICAL | 작은 군 연산표(모듈러 연산 등)를 학습한 신경망이 과적합 뒤 오랜 시간이 지나 갑자기 일반화하는 현상을 보고한다. | 모델이 대수 연산을 내부화하는 조건에 대한 배경으로 쓴다. | 작은 합성 과제에서 관측한 결과다. |
| P27 | [Progress measures for grokking via mechanistic interpretability](https://arxiv.org/abs/2301.05217v3) (Neel Nanda et al., 2023, 35쪽) | EMPIRICAL | 모듈러 덧셈을 학습한 transformer가 이산 푸리에 변환과 삼각 항등식으로 계산함을 역설계한다. | 모델이 실제로 대수 법칙을 쓰는지 검사하는 방법론으로 쓴다. | 1층 소형 모델이다. |
| P28 | [A Toy Model of Universality: Reverse Engineering How Networks Learn Group Operations](https://arxiv.org/abs/2302.03025v2) (Bilal Chughtai, Lawrence Chan, Neel Nanda, 2023, 25쪽) | EMPIRICAL | 유한군 합성을 학습한 신경망이 군의 표현론(기약 표현)을 써서 계산함을 보인다. | 대수 구조와 학습된 표현의 대응을 검사하는 사례로 쓴다. | 소형 모델과 유한군에 한정된다. |

### A8 벡터 기호 대수(VSA)

질문: binding·bundling의 대수 법칙으로 역할 있는 n항 관계를 벡터로 표현하면 무엇이 보존되고 무엇이 잡음이 되는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P29 | [A Survey on Hyperdimensional Computing aka Vector Symbolic Architectures, Part I: Models and Data Transformations](https://arxiv.org/abs/2111.06077v2) (Denis Kleyko et al., 2021, 31쪽) | THEORY | HDC/VSA 모델 계열의 binding·bundling·permutation 연산과 그 대수적 성질, 구조 데이터 변환을 정리한다. | 역할 있는 n항 링크를 binding으로 부호화하는 설계 후보로 쓴다. | 용량 한계 때문에 bundling 원소가 많아지면 복원 오류가 생긴다. |
| P30 | [A Survey on Hyperdimensional Computing aka Vector Symbolic Architectures, Part II: Applications, Cognitive Models, and Challenges](https://arxiv.org/abs/2112.15424v3) (Denis Kleyko et al., 2021, 37쪽) | THEORY | HDC/VSA의 응용, 인지 모델, 아키텍처와 남은 과제를 정리한다. | 인지 구조 사례를 HSWM과 비교할 때 쓴다. | 조사 논문이다. |
| P31 | [A comparison of Vector Symbolic Architectures](https://arxiv.org/abs/2001.11797v4) (Kenny Schlegel, Peer Neubert, Peter Protzel, 2020, 32쪽) | EMPIRICAL | 여덟 가지 VSA 구현의 벡터 공간과 binding/unbinding 방식을 비교하고 bundle 용량과 unbinding 품질을 실측한다. | binding 방식 선택의 실측 근거로 쓴다. | 합성 벡터 실험이다. |
| P32 | [Torchhd: An Open Source Python Library to Support Research on Hyperdimensional Computing and Vector Symbolic Architectures](https://arxiv.org/abs/2205.09208v3) (Mike Heddes et al., 2022, 10쪽) | ARCHITECTURE | PyTorch 위의 HDC/VSA 연산 라이브러리다. | VSA 대안을 시제품으로 만들 때 쓴다. | 라이브러리 논문이다. |
| K7 | [hyperdimensional-computing/torchhd](https://github.com/hyperdimensional-computing/torchhd/tree/9d73e1bd1f169d718340dfd40aa1aa976faa3851) `9d73e1bd1f16` · `torchhd/functional.py` | CODE | binding·bundling 연산 | 정적 소스, 빌드·실행 안 함 | 라이선스 MIT, 파일 245개 |

### A9 형식화 기반

질문: HSWM의 대수적 주장을 Lean에서 어떤 기존 계층 위에 증명할 수 있는가?

| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |
| --- | --- | --- | --- | --- | --- |
| P33 | [The Lean mathematical library](https://arxiv.org/abs/1910.09336v2) (The mathlib Community, 2019, 15쪽) | ARCHITECTURE | 타입 클래스로 쌓은 대수 구조 계층(모노이드, 환, 격자 등)을 포함한 Lean 수학 라이브러리의 설계를 설명한다. | HSWM Lean 증명을 core 전용에서 Mathlib 대수 계층으로 옮길지 판단할 때 쓴다. | Lean 3 시기 문서이며 현재는 mathlib4다. HSWM formal은 현재 Mathlib을 쓰지 않는다. |

<!-- catalog:end -->

## 비주장

- 대수 구조는 서술 언어다. 여기 모은 근거는 HSWM의 학습 효능을 보여주지 않는다.
- 요지와 HSWM 적용 조건은 AI가 쓴 해석이다. 특정 정리를 인용할 때는 해당 판본의 절과 쪽을 다시 고정한다.
- 코드는 정적 소스로만 보관했다. 빌드하거나 실행하지 않았다.

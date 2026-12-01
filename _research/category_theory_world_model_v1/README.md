# 범주론으로 읽는 HSWM 월드모델 — 논문·오픈소스와 여섯 능력의 연결

2026-12-01. 독자는 HSWM의 다음 구현·실험을 고르는 개발자와 연구 agent다.
사용자는 HSWM에 가장 필요한 것이 범주론 같다고 말한 뒤, 인터넷에서 논문과 오픈소스를
모아 HSWM 월드모델로 연결하라고 요청했다
([원문](../../docs/canon/sources/USER_PRIMARY_HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.txt)).
이 묶음은 그 요청을 [월드모델 여섯 능력](../../docs/research/HSWM_WORLD_MODEL_CONTINUITY_AND_WOLFRAM_2026-10-26.md)
(C1–C6)에 맞춰 수행한 결과다. 모든 대응은 `SECONDARY_AI`이며 논문 저자의 주장, 다운로드
관측, HSWM 적용 제안, 과제 효능을 구별한다. 이 그래프는 HSWM 효능을 판정하지 않는다.

> **후속 (같은 날):** 원문을 정독해 정확한 위치를 HSWM 구현·의무·공백 29개 대상에 연결하고 반박 검토를 거친
> 결과는 [FINDINGS.md](FINDINGS.md)에 있다(조회명 `category-theory-findings`). 이 README의 "가장 유망한 세 갈래"는
> 그 검토에서 대부분 수정 필요나 유사성으로 낮아졌다. 특히 HSWM 정본 atom은 삭제 없이 추가만 하므로 DPO 삭제·합류
> 결과는 그대로 적용되지 않는다.

## 수집 범위와 선정

네 갈래의 병렬 웹 조사(재작성·합류, 시스템 이론·학습, sheaf·추상화, LLM·의미론)에서
77개 후보를 얻었다. 그중 다음을 실제로 내려받아 고정했다.

- arXiv 논문 49편. 모두 판본(vN)으로 요청했고 PDF 파싱을 확인했다. 46편은 본문에서 판본
  문자열을 찾았고, P12·P14·P16은 요청 판본으로만 고정됐다.
- 오픈소스 16개. 각각 전체 source archive와 대표 파일 하나를 같은 commit으로 받아
  archive 안의 파일과 바이트가 같은지 확인했다. 설치·빌드·실행은 하지 않았다.

**제외한 자료.** arXiv 2410.08373(Libkind·Spivak, Dynamic task delegation)은 조사 단계에서
후보였지만 첫 내려받기에서 v2 PDF가 404였다. 확인해 보니 저자가 철회한 논문이었다
(Definition 3.7의 Kleisli 범주가 monoidal이 아니라 premonoidal이라는 사유). 철회 배너를
49편 전부에서 다시 확인했고 다른 철회는 없었다. arXiv 2512.22431(Monadic Context
Engineering)도 저자 철회로 처음부터 넣지 않았다. 학회판 PDF, 책, 비arXiv 논문(Ehrig 외
2006, Lack–Sobociński 2004, Krause–Giese 2012, Kappa 2018 등)은 서지만 확인했고 이번
고정 묶음에는 넣지 않았다. 이 묶음 밖 문헌의 부재나 열등함을 뜻하지 않는다.

[sources.v1.json](sources.v1.json)이 선정 기준·검색 질의·판본·주장·조건·한계를 담는
입력이다. [source-lock.v1.json](source-lock.v1.json)은 획득 시각, 바이트 해시·길이, 판본
검사, 로컬 경로를 담는다. 원본은 Git에 넣지 않는다.

| 내용 | 로컬 경로 |
| --- | --- |
| 논문 PDF | `.hswm-local/category-theory-world-model-20261201/library/papers/P1.pdf` 등 |
| 파생 텍스트(pdftotext) | `.hswm-local/category-theory-world-model-20261201/library/text/P1.txt` 등 |
| 전체 source archive | `.hswm-local/category-theory-world-model-20261201/library/archives/K1-<commit>.tar.gz` 등 |
| 대표 코드 파일과 README·LICENSE | `.hswm-local/category-theory-world-model-20261201/library/code/K1/` 등 |
| 원래 receipt와 blob | `.hswm-local/category-theory-world-model-20261201/sources/` |

`.hswm-local/category-theory-world-model-20261201`은 관리 bulk 저장소의 실행 산출물을 가리키는
로컬 alias다. 다른 checkout에서는 `verify`가 `NOT_HYDRATED`를 보고한다.

## 여섯 능력별 결과

아래 "다음 실험"은 모두 제안이며 실행하지 않았다.

| 능력 | 범주론 도구 | 핵심 자료 | 다음 실험 |
| --- | --- | --- | --- |
| C1 지속 세계·자기 상태 | ACSet, 다항식 함자, enriched category, 그래프 계층 | P11 Poly, P39 ACSet, P40 enriched category of language, P10 계층 갱신, K8 ReGraph | HSWM 상태 일부를 ACSet 스키마로 옮겨 같은 갱신 뒤 UID·역할·출처 보존을 대조 |
| C2 행동 조건부 예측 | string diagram 수술, CTMC rule algebra | P20·P21 인과 string diagram, P9 CTMC, P23 Algebraic World Model, K3 AlgebraicABMs | 행동 전 예측을 고정하고 개입 계산과 상관 예측의 오차 비교 |
| C3 미래 분기와 행동 선택 | 합류성·임계쌍, multiway, RL optic | P3 SDRT III 합류 결정가능성, P7 Wolfram–DPO, P16 RL optic, K12 egg | 한 회차 갱신 쌍을 두 순서로 적용해 결과 동형과 임계쌍 판정 대조 |
| C4 결과에 따른 관계·구조 학습 | PBPO+ relabeling, 범주론적 사이버네틱스, dynamic operad, knowledge sheaf | P1 PBPO+, P5 계산적 재작성, P12 dynamic operad, P14 cybernetics, P30 knowledge sheaves, K1 AlgebraicRewriting | 갱신 기록을 구조 변경·레이블 변경으로 나눠 DPO·PBPO+ 변환 비율과 충돌 판정 측정 |
| C5 필요한 근거의 국소 획득 | sheaf Laplacian, consistency radius, Markov 범주 충분성 | P25 Hansen–Ghrist, P27 consistency radius, P29 LLM·sheaf 불일치, P19 Fritz, K5 pysheaf | 같은 예산에서 불일치 기반 재실행과 무작위 재실행의 누락·오류·호출 수 비교 |
| C6 여러 해상도·프랙탈 합성 | 추상화 오차, hypergraph category, structured cospan, data migration | P33 합성 추상화 오차, P35 통합 추상화, P37 hypergraph categories, P38 structured cospans, K2 Catlab, K9 open-hypergraphs | 요약 노드와 원 하위 그래프에 같은 개입을 주고 추상화 오차와 합성 누적 측정 |

### 가장 유망한 세 갈래 (AI 판단)

1. **가중치 갱신을 재작성 이론 안에 넣기 (C4·C3).** 지난번 첫 설계의 주된 위험은 HSWM
   갱신이 대부분 가중치 변경이라 순수 DPO로는 판정할 대상이 없다는 점이었다. PBPO+(P1)는
   구조를 유지하고 lattice 레이블만 바꾸는 규칙을 정의하므로 이 위험에 직접 대응한다.
   AlgebraicRewriting.jl(K1)은 DPO·SPO·SqPO를 2026-11까지 유지되는 MIT 코드로 제공한다.
   SDRT III(P3)는 interface 있는 하이퍼그래프 재작성의 합류성이 결정 가능함을 보인다.
2. **국소 LLM 판정의 전역 불일치 측정 (C5·C4).** sheaf Laplacian(P25), consistency
   radius(P27, K5 pysheaf), knowledge sheaf(P30)는 국소 판정 사이의 어긋남을 숫자로 만든다.
   pysheaf는 restriction map으로 임의의 Python 함수를 받는다고 README에 적혀 있어 LLM 호출을
   끼워 시험할 수 있다. Huntsman 외(P29)가 같은 방향을 제안했지만 코드는 없다.
3. **요약의 충실성 판정 (C6).** 합성 추상화 오차(P33)와 그 통합(P35)은 요약 노드가 같은
   개입에 같은 답을 주는지 오차로 재고 합성 시 누적을 추적하게 한다.

### 모든 자료에 공통된 공백

- 자연어 LLM 호출을 정확한 함수·커널로 가정하지 않고 비결정성을 의미론에 포함한 범주론
  틀은 찾지 못했다. 모든 sheaf 도구는 벡터 stalk를, 재작성 이론은 결정적 규칙을 가정한다.
- 결과로 규칙이나 rate를 학습하는 재작성 이론은 없다. 확률 재작성(P9)은 rate를 상수로,
  dynamic operad(P12)는 재배선 규칙을 주어진 것으로 둔다.
- 분포적으로 같은 분기를 병합하는 근사 합류성, 가중치로 분기를 고르는 multiway 이론은
  찾지 못했다.
- ACSet의 TypeScript 구현은 없고 Python판(py-acsets)은 2024년 이후 멈췄다. HSWM 해석기
  (TS/Effect)에 옮기려면 별도 adapter가 필요하다.
- Hyperon 비교: MeTTa의 공식 의미론은 연산 의미론(P48)이며 범주론적 의미론은 정식
  출판물로 찾지 못했다. Goertzel의 범주론적 관점(P47, P49)은 단독 저자 preprint다.
  metta-motto(K11)는 MeTTa 안에서 LLM을 호출하지만 결과 기반 가중치 학습은 README상 없다.

## 그래프 계약

기존 native KG bundle v2 → RDF 1.1 N-Quads → SPARQL 1.1 / SHACL 1.0 경로를 재사용한다.
조회명은 `category-theory`이고 그래프 입력은
[HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.v1.json](../../ontology/development/HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.v1.json)이다.
구조는 [완성 조건 묶음](../completion_foundations_v1/README.md)의 계약을 이어 쓰며,
요구 축 대신 월드모델 능력 C1–C6을 쓴다.

```text
claim → HAS_PARTICIPATION → participation(role, ordinal) → REFERENCES → target
roles: source(0), capability(1), condition(2), limitation(3), experiment(4)
capability → REFERENCES(WORLD_MODEL_CAPABILITY_ANCHOR) → sym:Concept:hswm-world-model-2026-10-26-c1..c6
```

능력 노드는 기존 월드모델 묶음의 능력 노드를 anchor로 가리킨다. `follow`로 그 능력의 헌법
조항·Wolfram 기전·기존 관측으로 이동한다. 논문 하나가 전체 HSWM을 입증한다는 간선은 없다.

| predicate / scope | 방향과 개수 | 의미 |
| --- | --- | --- |
| `HAS_SOURCE / USER_REQUEST` | root → 사용자 원문, 1 | 요청 원문(`USER_PRIMARY`) |
| `HAS_SOURCE / REVIEWED_RESOURCE` | root → source, source별 1 | 검토한 자료의 소속 |
| `HAS_CONCEPT / CAPABILITY_MEMBERSHIP, CLAIM_MEMBERSHIP, SEARCH_RECORD` | root → 해당 노드, 각 1 | 종류가 구별된 묶음 소속 |
| `HAS_PARTICIPATION / EVIDENCE_APPLICATION_ROLE` | claim → participation, 정확히 5 | 적용 주장의 역할 있는 결속 |
| `REFERENCES / PARTICIPANT_TARGET` | participation → target, 정확히 1 | 역할에 맞는 원문·능력·조건·한계·실험 |
| `REFERENCES / PROPOSED_TEST` | capability → experiment, 정확히 1 | 판별할 다음 과제의 제안 |
| `REFERENCES / WORLD_MODEL_CAPABILITY_ANCHOR` | capability → 월드모델 능력 anchor, 정확히 1 | 기존 월드모델 능력으로 복귀. 새 canon 승인 아님 |
| `REFERENCES / EXACT_ARCHIVE_MEMBER` | code file → archive, 정확히 1 | 별도 받은 파일이 고정 archive 안 파일과 바이트 일치 |
| `REFERENCES / IMPLEMENTATION_CANDIDATE` | archive → capability, 정확히 1 | 재사용·비교 후보. 설치·실행·효능 인증 아님 |
| `REFERENCES / SEARCH_SELECTION` | search → selected source, 1개 이상 | 검색에서 선택한 근거 |

검토 노드와 간선은 `SECONDARY_AI`, 관계 상태는 `PROPOSED`다. source의 `source_authority`는
`EXTERNAL_PRIMARY`이며 원문 저자의 주장이 자동으로 HSWM의 실측 사실이 되지 않는다.
node의 `source_path/source_sha256`는 이 README(검토 설명)를 결속하고, 외부 원문은
`url/version/external_sha256/local_path`가 결속한다.

## 조회와 재검사

```sh
src/hswm/effect-runtime/bin/hswm-workspace show category-theory
src/hswm/effect-runtime/bin/hswm-workspace query category-theory capabilities
src/hswm/effect-runtime/bin/hswm-workspace query category-theory claims
src/hswm/effect-runtime/bin/hswm-workspace query category-theory implementations
src/hswm/effect-runtime/bin/hswm-workspace query category-theory sources
src/hswm/effect-runtime/bin/hswm-workspace query category-theory searches
src/hswm/effect-runtime/bin/hswm-workspace query category-theory identity
src/hswm/effect-runtime/bin/hswm-workspace validate category-theory
src/hswm/effect-runtime/bin/hswm-workspace follow category-theory --uid sym:Concept:hswm-world-model-2026-10-26-c4
python3 _research/category_theory_world_model_v1/build.py verify
python3 _research/category_theory_world_model_v1/build.py shapes --check
python3 _research/category_theory_world_model_v1/build.py build --check
```

획득은 기존 archiver를 관리 runner 아래에서 실행했다. 같은 입력과 새 root로 재현할 수 있으며
기존 lock과 다른 원문을 조용히 덮어쓰지 않는다.

```sh
proxmox-scratch run hswm-category-theory-sources-v2 --keep --tier bulk --timeout 1800 --max-bytes 3221225472 -- \
  bash -ec 'node src/hswm/effect-runtime/dist/research-source-archive-process.js archive \
    --manifest _research/category_theory_world_model_v1/sources.v1.json --root "$STORAGE_ARTIFACT_DIR/sources" --transport curl'
python3 _research/source_archive_2026-09-28/audit-captures.py --root <artifacts>/sources --output <artifacts>/audit.json
python3 _research/category_theory_world_model_v1/build.py capture
python3 _research/category_theory_world_model_v1/build.py shapes
python3 _research/category_theory_world_model_v1/build.py build
```

## 검증 범위

SHACL은 역할·방향·개수·권위·자료형·주장별 정확한 참여 대상·source 고정값을 검사한다.
SPARQL 결과는 능력별 개수와 특정 주장의 조건·한계로 확인한다. 원문·코드 바이트 확인과
수학 정리·경험적 효능의 재현은 서로 다른 검사다.

### 2026년 12월 1일 확인 결과

| 경계 | 관측 |
| --- | --- |
| 첫 획득 | 82개 중 81개 capture. P13(arXiv 2410.08373v2)은 HTTP 404였고 원인은 저자 철회. 목록에서 빼고 새 root로 다시 받음 |
| 재획득 | 81/81 capture, 실패 0. 원본 응답 합계는 source lock 참조 |
| byte binding | 기존 archiver `verify`의 81개 해시·크기 검사 통과. `build.py verify` VERIFIED |
| 본문 종류 | 기존 auditor로 PDF 49개 파싱, 코드 자료 32개 구분 |
| 판본·코드 | arXiv 46편 본문 판본 확인, 3편 요청 판본만 고정. archive 16개와 대표 파일 16개 바이트 일치 |
| 로컬 그래프 | 493 nodes, 6 anchors, 742 relations. 공통 v2 SHACL과 본 그래프 SHACL 모두 conforms, structural issue 0 |
| 조회 | 6개 질의 모두 반환. 능력별 주장 9/4/5/13/6/12 = 49, 코드 archive 16, 검색 선택 65. `follow`로 월드모델 C4 노드 이동 확인 |
| RDF/SHACL·SPARQL·반례 테스트 | 관리 runner에서 **17개 모두 통과, skip 0**. 13개 그래프 변조(조건 삭제, 논문 바꿔치기, 능력 이동, 역할 교환, ordinal 중복, 판본·해시 변경, 근거 종류 위조, 사용자 권위 승격, 실험 완료 승격, anchor 삭제, 코드 분리, 비준 위조) 거부와 원본 바이트 위조 거부 포함 |

| TypeScript 타입검사 | **통과**. `npm run check`(기본·Temporal tsc, Effect 경계 린트, 함수형 린트) exit 0. 2GiB 제한에서는 tsc가 Node 힙 한도로 중단(exit 134)됐고 4GiB 요청은 admission timeout이었다. 3GiB·힙 2816MiB에서 통과 |

첫 테스트 요청은 공용 RAM 여유 부족으로 시작되지 않았다(admission timeout, 명령 미실행).
RAM 요청을 2GiB로 줄인 재요청에서 실행됐다. 월드모델 anchor는 현재 checkout의 월드모델
묶음 해시(`0de45a30…`)를 가리킨다. 이 판본은 다른 작업이 문서 해시만 갱신해 staged한 상태이며,
그 커밋 전에는 HEAD만 받은 checkout에서 `follow`가 해시 불일치로 거부된다. 능력 노드 UID 6개는
두 판본에 모두 있다.

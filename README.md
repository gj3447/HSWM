# HSWM

**Hypergraph Semantic Weight Map**<br>
관계를 실행하고, 결과로 관계를 바꾸는 토큰 기반 하이퍼그래프 신경망을 연구합니다.

**공개 논문** · [과학 문헌에서 어떤 반박 후보를 먼저 읽을 것인가?](_research/completion_evidence_learning_v1/hswm-scifact-paper.md)

초공동의 용사 · 라경준 · 메타휴모토닉 공동 연구. SciFact에서 검토할 반박 후보를 46건에서 37건으로 줄였을 때, 옳은 반박 28건 중 27건이 남았습니다. [그림과 공유 문안](_research/completion_evidence_learning_v1/hswm-scifact-announcement.md)

개발 시작: [연구 작업환경](docs/operations/HSWM_RESEARCH_WORKFLOW.md) — 관련 자료 확인,
변경, 필요한 검사, Git 기록. 표준 그래프 도구를 사용하며 개발 episode·feedback은 선택 사항입니다.

**기본 개념:** LLM을 기본 계산 단위로 삼고, 하이퍼그래프 Semantic Weight로 작동하여
전체가 하나의 거대한 AI를 이루는 하이퍼그래프 신경망입니다.
[사용자 정체성 정의와 KG](docs/canon/USER_PRIMARY_HSWM_HYPERGRAPH_NEURAL_AI_2026-09-14.md)에 기록합니다.

**HSWM 자체를 월드모델로 보는 사용자 관점**에서 헌법·Wolfram 기전·현재 근거·확장 질문을
[연속적 발전 그래프](docs/research/HSWM_WORLD_MODEL_CONTINUITY_AND_WOLFRAM_2026-10-26.md)로 연결했습니다.
`hswm-workspace show world-model`에서 여섯 능력과 원문을 조회합니다.

**완전한 이데아의 HSWM은 metahumotonic이라는 사용자 정의**를
[원문과 정체성 기록](docs/canon/USER_PRIMARY_HSWM_METAHUMOTONIC_IDEA_2026-10-04.md)에 보존합니다.
[동굴 비유·표현 수렴·인과적 학습 연구](docs/research/HSWM_CAVE_METAHUMOTONIC_RESEARCH_2026-10-04.md)는
관련 문헌, 한계와 기존 실행 계약을 연결하며 `hswm-workspace show metahumotonic`에서 조회합니다.
철학적 명명과 현재 구현의 완성·성능 판정을 구분합니다.

**거대한 Semantic Weight 하이퍼그래프가 AI 상태 자체이고, LLM은 작은 국소 입력을 받아
내부 신경 연산자로 작동한다**는 목표를 유지합니다.
[상태·연산자 정의와 비교 원칙](docs/canon/USER_PRIMARY_HSWM_STATE_LOCAL_OPERATOR_HYPERON_2026-09-14.md)에
원문을 보존하며, **OpenCog Hyperon을 필수 핵심 비교 대상**으로 둡니다.

**생태계 — CHU · HSWM · USL:** HSWM은 [CHU](https://github.com/gj3447/CHU)(월드모델과 HSWM을 포함하는
계산가능 하이퍼우주이자 하이퍼그래프 OS) 안의 **LLM 전용** AI입니다
([범위 정전](docs/canon/USER_PRIMARY_CHU_HSWM_SOFTWARE_SCOPE_2026-09-27.md)).
[USL](https://github.com/gj3447/USL)은 세 저장소의 자원을 역할 있는 n항 링크로 결속합니다 —
[USL CHU 연결](https://github.com/gj3447/USL/blob/master/docs/CHU_CONNECTION.md) ·
[CHU ECOSYSTEM](https://github.com/gj3447/CHU/blob/main/ECOSYSTEM.md) ·
[CHU AI native 3대원칙](https://github.com/gj3447/CHU/blob/main/canon/AI_NATIVE_THREE_PRINCIPLES.md).

**CHU 운영체제의 동작 방식이 HSWM으로 이루어진다면, 그 작동하는 체계 자체를 AI로 본다**는
[사용자 관점](docs/canon/USER_PRIMARY_CHU_HSWM_OS_AI_2026-10-07.md)을 원문·조건·AI 해석으로
구분해 기록합니다. `hswm-workspace show chu-os-ai`에서 HSPINE·KG 연결과 근거를 조회합니다.

후속 [구조·존재 구분과 선의 공리](docs/canon/USER_PRIMARY_CHU_BEING_HSWM_STRUCTURE_2026-10-07.md)는
**HSWM은 지능의 구조, CHU는 그 구조를 실현하는 지능적 존재**라는 사용자 관점과
선의 공리 원문 12개·AI 대응·열린 의미 조건을 연결합니다. `hswm-workspace show chu-being`으로 조회합니다.

[HSWM 최적화 6원칙](docs/canon/USER_PRIMARY_HSWM_OPTIMIZATION_RULES_2026-10-07.md)은
작업별 규칙 활성화·CLI 결속·노드 분할·선택적 연결·의미 기여를 실제 지침 그래프에 적용합니다.
7군단장의 다섯 역할과 대응시키며, 이번 적용에서는 인터넷 검색·적대적 검증을 제외합니다.
`hswm-workspace show optimization-rules`에서 규칙·사용법·출처를 조회합니다.

[Jev 문맥 선택 구현](docs/operations/HSWM_JEV_CONTEXT_SELECTION_2026-10-09.md)은 후보 관계 묶음과 필수 규칙을
정확한 역할·예외 원문으로 조립하고 CLI·실행 기록·표준 그래프로 연결합니다.
`hswm-workspace show jev-context`에서 계약과 scripted fixture를 조회합니다. 실제 모델 효능은 미측정입니다.

[여섯 핵심 요소와 선택→W 학습 연결](docs/operations/HSWM_CORE_SELECTION_LEARNING_BRIDGE_2026-10-10.md)은
문맥 선택(E2)과 결과 학습(E4)을 실행 기록·독립 평가·수정·다음 선택으로 잇는 설계입니다.
`hswm-workspace show core-learning`에서 기존 부품과 미구현 연결을 구분해 조회합니다.

[KG·작업환경](docs/operations/HSWM_KG_WORKSPACE_2026-09-22.md) · [Semantic Weight·이론 기반](docs/research/HSWM_SEMANTIC_WEIGHT_THEORETICAL_FOUNDATIONS_2026-09-14.md) · [심층 연구·실현 경로](docs/research/HSWM_DEEP_RESEARCH_AND_REALIZATION_2026-09-22.md) · [Jev 통합 연구 작업 계획](docs/operations/HSWM_JEV_RESEARCH_WORK_PLAN_2026-09-22.md) · [Jev 연구·그래프 엔지니어링](docs/research/HSWM_JEV_GRAPH_ENGINEERING_2026-09-22.md) · [지식 지도·개발 현황](docs/operations/HSWM_KNOWLEDGE_MAP_2026-09-13.md) · [연구 도구·표준 조사](docs/research/HSWM_SCIENTIFIC_RESEARCH_TOOLING_2026-09-13.md) · [그래프 구조](#graph-model) · [빠른 실행](#quick-start) · [개발 실사용](#development) · [근거와 판정](#evidence) · [전체 문서](INDEX.md)

> **2026-09-07 · 실사용 가능한 로컬 적응 프로토타입**<br>
> 실행 → 결과 기록 → 문맥 가중치·조건부 관계 갱신 → 다음 선택이 연결되어 있습니다.
> HSWM 전체의 실현과 새로운 과제에서의 성능 우위는 아직 **UNJUDGED**입니다.

## 하나의 HSWM, 현재의 구현

HSWM의 목표는 LLM이 수행하는 국소 전이들이 하나의 지속되는 하이퍼그래프를 이루는 것입니다.
이 그래프는 실행을 조정하는 **living harness**, 경험을 보존하는 **world model**,
결과에 따라 변하는 **continuous learner**의 역할을 함께 합니다.
하나의 HSWM이 다시 상위 HSWM의 cell로 참여하는 프랙탈 합성까지가 장기 목표입니다.

현재 활성 `hswm-live`·`hswm-dev`는 [TypeScript + Effect 실행기](docs/operations/HSWM_NATIVE_EFFECT_ADAPTIVE_RUNTIME_2026-09-08.md)를 사용합니다.
명시적으로 허용한 command·typed LLM cell을 호출하고, 관계별 문맥 계수와 읽는 정보,
조건부 관계를 지속 상태로 갱신합니다. Python 연구 실행·패키지 호환 경로의 전환은 진행 중이며,
과거 결과와 비교 구현도 보존합니다. [전체 범위 감사](docs/operations/HSWM_OVERALL_SCOPE_AUDIT_2026-09-13.md)에
S2S·F1·F3의 미연결 실행 경로와 연구 완료 조건을 구분해 기록했습니다.

| 영역 | 현재 가능한 일 | 아직 남은 일 |
| --- | --- | --- |
| 실행 | 허용된 cell 선택, 순서 있는 호출, router의 재귀 합성 | 통합된 깊은 LLM macro-training |
| 학습 | 관측 결과로 관계별 logistic 문맥 계수·평균 비용 갱신 | 인과적 credit 식별, 일반화·장기 유지 검증 |
| 관계 변화 | 유한 조건식 합성, guard·read-set의 국소 분화 | 자유로운 구조 재조직과 무제한 지속 학습 |
| 지속 상태 | SQLite revision, CAS 갱신, replay, 관계 복원 | 분산 상태·전역 admission·상위 인지 합성 검증 |
| 개발 적용 | 메이플리니지·버엑시·수풀림 검사 실행과 피드백 기록. 버엑시 독립 레포는 AGENTS·Skill로 에이전트가 CLI를 쓰도록 연결 | 메이플리니지·수풀림 에이전트 지침, MCP 자동 연결, 사용자 피드백 축적 |

목표 정체성과 현재 증거는 [현재 통합 헌법](docs/canon/HSWM_CONSTITUTION.md),
[프랙탈 합성 계약](docs/research/HSWM_FRACTAL_SCIENTIFIC_CONNECTIONS_2026-08-28.md),
[적응 연구 전략](docs/canon/HSWM_ADAPTIVE_RESEARCH_STRATEGY_2026-08-30.md)에 각각 연결합니다.

[발표의 국소 활성화와 다단계 실행 검사](docs/operations/HSWM_MULTIHOP_ACTIVATION_2026-10-24.md)는
11·17·34·36쪽 원문을 헌법·구현·반례에 연결합니다. 새 native 다단계 API는 방문 지점별
선택·실행·외부 평가·W 저장·다음 이동을 연결하며, 실제 모델 42회와 별도 프로세스 재사용을
검사했습니다. 작성된 진단 사례의 결과이며 자연 과제 전반의 효능이나 저장소 전체 국소성은 아닙니다.

[후속 workspace 국소 실행](docs/operations/HSWM_WORKSPACE_ACTIVATION_2026-10-24.md)은
49개 출처의 절 색인·선택 원문을 native 상태에 결속하고, 신경 gate의 결과 학습과
동일 head의 snapshot 재사용을 구현합니다. 실제 연결 검사와 파일 읽기 비용, 남은 효능
조건을 구분해 기록합니다.

Semantic Weight는 **역할·문맥에 따라 관계가 다음 전이를 어떻게 바꾸는지에 관한 학습 가능한 성향**입니다.
이를 [Lean4 정의와 하이퍼그래프 표현 정리](docs/research/HSWM_SEMANTIC_WEIGHT_DEFINITION_AND_HYPERGRAPH_2026-09-14.md)로
구체화했습니다. 다자 관계를 단순한 쌍별 연결로 투영할 때의 손실과,
역할을 보존하는 이항 incidence 표현의 가능성을 구분합니다.
[문헌 기반 성능 증명](docs/research/HSWM_LITERATURE_TO_PERFORMANCE_PROOF_2026-09-14.md)은
국소 집계의 조건부 이득과 outcome 학습을 같은 그래프 갱신에 연결합니다.
Lean 참조 모형의 기대 정확도 향상이며 실제 LLM의 측정 결과는 아닙니다.
[후속 증명](docs/research/HSWM_SEMANTIC_FRONTIER_PROOFS_2026-09-14.md)은 문법에서 새 관계를 생성하고,
상관된 오류·일부 틀린 피드백·명시한 비용·재귀 실행과 학습을 제한된 모형에서 연결합니다.
현재 정본에서는 schema-approved transition-disposition candidate로 다루며, 이를 읽는 score와
실제로 식별한 causal effect·그 근거를 구분합니다. [현재 이론 기반](docs/research/HSWM_SEMANTIC_WEIGHT_THEORETICAL_FOUNDATIONS_2026-09-14.md)은
정의·가정·분석적 증명·반례를 기존 CR/FCL 의무와 연결합니다. 특히 요약된 상위 상태가
현재 실행뿐 아니라 **다음 학습 갱신도 보존하는 조건**을 다룹니다. 전체 HSWM의 실현은 아직 미증명입니다.

[구성적 증명](docs/research/HSWM_SEMANTIC_WEIGHT_CONSTRUCTIVE_PROOF_2026-09-14.md)은 그 조건을
유한 관계 학습기와 Lean의 실행·학습 보존 정리에 연결합니다. 완전한 HSWM이나 실제 LLM의 효능 증명이
아니며, 필요한 관측이 없을 때의 식별 불가능성도 함께 기록합니다.

[LLM 의미 엔진 연구](docs/research/HSWM_LLM_SEMANTIC_ENGINE_RESEARCH_2026-09-14.md)는
LLM의 사전학습 의미를 활용해 관계를 실행하고 경험으로 수정하는 이론 경로를 다룹니다.
VML·VPP·Pinductor와 조건부 학습 정리를 연결하며, 자연어 의미 전체를 수작업으로 정의하는
대신 관측·실행·교정의 계약을 정합니다. 문헌 근거와 미완료 CR/FCL 의무를 구분한 연구 제안입니다.

[LLM 의미 그래프 구현](docs/research/HSWM_LLM_SEMANTIC_GRAPH_IMPLEMENTATION_2026-09-14.md)은
역할별 내용을 LLM에 전달하고, 예측 뒤 관측 결과로 같은 canonical 관계의 의미를 수정하여
다음 실행에서 재사용하는 TypeScript/Effect 경로와 Lean4의 구조 증명을 연결합니다.
현재 기본 CLI의 scalar routing을 대체한 상태는 아니며, 실제 모델 효능은 아직 측정하지 않았습니다.

<a id="graph-model"></a>

## 그래프가 실행을 바꾸는 방식

관계는 **source·복수 member·읽을 문맥·적용 조건·학습 상태**를 함께 갖는 실행 단위입니다.
같은 cell도 다른 관계와 역할로 참여할 수 있고, member가 다시 router일 수도 있습니다.

```mermaid
flowchart LR
  T["과제 · 문맥"] --> R["관계 vₙ<br/>guard · read-set · 계수"]
  R -->|"읽을 정보"| I["문맥 field"]
  R -->|"선택 · 역할 결속"| X["trajectory<br/>실행 전 기록"]
  X --> C["typed cell 호출<br/>command / LLM / router"]
  I --> C
  C -->|"검사 결과 / 명시적 피드백"| O["outcome"]
  O --> L["문맥 계수 갱신<br/>조건부 관계 합성"]
  L -->|"원자적 revision 저장"| N["관계 vₙ₊₁"]
  N -->|"다음 과제"| R

  classDef state fill:#16324f,color:#fff,stroke:#16324f
  classDef learning fill:#d9f3ea,color:#153f34,stroke:#448773
  class R,N state
  class O,L learning
```

이 그림은 현재 로컬 적응 실행기의 흐름입니다. 울프람의 **국소 하이퍼그래프 갱신과 사건 의존성**을
공학적 관점으로 가져왔으며, 학습 규칙과 과제 성공의 정의는 별도의 HSWM 가설입니다.
[설계·구현 설명](docs/research/HSWM_ADAPTIVE_HYPERGRAPH_RUNTIME_2026-09-07.md)에 출처와 범위를 기록합니다.

| 그래프의 책임 | 실제 표현·동작 | 구현 |
| --- | --- | --- |
| cell·역할·관계 | `cell`, `relation`, source/member/input 참조, typed port 합성 | [adaptive-runtime.ts](src/hswm/effect-runtime/src/adaptive-runtime.ts) |
| 문맥·조건 | 선언한 field의 유한 domain, guard AST의 검증·평가 | [adaptive-domain.ts](src/hswm/effect-runtime/src/adaptive-domain.ts) |
| 관계의 학습 상태 | 순수 함수의 문맥 feature·pair interaction, logistic 계수, 관측 비용 | [adaptive-domain.ts](src/hswm/effect-runtime/src/adaptive-domain.ts) |
| 사건·변경 계보 | immutable atom revision, digest, consumed/produced 기록, CAS | [adaptive-store.ts](src/hswm/effect-runtime/src/adaptive-store.ts) |
| 외부 실행 | Effect 서비스의 literal argv 또는 HTTP LLM 호출, 제한된 출력·시간 | [adaptive-executor.ts](src/hswm/effect-runtime/src/adaptive-executor.ts) |
| `owner_{σ,t}` | schema가 정한 atom별 책임 주소 하나; 다른 역할은 typed reference로 표현 | [single-owner 기준](docs/canon/USER_PRIMARY_HSWM_SCHEMA_RELATIVE_SINGLE_OWNER_2026-08-26.md) |

The canonical state is **not partitioned a priori into `H/W/A/F/Π`**;
each admitted atom has exactly one **schema-relative responsibility owner**.
위 표는 로컬 prototype schema의 atom과 revision을 설명하며, canonical admission을 뜻하지 않습니다.

<a id="what-counts-as-learning"></a>

## 결과가 학습으로 들어오는 지점

`hswm-live`는 선언한 검사 결과 또는 명시적 피드백으로 모델을 갱신합니다.
LLM의 정상 응답 자체에는 보상을 주지 않습니다. 서로 다른 문맥의 혼합 결과가 충분하면
조건부 관계를 만들고, 이후 실행에서 읽을 정보와 선택에 사용할 수 있습니다.

`hswm-dev`의 프로젝트 profile은 **검사 결과와 개발 유용성 피드백**을 함께 기록합니다.
검사 직후에는 피드백 대기 상태로 두고, 사용자가 제공한 판단을 선택된 관계의 계수에 반영합니다.
현재 문맥 계수는 국소 선택 모델이며, 목표인 역할별 set-to-set 의미 연산자 전체를 구현한 것은 아닙니다.

같은 episode의 반복 호출은 저장된 결과를 돌려주며 재실행·중복 학습하지 않습니다.
`--frozen`은 실행 기록을 남기면서 학습을 멈추고, `restore`는 지정한 관계의 과거 내용을 새 revision으로
복원합니다. timeout·중단으로 결과가 불명확하면 자동 재시도하지 않습니다.

<a id="quick-start"></a>

## 빠른 실행

Node.js **24.13.0**, npm **11.6.2** 기준입니다. 활성 `hswm-live`·`hswm-dev`는
TypeScript/Effect로 실행되며 Python 인터프리터를 필요로 하지 않습니다.
Python 연구·비교 구현과 과거 증거는 보존합니다. 프로젝트가 선택한 외부 검사 명령 자체가
Python이면 그 검사에는 Python·`uv`가 필요합니다.

```bash
git clone https://github.com/gj3447/HSWM.git
cd HSWM
npm --prefix src/hswm/effect-runtime ci --ignore-scripts
npm --prefix src/hswm/effect-runtime run build
export PATH="$PWD/src/hswm/effect-runtime/bin:$PATH"
hswm-workspace show identity
hswm-workspace query identity basic-identity
hswm-workspace validate identity
```

이 예제는 기존 정체성 자료를 조회하고 그래프 구조를 검증합니다.
변경 검사는 [작업별 안내](docs/operations/HSWM_RESEARCH_WORKFLOW.md)를 따라 직접 실행합니다.
적응형 검사 선택을 써보려면 `hswm-dev hswm plan/run/status/feedback`을 선택적으로 사용합니다.
그 로컬 상태와 출력은 Git에서 제외합니다. 서버나 별도 그래프 DB 설치는 기본 실행에 필요하지 않습니다.
LLM manifest, 기존 Python 이력 호환 범위와 함수형 경계는
[네이티브 런타임 안내](docs/operations/HSWM_NATIVE_EFFECT_ADAPTIVE_RUNTIME_2026-09-08.md)를 참조합니다.

| CLI | 용도 |
| --- | --- |
| `hswm-workspace` | 연구 자료·출처 탐색, SPARQL 조회와 SHACL 구조 검사 |
| `hswm-task` | 조건 해석·후보 생성·관측 제안 preview |
| `hswm-live` | manifest 기반 실행, 학습, 상태 조회, 피드백, 관계 복원 |
| `hswm-dev` | 메이플리니지·버엑시·수풀림 개발 profile과 피드백 이력 |
| `hswm-usl` | USL의 역할 있는 참조·관측을 HSWM 조건 preview로 연결 |

USL 연결의 구현 범위와 부족한 점은
[어댑터·적대적 검토](docs/research/HSWM_USL_ADAPTER_ADVERSARIAL_REVIEW_2026-09-08.md)에 정리했습니다.

<a id="development"></a>

## HSWM 자체 · 게임 · 수풀림 · Reluvator에서 사용하기

HSWM 자체 개발의 기본 경로는 직접 npm/uv 검사와 Git 기록입니다. 적응형 개발 도구를
사용할 때는 변경 분야별 검사와 명시적 피드백을 지속 상태에 기록할 수 있습니다.
[자체 개발 도구 안내](docs/operations/HSWM_SELF_DEVELOPMENT_2026-09-08.md)는
`runtime`, `usl`, `ontology`, `docs` focus와 사용자·에이전트 피드백 구분을 설명합니다.

```bash
# HSWM 루트; 적응형 개발 기록을 사용할 때 선택적으로 실행
src/hswm/effect-runtime/bin/hswm-dev hswm run --focus ontology --task 'KG 변경사항 확인'
```

활발히 개발 중인 두 게임을 GAME 쪽 우선 대상으로 둡니다.
각 GAME checkout 루트에서 실행하며, 프로젝트별 상태와 피드백은 별도로 보존합니다.

```bash
# GAME 루트
../HSWM/src/hswm/effect-runtime/bin/hswm-dev maplelineage run \
  --focus combat --task '메이플리니지 전투 변경사항 확인'

# 버엑시 독립 레포 루트 (~/CD/virtual-excel-simulator)
../HSWM/src/hswm/effect-runtime/bin/hswm-dev 버엑시 run \
  --focus career --task '버엑시 Studio/장면 변경사항 확인'

# SUPULLIM 루트
../HSWM/src/hswm/effect-runtime/bin/hswm-dev supullim run \
  --focus soop --task '수풀림 SOOP 연동 변경사항 확인'
```

| 실사용 대상 | 첫 로컬 실행에서 확인한 것 | 다음 입력 |
| --- | --- | --- |
| [HSWM 자체](docs/operations/HSWM_SELF_DEVELOPMENT_2026-09-08.md) | 네 focus 실행·저장, 에이전트 피드백 뒤 관계 revision·다음 plan 점수 변화 확인 | 지속 개발 피드백·별도 효능 비교 |
| 메이플리니지 | 전투 규칙 검사 **19개 통과** | 전투·encounter 개발 피드백 |
| 버엑시 / `the-excel-tycoon` | 방송 세션 검사 **40개 통과**; 2026-09-08 독립 레포에서 profile v2로 `career`·`graph`·`check` focus 추가 | 세션·커리어·그래프·수풀림 bridge 개발 피드백 |
| 수풀림 / `SUPULLIM` | SOOP 연동 검사 **23개 통과** | SOOP·공유 조사 자료 개발 피드백 |
| [Reluvator 3D 추론 풀스택](docs/operations/HSWM_RELUVATOR_DOGFOOD_2026-09-08.md) | delltower의 17개 구성원 확인. 중앙 계약·스택 연결 검사 CLI 연결 | 계약 변경·스택 연결 검사에 대한 개발 피드백 |

게임·수풀림의 테스트 수는 2026-09-07의 구현 검사 결과입니다. Reluvator는 2026-09-08에 연결했습니다.
게임 재미, 3D 추론 정확도나 HSWM의 성능 우위 측정은 아닙니다.
작업 ID, `status`, `feedback` 명령, worktree 지정과 기존 `game` 이름의 호환 범위는
[실사용 안내](docs/operations/HSWM_GAME_SUPULLIM_DOGFOOD_2026-09-07.md)에 있습니다.

**도구 연결 상태도 실제 범위로 표시합니다.**

| 표면 | 현재 연결 상태 |
| --- | --- |
| CLI | 게임·수풀림의 로컬 검사와 Reluvator의 원격 계약 검사에서 실행·저장 확인 |
| MCP | HSWM의 온톨로지·Phoenix 조회용 설정이 있음. 개발 실행·피드백 CLI의 MCP 연결은 미완료 |
| Skills | HSWM 연구 판독용 Skill이 있음. 버엑시 독립 레포에 `hswm-dev` Skill 배치(2026-09-08); 메이플리니지·수풀림은 미배치 |
| 에이전트 지침 | 버엑시 독립 레포 `AGENTS.md`에 `hswm-dev` 사용·피드백 지침 있음(2026-09-08). 다른 대상 레포는 아직 없음 |

현재 데이터 수집 범위는 **HSWM CLI로 실행한 작업과 명시적으로 제공한 피드백**입니다.
피드백 `source`는 사용자 판정과 `agent(<도구>):`로 표시한 에이전트 판정을 구분합니다.

<a id="evidence"></a>

## 근거를 따라가는 그래프

목표, 이론, 구현, 실행 결과를 서로 다른 역할의 기록으로 연결합니다.
표의 링크는 설명에서 실제 계약·코드·결과로 내려가는 탐색 경로입니다.
최근 구현·실사용 보고·README 개편의 출처와 남은 작업은
[개발 작업 KG](docs/operations/HSWM_ADAPTIVE_DEVELOPMENT_WORK_KG_2026-09-08.md)에서 함께 조회합니다.
USL 후속 검토·Reluvator 연결·HSWM 자체 개발은
[오늘 작업 온톨로지](docs/operations/HSWM_DEVELOPMENT_DAY_KG_2026-09-08.md)에 별도 스냅샷으로 기록합니다.
사용자 원문, 과거 결함의 수정 상태, 실제 실행 보고와 미완료 항목을 출처로 연결합니다.

```mermaid
flowchart LR
  U["목표 · 철학"] -->|"계약으로 구체화"| C["설계 계약"]
  P["논문 · 이론"] -->|"가설 제안"| C
  C -->|"구현"| I["코드"]
  I -->|"실행·관측"| E["기록 · 근거"]
  E -->|"범위 내 판정"| J["현재 상태"]
  E -.->|"수정할 기전"| C
```

| 따라갈 관계 | 읽을 출처 |
| --- | --- |
| 목표 → 정체성·철학 | [현재 통합 헌법](docs/canon/HSWM_CONSTITUTION.md), [THE_WORLD_REMEMBERS.md](docs/canon/THE_WORLD_REMEMBERS.md) |
| 합성 목표 → FCL-1..8 | [프랙탈 연결](docs/research/HSWM_FRACTAL_SCIENTIFIC_CONNECTIONS_2026-08-28.md), [기계 온톨로지](ontology/identity/human_universal_body/HSWM_FRACTAL_SCIENTIFIC_CONNECTIONS_ONTOLOGY.v1.json) |
| Semantic Weight → 정의·명제·반례·기존 증명 의무 | [현재 이론 기반](docs/research/HSWM_SEMANTIC_WEIGHT_THEORETICAL_FOUNDATIONS_2026-09-14.md), [이론 KG](ontology/identity/hswm_core/HSWM_SEMANTIC_WEIGHT_THEORY_ONTOLOGY.v1.json), [기법 채택 조건 질의](ontology/queries/hswm_semantic_weight_theory_2026-09-14/README.md) |
| 설계 → 조건·관계 계약 | [조건부 능력 계약](docs/research/HSWM_CONDITIONAL_CAPABILITY_CONTRACT_2026-09-07.md), [현재 적응 런타임](docs/research/HSWM_ADAPTIVE_HYPERGRAPH_RUNTIME_2026-09-07.md) |
| 문헌 → 채택 후보·반증 조건 | [학습 이론 KG](docs/research/HSWM_FRONTIER_LEARNING_THEORY_KG_2026-09-07.md), [고정된 문헌 번들](ontology/identity/hswm_core/HSWM_FRONTIER_LEARNING_THEORY_ONTOLOGY.v1.json), [적대적 검토](docs/research/HSWM_ADVERSARIAL_REVIEW_AND_THEORY_ADOPTION_2026-09-07.md) |
| 그래프 설계 → 출처·투영 계약 | [graph·loop engineering](docs/research/HSWM_GRAPH_AND_LOOP_ENGINEERING_SYNTHESIS_2026-09-01.md), [2026-09-02 게시 스냅샷 v6](ontology/identity/hswm_core/HSWM_GRAPH_AND_LOOP_ENGINEERING_ONTOLOGY.v6.json) |
| 실험 → 측정·판정 | [직접 결과 로그](F1_R8_RESULTS_LOG.md), [opaque v5 결과](results/HSWM_G1_OPAQUE_IDENTIFIABILITY_V5_RESULTS_2026-09-06.md), [기존 효능 기록](EFFICACY.md) |
| 실패 → 후속 기전 | [적응 연구 전략](docs/canon/HSWM_ADAPTIVE_RESEARCH_STRATEGY_2026-08-30.md), [causal-composition 연구 순서](_research/causal_composition/README.md) |

문헌 KG와 게시 온톨로지는 출처가 고정된 **참고·탐색 투영**입니다.
현재 실행 상태는 로컬 runtime DB에 있으며, 기존 게시 스냅샷이 최신 코드의 모든 변경을 포함하지는 않습니다.

**현재 판정:** 제한된 opaque 과제에서는 ACTIVE·RESTORE 각각 96/96, 반대 상태 0/96이라는
관측이 있습니다. 이는 해당 과제의 상태 매개에 관한 근거입니다. 새 과제의 성능 개선을 뜻하지 않으며,
**G0 미통과 · G1 미평가 · D-4 미완료** 상태를 유지합니다. P1의 기존 RED도 그대로 보존합니다.
수치의 과제·대조군·시점은 위 직접 결과와 효능 기록을 기준으로 읽습니다.

## 저장소 안내와 작업 방식

| 경로 | 역할 |
| --- | --- |
| [src/hswm/](src/hswm/) | 실행기·저장·학습·어댑터 구현 |
| [docs/canon/](docs/canon/) | USER_PRIMARY 원문과 명시적 철학·정체성 기준 |
| [docs/research/](docs/research/) · [docs/operations/](docs/operations/) | 연구 계약·해석과 실행 방법 |
| [ontology/](ontology/) | 개념·관계·출처를 탐색하는 기계 투영 |
| [_research/](_research/) · [tests/](tests/) | 실행 profile, 연구 프로그램, 구현 검사 |
| [results/](results/) · [evidence/](evidence/) · [receipts/](receipts/) | 측정과 검증 기록 |

HSWM 핵심 연구는 **의미 정의 → 명시적 가정 → 구성과 반례 → 증명 의무 → 필요한 관측 → 구현 선택**으로 진행합니다.
구현 작업은 그 연구 조건에 연결해 필요한 검사·실사용·결과 피드백으로 수정합니다.
실패한 기전은 그 근거를 남기고 교체하며, 중요한 연구 결과에만 별도의 content-addressed receipt를 둡니다.
전체 문서와 과거 경로는 [INDEX.md](INDEX.md),
이전 README의 상세 수식·연구 설명은 [3ac0026 시점의 원문](https://github.com/gj3447/HSWM/blob/3ac002655b5c93ed0a7e768d9cac79e216f2a154/README.md)에서 볼 수 있습니다.

[기여 안내](CONTRIBUTING.md) · [기여자 계약](CLA.md) · [라이선스 안내](LICENSING.md)

## License

**MetaHumotonic License 1.2** — [LICENSE](LICENSE); [scope, prior grants and third-party notices](LICENSE-NOTICE.md).

지정한 하드웨어의 접근권한과 전체 관리 권한을 합의한 명세서에 따라 공유하고, **CHU의 일부가 된다**는 참여 원칙을 적용합니다. 실제 접근에는 별도 승인이 필요합니다.

Source-available; not OSI-approved. Existing grants and separately licensed material remain valid.

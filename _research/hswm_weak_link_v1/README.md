# HSWM의 약한 고리 — LLM 출력이 학습 가능한 예측이 되기까지

2026-12-03. 지금까지의 측정을 하나의 질문으로 묶었다. **LLM 출력이 정확하고 학습 가능한 HSWM 예측이 되는 과정의 어디서 무엇이 실패하는가?**
아래 여섯 가지를 표준 그래프로 연결한다.

- 단계: 흐름 안의 위치
- 약점: 그 단계에서 실패하는 것
- 측정: 약점을 보여주는 근거
- 원인: 지지된 것과 가설을 구분한다
- 처방: 해결 방법
- 채택 기준: 처방이 효과가 있다고 인정할 조건

저장·검증 쪽(append-only 저널, 해시 결속, SHACL, Lean)은 측정에서 일관되게 동작했으므로 여기 넣지 않았다.
이 문서와 그래프는 HSWM 런타임을 바꾸지 않는다. 모든 처방은 `NOT_APPLIED`다.

## 흐름과 약점

```
ST1 규칙 제안 ──▶ ST2 의미 변경 판정 ──▶ ST3 gate 평가 ◀── ST4 규칙 실행 ──▶ ST5 불확실성 기록
   [W4 HIGH]        [W2 MEDIUM]                               [W1 HIGH]         [W3 MEDIUM]
ST6 근거 그래프 질의 (도구) [W5 LOW]
```

| 약점 | 단계 | 측정 | 원인 | 처방 |
| --- | --- | --- | --- | --- |
| W1 LLM이 저장된 규칙을 실행하지 못한다 | ST4 | 정답 규칙에서 LLM 17/32 대 코드 32/32. 세 상태의 예측이 64/64 같음. 형식별 16/16 대 3/8 | C1 매번 재해석(지지), C2 표현 형식(가설) | R1 결정적 실행기, R6 구조화 형식 |
| W2 의미 변경을 문자열로 판정한다 | ST2 | 후보 1/8이 같은 불 함수, gate 호출 12/36의 결과가 이미 정해짐 | C3 `semanticText !==`(지지) | R2 정규형 판정, R3 결과가 정해진 비교 생략 |
| W3 불확실성이 오답 위험을 나타내지 못한다 | ST5 | AUROC 0.579 대 토큰 확률 0.710. 56/119가 근거 문장 | C4 자유 문장(지지) | R4 라벨 토큰 확률 |
| W4 과제가 바뀌면 새 규칙을 찾지 못한다 | ST1 | D15 후보 17–19/32. 열거 탐색은 4/4 과제에서 학습 구간만으로 정답을 유일하게 찾음 | C5 국소 수정(가설) | R5 열거 탐색 후보 생성기 |
| W5 근거 그래프 질의가 ORDER BY를 무시한다 | ST6 | `native-kg-standards.ts` 90행이 모든 결과 행을 다시 정렬 | C6 결정성 정렬(지지) | R7 ORDER BY 보존 |

### 새 측정: 열거 탐색으로 규칙 복원 (EV8)

[rule_search.py](rule_search.py)는 여섯 입력 위에서 리터럴 3개 이하로 만들 수 있는 규칙을 모두 열거한다.
`L`, `L op L`, `L op (L op L)` 형태이고, 서로 다른 불 함수 1,412개다. 이 중 **학습 구간과만** 맞는 후보를 남긴다.
결과는 [rule-search.result.v1.json](rule-search.result.v1.json)이다.

| 과제 | 학습 구간 | 남은 함수 | 정답 포함 | gate 최고점 후보 | audit |
| --- | --- | --- | --- | --- | --- |
| controller-C15 | 24 | 1 | 예 | 정답 하나 | 32/32 |
| controller-D15 | 24 | 1 | 예 | 정답 하나 | 32/32 |
| controller-E18 | 32 | 1 | 예 | 정답 하나 | 16/16 |
| controller-F18 | 32 | 1 | 예 | 정답 하나 | 16/16 |

LLM 학습기가 D15에서 내지 못한 `pressed AND (power OR blueLamp)`가 같은 학습 구간 24문항만으로 유일하게 결정된다.

**한계.** 과제가 리터럴 3개 규칙으로 작성되었으므로 가설 공간과 과제 생성기가 일치한다. 그래서 이 결과가 보여주는 것은 다음 두 가지뿐이다.
- 학습 구간의 정보는 충분했다.
- 작은 결정적 탐색이 그 정보를 쓸 수 있다.

가설 공간 밖의 과제나 자연 과제에서 같은 결과가 나온다는 주장은 아니다. 그래서 채택 기준 A5는 가설 공간 밖의 과제를 반드시 포함한다.

## 처방 순서와 채택 기준

| 순서 | 처방 | 소유 저장소 | 의존 | 채택 기준 | 실행 조건 |
| --- | --- | --- | --- | --- | --- |
| 1 | R1 결정적 실행기 | HSWM | — | 새 seed 둘로 지속학습 재실행, GATED가 CONTROL보다 두 seed 모두 2/64 이상 높음 | 모델 호출 owner 승인 |
| 2 | R2 정규형 판정 | HSWM_LIKENESS | — | 기록 재생에서 seed 17 round 2만 `NO_SEMANTIC_CHANGE`, 나머지 7개 결정 불변 | 없음 (재생 준비됨) |
| 3 | R3 결과가 정해진 비교 생략 | HSWM_LIKENESS | R1, R2 | 생략된 호출이 예측 차이 0인 비교 12/36과 정확히 일치 | 없음 (재생 준비됨) |
| 4 | R4 토큰 확률 불확실성 | HSWM | — | 네이티브 경로, 노출되지 않은 새 문항에서 AUROC 차이 구간이 0 초과 | 모델 호출 owner 승인 |
| 5 | R5 열거 탐색 후보 | HSWM_LIKENESS | R1 | 가설 공간 밖 과제 포함. 틀린 후보를 내지 않고, 없으면 없다고 보고 | 없음 |
| 6 | R6 구조화 형식 | HSWM | — | 같은 과제에서 형식만 바꿔 두 seed 모두 2/64 이상 | 모델 호출 owner 승인 |
| 7 | R7 ORDER BY 보존 | HSWM | — | ORDER BY 순서 테스트 추가, 기존 KG·workspace 테스트 모두 통과 | 없음 |

- HSWM_LIKENESS 쪽 지속학습 하네스는 다른 작업의 미커밋 파일이다. R2, R3, R5를 실제로 적용하려면 그 소유자의 확인이 먼저 필요하다.
- 모델 호출이 필요한 채택 실험(A1, A4, A6)은 HSWM 규칙에 따라 목적·호출 한도·만료·철회 방법이 명시된 승인이 있어야 실행한다.

## 진행 결과 (같은 날, 처방 순서대로)

| 처방 | 구현 상태 | 채택 기준 | 결과 | 막힌 이유 |
| --- | --- | --- | --- | --- |
| R1 결정적 실행기 | 라이브러리 추가: `src/hswm/effect-runtime/src/boolean-rule-domain.ts` | A1 | 미실행 | 연결 대상 `canonical-atom-v2-llm-semantic-runtime.ts`가 다른 세션의 미커밋 수정 중이고, A1은 모델 호출 승인이 필요하다 |
| R2 정규형 판정 | 같은 모듈의 `semanticChange()` | A2 | **통과** | 하네스 `run*.mjs`가 다른 세션의 미추적 파일이라 교체는 소유자 확인 뒤 한다 |
| R3 결과가 정해진 비교 생략 | 같은 모듈 | A3 | **통과** | R2와 같고, R1 연결이 먼저 필요하다 |
| R4 토큰 확률 불확실성 | 시작 안 함 | A4 | 미실행 | 같은 런타임 파일이 수정 중이고 모델 호출 승인이 필요하다 |
| R5 열거 탐색 후보 | 시작 안 함 | A5 | **실패** | 가설 공간 밖에서 틀린 규칙을 10.7% 제안했다 |
| R6 구조화 형식 | 시작 안 함 | A6 | 미실행 | 모델 호출 승인이 필요하다 |
| R7 ORDER BY 보존 | **적용**: `native-kg-standards.ts` | A7 | **통과** ([order-by.result.v1.json](order-by.result.v1.json)) | 없음 |

### R1·R2: `boolean-rule-domain.ts`

- **하는 일:** 저장된 규칙을 닫힌 문법으로 파싱한다. 결정적으로 평가하고(`evaluateBooleanRule`), 진리표로 불 대수 동치를 판정한다(`sameBooleanFunction`).
- **파싱하는 형식:** 기록에 나온 두 형식, 즉 자연어 문장과 `hswm-controller-program/v1`을 모두 읽는다.
- **파싱되지 않을 때:** `semanticChange()`는 추측하지 않고 문자열 비교로 돌아가며, 그 사실(`STRING_FALLBACK`)을 함께 돌려준다.
- **제약:** effect 경계 lint 규칙(전역 `let` 없음, `throw` 없음, `async` 없음)을 지킨다.
- **테스트:** `tests/effect-runtime/boolean-rule-domain.test.ts`. 기록된 실제 규칙, 드모르간·이중부정·흡수 법칙, 연산자 우선순위, 문법 밖 입력 거부, 진리표 크기 제한을 검사한다.

### A2·A3: 기록 gate 재생

[replay_gate.mjs](replay_gate.mjs)는 위 모듈과 원 실험의 `decideContinualGate`(HSWM_LIKENESS dist, 읽기 전용)로 기록된 12회차를 다시 판정한다.
결과는 [gate-replay.result.v1.json](gate-replay.result.v1.json)이다.

- **A2 통과:** 후보가 있는 8회차 중 seed 17 round 2만 사유에 `NO_SEMANTIC_CHANGE`가 더해졌다. 결정(보류)은 그대로다. 나머지 7회차는 결정과 사유가 모두 같다.
- **A3 통과:** 결과가 정해진 비교 4건은 기록상 모두 예측 차이가 0이었다. 이 비교에 쓴 모델 호출 12/36은 생략할 수 있다.
- **곁에서 확인된 것:** 반대 방향의 사례도 있었다. 규칙이 실제로 바뀌었는데 예측 차이가 0인 비교가 2건(seed 29 round 2)이다. 이것은 W1, 즉 LLM이 바뀐 규칙을 실행하지 않는다는 문제를 다시 보여준다.

### A5: 열거 탐색의 일반화 — 실패

[rule_search_generalization.py](rule_search_generalization.py)는 연구와 같은 모양의 합성 과제를 만든다. 입력 6개, 64개 경우를 학습 24, gate 8, audit 32로 나누고, seed는 고정이다.
보호 규칙은 "학습 구간과 맞는 함수가 하나뿐이고 gate에서 만점"일 때만 제안하는 것이다.
결과는 [rule-search-generalization.result.v1.json](rule-search-generalization.result.v1.json)이다.

| 목표 규칙 | 과제 | 보호 규칙 있음 | 보호 규칙 없음 |
| --- | --- | --- | --- |
| 공간 안 (리터럴 2–3개) | 600 | 정답 448, **오답 0**, 보류 152 | 정답 556, 오답 44 |
| 공간 밖 (리터럴 4–5개) | 600 | 보류 536, **오답 64 (10.7%)** | 오답 262, 없음 338 |

- 보호 규칙은 공간 밖 오답을 262개에서 64개로 줄였다. 그러나 0은 아니므로 사전 기준에 따라 **실패**다.
- 원인: 관측한 32개 경우로는 더 단순한 규칙을 배제할 수 없다.
  - 예: 목표 `pressed AND (blueLamp AND (locked OR inspectionTag))`를 `pressed AND blueLamp`로 제안했다.
- 같은 데이터에서 보호 규칙을 고쳐 다시 통과시키는 것은 채택 기준에 맞추는 일이라 하지 않았다.
- **결론:** 열거 탐색은 후보 생성기로만 쓴다. 채택은 노출되지 않은 새 평가로 한다.

### R7: ORDER BY 보존 — 적용

- **첫 수정은 테스트에서 틀렸다.** 처음에는 "ORDER BY가 있으면 엔진 순서를 그대로 둔다"로 고쳤다. 그러자 기존 테스트 `cross-layer-map-rdf`가 실패했다.
  - 원인: 엔진(Comunica)이 `xsd:nonNegativeInteger` 값을 비교할 수 없는 값으로 다룬다. 그래서 `ORDER BY ?relation ?ordinal`이 삽입 순서 그대로 남았다.
  - 이전에 이 테스트가 통과한 것은 canonical JSON 재정렬이 우연히 `ordinal` 문자열 순서와 같았기 때문이다.
- **최종 수정:** 쿼리 끝의 단순 키 목록을 코드가 직접 적용한다.
  - 대상 형식은 `?v`, `ASC(?v)`, `DESC(?v)`이다. 저장소 쿼리 224개가 모두 이 형식이다.
  - 비교 규칙은 SPARQL 1.1 §15.1을 따른다. 바인딩 없음 < blank < IRI < literal 순이고, XSD 수치형과 그 하위형은 값으로 비교한다.
  - 동률은 canonical JSON으로 정하므로 결과가 바이트 단위로 결정적이다.
- **기존 테스트 수정 1건:** `optimization-contract-graph` 테스트는 자기 쿼리의 `ORDER BY ?id`와 다른 순서를 기대하고 있었다. 이전의 잘못된 정렬을 그대로 기록한 기대값이었다. 쿼리가 선언한 알파벳 순서로 기대값을 고쳤다.
- **테스트 추가:** `tests/effect-runtime/native-kg-query-order.test.ts`
  - 명시 정렬, 내림차순, 하위 수치형 정렬을 검사한다.
  - 주석이나 문자열 안의 `ORDER BY`는 무시하는지 검사한다.
  - ORDER BY가 없으면 canonical 순서가 유지되는지 검사한다.

## 막힌 것 풀기 (같은 날)

막힌 것(B1–B4)과 그것을 푸는 단계(K1–K8)를 그래프에 넣었다. 단계마다 실행 주체(`SELF`, `OTHER_SESSION`, `USER_APPROVAL`),
상태, 완료 조건, 결과 파일 해시를 가진다. 모양 규칙상 `DONE`은 결과 해시가 있어야 하고, 승인이 필요한 단계는 `WAITING`에서 바뀔 수 없다.

| 막힌 것 | 상태 | 푸는 단계 |
| --- | --- | --- |
| B1 런타임 파일이 다른 세션 미커밋 수정 중 | 부분 해결 | K3 완료(우회 라우터), K5 대기 |
| B2 하네스 소유 | 부분 해결 | K1·K2 완료(1차 하네스), K4 대기(2차 하네스) |
| B3 모델 호출 승인 없음 | 열림 | K6, K7 승인 대기 |
| B4 constitution 라우팅 | 열림 | K8 대기 |

- **재확인으로 바뀐 사실:** 1차 하네스 `tools/continuous-learning/run.mjs`, `graph.mjs`는 커밋되어 있고 수정 중이 아니었다. 미커밋은 2차 하네스뿐이었다.
- **K1** (HSWM_LIKENESS `ca18374`): gate의 `semanticChanged`를 과제별 불 함수 비교로 바꿨다. 근거(`BOOLEAN_FUNCTION`/`STRING_FALLBACK`)를 라운드에 기록한다.
  - 검증기 `graph.mjs`도 기록된 방식대로 다시 계산한다. 이전 기록은 문자열 비교로 계속 검증된다.
  - [harness_patch_check.mjs](harness_patch_check.mjs): 기존 실행 검증 통과, 새 형식 사본 통과, 판정을 뒤집은 사본은 거부. 결과는 [harness-patch.result.v1.json](harness-patch.result.v1.json).
- **K2**: [harness_parity.mjs](harness_parity.mjs). 하네스용 이식본과 HSWM 모듈이 기록된 규칙 쌍 × 과제 16개에서 모두 같은 답을 낸다.
  하네스 이식본으로 재생한 gate 결정 변화도 A2와 같다(8회차 중 1회). 결과는 [harness-parity.result.v1.json](harness-parity.result.v1.json).
- **K3**: `src/hswm/effect-runtime/src/deterministic-semantic-prediction.ts`. 모든 사례의 규칙이 파싱되고 입력이 갖춰지면 비트열 예측을 코드로 낸다.
  아니면 이유(`UNPARSED_RULE`, `MISSING_INPUT`, `EVENT_NOT_CASES` 등)와 함께 호출자가 준 LLM 예측을 그대로 실행한다. 기존 런타임 파일은 바꾸지 않았다.
- 남은 것: K4·K5·K8은 다른 세션의 커밋 뒤, K6·K7은 모델 호출 owner 승인 뒤에 한다. R3의 실제 호출 생략은 프로토콜이 바뀌므로 A1 사전 등록에 넣는다.

## 승인 실험 결과: A1, A6 (같은 날)

사용자가 모델 호출을 승인하고 목적을 위임했다("승인할게 일단 승인할게 목적을 너가 정해서 작업 쭉 진행해줘봐봐 ㄱㄱ").
- **승인 범위:** 목적 `hswm-weak-link-acceptance/v1`(A1·A6), loopback 엔드포인트 `qwen3-4b-real`, 최대 176회(A1 128, A6 48), 2026-12-03 15:00Z 만료, "중단"이라고 말하면 철회된다.
- **범위에서 뺀 것:** A4는 런타임 연결(K5)이 먼저라 제외했다.
- **실행 방식:** 두 실험 모두 실행 전에 사전 등록을 커밋했다(A1 `63d897a`, A6 `332bf88`). 네이티브 런타임은 다른 세션의 미커밋 수정이 섞이지 않게 `8612349`의 깨끗한 worktree에서 빌드했다.
- **실제 호출:** 36회(A1 4, A6 32).

### A1: 결정적 실행으로 지속학습 — 사전 기준 실패

[run.mjs](../deterministic_continual_v1/run.mjs), 결과는 [result.v1.json](../deterministic_continual_v1/result.v1.json)이다.
예측은 결정적 실행기가 같은 네이티브 trace 경로 안에서 답했고(56회, 위임 0회), LLM은 규칙 제안만 했다(seed당 2회).

| seed | 학습 전 | GATED | CONTROL | UNGATED | 판정 |
| --- | --- | --- | --- | --- | --- |
| 41 | 47/64 | 49/64 | 49/64 | 50/64 | 기준(GATED − CONTROL ≥ 2) 실패 |
| 53 | 47/64 | 49/64 | 49/64 | 48/64 | 기준 실패 |

- **사전 기준이 잘못 잡혀 있었다.** CONTROL(control-2)은 2라운드 부모에 관측만 더한 상태다. 두 seed 모두 그 부모가 이미 1라운드에서 채택한 규칙을 가지고 있었다. 그래서 GATED − CONTROL은 2라운드의 기여만 쟀고, 2라운드 후보는 gate에서 보류됐다. 기준은 사후에 바꾸지 않고 실패로 기록한다.
- **실행기 효과는 크다(기술적 비교):** GATED 규칙 `manualRelease OR (power AND NOT locked)`는 10-15 연구의 GATED 규칙과 같다. 그 기록에서 LLM이 실행했을 때는 31/64였고, 코드로 실행하면 49/64다.
- **1라운드:** C15 audit이 18/32에서 32/32로 올랐다. 결정적 실행이면 학습된 규칙이 예측에 그대로 전달된다.
- **2라운드에서 새 약점이 보였다(EV14, C7):** D15 후보가 컨트롤러 구분 없는 일반 규칙이라 C15 규칙을 덮어썼다. gate가 C15 하락을 잡아 보류했고, D15는 C15 규칙으로 실행되어 29/32에서 17/32로 떨어졌다. 처방 R8(컨트롤러별 학습 출력)과 채택 기준 A8을 추가했다.

### A6: 같은 규칙의 문장 대 구조화 형식 — 실패, 반대 방향

[run.mjs](../rule_format_v1/run.mjs), 결과는 [result.v1.json](../rule_format_v1/result.v1.json)이다. 규칙 자체 값은 49/64다.

| seed | 문장 정답 (충실도) | program 정답 (충실도) | program − 문장 |
| --- | --- | --- | --- |
| 41 | 40 (47) | 33 (40) | −7 |
| 53 | 42 (45) | 36 (43) | −6 |

- 이 모델에서는 program 형식이 실행 충실도를 높이지 않고 낮췄다. 그래서 R6(LLM 실행에 구조화 형식)은 채택하지 않는다.
- 구조화 형식은 저장·학습 단위로만 쓰고(R8), 실행은 결정적 실행기(R1)가 맡는다.
- 어느 형식도 코드 실행(49/64, 충실도 64/64)에 미치지 못했다.

## 실패 원인 분석과 인과 그래프 (같은 날)

모델 호출 없이 기록만 다시 계산했다. 분석은 [analyze.mjs](../hswm_failure_causes_v1/analyze.mjs)(A1·A6)와
[a5_margin_guard.py](../hswm_failure_causes_v1/a5_margin_guard.py)(A5)이고, 결과는 [analysis.result.v1.json](../hswm_failure_causes_v1/analysis.result.v1.json)과
[a5-margin-guard.result.v1.json](../hswm_failure_causes_v1/a5-margin-guard.result.v1.json)이다.

| 실패 | 원인 (상태, 검사 방식) | 해결 |
| --- | --- | --- |
| A1 | C8 기준 설계: CONTROL이 1라운드 규칙을 물려받음 (지지, 설계 점검) | R9 누적 효과와 라운드 효과를 나눠 등록 |
| A1 | C7 2라운드 후보가 C15 규칙을 덮어씀 (지지, **개입 재생**: 합성을 코드로 바꾸면 채택, audit 64/64) | R8 규칙 합성을 코드로 |
| A1 ← C7 | C9 문장 형식에 컨트롤러 범위가 없음 (가설, 관찰) | R8 |
| A6 | C10 LLM이 부정을 놓침, program에서 더 심함 (지지, 관찰) | R1 실행은 코드로 |
| A5 | C11 관측 24+8개로는 넓은 공간에서 식별 불가 (지지, 개입 재생) | R10 선언 공간 안의 식별과 능동 질의 |

- **A1의 직접 원인은 학습 실패가 아니라 합성 실패다.** 탐색 도구는 두 seed 모두 D15의 유일 후보 `pressed AND (blueLamp OR power)`를 찾았다.
  - LLM은 이 후보를 컨트롤러 이름 없이 전역 규칙으로 쓰거나(seed 41) C15 규칙과 섞었다(seed 53).
  - 같은 기록에서 합성만 코드로 바꾸면 gate가 채택하고 audit이 49/64에서 64/64가 된다(EV16).
- **A6은 부정 처리에서 갈렸다.** 오답 대부분이 `locked=true`인데 열림으로 예측한 경우다. program 예측을 가장 잘 설명하는 함수는 NOT이 빠진 형태다(EV17).
- **A5는 기준 자체가 유한 관측으로 달성할 수 없다.**
  - 보호 규칙을 넓히면(4리터럴 여백) 오답은 3으로 줄지만 1200개 중 26개만 제안한다.
  - 능동 질의(최대 8개, 평균 2.7개)는 4리터럴 이하 목표 897/900을 오답 없이 맞힌다. 그러나 선언 공간 밖(5리터럴)에서는 108/300이 틀리고, 검증 질의 8개를 더해도 73이 남는다.
  - 그래서 주장 범위를 선언 공간으로 한정하는 R10과 그 채택 기준 A10을 두었다. A10은 탐색에 쓰지 않은 새 생성 seed로 판정한다.
  - **A10 통과** (기준 커밋 `39b3cec` 뒤 실행): 새 seed 20261204에서 4리터럴 이하 목표 900개 중 정답 895, 오답 0이다. 5리터럴 목표는 선언 공간 밖으로 따로 보고했다(오답 108, 보류 125, 없음 67). 결과는 [a10.result.v1.json](../hswm_failure_causes_v1/a10.result.v1.json).

**그래프 모델**
- 인과 주장은 노드(`WL_CAUSAL_LINK`, n-ary 관계 패턴)로 둔다. 상태(지지·가설·반박), 검사 방식(개입 재생·관찰·설계 점검), 메커니즘, 측정이 주장마다 붙는다.
- 관계는 `HAS_CAUSE`(원인), `HAS_EFFECT`(결과: 원인 또는 채택 기준), `DERIVED_FROM`(측정), `ADDRESSED_BY`(원인 → 처방)다.
- 모양 규칙이 강제하는 것:
  - 실패한 채택 기준은 지지된 인과 링크가 하나 이상 있어야 한다.
  - 모든 원인은 처방을 가진다.
  - 인과 링크는 측정을 하나 이상 가진다.
  - 링크 상태는 저작 데이터에 고정된다(가설을 지지로 올리면 거부).
- 질의 `causal`은 실패별로 인과 링크를 두 단계까지 따라가며, 원인마다 처방과 그 채택 상태를 보여 준다.

## 남은 것 해결: R8 구현, A8·A9 통과 (같은 날)

- **R8 구현** (`ee8988c`): `src/hswm/effect-runtime/src/controller-rule-composition.ts`.
  - 탐색 도구의 유일 후보를 hswm-controller-program/v1에서 그 컨트롤러 항목에만 쓴다.
  - 다른 컨트롤러의 함수가 바뀌지 않았는지 진리표로 확인하고, 파싱되지 않는 입력은 거부한다.
- **A8 통과** (사전 등록 `992d6bc` 뒤 실행, 모델 호출 0회): [run.mjs](../controller_composition_v1/run.mjs), 결과는 [result.v1.json](../controller_composition_v1/result.v1.json)이다.
  - 학습 응답은 합성 모듈이, 예측은 결정적 실행기가 같은 네이티브 trace·outcome·gate 경로 안에서 냈다.

| seed | 학습 전 | 1라운드 뒤 | 최종 | 누적 효과 | 2라운드 효과 | C15 유지 |
| --- | --- | --- | --- | --- | --- | --- |
| 67 | 47/64 | 61/64 | 64/64 | +17 | +3 | 손실 0 |
| 79 | 47/64 | 61/64 | 64/64 | +17 | +3 | 손실 0 |

  - 도구가 매 라운드 유일 후보를 찾았기 때문에 LLM 호출이 한 번도 필요하지 않았다. 그래서 두 seed는 같은 결정적 계산의 반복이며 독립 표본이 아니다.
  - 이 결과는 이 유한 환경에서 학습에 LLM이 필요하다는 것을 보여 주지 않는다. 오히려 LLM이 필요한 경우는 도구가 유일 후보를 찾지 못할 때뿐이다.
  - 인과 링크 L7: 덮어쓰기(C7)를 없애는 개입이 실제 학습 경로에서 A1의 정체를 풀었다.
- **A9 통과**: [a9.mjs](../controller_composition_v1/a9.mjs). 나눈 기준을 A1 기록에 적용하면 두 seed 모두 누적 +2, 1라운드 +2, 2라운드 0이다. A1이 실패한 이유가 기준 설계(C8)였다는 계산이다.
- **실행 환경:** 관리 실행기(proxmox-scratch)가 SSD 풀 사용률 92%로 새 작업을 받지 않아, 깨끗한 worktree의 dist 빌드는 로컬에서 했다.

## 표준 그래프

[weak-link.v1.json](weak-link.v1.json)이 저작 데이터다. [graph.py](graph.py)는 이 데이터로 네이티브 KG 번들 v2
`ontology/development/HSWM_WEAK_LINK_2026-12-03.v1.json`과 SHACL 모양 `ontology/queries/hswm_weak_link_2026-12-03/shapes.ttl`을 만든다.

- **anchor:** 단계, 측정, 처방은 기존 그래프의 같은 대상에 이어진다.
  - [추상대수 그래프](../abstract_algebra_v1/README.md)의 적용 지점, 실험, 사용 항목
  - 범주론 원문 그래프의 `T-KG-STANDARDS`
- **모양 규칙이 강제하는 것:**
  - 모든 약점은 단계 하나, 측정, 원인, 처방을 각각 하나 이상 가진다.
  - 모든 측정은 결과 파일 해시를 가진다.
  - 원인은 지지(`SUPPORTED`)와 가설(`HYPOTHESIS`)을 구분하고, 가설도 측정을 하나 이상 인용한다.
  - 처방은 `NOT_APPLIED`이며 채택 기준을 정확히 하나 가진다.
  - 채택 기준에는 필요한 권한을 적는다.

```sh
python3 _research/hswm_weak_link_v1/graph.py shapes && python3 _research/hswm_weak_link_v1/graph.py build
src/hswm/effect-runtime/bin/hswm-workspace validate weak-link
src/hswm/effect-runtime/bin/hswm-workspace query weak-link plan
```

| 질의 | 답하는 질문 |
| --- | --- |
| `weaknesses` | 약점별 단계, 심각도, 측정 수, 처방 (심각도 순) |
| `chain` | 약점 → 원인(지지/가설) → 처방(상태) |
| `evidence` | 측정값과 그 결과 파일의 해시 |
| `plan` | 처방 순서, 의존, 소유 저장소, 채택 기준, 필요한 권한 |
| `flow` | 단계의 흐름과 기존 그래프로의 anchor |
| `causal` | 실패한 채택 기준별 인과 링크(두 단계), 상태·검사 방식·측정, 원인별 처방과 그 채택 상태 |
| `unblock` | 막힌 것별로 막는 처방, 푸는 단계의 순서·실행 주체·상태·완료 조건·결과 해시 |
| `remaining` | 끝나지 않은 단계별 기다리는 조건, 결정 주체, 스냅숏 시점의 충족 여부, 풀리면 할 일, 풀 막힘, 정할 처방·채택 기준·가설 |
| `hypotheses` | 인과 가설별 검증 단계, 또는 검증하지 않는 이유 |
| `identity` | 사용자 원문 |

질의 실행기가 `ORDER BY`를 무시하는 문제(W5)가 있어서, 각 질의는 맨 앞의 `?a_key` 변수로 정렬되도록 썼다.

## 남은 부분 (2026-12-03)

끝나지 않은 단계(K4, K5, K8, K9, K12, K13, K14)마다 다음을 적는다.

- **기다리는 것(`wait_kind`):** 다른 세션의 커밋(`OTHER_SESSION_COMMIT`), 모델 호출 승인(`OWNER_APPROVAL`), 사용자 설계 결정(`USER_DECISION`)
- **결정 주체, 조건 문장, 풀리면 할 일**
- **탐지기:** 조건을 실제 상태에서 확인한다.
  - 다른 세션 파일: git 추적 여부와 미커밋 수정 수
  - 승인: `.hswm-local/approvals/`에 그 단계 키를 담은 만료 전 승인 파일
  - 사용자 결정: 기록된 사용자 원문

`graph.py probe`가 결과를 `remaining.result.v1.json`에 스냅숏으로 쓰고, 그래프가 그 해시를 묶는다.
`probe --check`는 스냅숏 뒤 상태가 바뀐 단계를 보고한다(바뀌면 종료 코드 1).

모양 규칙이 강제하는 것:

- 끝나지 않은 단계는 기다리는 것, 결정 주체, 할 일, 탐지 상태를 가진다. 끝난 단계는 기다리는 것을 갖지 않는다.
- 조건이 충족되고 선행 단계가 끝났다고 탐지된 단계를 `WAITING`으로 둘 수 없다. 데이터의 상태를 고쳐야 그래프가 통과한다.
- 인과 가설은 검증 단계가 있거나, 검증하지 않는 이유가 기록돼 있어야 한다. C9는 K12가 검증하고, C2·C5는 이유가 적혀 있다.

새로 추가한 막힘:

- **B5:** 하네스에 관측 요청 경로가 없다. R10 실제 연결은 사용자가 질의 허용과 라벨 예산을 정해야 한다(K13).
- **B6:** workspace 목록 파일이 다른 세션의 미커밋 수정 중이다. 질의 등록(K14)을 기다린다.

```sh
python3 _research/hswm_weak_link_v1/graph.py probe          # 지금 상태 관측, 스냅숏 갱신
python3 _research/hswm_weak_link_v1/graph.py probe --check  # 스냅숏 뒤 바뀐 단계 보고
python3 _research/hswm_weak_link_v1/graph.py build
```

## 2026-12-09 · 작업공간에서 현재 남은 단계 조회

원격 main [9363345](https://github.com/gj3447/HSWM/commit/936334515a9be9e712ac02daee53a3cbbe30454c)에서 헌법 모듈 6개를 제외한 등록 주제 53개가 탐색 경로 또는 명시적인 역사 항목으로 조회됐다. v4 탐색판에 새 주제 10개를 연결하고, 원문이 보강된 다단계 문서는 앞선 내용과 비교해 새 지문을 연결했다. 다른 세션의 v5가 반영됐는지는 K8에 따로 남겨 뒀다.

`hswm-workspace query weak-link remaining`은 미완료 단계, `unblock`은 완료를 포함한 단계와 막힘, `causal`은 실패한 기준의 원인·근거, `hypotheses`는 아직 가설인 설명을 반환한다. K14 등록을 완료하기 직전에 4개 질의를 실행한 값은 [검사 판본·행 수·결과 지문](workspace-queries.result.v1.json)에 있다. 이후 조회에서는 완료된 K14가 `remaining`에서 빠진다. 별도 작업트리에서 `graph.py probe`를 실행해도 다른 작업자의 미커밋 변경과 로컬 승인 파일은 기본 체크아웃에서 확인한다.

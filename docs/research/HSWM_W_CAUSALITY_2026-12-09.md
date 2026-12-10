# HSWM에서 원인이 바뀌면 어떤 결과가 바뀌는가

HSWM 도구 선택에서 **같은 행동에 주는 보상**을 바꾸자 이후 6개 입력 중 4개에서 도구 선택이 달라졌다. 문헌 판단에서는 **같은 모델 출력에 적용하는 처리 단계**를 바꾸자 개발 정답이 6/9에서 7/9로 변했다. 다단계 경로에서는 진입점의 학습 W가 다음 분기를 바꾸면서, 다른 지점의 판본에 따라 기준 방향과 맞는 선택 수를 줄이기도 하고 늘리기도 했다. 각 실험의 처치와 종점은 `w_intervention`과 `endpoint`로 조회한다.

후속 [두 실모델 실험](HSWM_LIVE_W_2026-12-09.md)에서 문헌 지시문 교체와 질문별 W 재사용을 실제로 측정했다. 작업공간 항목은 `w-live`다.

## HSWM 내부의 보상 → W 갱신 → 선택

이전 네이티브 도구 실험에서 보관한 초기 W, 18개 실행의 실제 행동·문맥 특징·보상·결과 해시, 평가 6개의 입력을 읽었다. HSWM의 `updateActivation`으로 같은 순서의 두 경로를 다시 계산했다. 한쪽은 관측된 보상, 다른 쪽은 매번 보상 0을 사용했다. 대조군의 가상 피드백은 별도 지문을 갖는다. 관측 보상 경로에서는 **18단계 전부** 기존 정책 내용과 일치했고 마지막 판본도 일치했다. 두 경로의 후보별 관측 수와 설계행렬 A는 같았다.

네이티브 `buildContextPlan`으로 원 평가 계획의 해시를 복원한 뒤 같은 특징으로 `chooseActivation(EXPLOIT)`를 실행했다. 마지막으로 영 보상 경로의 다른 상태를 유지하고 관측 경로의 **보상 계수 b만** 복원해 재실행했다.

| 의도 · 각 2개 번들 | 관측 보상 | 모두 0 | b만 복원 |
|---|---|---|---|
| 탐색 | show | show | show |
| 구조 검사 | validate | show | validate |
| 출처 조회 | bindings | show | bindings |

이 4/6은 **선택이 달라진 건수**다. 엔드투엔드 명령을 새로 실행해 정답 4건이 개선됐다는 판정은 이 실험에 없다. 실제 과거 명령의 결과와 제거·복원 점수는 기존 [w-effect 연구](HSWM_W_EFFECT_2026-12-08.md)에서 조회한다. 실험은 동일한 행동 이력을 전제로 메모리에서 수행했으며 공유 정책 쓰기와 새 모델 호출은 각각 0회다. [원본 재생기](../../_research/w_recovery_causality_v1/native_replay.py) · [네이티브 함수 호출 및 b 복원](../../_research/w_recovery_causality_v1/native_reward.mjs) · [18개 부모·자식 판본과 6개 개별 선택](../../evidence/hswm_w_causality_2026-12-09/native.json)

## 문헌 판단에서 근거 선택과 관측 확인

보관된 9개 구절 ID 응답 각각에 원출력, 과다 근거를 두 개로 선택, 외부 실행 관측 확인, 두 단계 모두를 적용했다. 정답은 **6, 6, 7, 7**이었다. 동일 문항의 결과를 짝지으면 실행 관측 확인만 AIS 한 건을 회복했고 새 회귀는 0개였다. LTT는 제출 개수 위반이 해소됐지만 필수 전제 누락으로 실패했다. 외부 사실 보류는 2/3이었다. 순증 2건 및 보류 3/3의 사전 채택 기준에 미달했다.

별도의 합성 짝에서는 질문과 기존 응답을 고정하고 같은 숫자 32가 담긴 실행 기록에서 대상 실행을 가리키는 수식어만 바꿨다. 관측 확인을 켠 조건은 다른 실행에서 보류하고 대상 실행에서 근거를 붙여 지지했다. 문자 일치에 의존하는 이 경로는 바꿔 쓴 관측, 새로운 문서와 자유 생성에 대한 증거가 더 필요하다. [사전 고정한 조건](https://github.com/gj3447/HOW_TO_HSWM_SHARED_ERROR_RECOVERY/blob/516e9114866bba80578fd38223ff2b79d8d7b315/RECOVERY_PROTOCOL.md) · [연구 레포 결과](https://github.com/gj3447/HOW_TO_HSWM_SHARED_ERROR_RECOVERY/blob/5194ce39d43506c6942e43104574c6660fc86bce/RECOVERY_RESULTS.md) · [HSWM의 동일 바이트 결과](../../evidence/hswm_w_causality_2026-12-09/recovery.json)

## 다단계 선택에서 각 지점의 W 기여

10월 24일에 같은 평가 신호를 초기 W와 학습 W로 실행한 기록이 있다. 다섯 지점의 정책을 초기판·학습판 중 하나로 놓아 **32개 조합 × 2개 신호 = 64개 경로**를 계산했다. 최초 선택기는 당시 실행 코드와 바이트 지문이 같았고, 실제로 방문한 평가 계획 12개에서 원 선택과 후보별 점수가 모두 재현됐다. 중간 조합에는 해당 신호에서 실제로 방문한 지점의 문맥만 사용했다. 두 원 평가에 공통으로 나타난 문맥에서는 각 정책판의 선택도 일치했다. [계산 전 고정한 연구 설계](../../_research/multihop_activation_v1/path-policy-protocol.md)

한 번에 한 지점만 초기판에서 학습판으로 바꾸고, 나머지 네 지점의 16개 조합을 각각 대조했다. 표의 차이는 음수 신호에서 세 단계 중 기준 연산자 `right`를 고른 횟수의 증감이다.

| 바꾼 W | 다른 지점 모두 초기 | 다른 지점 모두 학습 | 16쌍의 최소…최대 | 방문 경로가 바뀐 쌍 |
|---|---:|---:|---:|---:|
| 진입점 | +1 | +1 | −1…+3 | 16/16 |
| 왼쪽 중간 / 왼쪽 말단 · 각각 | +1 | 0 | 0…+1 | 0/16 |
| 오른쪽 중간 / 오른쪽 말단 · 각각 | 0 | +1 | 0…+1 | 0/16 |

**같은 진입점 갱신이 반대 결과를 낸 두 사례**가 있다. 왼쪽 중간과 말단만 학습한 조합(10)에서 진입점까지 학습판으로 바꾸면(11), 세 선택은 `left/right/right → right/left/left`가 된다. 방문 분기가 바뀌어 일치 수는 **2→1**로 줄었다. 반대로 오른쪽 중간과 말단만 학습한 조합(20)에서는 진입점을 바꾸자(21) **0→3**이 됐다. 음수 신호의 진입점 대조는 개선 11쌍, 동률 4쌍, 회귀 1쌍이었다. 양수 신호에서는 모든 조합에서 `left/left/left`를 선택했다.

32개 조합은 같은 두 입력에서 구성한 처치다. 이 그래프의 종점 `operator_alignment`는 선언된 신호와 맞는 연산자 선택 수다. 혼합 판본에서 모델 답변과 중간 보류는 생성하지 않았다. 세 단계가 계속 진행된다는 조건의 경로이며, 새 모델의 의미 정확도와 일반화는 미측정이다. `path-support`의 재개 근거는 별도 재검산에서 실제로 읽힌 세 학습판(entry·right·right-leaf)에만 붙였다. Python 3.12 이상, 당시 고정 Git 이력과 동일한 잠금 의존성을 가진 신뢰된 HSWM 설치, 소유자 로컬 원자료로 다음 명령을 실행하면 결과 바이트를 다시 계산한다. 실행기는 임시 디렉터리에서 필요한 역사 모듈을 빌드하고 원 실험의 선택기 지문을 확인한다.

```sh
python3 -B _research/multihop_activation_v1/path-policy.py --hswm "$HSWM" > "$TMPDIR/path-result.json"
cmp "$TMPDIR/path-result.json" evidence/hswm_w_causality_2026-12-09/f0ca05510074e1030b3702d086b7f40ac7ef3c9af7d02824abffb88787321b26.json
```

[판본·실제 평가 문맥·64경로 원자료](../../evidence/hswm_w_causality_2026-12-09/f0ca05510074e1030b3702d086b7f40ac7ef3c9af7d02824abffb88787321b26.json) · [네이티브 선택기 실행 코드](../../_research/multihop_activation_v1/path-policy.mjs)

## 작업공간에서 확인하기

| 알고 싶은 내용 | `hswm-workspace query w-causality`의 마지막 인자 |
|---|---|
| 두 보상 경로의 18개 갱신에서 어떤 행동과 보상이 어느 부모 W를 바꿨나 | `feedback` |
| 동일 평가 계획에서 영 보상, 관측 보상, 계수 복원의 실제 선택은 각각 무엇인가 | `choices` |
| 문헌의 각 단계를 켜고 껐을 때 같은 사례에서 몇 건을 얻고 잃었나 | `recovery` |
| 문항별로 어느 분기가 실행됐고 채점기는 무슨 이유를 냈나 | `cases` |
| 다섯 지점별 처치 16쌍에서 얼마나 개선·회귀했나 | `path-effects` |
| 어느 W 하나를 바꾸자 어떤 경로와 연산자 선택이 나왔나 | `path-pairs` |
| 각 선택을 재생한 실제 평가 계획·원 추적·정책 판본은 무엇인가 | `path-support` |

```sh
src/hswm/effect-runtime/bin/hswm-workspace query w-causality choices
src/hswm/effect-runtime/bin/hswm-workspace validate w-causality
python3 -B _research/w_recovery_causality_v1/native_replay.py --hswm "$HSWM" > "$TMPDIR/native-result.json"
cmp "$TMPDIR/native-result.json" evidence/hswm_w_causality_2026-12-09/native.json
```

각 대조는 `HAS_TREATMENT`, `HAS_CONTROL`, `IN_STUDY`로 방향과 모집단을 묶는다. 관측은 `ON_CASE`와 `USES_ARM`을 모두 거쳐 짝짓는다. 네이티브 갱신은 `USED`로 당시 피드백을, `PREVIOUS_STEP`으로 바로 앞 판본 쌍을 잇는다. 마지막 관측 W의 `REFERENCES`는 기존 `w-effect`의 학습 W 내용 해시와 대조한 연결이다. `source_sha256`은 Git 파일 바이트, `state_sha256`은 이 실험의 정렬 JSON 지문으로 계산 방식이 다르다. [현재 번들](../../ontology/development/HSWM_W_CAUSALITY_2026-12-09.v2.json) · [앞선 번들](../../ontology/development/HSWM_W_CAUSALITY_2026-12-09.v1.json) · [SPARQL·SHACL](../../ontology/queries/hswm_w_causality_2026-12-09/)

## 상위 W가 두 하위 정책 중 고른 결과와 검사 환경의 효과

11월 23일의 상위 정책은 각 파일에서 하위 정책 `bias`, `contextual` 중 하나에 위임했다. 두 하위 정책의 키·근거·저널 지문은 고정돼 있었다. Test262 원본 네 개에서 만든 학습 입력 여덟 개의 보상이 상위 W에 반영됐다. 기존 별도 평가 프로세스가 같은 저널의 r8을 읽어 아직 학습하지 않은 Node.js 파일 15개에 적용했다. 이번에는 보관본에서 정책 키와 입력·결과 지문을 대조한 뒤 두 개입을 실시했다. [계산 전 고정한 설계](../../_research/w_recovery_causality_v1/syntax-goal-protocol.md) · [당시 상위 학습 및 별도 프로세스 평가 코드](https://github.com/gj3447/HSWM/blob/688712703fce15a7030d4caffb7d663617d4d2ac/_research/cross_layer_map_v1/scaled-coalition-w.mjs)

**보상을 어떤 입력·행동에 연결했는지가 후속 위임을 바꿨다.** 학습 행동 순서와 특징을 고정하면 CommonJS에서 초기 W와 영 보상 W는 각각 7/15, 관측 보상 W는 15/15였다. 두 하위 정책에는 각각 보상 1이 세 개, 보상 0이 한 개씩 있었다. 정책별 총보상과 방문 수를 그대로 두고 각 보상이 결속된 훈련 행만 바꾼 16가지 배치에서 7가지는 15/15, 9가지는 0/15였다. 원래 배치는 7가지 안에 들어간다. 독립적인 유리수 계산과 네이티브 선택·갱신 함수는 실제 훈련 선택 8개 및 평가 선택 285개(19조건 × 같은 15파일)에서 일치했다. 재계산은 메모리에서 수행했다. [보상별 위임·문항·원 추적 JSON-LD](../../evidence/hswm_w_causality_2026-12-09/9c43e1ec69b3a32cbdf02b5cbdbe970d0153859aeac3b400d6c0270ffed7cc1c.jsonld)

**검사 목표가 바뀌면 어느 위임이 맞는지도 바뀌었다.** Node v24.20.0에서 원본 SHA-256, Git blob ID, 길이가 일치한 파일 15개를 각각 CommonJS 및 ES 모듈로 구문 검사했다. CommonJS 15개 결과가 기존 실행과 모두 일치했다. ES 모듈에서는 여덟 파일이 거부에서 허용으로 바뀌었고 나머지 일곱 파일은 계속 허용됐다. 아래는 각 조건에서 같은 보관 예측을 사용한 결과다.

| 예측 정책 | CommonJS 정답 | ES 모듈 정답 | 회복 | 회귀 |
|---|---:|---:|---:|---:|
| 학습된 상위 W r8 | 15/15 | 7/15 | 0 | 8 |
| 하위 `bias` 고정 | 7/15 | 15/15 | 8 | 0 |
| 하위 `contextual` 고정 | 8/15 | 0/15 | 0 | 8 |
| 파서의 템플릿 범위로 위임하는 수동 규칙 | 15/15 | 7/15 | 0 | 8 |

이 표본에서는 학습 W와 수동 규칙이 같은 곳에 위임했다. 상위 W의 장점은 고정 위임과 비교할 때 관측됐고 수동 규칙 대비 순증은 0건이었다. 원 코호트는 export 위치로 선택됐고 두 그룹의 파일 계열도 다르다. 새 측정의 종점은 구문 허용 여부다. 바뀐 목표를 입력에 제공해 다시 판단하거나 새 피드백으로 적응시킨 성과는 여기서 측정하지 않았다. [Node 구문 검사 명세](https://nodejs.org/download/release/v24.20.0/docs/api/cli.html#-c---check)

**재현.** 아래 첫 명령은 지정된 Node 판본에서 고정 공개 파일을 내려받아 30회 검사하고 결과 전체를 바이트 단위로 대조한다. 이후 같은 캐시로는 `--fetch` 없이 실행할 수 있다. 두 번째는 RDFLib·pySHACL로 실제 짝과 출처를 검산한다. 세 번째는 빌드된 HSWM 런타임의 수치 선택기로 대조한다. [SPARQL](../../_research/w_recovery_causality_v1/syntax-goal.rq) · [SHACL](../../_research/w_recovery_causality_v1/syntax-goal-shapes.ttl)

```sh
RECEIPT=evidence/hswm_w_causality_2026-12-09/9c43e1ec69b3a32cbdf02b5cbdbe970d0153859aeac3b400d6c0270ffed7cc1c.jsonld
python3 -B _research/w_recovery_causality_v1/syntax_goal.py --receipt "$RECEIPT" --cache "$TMPDIR/hswm-node-syntax" --fetch
python3 -B _research/w_recovery_causality_v1/check_syntax_goal.py "$RECEIPT"
node _research/w_recovery_causality_v1/syntax-goal-native.mjs "$RECEIPT"
```

HSWM 루트의 `hswm-workspace query w-syntax effects`는 네 정책의 짝지은 정답·회복·회귀를, `query w-syntax feedback`은 19개 보상 조건의 두 입력군별 위임과 정답을 돌려준다. `follow w-syntax --uid sym:Concept:hswm-bhgman-son`과 `follow w-syntax --uid sym:Concept:hswm-bhgman-spirit`은 비행기맨 프로그램의 판단·관측 소유자 판본을 가리킨다. 이 실험에서는 성자의 비교 기준을 SPARQL로 읽고 Python 관측기가 Node의 구문 검사 결과를 수집했다. [네이티브 그래프](../../ontology/development/HSWM_W_SYNTAX_2026-12-09.v1.json)

## 새 검사 목표의 피드백을 받은 W의 회복 실험

앞 표에서 ES 모듈 성적이 7/15로 떨어진 뒤, 이번에는 상위 W가 새 검사 결과로 실제 학습하게 했다. Test262 원본 4개의 코드·템플릿 쌍 8개로 공통 W r8을 만들고, 같은 내용 지문과 저널 머리를 가진 두 저장소로 분기했다. 다음 Test262 원본 8개의 쌍 16개에서 두 조건 모두 ES 모듈 요청과 같은 탐색 규칙을 사용했다. 기존 보상 조건은 CommonJS 구문 검사로, 새 보상 조건은 ES 모듈 구문 검사로 각자 선택한 행동을 채점해 매번 다음 판본을 반영했다. 마지막 평가는 학습 파일과 겹치지 않는 기존 Node.js 파일 15개에서 진행했다. [사전 계획](../../_research/w_recovery_causality_v1/syntax-adaptation-protocol.md)

| 평가 조건 | 사용한 상위 W | CommonJS 정답 | ES 모듈 정답 | ES 모듈에서 r8 대비 회복 / 회귀 |
|---|---:|---:|---:|---:|
| 동결 | 공통 r8 | 15/15 | 7/15 | 기준 |
| 기존 보상으로 추가 학습 | 기존 보상 r24 | 15/15 | 7/15 | 0 / 0 |
| 새 보상으로 추가 학습 | 새 보상 r24 | 15/15 | 7/15 | 0 / 0 |

**판본과 선택 점수는 바뀌었고 평가 위임은 15개 모두 같았다.** 추가 학습 중 두 조건의 보상은 4건, 선택은 1건에서 달랐다. 학습 보상 합은 각각 16/16과 12/16이었다. 서로 다른 r24를 새 프로세스가 15회씩 읽었다. 평가 코드 그룹의 네이티브 선택 점수 차이(`contextual − bias`)는 동결 +0.4167, 기존 보상 +0.5374, 새 보상 +0.3681이었다. 새 보상으로 격차가 줄었어도 세 조건 모두 `contextual`을 선택했다. 사전 기준인 ES 모듈 정답 1건 이상 순증·회귀 0건에 미달했다. [실제 정책·피드백·프로세스 관측 그래프](../../evidence/hswm_w_causality_2026-12-09/0b7adc978f5b86fabfa0d5eb0111914b1e00e088da02454690632a051a9d052e.jsonld)

왜 같은 선택이 유지됐는지 보려면 입력 특징과 정답 분포를 함께 봐야 한다. 추가 학습의 코드 그룹은 모두 같은 특징 벡터였지만 ES 모듈 구문 검사에서 **3/8**만 허용됐다. 평가의 코드 그룹은 같은 벡터에서 **8/8** 허용됐다. 템플릿 그룹은 각각 **8/8**, **7/7** 허용됐다. 요청에는 새 목표가 들어갔고 상위 W가 읽는 수치 특징은 기존 세 좌표로 고정했다. 같은 특징 안에서 구문 유효성을 가를 정보가 부족하다는 진단을 지지한다. 이 표본에서 정보 부족과 학습 분포의 기여를 각각 떼어 낸 실험은 아직 없다.

하위 응답은 판본이 고정된 실제 보관 예측을 사용했다. 두 출처의 하위 정책 저널 머리와 근거 지문을 별도로 대조했다. 상위 선택·네이티브 반영·다음 프로세스의 읽기는 이번에 실행했다. 격리 저장소에서 정책을 40회 갱신했고(공통 8, 두 조건 각 16), 평가 프로세스 세 개에서 현재 정책을 45회 읽었다. 새 모델 호출과 공유 W 쓰기는 0회다. Node v24.20.0에서 서로 다른 입력 39개를 두 목표로 구문 검사했다. 원 요청·응답·측정·후속 정책 객체 40개의 내용과 수치를 독립 검산했다. 최초 저장소 복제는 하드링크를 보존하지 않아 네이티브 저널이 거부했다. 각 복사본 내부의 링크 관계를 보존하자 두 분기가 같은 r8에서 재개됐다. [실행기](../../_research/w_recovery_causality_v1/syntax_adaptation.py) · [원 객체 검산기](../../_research/w_recovery_causality_v1/check_syntax_adaptation.py)

HSWM 루트에서 `hswm-workspace query w-syntax adaptation`은 네 짝대조, `adaptation-learning`은 행동·관측 보상·전후 W 40건, `adaptation-support`는 입력군별 구문 승인 수를 반환한다. 공개 근거의 재검산과 새 격리 실행에는 다음 명령을 사용한다. `WORK`는 POSIX 하드링크를 지원하는 실험 전용 디렉터리다. 새 실행은 자체 실행 ID와 내용 지문을 생성한다. 관리 실행의 원 저널 보관 파일 SHA-256은 `540a6b978e8581f9fff4df1bfc06790535725bc2bb1a01ad768bcb3bd0978086`이다.

```sh
python3 -B _research/w_recovery_causality_v1/check_syntax_adaptation.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/syntax_adaptation.py --cache "$WORK/source-cache" --stores "$WORK/new-journals" > "$WORK/new-result.jsonld"
```

이후 비행기맨 네이티브 명령에서도 같은 15문항을 원자료와 대조해 사전 기준으로 `HOLD`를 판정했다. 보류에 연결된 성령의 관측은 두 특징에서 가능한 네 위임 중 학습 최적인 13/16이 평가에서는 7/15이고, 평가 최적인 15/15는 학습에서는 11/16임을 확인했다. [판정 경로·위임표·원출력 재현](../operations/HSWM_BHGMAN_TRINITY.md#회복-판정이-보류되면-어떤-관측을-실행하는가)

## 새 원문 특징을 학습과 평가에서 따로 켠 실험

이전 `HOLD` 진단에서 상위 W는 코드 그룹의 서로 다른 정답을 구별할 수 없었다. 그래서 원문의 최상위에 직접 `export`한 함수 선언이 있으면 1인 좌표를 하나 추가했다. 공통 초기 학습에서는 이 좌표를 0으로 두었다. 동일한 r8 저널에서 갈라진 두 상위 정책이 16개 입력으로 추가 학습하면서 한쪽만 실제 값을 받았다. 각 r24를 새 프로세스에서 두 번 열어 평가에서도 좌표를 끄거나 켰다. 가린 조건도 같은 차원·초깃값·후보·탐색 규칙을 썼다. 파서 진단, 파일명과 경로, 정답은 상위 특징에 들어가지 않는다. 문법 오류인 함수 선언에서도 이 특징이 1이 되는 것을 별도로 검사했다. [사전 계획](../../_research/w_recovery_causality_v1/export-feature-protocol.md) · [특징 추출 코드](../../_research/w_recovery_causality_v1/export-function-feature.mjs)

**독립 평가군은 상위 정책의 훈련·이전 평가와 원문 지문이 겹치지 않는 Test262 파일 10개**다. 이전 하위 정책 보고서 두 개에서 조건에 해당하는 실제 짝지은 예측 6개와 4개를 모두 가져왔다. 평가 지문과 추출기를 새 ES 모듈 판정 전에 고정했다. 6개에는 원 보고서와 하위 실행 추적, 4개에는 위임별 정책 키·저널·상하위 추적도 남아 있다. 기존 Node.js 파일 15개는 이 선택의 독립 검증에 합산하지 않았다. [고정한 독립 평가 입력과 응답](../../evidence/hswm_w_causality_2026-12-09/f1239e91bff55b93257eff2483d5b74cb171895725348bde103758e1d46f1b7a.json)

| 학습에서 새 좌표 | 평가에서 새 좌표 | 독립 Test262 · ES 모듈 정답 | 기존 Node.js · ES 모듈 정답 |
|---|---|---:|---:|
| 0 | 0 | 4/10 | 7/15 |
| 0 | 실측 | 4/10 | 7/15 |
| 실측 | 0 | 4/10 | 7/15 |
| 실측 | 실측 | 4/10 | 7/15 |

**주대조는 회복 0건·회귀 0건으로 사전 기준에 미달했다.** 독립 평가 두 출처에서 정답은 각각 3/6과 1/4였다. 추가 학습 보상 합은 두 조건 모두 12/16이었다. 두 r24의 내용 지문은 달랐고, 함수 선언이 있는 평가 파일에서 `contextual − bias` 선택 점수 차이도 양쪽을 가린 +0.3681에서 양쪽을 켠 +0.0842로 줄었다. 두 경우 모두 `contextual`을 선택했다. [정책·입력·점수·결과 JSON-LD](../../evidence/hswm_w_causality_2026-12-09/b037db595f39598afa4de2301bcefb7c8a3b8faca69d5729232431aceabaaed4.jsonld)

**사후 진단.** 직접 내보낸 함수가 있는 훈련 파일은 3개였다. 실제로 선택한 위임은 세 번 모두 보상 0을 받았다. 같은 파일에서 다른 위임이 냈던 보관 예측은 세 번 모두 새 목표에 맞았다. 각 파일의 두 예측을 모두 사용해 가능한 결정적 위임을 열거하면, 기존 특징에서 훈련 정답 최고인 위임은 훈련 13/16·독립 평가 4/10·기존 평가 7/15다. 새 특징을 추가하면 훈련 최고인 위임은 14/16·5/10·15/15다. 항상 `bias`를 고르는 기준도 각각 11/16·6/10·15/15였다. 5/10은 두 하위 예측을 사후에 모두 본 위임표의 성적이다. 실제 학습 W가 얻은 독립 성적은 4/10이다. 선택하지 않은 위임의 피드백을 실제 학습에 제공했을 때의 효과는 별도 문제로 남는다.

`w-syntax`의 `feature-decision`은 성자의 사전 기준과 10개의 실제 짝으로 판정하고, `feature-effects`는 평가군·구문 목표별 다섯 가지 개입 대조를 조회한다. `feature-learning`과 `feature-choices`는 40개 학습 반영 및 100개 평가 요청에서 실제로 사용한 비트·정책·추적을 보여준다. `feature-exposure`와 `feature-opportunity`는 각각 선택·미선택 위임의 관측 지원과 사후 위임표를 보여준다. [네이티브 그래프](../../ontology/development/HSWM_W_EXPORT_FEATURE_2026-12-09.v1.json) · [성자 판정 질의](../../ontology/queries/hswm_w_syntax_2026-12-09/feature-decision.rq)

실행에는 TypeScript 5.9.3과 Node v24.20.0을 사용했다. 49개 원문을 두 구문 목표로 검사했다. 하위 모델은 호출하지 않았고 상위 네이티브 상태는 실험용 저널에서만 갱신했다. 관리자가 보관한 원 저널 압축 파일의 SHA-256은 `0121faab00b2a89865bed87e8c9cf69dbdde48d65d4b51b8dd40c0a96e158d3c`이다. 아래 첫 명령은 공개 바이트에서 원문 특징·구문 판정·정책 선택 점수·짝대조를 다시 계산한다. 원래 저널들이 있으면 `--stores`로 지정해 네이티브 요청·응답·후속 W도 검산할 수 있다. 둘째 명령은 새 격리 저장소를 사용하므로 새 실행 ID와 내용 지문을 만든다.

```sh
python3 -B _research/w_recovery_causality_v1/check_export_feature.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/export_feature.py --cache "$WORK/source-cache" --stores "$WORK/new-feature-journals" > "$WORK/new-feature-result.jsonld"
```

## 두 번 실행하는 예산에서 다른 위임의 피드백을 반영한 결과

**반복 위임과 비교하면 Test262 한 파일을 회복했고, 고정 위임을 넘는다는 사전 기준에는 미달했다.** 두 조건은 같은 원문 16개, 같은 ES 모듈 검사 결과, 같은 r8에서 출발했다. `repeat`는 W가 선택한 위임을 두 번 실행했고 `complement`는 첫 위임과 나머지 위임을 한 번씩 실행했다. 조건마다 상위 네이티브 실행 32회에서 보상 32건을 얻어 16개의 후속 정책판을 반영했다. 하위 예측은 파일·위임별 보관 응답을 사용했다. 반복 조건에서 서로 다른 하위 추적은 16개, 상보 조건에서는 32개였다. 실행 ID가 서로 다른 상위 슬롯 64개를 원 요청·응답에 대조했다. [사전 계획](../../_research/w_recovery_causality_v1/matched-feedback-protocol.md) · [실행·W·문항별 원자료 지문](../../evidence/hswm_w_causality_2026-12-09/9718811f4d8f67a00eeb123efb5c314598748d39053207f376ecfcb8486076ca.jsonld)

| 평가군과 구문 목표 | 반복 r24 | 상보 r24 | bias 고정 | 반복 대비 회복 / 회귀 |
|---|---:|---:|---:|---:|
| Test262 10파일 · ES 모듈 (주대조) | 4/10 | 5/10 | 6/10 | 1 / 0 |
| 같은 Test262 파일 · CommonJS | 10/10 | 9/10 | 0/10 | 0 / 1 |
| 이전 Node.js 15파일 · ES 모듈 | 7/15 | 15/15 | 15/15 | 8 / 0 |
| 같은 Node.js 파일 · CommonJS | 15/15 | 7/15 | 7/15 | 0 / 8 |

Test262의 두 출처에서 ES 모듈 정답은 각각 3/6→3/6, 1/4→2/4였다. 회복한 파일은 `export-default-asyncfunction-declaration-binding.js`로, ES 모듈에서 허용되고 CommonJS에서는 거부된다. 같은 예측 이동이 두 목표에서 반대 효과를 냈다. 직접 export한 함수가 있는 훈련 사례 세 개에서 반복 조건의 보상은 0/6, 상보 조건은 3/6이었다. 해당 특징의 평가 입력에서 `contextual − bias` 점수 차이가 반복 +0.0787에서 상보 −0.1454로 바뀌어 다른 위임을 선택했다. 상보 조건은 Test262에서 고정 bias가 틀린 네 건을 맞혔고, 고정 bias가 맞힌 다섯 건을 틀렸다. [사례·조건별 대조 질의](../../ontology/queries/hswm_w_syntax_2026-12-09/matched-effects.rq)

각 평가 프로세스는 자기 r24의 내용과 저널 머리를 확인하고 25개 입력을 처리했다. 공통 초기 8회를 포함해 격리 W 반영은 40회, 새 모델 호출과 공유 W 쓰기는 0회다. 수집 예산이 같은 것은 **상위 슬롯 수, 구문 판정 수, W 반영 수**다. 훈련 중 첫 위임은 각 조건의 현재 W가 골랐다. 이번 16행에서는 첫 위임이 16/16 일치했고, 첫 슬롯의 보상 합도 11/16으로 같았다. 두 슬롯의 합은 반복 22/32, 상보 16/32였다. 같은 추적에서 얻는 보상을 두 배로 기록한 반복 조건의 훈련 총점과 다음 평가의 정확도는 따로 해석한다. 결과는 고정된 보관 예측에서 피드백 배분을 바꾼 효과다. 앞선 분석에서 사용한 두 평가군을 다시 썼고, 새 도메인에서의 일반화와 새 하위 모델을 실행했을 때의 비용·성과는 아직 미측정이다.

`hswm-workspace query w-syntax matched-decision`은 성자의 사전 기준을 읽어 회복·회귀·고정 위임 우위를 실제 짝으로 판정한다. `matched-learning`은 성령의 관측 경로에서 두 슬롯의 실행 ID, 하위 추적, 같은 구문 관측, 부모와 후속 W를 조회한다. `matched-effects`는 출처별 분모와 두 구문 목표를 포함한 16개 대조를 반환한다. 첫 두 네이티브 추적 중 하나가 빠지거나 재사용되면 정책판을 반영할 수 없다. 같은 원문에서 같은 첫 위임을 골랐어도 다른 실행 쌍의 둘째 슬롯으로 대체하면 거부된다. [반영 계약](../operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md#같은-입력에서-두-위임의-이진-피드백-반영) · [원자료 대조와 오류 주입](../../_research/w_recovery_causality_v1/check_matched_feedback.py)

공개 자료로 재검산할 때는 Node v24.20.0, TypeScript 5.9.3 및 빌드된 HSWM 실행기를 사용한다. 새 실행에는 POSIX 하드링크를 지원하는 실험 전용 경로가 필요하다. 원 저널 아카이브의 SHA-256은 `a1f0ac4fc02eab41071021df5a34307b5531837ae5a3c2a38fe3cb29a8491bec`이다. 관리자는 검산 명령에 원 저널의 `--stores`를 추가해 실제 응답·전송 바이트, 두 슬롯의 수치 갱신, 정책의 내용 지문을 독립 확인할 수 있다.

```sh
python3 -B _research/w_recovery_causality_v1/check_matched_feedback.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/matched_feedback.py --cache "$WORK/source-cache" --stores "$WORK/new-matched-journals" > "$WORK/matched.jsonld"
```

## 상위 W가 요청 목표를 수치 입력으로 읽게 한 대조

직전 시험에서는 상보 위임이 ES 모듈 정답을 늘리는 동시에 같은 파일의 CommonJS 정답을 줄였다. 이번에는 두 목표를 모두 훈련한 하나의 W가 같은 원문에서 목표에 맞게 선택을 바꾸는지 물었다. 상위 정책 학습·평가에 쓰지 않았던 Test262 import 파일 10개를 원 보고서에서 조건에 맞게 모두 골라 **목표별 채점 전에** 원문과 하위 예측을 고정했다. 기존 export 10개와 Node.js 15개는 이전에 본 평가군으로 따로 집계했다. 하위 예측은 보관된 실제 응답이다. [사전 설계](../../_research/w_recovery_causality_v1/goal-conditioning-protocol.md) · [고정한 import 파일과 두 하위 예측](../../evidence/hswm_w_causality_2026-12-09/d7faf189c6ff5d9cd8d4f6623418452cb3c6cb03bf018da0ecc4cad4f4e0bf1d.json)

두 조건은 같은 r8 저널에서 분기했다. 같은 16파일에 두 목표를 번갈아 제시했고, 목표 사건마다 두 위임을 한 번씩 실행해 한 관측으로 보상했다. 원문 특징·후보·탐색과 반영 예산은 같았다. 실제 요청 목표는 양쪽 사건에 들어갔다. W의 마지막 수치 좌표만 가린 조건에서는 0, 목표를 읽는 조건에서는 CommonJS −1·ES 모듈 +1이었다. 각 조건이 32회 반영해 r40에 도달했다. 평가 때에는 새 프로세스가 35파일을 목표별로 한 번씩 처리했고, 두 목표에서 자기 조건의 같은 r40과 저널 머리를 읽었다. [정책판의 필드로 인코딩하는 네이티브 계약](../operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md#현재-정책에-선언한-사건-필드로-w-입력-만들기)

| 평가군 | 목표 가린 W · 두 목표 모두 정답 | 목표 읽은 W · 두 목표 모두 정답 | 목표별 고정 위임 · 두 목표 모두 정답 | 두 하위 예측으로 가능한 최대 |
|---|---:|---:|---:|---:|
| 새 Test262 import | 1/10 | 1/10 | 1/10 | 1/10 |
| 기존 Test262 export | 4/10 | 4/10 | 0/10 | 10/10 |
| 기존 Node.js | 7/15 | 7/15 | 7/15 | 15/15 |

우측 상한은 각 파일·목표의 정답을 미리 알고 두 하위 예측 중 맞는 것을 고를 때의 값이다. 훈련으로 선택한 기준선은 CommonJS에서 두 위임 모두 8/16이어서 사전 동점 규칙에 따라 bias를, ES 모듈에서는 bias 11/16·contextual 5/16이어서 bias를 사용했다.

**새 import 평가에서는 하위 예측이 가능한 정답 범위를 제한했다.** 두 위임이 10개 모두에서 같은 예측을 냈다. 목표를 읽은 W는 CommonJS 10/10, ES 모듈 1/10이었다. 서로 반대 정답을 요구한 9개에서는 어느 위임도 ES 모듈 쪽을 맞히지 못했다. 두 원 보고서로 나눈 동시 정답은 1/6과 0/4였다. 목표 가림 대비 회복 0·회귀 0이었고 고정 위임 기준과도 동률이어서 주판정은 `HOLD`다. [판정 SPARQL](../../ontology/queries/hswm_w_syntax_2026-12-09/goal-decision.rq) · [두 위임의 정답 범위](../../ontology/queries/hswm_w_syntax_2026-12-09/goal-support.rq)

**기존 평가군에서는 올바른 위임이 있어도 상위 선택이 바뀌지 않았다.** 기존 export와 Node.js의 모든 파일에서 두 위임 중 적어도 하나가 각 목표의 정답을 냈다. 목표를 읽은 W의 `contextual − bias` 점수 차이는 같은 파일에서 ES 모듈로 바꾸면 약 0.364 줄었지만, 25파일 모두 순위가 유지됐다. 가린 조건에서는 동일 파일의 두 점수가 바이트에 기록된 값까지 같았다. 판본 반영과 입력 소비는 확인됐다. 목표 좌표 하나로 위임 선택이나 정답이 회복된 사례는 이번 평가에 없었다. 다음 대조에서는 하위 후보가 적어도 한 목표의 정답을 전혀 제공하지 못한 사례와, 정답을 제공했어도 상위가 선택하지 못한 사례를 구분해야 한다.

공개 영수증은 초기 학습 8회·적응 반영 64건, 평가 읽기 140건, 실제 구문 검사 118회를 담는다. 새 모델 호출·공유 W 쓰기는 각각 0회였다. 초기 시도에서 CommonJS로 채점한 관측의 평가기 이름에 `module`이 남은 것을 발견해 중단했다. 그 저널은 분석에서 제외했다. 수정 실행에서는 매 관측 객체의 평가기·목표·사건 지문을 확인한 후 새 저장소에서 진행했다. 목표별 결과는 상위 선택의 두 파서 환경에 한정되며 다른 분야 전이는 미측정이다. [표준 그래프 영수증](../../evidence/hswm_w_causality_2026-12-09/e6a88583a17b9bf5127189aaf4ea732dedc6e3e4c96bc473cdefaf8ff687f100.jsonld) · [네이티브 그래프](../../ontology/development/HSWM_GOAL_CONDITIONING_2026-12-10.v1.json)

`hswm-workspace query w-syntax goal-decision`은 새 파일의 주판정, `goal-scores`는 두 목표의 개별·동시 정답, `goal-support`는 하위 예측 상한과 위임이 바뀐 수를 반환한다. `goal-learning`, `goal-readback`, `goal-baseline`은 관측·정책판·기준선 선택을 확인한다. 아래 첫 명령은 공개 원문을 재수집해 그래프·수치 결과와 대조하고, 둘째 명령은 새로운 실행 ID로 격리 실험을 반복한다. 원 저널을 보유한 관리자는 첫 명령에 `--stores`로 원 네이티브 저장소를 넘겨 전체 요청·응답·피드백 원 객체도 검증할 수 있다. 관리 아카이브 SHA-256은 `9a33cfb53508cc103d7bf115cac6fea579942fbe6a0e5127f29930c611d0332a`이다.

```sh
python3 -B _research/w_recovery_causality_v1/check_goal_conditioning.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/goal_conditioning.py --cache "$WORK/source-cache" --stores "$WORK/new-goal-journals" > "$WORK/new-goal-result.jsonld"
```

W 연구 저장소에서도 위 HSWM 판본의 JSON-LD를 직접 읽을 수 있다. `python3 w-effect/read.py goal-results --hswm "$HSWM"`는 같은 파일·같은 정책 지문인 CommonJS와 ES 모듈 요청을 짝지어 세 평가군의 정답을 다시 계산한다. [W 연구 홈의 결과와 조회기](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/1ddf3729d342a553cef9816972e6513a723c03eb) · [연구 모듈에 보관된 출처 원문](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/blob/1ddf3729d342a553cef9816972e6513a723c03eb/.research/records/hswm-w-goal-conditioning-20261210/WHAT_IS.source)

## 구문 목표를 실제 하위 위임에 전달한 인과 대조

상위 W가 목표를 읽은 앞선 실험은 하위 위임이 과거에 반환한 예측을 사용했다. 하위 구현을 확인하자 `importInCjs`, `exportInCjs`, `returnInEsm`은 **파일을 어떤 확장자로 저장했는지**에서 계산됐다. 이번에는 원래 학습 코드를 새로 빌드해 두 하위 W를 재구성했다. 훈련 12파일에서 여덟 규칙 조합을 각각 실행한 96개 추적과 12개 독립 구문 관측이 실제 반영의 근거였다. bias와 contextual이 같은 훈련 근거를 사용했고, 각자의 r1을 새 프로세스에서 읽었다. [사전 계획](../../_research/w_recovery_causality_v1/lower-goal-protocol.md) · [훈련과 규칙 선택의 원 코드](https://github.com/gj3447/HSWM/blob/688712703fce15a7030d4caffb7d663617d4d2ac/tests/effect-runtime/semantic-context-topology.test.ts)

평가에서는 원문·요청 목표·두 W 판본·유한 규칙을 고정했다. 대조군은 원래 지정된 파일 목표로 세 신호를 계산했고, 처치군은 해당 요청의 목표로 계산했다. 각 조건에서 20파일 × 2목표 × 2위임을 실행했다. 구문 정답은 예측 뒤에 Node v24.20.0의 독립 문법 검사로 얻었다. 지정 목표가 실제 요청 목표와 같은 경우 원 자료 40개(파일·위임 쌍)의 예측이 재현됐다. 새 저널의 실행 ID와 지문은 이번 재구성에서 생성됐다. [새 평가 원문·기존 추적](../../evidence/hswm_w_causality_2026-12-09/389bab481d473c95f1dfbcbd78c9f1c17379e23561072cc184cd045f371cbaa6.json) · [새 학습·정책·실제 wire JSON-LD](../../evidence/hswm_w_causality_2026-12-09/279b8e290bba82e4e3d264bc8e5d140e81f1bc0e3c98f5598d4590911f3895cb.jsonld)

| 두 목표를 모두 맞힐 수 있던 파일 | 파일 지정 목표 | 실제 요청 목표 | 회복 | 회귀 |
|---|---:|---:|---:|---:|
| 앞선 상위 실험의 import 10개 | 1/10 | 9/10 | 9 | 1 |
| 상위 실험과 원문이 겹치지 않는 return 10개 | 0/10 | 3/10 | 3 | 0 |

이 표의 종점은 각 목표에서 올바른 하위 후보가 적어도 하나 있는가이다. 두 하위 위임은 이번 표본에서 같은 예측을 냈으므로 개별 위임의 두 목표 정답 수도 표와 일치했다. 실제 목표를 사용했을 때 import의 CommonJS 정답은 10/10, ES 모듈 정답은 9/10이었다. 새 return 평가군에서는 각각 10/10과 3/10이었다. **입력을 고치자 종전 하위 후보가 제공하지 못한 import 아홉 건의 정답이 생겼다.** 반면 for 문의 본문 위치에 정적 import가 있는 한 파일은 두 목표 모두에서 거부돼야 했다. 하위 규칙이 ES 모듈에서 이를 허용해 1건 회귀했다. return의 줄 시작 신호도 return이 함수 내부에 있는지 구별하지 않는다. [회귀한 원본](https://github.com/tc39/test262/blob/ebf6ae620a0f292b4845cd4099cb9096735e64ae/test/language/module-code/parse-err-decl-pos-import-for-let.js)

성자가 정한 회귀 0건 기준과 단순 규칙 우위 기준을 모두 충족하지 못했다. 새 return 파일에서 두 학습 정책과 세 신호를 직접 적용하는 기준 모두 3/10이었다. 판정은 `HOLD`로 보존했다. 두 과제의 파일은 역사적 연구에서 하위 평가에 쓰였으며, 모든 자바스크립트나 자연어 과제의 성능을 추정하는 표본은 아니다. 상위 W의 새 반영과 새 언어 모델 호출, 공유 W 쓰기는 각 0회다.

`query w-syntax lower-goal-coverage`는 두 후보가 제공한 정답의 범위와 회복·회귀, `lower-goal-effects`는 각 위임과 단순 규칙, `lower-goal-reads`는 소스별 하위 W와 두 실제 추적, `lower-goal-decision`은 사전 기준의 판정을 반환한다. 연구 실행기는 고정 Git 소스를 꺼내 원래 훈련 하네스에 관측용 출력과 저널 보관 단계만 붙인다. 새 응답은 고정 유한 규칙의 표를 해석한 결과다. [역사 판본 확보 및 실행](../../_research/w_recovery_causality_v1/lower_goal.py) · [요청 목표 결속](../../_research/w_recovery_causality_v1/lower-goal-event.mjs) · [원 객체 및 표준 그래프 검사](../../_research/w_recovery_causality_v1/check_lower_goal.py)

공개 자료 재검산에는 HSWM과 Node v24.20.0이 필요하다. 새 학습 실행에는 같은 패키지 lockfile의 설치 의존성, 빌드 가능한 `6887127` Git 객체와 POSIX 하드링크가 지원되는 전용 실험 경로를 사용한다. 관리자 원 저널의 압축 파일 SHA-256은 `59e262ae0ee57cdc9b71e58a47270b41c8962e5c065ef719dc9b22724a04f9c7`이다.

```sh
python3 -B _research/w_recovery_causality_v1/check_lower_goal.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/lower_goal.py --cache "$WORK/source-cache" --output "$WORK/new-lower" > "$WORK/new-result.jsonld"
```

## 하위 규칙이 선언과 return의 위치를 읽게 한 대조

직전 실험은 요청 목표를 하위 W에 전달해도 `for`문 본문의 정적 import를 허용했다. 함수 안에서 실행되는 return도 모듈 최상위의 return과 같은 신호를 만들었다. 이번에는 **같은 r1 저널 두 개**를 다시 열고, 요청 목표와 규칙을 고정한 상태에서 세 입력 표현을 비교했다. 줄 시작 방식은 앞선 실행과 같은 신호를 쓰고, 노드 방식은 JavaScript 구문 트리에서 import·export 선언과 return 문을 찾는다. 위치 방식은 같은 노드를 보면서 정적 선언이 모듈 최상위에 있는지, return이 함수 본문이나 클래스 정적 초기화 블록에 속하는지도 전달한다. 파서 진단과 Node의 정답은 입력에 제공하지 않았다. [사전 계획](../../_research/w_recovery_causality_v1/syntax-scope-protocol.md) · [위치 특징 추출기](../../_research/w_recovery_causality_v1/structural-syntax.mjs)

| 두 구문 목표를 모두 맞힐 수 있는 파일 | 줄 시작 | 구문 노드 | 노드와 위치 | 위치 vs 줄 시작 회복 / 회귀 |
|---|---:|---:|---:|---:|
| 새 평가 import 6개 | 5/6 | 5/6 | 6/6 | 1 / 0 |
| 새 평가 return 6개 | 4/6 | 4/6 | 6/6 | 2 / 0 |
| 기존 진단 import 10개 | 9/10 | 8/10 | 10/10 | 1 / 0 |
| 기존 진단 return 10개 | 3/10 | 3/10 | 7/10 | 7 / 3 |

**새 12파일에서 위치를 반영해야 추가로 맞힌 파일이 세 개 있었다.** 줄 시작 및 노드 방식 각각을 기준으로 9/12→12/12, 회복 3·회귀 0이었다. 새 평가에는 앞선 문제가 있던 파일과 다른 `for-of`문 본문 위치의 정적 import가 들어 있었다. 이전 실험의 for 문 사례도 별도로 회복했다. 두 학습 하위 정책은 각각 12/12였고 같은 위치 신호에 세 규칙을 직접 적용해도 12/12였다. 성자의 두 판정은 **위치 기여 SUPPORTED, 학습 선택의 추가 우위 HOLD**였다. [고정한 새 원문](../../evidence/hswm_w_causality_2026-12-09/f22e69022e8f65919026fdb9a5d240735029bf700d8cac7b941a417f987ccb03.json) · [판정 SPARQL](../../ontology/queries/hswm_w_syntax_2026-12-09/scope-decision.rq)

기존 20개에서는 줄 시작 기준보다 8개를 회복하는 동시에 3개를 잃어 12/20→17/20이었다. 세 회귀의 함수 내부 return은 모듈에서도 허용되지만 다른 문법 조건이 파일 전체를 거부했다. Node의 모듈 검사에서 한 파일은 엄격 모드의 `with`문, 두 파일은 `arguments` 바인딩으로 오류가 났다. 줄 시작 방식은 이 세 파일을 우연히 거부했고, 위치 방식의 세 신호로는 그 오류를 예측하지 못했다. 이 때문에 새 표본의 12/12를 일반적인 JS 구문 판정 성능으로 확대할 수 없다. [개별 선언 위치·요청·실제 응답 JSON-LD](../../evidence/hswm_w_causality_2026-12-09/3638c251bcb12efd3465cefee49ba0acd2e4f37a190a12c2b84ba7987cabdbf7.jsonld)

384개 하위 응답은 새 프로세스 12개가 같은 두 W와 저널 머리를 읽어 생성했다. 독립 Node 구문 검사는 64회, 새 학습·언어 모델 호출·공유 W 쓰기는 0회였다. 원 저널의 훈련 근거·수치와 새 요청에 실제 제시된 유한 규칙표·출력·지문을 대조했다. 처음 원 저널을 복사할 때 Python 압축 해제가 읽기 전용 객체의 모드를 `0400`에서 `0600`으로 바꿔 네이티브 저장소가 거부했다. 경로 안전 검사를 유지하며 보관한 파일 모드와 내부 하드링크를 보존해 다시 열었다. 실패한 실행은 표의 분모에 포함하지 않았다.

`hswm-workspace query w-syntax scope-scores`는 정책·단순 규칙별 성적, `scope-coverage`는 하위 후보의 정답 가능 범위를 문항 단위로 짝짓고 `scope-decision`은 두 사전 판정을 독립적으로 계산한다. Node v24.20.0과 TypeScript 5.9.3 환경에서 아래 첫 명령은 공개 원문을 받아 두 목표의 판정을 다시 측정하고, 실행 추출기와 독립된 부모 링크 순회로 기록된 노드·위치·입력 신호를 검증한다. 관리자는 압축을 푼 원 보관소 경로를 `--private-root`로 추가해 384개의 네이티브 trace·wire·유한표 응답을 재검산할 수 있다. 보관소 SHA-256은 `6d94b0ab7c5247527583011ec9cc6d6005bfd23266cf946731cc6ea3f29e0bac`이다. 새 하위 실행은 앞 실험의 고정 원 저널을 `--archive`로 제공하거나 `lower_goal.py`가 새로 학습한 handoff를 `--rebuilt`로 제공해 실행한다.

```sh
python3 -B _research/w_recovery_causality_v1/check_syntax_scope.py --cache "$WORK/source-cache" --fetch
python3 -B _research/w_recovery_causality_v1/syntax_scope.py --cache "$WORK/source-cache" --archive "$LOWER_ARCHIVE" --output "$WORK/new-scope" > "$WORK/new-scope.jsonld"
```

W 연구 저장소의 `python3 w-effect/read.py scope-results --hswm "$HSWM"`는 위 JSON-LD를 고정 HSWM Git 판본에서 읽어, 파일별 두 목표의 실제 하위 응답과 직접 규칙의 점수를 짝지어 재계산한다. 독립 조회 12행이 HSWM 원자료와 일치했다. [W 연구 홈과 원자료 조회기](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/8720f4e88b48a8ae75153b1767bda406886fb90b) · [연구 원문](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/blob/8720f4e88b48a8ae75153b1767bda406886fb90b/.research/records/hswm-w-lower-scope-20261210/WHAT_IS.source)

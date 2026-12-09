# HSWM의 성자와 성령

HSWM에서 무엇을 근거로 진행·보류할지는 **성자**의 그래프 프로그램이 정한다. **성령**의 콘트롤러는 허용된 연산을 수행하고 모니터는 어느 입력과 판본에서 무엇이 일어났는지 돌려준다. **성부**의 실행 구조는 프로그램판을 읽고 허용된 도구를 호출해 결과를 전달한다. 세 역할의 식별자는 각각 `bhgman:trinity:son`, `bhgman:trinity:spirit`, `bhgman:trinity:father`다. [사용자 원문의 삼위 구분](https://github.com/gj3447/bhgman/blob/28d282be9467a98c868452a7350ba7b2a45cb43c/provenance/20261203-trinity-user.txt) · [그래프가 프로그램이라는 원문](https://github.com/gj3447/bhgman/blob/28d282be9467a98c868452a7350ba7b2a45cb43c/provenance/20261203-hswm-graph-is-code-user.txt) · [소유 그래프](https://github.com/gj3447/bhgman/blob/28d282be9467a98c868452a7350ba7b2a45cb43c/graph/trinity-domain.ttl)

## 동작하는 경로

`native-choice`는 이미 관측한 W 보상 개입을 같은 행동 이력에서 재생해, 보상 계수를 복원했을 때 원 선택이 돌아오는지 판단한다. 실행기는 [성자의 그래프](../../ontology/development/HSWM_BHGMAN_TRINITY.v1.json)를 SHACL로 검사한 뒤 등록된 SPARQL 질의의 조건을 실행 가능한 비교식으로 읽는다. 그래프에서 사용자별 명령이나 셸 코드를 공급할 수 없다. [프로그램 질의](../../ontology/queries/hswm_bhgman/program.rq) · [역할·도구 소유 제약](../../ontology/queries/hswm_bhgman/shapes.ttl)

| 역할 | 책임 | 이 경로의 입출력 |
|---|---|---|
| 성자 | 도메인, 관측 항목, 비교식, 진행·보류 기준을 소유한다. | 평가 사례 수, 보상에 따라 달라진 선택 수, 복원 뒤 실제 과거 선택과 일치한 수를 기준과 비교한다. |
| 성령 · 콘트롤러 | 로컬에서 보상과 W 계수를 조작한다. | 고정된 18개 행동에 관측 보상과 영 보상을 적용하고, 계수만 복원한 판본을 포함해 같은 평가 계획에서 도구를 다시 선택한다. |
| 성령 · 모니터 | 실행 출력의 내용과 범위를 확인한다. | 참조 영수증의 계산 모듈 3개, W 갱신 이력·종단 판본, 문항·계획·추적 지문을 대조한 뒤 이번 실행의 선택에서 건수를 센다. 명령 성공만으로는 관측이 완성되지 않는다. |
| 성부 | 판본, 허용 기능, 시간·출력 한도와 실패 처리를 집행한다. | 작업은 메모리 재생으로 제한된다. 관측에 실패하면 `RECHECK`, 조건을 평가한 경우에는 `PROCEED` 또는 `HOLD`를 돌려준다. |

성자와 성령의 접점인 **자이로**에는 도구가 받는 입력, 반환하는 관측, 실행 효과와 기술적 한계를 둔다. 예컨대 ‘선택이 적어도 몇 건 바뀌어야 하는가’는 성자의 `threshold`다. 모니터는 그 문턱에 관계없이 같은 측정값을 낸다. 판정 결과에는 사용한 프로그램 SHA-256, 참조 자료 SHA-256, 이번 출력 SHA-256, 실제 관측과 각 기준의 충족 여부가 함께 있다. [자이로 원문](https://github.com/gj3447/bhgman/blob/28d282be9467a98c868452a7350ba7b2a45cb43c/graph/gyro.ttl)

## 헌법에서 도달하는 경로

헌법의 평가·실현 모듈(`constitution-assurance`)에서 `bhgman`으로 이동하고, `contract` 질의로 성자가 지정한 원자료 UID와 지문을 찾을 수 있다. 이전 실험의 인과 대조는 학습 모듈(`constitution-learning`)에서 `w-effect`, `w-causality`로 이어진다. 각 `follow`가 반환하는 `next.sha256`을 다음 호출의 `--sha256`에 주면 선택한 판본의 경로를 재현한다.

## 실행과 결과 범위

네이티브 패키지를 빌드한 HSWM 체크아웃에서 실행한다. `--hswm`은 원 보관 자료와 빌드된 네이티브 W 런타임을 가진 신뢰된 로컬 체크아웃이다. 프로그램과 보관 자료가 같은 체크아웃이면 생략할 수 있다.

```sh
src/hswm/effect-runtime/bin/hswm-workspace query bhgman contract
src/hswm/effect-runtime/bin/hswm-workspace query bhgman program
src/hswm/effect-runtime/bin/hswm-bhgman run native-choice --checkout . --hswm "$HSWM"
```

원 프로그램은 평가 6건, 보상에 따른 선택 변화 1건 이상, 원 선택과 일치하는 복원 6건을 요구한다. 이 기준은 과거 보상 효과를 재현하는 공학적 판정에 쓴다. 새 모델 호출, 공유 정책 반영, 새로운 분야에서의 효능은 이 실행의 종점에 포함되지 않는다. 다른 도메인의 판단 프로그램을 추가할 때도 프로그램 소유자·적용 범위·도구 입출력·관측의 출처를 함께 결속한다. 현재 호스트가 제공하는 실행 기능은 이 W 재생과 관측이다. [W 인과 실험의 원자료와 한계](../research/HSWM_W_CAUSALITY_2026-12-09.md)

## 판정에 사용한 원자료 확인

실행기는 선택한 프로그램의 `USES_KNOWLEDGE` 관계로 원자료 노드 하나를 찾는다. `hswm-workspace read`와 실행기는 같은 규약으로 그 노드의 저장소 상대 경로, 번들의 자료 결속, 실제 바이트의 SHA-256을 확인한다. 실행 결과의 `referenceRead`에 근거 UID·경로·바이트 수·지문이 있다. 여섯 사례의 원자료는 14,728바이트다. 권한은 성자 프로그램과 성령의 허용된 기능에 그대로 따른다.

```sh
src/hswm/effect-runtime/bin/hswm-workspace read bhgman --uid sym:Concept:hswm-bhgman-reward-rescue
```

같은 파일을 새 경로에 등록하고 원래 경로를 비운 대조에서도 실행기는 새 위치를 기록했고, 관측·판정·제어기 출력 지문은 원 실행과 일치했다. 이 결과는 이 프로그램의 입력 선택과 실제 읽기를 결속한다. 영속 W 갱신, 새 모델 실행, 새 문서 전이는 각각 별도의 검증 대상이다.

## 프로그램판 교체 대조

| 같은 보관 입력의 실행 | 성령이 돌려준 관측 · 사례/변화/복원 | 성자의 판정 |
|---|---|---|
| 원 프로그램 · 변화 1건 이상 | 6 / 4 / 6 | 진행 |
| 변화 기준만 5건 이상으로 변경 | 6 / 4 / 6 | 보류 |
| 원 프로그램판 복원 | 6 / 4 / 6 | 진행 |
| 보관 입력을 사용할 수 없음 | 관측 없음 | 재검 |

세 성공 호출의 원출력 SHA-256은 모두 `87208849cb098774d7b1a54b44e8e1d1eb55e8737637ee0de252ebcf6d81c0d7`였다. 기준을 바꾼 것은 역할 분리 동작을 시험하기 위한 임시 프로그램판이다. 판단 담당 또는 도메인 기준의 소유자를 성령으로 바꾼 두 사례는 호출 전에 거부됐다. [실제 CLI로 대조를 재현하는 검사](../../_research/w_recovery_causality_v1/check_bhgman.py)

## 판정 경로 점검 · 2026-12-09

변화 기준을 5건으로 둔 시험에서 그 기준의 적용 범위를 지우자, 이전 구현은 남은 두 기준만 읽어 `PROCEED`를 반환했다. 현재 실행기는 등록된 프로그램 UID에서 출발해 `REQUIRES` 대상 하나하나를 질의의 지표·비교식·문턱과 대조한다. 등록 이름이 겹치거나 필수 기준이 누락되면 도구를 실행하기 전에 거부한다.

같은 여섯 문항의 선택을 그대로 두고 참조 영수증의 네이티브 모듈 지문 하나만 바꾸는 대조도 수행했다. 이전 모니터는 6 / 4 / 6을 반환했다. 현재 모니터는 도구가 종료 코드 0으로 끝나도 `RECHECK`와 판본 불일치 사유를 돌려준다. 세 계산 모듈 지문과 보상·부모·자식 W의 순서 있는 기록이 일치한 경우에만 선택 수를 성자에게 전달한다. 이 검사의 코드 판본 범위는 영수증에 명시된 세 모듈이다.

성부·성자·성령의 소유 선언 판본과 SHA-256도 비행기맨 아틀라스의 고정 판본과 각각 대조했다. [위격별 소유 선언](https://github.com/gj3447/bhgman/blob/28d282be9467a98c868452a7350ba7b2a45cb43c/graph/research-atlas.json#L1356-L1370) · [프로그램·모니터 회귀 검사](../../tests/effect-runtime/bhgman-program.test.ts)

## 성자의 판정과 성령의 관측 실패 전달

성자의 프로그램을 읽거나 성령의 관측을 검증할 때, 네이티브 CLI는 실패 사유를 Effect 값으로 받는다. 원자료와 네이티브 모듈의 판본이 다르면 모니터는 관측값을 비우고 `RECHECK`를 돌려준다. 프로그램 그래프에는 판단 모듈과 이를 호출하는 실행기 소스의 SHA-256을 함께 기록했다. [직전 프로그램판](https://github.com/gj3447/HSWM/blob/c664425/ontology/development/HSWM_BHGMAN_TRINITY.v1.json) · [현재 프로그램](../../ontology/development/HSWM_BHGMAN_TRINITY.v1.json)

관리자 보관본의 고정 행동을 실제 CLI로 재생했을 때 여섯 사례 중 보상에 따라 선택이 바뀐 사례는 네 건, 원래 선택이 복원된 사례는 여섯 건이었다. 성자의 변화 기준 1건에서는 `PROCEED`, 같은 관측에 기준만 5건으로 바꾸면 `HOLD`, 원 프로그램을 복원하면 다시 `PROCEED`였다. 참조 모듈의 지문 변경과 보관본 누락은 각각 `RECHECK`였고, 판정·소유 역할 뒤집기와 필수 기준 누락·중복 프로그램명은 실행 전에 거부됐다. 이 재생의 새 모델 호출과 공유 W 쓰기는 0회였다. [재현 검사](../../_research/w_recovery_causality_v1/check_bhgman.py)

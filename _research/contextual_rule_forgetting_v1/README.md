# 규칙 원문을 보존하는 문맥별 W 약화

2026-12-11 사용자 방향을 국소적으로 시험한다. 규칙 본문과 역할·예외는 지속 그래프의 판본으로 보존하고, 결과를 받은 문맥에서 그 규칙을 활성화하는 연결의 세기를 갱신한다. 비교 대상인 Claude Code의 스킬 제거 실험은 지침의 기여를 확인하는 대조로 쓸 수 있다. 운영 원문을 보관하고 일시적으로 활성화만 끄는 방식으로도 같은 질문을 시험할 수 있다. [HSWM의 국소 활성화](../../docs/canon/hswm/activation.md) · [결과 기반 학습](../../docs/canon/hswm/learning.md)

## 측정 전 예측과 반증 조건

같은 원문을 가진 규칙 두 개를 두 문맥에서 선택한다. legacy 규칙은 legacy 필드를, current 규칙은 current 필드를 읽는다. 원문·실행 연산·역할은 시험용 소유자의 durable graph에 넣는다. 네트워크 없는 실행 어댑터가 실제 선택된 규칙을 적용한다. 채점자는 입력을 만들 때 보관한 정답 문자열과 실행 결과를 비교한다. HSWM v1 disjoint ridge의 문맥별 예측 평균을 이번 활성화 W의 수치 지표로 쓴다. 사용자 정전의 일반 Semantic Weight는 문맥·역할을 가진 전이 성향을 뜻한다.

- 서로 직교하는 두 문맥을 사용한다. 각 문맥에서 양쪽 필드가 모두 있는 입력 세 건을 EXPLORE(α=3)로 실행한다. 동점 우선순서는 legacy, current다. 같은 초기 상태를 학습군과 동결군에 복사한다.
- 신문맥에서 legacy 필드가 없는 입력 두 건을 같은 순서로 제시한다. 두 군 모두 실제 출력으로 채점한다. TRAIN은 기존 owner 경로에서 판본을 추가하고 AUDIT은 같은 관측을 얻되 정책을 동결한다. 한 번도 실행하지 않은 행동에 보상을 넣지 않는다.
- 사전 예측은 신문맥 legacy의 평균이 2/3 → 1/2 → 2/5로 내려가고, 경쟁 current는 1/2로 유지된다는 것이다. 구문맥의 legacy 평균과 선택은 유지돼야 한다. 새 프로세스에서 처음 보는 신·구 입력을 제시해 실행 결과까지 확인한다.
- 정책의 한 후보 통계만 부모와 자식 사이에서 맞바꾼 사본으로 충분성·복원 대조를 한다. 원문 바이트, 다른 후보 통계, 인코더, 사건, 실행 코드, 동점 처리는 고정한다. 이 개입은 메모리에서만 수행한다. 어느 대조든 반대로 나오면 이 설정의 인과 설명을 기각한다.
- 과거 판본을 다시 열어 원문·선택·관측·피드백·판본 연결을 조회한다. 과거 조회가 현재 선택을 되돌리거나 원문이 바뀌었으면 보존 조건을 충족하지 못한다.

## 실행과 해석

공통 초기 그래프에 `legacy`와 `current` 규칙 원문을 한 번씩 넣었다. 각 규칙에는 주체·문맥·실행할 필드·필드 누락 예외를 명시한 네 역할이 있다. `CONTEXT_ID`로 두 문맥을 인코딩하고, `executeActivationLoop`로 선택된 규칙의 필드를 읽어 독립 정답과 비교했다. 양쪽 분기 모두 같은 두 신문맥 입력에서 legacy를 선택해 두 번 실패했다. TRAIN 쪽에서만 소유자가 판본을 승인했다.

| 판본과 조건 | 신문맥 legacy | 신문맥 current | 구문맥 legacy | 신문맥 탐침 선택 |
| --- | ---: | ---: | ---: | --- |
| 공통 초기 r6 | 2/3 | 1/2 | 2/3 | legacy |
| 실패 1건 학습 r7 | 1/2 | 1/2 | 2/3 | legacy (두 수치가 반올림상 같음) |
| 실패 2건 학습 r8 | 2/5 | 1/2 | 2/3 | current |
| 같은 실패 2건을 감사한 동결군 r6 | 2/3 | 1/2 | 2/3 | legacy |

r7에서 실제 부동소수점 값은 legacy 0.5와 current 0.49999999999999994였다. 표의 분수는 해석값이다. 처음 보는 신문맥 입력에서 학습군만 정답을 냈고 구문맥에서는 둘 다 성공했다. 자식 정책 사본에서 legacy 통계만 부모 것으로 바꾸면 신문맥의 선택이 legacy로 돌아왔다. 역방향으로 같은 통계를 이식하면 부모 사본도 current를 골랐다. 실제 갱신에서 변한 수치 통계는 해당 후보의 신문맥 관측 누적량이고, 구문맥 좌표와 경쟁 후보의 통계는 같았다. 이는 이 결정적 선택기의 인과 대조다. 특징을 공유하는 임의의 인코더에서 문맥 간 간섭이 사라진다거나 시간이 흐르기만 해도 규칙이 약해진다는 결론은 여기서 나오지 않는다.

각 분기의 사용 11건은 초기 학습 6건, 교정 2건, 보류 입력의 감사 2건, 평가 미상 1건이다. 공통 초기 6건은 같은 실행이다. 응답을 보존한 요청과 학습 근거, 0점과 미측정, 선택에 쓰인 판본과 갱신된 판본을 구별했다. 규칙을 덜 골라도 전체 원문과 예외는 계속 읽혔다. 운영 저장소의 접근권한·일반화·서비스 배포는 측정하지 않았다.

## 재현과 조회

HSWM의 잠긴 Node/Effect 의존성을 설치한 체크아웃에서 아래 명령을 실행한다. `run`은 새 디렉터리만 사용한다. 각 분기의 학습·후속 실제 실행·판본 읽기는 별도 프로세스에서 수행한다. 성공 시 파일 저장소, 전체 호출 영수증 인덱스, 두 개의 JSON-LD 그래프가 생성된다. [기본 과거 판본 API와 문맥 인코더](../../docs/agent-rules/CONTEXTUAL_FORGETTING.md) · [추가된 그래프와 영수증 조회 사용법](../../docs/operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md#규칙-최적화와-망각)

```sh
npm --prefix src/hswm/effect-runtime run build
node _research/contextual_rule_forgetting_v1/study.mjs run /absolute/path/to/new-study
python3 _research/contextual_rule_forgetting_v1/check_graph.py /absolute/path/to/new-study
```

검사에는 RDFLib와 pySHACL이 필요하다. 보존한 [실행 그래프](evidence.ttl)는 체크아웃만으로 읽을 수 있다. [문맥별 W와 원문 해시](weights.rq), [무엇을 실행했고 어떤 관측으로 무엇이 바뀌었는가](history.rq)를 각각 로컬 SPARQL로 조회한다. `ContextualWeight.selected`는 해당 판본을 지정한 탐침에서 산출한 선택이고, `Execution`은 실제로 수행한 선택이다. `Feedback`은 부모 상태의 실행을 채점한 뒤 승인된 자식 판본에 연결된다. `AssessedUse`는 판본을 바꾸지 않은 평가다. 조회 빈도가 낮아져도 원문과 실패 이력의 식별자는 보존한다.

```sh
python3 _research/contextual_rule_forgetting_v1/check_graph.py _research/contextual_rule_forgetting_v1/evidence.ttl
river-graph rdf-query --input _research/contextual_rule_forgetting_v1/evidence.ttl --query _research/contextual_rule_forgetting_v1/history.rq --engine oxigraph
```

기준 실행 RDF의 SHA-256은 `69f6b534269b3e22efcbbd9ddbb33c5aa7ce2d2145ce725b9c8f2c2f0201b770`이다. 실제 실행마다 생성하는 UUID가 다르므로 재실행에서는 식별자 전체 해시 대신 판본 연결, 원문 바이트, 선택·관측·개입 결과를 검사한다. 두 SPARQL 엔진의 사용 이력 22행과 가중치 64행이 일치했다. 최초 저장소 복제에서 저널 hard link가 유실된 시도는 복구 검사에서 거부됐고, 링크를 보존하는 복제로 다시 실행했다.

## 규칙 하나의 포함·제외 판정 그래프

`hswm-activation`의 `rule-review-graph`는 같은 부모 정책에서 두 후보가 공유하는 프레임 순서를 검사한다. 한 후보에만 지정한 선택 규칙이 추가되어야 한다. `execute-matched`에서 수집한 정순·역순·반복 영수증을 다시 열어 입력, 선택, 모형 설정, 실제 요청·응답, 독립 채점자가 제공한 이진 정답을 대조한다. 관측값의 권위는 영수증에 명시한 평가자에게 있다. 방법의 연구 출처는 `ReviewMethod`에 연결한다. [설계 근거](../../docs/research/HSWM_CONTEXTUAL_RULE_FORGETTING_DESIGN.md)

**입력.** `prepare`로 받은 `expectedPlanSha256`, 동일한 `spec`, 기존 저장소·스키마·저널 필드와 다음 `review`를 전달한다. 예시의 꺾쇠 항목에는 해당 저장소의 실제 값이 들어간다.

```json
{
  "protocol": {
    "policyKey": {"schemaVersion":"rule-history/v1","lineageId":"rule-history","atomUid":"policy:rules","revisionId":1},
    "priorPolicyKey": null, "ruleUid":"rule:legacy", "contextId":"modern",
    "backendSha256":"<실행 trace의 backendConfigurationSha256>", "evaluator":"fixture:independent-binary-answer/v1",
    "minimumEffect":0.05,
    "cases":[{"event":"{\"contextId\":\"modern\",\"case\":1}","group":"task-family-1","protected":true}]
  },
  "receipts":[]
}
```

한 번의 검토에 사례 1~128개를 지정할 수 있다. 먼저 사례 목록, 그룹, 보호할 예외, 최소 효과와 평가자를 고정하고 빈 `receipts`로 얻은 프로토콜 IRI를 보관한다. 이후 각 사례의 네 가지 `{mode,first,second,observation}` 영수증을 같은 목록에 결속한다. 기본 비교만 담은 기존 요청도 읽을 수 있으며, v2에서는 대조 누락으로 보류한다. 두 실행의 모형 설정·wire 설정이 달라지거나, 같은 사례를 중복 입력하거나, 두 개 이상의 규칙을 바꾸면 거부한다. 미완료 사례는 목록에 남기고 영수증을 생략한다. 프로토콜 IRI는 입력 내용에 결속되며 사전 등록 시점의 독립 인증은 호출자가 관리한다.

**순서와 반복 검사(v2).** 한 사례의 실제 입력, 부모, 모델 설정, 평가자와 정답 영수증을 고정한다. A는 그때 정책이 고른 후보이고 B는 다른 후보다. 실행 사이에 W를 갱신하지 않고 다음 네 모드를 수집한다.

| `execute-matched` 모드 | 첫 호출 → 둘째 호출 | 판정에서 확인하는 값 |
|---|---|---|
| `complement` | A → B | 규칙 포함·제외의 기본 성공률 차이 |
| `complement-reversed` | B → A | 순서를 바꾼 뒤 각 후보가 같은 예측을 하는가 |
| `repeat` | A → A | A의 두 예측이 일치하는가 |
| `repeat-other` | B → B | B의 두 예측이 일치하는가 |

한 사례라도 순서에 따라 같은 후보의 예측이 바뀌면 `ORDER_DEPENDENT`, 반복 내에서만 바뀌면 `REPEAT_UNSTABLE`, 반복은 안정적이지만 기본 비교 때와 값이 달라지면 `REPEAT_BASELINE_CHANGED`로 보류한다. 기본 비교 누락은 `MISSING_PAIR`, 기본 비교가 모두 있을 때 대조가 누락되면 `MISSING_STABILITY_CONTROL`이다. 대표 사유는 이 순서로 **누락 → 순서 → 반복 → 반복 기준값 → 기존 효과·보호 검사**를 따른다. `orderDisagreements`, `repeatDisagreements`, `baselineDisagreements`는 각 조건에 해당하는 사례 수이며 여러 조건이 같은 사례에서 발생할 수 있다. `missingControls`는 누락된 대조 쌍의 수다. [대조별 실제 호출 순서와 예측 조회](review-controls.rq)

결정적 이진 과제용 첫 기준은 불일치 허용 0건이다. 사례당 호출 비용은 기존 2회에서 8회가 된다. 효과·신뢰구간의 표본에는 기본 비교만 쓰며 추가 6회는 안정성 검사에 쓴다. 이 검사는 채점 기준의 진실성이나 실제 모델에서의 허용 변동률을 추정하지 않는다. `rule-review-graph`는 읽기 전용이고, 보류된 그래프에서 승인 요청을 만들지 않는다.

**효과 판정.** 사례별 포함 성공(0/1)에서 제외 성공(0/1)을 뺀다. 전체 쌍의 평균은 `pairMean`이다. 판정에 쓰는 `delta`는 같은 과제군의 반복을 먼저 평균하고 군마다 같은 비중을 준 값이다. 독립 과제군을 사전 선정했다고 가정한 고정 표본 양측 95% Hoeffding 구간은 군 평균 ± `sqrt(2 ln(40) / 군 수)`를 [-1,1]에서 자른 값이다. 상한이 −δ보다 낮으면 약화 후보, 하한이 +δ보다 높으면 강화 후보다. 다른 경우와 누락이 한 건이라도 있는 경우는 보류한다. 약화 시에는 제외 쪽, 강화 시에는 포함 쪽에서 보호 사례가 한 번이라도 실패하면 보류한다. 군의 독립성·평가자 신뢰도·배포 안전성은 별도 검토 대상이다. 반복해서 결과를 살펴본 시점에 이 구간을 순차 검정으로 해석할 수 없다.

재평가에는 같은 계보의 과거 `priorPolicyKey`를 지정할 수 있다. 같은 문맥·규칙 범위에서 당시 포함 후보의 평균이 현재보다 높았다는 것을 판본에서 확인하고, 새 쌍에서 양의 효과 기준을 넘으면 `REACTIVATE_CANDIDATE`를 반환한다. 그래프 조회는 읽기 전용이다. 후속 실험의 W 갱신은 실제 쌍의 0/1 보상을 기존 소유자 경로에 전달해 판본을 추가한다.

**그래프 읽기.** `RuleReview → protocol → RuleReviewProtocol`로 규칙과 부모 정책의 정확한 판본을 찾는다. `prov:wasDerivedFrom`은 판정에 사용한 `RuleComparison`으로, `included`와 `excluded`는 실제 두 실행으로 이어진다. `observation`은 같은 입력을 채점한 근거다. 대응하는 `ReviewCase`는 과제군·원래 입력·보호 여부를 갖는다. `missingCase`는 영수증이 없는 계획 사례다. 노드 식별자는 판본·내용에 결속되며 한 실행을 여러 판정에서 인용할 수 있다. 공유 규칙과 대상 규칙을 전달한 순서는 RDF 목록 `includeFrames`와 `excludeFrames`에, 두 실행의 순서는 `includedSlot`에, 실제로 보낸 프롬프트의 UTF-8 바이트 수는 각 실행의 `promptBytes`에 남는다. 토큰 비용은 미측정이다. 현재 이진 예측 시험에서 길이·위치 효과나 외부 상태를 바꾸는 행동의 순서 효과를 분리하려면 추가 대조가 필요하다. [SHACL과 출처](review-shapes.ttl) · [판정 조회](review-decisions.rq) · [사례별 두 실행과 누락 조회](review-pairs.rq)

```sh
npm --prefix src/hswm/effect-runtime run build
node _research/contextual_rule_forgetting_v1/review-study.mjs run /absolute/path/to/new-review
python3 _research/contextual_rule_forgetting_v1/check_review_graph.py /absolute/path/to/new-review/*.jsonld --output /absolute/path/to/new-review/reviews.nt
```

`review-study.mjs`는 네트워크를 사용하지 않는 결정적 필드 판독기로 규칙 포함·제외를 실제 실행한다. 16개 합성 그룹은 검증용으로 구성했다. 자연 과제의 독립 표본이나 모델 성능 실측으로 해석하지 않는다. `check_review_graph.py`는 SHACL, SPARQL 두 질의, RDF 결과에서 독립 재계산한 효과·판정, 뒤바꾼 실행 역할의 거부를 검사한다. `--output`은 원문과 이력을 담은 N-Triples를 새 파일로 내보낸다.

v1 당시의 기준 실행 판정 5건은 [압축 N-Triples](review-example.nt.gz)로 보존한다. 검산기는 프로토콜의 방법 판본에 맞춰 당시 판정을 재계산한다. 새 실행은 새 영수증 ID를 만든다. 아래 명령은 보존된 ID와 원문을 사용해 결과를 다시 계산한다.

```sh
python3 _research/contextual_rule_forgetting_v1/check_review_graph.py _research/contextual_rule_forgetting_v1/review-example.nt.gz
```

| 검증 조건 | 결과 |
|---|---|
| 바뀐 환경, 16개 합성 과제군 | 포함만 성공 1건, 제외만 성공 13건, 둘 다 성공·실패 각 1건. Δ = −0.75로 약화 후보 |
| 규칙이 다시 유효해진 환경, 같은 문맥·약화 이력 | 포함만 성공 13건, 제외만 성공 1건, 둘 다 성공·실패 각 1건. Δ = +0.75로 재활성화 후보 |
| 한 실행 쌍이 누락되거나 16회가 한 과제군에 속하는 경우 | 각각 자료 누락, 구간 폭을 근거로 보류 |
| 제외 시 보호 사례 실패 | 평균 Δ = −0.75여도 보류 |

v1과 v2에서 안정적인 효과에 대한 실제 쌍 보상을 반영한 뒤 새 프로세스가 연 정책은 r3에서 제외, r5에서 포함을 선택했다. 다른 문맥의 점수는 초기 저장값과 일치했다. 세 보류 대조는 기존 영수증을 다른 조건에서 재검토한 결과이며 독립 실행 표본을 늘리지 않는다.

**순서 편향 재현.** 2000–2015년의 윤일을 JS UTC 달력으로 계산하고 Python `datetime.date`로 따로 채점했다. 두 후보의 실제 연산을 같게 둔 조건에서 기본 효과는 0이었다. 첫 호출만 정답인 조건과 둘째 호출만 정답인 조건에서는 기본 비교가 각각 +1과 −1이었다. 두 조건 모두 16개 사례 전부에서 역순 결과와 반복 결과가 흔들려 v2는 `HOLD`를 냈다. 역순만 교란한 사례와 반복만 교란한 사례도 각각 해당 사유로 보류했다. 대조를 읽는 동안 저장소 저널의 머리와 정책 r5가 유지됐다. [v1 당시 순서 반례](adversarial/reviewer.md) · [v2 첫 호출 편향의 실제 영수증 그래프](order-placebo.nt.gz)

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

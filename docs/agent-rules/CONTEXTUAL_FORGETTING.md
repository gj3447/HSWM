# 문맥별 규칙 망각

2026-12-11 사용자 원문 발췌

> 규칙을 그래프에 심어야하고 해당 그래프의 연결성의 w 웨이트 약화로 망각을 구현해야해

규칙 원문과 출처·적용 조건·예외를 식별 가능한 그래프 관계로 보존한다. 실행 결과가 해당 문맥에서 규칙의 기여가 낮다는 근거를 주면 그 규칙을 불러오는 연결의 W를 약화한다. 과거의 적용과 교정도 보존해 당시 왜 활성화됐는지 다시 볼 수 있어야 한다. 낮은 사용 빈도만으로 약화를 결정하지 않는다.

## HSWM에서의 적용

규칙은 역할이 있는 `semantic_relation`에, 국소 선택 정책은 `semantic_context_policy`에 둔다. 기존 TRAIN 경로가 실제로 실행한 후보와 평가 출처를 묶어 후속 판본을 제안한다. 소유자가 채택한 판본에서 같은 문맥의 후보 점수가 내려갔는지 확인한다. 후보가 여러 규칙의 묶음이면 관측 단위도 묶음이다. 독립적으로 약화할 규칙은 독립 후보로 둔다. 문맥별로 연결을 따로 학습하려면 LinUCB 정책 초기화 시 `encoderRevision`을 `hswm-rule-context-id/v1`로, `featureNames`를 문맥 ID 목록으로 지정한다. 예를 들어 `["배포", "문서검토"]`를 등록한 뒤 `{"contextId":"문서검토"}` 이벤트를 `features: "CONTEXT_ID"`로 실행하면 그 문맥의 좌표에만 결과가 반영된다. 현재 한 정책은 문맥 1~16개와 후보 1~8개를 지원하며 미등록 문맥은 거부한다. 필수 관계는 모든 선택에 조립한다.

로컬 파일 저장소에서 `hswm-activation`에 `action: "history"`, `contract: "hswm-context-activation-cli/v1"`, `durableRoot`, `journalLineageId`, `schema`, 정확한 `policyKey`를 전달한다. 각 응답은 한 판본이다. 선택 이력이 없는 규칙도 그 판본의 `roots`에서 고른 `ruleKey`를 함께 주면 원문과 당시 참조를 조회할 수 있다. `predecessor` 키를 따라 이전 판본을 조회한다. `roots`는 당시 범위, `executions[].frames`는 실제 전달한 규칙 원문·역할·예외다. `before`와 `after`의 `mean`은 당시 특성에 두 판본을 적용한 값이다. 실제 다음 선택은 후속 실행에서 확인한다. `feedback`에는 평가 출처가, 쌍으로 실행한 판본의 `measurement`에는 두 예측을 평가한 관측이 담긴다.

W를 갱신하지 않은 실행도 원래 실행 영수증의 `traceContent`와 당시 `policyKey`로 `action: "read-execution"`을 호출하면 어떤 규칙·예외를 전달했고 무엇을 예측했는지 다시 볼 수 있다.

표준 RDF 내보내기에서는 [SPARQL 이력 질의](../../ontology/queries/hswm_contextual_forgetting/history.rq)로 각 정책 판본의 선행 판본, 범위에 속한 규칙의 정확한 판본, 원문 해시와 근거 해시를 찾는다. 문맥별 점수와 실제 선택은 위 파일 저장소 조회에서 읽는다.

이 규칙은 `task:hswm-rule-context`와 `task:w-learning`에서 선택한다. Claude·Codex의 지침 라우팅은 선언된 의무를 유지한다. 선택 가능한 규칙의 문맥별 W는 HSWM 활성화 런타임에서 갱신한다.

해당 판본의 사용을 저장소에서 찾으려면 `history-uses`, 지정한 문맥의 점수·원문·피드백을 JSON-LD로 읽으려면 `history-graph`를 사용한다. [조회 계약](../operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md#규칙-최적화와-망각) · [동결군과 부모 통계 복원으로 확인한 인과 대조](../../_research/contextual_rule_forgetting_v1/README.md)

관측된 실패를 어느 연결에 귀속할지 검토할 때는 [같은 규칙의 포함·제외 비교와 재활성화 설계](../research/HSWM_CONTEXTUAL_RULE_FORGETTING_DESIGN.md)를 참고한다.

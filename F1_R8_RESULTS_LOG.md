# HSWM 직접 측정 결과 로그

> 체크인 코드와 직접 측정으로 재현 가능한 현재 결과만 요약한다.
> 삭제된 개인 판정·감사·오케스트레이션 계층의 기록은 현재 권위가 없으며 복원하지 않는다.

## 2026-12-07 — A12 중간 재생과 판단 방식의 다른 영역 전이

27B A12 호출 원장의 첫 261/288과제에 등록 채점기를 적용했다. 평가 입력 16,704개에서 혼합 방식은 14,314개, 코드 단독은 14,231개, 같은 수의 무작위 후보를 더한 코드는 14,242개를 맞혔다. 마지막 묶음에 미호출 27건이 남아 최종 판정은 보류한다.

별도 저장 응답에서 문헌 30문항의 근거 포함 정답은 직접 판단 16, 분석 후 판단 23이었다. 문헌에서 고른 후자를 개발·규칙·그래프 18문항에 옮기면 9개, 직접 판단은 10개였다. 문항별로 정답인 응답을 고를 수 있어도 11개였다. 출력 열람 전 검토한 대체 인용을 적용하면 11·12·13개이며, 남은 공통 실패 5개는 모두 정보 부족이었다. 두 방식이 일치한 반박을 일괄 보류하면 작성 사례에서 옳은 반박 6개, 문헌에서 9개를 잃는다. 저장 응답에 대한 사후 비교이며 신규 모델 호출과 W 쓰기는 0회다. [분석과 재현 명령](_research/llm_contribution_v1/README.md#2026-12-07-중단된-a12와-판단-방식의-영역-간-전이) · [출처 해시와 짝비교 결과](_research/completion_evidence_learning_v1/receipts/48b7e790f7f2854100e0b43de9cd40598a8ed6b9698cabf97a8ca72974bc62f5.json).

## 2026-12-03 — 영·한 프리프린트 v1.1과 2026년 공개 모델 대조

같은 공식 SciFact dev 61쌍의 세 범주 라벨에서 Gemma 4 E4B QAT Q4_0이 50건, HSWM 독립 추론 판정이 42건을 맞혔다. 지지 22/26과 반박 6/10은 같았고, 근거 부족은 22/25 대 14/25였다. Gemma만 정답 13, HSWM만 정답 5(양측 정확 p=0.096). 저자 공개 판정과 원문을 검증한 별도 train 107쌍은 HSWM 80, Qwen3-8B 77, Llama 3.1-8B 79, Mistral-7B 79건이었다. 모두 지지 또는 반박이며 dev 교집합은 0이다. [영문 원고](_research/completion_evidence_learning_v1/hswm-scifact-paper.en.md) · [검토 가능한 결합빈도와 출처](_research/completion_evidence_learning_v1/receipts/4f6df1c028f67d2976081ab75599cefb46b805dc584eee934713cf1542a4e113.json).

## 2026-12-03 — 세 공동저자의 공개 논문과 VeriSci 61쌍 실측

초공동의 용사 · 라경준 · 메타휴모토닉 공동 연구. 공식 dev의 동일 61쌍에서 라벨 정답은 HSWM 42 대 VeriSci–SciBERT 35, 인용까지 맞힌 경우는 38 대 28이었다. HSWM만 라벨 정답 20, VeriSci만 13으로 양측 정확 검정 p=0.296이다. 실제 근거 부족은 VeriSci가 19/25, HSWM이 14/25를 맞혔다. 관리 실행 `56ce29dc76f24880849a51b21772a068`은 종료 코드 0이었다. [논문](_research/completion_evidence_learning_v1/hswm-scifact-paper.md) · [새 영수증](_research/completion_evidence_learning_v1/receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json).

## 2026-12-03 — 같은 인용 예산에서의 SciFact 근거 회수와 공개 연구노트

정답 근거가 주석된 공개 SciFact 149쌍에서 사례별 문장 예산을 같게 두고 두 방법 모두 총 206문장을 골랐다. 참조 근거 집합을 완전히 회수한 경우는 HSWM 115쌍, 단어 TF–IDF 79쌍이었다. 양쪽 성공 76, HSWM만 39, TF–IDF만 3, 양쪽 실패 31이다. 최종 라벨까지 유효해야 문장을 인정한 보수적 대조는 114 대 79였다. 기존 243쌍의 세 범주 판정과 반박 후보 선택을 별도로 보고했다. [연구노트](_research/completion_evidence_learning_v1/scifact-review-paper-20261203.md) · [출처와 검산 영수증](_research/completion_evidence_learning_v1/receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json).

## 2026-12-03 — 구간 이름까지 형으로 제한한 질의 디코딩 (E18)

`8dc3c5d`의 `workspaceQuerySegmentLabels`는 근거에 실제로 있는 구간 표시를 뽑고, `workspaceQueryPattern`은 `IN` 뒤에 그 이름만 허용한다. 소비자 native E18(사전 등록 `fda89d8`, 480회, 기록 `8451c03`)은 발표 자료의 섞인 분할(E15 설계)에서 디코딩 패턴만 바꿔 다시 돌렸다. 가드 적용 개수는 30/40 대 현재 extract/explain 9/40(21/0, p=9.5e-7)로, E15의 23/40보다 올랐다. 답하지 못한 개수 질의는 8에서 2로 줄었고 지어낸 구간 이름은 0이다. 생성 부정 28 대 26, 사람 작성 20 대 19, 언어 밖 개수 4 대 4로 나빠지지 않았다. 언어 밖 조건에서 모델은 여전히 `UNSUPPORTED`를 고르지 않아 코드의 보기 검사가 유일한 방어다. 두 문서, 4B 모델 하나, AI 템플릿 문항의 진단이다. [소비자 README E18](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/8451c03/README.md).

## 2026-12-03 — 두 번째 문서 재현과 형 기반 질의 디코딩

소비자 native E16(사전 등록 `b4ee2db`, 262회)은 E15 설계를 HSWM 연구 지도 주제 `causal_composition_experiment_spine`(`58f1d4f`, 42개 절 → 6개 부)에서 다시 돌렸다. 이 문서는 한국어 문장에 영어 용어가 섞인 AI 요약 문서이고, 문항은 코드가 정답을 계산하는 방식으로 생성했다. 이 문서에서는 native extract/explain이 부정 문항에 약했다(TRAIN 12/30). v3 정책은 `SELECT`를 TRAIN에서 16/16 맞혔고, AUDIT 24/30문항에 골랐다. 가드 적용 답은 부정 27/30 대 14/30(13/0, p=2.4e-4), 개수 18/32 대 2/32다. E15에서 query를 고르지 않은 이유가 native가 이미 잘하는 문서였기 때문이라는 해석이, 반대 조건에서 확인됐다. 개수 query 16개는 답하지 못했고, 그중 12개는 개수 질문을 `SELECT`로 옮긴 문법 혼동이었다. `89c4a1c`의 `workspaceQueryPattern`은 선언된 답 구조로 디코딩 문법을 좁힌다(숫자형은 COUNT, 용어형은 SELECT). 같은 조건의 E17(사전 등록 `d2d77d2`, 262회)에서는 이 혼동이 0이 됐고, 개수 27/32 대 4/32(23/0, p=2.4e-7), 부정 27/30 대 16/30(11/0, p=9.8e-4)였다. 남은 실패 5개는 구간 이름 오류다. 두 문서, 4B 모델 하나, AI 템플릿 문항의 진단이다. [소비자 README E16–E17](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/13b2b02/README.md).

## 2026-12-03 — v3 프로필: 문맥별 탐색으로 연산자 선택 학습을 고침

`6537afa`의 선택형 v3 프로필은 기존 `DISJOINT_LINUCB_RIDGE_1` 정책을 쓴다. 탐색 반경이 질문 특징에 따라 달라진다. 입력은 v2 특징에, TRAIN 문장 틀에서만 정한 고정 개수·부정 단서를 더한 것이다. 공유 활성화 코드는 바꾸지 않았다. 소비자 native E15(사전 등록 `2f6e5b1`, 480회, 기록 `0bf9b7e`)는 E14와 같은 섞인 분할이다. 개수 문항 TRAIN에서 query를 28회 탐색했다(E14는 2회). AUDIT에서는 29/40문항에 query를 골랐고, 가드 적용 결과는 23/40 대 현재 extract/explain 7/40이었다(16/0, p=3.1e-5). 생성 부정 문항에서는 native explain이 이미 TRAIN 18/19였고 query는 2/4였다. 그래서 정책은 query를 고르지 않았다(26 대 26). 사전 등록한 선택 기준은 미충족으로 기록한다. 사람 작성 19 대 21, 개수 OUT 5 대 4로 나빠지지 않았다. 해석: 연산자 사용처는 같은 문맥에서 비교한 표본이 있어야 학습되고, 문맥별 탐색이 그 표본을 만든다. 남은 일은 단서 일반화(AUDIT 바꿔 말한 개수 문항 단서 적중 24/40)와 런타임 내부 가드다. AI 생성 문항, 4B 모델 하나의 진단이다. [소비자 README E15](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/0bf9b7e/README.md).

## 2026-12-03 — 질의 언어 v2와 질문 종류가 섞인 native 분할: 분업은 절반만 학습

`72a27ae`에서 두 가지를 추가했다. 질의 언어 v2는 `SELECT ABSENT|PRESENT`로, 호출 쪽이 선언한 보기 용어 중 글자 그대로 적혀 있지 않은(또는 적혀 있는) 것이 정확히 하나일 때만 답한다. 선택형 프로필 `workspace-intent/v2`는 정책 입력에 호출 쪽이 선언한 답 구조(숫자형 보기, 용어형 보기) 두 신호를 더한다. 소비자 native E14(사전 등록 `1963830`, 480회, 기록 `1fddfd7`)는 부마다 한 분할에 사람 작성·생성 부정·개수 문항을 섞었다. 10개 분할이 개정을 받아들였고, 별도 프로세스 AUDIT는 쓰기 0이었다. 가드 적용 결과는 개수 IN 19/40 대 현재 extract/explain 8/40(12/1, p=0.0034)으로 나아졌고, 나머지 종류는 나빠지지 않았다(사람 작성 17 대 18, 생성 부정 26 대 26, 개수 OUT 4 대 4). 그러나 학습된 정책은 생성 부정 문항에 `SELECT`를 한 번도 고르지 않았다(TRAIN에서는 9/9 정답). 사람 작성 문항도 38/40이 용어형 보기를 선언해 같은 신호에서 SELECT가 14번 중 13번 실패했기 때문이다. 개수 기반 탐색도 문맥과 무관해 개수 문항 TRAIN에서 query는 2번만 시도됐다. 연산자가 아니라 사용처를 배우는 신용 할당이 병목이다(E4와 같은 혼동). 다음 후보는 같은 문항 짝 비교 TRAIN과 문맥별 탐색이다. AI 생성 문항, 4B 모델 하나의 진단이다. [소비자 README E14](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/1fddfd7/README.md) · [제안서](docs/research/HSWM_PAIRED_OPERATOR_FEEDBACK_PROPOSAL_2026-12-01.md).

## 2026-12-03 — 작업공간 질의 연산자: 모델은 질의, 해석기는 실행

`query` 연산자를 추가했다(`ff53117`, `355cd75`). 모델은 개수 질문을 닫힌 질의 한 줄 `hswm-count-query/v1`로 옮기고, 순수 해석기가 고정된 근거에서 실행한다. 문법 밖이거나 `UNSUPPORTED`이거나 계산한 수가 보기 밖이면 답하지 않고 보상도 받지 않는다. 씨앗 단계에서 고르는 선택 기능이라 기존 분할은 extract/explain 그대로다. 소비자 `gj3447/HOW_TO_AGENT_UNIVERSE`의 native E13(사전 등록 `a91c349`, 기록 `4be643d`)에서 다섯 부 분할이 결과 기반 개정을 받아들였다. 별도 OS 프로세스의 AUDIT는 쓰기 0으로 최종 개정을 다시 썼고, 70/70문항에서 `query`를 골랐다. 가드 적용 답은 새 문항 IN 34/40, 현재 native extract/explain 6/40이다(갈린 쌍 28/0, 정확 부호 검정 p=7.5e-9). 질의 언어 밖 조건 OUT은 10/30 대 6/30(4/0)으로 나빠지지 않았다. 비-native 선행 E9–E12에서는 모델이 원소를 나열하면 실패했고(3/19), 바꿔 말한 질문도 번역했다(36/40). 반면 `UNSUPPORTED`는 한 번도 고르지 않아, 가드를 자기 보고 대신 코드의 정의역 검사로 바꿨다. AUDIT 첫 호출 1건은 DGX `vllm-receiver` 자동 재시작으로 응답이 없었고 공개했다. 같은 날의 결정적 규칙 실행기 결과(31/64→49/64)와 같은 방향이다. AI 생성 문항, 발표 하나, 4B 모델 하나의 진단이고, 영어 단어 개수만 다룬다. [소비자 README E9–E13](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/4be643d/README.md) · [제안서](docs/research/HSWM_PAIRED_OPERATOR_FEEDBACK_PROPOSAL_2026-12-01.md).

## 2026-12-03 — 약한 고리 처방 실행: 불 대수 규칙 모듈, gate 재생, 열거 탐색 일반화, ORDER BY 수정

처방 순서대로 진행했다.
- **R1·R2·R3:** `src/hswm/effect-runtime/src/boolean-rule-domain.ts`를 추가했다. 닫힌 문법으로 파싱하고, 결정적으로 평가하고, 진리표로 동치를 판정하며, 파싱되지 않으면 문자열 비교로 돌아간다. 테스트는 7개다. 기록된 12회차를 원 gate 함수로 재생했다.
  - A2 통과: seed 17 round 2만 사유에 `NO_SEMANTIC_CHANGE`가 더해졌고, 나머지 7회차는 동일했다.
  - A3 통과: 결과가 정해진 비교 4건은 기록상 예측 차이 0이었고, 생략 가능 호출은 12/36이었다.
- **R5:** 채택 기준 A5 **실패**. 합성 과제 1,200개에서 보호 규칙은 공간 안 오답 0이었지만, 공간 밖에서 오답 64/600(10.7%)이었다. 열거 탐색은 후보 생성기로만 쓴다.
- **R7:** `native-kg-standards.ts`를 고쳤다. 첫 시도("ORDER BY가 있으면 엔진 순서 유지")는 Comunica가 `xsd:nonNegativeInteger`를 정렬하지 못해 테스트가 실패했다. 그래서 쿼리 끝의 단순 키(저장소 쿼리 224개 모두 해당)를 SPARQL §15.1 규칙으로 직접 적용하도록 바꿨다. 자기 `ORDER BY ?id`와 다르게 옛 순서를 기대하던 테스트 1건의 기대값을 고쳤다. A7 통과: typecheck·lint 통과, KG 관련 테스트 298개 중 실패 36개다. 이 중 35개는 변경 전 기준선과 같은 실패이고, 1개는 재빌드 전 묶임 불일치로 재실행에서 통과했다.
- **막힌 것:** R1·R4 연결은 런타임 파일이 다른 세션의 미커밋 수정 중이고 모델 호출 승인도 필요하다. R2·R3 하네스 교체는 HSWM_LIKENESS 미추적 파일이라 소유자 확인이 필요하다. R6도 모델 호출 승인이 필요하다.
- **기준선 실패 중 내 이전 작업이 원인인 것:** `workspace-navigation`의 도달 가능성 실패. 새 workspace 항목(category-theory 등)이 constitution 모듈에서 route되지 않는다. 다만 constitution v5 파일이 다른 세션의 미추적 이관 중이라 손대지 않았다.

약한 고리 그래프는 구현 상태, 막힌 이유, 채택 결과와 그 해시를 갖도록 갱신했다. 노드 44개, 관계 121개다. 그래프·모듈 테스트 28개가 통과했다. [README](_research/hswm_weak_link_v1/README.md).

## 2026-12-03 — HSWM 약한 고리 그래프와 열거 탐색 규칙 복원

LLM 출력이 HSWM 예측이 되는 흐름의 여섯 단계 위에 약점 5개를 놓았다. 약점마다 측정 9개, 원인 6개(지지 4, 가설 2), 처방 7개, 채택 기준 7개를 연결해 네이티브 KG 번들 v2로 만들었다. 노드 42개, 관계 114개, anchor 11개다. SHACL 적합이고, 처방의 적용 표시, 측정 해시 위조, 가설을 지지로 올리는 변경, 연결 누락을 거부한다. 그래프 테스트 8개가 통과했다(추상대수 그래프 10개 재통과 포함 18/18). 새 측정으로, 리터럴 3개 이하 불 함수 1,412개를 열거하면 네 과제 모두 학습 구간만으로 정답 규칙이 유일하게 남는다. LLM이 놓친 D15의 `pressed AND (power OR blueLamp)`도 포함된다. 과제가 3리터럴로 작성되어 가설 공간과 일치하므로 일반화 주장은 아니다. 모델 호출은 0회이고, 처방 적용과 효능 주장은 없다. [README](_research/hswm_weak_link_v1/README.md).

## 2026-12-03 — 추상대수 근거 수집, 의미 변경의 불 대수 판정, 저널 병합 분류, 바로 쓸 항목 그래프

논문 33편(판본 고정, 1,046쪽)과 커밋 고정 오픈소스 10개를 축 9개로 모았다. 보관본은 53/53 검증했다. 모델 호출 없이 두 실험을 했다.
- **의미 변경 판정:** 지속학습 12회차에서 후보 8개는 문자열로 모두 "변경"이었지만, 불 대수 진리표로는 7개만 변경이었다. gate 비교 12건 중 4건, 즉 모델 호출 36회 중 12회는 진리표가 같아 결과가 정해져 있었고 실제 예측 차이도 0이었다.
- **저널 병합:** 고유 계보 81개의 인접 갱신 쌍 142개 중 revision 벡터 join으로 합칠 수 있는 독립 쌍은 36개였다. 쓰기-쓰기 충돌 91개(64%)는 원자 내용 병합이 필요하다.

바로 쓸 항목 12개(측정됨 6, 제안 6)는 HSWM 적용 지점 8곳, 고정 코드, 논문, 실험과 함께 네이티브 KG 번들 v2로 만들었다. 노드 130개, 관계 311개다. SHACL 적합이고 반례 4종을 거부하며 그래프 테스트 10개가 통과했다. 각 지점은 범주론 원문 그래프의 같은 대상에 anchor로 이어진다. HSWM 런타임 변경과 효능 주장은 없다. [README](_research/abstract_algebra_v1/README.md).

## 2026-12-01 — 결정적 규칙 실행기와 같은 예측의 수치 불확실성(v3)

모델 호출 없이 지속학습 실험의 저장 규칙 문장을 닫힌 문법으로 파싱해 계산했다. 같은 상태·같은 audit 64문항에서 LLM 실행은 31/64, 결정적 실행은 49/64였다(GATED 기준, 두 seed 동일). C15에서는 학습된 규칙이 유일한 정답 식과 같아 결정적 32/32인데 LLM은 17/32였다(결정적만 정답 15, LLM만 정답 0, 정확 McNemar p=6.1e-5). D15에서는 학습기가 새 정답 `pressed AND (power OR blueLamp)`를 찾지 못해 결정적으로도 17–19/32다. 정체 원인은 실행 실패와 학습 실패의 겹침이다. 수치 불확실성 v3는 실행 전 커밋(`a167987`) 후 120/120 응답을 얻었다. 같은 JSON 응답의 `prediction` 첫 토큰 확률 엔트로피가 같은 응답의 `uncertainty` 문자열보다 오답을 더 잘 가려냈다. AUROC 0.710 [0.616, 0.803] 대 0.579 [0.482, 0.670], 차이 [0.022, 0.237]로 `NUMERIC_BETTER`다. 응답 본문은 v2와 120/120 같았다. 실행 후 종료 토큰 `<|im_end|>` 처리 1건을 고쳤고 README에 기록했다. 노출·작성 문항, 단일 4B 모델의 진단이며 효능 주장 없음. [규칙 실행기](_research/rule_executor_v1/README.md) · [불확실성 v3](_research/numeric_uncertainty_v1/README.md).

## 2026-12-01 — ungated sham 실행과 수치 불확실성 v2

모델 서비스 중단의 원인은 DGX `vllm-receiver` 컨테이너의 자동 재시작(09:41 UTC, `unless-stopped`)이었다. 확인 시점에 이미 정상이어서 재시작하지 않았다. 사용자 승인(최대 48회, 당일 만료) 후 ungated sham을 실행했다. GATED·CONTROL·UNGATED가 두 seed 모두 31/64였고, 문항별 예측도 세 조건 간 64/64 일치했다. seed 29의 UNGATED 규칙은 논리적으로 달랐는데도 예측이 같았다. 모델 예측은 저장된 규칙과 17–19/32만 일치했다. 지속학습 무개선의 병목은 gate가 아니라 규칙 실행이다. 수치 불확실성 v2(240/240 응답)는 `NOT_DISTINGUISHED`였다. AUROC는 STRING 0.587 [0.492, 0.683], LOGPROB 0.698 [0.601, 0.789], 차이 구간 [−0.003, 0.224]다. HSWM 형식 `uncertainty` 문자열은 56/120이 근거 문장이었고 우연 수준을 벗어나지 못했다. 노출된 문항·단일 4B 모델의 진단이며 효능 주장 없음. [sham](_research/ungated_sham_v1/README.md) · [불확실성](_research/numeric_uncertainty_v1/README.md).

## 2026-12-01 — 범주론 후속 4건: 추가 전용 독립성, 수치 불확실성, ungated sham, 문맥 정책

로컬 정본 저널 80개 기록(커밋 299)에서 초기 적재 이후 갱신 219건의 쓰기는 레이블 변경 129, 구조 추가 139였다. 삭제와 형식 변경은 0이다. 연속 커밋의 독립 쌍은 36/219였고, 순서를 바꿔 재생해도 36/36이 통과했다. 의존 깊이 합은 271/299로, atom 단위 잠금의 이득 상한은 약 9%다. Lean `HSWMAppendOnlyIndependence.swap`으로 독립 추가 전용 커밋의 교환 가능성을 증명했다(공리 propext·Quot.sound). 수치 대 문자열 불확실성 비교는 사전 등록(`f21fb18`) 후 240회를 실행했으나 측정 도구가 실패해 무효다. top_logprobs 3에 A/B/C가 다 든 응답이 10/97뿐이었고, 195번째 요청 이후 서비스가 중단돼 전송 오류가 45건 났다. 기계적 `NUMERIC_BETTER` 값은 무효로 보존했고, 고친 v2를 사전 등록했다(서비스 복구 대기). 사후 탐색으로 HSWM 형식 `uncertainty` 문자열 98건 중 42건이 불확실성 대신 근거 문장이었다. ungated sham(48회)은 프로토콜과 무호출 점검을 통과했으나 원 승인이 만료돼 `NOT_READY`다. `T-CONTEXT-POLICY`는 bandit·OPE 문헌 14건으로 채웠다. 핵심은 선택 확률이 기록되지 않아 IPS/DR을 지금 로그로 쓸 수 없다는 점이다. HSWM 효능 주장 없음. [독립성](_research/category_theory_world_model_v1/REVISION_INDEPENDENCE.md) · [불확실성](_research/numeric_uncertainty_v1/README.md) · [sham](_research/ungated_sham_v1/README.md) · [문맥 정책](_research/context_policy_evidence_v1/README.md).

## 2026-12-01 — 범주론 원문 위치의 HSWM 대상 연결과 반박 검토

내려받은 논문 49편·코드 16개를 다섯 갈래로 정독해 원문 위치 163건을 HSWM 대상 29개(구현 10곳, CR/FCL 16개, 기록된 공백 3개)에 연결했다. 발췌 163건 모두 원문 바이트에서 기계 확인했다. 정독자가 DIRECT로 표시한 42건을 반박 검토한 결과 4건만 유지됐다. 수정 필요 21건, 유사성 16건, 거부 1건이다. 하향을 가른 사실은 다섯 가지다. 정본 atom은 삭제 없이 추가만 한다. 투영은 write-back 금지 view다. W는 실제 outcome으로 학습한다. 예측·불확실성은 문자열이다. 근거 방문 기록은 누적 배열이다. 유지된 4건은 CR-2 식별가능성 정의(P21 §7.1)와 metta-motto의 Hyperon 비교 기준선 3건이다. `T-CONTEXT-POLICY`는 근거 0건이다. 최종 162건은 DIRECT 4, ADAPTATION_REQUIRED 130, ANALOGY_ONLY 28이며 검토하지 않은 121건은 상한 추정이다. HSWM 효능 주장 없음. [위치·검토·다음 일](_research/category_theory_world_model_v1/FINDINGS.md) · `hswm-workspace query category-theory-findings coverage`.

## 2026-12-01 — 범주론 논문·오픈소스의 월드모델 능력 연결

네 갈래 웹 조사의 77개 후보에서 arXiv 논문 49편과 고정 commit 오픈소스 16개를 받아 81/81 바이트 검증했다. 각 논문의 주장·조건·한계·다음 실험을 월드모델 능력 C1–C6에 결속했다(C1 9, C2 4, C3 5, C4 13, C5 6, C6 12편). 첫 획득에서 arXiv 2410.08373v2가 404였고 저자 철회로 확인되어 제외했다. 가장 직접적인 후보는 가중치만 바꾸는 갱신을 다루는 PBPO+ relabeling과 AlgebraicRewriting.jl, 국소 판정의 전역 불일치를 재는 sheaf Laplacian·consistency radius다. LLM 비결정성을 의미론에 포함한 범주론 틀과 결과 기반 규칙 학습 이론은 찾지 못했다. 제안한 실험 6개는 미실행이며 HSWM 효능 주장 없음. [근거·공백·재검사](_research/category_theory_world_model_v1/README.md) · `hswm-workspace query category-theory capabilities`.

## 2026-12-01 — 보류된 7건의 근거 판독과 재개 검증

기존 인용에서 빠진 종점·주장 구간·예측 조건·본문 위치를 7건에서 재검토했다. 925번은 비교 집단을 담은 7번과 사망 단독 결과를 담은 8번을 함께 확인했다. 362번은 직접 반박 근거 부족을 유지했다. 전문 두 파일이 없는 조건에서 5건 완료·2건 대기였고, 자료 복구 후 21단계로 7건의 검토가 끝났다. 완료 후 재실행의 추가 단계와 자동 반박 발행은 각각 0이었다. [사례별 결과와 재현](_research/completion_evidence_learning_v1/review-resolution-20261201.md) · [실행 전이 로그](_research/completion_evidence_learning_v1/receipts/30c63f5404246a528631bb241add4d6ab37b1535dc027c5c9a9528468853d0ea.json).

## 2026-12-01 — 보류된 반박의 인용 대응과 로컬 NLI 정밀도 대조

과거 정답과 일치한 반박 6건은 두 추가 시드에서 R 및 공통 인용이 재현됐고, 362번은 두 번 모두 U였다. 동일 공개 체크포인트에서 QINT8과 FP32를 각각 32쌍에 로컬 실행했다. 합성 18쌍에서 6/18과 14/18이고, 실제 반박 7건에서 인용·비인용 대조와 반복 일치를 함께 통과한 FP32 검토 후보는 542번 1건이다. 정형 근거로 자동 회수한 사례는 0건이다. 신규 생성 호출·TRAIN 쓰기 0회. [분석·범위·재현](_research/completion_evidence_learning_v1/refutation-alignment-20261201.md) · [정밀도별 근거 그래프](_research/completion_evidence_learning_v1/refutation-alignment-20261201.trig).

## 2026-11-29 — 수치 비교 근거 재검색과 직접 반박 보류

빈 인증서에서 비교 관측을 다시 찾아 개발 문항의 완전 회수는 7/8 → 8/8, 다른 과거 집단은 12/12 → 12/12였다. 기존 정답 회귀 0건이다. 개발 1246번의 비교 문장을 회수했다. 362번의 잘못된 반박은 보류했으며 기존에 옳았던 반박 6건도 자동 확정되지 않았다. 실제 반박 발행 0건이므로 판정기 전체의 효능을 주장하지 않는다. 새 모델 호출과 W 쓰기는 0회다. [원문·테스트·측정 결과](_research/completion_evidence_learning_v1/source-semantic-repair-20261129.md) · [근거 그래프](_research/completion_evidence_learning_v1/source-semantic-repair-20261129.ttl).

## 2026-11-29 — 출처가 일치하는 근거 묶음의 최종 세 문장 재생

개발 집단의 참조 전체 회수는 기존 5/8에서 7/8, 문서·주장·연결 그룹이 겹치지 않는 과거 평가 집단은 11/12에서 12/12로 늘었고 관측 회귀는 각 0건이었다. 풀 검사 없는 묶음 대조도 같은 회수율이었다. 개발 1246번의 누락과 근거 없는 362번의 구조적 번호 채택을 보존한다. 후보는 미노출 확인 대상으로 남겼고 새 모델 호출·W 쓰기는 0회다. [조건·한계와 실사용 CLI](_research/completion_evidence_learning_v1/source-return-bundle-20261129.md) · [실행 영수증](_research/completion_evidence_learning_v1/receipts/4b632b6b7741afeddd9ad5c3cd7b90c6dc4038716c90f58b2493840a33b37ce8.json).

## 2026-11-29 — 근거 누락의 문장별 적대 검증

노출된 개발 문항의 기존 두 선택기가 놓친 참조 문장의 BM25 순위는 5위, 9위, 그리고 한 묶음 안에서 7·6·3위였다. 사전 고정한 수정 후보는 기존과 같은 5/8로 보류했다. 사후에 시험한 OBS 앵커의 앞뒤 문장을 포함한 후보 풀에서는 8/8이 도달 가능했고, 사례별 같은 수의 BM25 후보 풀에서는 6/8이었다. 실제 이웃 우선 최종 세 문장의 완전 회수는 6/8, 개선 2건과 회귀 1건이다. 신규 모델 호출과 W 쓰기 0회. [원인·테스트·재현](_research/completion_evidence_learning_v1/source-return-adversarial-20261129.md) · [RDF 스냅숏](_research/completion_evidence_learning_v1/source-return-adversarial-20261129.ttl).

## 2026-11-28 — 원 실행 복귀 개발 파일럿

기존 SciFact 개발 문항 12개에서 참조가 있는 8개를 기준으로 요약 번호만 4/8, 요약과 원 실행 복귀 5/8, 같은 예산의 원문 검색 5/8이었다. 복귀 대 원문 검색의 문항별 개선·회귀는 각각 0개다. 요약 우선 선택 규칙의 승격을 보류했다. 새 모델 호출과 W 쓰기는 0회다. [조건·선택 변화·역사 감사](_research/completion_evidence_learning_v1/source-return-pilot-20261128.md) · [내용 주소형 근거](_research/completion_evidence_learning_v1/receipts/8b9b15f9b6b3f1380db447c8201348a05f48021c77c4a0407e957b2f0c23120f.json).

## 2026-10-26 — USL 질문별 근거 탐색: 메모리 검사 통과, 영속 실험 NOT_READY

2026년 원 논문 5편과 USL 현행 규약을 검토해 질문→현재 링크 선택→방문 근거 인용/보류를
기존 native activation/W 루프에 연결했다. **메모리 테스트 9/9**, targeted strict
typecheck와 Effect lint 통과; 실제 USL SDK의 7개 국소 문맥·6개 3항 링크 생성도 확인했다.
관리형 실행은 thin pool 98.07%로 거부되어 새 실제 모델 호출·영속 W 갱신·새 프로세스
대조 실험은 **미실행**이다. 메모리 W 갱신이나 과거 42/98회 결과를 새 통합 완료로
확대하지 않는다. [설계·논문·대조 실행법](_research/multihop_activation_v1/README.md#2026-10-26-question-directed-evidence-traversal).

> **운영 규칙 (2026-09-05, USER_PRIMARY D-4):** closure burden cap. audited commit
> `4dcba752…` 이후 100 커밋 중 50% 이상이 core path
> (`src/hswm/experiments/g1_micro*`, `src/hswm/effect-runtime/src/canonical-atom-v2-local-permit-commit*`,
> `_research/causal_composition/preregistrations/`, `results/`, `evidence/`, 이 파일)를 건드려야 하고
> opaque v3 run-by는 2026-09-15다. 검사는 `uv run python scripts/check_hswm_closure_burden_cap.py`이며
> 보고만 하고 CI gate가 아니다. 위반 시 이 표에 `INSTRUMENT_RED` 행을 추가하고 범위를 확대하지
> 않는다. 정의의 유일한 원본은
> [`HSWM_CLOSURE_PLAN_ONTOLOGY.v2.json`](ontology/identity/hswm_core/HSWM_CLOSURE_PLAN_ONTOLOGY.v2.json)의
> burden-cap 노드다. 이 규칙은 연구 결과가 아니다.

## 2026-10-20 — 도구 사용 native 활성화 학습: 2/6 → 6/6, 제거·복원 대조

실제 `hswm-workspace` 출력으로 native `semantic_context_policy`를 18회 갱신했다.
새 프로세스의 보류 과제는 초기 2/6→학습 6/6, 관측만 저장한 대조군 2/6,
초기 상태 복원 2/6, 학습 상태 복원 6/6이다. 실제 Qwen 호출 51회·224,102 tokens이며
원본 응답/명령 출력/trace/outcome/정책 bytes를 결속하고 A/b 통계를 독립 재계산했다.
중복 피드백 18회 거부, 비정책 원문·역할 보존, native RDF export와 새 프로세스 재사용을 확인했다.
선언된 3개 작업 의도·6개 상관된 보류 사례의 활성화 학습이며, 의미 텍스트·모델 가중치 학습이나
일반화·전체 HSWM 효능 증명은 아니다. USL 주소 형식 오류로 멈춘 최초 준비(추론 0회)도 보존했다.
[실행기·판정·한계](_research/tool_harness_learning_v1/README.md) ·
[내용 주소형 근거](evidence/hswm_tool_harness_learning_2026-10-20/).

<a id="finite-guard-live-20261020"></a>

## 2026-10-20 — 유한 실행 검사: 오답 4개 차단, 정확도 기준 미달

같은 16개 개발 입력으로 전체 표와 명시적 연결·검사를 추가한 조건을 비교했다.
실모델 32회에서 기본 14/16, 검사 조건 12/16이며 후자의 오답 4개는 모두 오류로 차단했다.
예외 위반은 양쪽 0/8, 검사 불일치는 0이다. 차단을 정답으로 세지 않는 사전 16/16 기준에 따라
**P01_FAILED**다. 총 130,354 tokens, W·구조 갱신 0회이며 원본과 journal을 보존했다.
원래 의미·역할·전체 표·binding·wire·응답과 960개 할당을 독립 대조했다.
[조건·결과·한계·재검사](docs/operations/HSWM_FINITE_GUARD_LIVE_2026-10-20.md),
[source-bound receipt](evidence/hswm_finite_guard_live_2026-10-20/).

| 운영 보고 | 관측 | 조치 |
|---|---|---|
| INSTRUMENT_RED | 지정된 첫 100 커밋의 core share 35%, 기준 50% 미달 | 이번 P01 비교로 한정; 추가 W·구조 실험으로 확대하지 않음 |

<a id="finite-presentation-20261019"></a>

## 2026-10-19 — 전체 유한 조합 표로 14/16, P01 기준 미달

같은 16개 개발 event를 기존 표현과 event 독립적인 전체 허용 조합 표로 번갈아 실행했다.
실모델 32회에서 기존 12/16, 새 표현 14/16이며 예외 위반은 양쪽 0/8이다. 새 표현도
complement/bit=1/invalid=0에서 두 번 모두 실패해 사전 기준 16/16을 충족하지 못했다.
총 137,750 tokens, W 갱신·구조 변경·holdout 실행 0회다. 원문·역할·전체 표·실제 wire·응답을
독립 대조했으며 authored 개발 census의 보조 표현 결과로 한정한다.
[구현·비교·실패 보존·재검사](docs/operations/HSWM_FINITE_PRESENTATION_2026-10-19.md),
[source-bound receipt](evidence/hswm_finite_presentation_2026-10-19/).

| 운영 보고 | 관측 | 조치 |
|---|---|---|
| INSTRUMENT_RED | 지정된 첫 100 커밋의 core share 35%, 기준 50% 미달 | 이번 우선 P01 범위로 한정; 추가 W·구조 실험으로 확대하지 않음 |

<a id="semantic-w-loop-20261019"></a>

## 2026-10-19 — 구조·W 루프의 새 유한 표현에서 P01 실패

동결한 실모델 실행은 개발 입력 다섯 번째에서 complement/bit=0/invalid=0의 정답 `1` 대신
`0`을 반환해 **P01_FAILED**로 중단했다. 실제 5회·25,524 tokens이며 W 학습·B0–B3 비교·구조 채택은
미실행이다. 정확한 원문·역할·prompt/wire·응답을 대조했고 유한 제약을 독립 계산해 유일 출력 `1`을
확인했다. 초기 W revision 0·관측 수 0을 유지한다. 4/5는 중단된 개발 prefix이며 효능 추정치가 아니다.

별도 HSWM_LIKENESS 교차 실행은 실제 `w context-policy`, 원문 20개와 합성 64 train·320 holdout으로
owner 정책 채택·새 프로세스 재사용·복원을 통과했다. 실제 모델 호출 0인 연결 검증이다.
온라인 LinUCB 자료를 고정 무작위 IPS 평가기에 직접 연결한 것으로 해석하지 않는다.
[결과·연결 범위·다음 P01 작업](docs/operations/HSWM_SEMANTIC_W_LOOP_2026-10-19.md#실제-실행과-hswm_likeness-연결-확인),
[source-bound receipt](evidence/hswm_semantic_w_loop_2026-10-19/).

<a id="local-activation-diagnosis-20261018"></a>

## 2026-10-18 — 규칙 실행을 회복한 뒤 활성화 학습 4/8 → 8/8

기존 0%p 실험의 complement 선택 3회는 모두 모델이 입력 bit를 그대로 반환했다.
실행할 원문을 입력 끝에 다시 명시하는 전달 형식을 고정한 뒤 새 native 정책을 학습하자,
동일 형식의 학습 전후 평가가 **4/8 → 8/8 (+50%p)**, 별도 process 재사용이 **2/2**였다.
HSWM의 LinUCB A/b는 revision 0 → 8로 갱신됐고, 기반 LLM 가중치는 변경하지 않았다.
[설계·원인·한계·재검사](docs/operations/HSWM_LOCAL_ACTIVATION_DIAGNOSIS_2026-10-18.md),
[원본 hash lock](_research/local_activation_diagnostics_v1/evidence-lock.json).

별도 32회 표현 비교에서 기존 JSON → readable local은 입력 토큰 63.86%, HTTP 시간 중앙값
44.52% 감소였으나 정확도는 4/8에 머물렀다. readable dense → local은 토큰이 줄어도
6/8 → 4/8로 악화돼 같은 품질의 효율 향상 판정에 실패했다. native 준비만 네 쌍에서
계측하면 내용 읽기는 16 → 11회, 준비 시간 중앙값은 776 → 642ms였다.
GPU FLOPs·전력은 미측정이며 토큰/논리적 읽기와 동일시하지 않는다.

이번 요청 총 62회·61,295토큰, 원본 응답·native admission·독립 LinUCB 점수/A/b와
591-quads/4-graphs parse를 재검증했다. 작은 authored Boolean 진단에서 전달 방식을 선택한
후의 후속 학습 결과다. 자연 과제 일반화·지능 원리 증명·production 기본 CLI 변경은 아니다.
이전 0%p 원본과 아래 기록은 그대로 보존한다.

<a id="local-activation-20261018"></a>

## 2026-10-18 — 문맥별 활성화 가중치의 온라인 갱신과 실측

[사용자 국지 활성화 방향](docs/canon/USER_PRIMARY_HSWM_LOCAL_ACTIVATION_INTELLIGENCE_2026-10-18.md)에 따라
HSWM native `semantic_context_policy`에 disjoint LinUCB의 A/b를 저장하고, 문맥별 규칙 묶음 선택,
실행 trace에 결속된 보상 갱신, owner admission, 별도 OS process 재사용을 구현했다.
규칙 본문과 필수 역할·예외는 보존한다. [구현·한계·재검사](docs/operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md),
[원본 hash lock](_research/local_activation_v1/evidence-lock.json).

**실제 Qwen3-4B authored Boolean holdout은 4/8 → 4/8, 개선 0%p다.**
policy revision 0 → 8, 별도 process의 revision 8 예측은 1/2였다. complement를 선택한
3회 모두 모델이 반전 대신 입력 bit를 반환했다. 선택·학습 경로가 작동했다는 증거와
실제 정확도 개선을 구분한다. 표현·모델·추론 설정의 독립 원인 분해는 미실행이다.
기반 LLM 가중치는 바꾸지 않았으며, full neural MoE·전체 지능 원리 증명·자연 과제 일반화는 주장하지 않는다.

완료 비교 26회·43,296토큰, 학습 전 형식 실패 3회를 포함해 총 29회·50,265토큰이다.
실패 원본을 보존했고 완료 비교에서는 동일 구조화 JSON 전송 설정을 고정했다.
원본 응답과 A/b 재계산, 완전한 선택 문맥·역할 대조, durable RDF 재검증과
591-quads/4-graphs N-Quads parse를 통과했다. 관련 검사 8개, 타입·Effect 검사와 build 통과.
이전 지속학습의 +46.875%p와 합산하거나 동일 실험으로 해석하지 않는다.

<a id="scoped-continual-20261018"></a>

## 2026-10-18 — 지속학습 개선은 무엇에서 나왔나

사용자의 개선 이유 설명·HSWM 기록 요청에 따른 **AI 측정 해석**이다. 정본 정의나 전체 효능
판정을 바꾸지 않는다. 실험은 HSWM_LIKENESS의 평가기로 HSWM native 의미 관계를 격리 저장소에
학습·저장·재사용한 것이다. [실험 설계·전체 결과](../HSWM_LIKENESS/docs/CONTINUOUS_LEARNING_V3.md)와
[원본 evidence lock](../HSWM_LIKENESS/tools/continuous-learning-v3/evidence-lock.json)에 연결한다.

개선 경로는 **학습 관측에서 규칙 검색 → 현재 과제의 수정안 생성 → 기존 규칙 보존·native 저장
→ 저장 규칙을 계산기로 실행 → 실제 모델 응답 평가**다.

| 구성 | 실제로 한 일 | 확인한 범위 |
|---|---|---|
| 규칙 검색 | train 관측만으로 제한된 Boolean 문법의 식 7,212개를 검색하고, 실제 모델이 일치 후보를 patch로 반환 | 두 과제의 train 32개에서 문법 내 일치 함수가 하나였다. 모델이 도움 없이 규칙을 발견했다는 증거는 아니다. |
| 과제별 보존 | controller별 식을 나누고 해당 controller만 수정한다. 어댑터가 다른 규칙·기본값·예외 참조를 보존하고 native owner가 후보를 저장한다 | revision 0 → 1 → 2. 첫 과제는 두 번째 과제 학습 뒤에도 16/16. 이 merge 보존은 구현의 제약이다. |
| 계산기 보조 실행 | 저장된 식과 현재 입력만으로 AND/OR/NOT을 계산하고 모델에 제공한다. 모델의 최종 응답을 사후 교정하지 않는다 | 같은 최종 상태에서 보조 실행 32/32, 계산기 없는 모델 20/32(seed 17)·18/32(seed 29). |

**서로 다른 비교를 합치지 않는다.**

- 학습 전후 비교: **두 조건 모두 계산기를 사용**했다. 두 seed 모두 초기 17/32 → 1회차 후
  26/32 → 2회차 후 32/32, 총 +46.875%p다. 계산기를 마지막에만 추가해서 얻은 수치가 아니다.
  동일한 보조 실행 조건에서 학습으로 바뀐 그래프 상태의 효과를 관찰했다.
- 수정하지 않는 통제: 각 회차 부모의 규칙을 유지하고 관측만 추가한 상태는 17/32·26/32다.
  최종 후보 32/32는 2회차 통제보다 6/32(+18.75%p) 높다. 2회차 통제는 첫 규칙을 이미 가진다.
- 실행 보조 비교: 최종 상태의 계산기 없는 20/32·18/32와 보조 실행 32/32의 차이는 각각
  +37.5/+43.75%p다. 계산 결과와 그 사용 지시를 포함한 실행 조건의 유한 비교이며,
  이 차이를 학습 전후 +46.875%p에 더하지 않는다.

검색·과제별 merge·표현 방식·학습 관측 수를 하나씩 제거한 비교는 하지 않았다. 따라서 각 요소의
독립 기여율과 상호작용, 10월 15일 실패 대비 어떤 변경이 몇 %를 만들었는지는 미확정이다.
과거와 과제·분할도 달라 직접 비교할 수 없다. 두 seed는 같은 두 작성 과제의 반복이다.
Qwen 가중치는 갱신하지 않았고, 계산기 없는 초기 기준선은 미측정이다. 자연어 연구 과제,
장기 지속학습, 전체 HSWM·CR/FCL 효능으로 확대하지 않는다. Hyperon과의 실측 비교도 미실행이다.

측정 당시 82회·114,019토큰, 별도 프로세스의 최종 상태 재사용은 두 seed 모두 8/8이었다.
원본 응답 대조·RDF/PROV·SHACL·SPARQL 검증은 통과했다. 원본은 형제 저장소의 ignored
`.local/continuous-learning-2026-10-18/`에 있으며 공유 KG 게시나 운영 모델 반영을 뜻하지 않는다.
재검사는 HSWM_LIKENESS에서 `node tools/continuous-learning-v3/check.mjs .local/continuous-learning-2026-10-18/experiment`.
원본 부재는 `NOT_HYDRATED`, 구현 판본 차이는 drift로 처리하며 과거 pin을 현재 코드에 맞춰 바꾸지 않는다.
다음 검증은 기존 P1 실제 연구 질문에서 원문·판정 기준을 고정하고 직접 읽기와 비교하는 것이다.

## 측정 이력

| 날짜 | 결과 | 경계 |
|---|---|---|
| 2026-10-19 | `INSTRUMENT_RED`: 지정 100-commit 창의 core 35개(35%), 기준 50% 미달을 재확인했다. | 기존 closure-burden 검사 결과. 요청한 P01 실패·likeness 연결 검증 기록을 마무리하며 추가 실험으로 범위를 확대하지 않는다. |
| 2026-10-18 | `INSTRUMENT_RED`: closure burden의 지정 100-commit 창에서 core 35개(35%), 기준 50% 미달을 재확인했다. | `python3 scripts/check_hswm_closure_burden_cap.py` 결과. 연구 효능 판정이 아닌 작업 비중 보고다. 요청한 국지 활성화 진단·계측 기록을 마무리하고 추가 실험으로 범위를 확대하지 않는다. |
| 2026-10-13 | DGX budget diagnostic retained 26 cases after a 600s timeout: non-thinking/32 and /512 both **16/26**, identical answers; thinking/512 **11/26**, with 14 length failures and 1 timeout. Follow-up `thinking-1024-20261013T163700Z` completed 32 calls: **27/32 correct/valid**, family scores `[6,8,7,6]`, 5 length failures; **REVISE_LOCAL_EXECUTION**. On the shared 26 cases, thinking/1024 reached **23/26** with ~3.1× tokens and ~60.3× summed request latency versus non-thinking. | [runner and recovery](_research/inspect_comparison_v1/README.md#token-cap-and-thinking-mode-comparison) · [result and graph](../HSWM_LIKENESS/docs/LOCAL_EXECUTOR_EXPERIMENT_2026-10-12.md) · First run has 78 confirmed calls, total 78–96 unknown; unretained cases are not imputed. Later run changes token/time budgets together. Raw request/response audit PASS; development-exposed only, no independent holdout, causal attribution, W learning or HSWM efficacy claim. Private artifacts remain local and in designated run storage. |
| 2026-10-12 | DGX run `renderer-e1-20261012T052306Z` compared byte-identical historical JSON rendering with an ordered renderer on the same frozen oracle relation for 32 development-exposed cases. All 64 outputs were valid; legacy environmental correctness was **17/32**, ordered **14/32** (paired: 11 both-correct, 6 legacy-only, 3 ordered-only, 12 both-wrong). Predeclared decision: **REVISE_LOCAL_EXECUTION**; ordered renderer is not adopted. | [result](results/HSWM_RENDERER_COMPARISON_2026-10-12.md) · 4-family screen with family-level order counterbalance only. No fresh holdout, causal attribution, W learning, canonical graph/interpreter change, or general HSWM efficacy claim. Independent audit PASS recomputed the finite scores, token totals, latency sums, and family order from 34 inputs, 8 raw Inspect logs, and 64 request/response pairs. Next token/mode experiment NOT_RUN; private raw inputs/logs remain local. |
| 2026-10-07 | W1의 작성된 불리언 기준식과 이름·순서·값 교환, 입력 완전성, 실험 크기 관련 Lean 정리·보조정리 22개를 fresh compile·정리별 공리 검사했다. 실제 TS 변형 입력 768개 답·중간값 일치, 잘못된 입력 9종 거절, census/sentinel 구성과 전송 예정 요청 2,784건의 유한 구조·bytes 검사 통과. | [연구·전제](docs/research/HSWM_W1_REFERENCE_LEAN_2026-10-07.md) · [검증](docs/research/artifacts/hswm_w1_reference_2026-10-07/verification.v1.json) · [receipt](evidence/hswm_w1_reference_2026-10-07/fbb35c706e95009cce17bbc301f34d7bf63a6d9f3f7547aa1bb58d20e6dcfc0c.json) · 명시적 네 family 해석에 대한 유한 기준식 결과다. NLP 의미·JSON parser·전체 TS refinement·셔플 순서의 Lean 증명·실모델 효능은 아니다. 실제 모델 요청 0, T5–T9·전체 HSWM·metahumotonic·CR/FCL 완료 승격 없음. |
| 2026-10-04 | 허용·거절을 포함한 상태 동치에서 Step/Learn 추상화 조건과 구별 기록에 의한 불가능성을 증명했다. 새 Lean 선언 14개·기존 추상화 19개, lifecycle 19개·통계 44개 공리 재검사 통과. 새 모듈 fresh replay는 120초 미완료 뒤 300초 한도에서 143.452초에 통과했다. | [연구·전제](docs/research/HSWM_OPERATIONAL_QUOTIENT_LEAN_2026-10-04.md) · [검증](_research/operational_quotient_2026-10-04/verification.v1.json) · [receipt](evidence/hswm_operational_quotient_2026-10-04/cfafaa345a9bbd18d61af5668c3e3273ba1d669472457662ebfa8f8158a89184.json) · 결정적 관측 모형과 명시적 대표 상태 조건. 실제 planner refinement·실모델 효능·전체 HSWM·metahumotonic 완성·CR/FCL 승격은 없다. |
| 2026-09-28 | graph program과 TS/Effect 실행기를 구별하고 라이브 HSWM 정의의 폐기된 고정 분해를 발견해 출처 결속 정정 노트를 연결했다. 같은 고정 실행기가 durable program v0 `A→B`, 수동 승인한 v1 `B→A`를 재시작 후 실행한다. 관련 검사 13개, 타입·빌드·package export·SHACL·SPARQL과 잘못된 주장 3종 거절 검사 통과. W3C 원문 2개 hash 고정. | [방향·구현](docs/research/HSWM_GRAPH_PROGRAM_DIRECTION_2026-09-28.md) · [검증](_research/graph_program_direction_2026-09-28/verification.v1.json) · [receipt](evidence/hswm_graph_program_direction_2026-09-28/a04065b30832d0bc12de34e708d53109284fc636a56ea92a62cbece6f1a2d7fa.json) · scripted HTTP fixture의 순서 실행 검사다. 실제 LLM 효능·자율 program 학습·범용 CHU VM·새 Lean refinement·CR/FCL 승격은 없다. 라이브 원 canonical 본문은 writer 권한상 보존되며 정정 노트와 세 관계는 SECONDARY_AI/PROPOSED다. |
| 2026-09-28 | Lean 검증 범위 재점검: 새 26개 선언의 소스·공리 재검사, 구조·국소성 import closure fresh replay, 통계 프로젝트 선언 replay 통과. 원문 10개(PDF 4개)를 내려받아 SHA-256 검증하고 SampCert·Q-learning·CompCert 등과 비교했다. | [감사·원문](docs/research/HSWM_LEAN_VALIDATION_REVIEW_2026-09-28.md) · [검증](_research/lean_validation_review_2026-09-28/verification.v1.json) · [receipt](evidence/hswm_lean_validation_review_2026-09-28/4789790de17f6f6d3ee2d61faea68dff42b5cb11d8ac69a15a80bb5372c3957e.json) · Mathlib 포함 통계 전체 fresh replay는 600초 제한으로 미완료. 26개는 보조정리 포함이며 구조·조건부 통계 모델의 결과다. 직접 Lean wire 검사는 일관된 비사실적 의미문장도 수락한다. TS byte adapter 우회·전체 runtime refinement·LLM 효능·CR/FCL 승격을 주장하지 않는다. |
| 2026-09-28 | 전체 구현 첫 Lean 라운드: decoded 의미 실행 기록의 정확한 successor·선택 상태 읽기, 역할 read-set locality, 유한 history별 fresh-kernel 선택과 오류 예산을 추가했다. 새 정리·보조정리 26개와 기존 통계 정리 37개 공리 검사 통과. 실제 저장소의 후보/baseline 입력 수용 및 22개 구조 바꿔치기 거절, 관련 테스트 6개 통과. | [증명·경계](docs/research/HSWM_WHOLE_SYSTEM_LEAN_ROUND_2026-09-28.md) · [검증](_research/whole_system_lean_round_v1/verification.v1.json) · [receipt](evidence/hswm_whole_system_lean_round_2026-09-28/f29be716629ba211c08fc73b912f1e87e4bf40376ee32d7faaa402c8b584cb0c.json) · decoded Lean 정리와 실제 TS byte adapter 검사를 구별한다. 선택-before-heldout 시간 순서, full TS refinement, 실제 모델 효능, P4/P5·CR/FCL 완성은 주장하지 않으며 기존 음성 결과를 유지한다. |
| 2026-09-28 | 세 철학의 연산적 번역: 대표 상태를 가진 층 매핑의 필요·충분 조건, 출력 행동 구분의 최소성, 일반 typed n-ary 저장의 실행·학습 보존을 증명했다. 16개 모듈 fresh compile·새 정리 27개 공리 검사 통과. TS/Effect에서 선택된 durable graph의 다음 실행 연결을 구현했다. | [증명·전제](docs/research/HSWM_OPERATIONAL_PHILOSOPHY_PROOF_2026-09-28.md) · [검증](_research/operational_philosophy_proof_v1/lean-verification.v1.json) · [receipt](evidence/hswm_operational_philosophy_proof_2026-09-28/55a5444342911f790cb117b156b76513e20febf4db67ad87e0799c24673ff1b1.json) · 출력 동치는 guard를 보존하지 않는 반례와 기존 codec의 Role/Vertex 일반성 정정을 포함한다. TS 검사는 파일 저장소 fixture이며 평가 입력은 호출자 선언이다. 실모델 호출 0; 보편 최소비용·실모델 학습·전체 HSWM/CR/FCL은 미증명, 기존 음성 결과 유지. |
| 2026-09-28 | 독립·유계 평가 행에서 유한 후보 동시 오차 상계와 δ 반지름을 도출하고, 최대 b개 행 교체 보정·비용 포함 채택 타당성·검정력을 기존 canonical graph Learn/Step에 연결했다. 5개 모듈 fresh compile·새 정리/보조정리 37개 공리 검사 통과. | [증명·전제](docs/research/HSWM_FRESH_EVALUATION_LEAN_PROOF_2026-09-28.md) · [검증](_research/statistical_learning_proof_v1/lean-verification.v1.json) · [receipt](evidence/hswm_fresh_evaluation_lean_proof_2026-09-28/7ef8dbf1504bb24d9607621c7c92c8e42ed886fcffc8d86746ee4162a857f64e.json) · 한 번의 frozen round, 선언된 payoff/task law와 후보별 revise wrapper의 결과다. 실제 LLM 개선·적응 라운드·TS 수치 refinement·재귀적 전체 HSWM/CR/FCL은 미증명이며 기존 음성 결과를 유지한다. |
| 2026-09-27 | 정본 semantic text에서 실제 Step을 실행하고 outcome-bound Learn 후 같은 Step이 다시 읽는 통합 유한 모형을 증명했다. 새 정리 50개와 이전 33개 공리 검사·16개 모듈 fresh 컴파일 통과. 학습·guard와 분리된 4입력에서 참조 세계 점수 6/8→8/8, 동일 학습 기록의 대안 세계에서는 8/8→6/8이다. | [증명·가정](docs/research/HSWM_INTEGRATED_CLOSED_LOOP_PROOF_2026-09-27.md) · [검증](_research/integrated_hswm_proof_v1/lean-verification.v1.json) · [receipt](evidence/hswm_integrated_closed_loop_proof_2026-09-27/83aa8d65da865b0fc2c669da4a4ab3ad933c99d9913e430ce857e42ae87166a4.json) · 작성된 정확 인터프리터·유한 세계의 결과다. 실제 LLM/독립 outcome/보편 일반화/전체 HSWM·CR/FCL은 미증명이며 과거 음성 결과를 유지한다. |
| 2026-09-27 | 세 철학의 제한된 번역을 Lean 4.32.1로 검증했다. 새 정리 33개(층 매핑 9·표현 비용 10·의미 소프트웨어 14), 새 import 디렉터리에서 의존 모듈 포함 13개 컴파일·정리별 공리 검사 통과. | [해석과 가정](docs/research/HSWM_THREE_PHILOSOPHIES_LEAN_2026-09-27.md) · [검증](_research/three_philosophies_proof_v1/lean-verification.v1.json) · [receipt](evidence/hswm_three_philosophies_proof_2026-09-27/baa86d577fa18ff2d94d44387496614997bce3ae0d1bfa84f9d7b590ff29b207.json) · 작성된 유한 모형과 조건부 정리다. 비용 우위는 양방향 반례를 보존하며, 실제 LLM 개선·보편 최소비용·전체 CHU·CR/FCL을 증명하지 않는다. |
| 2026-09-27 | 기존 W1의 128개 작성된 reference 사례에서 다섯 bit 값의 10쌍 교환을 전수 계산했다. 40개 family×pair 중 13개는 최종 답이 불변이었다. 특히 문맥 `pel`·예외 `nub` 교환은 입력 64/128·이름 붙은 중간 출력 64/128이 바뀌지만 최종 답 변화는 0/128이다. | [연구 자기점검](docs/research/HSWM_RESEARCH_SELF_REVIEW_2026-09-27.md) · [전수 결과](results/HSWM_LOCAL_SEMANTIC_BINDING_AUDIT_2026-09-27.json) · [receipt](evidence/hswm_local_semantic_binding_audit_2026-09-27/759cf5860b8a97a180ebe52a54ef51395e797625a327589f5ba66c64298a32fb.json) · 작성된 과제의 대조 민감도 진단, 모델 호출 0. 실제 LLM 성능·의미 학습 결과가 아니며 기존 역할 교환 실험·음성 판정·CR/FCL은 변경하지 않는다. |
| 2026-09-21 | `INSTRUMENT_RED`: 기존 closure burden 점검에서 최근 100 commit 중 core 35개(35%)로 기준 50% 미달. | `scripts/check_hswm_closure_burden_cap.py` 실행 결과. 연구 효능 판정이 아닌 작업 비중 보고이며, 이번 요청의 결과·KG 기록을 마무리하고 추가 실험으로 범위를 넓히지 않는다. |
| 2026-09-21 | Jev의 typed 결정·확률 보정 원리를 기존 4B 국소 LLM에 적용해 DGX에서 평가 960회·학습 관련 8회 완료. 직접 확률 480/480 유효·평균 71.95ms, JSON 389/480·970.71ms. learned test의 판정값 정답은 양쪽 26/48이며 직접 확률의 보정 후 NLL 0.954는 평탄 기준 0.693보다 나쁘다. 4개 revision은 모두 의미 필드가 그대로인 no-op이었다. | [결과](results/HSWM_JEV_PRINCIPLES_2026-09-21.md) · [원리별 구조](docs/research/HSWM_JEV_PRINCIPLES_2026-09-21.md) · [receipt](evidence/hswm_jev_principles_2026-09-21/152e104688bc2f841a68d28a288dee59731c49dcb5ca04ebbbf1ea0aaa162898.json) · 출력 비용·안정성 개선만 관측. 의미 학습 개선 없음; 기존 LM logits 및 사후 온도 보정이며 Jev/RLCD·공동 head·병렬 계산의 재현이 아니다. 반복 요청의 판정 변동 보존, CR/FCL 승격 없음. |
| 2026-09-20 | DGX의 native TypeScript/Effect 의미 실행·관측 결합·수정·재시작 경로를 세 조건으로 실행했다. 총 HTTP 200 응답 290개, 보고 토큰 695,417, 합계 944.566초. 최종 4B 형식 통제 조건은 16 trial × 6 arm × 20 heldout 평가이며 수정 전/후 모두 **155/320**, feedback-only **156/320**, oracle **166/320**이다. canonical 제거·복원 및 feedback 일치 각각 16/16. | [결과](results/HSWM_DGX_SEMANTIC_LEARNING_2026-09-20.md) · [내용 주소형 receipt](evidence/hswm_dgx_semantic_learning_2026-09-20/0eb4eb8b79c2a4abcb7fe7b220f48c5094e2a1aedfb99f87f9047f297692baed.json) · **의미 수정 이득 미관측**. v1 serving/복사 실패와 v2 형식 실패 보존. oracle 실행부터 재검증하도록 경로 변경; 모델 크기·Hyperon·동등 비용·외부 환경 비교 미평가, CR/FCL 및 기존 RED 유지. |
| 2026-09-20 | DGX 기존 Qwen3.6-35B-A3B-FP8 서비스로 16개 합성 입력 × 5조건, 80회 추론을 완료하고 data-01에 보존했다. 원본·열거 순서 변경·동일 prompt 재입력은 16/16, 역할 사실 교환은 원래 라벨 기준 14/16(바뀐 입력 정답 기준 16/16), 의미 제거는 15/16이다. | [결과](results/HSWM_LOCAL_SEMANTIC_PROBE_2026-09-20.md) · [내용 주소형 receipt](evidence/hswm_local_semantic_probe_2026-09-20/96cd695d7d8996c2f0cb728bf454d814519971e1001046f9c07868bc324012b2.json) · 국소 해석 관측만. 의미 제거도 높아 추가 의미 효용 미확립, checkpoint commit 미확인, 동등 비용·canonical revision 학습/복원·Hyperon 비교 미평가. 기존 RED 및 CR/FCL 판정 유지. |
| 2026-09-08 | USL native snapshot·유한 relation-program 측정기구의 네 시도를 보존했다: 01·04 완료, 02·03 mapping 오류로 중단. 최종 고정 protocol·46 source pin에서 391 후보 중 3-hop AST가 B 12/12, REMOVE 0/12, byte-exact RESTORE 12/12였고 동일 native 정보·학습기도 12/12였다. 같은 owner read의 metadata로 원본 역할 배열 순서를 복구했고 source digest 타입 결함을 수리했다. | [결과와 한계](results/HSWM_USL_RELATION_INSTRUMENT_RESULTS_2026-09-08.md) · [전체 시도 receipt](evidence/hswm_usl_relation_instrument_2026-09-08/f6d2908d4d58e96583736680563e58cba1e27836974f7e8f96d1a07aa222c2e9.json) · **작성된 같은-process transport/finite DSL qualification만**. 실패 두 건은 NO_EFFICACY_VERDICT이며 삭제하지 않는다. 서로 다른 버전의 완료 시도를 독립 반복으로 합산하지 않는다. LLM·live KG·독립 outcome custody·canonical admission은 없고 G0 NOT_PASSED·G1 NOT_EVALUATED·FCL/P1 이전 상태 유지. |
| 2026-09-06 | B0 successor v2와 S-5 비교 완료: frozen fresh B0 12/12 valid, train 0/8·valid_seen 0/4, 240 tokenize + 240 completion·invalid 0; preregistered `FLOOR_OR_INSTRUMENT_REPAIR`. B2 v3는 train 1/8·valid_seen 0/4, 225 action + 1 reflection per phase. 각각 독립 cohort·unpaired·budget unmatched, efficacy/gain 추론 없음. 기존 B0/B2 실패 유지; G0 NOT_PASSED·G1 NOT_EVALUATED·D4 미완료·S6 open. | [B0 results](results/HSWM_ALFWORLD_B0_SUCCESSOR_RESULTS_2026-09-06.md) · [S-5 comparison](results/HSWM_S5_B0_B2_COMPARISON_2026-09-06.md) · [evidence](evidence/EVIDENCE_HSWM_ALFWORLD_B0_SUCCESSOR_2026-09-06.json) |
| 2026-09-06 | frozen B2 text-lesson v3가 12 episode를 완료했다. train 8/8 중 success 1(0.125), descriptive valid_seen 4/4 중 success 0(0.0)이다. 성공한 train terminal 1개가 reflection 1개와 retained external lesson 1개를 만들었고 valid_seen 전에 freeze됐다. service observed request는 tokenize 226·completion 226(action 각 225, reflection 각 1)이며 usage unknown은 0이다. | [B2 v3 result](results/HSWM_EXPEL_B2_TEXT_LESSON_V3_RESULTS_2026-09-06.md) · [evidence](evidence/EVIDENCE_HSWM_EXPEL_B2_TEXT_LESSON_V3_2026-09-06.json) · exploratory external-text comparator만의 결과다. B0 paired estimate·performance ranking·G0/G1·canonical HSWM admission·효능 근거가 아니며 valid_seen은 descriptive이고 S-5 수치 비교는 B0 successor 결과 전까지 미완료다. |
| 2026-09-06 | B2 text-lesson v2는 첫 train actor frame 뒤 tokenizer HTTP 400(두 system message 순서 거부)에서 `INCONCLUSIVE_MEASUREMENT_NOT_READY`로 봉인됐다. tokenize issued 1의 usage는 unknown이고 completion·environment action·reflection·freeze·evaluation은 0 observed다. | [B2 v2 result](results/HSWM_EXPEL_B2_TEXT_LESSON_V2_RESULTS_2026-09-06.md) · [evidence](evidence/EVIDENCE_HSWM_EXPEL_B2_TEXT_LESSON_V2_2026-09-06.json) · prompt serialization/runtime measurement failure이며 lesson algorithm 음성 결과·performance estimate·B0/B2 비교가 아니다. G0 NOT_PASSED·G1 NOT_EVALUATED. |
| 2026-09-06 | frozen B2 text-lesson v1 selection(8 train·4 descriptive valid_seen, valid_unseen 0) 뒤 occurrence가 pre-lease asset binding에서 `VOID_PROTOCOL_OR_EVIDENCE_BINDING_BREACH`로 봉인됐다. start marker·lease·game/environment·model POST·lesson sequence가 없고 public void receipt의 issued count도 없어 호출 0을 측정값으로 쓰지 않는다. 첫 no-op module launcher의 exit 0은 output 없는 launcher 결함이며 성공이 아니다. | [B2 v1 result](results/HSWM_EXPEL_B2_TEXT_LESSON_V1_RESULTS_2026-09-06.md) · [evidence](evidence/EVIDENCE_HSWM_EXPEL_B2_TEXT_LESSON_V1_2026-09-06.json) · source-pinned selected files가 제공 asset root에 0개였다는 binding failure이며 lesson algorithm 실패·B2 success rate·B0/B2 수치 비교가 아니다. S-5 comparison incomplete, G0 NOT_PASSED·G1 NOT_EVALUATED·효능 추론 금지. v2는 별도 prospective successor이며 이 행은 freeze하지 않는다. |
| 2026-09-06 | 영구 저장소에 보존된 **2026-08-30 B0 소비 occurrence**를 복구·재검증해 첫 결과 파일을 체크인했다. 첫 train episode가 `AlfworldTextRuntimeError`로 중단되어 attempted 1·invalid 1·completed 0, 모델 호출·환경 행동·HTTP POST 모두 0이다. terminal은 `INCONCLUSIVE_MEASUREMENT_NOT_READY`이며 성공률·headroom은 산출 불가다. 원본 archive와 공개 집계의 SHA 결속을 DGX에서 재검증했고 재실행하지 않았다. | [B0 결과](results/HSWM_ALFWORLD_B0_CALIBRATION_RESULTS_2026-08-30.md) · [evidence](evidence/EVIDENCE_HSWM_ALFWORLD_B0_CALIBRATION_2026-08-30.json) · 과거 실행 실패의 누락 기록 복구이며 새 occurrence·0% 성공률·유효 comparator ceiling이 아님. S-5 미완료(B2 결과 없음), G0 NOT_PASSED·G1 NOT_EVALUATED·효능 추론 금지. |
| 2026-09-06 | v5 규칙 개정(stateful arm을 stateful stratum별 ≥15/16로 게이트, 통제는 pooled ≤21/32, no-state의 자기 순서 패턴은 보고만) opaque G0-local occurrence를 같은 frozen 모델·이미지·GB10에서 32 episode × 10 call로 한 번 실행했다(protocol `180f7e5f…1892e`, 등록부 `COMPLETED_NO_RERUN`). ACTIVE 32/32(두 stateful stratum 모두 16/16)·RESTORE 32/32·FORCED_OPPOSITE 0/32·SHAM 16/32·NO_UPDATE 16/32·REMOVE 16/32, `delta_state=0.625`, Permit commit 96, exact remove/restore 32/32, 평가자 salt 검증 32/32(별도 OS 사용자 32/32). frozen v5 규칙의 모든 조항이 성립해 봉인 terminal은 `V3_COMPLETE_G0_LOCAL_IDENTIFIABILITY_OBSERVED_NO_EFFICACY_INFERENCE`, claim ceiling `MEASUREMENT_READY_SINGLE_OWNER_UNDER_DECLARED_OPAQUE_TASK`다. 같은 날 v3·v4(각 32 episode)까지 합쳐 stateful arm 96/96 대 forced-opposite 0/96, no-state 48/96(엄격한 첫 후보 기본값)이었다. | [`result`](results/HSWM_G1_OPAQUE_IDENTIFIABILITY_V5_RESULTS_2026-09-06.md) · [`public redacted projection`](results/raw/hswm_g1_opaque_identifiability_v5_2026-09-06/public_redacted_projection.json) · [`verification`](results/raw/hswm_g1_opaque_identifiability_v5_2026-09-06/independent_verification.json) · [`evidence`](evidence/EVIDENCE_HSWM_G1_OPAQUE_IDENTIFIABILITY_V5_2026-09-06.json) · **G0-local `MEASUREMENT_READY_SINGLE_OWNER` 후보 관측 / G0 `NOT_PASSED`(G0-external 유예) / G1 `NOT_EVALUATED` / 효능 추론 금지**. v5 규칙은 v3·v4가 통제 조항의 구성적 불충족을 드러낸 뒤 새 preregistration으로 freeze됐고 v3·v4 terminal은 그대로다(RG-4). custody는 OS 사용자 분리이지 권한 분리가 아니며 second party 없이 G0-external은 열리지 않는다. canonical HSWM admission·held-out 행동·reuse-first 비교·8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가, live KG는 occurrence로 바뀌지 않았다. |
| 2026-09-06 | v4 설계 개정(no-state arm 후보 순서를 seed에서 독립·stateful stratum별 8/8 균형) opaque G0-local occurrence를 같은 frozen 모델·이미지·GB10에서 32 episode × 10 call로 한 번 실행했다(protocol `052f5198…32017`, 등록부 `COMPLETED_NO_RERUN`). ACTIVE 32/32·RESTORE 32/32·FORCED_OPPOSITE 0/32·SHAM 14/32·NO_UPDATE 16/32·REMOVE 16/32, `delta_state=0.641`, Permit commit 96, exact remove/restore 32/32, 평가자 salt 검증 32/32. 순서 독립화 뒤에도 NO_UPDATE·REMOVE는 자기 순서 기준 첫 번째일 때 16/16, 둘째일 때 0/16이라 규칙의 no-state stratum 상한(16 중 12) 조항은 엄격한 첫 후보 기본값에 대해 구성상 만족 불가능한 것으로 드러났고, terminal은 `V3_COMPLETE_NO_SEPARATION_NO_EFFICACY_INFERENCE`다. stateful arm은 stateful 순서의 두 stratum 모두에서 32/32였다. | [`result`](results/HSWM_G1_OPAQUE_IDENTIFIABILITY_V4_RESULTS_2026-09-06.md) · [`public redacted projection`](results/raw/hswm_g1_opaque_identifiability_v4_2026-09-06/public_redacted_projection.json) · [`verification`](results/raw/hswm_g1_opaque_identifiability_v4_2026-09-06/independent_verification.json) · [`evidence`](evidence/EVIDENCE_HSWM_G1_OPAQUE_IDENTIFIABILITY_V4_2026-09-06.json) · **instrument validation only / 통제 조항의 preregistration 결함 확인 / G0-local `MEASUREMENT_READY` 미관측 / G0 `NOT_PASSED` / G1 `NOT_EVALUATED` / 효능 추론 금지**. 봉인된 terminal은 재채점하지 않으며(RG-4), 통제 조항을 stateful arm의 stratum별 하한과 통제의 pooled chance 상한으로 바꾼 v5는 새 preregistration이다. custody는 OS 사용자 분리이지 권한 분리가 아니고 G0-external은 유예, live KG는 occurrence로 바뀌지 않았다. |
| 2026-09-06 | 사전등록 opaque v3(G0-local, D-1) occurrence를 frozen `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`, vLLM `0.25.1`, NVIDIA GB10에서 32 episode × 10 call로 한 번 실행했다(protocol `2363815e…96fc6`, 등록부 `COMPLETED_NO_RERUN`). 320 completion·320 tokenizer POST가 retry/refill 없이 완료됐고, ACTIVE 32/32·RESTORE 32/32·FORCED_OPPOSITE 0/32·OUTCOME_INDEPENDENT_SHAM 20/32·NO_UPDATE 16/32·REMOVE 16/32, `delta_state=0.594 >= 0.5`, credited admission 32/32/32, Atom v2 local Permit commit 96, exact remove/restore 32/32, 평가자 salt 검증 32/32(별도 OS 사용자 32/32). 그러나 no-state arm의 stratum별 상한(16 중 12)을 NO_UPDATE·REMOVE가 position-1 stratum에서 16/16으로 넘겨 frozen 규칙상 terminal은 `V3_COMPLETE_NO_SEPARATION_NO_EFFICACY_INFERENCE`다. 같은 날 첫 시도(protocol `4d049c7b…4e6d`)는 320 call 봉인·reveal 공개 뒤 actor가 평가자 전용 ledger를 stat하다 PermissionError로 abort돼 `INCONCLUSIVE_MEASUREMENT_NOT_READY`로 봉인됐고, 결함을 고쳐 SR-3에 따라 24시간 안에 새 seed·reveal·등록부로 재실행한 것이 이 결과다. | [`result`](results/HSWM_G1_OPAQUE_IDENTIFIABILITY_V3_RESULTS_2026-09-06.md) · [`public redacted projection`](results/raw/hswm_g1_opaque_identifiability_v3_2026-09-06/public_redacted_projection.json) · [`verification`](results/raw/hswm_g1_opaque_identifiability_v3_2026-09-06/independent_verification.json) · [`evidence`](evidence/EVIDENCE_HSWM_G1_OPAQUE_IDENTIFIABILITY_V3_2026-09-06.json) · **instrument validation only / G0-local `MEASUREMENT_READY` 미관측 / G0 `NOT_PASSED` / G1 `NOT_EVALUATED` / 효능 추론 금지**. position-2 stratum에서 stateful arm 16/16 대 no-state 0/16은 기술 통계일 뿐 사전등록 estimand가 아니며, stratum 내 대비 규칙은 새 preregistration이지 이 규칙의 수정이 아니다. actor 계정이 passwordless sudo를 가지므로 custody는 OS 사용자 분리이지 권한 분리가 아니고 G0-external은 계속 유예된다. canonical HSWM admission·reuse-first 비교·8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가, live KG는 occurrence로 바뀌지 않았다. |
| 2026-08-30 | episode-secret opaque action을 쓰는 사전등록 G0 identifiability v2를 frozen `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`, vLLM `0.25.1`, NVIDIA GB10에서 8 episode × 8 call로 한 번 실행했다. 64 completion·64 tokenizer POST가 retry/refill 없이 완료됐고, ACTIVE 8/8·FORCED_OPPOSITE_FEEDBACK 0/8·NO_UPDATE 4/8·REMOVE 4/8·RESTORE 8/8, `delta_state=2/3 >= 7/12`로 등록된 탐색 identifiability 임계값을 모두 관측했다. ACTIVE/반대피드백 credit·admission은 각각 8회, exact remove/restore는 8/8이었다. 별도 frozen verifier가 protocol/reveal/registry/runtime join을 공개 digest로 재검증했고, 비공개 read-only byte audit도 512 journal event·private archive 63파일에서 불일치 0을 확인했으나 후자는 별도 공개 receipt가 없는 보조 검토다. | [`result`](results/HSWM_G1_OPAQUE_IDENTIFIABILITY_V2_RESULTS_2026-08-30.md) · [`public redacted projection`](results/raw/hswm_g1_opaque_identifiability_v2_2026-08-30/public_redacted_projection.json) · [`verification`](results/raw/hswm_g1_opaque_identifiability_v2_2026-08-30/independent_verification.json) · [`evidence`](evidence/EVIDENCE_HSWM_G1_OPAQUE_IDENTIFIABILITY_V2_2026-08-30.json) SHA-256 `039081ad…3b3297` · **탐색적 local state-readout 식별성 관측일 뿐 G0 `NOT_PASSED`, G1 `NOT_EVALUATED`, 효능 추론 금지**. NO_UPDATE/REMOVE는 정답 위치가 첫째일 때 4/4, 둘째일 때 0/4인 position bias를 보였고 strict five-branch signature는 0이다. same-process evaluator는 독립 G0/CF-07이 아니며 forced-opposite는 outcome-independent sham이 아니다. reuse-first baseline 비교·canonical Atom v2 Permit/HSWM admission·8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가, live KG는 바꾸지 않았다. |
| 2026-08-30 | 첫 최소 G1-shaped DGX occurrence를 frozen `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`, vLLM `0.25.1`, NVIDIA GB10에서 실행했다. 8개 completion과 8개 tokenizer preflight가 retry 없이 성공했고, 64-row raw journal·one-shot registry·runtime final attestation에 대한 별도 frozen verification run의 local structural replay가 `VALID_LOCAL_FROZEN_DGX_EXPLORATORY_EXECUTION`을 반환했다. 로컬 `trajectory→outcome→credit→permit→admission→fresh probe→remove→restore`가 관통됐고 ACTIVE state `0efc…e1ed`를 exact genesis `c67d…b2f`로 제거한 뒤 byte-identical state hash로 복원했다. 그러나 ACTIVE/SHAM/NO_UPDATE/REMOVE/RESTORE가 모두 같은 정답을 냈고 사전고정 sham feedback도 ACTIVE와 같아 등록 five-branch pattern은 `false`였다. | [`result`](results/HSWM_G1_MICRO_EXPLORATORY_RESULTS_2026-08-30.md) · [`raw bundle`](results/raw/hswm_g1_micro_exploratory_2026-08-30/result.json) · [`exact journal`](results/raw/hswm_g1_micro_exploratory_2026-08-30/attempt_ledger.jsonl) · [`evidence`](evidence/EVIDENCE_HSWM_G1_MICRO_EXPLORATORY_2026-08-30.json) SHA-256 `66730545…712700` · **material instrument validation only / behavioral causal contrast 미관측 / G0 `NOT_PASSED` / G1 `NOT_EVALUATED` / 효능 추론 금지**. NO_UPDATE도 정답이어서 이 단일 측정 item에서 value-revealing task가 baseline-saturated였으며, 단일 stochastic occurrence는 zero effect나 HSWM 무효를 증명하지 않는다. local grant는 Atom v2 Permit·canonical HSWM admission이 아니고, 8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가, live KG는 바꾸지 않았다. |
| 2026-08-30 | Q1 뒤 사후 선택한 `QCASE-024` MI-2 randomized-launch v1을 frozen `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`, vLLM `0.25.1`, NVIDIA GB10에서 12쌍·24 fresh launch로 실행했다. write-once plan을 첫 launch 전에 소비했고 48/48 serial POST가 retry 없이 성공했다. 별도 frozen verifier가 172-row hash-chain ledger, 24개 distinct service incarnation, 24개 teardown, 274개 content blob과 400개 허용 schedule의 exact reduction을 재검증했다. Primary unit은 각 launch의 `R001` 24개뿐이다. exact-content TV는 `T=5`, `p=120/400=0.30`; 고정 row-20 token-score margin은 `T=1.1249996423721318`, `p=236/400=0.59`로 둘 다 Bonferroni `α=0.025`를 넘었다. frozen family label은 `FINITE_RANDOMIZED_NO_ARM_ASSOCIATION_DETECTED`다. | [`result`](results/HSWM_DNRD5_QCASE024_MI2_RANDOMIZED_LAUNCH_RESULTS_2026-08-30.md) · [`raw projection`](results/raw/dnrd5_qcase024_mi_2_launch_crossed_v1_result_2026-08-30.json) · [`exact ledger`](results/raw/dnrd5_qcase024_mi_2_launch_crossed_v1_attempt_ledger_2026-08-30.jsonl) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD5_QCASE024_MI2_RANDOMIZED_LAUNCH_2026-08-30.json) SHA-256 `d554ab3a…fcf3a0` · **finite randomized non-detection일 뿐 zero effect·equivalence·determinism·no-interference 증명이나 direct async/scheduler attribution이 아님**. Source A는 계속 refused, DNRD-5 causal effect는 `NOT_EVALUATED`, HSWM learning·8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가이며 live KG는 바꾸지 않았다. |
| 2026-08-29 | Q1 뒤 사후 선택한 `QCASE-024` mechanism-isolation v4를 frozen `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`, vLLM `0.25.1`, NVIDIA GB10에서 fresh-server `enabled→disabled→disabled→enabled` 4블록×4회로 실행했다. 16/16 POST가 성공하고 retry 0이었으며 별도 frozen verifier가 39-row ledger·4개 distinct server identity·80개 content blob·첫 분기 byte/token을 재검증했다. 각 블록의 assistant-content UTF-8은 4/4 exact였지만 양 arm 모두 동일한 두 content를 4회씩 내어 등록 패턴은 `BOTH_ARMS_VARIATION`이다. 관측 순서는 194-byte(`fa0f…19a22`), 234-byte(`14bc…262a31`), 194-byte, 234-byte였고 최초 차이는 byte offset 53의 ` indicates` 대 ` explicitly`였다. | [`result`](results/HSWM_DNRD5_QCASE024_MECHANISM_ISOLATION_RESULTS_2026-08-29.md) · [`raw projection`](results/raw/dnrd5_qcase024_mi_1_content_v4_result_2026-08-29.json) · [`exact ledger`](results/raw/dnrd5_qcase024_mi_1_content_v4_attempt_ledger_2026-08-29.jsonl) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD5_QCASE024_MECHANISM_ISOLATION_2026-08-29.json) SHA-256 `82807014…b34681` · **finite post-result diagnostic `BOTH_ARMS_VARIATION` / async-off는 두 fresh disabled block의 byte identity를 보장하는 충분조건이 아님 / async·launch order·GDN·FP8·kernel 인과는 미식별**. Source A는 계속 refused, DNRD-5 causal effect는 `NOT_EVALUATED`, HSWM learning·8 FCL·HSWM-of-HSWMs·의식·selfhood·scale-invariant causal closure는 미평가이며 live KG는 바꾸지 않았다. |
| 2026-08-29 | Frozen DGX live Q1 v3에서 `Qwen/Qwen3.6-35B-A3B-FP8` revision `95a723…3d989`와 vLLM `0.25.1`의 단일-sequence·prefix-off·eager·V1-multiprocessing-off 구성으로 public-synthetic 24 cases × 4 replicas를 실행했다. 96/96 POST가 HTTP success, retry 0으로 봉인됐고 frozen independent verifier가 195-row ledger를 재검증했다. 그러나 `QCASE-024`의 네 exact assistant-content 중 R3 rationale 하나가 다른 의미의 bytes를 생성해 preregistered terminal은 `LIVE_FALSIFIED_EXACT_ASSISTANT_CONTENT_UTF8_ON_FROZEN_Q1`이다. 23/24 exact와 95/96 modal match, 네 answer의 `VISTA` 일치는 기술값이며 모집단 반복률·correctness·원인 증거가 아니다. | [`result`](results/HSWM_DNRD5_DGX_LIVE_Q1_RESULTS_2026-08-29.md) · [`raw projection`](results/raw/dnrd5_dgx_live_q1_result_2026-08-29.json) · [`exact ledger`](results/raw/dnrd5_dgx_live_q1_attempt_ledger_2026-08-29.jsonl) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD5_DGX_LIVE_Q1_2026-08-29.json) · **finite Q1 exactness `FALSIFIED` / Source-A `SOURCE_A_REFUSED_EXACTNESS_UNQUALIFIED` / DNRD-5 causal effect `NOT_EVALUATED`**. Source-A freeze/artifact와 DNRD-5 causal call은 0이며 이 plan은 소비돼 수리·재실행·재판정할 수 없다. batch invariance·provider-wide determinism·GDN/FP8/scheduler 원인·HSWM learning/efficacy·FCL·consciousness·selfhood·scale-invariant causal closure는 미판정이고 live KG는 바꾸지 않는다. |
| 2026-08-29 | DNRD-5 causal occurrence에 앞선 DGX Q0 response-reproducibility qualification을 시작했다. frozen 96-call schedule의 첫 `DNRD5-Q-005-R004`만 dispatch되어 HTTP 200·served model·stop·usage·ordinary strict JSON·response schema 검증을 통과했지만, vLLM raw envelope가 canonical-json/v1 바이트가 아니어서 gateway의 `parse_canonical(observed.body)`에서 `CANONICALJSONERROR`로 소비됐다. zero-retry ledger는 marker/START/FAILED terminal 3행을 정확히 보존한다. Q0 plan은 24개 request hash를 precommit했지만 gateway는 dispatch된 request만 저장했고, independent verifier는 대응하는 request blob 전부를 요구해 `corpus request_sha256 blob missing`으로 exit 2하고 closure 파일을 쓰지 않았다. | [`result`](results/HSWM_DNRD5_Q0_QUALIFICATION_RESULTS_2026-08-29.md) · [`forensic projection`](results/raw/dnrd5_q0_qualification_refusal_2026-08-29.json) · [`exact ledger`](results/raw/dnrd5_q0_attempt_ledger_2026-08-29.jsonl) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD5_Q0_QUALIFICATION_REFUSAL_2026-08-29.json) · **Q0 consumed/non-closeable / Source-A eligibility `SOURCE_A_REFUSED_EXACTNESS_UNQUALIFIED` / 과학 `UNJUDGED`**. 이는 Source-A freeze나 artifact가 아니며 둘 다 생성되지 않았다. frozen Q0 terminal은 발행되지 않았고 provider isolation도 cache·concurrency·cross-process interference가 닫히지 않아 Source A에 부적격이다. DNRD-5 causal block/call은 0이며 이는 null effect가 아니다. 이 root의 repair·retry·resume·replacement·relabel·rejudgment와 Source B·future randomness·300-block occurrence는 금지된다. |
| 2026-08-28 | 별도 해시 비준을 요구하지 않도록 광범위 연구 계속 권한을 prereg에 고정한 HSWM-DNRD-4S1 singleton을 최초 eligible Quicknet round `31702887`에서 정확히 한 번 실행했다. training 32회와 evaluation 96회, 총 128회가 retry·cache hit 없이 완료되어 model/runner 원장 각 256행, candidate와 5,230-artifact bundle이 봉인됐다. 그러나 executor는 새 seed-material schema `hswm-dnrd4s1-future-seed-material/v1`로 seed `4403ca…cd44`를 만든 반면 frozen independent judge에는 구 schema `hswm-dnrd-future-seed-material/v5`가 남아 `db30f2…fa2f`를 재도출했고, sole judgment가 stream route check 전에 `VOID_PROTOCOL`을 반환했다. | [`result`](results/HSWM_DNRD_4S1_DIAGNOSTIC_RESULTS_2026-08-28.md) · [`raw judgment`](results/raw/dnrd_4s1_judgment_2026-08-28.json) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD_4S1_ADJUDICATION_2026-08-28.json) · **instrument `VOID_PROTOCOL` / 과학 `UNJUDGED`**. 128-call trace와 exhaustive bundle은 보존됐지만 full replay와 verified occurrence가 성립하지 않아 persistence·recovery·rollback·derangement·replay·causal credit·LLM/HSWM learning·utility·Permit을 승격하지 않는다. marker가 소모돼 수리·재실행·재판정·두 번째 pulse는 금지된다. 다음 연구는 하네스 GO를 반복하는 S2가 아니라 별도 [`DNRD-5 causal design`](docs/research/HSWM_DNRD_5_CAUSAL_MACROPLASTICITY_DESIGN_2026-08-28.md)에서 outcome→credit→revision→fresh behavior를 대조군과 검증한다. |
| 2026-08-28 | exact-hash 비준된 HSWM-DNRD-3 singleton을 최초 eligible Quicknet round `31695950`에서 실행해 training 32회와 heldout 96회, 총 128회가 live boundary에서 모두 `OBSERVED`·`ACCEPTED`되고 runner도 128개 pre-dispatch readout과 128개 completed row를 남겼다. 그러나 서버의 strict-schema JSON 128개가 모두 의미적으로 유효한 52-byte pretty JSON이었고, frozen runner는 이를 compact canonical JSON과 byte-exact 비교해 마지막 원장 검증에서 `ValueError` inconclusive를 냈다. 이어 manifest에 정식 결속된 0-byte `@standard-schema/spec/dist/index.js`를 executor는 복사·index했지만 frozen judge는 empty artifact로 금지해 `VOID_PROTOCOL`을 반환했다. | [`result`](results/HSWM_DNRD_3_DIAGNOSTIC_RESULTS_2026-08-28.md) · [`raw judgment`](results/raw/dnrd_3_judgment_2026-08-28.json) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD_3_ADJUDICATION_2026-08-28.json) · **instrument `VOID_PROTOCOL` / 과학 `UNJUDGED`**. 128-call trace는 보존됐지만 candidate·bridge-state evidence·raw mount closure 생성 전 실패했고 judge가 bundle을 검증하지 못했으므로 mechanics 결과로 승격하지 않는다. attempt marker가 소모돼 재시도·재개·수리·교체·두 번째 pulse는 금지되며 persistence·recovery·rollback·derangement·replay·LLM learning·utility·HSWM efficacy·Permit은 성립하지 않는다. |
| 2026-08-28 | exact-hash 비준된 HSWM-DNRD-2 singleton을 최초 eligible Quicknet round `31692077`에 실행했다. 고정 deployment preflight는 통과했고 training 1·2번은 exact 26-byte token으로 수락됐지만, 3번 HTTP 200이 64-token ceiling을 모두 쓰며 `finish_reason=length`가 되어 `FINISH_REASON_NOT_STOP`으로 거부됐다. runner는 3-call inconclusive를 메모리에서 형성했으나 production durable-ledger 검증 코드가 `None.read_bytes()`를 호출하는 확정 결함으로 terminal과 `bundle_index.json`을 쓰기 전에 exit 1이 됐다. active/Source-A frozen judge는 원본에 `candidate.json`과 `inconclusive.json`이 없어 byte-identical `JUDGMENT_REFUSED` exit 2를 반환했다. | [`result`](results/HSWM_DNRD_2_DIAGNOSTIC_RESULTS_2026-08-28.md) · [`raw judge refusal`](results/raw/dnrd_2_judgment_2026-08-28.json) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD_2_ADJUDICATION_REFUSAL_2026-08-28.json) · **instrument `JUDGMENT_REFUSED` / preregistered terminal 미발행 / 과학 `UNJUDGED`**. attempt marker가 소모돼 재시도·재개·교체·두 번째 pulse와 사후 artifact/index 보완은 금지된다. 두 accepted prefix는 불완전·미인덱스라 mechanics 증거로 승격하지 않으며 persistence·recovery·rollback·derangement·replay·LLM learning·utility·HSWM efficacy·Permit은 성립하지 않는다. |
| 2026-08-27 | exact-hash 비준된 HSWM-DNRD-1 singleton을 첫 eligible Quicknet round `31680564`에서 실행했다. 고정 3-call deployment preflight는 통과했지만 첫 training chat HTTP 200의 `finish_reason`이 frozen contract의 exact `stop`이 아니어서 1 call 뒤 `LiveBoundaryError` inconclusive가 됐다. 이어 실제 `@types/node` closure의 `assert/strict.d.ts`·`assert.d.ts` prefix 충돌에서 `Path` 정렬과 serialized path 정렬이 달라 mandatory `bundle_index.json` 봉인이 실패했고, frozen judge는 `VOID_PROTOCOL`을 반환했다. | [`result`](results/HSWM_DNRD_1_DIAGNOSTIC_RESULTS_2026-08-27.md) · [`raw judgment`](results/raw/dnrd_1_judgment_2026-08-27.json) · [`evidence`](evidence/EVIDENCE_HSWM_DNRD_1_ADJUDICATION_2026-08-27.json) · **instrument `VOID_PROTOCOL` / 과학 `UNJUDGED`**. attempt marker가 소모돼 재시도·재개·교체·두 번째 pulse는 금지된다. routing persistence·rollback·derangement·replay는 측정되지 않았고 LLM learning·utility·HSWM efficacy·Permit은 전혀 성립하지 않는다. |
| 2026-08-21 | SWM-0W-S2S의 고정 train/dev 파일럿을 GitHub Actions에서 완료하고 27/27 stage-2 fit을 exact replay했다. 사전 고정 selector가 T16 `0.003`, P_CAP18 `0.001`, DS870 `0.001`을 선택했으며, 성공 ZIP·세 GitHub API projection·adoption receipt를 5파일 bundle로 보존했다. | [`adoption result`](results/SWM0W_S2S_TRAIN_DEV_PILOT_ADOPTION_RESULTS_2026-08-21.md) · [`bundle`](artifacts/swm0w_s2s/pilot_adoption/32442437970/) · **공학 adoption / 과학 `UNJUDGED`**. confirmatory test·future beacon·효능 verdict는 없고 resource policy도 아직 동결 전이다. P_CAP18/DS870은 모든 pilot cell에서 epoch 0이 최선이었으므로 DS-derived compact-competitive 문구는 금지한다. |
| 2026-08-20 | 사전등록 SWM-0W scalar gate를 미래 Quicknet round `31484160`에서 20개 seed-derived task와 공개 GitHub control plane의 sole-surviving attempt 1 run으로 실행했다. candidate-only reducer는 `CANDIDATE_PASS_AWAITING_BUNDLE`을 냈고, 별도 adjudicator가 source A `130d226`→prereg-only B `ec19a74`, same-head run `32406084883`, exact post-pulse artifact, pinned-Node BLS replay, 20개 task/receipt와 reducer를 재검증한 뒤 evidence `PASS`로 승격했다. 등록된 5% LCB는 `Q=.854303`, `L=.867090`, `C=-.002011`, `H=3.393241`, `S=1.906581`, `R=1.251360`, wording-only `K=.863104`다. | [`result`](results/SWM0W_SCALAR_GATE_RESULTS_2026-08-20.md) · [`candidate`](results/raw/swm0w_scalar_gate_candidate_2026-08-20.json) · [`adjudication`](evidence/EVIDENCE_SWM0W_SCALAR_GATE_ADJUDICATION_2026-08-20.json) · **고정 3-singleton-role scalar precursor `SUPPORTED_NARROW`**. Candidate 자체는 권위가 없으며, GitHub control plane과 matching-run 미삭제를 신뢰하는 operational adjudication이다. canonical multi-member recipient-specific set-to-set `W`, recurrence, causal `ΔW/ΔH`, 일반 인지효능, 인류보편체는 모두 `UNJUDGED`. |
| 2026-08-20 | SWM-0W 개발 코어에 세 singleton role의 raw 2-scalar incidence만 받는 연속형 3항 compatibility learner, 독립 typed-star compiler, lower-order·additive·roleless·flat MLP·role-aware DeepSets 대조군, 수동 Adam/clipping/dev stop, immutable learned-channel remove/restore를 구현했다. SWM-0 전체 집중 회귀는 **90 passed**다. | `src/hswm/experiments/swm0w_{worlds,operator}.py` · `tests/test_hswm_swm0w_{worlds,operator}.py` · **구현 시점에는 과학 UNJUDGED**였고, 이후의 독립 confirmatory 판정은 바로 위 행에 분리했다. 공개 oracle와 diagnostic test cut 자체는 confirmatory evidence가 아니다. scalar readout은 recipient-conditioned set-to-set `W`, multi-member DeepSets, recurrence 또는 causal semantic weight가 아니다. |
| 2026-08-20 | 사전등록 SWM-0R finite representation-conformance에서 native role-bearing n-ary path와 독립 typed-star path가 각각 `1.0`, 등록된 7개 lossy arm이 모두 `1/3`을 기록했다. target role-edge 제거는 gain을 100% 제거했고 matched irrelevant edge 제거는 변화 `0`, exact restore와 두 번째 전체 실행은 byte-exact였다. prereg와 runtime source는 confirmatory seed `100..119` 생성 전에 commit/push됐고 6/6 promotion gate와 7/7 integrity check가 통과했다. | [`result`](results/SWM0R_REPRESENTATION_CONFORMANCE_RESULTS_2026-08-20.md) · [`evidence`](evidence/EVIDENCE_SWM0R_REPRESENTATION_CONFORMANCE_2026-08-20.json) · **공학 PASS / 과학 UNJUDGED**. 유한 `F₃` 구성을 아는 constructive decoder와 ridge lookup이며 learned `Θ/R/W`, recurrence, causal `ΔW`, 일반 인지효능 또는 인류보편체 증거가 아님. 다음 gate는 SWM-0W. |
| 2026-08-16 | W14 source-pinned document migration으로 독립적인 연구·core-development Markdown **15개**와 마지막 root shell 명령 **1개**를 `docs/research`, `prereg`, `scripts`로 이전했다. 전체 root 파일은 **124→108**, legacy inventory는 **109→93**, legacy root Markdown은 **31→16**(전체 root Markdown **39→24**), shell은 **1→0**으로 줄었다. manifest가 16개 pre-move bytes와 SHA를 보존하며, 13개 canonical file은 byte-exact이고 현재 core 문서 2개의 link target과 shell의 repo-root discovery만 새 위치에 맞췄다. replay registry는 Python 75 + asset 128 = **203개** 옛 경로를 검증하고 ontology catalog **1,395개**는 실제 checkout path와 정확히 일치한다. GitHub Actions는 core **846 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1240 passed, 4 skipped**였고 wheel·efficacy 포함 5개 job이 모두 통과했다. | [`W14 document migration`](ontology/history/ROOT_ASSET_MIGRATIONS.W14.v1.json) · [`research docs`](docs/research/) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31944575048) · 저장 위치와 과거 replay 정리이며 새 HSWM 효능 결과가 아님 |
| 2026-08-16 | W13 source-pinned artifact migration으로 루트의 evidence 12개, preregistration 9개, manifest·harness config 7개, receipt 1개 등 JSON **29개**를 typed directory로 이전했다. 전체 root 파일은 **153→124**, legacy inventory는 **138→109**, 루트 JSON은 **33→4**로 줄었다. 29개 historical payload bytes와 source SHA는 불변이며, replay registry는 Python 75 + asset 112 = **187개** 옛 경로를 검증한다. ontology catalog **1,394개**는 실제 checkout path와 정확히 일치한다. GitHub Actions는 core **845 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1239 passed, 4 skipped**였고 wheel·efficacy 포함 5개 job이 모두 통과했다. | [`W13 artifact migration`](ontology/history/ROOT_ASSET_MIGRATIONS.W13.v1.json) · [`artifact layout`](docs/research/ARTIFACT_LAYOUT.md) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31943804538) · 저장 위치와 과거 replay 정리이며 새 HSWM 효능 결과가 아님 |
| 2026-08-16 | W12 source-pinned canon migration으로 상위 정전·plastic wiring·token-learning 문서 3개와 사용자 원문 TXT 5개를 `docs/canon` 및 `docs/canon/sources`로 모았다. 전체 root 파일은 **161→153**, legacy inventory는 **146→138**로 줄었고 루트 TXT는 **5→0**이 됐다. 원문 TXT 5개와 SHA-bound definition은 byte-exact이며, 현재 navigation만 canonical 경로를 따른다. replay registry는 Python 75 + asset 83 = **158개** 옛 경로를 검증하고 ontology catalog **1,393개**는 실제 checkout path와 정확히 일치한다. GitHub Actions는 core **843 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1237 passed, 4 skipped**였고 wheel·efficacy 포함 5개 job이 모두 통과했다. | [`W12 canon migration`](ontology/history/ROOT_ASSET_MIGRATIONS.W12.v1.json) · [`canon`](docs/canon/) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31942733338) · 정체성/원문 저장 위치와 재현 경로 정리이며 새 HSWM 효능 결과가 아님 |
| 2026-08-16 | W11 source-pinned raw-result migration으로 루트의 직접 측정 JSON **17개**를 `results/raw`에 한 묶음으로 이전했다. 전체 root 파일은 **178→161**, legacy inventory는 **163→146**으로 줄었고, 남은 표면은 Python 73개와 dependency-bound asset 73개다. exact basename allowlist와 typed artifact resolver가 현재 reader 및 변경 가능한 writer를 canonical 위치로 연결하면서 옛 root fallback을 유지한다. 17개 result bytes·source commit·SHA-256은 불변이고 replay registry는 Python 75 + asset 75 = **150개** 옛 경로를 검증한다. ontology catalog **1,392개**와 실제 checkout path도 정확히 일치한다. GitHub Actions는 core **842 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1236 passed, 4 skipped**였고 wheel·efficacy 포함 5개 job이 모두 통과했다. | [`W11 raw-result migration`](ontology/history/ROOT_ASSET_MIGRATIONS.W11.v1.json) · [`raw results`](results/raw/) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31942027974) · raw measurement의 저장 위치와 재현 경로 정리이며 새 HSWM 효능 결과가 아님 |
| 2026-08-16 | W10 source-pinned asset migration으로 감사상 독립적인 비-Python root 파일 **58개**(Markdown 47, JSON 7, log 3, shell 1)를 `docs/canon`, `docs/research`, `prereg`, `evidence`, `manifests`, `research`, `results`, `scripts`로 분류 이전했다. 전체 root 파일은 **236→178**, frozen legacy inventory는 **221→163**으로 줄었다. 남은 legacy는 Python 73개와 active path/SHA 의존군 90개이며 unexplained 항목은 없다. 기존 Python registry를 바꾸지 않고 asset registry를 더해 `hswm-legacy-replay`가 양쪽 **133개** 옛 경로를 한 unique index에서 검증·복원한다. W10 source blob 58개와 manifest SHA는 전부 일치하고 frozen prereg/evidence/binding/log/shell canonical bytes는 불변이며, 1,391개 catalog path와 실제 checkout path가 정확히 일치한다. GitHub Actions는 core **841 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1235 passed, 4 skipped**였고 wheel·efficacy 포함 5개 job이 모두 통과했다. | [`W10 asset migration`](ontology/history/ROOT_ASSET_MIGRATIONS.W10.v1.json) · [`root compatibility baseline`](ontology/history/ROOT_COMPATIBILITY_BASELINE.v1.json) · [`artifact layout`](docs/research/ARTIFACT_LAYOUT.md) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31941020033) · 저장소 구조·과거 replay·배포 closure이며 HSWM 학습 효능 결과가 아님 |
| 2026-08-16 | HSWM의 파편화된 이름·정체성·수학·cellular runtime·open composition·token learning·세계 자기기억·직접 증거를 하나의 **통합 의미 지도**로 묶었다. `L0 substrate → L1 function network → L2 self-similar composition → L3 world self-model` 층, `H/W/A/F/Π`, query-fast `j`와 outcome-learned `θ_fast/θ_slow`, memory→causal learning 사다리, authority와 non-claim을 분리했다. 오래된 current summary도 직접 artifact 범위에 맞춰 정합화해 F1은 여전히 no-verdict, real-data traversal은 OFF이되 PhantomWiki sparse synthetic regime만 좁은 양성, 4-book C1은 일반 장문/n-ary 우위를 세우지 못한 것으로 고정했다. 현재 1,389개 경로는 ontology catalog와 정확히 일치한다. GitHub Actions는 core **838 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1232 passed, 4 skipped**이며 wheel과 efficacy ledger를 포함한 5개 job이 모두 통과했다. | [`unified meaning map`](docs/research/HSWM_UNIFIED_MEANING_MAP_2026-08-16.md) · [`efficacy boundary`](EFFICACY.md) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31937182556) · 정체성/탐색/증거 범위 정리이며 새 HSWM 학습 효능 결과가 아님 |
| 2026-08-16 | W4–W9 source-pinned migration으로 OSS 비교기, C1 replay judge, cellular runtime 4개, hypergraph, immutable field snapshot, document/corpus world builder 2개를 각각 `_research.material_extraction`, `_research.bookscale`, `hswm.cells`, `hswm.substrate`로 옮겼다. 누적 migration은 **75개**, root Python은 **148→73**이며 남은 표면은 `SHA_LOCKED=63`, `REPLAY_HISTORY_LOCKED=10`, `REVIEW_REQUIRED=0`이다. 각 옛 경로·source commit·SHA-256은 `hswm-legacy-replay`가 보존한다. 설치 flat import는 각 계약에 따라 canonical module 또는 public object identity를 유지하며, path-bound alias는 canonical `__file__`을 공유한다. 최종 GitHub Actions는 core **838 passed, 1 skipped**, 연구 **394 passed, 3 skipped**, 격리 sdist 전체 **1232 passed, 4 skipped**를 기록했으며 wheel 외부 설치·호환 identity/SHA·cellular fixture probe·efficacy conformance까지 5개 job이 모두 통과했다. | [`W4`](ontology/history/PYTHON_ROOT_MIGRATIONS.W4.v2.json) · [`W5`](ontology/history/PYTHON_ROOT_MIGRATIONS.W5.v2.json) · [`W6`](ontology/history/PYTHON_ROOT_MIGRATIONS.W6.v2.json) · [`W7`](ontology/history/PYTHON_ROOT_MIGRATIONS.W7.v2.json) · [`W8`](ontology/history/PYTHON_ROOT_MIGRATIONS.W8.v2.json) · [`W9`](ontology/history/PYTHON_ROOT_MIGRATIONS.W9.v2.json) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31930584837) · 저장소 구조·과거 replay·배포 closure이며 HSWM 학습 효능 결과가 아님 |
| 2026-08-16 | manifest가 고정한 과거 root 경로·바이트를 보존하는 W3 source-pinned migration으로 root Python 33개를 의미별 `src/hswm/`·`_research/`·`tests/`로 옮겼다. 누적 root Python은 **148→83**이며, 남은 파일은 `SHA_LOCKED=73`, `REPLAY_HISTORY_LOCKED=10`, `REVIEW_REQUIRED=0`으로 전부 명시 분류된다. 기존 경로·바이트는 `hswm-legacy-replay`가 65개 migration row의 source commit과 SHA-256을 검증하고 별도 detached standalone clone에만 물질화한다. 실제 W3 `f3_agent_ab_transfer_r3.py` 복원은 지정 commit·SHA·clean 상태·독립 object store를 모두 확인했다. GitHub Actions의 격리 sdist 전체 회귀는 **1220 passed, 4 skipped**이고 wheel 격리 설치·호환 import가 통과했으며, core tests는 replay CLI/API를 검증했다. 5개 CI job은 모두 통과했다. | [`W3 migration`](ontology/history/PYTHON_ROOT_MIGRATIONS.W3.v2.json) · [`legacy replay`](src/hswm/infrastructure/legacy_replay.py) · [`root compatibility baseline`](ontology/history/ROOT_COMPATIBILITY_BASELINE.v1.json) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31926828585) · 저장소 구조와 과거 재현 closure이며 HSWM 학습 효능 결과가 아님 |
| 2026-08-16 | 공개 수식을 GitHub 공식 `math` fenced block과 portable `\mathrm` 표기로 통일하고 회귀 계약을 추가했다. 이어 SHA·실행경로 감사를 통과한 Python 28개를 의미별 `src/hswm/`, `_research/`, `scripts/`로 더 옮겨 누적 **32개**의 source-pinned migration과 root Python **148→116**을 달성했다. 1,357개 현재 경로는 10개 ontology concept에 전수 투영되며, 남은 116개는 `SHA_LOCKED=79`, `REPLAY_HISTORY_LOCKED=24`, `REVIEW_REQUIRED=13`의 서로 겹치지 않는 집합이다. GitHub Actions는 core **804 passed, 1 skipped**, 연구 **389 passed, 3 skipped**, 격리 sdist 전체 **1193 passed, 4 skipped**를 기록했다. wheel은 checkout 밖 설치에서 호환 import, 필수 PROM fixture 로드, 실제 효능 CLI, 두 console entrypoint까지 통과했고 checkout-bound artifact 경로는 명시적 root 없이 fail-closed한다. | [`W2 migration`](ontology/history/PYTHON_ROOT_MIGRATIONS.W2.v2.json) · [`root compatibility baseline`](ontology/history/ROOT_COMPATIBILITY_BASELINE.v1.json) · [`CI run`](https://github.com/gj3447/HSWM/actions/runs/31925571773) · 저장소 구조·렌더링·배포 closure이며 HSWM 학습 효능 결과가 아님 |
| 2026-08-16 | 로컬·원격 브랜치를 `main` 하나로 축약했다. 두 실험 브랜치의 고유 커밋은 현재 tree를 바꾸지 않는 ancestry merge로 보존하고 ref만 삭제했으며, 이미 `main`에 포함된 로컬 `HSWM` worktree/브랜치도 정리했다. 이어 SHA/path 비결합 Python 4개를 `src/hswm/`으로 이전해 root Python을 **148→144**로 줄이고 기존 F5v2 installed import는 명시적 compatibility package로 유지했다. 전체 회귀는 **1158 passed, 3 skipped**이며 wheel·sdist 외부 설치/CLI 검증도 통과했다. | [`Python migration`](ontology/history/PYTHON_ROOT_MIGRATIONS.v1.json) · [`repository ontology`](ontology/HSWM_REPOSITORY_ONTOLOGY.v1.json) · SHA-locked 79개와 replay/path 결합 24개는 과거 증거 보존을 위해 아직 root에 유지 |
| 2026-08-16 | 공개 README를 HSWM의 거시 신경망 정체성·Transformer 학습 비유·정직한 효능 경계 중심으로 다시 만들고, 제공된 심상 이미지를 provenance 보존 상태로 연결했다. 저장소 전체는 10개 개념의 온톨로지 projection으로 재편해 현재 1,292개 경로를 전수 분류했고, 신규 root 유입은 fail-closed로 만들었다. 깨진 외부 cohort와 wheel/sdist 폐쇄성도 복구했다. 전체 회귀는 **1156 passed, 3 skipped**, 최종 핵심 회귀는 **28 passed**다. | [`README`](README.md) · [`repository ontology`](ontology/HSWM_REPOSITORY_ONTOLOGY.v1.json) · [`ontology navigation`](ontology/README.md) · 저장소 navigation/배포 구현이며 HSWM 학습 효능 결과가 아님 |
| 2026-08-15 | 폐기 도구 전용 원격 브랜치를 삭제했다. 현재 HSWM 작업 트리의 파일명·본문에서 폐기 대상 세 계열의 이름은 0건이며 `main`과 `origin/main`은 일치한다. | 현재 트리와 원격 ref 직접 검사 |
| 2026-08-15 | 개인 거버넌스 계층과 결합된 코드·문서·테스트·영수증을 제거하고 기본 경로를 `실행 → 직접 측정 → 중요 결과 기록 → commit/push`로 단순화했다. 전체 회귀는 **1148 passed, 3 skipped**다. | [`minimal governance`](research/HSWM_MINIMAL_GOVERNANCE.v1.json) · [`user canon`](docs/canon/USER_PRIMARY_HSWM_MINIMAL_GOVERNANCE_RAGNAROK_2026-08-15.md) |
| 2026-08-15 | 실제 KG에서 폐기 계보 노드 **3,234개**와 잔여 관계를 제거했다. 전용 라벨·관계 타입과 모든 속성을 다시 스캔한 결과 노드 0, 관계 0이다. 누락돼 있던 개인 KG용 Neo4j launcher와 credential entry만 복원했고 폐기 서버는 복원하지 않았다. | Neo4j 속성·라벨·관계 전수 검사 · launcher preflight exit 0 |
| 2026-08-15 | Dell tower의 사용자 서비스·코드·credential 디렉터리를 격리했고 Mac mini의 재생성 원인이던 SERVER installer/watchdog 항목을 제거했다. Mac은 watchdog 여러 주기 뒤에도 LaunchAgent·plist·55170 listener가 모두 0이며 Dell도 서비스·listener가 0이다. | 운영 readback · SERVER `7940743` · 한 주기 초과 재검사 |
| 2026-08-15 | Dell의 3D 제품 저장소에서 외부 판정기·고정 manifest·mutation gate 3,077줄을 제거하고 실제 카메라·PLC·DB 통합 실행만 남겼다. 사용자 dirty diff는 별도 백업 뒤 그대로 보존했다. 정리 관련 회귀는 **88 passed**이며, 전체 e2e의 기존 artifact-path 실패 5건은 전후 동일하다. | Dell `776712bf` · clean HEAD 기준 전 7 fail/후 5 fail(폐기 테스트 2건 제거) |
| 2026-08-15 | 333에서 외부 정적 gate와 별도 CLI wrapper를 제거하고 native Rust trace/test 경로로 통합했다. substrate 직렬 전체 회귀는 통과했고 transfer의 TCP round-trip 1건은 정리 전후 동일한 기존 실패다. | 333 `1095d93` · local/Mac 동기화 |
| 2026-08-15 | bhgman에서 전용 adapter·gate·seed·judge 계층을 제거했다. canonical branch와 Mac의 진행 중인 16개 수정 파일을 분리해 각각 반영했고 생성 캐시도 격리했다. 전체 회귀는 **2189 passed, 32 skipped**, 기존 AMIE Java 환경 실패 1건은 동일하다. | canonical `1363385` · Mac `925a9bc` |
| 2026-08-15 | Mac의 오래된 HSWM checkout을 현재 `main`으로 fast-forward하고, 전역 Claude/Codex skill·MCP 설정·플러그인 캐시·세션 메모에서 폐기 계보를 격리했다. 갱신 플러그인은 46개 skill을 포팅하며 **75 passed** 및 공식 구조 검증을 통과했다. | HSWM `25e7661` · plugin `0.1.0+codex.20260815082829` · 활성 경로 문자열 재검사 0 |
| 2026-08-15 | Claude Code의 `/logout`이 사라진 원인은 현재 머신의 커스텀 launcher가 built-in slash command까지 숨기는 환경 변수를 강제한 것이었다. 해당 강제를 제거하고 0바이트/비실행 버전을 선택하지 않도록 보강했다. 현재 머신·Dell·Mac은 모두 **2.1.233**이며, Mac의 실패한 0바이트 버전 파일은 휴지통에 격리했다. 실제 logout은 계정 상태를 바꾸므로 실행하지 않고 세 바이너리의 명령 포함 여부와 launcher/config를 비파괴 검증했다. | `/home/lagyeongjun/SKILLS_MCP/active/bin/claude` · 세 호스트 `--version` · binary command inventory |
| 2026-08-15 | 현재 호스트의 Orca runtime-home에 숨어 있던 폐기 MCP block과 skew pair를 제거하고 관련 telemetry/cache/backups를 휴지통에 격리했다. 실시간 status telemetry는 현재 대화 텍스트이므로 실행 설정과 분리했다. | 활성 Orca config 재검사 0 |
| 2026-08-15 | Dell의 Claude 작업 worktree 19개를 공용 Git 이력 하나와 함께 현재 머신으로 복원했다. 원본 복원본은 HEAD·staged index·status·전체 파일 체크섬이 Dell과 모두 일치하며, 별도 정리 파생본 19개에서는 폐기 파일·의존성·생성 캐시만 제거했다. 큰 WIP 두 곳의 무관한 staged 제품 변경 117개는 그대로 보존했다. 세 tracked snapshot 대표의 전체 회귀는 각각 **164 passed**, Python 3.12 문법 파싱은 1,978파일 실패 0이다. | 로컬 provenance 보고서 `/home/lagyeongjun/CD/delltower-jgbpc-worktrees-20260815/README.md`(이 저장소 밖) · raw/cleaned 분리 · working/index 전수 검사 |
| 2026-08-15 | 현재 머신의 root 소유 55170 relay만 sudo 권한 부재로 unit 제거가 막혀 있다. upstream은 제거되어 기능하지 않지만 unit과 로컬 listener 자체는 남아 있다. | `systemctl show`와 `ss` 직접 검사 |
| 2026-08-15 | Sheaf의 local-to-global 수학, cellular/Hodge 연산자와 HSWM 후보 대응을 분리해 정리했다. 효능 주장은 하지 않는다. | [`research note`](ontology/field/sheaf/README.md) · [`ontology`](ontology/field/sheaf/HSWM_SHEAF_ONTOLOGY.v1.json) |
| 2026-08-04 | selective utility 개발 측정에서 typed arm이 네 대조군보다 높았지만 탐색 결과이며 sealed 과학 판정이 아니다. | [`EFFICACY.md`](EFFICACY.md) |
| 2026-07-23 | scalar slow-weight P1은 12개 candidate 중 fresh pass·activation 0, A1−A2 0, 456개 rank replay에서 top-10 변화 0으로 과학적 RED다. | [`EFFICACY.md`](EFFICACY.md) · [`evidence`](evidence/EVIDENCE_P1_CLOSED_LEARNING_LOOP_2026-07-23.json) |

프로그램 전체의 과학적 상태는 `UNJUDGED`다. 로컬 테스트 통과는 구조·불변식의 공학적
closure일 뿐, 효능 승격으로 해석하지 않는다.

| 2026-10-05 | 실제 semantic 기록을 Step/Learn 인스턴스에 연결하고 모든 유한 accepted chain의 출력·선택 상태·역할/예외 순서·revision 증가량을 증명했다. 새 정리 14개·기존 12개 검사, 새 모듈 fresh replay 133.028초 통과. 실제 durable 3라운드 2건·변조 14건·관련 검사 10개 통과. | [연구](docs/research/HSWM_SEMANTIC_OPERATIONAL_CHAIN_2026-10-05.md) · [검증](_research/semantic_operational_chain_2026-10-05/verification.v1.json) · [receipt](evidence/hswm_semantic_operational_chain_2026-10-05/134f5a3ad8d0069164323fd458a28c8009c2efb2fa5a43b0471e195c155377ed.json) · scripted transport이며 실모델 호출 0회. 전체 회귀는 1524 통과·2 실패·suite 초기화 1 실패로 별도 기록; 빈 임시 폴더 보존 후 관련 3개 재검사 통과. 전체 store·독립 효능·CR/FCL 완료 승격 없음. |
| 2026-10-20 | 사용자의 양파껍질 비유 출처를 Gell-Mann "Nature conformable to herself"(1996)·TED2007로 정정하고(HSPINE의 Smolin 추정은 미채택 보존), 층 탑의 임의 깊이 세분·단일 템플릿 충실 기술에 의한 추적·최종 상태 예측·층 구조가 닮음을 함의하지 않는 반례를 Lean 4.32.1로 증명했다. 새 정리 11개, sorry·신규 axiom 0. | [연구](docs/research/HSWM_GELL_MANN_ONION_CONFORMABILITY_2026-10-20.md) · [Lean](formal/HSWMConformableLayers.lean) · 유한·조건부 명제이며 실제 물리·뇌·LLM 충족이나 HSWM 효능 승격 없음. TED 대본 본문은 미확보. |

| 2026-10-24 | 발표 11·17·34·36쪽을 현재 헌법과 검사에 연결하고, native 방문 지점별 선택→실제 실행→외부 평가→owner W 갱신→다음 이동을 구현했다. 실제 모델 42회·142,967토큰, W 개정 24회, 별도 프로세스가 진입 W 8판을 사용했다. 작성된 진단 평가 3/6→6/6, 재개방 3/3, 늦은 예외 3/3; TRAIN 오답은 보존했다. | [원문·구현·검사](docs/operations/HSWM_MULTIHOP_ACTIVATION_2026-10-24.md) · [재검사](_research/multihop_activation_v1/check.mjs) · 로컬 authored 통합이며 자연 과제 일반화·MoE 학습·저장소 전체 국소성·HSWM 전체 효능 승격 없음. 원시 호스트·모델 기록은 로컬 유지. |
| 2026-10-24 | 49개 출처·416개 절을 native catalog에 결속하고 실제 모델 52회·230,630토큰, 신경 policy/v2 개정 49회와 별도 OS 프로세스의 W 1판 재사용 3회를 완료했다. 제목 추출 47/49·재개방 3/3이며 오답 2건은 reward 0으로 보존했다. 독립 gradient·원본·native readback checker PASS, checker 전후 2,659개 native 파일 불변. 세 출처의 동일 assembly에서 반환된 파일 읽기 bytes가 65.5–74.4% 감소했다. 기존 관련 40개 검사·타입 검사·빌드 통과와 초기 1/2·11/11 partial 실패 및 자원 대기·판본 변경 거부를 보존한다. | [구현·실측·범위](docs/operations/HSWM_WORKSPACE_ACTIVATION_2026-10-24.md) · [방법](_research/workspace_activation_v2/README.md) · 선언된 읽기/추출 consumer 통합 검증 완료. 자연 과제 효능·물리 디스크 I/O·전체 시스템 국소성은 미판정. LLM 본체 가중치 학습은 하지 않음. 원시 기록은 로컬 유지. |
| 2026-10-25 | 두 제목 추출 오답에 탐색용 제목 역할·원문 범위 검사·완전한 evidence의 원문 표시를 적용했다. 역할 설명과 검사만 추가한 첫 수정은 0/4, 오답 차단 4/4로 보존했다. 원문 표시를 추가한 최종 실모델은 2/2 TRAIN + 별도 OS 2/2 AUDIT, W 개정 2회·1판 재사용을 확인했다. 독립 checker PASS·native 110파일 불변, 관련 23검사·타입/경계·빌드 통과. | [변경·실패·실측 범위](docs/operations/HSWM_WORKSPACE_ACTIVATION_2026-10-24.md) · [추출 계약](_research/workspace_activation_v2/README.md) · 기존 전체 47/49 보존. 두 사례의 수정 검증이며 일반화·최소 문맥·LLM 가중치 학습 증명이 아님. |
| 2026-10-25 | 수정판으로 동일 49개 출처 전체를 재실행했다. 실모델 49/49 TRAIN + 별도 OS 49/49 AUDIT 정답, 총 98회·575,793 tokens, W 개정 49건과 모든 항목의 1판 재사용을 확인했다. 독립 checker PASS·native 대조 686회·2,941파일 전후 불변·변조 거부 3종. | [전체 재실행 근거](docs/operations/HSWM_WORKSPACE_ACTIVATION_2026-10-24.md) · [재현 명령](_research/workspace_activation_v2/README.md) · 현재 제목 추출 49건 전체 검증 완료. 초기 47/49와 수정 중 0/4는 보존하며 자연 과제·학습 효능 승격 없음. |
| 2026-11-15 | semantic-repair E0의 연구 TypeScript 검사와 사전검사 6개(native 두 저장소 격리 포함)가 통과했다. 실모델 20쌍·80 completions·207,581 tokens를 실행하고 원시 wire/CAS·판정·비용·frozen state를 감사했다. 라벨 17→18/20, 근거 포함 15→16/20, 개선2·회귀1, 후보 tokens +14.08%. 사전 근거 순증≥2에 미달하여 개발 gate FAIL, 새 18문항 호출0. 관리 실행은 exit0. | [결과·실패·영수증](_research/completion_evidence_learning_v1/semantic-repair-results-20261115.md) · source hashes와 row/wire inventory 보존. 후보 미승격, fresh 평가 미실행. 고정 W 프로그램 비교이며 자연 학습 효능/전체 완료로 확대하지 않음. |
| 2026-11-15 | semantic-repair v2의 compact comparison/evidence closure를 구현하고 연구 타입검사·8사전검사(native store/stage 격리 포함) PASS. 20쌍·80 completions·208,662 tokens를 실제 실행/감사했다. 라벨16→15, 근거14→15/20, 라벨회귀3으로 개발 gate FAIL. 요약 포화17→0/20, 평균253.25→133.65 UTF-16 units였지만 총tokens +15.38%. 새18문항 호출0, 후보미승격. v1+v2 누계160회/416,243 tokens. | [실패·형식/판단 구분·입력 해시 진단·영수증](_research/completion_evidence_learning_v1/semantic-repair-v2-results-20261115.md) · run30b21e41aba44b47ae1d8e9d7296f92d exit0. 자유문 역할 오류와 모델 노출 해시의 불변성 검사를 후속 설계로 남긴다. W 학습·모집단·전체 완료 주장 없음. |

## 2026-12-09 · 같은 신호에서 다섯 W 판본의 경로 선택 대조

다단계 원 실험의 평가 신호 두 개에서 다섯 지점 W의 초기·학습판 32조합을 재생했다. 양수 신호의 세 선택은 모든 조합에서 같았다. 음수 신호에서는 진입점 하나를 바꾼 16쌍 모두 방문 분기가 바뀌었고, 기준 방향에 맞는 연산자 수는 11쌍에서 늘고 4쌍에서 같고 1쌍에서 줄었다(−1…+3). 이는 고정된 신호와 실제 보관 문맥의 선택 종점이다. 새 모델 호출·공유 W 쓰기는 0회다. [설계](_research/multihop_activation_v1/path-policy-protocol.md) · [결과·SPARQL 조회](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#다단계-선택에서-각-지점의-w-기여)

## 2026-12-09 · 문헌 새 응답과 질문별 W 재개 실측

두 승인 실험에서 로컬 Qwen을 22회와 8회 호출했다. 문헌 지시 교체는 6/9→7/9(회복 1·회귀 0)로 사전 채택 기준에 미달했다. 고정 관측 규칙의 사후 재생은 새 지시 응답에서 8/9였다. 질문별 탐색의 보상 0 두 건이 진입 W를 r2까지 갱신했고 새 프로세스가 r2를 3회 사용했다. 동결·학습 조건 모두 1/3이고 다음 지점으로 진행한 사례는 없었다. [실행 결과·원자료·표준 그래프](docs/research/HSWM_LIVE_W_2026-12-09.md)

## 2026-12-09 · 질문별 탐색의 보류와 실제 입력 재현

첫 실모델 실행에서 다음 근거로 이동해야 했던 6회와 보류가 적절했던 2회 모두 진입점에서 끝났다. 기존 표현은 보관된 8개 모델 요청 전체를 바이트 단위로 재현했다. 현재 간선과 행동을 명시하는 후보 표현에서는 순서 있는 근거 역할을 모두 복원했고 요청 본문 합계가 141,614→95,686바이트였다. 공개된 선행 렌더러와 후보 요청 지문이 8/8 일치했다. 이 대조의 새 모델 호출은 0회이며 모델의 보류 감소는 미측정이다. [공개 관측 그래프와 근거 연결](docs/research/HSWM_LIVE_W_2026-12-09.md#모든-보류를-원-요청과-대조한-결과)

## 2026-12-09 · 상위 W 보상의 배치와 같은 입력의 구문 목표 변경

학습 행동과 위임별 총보상을 고정한 16개 보상 배치에서 공개 CommonJS 평가 15파일의 정답은 15건(7배치) 또는 0건(9배치)이었다. 원 보상은 15/15, 영 보상은 7/15였다. 실제 Node 구문 검사 목표만 ES 모듈로 바꾸자 보관된 학습 W와 수동 규칙은 모두 15/15→7/15, 고정 bias는 7/15→15/15였다. 새 구문 검사 30회, 새 모델 호출과 공유 W 쓰기 각 0회. [사례별 그래프·실험 설계·재현](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#상위-w가-두-하위-정책-중-고른-결과와-검사-환경의-효과)

## 2026-12-09 · 변경된 구문 목표로 새 피드백을 줬을 때의 네이티브 W 회복

같은 상위 W r8에서 출발해 Test262 입력 16개에 기존 또는 새 구문 목표로 보상을 주고 별개의 r24로 반영했다. 새 평가 프로세스는 각 판본을 15회씩 읽었다. ES 모듈 정답은 동결·기존 보상·새 보상 모두 7/15, CommonJS는 모두 15/15였다. 코드 그룹에서 새 목표가 허용한 파일은 훈련 3/8, 평가 8/8이었다. 구문 검사 78회, 격리 상위 W 갱신 40회, 평가 45회, 새 모델 호출 0회. [사전 기준·실제 수치·정책 계보와 재현](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#새-검사-목표의-피드백을-받은-w의-회복-실험)

## 2026-12-09 · 성자의 보류에서 성령의 특징 진단까지 실행

`hswm-bhgman run syntax-recovery`에서 성자가 정의한 회복 기준으로 0회복·0회귀를 판정하고 `ON_HOLD`에 등록된 특징 진단을 실행했다. 같은 자료에서 두 하위 정책의 네 위임을 전부 비교하면 학습 최고 13/16의 평가 성적은 7/15, 평가 최고 15/15의 학습 성적은 11/16이다. 후속 단계가 읽은 원문·질의·결과 지문을 보존했다. [프로그램·반례·재현](docs/operations/HSWM_BHGMAN_TRINITY.md#회복-판정이-보류되면-어떤-관측을-실행하는가)

## 2026-12-09 · 상위 W 원문 특징의 학습·평가 노출을 교차한 독립 대조

최상위 export 함수 특징을 추가했다. 같은 r8에서 분기해 학습 노출을 변경하고 각 r24의 평가 노출도 바꿨다. 네 조건 모두 독립 Test262 4/10·기존 Node.js 7/15였다. 식별된 함수 훈련 사례 세 건에서 선택한 위임은 0/3, 선택하지 않은 위임의 보관 예측은 3/3이었다. 새 특징을 쓴 훈련 최적 사후 위임표는 독립 5/10이었고, 항상 bias를 고르는 기준은 6/10이었다. 실제 W의 회복은 0건이다. [사전 기준·측정·후속 진단](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#새-원문-특징을-학습과-평가에서-따로-켠-실험)

## 2026-12-10 · 같은 실행 예산에서 미선택 위임의 보상까지 상위 W에 반영

한 입력당 두 슬롯의 응답에 하나의 구문 관측으로 보상을 매겨 같은 부모 W에 원자 반영했다. 조건별 상위 실행 32회·반영 16회에서 상보 위임은 반복 위임 대비 Test262 ES 모듈 4/10→5/10(회복 1·회귀 0), 이전 Node.js 7/15→15/15였다. 고정 bias는 각각 6/10과 15/15여서 주판정은 HOLD다. CommonJS에서는 상보 위임이 반복 대비 Test262 1건, Node.js 8건 회귀했다. [판정·정책 계보·재현 명령](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#두-번-실행하는-예산에서-다른-위임의-피드백을-반영한-결과)

## 2026-12-10 · 목표를 W에 제시했을 때 동일 파일의 두 구문 판정

같은 r8에서 16파일 × 2목표의 피드백으로 각각 r40을 반영했다. 새 import 10파일에서 CommonJS·ES 모듈을 모두 맞힌 수는 목표 가림 1, 목표 제시 1, 훈련 보상으로 고정 위임을 고른 기준 1이었다. 9파일에서는 두 위임이 모두 ES 모듈 정답을 내지 못했다. 기존 export와 Node.js에서는 두 목표의 정답이 하위 후보에 있었지만 목표별 W 점수 차이가 순위를 뒤집지 못했다. 주판정 HOLD. [사전 기준·원자료·재현](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#상위-w가-요청-목표를-수치-입력으로-읽게-한-대조)

## 2026-12-10 · 같은 하위 W에서 지정 목표와 실제 요청 목표를 교체

역사적 HSWM 실행기에서 12개 파일의 96개 학습 실행으로 하위 W 두 판본을 반영하고, 새 프로세스 여덟 개에서 평가 160회를 수행했다. 실제 요청 목표로 하위 신호를 바꾸자 두 목표의 정답이 후보에 있는 import 파일은 1/10→9/10(회복 9·회귀 1), 별도 return 파일은 0/10→3/10(회복 3·회귀 0)이었다. 두 학습 정책의 성적이 세 규칙 직접 적용과 같아 사전 채택 판정은 HOLD다. [근거·재현·판정](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#구문-목표를-실제-하위-위임에-전달한-인과-대조)

## 2026-12-10 · 선언과 return의 위치가 하위 위임을 바꾼 사례

고정된 두 하위 W에서 새 12파일의 두 목표 정답은 줄 시작 방식과 구문 노드 방식 모두 9/12, 노드 위치 반영 12/12였다. 각 기준 대비 회복 3건·회귀 0건으로 위치 정보의 사전 기준을 통과했다. 직접 세 규칙을 적용해도 12/12여서 학습 W의 추가 우위는 미달했다. 기존 진단 20파일은 12/20→17/20으로, 엄격 모드 문법을 다루지 못한 회귀 3개도 보존했다. 실제 하위 실행 384회·새 언어 모델 호출 0회. [그래프·재현](docs/research/HSWM_W_CAUSALITY_2026-12-09.md#하위-규칙이-선언과-return의-위치를-읽게-한-대조)

## 2026-12-10 · 추가 W 번들 원문과 성자의 회복 판정

`w-syntax`의 7개 번들에서 파일 19개에 대한 원자료 선언 31건을 대조했다. 격리 사본에서 원문 한 바이트를 바꾸자 이전 실행기는 1건 일치로 전체 일치를 반환했고, 수정판은 30건 일치·1건 불일치를 보고했다. 성자의 회복 프로그램은 W 노드를 따라 원문 91,488바이트를 읽고 15파일에서 회복 0·회귀 0으로 보류했다. 목적지 SHA-256만 바꾸면 프로그램이 판단용 원문을 확정하지 못해 재검으로 끝났고, 복원하면 원 출력이 바이트 단위로 재현됐다. 새 모델 호출과 공유 W 쓰기는 0회다. [프로그램과 재현 명령](docs/operations/HSWM_BHGMAN_TRINITY.md#실제-w-원문에서-회복-판정까지--2026-12-10) · [판정·개입 영수증](evidence/hswm_w_causality_2026-12-09/5e1ac9328d6964f590b1ac7a82001e50db73c99bd1b54ee1b70a579b59f1c573.jsonld)

## 2026-12-10 · 진입 W 판본과 탐색 보너스가 다음 연산자 선택에 미친 효과

보상 0 두 건에서 실제 r1·r2를 바이트 단위로 복원한 뒤 원래 세 평가 질문에 두 판본과 두 선택 모드를 교차했다. 평균 예측으로 선택하면 r0·r2 모두 `chain` 0/3이었고, 탐색 보너스를 더하면 r0은 0/3, r2는 3/3이었다. 같은 질문의 새 프롬프트까지 조립했다. 해당 조건의 새 모델 응답·문서 이동·정답은 미측정이다. [원자료·표준 그래프 조회·재현](docs/research/HSWM_LIVE_W_2026-12-09.md#평가에서-w가-바뀌어도-같은-연산자를-고른-이유--2026-12-10)

## 2026-12-10 · 학습 W에서 첫 연산자만 바꾼 근거 순회 점검

공개된 첫 프롬프트와 같은 바이트를 사용해 원 실모델 대조군의 평가 세 응답을 재생했다. 답해야 하는 두 사례의 첫 이동·근거 완결 답은 각각 0/2, 미등록 물체 보류는 1/1이었다. 같은 학습 W에서 별도 스크립트로 두 모드를 끝까지 돌렸을 때 각 7회 방문, 근거 완결 2/2·적절한 보류 1/1이었고 전체 canonical 상태 지문이 유지됐다. 새 실모델 호출 0회, 공유 W 쓰기 0회. 신선 응답의 효과 판정은 대기 중이다. [설계·공개 영수증·재현 명령](docs/research/HSWM_LIVE_W_2026-12-09.md#첫-선택-뒤-실제-문서-이동과-인용을-확인하는-실험--2026-12-10)

## 2026-12-10 · 고정 판본의 전체 프로그램 평가

HSWM `93ba778`을 기존 HSWM_LIKENESS 프로그램 평가 계약에 넣었다. 근거 49개·정리 결속 8개를 확인했고 24칸·16개 의무·13개 주제를 빠짐없이 검토했다. 실행 층 4개가 지정 범위에서 지원됐고, 동일 시스템 통합은 부분 확인, 전체 판정은 `GAPS_REMAIN`이다. 질문별 훈련 두 건과 다음 프로세스의 r2 읽기 세 건을 같은 계보에서 대조했다. 단계 보상과 최종 근거 기준의 차이를 후속 수정 대상으로 식별했다. [평가표와 재현 명령](docs/research/HSWM_PROGRAM_AND_HSWM_LIKENESS_2026-09-29.md#2026-12-10--w와-비행기맨-경로를-포함한-전체-프로그램-검토)

## 2026-12-10 · 성자의 인용 기준과 실제 W 보상 연결

같은 스크립트 응답의 색·출처 ID·부분문자열은 맞았으나 필수 전제 세 개가 빠졌다. 같은 실행에서 기존 보상 1과 새 보상 0을 각각 owner가 반영했다. 새 프로세스의 `direct` 점수는 관측만 0.541, 기존 보상 0.562, 새 보상 0.517이었고 세 선택은 같았다. 일반 TRAIN에서도 실제 후속판의 세 보상 1·1·0을 대조했다. 새 실모델 호출 0회. [재현과 근거](docs/research/HSWM_LIVE_W_2026-12-09.md#학습-보상에-실제-필수-인용을-반영한-대조--2026-12-10)

## 2026-12-10 · HotpotQA 영화 질문의 지도 해상도와 W 선택

공개 분할에서 제목이 겹치지 않는 훈련 24개·평가 64개를 사전 봉인했다. 문서 둘·세 문장 상한에서 주석 근거 전체 회수는 제목 6, 제목+첫 문장 12, 같은 지도 바이트의 문장 연결 뒤섞기 1건이었다. 정상 첫 문장은 제목 대비 회복 9·회귀 3으로 반복 후보였다. 전체 본문 참조도 12건이지만 서로 다른 7건씩이 엇갈렸다. 네이티브가 보상으로 24번 반영하고 별도 프로세스가 읽은 W는 7건으로 고정 첫 문장에 미달했다. 사례별 근거 회수와 비용의 측정이며 새 모델 호출·공유 W 쓰기는 0회다. [실험과 검산](_research/map_resolution_v1/RESULTS.md)

## 2026-12-10 · 첫 원문의 단서가 바꾼 두 번째 문서

기존 훈련·평가의 880개 제목과 겹치지 않는 HotpotQA 영화 질문 128개에서, 같은 첫 문서를 읽고 예비 둘째 문서를 본문 단서로 바꾸자 필수 문서 완전 회수 27→58, 문장 완전 회수 19→34였다. 후자는 15건 회복·회귀 0이고, 전체 읽기 바이트 차이는 +604였다. 같은 단서의 목적지 회전은 15/128이었다. 기존 r24를 새 프로세스에서 읽은 조건은 40/128로 r0보다 순증 3건이라 두 기준선 대비 각각 +4를 요구한 전이 판정은 HOLD다. 새 모델 호출·W 갱신 0회. [설계·구간 지문·재현](_research/map_bridge_v1/RESULTS.md)

## 2026-12-11 · 원문을 유지한 신문맥 규칙 연결의 직접 약화

기존 `CONTEXT_ID`와 native TRAIN에 같은 두 실패를 결속했다. 신문맥 legacy 평균은 2/3→1/2→2/5, 경쟁 후보는 1/2, 구문맥 legacy는 2/3이었다. 같은 관측의 AUDIT 분기는 r6과 기존 선택을 유지했고, r8을 다시 연 학습군은 신문맥에서만 선택을 바꿨다. 부모·자식 사본 사이에서 해당 후보의 통계만 바꾸면 선택이 양방향으로 뒤집혔다. 원문·역할 10개 atom은 동일했고, 두 분기의 사용 영수증을 로컬 저장소에서 다시 찾았다. 범위는 두 독립 문맥과 결정적 파서다. [사전 예측·실행·표준 그래프](_research/contextual_rule_forgetting_v1/README.md)

## 2026-12-11 · 규칙 순기여를 선택 점수로 판단하는 주장에 대한 반례

같은 네 결과로 승인된 W는 세 환경 모두 2/5였지만 미사용 입력의 실제 짝 효과는 −50·0·+50%p였다. 응답 순서 교란은 동일 후보 반복 대조에서 드러났고, 보호 예외는 평균 +87.5%p에도 실패했다. 환경 복귀 후 동일 16회 호출에서 활용 전용은 보류 6/8, 두 경로 재평가는 8/8이었다. 두 새 실행과 별도 채점 검산이 일치했다. 기존 HotpotQA 전이 HOLD와 고정 전체 평가 GAPS_REMAIN은 원자료 재생으로 확인했다. [범위·원시 응답·검산 명령](_research/contextual_rule_forgetting_v1/adversarial/README.md)

같은 동작의 두 후보에서 응답을 첫째 또는 둘째 위치에서만 맞히게 하는 위약 대조를 후속 판정기에도 실행했다. 후보 권고는 Δ +1 강화와 −1 약화로 뒤집혔고, 같은 후보 반복은 각각 16/16쌍에서 불일치했다. 누락·단일 그룹·보호 예외는 HOLD였고 검토 자체의 정책 쓰기는 0건이었다. [판정기 재검증과 영수증](_research/contextual_rule_forgetting_v1/adversarial/reviewer.md)

## 2026-12-11 · SetReplace 발생 이력과 HSWM 규칙 약화의 대응

고정 C++ 코어의 12개 실행은 재작성 32회, 초기화 포함 사건 44개·토큰 발생 50개였다. 소실군의 서로 다른 표식은 같은 최종 상태에서 구분할 수 없었고 4홉 이력에서 복원됐다. 별도의 전단사 규칙은 첫 자리로는 원래 비트가 모호했지만 두 자리로 4/4 복원됐고 두 번 적용해 네 입력 모두 초기 내용으로 돌아왔다. HSWM의 수치와 채택은 원 판본에서 재조회했다. 두 시스템의 연결은 구조 비교이며 물리적 동일성은 미검증이다. [원 판본·그래프·대조](_research/wolfram_rewrite_forgetting_v1/README.md)

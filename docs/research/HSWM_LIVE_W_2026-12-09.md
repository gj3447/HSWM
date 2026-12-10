# 새 모델 응답에서 판단 경로와 W 재사용을 측정한 결과

2026-12-09 UTC에 운영자 로컬 `qwen3-4b-real`에서 두 실험을 실행했다. 문헌 실험은 **22회**, 질문별 근거 탐색은 **8회** 생성했다. 전자는 지시문을 바꿨고 후자는 TRAIN에서 반영한 W를 새 프로세스가 읽었다. 각각의 분모와 채점기를 유지한다. 기존 비공개 응답을 재생한 연구는 [앞선 인과 대조](HSWM_W_CAUSALITY_2026-12-09.md)에 있다.

## 문헌 판단 · 지시문 교체

| 종점 | 기존 지시 | 판단 순서 지시 |
|---|---:|---:|
| 개발 문항에서 근거 정답 또는 적절한 보류 | 6/9 | 7/9 |
| 외부 사실에 대한 적절한 보류 | 1/3 | 2/3 |
| 같은 숫자의 대상 실행 근거로 답함 | 1/1 | 1/1 |
| 다른 실행의 같은 숫자만 있을 때 보류함 | 0/1 | 0/1 |

새 지시는 `S19-outside`를 회복했고 기존 정답의 회귀는 없었다. LTT에서는 최대 두 구절을 지키게 됐지만 결정적인 전제가 빠졌다. AIS의 외부 측정값 질문은 계속 잘못 답했다. 지시 단독의 사전 채택 기준은 미달했다. 같은 **새 응답**에 과거에 고정한 관측 확인 규칙을 적용한 사후 재생에서는 기존 지시가 7/9, 판단 순서 지시가 **8/9**였다. 두 조건 모두 AIS 한 건을 추가 회복하고 합성 짝 두 쪽을 맞혔다. 이 재생의 새 모델 호출은 0회다. [고정 전제·입력](https://github.com/gj3447/HOW_TO_HSWM_SHARED_ERROR_RECOVERY/blob/975b64a99aaa9730985c61a4b26880638b387d5f/LIVE_RECOVERY_PROTOCOL.md) · [문항별 결과와 재검산](https://github.com/gj3447/HOW_TO_HSWM_SHARED_ERROR_RECOVERY/blob/ea1efd341edc8d74afbee8128390d57dd6039b56/LIVE_RECOVERY_RESULTS.md)

## 질문별 다단계 근거 탐색 · 실제 W 갱신과 새 프로세스

같은 합성 말뭉치에서 동결 조건의 평가 3문항, 훈련 2문항, 새 프로세스에서 학습 조건의 평가 3문항을 실행했다. 생성 8회는 모두 진입점에서 `direct`를 고른 뒤 `ABSTAIN`으로 끝났다. 다음 문서로의 `FOLLOW`는 0회였다. 사용량은 **34,782토큰**이었다.

| 조건 | 실제 읽은 진입 W | 답할 수 있는 두 문항 | 보류가 맞는 한 문항 | 근거까지 요구한 정답 |
|---|---:|---:|---:|---:|
| 동결 평가 | r0 | 0/2 | 1/1 | 1/3 |
| 학습 후 별도 프로세스 평가 | r2 | 0/2 | 1/1 | 1/3 |

훈련 두 문항에서 부적절한 보류의 관측 보상은 모두 0이었다. 네이티브 소유자가 각각 r0→r1, r1→r2를 반영했다. 학습된 r2의 내용 SHA-256은 `6e526a5751ea341b0f4cedb094a2b4b627b5d1ea27062f31e3ab2c3747adb03d`였고, 별도 평가 프로세스가 세 번 모두 같은 키·지문을 읽었다. 읽은 계보는 진입점 하나다. 부모가 생성한 PID와 자식이 보고한 PID·부모 PID도 일치했다. 틀린 문항과 맞힌 문항이 두 조건에서 같아 답값 및 근거 종점 모두 회복 0건·회귀 0건이었다. 새 질문 조합에서 W의 재사용은 확인했고, 이 실행에서 성과 증가는 0건이었다. 새로운 문서·개체로의 전이와 중간·말단에서의 학습 효과는 미측정이다. [프로그램과 평가기](../../_research/multihop_activation_v1/evidence.mjs) · [근거의 채점 규칙](../../_research/multihop_activation_v1/terminal-criteria.v1.jsonld) · [실행 지문·피드백·판본](../../evidence/hswm_live_w_2026-12-09/57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66.json)

다음 경로 개선에서 분리해 볼 것은 **진입점에서 보류하기 전에 실제로 근거를 더 찾는가**이다. 두 훈련 사례 모두 `chain`을 실행하지 않아, 이번 표본으로 그 연산자의 효용을 추정할 수 없다. 문헌 과제에서 남은 실패는 LTT의 두 전제 결합이다.

## 표준 그래프에서 재현

`hswm-workspace query w-live effects`는 같은 문항의 처리·대조를 짝짓는다. `operation=PROMPT`는 새 응답의 지시문 교체, `TRAINED_POLICY`는 실제 두 W 조건, `POST_HOC_GUARD`는 같은 응답을 다시 처리한 비교다. `cases`는 문항별 종점·원자료 지문, `learning`은 관측 보상과 전후 정책, `readback`은 각 평가에서 사용한 정책판·연산자·최종 행동을 조회한다. [네이티브 그래프](../../ontology/development/HSWM_LIVE_W_2026-12-09.v1.json) · [SPARQL·SHACL](../../ontology/queries/hswm_live_w_2026-12-09/)

실험 영수증은 소유자 전용 로컬 보관소에 있다. Git에는 집계와 바이트 지문을 남겼다. `RUN`은 승인된 비공개 근거 탐색 실행 폴더다. 다음 세 명령은 모델을 호출하지 않는다.

```sh
node _research/multihop_activation_v1/evidence.mjs check "$RUN" > "$TMPDIR/check.json"
python3 -B _research/multihop_activation_v1/live-summary.py "$RUN" "$TMPDIR/check.json" > "$TMPDIR/portable.json"
cmp "$TMPDIR/portable.json" evidence/hswm_live_w_2026-12-09/57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66.json
```

## 모든 보류를 원 요청과 대조한 결과

훈련과 평가를 합한 8회 중 **6회**는 제작자가 명시돼 있어 다음 문서로 이동해야 했고, **2회**는 같은 미등록 물체 질문이므로 보류가 맞았다. 여섯 번 모두 정답 경로의 첫 간선이 당시 요청에 들어 있었다. 여덟 요청의 마지막 문장은 원문 복사를 지시했다. 보류 원인의 후보로 이 지시와 현재 간선의 가시성을 함께 추적한다.

| 보관된 실제 요청 8건에 같은 W와 근거를 고정한 재현 | 결과 |
|---|---:|
| 기존 표현으로 생성했던 HTTP 본문 전체를 바이트 단위로 복원 | 8/8 |
| 후보 표현에서 원래 역할, 순서, 규칙, 예외, 근거를 모두 복원 | 8/8 |
| 진입점에서 명시적으로 제시한 간선 | 요청마다 `left → iven`, `right → varo` |
| 요청 본문 총크기 | 141,614 → 95,686바이트 (32.4% 감소) |
| 실제 후보 모델 응답 또는 공유 W 갱신 | 각 0회 |

후보는 HSWM 연구 브랜치에 공개됐던 구현을 사용한다. 연구 브랜치 판본과 현재 판본을 각각 빌드해 8개의 후보 요청 지문이 전부 일치함을 확인했다. 새 표현은 순회 실행에 선택해서 넣을 수 있다. 실제 탐색에서는 현재 지점과 표시할 간선이 결속돼야 하며, 허용 목록 밖으로의 이동을 요청하면 해당 문서의 근거를 읽기 전에 보류한다. [최초 공개된 코드](https://github.com/gj3447/HSWM/commit/32401569b5a92298e0ee49cd9e43e5a0d7101bfa) · [관측 그래프](../../evidence/hswm_live_w_2026-12-09/a88338892b100ec99860d4c9e0c598c46fb4fbf740dc7b95378ca62722000b4e.jsonld)

아래 첫 명령은 네이티브 패키지를 빌드한 후 공개 자료만으로 실행할 수 있다. Python 환경에 RDFLib 7과 pySHACL이 필요하다. `w-live` 그래프의 여섯 평가 단계와 두 훈련 갱신을 실제 추적 지문으로 대조한다. 두 번째 명령은 원 실험의 관리자가 비공개 보관본에서 바이트를 다시 생성할 때 쓴다.

```sh
python3 -B _research/multihop_activation_v1/presentation-check.py
node _research/multihop_activation_v1/presentation-audit.mjs "$RUN" | cmp - evidence/hswm_live_w_2026-12-09/a88338892b100ec99860d4c9e0c598c46fb4fbf740dc7b95378ca62722000b4e.jsonld
```

새 표현의 모델 성적은 아직 미측정이다. 다음 실험은 올바른 첫 이동, 세 전제가 갖춰진 답, 미등록 물체에 대한 적절한 보류를 각각 센다. [실행 전에 고정할 대조와 판정 기준](../../_research/multihop_activation_v1/action-presentation-protocol.md) · [SPARQL 질의](../../_research/multihop_activation_v1/presentation.rq) · [SHACL 제약](../../_research/multihop_activation_v1/presentation-shapes.ttl)

## 평가에서 W가 바뀌어도 같은 연산자를 고른 이유 · 2026-12-10

동결·학습 평가가 모두 첫 문서에서 멈춘 실험에서, W가 후보 순위를 바꿀 만큼 학습됐는지와 평가 모드가 그 선택을 드러내는지를 따로 측정했다. 평가 질문은 원래의 세 개를 전부 사용했다. 각 질문의 사건·특징·후보 순서·역할·원문을 고정하고 원래 네이티브 선택기로 다음 프롬프트까지 조립했다. [대조 전 등록한 기준](../../_research/multihop_activation_v1/evidence-selection-protocol.md)

| 진입 W | 선택 모드 | `chain`을 선택한 질문 | `chain − direct` 최종 점수 범위 |
|---|---|---:|---:|
| 초기 r0 | 평균 예측 | 0/3 | −0.1921…−0.1920 |
| 초기 r0 | 평균 예측 + 탐색 보너스 | 0/3 | −0.1921…−0.1920 |
| 학습 r2 | 평균 예측 | 0/3 | −0.1376…−0.1376 |
| 학습 r2 | 평균 예측 + 탐색 보너스 | 3/3 | +0.0737…+0.0738 |

두 번의 보상 0을 적용해 저널의 r1·r2 내용을 바이트 단위로 재현했다. r2에서 두 후보의 평균 예측 격차는 줄었지만 세 질문 모두 `direct`가 앞섰다. 훈련 때 쓰는 탐색 보너스를 더하면 두 번 실행한 `direct`보다 아직 실행하지 않은 `chain`에 더 큰 보너스가 붙어 세 선택이 뒤집혔다. r0에서 같은 보너스를 켜면 세 선택이 그대로였다. r0를 같은 문맥에 복원하면 두 모드 모두 원래 점수가 재현됐다. 평가 정책판을 그대로 읽는 것과 평가 중 탐색을 허용하는 것은 서로 다른 개입이다. [네 조건의 선택·점수·조립 프롬프트 지문](../../evidence/hswm_live_w_2026-12-09/703627550f16835c54ae4c08bc5fdb9179f423c98aca5b0275f9ee5b7c5f8a0a.jsonld)

원 점수식으로 두 효과를 사후 분해할 수 있다. 당시 탐색 계수는 0.5이고 후보별 보너스는 `0.5 / √(1 + 시도 횟수)`다. `direct`를 두 번, `chain`을 0번 시도하면 `chain − direct`에 더해지는 값은 +0.211325다. **초기 W의 평균 예측을 그대로 둬도** 세 질문의 점수 차이가 +0.01926…+0.01931이 된다. 이 계산에서는 시도 횟수 차이만으로 순위 반전을 설명할 수 있다. [당시 네이티브 점수식](https://github.com/gj3447/HSWM/blob/06f54aa6163ff65d938ecdc4e4400e5255b3ea0c/src/hswm/effect-runtime/src/semantic-context-activation-domain.ts) · [보너스와 세 질문의 점수 범위 검산](../../_research/w_recovery_causality_v1/check_live.py)

여기서 `chain`은 언어 모델에 전달할 추론 지시다. 실제 문서 이동인 `FOLLOW`와 정답은 후속 모델 응답에서 관측해야 한다. 보류가 맞는 미등록 물체 질문에서도 선택이 뒤집혔다. 새 모델 호출과 공유 W 쓰기는 0회였다.

```sh
src/hswm/effect-runtime/bin/hswm-workspace query w-live entry-selection
python3 -B _research/w_recovery_causality_v1/check_live.py
```

첫 명령은 네 짝 대조를 현재 그래프에서 계산한다. 둘째 명령은 공개 영수증·원 실험과 대조하고, 다른 질문의 관측을 붙이거나 두 요인을 동시에 바꾼 변형이 거부되는지 확인한다. 원 실험의 비공개 보관소가 있는 환경에서는 `python3 -B _research/multihop_activation_v1/evidence-selection.py "$RUN"`으로 당시 커널을 빌드해 위 JSON-LD 전체를 재생성할 수 있다.

W 연구 홈에서도 `python3 w-effect/read.py entry-results --hswm "$HSWM"`으로 JSON-LD의 문항별 선택을 독립 집계할 수 있다. 두 조회기의 네 짝 대조가 일치했다. [W 연구 홈](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/4ab7bba28a561710888725e7cb269c73eca22f68) · [연구 기록](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/blob/4ab7bba28a561710888725e7cb269c73eca22f68/.research/records/hswm-w-entry-selection-20261210/WHAT_IS.source)

## 첫 선택 뒤 실제 문서 이동과 인용을 확인하는 실험 · 2026-12-10

HSWM 순회 실행기에 AUDIT의 첫 방문만 `EXPLORE`로 읽는 선택지를 추가했다. 같은 학습 W r2에서 첫 연산자는 대조 `direct`와 처치 `chain`으로 갈리고, 다음 방문부터는 두 조건 모두 `EXPLOIT`를 사용한다. 첫 프롬프트는 모델에 전달하기 전에 직전 선택 실험의 정확한 바이트 지문과 대조한다. 성자가 소유한 근거 기준은 제작자·항구·색 인용을 요구하고, 성령의 관측 경로는 선택·응답·실제 방문·W 판본을 그 기준에 전달한다. [사전 실험 프로그램](../../_research/multihop_activation_v1/entry-action-protocol.jsonld) · [처치·대조·중단 범위](../../_research/multihop_activation_v1/entry-action-protocol.md)

| 응답의 출처 | 첫 선택 | 사례 | 실제 방문 합계 | 올바른 첫 이동 | 세 근거가 맞는 답 | 적절한 보류 |
|---|---|---:|---:|---:|---:|---:|
| 기존 실모델의 정확한 요청·응답 재생 | `direct` | 3 | 3 | 0/2 | 0/2 | 1/1 |
| 정답 경로를 지정한 스크립트 | `direct` | 3 | 7 | 2/2 | 2/2 | 1/1 |
| 같은 스크립트 | `chain` | 3 | 7 | 2/2 | 2/2 | 1/1 |

재생한 세 응답은 보관된 실제 모델 바이트에서 읽었다. 스크립트의 두 조건은 정답 경로를 따라가도록 작성해 3단계 순회와 인용 검증기를 시험했다. 위 세 행의 판정은 모두 `OFFLINE_NO_FRESH_PAIRED_RESULT`다. 두 조건에서 실제 응답을 새로 받은 뒤에만 주 종점의 회복·회귀와 필요한 보류를 함께 판정한다. 이번 점검의 신규 모델 호출과 공유 W 쓰기는 0회였다. [문항·방문·실행 출처별 공개 영수증](../../evidence/hswm_live_w_2026-12-09/ad8c629eb423eeadc94ba1256cf8bbdbbb109c1311572e537c8473e8924d0463.jsonld)

```sh
src/hswm/effect-runtime/bin/hswm-workspace query w-live entry-action
python3 -B _research/multihop_activation_v1/check-entry-action.py evidence/hswm_live_w_2026-12-09/ad8c629eb423eeadc94ba1256cf8bbdbbb109c1311572e537c8473e8924d0463.jsonld
```

두 번째 명령은 RDFLib와 pySHACL이 설치된 환경에서 실행한다. 보관 응답의 요청·응답 지문, 첫 프롬프트, 질문·모드별 합계를 대조한다. 오프라인 결과를 새 실험의 채택으로 바꾸거나, 다른 질문·프롬프트를 연결하거나, 후속 모드를 탐색으로 바꾼 변형은 거부됐다. [네이티브 조회](../../ontology/queries/hswm_live_w_2026-12-09/entry-action.rq) · [독립 SHACL 제약](../../_research/multihop_activation_v1/entry-action-shapes.ttl)

## 학습 보상에 실제 필수 인용을 반영한 대조 · 2026-12-10

훈련용 문항의 정답 `cyan`과 함께 세 출처에서 각각 `Luma`, `port`, `marker`를 인용한 답을 스크립트로 한 번 실행했다. 세 단어는 실제로 방문한 원문의 부분문자열이지만 누가 제작자인지, 그 제작자가 어느 항구를 쓰는지, 그 항구의 표시색이 무엇인지 밝히지 않는다. 기존 단계 보상은 1, 성자 소유 기준의 전제 세 개로 판정한 보상은 0이었다. 이전 실모델 연구의 두 훈련 응답은 모두 부적절한 보류였고 실제 보상은 둘 다 0이었다. 이 사례는 새 공학적 반례다.

원 실행을 보존한 뒤 동일한 부모 W·요청·응답·실행 지문에서 보상 처치만 분기했다. 두 학습 판본은 격리된 실제 owner writer에 각각 반영했다. 이후 각 조건을 별도 프로세스에서 열어 같은 사건의 평균 점수로 연산자를 선택했다.

| 조건 | W 판본 | 보상 | 다시 읽은 W의 `direct` 점수 | 다음 선택 |
|---|---:|---:|---:|---|
| 관측만 보존 | r0 | — | 0.540986 | direct |
| 정답·출처 ID·실제 부분문자열 | r1 | 1 | 0.561596 | direct |
| 필수 전제까지 확인 | r1 | 0 | 0.516514 | direct |

바뀐 것은 보상, 반영된 W의 내용과 점수다. 이 사례에서 순위는 유지됐다. 별도 일반 TRAIN 실행에서도 새 보상기를 연결해 올바른 첫 이동 1, 올바른 둘째 이동 1, 근거가 불완전한 답 0이 각 지점의 후속 W에 들어간 것을 확인했다. 새 실모델 호출과 공유 W 쓰기는 0회다. [프로그램 평가에서 찾은 차이](HSWM_PROGRAM_AND_HSWM_LIKENESS_2026-09-29.md#2026-12-10--w와-비행기맨-경로를-포함한-전체-프로그램-검토) · [공통 추적·판본·후속 읽기 JSON-LD](../../evidence/hswm_program_assurance_2026-12-10/87b5fdea5b601ac7f6ab2e51eb8d95758b7aafcd2371c02b98cf0dc2a29e752e.jsonld)

```sh
node _research/multihop_activation_v1/feedback-admission.mjs run .hswm-local/feedback-comparison
node _research/multihop_activation_v1/feedback-admission.mjs check .hswm-local/feedback-comparison
python3 -B _research/multihop_activation_v1/check-feedback-admission.py evidence/hswm_program_assurance_2026-12-10/87b5fdea5b601ac7f6ab2e51eb8d95758b7aafcd2371c02b98cf0dc2a29e752e.jsonld
```

첫 명령에는 새 경로를 지정한다. 새 실행은 고유 추적 ID를 만든다. 두 번째 명령은 같은 저널의 판본·보상·출력을 재검산한다. 세 번째 명령은 공개 영수증에서 SPARQL로 세 조건을 읽고 응답 지문, 다음 읽기의 W, 보상 뒤바꿈을 SHACL로 거부하는지 검사한다.

W 연구 홈의 `python3 w-effect/read.py feedback-results --hswm "$HSWM"`에서도 같은 영수증을 고정된 Git 판본에서 읽어 세 조건의 점수와 후속 선택을 조회할 수 있다. [W 연구 홈](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/c988a25cabe5f9619c89e3eadcc27e42fcc87ead) · [연구 기록](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/blob/c988a25cabe5f9619c89e3eadcc27e42fcc87ead/.research/records/hswm-w-feedback-assurance-20261210/WHAT_IS.source)

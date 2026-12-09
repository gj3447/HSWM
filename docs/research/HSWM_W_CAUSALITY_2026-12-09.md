# HSWM에서 원인이 바뀌면 어떤 결과가 바뀌는가

HSWM 도구 선택에서 **같은 행동에 주는 보상**을 바꾸자 이후 6개 입력 중 4개에서 도구 선택이 달라졌다. 문헌 판단에서는 **같은 모델 출력에 적용하는 처리 단계**를 바꾸자 개발 정답이 6/9에서 7/9로 변했다. 두 실험은 서로 다른 결과를 측정한다. 그래프의 `w_intervention`과 `endpoint`에 이 차이를 기록했다.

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

## 작업공간에서 확인하기

| 알고 싶은 내용 | `hswm-workspace query w-causality`의 마지막 인자 |
|---|---|
| 두 보상 경로의 18개 갱신에서 어떤 행동과 보상이 어느 부모 W를 바꿨나 | `feedback` |
| 동일 평가 계획에서 영 보상, 관측 보상, 계수 복원의 실제 선택은 각각 무엇인가 | `choices` |
| 문헌의 각 단계를 켜고 껐을 때 같은 사례에서 몇 건을 얻고 잃었나 | `recovery` |
| 문항별로 어느 분기가 실행됐고 채점기는 무슨 이유를 냈나 | `cases` |

```sh
src/hswm/effect-runtime/bin/hswm-workspace query w-causality choices
src/hswm/effect-runtime/bin/hswm-workspace validate w-causality
python3 -B _research/w_recovery_causality_v1/native_replay.py --hswm "$HSWM" > "$TMPDIR/native-result.json"
cmp "$TMPDIR/native-result.json" evidence/hswm_w_causality_2026-12-09/native.json
```

각 대조는 `HAS_TREATMENT`, `HAS_CONTROL`, `IN_STUDY`로 방향과 모집단을 묶는다. 관측은 `ON_CASE`와 `USES_ARM`을 모두 거쳐 짝짓는다. 네이티브 갱신은 `USED`로 당시 피드백을, `PREVIOUS_STEP`으로 바로 앞 판본 쌍을 잇는다. 마지막 관측 W의 `REFERENCES`는 기존 `w-effect`의 학습 W 내용 해시와 대조한 연결이다. `source_sha256`은 Git 파일 바이트, `state_sha256`은 이 실험의 정렬 JSON 지문으로 계산 방식이 다르다. [번들](../../ontology/development/HSWM_W_CAUSALITY_2026-12-09.v1.json) · [SPARQL·SHACL](../../ontology/queries/hswm_w_causality_2026-12-09/)

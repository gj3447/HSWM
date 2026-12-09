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

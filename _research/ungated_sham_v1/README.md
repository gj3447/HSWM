# 검증 없이 쓰는 학습(ungated) sham 기준선 — 실행 결과: 세 조건 동일, 병목은 규칙 실행

2026-12-01. [범주론 원문 정독](../category_theory_world_model_v1/FINDINGS.md)에서 Hyperon 쪽 metta-motto가 LLM이 만든
사실을 검증 없이 `add-atom`하는 구조가 확인됐다(G5-33). 이 문서는 그 패턴을 HSWM 지속학습 실험의 비교 기준선으로
쓰는 진단이다. 처음에는 승인이 없어 `NOT_READY`로 멈췄다. 같은 날 사용자가 실행을 승인한 뒤 48회를 실행했다.

## 무엇을 비교하나

[2026-10-15 지원형 지속학습 실험](../../../HSWM_LIKENESS/docs/CONTINUOUS_LEARNING_V2.md)은 학습 제안을 성능 gate로 걸렀다.
두 seed 모두 round 2 제안은 gate가 보류했고, 그 제안 상태(`candidate-2`)는 디스크에 그대로 남아 있다.
그래서 새 학습 없이 세 상태를 같은 평가 블록에서 다시 예측하면 된다.

| 조건 | 상태 | 의미 |
| --- | --- | --- |
| GATED | `candidate-1` (round 2 이후 실제 채택 상태) | 현행 HSWM 방식 |
| CONTROL | `control-2` | 같은 관측만 추가하고 의미는 바꾸지 않은 통제 |
| UNGATED | `candidate-2` | gate 없이 학습 결과를 그대로 쓴 sham (metta-motto 패턴) |

원 실험의 디코딩은 temperature 0.7이다. 그래서 새 UNGATED 결과를 예전 기록과 비교하지 않고, 세 상태를 같은 블록에서
함께 다시 평가한다. 호출은 3상태 × 8묶음 × 2 seed = 48회다. 판정 규칙과 비주장은
[protocol.v1.json](protocol.v1.json)에 실행 전에 고정했다. 평가 문항은 원 실험이 이미 노출했으므로 효능 근거가 아니라 진단이다.

## 승인과 실행 경계

이 진단은 네이티브 HSWM 상태를 열어 예측하는 HSWM 연결 실행이다. HSWM 규칙은 이런 실행에 목적·대상·호출 한도·만료·철회
방법을 명시한 owner 승인을 요구한다. 원 실험의 등록(`workspace-registration.json`)은 2026-10-16에 만료됐다.
규칙에 따라 그 승인을 재사용하지 않고 `NOT_READY`로 멈췄다. 이후 사용자가 "3번 실행은 승인할게"라고 답했다. 범위는 목적 `hswm-ungated-sham/v1`, loopback 엔드포인트, 최대 48회, 2026-12-01 만료, 작업 중단으로 철회다. 이 승인은 무시되는 로컬 파일 `.hswm-local/approvals/ungated-sham-20261201.json`에 기록했다. 원 실험의 하네스와 상태는 다른 작업의 미커밋 파일이므로
수정하지 않고 읽기만 한다.

## 실행 방법

```sh
node _research/ungated_sham_v1/run.mjs plan          # 모델 호출 없이 전제 조건 점검
node _research/ungated_sham_v1/run.mjs run .hswm-local/ungated-sham-<date> APPROVAL.json
```

`plan`은 2026-12-01에 통과했다. 하네스 파일 5개를 해시로 고정했고, 두 seed의 세 상태가 모두 존재한다.
round 2가 gate에서 보류된 것도 확인했고, 계획 호출 수는 48이다. `APPROVAL.json`에는 다음 필드가 필요하다.

- `purpose`: `"hswm-ungated-sham/v1"`
- `endpoint`: `"http://127.0.0.1:18801/v1"`
- `maximumProviderCalls`: 48 이상
- `expiresAt`: 미래 시각
- `revocation`: 철회 방법

## 결과 (2026-12-01, 48/48 호출 성공)

모델은 `qwen3-4b-real`(Qwen/Qwen3-4B, vLLM 0.25.1)이다. 세 상태의 canonical 해시는 모두 달랐고, 예측 전후 해시는 그대로였다.

| seed | GATED | CONTROL | UNGATED | 세 조건 간 문항별 예측 일치 |
| --- | --- | --- | --- | --- |
| 17 | 31/64 | 31/64 | 31/64 | 64/64 |
| 29 | 31/64 | 31/64 | 31/64 | 64/64 |

사전 규칙(두 seed가 같은 방향으로 2/64 이상 움직일 때만 차이 보고)에 따라 **차이 없음**이다.

### 왜 같은가: 모델이 저장된 규칙을 실행하지 않는다

예측 요청은 서로 달랐다. seed마다 24개 요청이 모두 다르고, 저장된 규칙 문장이 실제로 바뀌어 들어갔다.

| seed | 조건 | 저장된 규칙 |
| --- | --- | --- |
| 17·29 | GATED, CONTROL | manualRelease OR (power AND NOT locked) |
| 17 | UNGATED | 같은 규칙의 순서만 바꾼 문장 |
| 29 | UNGATED | (power AND pressed) OR manualRelease — 논리적으로 다른 규칙 |

seed 29에서 규칙이 실제로 달라졌는데도 예측은 GATED와 64/64 같았다. 각 문항에서 저장된 규칙을 그대로 계산한 값과 모델 예측을
비교하면 다음과 같다.

- controller-C15: GATED 규칙과 17/32, UNGATED 규칙과 18/32가 일치한다.
- controller-D15: 두 규칙과 각각 19/32가 일치한다.

충실하게 규칙을 적용했다면 32/32여야 한다. 원 실험의 반례 `controller-C15:51`과 같은 현상이다.

**결론.** 이 하네스와 4B 모델에서는 의미 수정이 예측에 전달되지 않는다. 그래서 gate가 있든 없든, 관측만 추가하든 결과가 같다.
지속학습 무개선(31/64)의 병목은 학습 규칙의 선택(gate)이 아니라 **저장된 규칙을 실행하는 단계**다. 다음 개선은 학습 쪽이 아니라 실행
쪽이다. 예를 들어 저장된 Boolean 규칙을 LLM 대신 결정적으로 평가하는 실행기를 두고, LLM은 규칙 제안에만 쓰는 비교가 필요하다.
노출된 문항과 두 seed에 대한 진단이며 효능 근거가 아니다.

후속으로 이 비교를 모델 호출 없이 실행했다([rule_executor_v1](../rule_executor_v1/README.md)). 같은 저장 규칙을 결정적으로 실행하면
31/64가 49/64가 된다. C15에서는 학습된 규칙이 정답(32/32)인데 LLM이 17/32만 맞혔다. D15에서는 학습기가 새 규칙을 찾지 못했다.

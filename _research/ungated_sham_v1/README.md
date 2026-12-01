# 검증 없이 쓰는 학습(ungated) sham 기준선 — 준비 완료, 실행은 승인 대기

2026-12-01. [범주론 원문 정독](../category_theory_world_model_v1/FINDINGS.md)에서 Hyperon 쪽 metta-motto가 LLM이 만든
사실을 검증 없이 `add-atom`하는 구조가 확인됐다(G5-33). 이 문서는 그 패턴을 HSWM 지속학습 실험의 비교 기준선으로
쓰는 진단이다. 실행 스크립트와 프로토콜은 준비했고, 모델 호출은 **`NOT_READY`**다.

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

## 왜 실행하지 않았나

이 진단은 네이티브 HSWM 상태를 열어 예측하는 HSWM 연결 실행이다. HSWM 규칙은 이런 실행에 목적·대상·호출 한도·만료·철회
방법을 명시한 owner 승인을 요구한다. 원 실험의 등록(`workspace-registration.json`)은 2026-10-16에 만료됐다.
규칙에 따라 그 승인을 재사용하지 않고 `NOT_READY`로 멈췄다. 원 실험의 하네스와 상태는 다른 작업의 미커밋 파일이므로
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

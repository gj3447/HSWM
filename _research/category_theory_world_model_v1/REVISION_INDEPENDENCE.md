# 추가 전용 갱신의 독립성 — 실제 저널 측정과 Lean 정리

2026-12-01. [정독·검토](FINDINGS.md)에서 HSWM 정본 atom은 삭제 없이 `supersedes`로 추가만 한다는 사실이 확인됐다.
그래서 DPO의 삭제·합류 결과 대신, 추가 전용 갱신에 맞는 질문으로 바꿔 직접 측정하고 증명했다.
질문은 두 가지다. 갱신 중 얼마가 PBPO+형 레이블 변경(같은 atom의 다음 판본)인가.
그리고 서로 독립인 갱신은 순서를 바꿔도 되는가.

## 실측: 로컬 정본 저널 전체

`revision_independence.py`가 `.hswm-local` 아래 `journal-objects` 저장소 170곳을 읽었다. 같은 fixture의 재실행은
읽기·쓰기 이력의 내용 서명으로 한 번만 셌다. 고유 기록 80개, 커밋 299개다.

| 측정 | 결과 |
| --- | --- |
| 초기 적재(각 기록의 첫 커밋) | 구조 추가 1,198건 |
| 이후 갱신 219건의 쓰기 | 레이블 변경 129, 구조 추가 139. 삭제 0, payload 형식 변경 0 |
| 연속한 두 커밋이 독립인 쌍 | 219쌍 중 36쌍(16%) |
| 독립 쌍의 순서를 바꿔 재생 | 36/36이 모든 읽기 판본과 쓰기 판본 검사를 통과 |
| 의존 그래프 깊이 합 / 커밋 수 | 271 / 299. atom 단위 잠금의 이득 상한은 약 9% |

- **레이블 변경이 절반가량이다.** PBPO+형 relabel이 다룰 영역 자체는 실제로 크다.
- **독립 쌍은 몇 실험에 몰려 있다.** multihop 활성화 실험은 29쌍 중 28쌍이 독립이고 깊이가 30에서 10으로 줄어든다.
  workspace 활성화(49개 기록, 148커밋)와 program-assurance, local-activation 실험은 독립 쌍이 0이다.
- **결론.** 현재 기록 기준으로 `expectedStateRevision` 전역 잠금을 atom 단위로 세분화해도 전체 이득은 작다.
  병렬 갱신이 많은 작업 형태(multihop처럼 서로 다른 정책 atom을 번갈아 고치는 경우)에서만 의미가 있다.
- **범위.** 대상은 이 checkout에 남은 연구·fixture 저널이다. 운영 부하의 표본이 아니며 시점별 동시성은 기록돼 있지 않다.
  "연속한 두 커밋이 독립"은 순서 교환 가능성이지 실제로 동시에 도착했다는 뜻이 아니다.

## Lean 정리

[`formal/HSWMAppendOnlyIndependence.lean`](../../formal/HSWMAppendOnlyIndependence.lean)은 커밋을 다음처럼 모델링한다.

- 전제 조건 목록: 읽기 집합과 쓰기 대상의 현재 판본
- 쓰기 키 목록: 없던 atom은 0, 있던 atom은 r+1로 추가

이 모델에서 다음을 증명했다.

- `swap`: 서로의 쓰기 키를 전제로 삼지 않는 두 커밋은 어느 순서로 적용해도 모든 guard가 통과하고 같은 상태에 도달한다.
  삭제가 없으므로 DPO의 dangling 조건이 필요 없다.
- `writeAll_comm`: 쓰기 결과 자체는 순서와 무관하다. 독립성은 guard의 통과에만 필요하다.
- `dependent_counterexample`: 한 커밋이 다른 커밋의 쓰기를 읽으면 순서를 바꿨을 때 guard가 실패한다.

`lake build HSWMAppendOnlyIndependence`로 검사한다. 공리는 `propext`, `Quot.sound`뿐이고 `sorry`가 없다.
이 정리는 모델에 대한 것이며 TypeScript 런타임의 정확성 증명이 아니다. 런타임 기록이 정리의 독립 조건을
만족하는지는 위 측정 스크립트가 같은 조건으로 검사한다.

## 재현

```sh
python3 _research/category_theory_world_model_v1/revision_independence.py
(cd formal && lake build HSWMAppendOnlyIndependence)
```

저널은 무시되는 로컬 경로에 있으므로 다른 checkout에서는 측정 결과가 달라지거나 비어 있을 수 있다.

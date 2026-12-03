# HSWM 공개 연구 소개문과 재현 참여 제안

2026년 12월 3일 · 게시용 문안 초안

## 제목

**반박 후보 46건을 37건으로 줄이자, 맞는 반박 28건 중 27건이 남았다**

## 본문

과학 논문이 어떤 주장을 반박한다고 AI가 답했을 때, 사람이 먼저 읽을 문장은 어디일까요? HSWM 연구에서는 공개 SciFact 주장–초록 243쌍을 대상으로 같은 Qwen 계열 모델에 두 가지 판정 절차를 적용했습니다. 처음에는 반박 후보 46건 가운데 18건이 오탐이었습니다. 두 절차가 모두 반박으로 판정하고 유효한 문장 번호를 제시한 경우만 먼저 읽도록 하자, 후보는 37건, 오탐은 10건이 됐습니다. 옳은 반박 한 건도 함께 빠졌습니다.

별도로, 두 방법이 같은 수의 문장을 고르게 했을 때 공식 근거를 빠짐없이 찾은 경우는 149쌍 중 HSWM 115쌍, 단어 TF–IDF 79쌍이었습니다. 이 비교의 점수는 근거 문장을 골랐는지를 나타냅니다.

이 결과는 이미 살펴본 자료에서 검토 순서를 조정한 관측입니다. 우리가 다음에 확인하고 싶은 것은 처음 보는 문서에서도 같은 수의 후보를 읽었을 때 더 많은 옳은 반박을 찾는지입니다. 특히 주어진 근거만으로 답하기 어려운데 AI가 지지나 반박을 단정한 사례에 관심이 있습니다. 원 논문의 주장, 관련 문장 번호, 어떤 결론이 가능한지 함께 제시해 주시면 재현 가능한 반례가 됩니다. [연구노트](scifact-review-paper-20261203.md) · [공유용 그림](scifact-review-figure-20261203.svg) · [재현 코드와 근거](open-comparison-results-20261203.md)

## 독자가 직접 확인하는 방법

HSWM 저장소를 받은 뒤 아래 명령을 루트에서 실행하면 공개 영수증의 바이트 해시, Git에 보존된 방법·자료의 판본, 후보 집계와 짝지은 성적을 확인할 수 있다. 이 검사는 모델 호출 없이 동작한다. [집계 영수증](receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json)

```sh
python3 _research/completion_evidence_learning_v1/publication_snapshot.py check _research/completion_evidence_learning_v1/receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json
```

## MetaHumotonic Foundation Initiative에서 제안할 일

기존 MetaHumotonic Open Source Foundation Initiative는 공개 헌장과 제안 절차를 운영하고 있으며, 공식 프로젝트 목록에서 HSWM은 `Candidate`다. README는 별도 재단법인 설립을 미완료로 기재한다. 이번 연구의 소개 주체는 HSWM 연구 프로젝트로 표기하고, 이니셔티브에는 독립 재현을 제안한다. [재단 이니셔티브의 공개 상태](https://github.com/gj3447/metahumotonic-foundation/blob/41f31697c8aae1e9b269cf8147f88d2e1de78494/README.md) · [프로젝트 목록](https://github.com/gj3447/metahumotonic-foundation/blob/41f31697c8aae1e9b269cf8147f88d2e1de78494/PROJECTS.md)

1. **연구 공개** — 후보 수·오탐 수·놓친 옳은 반박을 함께 담은 위 그림, 원고, 검증 기록을 한 묶음으로 소개한다. 독자가 어느 데이터와 어떤 모델을 비교했는지 원문까지 따라갈 수 있게 한다.
2. **재현 참여** — 책임 유지관리자와 결과 문의 창구를 정하고, 외부 재현자가 재계산한 수치, 사용한 판본, 불일치 또는 반례를 기록할 곳을 연결한다. 첫 성공 기준은 원 연구자 이외의 사람이 공개 영수증의 해시와 후보·오탐 집계를 독립적으로 확인해 기록하는 것이다. 두 모델의 원 응답 재생에는 별도 접근이 필요하다.
3. **공식 채택 논의** — HSWM의 이니셔티브 내 지위를 바꾸기로 결정하면 저장소·라이선스·현재 상태를 명시한 `PROJECT` 제안을 기존 절차로 연다. 법인 설립 단계에서는 관할, 목적, 책임자와 재원을 설립자가 먼저 정해야 한다. [이니셔티브 제안 절차](https://github.com/gj3447/metahumotonic-foundation/blob/41f31697c8aae1e9b269cf8147f88d2e1de78494/PROPOSALS.md)

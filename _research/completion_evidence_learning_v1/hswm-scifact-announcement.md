# HSWM 논문 공유 문안

## 짧은 게시글

AI가 반박이라고 고른 46건, 무엇부터 읽어야 할까? SciFact 243쌍에서 두 판정의 합의를 적용하자 오탐은 18→10건, 옳은 반박은 28→27건이 됐습니다. 초공동의 용사 · 라경준 · 메타휴모토닉 공동 연구. 논문과 코드 https://github.com/gj3447/HSWM

## 기술 커뮤니티용 게시글

**반박 후보 46건을 37건으로 줄이자, 맞는 반박 28건 중 27건이 남았습니다**

초공동의 용사, 라경준, 메타휴모토닉이 함께 쓴 논문 「과학 문헌에서 어떤 반박 후보를 먼저 읽을 것인가?」를 공개합니다.

논문이 주장을 뒤집었다는 AI의 답을 사람이 검토할 때, 같은 모델의 두 판정이 일치하면 먼저 읽을 가치가 있을까요? 공개 SciFact 243쌍에서는 대기열에서 빠진 9건 중 8건이 오탐이었습니다. 옳은 반박도 1건 놓쳤습니다. 근거를 고르는 능력도 따로 확인했습니다. 두 방법에 같은 수의 문장을 배정한 149쌍에서 공식 근거 집합을 완전히 회수한 경우는 HSWM 115건, 단어 TF–IDF 79건이었습니다.

과학 문헌 전용 VeriSci–SciBERT와 비교한 공식 dev 61쌍에서는 세 범주 정답이 HSWM 42건, VeriSci 35건이었습니다. 실제 근거 부족을 찾아낸 수는 VeriSci 19/25, HSWM 14/25로 순서가 바뀌었습니다. 이미 관측한 작은 표본입니다. 그래프 자체의 기여와 새 문서 성능은 후속 독립 실험의 질문으로 남겨두었습니다.

[공동 연구 논문](https://github.com/gj3447/HSWM/blob/main/_research/completion_evidence_learning_v1/hswm-scifact-paper.md) · [HSWM 연구 저장소](https://github.com/gj3447/HSWM) · [공유용 그림](scifact-review-figure-20261203.svg)

## 독립 검산에 참여할 분께

가장 궁금한 반례는 **관련 문장을 제대로 인용했는데도 지지와 반박을 반대로 판정한 사례**입니다. 문헌의 공개 식별자, 주장, 근거 문장 번호와 이견을 알려주시면 같은 조건에서 다시 살펴볼 수 있습니다. 집계를 검토한 경우에는 사용한 Git 커밋과 영수증 해시, 차이가 난 최초 지표를 함께 적어주세요. 원 모델 출력을 다시 생성하는 실험과 공개 집계의 분모·출처를 확인하는 작업은 따로 기록합니다.

[VeriSci 61쌍을 포함한 검증 영수증](receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json) · [이전 집계 기록](receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json) · [논문 인용 정보](hswm-scifact-paper.bib)

Git 이력이 있는 연구 저장소 루트에서 다음 명령으로 새 영수증을 확인할 수 있습니다.

```sh
python3 _research/completion_evidence_learning_v1/publication_snapshot.py check _research/completion_evidence_learning_v1/receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json
```

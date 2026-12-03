# HSWM 논문 공유 문안

## 짧은 게시글

AI가 반박이라고 고른 46건, 무엇부터 읽어야 할까? SciFact 243쌍에서 두 판정의 합의를 적용하자 오탐은 18→10건, 옳은 반박은 28→27건이 됐습니다. 초공동의 용사 · 라경준 · 메타휴모토닉 공동 연구. 논문과 코드 https://github.com/gj3447/HSWM

## 기술 커뮤니티용 게시글

**반박 후보 46건을 37건으로 줄이자, 맞는 반박 28건 중 27건이 남았습니다**

초공동의 용사, 라경준, 메타휴모토닉이 함께 쓴 논문 「과학 문헌에서 어떤 반박 후보를 먼저 읽을 것인가?」를 공개합니다.

논문이 주장을 뒤집었다는 AI의 답을 사람이 검토할 때, 같은 모델의 두 판정이 일치하면 먼저 읽을 가치가 있을까요? 공개 SciFact 243쌍에서는 대기열에서 빠진 9건 중 8건이 오탐이었습니다. 옳은 반박도 1건 놓쳤습니다. 근거를 고르는 능력도 따로 확인했습니다. 두 방법에 같은 수의 문장을 배정한 149쌍에서 공식 근거 집합을 완전히 회수한 경우는 HSWM 115건, 단어 TF–IDF 79건이었습니다.

과학 문헌 전용 VeriSci–SciBERT와 비교한 공식 dev 61쌍에서는 세 범주 정답이 HSWM 42건, VeriSci 35건이었습니다. 실제 근거 부족을 찾아낸 수는 VeriSci 19/25, HSWM 14/25로 순서가 바뀌었습니다. 2026년 공개 모델 Gemma 4 E4B는 같은 61쌍에서 50건을 맞혔습니다. Gemma가 더 맞힌 순차이 8건은 모두 근거 부족 범주에서 나왔습니다. 이미 관측한 작은 표본입니다. 그래프 자체의 기여와 새 문서 성능은 후속 독립 실험의 질문으로 남겨두었습니다.

[공동 연구 논문](https://github.com/gj3447/HSWM/blob/main/_research/completion_evidence_learning_v1/hswm-scifact-paper.md) · [HSWM 연구 저장소](https://github.com/gj3447/HSWM) · [공유용 그림](scifact-review-figure-20261203.svg)

## 독립 검산에 참여할 분께

가장 궁금한 반례는 **관련 문장을 제대로 인용했는데도 지지와 반박을 반대로 판정한 사례**입니다. 문헌의 공개 식별자, 주장, 근거 문장 번호와 이견을 알려주시면 같은 조건에서 다시 살펴볼 수 있습니다. 집계를 검토한 경우에는 사용한 Git 커밋과 영수증 해시, 차이가 난 최초 지표를 함께 적어주세요. 원 모델 출력을 다시 생성하는 실험과 공개 집계의 분모·출처를 확인하는 작업은 따로 기록합니다.

[VeriSci 61쌍을 포함한 검증 영수증](receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json) · [이전 집계 기록](receipts/ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json) · [논문 인용 정보](hswm-scifact-paper.bib)

Git 이력이 있는 연구 저장소 루트에서 다음 명령으로 새 영수증을 확인할 수 있습니다.

```sh
python3 _research/completion_evidence_learning_v1/publication_snapshot.py check _research/completion_evidence_learning_v1/receipts/bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e.json
```

## v1.1 영문 전문과 공개 모델 비교

2026년 11월 연구팀의 예측에서 원문과 라벨이 일치하는 train 107쌍을 찾아 다시 채점했습니다. HSWM 80건, Qwen3-8B 77건, Llama 3.1-8B와 Mistral-7B 각 79건이 맞았습니다. 개발 분할과의 교집합이 없었고 근거 부족 사례도 없었습니다. 공식 dev 61쌍에 직접 실행한 Gemma 4의 결과는 별도로 보고합니다.

[영문 전문](hswm-scifact-paper.en.md) · [v1.1 배포본](https://github.com/gj3447/HSWM/releases/tag/scifact-preprint-v1.1) · [집계와 출처](receipts/4f6df1c028f67d2976081ab75599cefb46b805dc584eee934713cf1542a4e113.json)

아래 명령은 공개된 결합빈도표에서 비교별 정답 수, 범주별 F1, 짝지은 검정을 다시 계산하고 코드 판본을 확인합니다.

```sh
python3 _research/completion_evidence_learning_v1/publish_recent_comparison.py check _research/completion_evidence_learning_v1/receipts/4f6df1c028f67d2976081ab75599cefb46b805dc584eee934713cf1542a4e113.json
```

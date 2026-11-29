# 비교 관측 재검색과 반박 근거 재검토

2026-11-29 · agent(codex) · 두 가지 실패의 원인을 아는 상태에서 만든 연구용 수정

**1246번의 참조 문장을 회수했고, 362번의 근거 없는 반박은 보류했다.** 비교문 재검색은 노출 개발 자료에서 기존 완전 회수 7/8을 8/8로 높였고 다른 과거 평가 집단은 12/12를 유지했다. 반박 검증기는 실제 자료에서 자동 확정할 수 있는 범위가 좁았다. 과거 모델이 발행한 반박 7건 중 잘못된 1건과 올바른 6건을 모두 보류했다. 이번 결과는 비교문 검색 후보와 반박 검토 도구를 제공한다. 일반적인 반박 판정기를 교체할 근거는 부족하다. [집계 전 계약](source-semantic-repair-protocol-20261129.md) · [선행 묶음 선택](source-return-bundle-20261129.md)

## 두 사례에서 확인한 변화

| 사례 | 이전 동작 | 이번 동작 | 해석 |
| --- | --- | --- | --- |
| 1246 | 두 번째 모델 단계의 근거 번호가 비어 BM25의 14·12·13번을 반환했다. | 검증된 과거 OBS의 측정군을 단서로 원문을 다시 검색했다. 10번 문장에서 조기 신생아 사망률, 남아 29·여아 69, 출생아 1,000명당이라는 공통 분모를 결속해 10·14·12번을 반환했다. | 이 문항의 SciFact 참조 10번을 회수했다. OBS의 주산기 지표와 실제 문장의 조기 신생아 지표는 관련된 측정군이다. 이 집단 비교는 정책의 인과 효과를 확정하지 않는다. 과거 답변 라벨 `INSUFFICIENT`는 그대로 기록했다. |
| 362 | 모델이 이동 위치를 기술한 5번 문장으로 `REFUTED`를 발행했다. | 인용 판본·문장을 실제로 열어 확인했다. 같은 명제를 직접 부정하는 근거를 증명하지 못해 `REVIEW_REQUIRED`로 보류했다. 이전 요약도 주장에 필요한 기전이 미언급이라고 기록했고, 해당 용어의 표기는 원문에 없었다. 원래 후보 5·2·6번과 판정·이유는 로그에서 각각 조회된다. | ‘다른 위치에 관한 기술’과 ‘원 주장과 양립할 수 없는 관측’을 구별한다. 표기가 없다는 사실은 동의어까지 포함한 의미적 부재를 입증하지 않는다. |

## 전체 자료에서의 효과와 비용

| 집단 | 근거 있는 문항 / 전체 | 직전 세 문장 | 변경 후 | 회귀 | 원래 반박 중 정답 / 발행 | 이번에 자동 확정 | 옳았으나 보류 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 11월 15일 개발 | 8 / 12 | 7/8 | 8/8 | 0 | 1/2 | 0 | 1 |
| 11월 8일의 별도 과거 평가 | 12 / 18 | 12/12 | 12/12 | 0 | 5/5 | 0 | 5 |

두 집단은 문서·주장·연결 그룹이 겹치지 않는다. 이번 수정 전에 모두 결과를 볼 수 있던 자료다. 참조 없는 4건과 6건에는 비교문 재검색으로 추가한 문장이 없었다. 개발의 선택 원문 바이트 합은 5,925 → 5,881, 다른 집단은 9,636 → 9,636이다. 문장 회수율과 분류 정확도는 별도다. 자동 반박 0건이어서 자동 발행된 반박의 정밀도는 정의되지 않는다. 실제 자료에서 ‘명시적 미언급 단서 + 직접 모순 미확인’ 우선검토 조건은 362번 한 건에만 해당했다. 이 소표본을 우선검토기의 일반 성능으로 해석할 수 없다. 신규 모델 호출과 TRAIN 쓰기는 0회다.

## 인터넷 원전에서 가져온 설계

| 원전 | 이 실험에서 적용한 내용 및 한계 |
| --- | --- |
| [Ravichander 등, EQUATE, §4.2.1–4.2.2](https://aclanthology.org/K19-1033.pdf) | 숫자·단위·관련 대상을 함께 나타내고 양립 가능한 양끼리 비교한다. 이 연구에서는 원문에 적힌 값과 순서를 보존한다. 단위를 바꿔야 하는 수치 추론이나 논문 시스템 전체의 재현은 범위 밖이다. |
| [DeYoung 등, Evidence Inference 2.0, §2](https://aclanthology.org/2020.bionlp-1.13.pdf) | 개입·비교대상·결과와 이를 뒷받침하는 구절의 결속을 참고했다. 여기서 찾은 문장은 대상 집단과 결과를 담은 기술적 관측이며, 임상시험에서 효과 방향을 추론한 결과로 이전하지 않는다. |
| [de Marneffe 등, Finding Contradictions in Text, pp. 1039–1040](https://aclanthology.org/P08-1118.pdf) | 두 텍스트가 같은 사건을 가리키고 동시에 성립할 수 있는지를 따진다. 이번 자동 검증은 같은 표현·시제·범위에서 확인 가능한 직접 부정·명시적인 집합 배제에 한정한다. |
| [Wadden 등, SciFact](https://aclanthology.org/2020.emnlp-main.609/) | 주장과 초록의 관계, 근거 문장 집합을 따로 채점한다. 관련 문장을 회수했다고 반박이 승인되지는 않는다. |
| [Gardner 등, Contrast Sets, §2.2–2.3](https://aclanthology.org/2020.findings-emnlp.117.pdf) | 같은 문장의 조건을 조금 바꾼 쌍을 만들어 둘 다 기대대로 동작하는지 검사한다. 합성 쌍이 통과해도 자연어 문장의 실제 확정 범위는 위 표로 따로 평가한다. |

## 적용과 검증

[실제 입력 경로](source_semantic_repair.py)는 정확한 원문 UTF-8 바이트, 질문, `sourceSha256`, `questionSha256`, 과거 분석·라벨·문장 번호가 있는 `history` JSON을 받는다. 빈 근거일 때 적격 비교문 하나를 찾으면 이를 우선하고 남은 칸은 기존 순서를 유지한다. 여러 비교문이 적격이면 보류한다. 평가적 주장의 대리 지표는 OBS의 측정군과 원문의 실제 대상·생애단계를 확인한 후 검색에만 사용한다. 비교값의 정규화 분모와 집단 표본 수를 구분한다.

반박 검증은 호출자가 선언한 극성이나 `explicit_exclusion` 같은 필드를 증거로 쓰지 않는다. 같은 원문 판본의 실제 번호·인용 해시를 검사한다. 같은 조건의 명시적 부정은 자동 확인 대상으로, 모달·조건부·시제 차이·상충 진술·복잡한 의미 추론은 검토 대상으로 둔다. 실제 자료에서 대부분의 간접 반박이 이 범위 밖에 있었으므로 운영 적용 방향은 **비교 후보의 출처 제공과 반박 우선검토**다. 자동 확정 범위를 넓히려면 다음 분리 자료에서 같은 대상·조건의 바꿔쓰기와 혼동하기 쉬운 미언급/충돌 사례를 함께 검증하고, 잘못 발행한 수와 옳은 반박의 보류 수를 모두 평가한다.

저장소 루트에서 실행한다. archive가 없는 checkout에서도 [RDF 스냅숏](source-semantic-repair-20261129.ttl)을 질의할 수 있다. 새로운 source에 대한 CLI 입력의 `verdict`는 `SUPPORTED`, `REFUTED`, `INSUFFICIENT`이고 `indices`는 0-based 정수 목록이다. 해시는 정확한 원문·질문 바이트에 맞춰야 한다.

```sh
d=_research/completion_evidence_learning_v1
python3 "$d/source_semantic_repair.py" --source evidence.json --question "query" --history history.json
python3 "$d/source_semantic_repair_replay.py" summary
python3 "$d/source_semantic_repair_replay.py" case --case-id scifact-362-38587347
python3 "$d/source_semantic_repair_replay.py" receipt | sha256sum
river-graph rdf-query --input "$d/source-semantic-repair-20261129.ttl" --query "$d/source-semantic-repair-decisions.rq" --engine oxigraph
river-graph shacl --input "$d/source-semantic-repair-20261129.ttl" --shapes "$d/source-semantic-repair-shapes.ttl"
(cd "$d" && ../../../THE_GREAT_FLOW/.cache/graph-engineering/.venv/bin/python -m unittest test_comparison_evidence_repair test_refutation_evidence_repair test_source_semantic_repair test_source_semantic_repair_graph)
```

[1246번 비교 로그](../../.hswm-local/comparison-refutation-20261129/1246.json) · [362번 반박 로그](../../.hswm-local/comparison-refutation-20261129/362.json) · [내용 주소형 영수증](receipts/3f228adbea093fa19750d209e76db694aca5b99d97ac5874ae33bb7a296cceb4.json)

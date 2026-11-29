# 원문 판본에 연결한 근거 묶음으로 최종 3문장 선택

2026-11-29 · agent(codex) · HSWM 추적 실험

**결과는 `RETAIN_FOR_FRESH_EVALUATION`이다.** 원문 검색이 맞히던 사례를 모두 유지하며, 개발 집단에서 완전 회수 5/8 → 7/8, 다른 과거 평가 집단에서 11/12 → 12/12를 기록했다. 이 판정은 이미 결과가 있는 archive 두 개에서 사전에 고정한 기준을 통과한 후보라는 뜻이다. 신규 미노출 자료에서의 효과와 운영 기본값 채택은 별도다. [실행 전 고정한 계약](source-return-bundle-protocol-20261129.md) · [직전 문제 진단](source-return-adversarial-20261129.md)

## 어떤 동작을 고쳤나

기존 이웃 우선 방식은 세 칸이 차면 근거 묶음 중 일부를 떨어뜨릴 수 있었다. 새 선택기는 동일 원문을 다시 읽은 보존 모델 출력에서 각 번호를 가져온다. 출처 해시·번호 범위·중복·3문장 한도와 후보 풀 포함 여부를 확인하고, 묶음 전체를 먼저 보존한 뒤 남은 칸을 BM25 순서로 채운다. 후보 풀은 BM25 상위 문장과 명시적 OBS 대괄호 앵커 양쪽에 바로 앞뒤 한 문장을 추가해 구성한다. 출처가 바뀌었거나 목록이 비었거나 한 요소라도 부적격하면 기존 검색의 세 문장과 순서를 그대로 반환한다.

반환되는 `accepted`는 번호 묶음을 구조적으로 사용했다는 표시다. `support_status`는 의미 지지가 미확인임을 표현한다. 같은 판본에서 받은 긴 유효 목록은 `suppliedDocumentIndices`에 원래 길이로 남기므로, 4개 이상을 몰래 3개로 줄여 채택하는 일을 검사할 수 있다.

## 무엇을 비교했나

| 집단 | 참조 있음 / 없음 | BM25 | 보존 모델 번호만 최대 3개 | 풀 검사 없이 유효 묶음 우선 | 새 선택기 | 새 선택기 개선 / 회귀 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 11월 15일 개발 12문항 | 8 / 4 | 5/8 | 4/8 | 7/8 | **7/8** | 2 / 0 |
| 11월 8일 평가 이력이 있는 다른 18문항 | 12 / 6 | 11/12 | 12/12 | 12/12 | **12/12** | 1 / 0 |

완전 회수는 허용되는 참조 묶음 중 하나를 전부 포함한 경우다. 개발에서 지지 1/3 → 3/3, 반박 4/5 → 4/5였다. 다른 18문항에서는 지지 6/7 → 7/7, 반박 5/5 → 5/5였다. 두 집단은 문서, 주장, 연결 그룹, 원문 해시가 겹치지 않는다. 두 번째는 11월 8일에 이미 평가된 30문항에서 앞선 12개를 제외한 집단이다. 이전 실험이 별도로 예약한 미개봉 18개와 다른 자료다. 집단별로 분석 프로그램과 사례 선택 경위가 다르므로 두 수치를 합산해 모집단 효과로 내지 않았다.

- **해결한 회귀.** 개발 443번은 4·5·6번 묶음을 보존했고, 1224번은 정답 3번을 되찾았다. 앞서 이웃 우선 방식에서 잃은 619번도 기존 검색의 결과를 유지했다. 다른 집단에서는 1115번이 개선됐다.
- **남은 실패.** 개발 1246번에서 두 번째 단계가 빈 근거를 반환했다. 원문 검색 14·12·13번으로 복귀했으며 참조 10번을 회수하지 못했다. 근거가 없는 개발 4문항 중 362번에서는 모델이 제시한 5번이 구조 검사를 통과했다. 이 문장 선택을 근거가 확인된 답으로 사용할 수 없다. 다른 집단의 근거 없는 6문항에서는 묶음 채택이 0건이었다.
- **후보 풀의 기여.** 개발에서는 범위 검사 유무에 따른 선택 차이가 없었다. 다른 집단에서는 3건의 묶음을 풀 밖이라는 이유로 거부해 선택이 달라졌고, 완전 회수 결과는 같았다. 세트 유지와 빈 근거 시 검색 복귀를 조합한 후보의 결과이며, 풀 검사의 독립적인 정확도 이득은 이번 비교에서 확인되지 않았다.
- **실제 비용 경계.** 보존된 분석·판단 호출은 개발 24회(26,523 + 46,950토큰), 다른 집단 36회(41,083 + 61,331토큰)다. 새 모델 호출과 W 쓰기는 0회다. 선택 원문 UTF-8 바이트 합계는 개발에서 BM25 5,919 / 새 선택 5,925, 다른 집단에서 9,481 / 9,636이었다. 이 숫자는 추가 추론비, 지연, 비용 절감을 입증하지 않는다.

## 실행과 조회

저장소 루트에서 실행한다. 실제 선택기는 Python 표준 라이브러리만 사용한다. `evidence.json`은 `sentences` 항목에 0부터 순서대로 `{"index":0,"text":"..."}`가 들어간 원문 JSON 파일이다. 번호 패킷의 `sourceSha256`은 그 파일의 **정확한 UTF-8 바이트**에 대한 SHA-256이며 `indices`는 정수 배열이다. `--anchors`와 `--certificate`는 선택 입력이다.

```sh
d=_research/completion_evidence_learning_v1
python3 "$d/source_return_bundle_selector.py" --source evidence.json --question "query" --certificate certificate.json
python3 "$d/source_return_bundle_replay.py" summary
python3 "$d/source_return_bundle_replay.py" case --case-id scifact-1246-7662395
python3 "$d/source_return_bundle_replay.py" receipt | sha256sum
../THE_GREAT_FLOW/.cache/graph-engineering/.venv/bin/python -m unittest discover -s "$d" -p 'test_source_return_*.py'
river-graph rdf-query --input "$d/source-return-bundle-20261129.ttl" --query "$d/source-return-bundle-decisions.rq" --engine oxigraph
river-graph shacl --input "$d/source-return-bundle-20261129.ttl" --shapes "$d/source-return-bundle-shapes.ttl"
```

재생기는 문서 바이트, trace, 원 요청·응답, 판단 단계에 전달된 분석과 질문을 대조한다. quality-v2 비교에서는 고정한 분석·판단 프로그램과 사례 내용도 대조한다. 선택을 끝낸 뒤 참조를 연결해 채점한다. [사례별 로컬 로그](../../.hswm-local/source-return-bundle-20261129/cases.json)에는 번호, 묶음 채택/거부 이유, 원문·trace 해시, 비교군 결과가 있다. [RDF 스냅숏](source-return-bundle-20261129.ttl)은 archive가 없어도 조회할 수 있다. [재현 영수증](receipts/4b632b6b7741afeddd9ad5c3cd7b90c6dc4038716c90f58b2493840a33b37ce8.json)은 코드·그래프·집계 및 사용된 trace 쌍의 해시를 고정한다.

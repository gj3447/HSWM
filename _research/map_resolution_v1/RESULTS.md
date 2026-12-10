# 문서 지도 해상도와 W 선택의 실측

제목 옆에 해당 문서의 첫 문장을 붙였을 때, 필요한 근거 문장을 전부 찾은 질문이 **6/64에서 12/64**로 늘었다. 같은 바이트 수의 첫 문장을 다른 제목에 붙인 조건은 **1/64**였다. 훈련한 W는 **7/64**로, 첫 문장 지도를 고정한 조건에 미달했다. [사전 등록](README.md) · [문항별 근거·비용·W 계보](../../evidence/hswm_map_resolution_2026-12-10/2b11facf84276acafb142abc2b699fb2ecbdc886fdee9abbff3708f496c5743d.jsonld)

앞선 HSWM의 원문 복귀 실험에서는 보관된 모델 출력의 인용 번호 묶음을 사용해 노출된 개발 질문의 완전 회수가 5/8에서 7/8로 늘었다. 이번 대조는 질문을 보기 전에 만들 수 있는 제목·첫 문장 지도에서 출발해 원래 외부 주석의 좌표와 비교한다. 점수는 그 좌표 집합에 대한 회수 성능을 나타낸다. [11월의 원문 복귀 실험](../completion_evidence_learning_v1/source-return-bundle-20261129.md)

## 어떤 질문과 근거를 비교했나

HotpotQA의 공개 distractor 개발 분할 7,405문항에서 질문에 film 또는 movie의 단·복수형이 있고 후보 문서가 실험 형식에 맞는 738개를 찾았다. 질문과 후보 제목이 서로 겹치지 않게 24개를 훈련, 64개를 평가로 봉인했다. 각 질문에는 문서 10개가 주어진다. 주 종점은 원 데이터의 사람 주석이 지정한 **모든 문서·문장 좌표를 포함했는가**다. 여분의 문장까지 허용하지 않는 집합 일치도 따로 계산했다. 평가 질문 41개는 필수 문장 2개, 21개는 3개, 2개는 4개였다. 마지막 두 문항은 출력 상한 3문장으로 완전 회수할 수 없으며 분모에 포함했다. [Yang 외, EMNLP 2018](https://aclanthology.org/D18-1259/) · [데이터와 CC BY-SA 4.0](https://hotpotqa.github.io/) · [고정 배포 판본](https://huggingface.co/datasets/hotpotqa/hotpot_qa/tree/1908d6afbbead072334abe2965f91bd2709910ab/distractor)

| 조건 | 필수 문서 전부 | 필수 문장 전부 | 문장 집합 정확 일치 | 문장 F1 평균 | 64문항 읽기 바이트 |
|---|---:|---:|---:|---:|---:|
| 제목 | 13 | 6 | 2 | 0.3893 | 122,639 |
| 제목 + 해당 문서 첫 문장 | 15 | 12 | 6 | 0.4171 | 212,940 |
| 제목 + 다른 문서 첫 문장 | 2 | 1 | 0 | 0.2235 | 225,342 |
| 전체 본문으로 문서 순위 계산 | 19 | 12 | 4 | 0.4381 | 432,101 |
| 동결 W r0 | 13 | 6 | 2 | 0.3893 | 180,823 |
| 학습 W r24 | 14 | 7 | 3 | 0.3893 | 218,005 |

세 지도 조건은 문서 2개를 열었고, 전체 본문 참조는 10개를 열어 그중 2개를 골랐다. 마지막 세 문장의 순위 계산기는 같다. 읽기 바이트는 직렬화한 지도와 열린 문서 payload의 실측 합이다. W 조건에는 선택 특징을 구하는 제목 지도 읽기도 포함했다. 정상 첫 문장 지도와 뒤섞은 지도의 바이트는 평가 64개에서 각각 **149,464**로 같았다. 두 조건이 선택한 원문 길이는 달랐다. 사전 구축 때 88문항의 원문 payload 512,754바이트와 세 종류의 지도 492,506바이트를 작성했다. 파일시스템 메타데이터·저널·토큰은 이 바이트 지표의 범위 밖이다.

## 회복과 회귀

- 해당 첫 문장을 붙이면 제목만 쓴 결과에서 **9건 회복·3건 회귀**했다. 순증 6건이고 불일치 쌍의 양측 정확 부호검정값은 0.146이다. 문장 연결을 뒤섞은 조건과 비교하면 **12건 회복·1건 회귀**, 순증 11건, 검정값 0.00342였다. 두 순증이 사전 문턱 4건을 넘어 지도 판정은 `RETAIN_FOR_REPLICATION`이다. 이 문턱은 후속 반복을 선택하기 위해 고정했다.
- 전체 본문 참조와 첫 문장 지도는 모두 12/64였지만 **7건씩 서로 다른 문항을 회복하고 잃었다**. 첫 문장 지도 실패 52건을 분해하면 출력 상한에 걸린 2건, 필요한 문서가 후보 둘에 들지 못한 48건, 문서를 확보한 뒤 문장 순위에서 놓친 2건이다. 이 진단은 상한을 먼저 적용했다.
- W는 훈련에서 선택한 지도만 실제 실행해 외부 주석의 완전 회수에 보상 1을 줬다. 제목 16회 중 3회, 첫 문장 지도 8회 중 0회였다. 24번 반영한 뒤 새 평가 프로세스가 r24를 읽었다. 평가에서 제목 선택은 38회, 첫 문장 선택은 26회였다. 동결 W 대비 **3건 회복·2건 회귀**, 첫 문장 고정 대비 **1건 회복·6건 회귀**로 W 판정은 `HOLD`다.
- 사후에 훈련 때 선택하지 않은 경로도 24번 따로 읽었다. 첫 문장 지도로 성공할 수 있던 훈련 사례 3개 모두에서 당시 W가 제목을 골랐다. 평가에서 첫 문장이 선택된 26개는 첫 문장의 선형 평균이 0이고 제목 평균이 음수인 사례였다. 따라서 이 선택을 첫 문장의 성공 사례를 학습한 결과로 해석할 수 없다.

기준은 성자, 관측은 성령에 결속했고 새 모델 호출과 공유 W 쓰기는 0회다. 이 결과는 주어진 후보에서 근거를 고르는 과제의 실증이다. 자연어 최종 답변, 다른 주제의 일반화, 해상도 간 모든 Step/Learn 보존은 미측정이다. [전체 프로그램 평가](../../docs/research/HSWM_PROGRAM_AND_HSWM_LIKENESS_2026-09-29.md) · [표준 그래프 제약](shapes.ttl)

## 재현

HSWM 런타임이 빌드된 체크아웃에서 공개 파일을 내려받고 새 로컬 폴더를 사용한다. 전체 체크아웃에는 기존 BM25 모듈 `_research/completion_evidence_learning_v1/source_return_selection.py`가 필요하다. 준비에는 PyArrow, 로컬 W 실행에는 Python·Node, 공개 RDF 검증에는 RDFLib와 pySHACL을 사용한다.

```sh
d=_research/map_resolution_v1
hf download hotpotqa/hotpot_qa distractor/validation-00000-of-00001.parquet --type dataset --revision 1908d6afbbead072334abe2965f91bd2709910ab --local-dir .hswm-local/hotpot-source
parquet=.hswm-local/hotpot-source/distractor/validation-00000-of-00001.parquet
data=.hswm-local/map-resolution-input
run=.hswm-local/map-resolution-run
uv run --no-project --with pyarrow==26.0.0 python "$d/retrieval.py" prepare "$parquet" "$data"
python3 -B "$d/run.py" "$data" "$run"
python3 -B "$d/grade.py" "$data" "$run" > "$run/regraded.jsonld"
packet=evidence/hswm_map_resolution_2026-12-10/2b11facf84276acafb142abc2b699fb2ecbdc886fdee9abbff3708f496c5743d.jsonld
python3 -B "$d/verify.py" "$packet"
uv run --no-project --with pyarrow==26.0.0 python "$d/verify.py" "$packet" --parquet "$parquet"
src/hswm/effect-runtime/bin/hswm-workspace query w-live map-effects
src/hswm/effect-runtime/bin/hswm-workspace query w-live map-cost
src/hswm/effect-runtime/bin/hswm-workspace query w-live map-learning
python3 -B "$d/check-workspace.py"
```

고정 지도 출력과 W 출력을 봉인한 뒤에 평가 주석을 연다. 별도 실행은 새 trace ID와 후속 내용 지문을 만든다. 세 실행에서 같은 64문항의 출처·문장 번호·W 수치 점수·선택·비용·24개 학습 보상이 재현됐다. 첫 실행은 보관용 볼륨으로 직접 복사하는 단계에서 하드링크가 거부돼 이미 봉인된 원본을 tar로 보존하고 링크를 확인했다. 두 후속 실행은 같은 방식으로 완료했다. 공개 자료에서 원 주석과 88문항을 대조하고, 독립 선형 방정식 풀이로 W 점수와 선택을 검산했다. 네이티브 그래프는 64문항의 조건별 성공·실패, 집계와 W 계보를 투영한다. 원문 좌표·개별 바이트는 공개 JSON-LD에서 확인할 수 있다.

공개 영수증의 문항별 결과와 세 독립 실행의 선택·점수·비용 지문이 일치했다. 각 실행의 첫 훈련 추적은 서로 다르다. `verify.py`의 `--other-runs`에 별도 실행의 재채점 파일을 넘겨 같은 검사를 할 수 있다. 네이티브 `w-live`의 `map-resolution` 출처에서는 월드모델의 C5·C6와 비행기맨 성자·성령의 원 노드로 이동할 수 있다. [반복 검산 기록](../../evidence/hswm_map_resolution_2026-12-10/d95239b45f96d8c32015830b4b6870c00bc6bc89d0fc92118144f731765af231.json)

W 연구 홈에서는 `python3 w-effect/read.py map-results --hswm "$HSWM"`으로 원 JSON-LD의 384개 읽기에서 여섯 조건의 성적과 비용을 계산한다. HSWM 네이티브 조회와 여섯 행이 일치했다. [W 연구 홈](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/f999eb3307b6e6944424c161962157eaccd7d518) · [연구 자료](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/blob/f999eb3307b6e6944424c161962157eaccd7d518/.research/records/hswm-w-map-resolution-20261210/WHAT_IS.source)

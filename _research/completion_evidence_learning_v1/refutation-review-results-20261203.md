# 반박 검토 대기열과 근거 범위 검사

2026-12-03. SciFact 243문항에서 직접 판정과 추론 판정이 모두 반박한 건을 먼저 읽도록 구현했다. 기존 추론 판정의 오탐 18건 중 8건이 우선 대기열에서 빠졌고 맞았던 반박 28건 중 27건이 남았다. 일반 논문의 자동 확정은 여전히 보류한다. [사전 기준과 수정 이력](refutation-review-protocol-20261203.md) · [기존 판정 정확도](scifact-accuracy-20261202.md)

## 사람이 먼저 볼 사례

각 모델이 같은 주장과 초록에서 유효한 비어 있지 않은 인용을 제시해야 한다. 양쪽이 반박하면 두 인용의 합집합을 근거 검사에 넘긴다. 한쪽만 반박하면 어느 쪽이었는지와 인용을 보존하고 보류한다. 두 판정은 같은 모델의 서로 다른 프로그램이다. 개별 사례를 열면 원래 무엇을 주장했고 각 프로그램이 어느 문장을 골랐는지, 어떤 조건에서 검사가 멈췄는지 볼 수 있다. 정답은 대기열과 개별 사례 화면에 제공하지 않는다.

| SciFact 243문항 | 후보 수 | 옳은 반박 | 틀린 반박 | 정밀도 | 실제 반박 39건 중 회수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 추론 판정에서 반박 | 46 | 28 | 18 | 60.9% | 71.8% |
| 두 판정 모두 반박 | 37 | 27 | 10 | 73.0% | 69.2% |
| 같은 범위의 반대 근거까지 자동 확인 | 0 | 0 | 0 | 계산 불가 | 0% |

양쪽 반박 37건, 추론 쪽만 반박 9건, 직접 쪽만 반박 38건, 그 밖의 159건으로 총 243건이다. 두 판정 합의 후의 오탐 10건은 지지 2건과 근거 부족 8건이었다. 위 243건은 정책을 설계할 때 본 자료다. 문서·주장·연결 그룹이 겹치지 않는 과거 SciFact 30건도 따로 재생했다. 그 집단에서 추론 판정이 고른 9건은 이미 전부 옳았고 합의 대기열에도 같은 9건이 남았다. 참조 반박은 총 10건이었다. 두 집단 모두 범위 검사기가 자동 확인한 실제 논문 반박은 0건이다. [243건 실행기](score_paired_accuracy_20261202.mjs) · [30건 회귀 실행기](replay_refutation_review_quality.mjs)

## 근거를 대조한 결과

검사기는 정답 없이 주장·초록·두 판정의 인용 번호를 받는다. 두 집단의 비교는 비교군 순서를 맞춘 뒤 측정 항목·단위·관측 시점 또는 명시된 시험 조건·방향을 확인한다. 수치 두 개가 별도 문장에 있으면 양쪽 값이 모두 인용됐는지 확인한다. 특정 집단·연도의 보고값을 묻는 질의는 같은 행에서 읽은 수치만 비교한다. 지원하는 문장 구조 안에서도 미언급, 비유의, 예측, 단위 불일치, 상충하는 관측은 보류한다. 구문을 해석하지 못하면 그 사유를 기록하고 원문으로 돌려보낸다. [범위 검사 구현](refutation_scope_check.mjs)

| 표본과 성격 | 첫 판독에서 옳게 확인한 반박 / 참조 반박 | 최종 판본 | 최종 오확정 |
| --- | ---: | ---: | ---: |
| 독립 작성한 합성 20건 | 0/9 | 9/9 | 0 |
| VitaminC 공개 검증 0–99행, 일반 자연어 | 0/28 | 0/28 | 0 |
| 세계은행 수치에서 작성한 20건 | 0/12 | 12/12 | 0 |
| 마지막 수정 후 처음 채점한 새 국가·연도의 수치 10건 | 5/5 | 5/5 | 0 |

최초 구현은 `31d16f4`에 고정했다. 합성 문장의 시점·단위 표기 실패를 본 뒤 `92f834d`에서 수정했다. 세계은행의 최초 20건에서도 연도별 관측치를 묻는 의문문을 읽지 못해, `d9f4245`에서 수치 질의와 원 관측을 결속했다. 따라서 9/9와 12/12는 노출 후 회귀 결과다. 마지막 10건은 국가·연도가 바뀌었고 질문 양식은 같았다. 지지 5건은 모두 보류했고, 참조가 근거 부족인 사례는 이 10건에 없다. 공공 인구 수치를 영어 문장으로 작성했으며, 10개 문장이 독립적인 논문 10편을 뜻하지 않는다. 네 표본 모두 근거 검사 단독 평가다. 새 문서에서 두 원래 판정기가 모두 반박했다는 가정 아래 인용을 공급했다. [공개 인구 지표 및 출처](https://data.worldbank.org/indicator/SP.POP.TOTL) · [VitaminC 판본 및 라이선스](https://huggingface.co/datasets/tals/vitaminc/tree/e4daf445c059e87f61f0fbe47a52c1303eb27d89)

## 로컬 추론 점수를 검토 순서에 쓸 수 있는가

판본을 고정한 FP32 NLI 모델에 인용문과 주장을 입력했다. 지지 또는 중립이 최고 점수이면서 0.80 이상이면 '반박 재고'로 돌리는 조건을 먼저 정했다. 실제 논문 후보 37건 중 12건이 이 조건을 충족했는데, 오탐은 3건이고 **옳은 반박이 9건**이었다. 남은 후보의 정밀도는 18/25(72.0%)로 원래 합의 대기열 27/37(73.0%)에 못 미쳤다. 이 신호는 기본 순서에 적용하지 않았다.

VitaminC의 별도 100–199행에서는 반박 30건 중 6건과 비반박 70건 중 39건을 '반박 재고'로 보냈다. 남은 55건 중 실제 반박은 24건이었다. 이 블록은 한 위키 문서에 집중돼 있고, 앞 블록 100행도 네 문서에서 나왔다. 도메인과 표본 구성에 따라 결과가 달랐다. 두 NLI 검사에서 토큰 절단은 0건이었다. 공개 로컬 가중치로 재생했으며 새 Qwen 호출, 외부 모델 전송, 학습 쓰기는 없었다. [NLI 대조 실행기](review_nli_direction.py)

## 재현

저장소 루트에서 실행한다. `PAIRED_ROOT`는 기존 243건의 관리형 원장 디렉터리다. `--review-case`에는 대기열에 나온 사례 ID를 지정한다. 무옵션으로 실행할 때의 기존 채점 JSON은 바이트 단위로 동일했다.

```sh
d=_research/completion_evidence_learning_v1
v=.hswm-local/refutation-transfer-20261203-reach-cohort
t=.hswm-local/refutation-transfer-20261203
node "$d/score_paired_accuracy_20261202.mjs" "$PAIRED_ROOT" .hswm-local/judgment-scifact-v1 --refutation-review
node "$d/score_paired_accuracy_20261202.mjs" "$PAIRED_ROOT" .hswm-local/judgment-scifact-v1 --review-case "$CASE_ID"
node "$d/replay_refutation_review_quality.mjs"
python3 "$d/prepare_refutation_transfer.py" --output "$v" --scifact-root .hswm-local/judgment-scifact-v1
python3 "$d/prepare_scope_observations.py"
python3 "$d/prepare_scope_observations.py" --fresh
node "$d/evaluate_refutation_scope.mjs" "$v" "$t/observations" "$t/observations-fresh"
node --test "$d/test_refutation_review_queue.mjs" "$d/test_refutation_scope_check.mjs"
```

로컬 FP32 대조를 재현하려면 같은 모델 판본의 디렉터리와 위에서 준비한 VitaminC dev 원본이 필요하다. 아래 실행은 원본 논문과 공개 데이터만 읽고 집계와 입력 해시·점수를 저장한다. 관리 실행 `359f302aa7704ae58bd378eea22d1ebe`가 정상 종료했고, 첫 실행과 137쌍의 분류별 집계가 같았다.

```sh
model_dir=$(cat .hswm-local/refutation-alignment-20261201/fp32-model-dir.txt)
proxmox-scratch run hswm-refutation-direction-replay --timeout 600 --wait-seconds 180 --max-bytes 268435456 --ram-bytes 3221225472 -- python3 "$d/review_nli_direction.py" "$PAIRED_ROOT" .hswm-local/judgment-scifact-v1 "$v/vitaminc-dev.jsonl" --model-dir "$model_dir" --out "$t/direction-confirmed.json"
```

수치 자료 생성기는 세계은행 World Development Indicators의 `SP.POP.TOTL` 공개 응답을 바이트 해시로 검증한다. 두 자료의 국가·연도·원 API URL·공식 지표명을 보존했다. VitaminC 평가기는 고정한 공개 dev 파일에서 구간을 골라 주장·근거 입력과 참조를 분리한다. 공개 SciFact의 등록된 주장–초록 쌍과 동일한 쌍은 없었다. [세계은행 자료 준비 코드](prepare_scope_observations.py) · [VitaminC 자료 준비 코드](prepare_refutation_transfer.py) · [근거 단독 채점기](evaluate_refutation_scope.mjs)

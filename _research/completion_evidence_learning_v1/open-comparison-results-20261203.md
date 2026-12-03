# 반박 대기열의 선별 효과와 공개 모델 비교

SciFact의 같은 주장·문서 쌍에서 HSWM의 추론 판정과 공개 추론 모델을 대조했다. 243건에서 HSWM은 세 범주 라벨을 182건 맞혔다. 범용 DeBERTa NLI는 입력이 잘리면 보류하는 조건에서 101건, 잘린 결과의 최댓값까지 쓰면 109건을 맞혔다. 반박 검토 대기열의 정밀도가 올라간 직접 이유는 두 프로그램의 오류가 일부 사례에서 달랐기 때문이다. 아래의 HSWM 수치는 모두 Qwen 기반 고정 프로그램의 실제 응답을 재채점한 결과다. [판정 전 고정한 기준](open-comparison-protocol-20261203.md) · [원 실행의 채점 조건](scifact-accuracy-20261202.md)

## 오탐 8건이 빠진 경로

| 독립 분석 조건에서 적용한 규칙 | 후보 | 옳은 반박 | 틀린 반박 | 정밀도 |
| --- | ---: | ---: | ---: | ---: |
| 추론 프로그램이 인용과 함께 반박 | 46 | 28 | 18 | 60.9% |
| 직접 프로그램의 라벨도 반박 | 39 | 28 | 11 | 71.8% |
| 직접 프로그램의 인용도 유효 | 37 | 27 | 10 | 73.0% |

두 프로그램은 모두 같은 Qwen 계열 등록 모델에서 분석 후 판정한다. 독립 분석 조건에서는 각자 만든 분석을 읽고, 공유 조건에서는 같은 분석을 읽는다.

첫 필터에서 직접 프로그램이 ‘지지’라고 판정한 7건이 빠졌다. 실제 정답은 지지 5건과 근거 부족 2건으로, 7건 모두 기존의 반박 오탐이었다. 직접 판정이 이 중 두 건의 세 범주 정답까지 고친 것은 아니다. 두 번째 필터에서는 두 프로그램이 모두 반박한 2건의 직접 인용이 무효여서 보류했다. 두 응답 모두 5개 인용 번호 중 하나를 중복 기입했고 범위를 벗어난 번호는 없었다. 이 형식 검사에서 오탐 하나와 옳은 반박 하나가 함께 빠졌다. 남은 오탐 10건은 근거 부족 8건과 지지 2건이다. 검토량은 46건에서 37건으로 19.6% 줄었다. 73.0%는 선택한 후보 중 실제 반박의 비율이고, 전체 243건의 세 범주 정답률은 74.9%다.

46건 중 37건을 무작위로 남기면 옳은 반박은 평균 22.52건이다. 실제 합의 규칙은 27건을 남겼다. 고정된 46건에서 균등 무작위로 37건을 뽑아 27건 이상이 옳을 단측 확률은 0.00116이다. 같은 모델의 두 판정기가 분석을 공유한 조건에서는 추론 단독 30/49(61.2%)에서 유효 합의 29/43(67.4%)이 됐다. 두 조건은 같은 사례를 재사용했다. 이전에 열람한 별도 30건에서는 추론 단독과 합의가 이미 같은 9건을 골랐고 모두 옳았다. 필터의 선별 효과는 관측됐고, 그래프 기능이나 W 학습의 고유 기여를 분리하려면 같은 Qwen·입력·호출 예산에서 그 요소만 바꾸는 비교가 따로 필요하다. [원장 기반 원인 분석](operator_decision_analysis.mjs) · [별도 30건 재생](replay_refutation_review_quality.mjs)

## 범용 공개 모델과 같은 243건

공개 모델은 SNLI와 MultiNLI에서 학습한 `cross-encoder/nli-deberta-v3-small` FP32이며, 로컬에서 243쌍을 새로 추론했다. 제목과 원래 순서의 초록 전체를 전제, 주장을 가설로 넣었다. HSWM은 같은 제목·초록·주장을 문장 번호와 고정 지시문이 있는 입력으로 읽고 중간 분석을 거쳤다. 두 실행은 모델 크기·연산 횟수·텍스트 직렬화 방식이 다르다. 공개 모델은 근거 문장 번호를 내지 않으므로 아래 표는 세 범주 라벨을 비교한다. [공개 모델 카드와 학습 데이터](https://huggingface.co/cross-encoder/nli-deberta-v3-small/blob/fa2804872c3b4bd748f38c0185cc85775361e735/README.md) · [SciFact 과제와 근거 주석](https://aclanthology.org/2020.emnlp-main.609/)

| 평가 조건 | HSWM 추론 판정 | 공개 DeBERTa NLI |
| --- | ---: | ---: |
| 전체 243건, 절단 시 보류 | 182/243 (74.9%) | 101/243 (41.6%) |
| 공개 모델에 절단이 없는 같은 209건 | 158/209 (75.6%) | 101/209 (48.3%) |
| 같은 209건 중 검토 용량을 26건으로 맞췄을 때의 옳은 반박 | 합의로 선택한 26건 중 19건 | 반박 점수 상위 26건 중 10건 |

전체에서 HSWM만 정답인 경우는 103건, 공개 모델만 정답인 경우는 22건이다. 공개 모델에서는 34건이 512토큰을 넘었다. 절단된 예측까지 모두 쓰는 조건의 공개 모델 정확도는 109/243(44.9%)였다. 원 자료 dev에 속한 61건으로 좁히면 HSWM 42/61, 범용 공개 모델 24/61이었다.

HSWM이 모든 범주에서 더 많이 맞힌 것은 아니다. 전체에서 실제 근거 부족 94건 중 HSWM은 68건, 공개 모델은 72건을 포착했다. 다만 공개 모델은 모두 155건을 근거 부족으로 분류해 그중 72건이 맞았고, HSWM은 88건 중 68건이 맞았다. 공개 모델만 맞힌 22건 중 18건의 정답이 근거 부족이었다. HSWM이 이 18건에 낸 결과는 지지 12건, 반박 5건, 선행 단계 건너뜀 1건이었다. 공개 모델이 절단 없이 읽은 사례에서도 지지 문항 95건 중 공개 모델은 19건, HSWM은 76건을 맞혔다. 따라서 이번 차이는 입력 길이만으로 설명되지 않는다.

양쪽이 반박한 37건에서는 같은 공개 모델이 전체 문서 대신 HSWM의 인용만 읽었을 때 세 범주 정답이 12건에서 19건이 됐다. 전체 문서에서도 절단이 없었던 26건에 한정하면 12건에서 14건이다. 구절 선택으로 입력 길이와 주변 문맥이 함께 바뀌었고, 이 37건은 이미 HSWM 합의로 선별됐다. 이 비교만으로 새 문서에서 동일한 이득을 예상할 수는 없다.

## 과학 문헌 전용 공개 모델

VeriSci의 SciBERT 구성도 별도로 준비했다. 저자가 배포한 SciFact 학습 근거 선택기가 제공된 초록의 모든 문장을 보고, FEVER+SciFact 학습 라벨 판정기가 선택된 구절을 읽는 방식이다. 정답 구절을 주는 실험이나 논문의 기본 RoBERTa-large 성적을 이 비교에 대입하지 않았다. 공식 train 사례 182개는 제외했다. 남은 dev 61개 중 25개는 공식 학습 주장에서 인용한 적이 있는 문서이고, 36개는 그 문서 인벤토리에 없었다. 두 하위 집합을 구분하도록 채점기를 구현했다. [저자 모델 배포와 옵션](https://github.com/allenai/scifact/tree/68b98a56d93e0f9da0d2aab4e6c3294699a0f72e) · [저자 근거 선택 코드](https://github.com/allenai/scifact/blob/68b98a56d93e0f9da0d2aab4e6c3294699a0f72e/verisci/inference/rationale_selection/transformer.py)

**VeriSci 61건의 실측 결과는 없다.** 고정 버전의 공식 S3 아카이브 두 개에서 범위 요청으로 버전과 크기(각각 408,530,091·408,530,142바이트)를 확인했다. 관리 실행은 한 번에 두 모델을 올리는 구성을 순차 로딩으로 줄여 재시도했으나 세 대기 창 안에 호스트의 메모리 또는 CPU 부하 조건이 충족되지 않았다. 모델 전체 다운로드·설치·추론이 시작되지 않았다. 준비된 실행기의 구문, 61건 입력 선택 및 원천 해시를 검증했다. 가중치 호환성·최종 예측은 미검증이다. HSWM의 42/61이나 다른 논문의 F1로 이 모델과의 순위를 정할 수 없다. [실행 준비](prepare_verisci_dev.sh) · [61건 비교 실행기](compare_verisci_dev.py)

## 재현과 입력 결속

HSWM 원장에서는 사례 ID, 원문과 주장 해시, 판정 범주, 인용 유효성과 문장 번호를 내보냈다. 공개 모델의 입력에도 원문·주장과 실제 직렬화된 전제의 해시를 붙여 동일한 입력 243개를 대조했다. 공개 모델 점수와 보류를 계산한 뒤 정답을 조인했다. 새 HSWM 모델 호출이나 학습 쓰기는 없었다.

- HSWM 원장 연구 SHA-256은 `69a8248a0083610e22edad20c95636d714633d03225f989c0b9f85f3be0f564f`이고 판정 내보내기 SHA-256은 `957b9944e71966c6cfc2d34a5fd3430740f816d3caaf0de4603aa3d34f1a9deb`다. [원장 조회 코드](score_paired_accuracy_20261202.mjs)
- 공개 NLI 모델 판본은 `fa2804872c3b4bd748f38c0185cc85775361e735`, FP32 ONNX 가중치 SHA-256은 `59fd8dd78926e15907ab419303179e4196bdedd710e888773e2f0143fe430897`다. 관리 실행 `97896f8d1dac43e5944acc2b0bd0ccef`에서 얻은 원 점수 파일의 SHA-256은 `7bdc46a62fde9f6d5e889dd3cc8faf3d02c38dabd27e0ebbfb46f787829585c1`이다. 모델 판본과 자료 해시를 명시한 형식은 `314abda2cb451bce06b7932abd9319a1790e44dd4272cb58390d679aaf5836ef`이며, 243개 행의 입력 지문과 점수·판정이 모두 같음을 재검증했다. [로컬 모델 실행기](compare_open_nli.py) · [짝지은 채점기](grade_open_comparison.py)

저장소 루트 기준으로 `PAIRED_ROOT`는 기존 243건의 관리형 원장, `MODEL_DIR`는 고정 FP32 모델을 수화한 디렉터리다. `--cited-scores`는 이전의 37건 구절 진단을 추가할 때만 필요하다.

```sh
d=_research/completion_evidence_learning_v1
p=.hswm-local/open-comparison-20261203
mkdir -p "$p"
node "$d/score_paired_accuracy_20261202.mjs" "$PAIRED_ROOT" .hswm-local/judgment-scifact-v1 --operator-decisions > "$p/operator-decisions.json"
node "$d/score_paired_accuracy_20261202.mjs" "$PAIRED_ROOT" .hswm-local/judgment-scifact-v1 --operator-decision-analysis
proxmox-scratch run hswm-open-nli-comparison --timeout 900 --wait-seconds 180 --max-bytes 268435456 --ram-bytes 3221225472 -- python3 "$d/compare_open_nli.py" --hydrated .hswm-local/judgment-scifact-v1 --model-dir "$MODEL_DIR" --out "$p/full-nli-verified.json"
python3 "$d/grade_open_comparison.py" .hswm-local/judgment-scifact-v1 "$p/operator-decisions.json" "$p/full-nli-verified.json" --cited-scores .hswm-local/refutation-transfer-20261203/direction-confirmed.json
```

전용 비교 경로는 다음 명령으로 시작한다. 이 경로의 결과 파일이 실제로 생긴 뒤 채점기에 `--verisci-dev "$p/verisci-dev.json"`를 추가하면 문서의 훈련 중복 유무와 근거 포함 정답률을 함께 볼 수 있다.

```sh
proxmox-scratch run hswm-verisci-dev --timeout 1200 --wait-seconds 300 --max-bytes 8589934592 --ram-bytes 4294967296 -- bash "$d/prepare_verisci_dev.sh"
```

# 첫 원문에서 두 번째 근거 문서로 이동한 결과

정상 제목+첫 문장 지도를 고정하고 **첫 본문의 제목 언급으로 두 번째 문서를 다시 골랐을 때**, 사람이 표시한 필수 근거 문장의 완전 회수가 19/128에서 34/128로 늘었다. 같은 단서의 목적지만 바꾸자 15/128이었다. 문서 두 개·최종 세 문장 상한에서 얻은 결과다. [사전 기준](PROTOCOL.md) · [4개 문항 그래프를 연결하는 결과 원본](../../evidence/hswm_map_bridge_2026-12-10/7ed5f30e1413d10424ecb472962516129d13cde23c3dd2844bc8a9db7b045c36.jsonld)

## 같은 첫 문서에서 무엇이 달라졌나

이전 88문항의 질문과 후보 제목 880개를 먼저 제외했다. 새 128문항 사이에도 질문과 제목 중복이 없다. 공개 HotpotQA 개발 분할의 영화 관련 질문이며, 문서·문장 번호는 각 문항의 고정된 후보 순서와 원문 순서에 결속했다. W 훈련에 이 문항의 주석을 입력한 횟수는 0회다. [데이터와 라이선스](https://hotpotqa.github.io/) · [새 문항 모집 목록](cohort.json)

| 두 번째 선택 기준 | 둘째 문서를 교체한 문항 | 필수 문서 전부 | 필수 문장 전부 | 문장 집합 정확 일치 | 읽기 바이트 합계 |
|---|---:|---:|---:|---:|---:|
| 기존 순위 | 0 | 27 | 19 | 3 | 421,894 |
| 첫 문서의 첫 문장에 있는 제목 언급 | 18 | 35 | 22 | 4 | 421,639 |
| 첫 문서 전체의 제목 언급 | 44 | **58** | **34** | 7 | 422,498 |
| 같은 본문 언급을 다른 목적지에 연결 | 49 | 20 | 15 | 2 | 425,809 |

첫 문서는 네 조건에서 모두 같았고 86/128에서 주석 근거에 속했다. 전체 본문 조건에서 32문항은 질문에 원래 둘째 제목이 있어 기존 선택을 보호했고, 42문항은 유효한 언급이 없었다. 언급이 발견된 54문항 중 44문항의 둘째 문서가 실제로 바뀌었다. 그 44건 중 28건은 선택을 일으킨 언급이 첫 문장 뒤에 있었다.

- 기존 순위 대비 필수 문서 완전 회수는 **31건 회복·회귀 0**, 최종 문장 완전 회수는 **15건 회복·회귀 0**이었다. 최종 문장 단위 양측 정확 부호검정값은 0.0000610이다. 두 문서를 여는 상한은 같았고 합산 입력량 차이는 +604바이트였다.
- 첫 문장의 단서만 쓴 조건과 비교하면 **12건 회복·회귀 0**이었다. 목적지를 회전한 조건과 비교하면 **21건 회복·2건 회귀**였다. 사전 판정은 연결 효과와 추가 본문 깊이 모두 `RETAIN_FOR_REPLICATION`이다.
- 예를 들어 `5ade90aa554299728e26c733`은 첫 문서 7번의 두 번째 문장에 있는 UTF-8 바이트 구간 [61, 74)를 따라 예비 문서 6번에서 실제 문서 2번으로 이동해 완전 회수했다. 문서·문장·바이트 번호는 0부터 센다. `bridge-cues`로 원문과 구간 지문을 조회할 수 있다.

읽기 비용은 지도와 연 원본의 UTF-8 payload 합이며 W 조건은 특징용 제목 지도도 포함한다. 성과는 주석이 지정한 문장 좌표와의 일치다. 자연어 최종 답변과 다른 주제의 일반화는 미측정이다.

## 기존 W의 전이

| 첫 지도 결정 | 추가 본문 단서 사용 시 완전 회수 | 필수 문서 전부 | 읽기 바이트 |
|---|---:|---:|---:|
| 정상 첫 문장 지도 고정 | 34/128 | 58/128 | 422,498 |
| 동결 r0 | 37/128 | 67/128 | 358,111 |
| 학습 r24 | 40/128 | 69/128 | 407,735 |

이전 연구에서 학습한 바로 그 r24를 새 프로세스가 열었다. 128문항 중 92개에서 제목, 36개에서 첫 문장 지도를 선택했다. r24는 r0 대비 **4건 회복·1건 회귀**로 순증 3건, 고정 첫 문장 대비 **13건 회복·7건 회귀**로 순증 6건이었다. 두 대조 모두 순증 4건을 요구한 성자의 사전 기준에서 W 판정은 **`HOLD`**다. 새 모델 호출·정책 갱신은 0회였다. [이전 W와 보상 원본](../map_resolution_v1/RESULTS.md)

고정 첫 문장·전체 본문 조건의 남은 실패 94건은 먼저 출력 상한으로 분류한 13건, 첫 문서 누락 38건, 둘째 문서 누락 25건, 문서를 모두 확보한 뒤 문장 순위에서 놓친 18건이었다. 다음 검증 대상은 첫 문서 선택과 두 문서 안의 문장 선택을 각각 바꿨을 때의 회복·회귀다.

## 재현과 조회

빌드된 HSWM 체크아웃에서 실행한다. 데이터는 앞선 실험과 동일한 Parquet 판본이다. PyArrow는 원자료 준비·대조에, RDFLib와 pySHACL은 공개 그래프 검사에 사용한다. 공개 모드는 이전 영수증의 24개 훈련 피드백으로 능형 회귀 점수를 다시 계산한다. 원 실험의 `frozen` 및 `trained` 저널을 보관한 운영자는 `--public` 대신 `--stores ORIGINAL_STUDY`를 사용해 네이티브 판본을 직접 연다.

```sh
d=_research/map_bridge_v1
hf download hotpotqa/hotpot_qa distractor/validation-00000-of-00001.parquet --type dataset --revision 1908d6afbbead072334abe2965f91bd2709910ab --local-dir .hswm-local/hotpot-source
parquet=.hswm-local/hotpot-source/distractor/validation-00000-of-00001.parquet
data=.hswm-local/bridge-input
run=.hswm-local/bridge-portable
uv run --no-project --with pyarrow==26.0.0 python -B "$d/study.py" "$parquet" "$data"
python3 -B "$d/run.py" "$data/blind" "$run" --public
python3 -B "$d/evaluate.py" "$data" "$run" --pack .hswm-local/bridge-result
packet=evidence/hswm_map_bridge_2026-12-10/7ed5f30e1413d10424ecb472962516129d13cde23c3dd2844bc8a9db7b045c36.jsonld
python3 -B "$d/verify.py" "$packet"
uv run --no-project --with pyarrow==26.0.0 python -B "$d/verify.py" "$packet" --parquet "$parquet"
src/hswm/effect-runtime/bin/hswm-workspace query w-live bridge-results
src/hswm/effect-runtime/bin/hswm-workspace query w-live bridge-effects
src/hswm/effect-runtime/bin/hswm-workspace query w-live bridge-cues
python3 -B "$d/check-workspace.py"
```

네이티브 재개와 공개 수치 재생은 1,536개 조건·문항 조합의 첫 선택, 실제 문서·문장, 점수와 비용을 동일하게 냈다. 원 Parquet에서 별도로 토큰 구간을 열거해 단서 바이트 지문을 504회 대조했고, 한 바이트 이동한 단서는 거부됐다. 공개 RDF는 루트와 내용 주소형 문항 부분 그래프 네 개를 합쳐 59,266개 트리플이다. HSWM 네이티브 질의에서 12조건·14짝 대조·128개의 첫 본문 증거를 대조했고, 각 부분의 원문도 지문으로 다시 열었다.

두 번의 네이티브 재개와 공개 수치 재생에서 같은 조건·문항 1,536개의 출처·문장·판정·바이트가 일치했고, W 점수의 최대 절대 차이는 약 5.6×10⁻¹⁷이었다. `verify.py --compare`에 별도 실행의 전체 재채점 JSON-LD를 주면 같은 검사를 할 수 있다. W 저장소의 `python3 w-effect/read.py bridge-results --hswm "$HSWM"`도 루트에서 네 부분의 바이트를 대조한 뒤 12개 조건을 다시 집계한다. [재현 기록](../../evidence/hswm_map_bridge_2026-12-10/baa6d8cafafd5f4e904e820681542ea34ff60e09f5cdad2b9327b494a3d6730f.json) · [W 연구 홈](https://github.com/gj3447/WHAT_IS_hswm-semantic-weight/tree/f4e38f2f00c6424204e782cd5ebe6d49eef7d796) · [연구 허브 게시](https://github.com/gj3447/the-great-flow/commit/08654e5e37c6c8eaef18df2e4477a26ad12f49f5)

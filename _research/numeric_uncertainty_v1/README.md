# 수치(logprob) 불확실성 대 HSWM 문자열 불확실성 — v1 측정 실패, v2 구별되지 않음, v3(같은 예측) 수치가 우수

2026-12-01. [범주론 원문 정독](../category_theory_world_model_v1/FINDINGS.md)에서 HSWM 의미 relation의 예측과
불확실성이 JSON 문자열이라는 사실이 확인됐다(공백 `G-STRING-UNCERTAINTY`). magnitude·엔트로피(P41)처럼 수치 불확실성을
쓰면 실제 오답을 더 잘 가려내는지 비교하려 했다.

## v1: 사전 등록과 실행

[protocol.v1.json](protocol.v1.json)(SHA-256 `557eb395…`)을 모델 호출 전에 커밋했다(`f21fb18`).
설계는 다음과 같다.

- **표본:** SciFact train 120건(라벨당 40)
- **STRING:** HSWM 런타임과 같은 `{prediction, uncertainty}` 자유 문자열 출력
- **LOGPROB:** 같은 질문을 A/B/C 한 토큰으로 받고 logprob 분포의 엔트로피를 계산
- **판정:** 각 신호가 자기 오답을 가려내는 AUROC 차이의 bootstrap 95% 구간이 0을 넘는지 본다

로컬 vLLM(`qwen3-4b-real`, 0.25.1)에 240회 요청을 보냈다.

**결과: 측정 도구가 실패해 비교는 무효다.** 사전 등록 규칙이 기계적으로 계산한 값은 다음과 같고, 무효로 보존한다.

- 판정: `NUMERIC_BETTER`
- AUROC: LOGPROB 0.984, STRING 0.747
- 차이 구간: [0.155, 0.326]

두 가지 결함이 이 값을 만들었다.

1. **읽기 설계 오류.** vLLM의 `allowed_token_ids`는 샘플링만 A/B/C로 제한한다. `top_logprobs`는 제한 전 분포에서 나온다.
   상위 3개에 "The", "Answer" 같은 토큰이 섞여, 응답이 온 97건 중 A/B/C가 모두 들어 있는 경우는 10건뿐이었다.
   나머지는 INVALID(오답, 엔트로피 1)로 처리돼 LOGPROB 정답률은 4.2%다.
   그런데 INVALID가 곧 오답이자 최대 불확실성이므로 AUROC가 저절로 높아졌다.
2. **서비스 중단.** 195번째 요청 이후 loopback 서비스가 응답 없이 연결을 끊었다. 전송 오류는 45건이다.
   기록 시점에도 연결이 거부된다. 공용 서비스이므로 재시작하지 않았다.

## 무효 비교와 별개인 관측 (사후 탐색)

STRING 쪽 응답은 서비스가 살아 있던 구간에서 98건을 정상 수신했다. 아래는 사전 등록 판정이 아니라 기술 관측이다.

| 관측 | 값 |
| --- | --- |
| 정답률 | 67/98 (68.4%). 가장 많은 오류는 CONTRADICT를 SUPPORT로 판정(16건) |
| `uncertainty` 칸에 불확실성이 아니라 판단 근거 문장을 쓴 응답 | 42/98 (43%) |
| `uncertainty`가 정확히 "low"인 응답 | 39건, 그중 정답 30건(76.9%) |
| 숫자로 불확실성·확신을 적은 응답 | 9건 |

HSWM 런타임의 `uncertainty` 문자열은 형식이 정해져 있지 않다. 이 모델과 과제에서는 거의 절반이 불확실성 정보를 담지 않았고,
"low"라는 말과 실제 오답률도 맞지 않았다. 이는 `G-STRING-UNCERTAINTY`의 직접 관측이다.
다만 수치 불확실성이 더 낫다는 근거는 아직 없다.

## v2: 고친 측정

[protocol.v2.json](protocol.v2.json)(SHA-256 `101060da…`)이 v1을 대체한다. v1 결과를 보기 전에 정한 비교 질문·표본·
판정 규칙은 그대로 두고 측정만 고쳤다.

- `top_logprobs`를 20으로 늘린다. A/B/C가 모두 있을 때만 유효로 보고, 세 값으로 다시 정규화한다.
- 전송 실패는 오답이 아니라 두 방식 모두에서 해당 사례 제외로 처리하고, 제외 수를 보고한다.
- 두 방식 모두 완료된 사례가 100개 미만이거나 A/B/C가 모두 있는 LOGPROB 응답이 100개 미만이면
  `INSTRUMENT_NOT_QUALIFIED`로 판정하지 않는다.

```sh
python3 _research/numeric_uncertainty_v1/probe.py run .hswm-local/numeric-uncertainty-v2-<date> --protocol=protocol.v2.json
python3 _research/numeric_uncertainty_v1/probe.py analyze .hswm-local/numeric-uncertainty-v2-<date> --protocol=protocol.v2.json
```

v1 원본 응답(`.hswm-local/numeric-uncertainty-20261201/`)은 지우지 않는다. 같은 명령에서 `--protocol` 없이 `analyze`하면
위 무효 값이 그대로 재현된다.

## v2 결과 (2026-12-01, 240/240 응답)

모델 서비스 중단의 원인은 DGX `vllm-receiver` 컨테이너가 09:41 UTC에 재시작된 것이었다. 재시작 정책은 `unless-stopped`이다.
복구 확인 시점에 서비스는 이미 정상이었고 아무것도 재시작하지 않았다. 같은 모델(`qwen3-4b-real`, vLLM 0.25.1)로 v2를 실행했다.

| 항목 | STRING (HSWM 현행) | LOGPROB (수치) |
| --- | --- | --- |
| 정답률 | 73/120 (60.8%) | 60/120 (50.0%) |
| 오답 검출 AUROC [95% 구간] | 0.587 [0.492, 0.683] | 0.698 [0.601, 0.789] |
| 무효 | JSON 무효 1 | A/B/C 누락 10 |

- **판정: `NOT_DISTINGUISHED`.** 품질 조건(완료 120/120, A/B/C 모두 든 LOGPROB 110/120)을 통과했다.
  AUROC 차이(LOGPROB − STRING)의 95% 구간이 [−0.003, 0.224]로 0을 포함한다.
- **문자열 불확실성은 우연 수준을 벗어나지 못했다.** STRING AUROC 구간이 0.5를 포함한다. 120건 중 56건(47%)이
  `uncertainty` 칸에 불확실성 대신 근거 문장을 썼고, 숫자를 쓴 것은 14건이었다. 서로 다른 문구는 81종이었다.
- **수치 불확실성은 오답을 어느 정도 가려내지만 과신한다.** 구간이 0.5를 넘는다. 다만 Brier 0.426, 10구간 ECE 0.426이다.
  가장 많은 오류는 CONTRADICT를 SUPPORT로 본 경우(21건)와 NOT_ENOUGH_INFO를 SUPPORT로 본 경우(16건)다.
- **두 방식의 질문 형식이 달라 정답률도 다르다.** 한 글자 선택(LOGPROB)이 JSON 출력(STRING)보다 정답률이 낮았다.
  그래서 이 비교는 같은 예측에 붙은 두 불확실성 신호의 비교가 아니라, 두 출력 방식 각각의 자기 오답 검출력 비교다.

HSWM에 대한 함의는 다음과 같다. 현재 `uncertainty` 문자열은 이 모델·과제에서 오답 위험 신호로 쓸 수 없다. logprob 엔트로피가 더 나을
가능성은 보였지만 사전 기준으로 입증되지 않았다. 다음 비교는 같은 예측 하나에 대해 두 신호를 함께 얻는 설계여야 한다.
예를 들어 JSON의 `prediction` 토큰 위치의 logprob을 읽는다. 이 설계는 아래 v3에서 실행했다. 원본 응답은 `.hswm-local/numeric-uncertainty-v2-20261201/`에 있다.

## v3: 같은 예측에서 두 신호 비교 (2026-12-01, 120/120 응답)

v2는 두 요청(JSON+문자열, 한 글자 선택)을 비교했다. 그래서 두 신호가 서로 다른 예측과 오답 집합을 평가했다.
[protocol.v3.json](protocol.v3.json)(SHA-256 `70157d35…`, 실행 전 커밋 `a167987`)은 이 혼입을 없앤다.

- 단위마다 한 번만 요청한다. 요청은 v2 STRING 요청과 같고, `logprobs`와 `top_logprobs 20`만 추가한다.
- STRING 신호는 응답의 `uncertainty` 문자열을 v2 규칙 그대로 점수화한 값이다.
- NUMERIC 신호는 같은 응답의 JSON `prediction` 값이 시작되는 토큰에서 읽는다. 세 라벨의 첫 토큰은 `S`·`CON`·`NOT`으로 서로 다르다.
  그 위치의 상위 토큰 확률을 라벨별로 모아 다시 정규화하고, 그 엔트로피를 쓴다.

```sh
python3 _research/numeric_uncertainty_v1/probe_v3.py run .hswm-local/numeric-uncertainty-v3-<date>
python3 _research/numeric_uncertainty_v1/probe_v3.py analyze .hswm-local/numeric-uncertainty-v3-<date> .hswm-local/numeric-uncertainty-v2-<date>
```

**실행 후 분석 수정 1건.** vLLM은 logprob 토큰 목록에 종료 토큰 `<|im_end|>`을 넣지만 응답 본문에는 넣지 않는다.
그래서 "본문 = 토큰 연결"이라는 사전 조건이 120건 모두에서 깨졌고, 유효 단위가 0이었다. 끝의 `<|im_end|>` 토큰 하나만
빼고 비교하도록 고쳤다. 다른 판정 규칙은 바꾸지 않았다. 이 수정 전에는 결과를 볼 수 없었다. 수정은 `probe_v3.py`에 주석으로 남겼다.

| 항목 | STRING (같은 응답의 문자열) | NUMERIC (같은 응답의 토큰 확률) |
| --- | --- | --- |
| 오답 검출 AUROC [95% 구간] | 0.579 [0.482, 0.670] | **0.710 [0.616, 0.803]** |

- **판정: `NUMERIC_BETTER`.** 유효 119/120이었고 JSON 무효는 1건이다. 오답은 46건, 정답은 73건이었다.
  차이(NUMERIC − STRING)의 95% 구간이 [0.022, 0.237]로 0을 넘는다.
- **측정 도구 점검:** 응답 본문은 120/120이 v2 STRING 응답과 바이트 단위로 같았다. temperature 0 재현이고, `logprobs` 추가가 출력을
  바꾸지 않았다.
  - 첫 토큰 확률의 argmax는 실제 생성 라벨과 119/119 일치했다.
  - 세 라벨에 모인 확률 질량은 최소 0.9997이었다.
- **과신은 여전하다.** Brier 0.366, ECE 0.365다. 오답 검출용 순위 신호로는 쓸 수 있지만, 확률 값 자체를 정답 확률로 읽으면 안 된다.
- 문자열 쪽은 v2와 같은 응답이므로 같은 문제가 그대로 있다. 119건 중 56건이 규칙에 대응하지 않는 근거 문장이다.

**HSWM 함의.** 같은 예측, 같은 응답, 같은 비용에서 토큰 확률이 문자열보다 오답을 더 잘 가려냈다. 그러므로 예측 원자의
`uncertainty`는 모델이 쓴 문장 대신, 응답의 라벨 토큰 logprob에서 계산한 수치 분포를 기록하는 쪽이 낫다. 문자열은 근거 설명으로
따로 남긴다. 단일 4B 모델, 단일 과제, 공개 문항에 대한 진단이며 효능 근거가 아니다. 원본 응답은
`.hswm-local/numeric-uncertainty-v3-20261201/`에 있다.

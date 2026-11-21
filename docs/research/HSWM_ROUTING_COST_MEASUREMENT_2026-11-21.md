# 판단 경로 비용 측정 그래프

`routing-cost-measurement`은 한 실행의 토큰, 시간, 정답, 전력, 청구 금액 관측을
같은 판본·조건·출처에 결속해 조회하는 read-only RDF v2 projection이다. 값이 없는
전력·청구 지표는 0으로 저장하지 않고 `NOT_MEASURED` 또는 `BLOCKED` 상태와 이유를
함께 보존한다.

```sh
ws=src/hswm/effect-runtime/bin/hswm-workspace
$ws query routing-cost-measurement run
$ws query routing-cost-measurement metrics
$ws query routing-cost-measurement savings
$ws query routing-cost-measurement availability
$ws validate routing-cost-measurement
```

`metrics`는 값과 arm/panel, `availability`는 값 없이 남은 측정 항목, `run`은 sampling과
원본 receipt를 보인다. 이전 30문항·3시드 raw-wire 재감사와 현재 24+6 live run은 source
scope가 달라 별도 source node로 읽는다. 이 그래프의 구조 검사 통과는 W 갱신, 비용 절감,
청구 금액 또는 에너지 효능의 증거가 아니다.


## 계측 구간을 읽는 법

`primary`는 규칙 발동 여부로 고르지 않은 24문항, `trigger`는 direct 조건을 만족하는 6문항이다. 질의 결과에서는 `metric`, `panel`, `arm`, `scope`를 함께 읽는다. 토큰은 공급자 원래 응답의 입력·출력 사용량이며, 장비 계량기·추론 HTTP 시간·클라이언트 작업 시간과 단위가 다르다.

- **장치 에너지**는 DGX에서 읽은 누적 mJ 계수의 차이다. 요청 경계에 정확히 일치하지 않는 표본 사이에서는 시계를 보정하고 구간 경계의 추정값과 인접 계수 범위를 함께 쓴다. 보드 전체 전력(W)을 1초 간격으로 읽어 적분한 값은 별도 교차 점검이다.
- **청구액**에는 해당 소비에 적용된 실제 원장·단가·귀속 정보가 필요하다. 측정한 보드 에너지와 전용 전력·시설 전체 kWh·사업자 청구 원화는 각각 다른 열이다.
- **원래 실행의 실패도 보존한다.** 원시 모델 응답의 생성과 그 응답의 native 평가 행 완성은 별도 사건이다. 이미 전달된 응답을 오프라인에서 다시 평가할 때 새 모델 호출로 세지 않는다. 클라이언트 전송 구간은 tokenizer 요청 시작부터 최종 응답 완료까지이고, native 실행 시작·종료와 동일한 구간으로 집계하지 않는다.

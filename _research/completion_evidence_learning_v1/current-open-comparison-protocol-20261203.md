# 최근 공개 모델과 HSWM의 비교 기준

2026년 12월 3일. 기존 HSWM·VeriSci 성적과 외부 논문에 발표된 전체 집계는 알려져 있다. 아래 사례별 조인 및 새 모델의 출력을 집계하기 전에 이번 기준을 고정한다.

- 1차 표본은 기존 243쌍 중 공개 SciFact dev에 속한 고정 61쌍이다. HSWM 독립 분석 reasoned의 실제 원장 범주를 사용한다. 오류·미응답은 분모에 남긴다. 지지/반박/근거 부족의 정확도, 범주별 정답, macro-F1(세 범주 고정), 양쪽 또는 한쪽만 맞힌 수를 보고한다.
- 저자 예측 재채점은 2026년 11월 *An Experimental Study of Hybrid Retrieval, NLI and Open-source LLMs for Scientific Claim Verification* v2의 저자 저장소 `plan28-06/Scientific_Claim_Verification_Pipeline@3a40641e15cb182c686e7fec2238348dc756744e`를 기준으로 한다. Qwen3 8B·Llama 3.1 8B·Mistral 7B의 단독 판정을 대상으로 한다. ID 또는 저자가 만든 입력을 원 SciFact 주장·초록의 텍스트와 대조해 연결하고, 사용한 문장을 원 초록에 되돌려 확인한다. 중복·모호·연결 실패를 별도 집계한다. 저자의 근거는 hybrid 검색 상위 다섯 문장이고 HSWM은 초록 전체를 받았으므로, 같은 문항에서 **서로 다른 end-to-end 방식**을 비교한 결과로 보고한다. 정답이 다른 쌍은 같은 과제의 성적으로 합치지 않는다. 공식 dev 61 이후에 전체 243도 보조 집계할 수 있다.
- 로컬 직접 비교는 2026년 공개된 Google Gemma 4 E4B instruction-tuned, 저자 QAT Q4_0 GGUF를 사용한다. 모델은 `google/gemma-4-E4B-it-qat-q4_0-gguf@4b4a2c1d584be7264f87aac328a1bc739ce81b6c`의 텍스트 가중치 SHA-256 `676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee`로 고정한다. 61쌍 전부에 제목·전체 초록·원 주장을 주고 정답·주석 인용·HSWM 출력·중간 분석은 제공하지 않는다. 동일한 고정 지시문으로 S/R/U 중 한 값을 반환하도록 greedy(temperature 0)로 채점한다. 문맥 상한 4096토큰, 출력은 제한된 세 라벨 단답, 불완전/오류는 보류한다. 양자화·모델 크기·연산량 차이를 명시하고 근거 번호 회수 비교는 하지 않는다. 대표성 있는 일반 순위 또는 HSWM 그래프의 인과 기여를 주장하지 않는다.
- 최신성은 모델 가중치 공개일과 비교 논문 개정일을 따로 기록한다. 최신 상위 공개 가중치의 다른 벤치마크 성적은 이번 SciFact 결과와 직접 비교하지 않는다.

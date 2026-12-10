# HotpotQA 자료 출처

이 디렉터리의 실험 영수증과 [모집 목록](../../_research/map_resolution_v1/cohort.json)에 포함된 HotpotQA 파생 데이터는 Zhilin Yang, Peng Qi, Saizheng Zhang, Yoshua Bengio, William W. Cohen, Ruslan Salakhutdinov, Christopher D. Manning의 **HotpotQA: A Dataset for Diverse, Explainable Multi-hop Question Answering** (EMNLP 2018)에서 왔다. 원 데이터와 여기 수록한 파생 문항 ID·주석 좌표에 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)을 적용한다. [연구팀의 배포 페이지](https://hotpotqa.github.io/) · [논문](https://aclanthology.org/D18-1259/) · [사용한 데이터 판본](https://huggingface.co/datasets/hotpotqa/hotpot_qa/tree/1908d6afbbead072334abe2965f91bd2709910ab/distractor)

distractor 개발 분할에서 사전 규칙으로 88개를 골랐다. 후보 문서의 순서를 지문으로 정하고 원 주석의 제목을 해당 문항 내 문서 번호로 바꿨다. 원 문장 번호를 보존했다. 원문과 질문은 해시로 식별하고, 실험에서 관측한 회수·비용·W 판본을 별도 필드에 추가했다.

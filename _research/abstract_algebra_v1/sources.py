#!/usr/bin/env python3
"""Generate sources.v1.json: abstract-algebra papers and pinned open source for HSWM.

Every arXiv entry below was checked against its arXiv abstract page on 2026-12-03
(title, first authors, latest version, not withdrawn). Every repository was pinned to the
HEAD commit observed through the GitHub API on the same day, and the selected file was
found in that commit's tree. Claims are AI summaries of the abstract scope, not reproductions.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent

AXES = {
    'A1': ('불 대수와 규칙 정규형', '저장된 규칙 문장을 불 대수의 원소로 정규화하면 같은 의미의 후보를 모델 호출 없이 걸러낼 수 있는가?'),
    'A2': ('부분 교환과 trace·patch 대수', 'append-only 저널의 갱신을 부분 교환 모노이드로 보면 어떤 순서 변경과 병렬화가 허용되는가?'),
    'A3': ('반격자와 CRDT 병합', '갈라진 두 저널을 교환·결합·멱등인 병합으로 합칠 수 있는가? 같은 원자를 두 쪽이 고치면 무엇이 필요한가?'),
    'A4': ('provenance semiring', '예측 하나가 어떤 원자들의 곱과 합으로 지지되는지를 다항식으로 기록하고 다른 semiring으로 다시 평가할 수 있는가?'),
    'A5': ('semiring 불확실성과 가중 고정점', '원자별 수치 불확실성을 semiring 연산으로 결합하고 다중 홉 규칙의 고정점이 수렴하는지 판정할 수 있는가?'),
    'A6': ('방정식 추론: KAT·e-graph', '연산자나 규칙 조합의 동치를 방정식으로 판정하고, LLM 제안을 e-graph로 검증할 수 있는가?'),
    'A7': ('대칭·군 표현과 학습된 대수', '원자 이름 바꾸기 같은 대칭에 대한 불변성을 설계에 넣을 수 있는가? 신경망은 대수 연산을 어떻게 내부 표현하는가?'),
    'A8': ('벡터 기호 대수(VSA)', 'binding·bundling의 대수 법칙으로 역할 있는 n항 관계를 벡터로 표현하면 무엇이 보존되고 무엇이 잡음이 되는가?'),
    'A9': ('형식화 기반', 'HSWM의 대수적 주장을 Lean에서 어떤 기존 계층 위에 증명할 수 있는가?'),
}

# id, arXiv id, version, title, authors, year, axis, evidence kind, claim, condition, limitation
PAPERS = [
    ('P1', '2006.13155', 1, 'Logical Neural Networks', 'Ryan Riegel et al.', 2020, 'A1', 'METHOD',
     '논리식의 각 연결자를 실수값 뉴런으로 두고 상한·하한 진리값을 전파해, 학습 가능한 가중 논리와 고전 논리 추론을 한 구조에서 다룬다.',
     'HSWM 규칙 문장이 연결자 구조로 파싱될 때 적용한다.', '자연어 규칙 문장의 파싱은 다루지 않는다.'),
    ('P2', '1711.04574', 2, 'Learning Explanatory Rules from Noisy Data', 'Richard Evans, Edward Grefenstette', 2017, 'A1', 'METHOD',
     '귀납 논리 프로그래밍을 미분 가능한 규칙 선택으로 바꾸어 잡음 있는 예에서 규칙을 학습한다(∂ILP).',
     '후보 규칙 템플릿이 유한하게 주어질 때 적용한다.', '템플릿 공간이 커지면 메모리가 급증한다. LLM 규칙 제안과의 비교는 없다.'),
    ('P3', '2012.13635', 4, 'Logic Tensor Networks', 'Samy Badreddine et al.', 2020, 'A1', 'METHOD',
     '1차 논리를 실수값 fuzzy 의미론으로 미분 가능하게 만들고, 연결자와 한정사의 선택이 학습에 주는 영향을 분석한다.',
     '규칙을 연결자·한정사 구조로 쓸 수 있을 때 적용한다.', 'fuzzy 연결자는 불 대수 법칙(예: 멱등, 배중률)을 모두 지키지 않는다.'),
    ('P4', '1311.3903', 1, 'A Categorical Theory of Patches', 'Samuel Mimram, Cinzia Di Giusto', 2013, 'A2', 'THEORY',
     '버전 관리의 patch를 범주의 사상으로 보고, 충돌하는 병합도 항상 정의되도록 파일 개념을 확장하는 자유 완비화를 구성한다.',
     'HSWM 저널 갱신을 patch로 볼 때, 병합이 정의되지 않는 경우의 처리 방식 후보로 쓴다.', '줄 단위 파일 모델이며 의미 가중치는 다루지 않는다.'),
    ('P5', '1608.03960', 3, 'A Conflict-Free Replicated JSON Datatype', 'Martin Kleppmann, Alastair R. Beresford', 2016, 'A3', 'METHOD',
     '중첩 JSON 문서에 대해 중앙 조정 없이 동시 수정이 수렴하는 CRDT 알고리즘과 연산 의미론을 제시한다.',
     'HSWM 원자 payload가 JSON일 때 동시 편집 병합의 기준으로 쓴다.', '수렴만 보장하고 의도 보존이나 의미적 충돌 해소는 보장하지 않는다.'),
    ('P6', '1603.01529', 1, 'Delta State Replicated Data Types', 'Paulo Sérgio Almeida, Ali Shoker, Carlos Baquero', 2016, 'A3', 'THEORY',
     '상태 기반 CRDT의 결합 반격자 병합을 유지하면서 전체 상태 대신 변경분(delta)만 전송하는 방법을 정의한다.',
     '원자별 revision 벡터가 반격자를 이루는지 확인할 때 적용한다.', '반격자 구조가 없는 갱신에는 적용되지 않는다.'),
    ('P7', '1707.01747', 3, 'Verifying Strong Eventual Consistency in Distributed Systems', 'Victor B. F. Gomes et al.', 2017, 'A3', 'THEOREM',
     'Isabelle/HOL로 여러 CRDT의 강한 최종 일관성을 기계 증명하고, 연산의 교환성을 증명 의무로 분리한다.',
     'HSWM의 Lean `swap` 정리를 병합 수렴 정리로 넓힐 때 증명 구조의 참고로 쓴다.', '네트워크 모델 가정 아래의 증명이며 HSWM 저널에 그대로 적용되지 않는다.'),
    ('P8', '1710.04469', 1, 'Pure Operation-Based Replicated Data Types', 'Carlos Baquero, Paulo Sérgio Almeida, Ali Shoker', 2017, 'A3', 'METHOD',
     '인과 순서로 전달된 연산 로그(부분 순서 집합) 위에서 상태를 계산하고, 중복 연산을 의미적으로 정리하는 연산 기반 CRDT를 제시한다.',
     'append-only 저널을 연산 로그로 보고 상태를 재계산할 때 적용한다.', '로그 정리(compaction)는 데이터형별 규칙이 필요하다.'),
    ('P9', '2602.19231', 1, 'Semantic Conflict Model for Collaborative Data Structures', 'Georgii Semenov, Vitaly Aksenov', 2026, 'A3', 'METHOD',
     '복제된 저널 위에서 중앙 조정 없이 3-way 병합으로 의미적 충돌을 해소하는, 반격자 기반 CRDT의 대안 모델을 제안한다.',
     '같은 원자를 두 갈래가 고친 경우의 처리 방식 후보로 쓴다.', '2026년 v1 사전 인쇄본이며 재현 검토 전이다.'),
    ('P10', '1101.1110', 1, 'Provenance for Aggregate Queries', 'Yael Amsterdamer, Daniel Deutch, Val Tannen', 2011, 'A4', 'THEORY',
     'semiring provenance를 합계·개수 같은 집계 질의로 확장하기 위해 semimodule과 텐서곱 구성을 쓴다.',
     '예측이 여러 원자의 개수나 합을 쓸 때 provenance를 기록하는 방법으로 쓴다.', '관계 대수 질의에 한정된다.'),
    ('P11', '2412.07986', 1, 'Provenance Analysis and Semiring Semantics for First-Order Logic', 'Erich Grädel, Val Tannen', 2024, 'A4', 'THEORY',
     '부정을 포함한 1차 논리 전체에 대해 semiring 의미론과 provenance 분석을 정의한다.',
     '규칙에 NOT이 있는 HSWM 관계(예: `NOT locked`)의 provenance를 다룰 때 적용한다.', '이론 정리이며 구현은 없다.'),
    ('P12', '2304.04812', 1, 'Scallop: A Language for Neurosymbolic Programming', 'Ziyang Li, Jiani Huang, Mayur Naik', 2023, 'A4', 'ARCHITECTURE',
     'Datalog 계열 규칙 언어에 provenance semiring을 끼워 넣어, 신경망 출력 위의 논리 추론을 미분 가능하게 만든다.',
     'HSWM 규칙 실행을 결정적 실행기와 확률적 실행기로 바꿔 끼울 때 설계 참고로 쓴다.', 'LLM 자연어 규칙은 다루지 않는다.'),
    ('P13', '2410.03348', 6, 'Dolphin: A Programmable Framework for Scalable Neurosymbolic Learning', 'Aaditya Naik et al.', 2024, 'A4', 'ARCHITECTURE',
     '벡터화된 provenance semiring을 GPU에서 계산해 신경기호 학습의 확장성을 높이는 Python 프레임워크다.',
     'semiring 선택(확률, top-k 등)을 플러그인으로 바꾸는 구조의 참고로 쓴다.', '학습 과제 벤치마크이며 지속 세계 모델은 다루지 않는다.'),
    ('P14', '1211.4475', 1, 'Algebraic Model Counting', 'Angelika Kimmig, Guy Van den Broeck, Luc De Raedt', 2012, 'A5', 'THEORY',
     '가중 모델 계수를 commutative semiring 위의 문제로 일반화하고, 지식 컴파일로 효율적으로 풀리는 조건(중립성 등)을 정리한다.',
     '규칙 결과의 불확실성을 확률·tropical 등 semiring으로 바꿔 계산할 때 적용한다.', '명제 논리 수준이며 규칙 학습은 다루지 않는다.'),
    ('P15', '1609.06954', 2, 'Semiring Programming: A Declarative Framework for Generalized Sum Product Problems', 'Vaishak Belle, Luc De Raedt', 2016, 'A5', 'THEORY',
     '합-곱 문제 전반을 semiring 위의 선언적 프로그래밍으로 통일한다.',
     '여러 불확실성 결합 규칙을 같은 인터페이스로 비교할 때 쓴다.', '틀 제안이며 실측 비교는 제한적이다.'),
    ('P16', '2105.14435', 5, 'Convergence of Datalog over (Pre-) Semirings', 'Mahmoud Abo Khamis et al.', 2021, 'A5', 'THEOREM',
     '부분 순서 pre-semiring(POPS) 위 Datalog의 최소 고정점 의미론을 정의하고, 모든 프로그램이 수렴하는 구조를 특성화한다.',
     'HSWM 다중 홉 관계 실행이 재귀일 때 수렴 조건을 판정하는 근거로 쓴다.', '규칙이 고정된 경우의 정리이며, 규칙이 학습으로 바뀌는 경우는 다루지 않는다.'),
    ('P17', '1805.10872', 2, 'DeepProbLog: Neural Probabilistic Logic Programming', 'Robin Manhaeve et al.', 2018, 'A5', 'METHOD',
     '신경 술어를 확률 논리 프로그램에 넣고, 지식 컴파일과 semiring 평가로 끝에서 끝까지 학습한다.',
     '규칙은 기호로 두고 원소 판정만 신경망이 하는 분해의 선행 사례로 쓴다.', '추론 비용이 커서 큰 상태에는 적용이 어렵다.'),
    ('P18', '1805.07091', 1, 'Tropical Geometry of Deep Neural Networks', 'Liwen Zhang, Gregory Naitzat, Lek-Heng Lim', 2018, 'A5', 'THEORY',
     'ReLU 신경망이 tropical 유리 함수와 같음을 보이고, 결정 경계를 tropical 기하로 분석한다.',
     'max-plus(tropical) semiring을 불확실성이나 최선 경로 결합으로 쓸 때 배경으로 쓴다.', 'LLM 규모의 분석은 아니다.'),
    ('P19', '1907.05920', 4, 'Guarded Kleene Algebra with Tests: Verification of Uninterpreted Programs in Nearly Linear Time', 'Steffen Smolka et al.', 2019, 'A6', 'THEOREM',
     'KAT의 조건·반복 부분(GKAT)은 거의 선형 시간에 동치가 판정되고, 그 방정식 체계가 공리화됨을 보인다.',
     '연산자 조합을 if/while 구조로 쓸 수 있을 때 동치 판정에 쓴다.', '해석되지 않은 원자 동작을 가정하므로 LLM 동작의 의미 동치는 관측으로만 근사된다.'),
    ('P20', '2004.03082', 3, 'egg: Fast and Extensible Equality Saturation', 'Max Willsey et al.', 2020, 'A6', 'ARCHITECTURE',
     '재구축(rebuilding)과 e-class 분석으로 e-graph 동치 포화를 빠르고 확장 가능하게 만든 라이브러리다.',
     '규칙 문장의 동치류를 다시쓰기 규칙으로 관리할 때 쓴다.', '다시쓰기 규칙이 건전하다는 가정이 필요하다.'),
    ('P21', '2304.04332', 4, 'Better Together: Unifying Datalog and Equality Saturation', 'Yihong Zhang et al.', 2023, 'A6', 'ARCHITECTURE',
     'Datalog의 고정점 계산과 e-graph의 동치 포화를 한 언어(egglog)로 합친다.',
     '규칙 실행(Datalog)과 규칙 동치 관리(e-graph)를 한 엔진에서 다룰 때 참고한다.', '확률·불확실성은 다루지 않는다.'),
    ('P22', '2511.00403', 1, 'Equality Saturation Guided by Large Language Models', 'Wentao Peng, Ruyi Ji, Yingfei Xiong', 2025, 'A6', 'METHOD',
     'LLM과 다시쓰기 시스템 사이에 e-graph를 두어 LLM 제안을 정확성이 보장된 다시쓰기로 검증하고 추출한다(LGuess).',
     '"LLM은 제안, 대수 엔진은 검증"이라는 HSWM 분해의 직접 선행 사례다.', '다항식 인수분해 과제의 시제품 평가다.'),
    ('P23', '2104.13478', 2, 'Geometric Deep Learning: Grids, Groups, Graphs, Geodesics, and Gauges', 'Michael M. Bronstein et al.', 2021, 'A7', 'THEORY_BOOK',
     '대칭군과 그 작용에 대한 불변성·동변성으로 CNN, GNN, Transformer 등 신경망 구조를 통일해 서술한다.',
     '원자 UID 바꾸기나 역할 순열에 대한 불변성 요구를 정식화할 때 쓴다.', '대칭이 알려진 영역에 대한 틀이다.'),
    ('P24', '1602.07576', 3, 'Group Equivariant Convolutional Networks', 'Taco S. Cohen, Max Welling', 2016, 'A7', 'METHOD',
     '평행이동 외의 군(회전·반사)에 동변인 합성곱을 정의해 가중치 공유를 늘린다.',
     '대칭을 구조에 넣는 방식의 고전 사례로 쓴다.', '이미지 격자 대상이다.'),
    ('P25', '1812.09902', 2, 'Invariant and Equivariant Graph Networks', 'Haggai Maron et al.', 2018, 'A7', 'THEOREM',
     '노드 순열에 불변·동변인 선형층의 공간을 완전히 특성화한다(차원은 벨 수).',
     'HSWM 원자 순서나 UID에 의존하지 않는 연산자를 설계할 때 기준으로 쓴다.', '하이퍼그래프 텐서 차수가 크면 비용이 커진다.'),
    ('P26', '2201.02177', 1, 'Grokking: Generalization Beyond Overfitting on Small Algorithmic Datasets', 'Alethea Power et al.', 2022, 'A7', 'EMPIRICAL',
     '작은 군 연산표(모듈러 연산 등)를 학습한 신경망이 과적합 뒤 오랜 시간이 지나 갑자기 일반화하는 현상을 보고한다.',
     '모델이 대수 연산을 내부화하는 조건에 대한 배경으로 쓴다.', '작은 합성 과제에서 관측한 결과다.'),
    ('P27', '2301.05217', 3, 'Progress measures for grokking via mechanistic interpretability', 'Neel Nanda et al.', 2023, 'A7', 'EMPIRICAL',
     '모듈러 덧셈을 학습한 transformer가 이산 푸리에 변환과 삼각 항등식으로 계산함을 역설계한다.',
     '모델이 실제로 대수 법칙을 쓰는지 검사하는 방법론으로 쓴다.', '1층 소형 모델이다.'),
    ('P28', '2302.03025', 2, 'A Toy Model of Universality: Reverse Engineering How Networks Learn Group Operations', 'Bilal Chughtai, Lawrence Chan, Neel Nanda', 2023, 'A7', 'EMPIRICAL',
     '유한군 합성을 학습한 신경망이 군의 표현론(기약 표현)을 써서 계산함을 보인다.',
     '대수 구조와 학습된 표현의 대응을 검사하는 사례로 쓴다.', '소형 모델과 유한군에 한정된다.'),
    ('P29', '2111.06077', 2, 'A Survey on Hyperdimensional Computing aka Vector Symbolic Architectures, Part I: Models and Data Transformations', 'Denis Kleyko et al.', 2021, 'A8', 'THEORY',
     'HDC/VSA 모델 계열의 binding·bundling·permutation 연산과 그 대수적 성질, 구조 데이터 변환을 정리한다.',
     '역할 있는 n항 링크를 binding으로 부호화하는 설계 후보로 쓴다.', '용량 한계 때문에 bundling 원소가 많아지면 복원 오류가 생긴다.'),
    ('P30', '2112.15424', 3, 'A Survey on Hyperdimensional Computing aka Vector Symbolic Architectures, Part II: Applications, Cognitive Models, and Challenges', 'Denis Kleyko et al.', 2021, 'A8', 'THEORY',
     'HDC/VSA의 응용, 인지 모델, 아키텍처와 남은 과제를 정리한다.', '인지 구조 사례를 HSWM과 비교할 때 쓴다.', '조사 논문이다.'),
    ('P31', '2001.11797', 4, 'A comparison of Vector Symbolic Architectures', 'Kenny Schlegel, Peer Neubert, Peter Protzel', 2020, 'A8', 'EMPIRICAL',
     '여덟 가지 VSA 구현의 벡터 공간과 binding/unbinding 방식을 비교하고 bundle 용량과 unbinding 품질을 실측한다.',
     'binding 방식 선택의 실측 근거로 쓴다.', '합성 벡터 실험이다.'),
    ('P32', '2205.09208', 3, 'Torchhd: An Open Source Python Library to Support Research on Hyperdimensional Computing and Vector Symbolic Architectures', 'Mike Heddes et al.', 2022, 'A8', 'ARCHITECTURE',
     'PyTorch 위의 HDC/VSA 연산 라이브러리다.', 'VSA 대안을 시제품으로 만들 때 쓴다.', '라이브러리 논문이다.'),
    ('P33', '1910.09336', 2, 'The Lean mathematical library', 'The mathlib Community', 2019, 'A9', 'ARCHITECTURE',
     '타입 클래스로 쌓은 대수 구조 계층(모노이드, 환, 격자 등)을 포함한 Lean 수학 라이브러리의 설계를 설명한다.',
     'HSWM Lean 증명을 core 전용에서 Mathlib 대수 계층으로 옮길지 판단할 때 쓴다.', 'Lean 3 시기 문서이며 현재는 mathlib4다. HSWM formal은 현재 Mathlib을 쓰지 않는다.'),
]

# id, repository, commit, license, selected file, axis, purpose
CODE = [
    ('K1', 'egraphs-good/egg', '73975c9819efb4af2f3c6c1b44fa53f8c5742574', 'MIT', 'src/egraph.rs', 'A6', 'e-graph 자료구조와 재구축'),
    ('K2', 'egraphs-good/egglog', 'd89bc58adc9b9a87a8f571c5b9ad75d686d226e6', 'MIT', 'src/lib.rs', 'A6', 'Datalog와 동치 포화를 합친 엔진'),
    ('K3', 'scallop-lang/scallop', '668bfb6d45ce302fd4ffa7f29916baf3c7ce36ef', 'MIT', 'core/src/runtime/provenance/provenance.rs', 'A4', 'provenance semiring 인터페이스'),
    ('K4', 'PierreSenellart/provsql', 'a85e448df9a72d5b45805c40e28e685c64599313', 'MIT', 'src/provenance_evaluate_compiled.cpp', 'A4', 'PostgreSQL provenance 회로의 semiring 평가'),
    ('K5', 'automerge/automerge', 'e68b5e631bc1c317d9f0384ce622c0fbb67004e2', 'MIT', 'rust/automerge/src/lib.rs', 'A3', 'JSON CRDT 구현'),
    ('K6', 'ML-KULeuven/problog', 'a294fa24c3cfb4bae3a2acea3a128386113889f4', 'Apache-2.0', 'problog/evaluator.py', 'A5', '확률 논리의 semiring 평가기'),
    ('K7', 'hyperdimensional-computing/torchhd', '9d73e1bd1f169d718340dfd40aa1aa976faa3851', 'MIT', 'torchhd/functional.py', 'A8', 'binding·bundling 연산'),
    ('K8', 'sympy/sympy', '62a9bf72e1f5fcd338e804809d83721a180aaad3', 'NOASSERTION (GitHub metadata; retain LICENSE)', 'sympy/logic/boolalg.py', 'A1', '불 식의 정규형(DNF/CNF)과 단순화'),
    ('K9', 'tulip-control/dd', 'cf79d143a94a7e01fce56afad8aec4e5a7e2ee91', 'NOASSERTION (GitHub metadata; retain LICENSE)', 'dd/bdd.py', 'A1', '순서 BDD로 불 함수의 정규형 표현'),
    ('K10', 'Dolphin-NeSy/Dolphin', 'aebddf94de3dcec46307f1ebb6563f8ac7a62cd7', 'MIT', 'dolphin/provenances/provenance.py', 'A4', '벡터화된 provenance 인터페이스'),
]

SEARCHES = [
    ('Q1', 'provenance semiring neurosymbolic language model reasoning 2024 2025', ['P11', 'P12', 'P13']),
    ('Q2', 'e-graph equality saturation large language model rewriting', ['P22']),
    ('Q3', 'CRDT knowledge graph semilattice merge local-first', ['P9']),
    ('Q4', 'semiring Datalog convergence recursive rules weighted', ['P16']),
    ('Q5', 'vector symbolic architectures algebra binding bundling survey', ['P29', 'P30', 'P31']),
    ('Q6', 'language models learn group operations algebraic structure grokking', ['P26', 'P27', 'P28']),
]


def main():
    sources = []
    for sid, arxiv, v, title, authors, year, axis, kind, claim, cond, lim in PAPERS:
        sources.append({'id': sid, 'url': f'https://arxiv.org/pdf/{arxiv}v{v}', 'expectedKind': 'pdf', 'maximumBytes': 67108864,
                        'metadata': {'resource_kind': 'PAPER', 'title': title, 'authors': authors, 'year': year,
                                     'version': f'arXiv:{arxiv}v{v}', 'axis': axis, 'evidence_kind': kind, 'claim': claim,
                                     'condition': cond, 'limitation': lim, 'selection': 'INCLUDED_PRIMARY_SOURCE',
                                     'review_status': 'ABSTRACT_SCOPE_SUMMARY_NOT_REPRODUCTION',
                                     'canonical_url': f'https://arxiv.org/abs/{arxiv}v{v}'}})
    for sid, repo, commit, lic, path, axis, purpose in CODE:
        common = {'title': repo, 'repository': repo, 'commit': commit, 'version': commit, 'axis': axis, 'purpose': purpose,
                  'license_reported': lic, 'license_evidence': 'GitHub repository metadata observed 2026-12-03; retain LICENSE from source archive',
                  'selected_file': path}
        sources.append({'id': sid, 'url': f'https://codeload.github.com/{repo}/tar.gz/{commit}', 'expectedKind': 'any',
                        'maximumBytes': 268435456,
                        'metadata': {'resource_kind': 'CODE_ARCHIVE', **common, 'review_status': 'STATIC_SOURCE_ARCHIVE_NOT_BUILT',
                                     'canonical_url': f'https://github.com/{repo}/tree/{commit}'}})
        sources.append({'id': sid + '-file', 'url': f'https://raw.githubusercontent.com/{repo}/{commit}/{path}', 'expectedKind': 'text',
                        'maximumBytes': 33554432,
                        'metadata': {'resource_kind': 'CODE_FILE', **common, 'review_status': 'STATIC_SOURCE_SLICE_NOT_BUILT',
                                     'parent_source': sid, 'canonical_url': f'https://github.com/{repo}/blob/{commit}/{path}'}})
    catalog = {
        'schema': 'hswm-abstract-algebra-sources/v1',
        'selection_contract': {
            'purpose': 'Abstract-algebra papers and open source mapped to HSWM structures (rules, journal, merge, provenance, uncertainty, operators, symmetry, vector algebra)',
            'include': ['arXiv primary source pinned to a version and checked on its abstract page', 'repository pinned to a commit with the selected file present in that tree', 'a stated condition and limitation for HSWM use'],
            'exclude': ['withdrawn papers', 'search snippets as sole evidence', 'books without an open primary copy (listed in README only)'],
            'coverage': 'SCOPED_REVIEW_NOT_EXHAUSTIVE', 'raw_storage': 'IGNORED_LOCAL_CONTENT_ADDRESSED_ARCHIVE', 'authority': 'SECONDARY_AI'},
        'requirements': {k: {'name': n, 'question': q} for k, (n, q) in AXES.items()},
        'searches': [{'id': i, 'query': q, 'searched_on': '2026-12-03', 'selected_sources': s, 'origin': 'CURRENT_TURN_SEARCH',
                      'scope': 'Web search plus arXiv abstract-page verification; remaining entries chosen from known primary literature and verified the same way'}
                     for i, q, s in SEARCHES],
        'sources': sources}
    (HERE / 'sources.v1.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'papers': len(PAPERS), 'code_archives': len(CODE), 'entries': len(sources)}))


if __name__ == '__main__':
    main()

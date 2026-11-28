# Agent Native 발표와 HSWM 연구에서 확인한 것

2026-11-19 · 발표자 라경준의 10월 21일 세미나와 11월 16일까지의 연구 기록을 연결한 작업공간 그래프. 발표의 의도는 발표자에게, 군단장 대응과 아래 비교는 작성자 `agent(codex)`에게 귀속한다.

## 같은 사례로 보는 두 접근

발표 30–31쪽에서 표준 그래프 엔지니어링은 작업공간의 JSON에 대상과 관계를 명시하고 Git 이력으로 수정 이유를 추적하는, 현재 사용 가능한 HSWM 유사 모델링 방법이다. 34·36쪽에서는 필요한 도구와 규칙을 국소적으로 활성화하는 장점도 설명한다. HSWM은 여기서 한 걸음 더 나아가 지속되는 그래프를 AI의 상태로 삼는다. 국소 LLM 연산의 결과에 따라 관계나 선택 성향(W)을 바꾸고, 다음 실행이 그 판본을 사용한다. [발표 전사본 30–39쪽](https://github.com/gj3447/HOW_TO_AGENT_UNIVERSE/blob/c84660accfd1ea2285a6c07f85aea80b421a1e6f/source/seminar-20261021.slides.json) · [HSWM의 상태와 실행](../../README.md#하나의-hswm-현재의-구현)

| 질문 | 표준 그래프 엔지니어링 | HSWM |
| --- | --- | --- |
| 도구를 언제 쓰는지 어떻게 아나? | 도구, 사용 조건, 예외, 사용법의 출처와 판본을 연결한다. 같은 판본에 같은 질의를 다시 실행해 누락이나 잘못된 연결을 찾기 쉽다. | 현재 맥락에서 관계를 선택해 실제 도구를 쓰고 결과를 관측한다. 새 맥락에서 어떤 선택이 유리한지 시험할 수 있다. |
| 경험은 어떻게 반영되나? | 사람이나 프로그램이 그래프를 고치고 변경 이유를 남긴다. 식별자·스키마·원문 연결을 유지하는 비용이 들며, 새 관계가 유용한지는 별도 평가가 필요하다. | 결과를 평가해 허용된 정책이나 관계를 갱신한다. 틀린 피드백의 영향, 이전 능력의 퇴행, 모델 호출·재평가 비용까지 측정해야 한다. |
| 무엇을 검증할 수 있나? | 예를 들어 발표 기법과 군단장의 대응을 누가 제안했는지 질의하고, 근거가 빠진 기록을 SHACL로 검출할 수 있다. 기록의 사실성은 원자료와 대조한다. | 같은 경험만 저장한 조건, 학습 조건, 초기 상태 복원 조건의 결과를 비교해 **상태 변경의 기여**를 검증할 수 있다. 결론은 실험한 과제와 예산에 한정된다. |

이 작업공간은 기존 RDF 투영, SPARQL 질의, SHACL 검사를 사용한다. 표준은 표현·교환·질의·검사의 계약을 제공한다. 실제 HSWM 실행 원장과 정책을 쓰는 권한은 기존 런타임이 소유한다. [RDF 1.1](https://www.w3.org/TR/rdf11-concepts/) · [SPARQL 1.1](https://www.w3.org/TR/sparql11-query/) · [SHACL](https://www.w3.org/TR/shacl/) · [작업공간과 실행 상태의 관계](../operations/HSWM_KG_WORKSPACE_2026-09-22.md)

## 결과를 읽는 예

- **도구 사용.** 보류한 6건에서 충분한 답은 초기 정책 2건, 학습 정책 6건이었다. 같은 관측만 저장하면 2건이었고 초기·학습 상태를 복원하면 각각 2건·6건으로 돌아왔다. 같은 정책을 새 프로세스가 사용했는지도 검사했다. [실험 기록](../../_research/tool_harness_learning_v1/README.md#evidence-and-interpretation)
- **발표의 적용.** 11·17·34·36쪽의 요구를 현재 지점의 원문 선택, 국소 LLM 실행, 외부 평가, W 저장, 다음 지점 선택으로 옮겼다. 작성된 진단에서 실모델 호출 42회와 W 개정 24회를 기록했다. 32쪽의 일곱 기법과 군단장 스킬의 대응은 작업 방법에 대한 해석이다. 최근 실험의 특정 스킬 호출이나 그 기여는 별도 근거가 필요하다. [다단계 검사](../operations/HSWM_MULTIHOP_ACTIVATION_2026-10-24.md) · [스킬 소유 문서](https://github.com/gj3447/bhgman/blob/b71c411dd1b85ca3fe69eae4a4d20127e9303e1e/docs/HSWM_SKILLS.md)
- **효과가 달라지는 조건.** 문헌 W 실험은 동결 5/8, 학습 4/8이었다. 별개의 **W 동결** 판단 프로그램 비교에서 문헌의 근거 포함 정답은 16/30에서 23/30으로 늘었고, 작성된 다른 영역에서는 10/18에서 9/18로 줄었다. 11월 16일에는 원문에 정보가 없다는 사례 네 건을 첫 분석이 모두 모순으로 오독했고, 마지막 단계의 재검 규칙으로 고치지 못했다. 일반화와 총비용 절감은 여전히 열린 질문이다. [문헌 실험](../../_research/completion_evidence_learning_v1/README.md) · [전이 실험](../../_research/completion_evidence_learning_v1/transfer-findings.md) · [11월 16일 재검](../../_research/completion_evidence_learning_v1/refuted-recheck.md)

## 그래프 조회

저장소 루트에서 다음 명령을 실행한다. `methods`는 발표 기법과 역할의 대응, `application`은 기법별 적용 근거, `findings`는 연구 판정과 범위·출처, `comparison`은 두 접근의 장단점을 돌려준다. 기법에 직접 연결된 결과가 없으면 해당 칸이 비어 있을 수 있다.

```sh
ws=src/hswm/effect-runtime/bin/hswm-workspace
$ws query seminar-evidence methods
$ws query seminar-evidence application
$ws query seminar-evidence findings
$ws query seminar-evidence comparison
$ws validate seminar-evidence
$ws bindings seminar-evidence
```

조회 결과는 이 작업공간에서 읽은 판본 기준이다. 일부 11월 원자료는 로컬 작업 트리에 있다. `bindings`는 Git이 추적하는 로컬 원본의 바이트를 대조하며, 미추적 파일은 별도로 표시한다. 외부 소유 자료의 판본은 출처 링크에서 확인한다. 이 그래프를 읽거나 검사하는 작업은 모델 호출이나 W 갱신을 발생시키지 않는다.

2026-11-28의 `seminar-evidence`는 대표 군단장과 보조 군단장을 각각 `REPRESENTS`, `SUPPORTS`로 조회한다. [고정 대응 계약](../../ontology/queries/hswm_seminar_research_evidence/commander-mapping.v1.json)은 비행기맨 연구 문서의 판본과 SHA-256, 기법별 끝점 및 해석 권위를 기록한다. 작업공간의 검사는 두 역할의 끝점·개수·표기와 출처를 대조한다. ②와 ③의 대표를 함께 맞바꾸고 표시 이름도 맞춰 바꾼 경우까지 거부한다. [11월 19일 재현용 번들](../../ontology/development/HSWM_SEMINAR_RESEARCH_EVIDENCE.v1.json)과 [당시 검사 규약](../../ontology/queries/hswm_seminar_research_evidence/shapes.ttl)은 기존 해시로 보존한다.

[현재 그래프 원본](../../ontology/development/HSWM_SEMINAR_RESEARCH_EVIDENCE.v2.json)을 다른 RDF 도구에서 사용하려면 아래 명령의 마지막 인자로 새 디렉터리를 지정한다. `dataset.nq`에는 관계의 방향·역할과 출처가 담기고, `provenance.jsonld`에는 어떤 번들에서 투영했는지가 담긴다.

```sh
src/hswm/effect-runtime/bin/hswm-kg-bundle project --profile v2 \
  --source seminar-evidence=ontology/development/HSWM_SEMINAR_RESEARCH_EVIDENCE.v2.json \
  --output-dir .hswm-local/seminar-evidence-export
```

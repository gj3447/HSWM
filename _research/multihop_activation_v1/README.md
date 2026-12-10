# Multi-hop native activation integration

## 2026-10-26: question-directed evidence traversal

**Applied in source; memory integration checked; real-provider/durable study NOT_READY.**
The original 42-call result below remains historical evidence for its original program.
It does not validate this extension. The managed verification launch was refused with
`Thin pool is critical` (98.07%, three unchanged observations). No storage-policy changes,
provider calls or durable W updates were performed for the new study.

The old example selected a predefined continuation from the W arm, and the workspace
heading consumer required an exact destination ID. The new consumer receives a question
and entry point. W selects a graph-resident reasoning operator; its LLM output selects
one of the **current** map's edges, answers with source quotes, or abstains. The next
source and its local map become visible only after that choice. `executeActivationLoop`
still owns execution → external assessment → native learning proposal → owner admission
→ exact readback. No second graph store or learning engine is introduced.

```mermaid
flowchart LR
  U[USL local context and named roles] --> N[Owner-admitted native step]
  N --> W[W selects local reasoning program]
  W --> L[LLM reads question and visited sources]
  L --> A{Typed action}
  A -->|FOLLOW local edge| N
  A -->|ANSWER| Q[Check quoted source integrity]
  A -->|ABSTAIN| H[Explicit insufficient support]
  Q --> E[Separate external outcome assessment]
  E --> O[Existing owner admission and next W revision]
```

Implementation: `semantic-context-evidence-domain.ts`, `semantic-context-evidence-runtime.ts`
and the isolated `semantic-context-evidence-example.ts` under the native Effect runtime.
`evidence.mjs` is their bounded experiment client; it is not a production deployment.

- A step binds the complete USL `agentContext` packet and its own native key as mandatory
  relation participants. Outgoing edge IDs, roles, one-hop witnesses and the next resource
  identity must agree. All n-ary participant roles remain in the original packet.
- The caller supplies the entry and authorized native state. Neither a USL locator nor
  an LLM action grants access, resolves an arbitrary URL or executes a command. A compact
  `UNCHANGED` response cannot substitute for a retained complete packet.
- Earlier mandatory relations, source text and exceptions remain active. Every candidate
  evidence participant must be declared and counted. Hop count, unique evidence bytes,
  per-context bytes and cumulative actual HTTP request bytes have explicit bounds.
- Answer citations must quote an activated, pinned source. Invalid actions cannot receive
  positive W credit even if the external evaluator returns reward 1. Original model output
  and the complete external assessment are retained. Matching a quotation **does not prove
  that the answer follows from it**; the semantic evaluator remains a separate dependency.
- Content/step drift, dropped mandatory roots, unknown links, missing quotes, cycles and
  exhausted budgets are explicit failures/holds. No truncation, automatic retry or silent
  rebinding of historical source pins occurs.
- Native W scores are not calibrated probabilities. This consumer requires zero Jev
  confidence/margin thresholds and rejects unsupported nonzero settings before execution.

This implements a bounded engineering interpretation of constitution clauses 4–6 and 9;
it does not amend user canon or certify the presentation's general efficiency claim.
Native snapshot/journal recovery still traverses stored state. Content/prompt locality
does not establish local physical I/O, global minimum context or absence of all shortcuts.

### Papers inspected and decisions

Search/review date: **2026-10-26**. The following are primary versions inspected for this
change, not an exhaustive literature survey. No paper's reported gains were reproduced here.

| Primary source and inspected section | Decision for HSWM | Status and limitation |
| --- | --- | --- |
| Chen et al., [PAGE-RAG, 2607.19301v1, 2026-07-21](https://arxiv.org/html/2607.19301v1), retrieval routing and evidence-bounded generation; [official code](https://github.com/CXY0112/PAGE-RAG), Apache-2.0 | Keep source text as the evidence floor; make answer/continue/abstain explicit. | Adopted as a design principle, not the Python pipeline. Its book evaluation does not dominate all strict-accuracy baselines; refusal and build cost must be reported separately. |
| Liu et al., [A2RAG, 2601.21162v2, 2026-06-04](https://arxiv.org/html/2601.21162v2), §III-B/C and §IV-G | Acquire evidence incrementally and distinguish sufficiency checking from final correctness. | Local follow/stop and provenance binding applied. Global PPR fallback and query rewriting are not implemented here. Table I's evidence recall gains are not universal answer-accuracy gains; seeds and graph fragmentation remain limitations. |
| Wu et al., [ToG-3, 2509.21710v2, 2026-01-06](https://arxiv.org/html/2509.21710v2), §3.3; [official code](https://github.com/DataArcTech/ToG-3), MIT | Let each observed local result condition the next action. | Applied without adding agent processes. The paper's reflector reward is not independent truth or proof of a globally minimal subgraph. The inspected repository README still lists several agentic components as planned. |
| Park et al., [ProGraph-R1, 2601.17755v1, 2026-01-25](https://arxiv.org/html/2601.17755v1), §3.2–3.3, Eq. 11–15 | Separate intermediate retrieval progress from terminal answer quality. | Comparison/design reference only. Its progress estimator uses ground truth and additional samples; do not put those answers into inference or call our per-hop reward causal credit. No RL weight training adopted. |
| Lin et al., [EvoGraph-R1, 2607.12764v1, 2026-07-14](https://arxiv.org/html/2607.12764v1), §3.4–3.5 | Keep navigation, external acquisition and proposed graph revision distinct. | GraphEdit/WebSearch and multimodal RL are not enabled here. Any future learned program edit must use native owner/revision admission, not edit TypeScript or treat generated claims as facts. |

The preceding [GEPA proposal](https://arxiv.org/pdf/2507.19457v1) remains the candidate for
trace-driven graph-resident **program** improvement. This patch learns the existing W gate,
not new program text. A follow-up must compare frozen W/program, W-only, program-only and
both, with train/dev/test separation and the full validation cost. LLM weight tuning and
FFN MoE are separate mechanisms; this consumer is neither of them.

Mandatory architectural comparator: Hyperon/MeTTa **v0.2.10**, commit
`3f76dc460da6961f57f69f6c3e550c59c74ada83`
([versioned README](https://github.com/trueagi-io/hyperon-experimental/blob/3f76dc460da6961f57f69f6c3e550c59c74ada83/README.md)).
Persistent graph/program representation and local execution overlap conceptually. Its
pre-alpha interpreter and HSWM's native contracts require separate measured comparison;
no speed, intelligence or novelty advantage is claimed by this change.

### USL boundary and evaluation

The inspected USL owner sources are `skills/usl/SKILL.md`, `docs/COMPACT_CONTEXT.md`,
`docs/AGENT_CONTEXT_RESEARCH_2026-10-24.md`, and `src/language/navigation.ts`. USL remains
the syntax/binding layer. It supplies role-preserving local context, coverage limits and
source identities; HSWM owns policy, execution and learning. No new USL database is needed.
Prepared studies pin the selected USL compiler/navigation import closure and lockfile.
Actual checkout paths stay in ignored local scope files.

The prepared protocol uses seven authored source nodes and six three-role USL links.
Two training questions cover Luma/cargo and Neri/signals. The test set uses the other two
compositions and an unlisted object requiring abstention. Both frozen and trained arms use
the same corpus, model and budgets; the trained test is a fresh OS process. Test cases are
authored in the same repository and share entities/documents with training: this is a
**composition holdout**, not a sealed natural-task or document-generalization benchmark.
Expected answers/routes enter only the external evaluator. It never steers continuation.
Further efficacy work still needs disjoint documents/entities/templates and a public
multi-hop benchmark such as MuSiQue-Full, plus a vector-RAG and Hyperon baseline.

```sh
cd src/hswm/effect-runtime
node node_modules/vitest/vitest.mjs run ../../../tests/effect-runtime/semantic-context-evidence.test.ts --cache=false --maxWorkers=1 --no-file-parallelism
cd ../../..
node _research/multihop_activation_v1/evidence.mjs --help
node _research/multihop_activation_v1/evidence.mjs inspect-usl "$USL_CHECKOUT"
# After managed admission is available and native build/checks pass:
proxmox-scratch run hswm-evidence-study --max-bytes 268435456 --timeout 900 --wait-seconds 30 -- \
  node _research/multihop_activation_v1/evidence.mjs prepare .hswm-local/evidence-study MODEL_ID "$USL_CHECKOUT"
proxmox-scratch run hswm-evidence-study --max-bytes 268435456 --timeout 900 --wait-seconds 30 -- \
  node _research/multihop_activation_v1/evidence.mjs run .hswm-local/evidence-study
proxmox-scratch run hswm-evidence-check --max-bytes 268435456 --timeout 300 --wait-seconds 30 -- \
  node _research/multihop_activation_v1/evidence.mjs check .hswm-local/evidence-study
```

`prepare` requires a new private root; scope expires after two hours and can be revoked
in `access.json`. `run` performs one bounded reachability check and refuses any partial
rerun. The checker compares actual model wire, native trace/receipt bytes, terminal
outcomes and admitted successor bytes. It is not an independent W-gradient proof.

Validation recorded on 2026-10-26: **9/9 memory-only native tests passed** (27.08 s). They cover dynamic traversal, exact evidence
roles, non-reading of an unrelated branch, W readback, duplicate feedback rejection,
AUDIT immutability, invalid citations despite a permissive evaluator, USL role/destination
mismatch, dropped mandatory evidence and bounded termination. Targeted strict typecheck
passes; Effect boundary and functional lint pass. The first typecheck found a missing test service type; the test now explicitly
rejects subprocess execution. An additional negative test exposed an incorrect assumption
that the W selector honored Jev probability thresholds; the consumer now rejects that
unsupported configuration explicitly (initial 8/9, then 9/9). The actual USL SDK constructed all seven local contexts
(804–1,953 bytes each); the root preserves its `maxHops` coverage limit.
At that point the full build, file-backed restart study, real-model comparison and performance gains
remained **unverified because managed admission was unavailable**. Memory W changes are not
durable-learning completion.

## Original 2026-10-24 integration

This is an authored five-vertex, three-hop integration example using the existing native
runtime. It is not a natural-task benchmark or an operational policy deployment.
The [source/constitution/technique/result review](../../docs/operations/HSWM_MULTIHOP_ACTIVATION_2026-10-24.md)
contains the measured scope and presentation references.

`executeActivationLoop` joins existing activation, external evaluation, owner admission and
exact readback in one use. `executeActivationTraversal` reads a native step and follows only
the selected next reference, carrying required relations and the previous actual output.
Both are in `src/hswm/effect-runtime/src/`; the example does not add another graph engine.
Real consumers provide their own admitted graph, versioned features, outcome evaluator and
existing owner callback. The source-navigation workspace is not automatically converted to
executable instructions or a globally trained policy.

Build with the existing runtime npm scripts, then read the installed script help:

```sh
node _research/multihop_activation_v1/run.mjs --help
node _research/multihop_activation_v1/run.mjs prepare NEW_PRIVATE_ROOT MODEL_ID
proxmox-scratch run hswm-multihop-live --timeout 1500 --max-bytes 268435456 -- \
  node _research/multihop_activation_v1/run.mjs run NEW_PRIVATE_ROOT
node _research/multihop_activation_v1/check.mjs NEW_PRIVATE_ROOT
```

The transport is the existing loopback endpoint documented in the owner study, capped at
42 calls and 45 minutes. Prepare requires a new directory and explicit model ID. It records
the current task's selected local scope, recipient, expiry and revocation. Each call checks
that exact scope and selected implementation pins. No service setup, remote registration,
credential scan, retries or auto-renewal occurs. Historical expired studies stay unchanged.

The native owner handles W updates during TRAIN; AUDIT never submits. Feedback is the
per-hop external authored reference, not model confidence or a causal decomposition of
terminal reward. Original request/response, execution trace, outcome, successor and traversal
receipt remain local. A failed run retains its partial evidence; do not rerun into it.

The checker calls no provider and performs no policy writes. It independently recomputes
the task outcome and 2x2 ridge statistics, checks actual wire and native content, restores
the recorded owner state, verifies fresh-process reuse, and rejects three deliberate record
mutations. Its source pins cover the listed main runtime modules, not every transitive
dependency or the model checkpoint. A passing checker is scoped integration evidence.

2026-10-24: 42 actual calls, 142,967 provider tokens, 24 native updates, entry W revision 8;
final authored evaluation 6/6 and restart 3/3. Raw evidence is ignored under
`.hswm-local/multihop-activation-2026-10-24/`. Preserve the 18/24 training outcomes and the
earlier test timeout. Snapshot/journal recovery is still global; prompt locality does not
make its storage I/O local.

Verification: 9 traversal and 3 existing activation tests passed; all 16 source-navigation
tests passed after the concurrent current-constitution v2 bindings were finalized. The first
combined run retained one source-hash mismatch during that edit. The checker independently
passed with all 398 native-store files byte-identical before and after its readback.
Strict TypeScript/Effect checks, the native build, and portable Markdown compilation also
passed. These checks establish the bounded implementation contract, not general efficacy.

## 2026-12-09 · 새 프로세스의 W 재사용 검사

질문별 근거 탐색 실행기는 동결 조건의 평가 3개, 학습 조건의 훈련 2개, 자식 프로세스의 평가 3개를 계획의 문항·조건·순서와 대조한다. 실제 요청에 담긴 정책 키·내용 지문을 네이티브 저널과 대조하고, 훈련이 반영한 마지막 판본을 이후 평가가 읽었을 때만 재사용으로 센다. 해당 계보를 다시 방문하지 않은 경우, 유효한 갱신이 없었던 경우, 부모·자식 PID를 기록하지 않은 경우에는 각각의 상태를 반환한다. 새 실험은 등록된 루프백 경로에서만 모델 조회·토큰화·생성을 허용하며, 토큰화가 끝난 뒤 생성 요청 직전에 승인 유효성을 다시 읽는다. PID 대조는 해당 호스트에서 생성·보고된 실행 기록을 확인하는 범위다. [검사 코드](restart-evidence.mjs) · [양성 및 반례 검사](restart-evidence.test.mjs)

10월 24일의 다단계 실험 보관 자료로도 판본 대조를 재검산했다. 당시 42회 호출에서 반영한 **24개 갱신**이 원 검사기와 일치했고, 재개 기록에 들어 있는 세 선택은 **entry r8, right r4, right-leaf r4**의 마지막 반영 바이트와 일치했다. 이 보관본에는 부모가 관측한 자식 PID와 자식이 보고한 부모 PID 쌍이 없다. 따라서 새 검사기의 결과는 `MATCH_WITHOUT_PROCESS_WITNESS`다. 이번 재검산의 새 모델 호출과 공유 W 쓰기는 0회다. 이 결과는 10월 26일의 질문별 근거 탐색 실험과 모집단이 다르다. [표준 그래프와 정책별 지문](restart-audit.2026-12-09.jsonld)

재구성에는 `5edffc9` 소스와 당시 lockfile에 지정된 TypeScript 5.9.3을 사용했다. 저장소의 현재 빌드는 판본 검사에서 거부됐다. 격리된 사본에서 역사 소스를 빌드해 지정된 열 개 모듈 중 여덟 개를 복원했고, 나머지 두 개는 로컬 설치본에서 보관 지문과 일치하는 바이트를 사용했다. 함께 필요했던 종속 모듈 두 개의 재검산 시점 지문도 그래프에 남겼다. 당시 전체 종속성의 바이트 동일성은 미확인이다.

12월 9일 관리 실행에서 질문별 근거 탐색의 메모리 검사 9개가 통과했다. 파일 기반 순회 검사 9개는 기본 bulk 임시 경로에서 저장소 오류를 냈고, 같은 커밋에서 관리자가 제공하는 64 MiB tmpfs를 `TMPDIR`로 지정하자 9개 모두 통과했다. 이는 한 작업 수명 안의 파일 재개방 검사다. 전원 장애 뒤의 보존이나 새 실모델 성능을 나타내지는 않는다.

같은 날 원격 [6f2c7b2](https://github.com/gj3447/HSWM/commit/6f2c7b21e2a7d7e7d67380f7d72d09af6c54b1f3)의 소스만 새 관리 작업 공간에 펼쳐 기존 설치 의존성으로 `npm --offline run build`를 실행했다. 기본·Temporal TypeScript 빌드와 `executeEvidenceTraversal`·`seedEvidenceExample` 로드가 성공했다. 생성된 근거 탐색 런타임 JS의 SHA-256은 `a4937b761a1f25cc9abcd37d783e00b295154f3fa97a88bea7608e4c8dd8676c`다. 이 빌드 검사 시점에는 질문별 실모델의 동결·학습 비교와 실제 새 프로세스의 W 사용이 미측정이었다.

## 지점별 정책 교체 대조

다섯 W 판본의 조합을 분리해 같은 신호의 연산자 경로를 재생했다. 음수 신호에서 진입점 W 교체의 효과는 다른 지점의 학습 여부에 따라 −1…+3건이었다. 양수 신호에서는 선택이 같았다. [설계](path-policy-protocol.md) · [결과와 실제 조회](../../docs/research/HSWM_W_CAUSALITY_2026-12-09.md#다단계-선택에서-각-지점의-w-기여)

## 2026-12-09 · 답의 정오와 근거 완결성을 짝지어 읽기

질문별 순회에서 최종 상태가 `ANSWERED`이고 기대한 색을 반환하면 기존 `correct`는 참이다. 세 단계의 근거가 모두 선택됐는지는 별도의 종점으로 측정한다. [성자의 문항별 기준 그래프](terminal-criteria.v1.jsonld)는 공개 예제의 기존 질문 5개에 필요한 원자료 판본과 최소 인용 구절을 지정한다. 답을 낼 수 있는 네 문항은 제작자, 용도에 맞는 항구, 그 항구의 표시색을 각각 근거로 요구한다. 미등록 물체 문항은 목록 밖의 제작자가 미상이라는 경계가 실제 입력에 들어왔을 때 보류를 인정한다. 이 마지막 경우는 인용을 제출한 답과 구별해 `APPROPRIATE_ABSTENTION`으로 기록한다.

`prepare`는 모델을 호출하기 전에 원문 바이트와 평가기 판본을 실험 계획에 고정한다. 이 기준은 모델 입력과 훈련 보상에 전달되지 않는다. `check`는 기록된 요청에서 실제 모델에 제시한 프롬프트를 재구성하고, 근거 역할의 UID·판본·내용을 방문 기록과 대조한다. 보관된 응답의 최종 행동과 네이티브 영수증이 일치할 때만 인용을 채점한다. 같은 문서의 다른 문장이나 마지막 문서의 색깔 하나만 인용하면 충족하지 못한 전제 ID를 남긴다. 이 기준의 적용 범위는 이 말뭉치의 문자 그대로의 근거 사슬이다. [채점기](terminal-evidence.mjs)

검증 출력 `terminalEvidence.paired`에는 평가 세 문항만 들어간다. `scalar`와 `qualified`는 각각 동결·학습 W의 정답 수와 회복·회귀 문항을 제공한다. 문항별로 최종 상태, 판정 사유, 누락된 전제, 순회 영수증과 마지막 실행 추적의 지문을 남긴다. 기준을 미리 고정하지 않은 과거 계획은 `NO_PRERECORDED_TERMINAL_CRITERIA`로 표시한다.

소켓을 사용하지 않는 네이티브 AUDIT 검사에서 `amber`라는 올바른 답과 제작자 문장 하나를 돌려줬다. 원 요청과 현재 역할 프레임의 바이트가 일치했고, 정답 값은 통과했지만 세 전제 중 두 개가 빠져 근거 종점은 실패했다. 이 수치는 채점 동작 검사다. 이 채점기 검사 뒤에 실행한 실모델 비교는 아래 절에 기록했다. [네이티브 검사](terminal-native.test.mjs) · [채점·판본·짝대조 검사](terminal-evidence.test.mjs)

```sh
node --test _research/multihop_activation_v1/terminal-evidence.test.mjs
# 네이티브 패키지를 빌드한 체크아웃에서 실행한다.
node --test _research/multihop_activation_v1/terminal-native.test.mjs
```

## 2026-12-09 · 첫 질문별 실모델 실행

훈련 두 건에서 진입 정책이 r0→r1→r2로 반영됐다. 새 평가 프로세스는 r2를 세 번 읽었고 동결·학습 조건은 모두 1/3이었다. 모든 생성이 진입점에서 보류로 끝났다. [실험 결과·원자료 지문·조회](../../docs/research/HSWM_LIVE_W_2026-12-09.md)

새 행동 표시 `evidence_action_compact`는 현재 간선과 인용용 출처 ID를 마지막 판단 지시와 함께 제시한다. 예전 실모델 요청 8개의 바이트를 재현했고, 같은 프레임의 후보 요청이 연구 브랜치 판본과 일치했다. [공개 자료 조회와 비공개 원본 재현 명령](../../docs/research/HSWM_LIVE_W_2026-12-09.md#모든-보류를-원-요청과-대조한-결과) · [후속 실험 계획](action-presentation-protocol.md)

### 학습 W의 첫 연산자만 바꾸는 짝 실험

`entry-action.mjs`는 고정한 학습 저장소를 격리 복사해 AUDIT로 연다. `RUN`은 원 실험의 운영자 보관본이고, 새 폴더는 현재 체크아웃의 `.hswm-local/` 바로 아래에 둔다. `replay`는 원래 실모델 대조 응답 3개를 정확한 요청에 다시 연결한다. `scripted`는 두 조건의 선언된 문서 이동과 세 인용, 미등록 물체 보류를 오프라인으로 검증한다.

```sh
study=_research/multihop_activation_v1/entry-action.mjs
node "$study" prepare replay "$PWD/.hswm-local/entry-replay" "$RUN"
node "$study" run "$PWD/.hswm-local/entry-replay"
node "$study" prepare scripted "$PWD/.hswm-local/entry-scripted" "$RUN"
node "$study" run "$PWD/.hswm-local/entry-scripted"
python3 -B _research/multihop_activation_v1/check-entry-action.py --from-runs "$PWD/.hswm-local/entry-replay" "$PWD/.hswm-local/entry-scripted"
```

`live`는 [등록된 단일 실험 목적·수신자·전송 범위](entry-action-protocol.md)에 대한 실제 운영자 승인 참조를 `prepare live NEW_PRIVATE_ROOT ARCHIVE APPROVAL_REF`에 전달해 등록한다. 승인 후에만 `run NEW_PRIVATE_ROOT`를 시작하며, 원시 요청과 응답은 이 폴더에 저장한다. `access.json`의 `revoked`를 참으로 설정하면 다음 원격 호출 전에 중단한다. 이미 시작한 실행은 중복 시작을 거부한다. `check ROOT`는 네트워크 없이 읽으며 완결되지 않은 순회는 `RECHECK`로 보고한다. [공개 원문과 검사 결과](../../docs/research/HSWM_LIVE_W_2026-12-09.md#첫-선택-뒤-실제-문서-이동과-인용을-확인하는-실험--2026-12-10)

### 학습 단계의 보상과 성자 종점 맞추기

기존 `source-id/v1`에서 정답의 세 인용은 각 방문 원문의 실제 부분문자열이어야 하고 필요한 출처 ID를 전부 포함해야 한다. 새 `terminal-qualified/v1`에서는 성자 소유 프로그램이 요구한 구절까지 실제로 제시된 각 출처에서 인용해야 보상 1을 받는다. 적절한 보류도 제시된 경계 구절을 대조한다. FOLLOW는 해당 질문에서 다음 근거로 이어지는 국소 간선을 선택했는지 따로 채점한다. 최종 답의 보상을 이전 지점으로 소급 배분하지 않는다.

`evidence.mjs prepare NEW_PRIVATE_ROOT MODEL_ID USL_CHECKOUT source_evidence_tail terminal-qualified/v1`으로 새 조건을 명시한다. 원래 실험과 등록된 compact 표시 대조는 `source-id/v1`을 사용한다. 새 조건의 실모델 실행은 별도 범위에 속한다. 오프라인에서는 `feedback-admission.mjs run NEW_PRIVATE_ROOT`가 고정한 스크립트 답을 네이티브 런타임에서 실행한 뒤 같은 추적을 세 저장소에서 비교한다. `check ROOT`는 기존 저장소를 새 프로세스로 다시 연다. 별도로 일반 TRAIN의 단계 보상과 실제 반영 결과도 대조한다. [원문·결과·공개 그래프](../../docs/research/HSWM_LIVE_W_2026-12-09.md#학습-보상에-실제-필수-인용을-반영한-대조--2026-12-10)

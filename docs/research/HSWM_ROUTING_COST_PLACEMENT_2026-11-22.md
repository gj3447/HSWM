# HSWM 비용 측정 OMC 배치 조건

`routing-cost-placement`은 비용 측정 continuation을 어느 기존 경로에서 실행할 수 있는지 읽는 source-bound RDF v2 projection이다. 후보 장비를 발견한 것, 모델이 실행 중인 것, 등록된 실행 프로그램, 현재 admission, 새 scope는 각각 별도의 관측이다.

```sh
ws=src/hswm/effect-runtime/bin/hswm-workspace
$ws query routing-cost-placement candidates
$ws query routing-cost-placement requirements
$ws query routing-cost-placement intents
$ws validate routing-cost-placement
```

현재 source-cut에는 dev-01 `hswm-native` 경로와 OMC `hswm-routing-cost-suffix` 등록 프로그램이 있다. `intents`는 이 프로그램의 `WAITING` intent와 새 호출 0회를 읽는다. intent는 과거 78개 응답과 남은 42개 상한을 참조하지만 완료 세그먼트가 아니다. dev-01은 같은 관측에서 CPU와 owner RAM admission 조건이 불충족이어서 `NOT_ELIGIBLE`이다. DGX의 Qwen receiver 관측은 만료된 모델 서비스 관측이며, 이 continuation의 native storage profile·실행 scope를 만들지 않는다.

이 그래프는 현재 eligibility를 설명한다. OMC가 CPU/RAM을 다른 기계에서 합쳐 하나의 주소 공간으로 만들거나, program 등록만으로 admission을 승인한다는 뜻은 아니다. 새 배치 판정에는 fresh source-cut을 만들고 이전 `NOT_ELIGIBLE` 관측을 덮어쓰지 않는다.

## 등록된 작업 확인과 재개

프로그램 이름은 `hswm-routing-cost-suffix`, 실행 ID는 `hswm-resume-e4256`이다. OMC의 dev-01 프로필은 메모리 1GiB, 디스크 증가 한도 1GiB, 실행 시간 3,500초와 `hswm-native` 저장소를 지정한다. 다음 두 명령은 현재 배정 조건과 기존 제출 상태를 조회한다.

```sh
omc launch plan hswm-routing-cost-suffix --on dev-01 --memory 1G
omc launch show hswm-resume-e4256
```

비공개 `.hswm-local/omc-routing-cost/parent.json`은 `original_root`와 `original_plan_sha256` 두 필드로 원 managed artifact의 `live-cost` 디렉터리를 지정한다. 이 경로는 운영자가 기존 실행의 관리 저장소에서 확인한다. 실행기는 해시를 확인한 뒤 같은 프로젝트의 새 관리 디렉터리에만 쓴다. 배정 후 첫 단계에서 연구당 하나의 배타적 `start.json`을 만든다. 중간 실패 시 이 기록과 wire를 함께 조회하면 같은 모델 요청을 다시 보내는 일을 피할 수 있다.

OMC의 유한 대기가 `WAITING`으로 반환되면 해당 명령의 폴링은 끝난다. 호스트 자원이 회복됐고 기존 제출이 계속 `WAITING`이며 시작 기록이 없는 경우에는 동일한 `--id hswm-resume-e4256`으로 재개한다. 실행 상태가 불명확하거나 이미 시작된 경우에는 기존 영수증을 확인한다. `routing-cost-omc-receipt.py`로 `show`와 `plan`의 시각·해시를 읽을 수 있다. `--wait-output`과 `--wait-seconds`를 함께 주면 대기 명령이 반환한 상태도 기록한다. [두 번째 클라이언트 제안](HSWM_ROUTING_COST_SECOND_CLIENT_2026-11-22.md)

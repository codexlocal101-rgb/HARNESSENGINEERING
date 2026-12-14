# HYK-474 조각 B 패치 문서 — `dispatch-worker.ps1` 이 상한 «덮어쓰기» 판정에 닿게 한다 (판정 줄 근처 2곳)

**상태: PROPOSED · ⛔미적용(NOT APPLIED).** 이 문서는 관제실 라이브 파일을 쓰지 않는다. 적용은 **ORCH**(조각 D · 검토 뒤 · 적용 전 백업)이며, 적용 전에는 **살아 있는 배달이 하나도 바뀌지 않는다.** 이 워크트리는 `D:\문서관리\하네스-관제실\` 에 쓰지 않았고 `control-room-patch-apply` 를 라이브 경로에 돌리지 않았다.

**앵커를 자른 원본(before)** = 저장소 고정 사본 `scripts/check/fixtures/control-room-dispatch-worker-2026-12-07-hyk507-hold-applied.ps1.txt` · **SHA-256 `68e9726ef5190a180f408210695806442ca17e8992604f97d0774969b1b654fa`**(CR 을 뺀 값 · 935행). 라이브 `D:\문서관리\하네스-관제실\dispatch-worker.ps1` 을 **읽기만** 해서 잰 값(2026-12-11 · 이 문서를 쓴 라운드): 원본 바이트 sha256 `eac252208cfbcc349076b4c729d377bf323f353d3b971ff60d88d0fdf4fc4d50` · CR 을 뺀 sha256 `68e9726ef5190a180f408210695806442ca17e8992604f97d0774969b1b654fa` · 935행 — **before 사본과 CR 을 뺀 바이트가 같다**(〔직접〕 라운드 중 두 값 대조).
**결과(after)** = `scripts/check/fixtures/control-room-dispatch-worker-2026-12-11-hyk474b-cap-override-applied.ps1.txt`(이 문서를 before 사본에 `control-room-patch-apply` 로 적용한 바이트).
**적용 방식** = `node scripts/check/control-room-patch-apply.mjs --doc <이 문서> --source <원본 사본> --out <출력>`. 이 도구는 라이브 경로를 쓰지 않는다 — `--source` 는 읽기, `--out` 만 쓴다.

## 1. 무엇을 바꾸나 (판정에 닿는 줄 2곳)

배달기는 동시 상한을 **한 곳**에서 읽는다 — `:362` 의 `$capPath` → `:370` 의 `admission-cli.mjs admit --cap-path`(설계 2R (가) 〔실측〕). 조각 A(PR #405)로 저장소 CLI 는 «선택 플래그 `--cap-override-path` + `--inbox-dir`» 가 있을 때만 관제실 파일 `concurrency-cap-override.json` 의 덮어쓰기를 판정하고, 조각 B 가 «근거 뿌리» 선택 플래그 `--cap-override-root` 를 더했다. 이 패치는 배달기가 그 세 플래그를 **넘기게** 한다:

- `:362` 뒤 — 변수 2개: `$capOverridePath`(스크립트 폴더의 고정 파일 · 호출자가 다른 파일을 가리킬 수 없다) · `$capOverrideRoot`(= `$JudgeInboxDir` 의 부모 = 통역 폴더 뿌리 · 새 절대경로를 박지 않는다).
- `:370` — `admit` 호출에 `--cap-override-path $capOverridePath --inbox-dir $JudgeInboxDir --cap-override-root $capOverrideRoot` 를 덧붙인다.

판단은 전부 저장소가 한다(관제실은 얇은 껍데기). 덮어쓰기 파일이 **없으면** CLI 는 `CAP_SOURCE … override=ABSENT` 한 줄을 먼저 찍는 것 말고는 이전과 같은 판정을 낸다(조각 A 시험 · `CAP_ADMITTED`/`CAP_BLOCKED` 줄 바이트 무변).

## 2. 패치 단위 (기계 추출 대상)

```control-room-patch-unit
id: hyk474b-cap-override-vars
mode: replace
@@ANCHOR@@
$capPath = Get-JudgeCli "scripts/supervisor/concurrency-cap.json"
@@CONTENT@@
$capPath = Get-JudgeCli "scripts/supervisor/concurrency-cap.json"
# HYK-474 조각 B(판정 0220 §2): 상한 «덮어쓰기» 파일은 관제실 고정 경로 하나다(호출자가 바꿀 수
# 없다). 근거 뿌리 = 통역 폴더(= 받는함의 부모) -- 올림 근거는 <뿌리>\보내는함 아래 실재 파일만
# 인정된다. 판정 · 기록 · 받는함 통지는 전부 저장소 admission-cli 몫이다.
$capOverridePath = Join-Path $PSScriptRoot "concurrency-cap-override.json"
$capOverrideRoot = Split-Path -Parent $JudgeInboxDir
@@END@@
```

```control-room-patch-unit
id: hyk474b-admit-flags
mode: replace
@@ANCHOR@@
$admissionOut = & node $admissionCliPath admit --ledger $admissionLedgerPath --lock $admissionLockPath --reservation-id $label --cap-path $capPath --role $Role --seat-key $paneKey 2>&1
@@CONTENT@@
$admissionOut = & node $admissionCliPath admit --ledger $admissionLedgerPath --lock $admissionLockPath --reservation-id $label --cap-path $capPath --cap-override-path $capOverridePath --inbox-dir $JudgeInboxDir --cap-override-root $capOverrideRoot --role $Role --seat-key $paneKey 2>&1
@@END@@
```

두 단위의 앵커는 서로 겹치지 않고 각각 원본에서 정확히 1번 나온다(도구가 적용 전에 검사한다 — `ANCHOR_NOT_UNIQUE` · `ANCHOR_OVERLAP` 이면 거부). 이 두 줄은 `HYK-402 S3 패치`(`:726` 뒤 삽입)와 **겹치지 않아** 적용 순서는 서로 무관하다(S3 이 먼저 적용된 라이브에도 같은 앵커가 1번씩 나온다 — 시험이 12-09 고정 사본으로 대조한다).

## 3. 새 인자 · 등록

- `--cap-override-path` · `--inbox-dir` · `--cap-override-root` 는 `dispatch-arg-contract-registry.mjs` 의 `admission-cli-admit` 에 **인식용(`recognitionOnlyFlags`)** 으로 등재된다(필수 선언 아님). 이유 = 필수(`hard:false`)로 넣으면 코어가 `hard` 를 보지 않고 전부 필수로 대조해 오늘의 실물 사본 스냅숏 시험 6칸이 `MISSING_ARGS` 로 바뀐다 — 그 단언은 이 조각이 못 바꾼다(결과 파일 근거). 필수화는 이 패치 적용 상신(조각 D) 뒤 별도 판정으로 미룬다.
- 이 문서 · after 사본은 `control-room-patch-canonical-sync.mjs` 의 **언급 래칫 기준선(`MENTION_BASELINE`)에 `role: "reference"` 1항목**으로만 등록된다 — **지문 «복사본(copy)» 목록은 늘리지 않았다**(늘리면 기존 «정확히 N개» 단언이 바뀐다 · 3R 에서 문면을 실제 diff 에 맞췄다). after 사본에도 좌석 증명 래퍼 함수 본문이 들어가지만 편집 두 곳이 래퍼 «밖»이라 지문 `64e900c5` 는 불변이고, 그 불변은 `control-room-patch-apply-hyk474b-collect.test.mjs`(**13칸**)의 wrapper fingerprint 칸이 직접 잰다(이 문서는 그 함수 이름 글자를 쓰지 않는다 · 지문 정본 무변).

## 4. 적용 순서 · 되돌림

1. 이 저장소 라운드 검토 · 병합 → 본체 ff → (그 뒤 ORCH 가) 위 두 단위를 관제실 `dispatch-worker.ps1` 에 적용. **적용 전 백업 필수 · 적용 직전에 라이브 sha 를 위 값과 다시 대조**(다르면 멈추고 상신 — 앵커가 어긋났을 수 있다).
2. 적용 뒤 첫 실 배달 1회: 덮어쓰기 파일이 **없는** 상태에서 화면에 `CAP_SOURCE source=repo … override=ABSENT` 한 줄이 `CAP_ADMITTED` 앞에 뜨고 배달이 이전처럼 도는 것을 확인한다.
3. 덮어쓰기를 실제로 쓰는 것은 별도다(조각 D · ORCH · `concurrency-cap-override.json` 은 이 문서가 만들지 않는다 · 판정 1130 §5).
4. 되돌림: 삽입 3줄 + 변수 2줄을 지우고 `admit` 줄을 원래 문장으로 되돌리면 원상이다(다른 줄을 건드리지 않는다).
5. **저장소 CLI 판본이 조각 A 이전**이면 새 인자를 모르고 usage 에 걸리지 않는 «모르는 인자 무시»로 지나간다(admission-cli 는 모르는 `--키 값` 을 읽어 버린다 · 못 쟀다 -- 적용 전 본체 CLI 판본 확인).

## 5. ⚠️정직 한계 (⛔줄이지 마라)

- ⓐ **이 문서는 적용되지 않았다.** 이 라운드 병합만으로는 어떤 배달도 바뀌지 않는다. 검증된 것 = «문서가 before 사본에서 after 사본을 바이트 그대로 재현한다 · 되돌리면 before 가 된다 · after 사본에서 `admission-cli-admit` 호출이 인자 계약 검사를 통과한다» 까지다. **관제실 실물에 적용해 본 적이 없고 Windows PowerShell 5.1 에서의 동작은 못 쟀다**(시험은 이 기계에서 문자열 · 구조만 본다 · 새 자식 프로세스 0).
- ⓑ ⭐**stderr 병합 위험(〔직접〕 2026-12-11 이 기계 실측)**: 배달기는 `$ErrorActionPreference = "Stop"` 인 채 `admit … 2>&1` 로 부른다. **Windows PowerShell 5.1 은 네이티브 명령이 stderr 에 한 줄이라도 쓰면 `2>&1` 에서 종료 오류로 던진다**(`powershell.exe` 5.1.26100 에서 `& node -e "console.error(2)" 2>&1` → THROWS · PowerShell 7 은 통과). 조각 A 의 CLI 는 덮어쓰기 상태가 `APPLIED`/`ABSENT` 가 아니면 사유 한 줄을 **stderr** 로 낸다(`CAP_SOURCE detail: …`). 따라서 **5.1 로 도는 배달기에서는 «덮어쓰기 파일이 있고 무시되는 상태»(예: EXPIRED · ROOT_UNSET · ROLE_NOT_ORCH)가 배달을 종료 오류로 멈출 수 있다** — 막는 방향(fail-closed)이긴 하지만 의도된 «저장소 값으로 계속»이 아니다. 라이브 배달기가 5.1 인지 7 인지는 **못 쟀다**. 조각 D 적용 상신 때 두 길 중 정한다: ① `admit` 호출 앞뒤로 `$ErrorActionPreference` 를 잠시 `Continue` ② CLI 사유 줄을 stdout 으로 옮기는 별도 조각(조각 A 문면 변경 = 책임자 몫). **이 패치는 둘 다 하지 않았다.**
- ⓒ ⭐**덮어쓰기 파일 · 근거 문서 · 받는함 통지는 전부 ORCH 가 쓸 수 있다** — 위조 방지가 아니다. `written_by.role = ORCH` 도 ORCH 가 적는 글자다. ORCH 가 손댈 수 없는 앵커는 저장소 두 키(`override_ceiling` · `override_max_hours`)뿐이다.
- ⓓ ⭐**하드 링크는 못 가린다**(판정 0620 §3-1). 근거 검사(6R 판 · 판정 1820 §2 · 2020 §1)는 «열린 경로의 위치(realpath)»를 공용 모듈 `scripts/check/path-identity.mjs` 의 위치 + 파일 신원 판정으로 받고 그 위에 «실제 경로끼리 대소문자 그대로 접두 비교» 한 줄을 더해 보므로 보내는함 안에 만든 하드 링크는 안으로 본다. 신원을 못 얻는 파일시스템(ino 0) · 조상 stat 오류 · 시간 초과(2000 ms) · 모듈 예외는 «받지 않음»(사유 줄)이다. 시험이 이 한계를 «받아들인다»로 값 고정했다.
- ⓓ-2 ⭐**7R(판정 2026-12-14 0020 = A) — 근거와 뿌리는 «절대 경로 꼴»이어야 받는다 · 한 번 푼 경로로 «파일인가 · 폴더인가» 를 본다**: 근거 검사 함수는 맨 앞에서 근거와 뿌리가 이 플랫폼의 절대 경로 꼴(Windows = 드라이브 문자 꼴 · 그 밖 = `/` 꼴)이 아니면 거부하고(UNC · `\\?\` · `\\.\` · `/c/…` 꼴 포함 — 공용 모듈이 다른 곳으로 풀 수 있는 꼴이다), 근거에 빈 칸 · `.` · `..` 마디가 있어도 거부하며, «일반 파일인가 · 폴더인가» 는 공용 모듈이 돌려준 실제 경로로 본다. **그러므로 배달기(조각 D)는 `--cap-override-root` 에 드라이브 문자로 시작하는 절대 경로를 적어야 한다**(`\\?\` · UNC · 상대 경로 · `/c/…` 꼴 뿌리는 «REF_OUTSIDE_ROOT» 로 무시된다). 이 패치는 뿌리를 `$JudgeInboxDir` 의 부모로 얻으므로 `$JudgeInboxDir` 가 드라이브 문자 절대 경로여야 올림이 먹는다(라이브 배달기의 그 값이 어떤 꼴인지는 못 쟀다 · 조각 D 상신 때 확인).
- ⓔ **뿌리 인자가 없으면 올림 · 내림 · 같은 값 «전부» 무시된다**(판정 1822 §3-2 · 3R — 2R 판은 내림을 뿌리 없이도 받았다. 관계없는 파일 하나로 최대 12시간 전면 정지가 되는 길을 남기지 않는다 · role · 접두 검사는 내림에도 그대로). 브레이크는 이 패치의 세 플래그를 같이 넘기는 배달기 경로로 늘 쓸 수 있다. 이 패치가 뿌리를 `Split-Path -Parent $JudgeInboxDir` 로 얻으므로, 배달기의 `$JudgeInboxDir` 가 다른 곳을 가리키게 바뀌면 올림이 «조용히 안 먹는다»(ROOT_UNSET 이 아니라 REF_OUTSIDE_ROOT). 이 한계는 CAP_SOURCE 줄이 `override=` 상태로 보여 준다.
- ⓕ 관제실 `통역` 폴더의 `보내는함`/`받는함` 이 **링크(정션)** 여도 «근거 파일의 실제 위치가 진짜 그 폴더 아래»이면 근거는 적용되고, 링크가 **같은 뿌리의 다른 폴더**(반대 폴더 포함) 또는 **뿌리 밖**으로 가면 «진짜 폴더가 아니다»로 무시된다(fail-closed · 4R · 검토 2R P2-b). 예: `받는함` 이 같은 뿌리의 진짜 `보내는함` 으로 가는 링크이면 그 경로로 연 근거로 «내림»은 적용되고(실물이 진짜 `보내는함` 아래 · 검토 탐침 C52), `보내는함` 이 같은 뿌리의 `받는함`·다른 폴더로 가는 링크이면 «올림»은 거부된다(C50 · C51). 라이브 통역 폴더가 링크인지 **못 쟀다**(읽기만 · 이 라운드가 열지 않았다).
- ⓖ 덮어쓰기 근거 표기 중 `\\.\` 접두는 조각 A 의 «`.` 칸 거부»가 먼저 막아 상태 이름이 `REF_UNSAFE_PATH` 가 아니라 `UNRECORDED` 로 보인다(무시되는 점은 같다).

# HYK-513 패치 문서 (런처 · 조각 2 용) — 워커 좌석에 쓰기 훅 «기록만» 싣기

**상태: PROPOSED · 적용 0.** 이 문서는 관제실 라이브 파일을 쓰지 않는다. 적용은 조각 2 이며 **한용 «예» 뒤**에만 한다(책임자 판정 0520 §2: 라이브 표면 신설). 이 PR 을 병합해도 어떤 좌석의 동작도 바뀌지 않는다 — 저장소에 «설정 파일을 만드는 도구» · «그 설정이 실을 그림자 기록기» · «이 문서» 가 생길 뿐이다.

**앞 SHA(고정)** — 원본 = 관제실의 `orca-worker-seat.ps1`(2026-12-13 읽기 전용으로만 열어 해시를 쟀다 · 쓰기 0):

| 파일                   | SHA-256                                                            | 모양                                    |
| ---------------------- | ------------------------------------------------------------------ | --------------------------------------- |
| `orca-worker-seat.ps1` | `b009f9eab4778f61e50455fde8e75765adb027b472008ce2fc23c235b46a76fc` | 231줄 · 줄끝 CRLF 231 · BOM 없음        |
| `orca-worker-seat.cmd` | `b12a19e683103153d0b40c7587ce91b624685fac6c205f7f293780c3c70c6b20` | (이 패치는 건드리지 않음 · 참고용 해시) |

⚠️ 이 SHA 와 다르면(그 사이 다른 패치가 들어갔다면) **아래 앵커 문장을 다시 대조한 뒤에만** 적용한다. 앵커는 줄 번호가 아니라 «본문 문장» 이다.

## 1. 이 패치가 세우는 것

- 새로 뜨는 **claude 좌석**(CODER · REVIEW · VERIFY · PM)에 `--settings <생성 파일>` 을 얹는다. 그 파일의 훅은 **본체 판본**(= 런처의 `$JudgeRoot`, HYK-507) 안 기록기 `scripts/check/worker-hook-shadow.mjs` 하나다 — 워커 워크트리 판본이 아니다(워커가 고칠 수 있고, 옛 워크트리는 파일이 없을 수 있다).
- 기록기는 **기록만** 한다: 쓰기 도구 호출마다 `role-guard` 와 `done-line-write-guard` 가 «내렸을 판정» 을 jsonl 한 줄로 남기고 **늘 종료 0**. 차단은 0(조각 4 · 한용 «예» 뒤).
- 설정 파일 생성이 실패하면 좌석을 띄우지 않는다: `BLOCKED -- SEAT_SETTINGS_FAILED`.
- **codex 좌석은 무동작**: 생성기가 «파일 없음 · 종료 0 · 화면 한 줄» 만 낸다(이 엔진은 설정 파일을 읽지 않는다).
- 떠 있는 좌석은 다시 뜰 때까지 무변. ORCH 좌석 무변(자기 로컬 설정에 가드가 있다).

## 2. 생성기 호출과 생성 파일 (이 저장소 도구 · 시험 고정)

```
node <judge-root>/scripts/supervisor/worker-seat-settings.mjs --role <CODER|REVIEW|VERIFY|PM> --engine <engine> --judge-root <judge-root> --mode shadow --out <file>
```

종료 0 = 파일을 썼거나(claude) 엔진이 설정 파일을 안 읽는다(codex). 종료 1 = 인자 오류 · `--judge-root` 에 훅 스크립트 없음 · 쓰기 실패. 생성 파일(shadow · 역할과 무관하게 같은 내용):

```json
{
  "disableAllHooks": false,
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit|NotebookEdit",
        "hooks": [
          {
            "type": "command",
            "command": "node \"<judge-root>/scripts/check/worker-hook-shadow.mjs\""
          }
        ]
      }
    ]
  }
}
```

(`enforce` 판 = 훅 둘 `node "<judge-root>/scripts/check/role-guard.mjs" || exit 2` · `node "<judge-root>/scripts/check/done-line-write-guard.mjs" || exit 2`. **이 패치는 shadow 만 쓴다.** `|| exit 2` 는 가드가 죽거나 파일이 사라져 종료 1 이 나도 «차단» 으로 읽히게 하려는 것이다 — Claude 는 종료 1 을 비차단 오류로 보고 통과시킨다.)

## 3. 단위 블록 (기계 추출 · 합성 사본 적용 · 되돌림까지 시험으로 고정)

이 절은 «기계가 뽑아 적용하는 단위» 다. 적용 도구 = 이 저장소의 `scripts/check/control-room-patch-apply.mjs`(`--doc <이 문서> --source <원본> --out <결과>` · 앵커는 원문 문장 · 없거나 둘 이상이면 거부 · `--source` 는 읽기만). 이 문서에서 **적용 단위** 는 언어 표지가 `control-room-patch-unit` 인 펜스 둘뿐이고, **되돌림 단위** 는 같은 모양에 언어 표지만 `control-room-patch-revert` 인 펜스 둘이다(도구는 적용 단위만 뽑는다 — 되돌림 단위는 시험이 표지만 바꿔 같은 도구에 넣는다). 시험 = `scripts/supervisor/worker-seat-settings.test.mjs`(합성 런처 사본 · LF · CRLF 두 줄끝 · 적용 → 되돌림 → 바이트 같음).

```text
unit-set: hyk513-seat-hooks-shadow
before_sha256: b009f9eab4778f61e50455fde8e75765adb027b472008ce2fc23c235b46a76fc
switch_env: HARNESS_SEAT_HOOK_TEST_SEAT
switch_default: off
```

**범위 한 줄**: §1 의 «새로 뜨는 claude 좌석에 얹는다» 는 **최종 목표** 문면이다. 이 단위 블록이 만드는 것은 **스위치가 켜진 시험 좌석 1개의 그 한 번의 기동** 뿐이다 — 스위치(`HARNESS_SEAT_HOOK_TEST_SEAT`)가 없으면 블록은 아무것도 하지 않고 claude 명령줄은 **적용 전과 같은 한 줄** 이다. 전 좌석으로 넓히는 것은 시험 좌석 결과를 본 뒤의 별도 결정이다.

**줄끝 실측**: 앞 SHA 의 `orca-worker-seat.ps1` 은 읽기 전용 실측(2026-12-13)으로 **CR 0 · LF 231 · BOM 없음** — LF 파일이다(위 표의 «CRLF 231» 은 틀린 표기). 도구는 CRLF 파일도 같은 앵커로 맞추므로(HYK-472) 어느 쪽이든 적용되고, 시험이 두 줄끝을 모두 돈다.

**절차 (조각 2 · 한용 «예» 뒤 · 관제실 폴더에서 · 위에서 아래로)**

1. 앞 SHA 대조 + 적용 전 원본 보관 — 1줄(SHA 가 다르면 던지고 멈춘다 · 다르면 아래 앵커를 다시 대조한 뒤에만 계속):

```powershell
Copy-Item -LiteralPath .\orca-worker-seat.ps1 -Destination .\orca-worker-seat.ps1.pre-hyk513 -ErrorAction Stop; if ((Get-FileHash -Algorithm SHA256 .\orca-worker-seat.ps1.pre-hyk513).Hash -ne 'B009F9EAB4778F61E50455FDE8E75765ADB027B472008CE2FC23C235B46A76FC') { throw '앞 SHA 불일치 -- 적용하지 마라' }
```

2. 적용(보관본을 읽어 런처 제자리에 쓴다 · 거부되면 아무것도 안 쓴다) + 파싱 검사(`0` 이 나와야 한다):

```powershell
node <본체>/scripts/check/control-room-patch-apply.mjs --doc <본체>/docs/control-room-patches/HYK-513-seat-hook-settings.md --source .\orca-worker-seat.ps1.pre-hyk513 --out .\orca-worker-seat.ps1; $e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path .\orca-worker-seat.ps1), [ref]$null, [ref]$e); $e.Count
```

3. **되돌림 — 1줄**(보관본을 제자리로 복사 · 출력 SHA 가 앞 SHA `B009F9EA…` 와 같아야 한다):

```powershell
Copy-Item -LiteralPath .\orca-worker-seat.ps1.pre-hyk513 -Destination .\orca-worker-seat.ps1 -Force; (Get-FileHash -Algorithm SHA256 .\orca-worker-seat.ps1).Hash
```

4. **시험 좌석 1개에만 켜는 스위치** — 기본 꺼짐. 시험 좌석을 띄우는 «그 한 줄» 의 앞에만 환경변수를 붙인다(예: `$env:HARNESS_SEAT_HOOK_TEST_SEAT='1'; & '<런처>' -Role CODER -Worktree '<경로>' …`). 값이 정확히 `1` 이 아니면 꺼짐이다. 블록은 값을 읽자마자 환경변수를 **지운다** — claude 프로세스와 그 자식으로 새지 않고, 같은 셸에서 다음 기동은 다시 꺼짐이다. (셸 환경에 영구로 걸어 두면 안 된다 — §6.)

**되돌림 단위가 필요한 이유**: 1줄 되돌림은 «보관본이 있을 때» 만 된다. 보관본이 없어졌을 때를 위해 되돌림 단위 둘이 같은 도구로 적용 결과를 앞 SHA 의 원본 바이트로 돌린다(`--doc <되돌림만 담은 문서> --source <적용된 런처>`). 되돌림 단위의 앵커는 적용 단위의 내용과 같은 글자여야 하며, 한 글자라도 어긋나면 도구가 앵커를 못 찾아 거부한다 — 시험이 이 일치를 매번 잡는다.

### 3-1. 적용 단위 A — 좌석 설정 파일 생성 블록 (앵커 A = `$launchRulesCli` · HYK-464 `try { … }` 블록이 끝난 뒤, `if ($Engine -eq "codex") {` 줄 바로 앞)

```control-room-patch-unit
id: hyk513-seat-hooks-block
mode: replace
@@ANCHOR@@
}

if ($Engine -eq "codex") {
@@CONTENT@@
}

# >>> HYK-513 seat hooks (shadow) begin
# HYK-513 조각 2: 시험 좌석 1개에 쓰기 훅 «기록만». 판정 자리 = $JudgeRoot (본체 클론). 되돌리기 = 이 구간 삭제 + 아래 claude 줄 단위 되돌림.
# 기본 꺼짐: 환경변수 HARNESS_SEAT_HOOK_TEST_SEAT 가 정확히 "1" 일 때만 켜진다(그 한 번의 기동). 읽자마자 지워 하위 프로세스로 새지 않게 한다.
$seatHookSwitch = $env:HARNESS_SEAT_HOOK_TEST_SEAT
Remove-Item Env:HARNESS_SEAT_HOOK_TEST_SEAT -ErrorAction SilentlyContinue
$seatSettingsPath = $null
if ($seatHookSwitch -eq "1") {
  $seatSettingsCli = Get-JudgeCli "scripts/supervisor/worker-seat-settings.mjs"
  $seatSettingsDir = Join-Path $PSScriptRoot "seat-settings"
  New-Item -ItemType Directory -Force -Path $seatSettingsDir | Out-Null
  $seatSettingsOut = Join-Path $seatSettingsDir ("{0}-{1}.json" -f $Role, $PID)
  $global:LASTEXITCODE = 1
  $seatSettingsMsg = (& node $seatSettingsCli --role $Role --engine $Engine --judge-root $JudgeRoot --mode shadow --out $seatSettingsOut 2>&1) -join " | "
  $seatSettingsRc = $LASTEXITCODE
  if ($seatSettingsRc -ne 0) {
    Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED rc=$seatSettingsRc ($seatSettingsMsg) -- 좌석을 띄우지 않습니다."
    exit 3
  }
  Write-Host "[$Role seat] $seatSettingsMsg"
  if ($Engine -ne "codex") {
    # 스위치를 켠 claude 좌석인데 설정 파일이 없거나 기록기 훅이 안 들어 있으면 좌석을 띄우지 않는다.
    if (-not (Test-Path -LiteralPath $seatSettingsOut) -or -not (Select-String -LiteralPath $seatSettingsOut -SimpleMatch "worker-hook-shadow.mjs" -Quiet)) {
      Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED (설정 파일이 없거나 기록기 훅이 없습니다: $seatSettingsOut) -- 좌석을 띄우지 않습니다."
      exit 3
    }
    $seatSettingsPath = $seatSettingsOut
    $env:HARNESS_HOOK_SHADOW_LOG = Join-Path $PSScriptRoot "worker-hook-shadow.jsonl"
  }
}
# <<< HYK-513 seat hooks (shadow) end

if ($Engine -eq "codex") {
@@END@@
```

### 3-2. 적용 단위 B — claude 줄 (앵커 B = claude 분기의 마지막 줄 + 닫는 `}`)

`--settings` 는 `--append-system-prompt` **앞** 에 둔다(읽기 명령이 명령줄 앞부분만 보기 때문). 스위치가 꺼져 있으면(`$seatSettingsPath` 가 `$null`) 아래 `else` 의 줄이 실행되며, 이 줄은 적용 전 줄과 **글자 그대로 같다**. codex 분기는 이 블록이 건드리지 않는다 — 단위 A 는 codex 에서도 돌 수 있지만(스위치가 켜졌을 때) 생성기는 파일을 만들지 않고 화면 한 줄(`… no file written, seat hooks 0`)만 내고 `$seatSettingsPath` 는 `$null` 로 남는다.

```control-room-patch-unit
id: hyk513-seat-hooks-claude-line
mode: replace
@@ANCHOR@@
  claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --append-system-prompt $rule
}
@@CONTENT@@
  # >>> HYK-513 seat hooks (shadow) claude-line begin
  if ($seatSettingsPath) {
    claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --settings $seatSettingsPath --append-system-prompt $rule
  } else {
    claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --append-system-prompt $rule
  }
  # <<< HYK-513 seat hooks (shadow) claude-line end
}
@@END@@
```

### 3-3. 되돌림 단위 (보관본이 없을 때 · 앵커 = 위 적용 단위의 내용 · 내용 = 위 적용 단위의 앵커)

```control-room-patch-revert
id: hyk513-seat-hooks-block-revert
mode: replace
@@ANCHOR@@
}

# >>> HYK-513 seat hooks (shadow) begin
# HYK-513 조각 2: 시험 좌석 1개에 쓰기 훅 «기록만». 판정 자리 = $JudgeRoot (본체 클론). 되돌리기 = 이 구간 삭제 + 아래 claude 줄 단위 되돌림.
# 기본 꺼짐: 환경변수 HARNESS_SEAT_HOOK_TEST_SEAT 가 정확히 "1" 일 때만 켜진다(그 한 번의 기동). 읽자마자 지워 하위 프로세스로 새지 않게 한다.
$seatHookSwitch = $env:HARNESS_SEAT_HOOK_TEST_SEAT
Remove-Item Env:HARNESS_SEAT_HOOK_TEST_SEAT -ErrorAction SilentlyContinue
$seatSettingsPath = $null
if ($seatHookSwitch -eq "1") {
  $seatSettingsCli = Get-JudgeCli "scripts/supervisor/worker-seat-settings.mjs"
  $seatSettingsDir = Join-Path $PSScriptRoot "seat-settings"
  New-Item -ItemType Directory -Force -Path $seatSettingsDir | Out-Null
  $seatSettingsOut = Join-Path $seatSettingsDir ("{0}-{1}.json" -f $Role, $PID)
  $global:LASTEXITCODE = 1
  $seatSettingsMsg = (& node $seatSettingsCli --role $Role --engine $Engine --judge-root $JudgeRoot --mode shadow --out $seatSettingsOut 2>&1) -join " | "
  $seatSettingsRc = $LASTEXITCODE
  if ($seatSettingsRc -ne 0) {
    Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED rc=$seatSettingsRc ($seatSettingsMsg) -- 좌석을 띄우지 않습니다."
    exit 3
  }
  Write-Host "[$Role seat] $seatSettingsMsg"
  if ($Engine -ne "codex") {
    # 스위치를 켠 claude 좌석인데 설정 파일이 없거나 기록기 훅이 안 들어 있으면 좌석을 띄우지 않는다.
    if (-not (Test-Path -LiteralPath $seatSettingsOut) -or -not (Select-String -LiteralPath $seatSettingsOut -SimpleMatch "worker-hook-shadow.mjs" -Quiet)) {
      Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED (설정 파일이 없거나 기록기 훅이 없습니다: $seatSettingsOut) -- 좌석을 띄우지 않습니다."
      exit 3
    }
    $seatSettingsPath = $seatSettingsOut
    $env:HARNESS_HOOK_SHADOW_LOG = Join-Path $PSScriptRoot "worker-hook-shadow.jsonl"
  }
}
# <<< HYK-513 seat hooks (shadow) end

if ($Engine -eq "codex") {
@@CONTENT@@
}

if ($Engine -eq "codex") {
@@END@@
```

```control-room-patch-revert
id: hyk513-seat-hooks-claude-line-revert
mode: replace
@@ANCHOR@@
  # >>> HYK-513 seat hooks (shadow) claude-line begin
  if ($seatSettingsPath) {
    claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --settings $seatSettingsPath --append-system-prompt $rule
  } else {
    claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --append-system-prompt $rule
  }
  # <<< HYK-513 seat hooks (shadow) claude-line end
}
@@CONTENT@@
  claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --append-system-prompt $rule
}
@@END@@
```

## 4. 그림자 기록기 표 (조각 2 상신 재료 · 값은 시험과 실측으로 고정)

| 항목                           | 값                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 켜는 env                       | `HARNESS_HOOK_SHADOW_LOG` = 기록할 jsonl 파일 경로(런처가 건다)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 기록 자리 기본값               | **없음 = 기록 0**(env 가 없거나 빈 문자열이면 판정도 쓰기도 하지 않는다) · ⭐**절대 경로만 받는다**(상대 · `C:x` 드라이브 상대 · `~` 시작 · `\x` 는 판정도 쓰기도 없이 stderr 한 줄 · 종료 0 — 상대 경로는 훅 cwd = 워커 워크트리 안에 파일을 만든다)                                                                                                                                                                                                                                   |
| 1줄 필드                       | `v` · `ts`(UTC ISO) · `mode`(`shadow`) · `outcome`(`judged`/`error`) · `role` · `tool` · `path` · `verdict`(`allow`/`deny`) · `v1_exit`(0/2) · `deny_by` · `role_guard{ok,code,reason,warn}` · `done_line{ok,code,reason}` · 오류 줄 = `error_code`                                                                                                                                                                                                                                     |
| 저장하지 않는 것               | 쓴 **내용** (도구 입력의 `content`/`new_string` 등) — 경로(512자까지)와 판정만                                                                                                                                                                                                                                                                                                                                                                                                          |
| 크기 상한                      | 파일이 5 MiB(5242880 바이트) 이상이면 그 호출의 기록을 건너뛰고 stderr 에 한 줄(상한은 쓰기 «전» 에 확인 — 마지막 줄 하나만큼 넘을 수 있다)                                                                                                                                                                                                                                                                                                                                             |
| 지우는 법                      | env 가 가리키는 파일을 삭제(다음 호출이 새로 만든다) · 끄기 = 스위치(`HARNESS_SEAT_HOOK_TEST_SEAT`)를 안 주면 꺼짐(기본) · 완전 철회 = §5                                                                                                                                                                                                                                                                                                                                               |
| 실측 지연(합성)                | 기록기 1회 = 중앙값 **70.3 ms**(최소 65.8 · 90백분위 77.1 · 최대 86.5 · N=60) · env 없이 = 44.3 ms · 빈 `node -e ""` = 39.2 ms (이 기계 · 합성 저장소 · Windows · node v26). 기록기가 얹는 비용은 빈 node 대비 약 +31 ms                                                                                                                                                                                                                                                                |
| 기록기 프로세스 **안** 의 오류 | 종료 0 · stdout 0 (stdin 깨짐 → `STDIN_UNPARSEABLE` 줄 · 가드 모듈 import 실패 → `GUARD_IMPORT_FAILED` 줄 · 판정 함수 예외 → `JUDGE_THREW` 줄 · 기록 불가 · 상한 · 절대 경로 아님 → stderr 한 줄)                                                                                                                                                                                                                                                                                       |
| 기록기 프로세스 **밖** 의 오류 | `node` 가 PATH 에 없음 · 기록기 파일이 없거나 문법이 깨져 시작도 못 함 → **종료 1**(비차단). Claude 는 종료 2 만 막고 1 은 «비차단 훅 오류» 로 보므로 도구 호출은 그대로 진행되고 오류 한 줄만 보인다 — 이 해석은 `worker-seat-settings.mjs` 머리말의 서술이고 Claude 본체가 훅을 부르는 경로로는 **〔못 쟀다〕**(조각 3 실물 1회에서 처음 잰다)                                                                                                                                        |
| 좌석 설정 파일 평시 정리(P2-4) | 어느 쪽 = **생성기**(`worker-seat-settings.mjs`). 언제 = 좌석 기동마다 새 파일을 쓸 때. 무엇 = 새 파일과 **같은 폴더**의 이름이 정확히 `^(CODER\|REVIEW\|VERIFY\|PM)-<숫자>.json$` 인 **정규 파일** 중 수정 시각이 **14일 초과** 인 것(링크 · 폴더 · 다른 이름 · 하위 폴더 · 다른 폴더 무접촉). 새 파일의 이름이 그 꼴이 아니면(`--out` 을 다른 이름으로 준 경우) 아무것도 지우지 않는다. 지운 개수가 0 보다 크면 화면 한 줄을 더 낸다. 정리 문제는 종료 코드 · 좌석 기동에 영향이 없다 |

## 5. 되돌리는 법

1. **런처 되돌림 = §3 절차 3 의 1줄**(적용 직전 보관한 `orca-worker-seat.ps1.pre-hyk513` 을 제자리로 복사 · 출력 SHA 가 앞 SHA `B009F9EA…` 와 같아야 한다). 보관본이 없으면 §3-3 의 되돌림 단위 둘을 같은 적용 도구에 넣는다(`--source` = 적용된 런처 · 결과 SHA 가 앞 SHA 와 같아야 한다 — 같지 않으면 그 사이 다른 패치가 들어간 것이니 손으로 `>>> HYK-513 seat hooks (shadow) begin … end` 구간과 claude-line 구간을 지운다).
2. 관제실의 `seat-settings\` 폴더와 `worker-hook-shadow.jsonl` 을 지운다(좌석이 쓰던 설정 파일은 이미 떠 있는 좌석이 읽은 뒤라 지워도 그 좌석은 무변 — 읽는 시점은 〔못 쟀다〕, §6).
3. **스위치만 끄고 싶으면** 환경변수를 안 주면 된다(기본 꺼짐) — 블록은 그대로 두어도 claude 명령줄은 적용 전과 같다.
4. **떠 있는 좌석은 1·2·3 과 무관하게 다시 뜰 때까지 기존 상태 그대로다.**

## 6. 정직 한계

**열리는 쪽(훅이 보는 것)**

- 새로 뜨는 claude 워커 좌석의 Edit · Write · MultiEdit · NotebookEdit 도구 호출 — 그 좌석 안에서 «이 쓰기를 enforce 훅이 막았을까» 가 jsonl 로 남는다.

**닫히는 쪽(훅이 못 보는 것)**

- **Claude 전용**: codex 좌석은 설정 파일을 읽지 않아 0.
- **셸로 하는 쓰기**(`echo >` · `Set-Content` · `git` · node 스크립트)는 못 본다. 쓰기 도구만 본다.
- **같은 워크트리 안만**: role-guard 는 훅 cwd 의 git 뿌리 밖 경로를 규제하지 않는다(`outside the repo root; not regulated`). 다른 워크트리 · 본체 · 관제실 쓰기는 «허용» 으로 기록될 뿐이다.
- **같은 권한의 행위자**(워커 자신 포함)는 런처 · 생성 파일 · 기록 파일 · 본체 가드를 바꿀 수 있다 — OS 층의 막이 없다.
- **런처를 거치지 않고 뜬 좌석** = 훅 0(좌석 읽기 명령에서 `settings=NONE` 으로만 드러난다).
- **`--settings` 층 훅이 다른 층(사용자 설정의 UserPromptSubmit · Stop 등)과 «병합» 되는지**는 미문서다 — 조각 3(실물 1회)에서 처음 잰다. 이 PR 시험은 합성 명령 문자열을 쉘로 띄워 본 것이지 Claude 본체가 훅을 부르는 경로는 아니다.
- **알려진 위험 R1**: REVIEW · VERIFY 가 자기 워크트리 안에 «탐침 파일» 을 Write 로 만들면 role-guard 가 거부한다(enforce 가 되면 정당 행위가 막힌다). 시험 표에 별도 칸으로 박아 두었다(`R01` · `R02`). R2 · R3(pm-guard 임시 폴더 · 메모리 폴더 거부)는 pm-guard 가 이 조각 묶음 밖이라 아직 재지 않았다.
- 시험은 **합성 저장소 + 합성 관제실**만 쓴다 — 실제 이력 재생(대조 2)과 실제 좌석 그림자(대조 3)는 조각 2 이후 몫이고 이 PR 에서 **못 쟀다**.
- **P2-3(변이 M10 생존)** — 기록기 안의 프로세스 수준 처리기(`uncaughtException` · `unhandledRejection` → 종료 0)는 «시험 밖 방어층» 이다: 시험이 그 두 줄을 지워도(변이 M10) 빨개지지 않는다(그 줄에 닿는 입력을 시험이 만들지 못한다). 기록기 코드에는 남아 있지만 시험이 지켜 주는 것은 아니다.
- **단위 블록의 시험은 합성 런처 사본에서만 돌았다** — 실제 `orca-worker-seat.ps1` 에 적용해 본 적도, 실제 PowerShell 로 블록을 실행해 본 적도, 파싱 검사(§3 절차 2)를 돌려 본 적도 **없다**(이 PR · Linux 아님 · pwsh 호출 0). 합성 사본은 앵커 줄만 실물과 같게 흉내낸 것이라 «실물의 다른 곳에 앵커가 우연히 또 있는가» 는 앞 SHA 가 같을 때만 안전하다(SHA 가 다르면 도구가 앵커를 못 찾거나 둘 이상 찾아 거부한다 — 이 거부는 시험이 잡는다).
- **스위치의 한계**: 환경변수는 «그 한 번의 기동» 에만 붙여야 한다. 셸 환경에 영구로 걸면 그 셸에서 뜨는 첫 좌석만 켜지고(블록이 읽자마자 지운다) 그 다음은 꺼지지만, 같은 셸 안에서 다시 걸면 또 켜진다. 스위치를 «누가 걸었는지» 는 기록되지 않는다(같은 권한의 행위자 한계와 같다). 값이 `1` 이 아니면(`true` · `yes`) 꺼진 것으로 읽는다 — 켜려다 안 켜진 쪽이 실패 방향이다.
- **평시 정리의 한계(P2-4)**: ① 14일은 근거 있는 측정값이 아니라 «한 좌석 수명(시간 단위) 보다 충분히 길고 파일은 수백 바이트라 쌓여도 해가 작다» 는 판단으로 고른 상한이다. 하루에 좌석이 몇 번 뜨는지 · 파일이 실제로 몇 개 쌓이는지는 **〔못 쟀다〕**. ② 14일 넘게 살아 있는 좌석의 설정 파일을 지울 수 있다 — Claude 가 `--settings` 파일을 기동 때만 읽는지 매번 다시 읽는지는 **〔못 쟀다〕**(시험 좌석은 시간 단위라 부딪히지 않을 것이라는 추론). ③ 정리는 **다음 기동 때** 일어난다 — 기동이 끊기면 마지막 파일들이 남는다. ④ 지우는 대상은 생성기가 새 파일을 쓴 그 폴더뿐이다. 런처를 거치지 않고 `--out` 을 다른 폴더 · 다른 이름으로 준 호출은 정리하지 않는다. ⑤ `worker-hook-shadow.jsonl` 은 정리 대상이 아니다(5 MiB 상한에서 기록이 멈출 뿐 — 지우는 법은 §4).
- **Linux · Node 20(CI)**: 이 기계의 Node 는 v26 하나이고 Linux 실행 · Node 20 실행은 이 PR 에서 **못 쟀다** — 읽기 · 흉내로만(절대 경로 판정은 플랫폼 리터럴이라 Node 판에 기대지 않고, 시험은 Windows · POSIX 기대값을 각각 손으로 적어 두었다).

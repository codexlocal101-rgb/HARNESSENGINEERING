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

## 3. 제안 패치 문면 (기계 추출 단위 아님 · 조각 2 에서 단위 블록으로 다시 쓴다)

**앵커 A** — `$launchRulesCli` 블록이 끝난 뒤, 좌석 등록부(`HYK-464`) `try { … }` 블록이 끝난 바로 뒤, `if ($Engine -eq "codex") {` 줄 **앞** 에 삽입:

```powershell
# >>> HYK-513 seat hooks (shadow) begin
# HYK-513 조각 2 (한용 «예» 뒤 적용): 새 claude 좌석에 쓰기 훅 «기록만». 판정 자리 = $JudgeRoot (본체 클론). 되돌리기 = 이 구간 삭제.
$seatSettingsPath = $null
$seatSettingsCli = Get-JudgeCli "scripts/supervisor/worker-seat-settings.mjs"
$seatSettingsDir = Join-Path $PSScriptRoot "seat-settings"
New-Item -ItemType Directory -Force -Path $seatSettingsDir | Out-Null
$seatSettingsOut = Join-Path $seatSettingsDir ("{0}-{1}.json" -f $Role, $PID)
$seatSettingsMsg = (& node $seatSettingsCli --role $Role --engine $Engine --judge-root $JudgeRoot --mode shadow --out $seatSettingsOut 2>&1) -join " | "
$seatSettingsRc = $LASTEXITCODE
if ($seatSettingsRc -ne 0) {
  Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED rc=$seatSettingsRc ($seatSettingsMsg) -- 좌석을 띄우지 않습니다."
  exit 3
}
Write-Host "[$Role seat] $seatSettingsMsg"
if (Test-Path -LiteralPath $seatSettingsOut) {
  # 생성기가 «파일을 썼다» 고 했는데 기록기 훅이 안 들어 있으면 좌석을 띄우지 않는다.
  if (-not (Select-String -LiteralPath $seatSettingsOut -SimpleMatch "worker-hook-shadow.mjs" -Quiet)) {
    Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED (생성 파일에 기록기 훅이 없습니다: $seatSettingsOut) -- 좌석을 띄우지 않습니다."
    exit 3
  }
  $seatSettingsPath = $seatSettingsOut
  $env:HARNESS_HOOK_SHADOW_LOG = Join-Path $PSScriptRoot "worker-hook-shadow.jsonl"
}
# <<< HYK-513 seat hooks (shadow) end
```

**앵커 B** — claude 분기의 마지막 줄(`--append-system-prompt $rule` 로 끝나는 `claude --model …` 한 줄)을 아래로 바꾼다. `--settings` 는 `--append-system-prompt` **앞** 에 둔다(읽기 명령이 명령줄 앞부분만 보기 때문):

```powershell
if ($seatSettingsPath) {
  claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --settings $seatSettingsPath --append-system-prompt $rule
} else {
  Write-Host "[$Role seat] BLOCKED -- SEAT_SETTINGS_FAILED (claude 분기인데 설정 파일이 없습니다) -- 좌석을 띄우지 않습니다."
  exit 3
}
```

**codex 분기** — 위 앵커 A 가 codex 에서도 돌지만 생성기는 파일을 만들지 않고 화면 한 줄(`… no file written, seat hooks 0`)만 낸다. `$seatSettingsPath` 는 `$null` 로 남아 codex 명령줄은 무변이다. (codex 분기에 훅을 «싣지 않는» 것이 정직한 상태다 — 아래 §6.)

## 4. 그림자 기록기 표 (조각 2 상신 재료 · 값은 시험과 실측으로 고정)

| 항목             | 값                                                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 켜는 env         | `HARNESS_HOOK_SHADOW_LOG` = 기록할 jsonl 파일 경로(런처가 건다)                                                                                                                                                                                     |
| 기록 자리 기본값 | **없음 = 기록 0**(env 가 없거나 빈 문자열이면 판정도 쓰기도 하지 않는다)                                                                                                                                                                            |
| 1줄 필드         | `v` · `ts`(UTC ISO) · `mode`(`shadow`) · `outcome`(`judged`/`error`) · `role` · `tool` · `path` · `verdict`(`allow`/`deny`) · `v1_exit`(0/2) · `deny_by` · `role_guard{ok,code,reason,warn}` · `done_line{ok,code,reason}` · 오류 줄 = `error_code` |
| 저장하지 않는 것 | 쓴 **내용** (도구 입력의 `content`/`new_string` 등) — 경로(512자까지)와 판정만                                                                                                                                                                      |
| 크기 상한        | 파일이 5 MiB(5242880 바이트) 이상이면 그 호출의 기록을 건너뛰고 stderr 에 한 줄(상한은 쓰기 «전» 에 확인 — 마지막 줄 하나만큼 넘을 수 있다)                                                                                                         |
| 지우는 법        | env 가 가리키는 파일을 삭제(다음 호출이 새로 만든다) · 끄기 = 런처에서 `HARNESS_HOOK_SHADOW_LOG` 줄 삭제 · 완전 철회 = §5                                                                                                                           |
| 실측 지연(합성)  | 기록기 1회 = 중앙값 **70.3 ms**(최소 65.8 · 90백분위 77.1 · 최대 86.5 · N=60) · env 없이 = 44.3 ms · 빈 `node -e ""` = 39.2 ms (이 기계 · 합성 저장소 · Windows · node v26). 기록기가 얹는 비용은 빈 node 대비 약 +31 ms                            |
| 어떤 오류에도    | 종료 0 · stdout 0 (stdin 깨짐 → `STDIN_UNPARSEABLE` 줄 · 가드 모듈 import 실패 → `GUARD_IMPORT_FAILED` 줄 · 판정 함수 예외 → `JUDGE_THREW` 줄 · 기록 불가 → stderr 한 줄)                                                                           |

## 5. 되돌리는 법

1. 런처의 `>>> HYK-513 seat hooks (shadow) begin … end` 구간을 지우고 앵커 B 의 `claude …` 줄을 `--settings $seatSettingsPath` 없는 원래 한 줄로 되돌린다 — 또는 적용 직전 원본을 앞 SHA(위 표)와 함께 보관했다가 제자리로 복사 1줄.
2. 관제실의 `seat-settings\` 폴더와 `worker-hook-shadow.jsonl` 을 지운다(좌석이 쓰던 설정 파일은 이미 떠 있는 좌석이 읽은 뒤라 지워도 그 좌석은 무변).
3. **떠 있는 좌석은 1·2 와 무관하게 다시 뜰 때까지 기존 상태 그대로다.**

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

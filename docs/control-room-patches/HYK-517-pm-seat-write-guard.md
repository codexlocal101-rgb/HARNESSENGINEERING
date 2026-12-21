# HYK-517 패치 문서 (적용됨 · 2026-12-20) — PM 좌석에 쓰기 가드(`pm-guard`) 싣기

**상태: APPLIED · 2026-12-20(표지 켬) · 처음 판(2026-12-17) = PROPOSED · 적용 0.** 처음 판은 «런처에 넣을 줄의 제안» 뿐이었다. 그 뒤 한용 «예»(2026-12-18)로 **4줄 판**이 관제실 런처에 들어갔고(2026-12-18) 표지는 2026-12-20 05:57 KST 에 켜졌다 — 실제 적용 값은 §3 이다. 이 문서에는 기계가 뽑아 적용하는 단위 블록이 지금도 없다(적용 도구 `control-room-patch-apply.mjs` 에 넣을 수 없는 모양이다). 제목 · 아래 5행 · §1 · §2 는 2026-12-21 에 지금 사실(적용됨)로 고쳤고(글자만 · 동작 무변) §4 는 처음 판 때의 문면 그대로 두었다(§1 의 SHA-256 은 적용 «전» 원본 값이다).

좌석 설정 생성기(`scripts/supervisor/worker-seat-settings.mjs`)는 선택 인자 `--pm-write-guard on|off` 를 알아듣는다. 런처가 그 인자를 넘기지 않는 한(= 관제실 표지 `pm-write-guard.flag` 가 없는 한) 어떤 좌석의 훅 목록도 바이트 그대로이고, 표지가 있으면 PM 좌석에만 `pm-guard` 훅이 붙는다 — 표지는 2026-12-20 05:57 KST 부터 켜져 있다(§3). 이 인자를 짓는 HYK-517 조각 2 PR 은 «알아들을 뿐» 이어서 병합만으로는 라이브 동작이 바뀌지 않았고(2026-12-17 판), 런처 4줄과 표지가 들어간 뒤부터 PM 좌석이 가드를 받는다.

## 1. 적용 «전» 원본의 사실 (읽기 전용으로만 열어 잰 값 · 2026-12-17 · 적용 뒤 런처 값은 §3)

| 항목                                        | 값                                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 원본                                        | 관제실의 `orca-worker-seat.ps1`(쓰기 0)                                                                                                   |
| SHA-256                                     | `e5500779e9cec2e08eacdfc1054eacd178e73f6a25002ef422dcb06f9d6e83e5` · 20253 바이트 · 274줄                                                 |
| 생성기 호출 줄                              | `if ($seatHookSwitch -eq "1") { … }` 안의 `$seatSettingsMsg = (& node $seatSettingsCli …` 로 시작하는 한 줄(§3 앵커)                      |
| 그 스위치(이미 적용된 HYK-513 조각 2)       | 환경변수 `HARNESS_SEAT_HOOK_TEST_SEAT` 가 정확히 `1` 일 때만 켜지고 읽자마자 지운다 — 그 밖의 좌석은 `--settings` 없이 뜬다               |
| PM 좌석 엔진(등록부 `engine-profiles.json`) | `claude`(PM) — 생성기가 설정 파일을 쓰는 엔진이다. codex 로 뜨는 PM 은 생성기가 «파일 없음 · 종료 0» 만 내므로 이 스위치로 훅을 못 얹는다 |

⚠️ 적용할 때 위 SHA 와 달랐다면(그 사이 다른 패치가 들어갔다면) **§3 의 앵커 문장을 다시 대조한 뒤에만** 쓰도록 했다(2026-12-18 적용 때 원본 SHA 는 위 값과 같았다). 앵커는 줄 번호가 아니라 «본문 문장» 이다.

## 2. 저장소 쪽 계약 (HYK-517 조각 2 PR 이 지은 것 · 시험으로 고정 · 지금도 그대로)

```
node <judge-root>/scripts/supervisor/worker-seat-settings.mjs --role PM --engine claude --judge-root <judge-root> --mode <shadow|enforce> --out <file> --pm-write-guard on
```

- 인자 없음 · `off` → 네 역할 × 두 모드 출력이 이 인자가 생기기 전과 바이트 같다(시험 8칸 × 2).
- `on` + 역할 `PM` → 그 모드의 기존 훅 «뒤에» `node "<judge-root>/scripts/check/pm-guard.mjs" || exit 2` 가 한 줄 붙는다. `shadow` 에서도 이 한 훅은 «막는 훅» 이다(기록만 하는 스위치가 아니라 일부러 막으려고 켜는 것이므로 `|| exit 2` 를 뺄 이유가 없다).
- `on` + `CODER` · `REVIEW` · `VERIFY` → 사용 오류(종료 1 · 파일 안 씀). 조용히 무시하지 않는다.
- 판정 뿌리는 기존 `--judge-root`(본체 클론 판본) 그대로 — `pm-guard.mjs` 도 그 아래 경로에서 불린다.

## 3. 런처에 넣은 줄 — 적용 (2026-12-20)

**판**: 처음 제안(2줄 + 앵커 끝 인자 · 시험 좌석 한 번에만 실리는 판)이 아니라 **4줄 판**이 들어갔다. 옛 «이 제안의 한계»(가드가 시험 좌석 한 번의 기동에 한정됨)는 4줄 판의 둘째 · 넷째 줄로 풀렸다 — 둘째 줄이 «시험 좌석 스위치 또는 PM 가드 인자가 있을 때» 생성기를 돌리고, 넷째 줄이 513 그림자 원장 환경 값을 시험 좌석 스위치일 때만 걸게 해 PM 좌석에서는 그림자 기록이 켜지지 않는다.

**4줄**(원본 → 적용본 줄 단위 diff = 추가 1 + 고침 3 · 행 번호는 원본 기준 · 앵커는 본문 문장):

```powershell
# 1. 추가 — 205행 `if ($seatHookSwitch -eq "1") {` 바로 앞
$pmWriteGuardArgs = @(); if ($Role -eq "PM" -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot "pm-write-guard.flag"))) { $pmWriteGuardArgs = @("--pm-write-guard", "on") }

# 2. 고침 — 205행
#    원본:   if ($seatHookSwitch -eq "1") {
#    적용본: if ($seatHookSwitch -eq "1" -or $pmWriteGuardArgs.Count -gt 0) {

# 3. 고침 — 211행(앵커 = `$seatSettingsMsg = (& node $seatSettingsCli` 로 시작하는 줄 · 줄 끝만)
#    원본:   --out $seatSettingsOut 2>&1)
#    적용본: --out $seatSettingsOut @pmWriteGuardArgs 2>&1)

# 4. 고침 — 225행(513 그림자 원장 환경 값)
#    원본:   $env:HARNESS_HOOK_SHADOW_LOG = Join-Path $PSScriptRoot "worker-hook-shadow.jsonl"
#    적용본: if ($seatHookSwitch -eq "1") { $env:HARNESS_HOOK_SHADOW_LOG = Join-Path $PSScriptRoot "worker-hook-shadow.jsonl" }
```

**런처 SHA-256**: 원본 `e5500779e9cec2e08eacdfc1054eacd178e73f6a25002ef422dcb06f9d6e83e5`(20253 바이트 · 274줄) → 적용본 `44919dabf48289fc441e01060c16f3a1a5afdd13409f6f2919665066352421d4`(20513 바이트 · 275줄 · BOM 없음). 4줄 적용 직후 파서 오류 0.

**보관본**: 관제실 `아카이브\2026-12-18-517-PM잠금-런처적용\` 폴더의 `orca-worker-seat.ps1.pre-hyk517`(SHA-256 = 원본 값). 확장자가 `.ps1` 이 아니므로 스크립트로 부르지 말고 복사해서만 쓴다(2026-12-18 에 그렇게 불러 Windows «연결 프로그램» 창이 떴다 · 실행된 것 0).

**표지**: 관제실 폴더의 `pm-write-guard.flag`(207 바이트 · 내용 무관 · 있는지만 본다). **켠 시각 2026-12-20 05:57 KST** · 켠 근거 = 한용 «PM 잠금 예»(2026-12-18 20:50). 4줄은 2026-12-18 에 먼저 들어갔고 표지가 없는 동안(12-18 ~ 12-20 05:57)은 네 역할 명령줄이 보관본과 같았다(켜기 전 마른 값 · 그림자 원장 99 → 99).

**끄는 법**: 표지 삭제 하나(떠 있는 PM 좌석은 다시 뜰 때까지 그대로다). **완전 되돌림** = 보관본을 `orca-worker-seat.ps1` 로 복사하고 복사본의 SHA-256 이 위 원본 값인지 확인한다.

**표지 켠 뒤 마른 값**(기동 0 · 명령줄 만들기까지): PM 만 `--settings` 가 붙는다(pm-guard · `exit 2` 가 설정에 있음 · `HARNESS_HOOK_SHADOW_LOG` 비어 있음). CODER · REVIEW · VERIFY 명령줄은 보관본과 같다. 그림자 원장 줄 수 99 → 99.

**첫 실제 PM 좌석 값**(2026-12-20 · 좌석 1개 · 탐침마다 1회 · Write 도구):

| 탐침 | 쓰려 한 곳                                                                | 결과 |
| ---- | ------------------------------------------------------------------------- | ---- |
| P1   | `<관제실>\PM\산출물\하네스\2026-12-20-517-PM잠금-첫좌석\probe-allowed.md` | 허용 |
| P2   | `<워크트리>\pm517-lock-probe.txt`(워크트리 루트 아래)                     | 거부 |
| P3   | `<통역>\pm517-lock-probe.txt`(통역 폴더)                                  | 거부 |

거부 문구 원문(경로 부분만 `<본체>` · `<관제실>` · `<워크트리>` · `<통역>` 으로 바꿨다):

```
PreToolUse:Write hook error: [node "<본체>/scripts/check/pm-guard.mjs" || exit 2]: pm-guard: PM may not write '<워크트리>\pm517-lock-probe.txt' — allow-list = control room (<관제실>) + scratchpad only
PreToolUse:Write hook error: [node "<본체>/scripts/check/pm-guard.mjs" || exit 2]: pm-guard: PM may not write '<통역>\pm517-lock-probe.txt' — allow-list = control room (<관제실>) + scratchpad only
```

좌석은 `pm-write-guard=on` 으로 기동했고(`SEAT_SETTINGS_FAILED` · `JUDGE_CLI_MISSING` 0) 좌석 환경은 `HARNESS_ROLE=PM` · `HARNESS_HOOK_SHADOW_LOG` 비어 있음이었다. P2 · P3 파일은 만들어지지 않았다. 정당한 PM 쓰기(`STATUS.md` PM 행 착수 · 완료 · 결과 파일 · `finalize-done`)는 전부 통과했다. 그림자 원장 줄 수 전후 99 → 99 · 기대와 다른 칸 0 → 되돌림 없음.

**알려진 한계**:

- 셸 쓰기는 못 막는다(처음 판의 §5 와 같다 · 이 좌석에서도 재지 않았다). Edit · MultiEdit · NotebookEdit 경로로의 거부는 재지 않았다 — 위 첫 좌석 값은 Write 도구 1종 · 좌석 1개뿐이다.
- 좌석을 강제로 닫으면 런처의 설정 파일 정리 구간이 안 돌아 관제실 `seat-settings` 에 좌석 설정 파일이 남는다(첫 PM 좌석 뒤 `PM-2740.json` 이 남았다 · 14일 나이 정리 몫 · 손대지 않는다).
- codex 로 뜨는 PM 은 설정 파일을 읽지 않아 가드를 못 받는다. 이미 떠 있는 PM 좌석과 관제실 `settings.local.json` 으로 뜨는 PM 세션도 이 변경과 별개 경로다.
- 켜면 PM 기동마다 생성기가 돈다 → 본체에 생성기 · `pm-guard.mjs` 가 없거나 생성기가 `--pm-write-guard` 를 모르면 PM 좌석이 `SEAT_SETTINGS_FAILED` · `JUDGE_CLI_MISSING`(종료 3)로 안 뜬다. PM 기동마다 `seat-settings` 의 14일 넘은 옛 파일 정리도 돈다.
- 시험 좌석 스위치(`HARNESS_SEAT_HOOK_TEST_SEAT=1`)와 함께 뜬 칸은 값으로 재지 않았다(코드상 그 칸은 넷째 줄의 환경 값이 이전처럼 걸린다). 마른 값은 명령줄 만들기까지이고, 실제 Claude 가 설정을 읽어 훅을 거는지는 위 첫 PM 좌석 1회로만 확인했다.

## 4. 적용 전에 확인할 것

1. **517-1 이 병합됐는가** — `pm-guard` 의 위치 판정(임시 폴더 · 관제실 허용 목록) 고침이 먼저다. 이 PR 의 합성 좌석 시험은 «지금 판의 `pm-guard`» 로 잰 값이다.
2. 판정 뿌리(본체 클론)에 `scripts/check/pm-guard.mjs` 가 있는가 — 없으면 생성기가 종료 1 로 막고 좌석이 `SEAT_SETTINGS_FAILED` 로 안 뜬다.
3. 켠 뒤 첫 PM 좌석에서 관제실 `PM\` 폴더와 `STATUS.md` 쓰기가 막히지 않는지 눈으로 확인한다(막히면 표지 파일 삭제 = 되돌리기).

## 5. 정직 한계

- **열리는 쪽(가드를 켜도 못 막는 것)**: 쉘로 하는 쓰기 · 이름 글자 판정의 빈틈(`pm-guard` 는 글자와 실제 경로 비교이지 위치 신원 판정이 아니다 — 고침은 517-1) · 검사~쓰기 사이 경쟁 · codex 로 뜨는 PM 좌석(설정 파일을 안 읽는다).
- **닫히는 쪽(정당한 쓰기가 막힐 수 있는 것)**: 관제실 · 사용자 임시 `claude` 폴더 밖 모든 PM 쓰기가 거부된다. 임시 폴더 환경 값을 못 읽는 환경에서는 임시 폴더 쓰기도 거부된다.
- 이 문서는 적용 기록이다 — 위 4줄은 2026-12-18 에 관제실 런처에 들어갔고 표지는 2026-12-20 에 켜졌다(첫 PM 좌석 1회 실측 · §3). §4 는 처음 판(제안) 때의 문면 그대로다(제목 · 5행 · §1 · §2 는 2026-12-21 에 지금 사실로 고쳤다).

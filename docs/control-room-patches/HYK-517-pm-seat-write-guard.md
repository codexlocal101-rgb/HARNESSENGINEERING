# HYK-517 패치 문서 (런처 제안) — PM 좌석에 쓰기 가드(`pm-guard`) 싣기

**상태: PROPOSED · 적용 0.** 이 문서는 «런처에 넣을 줄의 제안» 뿐이다. 관제실 라이브 파일을 쓰지 않았고, 기계가 뽑아 적용하는 단위 블록도 두지 않았다(적용 도구 `control-room-patch-apply.mjs` 에 넣을 수 없는 모양이다). 적용은 **조각 517-1(`pm-guard` 위치 판정 고침) 병합 뒤** · **한용 «예» 뒤**에만 한다(책임자 판정 2026-12-17 1120 §3 = A: 라이브 표면 변경은 표지 뒤 · 기본 꺼짐).

이 PR 을 병합해도 라이브 동작은 바뀌지 않는다 — 좌석 설정 생성기(`scripts/supervisor/worker-seat-settings.mjs`)가 새 선택 인자 `--pm-write-guard on|off` 를 «알아들을 뿐» 이고, 런처가 그 인자를 넘기지 않는 한 어떤 좌석의 훅 목록도 바이트 그대로다.

## 1. 지금 사실 (읽기 전용으로만 열어 잰 값 · 2026-12-17)

| 항목                                        | 값                                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 원본                                        | 관제실의 `orca-worker-seat.ps1`(쓰기 0)                                                                                                   |
| SHA-256                                     | `e5500779e9cec2e08eacdfc1054eacd178e73f6a25002ef422dcb06f9d6e83e5` · 20253 바이트 · 274줄                                                 |
| 생성기 호출 줄                              | `if ($seatHookSwitch -eq "1") { … }` 안의 `$seatSettingsMsg = (& node $seatSettingsCli …` 로 시작하는 한 줄(§3 앵커)                      |
| 그 스위치(이미 적용된 HYK-513 조각 2)       | 환경변수 `HARNESS_SEAT_HOOK_TEST_SEAT` 가 정확히 `1` 일 때만 켜지고 읽자마자 지운다 — 그 밖의 좌석은 `--settings` 없이 뜬다               |
| PM 좌석 엔진(등록부 `engine-profiles.json`) | `claude`(PM) — 생성기가 설정 파일을 쓰는 엔진이다. codex 로 뜨는 PM 은 생성기가 «파일 없음 · 종료 0» 만 내므로 이 스위치로 훅을 못 얹는다 |

⚠️ 위 SHA 와 다르면(그 사이 다른 패치가 들어갔다면) **아래 앵커 문장을 다시 대조한 뒤에만** 쓴다. 앵커는 줄 번호가 아니라 «본문 문장» 이다.

## 2. 저장소 쪽 계약 (이 PR 이 짓는 것 · 시험으로 고정)

```
node <judge-root>/scripts/supervisor/worker-seat-settings.mjs --role PM --engine claude --judge-root <judge-root> --mode <shadow|enforce> --out <file> --pm-write-guard on
```

- 인자 없음 · `off` → 네 역할 × 두 모드 출력이 이 PR 전과 바이트 같다(시험 8칸 × 2).
- `on` + 역할 `PM` → 그 모드의 기존 훅 «뒤에» `node "<judge-root>/scripts/check/pm-guard.mjs" || exit 2` 가 한 줄 붙는다. `shadow` 에서도 이 한 훅은 «막는 훅» 이다(기록만 하는 스위치가 아니라 일부러 막으려고 켜는 것이므로 `|| exit 2` 를 뺄 이유가 없다).
- `on` + `CODER` · `REVIEW` · `VERIFY` → 사용 오류(종료 1 · 파일 안 씀). 조용히 무시하지 않는다.
- 판정 뿌리는 기존 `--judge-root`(본체 클론 판본) 그대로 — `pm-guard.mjs` 도 그 아래 경로에서 불린다.

## 3. 런처에 넣을 줄 — 제안 (적용 0)

**앵커(본문 문장)**: `$seatSettingsMsg = (& node $seatSettingsCli --role $Role --engine $Engine --judge-root $JudgeRoot --mode shadow --out $seatSettingsOut 2>&1)` 로 시작하는 한 줄(줄 끝 `-join` 부분은 그대로)

**조건**: 이 줄 «바로 앞» 에 아래 두 줄을 더하고, 앵커 줄 끝(`--out $seatSettingsOut` 뒤 · `2>&1` 앞)에 `@pmWriteGuardArgs` 를 붙인다. 표지 파일이 없으면 `@pmWriteGuardArgs` 는 빈 배열이라 명령줄이 이 제안 적용 전과 같다.

```powershell
$pmWriteGuardArgs = @()
if ($Role -eq "PM" -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot "pm-write-guard.flag"))) { $pmWriteGuardArgs = @("--pm-write-guard", "on") }
```

**표지 파일 이름 후보**: 관제실 폴더 아래 `pm-write-guard.flag`(내용 무관 · 있는지만 본다 — 같은 방식으로 `retire-author-write.flag` 가 이미 쓰인다). **켜는 사람 = 한용**(파일을 만드는 것이 «예»). 끄기 = 그 파일 삭제(떠 있는 PM 좌석은 다시 뜰 때까지 그대로다).

**이 제안의 한계**: 지금 런처에서 생성기는 `HARNESS_SEAT_HOOK_TEST_SEAT=1` 로 뜬 «시험 좌석 한 번의 기동» 에서만 불린다. 위 두 줄만 넣으면 PM 좌석이 가드를 받는 것도 그 기동으로 한정된다. PM 좌석 전부로 넓히려면 그 스위치 블록의 조건을 바꾸는 별도 변경이 더 필요하다 — 그것은 이 문서의 범위 밖이고 한용 판단이다.

## 4. 적용 전에 확인할 것

1. **517-1 이 병합됐는가** — `pm-guard` 의 위치 판정(임시 폴더 · 관제실 허용 목록) 고침이 먼저다. 이 PR 의 합성 좌석 시험은 «지금 판의 `pm-guard`» 로 잰 값이다.
2. 판정 뿌리(본체 클론)에 `scripts/check/pm-guard.mjs` 가 있는가 — 없으면 생성기가 종료 1 로 막고 좌석이 `SEAT_SETTINGS_FAILED` 로 안 뜬다.
3. 켠 뒤 첫 PM 좌석에서 관제실 `PM\` 폴더와 `STATUS.md` 쓰기가 막히지 않는지 눈으로 확인한다(막히면 표지 파일 삭제 = 되돌리기).

## 5. 정직 한계

- **열리는 쪽(가드를 켜도 못 막는 것)**: 쉘로 하는 쓰기 · 이름 글자 판정의 빈틈(`pm-guard` 는 글자와 실제 경로 비교이지 위치 신원 판정이 아니다 — 고침은 517-1) · 검사~쓰기 사이 경쟁 · codex 로 뜨는 PM 좌석(설정 파일을 안 읽는다).
- **닫히는 쪽(정당한 쓰기가 막힐 수 있는 것)**: 관제실 · 사용자 임시 `claude` 폴더 밖 모든 PM 쓰기가 거부된다. 임시 폴더 환경 값을 못 읽는 환경에서는 임시 폴더 쓰기도 거부된다.
- 이 문서는 «제안» 이다 — 위 줄을 실제로 적용해 좌석을 띄워 본 적이 없다(적용 0 · 실제 좌석 기동 0).

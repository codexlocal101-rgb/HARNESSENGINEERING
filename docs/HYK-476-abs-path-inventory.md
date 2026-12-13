# HYK-476 · 저장소 밖 절대 경로 리터럴 전수 분류 (조사 1R)

> 이 문서는 조사 1R 산출물이다(코드 0 · 시험 실행 0 · 러너 0). 판정 근거 = 코드 읽기와 `git grep` 원문뿐이고,
> Linux CI 거동은 전부 〔추론〕이다(이 라운드에서 Linux 실행 0). 표식: 〔직접〕 = 원문을 이 라운드에서 직접 대조 ·
> 〔추론〕 = 코드를 읽고 한 추정 · 〔못쟀다〕 = 측정하지 못함.

- 기준 커밋: `origin/master` `0ce79ec4fd1d67746370a5a94a48ed046d1de2ad`
- 이슈: HYK-476 (시험이 저장소 밖 «라이브 워크트리 절대 경로»를 읽어 CI 에서 ENOENT) — 판정 2125 §2-1 로 HYK-510 2R 에 흡수 · 판정 1358 §4 = A(조사 1R)

## 0. 요약 (값)

| 항목                                                       | 값                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1b grep 원문 줄 수 (PowerShell 인용 = 정확한 정규식 의미)  | **109줄 · 45파일**                                                           |
| 1b grep 원문 줄 수 (Git-Bash 인용 = 인자가 변형됨, §1)     | 99줄 · 39파일 (= 109 − 10, 아래 표의 «B-» 표시 10줄)                         |
| 분류표 줄 수                                               | **109** (grep 원문 줄 수와 같음)                                             |
| 분류: 합성 입력 / 실물 읽기·실행 / 주석·문서 / 판단 유보   | **87줄(33파일) / 5줄(3파일) / 17줄(14파일) / 0줄**                           |
| 실물 의존 «칸»(시험 칸 + 프로덕션 기본값)                  | **3칸** (role-guard 시험 (42) 1 · selfcheck-smoke (9) 1 · 프로덕션 기본값 1) |
| 이슈가 지목한 원 사고 칸(468)                              | 2026-09-15 `54f1341` 에서 이미 수리됨 · 현재 grep 0줄 (§5)                   |
| 1b grep 이 **원 사고 줄 자체를 못 잡는다** (〔직접〕)      | 사고 직전 판 `54f1341^` 에서 1b 정규식 0건 · JS 이스케이프 형태만 매치       |
| 1b 밖 보충(JS 이스케이프 `C:\\Users\\…` 형태, 코드 확장자) | 88줄 · 32파일 (분류: 합성 86 · 실물 1 · 주석 1)                              |
| 판별 결론 «글자가 있다 vs 실경로에 닿는다» (ⓒ)             | **조건부** (정적으로는 «같은 파일 안에서 fs·exec 로 흘러가는 경우»만 가름)   |
| 이슈 완료 조건 2 «잔존 0» 해석안 (ⓓ)                       | 3안 · 권고 = B+C (〔책임자 확인 대상〕)                                      |
| 조각 수 (ⓔ)                                                | 4조각 (A 가드 코어 · B 와이어 · C 실물 칸 수리 · D 범위 확장 조사)           |

## 1. 방법 — 그리고 «grep 원문이 두 값을 낸다»

지시서 1b 의 실행 줄:

```
git grep -n -E 'C:\\Users\\|C:/Users/|orca[/\\]workspaces|/Users/' -- '*.mjs' '*.cjs' '*.ps1' '*.sh'
```

〔직접〕같은 줄을 두 셸에서 돌린 값이 다르다.

- **PowerShell**(인자가 그대로 `git` 에 감): **109줄 · 45파일.** `C:\\Users\\` 는 ERE 로 «글자 `C:\Users\`(백슬래시 1개)» 를 뜻한다.
- **Git-Bash(MSYS)**: **99줄 · 39파일.** 인자의 백슬래시가 변형되어 백슬래시 형태 10줄이 빠진다(= 슬래시 형태 98줄 + `orca[/\]workspaces` 로 변형된 패턴이 잡은 1줄(`orca-adapter.mjs:205`)).
- 지시서 이슈 본문(ORCH-160 메모)의 «63파일 · 시험 52파일» 은 이 라운드에서 **재현하지 못했다**(〔못쟀다〕): 같은 패턴을 `75a86f4`·`HEAD` 두 곳에서 `*.mjs` 에 돌리면 둘 다 45파일, 그중 `*.test.mjs` 34파일. JS 이스케이프 형태(`C:\\Users`)까지 합친 합집합이 66파일(시험 53)로 가장 가깝지만 같지 않다. 차이의 원인은 〔못쟀다〕.

이 문서는 **109줄(PowerShell 의미)을 표의 정본**으로 삼고, Git-Bash 에서 빠지는 10줄에 «B-» 를 붙인다. 따라서 어느 셸로 재현하든 표 줄 수에서 «B-» 줄 수를 빼면 grep 줄 수가 된다(109 − 10 = 99).

⚠️ **패턴 자체의 구멍 (ⓒ 에서 다시 다룬다)**: JS 소스에서 백슬래시는 `"C:\\Users\\x"` 처럼 **두 개**로 적힌다. ERE `C:\\Users\\` 는 백슬래시 «1개» 를 요구하므로 이 형태는 **전부 못 잡는다.** 이슈가 말한 원 사고 줄이 정확히 이 형태다(§5).

## 2. 전수 분류표 (grep 원문 109줄 = 표 109줄)

분류 약어: **S** = 합성 입력(문자열 데이터로만 쓰임) · **R** = 실물 읽기·실행(파일시스템·프로세스에 실제로 닿음) · **C** = 주석·문서 · **J** = 판단 유보. 보조 표시: `(P)` = 프로덕션 상수(시험 합성 아님 · 순수 비교에만 쓰임) · `(간)` = 리터럴은 인자일 뿐이고 **호출된 프로덕션 함수 안에서** 파일시스템에 닿음. `B-` = Git-Bash 인용에서 빠지는 줄.
근거 열의 «인자로만» = 이름이 든 줄 중 `fs`·`spawn`·`cwd` 호출 줄이 0 이고 호출 대상의 fs 사용도 확인함 〔직접〕; 확인 못 한 부분은 〔추론〕.

| #   | 파일:줄                                                        | 리터럴 요지                                                                | 분류  | 근거                                                                                                                                                                                       |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | scripts/check/codex-snapshot-behavior.test.mjs:37              | `TARGET_WORKTREE` 상수                                                     | S     | 세션 메타 문자열·함수 인자로만 사용(`:69`·`:77`…). 호출 대상 전체의 fs 사용은 따라가지 않음 〔추론〕                                                                                       |
| 2   | scripts/check/codex-snapshot-behavior.test.mjs:38              | `OTHER_WORKTREE` 상수                                                      | S     | 위와 같음                                                                                                                                                                                  |
| 3   | scripts/check/context-inject.test.mjs:284                      | 템플릿 `<REPO_PATH>` 치환값                                                | S     | `split(token).join(value)` 문자열 치환 〔직접〕                                                                                                                                            |
| 4   | scripts/check/hyk271-modal-detect-inventory.test.mjs:171 `B-`  | 주석: 머신 절대경로 예시                                                   | C     | `//` 주석                                                                                                                                                                                  |
| 5   | scripts/check/hyk462-seat-config-injection.test.mjs:475        | 주석: 워크트리 경로 예시                                                   | C     | `//` 주석                                                                                                                                                                                  |
| 6   | scripts/check/hyk473-runner-cap.test.mjs:5                     | 주석: 증거 경로                                                            | C     | `//` 주석                                                                                                                                                                                  |
| 7   | scripts/check/path-normalize.test.mjs:10                       | `toDriveStyle("/mnt/c/Users/foo")` 입력                                    | S     | 순수 문자열 변환 함수 입력                                                                                                                                                                 |
| 8   | scripts/check/path-normalize.test.mjs:14                       | `toDriveStyle("/c/Users/foo")` 입력                                        | S     | 위와 같음                                                                                                                                                                                  |
| 9   | scripts/check/path-normalize.test.mjs:18                       | `toDriveStyle("C:/Users/foo")` 입력                                        | S     | 위와 같음                                                                                                                                                                                  |
| 10  | scripts/check/path-normalize.test.mjs:28                       | 기대값 `C:/Users/foo/bar.md`                                               | S     | 단언 기대값                                                                                                                                                                                |
| 11  | scripts/check/path-normalize.test.mjs:33                       | `normalizeAbsolute("C:/Users/foo/../bar.md")`                              | S     | 순수 문자열 정규화                                                                                                                                                                         |
| 12  | scripts/check/pm-guard.test.mjs:21                             | 임시 폴더 안 scratch 경로 상수                                             | S     | `pm-guard.mjs` 의 fs 호출은 표준입력 읽기 1건뿐(`:106`) 〔직접〕                                                                                                                           |
| 13  | scripts/check/report-style-guard.test.mjs:59                   | 메모리 노트 경로 입력                                                      | S     | `report-style-guard.mjs` 의 fs 호출 = 표준입력 읽기뿐(`:224`) 〔직접〕                                                                                                                     |
| 14  | scripts/check/report-style-guard.test.mjs:106                  | 위와 같음                                                                  | S     | 위와 같음                                                                                                                                                                                  |
| 15  | scripts/check/report-style-guard.test.mjs:138                  | 위와 같음                                                                  | S     | 위와 같음                                                                                                                                                                                  |
| 16  | scripts/check/role-guard.test.mjs:249                          | `winRoot` = 본체 저장소 경로(`repoRoot` 인자) · 시험 (25)                  | S     | `role: "ORCH"`(알려진 역할) → 실물 해소 `judgeCapTarget` 은 역할 없음·모름일 때만 호출(`role-guard.mjs:309-312`) 〔직접〕. 파일 쓰기 줄은 `fs` 호출 없이 문자열 판정                       |
| 17  | scripts/check/role-guard.test.mjs:253                          | `filePath` `/mnt/c/Users/…/review-gate.mjs` · (25)                         | S     | 위와 같음                                                                                                                                                                                  |
| 18  | scripts/check/role-guard.test.mjs:260                          | `winRoot` · 시험 (26)                                                      | S     | 위와 같음 (`role: "ORCH"`)                                                                                                                                                                 |
| 19  | scripts/check/role-guard.test.mjs:264                          | `filePath` `/mnt/c/Users/…/.harness/coder-task.md` · (26)                  | S     | 위와 같음                                                                                                                                                                                  |
| 20  | scripts/check/role-guard.test.mjs:271                          | `winRoot` · 시험 (27)                                                      | S     | 위와 같음 (`role: "ORCH"`)                                                                                                                                                                 |
| 21  | scripts/check/role-guard.test.mjs:281                          | `winRoot` · 시험 (28)                                                      | S     | 위와 같음 (`role: "ORCH"`)                                                                                                                                                                 |
| 22  | scripts/check/role-guard.test.mjs:631                          | `winRoot` · 시험 (42) cap 파일 철자 12종 × 역할 `undefined`·`""`·`"ADMIN"` | R(간) | 역할 모름 → `judgeCapTarget` → `judgeByIdentity` 가 `${root}/scripts/supervisor/concurrency-cap.json` 을 `statSync`(`:236`) · 실패 시 `canonicalizePath`→`realpathSync`(`:162-166`·`:267`) |
| 23  | scripts/check/role-guard.test.mjs:650                          | `filePath` `/c/Users/…/concurrency-cap.json` · (42)                        | R(간) | 위와 같음 (`statSync(filePath)` `:243`)                                                                                                                                                    |
| 24  | scripts/check/role-guard.test.mjs:654                          | `filePath` `/mnt/c/Users/…/concurrency-cap.json` · (42)                    | R(간) | 위와 같음                                                                                                                                                                                  |
| 25  | scripts/check/role-guard.test.mjs:1504                         | 라벨 문자열 `"1R driveless /Users/... form"`                               | C     | 경로 데이터가 아니라 설명 라벨                                                                                                                                                             |
| 26  | scripts/check/seat-config-inject.mjs:9 `B-`                    | 주석: git ignore 경로                                                      | C     | `//` 주석                                                                                                                                                                                  |
| 27  | scripts/check/seat-config-inject.mjs:13 `B-`                   | 주석: 설정 파일 경로                                                       | C     | `//` 주석                                                                                                                                                                                  |
| 28  | scripts/check/seat-config-inject.mjs:43                        | 주석: 검증 출처 경로 `…/hyk442-blocked-door-1`                             | C     | `//` 주석                                                                                                                                                                                  |
| 29  | scripts/check/seat-config-inject.mjs:277 `B-`                  | 주석: `orca-worker-seat.ps1:34` 인용                                       | C     | `//` 주석                                                                                                                                                                                  |
| 30  | scripts/check/selfcheck-smoke.test.mjs:138                     | `captureGitStatus("C:/Users/Administrator/AppData/Local/Temp")`            | R     | `execFileSync("git",["status"…],{cwd})` 의 `cwd` 로 실물 경로(`selfcheck-smoke.mjs:469`)                                                                                                   |
| 31  | scripts/check/sweep-ledger-isolation.mjs:15                    | 주석: 공유 `.git` 경로                                                     | C     | `//` 주석                                                                                                                                                                                  |
| 32  | scripts/check/worker-status-onstart.test.mjs:442               | `REPO_ROOT` 상수                                                           | S     | 템플릿 문자열·`repoRoot` 인자. 호출 대상은 주입된 STATUS 경로만 읽음 〔직접〕                                                                                                              |
| 33  | scripts/check/worker-status-onstart.test.mjs:443               | `OTHER_ROOT` 상수                                                          | S     | 위와 같음                                                                                                                                                                                  |
| 34  | scripts/relay/adapters/orca-adapter-delivered-seat.test.mjs:45 | 워크트리 경로 상수                                                         | S     | 워크트리 목록 줄 문자열로만 사용                                                                                                                                                           |
| 35  | scripts/relay/adapters/orca-adapter-delivered-seat.test.mjs:73 | `…/pm-lane` 상수                                                           | S     | 위와 같음                                                                                                                                                                                  |
| 36  | scripts/relay/adapters/orca-adapter-receipt-ledger.test.mjs:52 | `…/hyk413-fixture` 상수                                                    | S     | 문자열 데이터                                                                                                                                                                              |
| 37  | scripts/relay/adapters/orca-adapter.mjs:192                    | `WORKSPACES_ROOT` 상수                                                     | S(P)  | `resolveSeatLocation` 은 «순수 판정 · 파일시스템 호출 없음»(`:213`) · 소문자 비교에만 씀                                                                                                   |
| 38  | scripts/relay/adapters/orca-adapter.mjs:194                    | `MAIN_REPO_PATH` 상수                                                      | S(P)  | 위와 같음                                                                                                                                                                                  |
| 39  | scripts/relay/adapters/orca-adapter.mjs:205                    | 주석: `…\orca\workspaces\..\..\Documents…` 우회 예시                       | C     | `//` 주석                                                                                                                                                                                  |
| 40  | scripts/relay/adapters/orca-adapter.test.mjs:102               | `id: "repoId::C:/Users/…/hyk170-probe"`                                    | S     | 합성 응답 필드                                                                                                                                                                             |
| 41  | scripts/relay/adapters/teardown-inventory-adapter.test.mjs:30  | `…/hyk-test-fixture` 상수                                                  | S     | 문자열 데이터                                                                                                                                                                              |
| 42  | scripts/relay/adapters/terminal-show-adapter.test.mjs:174      | `tabId` 합성 `pty:…::C:/Users/whoever/lane`                                | S     | 합성 필드                                                                                                                                                                                  |
| 43  | scripts/relay/adapters/terminal-show-adapter.test.mjs:186      | `leafId` 합성                                                              | S     | 위와 같음                                                                                                                                                                                  |
| 44  | scripts/relay/dispatch-bound-seat-proof.test.mjs:41            | `worktreeId` `UUID::…/hyk306-review`                                       | S     | `dispatch-bound-seat-proof.mjs` 에 `existsSync/statSync/realpathSync` 0건 〔직접〕                                                                                                         |
| 45  | scripts/relay/dispatch-bound-seat-proof.test.mjs:43            | `worktreePath` 같은 값                                                     | S     | 위와 같음                                                                                                                                                                                  |
| 46  | scripts/relay/dispatch-bound-seat-proof.test.mjs:54            | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 47  | scripts/relay/dispatch-bound-seat-proof.test.mjs:56            | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 48  | scripts/relay/dispatch-bound-seat-proof.test.mjs:60            | `worktreeId` 소문자 변형(대소문자 접기 시험)                               | S     | 위와 같음                                                                                                                                                                                  |
| 49  | scripts/relay/dispatch-bound-seat-proof.test.mjs:62            | `worktreePath` 소문자 변형                                                 | S     | 위와 같음                                                                                                                                                                                  |
| 50  | scripts/relay/dispatch-bound-seat-proof.test.mjs:75            | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 51  | scripts/relay/dispatch-bound-seat-proof.test.mjs:77            | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 52  | scripts/relay/dispatch-bound-seat-proof.test.mjs:90            | `worktreeId` `…/hyk306-label`                                              | S     | 위와 같음                                                                                                                                                                                  |
| 53  | scripts/relay/dispatch-bound-seat-proof.test.mjs:92            | `worktreePath` `…/hyk306-label`                                            | S     | 위와 같음                                                                                                                                                                                  |
| 54  | scripts/relay/dispatch-bound-seat-proof.test.mjs:124           | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 55  | scripts/relay/dispatch-bound-seat-proof.test.mjs:126           | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 56  | scripts/relay/dispatch-bound-seat-proof.test.mjs:142           | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 57  | scripts/relay/dispatch-bound-seat-proof.test.mjs:144           | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 58  | scripts/relay/dispatch-bound-seat-proof.test.mjs:148           | `worktreePath` 후행 슬래시 변형                                            | S     | 위와 같음                                                                                                                                                                                  |
| 59  | scripts/relay/dispatch-bound-seat-proof.test.mjs:160           | `worktreeId` 대문자 UUID 변형                                              | S     | 위와 같음                                                                                                                                                                                  |
| 60  | scripts/relay/dispatch-bound-seat-proof.test.mjs:162           | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 61  | scripts/relay/dispatch-bound-seat-proof.test.mjs:166           | `worktreeId` 소문자 변형                                                   | S     | 위와 같음                                                                                                                                                                                  |
| 62  | scripts/relay/dispatch-bound-seat-proof.test.mjs:178           | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 63  | scripts/relay/dispatch-bound-seat-proof.test.mjs:180           | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 64  | scripts/relay/dispatch-bound-seat-proof.test.mjs:184           | `worktreeId` `…/some-other-worktree`(불일치 음성)                          | S     | 위와 같음                                                                                                                                                                                  |
| 65  | scripts/relay/dispatch-worker-seat-proof-gate.test.mjs:150     | `worktreeId` `…/some-other-worktree`                                       | S     | 문자열 비교                                                                                                                                                                                |
| 66  | scripts/relay/dispatch-worker-seat-proof-gate.test.mjs:283     | `worktreeId` `…@@9ea19715` 접미                                            | S     | 위와 같음                                                                                                                                                                                  |
| 67  | scripts/relay/dispatch-worker-seat-proof-gate.test.mjs:285     | `worktreeId`                                                               | S     | 위와 같음                                                                                                                                                                                  |
| 68  | scripts/relay/dispatch-worker-seat-proof-gate.test.mjs:287     | `worktreePath`                                                             | S     | 위와 같음                                                                                                                                                                                  |
| 69  | scripts/relay/dispatch-worker-seat-proof-gate.test.mjs:356     | 소문자 라벨 경로 상수                                                      | S     | 위와 같음                                                                                                                                                                                  |
| 70  | scripts/relay/hyk163-2a-observation-fixture.mjs:46             | `UUID::…/HARNESSENGINEERING` 관측 복합 id                                  | S     | 픽스처 모듈의 문자열 상수                                                                                                                                                                  |
| 71  | scripts/relay/hyk171-cycle4b1-fixtures.mjs:7                   | `export const WORKSPACES_ROOT`                                             | S     | 픽스처 상수(다른 모듈이 import) · fs 줄 0 〔직접〕                                                                                                                                         |
| 72  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:50                 | `tabId` 〔MEASURED〕 `…pm-lane@@cd142cb0`                                  | S     | 실측을 문자열로 동결한 사본 · 읽기 0                                                                                                                                                       |
| 73  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:55                 | `worktreeId` 〔MEASURED〕                                                  | S     | 위와 같음                                                                                                                                                                                  |
| 74  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:57                 | `worktreePath` 〔MEASURED〕                                                | S     | 위와 같음                                                                                                                                                                                  |
| 75  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:183                | `pty:e841ec57-…::C:/Users/…/…` 〔SYNTHETIC〕                               | S     | 줄임표 합성 값                                                                                                                                                                             |
| 76  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:185                | 위와 같음                                                                  | S     | 위와 같음                                                                                                                                                                                  |
| 77  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:206                | `worktreeId` 〔MEASURED〕                                                  | S     | 동결 사본                                                                                                                                                                                  |
| 78  | scripts/relay/hyk171-cycle4b2c-fixtures.mjs:208                | `worktreePath` 〔MEASURED〕                                                | S     | 동결 사본                                                                                                                                                                                  |
| 79  | scripts/relay/hyk171-cycle4b2c-mutation.test.mjs:308           | `tabId` 줄임표 합성                                                        | S     | 합성 필드                                                                                                                                                                                  |
| 80  | scripts/relay/hyk171-cycle4b2c-mutation.test.mjs:319           | `leafId` 줄임표 합성                                                       | S     | 합성 필드                                                                                                                                                                                  |
| 81  | scripts/relay/hyk171-cycle4b2c-mutation.test.mjs:497           | `worktreeId` 줄임표 합성                                                   | S     | 합성 필드                                                                                                                                                                                  |
| 82  | scripts/relay/hyk171-cycle4b2c-mutation.test.mjs:498           | `worktreePath` 줄임표 합성                                                 | S     | 합성 필드                                                                                                                                                                                  |
| 83  | scripts/relay/hyk402-s2-seat-bind-record-only.test.mjs:50      | `WORKTREE` = `C:/Users/Synthetic/…/wt-one`                                 | S     | CLI 인자(`--worktree`, `:662`)이지만 `seat-role-bind-cli.mjs` 가 이 값을 fs 에 안 씀(`existsSync` 는 registry 경로뿐 `:106`) 〔직접〕                                                      |
| 84  | scripts/relay/hyk402-s3-seat-bind-enforce.test.mjs:56          | `WORKTREE` 상수 · 같은 모양                                                | S     | 위와 같음 〔추론: s3 의 호출 모양은 s2 와 같다고 가정〕                                                                                                                                    |
| 85  | scripts/relay/seat-proof-cli.test.mjs:93                       | `tabId` 줄임표 합성                                                        | S     | 합성 필드                                                                                                                                                                                  |
| 86  | scripts/relay/seat-proof-contract-v1.test.mjs:241              | `worktreeId` 줄임표 합성                                                   | S     | 합성 필드                                                                                                                                                                                  |
| 87  | scripts/relay/seat-proof-contract-v1.test.mjs:242              | `worktreePath` 줄임표 합성                                                 | S     | 합성 필드                                                                                                                                                                                  |
| 88  | scripts/relay/seat-role-bind-cli.test.mjs:33                   | `WORKTREE` = `C:/Users/Synthetic/…`                                        | S     | 83 과 같음                                                                                                                                                                                 |
| 89  | scripts/relay/seat-role-bind-cli.test.mjs:343                  | `…/wt-two` 인자                                                            | S     | 83 과 같음                                                                                                                                                                                 |
| 90  | scripts/supervisor/admission-cli.test.mjs:1042                 | 소문자 `sharedWorktree` → pane key 문자열                                  | S     | 문자열 조립 후 CLI 인자 · fs 접촉 확인 못 함 〔추론〕                                                                                                                                      |
| 91  | scripts/supervisor/hyk185-seat-multi-repro.test.mjs:363        | `SYNTH_WORKTREE` `…/hyk207-synthetic`                                      | S     | 이름이 «synthetic» · 시나리오 입력                                                                                                                                                         |
| 92  | scripts/supervisor/hyk408-seat-decide-repro.test.mjs:52        | `WORKTREE` `…/hyk408-repro`                                                | S     | 합성 좌석 입력                                                                                                                                                                             |
| 93  | scripts/supervisor/orch-stall-detect.mjs:2243 `B-`             | 주석: 설정 폴백 경로                                                       | C     | `//` 주석                                                                                                                                                                                  |
| 94  | scripts/supervisor/partial-count-core.mjs:2094                 | 주석: `<홈>/orca/workspaces/…` 설명                                        | C     | `//` 주석                                                                                                                                                                                  |
| 95  | scripts/supervisor/partial-count-core.mjs:2100                 | `` `${home}/orca/workspaces` `` 조립                                       | S(P)  | `home` 인자에서 문자열 조립만(`home === null` 이면 null) · fs 0                                                                                                                            |
| 96  | scripts/supervisor/partial-count-core.mjs:2102                 | `` `${home}/orca/workspaces/harnessengineering` ``                         | S(P)  | 위와 같음                                                                                                                                                                                  |
| 97  | scripts/supervisor/partial-count-permission.test.mjs:1005      | `homeDir: "C:/Users/Administrator"` 입력                                   | S     | 합성 입력 → 95·96 의 조립 결과 단언                                                                                                                                                        |
| 98  | scripts/supervisor/partial-count-permission.test.mjs:1009      | 기대값 소문자 `…/orca/workspaces`                                          | S     | 단언 기대값                                                                                                                                                                                |
| 99  | scripts/supervisor/partial-count-report.mjs:149                | `DEFAULT_EXTRA_REPO_ROOTS` = 에디터 저장소 경로                            | R(P)  | 프로덕션 기본값이 `scanArchiveRoot`/수집 쪽 `existsFn`·`readdirFn` 으로 흘러 실물을 읽음(없으면 «경로 없음» 분기)                                                                          |
| 100 | scripts/supervisor/partial-count-wire.test.mjs:230 `B-`        | 주석: «이 시험은 그 실경로를 건드리지 않는다»                              | C     | `//` 주석 — 격리 의도를 적은 문장                                                                                                                                                          |
| 101 | scripts/supervisor/partial-count-wire.test.mjs:491             | 기본값 상수 `DEFAULT_EXTRA_REPO_ROOTS` 의 «문서화된 값» 단언               | S     | 상수 문자열 비교만 · 실물 읽기 0                                                                                                                                                           |
| 102 | scripts/supervisor/rate-limit-stall-adapter.mjs:35 `B-`        | 주석: 재실측 폴더                                                          | C     | `//` 주석                                                                                                                                                                                  |
| 103 | scripts/supervisor/rate-limit-stall-adapter.test.mjs:40 `B-`   | 주석: 전수 실측 설명                                                       | C     | `//` 주석                                                                                                                                                                                  |
| 104 | scripts/supervisor/schedule-plan-core.mjs:47 `B-`              | 주석: `path.isAbsolute` 플랫폼 차이 설명                                   | C     | `//` 주석                                                                                                                                                                                  |
| 105 | scripts/supervisor/teardown-shadow-wire.test.mjs:90            | `WT_MAIN` 더미 워크트리                                                    | S     | 목록 자리 채우기용 · `worktreeListFn` 가짜 주입(`:295`)                                                                                                                                    |
| 106 | scripts/supervisor/wake-wire.test.mjs:271                      | `MAIN_REPO_PATH`                                                           | S     | `fakeTerminal(handle, MAIN_REPO_PATH)` 합성 단말(`:336` 외)                                                                                                                                |
| 107 | scripts/supervisor/wake-wire.test.mjs:340                      | `…/orca/workspaces/…/other` 합성 단말 경로                                 | S     | 위와 같음                                                                                                                                                                                  |
| 108 | scripts/supervisor/watch-run-wake.test.mjs:76                  | `MAIN_REPO_PATH`                                                           | S     | `worktreePath` 합성 필드(`:79`·`:428`…)                                                                                                                                                    |
| 109 | templates/harness-init/install-net-closure.test.mjs:120 `B-`   | 주석: `tmpdir()` 가 `C:\Users\ADMINI~1\…` 를 돌려준 사례                   | C     | `//` 주석                                                                                                                                                                                  |

### 2-1. 분류별 집계 (값)

| 분류                         | 줄 수   | 파일 수 | 줄 번호(표 #)                                                                                                |
| ---------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| S 합성 입력 (그중 `(P)` 4줄) | **87**  | **33**  | 37·38·95·96 이 `(P)` · 16–21 은 role-guard 시험이지만 알려진 역할(`ORCH`)이라 실물 미접촉                    |
| R 실물 읽기·실행             | **5**   | **3**   | 22–24(role-guard 시험 (42), `(간)`) · 30(selfcheck-smoke) · 99(`(P)` 프로덕션 기본값)                        |
| C 주석·문서                  | **17**  | **14**  | 4·5·6·25·26·27·28·29·31·39·93·94·100·102·103·104·109                                                         |
| J 판단 유보                  | **0**   | 0       | (아래 §2-2 의 〔추론〕 표시가 있는 S 줄은 «유보»가 아니라 근거 등급이 추론)                                  |
| **합계**                     | **109** | 45      | 합집합 파일 수 = 33 + 14 + 3 − 4(S∩C) − 1(S∩R) − 1(C∩R) + 1(S∩C∩R) = 45 (겹침 파일 = role-guard.test.mjs 등) |

grep 원문 줄 수(PowerShell) **109** = 표 줄 수 **109**. Git-Bash 인용으로는 `B-` 10줄(#4·26·27·29·93·100·102·103·104·109)이 빠져 **99**.

### 2-2. 분류의 근거 등급 — 정직하게 갈라 적는다

- 〔직접〕 = 리터럴이 든 줄과 그 값을 받는 호출 대상의 fs 사용 여부를 코드에서 읽어 확인한 줄: 3·12–24·30·32·33·37·38·44–64·83·88·89·99·101·105–108.
- 〔추론〕 = 리터럴 줄은 직접 봤지만 값이 흘러가는 호출 대상 전체를 따라가지는 않은 줄: 1·2·7–11(순수 변환 함수라고 읽음)·34–36·40–43·65–82·84–87·90–92·95–98 등. 이 줄들이 실물 의존으로 뒤집힐 가능성은 낮지만 **0 이라고 확인하지 못했다.**
- 이 분류는 «리터럴 줄 단위»다. «시험 칸 단위»로 실물에 닿는지는 §3 에서 따로 센다.

## 3. 실물 의존 칸 목록 (ⓑ)

기준: §2 의 R 5줄이 속한 시험 칸 + 프로덕션 기본값. (role-guard 시험 (25)–(28) 은 `role: "ORCH"` 라서 실물 해소가 불리지 않아 S 로 분류했다 — §2 #16–21.) «Linux CI» 열은 전부 〔추론〕(코드 읽기 · Linux 실행 0 · 〔못쟀다〕).
이 칸들은 master 에 병합되어 있으므로 병합 당시 CI 는 초록이었다고 보는 것이 자연스럽지만 CI 로그를 직접 확인하지는 않았다(〔못쟀다〕).

| 칸  | 시험 칸 / 대상                                                                          | 표 #  | 실물에 닿는 방식                                                                                                       | Linux CI 에서 (〔추론〕)                                                                                                                                                                                                                     | env 게이트 + 명시 skip 이 있나    |
| --- | --------------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | `role-guard.test.mjs` (42) cap 파일 12종 철자 × 역할 3종(없음·빈 문자열·`ADMIN`) → 거부 | 22–24 | 역할 모름 경로에서만 `judgeByIdentity` 가 본체의 실제 `concurrency-cap.json` 에 `statSync`(없으면 `realpathSync` 시도) | 본체 경로 부재 → 신원 비교 불가(`null`) → «이름 판정»(`mayBeCapByName`·`canonicalizePath` 의 «없음 허용» 꼬리 붙이기)으로 거부 〔추론〕. **개발 머신에서는 «신원 판정» 분기가 돌 수 있다** = 두 환경이 서로 다른 분기를 검증하고 단언은 같다 | 없음                              |
| 2   | `selfcheck-smoke.test.mjs` (9) «git 이 아닌 폴더 → null»                                | 30    | `git status` 를 실물 `…/AppData/Local/Temp` 에서 `cwd` 로 실행                                                         | `cwd` 부재 → `execFileSync` 가 ENOENT 로 throw → `catch` → `null` → 단언 통과. **시험이 말하는 «git 이 아닌 폴더라서 null» 이 아니라 «폴더가 없어서 null»로 통과**(헛통과)                                                                   | 없음                              |
| 3   | 프로덕션 기본값 `DEFAULT_EXTRA_REPO_ROOTS` (조건부 칸)                                  | 99    | 호출자가 `extraRepoRoots` 를 덮지 않으면 실제 에디터 저장소 `.harness/receipts` 를 스캔                                | 부재 → «경로 없음» 분기. 이 기본값에 기대는 시험 칸이 있는지는 〔못쟀다〕(`collectConsumedRounds` 호출 12곳 중 override 누락 여부 전수 확인 안 함). 덮는 모범 = `partial-count-wire.test.mjs:226-232`                                        | 없음 (대신 인자 주입 + `mkdtemp`) |

⛔ 칸 수 **3** = 시험 칸 2 + 조건부 기본값 1. 그중 «실제로 CI 에서 ENOENT 로 깨질 칸»은 이 라운드에서 **0 으로 보인다**(〔추론〕) — 남은 위험은 빨강이 아니라 **«조용한 다른 분기 통과»(칸 1·2)** 쪽이다. 이슈 본문이 말한 «로컬 초록 ≠ CI 초록» 의 조용한 형태이고, 칸 2 는 **시험이 말하는 이유와 다른 이유로 통과하는 헛통과**다.

## 4. 1b 밖 보충 측정 (같은 질문, 다른 형태)

이슈 범위 1 의 «시험·코드의 저장소 밖 절대 경로 리터럴» 을 1b 의 4패턴이 다 덮지 못해서, **분류표 줄 수 규칙과 섞이지 않게** 따로 센다(이 절의 수는 §2 표 109줄에 들어가지 않는다).

| 보충 집합                                                                            | 줄 · 파일                       | 분류 (코드 읽기 〔추론〕 포함)                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **JS 이스케이프 형태** `C:\\Users\\…` · `orca\\workspaces` (고정 문자열 검색)        | **88줄 · 32파일** (코드 확장자) | 합성 86 · 실물 1(`seat-config-inject.mjs:279` `DEFAULT_CONFIG_DIR`, `--config-dir` 미지정 때 기본값 · 시험은 `--config-dir` 를 넘김 `:323·:362·:393` 〔직접〕) · 주석 1(`schedule-plan-core.mjs:49`)                      |
| 같은 줄에 fs·exec 호출이 같이 있는 줄                                                | 1줄                             | `seat-engine-detect.test.mjs:196` `writeFileSync(file, "PS C:\\Users\\Administrator>")` — 임시 파일에 «글자»를 쓰는 합성(**오탐 예**)                                                                                     |
| 1b 확장자(`*.mjs *.cjs *.ps1 *.sh`) 밖 (`.md` 14 · `.txt` 40 · `.json` 2 · `.log` 1) | **160줄 · 57파일**              | 대부분 `scripts/check/fixtures/*.ps1.txt`(관제실 스크립트 사본 40) · `docs/control-room-patches/*.md` 10 · `docs/` 4. 읽는 시험이 있는지는 〔못쟀다〕 — 이 문서는 분류하지 않고 범위 경계로만 기록                        |
| 4패턴 밖: **관제실 `D:\문서관리…` / `D:/문서관리…` 리터럴** (코드 확장자)            | **55파일** (줄 수 〔못쟀다〕)   | 분류 〔못쟀다〕. 실물 읽기 프로덕션 기본값이 있다(예: `orca-adapter.mjs` `CONTROL_ROOM_PATH`, `partial-count-report.mjs` `DEFAULT_ARCHIVE_ROOT`). 이슈 문면의 «저장소 밖 절대 경로» 는 이 집합도 포함하는 말이다 → 조각 D |
| `.github/`·`hooks/` 안의 4패턴                                                       | 0건                             | 〔직접〕 `git grep` 0                                                                                                                                                                                                     |

## 5. 원 사고 칸(468) 현재 상태 — 이슈가 가리킨 줄은 어떻게 됐나

〔직접〕`scripts/check/hyk468-2r-real-reader.test.mjs`

- 2026-09-15 `54f1341`(HYK-468 7R)이 **동결 사본 + env 게이트 + 명시 skip** 으로 수리했다: 기본 대상 = `scripts/check/fixtures/hyk442-blocked-door-1-coder-frozen.md.txt`(저장소 안, 추적됨) · 라이브 대조 칸은 환경변수 `HYK442_LIVE_CODER_MD_PATH` 가 있을 때만 돌고(`:52`) 없으면 `skip` 사유 문자열로 남는다(`:131`) · 있는데 파일이 없으면 실패(`:135`).
- 현재 이 파일은 1b grep 0줄 · JS 이스케이프 검색 0줄 — **리터럴이 소스에서 사라졌다**(값은 환경변수로만 들어온다). 이것이 이슈 범위 2 의 규율(«실물을 읽는 시험은 동결 사본 + env 게이트 + 명시 skip»)의 **이미 있는 모범 사례**다.
- 〔직접〕사고 직전 판 `54f1341^`(`b13792f`)에서 같은 파일의 사고 줄은 `:31` 에 `"C:\\Users\\Administrator\\orca\\workspaces\\HARNESSENGINEERING\\hyk442-blocked-door-1\\.harness\\coder.md"` (JS 이스케이프) 로 상수에 들어 있었고 `readFileSync` 호출(이슈가 말한 `:76`)은 **다른 줄**이었다. 1b 정규식을 그 판에 돌리면 **0건**, 고정 문자열(`C:\\Users`)로는 1건.
  → 결론: **지시서 1b 의 grep(= 이슈 범위 1 «전수 grep 산출물»)은 이 사고 줄을 못 잡는다.** 잡으려면 JS 이스케이프 형태까지 보는 패턴이 있어야 하고, 그래도 «상수 정의 줄 ≠ 읽는 줄» 이라 한 줄 단위 패턴으로는 «읽는다»를 말할 수 없다.
- 이슈 본문의 추정(«가드 패턴 원문 미확인»)은 이제 확인된다 〔직접〕: `live-harness-scratch-guard.mjs` 의 패턴은 `dirname(dirname(...))` 로 묶인 repo-root 식별자 + `.harness` 리터럴 + `join/resolve` 인자 결합뿐이고(파일 헤더 «A DIFFERENT dangerous root (e.g. a hardcoded absolute path to some other live checkout) is out of scope entirely»), 그래서 이 사고를 구조적으로 볼 수 없었다.

## 6. 판별 기준 — «글자가 있다» 와 «실경로에 닿는다» 를 정적으로 가를 수 있나 (ⓒ)

측정 모집단: §2 의 109줄(수동 분류) + §4 의 88줄. 〔못쟀다〕: 자동 도구로 같은 분류를 재현한 값은 없다(코드 0).

| 후보 패턴                                                                                  | 잡는 것                                | 오탐 예 (파일:줄)                                                                                                                       | 미탐 예 (파일:줄)                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1 글자만**: 4패턴(1b)                                                                   | 글자가 있는 줄 전부                    | **104줄(87 S + 17 C ≈ 95%)이 비실물** — R 5줄(#22–24·30·99)을 뺀 나머지 전부                                                            | JS 이스케이프 88줄 전부 · **원 사고 줄**(`54f1341^` `hyk468…:31`) · 환경변수·`os.homedir()` 조립 · `D:\문서관리…` 55파일                                                                                                        |
| **P1′ 글자(이스케이프 포함, 주석 제외)**                                                   | 위 + JS 이스케이프                     | 합성 입력 줄 대부분(1b 87 + 보충 86). 예: `dispatch-bound-seat-proof.test.mjs` 21줄 · `orca-adapter-delivered-seat.test.mjs` 33줄(보충) | 원 사고 줄은 «잡힘»이지만 합성 줄 수백 줄과 구별되지 않음                                                                                                                                                                       |
| **P2 같은 문장에 fs·exec API**: `readFileSync("…abs…")` `spawn(…,{cwd:"…abs…"})`           | 직접 호출형                            | `seat-engine-detect.test.mjs:196` (`writeFileSync(file,"PS C:\\Users\\…>")` — 임시 파일에 글자를 쓰는 합성)                             | 상수로 한 번 거치는 형태 전부 — **원 사고 줄 포함**(`:31` 정의 · `:76` 읽기)                                                                                                                                                    |
| **P3 식별자 추적(같은 파일)**: `const X = <abs 리터럴>` 후 `X` 가 fs·exec 호출 인자로 흐름 | 원 사고 모양(상수 → `readFileSync(X)`) | 상수가 읽기 대상이 아니라 비교용인데 우연히 같은 호출에 쓰이는 경우(이 저장소 109줄 중 확인된 사례 0 〔직접〕)                          | ⓐ **호출된 함수 안에서** fs 에 닿는 형태(R 5줄 중 **5줄 전부** — `checkRoleWrite`·`captureGitStatus`·수집기 기본값) ⓑ 다른 모듈이 import 하는 상수(#37·38 `orca-adapter.mjs`, #71 `hyk171-cycle4b1-fixtures.mjs`) ⓒ 환경변수 값 |
| **P4 동적(fs 대리 / 샌드박스 실행)**                                                       | 실행 중 실제로 닿은 경로               | 없음(실제로 닿은 것만)                                                                                                                  | 안 돈 분기 · 로컬에서만 도는 분기. 비용 큼(시험 전부를 실행해야 함 · 이 조사에서 실행 0)                                                                                                                                        |

**결론: 조건부.**

- **성립하는 부분(P3)**: «같은 파일 안에서 abs 리터럴(이스케이프 포함, 주석 제외)이 상수로 묶여 `node:fs`·`node:child_process` 호출 인자나 `cwd:` 로 흘러간다» 는 정적으로 가를 수 있다. 오탐은 0 으로 측정됐고(109줄에서 사례 0) 이는 HYK-394 가드가 쓴 «좁은 모양 + 수동 보정» 방식과 같은 종류의 주장이다. **이 모양이 이슈가 지목한 원 사고의 모양이다.**
- **성립하지 않는 부분**: 현재 남은 실물 의존 R 5줄은 **모두 호출 대상 안에서 닿는(`(간)`·기본값) 형태**라 P3 로도 못 잡는다(〔추론〕 — 도구를 만들어 돌린 것은 아니다). «글자가 있다» 와 «닿는다» 를 일반적으로 가르려면 호출 그래프·데이터 흐름이 필요하다 = HYK-394 가드 헤더가 스스로 선을 그은 영역(«general data-flow analysis … not attempt»).
- **HYK-338 주의(두더지 잡기)**: P1/P1′ 으로 «글자 0» 을 목표로 삼으면 **합성 입력 87줄 + 주석 17줄을 쫓아다니는 일**이 되고(이슈의 실제 위험인 R 은 5줄뿐) 그 사이 실물 의존은 환경변수·상수·호출 대상으로 옷을 갈아입는다. 그래서 «글자»가 아니라 «**닿는 경로**» 를 정의로 삼아야 한다 → §7.

## 7. 가드 설계 제안 (ⓓ)

### 7-1. 놓는 자리 — 기존 HYK-394 가드 위

〔직접〕현재 구조: `scripts/check/live-harness-scratch-guard.mjs`(변경 파일 `*.mjs`/`*.js` 만 스캔 · `resolveChangedFiles` 재사용 · 자기 제외 2파일) + 시험 `live-harness-scratch-guard.test.mjs`(합성 양성/음성/변이/보정) + 와이어 시험 `…-wire.test.mjs`(실 git 픽스처로 pre-commit 실차단) · `hooks/pre-commit` **Step 4** · `.github/workflows/enforce.yml` 의 `live-harness-scratch-guard -- changed-files …` 단계 · `enforcement-inventory.json` 항목 `live-harness-scratch-guard`(`substrate: git`, 설치 대상 `hooks/pre-commit`).

제안: **같은 모양의 새 가드 한 벌**(`abs-path-literal-guard`, 가칭)을 **옆에** 얹는다 — 기존 가드를 고쳐 넓히지 않는다(HYK-394 가드는 «좁게 정확한 것»이 장점이고 그 시험의 보정값(ⓒ 전수 0건)을 건드리면 두 의도가 섞인다). 재사용: `resolveChangedFiles` · `TARGET_EXT_RE` · 자기 제외 목록 · 와이어 시험 틀.

### 7-2. 무엇을 RED 로 하나 — «닿는 경로»를 좁게 정의

| 등급   | 모양                                                                                                                                    | 기본 동작                 |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **V1** | abs 리터럴(백슬래시 1개·2개 · 슬래시 · `orca/workspaces` · `/Users/`)이 같은 호출식 안에서 `fs`·`child_process` 인자 또는 `cwd:` 값이다 | **RED**(예외 표기 없으면) |
| **V2** | `const X = <abs 리터럴>` 후 같은 파일에서 `X` 가 위 호출의 인자·`cwd:` 로 쓰인다(원 사고 모양)                                          | **RED**(예외 표기 없으면) |
| **V3** | abs 리터럴이 있지만 같은 파일 안 fs·exec 로 흐르지 않는다(합성 입력 · 비교용 상수)                                                      | 통과 · **개수만 보고**    |
| **V4** | 주석 속 abs 리터럴                                                                                                                      | 통과(주석 제거 후 판정)   |

패턴: 백슬래시를 `[\\/]+` 로 받아 `C:\Users`·`C:\\Users`·`C:/Users` 를 한 정규식으로, 확장 후보 `D:[\\/]+문서관리`(조각 D 가 정한 뒤). 주석 제거는 `engine-name-literal.test.mjs` 가 이미 쓰는 «주석 제거 + 문자열/템플릿 리터럴 추출» 토크나이저를 **재사용 후보로 읽었을 뿐 이 라운드에서 가져다 쓸 수 있는지는 확인하지 않았다**(〔못쟀다〕).

### 7-3. 변경 파일만 vs 전수

- **변경 파일만**(pre-commit staged · CI base-sha, HYK-394 와 같음) — 1차 방어. 이 방식은 «이미 커밋된 파일의 기존 위반은 안 본다» 는 한계가 있다(HYK-394 시험 ⓗ 이 스스로 «측정만»으로 남긴 한계).
- **전수 1회 보정 시험**(HYK-394 시험 ⓒ 와 같은 방식: `scripts/` 전체를 훑어 V1/V2 가 **0건**임을 단언) — 이 시험이 «잔존 0» 을 기계로 고정한다. 〔추론〕 현재 V1/V2 는 0 일 가능성이 높다(P3 형태 R 줄이 §2 에서 0 이므로) — 조각 A 가 실측한다.
- 결론: **둘 다**. 변경 파일 게이트 = 신규 유입 차단 · 전수 보정 시험 = 기존 잔존 0 고정(+ V3 개수 래칫 = 늘어나면 보고).

### 7-4. 예외 표기 — 사유 필수 · 헛가드 방지

- 줄 표지(제안 문면): `// abs-path-ok(<kind>): <사유 ≥ 10자>` 를 **같은 줄 또는 바로 윗줄**에 둔다. `<kind>` ∈ `synthetic` · `frozen-fixture` · `env-gated` · `production-default`.
- **빈 사유 · 사유가 너무 짧음 · 알 수 없는 kind = RED**(표지가 있어도). 표지만 달면 통과하는 구멍을 막는다.
- **헛가드(stale 표지) 방지**: 표지가 있는데 인접 줄에 abs 리터럴이 없으면 **경고(보고)** — 표지가 남아 의미 없이 쌓이는 것을 막는다. **표지 총수 래칫**: 전수 보정 시험이 표지 개수의 상한을 박고(늘리려면 시험 상수를 같이 고침 = 검토가 보게 됨).
- `env-gated` 표지는 같은 파일에 `skip:` 사유 문자열이 있고 `process.env[...]` 로 값을 받는 형태(468 의 `HYK442_LIVE_CODER_MD_PATH`)여야 통과 — 이 모양 자체를 «모범»으로 시험이 고정한다.

### 7-5. 두 곳 (엔진 무관 = git hook + CI)

- `hooks/pre-commit` 에 **Step 5** 로 체인(HYK-394 가 Step 4 를 붙인 방식과 같은 자리 · 앞 단계 종료코드 보존 · 스크립트/노드 부재 시 fail-open + CI 가 미러 — 같은 자세).
- `.github/workflows/enforce.yml` 에 `abs-path-literal-guard -- changed-files …` 단계(`--mode ci --base-sha …`)를 live-harness-scratch 단계 바로 뒤에 추가.
- `enforcement-inventory.json` 에 항목 1개(`substrate: git`) + 와이어 시험(실 git 픽스처 · mode staged/ci 둘 다 · 변이: Step 5 블록을 지우면 같은 입력이 새어 나감). 설치된 훅 동기화(`hook-sync-check --install`)는 구현 조각의 «사람 손 단계»다(이 라운드에서 실행하지 않았다).

### 7-6. 이슈 완료 조건 2 «전수 grep 산출물에 잔존 0» 의 해석안 〔책임자 확인 대상〕

| 안  | 문면                                                                                                                                          | 현재 값                         | 평가                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | 1b grep 줄 수 = 0 (글자 자체를 없앤다)                                                                                                        | 109줄(+보충 88)                 | **권고하지 않음** — 합성 81 · 주석 17 줄을 지우는 일이고(시험 가독성 훼손) 위 P1 의 미탐 때문에 «0» 이 안전의 증거도 못 된다                        |
| B   | **«실물 의존 0»**: 분류 R 인 줄·칸이 0 이거나, 남은 것은 모두 `abs-path-ok(env-gated\|frozen-fixture\|production-default)` 표지 + 사유가 있다 | 칸 3(시험 2 + 기본값 1) · R 5줄 | **권고** — 이슈의 «왜 문제인가»(시험이 이 머신에만 있는 실물에 묶임)와 일치                                                                         |
| C   | **«V1/V2 가드 RED 0 + 전수 보정 시험 통과»** = 기계가 판정하는 정의                                                                           | 〔추론〕 0 (조각 A 에서 실측)   | **B 를 기계로 고정하는 최소 정의로 권고** — 단 C 는 B 의 부분집합(호출 대상 안에서 닿는 R 5줄은 못 잡음)이라 **C 단독은 «잔존 0» 을 과대 약속한다** |

**권고 = B(정의) + C(기계 판정) 를 함께**: «실물 의존 칸을 B 의 3가지(동결 사본/env 게이트+명시 skip/표지+사유)로 정리해 목록을 비우고(조각 C), 신규 유입은 가드(조각 A·B)가 V1/V2 로 막는다». 이 문면 자체가 판정 문면 해석이므로 **〔책임자 확인 대상〕**. 〔못쟀다〕: 이슈 완료 조건 1(«가드가 합성 절대 경로 리터럴을 pre-commit·CI 둘 다에서 RED» 음성 확인)은 위 V1/V2 정의에서만 성립한다 — **합성 입력(V3)을 RED 로 만들라는 뜻이면 오탐 87줄(1b 기준)을 낳는다**(이것도 확인 대상).

### 7-7. 규율 문면 (이슈 범위 2 · 지시서 상시 문면 제안)

«실물을 읽는 시험은 동결 사본을 픽스처로 저장소에 넣고(`scripts/check/fixtures/…`), 라이브 대조는 환경변수 게이트(경로는 값으로만 받고 소스에 쓰지 않는다) + `skip` 사유 문자열 + 설정됐는데 대상이 없으면 실패. 합성 입력은 `mkdtemp`/문자열 상수만. 경로가 실존하는지에 따라 분기가 갈리는 호출(`cwd:` · `statSync`)에 실물 경로를 쓰지 않는다.» — 이 문서에는 저장소 밖(지시서) 문면을 고치는 권한이 없으므로 ORCH 몫(〔책임자 확인 대상〕).

## 8. 조각 나눔 (ⓔ)

| 조각  | 내용                                                                    | 바꿀 파일 (예상)                                                                                                                                                                                                                                                | 크기                                            | 러너                                       | 그림자(보고만) → 빨강 순서                                                                |
| ----- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| **A** | 가드 코어 + 시험 + 전수 보정                                            | `scripts/check/abs-path-literal-guard.mjs`(신규) · `…test.mjs`(신규)                                                                                                                                                                                            | 소(가드 ~250줄 · 시험 ~350줄 추정 〔추론〕)     | 새 시험 단독 + 전건 러너 2회               | `--report-only`(종료코드 0 · V1/V2/V3 목록 stdout) 로 먼저 병합 → 실측 전수 값 확인       |
| **B** | 와이어: pre-commit Step 5 + CI 단계 + inventory 항목 + 와이어 시험      | `hooks/pre-commit` · `.github/workflows/enforce.yml` · `scripts/check/enforcement-inventory.json` · `…-wire.test.mjs`(신규)                                                                                                                                     | 소~중                                           | 와이어 시험(실 git 픽스처) + 전건 러너 2회 | **A 병합 + 그림자 값 확인 후** 빨강 전환(RED 로 켜는 것은 B). 훅 설치 동기화는 사람 단계  |
| **C** | 실물 의존 칸 수리(3칸 정리)                                             | `selfcheck-smoke.test.mjs`(칸 2: `mkdtemp` 비-git 폴더로 «진짜 비-git 폴더 → null» 을 검증) · `role-guard.test.mjs`(칸 1: 양쪽 분기를 시험이 명시하거나 `fs` 주입 · 프로덕션 변경은 별도 판단) · `partial-count-report.mjs` 사용 시험(칸 3: override 전수 확인) | 소~중(칸 1 은 프로덕션 변경 여부에 따라 달라짐) | 수리 파일 단독 + 전건 러너 2회             | B 와 독립(그림자 불필요). 단 «표지»(`abs-path-ok`)가 정해진 뒤(A)에 표지로 닫는 길이 열림 |
| **D** | 범위 확장 조사: `D:\문서관리…` 55파일 · 비코드 확장자 57파일/160줄 분류 | `docs/…` 조사 문서 1파일(코드 0)                                                                                                                                                                                                                                | 소(조사 1R)                                     | 없음                                       | A 의 패턴 확장 결정이 이 결과에 의존(조각 D 가 먼저면 A 의 패턴이 닫힌다)                 |

고정할 시험(조각 A·B 공통 · 합성만): TZ=UTC · 칸별 Linux(경로 부재 흉내 = `mkdtemp` 밑 «없는 경로» 합성; WSL·실 Linux 실행 0) · **Node 20 거동**(CI 기준 Node 20 · 로컬 Node 판 모양 단언 금지 — 지시서 고정 문면 59) · 자식 `node --test` 출력 단언 시 `--test-reporter=tap` 명시. 필수 변이: ⓐ JS 이스케이프 처리 제거 → 원 사고 모양 입력이 새는지 ⓑ 주석 제거 로직 제거 → 주석 17줄 모양이 오탐되는지 ⓒ 사유 길이 검사 제거 → 빈 표지가 통과하는지 ⓓ Step 5 블록 삭제 → 와이어 시험이 깨지는지. 각 변이는 «제자리 변이 → 시험 단독 → 바이트 복원 → sha256 재확인» 증거 규율을 따른다.

### 8-1. 등록 목록 (판정 1722 §5 방식)

이 라운드가 만든 파일의 종류 = `docs/HYK-*.md`. 이 종류를 처음 들인 커밋: `git log --diff-filter=A --reverse --format=%h -- 'docs/HYK-*.md'` → **`b9b7620`**(2026-08-29). `git show --stat b9b7620` 원문:

```
 docs/HYK-389-candidate0-capability-removal.md      | 147 ++++++++++++++
 scripts/check/hyk389-candidate0-inventory.json     | 198 +++++++++++++++++++
 scripts/check/hyk389-candidate0-inventory.test.mjs | 214 +++++++++++++++++++++
 3 files changed, 559 insertions(+)
```

| 후보 목록                                                                                                           | 닿음?          | 근거 한 줄                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hyk389-candidate0-inventory.json` / `.test.mjs`                                                                    | 안 닿음        | 그 문서의 내용 인벤토리(자기 문서 이름 지정)이고 `docs/` 를 열거하지 않는다 〔직접: `readdirSync(…docs…)` 검색 결과 2건 모두 다른 디렉터리〕                 |
| `docs/` 를 열거하는 코드                                                                                            | 안 닿음        | `installer-external-path-callers.mjs` = `docs/control-room-patches/` 만 · `control-room-patch-canonical-sync.mjs` = `docs/control-room-patches/` 만 〔직접〕 |
| `engine-name-literal.test.mjs` / `…-allowlist.json` (HYK-153 문서 첫 커밋 `32976d9` 동봉)                           | 안 닿음        | 스캔 대상 = `scripts/**/*.mjs`(비시험) 뿐(`listScanTargets`) 〔직접〕                                                                                        |
| `quality-check.mjs` (changed-files lint+format, `.md` 는 Prettier `--check`)                                        | **닿음(검사)** | 문서도 Prettier 형식 검사 대상 → 이 문서는 `prettier --write` 후 커밋(결과 파일에 대상 파일 기록)                                                            |
| `docs-budget-config.json`                                                                                           | 안 닿음        | 숫자는 STATUS·ORCH boot·PM 산출물 예산 3개뿐                                                                                                                 |
| 문서 이름을 직접 지정해 참조하는 파일 13곳(`relay-handshake.mjs` · `runner-lock.mjs` 등, `git grep -l 'docs/HYK-'`) | 안 닿음        | 이름 지정 참조뿐, 목록 열거 0                                                                                                                                |
| «언급 래칫» 계열                                                                                                    | 〔못쟀다〕     | 이름이 «언급 래칫»인 목록을 저장소에서 찾지 못했다(`mention`·`ratchet` 파일명 검색 0). 표에 없는 목록이 있으면 멈추라는 규칙의 취지상 여기에 적는다          |

**구현 조각 B 의 등록 후보**(가드 파일을 처음 들인 커밋 두 개의 `git show --stat` 원문):

(아래 두 블록은 `git show --stat` 의 파일명·줄 수 열을 옮기되 일부 파일명을 줄이고 막대 문자는 생략했다 — 요약 전사다.)

```
30eb22a HYK-394 3R: …add live-.harness detection guard…
 scripts/check/dispatch-gate-decision.mjs           |  18 ++
 scripts/check/hyk387-3r-receipt-pointer.test.mjs   |   9 +-
 scripts/check/hyk387-dispatch-record-required.test.mjs |  27 +--
 scripts/check/live-harness-scratch-guard.mjs       | 220 +++
 scripts/check/live-harness-scratch-guard.test.mjs  |  80 ++
 scripts/relay/hyk387-watch-result-default-wiring.test.mjs |  22 ++-

3acbd05 HYK-394-guard-wire-1: wire … into pre-commit+CI…
 .github/workflows/enforce.yml                      |   3 +
 hooks/pre-commit                                   |  32 ++-
 scripts/check/enforcement-inventory.json           |  23 ++
 scripts/check/live-harness-scratch-guard-wire.test.mjs | 249 +++
 scripts/check/live-harness-scratch-guard.mjs       |  21 +-
 scripts/check/live-harness-scratch-guard.test.mjs  | 184 +++
```

→ 새 가드 한 벌의 등록 후보 = 가드 스크립트 · 시험 · 와이어 시험 · `hooks/pre-commit` · `enforce.yml` · `enforcement-inventory.json` (+ 설치된 훅 동기화 도구가 보는 목록 〔못쟀다〕).

### 8-2. HYK-510 b-1 과의 교집합 (겹침만 적는다)

b-1 의 23파일 중 〔직접〕:

- **1b 109줄 집합과 겹침**: `scripts/supervisor/partial-count-wire.test.mjs`(#100 주석·#101 합성) · `teardown-shadow-wire.test.mjs`(#105 합성) · `watch-run-wake.test.mjs`(#108 합성) = **3파일 4줄 — 전부 S/C, R 0.**
- **JS 이스케이프 보충과 겹침**: `escalation-axis-wire.test.mjs`(`:35`) · `schedule-plan-core.test.mjs`(`:151`) = 2파일, 합성.
- **`D:\문서관리…` 집합과 겹침**: `dispatch-chain-axis-wire` · `dispatch-postcheck-axis-wire` · `partial-count-wire` · `reach-report` · `schedule-plan-core` · `watch-run-partial-count`(모두 `.test.mjs`) = 6파일(분류 〔못쟀다〕).
- **R 5줄이 속한 3파일(`role-guard.test.mjs` · `selfcheck-smoke.test.mjs` · `partial-count-report.mjs`)은 b-1 목록에 없다.** → 조각 C(수리)는 b-1 과 충돌하지 않는다. 가드(조각 A·B)는 b-1 의 위 파일들을 **합성 판정(V3 · 통과)** 으로 보게 되어 b-1 의 재작성과 서로 막지 않는다 〔추론〕.

## 9. 정직 한계 (이 문서가 못 한 것 · 틀렸을 수 있는 곳)

1. **분류는 코드 읽기다. 시험·도구를 한 번도 실행하지 않았다.** R/S/C 판정은 «리터럴 줄 + 호출 대상의 fs 사용» 을 읽은 결과이고, 자동 분류기와 대조한 값이 없다. 표 #84·90–92 는 호출 대상 전체를 따라가지 못한 〔추론〕이다.
2. **Linux 실행 0.** 칸 1–7 의 «Linux CI 에서» 열은 전부 〔추론〕이다(ENOENT → null · 이름 판정 분기 등). 실제 CI 로그·Linux 실행값을 보지 못했다.
3. **grep 원문 줄 수가 셸마다 다르다**(109 vs 99). 표 정본 = 109, Git-Bash 에서 빠지는 10줄은 `B-` 로 표시. ORCH 메모의 «63파일 · 52시험»은 재현하지 못했다(원인 〔못쟀다〕).
4. **«닿는다» 의 정의가 이 문서의 선택이다.** `statSync` 가 «없으면 null» 인 호출도 R 로 셌다(role-guard). 이 선택이 칸 수(3)를 바꾼다 — 더 좁게 세면 칸 수가 줄 수 있다. 또 role-guard (25)–(28)을 «알려진 역할이라 실물 미접촉»으로 S 에 둔 것은 `judgeCapTarget` 호출 조건을 읽은 판단이다(〔직접〕 `role-guard.mjs:309-312`) — 그 함수 밖(`normalizeToRepoRelative` 등)에 fs 호출이 없다는 것도 파일 안 fs 호출 4줄(`:1`·`:189`·`:213`·`:400`)이 전부라는 검색으로만 확인했다.
5. **전수가 아닌 곳**: JS 이스케이프 88줄은 분류를 줄 단위로 표에 올리지 않고 집계만 했다(근거 = 같은 줄 fs 호출 검색 1줄 + 호출 대상 샘플 읽기). `D:\문서관리…` 55파일과 비코드 57파일은 분류하지 않았다(조각 D).
6. **가드 설계는 제안이다.** 패턴·토크나이저 재사용·표지 문면·초기값(V1/V2 = 0)은 구현 조각에서 실측하기 전까지 모두 〔추론〕이다. 표지 문면 `abs-path-ok(...)` 은 이 저장소에 이미 있는 어떤 표지와도 충돌 검사를 하지 않았다.
7. **판정 문면 해석(§7-6)은 〔책임자 확인 대상〕이다.** 이 문서는 해석안을 제안할 뿐 판정하지 않는다.
8. 〔못쟀다〕: 본체 `C:\Users\Administrator\Documents\HARNESSENGINEERING\.harness` 및 관제실 파일은 읽지 않았다(지시서 금지 · 이 조사에 필요하지 않음).

## 10. 조각 C 결과 (HYK-476-abs-path-slice-c-1 · 시험만 · 같은 가지 덧붙이기)

> §1–§9 는 바이트 무변이다(이 절만 덧붙임). 변경 = 시험 3파일 + 이 문서 · 프로덕션 0줄 · 새 파일 0 · 저장소 안 모듈 새 import 0.
> 표식: 〔직접〕 = 이 라운드에서 이 기계(Windows · node v26)로 실행·계측한 값 · 〔추론〕 = 코드 읽기 · 〔못쟀다〕 = 측정하지 못함(Linux CI · Node 20 실행 0).

### 10-1. R 5줄의 새 분류 (§2 기호 그대로)

| 표 # | 옛 위치                                              | 옛 분류 | 새 분류  | 새 상태                                                                                                                                                                                     |
| ---- | ---------------------------------------------------- | ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22   | `role-guard.test.mjs:631` `winRoot`                  | R(간)   | **S**    | (42) 의 뿌리가 합성 «부재» 뿌리(`C:/Users/hyk476-absent-root/HARNESSENGINEERING`)로 바뀌고, 존재하지 않음이 전제 단언 2개로 고정됨(`:636` 부근). 실제 저장소 경로는 이 칸에서 사라짐        |
| 23   | `role-guard.test.mjs:650` `/c/Users/…` 철자          | R(간)   | **S**    | 뿌리 문자열에서 파생(`/c${winRoot.slice(2)}/…`)                                                                                                                                             |
| 24   | `role-guard.test.mjs:654` `/mnt/c/Users/…` 철자      | R(간)   | **S**    | 위와 같음(`/mnt/c${winRoot.slice(2)}/…`)                                                                                                                                                    |
| 30   | `selfcheck-smoke.test.mjs:138` `captureGitStatus(…)` | R       | **S**    | (9) 는 `mkdtempSync` 로 만든 «실존하는 합성 비-git 폴더», 새 (9b) 는 «실존하지 않는 합성 cwd». 실제 임시 경로 리터럴 0                                                                      |
| 99   | `partial-count-report.mjs:149` 기본값                | R(P)    | **R(P)** | 프로덕션 기본값은 무변(이 조각 밖) → 분류는 R(P) 그대로. 그러나 **이 기본값을 실제로 읽는 시험 호출은 1건 → 0건**(10-2 칸 3). 즉 «시험이 실물에 닿는 칸»은 0, 남은 것은 프로덕션 상수 1줄뿐 |

### 10-2. 칸 1 · 2 · 3 의 «바꾸기 전 → 뒤» 한 줄씩

- **칸 1 (role-guard (42))** — 전: 개발 PC 에서는 철자 12종 중 3종(`C:/…` · 역슬래시 · 소문자 `c:/…`)이 `judgeByIdentity` 의 «신원 판정», 나머지 9종은 «이름 판정»(경로 `/c/…` · `/mnt/c/…` 는 stat 실패)으로 거부되고, CI(본체 경로 부재)는 12종 모두 이름 판정 〔직접 + 추론〕 → 같은 단언이 서로 다른 분기를 통과. 뒤: (42) = «이름 판정» 칸(합성 부재 뿌리 · cap 파일 부재를 전제 단언으로 고정 → 신원 판정이 돌 수 없음), 신규 (42b) = «신원 판정» 칸(실존 합성 뿌리 · 합성 cap 파일 · 하드 링크 별칭은 이름으로는 허용될 철자라 **신원 판정만이** 거부 → 분기 판별 단언). 두 칸 모두 기존 단언 줄(`ok false` · `cap 파일은 역할 미설정이면 거부`) 무변.
- **칸 2 (selfcheck-smoke (9))** — 전: 실물 임시 경로를 `cwd` 로 → 개발 PC 는 «git 이 아닌 폴더 → git 오류 → null», 리눅스는 〔추론〕 «폴더 없음 → ENOENT → null» 헛통과. 뒤: (9) = 실존 합성 비-git 폴더 + 폴더와 모든 조상에 `.git` 없음을 전제 단언, (9b) = 실존하지 않는 합성 cwd → null(옛 헛통과 이유를 «이름 붙은 별도 칸»으로 남김). `assert.equal(result, null)` 무변.
- **칸 3 (`DEFAULT_EXTRA_REPO_ROOTS` 기본값에 기대는 시험)** — 전: partial-count · watch-run 계열 시험 61파일에 fs 스파이와 «기본값 배열 로깅»(제자리 변이 후 복원), 그 수입자 시험 3파일에 fs 스파이만 달아 단독 실행한 결과 **기본값을 실제로 읽는 호출은 1건** = `schedule-plan-core.test.mjs` HYK-369 P1-3 칸(실제 `watch-run.mjs` 자식 · 에디터 저장소 `existsSync` 2회). 뒤: 그 칸이 이미 쓰던 «관제실·외부 상태 차단 인자»(`--no-reach` · `--dispatch-start-store`)와 같은 꼴로 `--no-partial-count` 를 입력에 덧붙임 → 같은 계측에서 에디터 경로 접근 0 · 21/21 초록. watch-run CLI 에는 extra-root 주입 인자가 없어 «합성 extraRepoRoots» 를 넘길 수 없었다(프로덕션 변경 필요 → 이 조각 밖) — 그래서 주입이 아니라 «단계 차단»이다. 이 칸은 `process.platform !== "win32"` 이면 통째로 skip 이라 리눅스 CI 에서는 애초에 돌지 않는다 〔직접: 시험 파일 `skip:` 줄〕.

### 10-3. 남은 R · 조각 A+B 가 이 결과에 기대는 것

- 남은 R: **#99 한 줄**(프로덕션 상수 · R(P)). 시험 쪽 R 은 0. §3 의 «실물 의존 칸 3» 중 시험 칸 2 + 조건부 기본값 칸의 시험 호출 1 이 모두 합성으로 바뀜.
- 알게 된 것 1: (42) 의 철자들은 `judgeCapTarget` 이 «다른 파일»(null) 이라고 해도 하류 `normalizeToRepoRelative` + `decideWithoutKnownRole` 이 같은 거부를 내므로, **(42) 는 이름 판정이 깨져도 초록이다**(층별 변이 `judgeCapTarget` 이름 비교를 늘 null 로 → (42)·(42b) 초록, 이름 판정 전용 칸 (53)·(60)·(66) 이 빨강 〔직접〕). 즉 (42) 는 «이름 판정 단독 감시» 가 아니라 «분기와 무관하게 거부된다» 의 감시다.
- 조각 A+B(가드)가 기대는 것: 이 조각 뒤 시험 파일에는 `C:/Users/Administrator/Documents/HARNESSENGINEERING` · `C:/Users/Administrator/AppData/Local/Temp` 가 «실물을 읽는 호출» 로 남지 않으므로, 가드의 «닿는 경로» 규칙을 시험에 걸어도 R 칸 때문에 빨강이 되는 곳은 0 이다(§2 의 S 87 + 새 S 4 + 주석 17 은 가드 정책이 별도로 판단 — 이 라운드는 가드 자체를 건드리지 않음).

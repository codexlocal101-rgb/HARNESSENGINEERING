// HYK-285-always-1 (coder-task.md §2-E) -- 어제 병합된 각성 배선
// (wake-wire.mjs)이 이 기존 주기(watch-run.mjs)에 실제로 결선됐는지의
// 계약 시험.
//
// ★헛시험 방지: 프로덕션 진입점(watch-run.mjs)을 자식 프로세스로 실제
// 실행한다(코어 import 흉내 금지) -- admission-sweep-wire.test.mjs/
// wake-wire.test.mjs와 동일한 방식.
//
// 전송은 --wake-fake-exec-log(wake-wire.mjs가 이미 내보내는
// buildFakeExecFn을 그대로 재사용하는 시험 seam)로 가로챈다 -- 실 orca
// 호출 0. `--admission-sweep-ledger`만 주고 `--admission-sweep-lock`은
// 주지 않는다 -- runSweepStep 자신의 가드가 lockPath 없이는 sweep
// 트리거(실 orca 조회를 만드는 경로)를 아예 돌리지 않으므로, 이 시험이
// wake의 activeRoundCount 읽기만 켜고 sweep은 끈 채로 유지한다(watch-
// run.mjs §admissionSweep 게이트 완화 주석 참조).
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 좌석 전송이 실물 orca와 실제로 통신하는지는 이 시험 범위 밖이다
//    (--wake-fake-exec-log로만 검증 -- 라이브 왕복은 ORCH 몫).
// 2. wake-decide-core.mjs 자신의 판정 규칙(sustainTicks/cooldownMs/
//    maxTickAgeMs 각각의 경계값)은 wake-decide-core.test.mjs가 전담한다.
//    여기서는 "watch-run 주기에 결선됐는가"(opt-in·같은 줄 필드·쿨다운
//    영속·원장 fail-closed)만 본다.
// 3. 이 시험은 실제 detector(orch-stall-detect.mjs)를 이 저장소
//    (ROOT)를 대상으로 진짜로 돌린다 -- wake의 판정 재료(watch.log)는
//    "이번 tick이 append되기 *전*" 상태만 읽으므로(watch-run.mjs
//    runWakeStep 헤더 주석 참조) 실 detector의 결과와 무관하게
//    결정적이다. 쿨다운 연속성 시험(ⓒ)은 두 실행 사이에 watch.log를
//    같은 내용으로 재시딩해 "무엇이 영속하는가"를 wake-state.json 하나로
//    좁힌다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const WATCH_RUN_PATH = join(THIS_DIR, "watch-run.mjs");

function repoRoot() {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
}
const ROOT = repoRoot();

function tmpDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

// HYK-510 b-1: watchDir 의 부모(dirname)를 이 칸만의 폴더로 -- 감시 폴더의 부모에서 통제
// 파일(stop-reasons.json · admission-ledger.json 등)을 읽는 자식 감지기가 공용 임시 폴더의
// 남의 파일을 읽지 않게 한다. 정리는 칸 뒤 부모째.
function privateWatchDir(prefix) {
  const watchDir = join(tmpDir(prefix), "watch");
  mkdirSync(watchDir);
  return watchDir;
}

// HYK-510 b-1: 이 파일의 칸이 `--repo-root` 로 «이 저장소(ROOT) 자체» 를 주면 자식 감지기가
// 실제 워크트리들의 .harness(task 파일 · 결과 파일 · 영수증 경로)를 열거해 읽는다(실제 워크트리
// 수백 건 · 본체 수백 건 읽기 -- 2026-12-12 추적). wake 의 판정 재료는 watch.log 라 감지기 결과와
// 무관하므로(머리 주석 3) 합성 저장소(git init · 빈 .harness)를 대신 준다. watch-run CLI 가 감지기
// 경로를 `<repoRoot>/scripts/supervisor/orch-stall-detect.mjs` 로 고정 계산하므로 합성 저장소의
// `scripts` 는 실제 scripts 로의 링크다 -- 감지기는 여전히 진짜 자식 프로세스로 돈다.
const SYNTHETIC_ROOT = tmpDir("hyk510-wake-root-");
execFileSync("git", ["init", "-q", SYNTHETIC_ROOT]);
mkdirSync(join(SYNTHETIC_ROOT, ".harness"));
symlinkSync(join(ROOT, "scripts"), join(SYNTHETIC_ROOT, "scripts"), "junction");
process.on("exit", () => {
  // 링크 자체만 지운다(rmdir/unlink 는 링크를 따라가지 않는다) -- 실제 scripts 는 건드리지 않는다.
  const link = join(SYNTHETIC_ROOT, "scripts");
  try {
    rmdirSync(link);
  } catch {
    try {
      unlinkSync(link);
    } catch {
      // 이미 없으면 그대로 둔다.
    }
  }
  rmSync(SYNTHETIC_ROOT, { recursive: true, force: true });
});

function readJsonl(p) {
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function isoAgo(minutesAgo) {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

// wake-wire.mjs가 실제로 --live 좌석 후보를 조회하는 지점(§1-C)의
// 시험 seam과 동일한 모양(--wake-fake-terminal-list-json) -- 정확히
// 1개 후보(ORCH 전용 위치 MAIN_REPO_PATH)만 주면 fail-closed 없이
// 그 좌석으로 전송을 시도한다(wake-wire.test.mjs와 동일 픽스처, 재구현
// 0 -- 이 파일도 그 상수·모양을 그대로 복사한다).
const MAIN_REPO_PATH = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
function fakeTerminalListJson() {
  return JSON.stringify([
    { handle: "term_fake_orch", worktreePath: MAIN_REPO_PATH, ptyId: "pty-1" },
  ]);
}

// wake-decide-core가 실제로 읽는 두 필드(unconsumed_status/verdict)만
// 채운다 -- reach-report-core.mjs LOG_LINE_RE가 요구하는 최소 형식
// (wake-wire.test.mjs buildLogLine과 동일한 축소 형태, 재구현 0).
function seedLine(minutesAgo, unconsumedVerdict) {
  return `${isoAgo(minutesAgo)} exit=0 verdict=PROGRESSING reason=NO_PLEDGES_RECORDED unconsumed_status=UNCONSUMED_JUDGED unconsumed_verdict=${unconsumedVerdict} unconsumed_worst_count=1 unconsumed_worktrees=1`;
}

function sustainedWatchLogText() {
  return (
    [
      seedLine(20, "SUSPECTED_UNCONSUMED"),
      seedLine(5, "SUSPECTED_UNCONSUMED"),
    ].join("\n") + "\n"
  );
}

function ledgerWithOneActive() {
  return JSON.stringify({
    schema_version: "admission-ledger/v1",
    epoch: isoAgo(60),
    reservations: {
      "r-1": {
        status: "ACTIVE",
        admitted_at: isoAgo(10),
        completed_at: null,
        suspect_at: null,
        role: "CODER",
        seat_key: "seat-1",
      },
    },
  });
}

function runWatchRun(args) {
  // HYK-510 2R 조각 a(판정 2322 §3-1): 이 파일의 칸들은 `--repo-root ROOT`(이 저장소)로 자식을
  // 돌려, 자식이 실제 워크트리들을 열거해 관제실 `watch/dispatch-start-observations.json` 에
  // 관측을 이어붙였다(2026-12-11 단독 실행 전후 sha 실측). 칸마다 이미 주는 `--watch-dir`
  // (합성 mkdtemp) 안으로 그 저장소를 돌린다 -- 단언 무변.
  const watchDirIdx = args.indexOf("--watch-dir");
  const injected =
    watchDirIdx >= 0 && typeof args[watchDirIdx + 1] === "string"
      ? [
          "--dispatch-start-store",
          join(args[watchDirIdx + 1], "dispatch-start-observations.json"),
        ]
      : [];
  return spawnSync("node", [WATCH_RUN_PATH, ...args, ...injected], {
    encoding: "utf8",
  });
}

function lastWatchLogLine(watchDir) {
  const text = readFileSync(join(watchDir, "watch.log"), "utf8");
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines[lines.length - 1];
}

function parseWakeTokens(line) {
  const m = /wake_status=(\S+) wake_verdict=(\S+) wake_sent=(\S+)/.exec(line);
  return m ? { status: m[1], verdict: m[2], sent: m[3] } : null;
}

// ---------------------------------------------------------------------------
// ⓐ opt-in 안 주면 -- 전송 0, wake_* 파일 0, 기존 로그 형식 불변
// ---------------------------------------------------------------------------
test("wake opt-in 안 주면: watch-run.mjs는 wake 단계를 아예 돌리지 않는다 (wake_* 필드 0, wake-state/wake-receipts 파일 0) (1/1)", () => {
  const watchDir = privateWatchDir("hyk285-always-noopt-");
  try {
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    assert.equal(
      line.includes("wake_"),
      false,
      `wake_* token leaked into watch.log without opt-in: ${line}`,
    );
    assert.equal(existsSync(join(watchDir, "wake-state.json")), false);
    assert.equal(existsSync(join(watchDir, "wake-receipts.jsonl")), false);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// ⓑ opt-in 주고 WAKE 조건 충족 -> wake_sent=true, 영수증에 execMode/
//    injectedSeams, 가짜 exec 로그에 텍스트->제출 두 argv
// ---------------------------------------------------------------------------
test("wake opt-in + --wake-live + 가짜 execFn: 연속 2 tick SUSPECTED_UNCONSUMED + 활성 라운드 1 -> wake_sent=true, 영수증에 execMode=fake/injectedSeams, 가짜 exec 로그에 텍스트->제출 두 argv (1/1)", () => {
  const watchDir = privateWatchDir("hyk285-always-wake-");
  try {
    writeFileSync(join(watchDir, "watch.log"), sustainedWatchLogText(), "utf8");
    const ledgerPath = join(watchDir, "ledger.json");
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    const statePath = join(watchDir, "wake-state.json");
    const wakeLogPath = join(watchDir, "wake-receipts.jsonl");
    const fakeExecLog = join(watchDir, "fake-exec.jsonl");
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-ledger",
      ledgerPath,
      "--wake",
      "--wake-state",
      statePath,
      "--wake-log",
      wakeLogPath,
      "--wake-live",
      "--wake-fake-exec-log",
      fakeExecLog,
      "--wake-fake-terminal-list-json",
      fakeTerminalListJson(),
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    const tokens = parseWakeTokens(line);
    assert.ok(tokens, `wake_* tokens missing from watch.log line: ${line}`);
    assert.equal(tokens.verdict, "WAKE");
    assert.equal(tokens.sent, "true");
    assert.equal(existsSync(statePath), true);
    const receipts = readJsonl(wakeLogPath);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].verdict, "WAKE");
    assert.equal(receipts[0].sent, true);
    assert.equal(receipts[0].execMode, "fake");
    assert.deepEqual(receipts[0].injectedSeams, [
      "fake-exec-log",
      "fake-terminal-list-json",
    ]);
    // 조회(terminal list) -> 텍스트 -> 제출(--enter) 세 argv가 순서대로
    // 나간다(wake-wire.mjs sendTextThenSubmit -- 재구현 0, 결과만 확인).
    const execCalls = readJsonl(fakeExecLog);
    assert.equal(execCalls.length, 3);
    assert.deepEqual(execCalls[0].argv, ["terminal", "list", "--json"]);
    assert.equal(execCalls[2].argv.includes("--enter"), true);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// ⓒ 쿨다운 상태 파일이 «주기 실행 사이»에 유지된다: 두 번 연속 실행하면
//    두 번째는 쿨다운으로 HOLD(sent=false).
// ---------------------------------------------------------------------------
test("wake 쿨다운 영속: 같은 --wake-state로 두 번 연속 실행하면 두 번째는 HOLD_COOLDOWN(sent=false) -- 상태 파일이 프로세스 경계를 넘어 유지된다 (1/1)", () => {
  const watchDir = privateWatchDir("hyk285-always-cooldown-");
  try {
    const ledgerPath = join(watchDir, "ledger.json");
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    const statePath = join(watchDir, "wake-state.json");
    const wakeLogPath = join(watchDir, "wake-receipts.jsonl");
    const commonArgs = (fakeExecLog) => [
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-ledger",
      ledgerPath,
      "--wake",
      "--wake-state",
      statePath,
      "--wake-log",
      wakeLogPath,
      "--wake-live",
      "--wake-fake-exec-log",
      fakeExecLog,
      "--wake-fake-terminal-list-json",
      fakeTerminalListJson(),
    ];

    writeFileSync(join(watchDir, "watch.log"), sustainedWatchLogText(), "utf8");
    const fakeExecLog1 = join(watchDir, "fake-exec-1.jsonl");
    const r1 = runWatchRun(commonArgs(fakeExecLog1));
    assert.equal(r1.status, 0, r1.stderr);
    const tokens1 = parseWakeTokens(lastWatchLogLine(watchDir));
    assert.equal(tokens1.verdict, "WAKE");
    assert.equal(tokens1.sent, "true");
    assert.equal(existsSync(statePath), true);

    // watch.log를 run1 이전과 동일한 (연속 2 tick sustained) 내용으로
    // 다시 심는다 -- run1의 실 detector가 자기 tick을 더했으므로, 이
    // 시험이 "판정 재료(sustained 여부)"가 아니라 "쿨다운 상태 파일의
    // 영속" 하나만 가려서 확인하기 위함이다(헤더 정직 한계 3 참조).
    writeFileSync(join(watchDir, "watch.log"), sustainedWatchLogText(), "utf8");
    const fakeExecLog2 = join(watchDir, "fake-exec-2.jsonl");
    const r2 = runWatchRun(commonArgs(fakeExecLog2));
    assert.equal(r2.status, 0, r2.stderr);
    const tokens2 = parseWakeTokens(lastWatchLogLine(watchDir));
    assert.equal(tokens2.verdict, "HOLD");
    assert.equal(tokens2.sent, "false");
    const receipts = readJsonl(wakeLogPath);
    assert.equal(receipts.length, 2);
    assert.equal(receipts[1].reasonCode, "HOLD_COOLDOWN");
    // 쿨다운이 실제로 전송을 막았다는 증거 -- 두 번째 실행의 가짜 exec
    // 로그는 비어 있다(텍스트/제출 argv가 하나도 안 나갔다).
    assert.equal(existsSync(fakeExecLog2), false);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// ⓓ 원장을 못 읽을 때(원장 경로 미설정) -> UNDECIDABLE로 접힌다(조용히
//    "활성 라운드 0"으로 접지 않는다).
// ---------------------------------------------------------------------------
test("wake 원장 미설정: --admission-sweep-ledger 없이 --wake만 주면 activeRoundCount를 읽을 수 없어 UNDECIDABLE로 접힌다(0으로 조용히 접지 않는다) (1/1)", () => {
  const watchDir = privateWatchDir("hyk285-always-undecidable-");
  try {
    writeFileSync(join(watchDir, "watch.log"), sustainedWatchLogText(), "utf8");
    const statePath = join(watchDir, "wake-state.json");
    const wakeLogPath = join(watchDir, "wake-receipts.jsonl");
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--wake",
      "--wake-state",
      statePath,
      "--wake-log",
      wakeLogPath,
      // --wake-live 없음 -- 판정만 확인한다(전송 게이트는 별도 계약).
    ]);
    assert.equal(r.status, 0, r.stderr);
    const tokens = parseWakeTokens(lastWatchLogLine(watchDir));
    assert.equal(tokens.verdict, "UNDECIDABLE");
    assert.equal(tokens.sent, "false");
    const receipts = readJsonl(wakeLogPath);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].reasonCode, "ACTIVE_ROUNDS_UNKNOWN");
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// admissionSweep 게이트 완화 회귀 -- ledger만 주고 lock을 안 주면
// runSweepStep은 여전히 notRun(실 orca 호출을 만드는 sweep 트리거는 돌지
// 않는다, watch-run.mjs 주석 참조) -- 하지만 HYK-481부터는 이 조합이
// "아무것도 설정 안 함"과 같은 문장으로 남지 않는다: 로그 한 줄과
// last-run.json 양쪽에 SWEEP_CONFIGURED_WITHOUT_LOCK 사유 코드가 값으로
// 찍힌다(2026-08-12~09-16 실사고 -- 예약 작업이 lock 플래그를 빠뜨려도
// `ran:false`만 보여서 sweep이 죽은 것을 한 달 넘게 아무도 못 봤다).
// ---------------------------------------------------------------------------
test("admission-sweep-ledger만 주고 admission-sweep-lock을 안 주면: sweep 트리거는 여전히 안 돌지만(실 orca 호출 0), 로그와 last-run.json 양쪽에 SWEEP_CONFIGURED_WITHOUT_LOCK이 '미설정'과 다른 값으로 찍힌다 (1/1)", () => {
  const watchDir = privateWatchDir("hyk285-always-sweepgate-");
  try {
    const ledgerPath = join(watchDir, "ledger.json");
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-ledger",
      ledgerPath,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    assert.equal(
      line.includes(
        "sweep_status=NOT_RUN sweep_reason=SWEEP_CONFIGURED_WITHOUT_LOCK sweep_recovered=NONE",
      ),
      true,
      `expected the ledger-without-lock reason code in watch.log, got: ${line}`,
    );
    const lastRun = JSON.parse(
      readFileSync(join(watchDir, "last-run.json"), "utf8"),
    );
    assert.equal(lastRun.sweep.ran, false);
    assert.equal(lastRun.sweep.reasonCode, "SWEEP_CONFIGURED_WITHOUT_LOCK");
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-481 회귀 -- admissionSweep을 아예 안 주면(기존 계약) 세그먼트도
// reasonCode도 여전히 0이다("미설정"은 그대로 조용하다, §2 회귀 0).
// ---------------------------------------------------------------------------
test("admission-sweep-ledger/lock을 둘 다 안 주면: sweep 세그먼트도 last-run.json의 reasonCode도 없다(순수 미설정은 지금 그대로 조용하다) (1/1)", () => {
  const watchDir = privateWatchDir("hyk481-sweep-unconfigured-");
  try {
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    assert.equal(
      line.includes("sweep_status="),
      false,
      `sweep segment leaked into watch.log with nothing configured: ${line}`,
    );
    const lastRun = JSON.parse(
      readFileSync(join(watchDir, "last-run.json"), "utf8"),
    );
    assert.equal(lastRun.sweep.ran, false);
    assert.equal("reasonCode" in lastRun.sweep, false);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-482 (HYK-481 검토 P2) -- 위 "ledger만" 칸의 거울. lock만 주고 ledger를
// 빠뜨리면 예전에는 CLI 조립부가 admissionSweep을 null("미설정")로 접어
// 로그와 last-run.json이 "아무것도 설정 안 함"과 글자까지 같았다. 이제는
// 빠진 쪽(ledger)을 이름에 쓴 SWEEP_CONFIGURED_WITHOUT_LEDGER가 남는다.
// sweep 트리거는 여전히 안 돈다(막는 동작 0 -- 실 orca 호출을 만드는 경로는
// 안 열린다): lock 파일이 만들어지지 않는 것으로 값으로 본다.
// ---------------------------------------------------------------------------
test("admission-sweep-lock만 주고 admission-sweep-ledger를 안 주면: sweep 트리거는 안 돌지만(lock 파일 0), 로그와 last-run.json 양쪽에 SWEEP_CONFIGURED_WITHOUT_LEDGER가 '미설정'과 다른 값으로 찍힌다 (1/1)", () => {
  const watchDir = privateWatchDir("hyk482-sweep-lock-only-");
  try {
    const lockPath = join(watchDir, "ledger.lock");
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-lock",
      lockPath,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    assert.equal(
      line.includes(
        "sweep_status=NOT_RUN sweep_reason=SWEEP_CONFIGURED_WITHOUT_LEDGER sweep_recovered=NONE",
      ),
      true,
      `expected the lock-without-ledger reason code in watch.log, got: ${line}`,
    );
    assert.equal(
      line.includes("SWEEP_CONFIGURED_WITHOUT_LOCK"),
      false,
      `lock-only must not be reported with the ledger-only reason code: ${line}`,
    );
    const lastRun = JSON.parse(
      readFileSync(join(watchDir, "last-run.json"), "utf8"),
    );
    assert.deepEqual(lastRun.sweep, {
      ran: false,
      reasonCode: "SWEEP_CONFIGURED_WITHOUT_LEDGER",
    });
    assert.equal(
      existsSync(lockPath),
      false,
      "lock-only must not run the sweep trigger (it would create/take the lock file)",
    );
    assert.equal(line.includes("wake_"), false, `wake leaked: ${line}`);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-482 -- 네 갈래(미설정 · ledger만 · lock만 · 둘 다) 중 sweep이 안 도는
// 세 갈래의 문장이 서로 다르다는 것을 한 칸에서 값으로 본다. 미설정만 로그에
// sweep 구간이 없고(무음), 나머지 둘은 서로 다른 사유 코드를 로그 한 줄과
// last-run.json 양쪽에 남긴다. 넷째("둘 다")는 위 "둘 다" 칸이 맡는다 -- 그
// 갈래는 실제로 sweep 트리거를 돌려 orca 조회를 만들기 때문에 이 칸이 같은
// 호출을 한 번 더 만들지 않는다. ⚠️못 보는 것: 플래그가 셋 이상이 되는 경우.
// ---------------------------------------------------------------------------
function runSweepLeg(prefix, flagBuilder) {
  const watchDir = privateWatchDir(prefix);
  try {
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      ...flagBuilder({
        ledgerPath: join(watchDir, "ledger.json"),
        lockPath: join(watchDir, "ledger.lock"),
      }),
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    const segment =
      /sweep_status=\S+ sweep_reason=\S+ sweep_recovered=\S+/.exec(line);
    const lastRun = JSON.parse(
      readFileSync(join(watchDir, "last-run.json"), "utf8"),
    );
    return { segment: segment ? segment[0] : null, sweep: lastRun.sweep };
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
}

test("sweep이 안 도는 세 갈래(미설정 · ledger만 · lock만)의 로그 문장과 last-run.json sweep 칸이 서로 다르고, 미설정만 로그에 sweep 구간이 없다 (1/1)", () => {
  const unset = runSweepLeg("hyk482-four-unset-", () => []);
  const ledgerOnly = runSweepLeg("hyk482-four-ledger-", ({ ledgerPath }) => {
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    return ["--admission-sweep-ledger", ledgerPath];
  });
  const lockOnly = runSweepLeg("hyk482-four-lock-", ({ lockPath }) => [
    "--admission-sweep-lock",
    lockPath,
  ]);
  // 미설정만 무음.
  assert.equal(unset.segment, null);
  assert.deepEqual(unset.sweep, { ran: false });
  assert.notEqual(ledgerOnly.segment, null);
  assert.notEqual(lockOnly.segment, null);
  // 나머지는 서로 다른 글자(로그 문장 · last-run.json 칸 둘 다).
  assert.notEqual(ledgerOnly.segment, lockOnly.segment);
  assert.notEqual(
    JSON.stringify(ledgerOnly.sweep),
    JSON.stringify(lockOnly.sweep),
  );
  assert.notEqual(ledgerOnly.sweep.reasonCode, lockOnly.sweep.reasonCode);
  assert.equal(ledgerOnly.sweep.reasonCode, "SWEEP_CONFIGURED_WITHOUT_LOCK");
  assert.equal(lockOnly.sweep.reasonCode, "SWEEP_CONFIGURED_WITHOUT_LEDGER");
  // 둘 다 "미설정"({ran:false} 단독)과도 다르다.
  assert.notEqual(
    JSON.stringify(ledgerOnly.sweep),
    JSON.stringify(unset.sweep),
  );
  assert.notEqual(JSON.stringify(lockOnly.sweep), JSON.stringify(unset.sweep));
});

// ---------------------------------------------------------------------------
// HYK-481 회귀 -- ledger + lock을 둘 다 주면(정상 실행) sweep이 실제로
// 돌아 ran:true를 남긴다 -- 세 갈래(미설정/ledger만/ledger+lock)가 서로
// 다른 값으로 구별된다는 것을 이 시험 파일 안에서 값으로 완결한다.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// HYK-320-wake-hold-reason-1 -- 주기 실행(watch-run.mjs) 경로의 영수증에도
// «보낸 결과 또는 보류 사유(status)» · ORCH 후보 수 · 후보 pane key 앞 8자가
// 남는다(기록만 -- 전송 거동은 위 기존 칸이 그대로 잠근다). 기대값은 전부
// 이 안에 손으로 적은 값 · 실제 orca 호출 0(가짜 exec 시험 seam) · 저장소
// 루트 대신 합성 임시 폴더를 --repo-root 로 쓴다.
// ---------------------------------------------------------------------------
const HYK320_TAB_A = "aaaa1111-0000-4000-8000-00000000000a";
const HYK320_LEAF_A = "bbbb2222-0000-4000-8000-00000000000b";
const HYK320_PANE_B =
  "cccc3333-0000-4000-8000-00000000000c:dddd4444-0000-4000-8000-00000000000d";

function hyk320Terminals(count) {
  const all = [
    {
      handle: "term_hyk320_a",
      worktreePath: MAIN_REPO_PATH,
      ptyId: "pty-a",
      tabId: HYK320_TAB_A,
      leafId: HYK320_LEAF_A,
    },
    {
      handle: "term_hyk320_b",
      worktreePath: MAIN_REPO_PATH,
      ptyId: "pty-b",
      paneKey: HYK320_PANE_B,
    },
  ];
  return JSON.stringify(all.slice(0, count));
}

function runHyk320WatchRunWake(prefix, terminalListJson) {
  const watchDir = privateWatchDir(prefix);
  const repoRoot = tmpDir(`${prefix}root-`);
  try {
    writeFileSync(join(watchDir, "watch.log"), sustainedWatchLogText(), "utf8");
    const ledgerPath = join(watchDir, "ledger.json");
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    const wakeLogPath = join(watchDir, "wake-receipts.jsonl");
    const fakeExecLog = join(watchDir, "fake-exec.jsonl");
    const r = runWatchRun([
      "--repo-root",
      repoRoot,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-ledger",
      ledgerPath,
      "--wake",
      "--wake-state",
      join(watchDir, "wake-state.json"),
      "--wake-log",
      wakeLogPath,
      "--wake-live",
      "--wake-fake-exec-log",
      fakeExecLog,
      "--wake-fake-terminal-list-json",
      terminalListJson,
    ]);
    return {
      r,
      receipts: readJsonl(wakeLogPath),
      execCalls: readJsonl(fakeExecLog),
      line: lastWatchLogLine(watchDir),
    };
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
    rmSync(repoRoot, { recursive: true, force: true });
  }
}

test("HYK-320 주기 실행 영수증: 후보 1개로 보냄 -> status=SENT · candidateCount=1 · 앞 8자 [aaaa1111] · 전송 3호출 (1/1)", () => {
  const { r, receipts, execCalls, line } = runHyk320WatchRunWake(
    "hyk320-always-sent-",
    hyk320Terminals(1),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parseWakeTokens(line).sent, "true");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].verdict, "WAKE");
  assert.equal(receipts[0].sent, true);
  assert.equal(receipts[0].status, "SENT");
  assert.equal(receipts[0].candidateCount, 1);
  assert.deepEqual(receipts[0].candidatePaneKeyPrefixes, ["aaaa1111"]);
  // 거동 같음: 조회 -> 텍스트 -> 제출.
  assert.equal(execCalls.length, 3);
  assert.deepEqual(execCalls[0].argv, ["terminal", "list", "--json"]);
  assert.equal(execCalls[1].argv[3], "term_hyk320_a");
  assert.equal(execCalls[2].argv.includes("--enter"), true);
});

test("HYK-320 주기 실행 영수증: 후보 2개로 보류 -> status=LIVE_HANDLE_AMBIGUOUS · candidateCount=2 · 앞 8자 [aaaa1111, cccc3333] · 전송 호출은 조회 1건뿐 (1/1)", () => {
  const { r, receipts, execCalls, line } = runHyk320WatchRunWake(
    "hyk320-always-cand2-",
    hyk320Terminals(2),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(parseWakeTokens(line).verdict, "WAKE");
  assert.equal(parseWakeTokens(line).sent, "false");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].sent, false);
  assert.equal(receipts[0].status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(receipts[0].candidateCount, 2);
  assert.deepEqual(receipts[0].candidatePaneKeyPrefixes, [
    "aaaa1111",
    "cccc3333",
  ]);
  // 거동 같음(보류 경우에도 보내지 않는다).
  assert.equal(execCalls.length, 1);
  assert.deepEqual(execCalls[0].argv, ["terminal", "list", "--json"]);
});

test("HYK-320 주기 실행 영수증: 후보 0개로 보류 -> status=LIVE_HANDLE_AMBIGUOUS · candidateCount=0 · 앞 8자 [] (1/1)", () => {
  const { receipts, execCalls } = runHyk320WatchRunWake(
    "hyk320-always-cand0-",
    hyk320Terminals(0),
  );
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].sent, false);
  assert.equal(receipts[0].status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(receipts[0].candidateCount, 0);
  assert.deepEqual(receipts[0].candidatePaneKeyPrefixes, []);
  assert.equal(execCalls.length, 1);
});

// ---------------------------------------------------------------------------
// HYK-320-wake-target-registered-1 -- 주기 실행(watch-run.mjs) 경로. 이 진입점은
// 등록부 경로 인자를 받지 않는다(watch-run.mjs 는 이 조각 범위 밖) -- 그래서 여기서
// 잠그는 것은 두 가지뿐이다: ⑴ 가짜 exec 시험 seam 에서는 새 규칙 그림자가 «꺼져»
// 있다(= 이 시험이 우연히 관제실 실제 등록부를 읽지 않는다 · 영수증 키 목록은
// 예전 그대로) ⑵ 후보 목록 상한 8 + «외 n» 은 주기 실행 영수증에도 적용된다.
// 그림자 «켜짐» 의 값(네 경우 · 등록부 없음/깨짐)은 wake-wire.test.mjs 가 잠근다.
// ---------------------------------------------------------------------------
function hyk320CapTerminals(count) {
  return JSON.stringify(
    Array.from({ length: count }, (_, i) => {
      const nn = String(i + 1).padStart(2, "0");
      return {
        handle: `term_hyk320_cap_${nn}`,
        worktreePath: MAIN_REPO_PATH,
        ptyId: `pty-cap-${nn}`,
        paneKey: `e00000${nn}-0000-4000-8000-000000000001:f00000${nn}-0000-4000-8000-000000000002`,
      };
    }),
  );
}

test("HYK-320 주기 실행 그림자 꺼짐: 가짜 exec 으로 후보 1개 보냄 -> 영수증 키 목록은 예전 그대로(그림자 칸 0) · 전송 3호출 (1/1)", () => {
  const { r, receipts, execCalls } = runHyk320WatchRunWake(
    "hyk320-always-shadowoff-",
    hyk320Terminals(1),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(receipts.length, 1);
  assert.deepEqual(Object.keys(receipts[0]), [
    "atMs",
    "verdict",
    "reasonCode",
    "sent",
    "live",
    "skippedLogLines",
    "execMode",
    "injectedSeams",
    "deliveryStage",
    "status",
    "candidateCount",
    "candidatePaneKeyPrefixes",
  ]);
  assert.equal(receipts[0].sent, true);
  assert.equal(execCalls.length, 3);
});

test("HYK-320 주기 실행 후보 상한: 후보 9개 -> 앞 8자 목록 8개 + candidateMoreCount=1 · candidateCount=9 · 전송 호출은 조회 1건뿐 (1/1)", () => {
  const { receipts, execCalls } = runHyk320WatchRunWake(
    "hyk320-always-cap9-",
    hyk320CapTerminals(9),
  );
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].sent, false);
  assert.equal(receipts[0].status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(receipts[0].candidateCount, 9);
  assert.deepEqual(receipts[0].candidatePaneKeyPrefixes, [
    "e0000001",
    "e0000002",
    "e0000003",
    "e0000004",
    "e0000005",
    "e0000006",
    "e0000007",
    "e0000008",
  ]);
  assert.equal(receipts[0].candidateMoreCount, 1);
  assert.equal(execCalls.length, 1);
  assert.deepEqual(execCalls[0].argv, ["terminal", "list", "--json"]);
});

test("admission-sweep-ledger + admission-sweep-lock을 둘 다 주면: sweep이 실제로 돌아 last-run.json에 ran:true가 찍힌다(세 갈래 중 정상 실행) (1/1)", () => {
  const watchDir = privateWatchDir("hyk481-sweep-full-config-");
  try {
    const ledgerPath = join(watchDir, "ledger.json");
    const lockPath = join(watchDir, "ledger.lock");
    writeFileSync(ledgerPath, ledgerWithOneActive(), "utf8");
    const r = runWatchRun([
      "--repo-root",
      SYNTHETIC_ROOT,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
      "--admission-sweep-ledger",
      ledgerPath,
      "--admission-sweep-lock",
      lockPath,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const line = lastWatchLogLine(watchDir);
    assert.equal(
      /sweep_status=\S+ sweep_reason=\S+ sweep_recovered=\S+/.test(line),
      true,
      `expected a real sweep segment in watch.log, got: ${line}`,
    );
    assert.equal(line.includes("sweep_status=NOT_RUN"), false);
    const lastRun = JSON.parse(
      readFileSync(join(watchDir, "last-run.json"), "utf8"),
    );
    assert.equal(lastRun.sweep.ran, true);
  } finally {
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-510 b-1 ⓓ(S6) -- «주입이 있다» 를 가르는 칸. 위 runWatchRun 도우미는 `--watch-dir` 가
// 있으면 `--dispatch-start-store <watchDir>/dispatch-start-observations.json` 을 자식에 붙인다
// (조각 a). 그 줄을 빼도 위 칸들은 전부 초록이다(빼면 자식 감지기가 관제실 `watch/` 에 쓸 뿐 ·
// 위 단언은 그 파일을 안 본다). 진짜 감지기가 관측 파일을 쓰는 것은 좌석이 살아 있을 때뿐이라
// (진짜 orca 조회) 좌석 없는 CI 에서는 안 생긴다 -- 그래서 이 칸은 «가짜 감지기»(합성 저장소의
// `scripts/supervisor/orch-stall-detect.mjs` 자리에 쓴 스크립트)가 받은 인자 경로에 관측 1건을
// 쓰게 해 주입이 자식 argv 까지 닿았는지만 값으로 본다. 인자가 안 닿으면 가짜 감지기는 아무
// 데도 쓰지 않는다(관제실 경로로 안 떨어진다). ⚠️못 보는 것: 진짜 감지기의 관측 파일 쓰기.
// ---------------------------------------------------------------------------
test("HYK-510 b-1 ⓓ S6(wake 도우미 주입): runWatchRun 도우미가 --watch-dir 로 합성 관측 경로를 자동 주입한다 -- 가짜 감지기가 받은 경로에 관측 파일이 생기고 키가 1개 이상이다 (1/1)", () => {
  const watchDir = privateWatchDir("hyk510b1-wake-store-");
  const repo = tmpDir("hyk510b1-wake-repo-");
  try {
    mkdirSync(join(repo, "scripts", "supervisor"), { recursive: true });
    writeFileSync(
      join(repo, "scripts", "supervisor", "orch-stall-detect.mjs"),
      [
        'import fs from "node:fs";',
        "const argv = process.argv.slice(2);",
        'const at = argv.lastIndexOf("--dispatch-start-store");',
        'if (at >= 0 && typeof argv[at + 1] === "string" && argv[at + 1] !== "") {',
        "  fs.writeFileSync(",
        "    argv[at + 1],",
        '    JSON.stringify({ "synthetic-key": { dispatchId: ".harness/coder-task.md", observations: [{ observedAtMs: 1, lastOutputAt: 1 }] } }),',
        "  );",
        "}",
        'console.log(JSON.stringify({ verdict: "PROGRESSING", reasonCode: "OK" }));',
      ].join("\n"),
      "utf8",
    );
    mkdirSync(join(repo, ".harness"));
    const r = runWatchRun([
      "--repo-root",
      repo,
      "--watch-dir",
      watchDir,
      "--no-reach",
      "--no-partial-count",
    ]);
    assert.equal(r.status, 0, r.stderr);
    const store = join(watchDir, "dispatch-start-observations.json");
    assert.equal(
      existsSync(store),
      true,
      `합성 관측 파일이 생기지 않았다: ${store}`,
    );
    const keys = Object.keys(JSON.parse(readFileSync(store, "utf8")));
    assert.ok(keys.length >= 1, `합성 관측 파일에 키가 없다: ${keys.length}`);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  utimesSync,
  readFileSync,
  mkdirSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { runAdmissionCli } from "./admission-cli.mjs";

const execFileAsync = promisify(execFile);
const CLI_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "admission-cli.mjs",
);

function tmpPaths() {
  const dir = mkdtempSync(join(tmpdir(), "admission-cli-test-"));
  return {
    dir,
    ledger: join(dir, "ledger.json"),
    lock: join(dir, "ledger.lock"),
  };
}

function captureConsole() {
  const lines = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (msg) => lines.push(String(msg));
  console.error = (msg) => lines.push(String(msg));
  return {
    lines,
    restore() {
      console.log = origLog;
      console.error = origErr;
    },
  };
}

test("status on an uninitialized ledger is CAP_STATE_UNAVAILABLE, nonzero, never 0-active (RED-c: fail-closed)", () => {
  const { dir, ledger } = tmpPaths();
  const cap = captureConsole();
  try {
    const exit = runAdmissionCli(["status", "--ledger", ledger]);
    cap.restore();
    assert.equal(exit, 4);
    assert.ok(
      cap.lines.some((l) =>
        l.startsWith("CAP_STATE_UNAVAILABLE reason=LEDGER_MISSING"),
      ),
    );
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("init-cutover with 0 live seats matches today's ground truth (0 running) then admit succeeds", () => {
  const { dir, ledger, lock } = tmpPaths();
  const cap = captureConsole();
  try {
    const cutoverExit = runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    assert.equal(cutoverExit, 0);
    assert.ok(
      cap.lines.some(
        (l) => l.startsWith("CAP_CUTOVER_DONE") && l.includes("active=0"),
      ),
    );

    const admitExit = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "2",
      "--role",
      "CODER",
      "--seat-key",
      "seat-1",
    ]);
    assert.equal(admitExit, 0);
    assert.ok(
      cap.lines.some((l) =>
        l.startsWith("CAP_ADMITTED reservation=r1 active_before=0 cap=2"),
      ),
    );
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

// This is the §3 table's middle row, verbatim: CAP_BLOCKED + nonzero exit,
// and the caller (dispatch-worker.ps1) must never proceed to `orca
// orchestration dispatch` past this. §5 항 2's "dispatch가 생성되지 않음"
// evidence is the exit code itself here -- a synthetic caller loop below
// proves no dispatch line is ever printed when this exit is nonzero.
test("admit at cap prints CAP_BLOCKED and a nonzero exit (RED-b: block branch)", () => {
  const { dir, ledger, lock } = tmpPaths();
  const cap = captureConsole();
  try {
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const first = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "1",
    ]);
    assert.equal(first, 0);
    const second = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r2",
      "--cap",
      "1",
    ]);
    assert.equal(second, 3);
    assert.ok(
      cap.lines.some((l) => l.startsWith("CAP_BLOCKED active=1 cap=1")),
    );
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("complete releases the slot for a subsequent admit", () => {
  const { dir, ledger, lock } = tmpPaths();
  const cap = captureConsole();
  try {
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "1",
    ]);
    const blocked = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r2",
      "--cap",
      "1",
    ]);
    assert.equal(blocked, 3);

    const completeExit = runAdmissionCli([
      "complete",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
    ]);
    assert.equal(completeExit, 0);

    const admitted = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r2",
      "--cap",
      "1",
    ]);
    assert.equal(admitted, 0);
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("status reflects active count after admissions and completions", () => {
  const { dir, ledger, lock } = tmpPaths();
  const cap = captureConsole();
  try {
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "2",
    ]);
    cap.lines.length = 0;
    runAdmissionCli(["status", "--ledger", ledger]);
    assert.ok(cap.lines.some((l) => l.startsWith("CAP_STATUS active=1")));
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ★§5 항 1 -- 원자성 실증 (합성, 실제 배달 없음): two REAL, concurrent OS
// processes race to admit against the SAME ledger+lock with cap=1. This is
// exactly PM 항 4's TOCTOU scenario ("두 요청이 같은 빈 슬롯을 보고 둘 다
// 통과") reproduced with genuine process-level concurrency, not two
// sequential in-process calls (which would trivially never race). Runs the
// race N times to make a single lucky interleaving implausible as an
// explanation for a pass.
// runOneRaceRound -- one round's body, extracted to keep the test callback
// itself under the repo's ESLint max-lines-per-function ceiling
// (quality-check); no behavior change from the inline version.
async function runOneRaceRound(round) {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);

    const runAdmit = (reservationId) =>
      execFileAsync("node", [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        reservationId,
        "--cap",
        "1",
      ]).then(
        (r) => ({ code: 0, stdout: r.stdout }),
        (err) => ({ code: err.code, stdout: err.stdout ?? "" }),
      );

    const [a, b] = await Promise.all([runAdmit("race-a"), runAdmit("race-b")]);
    const codes = [a.code, b.code].sort();
    // Exactly one ADMITTED(0), exactly one BLOCKED(3) -- never [0,0].
    assert.deepEqual(
      codes,
      [0, 3],
      `round ${round}: got codes ${JSON.stringify(codes)} stdout=${JSON.stringify([a.stdout, b.stdout])}`,
    );

    const admittedCount = [a, b].filter((r) => r.code === 0).length;
    assert.equal(
      admittedCount,
      1,
      `round ${round}: expected exactly 1 ADMITTED, got ${admittedCount}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("CONCURRENT admit race: exactly one of two simultaneous processes wins cap=1 (real subprocess race, repeated)", async () => {
  const ROUNDS = 8;
  for (let round = 0; round < ROUNDS; round++) {
    await runOneRaceRound(round);
  }
});

// RED ⓐ: 원자 예약 -- a deterministic variant of the race above. Plain
// process-spawn timing (the test above) essentially NEVER hits the race
// window in practice (Node startup latency dwarfs the read-write critical
// section), so it alone cannot serve as reliable RED evidence for "the lock
// is load-bearing" -- a run with the lock ripped out could still pass by
// sheer luck (verified: 40 unlocked rounds without --debug-delay-ms never
// once produced a double-admit). `--debug-delay-ms` (admission-ledger-
// store.mjs's criticalSectionDelayMs, test-support only) forces genuine
// overlap by holding process A inside its lock between read and write long
// enough for process B to unmistakably be blocked on (or bypass, if the
// lock is removed) the SAME window.
test("CONCURRENT admit race with forced overlap (--debug-delay-ms): still exactly one winner (RED-a: atomic reservation)", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const runAdmit = (reservationId, delayMs) =>
      execFileAsync("node", [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        reservationId,
        "--cap",
        "1",
        "--debug-delay-ms",
        String(delayMs),
      ]).then(
        (r) => ({ code: 0, stdout: r.stdout }),
        (err) => ({ code: err.code, stdout: err.stdout ?? "" }),
      );
    // A holds its critical section open for 300ms; B is launched 50ms later
    // so it is guaranteed to attempt admit WHILE A is still inside its lock.
    const aPromise = runAdmit("race-a", 300);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const bPromise = runAdmit("race-b", 0);
    const [a, b] = await Promise.all([aPromise, bPromise]);
    const codes = [a.code, b.code].sort();
    assert.deepEqual(
      codes,
      [0, 3],
      `forced-overlap race: got codes ${JSON.stringify(codes)} stdout=${JSON.stringify([a.stdout, b.stdout])}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// HYK-224-2R §1 -- 검토자 재현 조건 그대로 고정한 시험(REVIEW 1R 반려
// 원문): staleLockMs를 짧게(100ms), 첫 프로세스의 임계구역을 그보다 길게
// (300ms) 만들면, 소유자 확인이 없던 1R 코드에서는 두 프로세스 모두
// `ADMITTED activeBefore=0`이 되고 최종 원장에는 늦게 쓴 쪽만 남아 먼저
// admit된 예약이 소실됐다(검토자 실측). 이 시험은 정확히 그 조건에서
// ⓐ두 프로세스가 동시에 ADMITTED되지 않고 ⓑ먼저 admit된 예약이 소실되지
// 않음을 확인한다 -- RED ⓓ(소유자 확인 제거)의 GREEN 대조이기도 하다.
test("HYK-224-2R §1: reviewer's exact repro (short staleLockMs + long critical section) -- no double-admit, no lost reservation", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const runAdmit = (reservationId) =>
      execFileAsync("node", [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        reservationId,
        "--cap",
        "2",
        "--debug-delay-ms",
        "300",
        "--stale-lock-ms",
        "100",
        "--lock-timeout-ms",
        "5000",
      ]).then(
        (r) => ({ code: 0, stdout: r.stdout }),
        (err) => ({ code: err.code, stdout: err.stdout ?? "" }),
      );
    const aPromise = runAdmit("stale-a");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const bPromise = runAdmit("stale-b");
    const [a, b] = await Promise.all([aPromise, bPromise]);
    assert.equal(a.code, 0, `stale-a should admit: ${a.stdout}`);
    assert.equal(
      b.code,
      0,
      `stale-b should admit (cap=2, sequential): ${b.stdout}`,
    );

    const status = await execFileAsync("node", [
      CLI_PATH,
      "status",
      "--ledger",
      ledger,
    ]);
    // Both reservations must be present in the final ledger -- neither one
    // clobbered by the other's write (the exact loss the reviewer found).
    assert.match(
      status.stdout,
      /CAP_STATUS active=2/,
      `both reservations must survive: ${status.stdout}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// HYK-224-2R §1 -- "둘 다 만족" 요구의 나머지 절반: 진짜로 죽은 프로세스가
// 쥔 락은 여전히 회수되어야 한다(그렇지 않으면 소유자 확인 자체가 새로운
// 영구 정지 원인이 된다). 실제 자식 프로세스를 띄워 임계구역 안에서
// SIGKILL로 죽이고(락 파일에 그 pid가 남는다), 이후 admit 이 그 pid가
// 죽었음을 확인해 staleLockMs를 기다리지 않고 즉시 회수하는지 측정한다.
// ---- HYK-453: 이 두 상수의 «관계»가 증명이다(값 자체가 아니라) ----------
// staleLockMs 를 CLI 자신의 lockTimeoutMs 보다 압도적으로 크게 두면, 나이
// 기반 회수는 이 시험이 도는 동안 «원리적으로» 불가능해진다 -- 그래서
// admit 이 성공했다면 그것은 죽음 확인 회수일 수밖에 없다. 시간을 재지
// 않으므로 부하에도, HYK-346 이 회수 경로에 일을 더하는 것에도 흔들리지
// 않는다.
const HUGE_STALE_LOCK_MS = 1_000_000;
const SHORT_LOCK_TIMEOUT_MS = 5_000;
// «행»(무한 대기) 회귀가 러너 전체를 멈추지 않게 하는 안전망. ⛔판정
// 기준이 아니다 -- 이 값에 걸리면 그건 «느려서 실패»가 아니라 «CLI 가
// 자기 lockTimeoutMs 계약조차 못 지켰다»는 뜻이다.
const HANG_BACKSTOP_MS = 120_000;

// ---- HYK-453: «시간이 흐르길 기다리기» 대신 «사건이 일어났음을 기다리기» --
// 이 두 시험은 소유자가 «락을 실제로 잡은 뒤»에 다음 단계로 가야 한다.
// 예전엔 setTimeout(200) 이었는데, 부하가 걸리면 200ms 안에 못 잡는다 --
// 그러면 ⓐ 죽음 회수 시험은 «잡은 적 없는 락»을 회수하는 약한 시험이 되고
// ⓑ 음성 대조 시험은 경쟁자가 «빈 락»을 정당하게 가져가 위양성 빨강이 된다
// (이 수리 도중 부하 384 에서 6회 중 2회 실제로 그렇게 빨갛게 났다).
// ⇒ 락 파일에 소유자 pid 가 실제로 적힐 때까지 «사건»을 기다린다. 부하가
//   얼마나 크든 조건이 같으므로 흔들리지 않는다. 상한은 판정이 아니라
//   «영영 안 잡힌다»를 끊는 안전망이다.
async function waitForLockHeldBy(lockPath, pid) {
  const deadline = Date.now() + HANG_BACKSTOP_MS;
  for (;;) {
    try {
      const raw = readFileSync(lockPath, "utf8");
      if (JSON.parse(raw).pid === pid) return;
    } catch {
      // 아직 없음/쓰는 중/부분 기록 -- 다시 본다.
    }
    if (Date.now() > deadline) {
      throw new Error(
        `lock file never recorded owner pid=${pid} within the hang backstop (${HANG_BACKSTOP_MS}ms): ${lockPath}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("HYK-224-2R §1: a genuinely dead process's lock IS reclaimed (not wedged forever)", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const doomed = spawn("node", [
      CLI_PATH,
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "doomed",
      "--cap",
      "1",
      "--debug-delay-ms",
      "60000",
      "--stale-lock-ms",
      "1000000",
    ]);
    // HYK-453: 「200ms 쯤이면 잡았겠지」가 아니라 «락 파일에 그 pid 가
    // 적혔다»는 사건을 기다린다 -- 안 그러면 부하에서 «잡은 적 없는 락»을
    // 회수하는 시험이 되어 증명이 조용히 약해진다.
    // ★HYK-453: 종료 약속은 «죽이기 전에» 잡는다. 죽인 «뒤»에 리스너를
    // 붙이면, 그 사이에 이미 exit 이 발생한 경우 이벤트가 다시 오지 않아
    // 영영 풀리지 않는다 -- 이 라운드에서 변이 하네스가 정확히 그 형태로
    // 68분 멈춰 섰다(coder.md §4-1). 약속은 한 번 정해지면 계속 정해진
    // 상태라, 이미 끝났든 이제 끝나든 똑같이 풀린다.
    const doomedExited = new Promise((resolve) => doomed.on("exit", resolve));
    await waitForLockHeldBy(lock, doomed.pid);
    doomed.kill("SIGKILL");
    await doomedExited;

    const result = await execFileAsync(
      "node",
      [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        "recovered",
        "--cap",
        "1",
        "--stale-lock-ms",
        String(HUGE_STALE_LOCK_MS),
        "--lock-timeout-ms",
        String(SHORT_LOCK_TIMEOUT_MS),
      ],
      // ⚠️안전망일 뿐 판정 기준이 아니다(아래 HYK-453 주석) -- 회수 경로가
      // 정말로 «행» 이면 이 상한이 러너 전체를 멈추지 않게 끊어 준다.
      { timeout: HANG_BACKSTOP_MS },
    );
    // ---- HYK-453: 이 자리는 원래 «벽시계 상한»(elapsedMs < 4000)이었다 ----
    // 그것이 오늘 실물로 깨졌다: 같은 커밋이 3회차 fail(4173ms) → 4회차
    // pass(코드 변경 0). 부하가 걸리면 «자식 spawn + node 기동 + FS»가
    // 늘어나 4초를 넘지만, 그때도 CLI 자신은 자기 계약(lockTimeoutMs)을
    // 지키고 정상 회수했다 -- 즉 그 단정은 «판정»이 아니라 «측정 노이즈»를
    // 재고 있었다(부하 합성 재현: 5854·10111·9484ms).
    //
    // ★대신 시간에 «의존하지 않는» 판정으로 바꾼다. 이 시험이 증명하려는
    // 것은 「회수가 나이(staleLockMs) 만료가 아니라 «죽음 확인»으로 일어났다」
    // 하나다. 그것은 두 인자의 «관계»만으로 이미 강제된다:
    //   - staleLockMs = 1000초 (나이 기반 회수는 이 시험이 도는 동안 원리적으로 불가능)
    //   - lockTimeoutMs = 5초 (그 전에 CLI 는 스스로 LOCK_TIMEOUT 으로 포기한다)
    //   ⇒ 그러므로 CAP_ADMITTED 가 «나왔다»는 사실 자체가 죽음 확인 회수의
    //     증거다. 나이 기반이었다면 CLI 는 admit 하지 못하고 포기했을 것이다.
    // 그 관계를 시험 안에서 «단정»으로 고정해, 나중에 누가 상수를 바꾸면
    // 증명이 조용히 사라지지 않게 한다.
    // ⚠️이 판정은 회수 경로가 «얼마나 걸리는지»를 전혀 묻지 않으므로,
    // HYK-346 이 그 경로에 소유권 확인 일을 더해도 그대로 성립한다(§1-4).
    assert.ok(
      HUGE_STALE_LOCK_MS > SHORT_LOCK_TIMEOUT_MS * 100,
      `이 시험의 증명은 staleLockMs(${HUGE_STALE_LOCK_MS}) ≫ lockTimeoutMs(${SHORT_LOCK_TIMEOUT_MS}) 관계에 기댄다 -- 그 관계가 깨지면 "나이로 회수됐을 수도 있다"가 되어 증명이 성립하지 않는다`,
    );
    assert.match(
      result.stdout,
      /CAP_ADMITTED/,
      `dead process's lock should be reclaimed via confirmed death (age-based reclaim is impossible here: staleLockMs=${HUGE_STALE_LOCK_MS}ms ≫ lockTimeoutMs=${SHORT_LOCK_TIMEOUT_MS}ms): ${result.stdout}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- HYK-453 음성 대조(완료조건 3) ------------------------------------
// 위 시험에서 벽시계 단정을 뺐으므로, 「그 단정이 하던 탐지를 무엇이
// 대신하는가」를 여기서 직접 잰다. 같은 배치에서 소유자를 «죽이지 않으면»
// (=죽음 확인이 불가능하면) 회수는 일어나면 «안 된다» -- 그리고 나이
// 기반 회수도 staleLockMs 때문에 불가능하므로, CLI 는 자기 lockTimeoutMs
// 안에 스스로 포기해야 한다.
// ⇒ 이 시험이 초록인 한, 위 시험의 CAP_ADMITTED 는 «죽음 확인» 말고는
//   설명이 없다. 즉 탐지력은 시간이 아니라 이 대조에 실려 있다.
// ⚠️진짜 «행»(회수 경로가 영원히 안 끝남)도 여기서 잡힌다: 그러면 CLI 가
//   자기 계약 시간 안에 끝나지 못해 안전망(HANG_BACKSTOP_MS)에 걸리고,
//   그건 아래 «스스로 포기했다»(비0 종료 + 안전망 미도달) 단정을 깨뜨린다.
// 살아 있는 소유자의 락을 훔치려는 경쟁자 -- 성공하면 안 된다.
async function contendForLock(ledger, lock) {
  try {
    const r = await execFileAsync(
      "node",
      [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        "must-not-steal",
        "--cap",
        "1",
        "--stale-lock-ms",
        String(HUGE_STALE_LOCK_MS),
        "--lock-timeout-ms",
        String(SHORT_LOCK_TIMEOUT_MS),
      ],
      { timeout: HANG_BACKSTOP_MS },
    );
    return { threw: null, stdout: r.stdout };
  } catch (err) {
    return { threw: err, stdout: err.stdout ?? "" };
  }
}

test("HYK-453 음성 대조: 소유자가 «살아 있으면» 회수되지 않는다 -- CLI 는 자기 lockTimeoutMs 안에 스스로 포기한다", async () => {
  const { dir, ledger, lock } = tmpPaths();
  let holder = null;
  let holderExited = null;
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    // 임계구역을 오래 잡고 «살아 있는» 소유자. 위 시험의 doomed 와 같은
    // 배치이고, 다른 것은 «죽이지 않는다»는 것 하나뿐이다.
    holder = spawn("node", [
      CLI_PATH,
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "alive-holder",
      "--cap",
      "1",
      "--debug-delay-ms",
      "60000",
      "--stale-lock-ms",
      String(HUGE_STALE_LOCK_MS),
    ]);
    // ★위와 같은 이유(그리고 이 자리가 실제로 위양성을 냈다).
    holderExited = new Promise((resolve) => holder.on("exit", resolve));
    await waitForLockHeldBy(lock, holder.pid);

    const { threw, stdout } = await contendForLock(ledger, lock);
    assert.ok(
      threw,
      `살아 있는 소유자의 락을 훔치면 안 된다 -- 그런데 admit 이 성공했다: ${stdout}`,
    );
    assert.equal(
      threw.signal,
      null,
      "스스로(자기 lockTimeoutMs 로) 포기해야 한다 -- 안전망에 강제 종료됐다면 회수 경로가 «행»이라는 뜻이다",
    );
    assert.doesNotMatch(
      stdout,
      /CAP_ADMITTED/,
      `살아 있는 소유자의 락은 회수 대상이 아니다: ${stdout}`,
    );
  } finally {
    if (holder) {
      holder.kill("SIGKILL");
      // ⛔여기서 리스너를 «새로» 붙이지 않는다(위 주석의 그 함정).
      if (holderExited) await holderExited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

// HYK-224-3R §1 -- 검토자 재현 조건 그대로 고정(REVIEW 2R 반려 원문): a
// PRE-EXISTING pid-less (legacy/no-pid content) lock file, already older
// than staleLockMs when both contenders start. Under 2R's mtime fallback,
// BOTH `pidless-a`/`pidless-b` could independently judge it stale and race
// to reclaim it, producing exactly the double-admit/lost-reservation shape
// 1R had. Under 3R's fail-closed rule NEITHER may auto-reclaim it -- so the
// correct outcome here is that BOTH admits fail (CAP_STATE_UNAVAILABLE,
// nonzero), never a double-ADMITTED and never a silent reservation loss.
test("HYK-224-3R §1: reviewer's pidless-* repro -- neither contender auto-reclaims a pre-existing pid-less lock (0 double-admit, 0 loss)", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await execFileAsync("node", [
      CLI_PATH,
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    // Pre-seed a legacy/no-pid lock file, backdated well past any
    // staleLockMs the contenders below will use.
    writeFileSync(lock, "");
    const past = new Date(Date.now() - 10_000);
    utimesSync(lock, past, past);

    const runAdmit = (reservationId) =>
      execFileAsync("node", [
        CLI_PATH,
        "admit",
        "--ledger",
        ledger,
        "--lock",
        lock,
        "--reservation-id",
        reservationId,
        "--cap",
        "2",
        "--stale-lock-ms",
        "100",
        "--lock-timeout-ms",
        "300",
      ]).then(
        (r) => ({ code: 0, stdout: r.stdout, stderr: "" }),
        (err) => ({
          code: err.code,
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? "",
        }),
      );

    const [a, b] = await Promise.all([
      runAdmit("pidless-a"),
      runAdmit("pidless-b"),
    ]);
    // Neither one may succeed -- the pre-existing pid-less lock is never
    // auto-reclaimed, so both time out waiting for a lock nobody will ever
    // release (fail-closed, not a silent 0-admitted either).
    assert.notEqual(a.code, 0, `pidless-a must NOT auto-admit: ${a.stdout}`);
    assert.notEqual(b.code, 0, `pidless-b must NOT auto-admit: ${b.stdout}`);
    assert.match(
      a.stdout,
      /CAP_STATE_UNAVAILABLE reason=LOCK_PIDLESS_MANUAL_RELEASE_REQUIRED/,
    );
    assert.match(
      b.stdout,
      /CAP_STATE_UNAVAILABLE reason=LOCK_PIDLESS_MANUAL_RELEASE_REQUIRED/,
    );

    // Manually clear the stuck lock (the documented remedy) and confirm a
    // normal admit works again afterward -- proves this is "blocked until a
    // human intervenes," not a structural dead end.
    rmSync(lock, { force: true });
    const recovered = await execFileAsync("node", [
      CLI_PATH,
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "pidless-recovered",
      "--cap",
      "2",
    ]);
    assert.match(recovered.stdout, /CAP_ADMITTED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// §5 항 2 -- "dispatch가 생성되지 않음"을 호출 로그로 증명: a synthetic
// caller (playing dispatch-worker.ps1's role) that only calls a fake
// `orca dispatch` stub when admit's exit code is 0. Never touches the real
// `orca` binary (coder-task §6: 실제 배달 금지).
test("synthetic caller never invokes the dispatch stub when admit is BLOCKED", () => {
  const { dir, ledger, lock } = tmpPaths();
  const cap = captureConsole();
  let dispatchStubCalls = 0;
  const fakeOrcaDispatchStub = () => {
    dispatchStubCalls++;
  };
  try {
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "1",
    ]);
    const secondExit = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r2",
      "--cap",
      "1",
    ]);
    if (secondExit === 0) fakeOrcaDispatchStub();
    assert.equal(secondExit, 3);
    assert.equal(dispatchStubCalls, 0);
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("admit --cap-path reads the committed concurrency-cap.json (production wiring, not a hand-typed --cap)", () => {
  const { dir, ledger, lock } = tmpPaths();
  const capPath = join(dir, "concurrency-cap.json");
  const cap = captureConsole();
  try {
    writeFileSync(
      capPath,
      JSON.stringify({
        schema_version: "concurrency-cap/v1",
        global_hard_cap: 2,
      }),
    );
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const exit = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap-path",
      capPath,
    ]);
    assert.equal(exit, 0);
    assert.ok(
      cap.lines.some(
        (l) => l.startsWith("CAP_ADMITTED") && l.includes("cap=2"),
      ),
    );
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("admit --cap-path fails closed (STATE_UNAVAILABLE) on a malformed cap file, never falls back to a code default", () => {
  const { dir, ledger, lock } = tmpPaths();
  const capPath = join(dir, "concurrency-cap.json");
  const cap = captureConsole();
  try {
    writeFileSync(
      capPath,
      JSON.stringify({ schema_version: "wrong-version", global_hard_cap: 2 }),
    );
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const exit = runAdmissionCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap-path",
      capPath,
    ]);
    assert.equal(exit, 4);
    assert.ok(
      cap.lines.some((l) =>
        l.startsWith("CAP_STATE_UNAVAILABLE reason=CAP_VALUE_SCHEMA_MISMATCH"),
      ),
    );
  } finally {
    cap.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

// runCli -- thin execFileAsync wrapper, extracted to keep the sweep/recover
// round-trip test below under the repo's ESLint max-lines-per-function
// ceiling; no behavior change from the inline execFileAsync calls it
// replaces.
function runCli(argv) {
  return execFileAsync("node", [CLI_PATH, ...argv]);
}

// HYK-224-2R §2 (updated by 3R §2): dispatch-worker.ps1 passes --seat-key
// into every real admit call instead of leaving it null. This proves the
// OTHER half of that fix -- a reservation admitted WITH a seat_key becomes
// a sweep LIVENESS judgment target (transitions to SUSPECT when its seat
// isn't live), in contrast to a seat_key:null reservation, which 3R's own
// contract (admission-ledger-core.test.mjs) never guesses liveness for --
// it gets a distinct "flagged unjudgeable" transition instead of SUSPECT.
test("HYK-224-2R/3R §2: a reservation admitted WITH --seat-key becomes a LIVENESS judgment target (SUSPECT); one admitted WITHOUT one is only ever flagged UNJUDGEABLE, never SUSPECT", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await runCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "with-seat",
      "--cap",
      "2",
      "--seat-key",
      "c:/worktrees/example",
    ]);
    await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "without-seat",
      "--cap",
      "2",
    ]);
    const swept = await runCli([
      "sweep",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
      "--stale-after-ms",
      "0",
      "--recovery-grace-ms",
      "999999999",
    ]);
    // The seat-keyed reservation flips to SUSPECT (liveness judged, and
    // found dead) -- the seat_key:null one is flagged UNJUDGEABLE (visible,
    // but never guessed at) and, critically, never SUSPECT.
    assert.match(
      swept.stdout,
      /\{"reservationId":"with-seat","from":"ACTIVE","to":"SUSPECT"\}/,
    );
    assert.match(
      swept.stdout,
      /\{"reservationId":"without-seat","from":"ACTIVE","to":"ACTIVE","flag":"UNJUDGEABLE_NO_SEAT_KEY"\}/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// HYK-224-3R §2 -- 검토자 재현 조건 그대로 고정(REVIEW 2R 반려 원문): CODER
// and REVIEW seats that share the SAME worktree (2R's seat_key value) but
// are different panes (different orca `tabId:leafId`). Under 2R's
// worktree-path seat_key, both reservations would carry the IDENTICAL
// seat_key -- if either pane's liveSeatKeys probe found ANY seat at that
// worktree alive, BOTH reservations (including a truly dead one) would
// read as "live," never getting swept. Pane-key-shaped seat_key (3R §2 --
// `${tabId}:${leafId}`, unique per pane, unlike the shared worktree path)
// fixes this: this test seeds two reservations with DISTINCT pane-key
// seat_keys (mimicking CODER+REVIEW in the same worktree), puts only ONE
// of those two pane keys in `liveSeatKeys`, and confirms the dead one is
// correctly judged dead (SUSPECT) while the live one is correctly left
// ACTIVE -- no cross-role misattribution.
test("HYK-224-3R §2: same-worktree, two-role seats with distinct pane-key seat_keys -- a dead reservation is never misjudged live via the other role's liveness", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await runCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    const sharedWorktree =
      "c:/users/administrator/orca/workspaces/harnessengineering/hyk224-cap-admission";
    const coderPaneKey = `${sharedWorktree}#tab-aaaa:leaf-1111`;
    const reviewPaneKey = `${sharedWorktree}#tab-bbbb:leaf-2222`;
    await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "coder-round",
      "--cap",
      "2",
      "--role",
      "CODER",
      "--seat-key",
      coderPaneKey,
    ]);
    await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "review-round",
      "--cap",
      "2",
      "--role",
      "REVIEW",
      "--seat-key",
      reviewPaneKey,
    ]);

    // Only the REVIEW pane is (still) live -- the CODER round's pane is
    // gone (e.g. that worker's round ended) even though the WORKTREE itself
    // is still occupied by the live REVIEW pane.
    const swept = await runCli([
      "sweep",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      JSON.stringify([reviewPaneKey]),
      "--stale-after-ms",
      "0",
      "--recovery-grace-ms",
      "999999999",
    ]);
    assert.match(
      swept.stdout,
      /\{"reservationId":"coder-round","from":"ACTIVE","to":"SUSPECT"\}/,
      `dead coder-round must be judged dead despite sharing a worktree with the live review-round: ${swept.stdout}`,
    );
    assert.doesNotMatch(
      swept.stdout,
      /"reservationId":"review-round"/,
      `live review-round must NOT be touched: ${swept.stdout}`,
    );

    const status = await runCli(["status", "--ledger", ledger]);
    // review-round still ACTIVE (1), coder-round now SUSPECT (excluded from
    // active count) -- active drops from 2 to 1.
    assert.match(status.stdout, /CAP_STATUS active=1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sweep + recover CLI round trip (reboot simulation: no live seats, past grace period frees the slot)", async () => {
  const { dir, ledger, lock } = tmpPaths();
  try {
    await runCli([
      "init-cutover",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
    ]);
    await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r1",
      "--cap",
      "1",
      "--seat-key",
      "seat-dead",
    ]);
    // stale-after/recovery-grace of 0ms so this synchronous test doesn't
    // need to sleep in wall-clock time -- the age computed against `now`
    // (captured at sweep-call time) is always >= 0ms.
    const sweepArgs = [
      "sweep",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--live-seats",
      "[]",
      "--stale-after-ms",
      "0",
      "--recovery-grace-ms",
      "0",
    ];
    const sweep1 = await runCli(sweepArgs);
    assert.match(sweep1.stdout, /CAP_SWEPT/);

    const status = await runCli(["status", "--ledger", ledger]);
    // First sweep only moves ACTIVE->SUSPECT (still 0 active); a second
    // sweep call (simulating the next periodic run) then frees it because
    // recoveryGraceMs is also 0.
    assert.match(status.stdout, /CAP_STATUS active=0/);

    const sweep2 = await runCli(sweepArgs);
    assert.match(sweep2.stdout, /CAP_SWEPT/);

    // The slot is free again -- a fresh reservation for cap=1 succeeds.
    const readmit = await runCli([
      "admit",
      "--ledger",
      ledger,
      "--lock",
      lock,
      "--reservation-id",
      "r2",
      "--cap",
      "1",
    ]);
    assert.match(readmit.stdout, /CAP_ADMITTED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// HYK-474 조각 A (판정 2222 §2) -- admit 의 선택 플래그 `--cap-override-path`
// · `--inbox-dir`. 플래그가 «없으면» 출력이 예전과 바이트가 같고, 플래그가
// 있을 때만 `CAP_SOURCE …` 한 줄이 «먼저» 찍힌다.
//
// 기대 줄은 전부 이 시험 안의 리터럴이다(sha 만 이 시험이 따로 계산한다).
// 이 CLI 는 실제 시계를 읽으므로(`nowIso()`) 덮어쓰기 파일의 시각은 시험이
// 실행 시점의 실제 시계에서 계산해 심는다(고정 날짜 0).
//
// 정직 한계: 이 시험은 저장소 CLI 의 판정·기록까지만 본다. 배달기가 이 플래그를
// 실제로 넘기는지(조각 B)는 보지 않는다. 덮어쓰기 파일 · 받는함 통지는 ORCH
// 가 쓸 수 있는 파일이라 위조 방지가 아니다.
// ===========================================================================
function kstStampOf(ms) {
  return new Date(ms + 9 * 3600 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ")
    .concat(" KST");
}

function writeCapPolicyFile(capPath, ceiling) {
  writeFileSync(
    capPath,
    JSON.stringify({
      schema_version: "concurrency-cap/v1",
      global_hard_cap: 2,
      override_ceiling: ceiling,
      override_max_hours: 12,
    }),
  );
}

// 합성 관제실: 값 파일 · 장부 · 덮어쓰기 파일 자리 · 받는함 · 보내는함 근거.
function overrideRoom() {
  const dir = mkdtempSync(join(tmpdir(), "admission-cap-override-"));
  const room = join(dir, "room");
  const outbox = join(dir, "통역", "보내는함");
  mkdirSync(room, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  const ref = join(outbox, "ruling.md");
  writeFileSync(ref, "판정\n");
  const capPath = join(dir, "concurrency-cap.json");
  writeCapPolicyFile(capPath, 3);
  const r = {
    dir,
    ref,
    capPath,
    ledger: join(dir, "ledger.json"),
    lock: join(dir, "ledger.lock"),
    overridePath: join(room, "override.json"),
    inboxDir: join(dir, "inbox"),
    jsonl: join(room, "watch", "cap-override-decisions.jsonl"),
  };
  const quiet = captureConsole();
  try {
    runAdmissionCli([
      "init-cutover",
      "--ledger",
      r.ledger,
      "--lock",
      r.lock,
      "--live-seats",
      "[]",
    ]);
  } finally {
    quiet.restore();
  }
  return r;
}

// 덮어쓰기 파일을 쓴다 -- 시각은 실행 시점 실제 시계 기준(written = -1h,
// expires = +5h 가 기본). 반환 = {text, expires}
function writeOverrideFile(room, patch = {}) {
  const nowMs = Date.now();
  const expires = kstStampOf(nowMs + 5 * 3600 * 1000);
  const text = JSON.stringify({
    schema_version: "concurrency-cap-override/v1",
    global_hard_cap: 3,
    reason: "병렬 레인 하나 더",
    reason_ref: room.ref,
    written_at: kstStampOf(nowMs - 3600 * 1000),
    expires_at: expires,
    written_by: { role: "ORCH", label: "ORCH-158", seat: "pane:key" },
    extension_count: 1,
    ...patch,
  });
  writeFileSync(room.overridePath, text);
  return { text, expires };
}

function sha8Of(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 8);
}

function admitWith(room, id, extra) {
  const c = captureConsole();
  let exit;
  try {
    exit = runAdmissionCli([
      "admit",
      "--ledger",
      room.ledger,
      "--lock",
      room.lock,
      "--reservation-id",
      id,
      "--cap-path",
      room.capPath,
      ...extra,
    ]);
  } finally {
    c.restore();
  }
  return { exit, lines: c.lines };
}

const overrideFlags = (room) => [
  "--cap-override-path",
  room.overridePath,
  "--inbox-dir",
  room.inboxDir,
];

// HYK-474 조각 B: 올림이 «먹는» 칸에 합성 통역 뿌리(<합성 관제실>/통역 -- 그 아래
// 보내는함/받는함)를 입력으로 더 넘긴다. 뿌리 없으면 올림은 무시된다(아래 새 칸).
const evidenceRootOf = (room) => join(room.dir, "통역");
const rootedFlags = (room) => [
  ...overrideFlags(room),
  "--cap-override-root",
  evidenceRootOf(room),
];

test("HYK-474 admit: WITHOUT the new flags the output is the old bytes exactly (one line, no CAP_SOURCE), even with --inbox-dir alone", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    const plain = admitWith(room, "r1", []);
    assert.equal(plain.exit, 0);
    assert.deepEqual(plain.lines, [
      "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
    ]);
    const inboxOnly = admitWith(room, "r2", ["--inbox-dir", room.inboxDir]);
    assert.equal(inboxOnly.exit, 0);
    assert.deepEqual(inboxOnly.lines, [
      "CAP_ADMITTED reservation=r2 active_before=1 cap=2",
    ]);
    assert.equal(
      existsSync(room.inboxDir),
      false,
      "--inbox-dir alone must write nothing",
    );
    const blocked = admitWith(room, "r3", []);
    assert.equal(blocked.exit, 3);
    assert.deepEqual(blocked.lines, ["CAP_BLOCKED active=2 cap=2"]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: valid raise -> CAP_SOURCE line FIRST, then CAP_ADMITTED cap=3; a 4th admit is BLOCKED at cap=3 (no clamp past ceiling)", () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room);
    const first = admitWith(room, "r1", rootedFlags(room));
    assert.equal(first.exit, 0);
    assert.deepEqual(first.lines, [
      `CAP_SOURCE source=override applied=3 repo=2 ceiling=3 override=APPLIED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_ADMITTED reservation=r1 active_before=0 cap=3",
    ]);
    assert.equal(admitWith(room, "r2", rootedFlags(room)).exit, 0);
    assert.equal(admitWith(room, "r3", rootedFlags(room)).exit, 0);
    const blocked = admitWith(room, "r4", rootedFlags(room));
    assert.equal(blocked.exit, 3);
    assert.equal(blocked.lines[1], "CAP_BLOCKED active=3 cap=3");
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: no override file + flags -> CAP_SOURCE ... override=ABSENT, cap stays 2, NOTHING is written (no inbox, no jsonl)", () => {
  const room = overrideRoom();
  try {
    const r = admitWith(room, "r1", overrideFlags(room));
    assert.equal(r.exit, 0);
    assert.deepEqual(r.lines, [
      "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ABSENT expires=- ext=- sha=-",
      "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
    ]);
    assert.equal(existsSync(room.inboxDir), false);
    assert.equal(existsSync(room.jsonl), false);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

const REJECTED_ADMITS = [
  [
    "EXPIRED",
    () => ({
      written_at: kstStampOf(Date.now() - 7 * 3600 * 1000),
      expires_at: kstStampOf(Date.now() - 3600 * 1000),
    }),
  ],
  ["ABOVE_CEILING", () => ({ global_hard_cap: 4 })],
  ["UNRECORDED", () => ({ reason_ref: "" })],
  [
    "WINDOW_INVALID",
    () => ({
      expires_at: kstStampOf(Date.now() + 13 * 3600 * 1000),
    }),
  ],
];
for (const [status, makePatch] of REJECTED_ADMITS) {
  test(`HYK-474 admit: ${status} override -> repo cap 2 still applies (3rd admit blocked), CAP_SOURCE says override=${status}, one notice written (denominator: ${REJECTED_ADMITS.length})`, () => {
    const room = overrideRoom();
    try {
      writeOverrideFile(room, makePatch());
      const first = admitWith(room, "r1", overrideFlags(room));
      assert.equal(first.exit, 0);
      assert.ok(
        first.lines[0].startsWith(
          "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=" +
            status +
            " ",
        ),
        first.lines[0],
      );
      assert.ok(
        first.lines.includes(
          "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
        ),
      );
      assert.equal(admitWith(room, "r2", overrideFlags(room)).exit, 0);
      const blocked = admitWith(room, "r3", overrideFlags(room));
      assert.equal(blocked.exit, 3);
      assert.ok(blocked.lines.includes("CAP_BLOCKED active=2 cap=2"));
      assert.equal(
        readdirSync(room.inboxDir).length,
        1,
        "same sha + same status -> one notice only",
      );
    } finally {
      rmSync(room.dir, { recursive: true, force: true });
    }
  });
}

test("HYK-474 admit: malformed override JSON -> repo cap 2, override=MALFORMED, admission is NOT blocked (exit 0, not 4)", () => {
  const room = overrideRoom();
  try {
    writeFileSync(room.overridePath, "{ not json");
    const r = admitWith(room, "r1", overrideFlags(room));
    assert.equal(r.exit, 0);
    assert.ok(
      r.lines[0].startsWith(
        "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=MALFORMED ",
      ),
      r.lines[0],
    );
    assert.ok(
      r.lines.includes("CAP_ADMITTED reservation=r1 active_before=0 cap=2"),
    );
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: repo cap file unreadable + flags -> the old CAP_STATE_UNAVAILABLE line, exit 4, NO CAP_SOURCE line (fail-closed unchanged)", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    const plain = admitWith(room, "r1", []);
    rmSync(room.capPath);
    const missing = admitWith(room, "r2", []);
    const flagged = admitWith(room, "r2", overrideFlags(room));
    assert.equal(plain.exit, 0);
    assert.equal(missing.exit, 4);
    assert.equal(flagged.exit, 4);
    assert.deepEqual(flagged.lines, missing.lines);
    assert.ok(
      missing.lines[0].startsWith(
        "CAP_STATE_UNAVAILABLE reason=CAP_VALUE_FILE_UNREADABLE",
      ),
    );
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: --cap-override-path with a hand-typed --cap (no --cap-path) is a usage error, exit 2 (no repo policy keys to judge against)", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    const c = captureConsole();
    let exit;
    try {
      exit = runAdmissionCli([
        "admit",
        "--ledger",
        room.ledger,
        "--lock",
        room.lock,
        "--reservation-id",
        "r1",
        "--cap",
        "2",
        "--cap-override-path",
        room.overridePath,
      ]);
    } finally {
      c.restore();
    }
    assert.equal(exit, 2);
    assert.ok(
      c.lines.some((l) =>
        l.includes("--cap-override-path requires --cap-path"),
      ),
      c.lines.join("|"),
    );
    assert.ok(!c.lines.some((l) => l.startsWith("CAP_ADMITTED")));
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: notice = one inbox file + one jsonl line, carrying value · reason · expiry · ext as a number; jsonl sits in <override dir>/watch/", () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room, { extension_count: 4 });
    admitWith(room, "r1", rootedFlags(room));
    const files = readdirSync(room.inboxDir);
    assert.equal(files.length, 1);
    assert.ok(
      /^cap-override-.*-APPLIED-[0-9a-f]{8}\.md$/.test(files[0]),
      files[0],
    );
    const notice = readFileSync(join(room.inboxDir, files[0]), "utf8");
    assert.ok(
      notice.includes(
        "CAP_OVERRIDE APPLIED source=override applied=3 repo=2 value=3 ceiling=3",
      ),
      notice,
    );
    assert.ok(
      notice.includes(` expires=${expires} ext=4 sha=${sha8Of(text)} `),
      notice,
    );
    assert.ok(notice.includes('reason="병렬 레인 하나 더"'), notice);
    assert.ok(notice.includes(`reason_ref=${room.ref}`), notice);
    const rows = readFileSync(room.jsonl, "utf8").trim().split("\n");
    assert.equal(rows.length, 1);
    const row = JSON.parse(rows[0]);
    assert.equal(row.status, "APPLIED");
    assert.equal(row.sha, sha8Of(text));
    assert.equal(row.ext, 4);
    assert.equal(row.value, 3);
    assert.equal(row.applied, 3);
    assert.equal(row.reason_ref, room.ref);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: without --inbox-dir the jsonl line is still written, no inbox is created", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    admitWith(room, "r1", ["--cap-override-path", room.overridePath]);
    assert.equal(existsSync(room.inboxDir), false);
    assert.equal(readFileSync(room.jsonl, "utf8").trim().split("\n").length, 1);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: one notice per NEW state -- same sha+status twice = 1; an extension (new sha) = 2nd; same sha but status flips (policy ceiling lowered) = 3rd", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room, { extension_count: 1 });
    admitWith(room, "r1", overrideFlags(room));
    admitWith(room, "r2", overrideFlags(room));
    assert.equal(
      readdirSync(room.inboxDir).length,
      1,
      "same sha + same status -> still 1",
    );
    writeOverrideFile(room, { extension_count: 2 });
    admitWith(room, "r3", overrideFlags(room));
    assert.equal(
      readdirSync(room.inboxDir).length,
      2,
      "extension changes sha -> new notice",
    );
    writeCapPolicyFile(room.capPath, 2);
    const flipped = admitWith(room, "r4", overrideFlags(room));
    assert.ok(
      flipped.lines[0].includes("override=ABOVE_CEILING"),
      flipped.lines[0],
    );
    assert.equal(
      readdirSync(room.inboxDir).length,
      3,
      "same file, new status -> new notice",
    );
    const exts = readFileSync(room.jsonl, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l).ext);
    assert.deepEqual(exts, [1, 2, 2]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 admit: an unwritable inbox never blocks the admission (exit 0), and the jsonl is NOT written so the notice is retried next time", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    writeFileSync(room.inboxDir, "i am a file, not a folder");
    const r = admitWith(room, "r1", rootedFlags(room));
    assert.equal(r.exit, 0);
    assert.ok(
      r.lines.includes("CAP_ADMITTED reservation=r1 active_before=0 cap=3"),
    );
    assert.equal(existsSync(room.jsonl), false);
    assert.ok(
      r.lines.some((l) => l.startsWith("CAP_SOURCE notice failed")),
      r.lines.join("|"),
    );
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// HYK-474 조각 A 2R -- 검토 1R P1 재현 2입력을 «자식 프로세스» 끝까지(종료 코드 ·
// stdout CAP_SOURCE 줄 원문 · stderr). 1R 판은 reason_ref = 보내는함 «폴더 자체»
// 와 `보내는함/../받는함/note.md` 에서 올림이 APPLIED 되어 3번째 admit 이
// cap=3 으로 통과했다. 자식이 실제 시계를 읽으므로 덮어쓰기 파일의 시각은
// 시험이 실행 시점 실제 시계에서 계산해 심는다(writeOverrideFile = -1h/+5h).
//
// 정직 한계: 보내는함 폴더 «모양»만 보는 한계(P2-1)는 이 칸으로 닫히지 않는다.
// ===========================================================================
async function runChildAdmit(room, id, extra) {
  const argv = [
    CLI_PATH,
    "admit",
    "--ledger",
    room.ledger,
    "--lock",
    room.lock,
    "--reservation-id",
    id,
    "--cap-path",
    room.capPath,
    ...extra,
  ];
  const split = (s) =>
    String(s ?? "")
      .split(/\r?\n/)
      .filter(Boolean);
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, argv);
    return { code: 0, lines: split(stdout), errLines: split(stderr) };
  } catch (err) {
    return {
      code: err.code,
      lines: split(err.stdout),
      errLines: split(err.stderr),
    };
  }
}

async function admitTwiceThenThird(room, flags = overrideFlags(room)) {
  const first = await runChildAdmit(room, "r1", flags);
  const second = await runChildAdmit(room, "r2", flags);
  const third = await runChildAdmit(room, "r3", flags);
  return { first, second, third };
}

test("HYK-474 2R admit (child process): RAISE with reason_ref = the 보내는함 FOLDER itself -> exit 3 at cap 2, CAP_SOURCE says UNRECORDED (1R admitted cap=3)", async () => {
  const room = overrideRoom();
  try {
    const folderRef = `${dirname(room.ref)}/`;
    const { text, expires } = writeOverrideFile(room, {
      reason_ref: folderRef,
    });
    const { first, second, third } = await admitTwiceThenThird(room);
    assert.equal(first.code, 0);
    assert.equal(second.code, 0);
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=UNRECORDED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      "CAP_SOURCE detail: reason_ref path has an empty, '.' or '..' segment (not normalised, rejected)",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 2R admit (child process): RAISE with reason_ref = 보내는함/../받는함/note.md (a real inbox file reached through dot-dot) -> exit 3 at cap 2, CAP_SOURCE says UNRECORDED (1R admitted cap=3)", async () => {
  const room = overrideRoom();
  try {
    const inboxDir = join(room.dir, "통역", "받는함");
    mkdirSync(inboxDir, { recursive: true });
    writeFileSync(join(inboxDir, "note.md"), "상신\n");
    const dotdotRef = `${dirname(room.ref)}/../받는함/note.md`;
    const { text, expires } = writeOverrideFile(room, {
      reason_ref: dotdotRef,
    });
    const { first, second, third } = await admitTwiceThenThird(room);
    assert.equal(first.code, 0);
    assert.equal(second.code, 0);
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=UNRECORDED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      "CAP_SOURCE detail: reason_ref path has an empty, '.' or '..' segment (not normalised, rejected)",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 2R admit (child process): control -- the real 보내는함 file still raises, the 3rd admit passes at cap=3 (the repair does not over-reject)", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room);
    const { first, third } = await admitTwiceThenThird(room, rootedFlags(room));
    assert.equal(first.code, 0);
    assert.equal(third.code, 0, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=override applied=3 repo=2 ceiling=3 override=APPLIED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_ADMITTED reservation=r3 active_before=2 cap=3",
    ]);
    assert.deepEqual(third.errLines, []);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// HYK-474 조각 B (판정 0220 §2 · 1320 §2) -- `--cap-override-root <통역 뿌리>`.
// 뿌리 인자가 없으면 올림은 «무시»(저장소 값 · CAP_SOURCE override=ROOT_UNSET) · 뿌리가
// 있어도 근거가 뿌리 밖 · role ≠ ORCH · 접두/스트림 모양이면 무시. 3R(판정 1822 §3-2):
// 뿌리 없으면 내림도 무시 -- 관계없는 파일 하나로 입장이 멈추는 길을 남기지 않는다
// (브레이크는 배달기 경로 세 플래그로 늘 쓸 수 있다).
// 위 «올림이 먹는» 6칸이 뿌리 인자를 입력으로 받는다는 것이 «뿌리 없이는 안 먹는다»의
// 반대면이다. 기대 줄은 전부 이 시험 안의 리터럴 · 자식 프로세스는 실제 시계를 읽으므로
// 덮어쓰기 파일 시각은 writeOverrideFile(실행 시점 -1h/+5h)이 심는다.
//
// 정직 한계: 배달기가 이 인자를 넘기는지는 이 시험 밖이다(조각 D · 라이브 무변).
// ORCH 는 보내는함에 쓸 수 있고 하드 링크는 못 가린다.
// ===========================================================================
test("HYK-474 B admit (child process): a valid RAISE WITHOUT --cap-override-root is ignored -- 3rd admit BLOCKED at cap 2, CAP_SOURCE says ROOT_UNSET", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room);
    const { first, second, third } = await admitTwiceThenThird(room);
    assert.equal(first.code, 0);
    assert.equal(second.code, 0);
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ROOT_UNSET expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      "CAP_SOURCE detail: raising the cap needs an evidence root argument (none given -- ignored)",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 B admit (child process): the SAME raise WITH the root passes (control for the cell above: 3rd admit cap=3, no stderr)", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room);
    const { third } = await admitTwiceThenThird(room, rootedFlags(room));
    assert.equal(third.code, 0, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=override applied=3 repo=2 ceiling=3 override=APPLIED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_ADMITTED reservation=r3 active_before=2 cap=3",
    ]);
    assert.deepEqual(third.errLines, []);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 B admit (child process): a root that does NOT contain the reason_ref (a sibling root) -> REF_OUTSIDE_ROOT, 3rd admit BLOCKED at cap 2", async () => {
  const room = overrideRoom();
  try {
    const otherRoot = join(room.dir, "다른통역");
    mkdirSync(join(otherRoot, "보내는함"), { recursive: true });
    const { text, expires } = writeOverrideFile(room);
    const { third } = await admitTwiceThenThird(room, [
      ...overrideFlags(room),
      "--cap-override-root",
      otherRoot,
    ]);
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=REF_OUTSIDE_ROOT expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      "CAP_SOURCE detail: reason_ref is not a real file under the evidence root's 보내는함 folder (links and case are resolved first)",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 B admit (child process): written_by.role = 'orch' (not exactly ORCH) with a valid root -> ROLE_NOT_ORCH, 3rd admit BLOCKED at cap 2", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room, {
      written_by: { role: "orch", label: "ORCH-158", seat: "pane:key" },
    });
    const { third } = await admitTwiceThenThird(room, rootedFlags(room));
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ROLE_NOT_ORCH expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      'CAP_SOURCE detail: written_by.role must be exactly "ORCH"',
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 3R admit (owner ruling 1822 §3-2; the 2R cell asserted the opposite): a LOWERING (value 1) WITHOUT the root is IGNORED -- ROOT_UNSET, cap stays 2, the 2nd admit PASSES and only the 3rd is blocked (a stray file cannot stop admission)", () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room, { global_hard_cap: 1 });
    const first = admitWith(room, "r1", overrideFlags(room));
    assert.equal(first.exit, 0);
    assert.deepEqual(first.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ROOT_UNSET expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_SOURCE detail: lowering the cap (or keeping it) also needs an evidence root argument (none given -- ignored)",
      "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
    ]);
    const second = admitWith(room, "r2", overrideFlags(room));
    assert.equal(second.exit, 0);
    const third = admitWith(room, "r3", overrideFlags(room));
    assert.equal(third.exit, 3);
    assert.equal(third.lines.at(-1), "CAP_BLOCKED active=2 cap=2");
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 B admit: --cap-override-root alone (no --cap-override-path) changes nothing -- the plain admit output is the old bytes", () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room);
    const r = admitWith(room, "r1", [
      "--cap-override-root",
      evidenceRootOf(room),
    ]);
    assert.equal(r.exit, 0);
    assert.deepEqual(r.lines, [
      "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
    ]);
    assert.equal(existsSync(room.inboxDir), false);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 B admit (child process): reason_ref written as \\\\?\\<real outbox file> -> REF_UNSAFE_PATH on Windows (the file really opens through the prefix); elsewhere the path does not exist -> UNRECORDED", async () => {
  const room = overrideRoom();
  try {
    writeOverrideFile(room, { reason_ref: `\\\\?\\${room.ref}` });
    const { third } = await admitTwiceThenThird(room, rootedFlags(room));
    assert.equal(third.code, 3, third.lines.join("|"));
    const status =
      process.platform === "win32" ? "REF_UNSAFE_PATH" : "UNRECORDED";
    assert.ok(third.lines[0].includes(` override=${status} `), third.lines[0]);
    assert.equal(third.lines[1], "CAP_BLOCKED active=2 cap=2");
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// HYK-474 조각 B 3R (검토 1R P1-1 · 판정 1822 §3-1 · §3-2) → 6R(판정 2020 §1) -- 실제 CLI
// 자식 프로세스에서 「쌍둥이 뿌리」를 지키는 칸 + 뿌리 없는 내림 무시.
//
// 입력 = 글자 접기로만 같은 «쌍둥이 뿌리»(KELVIN SIGN U+212A 는 toLowerCase 로 'k' 와
// 같다 · NTFS 는 서로 다른 폴더로 둔다). 공용 모듈의 inside 는 접어서 비교하므로 이 입력을
// «뿌리 안» 으로 본다 -- 어댑터의 «정확 접두 한 줄»(판정 2020 §1)을 지운 판은 이 입력에서
// 올림 3 을 적용한다 -- 아래 두 칸이 그 판을 빨강으로 만든다(어댑터 칸 3 + 이 칸 2 + cap-check
// 자식 칸 2 = 쌍둥이 7칸).
//
// ⚠️ 정직 한계 -- 변이를 «가르는 곳은 쌍둥이가 실제로 두 폴더가 되는 파일시스템뿐»이다
// (Windows NTFS 는 켈빈 쌍둥이가 두 폴더다 · Linux 는 〔추론〕 · 어댑터 시험 6R 절의 가상
// 파일시스템 칸이 posix 규칙을 값으로 고정한다). 하드 링크는 못 가린다 · ORCH 는 보내는함에
// 쓸 수 있다.
// ===========================================================================
import { statSync, realpathSync, symlinkSync } from "node:fs";

const kelvinFold = (p) => p.replace(/\\/g, "/").toLowerCase();

// room.dir 아래: rootk/<이름>(진짜 뿌리) · rootK/<이름>/보내는함/ruling.md(쌍둥이).
// mode "file": 근거 = 쌍둥이 파일 · mode "junction": 진짜 뿌리의 보내는함 = 쌍둥이 보내는함
// 으로 가는 정션 · 근거 = 진짜 뿌리 경로로 연다.  -> {root, ref}
function makeKelvinTwinRoot(room, mode) {
  const realTop = join(room.dir, "rootk");
  const twinTop = join(room.dir, "rootK");
  const name = mode === "file" ? "통역" : "통역J";
  const root = join(realTop, name);
  const twinOutbox = join(twinTop, name, "보내는함");
  mkdirSync(root, { recursive: true });
  mkdirSync(twinOutbox, { recursive: true });
  const twinFile = join(twinOutbox, "ruling.md");
  writeFileSync(twinFile, "쌍둥이\n");
  const a = statSync(realTop, { bigint: true });
  const b = statSync(twinTop, { bigint: true });
  assert.ok(
    a.dev !== b.dev || a.ino !== b.ino,
    "the twin must be a DIFFERENT folder (this filesystem folds U+212A -- the cell cannot isolate the exact-prefix line here)",
  );
  if (mode === "file") {
    mkdirSync(join(root, "보내는함"));
    writeFileSync(join(root, "보내는함", "ruling.md"), "진짜\n");
    if (process.platform === "win32") {
      assert.ok(
        kelvinFold(realpathSync.native(twinFile)).startsWith(
          `${kelvinFold(realpathSync.native(join(root, "보내는함")))}/`,
        ),
        "Windows precondition: the twin path must PASS the case-folded comparison (else this cell does not isolate the exact-prefix line)",
      );
    }
    return { root, ref: twinFile };
  }
  symlinkSync(
    twinOutbox,
    join(root, "보내는함"),
    process.platform === "win32" ? "junction" : "dir",
  );
  if (process.platform === "win32") {
    const folderReal = realpathSync.native(join(root, "보내는함"));
    assert.equal(
      kelvinFold(folderReal.slice(0, folderReal.lastIndexOf("\\"))),
      kelvinFold(realpathSync.native(root)),
      "Windows precondition: the junction target's parent must PASS the case-folded comparison (else this cell does not isolate the exact-prefix line)",
    );
  }
  return { root, ref: join(root, "보내는함", "ruling.md") };
}

const OUTSIDE_ROOT_DETAIL =
  "CAP_SOURCE detail: reason_ref is not a real file under the evidence root's 보내는함 folder (links and case are resolved first)";

for (const [mode, layer] of [
  ["file", "twin cell T4 · exact-prefix line L11, file form"],
  ["junction", "twin cell T5 · exact-prefix line L11, junction form"],
]) {
  test(`HYK-474 6R admit (child process) [${layer} -- discriminates where the twin is a real second folder (Windows NTFS; Linux by inference)]: KELVIN-twin root ${mode === "file" ? "file" : "junction"} as the raise evidence -> REF_OUTSIDE_ROOT, 3rd admit BLOCKED at cap 2`, async () => {
    const room = overrideRoom();
    try {
      const x = makeKelvinTwinRoot(room, mode);
      const { text, expires } = writeOverrideFile(room, { reason_ref: x.ref });
      const { first, second, third } = await admitTwiceThenThird(room, [
        ...overrideFlags(room),
        "--cap-override-root",
        x.root,
      ]);
      assert.equal(first.code, 0);
      assert.equal(second.code, 0);
      assert.equal(third.code, 3, third.lines.join("|"));
      assert.deepEqual(third.lines, [
        `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=REF_OUTSIDE_ROOT expires=${expires} ext=1 sha=${sha8Of(text)}`,
        "CAP_BLOCKED active=2 cap=2",
      ]);
      assert.deepEqual(third.errLines, [OUTSIDE_ROOT_DETAIL]);
    } finally {
      rmSync(room.dir, { recursive: true, force: true });
    }
  });
}

// HYK-474 조각 B 7R (판정 2026-12-14 0020 = A · 6R 검토 1R P1-1) -- 운영 CLI 는 상대 경로
// reason_ref 를 «존재 확인» 단계(defaultRefExists · 절대 경로 꼴이 아니면 false)에서 이미 떨어뜨린다.
// 이 칸은 그 «이미 거부» 를 실제 자식 프로세스로 확인한다(7R 좁히는 한 줄은 순수 함수
// verifyRefUnderRoot 자신의 방어 · 어댑터 시험의 7R 절). 근거 = 뿌리 «기준» 상대 경로.
test("HYK-474 7R admit (child process) [relative reason_ref is refused already at the existence check]: RAISE with reason_ref spelled RELATIVE to the evidence root (the outbox file does exist under the root) -> override=UNRECORDED, 3rd admit BLOCKED at cap 2", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room, {
      reason_ref: "보내는함/ruling.md",
    });
    const { first, second, third } = await admitTwiceThenThird(room, [
      ...overrideFlags(room),
      "--cap-override-root",
      evidenceRootOf(room),
    ]);
    assert.equal(first.code, 0);
    assert.equal(second.code, 0);
    assert.equal(third.code, 3, third.lines.join("|"));
    assert.deepEqual(third.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=UNRECORDED expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_BLOCKED active=2 cap=2",
    ]);
    assert.deepEqual(third.errLines, [
      "CAP_SOURCE detail: reason_ref does not point at an existing file",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-474 3R admit (child process) (owner ruling 1822 §3-2): value 0 + an UNRELATED existing file + NO --cap-override-root is ignored -- the 1st admit passes at cap 2 (review probe L1 stopped every admission for up to 12h)", async () => {
  const room = overrideRoom();
  try {
    const { text, expires } = writeOverrideFile(room, {
      global_hard_cap: 0,
      reason_ref: room.capPath, // 통역과 무관한 아무 실존 파일
    });
    const first = await runChildAdmit(room, "r1", overrideFlags(room));
    assert.equal(first.code, 0, first.lines.join("|"));
    assert.deepEqual(first.lines, [
      `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ROOT_UNSET expires=${expires} ext=1 sha=${sha8Of(text)}`,
      "CAP_ADMITTED reservation=r1 active_before=0 cap=2",
    ]);
    assert.deepEqual(first.errLines, [
      "CAP_SOURCE detail: lowering the cap (or keeping it) also needs an evidence root argument (none given -- ignored)",
    ]);
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

// ===========================================================================
// HYK-474 조각 B 4R (검토 2R P1-2 · 판정 2157 §1) → 6R -- 실제 CLI 자식 프로세스에서 폴더
// «이름» 층을 지키는 칸. 어댑터의 «뿌리 바로 아래 첫 마디 = 허용 폴더 이름(글자 그대로)»
// 한 줄(층 L12)은 «뿌리의 보내는함 이 같은 뿌리의 다른 폴더로 가는 링크»를 막는 유일한
// 층이다(realpath 가 뿌리 안이라 inside · 정확 접두는 통과한다). 검토 입력 C50 = 같은 뿌리의
// 받는함으로 가는 링크 · C51 = 같은 뿌리의 다른 폴더(기타)로 가는 링크. 그 줄만 지운 판은 이 입력에서
// 올림 3 을 적용한다(검토 2R 탐침) -- 아래 칸이 그 판을 빨강으로 만든다.
// 디렉터리 심볼릭(리눅스 · 권한 불필요) / 정션(Windows) 둘 다 같은 판정이다.
// ⚠️ 정직 한계: 하드 링크는 못 가린다 · ORCH 는 보내는함에도 쓸 수 있다.
// ===========================================================================
import { basename as basenameN } from "node:path";

// room.dir/통역 = 뿌리(보내는함 실폴더 + ruling.md). 그 보내는함 을 지우고 `<target>` 폴더로
// 가는 링크로 바꾼다. 근거 = <뿌리>/보내는함/note.md(실물은 <target>/note.md). -> {root, ref}
function makeLinkedOutboxRoot(room, targetName) {
  const root = evidenceRootOf(room);
  rmSync(join(root, "보내는함"), { recursive: true, force: true });
  mkdirSync(join(root, targetName), { recursive: true });
  writeFileSync(join(root, targetName, "note.md"), "근거\n");
  symlinkSync(
    join(root, targetName),
    join(root, "보내는함"),
    process.platform === "win32" ? "junction" : "dir",
  );
  // 이름만 틀리고 나머지는 전부 통과하는 입력임을 값으로 확인한다(아니면 칸이 비어 있다).
  const real = realpathSync.native(join(root, "보내는함"));
  assert.equal(basenameN(real), targetName, "the link resolves to the target");
  assert.equal(
    kelvinFold(dirname(real)),
    kelvinFold(realpathSync.native(root)),
    "the link target's parent is the root (only the folder-NAME line is left)",
  );
  const a = statSync(dirname(real), { bigint: true });
  const b = statSync(root, { bigint: true });
  assert.ok(
    a.dev === b.dev && a.ino === b.ino,
    "the link target's parent is the same folder as the root (only the folder-NAME line is left)",
  );
  return { root, ref: join(root, "보내는함", "note.md") };
}

for (const [probe, targetName] of [
  ["C50 -- 보내는함 -> the same root's 받는함", "받는함"],
  ["C51 -- 보내는함 -> another folder (기타) of the same root", "기타"],
]) {
  test(`HYK-474 4R admit (child process) [layer L12 · first-cell folder NAME line; ${probe}]: a link outbox is not a genuine outbox -> REF_OUTSIDE_ROOT, 3rd admit BLOCKED at cap 2`, async () => {
    const room = overrideRoom();
    try {
      const x = makeLinkedOutboxRoot(room, targetName);
      const { text, expires } = writeOverrideFile(room, { reason_ref: x.ref });
      const { first, second, third } = await admitTwiceThenThird(room, [
        ...overrideFlags(room),
        "--cap-override-root",
        x.root,
      ]);
      assert.equal(first.code, 0);
      assert.equal(second.code, 0);
      assert.equal(third.code, 3, third.lines.join("|"));
      assert.deepEqual(third.lines, [
        `CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=REF_OUTSIDE_ROOT expires=${expires} ext=1 sha=${sha8Of(text)}`,
        "CAP_BLOCKED active=2 cap=2",
      ]);
      assert.deepEqual(third.errLines, [OUTSIDE_ROOT_DETAIL]);
    } finally {
      rmSync(room.dir, { recursive: true, force: true });
    }
  });
}

// ===========================================================================
// HYK-440 · HYK-381 -- complete 의 선택 인자 `--reason MANUAL_…` 와 status 의
// 선택 인자 `--reservation-id <라벨>`(읽기만). 장부 시각은 전부 리터럴로 심고,
// complete 가 새로 찍는 completed_at 은 «찍힌 값을 그대로 되받아» 비교한다
// (시계 값에 기대지 않는다).
// ===========================================================================
import { spawnSync } from "node:child_process";
import {
  completeReservation,
  admitReservation,
  createEmptyLedger as createEmptySeatLedger,
} from "./admission-ledger-core.mjs";
import { writeAbortRecord } from "../check/abort-record-writer.mjs";
import { confirmRetirementBlockReason } from "../check/retirement-block-reason-shared.mjs";

const SEAT_EPOCH = "2026-01-01T00:00:00.000Z";

const seatEntry = (patch = {}) => ({
  status: "ACTIVE",
  role: "CODER",
  seat_key: "tab:leaf",
  admitted_at: "2026-01-02T03:04:05.000Z",
  completed_at: null,
  suspect_at: null,
  flagged_unjudgeable_at: null,
  source: "admission",
  ...patch,
});

const seatLedgerText = (reservations) =>
  JSON.stringify(
    {
      schema_version: "admission-ledger/v1",
      epoch: SEAT_EPOCH,
      reservations,
    },
    null,
    2,
  );

function withSeatRoom(reservations, fn) {
  const room = tmpPaths();
  writeFileSync(room.ledger, seatLedgerText(reservations));
  try {
    return fn({
      ...room,
      bytes: () => readFileSync(room.ledger, "utf8"),
      files: () => readdirSync(room.dir).sort(),
    });
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
}

function callCli(argv) {
  const c = captureConsole();
  let exit;
  try {
    exit = runAdmissionCli(argv);
  } finally {
    c.restore();
  }
  return { exit, lines: c.lines };
}

const completeArgs = (room, id, ...extra) => [
  "complete",
  "--ledger",
  room.ledger,
  "--lock",
  room.lock,
  "--reservation-id",
  id,
  ...extra,
];

const statusArgs = (room, ...extra) => [
  "status",
  "--ledger",
  room.ledger,
  ...extra,
];

// 반납 뒤 장부가 «before + status/completed_at(+까닭)» 과 바이트까지 같은가.
function assertReturnedBytes(room, id, before, reason) {
  const after = JSON.parse(room.bytes());
  const stamped = after.reservations[id].completed_at;
  assert.match(stamped, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  const expected = JSON.parse(before);
  expected.reservations[id] = {
    ...expected.reservations[id],
    status: "COMPLETED",
    completed_at: stamped,
    ...(reason === undefined ? {} : { completion_reason: reason }),
  };
  assert.equal(room.bytes(), JSON.stringify(expected, null, 2));
}

const ACCEPTED_REASONS = [
  "MANUAL_A",
  "MANUAL__",
  "MANUAL_B12_CONSUMPTION_REFUSED_G1_REPLACED",
  `MANUAL_${"9".repeat(80)}`,
];

for (const reason of ACCEPTED_REASONS) {
  test(`HYK-440 complete --reason ${reason.length} chars (${reason.slice(0, 20)}): same answer line, completion_reason is written, nothing else moves`, () => {
    withSeatRoom({ L: seatEntry(), M: seatEntry() }, (room) => {
      const before = room.bytes();
      const r = callCli(completeArgs(room, "L", "--reason", reason));
      assert.equal(r.exit, 0);
      assert.deepEqual(r.lines, ["CAP_COMPLETED reservation=L changed=true"]);
      assertReturnedBytes(room, "L", before, reason);
    });
  });
}

test("HYK-440 complete without --reason: same answer line and the ledger bytes carry no completion_reason", () => {
  withSeatRoom({ L: seatEntry() }, (room) => {
    const before = room.bytes();
    const r = callCli(completeArgs(room, "L"));
    assert.equal(r.exit, 0);
    assert.deepEqual(r.lines, ["CAP_COMPLETED reservation=L changed=true"]);
    assertReturnedBytes(room, "L", before, undefined);
  });
});

const REFUSED_REASON_ARGS = [
  ["empty value", ["--reason", ""]],
  ["no value (last token)", ["--reason"]],
  ["given twice", ["--reason", "MANUAL_A", "--reason", "MANUAL_B"]],
  ["given twice, same value", ["--reason", "MANUAL_A", "--reason", "MANUAL_A"]],
  ["--reason=value form", ["--reason=MANUAL_A"]],
  ["all lowercase", ["--reason", "manual_a"]],
  ["lowercase tail", ["--reason", "MANUAL_a"]],
  ["space inside", ["--reason", "MANUAL_A B"]],
  ["leading space", ["--reason", " MANUAL_A"]],
  ["trailing space", ["--reason", "MANUAL_A "]],
  ["trailing newline", ["--reason", "MANUAL_A\n"]],
  ["newline inside", ["--reason", "MANUAL_A\nMANUAL_B"]],
  ["prefix only", ["--reason", "MANUAL_"]],
  ["81 characters after the prefix", ["--reason", `MANUAL_${"A".repeat(81)}`]],
  ["hyphen", ["--reason", "MANUAL_A-B"]],
  ["no prefix", ["--reason", "OPERATOR_RETURN"]],
  ["prefix not at the start", ["--reason", "X_MANUAL_A"]],
  [
    "machine word SUSPECT_TIMEOUT_RECOVERED",
    ["--reason", "SUSPECT_TIMEOUT_RECOVERED"],
  ],
  ["machine word RETIREMENT_RELEASED", ["--reason", "RETIREMENT_RELEASED"]],
  [
    "machine word BLOCKED_TERMINATION_RELEASED",
    ["--reason", "BLOCKED_TERMINATION_RELEASED"],
  ],
  ["machine word SUSPECT_TIMEOUT", ["--reason", "SUSPECT_TIMEOUT"]],
];

for (const [name, extra] of REFUSED_REASON_ARGS) {
  test(`HYK-440 complete refuses --reason (${name}): usage exit 2, ledger bytes untouched, no lock file`, () => {
    withSeatRoom({ L: seatEntry() }, (room) => {
      const before = room.bytes();
      const r = callCli(completeArgs(room, "L", ...extra));
      assert.equal(r.exit, 2, r.lines.join("|"));
      assert.equal(r.lines.length, 1);
      assert.match(r.lines[0], /^complete: --reason takes exactly one value/);
      assert.equal(room.bytes(), before);
      assert.deepEqual(room.files(), ["ledger.json"]);
    });
  });
}

test("HYK-440 complete on an already COMPLETED seat: changed=false as before, an existing reason is never overwritten and a missing one is never added", () => {
  const done = {
    status: "COMPLETED",
    completed_at: "2026-01-03T00:00:00.000Z",
  };
  withSeatRoom(
    {
      KEPT: seatEntry({
        ...done,
        completion_reason: "SUSPECT_TIMEOUT_RECOVERED",
      }),
      BARE: seatEntry(done),
    },
    (room) => {
      const before = room.bytes();
      for (const id of ["KEPT", "BARE"]) {
        const r = callCli(completeArgs(room, id, "--reason", "MANUAL_LATE"));
        assert.equal(r.exit, 0);
        assert.deepEqual(r.lines, [
          `CAP_COMPLETED reservation=${id} changed=false`,
        ]);
      }
      assert.equal(room.bytes(), before);
    },
  );
});

test("HYK-440 complete --reason on an unknown label / a missing ledger answers exactly like the call without it", () => {
  for (const reservations of [{}, { OTHER: seatEntry() }]) {
    withSeatRoom(reservations, (room) => {
      const before = room.bytes();
      const plain = callCli(completeArgs(room, "nope"));
      const withReason = callCli(
        completeArgs(room, "nope", "--reason", "MANUAL_A"),
      );
      assert.equal(plain.exit, 4);
      assert.deepEqual(withReason, plain);
      assert.equal(room.bytes(), before);
      rmSync(room.ledger);
      const gone = callCli(completeArgs(room, "nope"));
      assert.deepEqual(
        callCli(completeArgs(room, "nope", "--reason", "MANUAL_A")),
        gone,
      );
      assert.deepEqual(room.files(), []);
    });
  }
});

test("HYK-440 complete --reason under a lock that cannot be taken: same lock failure as without it, ledger and lock untouched", async () => {
  const room = tmpPaths();
  try {
    writeFileSync(room.ledger, seatLedgerText({ L: seatEntry() }));
    writeFileSync(room.lock, "no owner pid");
    const before = readFileSync(room.ledger, "utf8");
    const run = (extra) =>
      runCli(completeArgs(room, "L", ...extra)).then(
        () => assert.fail("must not get the lock"),
        (err) => ({
          code: err.code,
          stdout: err.stdout,
          stderr: err.stderr,
        }),
      );
    const [plain, withReason] = await Promise.all([
      run([]),
      run(["--reason", "MANUAL_A"]),
    ]);
    assert.equal(plain.code, 4);
    assert.match(plain.stdout, /reason=LOCK_PIDLESS_MANUAL_RELEASE_REQUIRED/);
    assert.deepEqual(withReason, plain);
    assert.equal(readFileSync(room.ledger, "utf8"), before);
    assert.equal(readFileSync(room.lock, "utf8"), "no owner pid");
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

const SEAT_ROWS = {
  "HYK-1-coder-1": seatEntry(),
  "HYK-2-review-1": seatEntry({
    status: "COMPLETED",
    role: null,
    completed_at: "2026-01-03T00:00:00.000Z",
    completion_reason: "MANUAL_B12_CONSUMPTION_REFUSED_G1_REPLACED",
  }),
  "HYK-3-coder-1": seatEntry({
    status: "SUSPECT",
    suspect_at: "2026-01-02T05:00:00.000Z",
  }),
};

const SEAT_LINES = [
  [
    "HYK-1-coder-1",
    "CAP_SEAT reservation=HYK-1-coder-1 status=ACTIVE role=CODER admitted_at=2026-01-02T03:04:05.000Z completed_at=- reason=-",
  ],
  [
    "HYK-2-review-1",
    "CAP_SEAT reservation=HYK-2-review-1 status=COMPLETED role=- admitted_at=2026-01-02T03:04:05.000Z completed_at=2026-01-03T00:00:00.000Z reason=MANUAL_B12_CONSUMPTION_REFUSED_G1_REPLACED",
  ],
  [
    "HYK-3-coder-1",
    "CAP_SEAT reservation=HYK-3-coder-1 status=SUSPECT role=CODER admitted_at=2026-01-02T03:04:05.000Z completed_at=- reason=-",
  ],
];

for (const [label, line] of SEAT_LINES) {
  test(`HYK-381 status --reservation-id ${label}: one line, exit 0, nothing created or changed`, () => {
    withSeatRoom(SEAT_ROWS, (room) => {
      const before = room.bytes();
      const r = callCli(statusArgs(room, "--reservation-id", label));
      assert.equal(r.exit, 0);
      assert.deepEqual(r.lines, [line]);
      assert.equal(room.bytes(), before);
      assert.deepEqual(room.files(), ["ledger.json"]);
    });
  });
}

test("HYK-381 status --reservation-id of an unknown label (object prototype names included): one NOT_FOUND line, exit 3, nothing created", () => {
  withSeatRoom(SEAT_ROWS, (room) => {
    const before = room.bytes();
    for (const label of ["nope", "constructor", "toString", "__proto__"]) {
      const r = callCli(statusArgs(room, "--reservation-id", label));
      assert.equal(r.exit, 3, label);
      assert.deepEqual(r.lines, [`CAP_SEAT_NOT_FOUND reservation=${label}`]);
    }
    assert.equal(room.bytes(), before);
    assert.deepEqual(room.files(), ["ledger.json"]);
  });
});

test("HYK-381 status --reservation-id keeps one line when stored values or the label carry newlines and control characters", () => {
  const label = "HYK-4\nCAP_SEAT forged";
  withSeatRoom(
    {
      [label]: seatEntry({
        role: "CO\r\nDER\t\u0000\u007f\u0085",
        completion_reason: `x${String.fromCharCode(0x2028)}y${String.fromCharCode(0x2029)}z`,
      }),
      OBJ: seatEntry({ completion_reason: { toString: "not a function" } }),
    },
    (room) => {
      const r = callCli(statusArgs(room, "--reservation-id", label));
      assert.equal(r.exit, 0);
      assert.deepEqual(r.lines, [
        "CAP_SEAT reservation=HYK-4\\u000aCAP_SEAT forged status=ACTIVE role=CO\\u000d\\u000aDER\\u0009\\u0000\\u007f\\u0085 admitted_at=2026-01-02T03:04:05.000Z completed_at=- reason=x\\u2028y\\u2029z",
      ]);
      const obj = callCli(statusArgs(room, "--reservation-id", "OBJ"));
      assert.equal(obj.exit, 0);
      assert.match(obj.lines[0], /reason=\{"toString":"not a function"\}$/);
      const gone = callCli(statusArgs(room, "--reservation-id", "a\nb"));
      assert.deepEqual(gone.lines, [
        "CAP_SEAT_NOT_FOUND reservation=a\\u000ab",
      ]);
    },
  );
});

test("HYK-381 status --reservation-id when the ledger cannot be trusted: STATE_UNAVAILABLE exit 4 (never NOT_FOUND), nothing created", () => {
  for (const [text, reason] of [
    [null, "LEDGER_MISSING"],
    ["{ not json", "LEDGER_MALFORMED_JSON"],
    ["{}", "LEDGER_MALFORMED"],
    ["null", "LEDGER_MALFORMED"],
  ]) {
    withSeatRoom({}, (room) => {
      if (text === null) rmSync(room.ledger);
      else writeFileSync(room.ledger, text);
      const r = callCli(statusArgs(room, "--reservation-id", "L"));
      assert.equal(r.exit, 4, reason);
      assert.equal(r.lines[0], `CAP_STATE_UNAVAILABLE reason=${reason}`);
      assert.deepEqual(room.files(), text === null ? [] : ["ledger.json"]);
    });
  }
});

const REFUSED_SEAT_ARGS = [
  ["no value", ["--reservation-id"]],
  ["empty value", ["--reservation-id", ""]],
  ["given twice", ["--reservation-id", "a", "--reservation-id", "b"]],
  ["--reservation-id=value form", ["--reservation-id=a"]],
];

for (const [name, extra] of REFUSED_SEAT_ARGS) {
  test(`HYK-381 status refuses --reservation-id (${name}): usage exit 2 that names the argument`, () => {
    withSeatRoom(SEAT_ROWS, (room) => {
      const r = callCli(statusArgs(room, ...extra));
      assert.equal(r.exit, 2);
      assert.deepEqual(r.lines, [
        "usage: status --ledger <path> [--reservation-id <label>]",
      ]);
      assert.deepEqual(room.files(), ["ledger.json"]);
    });
  });
}

test("HYK-381 status WITHOUT --reservation-id: the CAP_STATUS stdout is byte-for-byte the old one, stderr empty (child process)", async () => {
  const room = tmpPaths();
  try {
    writeFileSync(room.ledger, seatLedgerText(SEAT_ROWS));
    const r = await runCli(statusArgs(room));
    assert.equal(r.stdout, `CAP_STATUS active=1 epoch=${SEAT_EPOCH}\n`);
    assert.equal(r.stderr, "");
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
});

test("HYK-440 complete usage line names --reason and points to the BLOCKED-round record", () => {
  const r = callCli(["complete"]);
  assert.equal(r.exit, 2);
  assert.deepEqual(r.lines, [
    "usage: complete --ledger <path> --lock <path> --reservation-id <id> [--reason MANUAL_<A-Z0-9_, 1-80>] (returning a BLOCKED round by hand closes its formal closure path -- see control-room relay-terminal-setup.md)",
  ]);
});

// 배달 게이트까지: 이름표 없이 정지한 라운드 + 중단 기록. 게이트가 읽는 것은 반납한
// 자리의 completion_reason 이다. 기계 낱말(대조군)만 ALLOW · 손 까닭은 까닭 없음과 같다.
const GATE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "check",
  "dispatch-gate-decision.mjs",
);
const STOPPED_LABEL = "HYK-9440-stopped-round";
const STOPPED_RESULT =
  "dispatch_verified: yes\ntask_id_from_dispatch: task_0123456789ab\npane_match: x == x\n>>> BLOCKED: synthetic stop\n";

// reason: undefined = 까닭 없이 CLI 반납 · MANUAL_… = CLI 반납 · machine = 기계 길
// (core 직접 · BLOCKED_TERMINATION_RELEASED).
function returnStoppedSeat(room, { reason, machine }) {
  let ledger = createEmptySeatLedger(SEAT_EPOCH);
  ledger = admitReservation(ledger, {
    reservationId: STOPPED_LABEL,
    cap: 1,
    now: "2026-08-18T00:00:00.000Z",
    role: "REVIEW",
    seatKey: "tab:leaf",
  }).ledger;
  if (machine) {
    ledger = completeReservation(ledger, {
      reservationId: STOPPED_LABEL,
      now: "2026-08-18T00:30:00.000Z",
      reason: "BLOCKED_TERMINATION_RELEASED",
    }).ledger;
  }
  writeFileSync(room.ledger, JSON.stringify(ledger, null, 2));
  if (!machine) {
    const extra = reason === undefined ? [] : ["--reason", reason];
    assert.equal(callCli(completeArgs(room, STOPPED_LABEL, ...extra)).exit, 0);
  }
  const entry = JSON.parse(readFileSync(room.ledger, "utf8")).reservations[
    STOPPED_LABEL
  ];
  assert.equal(entry.status, "COMPLETED");
  return entry;
}

// 정지한 라운드의 .harness 모양(결과 파일 · 배달 영수증 · 다음 task · 중단 기록).
function writeStoppedHarness(harness) {
  writeFileSync(join(harness, "review.md"), STOPPED_RESULT);
  const receipts = join(harness, "dispatch-receipts.jsonl");
  writeFileSync(
    receipts,
    JSON.stringify({
      recorded_at: "2020-01-01T00:00:00.000Z",
      runtime_task_id: "task_0123456789ab",
      dispatch_id: "ctx_hyk440",
      assignee_pane_key: "tab:leaf",
      dispatch_timestamp_utc: "2020-01-01T00:00:00.000Z",
      dispatch_timestamp_source: "response.dispatched_at",
      role: "REVIEW",
      harness_task_label: STOPPED_LABEL,
    }) + "\n",
  );
  const taskPath = join(harness, "review-task.md");
  writeFileSync(
    taskPath,
    `task_id: HYK-9440-next-round\ndropped_at: 2026-08-18 10:00:00 KST\nhead_commit: ${"b".repeat(40)}\n1b_exec_line: node gate\n1b_shown: ALLOW or REJECT\n1b_reach_path: exit code\n`,
  );
  const written = writeAbortRecord({
    role: "REVIEW",
    harnessDir: harness,
    harnessTaskLabel: STOPPED_LABEL,
    dispatchId: "ctx_hyk440",
    droppedAt: "2026-08-18 00:00:00 KST",
    leftoverFingerprint: createHash("sha256")
      .update(STOPPED_RESULT, "utf8")
      .digest("hex"),
    leftoverPath: "review.md",
    recordedAt: "2026-08-18 10:05:00 KST",
    evidence: "synthetic",
  });
  assert.equal(written.ok, true, written.reason);
  const streak = join(harness, "reject-streak.json");
  writeFileSync(streak, JSON.stringify({ schema_version: 1, issues: {} }));
  return { taskPath, receipts, streak };
}

function gateAfterReturn({ reason, machine = false }) {
  const room = tmpPaths();
  try {
    const harness = room.dir;
    const entry = returnStoppedSeat(room, { reason, machine });
    const { taskPath, receipts, streak } = writeStoppedHarness(harness);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => !/^(HARNESS|ADMISSION)_/i.test(k),
      ),
    );
    const g = spawnSync(
      process.execPath,
      [
        GATE_PATH,
        taskPath,
        "--ledger",
        streak,
        "--dispatch-receipt-path",
        receipts,
        "--admission-ledger-path",
        room.ledger,
      ],
      { encoding: "utf8", env },
    );
    const clean = (s) => s.replaceAll(harness, "<dir>");
    return {
      status: g.status,
      stdout: clean(g.stdout),
      stderr: clean(g.stderr),
      entry,
    };
  } finally {
    rmSync(room.dir, { recursive: true, force: true });
  }
}

const gateAnswer = ({ status, stdout, stderr }) => ({ status, stdout, stderr });

test("HYK-440 delivery gate: a stopped round returned with MANUAL_ is judged exactly like one returned with no reason (never as recovered)", () => {
  const machine = gateAfterReturn({ machine: true });
  assert.equal(machine.status, 0, `control must ALLOW: ${machine.stderr}`);

  const bare = gateAfterReturn({});
  assert.notEqual(bare.status, 0, bare.stdout);
  assert.match(bare.stderr, /abort-record:/);

  for (const reason of [
    "MANUAL_SUSPECT_TIMEOUT_RECOVERED",
    "MANUAL_BLOCKED_TERMINATION_RELEASED",
    "MANUAL_B12_CONSUMPTION_REFUSED_G1_REPLACED",
  ]) {
    const manual = gateAfterReturn({ reason });
    assert.equal(manual.entry.completion_reason, reason);
    assert.deepEqual(gateAnswer(manual), gateAnswer(bare), reason);
  }
});

test("HYK-440 retirement axis (author seat lost before stamp): MANUAL_ reason does not count as a swept seat, same as no reason", () => {
  withSeatRoom({}, (room) => {
    const ask = (reason) => {
      writeFileSync(
        room.ledger,
        seatLedgerText({
          L: seatEntry({
            status: "COMPLETED",
            completed_at: "2026-01-03T00:00:00.000Z",
            ...(reason === undefined ? {} : { completion_reason: reason }),
          }),
        }),
      );
      return confirmRetirementBlockReason(
        {
          blockReasonCode: "AUTHOR_SEAT_LOST_BEFORE_STAMP",
          harnessTaskLabel: "L",
        },
        "no done marker here\n",
        null,
        room.dir,
        room.ledger,
      );
    };
    assert.equal(ask("SUSPECT_TIMEOUT_RECOVERED"), true);
    assert.equal(ask(undefined), false);
    assert.equal(ask("MANUAL_SUSPECT_TIMEOUT_RECOVERED"), false);
  });
});

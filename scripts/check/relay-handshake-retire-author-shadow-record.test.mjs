// HYK-419 S1 (책임자 판정 2026-12-15 0320 §1 ⓐ ⓑ ⓒ · PM 설계 1R §Q-D D1) --
// 은퇴 기록 자동 작성의 «그림자 판정 기록» 시험.
//
// 고정하는 것:
//   (1) 소비 한 건 = `<harnessDir>/retire-author-shadow/shadow.jsonl` 에 JSON
//       한 줄 -- DONE 소비 · 정지 종결(BLOCKED) · 소비 거부(REFUSED: STALE ·
//       러너 계약 거부 두 길) · 그림자 자식 시간 초과 각 1회에 줄이 «정확히 1개».
//   (2) 각 줄은 JSON 으로 읽히고 칸 목록이 정확히 일치한다(여분 칸 0 ·
//       화면 줄 원문 `line` 칸 0 · 본문 글자 0 -- 기계 값만, 없으면 null).
//   (3) 기록 실패(폴더 자리에 파일) · 5MB 상한 = 줄 0 이고 소비 결과(반환값 ·
//       화면 줄)는 기록 성공 때와 같다.
//
// ⛔ 실제 관제실 · 실제 저장소 `.harness` 읽기·쓰기 0 -- 모든 폴더는 mkdtemp.
// ⛔ `line`(화면 줄 원문) 칸은 판정 0320 §1 ⓑ 로 싣지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { runAdmissionCli } from "../supervisor/admission-cli.mjs";
import {
  checkRelayHandshake,
  runRetireAuthorShadowObservation,
  RUNNER_RECEIPT_RUN_PREFIX,
  parseKstTimestamp,
} from "./relay-handshake.mjs";

const RECORD_DIR = "retire-author-shadow";
const RECORD_FILE = "shadow.jsonl";
const CAP_BYTES = 5 * 1024 * 1024;
// 줄 칸 목록 -- 판정 0320 §1 ⓑ 원문(순서 포함 · `line` 없음).
const EXPECTED_KEYS = [
  "v",
  "recorded_at",
  "label",
  "role",
  "point",
  "state",
  "reason",
  "gate",
  "successor",
  "would_author",
  "wrote",
];
// 고정 시계 -- 픽스처의 절대 시각과 같은 날 근처로 «주입»한다(실시계 의존 0 ·
// 자식 CLI 는 doneAt 문자열만 받으므로 실시계를 읽지 않는다).
const NOW_DONE_MS = parseKstTimestamp("2026-08-01 07:15:00 KST").getTime();
const NOW_STALE_MS = parseKstTimestamp("2026-08-08 21:30:00 KST").getTime();
const NOW_RC_MS = parseKstTimestamp("2026-11-02 09:00:00 KST").getTime();

function tmpDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function recordPath(harnessDir) {
  return join(harnessDir, RECORD_DIR, RECORD_FILE);
}

// 기록 줄 -- 원문 줄 수와 파싱 결과를 함께 돌려준다(파싱 실패는 시험 실패).
function readRecordRows(harnessDir) {
  const p = recordPath(harnessDir);
  if (!existsSync(p)) return { rawLines: [], rows: [] };
  const text = readFileSync(p, "utf8");
  const rawLines = text.length === 0 ? [] : text.replace(/\n$/, "").split("\n");
  // 사전 조건으로 심은 «JSON 이 아닌» 바이트(5MB 상한 시험)는 null 로 둔다 --
  // 형태 단언(assertRowShape)이 null 을 만나면 그 자리에서 빨개진다.
  return {
    rawLines,
    rows: rawLines.map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    }),
  };
}

function assertRowShape(row) {
  assert.deepEqual(
    Object.keys(row),
    EXPECTED_KEYS,
    "칸 목록 일치(여분 칸 0 · line 칸 0)",
  );
  assert.equal(row.v, 1);
  assert.match(
    row.recorded_at,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  );
  assert.ok(!("line" in row), "화면 줄 원문 칸을 싣지 않는다");
}

function captureConsole(fn) {
  const logs = [];
  const errs = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => errs.push(a.join(" "));
  try {
    const value = fn();
    return { value, logs, errs };
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
}

function withEnv(overrides, fn) {
  const prior = {};
  for (const key of Object.keys(overrides)) prior[key] = process.env[key];
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

// 합성 원장 -- 소비의 후속효과 자식들이 전역 원장을 건드리지 않게 환경변수로
// 격리 원장을 가리킨다(relay-handshake-retire-author-shadow-wire.test.mjs 선례).
function makeIsolatedLedger(dir, reservationId) {
  const ledger = join(dir, "iso-ledger.json");
  const lock = join(dir, "iso-ledger.lock");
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
    reservationId,
    "--cap",
    "1",
  ]);
  return { ledger, lock };
}

function isolatedEnv(ledger, lock, flagDir) {
  return {
    ADMISSION_LEDGER_PATH: ledger,
    ADMISSION_LOCK_PATH: lock,
    DISPATCH_RECEIPT_PATH: undefined,
    // 표지 파일 «없음» 으로 고정 -- 실제 관제실 표지를 읽지 않는다(기본 꺼짐).
    RETIRE_AUTHOR_WRITE_FLAG_PATH: join(flagDir, "no-such-flag-file"),
  };
}

function writeDoneFixture(harnessDir, taskId) {
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${taskId}\ndropped_at: 2026-08-01 07:00 KST\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "coder.md"),
    `task_id: ${taskId}\n\n>>> DONE: CODER @ 2026-08-01 07:10:05 KST\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
}

function writeBlockedFixture(harnessDir, taskId) {
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${taskId}\ndropped_at: 2026-08-08 21:00 KST\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "coder.md"),
    `task_id: ${taskId}\n\n>>> BLOCKED: synthetic block reason for shadow record test\n`,
    "utf8",
  );
}

function writeStaleFixture(harnessDir, taskId) {
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${taskId}\ndropped_at: 2026-08-08 21:00 KST\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "coder.md"),
    `task_id: ${taskId}\n\n>>> DONE: CODER @ 2026-08-08 20:00:00 KST\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
}

function ensureGitHeadCommit(dir) {
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], {
    cwd: dir,
  });
  execFileSync("git", ["config", "user.name", "test"], { cwd: dir });
  execFileSync(
    "git",
    ["commit", "-q", "--allow-empty", "-m", "hyk419 s1 record test fixture"],
    { cwd: dir },
  );
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  })
    .trim()
    .toLowerCase();
}

function baseReceipt(headCommit, overrides = {}) {
  return {
    schema_version: 2,
    runner_exit: 0,
    runner_status: "OK",
    tests: 10,
    pass: 10,
    fail: 0,
    skip: 0,
    head_commit: headCommit,
    finished_at: "2026-11-02 06:09:00 KST",
    ...overrides,
  };
}

function writeNumberedReceipt(dir, n, receipt) {
  writeFileSync(
    join(dir, `${RUNNER_RECEIPT_RUN_PREFIX}${n}.json`),
    JSON.stringify(receipt, null, 2),
    "utf8",
  );
}

// 러너 계약 거부(CONSUMPTION_REFUSED_RUNNER_CONTRACT) 합성 표본 -- run3=0 ·
// run4=1 · run5=0(relay-handshake-runner-contract-refusal-retirement.test.mjs
// 와 같은 모양). git 저장소는 합성 폴더 안에 직접 만든다(실저장소 0).
function writeRunnerContractFixture(dir, taskId) {
  const sha = ensureGitHeadCommit(dir);
  writeFileSync(
    join(dir, "coder-task.md"),
    `task_id: ${taskId}\ndropped_at: 2026-11-02 05:00 KST\nrunner_contract: full-2x\n`,
    "utf8",
  );
  writeFileSync(
    join(dir, "coder.md"),
    `task_id: ${taskId}\n\n>>> DONE: CODER @ 2026-11-02 07:00:00 KST\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
  const run3 = baseReceipt(sha, { finished_at: "2026-11-02 06:03:42 KST" });
  const run4 = baseReceipt(sha, {
    runner_exit: 1,
    runner_status: "TESTS_FAILED",
    fail: 1,
    pass: 9,
    finished_at: "2026-11-02 06:29:50 KST",
  });
  const run5 = baseReceipt(sha, { finished_at: "2026-11-02 06:53:03 KST" });
  writeNumberedReceipt(dir, 3, run3);
  writeNumberedReceipt(dir, 4, run4);
  writeNumberedReceipt(dir, 5, run5);
  writeFileSync(
    join(dir, "runner-receipt.json"),
    JSON.stringify(run5, null, 2),
    "utf8",
  );
}

// 시나리오 한 번 = 합성 봉투 폴더 + 격리 원장 + 소비 1회. 결과와 화면 줄을
// 돌려준다(기록 폴더 · 5MB 사전 조건은 `prepare(harnessDir)` 훅으로 심는다).
function runScenario({ kind, taskId, prepare }) {
  const harnessDir = tmpDir(`hyk419s1-${kind}-harness-`);
  const sideDir = tmpDir(`hyk419s1-${kind}-side-`);
  try {
    const { ledger, lock } = makeIsolatedLedger(sideDir, taskId);
    if (kind === "done") writeDoneFixture(harnessDir, taskId);
    else if (kind === "blocked") writeBlockedFixture(harnessDir, taskId);
    else if (kind === "stale") writeStaleFixture(harnessDir, taskId);
    else if (kind === "rc") writeRunnerContractFixture(harnessDir, taskId);
    else throw new Error(`unknown kind ${kind}`);
    if (prepare) prepare(harnessDir);
    const now = { done: NOW_DONE_MS, rc: NOW_RC_MS }[kind] ?? NOW_STALE_MS;
    const cap = captureConsole(() =>
      withEnv(isolatedEnv(ledger, lock, sideDir), () =>
        checkRelayHandshake({ role: "coder", harnessDir, now }),
      ),
    );
    const rec = readRecordRows(harnessDir);
    return {
      harnessDir,
      result: cap.value,
      logs: cap.logs,
      errs: cap.errs,
      rawLines: rec.rawLines,
      rows: rec.rows,
      // 호출자가 파일 상태를 더 볼 수 있도록 정리를 늦춘다.
      cleanup: () => {
        rmSync(harnessDir, { recursive: true, force: true });
        rmSync(sideDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    rmSync(harnessDir, { recursive: true, force: true });
    rmSync(sideDir, { recursive: true, force: true });
    throw err;
  }
}

function shadowLogLines(logs) {
  return logs.filter((l) => l.startsWith("retire-author-shadow: "));
}

// HYK-419-refused-door-shadow-2 (S1+S2 합본 검토 1R P1-1): 화면 줄의 R형 문
// 꼬리 ` rdoor=<코드>` 한 조각만 뗀다. 첫 거부 시도는 봉투 보관 «전» 이라 R형
// 문이 NOT_REFUSED_TYPE, 둘째부터는 보관 «뒤» 라 OPEN_R 이다 -- 시도마다 줄이
// 다를 수 있는 것은 그 조각 하나뿐이다.
function stripRdoorPiece(line) {
  return line.replace(/ rdoor=[A-Z_]+/, "");
}

function rdoorOf(line) {
  const m = / rdoor=([A-Z_]+)/.exec(line);
  return m ? m[1] : null;
}

// 화면 줄 · 반환값에서 임시 폴더 경로 이름만 지워 «두 시나리오가 같은지»
// 비교한다(합성 폴더 이름은 실행마다 다르다).
function normalizeForCompare(value, harnessDir) {
  return JSON.parse(
    JSON.stringify(value)
      .split(JSON.stringify(harnessDir).slice(1, -1))
      .join("<DIR>"),
  );
}

// ---------------------------------------------------------------------------
// (1) 소비 한 건 = 줄 1개
// ---------------------------------------------------------------------------

test("(1-DONE) DONE 소비 1회 -> shadow.jsonl 줄 정확히 1개 · 칸 목록 일치 · point=DONE", () => {
  const s = runScenario({ kind: "done", taskId: "HYK-419-S1-DONE-1" });
  try {
    assert.equal(s.result.ok, true, "precondition: 소비 성공");
    assert.equal(s.rawLines.length, 1, `줄 1개: ${JSON.stringify(s.rawLines)}`);
    const row = s.rows[0];
    assertRowShape(row);
    assert.equal(row.point, "DONE");
    assert.equal(row.label, "HYK-419-S1-DONE-1");
    assert.equal(row.role, "coder");
    assert.match(row.state, /^[A-Z][A-Z_]*$/);
    // 화면에는 기존 그림자 줄이 그대로 한 줄 찍힌다(기록은 화면을 대신하지 않는다).
    assert.equal(shadowLogLines(s.logs).length, 1);
    assert.match(shadowLogLines(s.logs)[0], /label=HYK-419-S1-DONE-1/);
  } finally {
    s.cleanup();
  }
});

test("(1-BLOCKED) 정지 종결(BLOCKED) 소비 1회 -> 줄 정확히 1개 · point=BLOCKED_TERMINATION · 거부 판정 무변", () => {
  const s = runScenario({ kind: "blocked", taskId: "HYK-419-S1-BLK-1" });
  try {
    assert.equal(s.result.ok, false);
    assert.equal(s.result.state, "BLOCKED");
    assert.equal(
      s.result.reason,
      "worker reported BLOCKED: synthetic block reason for shadow record test",
    );
    assert.equal(s.rawLines.length, 1, `줄 1개: ${JSON.stringify(s.rawLines)}`);
    assertRowShape(s.rows[0]);
    assert.equal(s.rows[0].point, "BLOCKED_TERMINATION");
    assert.equal(s.rows[0].label, "HYK-419-S1-BLK-1");
  } finally {
    s.cleanup();
  }
});

test("(1-REFUSED-STALE) STALE 거부 1회 -> 줄 정확히 1개 · point=REFUSED · 거부 판정(state · reason) 무변", () => {
  const s = runScenario({ kind: "stale", taskId: "HYK-419-S1-STALE-1" });
  try {
    assert.equal(s.result.ok, false);
    assert.equal(s.result.state, "STALE_DONE_PREDATES_DROP");
    assert.equal(
      s.result.reason,
      "stale result: DONE (2026-08-08 20:00:00 KST) predates task drop (2026-08-08 21:00 KST)",
    );
    assert.equal(s.rawLines.length, 1, `줄 1개: ${JSON.stringify(s.rawLines)}`);
    assertRowShape(s.rows[0]);
    assert.equal(s.rows[0].point, "REFUSED");
    assert.equal(s.rows[0].label, "HYK-419-S1-STALE-1");
    // 새 그림자 줄 «1개» 가 더해지는 것만 허용된다.
    const shadowLines = shadowLogLines(s.logs);
    assert.equal(shadowLines.length, 1);
    assert.match(shadowLines[0], / at=REFUSED gate=/);
  } finally {
    s.cleanup();
  }
});

test("(1-REFUSED-RUNNER) 러너 계약 거부 1회 -> 줄 정확히 1개 · point=REFUSED · 거부 판정 무변", () => {
  const s = runScenario({ kind: "rc", taskId: "HYK-419-S1-RC-1" });
  try {
    assert.equal(s.result.ok, false);
    assert.equal(s.result.state, "CONSUMPTION_REFUSED_RUNNER_CONTRACT");
    assert.match(
      s.result.reason,
      /runner-receipt-run4\.json reports runner_exit=1 \(non-zero\) -- refusing to consume/,
    );
    assert.equal(s.rawLines.length, 1, `줄 1개: ${JSON.stringify(s.rawLines)}`);
    assertRowShape(s.rows[0]);
    assert.equal(s.rows[0].point, "REFUSED");
    assert.equal(s.rows[0].label, "HYK-419-S1-RC-1");
  } finally {
    s.cleanup();
  }
});

test("(1-REFUSED-POLL) 같은 거부 라운드를 3회 소비 시도(반복 폴링)해도 줄은 1개 · 화면 그림자 줄은 시도마다 1줄(3줄) · 반환 판정 3회 모두 같다", () => {
  const harnessDir = tmpDir("hyk419s1-poll-harness-");
  const sideDir = tmpDir("hyk419s1-poll-side-");
  try {
    const taskId = "HYK-419-S1-POLL-1";
    const { ledger, lock } = makeIsolatedLedger(sideDir, taskId);
    writeStaleFixture(harnessDir, taskId);
    const attempts = [];
    for (let i = 0; i < 3; i += 1) {
      const cap = captureConsole(() =>
        withEnv(isolatedEnv(ledger, lock, sideDir), () =>
          checkRelayHandshake({
            role: "coder",
            harnessDir,
            now: NOW_STALE_MS,
          }),
        ),
      );
      assert.equal(cap.value.state, "STALE_DONE_PREDATES_DROP");
      attempts.push(cap);
    }
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(
      rawLines.length,
      1,
      "시도 3회 = 줄 1개(같은 판정의 되풀이는 파일을 채우지 않는다)",
    );
    assertRowShape(rows[0]);
    assert.equal(rows[0].point, "REFUSED");
    // 판정 무변: 화면 그림자 줄은 시도마다 1줄 · 반환값은 3회 모두 같다.
    for (const a of attempts) assert.equal(shadowLogLines(a.logs).length, 1);
    assert.equal(
      attempts.reduce((n, a) => n + shadowLogLines(a.logs).length, 0),
      3,
      "화면 그림자 줄 합계 3",
    );
    for (const a of attempts.slice(1)) {
      assert.deepEqual(a.value, attempts[0].value, "반환 판정 3회 모두 같다");
      // 첫 시도만 봉투 보관 줄(envelope-archive:)을 더 찍는다 -- 이 변경과
      // 무관한 기존 동작이라 «그림자 줄» 만 대조한다.
      // rdoor 조각만 떼고 대조한다(그 조각은 시도마다 다를 수 있다 -- 아래
      // (5-RDOOR-FIRST) 가 시도별 값을 따로 고정한다).
      assert.deepEqual(
        shadowLogLines(a.logs).map(stripRdoorPiece),
        shadowLogLines(attempts[0].logs).map(stripRdoorPiece),
        "그림자 화면 줄 3회 모두 같다(rdoor 조각 제외)",
      );
    }
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
    rmSync(sideDir, { recursive: true, force: true });
  }
});

test("(1-TIMEOUT) 그림자 자식 시간 초과 1회 -> 줄 정확히 1개 · state=TIMEOUT · reason=null(자유 문장 0)", () => {
  const harnessDir = tmpDir("hyk419s1-timeout-harness-");
  try {
    let calls = 0;
    const logs = [];
    runRetireAuthorShadowObservation({
      role: "coder",
      harnessDir,
      taskId: "HYK-419-S1-TMO-1",
      doneAt: "2026-08-01 07:10:05 KST",
      execFileFn: () => {
        calls += 1;
        const err = new Error("spawnSync node ETIMEDOUT");
        err.code = "ETIMEDOUT";
        throw err;
      },
      logFn: (l) => logs.push(l),
      timeoutMs: 50,
    });
    assert.ok(calls >= 1, "자식 호출이 있었다");
    assert.equal(logs.length, 1, "화면 줄은 기존대로 1줄");
    assert.match(logs[0], /^retire-author-shadow: TIMEOUT reason=/);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(rawLines.length, 1, `줄 1개: ${JSON.stringify(rawLines)}`);
    assertRowShape(rows[0]);
    assert.equal(rows[0].state, "TIMEOUT");
    assert.equal(rows[0].reason, null);
    assert.equal(rows[0].point, "DONE");
    assert.equal(rows[0].would_author, null);
    assert.equal(rows[0].wrote, null);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (2) 칸 값 -- 기계 값만 · 본문 글자 0
// ---------------------------------------------------------------------------

test("(2-FIELDS) 자식 줄의 기계 값만 칸으로 옮겨진다(JUDGED · would-author · wrote · 지점 꼬리)", () => {
  const harnessDir = tmpDir("hyk419s1-fields-harness-");
  try {
    runRetireAuthorShadowObservation({
      role: "coder",
      harnessDir,
      taskId: "HYK-419-S1-FLD-1",
      doneAt: "2026-08-01 07:10:05 KST",
      observationPoint: "BLOCKED_TERMINATION",
      execFileFn: () =>
        "retire-author-shadow: JUDGED reason=AUTHORIZED_DRAFT label=HYK-419-S1-FLD-1 (shadow -- 아무것도 차단하지 않음) would-author reason=STALE_DONE_PREDATES_DROP confirmed=true via=receiptReread wrote=retirement-records/coder-HYK-1.json at=BLOCKED_TERMINATION gate=OPEN successor=given\n",
      logFn: () => {},
    });
    const { rows } = readRecordRows(harnessDir);
    assert.equal(rows.length, 1);
    assertRowShape(rows[0]);
    assert.equal(rows[0].point, "BLOCKED_TERMINATION");
    assert.equal(rows[0].state, "JUDGED");
    assert.equal(rows[0].reason, "AUTHORIZED_DRAFT");
    assert.equal(rows[0].gate, "OPEN");
    assert.equal(rows[0].successor, "given");
    assert.deepEqual(rows[0].would_author, {
      reason: "STALE_DONE_PREDATES_DROP",
      confirmed: true,
      via: "receiptReread",
    });
    assert.equal(rows[0].wrote, "retirement-records/coder-HYK-1.json");
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("(2-NOTEXT) 자유 문장(자식 stderr · 알 수 없는 stdout · 작성 실패 사유 원문)은 기록 줄에 한 글자도 실리지 않는다", () => {
  const harnessDir = tmpDir("hyk419s1-notext-harness-");
  const SECRET = "ZZ-SECRET-RESULT-TEXT-ZZ";
  try {
    const scenarios = [
      // 자식 비정상 종료 -- stderr 에 본문 모양 글자가 있는 경우.
      () => {
        const err = new Error("boom");
        err.stderr = `Error: ${SECRET} leaked`;
        throw err;
      },
      // 줄 접두어가 없는 stdout.
      () => `${SECRET} not a shadow line`,
      // CLI 가 자유 문장 reason 으로 낸 OBSERVATION_ERROR.
      () =>
        `retire-author-shadow: OBSERVATION_ERROR reason=${SECRET} label=HYK-419-S1-TXT-1 (shadow -- 아무것도 차단하지 않음)`,
      // 작성 실패 사유 원문(write=FAILED(<자유 문장>)).
      () =>
        `retire-author-shadow: JUDGED reason=AUTHORIZED_DRAFT label=HYK-419-S1-TXT-1 (shadow -- 아무것도 차단하지 않음) would-author reason=none confirmed=false via=error write=FAILED(${SECRET}) at=DONE gate=OPEN successor=none(unknown-at-consume)`,
    ];
    for (const execFileFn of scenarios) {
      runRetireAuthorShadowObservation({
        role: "coder",
        harnessDir,
        taskId: "HYK-419-S1-TXT-1",
        doneAt: "2026-08-01 07:10:05 KST",
        execFileFn,
        logFn: () => {},
      });
    }
    const text = readFileSync(recordPath(harnessDir), "utf8");
    assert.ok(!text.includes(SECRET), "본문 글자 0");
    const { rows, rawLines } = readRecordRows(harnessDir);
    assert.equal(rawLines.length, scenarios.length, "판정마다 줄 1개");
    for (const row of rows) assertRowShape(row);
    assert.equal(rows[0].state, "OBSERVATION_ERROR");
    assert.equal(rows[0].reason, null);
    assert.equal(rows[1].state, "MALFORMED_OUTPUT");
    assert.equal(rows[1].reason, null);
    assert.equal(rows[2].state, "OBSERVATION_ERROR");
    assert.equal(rows[2].reason, null);
    assert.equal(rows[3].state, "JUDGED");
    assert.equal(rows[3].wrote, "FAILED");
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("(2-NODIR) harnessDir 이 없으면 아무것도 만들지 않고 던지지도 않는다", () => {
  const logs = [];
  const cwdBefore = process.cwd();
  runRetireAuthorShadowObservation({
    role: "coder",
    taskId: "HYK-419-S1-NODIR-1",
    execFileFn: () =>
      "retire-author-shadow: JUDGED reason=GATE_CLOSED label=HYK-419-S1-NODIR-1 (shadow -- 아무것도 차단하지 않음)",
    logFn: (l) => logs.push(l),
  });
  assert.equal(logs.length, 1);
  assert.equal(process.cwd(), cwdBefore);
  assert.ok(
    !existsSync(join(cwdBefore, RECORD_DIR)),
    "상대 경로로 새지 않는다",
  );
});

test("(2-NOENT) harnessDir 폴더 자체가 없으면 그 폴더를 새로 만들지 않는다(조용히 건너뜀)", () => {
  const parent = tmpDir("hyk419s1-noent-");
  try {
    const missing = join(parent, "not-created-harness-dir");
    const logs = [];
    runRetireAuthorShadowObservation({
      role: "coder",
      harnessDir: missing,
      taskId: "HYK-419-S1-NOENT-1",
      doneAt: "2026-08-01 07:10:05 KST",
      execFileFn: () =>
        "retire-author-shadow: JUDGED reason=GATE_CLOSED label=HYK-419-S1-NOENT-1 (shadow -- 아무것도 차단하지 않음)",
      logFn: (l) => logs.push(l),
    });
    assert.equal(logs.length, 1, "화면 줄은 기존대로 1줄");
    assert.ok(!existsSync(missing), "없던 봉투 폴더를 만들어 내지 않는다");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (3) 기록 실패 · 5MB 상한 = 줄 0 · 소비 결과 무변
// ---------------------------------------------------------------------------

test("(3-FAIL) 기록 폴더 자리에 «파일» 이 있어 기록이 실패해도 소비 반환값 · 화면 줄이 기록 성공 때와 같다(줄 0)", () => {
  const ok = runScenario({ kind: "done", taskId: "HYK-419-S1-FAIL-1" });
  const bad = runScenario({
    kind: "done",
    taskId: "HYK-419-S1-FAIL-1",
    prepare: (harnessDir) => {
      writeFileSync(
        join(harnessDir, RECORD_DIR),
        "i am a file, not a folder",
        "utf8",
      );
    },
  });
  try {
    assert.equal(ok.rawLines.length, 1, "대조군: 기록 성공 = 줄 1");
    assert.equal(bad.rawLines.length, 0, "기록 실패 = 줄 0");
    assert.equal(
      readFileSync(join(bad.harnessDir, RECORD_DIR), "utf8"),
      "i am a file, not a folder",
      "자리에 있던 파일은 건드리지 않는다",
    );
    assert.equal(bad.result.ok, true);
    assert.deepEqual(
      normalizeForCompare(bad.result, bad.harnessDir),
      normalizeForCompare(ok.result, ok.harnessDir),
      "반환값 무변",
    );
    assert.deepEqual(
      normalizeForCompare(bad.logs, bad.harnessDir),
      normalizeForCompare(ok.logs, ok.harnessDir),
      "화면 줄 무변",
    );
  } finally {
    ok.cleanup();
    bad.cleanup();
  }
});

test("(3-FAIL-REFUSED) 거부 길에서도 기록 실패가 거부 판정을 바꾸지 않는다(줄 0)", () => {
  const ok = runScenario({ kind: "stale", taskId: "HYK-419-S1-FAILR-1" });
  const bad = runScenario({
    kind: "stale",
    taskId: "HYK-419-S1-FAILR-1",
    prepare: (harnessDir) => {
      writeFileSync(join(harnessDir, RECORD_DIR), "file", "utf8");
    },
  });
  try {
    assert.equal(ok.rawLines.length, 1);
    assert.equal(bad.rawLines.length, 0);
    assert.deepEqual(
      normalizeForCompare(bad.result, bad.harnessDir),
      normalizeForCompare(ok.result, ok.harnessDir),
    );
    assert.deepEqual(
      normalizeForCompare(bad.logs, bad.harnessDir),
      normalizeForCompare(ok.logs, ok.harnessDir),
    );
  } finally {
    ok.cleanup();
    bad.cleanup();
  }
});

test("(3-CAP) 기존 파일이 5MB 이상이면 덧붙이지 않는다 · 5MB 미만이면 덧붙인다 · 소비 결과는 같다", () => {
  const seed = (harnessDir, bytes) => {
    mkdirSync(join(harnessDir, RECORD_DIR), { recursive: true });
    writeFileSync(recordPath(harnessDir), Buffer.alloc(bytes, 0x78));
  };
  const ok = runScenario({ kind: "done", taskId: "HYK-419-S1-CAP-1" });
  const atCap = runScenario({
    kind: "done",
    taskId: "HYK-419-S1-CAP-1",
    prepare: (harnessDir) => seed(harnessDir, CAP_BYTES),
  });
  try {
    assert.equal(
      statSync(recordPath(atCap.harnessDir)).size,
      CAP_BYTES,
      "정확히 5MB = 줄 0 (크기 무변)",
    );
    assert.equal(atCap.result.ok, true);
    assert.deepEqual(
      normalizeForCompare(atCap.result, atCap.harnessDir),
      normalizeForCompare(ok.result, ok.harnessDir),
      "반환값 무변",
    );
    assert.deepEqual(
      normalizeForCompare(atCap.logs, atCap.harnessDir),
      normalizeForCompare(ok.logs, ok.harnessDir),
      "화면 줄 무변",
    );
  } finally {
    ok.cleanup();
    atCap.cleanup();
  }
  // 경계 바로 아래: 덧붙는다(검사 방향을 뒤집으면 이 칸 또는 위 칸이 빨개진다).
  const harnessDir = tmpDir("hyk419s1-cap-below-");
  try {
    seed(harnessDir, CAP_BYTES - 1);
    runRetireAuthorShadowObservation({
      role: "coder",
      harnessDir,
      taskId: "HYK-419-S1-CAP-2",
      doneAt: "2026-08-01 07:10:05 KST",
      execFileFn: () =>
        "retire-author-shadow: JUDGED reason=GATE_CLOSED label=HYK-419-S1-CAP-2 (shadow -- 아무것도 차단하지 않음)",
      logFn: () => {},
    });
    assert.ok(
      statSync(recordPath(harnessDir)).size > CAP_BYTES - 1,
      "5MB 미만이면 덧붙는다",
    );
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("(3-THROW) 기록 쪽 오류가 그림자 함수 밖으로 새지 않고 화면 줄도 정확히 1줄이다(폴더 자리에 파일)", () => {
  const harnessDir = tmpDir("hyk419s1-throw-harness-");
  try {
    writeFileSync(join(harnessDir, RECORD_DIR), "file", "utf8");
    const logs = [];
    assert.doesNotThrow(() =>
      runRetireAuthorShadowObservation({
        role: "coder",
        harnessDir,
        taskId: "HYK-419-S1-THR-1",
        doneAt: "2026-08-01 07:10:05 KST",
        execFileFn: () =>
          "retire-author-shadow: JUDGED reason=GATE_CLOSED label=HYK-419-S1-THR-1 (shadow -- 아무것도 차단하지 않음)",
        logFn: (l) => logs.push(l),
      }),
    );
    assert.equal(
      logs.length,
      1,
      "기록 실패가 화면 줄을 늘리지도 줄이지도 않는다",
    );
    assert.ok(!logs[0].includes("OBSERVATION_ERROR"));
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (4) 3R -- 같은 판정의 되풀이는 파일을 채우지 않는다(판정 0620 §6-2)
//     직전 줄 하나와 `recorded_at` 을 뺀 모든 칸이 같으면 새 줄을 쓰지 않는다.
//     억제는 «파일 쓰기» 에만 -- 그림자 자식 기동 · 화면 줄은 시도마다 그대로.
// ---------------------------------------------------------------------------

const REPEAT_LABEL = "HYK-419-S1-REP-1";
const OLD_TIME = "2020-01-01T00:00:00.000Z";

function judgedLine(reason, label, tail = "") {
  return `retire-author-shadow: JUDGED reason=${reason} label=${label} (shadow -- 아무것도 차단하지 않음)${tail}`;
}

const FULL_TAIL =
  " would-author reason=STALE_DONE_PREDATES_DROP confirmed=true via=receiptReread wrote=retirement-records/coder-HYK-1.json at=DONE gate=OPEN successor=given";
const BASE_SPEC = {
  taskId: REPEAT_LABEL,
  role: "coder",
  observationPoint: undefined,
  line: judgedLine("AUTHORIZED_DRAFT", REPEAT_LABEL, FULL_TAIL),
};

// 그림자 관측 1회(자식 대신 합성 stdout) -- 자식 호출 횟수를 센다.
function observeOnce(harnessDir, spec, counter = { calls: 0, screen: [] }) {
  runRetireAuthorShadowObservation({
    role: spec.role,
    harnessDir,
    taskId: spec.taskId,
    doneAt: "2026-08-01 07:10:05 KST",
    observationPoint: spec.observationPoint,
    execFileFn: () => {
      counter.calls += 1;
      return `${spec.line}\n`;
    },
    logFn: (l) => counter.screen.push(l),
  });
  return counter;
}

function withSpec(overrides) {
  return { ...BASE_SPEC, ...overrides };
}

// 직전 줄의 시각만 아주 옛날로 바꿔 «시각만 다름» 을 만든다(바이트 단위 재작성).
function ageLastRecordTime(harnessDir) {
  const p = recordPath(harnessDir);
  const lines = readFileSync(p, "utf8").replace(/\n$/, "").split("\n");
  const last = JSON.parse(lines[lines.length - 1]);
  last.recorded_at = OLD_TIME;
  lines[lines.length - 1] = JSON.stringify(last);
  writeFileSync(p, `${lines.join("\n")}\n`, "utf8");
}

test("(4-SAME) 같은 판정 3회 = 줄 1개 · 그림자 자식 3번 기동 · 화면 줄 3줄(기동 횟수는 줄이지 않는다)", () => {
  const harnessDir = tmpDir("hyk419s1-r3-same-");
  try {
    const counter = { calls: 0, screen: [] };
    for (let i = 0; i < 3; i += 1) observeOnce(harnessDir, BASE_SPEC, counter);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(rawLines.length, 1, `줄 1개: ${JSON.stringify(rawLines)}`);
    assertRowShape(rows[0]);
    assert.equal(counter.calls, 3, "그림자 자식 기동 횟수 = 시도 수(값)");
    assert.equal(counter.screen.length, 3, "화면 줄 = 시도마다 1줄");
    assert.deepEqual(counter.screen[1], counter.screen[0]);
    assert.deepEqual(counter.screen[2], counter.screen[0]);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

// 판정 칸 하나만 다른 두 번째 시도 = 새 줄(칸마다 한 번씩 · 칸을 대조에서
// 빼는 변이가 어느 칸에서든 빨개진다).
const DIFF_CASES = [
  ["label", { taskId: "HYK-419-S1-REP-OTHER" }, "label"],
  ["role", { role: "reviewer" }, "role"],
  ["point", { observationPoint: "BLOCKED_TERMINATION" }, "point"],
  [
    "state",
    {
      line: `retire-author-shadow: ASSEMBLE_FAILED reason=AUTHORIZED_DRAFT label=${REPEAT_LABEL} (shadow -- 아무것도 차단하지 않음)${FULL_TAIL}`,
    },
    "state",
  ],
  [
    "reason",
    { line: judgedLine("GATE_CLOSED", REPEAT_LABEL, FULL_TAIL) },
    "reason",
  ],
  [
    "gate",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace("gate=OPEN", "gate=CLOSED"),
      ),
    },
    "gate",
  ],
  [
    "successor",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace(
          "successor=given",
          "successor=none(unknown-at-consume)",
        ),
      ),
    },
    "successor",
  ],
  [
    "would_author.reason",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace("reason=STALE_DONE_PREDATES_DROP", "reason=NONE"),
      ),
    },
    "would_author",
  ],
  [
    "would_author.confirmed",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace("confirmed=true", "confirmed=false"),
      ),
    },
    "would_author",
  ],
  [
    "would_author.via",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace("via=receiptReread", "via=error"),
      ),
    },
    "would_author",
  ],
  [
    "wrote",
    {
      line: judgedLine(
        "AUTHORIZED_DRAFT",
        REPEAT_LABEL,
        FULL_TAIL.replace("coder-HYK-1.json", "coder-HYK-2.json"),
      ),
    },
    "wrote",
  ],
];

test("(4-DIFF) 판정 칸 하나만 다른 두 번째 시도 = 새 줄(칸마다 · 바뀐 칸 말고는 같다)", () => {
  for (const [name, overrides, changedKey] of DIFF_CASES) {
    const harnessDir = tmpDir("hyk419s1-r3-diff-");
    try {
      observeOnce(harnessDir, BASE_SPEC);
      observeOnce(harnessDir, withSpec(overrides));
      const { rawLines, rows } = readRecordRows(harnessDir);
      assert.equal(rawLines.length, 2, `${name}: 칸 하나가 다르면 새 줄`);
      assertRowShape(rows[0]);
      assertRowShape(rows[1]);
      for (const key of EXPECTED_KEYS) {
        if (key === "recorded_at") continue;
        if (key === changedKey) {
          assert.notDeepEqual(rows[1][key], rows[0][key], `${name}: ${key}`);
        } else {
          assert.deepEqual(rows[1][key], rows[0][key], `${name}: ${key} 무변`);
        }
      }
    } finally {
      rmSync(harnessDir, { recursive: true, force: true });
    }
  }
});

test("(4-ABA) A · B · A = 줄 3개(직전 줄 하나만 대조 · 첫 줄과 같아도 쓴다)", () => {
  const harnessDir = tmpDir("hyk419s1-r3-aba-");
  try {
    const b = withSpec({ line: judgedLine("GATE_CLOSED", REPEAT_LABEL) });
    observeOnce(harnessDir, BASE_SPEC);
    observeOnce(harnessDir, b);
    observeOnce(harnessDir, BASE_SPEC);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(rawLines.length, 3, `줄 3개: ${JSON.stringify(rawLines)}`);
    assert.equal(rows[0].reason, "AUTHORIZED_DRAFT");
    assert.equal(rows[1].reason, "GATE_CLOSED");
    assert.equal(rows[2].reason, "AUTHORIZED_DRAFT");
    // 이어서 같은 A 가 또 오면 그때는 억제된다(직전 줄 = A).
    observeOnce(harnessDir, BASE_SPEC);
    assert.equal(readRecordRows(harnessDir).rawLines.length, 3);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("(4-NONJSON) 직전 줄이 JSON 이 아니거나 모양이 다르면 대조하지 않고 평소대로 덧붙인다(소비 결과 무변)", () => {
  const prevs = [
    ["평문", "this is not json\n"],
    ["잘린 JSON", '{"v":1,"recorded_at":"2020-01-01T00:00:00.000Z","lab\n'],
    ["이진 쓰레기", Buffer.from([0xff, 0xfe, 0x00, 0x41, 0x0a])],
    ["배열", "[1,2,3]\n"],
    ["null", "null\n"],
    ["빈 줄", "\n"],
    ["칸 일부만", '{"v":1,"recorded_at":"2020-01-01T00:00:00.000Z"}\n'],
    ["시각 칸 없음", `${JSON.stringify({ v: 1 })}\n`],
    ["줄바꿈으로 안 끝남", "x".repeat(100)],
  ];
  for (const [name, bytes] of prevs) {
    const harnessDir = tmpDir("hyk419s1-r3-nonjson-");
    try {
      mkdirSync(join(harnessDir, RECORD_DIR), { recursive: true });
      writeFileSync(recordPath(harnessDir), bytes);
      const before = readFileSync(recordPath(harnessDir));
      assert.doesNotThrow(() => observeOnce(harnessDir, BASE_SPEC), name);
      const after = readFileSync(recordPath(harnessDir));
      assert.ok(after.length > before.length, `${name}: 덧붙었다`);
      assert.deepEqual(
        after.subarray(0, before.length),
        before,
        `${name}: 앞 바이트 무변`,
      );
      const tailLine = after.subarray(before.length).toString("utf8");
      const row = JSON.parse(tailLine.replace(/\n$/, ""));
      assertRowShape(row);
      assert.equal(row.reason, "AUTHORIZED_DRAFT");
    } finally {
      rmSync(harnessDir, { recursive: true, force: true });
    }
  }
  // 소비 쪽(checkRelayHandshake)도 같다: 쓰레기 직전 줄이 있어도 반환값 · 화면 줄 무변.
  const ok = runScenario({ kind: "stale", taskId: "HYK-419-S1-NJ-1" });
  const bad = runScenario({
    kind: "stale",
    taskId: "HYK-419-S1-NJ-1",
    prepare: (harnessDir) => {
      mkdirSync(join(harnessDir, RECORD_DIR), { recursive: true });
      writeFileSync(recordPath(harnessDir), "garbage-not-json\n", "utf8");
    },
  });
  try {
    assert.equal(ok.rawLines.length, 1);
    assert.equal(bad.rawLines.length, 2, "쓰레기 줄 + 새 줄");
    assert.deepEqual(
      normalizeForCompare(bad.result, bad.harnessDir),
      normalizeForCompare(ok.result, ok.harnessDir),
      "반환값 무변",
    );
    assert.deepEqual(
      normalizeForCompare(bad.logs, bad.harnessDir),
      normalizeForCompare(ok.logs, ok.harnessDir),
      "화면 줄 무변",
    );
  } finally {
    ok.cleanup();
    bad.cleanup();
  }
});

test("(4-TIMEONLY) 직전 줄과 recorded_at 만 다르면 새 줄을 쓰지 않는다(파일 바이트 무변)", () => {
  const harnessDir = tmpDir("hyk419s1-r3-time-");
  try {
    observeOnce(harnessDir, BASE_SPEC);
    ageLastRecordTime(harnessDir);
    const before = readFileSync(recordPath(harnessDir));
    assert.ok(before.toString("utf8").includes(OLD_TIME), "사전 조건: 옛 시각");
    observeOnce(harnessDir, BASE_SPEC);
    const after = readFileSync(recordPath(harnessDir));
    assert.deepEqual(after, before, "줄 1개 · 바이트 무변(재작성도 0)");
    assert.equal(readRecordRows(harnessDir).rawLines.length, 1);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

function bigFillerLine(i) {
  return JSON.stringify({
    v: 1,
    recorded_at: OLD_TIME,
    label: `FILL-${i}`,
    role: "coder",
    point: "DONE",
    state: "JUDGED",
    reason: "GATE_CLOSED",
    gate: null,
    successor: null,
    would_author: null,
    wrote: null,
  });
}

// 4MB 남짓 채운 기록 파일 -- 첫 줄은 대조 대상이 아니다. 일부러 «새로 쓸 줄과
// 같은» 줄을 맨 앞에도 둔다(끝 줄 대신 첫 줄을 보는 구현이면 판정이 뒤집힌다).
function seedBigRecord(harnessDir, lastLine) {
  const parts = [lastLine];
  let bytes = lastLine.length + 1;
  for (let i = 0; bytes < 4 * 1024 * 1024; i += 1) {
    const f = bigFillerLine(i);
    parts.push(f);
    bytes += f.length + 1;
  }
  parts.push(lastLine);
  mkdirSync(join(harnessDir, RECORD_DIR), { recursive: true });
  writeFileSync(recordPath(harnessDir), `${parts.join("\n")}\n`, "utf8");
}

// BASE_SPEC 가 실제로 만드는 줄(시각만 옛날로).
function baseRecordLine() {
  const sample = tmpDir("hyk419s1-r3-big-sample-");
  try {
    observeOnce(sample, BASE_SPEC);
    const row = JSON.parse(
      readFileSync(recordPath(sample), "utf8").replace(/\n$/, ""),
    );
    row.recorded_at = OLD_TIME;
    return JSON.stringify(row);
  } finally {
    rmSync(sample, { recursive: true, force: true });
  }
}

test("(4-BIG-SAME) 5MB 미만의 큰 파일에서도 끝 줄 대조가 맞게 동작한다 -- 끝 줄이 같은 판정이면 쓰지 않는다", () => {
  const baseRowLine = baseRecordLine();
  const same = tmpDir("hyk419s1-r3-big-same-");
  try {
    seedBigRecord(same, baseRowLine);
    const before = statSync(recordPath(same)).size;
    assert.ok(
      before > 4 * 1024 * 1024 && before < CAP_BYTES,
      `사전: ${before}`,
    );
    observeOnce(same, BASE_SPEC);
    assert.equal(statSync(recordPath(same)).size, before, "같은 끝 줄 = 무변");
  } finally {
    rmSync(same, { recursive: true, force: true });
  }
});

test("(4-BIG-DIFF) 큰 파일의 끝 줄이 다른 판정이면 덧붙인다", () => {
  const baseRowLine = baseRecordLine();
  const diff = tmpDir("hyk419s1-r3-big-diff-");
  try {
    seedBigRecord(diff, baseRowLine);
    const before = statSync(recordPath(diff)).size;
    observeOnce(
      diff,
      withSpec({ line: judgedLine("GATE_CLOSED", REPEAT_LABEL) }),
    );
    const after = statSync(recordPath(diff)).size;
    assert.ok(after > before, "다른 판정 = 덧붙는다");
    const text = readFileSync(recordPath(diff), "utf8");
    const last = JSON.parse(text.replace(/\n$/, "").split("\n").pop());
    assert.equal(last.reason, "GATE_CLOSED");
  } finally {
    rmSync(diff, { recursive: true, force: true });
  }
});

test("(4-BIG-LONG) 끝 줄이 읽기 크기(64KiB)보다 길어 잘리면 대조하지 않고 덧붙인다(기록이 사라지는 쪽으로 기울지 않는다)", () => {
  // 값은 같은 판정 + 뒤쪽 공백 채움 -- 끝 줄 전체를 읽을 수 있었다면 억제됐을 줄.
  const baseRowLine = baseRecordLine();
  const longDir = tmpDir("hyk419s1-r3-big-long-");
  try {
    mkdirSync(join(longDir, RECORD_DIR), { recursive: true });
    writeFileSync(
      recordPath(longDir),
      `${baseRowLine}${" ".repeat(100 * 1024)}\n`,
      "utf8",
    );
    const before = statSync(recordPath(longDir)).size;
    observeOnce(longDir, BASE_SPEC);
    assert.ok(
      statSync(recordPath(longDir)).size > before,
      "잘린 줄 = 덧붙는다",
    );
  } finally {
    rmSync(longDir, { recursive: true, force: true });
  }
});

test("(4-POINTS) 지점별 예외 0 -- DONE 길 · 정지 종결(BLOCKED_TERMINATION) 길 모두 같은 한 규칙(반복 = 줄 1개 · 자식 기동은 시도 수)", () => {
  for (const point of [undefined, "BLOCKED_TERMINATION", "REFUSED"]) {
    const harnessDir = tmpDir("hyk419s1-r3-points-");
    try {
      const counter = { calls: 0, screen: [] };
      for (let i = 0; i < 3; i += 1) {
        observeOnce(harnessDir, withSpec({ observationPoint: point }), counter);
      }
      const { rawLines, rows } = readRecordRows(harnessDir);
      assert.equal(rawLines.length, 1, `${point ?? "DONE"}: 줄 1개`);
      assert.equal(rows[0].point, point ?? "DONE");
      assert.equal(counter.calls, 3, `${point ?? "DONE"}: 자식 기동 3`);
      assert.equal(counter.screen.length, 3);
    } finally {
      rmSync(harnessDir, { recursive: true, force: true });
    }
  }
});

test("(4-ERRLINE) 자식 오류 줄(OBSERVATION_ERROR · TIMEOUT)의 되풀이도 같은 규칙 -- 같으면 1줄 · 오류 종류가 바뀌면 새 줄", () => {
  const harnessDir = tmpDir("hyk419s1-r3-errline-");
  try {
    const timeoutObserve = () =>
      runRetireAuthorShadowObservation({
        role: "coder",
        harnessDir,
        taskId: REPEAT_LABEL,
        doneAt: "2026-08-01 07:10:05 KST",
        execFileFn: () => {
          const err = new Error("spawnSync node ETIMEDOUT");
          err.code = "ETIMEDOUT";
          throw err;
        },
        logFn: () => {},
        timeoutMs: 50,
      });
    timeoutObserve();
    timeoutObserve();
    assert.equal(readRecordRows(harnessDir).rawLines.length, 1, "TIMEOUT 반복");
    observeOnce(harnessDir, BASE_SPEC);
    const { rows } = readRecordRows(harnessDir);
    assert.equal(rows.length, 2, "TIMEOUT -> JUDGED = 새 줄");
    assert.equal(rows[0].state, "TIMEOUT");
    assert.equal(rows[1].state, "JUDGED");
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (5) HYK-419-refused-door-shadow-2 -- S1(기록) + S2(R형 문 꼬리 ` rdoor=`) 합본
//     (검토 1R 합본 8013cb3 반려 P1 둘). 줄 모양은 «실제 CLI 줄» 이다: 실제 거부
//     길(checkRelayHandshake -> 실제 그림자 자식 CLI)에서 얻은 화면 줄을 그대로
//     쓰고, 칸 하나만 바꾼 변형은 그 줄의 문자열 치환으로 만든다.
//       P1-1  첫 REFUSED 시도의 R형 문 꼬리는 봉투 보관 «전» 값이라 둘째부터와
//             다르다 -> 화면 줄 대조에서 그 조각만 뗀다(위 1-REFUSED-POLL) +
//             시도별 값을 여기서 고정한다.
//       P1-2  rdoor 꼬리가 지점 꼬리 «앞» 이라 기록 파서가 gate · successor 를
//             읽는다 -> gate 만 바뀐 거부 시도도 새 줄로 남는다.
// ---------------------------------------------------------------------------

// 실제 거부 길로 같은 STALE 라운드를 n 번 소비 시도한다(합성 봉투 폴더 ·
// 격리 원장). 시도마다 화면 그림자 줄과 반환 판정을 돌려준다.
function runRealRefusedAttempts(n, taskId) {
  const harnessDir = tmpDir("hyk419fix1-real-harness-");
  const sideDir = tmpDir("hyk419fix1-real-side-");
  try {
    const { ledger, lock } = makeIsolatedLedger(sideDir, taskId);
    writeStaleFixture(harnessDir, taskId);
    const attempts = [];
    for (let i = 0; i < n; i += 1) {
      const cap = captureConsole(() =>
        withEnv(isolatedEnv(ledger, lock, sideDir), () =>
          checkRelayHandshake({
            role: "coder",
            harnessDir,
            now: NOW_STALE_MS,
          }),
        ),
      );
      assert.equal(cap.value.state, "STALE_DONE_PREDATES_DROP");
      const lines = shadowLogLines(cap.logs);
      assert.equal(lines.length, 1, `시도 ${i}: 그림자 화면 줄 1줄`);
      attempts.push({ screen: lines[0], value: cap.value });
    }
    return { harnessDir, sideDir, attempts, ...readRecordRows(harnessDir) };
  } catch (err) {
    rmSync(harnessDir, { recursive: true, force: true });
    rmSync(sideDir, { recursive: true, force: true });
    throw err;
  }
}

function cleanupReal(real) {
  rmSync(real.harnessDir, { recursive: true, force: true });
  rmSync(real.sideDir, { recursive: true, force: true });
}

// 화면 줄에서 gate · successor 를 «지점 꼬리 정규식과 같은 모양» 으로 읽는다.
function pointTailOf(line) {
  const m =
    / at=([A-Z][A-Z_]{0,39}) gate=([A-Za-z][A-Za-z0-9_.-]{0,63}|n\/a) successor=(given|none\(unknown-at-consume\))$/.exec(
      line,
    );
  return m ? { at: m[1], gate: m[2], successor: m[3] } : null;
}

// 실제 CLI 줄 한 개를 «그대로» 자식 stdout 으로 돌려주는 관측 1회 -- 기록 함수는
// 실제 것이다(줄 모양만 주입).
function observeLine(harnessDir, line, taskId) {
  runRetireAuthorShadowObservation({
    role: "coder",
    harnessDir,
    taskId,
    doneAt: "2026-08-08 21:30:00 KST",
    observationPoint: "REFUSED",
    execFileFn: () => `${line}\n`,
    logFn: () => {},
  });
}

test("(5-RDOOR-FIRST) 실제 거부 길 3회 시도: R형 문 꼬리는 첫 시도 NOT_REFUSED_TYPE(봉투 보관 전) · 둘째부터 OPEN_R · 기록은 1줄이고 gate · successor 가 null 이 아니다", () => {
  const taskId = "HYK-419-FIX1-FIRST-1";
  const real = runRealRefusedAttempts(3, taskId);
  try {
    assert.deepEqual(
      real.attempts.map((a) => rdoorOf(a.screen)),
      ["NOT_REFUSED_TYPE", "OPEN_R", "OPEN_R"],
      "시도별 R형 문 꼬리 -- 첫 시도 = 봉투 보관 전 값(정직 한계 · S3 첫 질문)",
    );
    // rdoor 조각만 떼면 3줄이 같다(판정 무변 · 지점 꼬리가 줄 끝).
    const stripped = real.attempts.map((a) => stripRdoorPiece(a.screen));
    assert.equal(stripped[1], stripped[0]);
    assert.equal(stripped[2], stripped[0]);
    for (const a of real.attempts) {
      const tail = pointTailOf(a.screen);
      assert.notEqual(tail, null, `줄 끝이 지점 꼬리: ${a.screen}`);
      assert.equal(tail.at, "REFUSED");
      assert.ok(
        a.screen.indexOf(" rdoor=") < a.screen.indexOf(" at=REFUSED"),
        "rdoor 꼬리가 지점 꼬리 앞",
      );
    }
    // 기록: 3회 시도 = 1줄(rdoor 가 달라도 되풀이로 본다) · gate · successor = 화면 줄 값.
    assert.equal(real.rawLines.length, 1, JSON.stringify(real.rawLines));
    assertRowShape(real.rows[0]);
    const tail0 = pointTailOf(real.attempts[0].screen);
    assert.notEqual(real.rows[0].gate, null);
    assert.notEqual(real.rows[0].successor, null);
    assert.equal(real.rows[0].gate, tail0.gate);
    assert.equal(real.rows[0].successor, tail0.successor);
    assert.equal(
      real.rawLines[0].includes("rdoor"),
      false,
      "rdoor 는 기록에 안 실린다",
    );
  } finally {
    cleanupReal(real);
  }
});

test("(5-GATEONLY) 실제 CLI 줄 모양으로 gate 만 다른 두 거부 시도 = 기록 2줄(gate · successor 가 null 이 아니고 바뀐 칸은 gate 뿐)", () => {
  const taskId = "HYK-419-FIX1-GATE-1";
  const real = runRealRefusedAttempts(1, taskId);
  const harnessDir = tmpDir("hyk419fix1-gate-");
  try {
    const lineA = real.attempts[0].screen;
    const lineB = lineA.replace(
      / gate=\S+ successor=/,
      " gate=GATE_SYNTH_B successor=",
    );
    assert.notEqual(lineB, lineA, "합성 전제: gate 가 바뀐 줄");
    observeLine(harnessDir, lineA, taskId);
    observeLine(harnessDir, lineB, taskId);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(
      rawLines.length,
      2,
      `gate 만 다른 두 시도 = 2줄: ${JSON.stringify(rawLines)}`,
    );
    for (const row of rows) {
      assertRowShape(row);
      assert.notEqual(row.gate, null);
      assert.notEqual(row.successor, null);
    }
    assert.equal(rows[0].gate, pointTailOf(lineA).gate);
    assert.equal(rows[1].gate, "GATE_SYNTH_B");
    for (const key of EXPECTED_KEYS) {
      if (key === "recorded_at" || key === "gate") continue;
      assert.deepEqual(rows[1][key], rows[0][key], `${key} 무변`);
    }
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
    cleanupReal(real);
  }
});

test("(5-ABA) 실제 CLI 줄 모양으로 A · B · A = 기록 3줄 · 이어서 같은 A 가 또 오면 억제(gate · successor 가 null 이 아니다)", () => {
  const taskId = "HYK-419-FIX1-ABA-1";
  const real = runRealRefusedAttempts(1, taskId);
  const harnessDir = tmpDir("hyk419fix1-aba-");
  try {
    const lineA = real.attempts[0].screen;
    const lineB = lineA.replace(
      / gate=\S+ successor=/,
      " gate=GATE_SYNTH_B successor=",
    );
    assert.notEqual(lineB, lineA);
    observeLine(harnessDir, lineA, taskId);
    observeLine(harnessDir, lineB, taskId);
    observeLine(harnessDir, lineA, taskId);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(
      rawLines.length,
      3,
      `A · B · A = 3줄: ${JSON.stringify(rawLines)}`,
    );
    assert.equal(rows[0].gate, rows[2].gate);
    assert.notEqual(rows[0].gate, rows[1].gate);
    for (const row of rows) {
      assert.notEqual(row.gate, null);
      assert.notEqual(row.successor, null);
    }
    observeLine(harnessDir, lineA, taskId);
    assert.equal(
      readRecordRows(harnessDir).rawLines.length,
      3,
      "같은 A 의 되풀이는 억제",
    );
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
    cleanupReal(real);
  }
});

test("(5-RDOOR-ONLY) 실제 CLI 줄 모양으로 rdoor 값만 다른 두 거부 시도 = 기록 1줄(rdoor 는 기록 칸이 아니다 -- 정직 한계)", () => {
  const taskId = "HYK-419-FIX1-RDOOR-1";
  const real = runRealRefusedAttempts(1, taskId);
  const harnessDir = tmpDir("hyk419fix1-rdoor-");
  try {
    const lineA = real.attempts[0].screen;
    assert.equal(rdoorOf(lineA), "NOT_REFUSED_TYPE", "전제: 첫 시도 줄");
    const lineOpenR = lineA.replace(" rdoor=NOT_REFUSED_TYPE", " rdoor=OPEN_R");
    assert.notEqual(lineOpenR, lineA);
    observeLine(harnessDir, lineA, taskId);
    observeLine(harnessDir, lineOpenR, taskId);
    const { rawLines, rows } = readRecordRows(harnessDir);
    assert.equal(rawLines.length, 1, JSON.stringify(rawLines));
    assertRowShape(rows[0]);
    assert.notEqual(rows[0].gate, null);
    assert.notEqual(rows[0].successor, null);
    assert.equal(rawLines[0].includes("rdoor"), false);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
    cleanupReal(real);
  }
});

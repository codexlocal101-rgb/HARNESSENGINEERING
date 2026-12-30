// HYK-342/HYK-249 §3/§4 -- 「이름표는 VALID인데(정지 라운드는 task_id를
// 정상적으로 쓴다) doneAt이 없어 정상 소비 경로로는 절대 통과할 수 없는
// 라운드」를 중단 기록 축으로 소비 완료 인정하는 결선(evaluateConsumptionDecision
// 의 maybeResolveAbortRecordForValidLabel 호출)과, 「직전 결과 파일이 없으면
// 무조건 부트스트랩으로 접던」옆문(R4)의 수리를 배달 게이트 진입점
// (dispatch-gate-decision.mjs)에서 증명한다.
//
// dispatch-gate-abort-wire.test.mjs와 같은 구조(§A GREEN/§B 위조 3형태/RED
// 변이)를 따르되, 그 파일이 이미 고정한 MISSING-label 축은 건드리지 않는다
// -- 여기는 VALID-label 축(§3 신설)과 R4(§4 요구6)만 다룬다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { writeLedger } from "./reject-streak.mjs";
import { checkRelayHandshake } from "./relay-handshake.mjs";
import { DISPATCH_GATE_DECISION_SIBLINGS } from "./dispatch-gate-decision-deps.mjs";
import { writeAbortRecord } from "./abort-record-writer.mjs";
import { stampDispatchIdOnLatestArchivedTaskFile } from "./envelope-archive.mjs";
import { runAdmissionCli } from "../supervisor/admission-cli.mjs";
import {
  createEmptyLedger,
  admitReservation,
  completeReservation,
} from "../supervisor/admission-ledger-core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "dispatch-gate-decision.mjs");
const CORE_PATH = join(HERE, "dispatch-gate-decision-core.mjs");
const REJECT_STREAK_PATH = join(HERE, "reject-streak.mjs");
const REJECT_STREAK_CHAIN_PATH = join(HERE, "reject-streak-chain.mjs");
const CONSUMPTION_RECEIPT_CORE_PATH = join(
  HERE,
  "consumption-receipt-core.mjs",
);
const DROPPED_AT_STAMP_CORE_PATH = join(HERE, "dropped-at-stamp-core.mjs");
const ABORT_RECORD_CORE_PATH = join(HERE, "abort-record-core.mjs");
const RETIREMENT_RECORD_CORE_PATH = join(HERE, "retirement-record-core.mjs");
// HYK-457 §3-A: dispatch-gate-decision.mjs now also statically
// imports this (confirmRetirementBlockReason dedup) -- same
// MODULE_NOT_FOUND reasoning as the other *_PATH additions above.
const RETIREMENT_BLOCK_REASON_SHARED_PATH = join(
  HERE,
  "retirement-block-reason-shared.mjs",
);
const ENVELOPE_ARCHIVE_PATH = join(HERE, "envelope-archive.mjs");

const ONE_B_BLOCK =
  "1b_exec_line: node scripts/check/dispatch-gate-decision.mjs <task-path>\n1b_shown: ALLOW 또는 REJECT 한 줄과 사유\n1b_reach_path: CLI 종료코드가 관제실 화면에 즉시 뜬다\n";

function withFixtureDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-gate-blocked-term-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runCli(scriptPath, args) {
  const result = spawnSync("node", [scriptPath, ...args], { encoding: "utf8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function computeFingerprint(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function writeDispatchReceiptLine(
  path,
  { role, harnessTaskLabel, dispatchId },
) {
  const record = {
    recorded_at: new Date().toISOString(),
    runtime_task_id: `task_${Math.random().toString(16).slice(2, 14)}`,
    dispatch_id: dispatchId,
    role,
    harness_task_label: harnessTaskLabel,
  };
  writeFileSync(path, JSON.stringify(record) + "\n", "utf8");
}

function writeNextTaskFile(dir, role, nextTaskId, nextDroppedAt) {
  const taskPath = join(dir, `${role}-task.md`);
  writeFileSync(
    taskPath,
    `task_id: ${nextTaskId}\ndropped_at: ${nextDroppedAt}\n${ONE_B_BLOCK}`,
    "utf8",
  );
  return taskPath;
}

// admission-ledger-core.mjs의 실물 함수(admitReservation ->
// completeReservation with reason)를 그대로 돌려 BLOCKED_TERMINATION_RELEASED
// 표식을 진짜로 만든다(합성 JSON을 손으로 짜지 않는다 -- dispatch-gate-
// abort-wire.test.mjs의 buildRealRecoveredLedger와 동일 원칙, 다만 이 축은
// sweep 타임아웃이 아니라 relay-handshake.mjs의 즉시 명시적 release다).
function buildRealBlockedTerminationLedger(harnessTaskLabel, role) {
  let ledger = createEmptyLedger("2026-08-24T00:00:00.000Z");
  const admit = admitReservation(ledger, {
    reservationId: harnessTaskLabel,
    cap: 1,
    now: "2026-08-24T00:00:00.000Z",
    role,
    seatKey: "seat-blocked",
  });
  assert.equal(admit.decision, "ADMITTED");
  ledger = admit.ledger;
  const completed = completeReservation(ledger, {
    reservationId: harnessTaskLabel,
    now: "2026-08-24T00:00:05.000Z",
    reason: "BLOCKED_TERMINATION_RELEASED",
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.changed, true);
  return completed.ledger;
}

// VALID-label BLOCKED-termination 라운드 픽스처: task_id 줄은 정상(VALID),
// >>> DONE 줄은 없다(정상 소비 경로로는 doneAt 결손으로 영원히 REJECT).
function buildValidLabelBlockedFixture(dir) {
  const role = "coder";
  const harnessTaskLabel = "HYK-9300-blocked-term-round";
  const dispatchId = "ctx_test_blocked_term_1";
  const resultContent = `task_id: ${harnessTaskLabel}\n\n>>> BLOCKED: 합성 시험 -- 전제 미성립으로 중단\n`;
  writeFileSync(join(dir, `${role}.md`), resultContent, "utf8");

  const dispatchReceiptPath = join(dir, "dispatch-receipts.jsonl");
  writeDispatchReceiptLine(dispatchReceiptPath, {
    role: "CODER",
    harnessTaskLabel,
    dispatchId,
  });

  const taskPath = writeNextTaskFile(
    dir,
    role,
    "HYK-9300-blocked-term-round-next",
    "2026-08-24 10:00:00 KST",
  );

  const ledgerPath = join(dir, "admission-ledger.json");
  writeFileSync(
    ledgerPath,
    JSON.stringify(
      buildRealBlockedTerminationLedger(harnessTaskLabel, "CODER"),
    ) + "\n",
    "utf8",
  );

  const streakLedgerPath = join(dir, "reject-streak.json");
  writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

  return {
    role,
    dir,
    taskPath,
    dispatchReceiptPath,
    ledgerPath,
    streakLedgerPath,
    harnessTaskLabel,
    dispatchId,
    resultContent,
  };
}

function runGate(fixture, extraArgs = []) {
  return runCli(SCRIPT_PATH, [
    fixture.taskPath,
    "--ledger",
    fixture.streakLedgerPath,
    "--dispatch-receipt-path",
    fixture.dispatchReceiptPath,
    "--admission-ledger-path",
    fixture.ledgerPath,
    ...extraArgs,
  ]);
}

// ---------------------------------------------------------------------------
// §A -- GREEN: VALID 라벨 + 검증 가능한 중단 기록(지문·dispatchId·회수표식
// 셋 다 실물) -> 다음 배달 ALLOW. doneAt은 여전히 비어 있다(완화하지
// 않는다, §4 요구1).
// ---------------------------------------------------------------------------

test("§A GREEN: VALID 라벨 BLOCKED-termination 라운드 + 검증 가능한 중단 기록 -> 다음 배달 ALLOW, doneAt은 여전히 없다", () => {
  withFixtureDir((dir) => {
    const fixture = buildValidLabelBlockedFixture(dir);
    const write = writeAbortRecord({
      role: "CODER",
      harnessDir: fixture.dir,
      harnessTaskLabel: fixture.harnessTaskLabel,
      dispatchId: fixture.dispatchId,
      droppedAt: "2026-08-24 09:00:00 KST",
      leftoverFingerprint: computeFingerprint(fixture.resultContent),
      leftoverPath: "coder.md",
      recordedAt: "2026-08-24 10:00:05 KST",
      evidence: {
        source: "relay-handshake-blocked-termination",
        state: "BLOCKED",
      },
    });
    assert.equal(write.ok, true);

    const r = runGate(fixture);
    assert.equal(r.status, 0, `stderr=${r.stderr}\nstdout=${r.stdout}`);
    assert.match(r.stdout + r.stderr, /ALLOW/);

    // ★시험이 결과 파일을 되읽어 doneAt이 없음을 직접 단언한다(§4 요구1).
    const liveResult = readFileSync(join(fixture.dir, "coder.md"), "utf8");
    assert.equal(/^>>>\s*DONE:/im.test(liveResult), false);
  });
});

// ---------------------------------------------------------------------------
// HYK-529: 정지 라운드를 두 번 소비해도 다음 배달은 통과한다.
// ---------------------------------------------------------------------------

test("HYK-529: a blocked round consumed twice -> one abort record and the next delivery is still ALLOWed", () => {
  withFixtureDir((dir) => {
    const fixture = buildValidLabelBlockedFixture(dir);
    const nextTask = readFileSync(fixture.taskPath, "utf8");
    writeFileSync(
      fixture.taskPath,
      `task_id: ${fixture.harnessTaskLabel}\ndropped_at: 2026-08-24 09:00:00 KST\n${ONE_B_BLOCK}`,
      "utf8",
    );
    // 원장은 «소비 전» 모양(자리 ACTIVE)에서 시작한다 -- 회수 표식은 소비가 남긴다.
    const admit = admitReservation(
      createEmptyLedger("2026-08-24T00:00:00.000Z"),
      {
        reservationId: fixture.harnessTaskLabel,
        cap: 1,
        now: "2026-08-24T00:00:00.000Z",
        role: "CODER",
        seatKey: "seat-blocked",
      },
    );
    writeFileSync(fixture.ledgerPath, JSON.stringify(admit.ledger), "utf8");
    writeFileSync(
      fixture.dispatchReceiptPath,
      `${JSON.stringify({ role: "CODER", harness_task_label: fixture.harnessTaskLabel, dispatch_id: fixture.dispatchId, assignee_pane_key: "seat-blocked" })}\n`,
      "utf8",
    );
    const saved = {
      ADMISSION_LEDGER_PATH: process.env.ADMISSION_LEDGER_PATH,
      DISPATCH_RECEIPT_PATH: process.env.DISPATCH_RECEIPT_PATH,
    };
    process.env.ADMISSION_LEDGER_PATH = fixture.ledgerPath;
    process.env.DISPATCH_RECEIPT_PATH = fixture.dispatchReceiptPath;
    try {
      for (let i = 0; i < 2; i += 1) {
        const consumed = checkRelayHandshake({
          role: "coder",
          harnessDir: dir,
          now: Date.parse("2026-08-24T09:10:00+09:00") + i * 60_000,
        });
        assert.equal(consumed.state, "BLOCKED", consumed.reason);
      }
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.deepEqual(readdirSync(join(dir, "aborts")), ["CODER-abort-r1.json"]);

    writeFileSync(fixture.taskPath, nextTask, "utf8");
    const r = runGate(fixture);
    assert.equal(r.status, 0, `stderr=${r.stderr}\nstdout=${r.stdout}`);
    assert.match(r.stdout, /ALLOW/);
  });
});

// ---------------------------------------------------------------------------
// HYK-532: 정지 라운드 뒤의 재배달. 게이트 -> 자리 -> 장부 한 줄 -> 사본 각인
// -> 결과(머리 번호 포함) -> 소비의 순서 그대로 잇는다.
// ---------------------------------------------------------------------------

const AGAIN = "HYK-9532-blocked-again";
const AGAIN_OTHER = "HYK-9532-blocked-other";
const AGAIN_PANES = [1, 2].map((n) => {
  const half = `0000000${n}-0000-4000-8000-000000000000`;
  return `${half}:${half}`;
});

function withBlockedWorld(fn) {
  withFixtureDir((dir) => {
    const world = {
      dir,
      deliveries: 0,
      receipts: join(dir, "dispatch-receipts.jsonl"),
      admission: join(dir, "l.json"),
      lock: join(dir, "l.lock"),
      rejectLedger: join(dir, "reject-streak.json"),
    };
    world.env = {
      ADMISSION_LEDGER_PATH: world.admission,
      ADMISSION_LOCK_PATH: world.lock,
      DISPATCH_RECEIPT_PATH: world.receipts,
      RETIRE_AUTHOR_WRITE_FLAG_PATH: join(dir, "retire-author-write.flag"),
    };
    writeFileSync(world.env.RETIRE_AUTHOR_WRITE_FLAG_PATH, "on\n", "utf8");
    writeFileSync(world.receipts, "", "utf8");
    writeFileSync(
      join(dir, "dispatch-receipt-path.txt"),
      world.receipts,
      "utf8",
    );
    writeLedger(world.rejectLedger, { schema_version: 1, issues: {} });
    admissionCli(world, ["init-cutover", "--live-seats", "[]"]);
    fn(world);
  });
}

function admissionCli(world, [sub, ...args]) {
  const code = runAdmissionCli([
    sub,
    "--ledger",
    world.admission,
    "--lock",
    world.lock,
    ...args,
  ]);
  assert.equal(code, 0, `admission ${sub} exit ${code}`);
}

function gateBlocked(world, label, droppedAt) {
  const taskPath = join(world.dir, "coder-task.md");
  writeFileSync(
    taskPath,
    `task_id: ${label}\ndropped_at: ${droppedAt}\n${ONE_B_BLOCK}`,
    "utf8",
  );
  const r = spawnSync(
    "node",
    [
      SCRIPT_PATH,
      taskPath,
      "--ledger",
      world.rejectLedger,
      "--dispatch-receipt-path",
      world.receipts,
      "--admission-ledger-path",
      world.admission,
    ],
    { encoding: "utf8", env: { ...process.env, ...world.env } },
  );
  return { status: r.status, stderr: r.stderr };
}

function admitSeat(world, label, seat) {
  admissionCli(world, [
    "admit",
    "--reservation-id",
    label,
    "--cap",
    "9",
    "--role",
    "CODER",
    "--seat-key",
    seat,
  ]);
}

function deliverBlocked(world, { goLabel = AGAIN } = {}) {
  const gate = gateBlocked(world, AGAIN, "2026-08-24 09:00:00 KST");
  assert.equal(gate.status, 0, gate.stderr);
  world.deliveries += 1;
  const n = world.deliveries;
  admitSeat(world, goLabel, AGAIN_PANES[n - 1]);
  const row = {
    recorded_at: `2026-08-24T00:0${n}:00.000Z`,
    runtime_task_id: `task_00000000000${n}`,
    dispatch_id: `ctx_blocked_${n}`,
    assignee_pane_key: AGAIN_PANES[n - 1],
    role: "CODER",
    harness_task_label: goLabel,
  };
  writeFileSync(
    world.receipts,
    readFileSync(world.receipts, "utf8") + JSON.stringify(row) + "\n",
    "utf8",
  );
  const stamped = stampDispatchIdOnLatestArchivedTaskFile({
    role: "CODER",
    harnessDir: world.dir,
    dispatchId: row.dispatch_id,
  });
  assert.equal(stamped.ok, true, stamped.reason);
  return row;
}

function writeBlockedResult(world, row) {
  writeFileSync(
    join(world.dir, "coder.md"),
    `dispatch_verified: yes\ntask_id_from_dispatch: ${row.runtime_task_id}\npane_match: ${row.assignee_pane_key} == ${row.assignee_pane_key} ? 일치\nrole: CODER\ntask_id: ${AGAIN}\n\n>>> BLOCKED: 합성 시험 -- 전제 미성립\n`,
    "utf8",
  );
}

function consumeBlocked(world, times) {
  const saved = {};
  for (const [key, value] of Object.entries(world.env)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    for (let i = 0; i < times; i += 1) {
      const consumed = checkRelayHandshake({
        role: "coder",
        harnessDir: world.dir,
        now: Date.parse("2026-08-24T09:40:00+09:00") + i * 60_000,
      });
      assert.equal(consumed.state, "BLOCKED", consumed.reason);
    }
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function nextBlocked(world) {
  return gateBlocked(world, "HYK-9532-blocked-next", "2026-08-24 10:00:00 KST");
}

function sweepSeats(world, live) {
  for (let i = 0; i < 2; i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    admissionCli(world, [
      "sweep",
      "--live-seats",
      JSON.stringify(live),
      "--stale-after-ms",
      "0",
      "--recovery-grace-ms",
      "0",
    ]);
  }
}

function abortNames(world) {
  return readdirSync(join(world.dir, "aborts"));
}

const STALE_RE = /REJECT_STALE_DISPATCH_RESULT/;

test("HYK-532/531: a blocked round with a G1 header consumed two or three times -> one abort record, next delivery ALLOWed", () => {
  for (const times of [2, 3]) {
    withBlockedWorld((world) => {
      writeBlockedResult(world, deliverBlocked(world));
      consumeBlocked(world, times);
      assert.deepEqual(abortNames(world), ["CODER-abort-r1.json"]);
      const next = nextBlocked(world);
      assert.equal(next.status, 0, next.stderr);
    });
  }
});

test("HYK-532: blocked, delivered again, second worker unfinished -> consuming the old stop again never opens the next delivery (right or wrong label)", () => {
  for (const goLabel of [AGAIN, AGAIN_OTHER]) {
    for (const times of [0, 1, 2]) {
      const cell = `${goLabel} x${times}`;
      withBlockedWorld((world) => {
        writeBlockedResult(world, deliverBlocked(world));
        consumeBlocked(world, 1);
        deliverBlocked(world, { goLabel });
        consumeBlocked(world, times);
        const next = nextBlocked(world);
        assert.notEqual(next.status, 0, cell);
        assert.match(next.stderr, STALE_RE, cell);
        assert.deepEqual(abortNames(world), ["CODER-abort-r1.json"], cell);
      });
    }
  }
});

test("HYK-532/530: delivered again before any result, the first worker stops later -> next delivery refused after one or two consumptions", () => {
  for (const times of [1, 2]) {
    withBlockedWorld((world) => {
      const first = deliverBlocked(world);
      deliverBlocked(world);
      writeBlockedResult(world, first);
      consumeBlocked(world, times);
      const next = nextBlocked(world);
      assert.notEqual(next.status, 0, `x${times}`);
      assert.match(next.stderr, STALE_RE, `x${times}`);
      assert.deepEqual(abortNames(world), ["CODER-abort-r1.json"]);
    });
  }
});

test("HYK-532: the redelivered worker stops too -> consumed once or twice, next delivery ALLOWed", () => {
  for (const times of [1, 2]) {
    withBlockedWorld((world) => {
      writeBlockedResult(world, deliverBlocked(world));
      consumeBlocked(world, 1);
      writeBlockedResult(world, deliverBlocked(world));
      consumeBlocked(world, times);
      const next = nextBlocked(world);
      assert.equal(next.status, 0, next.stderr);
    });
  }
});

test("HYK-532: blocked, delivered again, second worker died with no result -> the seat sweep opens the next delivery", () => {
  withBlockedWorld((world) => {
    writeBlockedResult(world, deliverBlocked(world));
    consumeBlocked(world, 1);
    const second = deliverBlocked(world);
    sweepSeats(world, [second.assignee_pane_key]);
    assert.match(nextBlocked(world).stderr, STALE_RE);
    sweepSeats(world, []);
    const next = nextBlocked(world);
    assert.equal(next.status, 0, next.stderr);
  });
});

test("HYK-532/530: the first stop already gave the reservation back, then the second worker died -> the sweep alone cannot tell, re-admit the newest seat then sweep", () => {
  withBlockedWorld((world) => {
    const first = deliverBlocked(world);
    const second = deliverBlocked(world);
    writeBlockedResult(world, first);
    consumeBlocked(world, 1);
    sweepSeats(world, []);
    assert.match(nextBlocked(world).stderr, STALE_RE);
    admitSeat(world, AGAIN, second.assignee_pane_key);
    sweepSeats(world, [second.assignee_pane_key]);
    assert.match(nextBlocked(world).stderr, STALE_RE);
    sweepSeats(world, []);
    const next = nextBlocked(world);
    assert.equal(next.status, 0, next.stderr);
  });
});

// ---------------------------------------------------------------------------
// §B -- 위조 3형태, 각각 단독으로도 여전히 거부.
// ---------------------------------------------------------------------------

test("§B-1 REJECT: 지문이 라이브 결과 파일과 다른 중단 기록 -> NO_RECORD로 물러나 원래 REJECT 유지", () => {
  withFixtureDir((dir) => {
    const fixture = buildValidLabelBlockedFixture(dir);
    writeAbortRecord({
      role: "CODER",
      harnessDir: fixture.dir,
      harnessTaskLabel: fixture.harnessTaskLabel,
      dispatchId: fixture.dispatchId,
      droppedAt: "2026-08-24 09:00:00 KST",
      leftoverFingerprint: "0".repeat(64),
      leftoverPath: "coder.md",
      recordedAt: "2026-08-24 10:00:05 KST",
      evidence: {},
    });
    const r = runGate(fixture);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /REJECT/);
  });
});

test("§B-2 REJECT: dispatchId가 배달 영수증과 다른(위조) 중단 기록 -> DISPATCH_ID_UNVERIFIED로 거부", () => {
  withFixtureDir((dir) => {
    const fixture = buildValidLabelBlockedFixture(dir);
    writeAbortRecord({
      role: "CODER",
      harnessDir: fixture.dir,
      harnessTaskLabel: fixture.harnessTaskLabel,
      dispatchId: "ctx_forged_not_in_receipts",
      droppedAt: "2026-08-24 09:00:00 KST",
      leftoverFingerprint: computeFingerprint(fixture.resultContent),
      leftoverPath: "coder.md",
      recordedAt: "2026-08-24 10:00:05 KST",
      evidence: {},
    });
    const r = runGate(fixture);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /DISPATCH_ID_UNVERIFIED|REJECT/);
  });
});

test("§B-3 REJECT: 원장에 회수 표식이 없는(아직 ACTIVE인) 중단 기록 -> RECOVERY_MARKER_MISSING으로 거부", () => {
  withFixtureDir((dir) => {
    const fixture = buildValidLabelBlockedFixture(dir);
    // ACTIVE 상태 그대로인 원장으로 덮어쓴다(회수 표식 없음).
    let ledger = createEmptyLedger("2026-08-24T00:00:00.000Z");
    const admit = admitReservation(ledger, {
      reservationId: fixture.harnessTaskLabel,
      cap: 1,
      now: "2026-08-24T00:00:00.000Z",
      role: "CODER",
      seatKey: "seat-still-active",
    });
    writeFileSync(
      fixture.ledgerPath,
      JSON.stringify(admit.ledger) + "\n",
      "utf8",
    );

    writeAbortRecord({
      role: "CODER",
      harnessDir: fixture.dir,
      harnessTaskLabel: fixture.harnessTaskLabel,
      dispatchId: fixture.dispatchId,
      droppedAt: "2026-08-24 09:00:00 KST",
      leftoverFingerprint: computeFingerprint(fixture.resultContent),
      leftoverPath: "coder.md",
      recordedAt: "2026-08-24 10:00:05 KST",
      evidence: {},
    });
    const r = runGate(fixture);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /RECOVERY_MARKER_MISSING|REJECT/);
  });
});

// ---------------------------------------------------------------------------
// §C -- HYK-342 §4 요구6(1R) -> 2R P1-2 -> 3R §0/§3: 결과 파일 없음을
// "진짜 첫 배달" · "정당한 재배달/재시도" · "증거가 사라진 것" 셋으로
// 가른다. 3R부터는 워크트리 안(`.harness/rounds/`)을 더 이상 증거로 쓰지
// 않는다(§0 신뢰 경계 -- 워커가 쓸 수 있는 자리다) -- 오직 배달 영수증
// (dispatch-receipts.jsonl)과 admission 원장(ACTIVE 여부)만 본다. 3R §3
// "합격 기준에 반드시 포함할 경우들" 4건을 그대로 시험 이름에 매핑한다.
// ---------------------------------------------------------------------------

// admission-ledger-core.mjs의 실물 함수(admitReservation)를 그대로 돌려
// ACTIVE 원장을 만든다 -- 합성 JSON을 손으로 짜지 않는다(이 파일의 §A
// buildRealBlockedTerminationLedger와 동일 원칙).
function buildActiveLedger(taskId, role) {
  const ledger = createEmptyLedger("2026-08-24T00:00:00.000Z");
  const admit = admitReservation(ledger, {
    reservationId: taskId,
    cap: 1,
    now: "2026-08-24T00:00:00.000Z",
    role,
    seatKey: "seat-in-flight",
  });
  assert.equal(admit.decision, "ADMITTED");
  return admit.ledger;
}

// 위 ACTIVE 원장을 completeReservation(정상 완료 경로, reason 없음)으로
// 한 번 더 진행시켜 COMPLETED 원장을 만든다 -- "라운드가 끝났고 자리도
// 반납됐는데 결과 파일만 사라진" 시나리오의 실물 재현.
function buildCompletedLedger(taskId, role) {
  const active = buildActiveLedger(taskId, role);
  const completed = completeReservation(active, {
    reservationId: taskId,
    now: "2026-08-24T00:05:00.000Z",
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.changed, true);
  return completed.ledger;
}

// HYK-342 4R §1: 진짜 첫 배달은 «영수증 경로가 아예 안 주어진» 모양이
// 아니라 «관제실이 항상 넘기는 그 경로에 아직 파일이 없는» 모양이다
// (관제실 실제 배달 경로는 --dispatch-receipt-path를 언제나 구체적인
// 값으로 넘긴다, fixtures/dispatch-worker-snapshot-2026-08-20.ps1.txt
// 171·191행 실측 -- 아래 §C-1b가 그 사실 자체를 코드로 고정한다). 경로
// 자체가 없는 경우(§1 표 #1)는 이제 REJECT다(§C-1b).
test("§C-1 ALLOW (4R §1 표#2 -- 진짜 첫 배달): 영수증 경로는 주어졌지만 파일이 아직 없으면(관제실이 실제로 넘기는 모양) 부트스트랩으로 통과한다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      "HYK-9302-genuine-bootstrap",
      "2026-08-24 08:00:00 KST",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });
    const absentReceiptPath = join(dir, "dispatch-receipts.jsonl"); // 만들지 않는다.

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      absentReceiptPath,
    ]);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout + r.stderr, /ALLOW/);
  });
});

// HYK-342 4R §1 표 다섯 경우 -- 여기 §C-1b/1c/1d가 §1(경로 미설정)·
// §3(파손)·§4(읽히고 비어 있음)를 채운다(§C-1이 §2, §C-2/3/4가 §5의
// 두 갈래 -- ACTIVE/COMPLETED). 다섯 경우 전부 이 파일 하나에 있다.

test("§C-1b REJECT (4R §1 표#1 -- 영수증 경로 자체가 미설정): 인자·env 둘 다 없으면 «확인 불가»로 거부한다(진짜 부트스트랩과 다르다)", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      "HYK-9306-path-unset",
      "2026-08-24 08:00:00 KST",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });
    const savedEnv = process.env.DISPATCH_RECEIPT_PATH;
    delete process.env.DISPATCH_RECEIPT_PATH;
    try {
      // ⛔--dispatch-receipt-path를 아예 안 준다(§1 표#1 그대로).
      const r = runCli(SCRIPT_PATH, [taskPath, "--ledger", streakLedgerPath]);
      assert.notEqual(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
      assert.match(r.stdout + r.stderr, /UNSET|확인할 수 없음/);
    } finally {
      if (savedEnv !== undefined) process.env.DISPATCH_RECEIPT_PATH = savedEnv;
    }
  });
});

test("§C-1c REJECT (4R §1 표#3 -- 영수증 파일 파손): 내용이 통째로 파싱 불가면 «확인 불가»로 거부한다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      "HYK-9307-corrupt-receipt",
      "2026-08-24 08:00:00 KST",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });
    const receiptPath = join(dir, "dispatch-receipts.jsonl");
    writeFileSync(receiptPath, "not json at all {{{\ngarbage %%%\n", "utf8");

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      receiptPath,
    ]);
    assert.notEqual(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout + r.stderr, /CORRUPT|확인할 수 없음/);
  });
});

test("§C-1d ALLOW (4R §1 표#4 -- 영수증 파일이 읽히고 비어 있음): 진짜 첫 배달로 통과한다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      "HYK-9308-empty-receipt",
      "2026-08-24 08:00:00 KST",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });
    const receiptPath = join(dir, "dispatch-receipts.jsonl");
    writeFileSync(receiptPath, "", "utf8");

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      receiptPath,
    ]);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout + r.stderr, /ALLOW/);
  });
});

test("§C-2 ALLOW (3R §3 요구2 -- 정당한 재배달/재시도): 영수증은 있고 결과는 없지만 원장이 아직 ACTIVE로 안다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskId = "HYK-9303-retry-in-flight";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      taskId,
      "2026-08-24 08:00:00 KST",
    );
    const dispatchReceiptPath = join(dir, "dispatch-receipts.jsonl");
    writeDispatchReceiptLine(dispatchReceiptPath, {
      role: "CODER",
      harnessTaskLabel: taskId,
      dispatchId: "ctx_retry",
    });
    const ledgerPath = join(dir, "admission-ledger.json");
    writeFileSync(
      ledgerPath,
      JSON.stringify(buildActiveLedger(taskId, "CODER")) + "\n",
      "utf8",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      dispatchReceiptPath,
      "--admission-ledger-path",
      ledgerPath,
    ]);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout + r.stderr, /ALLOW/);
  });
});

test("§C-3 REJECT (3R §3 요구3 -- 증거 삭제): 영수증은 있는데 원장이 COMPLETED(더 이상 ACTIVE 아님)이고 결과가 없다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    const taskId = "HYK-9304-evidence-deleted";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      taskId,
      "2026-08-24 08:00:00 KST",
    );
    const dispatchReceiptPath = join(dir, "dispatch-receipts.jsonl");
    writeDispatchReceiptLine(dispatchReceiptPath, {
      role: "CODER",
      harnessTaskLabel: taskId,
      dispatchId: "ctx_deleted",
    });
    const ledgerPath = join(dir, "admission-ledger.json");
    writeFileSync(
      ledgerPath,
      JSON.stringify(buildCompletedLedger(taskId, "CODER")) + "\n",
      "utf8",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      dispatchReceiptPath,
      "--admission-ledger-path",
      ledgerPath,
    ]);
    assert.notEqual(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(
      r.stdout + r.stderr,
      /REJECT_RESULT_EVIDENCE_MISSING|증거가 사라진/,
    );
  });
});

test("§C-4 ALLOW (3R §3 요구4 -- 여러 라운드가 오간 뒤의 정당한 재배달): 워크트리에 과거 아카이브가 쌓여 있어도, 이번 taskId의 영수증+ACTIVE 원장만으로 통과한다", () => {
  withFixtureDir((dir) => {
    const role = "coder";
    // 과거에 이 role이 이미 여러 번 완료된 흔적(워크트리 «안», 3R부터는
    // 이 판정에 관여하지 않아야 한다는 것 자체를 증명하는 자리).
    mkdirSync(join(dir, "rounds"), { recursive: true });
    writeFileSync(
      join(dir, "rounds", `${role}-r1.md`),
      "task_id: HYK-9305-old-1\n>>> DONE: CODER @ 2026-08-24 06:00:00 KST\n",
      "utf8",
    );
    writeFileSync(
      join(dir, "rounds", `${role}-r2.md`),
      "task_id: HYK-9305-old-2\n>>> DONE: CODER @ 2026-08-24 07:00:00 KST\n",
      "utf8",
    );
    const taskId = "HYK-9305-new-redelivery";
    const taskPath = writeNextTaskFile(
      dir,
      role,
      taskId,
      "2026-08-24 08:00:00 KST",
    );
    const dispatchReceiptPath = join(dir, "dispatch-receipts.jsonl");
    writeDispatchReceiptLine(dispatchReceiptPath, {
      role: "CODER",
      harnessTaskLabel: taskId,
      dispatchId: "ctx_redelivery",
    });
    const ledgerPath = join(dir, "admission-ledger.json");
    writeFileSync(
      ledgerPath,
      JSON.stringify(buildActiveLedger(taskId, "CODER")) + "\n",
      "utf8",
    );
    const streakLedgerPath = join(dir, "reject-streak.json");
    writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

    const r = runCli(SCRIPT_PATH, [
      taskPath,
      "--ledger",
      streakLedgerPath,
      "--dispatch-receipt-path",
      dispatchReceiptPath,
      "--admission-ledger-path",
      ledgerPath,
    ]);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout + r.stderr, /ALLOW/);
  });
});

// ---------------------------------------------------------------------------
// RED(변이, 필수, §5) -- 새로 넣은 분기를 일부러 뒤집어 GREEN 입력이 다시
// 원래 결함(영구 REJECT / 옆문 재개방)으로 새는지 확인하고 즉시 원복.
// ---------------------------------------------------------------------------

function assertExactlyOneMatch(src, target, label) {
  const count = src.split(target).length - 1;
  assert.equal(
    count,
    1,
    `mutation target "${label}" must appear exactly once (found ${count})`,
  );
}

function stageScriptsCheckDir(rootDir, overrides) {
  const scriptsCheckDir = join(rootDir, "scripts", "check");
  mkdirSync(scriptsCheckDir, { recursive: true });
  const files = {
    "dispatch-gate-decision.mjs": readFileSync(SCRIPT_PATH, "utf8"),
    "dispatch-gate-decision-core.mjs": readFileSync(CORE_PATH, "utf8"),
    "reject-streak.mjs": readFileSync(REJECT_STREAK_PATH, "utf8"),
    "reject-streak-chain.mjs": readFileSync(REJECT_STREAK_CHAIN_PATH, "utf8"),
    "consumption-receipt-core.mjs": readFileSync(
      CONSUMPTION_RECEIPT_CORE_PATH,
      "utf8",
    ),
    "dropped-at-stamp-core.mjs": readFileSync(
      DROPPED_AT_STAMP_CORE_PATH,
      "utf8",
    ),
    "abort-record-core.mjs": readFileSync(ABORT_RECORD_CORE_PATH, "utf8"),
    "retirement-record-core.mjs": readFileSync(
      RETIREMENT_RECORD_CORE_PATH,
      "utf8",
    ),
    "retirement-block-reason-shared.mjs": readFileSync(
      RETIREMENT_BLOCK_REASON_SHARED_PATH,
      "utf8",
    ),
    "envelope-archive.mjs": readFileSync(ENVELOPE_ARCHIVE_PATH, "utf8"),
  };
  // HYK-460-staging-list-fix-3: union in any sibling not already listed
  // above by hand, read from the single-source-of-truth list -- a future
  // new static import in dispatch-gate-decision.mjs needs one edit to
  // dispatch-gate-decision-deps.mjs, not one edit per test file.
  for (const name of DISPATCH_GATE_DECISION_SIBLINGS) {
    if (!(name in files)) {
      files[name] = readFileSync(join(HERE, name), "utf8");
    }
  }
  Object.assign(files, overrides);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(scriptsCheckDir, name), content, "utf8");
  }
  return scriptsCheckDir;
}

test("RED(변이, 필수): validAbortOutcome.done 단락을 제거하면 §A의 GREEN 입력이 다시 영원히 REJECT로 샌다", () => {
  const src = readFileSync(SCRIPT_PATH, "utf8");
  const target =
    "  if (validAbortOutcome.done) return validAbortOutcome.result;\n";
  assertExactlyOneMatch(src, target, "validAbortOutcome.done short-circuit");
  const mutated = src.replace(target, "");

  withFixtureDir((dir) => {
    const scriptsCheckDir = stageScriptsCheckDir(dir, {
      "dispatch-gate-decision.mjs": mutated,
    });
    const mutantPath = join(scriptsCheckDir, "dispatch-gate-decision.mjs");

    const fixtureDir = mkdtempSync(
      join(tmpdir(), "dispatch-gate-blocked-term-mut-a-"),
    );
    try {
      const fixture = buildValidLabelBlockedFixture(fixtureDir);
      writeAbortRecord({
        role: "CODER",
        harnessDir: fixture.dir,
        harnessTaskLabel: fixture.harnessTaskLabel,
        dispatchId: fixture.dispatchId,
        droppedAt: "2026-08-24 09:00:00 KST",
        leftoverFingerprint: computeFingerprint(fixture.resultContent),
        leftoverPath: "coder.md",
        recordedAt: "2026-08-24 10:00:05 KST",
        evidence: {},
      });
      const r = runCli(mutantPath, [
        fixture.taskPath,
        "--ledger",
        fixture.streakLedgerPath,
        "--dispatch-receipt-path",
        fixture.dispatchReceiptPath,
        "--admission-ledger-path",
        fixture.ledgerPath,
      ]);
      assert.notEqual(
        r.status,
        0,
        "RED: 단락을 제거하면 §A의 ALLOW가 사라져야 한다 -- 이 축이 실제로 결과를 바꾼다는 증거",
      );
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  const srcAfter = readFileSync(SCRIPT_PATH, "utf8");
  assert.equal(
    srcAfter,
    src,
    "원본 dispatch-gate-decision.mjs는 이 시험 전후 바이트 동일해야 한다(변이는 격리 tmpdir 사본에만 적용됐다)",
  );
});

test("RED(변이, 필수, HYK-342 3R §3): isReservationActiveForRound을 항상 true로 되돌리면(원장을 안 본 척하면) §C-3(증거 삭제)이 다시 조용히 ALLOW된다", () => {
  const src = readFileSync(SCRIPT_PATH, "utf8");
  const target =
    '  return ledger?.reservations?.[taskId]?.status === "ACTIVE";\n}';
  assertExactlyOneMatch(src, target, "isReservationActiveForRound 판정 줄");
  const mutated = src.replace(
    target,
    "  return true; // MUTATED: 원장을 안 본 척 -- 항상 ACTIVE로 취급\n}",
  );

  withFixtureDir((dir) => {
    const scriptsCheckDir = stageScriptsCheckDir(dir, {
      "dispatch-gate-decision.mjs": mutated,
    });
    const mutantPath = join(scriptsCheckDir, "dispatch-gate-decision.mjs");

    const fixtureDir = mkdtempSync(
      join(tmpdir(), "dispatch-gate-blocked-term-mut-c3-"),
    );
    try {
      const role = "coder";
      const taskId = "HYK-9306-mut-c3";
      const taskPath = writeNextTaskFile(
        fixtureDir,
        role,
        taskId,
        "2026-08-24 08:00:00 KST",
      );
      const dispatchReceiptPath = join(fixtureDir, "dispatch-receipts.jsonl");
      writeDispatchReceiptLine(dispatchReceiptPath, {
        role: "CODER",
        harnessTaskLabel: taskId,
        dispatchId: "ctx_mut_c3",
      });
      const ledgerPath = join(fixtureDir, "admission-ledger.json");
      writeFileSync(
        ledgerPath,
        JSON.stringify(buildCompletedLedger(taskId, "CODER")) + "\n",
        "utf8",
      );
      const streakLedgerPath = join(fixtureDir, "reject-streak.json");
      writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

      // ⛔결과 파일을 만들지 않는다 -- 원장은 COMPLETED인데(진짜 증거
      // 삭제) 변이가 "항상 ACTIVE"로 거짓 보고하면 다시 통과해야 RED다.
      const r = runCli(mutantPath, [
        taskPath,
        "--ledger",
        streakLedgerPath,
        "--dispatch-receipt-path",
        dispatchReceiptPath,
        "--admission-ledger-path",
        ledgerPath,
      ]);
      assert.equal(
        r.status,
        0,
        "RED: 원장 ACTIVE 판별을 무시하면 증거 삭제(COMPLETED)도 다시 ALLOW로 새야 한다 -- 이 판별이 실제로 결과를 바꾼다는 증거",
      );
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  const srcAfter = readFileSync(SCRIPT_PATH, "utf8");
  assert.equal(
    srcAfter,
    src,
    "원본 dispatch-gate-decision.mjs는 이 시험 전후 바이트 동일해야 한다",
  );
});

// ---------------------------------------------------------------------------
// RED(변이, 필수, HYK-342 2R P1-2 -> 3R §3): 검토자가 재현한 «결과 파일 +
// (당시 rounds/) 함께 삭제» 공격이 dispatch-receipts.jsonl 앵커(hasReceipt)
// 없이는 다시 뚫리는 것을 확인한다 -- 영수증 존재 판별 자체를 빼면(항상
// "영수증 없음"으로 취급하면) 진짜 첫 배달과 증거-삭제를 더 이상 구분하지
// 못해 §C-3(증거 삭제)이 조용히 ALLOW로 샌다(부트스트랩 분기로 잘못
// 떨어진다).
// ---------------------------------------------------------------------------

test("RED(변이, 필수, HYK-342 2R P1-2 -> 3R §3): hasReceipt 판별을 빼면(항상 false) 증거 삭제도 부트스트랩으로 오인돼 다시 ALLOW로 샌다", () => {
  const src = readFileSync(SCRIPT_PATH, "utf8");
  const target = "  if (!hasReceipt) {\n";
  assertExactlyOneMatch(src, target, "hasReceipt 부트스트랩 분기 진입");
  const mutated = src.replace(
    target,
    "  if (!hasReceipt || true) {\n    // MUTATED: hasReceipt 판별 무력화(항상 부트스트랩으로 접음)\n",
  );

  withFixtureDir((dir) => {
    const scriptsCheckDir = stageScriptsCheckDir(dir, {
      "dispatch-gate-decision.mjs": mutated,
    });
    const mutantPath = join(scriptsCheckDir, "dispatch-gate-decision.mjs");

    const fixtureDir = mkdtempSync(
      join(tmpdir(), "dispatch-gate-blocked-term-mut-p12-"),
    );
    try {
      const role = "coder";
      const taskId = "HYK-9304-p12-mut";
      const taskPath = writeNextTaskFile(
        fixtureDir,
        role,
        taskId,
        "2026-08-24 08:00:00 KST",
      );
      const dispatchReceiptPath = join(fixtureDir, "dispatch-receipts.jsonl");
      writeDispatchReceiptLine(dispatchReceiptPath, {
        role: "CODER",
        harnessTaskLabel: taskId,
        dispatchId: "ctx_p12_mut",
      });
      const ledgerPath = join(fixtureDir, "admission-ledger.json");
      writeFileSync(
        ledgerPath,
        JSON.stringify(buildCompletedLedger(taskId, "CODER")) + "\n",
        "utf8",
      );
      const streakLedgerPath = join(fixtureDir, "reject-streak.json");
      writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

      // ⛔결과 파일을 만들지 않는다 -- 영수증+COMPLETED 원장은 "증거 삭제"
      // 여야 하는데, hasReceipt가 무력화되면 부트스트랩으로 오인해
      // ALLOW로 새야 RED다.
      const r = runCli(mutantPath, [
        taskPath,
        "--ledger",
        streakLedgerPath,
        "--dispatch-receipt-path",
        dispatchReceiptPath,
        "--admission-ledger-path",
        ledgerPath,
      ]);
      assert.equal(
        r.status,
        0,
        "RED: hasReceipt 판별이 무력화되면 증거 삭제도 부트스트랩으로 오인해 ALLOW로 새야 한다 -- 이 판별이 실제로 결과를 바꾼다는 증거",
      );
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  const srcAfter = readFileSync(SCRIPT_PATH, "utf8");
  assert.equal(
    srcAfter,
    src,
    "원본 dispatch-gate-decision.mjs는 이 시험 전후 바이트 동일해야 한다",
  );
});

// ---------------------------------------------------------------------------
// RED(변이, 필수, HYK-342 4R §1): 검토자가 3R에서 재현한 fail-open 결함
// ("영수증을 못 읽을 때"가 "없을 때"로 접힌다)이 이 판별을 무력화하면
// 다시 뚫리는 것을 확인한다 -- 경로가 아예 미설정인데도(§1 표#1) 조용히
// ALLOW로 새야 RED다.
// ---------------------------------------------------------------------------

test("RED(변이, 필수, HYK-342 4R §1): classifyReceiptReadability의 confirmed 게이트를 무력화하면(항상 통과) 영수증 경로 미설정도 다시 조용히 ALLOW로 샌다", () => {
  const src = readFileSync(SCRIPT_PATH, "utf8");
  const target = "  if (!receiptReadability.confirmed) {\n";
  assertExactlyOneMatch(src, target, "receiptReadability confirmed 게이트");
  const mutated = src.replace(
    target,
    "  if (!receiptReadability.confirmed && false) {\n    // MUTATED: 4R §1 이전(fail-open)으로 되돌림\n",
  );

  withFixtureDir((dir) => {
    const scriptsCheckDir = stageScriptsCheckDir(dir, {
      "dispatch-gate-decision.mjs": mutated,
    });
    const mutantPath = join(scriptsCheckDir, "dispatch-gate-decision.mjs");

    const fixtureDir = mkdtempSync(
      join(tmpdir(), "dispatch-gate-blocked-term-mut-4r-"),
    );
    try {
      const role = "coder";
      const taskPath = writeNextTaskFile(
        fixtureDir,
        role,
        "HYK-9309-mut-4r",
        "2026-08-24 08:00:00 KST",
      );
      const streakLedgerPath = join(fixtureDir, "reject-streak.json");
      writeLedger(streakLedgerPath, { schema_version: 1, issues: {} });

      // ⛔--dispatch-receipt-path를 아예 안 준다(검토자 3R 재현 그대로 --
      // "확인 불가"인 상태).
      const r = runCli(mutantPath, [taskPath, "--ledger", streakLedgerPath]);
      assert.equal(
        r.status,
        0,
        "RED: confirmed 게이트가 무력화되면 «확인 불가»도 다시 ALLOW로 새야 한다 -- 이 판별이 실제로 결과를 바꾼다는 증거",
      );
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  const srcAfter = readFileSync(SCRIPT_PATH, "utf8");
  assert.equal(
    srcAfter,
    src,
    "원본 dispatch-gate-decision.mjs는 이 시험 전후 바이트 동일해야 한다",
  );
});

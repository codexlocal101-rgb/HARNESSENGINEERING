// HYK-212-postcheck-1 (coder-task.md §4 요건3) -- «배달 레코드 미생성»
// 축이 실제로 받는함(D:/문서관리/통역/받는함과 같은 자리, notifyDir)에
// reach-notify-*.md 파일을 만드는지 end-to-end로 고정한다.
// escalation-axis-wire.test.mjs의 "§4 요건3 end-to-end" 시험과 동형 --
// AXES 등록이 빠지면(§5 변조③) 이 시험이 RED가 되어야 한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { runWatchOnce } from "./watch-run.mjs";
import { AXES } from "./reach-report-core.mjs";
import { DISPATCH_POSTCHECK_VERDICT } from "../relay/adapters/dispatch-postcheck-core.mjs";

// HYK-510 b-1: repoRoot 는 실제 워크트리(process.cwd())로 두되(커밋된 concurrency-cap.json 을
// 읽는 입력은 그대로) 중단 종결 축이 읽는 .harness 만 합성 빈 .harness 로 돌린다 -- 실제
// 워크트리의 .harness/aborts 가 그날 상태에 따라 결과를 가르지 않게(watch-run-cap 의 같은 칸과 같은 모양).
const SYNTHETIC_HARNESS_ROOT = fs.mkdtempSync(
  path.join(tmpdir(), "hyk510-postcheck-harness-"),
);
fs.mkdirSync(path.join(SYNTHETIC_HARNESS_ROOT, ".harness"));
process.on("exit", () => {
  fs.rmSync(SYNTHETIC_HARNESS_ROOT, { recursive: true, force: true });
});
const SYNTHETIC_HARNESS_DIR = path.join(SYNTHETIC_HARNESS_ROOT, ".harness");

// HYK-510 b-1: watchDir 의 부모(dirname)를 이 칸만의 폴더로(공용 임시 폴더의 남의 통제
// 파일을 읽지 않게). 정리는 칸 뒤 부모째.
function privateWatchDir(prefix) {
  const watchDir = path.join(
    fs.mkdtempSync(path.join(tmpdir(), prefix)),
    "watch",
  );
  fs.mkdirSync(watchDir);
  return watchDir;
}

test("static: 'postcheck' is registered in reach-report-core.mjs AXES (closed array)", () => {
  assert.ok(AXES.some((a) => a.key === "postcheck"));
});

test("§4 요건3 end-to-end: runWatchOnce with a RECORD_MISSING postcheck axis actually writes a reach-notify-*.md file into notifyDir, and the file names the harness task", () => {
  const watchDir = privateWatchDir("hyk212-watch-");
  const notifyDir = fs.mkdtempSync(path.join(tmpdir(), "hyk212-notify-"));
  try {
    const execFn = () =>
      JSON.stringify({
        verdict: "PROGRESSING",
        reasonCode: "OK",
        postcheck: {
          status: "JUDGED",
          verdict: DISPATCH_POSTCHECK_VERDICT.RECORD_MISSING,
          worstCount: 1,
          totalWorktrees: 1,
          runtimeTaskId: "task_b7c8a24f9edb",
          harnessTaskId: "HYK-212-postcheck-1",
          worktreePath: "C:/wt/hyk212",
        },
      });
    const result = runWatchOnce({
      repoRoot: process.cwd(),
      blockedTerminationScan: { harnessDir: SYNTHETIC_HARNESS_DIR },
      watchDir,
      execFn,
      now: Date.parse("2026-08-09T12:00:00.000Z"),
      notifyDir,
    });
    assert.ok(
      result.reachResult.noticePath,
      "a notice file path must be returned",
    );
    assert.ok(
      fs.existsSync(result.reachResult.noticePath),
      "the reach-notify-*.md file must actually exist on disk",
    );
    const noticeText = fs.readFileSync(result.reachResult.noticePath, "utf8");
    assert.match(
      noticeText,
      new RegExp(DISPATCH_POSTCHECK_VERDICT.RECORD_MISSING),
    );
    // §4 요건2: 사람이 읽는 로그 상세에는 어느 태스크·어느 워크트리인지가
    // 실려야 한다(postcheck_detail=, watch.log 쪽 -- notifyDir의 요약문
    // 자체는 AXES 공통 형식이라 label/verdict만 담는다). watch.log를
    // 직접 읽어 그 상세가 실제로 남았는지 확인한다.
    const watchLog = fs.readFileSync(path.join(watchDir, "watch.log"), "utf8");
    assert.match(watchLog, /postcheck_verdict=RECORD_MISSING/);
    assert.match(
      watchLog,
      /postcheck_detail=HYK-212-postcheck-1\/task_b7c8a24f9edb@C:\/wt\/hyk212/,
    );
    const noticeFiles = fs
      .readdirSync(notifyDir)
      .filter((f) => f.startsWith("reach-notify-"));
    assert.equal(noticeFiles.length, 1);
  } finally {
    fs.rmSync(path.dirname(watchDir), { recursive: true, force: true });
    fs.rmSync(notifyDir, { recursive: true, force: true });
  }
});

test("§3-2 zero false positives: runWatchOnce with a CONFIRMED postcheck axis (normal delivery) writes NO notice file", () => {
  // HYK-395-overstop-wire-1: 이 회차 함수는 이제 유휴 정지 과잉 축도 읽는다 -- 부모 폴더(관제실
  // 루트 흉내)에 활성 예약 1건짜리 합성 원장을 두어 그 축이 정상(NOT_IDLE)이게 한다. 단언은 그대로다.
  const root = fs.mkdtempSync(path.join(tmpdir(), "hyk212-root-ok-"));
  const watchDir = path.join(root, "watch");
  fs.writeFileSync(
    path.join(root, "admission-ledger.json"),
    JSON.stringify({
      schema_version: "admission-ledger/v1",
      epoch: "2026-08-01T00:00:00.000Z",
      reservations: {
        live: {
          status: "ACTIVE",
          role: null,
          seat_key: null,
          admitted_at: "2026-08-09T11:00:00.000Z",
          completed_at: null,
          suspect_at: null,
        },
      },
    }),
  );
  const notifyDir = fs.mkdtempSync(path.join(tmpdir(), "hyk212-notify-ok-"));
  try {
    const execFn = () =>
      JSON.stringify({
        verdict: "PROGRESSING",
        reasonCode: "OK",
        postcheck: {
          status: "JUDGED",
          verdict: DISPATCH_POSTCHECK_VERDICT.CONFIRMED,
          worstCount: 0,
          totalWorktrees: 1,
        },
      });
    const result = runWatchOnce({
      repoRoot: process.cwd(),
      blockedTerminationScan: { harnessDir: SYNTHETIC_HARNESS_DIR },
      watchDir,
      execFn,
      now: Date.parse("2026-08-09T12:00:00.000Z"),
      notifyDir,
    });
    assert.equal(result.reachResult.noticePath, null);
    const noticeFiles = fs
      .readdirSync(notifyDir)
      .filter((f) => f.startsWith("reach-notify-"));
    assert.equal(noticeFiles.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(notifyDir, { recursive: true, force: true });
  }
});

test("§3-3 query failure is not silently treated as normal: DISPATCH_POSTCHECK_QUERY_FAILED status alone (no RECORD_MISSING verdict) still opens an anomaly (badStatuses)", () => {
  const watchDir = privateWatchDir("hyk212-watch-qf-");
  const notifyDir = fs.mkdtempSync(path.join(tmpdir(), "hyk212-notify-qf-"));
  try {
    const execFn = () =>
      JSON.stringify({
        verdict: "PROGRESSING",
        reasonCode: "OK",
        postcheck: {
          status: "DISPATCH_POSTCHECK_QUERY_FAILED",
          verdict: null,
          worstCount: 1,
          totalWorktrees: 1,
        },
      });
    const result = runWatchOnce({
      repoRoot: process.cwd(),
      blockedTerminationScan: { harnessDir: SYNTHETIC_HARNESS_DIR },
      watchDir,
      execFn,
      now: Date.parse("2026-08-09T12:00:00.000Z"),
      notifyDir,
    });
    assert.ok(
      result.reachResult.noticePath,
      "a query-failed postcheck must still surface as an open anomaly (not silently treated as normal)",
    );
    const noticeText = fs.readFileSync(result.reachResult.noticePath, "utf8");
    assert.match(noticeText, /DISPATCH_POSTCHECK_QUERY_FAILED/);
    assert.doesNotMatch(
      noticeText,
      new RegExp(DISPATCH_POSTCHECK_VERDICT.RECORD_MISSING),
      "a query failure must never be worded/matched as the RECORD_MISSING alarm",
    );
  } finally {
    fs.rmSync(path.dirname(watchDir), { recursive: true, force: true });
    fs.rmSync(notifyDir, { recursive: true, force: true });
  }
});

// HYK-191-reach-1 (coder-task.md §1 요건3, §7) -- watch-run.mjs가 매
// 예약 tick마다 reach 단계(reach-report.mjs)를 실제로 부르는지 확인하는
// 결선 시험. 기존 watch-run.test.mjs는 건드리지 않는다(회귀 0 -- 기존
// 시험은 notifyDir을 안 주므로 이 조각 추가 전후로 동작이 완전히 같다,
// watch-run.test.mjs 재실행으로 이미 확인됨). ★모든 경로는 mkdtemp.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { runWatchOnce } from "./watch-run.mjs";
import { AXES } from "./reach-report-core.mjs";

function repoRoot() {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
}
const ROOT = repoRoot();

// HYK-510: 대부분의 칸은 runWatchOnce 에 실제 저장소 루트를 repoRoot 로 주지 않는다 -- 중단
// 종결 축이 repoRoot 의 .harness/aborts 를 스스로 읽으므로(watch-run.mjs
// resolveBlockedTerminationHarnessDir) BLOCKED 를 겪은 워크트리에서는 그날 상태에
// 따라 결과가 갈린다(HYK-508 실례). 이 시험이 mkdtemp 로 만든 합성 repoRoot(빈
// .harness)를 대신 준다. 정리는 프로세스 종료 때.
const SYNTHETIC_ROOT = fs.mkdtempSync(join(tmpdir(), "hyk510-reach-root-"));
fs.mkdirSync(join(SYNTHETIC_ROOT, ".harness"));
process.on("exit", () => {
  fs.rmSync(SYNTHETIC_ROOT, { recursive: true, force: true });
});

// HYK-510: 위 합성 repoRoot 가 실제로 runWatchOnce 중단 종결 축의 입력이다 -- 빈 합성
// .harness 면 NONE(실제 워크트리의 .harness/aborts 와 무관). 이 칸이 없으면 repoRoot 를
// 실제 저장소로 되돌려도 합성 루트에 중단 기록을 심어도 이 파일의 어느 칸도 빨개지지
// 않는다(옛 칸들은 이 축의 결과를 단언하지 않는다).
test("HYK-510: 합성 repoRoot 의 .harness/aborts 만 중단 종결 축에 보인다 -- 빈 합성 .harness 면 NONE", () => {
  const parent = fs.mkdtempSync(join(tmpdir(), "hyk510-guard-"));
  try {
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir: join(parent, "watch"),
      now: Date.parse("2026-08-24T09:00:00+09:00"),
      execFn: () =>
        JSON.stringify({ verdict: "PROGRESSING", reasonCode: "OK" }),
    });
    assert.match(
      result.line,
      /blocked_termination_status=NONE blocked_termination_count=0 blocked_termination_source=harness\/aborts/,
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
const NOW_MS = Date.parse("2026-08-05T00:00:00+09:00");

// HYK-510 b-1: watchDir 의 부모(dirname)를 이 칸만의 폴더로(공용 임시 폴더의 남의
// 통제 파일을 읽지 않게). 정리는 칸 뒤 부모째.
function tmpWatchDir() {
  const watchDir = join(
    fs.mkdtempSync(join(tmpdir(), "nc-watch-run-reach-")),
    "watch",
  );
  fs.mkdirSync(watchDir);
  return watchDir;
}

function idleAbandonedExec() {
  return JSON.stringify({
    verdict: "PROGRESSING",
    reasonCode: "OK",
    seatIdle: {
      status: "SEAT_IDLE_JUDGED",
      verdict: "SUSPECTED_ABANDONED",
      worstCount: 1,
      totalWorktrees: 1,
    },
  });
}

test("notifyDir supplied: a run whose detector output is anomalous writes a notice file + a morning-report.md inside watchDir (2/2)", () => {
  const watchDir = tmpWatchDir();
  const notifyDir = join(watchDir, "받는함-테스트");
  try {
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir,
      now: NOW_MS,
      execFn: () => idleAbandonedExec(),
      notifyDir,
    });
    assert.equal(result.reachResult.notRun, undefined);
    assert.equal(result.reachResult.failed, undefined);
    assert.ok(
      result.reachResult.noticePath,
      "a transition notice must be written on first anomalous run",
    );
    assert.ok(fs.existsSync(result.reachResult.noticePath));
    assert.ok(fs.existsSync(join(watchDir, "morning-report.md")));
    assert.match(
      fs.readFileSync(join(watchDir, "morning-report.md"), "utf8"),
      /좌석 유휴 방치/,
    );
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// HYK-240 요건3 §0-실증: 합성 원장 위조가 아니라 합성 "detector stdout"
// (execFn)으로 binding 축의 MISMATCH를 주입해, watch-run.mjs의 reach 단계가
// 그대로 통지 파일 + 아침 보고에 반영하는지 확인한다(idleAbandonedExec와
// 동일 패턴 -- 실 orch-stall-detect.mjs 스폰/실 review-approval-binding.mjs
// 스폰은 이 시험의 대상이 아니다, 그건 orch-stall-detect.test.mjs와
// review-approval-binding-wire.test.mjs가 각각 따로 고정한다). ★실 통역
// 받는함 무접촉 -- notifyDir은 mkdtemp 경로.
function bindingMismatchExec() {
  return JSON.stringify({
    verdict: "PROGRESSING",
    reasonCode: "OK",
    binding: {
      status: "JUDGED",
      verdict: "MISMATCH",
      worstCount: 1,
      totalWorktrees: 1,
      reason: "불일치(커밋 차단): 승인 지문과 현재 작업트리 지문이 다르다",
      worktreePath: "/synthetic/worktree/hyk240-test",
    },
  });
}

test("HYK-240 §4c 실증: a synthetic binding-axis MISMATCH surfaces in the morning report AND fires a notice, through the real production entry point (watch-run.mjs -> reach-report-core.mjs AXES) (2/2)", () => {
  const watchDir = tmpWatchDir();
  const notifyDir = join(watchDir, "받는함-binding-테스트");
  try {
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir,
      now: NOW_MS,
      execFn: () => bindingMismatchExec(),
      notifyDir,
    });
    assert.equal(result.reachResult.notRun, undefined);
    assert.equal(result.reachResult.failed, undefined);
    assert.ok(
      result.reachResult.noticePath,
      "a transition notice must be written on first anomalous run",
    );
    assert.ok(fs.existsSync(result.reachResult.noticePath));
    const notice = fs.readFileSync(result.reachResult.noticePath, "utf8");
    assert.match(notice, /승인.*코드지문 결속 위반|결속 위반/);
    assert.ok(fs.existsSync(join(watchDir, "morning-report.md")));
    assert.match(
      fs.readFileSync(join(watchDir, "morning-report.md"), "utf8"),
      /승인.*코드지문 결속 위반|결속 위반/,
    );
    assert.ok(
      AXES.some((a) => a.key === "binding"),
      "sanity: binding axis must actually be registered in AXES",
    );
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

test("notifyDir omitted (default): reach step is skipped entirely -- no morning-report.md, no notice dir created (2/2)", () => {
  const watchDir = tmpWatchDir();
  try {
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir,
      now: NOW_MS,
      execFn: () => idleAbandonedExec(),
    });
    assert.equal(result.reachResult.notRun, true);
    assert.equal(fs.existsSync(join(watchDir, "morning-report.md")), false);
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// HYK-198-capwire-2 §2-5 행동 증명: "코드를 넣었다"가 아니라 "값 파일을
// 못 읽는 상태를 만들면 아침 보고(또는 통지)에 그것이 실제로 나타난다"를
// 시험으로 고정한다. 실 관제실 파일 미접촉 -- capPath를 mkdtemp 경로에
// 명시 주입해 존재하지 않는 값 파일을 가리키게 한다.
test("HYK-198-capwire-2 §2: an unreadable concurrency-cap.json surfaces in the morning report AND fires a notice, through the real production entry point (2/2)", () => {
  const watchDir = tmpWatchDir();
  const notifyDir = join(watchDir, "받는함-cap-테스트");
  const missingCapPath = join(watchDir, "does-not-exist-concurrency-cap.json");
  try {
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir,
      now: NOW_MS,
      execFn: () =>
        JSON.stringify({ verdict: "PROGRESSING", reasonCode: "OK" }),
      notifyDir,
      capPath: missingCapPath,
    });
    assert.equal(result.capResult.status, "CAP_READ_FAILED");
    assert.ok(
      result.reachResult.noticePath,
      "a transition notice must be written on first cap-read-failure",
    );
    const reportText = fs.readFileSync(
      join(watchDir, "morning-report.md"),
      "utf8",
    );
    assert.match(reportText, /동시 실행 상한 읽기 실패/);
    assert.match(reportText, /FILE_UNREADABLE/);
    const noticeText = fs.readFileSync(result.reachResult.noticePath, "utf8");
    assert.match(noticeText, /동시 실행 상한 읽기 실패/);
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

// §2-4 검토자 지적("cap_verdict=DECIDED는 판정한 것처럼 보이지만 아무
// 정보도 안 나른다")에 대한 구조적 보장을 정상 경로에서도 확인한다 --
// cap이 정상(읽기 성공)이면 "DECIDED"라는 문자열이 아침 보고 어디에도
// 나타나지 않아야 한다(별도 은폐 코드 없이, badVerdicts를 비워 둔
// 설계 자체가 이를 보장한다는 주장의 시험).
test("HYK-198-capwire-2 §2-4: a healthy cap read (verdict=DECIDED) never appears in the morning report -- 'DECIDED' string is never human-visible (1/1)", () => {
  const watchDir = tmpWatchDir();
  try {
    // HYK-510: 이 칸은 «실제 저장소에 커밋된 concurrency-cap.json 이 정상으로
    // 읽힌다» 를 재므로 repoRoot 는 실제 저장소(ROOT)로 둔다(커밋된 파일이라 그날
    // 상태에 안 갈린다). 중단 종결 축이 읽는 .harness 만 합성 루트의 빈 .harness
    // 로 돌린다(실제 .harness/aborts 를 읽지 않게).
    const result = runWatchOnce({
      repoRoot: ROOT,
      blockedTerminationScan: {
        harnessDir: join(SYNTHETIC_ROOT, ".harness"),
      },
      watchDir,
      now: NOW_MS,
      execFn: () =>
        JSON.stringify({ verdict: "PROGRESSING", reasonCode: "OK" }),
      notifyDir: join(watchDir, "받는함-cap-healthy"),
    });
    assert.equal(result.capResult.status, "OK");
    assert.equal(result.capResult.verdict, "DECIDED");
    const reportText = fs.readFileSync(
      join(watchDir, "morning-report.md"),
      "utf8",
    );
    assert.doesNotMatch(reportText, /DECIDED/);
    // HYK-173-push-wire 2R P2-1 -- 축 개수를 손으로 박지 않는다
    // (AXES.length에서 유도, coder-task.md §2-2). 이 시험도 그 수를
    // 손으로 다시 박으면 AXES가 늘 때마다 또 깨지므로, AXES.length를
    // 그대로 읽어 기대값을 만든다.
    assert.match(
      reportText,
      new RegExp(
        `없음 -- 열려 있는 이상이 없습니다\\(${AXES.length}축 전부 정상 또는 관측 대상 없음\\)`,
      ),
    );
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

test("reach step failure (unwritable notifyDir) does not throw and does not stop the base watch-run contract (log+alive record still written) (1/1)", () => {
  const watchDir = tmpWatchDir();
  try {
    // notifyDir points at a path that a bogus mkdirFn injection will reject.
    const result = runWatchOnce({
      repoRoot: SYNTHETIC_ROOT,
      watchDir,
      now: NOW_MS,
      execFn: () => idleAbandonedExec(),
      notifyDir: join(watchDir, "받는함-실패"),
      mkdirFn: (p, opts) => {
        if (String(p).includes("받는함-실패"))
          throw new Error("simulated EACCES");
        fs.mkdirSync(p, opts);
      },
    });
    assert.equal(result.reachResult.failed, true);
    assert.match(result.reachResult.message, /simulated EACCES/);
    assert.ok(
      fs.existsSync(result.logPath),
      "watch.log must still exist despite reach failure",
    );
    assert.ok(
      fs.existsSync(result.aliveRecordPath),
      "last-run.json must still exist despite reach failure",
    );
  } finally {
    fs.rmSync(dirname(watchDir), { recursive: true, force: true });
  }
});

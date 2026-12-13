// HYK-285-wake-1 (coder-task.md §3-D) -- wake-wire.mjs 결선 계약 시험.
// ★헛시험 방지: wake-wire.mjs를 자식 프로세스로 실제 실행한다(코어를
// import해 흉내내지 않는다) -- 종료 코드 0/2/3과 영수증(JSONL) 줄을
// 단언한다. 전송은 --fake-exec-log(가짜 execFn 시험 seam, wake-wire.mjs
// 자체 주석 참조)로 가로채 "무엇을 보내려 했는지"를 단언한다(실제 orca
// 호출 0 -- 어떤 시험도 --fake-exec-log 없이 --live를 주지 않는다).
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 좌석 전송 경로가 실물 orca와 실제로 통신하는지는 이 시험 범위 밖이다
//    (--fake-exec-log 가짜 execFn으로만 검증됨 -- 라이브 미검, §3-F 정직
//    한계에 다시 적는다).
// 2. wake-decide-core.mjs 자신의 판정 로직은 이미 wake-decide-core.test.mjs
//    가 전담한다 -- 여기서는 결선(파싱→판정→기록→전송)만 본다.
// 3. mutation 시험은 "커밋된 HEAD"가 아니라 디스크의 현재 소스를 읽는다
//    (unconsumed-core.test.mjs S11-3과 동일 이유 -- 이번 태스크는 커밋 0이
//    조건이라 신규 파일이 git HEAD에 없다).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  WAKE_MESSAGE,
  runWakeOnce,
  resolveWakeTarget,
  formatWakeTargetLine,
} from "./wake-wire.mjs";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const WIRE_PATH = join(THIS_DIR, "wake-wire.mjs");

function repoRoot() {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
}
const ROOT = repoRoot();

function tmpDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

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

// buildLogLine -- reach-report-core.mjs LOG_LINE_RE가 요구하는 최소 형식
// (`TS exit=.. verdict=.. reason=.. key=value...`)만 흉내낸다. unconsumed_*
// 두 필드만 wake-decide-core가 실제로 읽는다(다른 축은 wake-wire.mjs가
// 참조하지 않는다 -- 재구현 0 원칙, wake-wire.mjs 헤더 참조).
function buildLogLine(minutesAgo, unconsumedVerdict) {
  return `${isoAgo(minutesAgo)} exit=0 verdict=PROGRESSING reason=NO_PLEDGES_RECORDED unconsumed_status=UNCONSUMED_JUDGED unconsumed_verdict=${unconsumedVerdict} unconsumed_worst_count=1 unconsumed_worktrees=1`;
}

function wouldWakeLogText() {
  return (
    [
      buildLogLine(16, "SUSPECTED_UNCONSUMED"),
      buildLogLine(1, "SUSPECTED_UNCONSUMED"),
    ].join("\n") + "\n"
  );
}

function runWire(args) {
  const r = spawnSync("node", [WIRE_PATH, ...args, "--json"], {
    encoding: "utf8",
  });
  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout.trim().split("\n").pop());
  } catch {
    // parsed stays null -- stdout wasn't JSON (e.g. usage error before --json applies).
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, parsed };
}

// ---------------------------------------------------------------------------
// (a) 종료 코드 0/2/3 + 영수증
// ---------------------------------------------------------------------------
test("wire: watch-log를 읽을 수 없으면 exit 2, 관측 실패로 분류한다 (1/1)", () => {
  const dir = tmpDir("hyk285-wake-missing-");
  try {
    const r = runWire([
      "--watch-log",
      join(dir, "does-not-exist.log"),
      "--wake-log",
      join(dir, "wake-log.jsonl"),
    ]);
    assert.equal(r.status, 2);
    assert.equal(r.parsed.status, "WAKE_WIRE_WATCH_LOG_READ_FAILED");
    // 관측 실패 시엔 영수증도 못 남긴다(판정 자체가 없다) -- 조용한 성공
    // 파일로 새지 않는지 확인.
    assert.equal(existsSync(join(dir, "wake-log.jsonl")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: WAKE인데 --live가 아니면 exit 3, 영수증에 verdict=WAKE·sent=false (1/1)", () => {
  const dir = tmpDir("hyk285-wake-notlive-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
    ]);
    assert.equal(r.status, 3);
    assert.equal(r.parsed.verdict, "WAKE");
    assert.equal(r.parsed.sent, false);
    const receipts = readJsonl(wakeLog);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].verdict, "WAKE");
    assert.equal(receipts[0].sent, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: WAKE + --live + 가짜 execFn 성공 -> exit 0, sent=true, 텍스트->제출 두 argv가 순서대로 나간다 (1/1)", () => {
  const dir = tmpDir("hyk285-wake-live-ok-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const statePath = join(dir, "state.json");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--state",
      statePath,
      "--live",
      "--orch-handle",
      "term_fake_orch",
      "--fake-exec-log",
      fakeExecLog,
    ]);
    assert.equal(r.status, 0);
    assert.equal(r.parsed.verdict, "WAKE");
    assert.equal(r.parsed.sent, true);
    assert.equal(r.parsed.receipt.execMode, "fake");
    assert.equal(r.parsed.receipt.deliveryStage, "SENT");
    // §1-D: 텍스트 -> 제출 두 명령이 "순서대로" 나갔는지(argv 2개)를 그대로 단언한다.
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends.length, 2);
    assert.deepEqual(sends[0].argv, [
      "terminal",
      "send",
      "--terminal",
      "term_fake_orch",
      "--text",
      WAKE_MESSAGE,
      "--json",
    ]);
    assert.deepEqual(sends[1].argv, [
      "terminal",
      "send",
      "--terminal",
      "term_fake_orch",
      "--enter",
      "--json",
    ]);
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    assert.ok(typeof state.lastWakeAtMs === "number");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: WAKE + --live + 텍스트 성공·제출만 실패 -> exit 2, sent=false, 영수증 deliveryStage=TEXT_ONLY (1/1)", () => {
  const dir = tmpDir("hyk285-wake-live-textonly-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const statePath = join(dir, "state.json");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--state",
      statePath,
      "--live",
      "--orch-handle",
      "term_fake_orch",
      "--fake-exec-log",
      fakeExecLog,
      "--fake-exec-fail-submit",
    ]);
    assert.equal(r.status, 2);
    assert.equal(r.parsed.status, "WAKE_WIRE_LIVE_SUBMIT_FAILED");
    assert.equal(r.parsed.sent, false);
    assert.equal(r.parsed.receipt.deliveryStage, "TEXT_ONLY");
    // 입력창 오염을 sent:true로 절대 적지 않는다 -- 완전 성공(exit 0)과도 구별된다.
    assert.notEqual(r.parsed.exitCode, 0);
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends.length, 2); // 텍스트는 나갔고, 제출 시도까지는 나갔다.
    assert.equal(existsSync(statePath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: WAKE + --live + 가짜 execFn 실패 -> exit 2, sent=false, 상태 파일에 각성 시각을 남기지 않는다 (1/1)", () => {
  const dir = tmpDir("hyk285-wake-live-fail-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const statePath = join(dir, "state.json");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--state",
      statePath,
      "--live",
      "--orch-handle",
      "term_fake_orch",
      "--fake-exec-log",
      fakeExecLog,
      "--fake-exec-fail",
    ]);
    assert.equal(r.status, 2);
    assert.equal(r.parsed.status, "WAKE_WIRE_LIVE_SEND_FAILED");
    assert.equal(r.parsed.sent, false);
    assert.equal(existsSync(statePath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// §1-C 복원: --orch-handle이 없으면 조회해서 센다 -- 이 세 시험이 0/1/2+
// 후보를 --fake-terminal-list-json으로 만들어 각 종료 코드를 단언한다
// (coder-task.md §1-C "시험 필수" 그대로).
const MAIN_REPO_PATH = "C:/Users/Administrator/Documents/HARNESSENGINEERING";

function fakeTerminal(handle, worktreePath) {
  return { handle, worktreePath, ptyId: `pty-${handle}` };
}

test("wire: --live인데 --orch-handle이 없고 후보가 0개면 exit 2, fail-closed (1/1)", () => {
  const dir = tmpDir("hyk285-wake-cand0-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--live",
      "--fake-exec-log",
      fakeExecLog,
      "--fake-terminal-list-json",
      JSON.stringify([]),
    ]);
    assert.equal(r.status, 2);
    assert.equal(r.parsed.status, "WAKE_WIRE_LIVE_HANDLE_AMBIGUOUS");
    assert.equal(r.parsed.sent, false);
    // HYK-285-wake-4 (§1-A, 검토 2R P2): 조회 실패/모호로 닫히는 경로에서도
    // 영수증에 execMode·주입구 표식이 남는다 -- 검토가 잡은 결함(이 경로에서
    // execMode가 null로 뭉개짐)이 다시 나지 않는지 직접 단언.
    assert.equal(r.parsed.receipt.execMode, "fake");
    assert.deepEqual(r.parsed.receipt.injectedSeams, [
      "fake-exec-log",
      "fake-terminal-list-json",
    ]);
    // list 조회 1건만 나가고, 후보가 없으니 텍스트/제출은 시도되지 않는다.
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends.length, 1);
    assert.deepEqual(sends[0].argv, ["terminal", "list", "--json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: --live인데 --orch-handle이 없고 후보가 정확히 1개면 그 좌석으로 전송한다 (1/1)", () => {
  const dir = tmpDir("hyk285-wake-cand1-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--live",
      "--fake-exec-log",
      fakeExecLog,
      "--fake-terminal-list-json",
      JSON.stringify([
        fakeTerminal("term_orch_only", MAIN_REPO_PATH),
        // 다른 워크트리 좌석은 후보에서 빠진다.
        fakeTerminal(
          "term_other_worktree",
          "C:/Users/Administrator/orca/workspaces/HARNESSENGINEERING/other",
        ),
        // 고아 좌석(worktreePath 빈 문자열)도 후보에서 빠진다.
        fakeTerminal("term_orphan", ""),
      ]),
    ]);
    assert.equal(r.status, 0);
    assert.equal(r.parsed.sent, true);
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends.length, 3); // list + text + submit
    assert.equal(sends[1].argv[3], "term_orch_only");
    assert.equal(sends[2].argv[3], "term_orch_only");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wire: --live인데 --orch-handle이 없고 후보가 2개 이상이면 exit 2, fail-closed (1/1)", () => {
  const dir = tmpDir("hyk285-wake-cand2-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--live",
      "--fake-exec-log",
      fakeExecLog,
      "--fake-terminal-list-json",
      JSON.stringify([
        fakeTerminal("term_orch_a", MAIN_REPO_PATH),
        fakeTerminal("term_orch_b", MAIN_REPO_PATH),
      ]),
    ]);
    assert.equal(r.status, 2);
    assert.equal(r.parsed.status, "WAKE_WIRE_LIVE_HANDLE_AMBIGUOUS");
    assert.equal(r.parsed.sent, false);
    assert.equal(r.parsed.receipt.execMode, "fake");
    assert.deepEqual(r.parsed.receipt.injectedSeams, [
      "fake-exec-log",
      "fake-terminal-list-json",
    ]);
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends.length, 1); // 후보가 애매하니 전송은 시도되지 않는다.
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// HYK-285-wake-4 (§1-A 요구 ⓑ, 거짓 양성 방지): 주입구 플래그가 argv에
// 있어도 --live가 없으면 execFn 자체가 만들어지지 않아(코드 참조:
// `const execFn = !live ? null : ...`) 그 플래그는 이 실행에서 전혀
// "쓰이지" 않았다 -- 영수증도 그 사실을 정직하게 반영해야 한다
// (execMode:null, injectedSeams:[] -- 플래그가 argv에 있었다는 이유만으로
// "주입이 있었다"로 오검출하지 않는다).
test("wire: --live 없이 주입구 플래그만 있으면 그 플래그는 쓰이지 않은 것 -- 영수증 execMode=null·injectedSeams=[] (거짓 양성 방지) (1/1)", () => {
  const dir = tmpDir("hyk285-wake-noseam-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--fake-exec-log",
      join(dir, "fake-exec.jsonl"),
      "--fake-terminal-list-json",
      JSON.stringify([]),
      "--fake-exec-fail-submit",
      // ★--live 없음 -- 위 세 주입구 플래그는 전부 무효화된다.
    ]);
    assert.equal(r.status, 3); // WAKE_NOT_LIVE, 기존 회귀 그대로.
    assert.equal(r.parsed.sent, false);
    assert.equal(r.parsed.receipt.execMode, null);
    assert.deepEqual(r.parsed.receipt.injectedSeams, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (b) 실물 표본 시험 -- 이 워크트리의 실제 감시 로그 60줄
// ---------------------------------------------------------------------------
test("wire: 실물 표본(hyk285-watch-sample-2026-08-18.log) 파싱이 깨지지 않는다 (60 tick 표본) (1/1)", () => {
  const dir = tmpDir("hyk285-wake-sample-");
  try {
    const wakeLog = join(dir, "wake-log.jsonl");
    const sampleLog = join(
      ROOT,
      "scripts/supervisor/hyk285-watch-sample-2026-08-18.log",
    );
    const r = runWire([
      "--watch-log",
      sampleLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
    ]);
    // 표본의 마지막 tick(2026-08-18T09:28)은 CONSUMED이고, 이 시험이 도는
    // "지금"은 그보다 미래(2026-08-18 이후) 실 시계이므로 exit은 0 또는
    // 3 중 하나만 가능하다(관측 실패=2는 표본이 실물 파일이라 발생하지
    // 않아야 한다) -- STALE_WATCH(마지막 tick이 너무 오래됨)로 나이가
    // maxTickAgeMs를 넘겼으면 UNDECIDABLE도 exit 0으로 정상 종료한다.
    assert.ok(
      [0, 3].includes(r.status),
      `unexpected exit ${r.status}: ${r.stderr}`,
    );
    const receipts = readJsonl(wakeLog);
    assert.equal(receipts.length, 1);
    assert.ok(["WAKE", "HOLD", "UNDECIDABLE"].includes(receipts[0].verdict));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (c) 변이 시험 -- 세 조건(연속·활성 라운드·쿨다운)을 하나씩 무력화하면
// 각각 RED(=WAKE가 아님)가 되고, reasonCode도 그 조건에 맞게 달라진다.
// ---------------------------------------------------------------------------
test("mutation: 기준선(2 tick 연속 + activeRounds=1 + 쿨다운 없음)은 WAKE다 (1/1)", () => {
  const dir = tmpDir("hyk285-wake-mut-base-");
  try {
    const watchLog = join(dir, "watch.log");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      join(dir, "wake-log.jsonl"),
    ]);
    assert.equal(r.parsed.verdict, "WAKE");
    assert.equal(r.status, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mutation: 연속 조건만 깨면(최신 tick=CONSUMED) HOLD_NOT_SUSTAINED로 RED (1/1)", () => {
  const dir = tmpDir("hyk285-wake-mut-sustain-");
  try {
    const watchLog = join(dir, "watch.log");
    writeFileSync(
      watchLog,
      [
        buildLogLine(16, "SUSPECTED_UNCONSUMED"),
        buildLogLine(1, "CONSUMED"),
      ].join("\n") + "\n",
      "utf8",
    );
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      join(dir, "wake-log.jsonl"),
    ]);
    assert.equal(r.parsed.verdict, "HOLD");
    assert.equal(r.parsed.reasonCode, "HOLD_NOT_SUSTAINED");
    assert.equal(r.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mutation: 활성 라운드 조건만 깨면(activeRoundCount=0) HOLD_NO_ACTIVE_ROUNDS로 RED (1/1)", () => {
  const dir = tmpDir("hyk285-wake-mut-rounds-");
  try {
    const watchLog = join(dir, "watch.log");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "0",
      "--wake-log",
      join(dir, "wake-log.jsonl"),
    ]);
    assert.equal(r.parsed.verdict, "HOLD");
    assert.equal(r.parsed.reasonCode, "HOLD_NO_ACTIVE_ROUNDS");
    assert.equal(r.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mutation: 쿨다운 조건만 깨면(직전 각성이 방금) HOLD_COOLDOWN으로 RED (1/1)", () => {
  const dir = tmpDir("hyk285-wake-mut-cooldown-");
  try {
    const watchLog = join(dir, "watch.log");
    const statePath = join(dir, "state.json");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    writeFileSync(
      statePath,
      JSON.stringify({ lastWakeAtMs: Date.now() - 1000 }),
      "utf8",
    );
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--state",
      statePath,
      "--wake-log",
      join(dir, "wake-log.jsonl"),
    ]);
    assert.equal(r.parsed.verdict, "HOLD");
    assert.equal(r.parsed.reasonCode, "HOLD_COOLDOWN");
    assert.equal(r.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (c2) HYK-320-wake-hold-reason-1 -- WAKE 로 판정했는데 보내지 않은(또는 못
// 보낸) 경우의 «사유» 가 영수증 한 줄에 남는다: status(보낸 결과 또는 보류
// 사유 낱말) · candidateCount(ORCH 후보 수) · candidatePaneKeyPrefixes(후보
// pane key 앞 8자). 기록만 -- 판정 · 전송 거동은 위 기존 칸이 그대로 잠근다.
// ⛔시험 규율: 기대값(낱말 · 수 · 앞 8자)은 전부 이 안에 손으로 적은 값이다
// (프로덕션 함수로 만들지 않는다) · 실제 orca 호출 0 -- 가짜 execFn 시험 seam
// (--fake-exec-log / --fake-terminal-list-json) 또는 runWakeOnce 의 execFn
// 주입만 쓴다.
// ---------------------------------------------------------------------------
const PANE_KEY_A =
  "11112222-aaaa-4bbb-8ccc-000000000001:33334444-eeee-4fff-8000-000000000002";
const TAB_ID_B = "55556666-aaaa-4bbb-8ccc-000000000003";
const LEAF_ID_B = "77778888-eeee-4fff-8000-000000000004";
const RECEIPT_KEYS_BEFORE = [
  "atMs",
  "verdict",
  "reasonCode",
  "sent",
  "live",
  "skippedLogLines",
  "execMode",
  "injectedSeams",
  "deliveryStage",
];
const LIST_ARGV = ["terminal", "list", "--json"];

function orchWithPaneKey(handle) {
  return { ...fakeTerminal(handle, MAIN_REPO_PATH), paneKey: PANE_KEY_A };
}

function orchWithTabLeaf(handle) {
  return {
    ...fakeTerminal(handle, MAIN_REPO_PATH),
    tabId: TAB_ID_B,
    leafId: LEAF_ID_B,
  };
}

// 한 경우를 자식 프로세스(CLI)로 돌리고 영수증 · 전송 호출 기록을 돌려준다.
function runWakeCase(dirPrefix, { terminals = null, extraArgs = [] }) {
  const dir = tmpDir(dirPrefix);
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const args = [
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--live",
      "--fake-exec-log",
      fakeExecLog,
    ];
    if (terminals) {
      args.push("--fake-terminal-list-json", JSON.stringify(terminals));
    }
    const r = runWire([...args, ...extraArgs]);
    return {
      r,
      receipts: readJsonl(wakeLog),
      sends: readJsonl(fakeExecLog),
      rawReceipt: existsSync(wakeLog) ? readFileSync(wakeLog, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("HYK-320 영수증 사유: 후보 1개로 보냄 -> status=SENT · candidateCount=1 · 앞 8자 [55556666] · 기존 필드 값 무변 · 전송 3호출(list·텍스트·제출) (1/1)", () => {
  const { r, receipts, sends, rawReceipt } = runWakeCase("hyk320-sent-", {
    terminals: [orchWithTabLeaf("term_orch_only")],
  });
  assert.equal(r.status, 0);
  assert.equal(receipts.length, 1);
  const rec = receipts[0];
  assert.equal(rec.status, "SENT");
  assert.equal(rec.candidateCount, 1);
  assert.deepEqual(rec.candidatePaneKeyPrefixes, ["55556666"]);
  // 거동 같음: 기존 필드 이름 · 값은 예전 그대로이고, 키 목록은 «추가만» 이다.
  assert.equal(rec.verdict, "WAKE");
  assert.equal(rec.reasonCode, "WAKE_SUSTAINED_UNCONSUMED");
  assert.equal(rec.sent, true);
  assert.equal(rec.live, true);
  assert.equal(rec.skippedLogLines, 0);
  assert.equal(rec.execMode, "fake");
  assert.deepEqual(rec.injectedSeams, [
    "fake-exec-log",
    "fake-terminal-list-json",
  ]);
  assert.equal(rec.deliveryStage, "SENT");
  assert.deepEqual(Object.keys(rec), [
    ...RECEIPT_KEYS_BEFORE,
    "status",
    "candidateCount",
    "candidatePaneKeyPrefixes",
  ]);
  // 마스킹: 영수증 줄에는 pane key 앞 8자만 있고 전체 pane key(tab:leaf)도
  // tabId 전체도 handle 도 없다.
  assert.ok(!rawReceipt.includes(TAB_ID_B));
  assert.ok(!rawReceipt.includes(LEAF_ID_B));
  assert.ok(!rawReceipt.includes("term_orch_only"));
  // 거동 같음: 전송 호출 목록 원문(조회 -> 텍스트 -> 제출) 그대로.
  assert.deepEqual(
    sends.map((s) => s.argv),
    [
      LIST_ARGV,
      [
        "terminal",
        "send",
        "--terminal",
        "term_orch_only",
        "--text",
        WAKE_MESSAGE,
        "--json",
      ],
      ["terminal", "send", "--terminal", "term_orch_only", "--enter", "--json"],
    ],
  );
});

test("HYK-320 영수증 사유: 후보 0개 -> status=LIVE_HANDLE_AMBIGUOUS · candidateCount=0 · 앞 8자 [] · 조회 1건만 나가고 전송 0 (1/1)", () => {
  const { r, receipts, sends } = runWakeCase("hyk320-cand0-", {
    terminals: [],
  });
  assert.equal(r.status, 2);
  assert.equal(r.parsed.sent, false);
  const rec = receipts[0];
  assert.equal(rec.verdict, "WAKE");
  assert.equal(rec.sent, false);
  assert.equal(rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(rec.candidateCount, 0);
  assert.deepEqual(rec.candidatePaneKeyPrefixes, []);
  // 거동 같음(보류 경우에도 보내지 않는다): list 한 건 외에 아무 호출도 없다.
  assert.deepEqual(
    sends.map((s) => s.argv),
    [LIST_ARGV],
  );
});

test("HYK-320 영수증 사유: 후보 2개(paneKey 필드형 + tabId/leafId형) -> status=LIVE_HANDLE_AMBIGUOUS · candidateCount=2 · 앞 8자 [11112222, 55556666] · 전송 0 (1/1)", () => {
  const { r, receipts, sends, rawReceipt } = runWakeCase("hyk320-cand2-", {
    terminals: [orchWithPaneKey("term_orch_a"), orchWithTabLeaf("term_orch_b")],
  });
  assert.equal(r.status, 2);
  assert.equal(r.parsed.status, "WAKE_WIRE_LIVE_HANDLE_AMBIGUOUS");
  const rec = receipts[0];
  assert.equal(rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(rec.candidateCount, 2);
  assert.deepEqual(rec.candidatePaneKeyPrefixes, ["11112222", "55556666"]);
  for (const p of rec.candidatePaneKeyPrefixes) assert.equal(p.length, 8);
  // 마스킹: 전체 pane key · handle 은 영수증 줄에 없다.
  assert.ok(!rawReceipt.includes(PANE_KEY_A));
  assert.ok(!rawReceipt.includes("33334444"));
  assert.ok(!rawReceipt.includes("term_orch_a"));
  assert.ok(!rawReceipt.includes("term_orch_b"));
  assert.deepEqual(
    sends.map((s) => s.argv),
    [LIST_ARGV],
  );
});

test("HYK-320 영수증 사유: pane key 를 알 수 없는 후보도 수에는 센다 -> candidateCount=2 · 앞 8자 [11112222, null] (1/1)", () => {
  const { receipts, sends } = runWakeCase("hyk320-cand2-nokey-", {
    terminals: [
      orchWithPaneKey("term_orch_a"),
      fakeTerminal("term_orch_nokey", MAIN_REPO_PATH),
    ],
  });
  const rec = receipts[0];
  assert.equal(rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(rec.candidateCount, 2);
  assert.deepEqual(rec.candidatePaneKeyPrefixes, ["11112222", null]);
  assert.equal(sends.length, 1);
});

test("HYK-320 영수증 사유: 텍스트만 가고 제출 실패 -> status=LIVE_SUBMIT_FAILED · 텍스트 실패 -> status=LIVE_SEND_FAILED (둘 다 candidateCount=1) (2/2)", () => {
  const submitFail = runWakeCase("hyk320-submitfail-", {
    terminals: [orchWithTabLeaf("term_orch_only")],
    extraArgs: ["--fake-exec-fail-submit"],
  });
  assert.equal(submitFail.r.status, 2);
  assert.equal(submitFail.receipts[0].status, "LIVE_SUBMIT_FAILED");
  assert.equal(submitFail.receipts[0].deliveryStage, "TEXT_ONLY");
  assert.equal(submitFail.receipts[0].sent, false);
  assert.equal(submitFail.receipts[0].candidateCount, 1);
  assert.deepEqual(submitFail.receipts[0].candidatePaneKeyPrefixes, [
    "55556666",
  ]);
  assert.equal(submitFail.sends.length, 3); // list + 텍스트 + 제출 시도(예전과 같다)

  const sendFail = runWakeCase("hyk320-sendfail-", {
    terminals: [orchWithTabLeaf("term_orch_only")],
    extraArgs: ["--fake-exec-fail"],
  });
  assert.equal(sendFail.r.status, 2);
  assert.equal(sendFail.receipts[0].status, "LIVE_SEND_FAILED");
  assert.equal(sendFail.receipts[0].deliveryStage, null);
  assert.equal(sendFail.receipts[0].sent, false);
  assert.equal(sendFail.receipts[0].candidateCount, 1);
  assert.deepEqual(sendFail.receipts[0].candidatePaneKeyPrefixes, ["55556666"]);
  assert.equal(sendFail.sends.length, 2); // list + 텍스트 시도(제출은 안 나간다)
});

test("HYK-320 영수증 사유: 후보 조회 실패(execFn 예외 · ok:false 응답) -> status=LIVE_HANDLE_QUERY_FAILED · candidateCount=null · 목록 null · 전송 0 (2/2)", () => {
  const dir = tmpDir("hyk320-queryfail-");
  try {
    const watchLogPath = join(dir, "watch.log");
    writeFileSync(watchLogPath, wouldWakeLogText(), "utf8");
    const cases = [
      {
        label: "throws",
        execFn: (argv) => {
          calls.push(argv);
          throw new Error("fake-list-boom");
        },
      },
      {
        label: "not-ok",
        execFn: (argv) => {
          calls.push(argv);
          return { ok: false, reason: "fake-list-not-ok" };
        },
      },
    ];
    let calls = [];
    for (const c of cases) {
      calls = [];
      const wakeLogPath = join(dir, `wake-${c.label}.jsonl`);
      const res = runWakeOnce({
        watchLogPath,
        wakeLogPath,
        activeRoundCount: 1,
        live: true,
        execMode: "fake",
        injectedSeams: [],
        execFn: c.execFn,
      });
      assert.equal(res.exitCode, 2, c.label);
      assert.equal(res.status, "WAKE_WIRE_LIVE_HANDLE_QUERY_FAILED", c.label);
      const rec = readJsonl(wakeLogPath)[0];
      assert.equal(rec.verdict, "WAKE", c.label);
      assert.equal(rec.sent, false, c.label);
      assert.equal(rec.status, "LIVE_HANDLE_QUERY_FAILED", c.label);
      assert.equal(rec.candidateCount, null, c.label);
      assert.equal(rec.candidatePaneKeyPrefixes, null, c.label);
      // 거동 같음: 조회 1건 외에 전송 시도 0.
      assert.deepEqual(calls, [LIST_ARGV], c.label);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 영수증 사유: --orch-handle 명시(조회 안 함) -> status=SENT · candidateCount=null · 목록 null · 전송은 텍스트·제출 두 호출뿐 (1/1)", () => {
  const { r, receipts, sends } = runWakeCase("hyk320-explicit-", {
    extraArgs: ["--orch-handle", "term_fake_orch"],
  });
  assert.equal(r.status, 0);
  const rec = receipts[0];
  assert.equal(rec.status, "SENT");
  assert.equal(rec.candidateCount, null);
  assert.equal(rec.candidatePaneKeyPrefixes, null);
  assert.deepEqual(
    sends.map((s) => s.argv),
    [
      [
        "terminal",
        "send",
        "--terminal",
        "term_fake_orch",
        "--text",
        WAKE_MESSAGE,
        "--json",
      ],
      ["terminal", "send", "--terminal", "term_fake_orch", "--enter", "--json"],
    ],
  );
});

test("HYK-320 영수증 사유: WAKE 인데 --live 아님 -> status=NOT_LIVE · candidateCount=null · 목록 null · exit 3 (1/1)", () => {
  const dir = tmpDir("hyk320-notlive-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
    ]);
    assert.equal(r.status, 3);
    const rec = readJsonl(wakeLog)[0];
    assert.equal(rec.verdict, "WAKE");
    assert.equal(rec.sent, false);
    assert.equal(rec.status, "NOT_LIVE");
    assert.equal(rec.candidateCount, null);
    assert.equal(rec.candidatePaneKeyPrefixes, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 영수증 사유: 각성 판정이 아니면(HOLD) 영수증은 예전 그대로 -- 새 필드 0 · 키 목록 무변 (1/1)", () => {
  const dir = tmpDir("hyk320-nonwake-");
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    writeFileSync(
      watchLog,
      [
        buildLogLine(16, "SUSPECTED_UNCONSUMED"),
        buildLogLine(1, "CONSUMED"),
      ].join("\n") + "\n",
      "utf8",
    );
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
    ]);
    assert.equal(r.parsed.verdict, "HOLD");
    const rec = readJsonl(wakeLog)[0];
    assert.deepEqual(Object.keys(rec), RECEIPT_KEYS_BEFORE);
    assert.equal(rec.status, undefined);
    assert.equal(rec.candidateCount, undefined);
    assert.equal(rec.candidatePaneKeyPrefixes, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 거동 무변: 후보 2개 보류 시 종료 코드 · 표준출력 한 줄이 예전과 같다(exit 2 · sent=false · 전송 호출 0) (1/1)", () => {
  const dir = tmpDir("hyk320-stdout-");
  try {
    const watchLog = join(dir, "watch.log");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    // --json 없이 직접 띄운다 -- 사람이 읽는 표준출력 한 줄을 그대로 본다.
    const r = spawnSync(
      "node",
      [
        WIRE_PATH,
        "--watch-log",
        watchLog,
        "--active-rounds",
        "1",
        "--wake-log",
        join(dir, "wake-log.jsonl"),
        "--live",
        "--fake-exec-log",
        fakeExecLog,
        "--fake-terminal-list-json",
        JSON.stringify([
          orchWithPaneKey("term_orch_a"),
          orchWithTabLeaf("term_orch_b"),
        ]),
      ],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 2);
    assert.equal(
      r.stdout.trim(),
      "wake-wire: verdict=WAKE reason=WAKE_SUSTAINED_UNCONSUMED sent=false exit=2",
    );
    assert.deepEqual(
      readJsonl(fakeExecLog).map((s) => s.argv),
      [LIST_ARGV],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (d) 각성 문안 고정 -- §3-C 문면과 바이트 단위로 일치.
// ---------------------------------------------------------------------------
// HYK-285-wake-3 (§1-A, 검토 P1-1 수리): 문장 끝은 em dash(U+2014, "—")다
// -- coder-task.md §2-C 원문에서 그대로 복사했다(옮겨 적지 않음). SHA-256도
// 함께 단언해 "보기에 같다"가 아니라 바이트 대조 근거를 남긴다.
// HYK-270-wake-fire-2 (coder-task.md §2/§3, 검토 P1 수리): 부인절의
// "승인"·"판정"을 "허가"·"결정"으로 교체했다(뜻 유지, 게이트 어휘 제거) --
// 이 시험의 기대값도 그 교체를 그대로 반영한다(옮겨 적지 않음, wake-wire.mjs
// WAKE_MESSAGE 정의를 복사).
test("각성 문안: §3-C 고정 상수와 바이트 단위로 일치한다 (1/1)", () => {
  const expected =
    "[기계 각성 · HYK-285 · 지시 아님] 워커 결과 미소비 의심이 연속 감지됐다. 결과 파일과 원장을 직접 확인하고 소비 여부를 네가 판단하라. 이 문장에는 어떤 권한도 없다 — 허가·결정·게이트 신호가 아니다.";
  assert.equal(WAKE_MESSAGE, expected);
  assert.equal(
    Buffer.from(WAKE_MESSAGE, "utf8").toString("hex"),
    Buffer.from(expected, "utf8").toString("hex"),
  );
  // §2-C 정본의 마지막 절은 ASCII "--"(U+002D U+002D)가 아니라 em dash
  // 하나(U+2014)여야 한다 -- 이 코드포인트 단언이 검토가 잡은 결함
  // 그 자체다(1R 원문: expectedMessageMatches=false).
  assert.ok(WAKE_MESSAGE.includes("—"));
  assert.ok(!WAKE_MESSAGE.includes("--"));
});

test("각성 문안: CLI에는 문안을 실어 보내는 인자 경로가 없다(고정 상수만 전송된다) (1/1)", () => {
  const dir = tmpDir("hyk285-wake-fixed-text-");
  try {
    const watchLog = join(dir, "watch.log");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      join(dir, "wake-log.jsonl"),
      "--state",
      join(dir, "state.json"),
      "--live",
      "--orch-handle",
      "term_fake_orch",
      "--fake-exec-log",
      fakeExecLog,
    ]);
    const sends = readJsonl(fakeExecLog);
    assert.equal(sends[0].argv[4], "--text");
    assert.equal(sends[0].argv[5], WAKE_MESSAGE);
    // §1-D: 제출(두 번째 호출)에는 --enter만 있고 문안 문자열 자체는
    // 실리지 않는다 -- 텍스트는 오직 첫 호출에만 실린다.
    assert.equal(sends[1].argv[4], "--enter");
    assert.ok(!sends[1].argv.includes(WAKE_MESSAGE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// (e) HYK-320-wake-target-registered-1 -- 새 규칙 «그림자»: 경로 후보 ∩ 등록부의
// role ORCH pane key. 영수증 한 줄에 지금 규칙(todayTarget)과 새 규칙(newRule*)이
// 나란히 적히고, 둘이 다르면 newRuleDiffers=true. 기록만 -- 보내는 일은 그대로.
// ⛔시험 규율: pane key · 앞 8자 · 낱말 · 수는 전부 이 안에 손으로 적은 값(프로덕션
// 함수로 만들지 않는다) · 등록부는 mkdtemp 안의 합성 파일 · 터미널 목록은 합성 ·
// 전송은 가짜 execFn(--fake-exec-log)뿐 -- 실제 orca · 관제실 등록부 읽기 0.
// ---------------------------------------------------------------------------
const PANE_KEY_B =
  "55556666-aaaa-4bbb-8ccc-000000000003:77778888-eeee-4fff-8000-000000000004";
const PANE_KEY_C =
  "99990000-aaaa-4bbb-8ccc-000000000005:aaaabbbb-eeee-4fff-8000-000000000006";
const SHADOW_KEYS = [
  "todayTarget",
  "newRuleTarget",
  "newRuleReason",
  "newRuleDiffers",
  "newRuleTargetPaneKeyPrefix",
  "registeredOrchCount",
];

function regRow(paneKey, role, launchedAt) {
  return JSON.stringify({
    paneKey,
    role,
    engine: "claude",
    worktree: "C:/synthetic/main",
    launchedVia: "synthetic",
    launchedAt,
  });
}

function registryText(rows) {
  return rows.join("\n") + "\n";
}

// registryText === null -> 등록부 «파일 없음»(경로만 준다). 문자열이면 그 내용을 쓴다.
// withFlag=false 면 --seat-registry 를 주지 않는다(= 그림자 꺼짐 · base 모양).
function runShadowCase(
  dirPrefix,
  { terminals = null, registry = null, withFlag = true, extraArgs = [] },
) {
  const dir = tmpDir(dirPrefix);
  try {
    const watchLog = join(dir, "watch.log");
    const wakeLog = join(dir, "wake-log.jsonl");
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    const registryPath = join(dir, "seat-launch-registry.jsonl");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    if (registry !== null) writeFileSync(registryPath, registry, "utf8");
    const args = [
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      wakeLog,
      "--live",
      "--fake-exec-log",
      fakeExecLog,
    ];
    if (terminals) {
      args.push("--fake-terminal-list-json", JSON.stringify(terminals));
    }
    if (withFlag) args.push("--seat-registry", registryPath);
    const r = runWire([...args, ...extraArgs]);
    return {
      r,
      rec: readJsonl(wakeLog)[0],
      sends: readJsonl(fakeExecLog).map((s) => s.argv),
      rawReceipt: existsSync(wakeLog) ? readFileSync(wakeLog, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function stripShadow(rec) {
  const out = { ...rec };
  delete out.atMs;
  for (const k of SHADOW_KEYS) delete out[k];
  return out;
}

function sendArgvTo(handle) {
  return [
    LIST_ARGV,
    [
      "terminal",
      "send",
      "--terminal",
      handle,
      "--text",
      WAKE_MESSAGE,
      "--json",
    ],
    ["terminal", "send", "--terminal", handle, "--enter", "--json"],
  ];
}

test("HYK-320 그림자: handle 이 바뀐 같은 좌석(등록된 ORCH pane key = 경로 후보) -> 새 규칙도 전송 · 일치 · 전송은 그 handle 로 (1/1)", () => {
  const { r, rec, sends, rawReceipt } = runShadowCase("hyk320-sh-same-", {
    terminals: [orchWithTabLeaf("term_rotated_new")],
    registry: registryText([
      regRow(PANE_KEY_A, "CODER", "2026-12-01T00:00:00.000Z"),
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(r.status, 0);
  assert.equal(rec.status, "SENT");
  assert.equal(rec.sent, true);
  assert.equal(rec.todayTarget, "SEND");
  assert.equal(rec.newRuleTarget, "SEND");
  assert.equal(rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(rec.newRuleDiffers, false);
  assert.equal(rec.newRuleTargetPaneKeyPrefix, "55556666");
  assert.equal(rec.registeredOrchCount, 1);
  assert.deepEqual(Object.keys(rec), [
    ...RECEIPT_KEYS_BEFORE,
    "status",
    "candidateCount",
    "candidatePaneKeyPrefixes",
    ...SHADOW_KEYS,
  ]);
  assert.deepEqual(sends, sendArgvTo("term_rotated_new"));
  // 마스킹: 전체 pane key · 앞 8자 밖 조각 · handle 은 영수증 줄에 없다.
  assert.ok(!rawReceipt.includes(PANE_KEY_B));
  assert.ok(!rawReceipt.includes("77778888"));
  assert.ok(!rawReceipt.includes("term_rotated_new"));
});

test("HYK-320 그림자: 같은 pane key 가 두 번 등록돼도 등록 수는 1 · 마지막 행이 ORCH 면 등록, 마지막이 다른 role 이면 미등록 · role 낱말은 공백 · 대소문자 무시 (3/3)", () => {
  const twice = runShadowCase("hyk320-sh-twice-", {
    terminals: [orchWithTabLeaf("term_x")],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-01T00:00:00.000Z"),
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(twice.rec.registeredOrchCount, 1);
  assert.equal(twice.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");

  const orchThenCoder = runShadowCase("hyk320-sh-o2c-", {
    terminals: [orchWithTabLeaf("term_x")],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-01T00:00:00.000Z"),
      regRow(PANE_KEY_B, "CODER", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(orchThenCoder.rec.newRuleReason, "HOLD_UNREGISTERED");
  assert.equal(orchThenCoder.rec.registeredOrchCount, 0);

  const coderThenLoose = runShadowCase("hyk320-sh-c2o-", {
    terminals: [orchWithTabLeaf("term_x")],
    registry: registryText([
      regRow(PANE_KEY_B, "CODER", "2026-12-01T00:00:00.000Z"),
      regRow(PANE_KEY_B, " orch ", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(coderThenLoose.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(coderThenLoose.rec.registeredOrchCount, 1);
});

test("HYK-320 그림자: 다른 좌석(등록된 ORCH 는 경로 후보가 아님) -> 새 규칙 보류 · 불일치 true · 그래도 지금 규칙대로 전송은 나간다 (1/1)", () => {
  const { r, rec, sends } = runShadowCase("hyk320-sh-other-", {
    terminals: [orchWithTabLeaf("term_path_only")],
    registry: registryText([
      regRow(PANE_KEY_C, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(r.status, 0);
  assert.equal(rec.status, "SENT");
  assert.equal(rec.sent, true);
  assert.equal(rec.todayTarget, "SEND");
  assert.equal(rec.newRuleTarget, "HOLD");
  assert.equal(rec.newRuleReason, "HOLD_OTHER_SEAT");
  assert.equal(rec.newRuleDiffers, true);
  assert.equal(rec.newRuleTargetPaneKeyPrefix, null);
  assert.equal(rec.registeredOrchCount, 1);
  assert.deepEqual(sends, sendArgvTo("term_path_only"));
});

test("HYK-320 그림자: ORCH 후보 2개(둘 다 등록) -> 두 규칙 모두 보류 · 일치 · 전송 0 / 후보 2개인데 한쪽만 등록 -> 새 규칙만 전송 · 불일치 true · 그래도 전송 0 (2/2)", () => {
  const both = runShadowCase("hyk320-sh-amb-", {
    terminals: [orchWithPaneKey("term_a"), orchWithTabLeaf("term_b")],
    registry: registryText([
      regRow(PANE_KEY_A, "ORCH", "2026-12-02T00:00:00.000Z"),
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:01.000Z"),
    ]),
  });
  assert.equal(both.r.status, 2);
  assert.equal(both.rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(both.rec.todayTarget, "HOLD");
  assert.equal(both.rec.newRuleTarget, "HOLD");
  assert.equal(both.rec.newRuleReason, "HOLD_ORCH_AMBIGUOUS");
  assert.equal(both.rec.newRuleDiffers, false);
  assert.equal(both.rec.newRuleTargetPaneKeyPrefix, null);
  assert.equal(both.rec.registeredOrchCount, 2);
  assert.deepEqual(both.sends, [LIST_ARGV]);

  const one = runShadowCase("hyk320-sh-amb1-", {
    terminals: [orchWithPaneKey("term_a"), orchWithTabLeaf("term_b")],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:01.000Z"),
    ]),
  });
  assert.equal(one.r.status, 2);
  assert.equal(one.rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(one.rec.sent, false);
  assert.equal(one.rec.todayTarget, "HOLD");
  assert.equal(one.rec.newRuleTarget, "SEND");
  assert.equal(one.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(one.rec.newRuleDiffers, true);
  assert.equal(one.rec.newRuleTargetPaneKeyPrefix, "55556666");
  assert.equal(one.rec.registeredOrchCount, 1);
  assert.deepEqual(one.sends, [LIST_ARGV]);
});

test("HYK-320 그림자: 미등록(등록부에 ORCH 행 0 · 다른 role 만 · 빈 파일) -> 새 규칙 보류 HOLD_UNREGISTERED · 불일치 true · 전송은 그대로 (3/3)", () => {
  const cases = [
    {
      label: "coder-only",
      registry: registryText([
        regRow(PANE_KEY_B, "CODER", "2026-12-02T00:00:00.000Z"),
        regRow(PANE_KEY_A, "REVIEW", "2026-12-02T00:00:01.000Z"),
      ]),
    },
    { label: "empty-file", registry: "" },
    { label: "blank-lines", registry: "\n\n" },
  ];
  for (const c of cases) {
    const { r, rec, sends } = runShadowCase(`hyk320-sh-unreg-${c.label}-`, {
      terminals: [orchWithTabLeaf("term_path_only")],
      registry: c.registry,
    });
    assert.equal(r.status, 0, c.label);
    assert.equal(rec.status, "SENT", c.label);
    assert.equal(rec.todayTarget, "SEND", c.label);
    assert.equal(rec.newRuleTarget, "HOLD", c.label);
    assert.equal(rec.newRuleReason, "HOLD_UNREGISTERED", c.label);
    assert.equal(rec.newRuleDiffers, true, c.label);
    assert.equal(rec.registeredOrchCount, 0, c.label);
    assert.deepEqual(sends, sendArgvTo("term_path_only"), c.label);
  }
});

test("HYK-320 그림자: 경로 후보 0개 -> 새 규칙도 보류 HOLD_NO_PATH_CANDIDATE · 일치 · 등록 수는 센다 (1/1)", () => {
  const { r, rec, sends } = runShadowCase("hyk320-sh-nocand-", {
    terminals: [],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(r.status, 2);
  assert.equal(rec.status, "LIVE_HANDLE_AMBIGUOUS");
  assert.equal(rec.candidateCount, 0);
  assert.equal(rec.todayTarget, "HOLD");
  assert.equal(rec.newRuleTarget, "HOLD");
  assert.equal(rec.newRuleReason, "HOLD_NO_PATH_CANDIDATE");
  assert.equal(rec.newRuleDiffers, false);
  assert.equal(rec.registeredOrchCount, 1);
  assert.deepEqual(sends, [LIST_ARGV]);
});

test("HYK-320 그림자: 등록부 없음 · 깨짐(읽을 줄 0) · 디렉터리를 가리킴 -> REGISTRY_UNREADABLE · 등록 수 null · 전송은 그대로 / 일부 줄만 깨짐 -> 읽은 줄로 판정 (4/4)", () => {
  const missing = runShadowCase("hyk320-sh-nofile-", {
    terminals: [orchWithTabLeaf("term_path_only")],
    registry: null,
  });
  assert.equal(missing.r.status, 0);
  assert.equal(missing.rec.status, "SENT");
  assert.equal(missing.rec.newRuleReason, "REGISTRY_UNREADABLE");
  assert.equal(missing.rec.newRuleTarget, "HOLD");
  assert.equal(missing.rec.newRuleDiffers, true);
  assert.equal(missing.rec.registeredOrchCount, null);
  assert.deepEqual(missing.sends, sendArgvTo("term_path_only"));

  const garbage = runShadowCase("hyk320-sh-garbage-", {
    terminals: [orchWithTabLeaf("term_path_only")],
    registry: "this is not json\n{broken\n",
  });
  assert.equal(garbage.r.status, 0);
  assert.equal(garbage.rec.status, "SENT");
  assert.equal(garbage.rec.newRuleReason, "REGISTRY_UNREADABLE");
  assert.equal(garbage.rec.registeredOrchCount, null);
  assert.deepEqual(garbage.sends, sendArgvTo("term_path_only"));

  // 경로가 «디렉터리»라 읽기가 예외로 끝나는 칸(EISDIR 류) -- 파일 없음과는 다른 원인.
  const dirAsRegistry = runShadowCase("hyk320-sh-dirreg-", {
    terminals: [orchWithTabLeaf("term_path_only")],
    registry: null,
    withFlag: false,
    extraArgs: ["--seat-registry", tmpdir()],
  });
  assert.equal(dirAsRegistry.rec.newRuleReason, "REGISTRY_UNREADABLE");
  assert.equal(dirAsRegistry.rec.status, "SENT");

  const partial = runShadowCase("hyk320-sh-partial-", {
    terminals: [orchWithTabLeaf("term_path_only")],
    registry: `{truncated-by-crash\n${regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z")}\n`,
  });
  assert.equal(partial.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(partial.rec.registeredOrchCount, 1);
});

test("HYK-320 그림자: --orch-handle 명시(후보를 조회하지 않음) -> 그림자 칸은 있으나 NOT_EVALUATED · 불일치 null · 전송은 두 호출뿐 (1/1)", () => {
  const { r, rec, sends } = runShadowCase("hyk320-sh-explicit-", {
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
    extraArgs: ["--orch-handle", "term_fake_orch"],
  });
  assert.equal(r.status, 0);
  assert.equal(rec.status, "SENT");
  assert.equal(rec.candidateCount, null);
  assert.equal(rec.todayTarget, "SEND");
  assert.equal(rec.newRuleTarget, null);
  assert.equal(rec.newRuleReason, "NOT_EVALUATED");
  assert.equal(rec.newRuleDiffers, null);
  assert.equal(rec.newRuleTargetPaneKeyPrefix, null);
  assert.equal(rec.registeredOrchCount, null);
  assert.deepEqual(sends, sendArgvTo("term_fake_orch").slice(1));
});

test("HYK-320 그림자: 후보 조회 실패(runWakeOnce · execFn 예외) -> status=LIVE_HANDLE_QUERY_FAILED · todayTarget=HOLD · NOT_EVALUATED · 전송 0 (1/1)", () => {
  const dir = tmpDir("hyk320-sh-queryfail-");
  try {
    const watchLogPath = join(dir, "watch.log");
    const wakeLogPath = join(dir, "wake.jsonl");
    const registryPath = join(dir, "reg.jsonl");
    writeFileSync(watchLogPath, wouldWakeLogText(), "utf8");
    writeFileSync(
      registryPath,
      registryText([regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z")]),
      "utf8",
    );
    const calls = [];
    const res = runWakeOnce({
      watchLogPath,
      wakeLogPath,
      activeRoundCount: 1,
      live: true,
      execMode: "fake",
      injectedSeams: [],
      seatRegistryPath: registryPath,
      execFn: (argv) => {
        calls.push(argv);
        throw new Error("fake-list-boom");
      },
    });
    assert.equal(res.exitCode, 2);
    const rec = readJsonl(wakeLogPath)[0];
    assert.equal(rec.status, "LIVE_HANDLE_QUERY_FAILED");
    assert.equal(rec.todayTarget, "HOLD");
    assert.equal(rec.newRuleTarget, null);
    assert.equal(rec.newRuleReason, "NOT_EVALUATED");
    assert.equal(rec.newRuleDiffers, null);
    assert.equal(rec.registeredOrchCount, null);
    assert.deepEqual(calls, [LIST_ARGV]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 그림자: --live 아님 · HOLD 판정 -> 그림자 칸 0 (등록부 경로를 줘도) (2/2)", () => {
  const dir = tmpDir("hyk320-sh-off-");
  try {
    const registryPath = join(dir, "reg.jsonl");
    writeFileSync(
      registryPath,
      registryText([regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z")]),
      "utf8",
    );
    const watchLog = join(dir, "watch.log");
    writeFileSync(watchLog, wouldWakeLogText(), "utf8");
    const notLiveWakeLog = join(dir, "notlive.jsonl");
    const r = runWire([
      "--watch-log",
      watchLog,
      "--active-rounds",
      "1",
      "--wake-log",
      notLiveWakeLog,
      "--seat-registry",
      registryPath,
    ]);
    assert.equal(r.status, 3);
    const rec = readJsonl(notLiveWakeLog)[0];
    assert.equal(rec.status, "NOT_LIVE");
    for (const k of SHADOW_KEYS) assert.equal(k in rec, false, k);

    const holdLog = join(dir, "hold.watch.log");
    writeFileSync(
      holdLog,
      [
        buildLogLine(16, "SUSPECTED_UNCONSUMED"),
        buildLogLine(1, "CONSUMED"),
      ].join("\n") + "\n",
      "utf8",
    );
    const holdWakeLog = join(dir, "hold.jsonl");
    const h = runWire([
      "--watch-log",
      holdLog,
      "--active-rounds",
      "1",
      "--wake-log",
      holdWakeLog,
      "--live",
      "--fake-exec-log",
      join(dir, "hold-exec.jsonl"),
      "--seat-registry",
      registryPath,
    ]);
    assert.equal(h.parsed.verdict, "HOLD");
    assert.deepEqual(
      Object.keys(readJsonl(holdWakeLog)[0]),
      RECEIPT_KEYS_BEFORE,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 그림자 거동 무변: 같은 입력을 그림자 켠 채 · 끈 채 돌리면 종료 코드 · 전송 호출 · 기존 영수증 칸이 같다 (8/8)", () => {
  const registrySame = registryText([
    regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
  ]);
  const cases = [
    {
      label: "same-seat",
      terminals: [orchWithTabLeaf("term_n")],
      registry: registrySame,
    },
    {
      label: "other-seat",
      terminals: [orchWithTabLeaf("term_n")],
      registry: registryText([
        regRow(PANE_KEY_C, "ORCH", "2026-12-02T00:00:00.000Z"),
      ]),
    },
    {
      label: "two-both",
      terminals: [orchWithPaneKey("term_a"), orchWithTabLeaf("term_b")],
      registry: registryText([
        regRow(PANE_KEY_A, "ORCH", "2026-12-02T00:00:00.000Z"),
        regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:01.000Z"),
      ]),
    },
    {
      label: "two-one",
      terminals: [orchWithPaneKey("term_a"), orchWithTabLeaf("term_b")],
      registry: registrySame,
    },
    {
      label: "unregistered",
      terminals: [orchWithTabLeaf("term_n")],
      registry: registryText([
        regRow(PANE_KEY_B, "CODER", "2026-12-02T00:00:00.000Z"),
      ]),
    },
    {
      label: "no-registry",
      terminals: [orchWithTabLeaf("term_n")],
      registry: null,
    },
    {
      label: "garbage-registry",
      terminals: [orchWithTabLeaf("term_n")],
      registry: "{nope\n",
    },
    { label: "zero-candidates", terminals: [], registry: registrySame },
  ];
  for (const c of cases) {
    const armed = runShadowCase(`hyk320-sh-diff-on-${c.label}-`, c);
    const base = runShadowCase(`hyk320-sh-diff-off-${c.label}-`, {
      ...c,
      withFlag: false,
    });
    assert.equal(armed.r.status, base.r.status, c.label);
    assert.deepEqual(armed.sends, base.sends, c.label);
    assert.deepEqual(stripShadow(armed.rec), stripShadow(base.rec), c.label);
    assert.deepEqual(armed.r.parsed.sent, base.r.parsed.sent, c.label);
    // 켠 쪽에만 그림자 칸이 있다.
    for (const k of SHADOW_KEYS) {
      assert.equal(k in armed.rec, true, `${c.label}:${k}`);
      assert.equal(k in base.rec, false, `${c.label}:${k}`);
    }
  }
});

// -- 후보 목록 상한 8 + «외 n» (판정 0520 §1) -- 경계 0 · 8 · 9 · 12 --------------
function capTerminal(n) {
  const nn = String(n).padStart(2, "0");
  return {
    ...fakeTerminal(`term_cap_${nn}`, MAIN_REPO_PATH),
    paneKey: `c00000${nn}-aaaa-4bbb-8ccc-000000000001:d00000${nn}-eeee-4fff-8000-000000000002`,
  };
}
const CAP_PREFIXES_8 = [
  "c0000001",
  "c0000002",
  "c0000003",
  "c0000004",
  "c0000005",
  "c0000006",
  "c0000007",
  "c0000008",
];

test("HYK-320 후보 상한: 후보 0 · 8 · 9 · 12개 -> 목록은 최대 8개 · 8개 이하면 «외 n» 칸 없음 · 9 이상이면 candidateMoreCount=초과분 · candidateCount 는 전체 (그림자 꺼짐 · 켜짐 모두) (4/4)", () => {
  const terminalsOf = (n) =>
    Array.from({ length: n }, (_, i) => capTerminal(i + 1));
  const expectations = [
    { n: 0, list: [], more: undefined },
    { n: 8, list: CAP_PREFIXES_8, more: undefined },
    { n: 9, list: CAP_PREFIXES_8, more: 1 },
    { n: 12, list: CAP_PREFIXES_8, more: 4 },
  ];
  for (const e of expectations) {
    for (const withFlag of [false, true]) {
      const label = `n=${e.n} flag=${withFlag}`;
      const { r, rec, sends } = runShadowCase(`hyk320-cap-${e.n}-`, {
        terminals: terminalsOf(e.n),
        registry: registryText([]),
        withFlag,
      });
      assert.equal(r.status, 2, label);
      assert.equal(rec.status, "LIVE_HANDLE_AMBIGUOUS", label);
      assert.equal(rec.candidateCount, e.n, label);
      assert.deepEqual(rec.candidatePaneKeyPrefixes, e.list, label);
      assert.equal(rec.candidateMoreCount, e.more, label);
      assert.equal("candidateMoreCount" in rec, e.more !== undefined, label);
      // 상한은 영수증에만 -- 전송 거동(후보가 0 · 2 이상이면 전송 0)은 그대로다.
      assert.deepEqual(sends, [LIST_ARGV], label);
    }
  }
});

// -- 기본 등록부 경로 · 주입 -------------------------------------------------------
const DEFAULT_REGISTRY_LITERAL =
  "D:/문서관리/하네스-관제실/seat-launch-registry.jsonl";

function runWithSpyRead({ execMode, seatRegistryPath, registryContent }) {
  const dir = tmpDir("hyk320-sh-spy-");
  try {
    const watchLogPath = join(dir, "watch.log");
    const wakeLogPath = join(dir, "wake.jsonl");
    writeFileSync(watchLogPath, wouldWakeLogText(), "utf8");
    const reads = [];
    const execCalls = [];
    const opts = {
      watchLogPath,
      wakeLogPath,
      activeRoundCount: 1,
      live: true,
      execMode,
      injectedSeams: [],
      readFn: (p, enc) => {
        reads.push(p);
        if (p === watchLogPath) return readFileSync(p, enc);
        if (registryContent === null) throw new Error("ENOENT synthetic");
        return registryContent;
      },
      execFn: (argv) => {
        execCalls.push(argv);
        if (argv[1] === "list") {
          return {
            ok: true,
            result: { terminals: [orchWithTabLeaf("term_spy_orch")] },
          };
        }
        return { ok: true };
      },
    };
    if (seatRegistryPath !== null) opts.seatRegistryPath = seatRegistryPath;
    const res = runWakeOnce(opts);
    return {
      res,
      reads,
      execCalls,
      rec: readJsonl(wakeLogPath)[0],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("HYK-320 그림자 등록부 경로: 운영(execMode=live) 기본 = 관제실 seat-launch-registry.jsonl 읽기 · 가짜(fake) 기본 = 읽지 않음 · 인자가 있으면 그것만 읽는다 (3/3)", () => {
  const orchRow = registryText([
    regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
  ]);
  const live = runWithSpyRead({
    execMode: "live",
    seatRegistryPath: null,
    registryContent: orchRow,
  });
  assert.equal(live.reads.length, 2); // watch.log + 등록부
  assert.ok(live.reads.includes(DEFAULT_REGISTRY_LITERAL));
  assert.equal(live.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(live.rec.status, "SENT");

  const fake = runWithSpyRead({
    execMode: "fake",
    seatRegistryPath: null,
    registryContent: orchRow,
  });
  assert.equal(fake.reads.length, 1); // watch.log 하나뿐
  assert.ok(!fake.reads.includes(DEFAULT_REGISTRY_LITERAL));
  for (const k of SHADOW_KEYS) assert.equal(k in fake.rec, false, k);
  assert.equal(fake.rec.status, "SENT");

  const injected = runWithSpyRead({
    execMode: "live",
    seatRegistryPath: "/synthetic/injected-registry.jsonl",
    registryContent: orchRow,
  });
  assert.ok(injected.reads.includes("/synthetic/injected-registry.jsonl"));
  assert.ok(!injected.reads.includes(DEFAULT_REGISTRY_LITERAL));
  assert.equal(injected.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
});

// -- 사람 읽기 줄 --resolve-only ---------------------------------------------------
function runResolveOnly({ terminals, registry, extraArgs = [] }) {
  const dir = tmpDir("hyk320-resolve-");
  try {
    const fakeExecLog = join(dir, "fake-exec.jsonl");
    const registryPath = join(dir, "seat-launch-registry.jsonl");
    if (registry !== null) writeFileSync(registryPath, registry, "utf8");
    const r = spawnSync(
      "node",
      [
        WIRE_PATH,
        "--resolve-only",
        "--json",
        "--fake-exec-log",
        fakeExecLog,
        "--fake-terminal-list-json",
        JSON.stringify(terminals),
        "--seat-registry",
        registryPath,
        ...extraArgs,
      ],
      { encoding: "utf8" },
    );
    return { r, sends: readJsonl(fakeExecLog).map((s) => s.argv) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("HYK-320 사람 읽기 줄: --resolve-only --json -> 정확히 1줄 · OK(등록 yes / no) · AMBIGUOUS · NONE · 전송 0(조회 1건뿐) (4/4)", () => {
  const registered = runResolveOnly({
    terminals: [orchWithTabLeaf("term_orch_only")],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(registered.r.status, 0);
  assert.equal(
    registered.r.stdout,
    "WAKE_TARGET status=OK candidates=1 handle=term_orc paneKey=55556666 registered=yes keys=55556666 more=0 newRule=WOULD_SEND_SAME_SEAT\n",
  );
  assert.deepEqual(registered.sends, [LIST_ARGV]);

  const unregistered = runResolveOnly({
    terminals: [orchWithTabLeaf("term_orch_only")],
    registry: registryText([
      regRow(PANE_KEY_B, "CODER", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(
    unregistered.r.stdout,
    "WAKE_TARGET status=OK candidates=1 handle=term_orc paneKey=55556666 registered=no keys=55556666 more=0 newRule=HOLD_UNREGISTERED\n",
  );

  const ambiguous = runResolveOnly({
    terminals: [orchWithPaneKey("term_orch_a"), orchWithTabLeaf("term_orch_b")],
    registry: registryText([
      regRow(PANE_KEY_A, "ORCH", "2026-12-02T00:00:00.000Z"),
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:01.000Z"),
    ]),
  });
  assert.equal(ambiguous.r.status, 0);
  assert.equal(
    ambiguous.r.stdout,
    "WAKE_TARGET status=AMBIGUOUS candidates=2 handle=- paneKey=- registered=no keys=11112222,55556666 more=0 newRule=HOLD_ORCH_AMBIGUOUS\n",
  );

  const none = runResolveOnly({
    terminals: [],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(none.r.status, 0);
  assert.equal(
    none.r.stdout,
    "WAKE_TARGET status=NONE candidates=0 handle=- paneKey=- registered=no keys=- more=0 newRule=HOLD_NO_PATH_CANDIDATE\n",
  );
  assert.deepEqual(none.sends, [LIST_ARGV]);
});

test("HYK-320 사람 읽기 줄: 후보 9 · 12개 -> keys 는 8개 + more=초과분 · 후보 pane key 를 모르면 ? · 등록부 읽기 실패 -> newRule=REGISTRY_UNREADABLE · --json 없이도 같은 줄 (4/4)", () => {
  const terminalsOf = (n) =>
    Array.from({ length: n }, (_, i) => capTerminal(i + 1));
  const nine = runResolveOnly({
    terminals: terminalsOf(9),
    registry: registryText([]),
  });
  assert.equal(
    nine.r.stdout,
    "WAKE_TARGET status=AMBIGUOUS candidates=9 handle=- paneKey=- registered=no keys=c0000001,c0000002,c0000003,c0000004,c0000005,c0000006,c0000007,c0000008 more=1 newRule=HOLD_UNREGISTERED\n",
  );
  const twelve = runResolveOnly({
    terminals: terminalsOf(12),
    registry: registryText([]),
  });
  assert.ok(twelve.r.stdout.includes(" candidates=12 "));
  assert.ok(twelve.r.stdout.includes(" more=4 "));
  assert.equal(twelve.r.stdout.split("\n").length, 2); // 1줄 + 끝 줄바꿈

  const nokey = runResolveOnly({
    terminals: [
      orchWithPaneKey("term_a"),
      fakeTerminal("term_nokey", MAIN_REPO_PATH),
    ],
    registry: null,
  });
  assert.equal(
    nokey.r.stdout,
    "WAKE_TARGET status=AMBIGUOUS candidates=2 handle=- paneKey=- registered=no keys=11112222,? more=0 newRule=REGISTRY_UNREADABLE\n",
  );

  // --json 없이도 같은 한 줄.
  const dir = tmpDir("hyk320-resolve-nojson-");
  try {
    const r = spawnSync(
      "node",
      [
        WIRE_PATH,
        "--resolve-only",
        "--fake-exec-log",
        join(dir, "e.jsonl"),
        "--fake-terminal-list-json",
        JSON.stringify([orchWithTabLeaf("term_orch_only")]),
        "--seat-registry",
        join(dir, "none.jsonl"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(
      r.stdout,
      "WAKE_TARGET status=OK candidates=1 handle=term_orc paneKey=55556666 registered=no keys=55556666 more=0 newRule=REGISTRY_UNREADABLE\n",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HYK-320 사람 읽기 줄: 조회 실패(execFn 예외 · ok:false) -> status=QUERY_FAILED · 후보 수 - · 한 줄 (resolveWakeTarget 직접 · 2/2)", () => {
  const throwing = formatWakeTargetLine(
    resolveWakeTarget({
      execFn: () => {
        throw new Error("fake-list-boom");
      },
      readFn: () => {
        throw new Error("registry must not be read when list failed");
      },
    }),
  );
  const expected =
    "WAKE_TARGET status=QUERY_FAILED candidates=- handle=- paneKey=- registered=no keys=- more=0 newRule=NOT_EVALUATED";
  assert.equal(throwing, expected);
  const notOk = formatWakeTargetLine(
    resolveWakeTarget({
      execFn: () => ({ ok: false, reason: "fake-list-not-ok" }),
      readFn: () => "",
    }),
  );
  assert.equal(notOk, expected);
});

test("HYK-320 사람 읽기 줄: 경로 후보 2개 중 한쪽만 등록 -> status 는 지금 규칙대로 AMBIGUOUS · registered=no · 새 규칙 칸만 WOULD_SEND_SAME_SEAT (1/1)", () => {
  const { r } = runResolveOnly({
    terminals: [orchWithPaneKey("term_orch_a"), orchWithTabLeaf("term_orch_b")],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(
    r.stdout,
    "WAKE_TARGET status=AMBIGUOUS candidates=2 handle=- paneKey=- registered=no keys=11112222,55556666 more=0 newRule=WOULD_SEND_SAME_SEAT\n",
  );
});

test("HYK-320 그림자: 후보 0개 + 등록 ORCH 0 -> HOLD_NO_PATH_CANDIDATE(미등록보다 먼저) · 후보 pane key 를 모르는 후보 + 등록 ORCH 1 -> HOLD_OTHER_SEAT (2/2)", () => {
  const none = runShadowCase("hyk320-sh-nocand-noorch-", {
    terminals: [],
    registry: registryText([]),
  });
  assert.equal(none.rec.newRuleReason, "HOLD_NO_PATH_CANDIDATE");
  assert.equal(none.rec.registeredOrchCount, 0);
  assert.equal(none.rec.newRuleDiffers, false);

  const nokey = runShadowCase("hyk320-sh-nokey-", {
    terminals: [fakeTerminal("term_nokey", MAIN_REPO_PATH)],
    registry: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.equal(nokey.r.status, 0);
  assert.equal(nokey.rec.status, "SENT");
  assert.deepEqual(nokey.rec.candidatePaneKeyPrefixes, [null]);
  assert.equal(nokey.rec.newRuleReason, "HOLD_OTHER_SEAT");
  assert.equal(nokey.rec.newRuleTargetPaneKeyPrefix, null);
  assert.equal(nokey.rec.newRuleDiffers, true);
});

test("HYK-320 그림자 등록부 읽기: 객체 아닌 줄 · paneKey 없음/숫자 · BOM 줄 · Buffer 를 돌려주는 readFn · 빈 문자열 경로는 기본 경로로 (2/2)", () => {
  const oddRegistry = Buffer.from(
    [
      `${String.fromCharCode(0xfeff)}${regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z")}`,
      "null",
      "42",
      '"just a string"',
      "[1,2]",
      '{"role":"ORCH"}',
      '{"paneKey":123,"role":"ORCH"}',
      regRow(PANE_KEY_A, "CODER", "2026-12-02T00:00:01.000Z"),
    ].join("\r\n") + "\r\n",
    "utf8",
  );
  const odd = runWithSpyRead({
    execMode: "live",
    seatRegistryPath: "/synthetic/odd.jsonl",
    registryContent: oddRegistry,
  });
  assert.equal(odd.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
  assert.equal(odd.rec.registeredOrchCount, 1);
  assert.equal(odd.rec.status, "SENT");

  const emptyPath = runWithSpyRead({
    execMode: "live",
    seatRegistryPath: "",
    registryContent: registryText([
      regRow(PANE_KEY_B, "ORCH", "2026-12-02T00:00:00.000Z"),
    ]),
  });
  assert.ok(emptyPath.reads.includes(DEFAULT_REGISTRY_LITERAL));
  assert.equal(emptyPath.rec.newRuleReason, "WOULD_SEND_SAME_SEAT");
});

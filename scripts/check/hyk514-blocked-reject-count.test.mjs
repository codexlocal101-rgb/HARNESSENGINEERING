// HYK-514 (책임자 판정 2026-12-15 1620): 검토(REVIEW 계열) 라운드가
// `verdict: rejected` 를 써 놓고 BLOCKED/NEEDS_INPUT 으로 닫히면 연속 반려
// 계수가 빠졌다(정지 종결 갈래가 verdict 를 안 읽음 -- 2026-12-15 HYK-419
// 합본 검토 1R 실례). 이 파일이 고정하는 것:
//   ⓐ BLOCKED(·NEEDS_INPUT) + REVIEW 계열 + verdict `rejected` «정확히 1줄»
//      -> 그 이슈 계수 +1 (실제 소비 CLI 자식 프로세스로 구동).
//   ⓑ approved · 0줄 · 2줄 이상(같은 값 둘 · 다른 값 둘) -> 계수 무변(0 으로
//      되돌리지도 않는다) · CODER/VERIFY 정지 종결 -> 원장 바이트 무변.
//   ⓒ 기록이 실패해도(원장 JSON 손상 · 원장 자리가 디렉터리 · 쓸 폴더 없음 ·
//      격리 아님) 정지 종결의 종료 코드·stdout·stderr 는 «기록을 시도하지
//      않은 때(같은 합성 입력에서 verdict 만 approved)» 와 똑같다.
//   ⓓ 같은 결과 파일을 두 번 소비해도 +1 은 한 번.
//
// ⛔기대값은 이 파일 안에 손으로 적은 값이다(프로덕션 함수로 만들지 않는다).
// 「출력이 그대로」 단언의 기준선은 «같은 합성 픽스처에서 verdict 만 approved
// 로 바꿔 돈 실제 실행» 이다(그 입력은 기록을 시도하지 않는다).
// ⛔실제 저장소 `.harness/reject-streak.json` · 관제실 · 통역은 건드리지 않는다
// -- 전부 저장소 밖 mkdtemp 의 합성 git 저장소(+ 링크드 워크트리)에서만 돈다.
// 시험은 TZ 와 무관하다(시각을 단언하지 않고, 심는 dropped_at 은 실행 시점
// 시계에서 한 시간 앞으로 만든다).
// 실제 시계에 기대는 곳(HYK-514 3R 전수 · 이 파일 안):
//   droppedAtOneHourAgo(한 시나리오에 한 번 · 단언이 그 문자열에 안 닿음) ·
//   addLinkedWorktree 의 가지 이름(유일성 전용) · roundTimes(runSteps 한 번에
//   시계를 «한 번» 읽어 같은 라운드 dropped_at · DONE 줄을 공유 -- 분 · 초 경계가
//   단계 사이를 가르지 않는다) · 자식 CLI 의 `at` 줄(단언은 문자열 여부뿐).
// 같은 라운드를 여러 단계로 소비하는 칸의 분 경계는 가짜 시계 칸 하나가 결정적으로 잡는다.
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
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { isolatedChildEnv } from "./admission-ledger-env-isolation.mjs";
import {
  computeRecord,
  applyOutcome,
  formatLanesReport,
} from "./reject-streak.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY_HANDSHAKE_PATH = join(HERE, "relay-handshake.mjs");
// HYK-515: 관제실 표지 reject-streak-stopped-key.flag 가 켜져도 이 파일의 «표지 꺼짐
// 기준 칸» 이 바뀌지 않게 자식 env 에 «없는 합성 경로» 를 고정 주입한다(칸 · 단언 ·
// 입력 · 기대값은 무변 -- 이 인자 줄만이 515 의 손길이다).
const STOPPED_KEY_OFF_FLAG_PATH = join(
  tmpdir(),
  "hyk514-stopped-key-off",
  "absent.flag",
);

const ISSUE = "HYK-9514";
const ROUND_ID = "HYK-9514-review-1";
const FOR_ID = "HYK-9514-coder-1";
const RECORD_LINE = `reject-streak auto-record: ${ISSUE} <- ${FOR_ID} verdict=rejected -> streak=1`;

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// 실행 시점 시계 기준 한 시간 전의 KST 문면(`YYYY-MM-DD HH:MM KST`) -- 자식
// 프로세스가 읽는 실제 시계와 어긋나 날짜가 지나며 빨개지는 일을 막는다.
function droppedAtOneHourAgo() {
  const kstMs = Date.now() + 9 * 3600 * 1000 - 3600 * 1000;
  const iso = new Date(kstMs).toISOString(); // 2026-12-15T09:00:00.000Z
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} KST`;
}

// 합성 «본체» 저장소 -- 실제 라운드의 main repo 역할. withHarnessSubdir=false
// 면 `.harness/` 폴더 자체가 없는 모양(원장 쓰기 실패 재현).
function initMainRepo({ withHarnessSubdir = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hyk514-main-"));
  if (withHarnessSubdir) mkdirSync(join(dir, ".harness"), { recursive: true });
  git(dir, ["init", "--quiet", "-b", "main"]);
  git(dir, [
    "-c",
    "user.email=t@t",
    "-c",
    "user.name=t",
    "commit",
    "--allow-empty",
    "-m",
    "base",
    "--quiet",
  ]);
  return dir;
}

// 진짜 `git worktree add` 링크드 워크트리 -- 실제 라운드의 `.harness/` 모양.
function addLinkedWorktree(mainDir) {
  const linkedDir = mkdtempSync(join(tmpdir(), "hyk514-linked-"));
  rmSync(linkedDir, { recursive: true, force: true });
  const branch = `wt-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  git(mainDir, ["worktree", "add", "-b", branch, linkedDir]);
  return linkedDir;
}

function resultText({ state, verdicts, reason = "합성 사유" }) {
  const verdictLines = verdicts.map((v) => `verdict: ${v}\n`).join("");
  return (
    `task_id: ${ROUND_ID}\nfor: ${FOR_ID}\n${verdictLines}role: REVIEW\n\n` +
    `>>> ${state}: ${reason}\n`
  );
}

function writeRound(harnessDir, roleFile, content) {
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(
    join(harnessDir, `${roleFile}-task.md`),
    `task_id: ${ROUND_ID}\ndropped_at: ${droppedAtOneHourAgo()}\n`,
    "utf8",
  );
  writeFileSync(join(harnessDir, `${roleFile}.md`), content, "utf8");
}

function normalize(text, dirs) {
  let out = text;
  for (const dir of dirs) {
    out = out.split(dir).join("<DIR>");
    out = out.split(dir.replace(/\\/g, "/")).join("<DIR>");
  }
  return out;
}

// 실제 소비 진입점(`node relay-handshake.mjs <role> <harnessDir>`)을 자식
// 프로세스로 돈다 -- cwd 는 합성 본체 저장소(HYK-355 «cd 없이» 모양 포함).
function consume({ roleFile, harnessDir, cwd, dirsToNormalize }) {
  const res = spawnSync(
    process.execPath,
    [RELAY_HANDSHAKE_PATH, roleFile, harnessDir],
    {
      encoding: "utf8",
      cwd,
      env: isolatedChildEnv({
        REJECT_STREAK_STOPPED_KEY_FLAG_PATH: STOPPED_KEY_OFF_FLAG_PATH,
      }),
    },
  );
  assert.equal(res.error, undefined, `spawn must succeed: ${res.error}`);
  assert.notEqual(res.status, null, "process must not be signal-killed");
  return {
    exit: res.status,
    stdout: normalize(res.stdout ?? "", dirsToNormalize),
    stderr: normalize(res.stderr ?? "", dirsToNormalize),
  };
}

function ledgerPathOf(mainDir) {
  return join(mainDir, ".harness", "reject-streak.json");
}

function readLedgerText(mainDir) {
  const p = ledgerPathOf(mainDir);
  // 디렉터리(읽기 실패 재현)면 «파일 내용 없음» 으로 본다.
  return existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : null;
}

// 합성 «본체 + 링크드 워크트리» 한 벌로 한 번 소비하고 결과를 돌려준다.
function runScenario({
  roleFile = "review",
  state = "BLOCKED",
  verdicts,
  reason,
  seedLedgerText = null,
  mutateMain = null,
  withHarnessSubdir = true,
  reconsume = null,
}) {
  const mainDir = initMainRepo({ withHarnessSubdir });
  const linkedDir = addLinkedWorktree(mainDir);
  try {
    if (seedLedgerText !== null) {
      writeFileSync(ledgerPathOf(mainDir), seedLedgerText, "utf8");
    }
    if (mutateMain) mutateMain(mainDir);
    writeRound(
      linkedDir,
      roleFile,
      resultText({ state, verdicts, reason: reason ?? "합성 사유" }),
    );
    const dirs = [linkedDir, mainDir];
    const first = consume({
      roleFile,
      harnessDir: linkedDir,
      cwd: mainDir,
      dirsToNormalize: dirs,
    });
    const afterFirstLedger = readLedgerText(mainDir);
    let second = null;
    if (reconsume) {
      if (reconsume.rewriteReason !== undefined) {
        writeFileSync(
          join(linkedDir, `${roleFile}.md`),
          resultText({ state, verdicts, reason: reconsume.rewriteReason }),
          "utf8",
        );
      }
      second = consume({
        roleFile,
        harnessDir: linkedDir,
        cwd: mainDir,
        dirsToNormalize: dirs,
      });
    }
    return {
      ...first,
      ledgerText: afterFirstLedger,
      finalLedgerText: readLedgerText(mainDir),
      second,
    };
  } finally {
    rmSync(linkedDir, { recursive: true, force: true });
    rmSync(mainDir, { recursive: true, force: true });
  }
}

function streakOf(ledgerText) {
  if (ledgerText === null) return null;
  return JSON.parse(ledgerText).issues?.[ISSUE]?.streak ?? null;
}

const SEEDED_LEDGER_TEXT =
  JSON.stringify(
    {
      schema_version: 1,
      issues: {
        [ISSUE]: {
          streak: 2,
          history: [
            {
              task_id: "HYK-9514-coder-0",
              verdict: "rejected",
              at: "2026-12-01 10:00:00",
              done_at: "2026-12-01 10:00:00",
            },
            {
              task_id: "HYK-9514-coder-0b",
              verdict: "rejected",
              at: "2026-12-01 11:00:00",
              done_at: "2026-12-01 11:00:00",
            },
          ],
        },
      },
    },
    null,
    2,
  ) + "\n";

// ── ⓐ 완료 조건 1 ──────────────────────────────────────────────────────────
for (const state of ["BLOCKED", "NEEDS_INPUT"]) {
  test(`ⓐ ${state} + REVIEW + verdict rejected 1줄 -> 그 이슈 계수 +1 (원장이 새로 생기고 history 1건), 종료 코드 1 · 정지 사유 줄 그대로`, () => {
    const r = runScenario({ state, verdicts: ["rejected"] });
    assert.equal(r.exit, 1, "정지 종결의 종료 코드는 그대로 1");
    assert.match(
      r.stderr,
      new RegExp(`worker reported ${state}: 합성 사유\\n$`),
    );
    assert.notEqual(
      r.ledgerText,
      null,
      "계수가 +1 돼 원장이 생겨야 한다(옛 판 = 계수 무변 = 원장 무생성)",
    );
    assert.ok(r.stdout.includes(RECORD_LINE), `기록 한 줄이 찍혀야 한다`);
    const ledger = JSON.parse(r.ledgerText);
    assert.equal(ledger.schema_version, 1);
    assert.deepEqual(Object.keys(ledger.issues), [ISSUE]);
    const entry = ledger.issues[ISSUE];
    assert.equal(entry.streak, 1);
    assert.equal(entry.history.length, 1);
    assert.equal(entry.history[0].task_id, FOR_ID);
    assert.equal(entry.history[0].verdict, "rejected");
    assert.equal(typeof entry.history[0].at, "string");
    assert.equal(entry.history[0].done_at, null, "BLOCKED 에는 DONE 줄이 없다");
  });
}

test("ⓐ 기존 계수 2 + BLOCKED rejected 1줄 -> 3 (오르는 쪽)", () => {
  const r = runScenario({
    verdicts: ["rejected"],
    seedLedgerText: SEEDED_LEDGER_TEXT,
  });
  assert.equal(
    streakOf(r.ledgerText),
    3,
    "기존 계수 2 가 3 으로 올라야 한다(옛 판 = 2 그대로)",
  );
  assert.equal(JSON.parse(r.ledgerText).issues[ISSUE].history.length, 3);
});

// ── ⓑ 완료 조건 2 ──────────────────────────────────────────────────────────
const NO_CHANGE_VERDICTS = [
  ["approved", ["approved"]],
  ["verdict 0줄", []],
  ["rejected 둘(같은 값 둘)", ["rejected", "rejected"]],
  ["approved + rejected(다른 값 둘)", ["approved", "rejected"]],
];
for (const state of ["BLOCKED", "NEEDS_INPUT"]) {
  for (const [name, verdicts] of NO_CHANGE_VERDICTS) {
    test(`ⓑ ${state} + REVIEW + ${name} -> 원장이 «생기지 않는다»(없으면 계속 없음)`, () => {
      const r = runScenario({ state, verdicts });
      assert.equal(r.exit, 1);
      assert.equal(r.ledgerText, null);
      assert.ok(!r.stdout.includes("reject-streak auto-record"));
    });
    test(`ⓑ ${state} + REVIEW + ${name} + 기존 계수 2 -> 원장 바이트 무변(0 으로 되돌리지 않음)`, () => {
      const r = runScenario({
        state,
        verdicts,
        seedLedgerText: SEEDED_LEDGER_TEXT,
      });
      assert.equal(r.ledgerText, SEEDED_LEDGER_TEXT);
    });
  }
}

for (const roleFile of ["coder", "verify"]) {
  test(`ⓑ ${roleFile.toUpperCase()} 역할의 BLOCKED + rejected 1줄 -> 원장이 생기지 않는다`, () => {
    const r = runScenario({ roleFile, verdicts: ["rejected"] });
    assert.equal(r.exit, 1);
    assert.equal(r.ledgerText, null);
  });
  test(`ⓑ ${roleFile.toUpperCase()} 역할의 NEEDS_INPUT + rejected 1줄 + 기존 원장 -> 바이트 무변`, () => {
    const r = runScenario({
      roleFile,
      state: "NEEDS_INPUT",
      verdicts: ["rejected"],
      seedLedgerText: SEEDED_LEDGER_TEXT,
    });
    assert.equal(r.ledgerText, SEEDED_LEDGER_TEXT);
  });
}

// ── ⓒ 완료 조건 3: 기록 실패는 정지 종결의 종료 코드·출력을 바꾸지 않는다 ───
// 기준선 = 같은 합성 입력에서 verdict 만 approved(기록을 시도하지 않는다).
const FAILURE_SCENARIOS = [
  {
    name: "원장 JSON 손상",
    options: {
      seedLedgerText: "{ 이건 JSON 이 아니다\n",
    },
    expectLedger: "{ 이건 JSON 이 아니다\n",
  },
  {
    name: "원장 자리가 디렉터리(읽기 실패)",
    options: {
      mutateMain: (mainDir) =>
        mkdirSync(ledgerPathOf(mainDir), { recursive: true }),
    },
    expectLedger: undefined,
  },
  {
    name: "원장을 쓸 `.harness/` 폴더가 없음(쓰기 던짐)",
    options: { withHarnessSubdir: false },
    expectLedger: null,
  },
];
for (const sc of FAILURE_SCENARIOS) {
  test(`ⓒ 기록 실패(${sc.name}) -> 종료 코드·stdout·stderr 가 기록을 시도하지 않은 때와 같다 · 원장 무변`, () => {
    const control = runScenario({ verdicts: ["approved"], ...sc.options });
    const failing = runScenario({ verdicts: ["rejected"], ...sc.options });
    assert.equal(control.exit, 1);
    assert.equal(failing.exit, control.exit);
    assert.equal(
      failing.stdout,
      control.stdout,
      "stdout 한 줄도 다르면 안 된다",
    );
    assert.equal(
      failing.stderr,
      control.stderr,
      "stderr 한 줄도 다르면 안 된다",
    );
    assert.ok(!failing.stdout.includes("reject-streak auto-record"));
    assert.ok(!failing.stderr.includes("reject-streak"));
    assert.ok(!failing.stderr.includes("Error"));
    if (sc.expectLedger !== undefined) {
      assert.equal(failing.ledgerText, sc.expectLedger);
    }
  });
}

test("ⓒ 격리 아님(harnessDir 가 어떤 git 워크트리에도 속하지 않음) -> 기록하지 않고, 종료 코드·stdout·stderr 는 기록을 시도하지 않은 때와 같다 · 본체 원장 무생성", () => {
  function runUnisolated(verdict) {
    const mainDir = initMainRepo();
    const probeDir = mkdtempSync(join(tmpdir(), "hyk514-probe-"));
    try {
      writeRound(
        probeDir,
        "review",
        resultText({ state: "BLOCKED", verdicts: [verdict] }),
      );
      const out = consume({
        roleFile: "review",
        harnessDir: probeDir,
        cwd: mainDir, // «cd 없이» -- cwd 가 합성 본체 저장소에 남아 있다
        dirsToNormalize: [probeDir, mainDir],
      });
      return { ...out, ledgerText: readLedgerText(mainDir) };
    } finally {
      rmSync(probeDir, { recursive: true, force: true });
      rmSync(mainDir, { recursive: true, force: true });
    }
  }
  const control = runUnisolated("approved");
  const failing = runUnisolated("rejected");
  assert.equal(control.exit, 1);
  assert.equal(failing.exit, control.exit);
  assert.equal(failing.stdout, control.stdout);
  assert.equal(failing.stderr, control.stderr);
  assert.ok(!failing.stderr.includes("UNISOLATED_HARNESS_DIR"));
  assert.equal(failing.ledgerText, null, "cwd 가 가리키는 본체에 가짜 항목 0");
});

// ── ⓓ 완료 조건 4 ──────────────────────────────────────────────────────────
test("ⓓ 같은 결과 파일을 두 번 소비해도 +1 은 한 번(둘째는 DUPLICATE 한 줄, 원장 바이트 무변)", () => {
  const r = runScenario({
    verdicts: ["rejected"],
    reconsume: {},
  });
  assert.equal(streakOf(r.ledgerText), 1);
  assert.equal(
    r.finalLedgerText,
    r.ledgerText,
    "둘째 소비는 원장을 다시 쓰지 않는다",
  );
  assert.equal(r.second.exit, 1);
  assert.ok(
    r.second.stdout.includes(
      `reject-streak auto-record: DUPLICATE -- ${ISSUE} <- ${FOR_ID} verdict=rejected already last-recorded (streak=1 unchanged), ledger not rewritten`,
    ),
  );
});

test("ⓓ(정직 한계 고정 -- 고치지 않는다) 같은 task_id(for:)로 다시 배달돼 정지 사유만 다른 «진짜 두 번째 반려» 도 task_id+verdict 중복 판정(DONE 줄이 없어 done_at=null)에 삼켜져 계수는 1 에 머문다", () => {
  const r = runScenario({
    verdicts: ["rejected"],
    reconsume: { rewriteReason: "두 번째 라운드의 다른 정지 사유" },
  });
  assert.equal(streakOf(r.ledgerText), 1);
  assert.equal(
    streakOf(r.finalLedgerText),
    1,
    "열리는 쪽 한계: 같은 task_id 재배달의 둘째 반려는 계수에 안 오른다",
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// 수리 2R (판정 2020 · 범위 A): 같은 검토 라운드가 «정지로 한 번 · 완료로 한 번»
// 소비돼도 계수는 한 번만 오른다. 계수 항목에 선택 칸 둘(review_task_id ·
// review_dropped_at -- 검토 라운드 자신의 task_id 와 그 task 파일의 dropped_at)
// 이 «값이 있을 때만» 적히고, 직전 항목과 새 항목이 둘 다 그 칸을 가졌을 때만
// 그 칸으로 «같은 라운드» 를 판정한다. 칸이 없는 항목은 옛 규칙 그대로다.
// ⛔기대값은 전부 손으로 적은 값이다. 아래 시험은 실제 소비 CLI 자식
// (`node relay-handshake.mjs <role> <harnessDir>`)을 합성 저장소에서 구동한다.
// ═══════════════════════════════════════════════════════════════════════════

// `nowMs` 기준 `minAgo` 분 전의 KST 문면. 초 단위(DONE 줄) 또는 분 단위
// (dropped_at 줄)로 -- 자식이 읽는 실제 시계와 크게 어긋나 날짜가 지나며
// 빨개지지 않도록 `nowMs` 는 실행 시점 시계에서 온다. 이 함수 자신은 시계를
// 읽지 않는다(HYK-514 3R: 시계 읽기는 `roundTimes` 한 곳으로 모았다).
function kstAgo(nowMs, minAgo, { seconds }) {
  const iso = new Date(nowMs + 9 * 3600 * 1000 - minAgo * 60000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, seconds ? 19 : 16)} KST`;
}

// 한 번의 연속 소비(runSteps 한 번) 안의 «같은 라운드 시각 값» 을 한 번만 만든다
// (HYK-514 3R · 판정 0020 게이트 2 = A). 시계는 여기서 «딱 한 번» 읽고, 같은
// (minAgo · 분/초 정밀도) 요청에는 같은 문자열을 돌려준다 -- 단계 사이에 벽시계
// 분 · 초 경계가 지나가도 같은 라운드의 dropped_at · DONE 줄이 갈라지지 않는다.
// 다른 라운드(droppedMinAgo · doneMinAgo 가 다른 칸)는 요청 값이 달라 따로 나온다.
// `clock` 은 시험 전용 시계 인자다(프로덕션 시계 주입점이 아니다).
function roundTimes(clock) {
  const nowMs = clock();
  const memo = new Map();
  return {
    at(minAgo, { seconds }) {
      const key = `${minAgo}|${seconds ? "s" : "m"}`;
      if (!memo.has(key)) memo.set(key, kstAgo(nowMs, minAgo, { seconds }));
      return memo.get(key);
    },
  };
}

// 한 단계 = 한 번의 소비. state 가 DONE 이면 완료 표지 + 점검에 필요한 줄을 쓴다.
// 시각 문면은 `times`(runSteps 가 한 번 만든 roundTimes)에서 받는다.
function stepFiles(harnessDir, step, times) {
  const {
    state,
    verdicts,
    roundId = ROUND_ID,
    forId = FOR_ID,
    droppedMinAgo = 120,
    doneMinAgo = 60,
  } = step;
  mkdirSync(harnessDir, { recursive: true });
  const head = git(harnessDir, ["rev-parse", "HEAD"]);
  const droppedAtText = times.at(droppedMinAgo, { seconds: false });
  writeFileSync(
    join(harnessDir, "review-task.md"),
    `task_id: ${roundId}\ndropped_at: ${droppedAtText}\nhead_commit: ${head}\n`,
    "utf8",
  );
  const verdictLines = verdicts.map((v) => `verdict: ${v}\n`).join("");
  const doneAtText =
    state === "DONE" ? times.at(doneMinAgo, { seconds: true }) : null;
  const tail =
    state === "DONE"
      ? `>>> DONE: REVIEW @ ${doneAtText}\ndone_stamped_by: finalize-done\n`
      : `>>> ${state}: 합성 사유\n`;
  writeFileSync(
    join(harnessDir, "review.md"),
    `task_id: ${roundId}\nfor: ${forId}\n${verdictLines}role: REVIEW\nhead_commit: ${head}\n\n${tail}`,
    "utf8",
  );
  return { droppedAtText, doneAtText };
}

// 합성 «본체 + 링크드 워크트리» 에서 단계들을 차례로 소비한다. cwd 는 `cwdRepo`
// (기본 = 본체) 로 둔다. 단계마다 종료 코드 · stdout · 원장 텍스트를 모은다.
// 시각 문면은 이 호출 시작에서 시계를 «한 번» 읽어 모든 단계가 공유한다(roundTimes).
// `clock` = 시험 전용 시계(기본은 실제 시계) -- 분 경계 결정적 재현 칸이 가짜 시계를 준다.
function runSteps({
  steps,
  seedLedgerText = null,
  cwdRepo = null,
  clock = Date.now,
}) {
  const times = roundTimes(clock);
  const mainDir = initMainRepo();
  const linkedDir = addLinkedWorktree(mainDir);
  const otherDir = cwdRepo ? initMainRepo() : null;
  try {
    if (seedLedgerText !== null) {
      writeFileSync(ledgerPathOf(mainDir), seedLedgerText, "utf8");
    }
    const harnessDir = join(linkedDir, ".harness");
    const dirs = [linkedDir, mainDir, ...(otherDir ? [otherDir] : [])];
    const out = [];
    for (const step of steps) {
      const written = stepFiles(harnessDir, step, times);
      const res = consume({
        roleFile: "review",
        harnessDir,
        cwd: otherDir ?? mainDir,
        dirsToNormalize: dirs,
      });
      out.push({
        ...res,
        ...written,
        ledgerText: readLedgerText(mainDir),
        otherLedgerText: otherDir ? readLedgerText(otherDir) : null,
      });
    }
    return out;
  } finally {
    rmSync(linkedDir, { recursive: true, force: true });
    rmSync(mainDir, { recursive: true, force: true });
    if (otherDir) rmSync(otherDir, { recursive: true, force: true });
  }
}

function historyOf(ledgerText) {
  return JSON.parse(ledgerText).issues[ISSUE].history;
}

const DUP_LINE = `reject-streak auto-record: DUPLICATE -- ${ISSUE} <- ${FOR_ID} verdict=rejected already last-recorded (streak=1 unchanged), ledger not rewritten`;

// ── 2R ⓐ 이중 계수 닫기(판정 2020 (가)) ───────────────────────────────────
for (const stop of ["BLOCKED", "NEEDS_INPUT"]) {
  test(`2R ⓐ ${stop}+rejected 로 한 번 · 같은 결과 파일이 DONE+rejected 로 한 번 소비 -> 계수는 1 (옛 판 2), 둘째는 DUPLICATE 한 줄 · 원장 바이트 무변`, () => {
    const [first, second] = runSteps({
      steps: [
        { state: stop, verdicts: ["rejected"] },
        { state: "DONE", verdicts: ["rejected"] },
      ],
    });
    assert.equal(streakOf(first.ledgerText), 1);
    assert.equal(
      streakOf(second.ledgerText),
      1,
      "같은 라운드 이중 소비는 +1 한 번",
    );
    assert.equal(
      second.ledgerText,
      first.ledgerText,
      "중복이면 원장을 다시 쓰지 않는다",
    );
    assert.ok(
      second.stdout.includes(DUP_LINE),
      `DUPLICATE 한 줄이 찍혀야 한다: ${second.stdout}`,
    );
    const history = historyOf(first.ledgerText);
    assert.equal(history.length, 1);
    assert.equal(history[0].review_task_id, ROUND_ID);
    assert.match(
      history[0].review_dropped_at,
      /^\d{4}-\d\d-\d\d \d\d:\d\d KST$/,
    );
  });
}

test("2R ⓐ 반대 순서(DONE+rejected 먼저 · 같은 라운드 BLOCKED+rejected 나중) -> 계수 1", () => {
  const [first, second] = runSteps({
    steps: [
      { state: "DONE", verdicts: ["rejected"] },
      { state: "BLOCKED", verdicts: ["rejected"] },
    ],
  });
  assert.equal(streakOf(first.ledgerText), 1);
  assert.equal(streakOf(second.ledgerText), 1);
  assert.equal(second.ledgerText, first.ledgerText);
});

test("2R ⓐ BLOCKED+rejected 뒤 같은 라운드 DONE+approved -> 계수 0 으로 되돌아가고 history 2건 (옛 판과 같은 값)", () => {
  const [first, second] = runSteps({
    steps: [
      { state: "BLOCKED", verdicts: ["rejected"] },
      { state: "DONE", verdicts: ["approved"] },
    ],
  });
  assert.equal(streakOf(first.ledgerText), 1);
  assert.equal(streakOf(second.ledgerText), 0);
  assert.equal(historyOf(second.ledgerText).length, 2);
});

test("2R ⓐ 같은 결과 파일을 세 번(BLOCKED · DONE · DONE) 소비해도 계수 1 · history 1건", () => {
  const out = runSteps({
    steps: [
      { state: "BLOCKED", verdicts: ["rejected"] },
      { state: "DONE", verdicts: ["rejected"], doneMinAgo: 60 },
      { state: "DONE", verdicts: ["rejected"], doneMinAgo: 59 },
    ],
  });
  assert.equal(streakOf(out[2].ledgerText), 1);
  assert.equal(historyOf(out[2].ledgerText).length, 1);
});

test("2R ⓐ(옛 판보다 덜 세는 «같은 라운드 재소비» 칸 · 진짜 반려 아님) DONE 재발행(같은 라운드 · done_at 만 다름) -> 계수 1 (옛 판 2)", () => {
  const out = runSteps({
    steps: [
      { state: "DONE", verdicts: ["rejected"], doneMinAgo: 60 },
      { state: "DONE", verdicts: ["rejected"], doneMinAgo: 50 },
    ],
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(streakOf(out[1].ledgerText), 1);
  assert.equal(historyOf(out[1].ledgerText).length, 1);
});

// ── 3R 분 경계 결정적 재현(판정 0020 게이트 2 = A) ───────────────────────────
// 시험 전용 가짜 시계: 첫 읽기 = 실제 «다음 분 경계» 1초 전, 읽을 때마다 2초씩
// 간다(읽기 0 = 경계 1초 전 · 읽기 1 = 경계 1초 뒤 · …). 실제 벽시계를 기다리지
// 않는다(대기 0). 값은 실제 시계 근처(최대 59초 앞)에서 시작하고 심는 시각은 그보다
// 40분 이상 과거라, 자식이 읽는 실제 시계와 어긋나 «미래 시각 · 9시간 오표기 ·
// 오래된 라운드» 축에서 빨개지지 않는다(자식 기준: 미래 허용 5분 · 9시간 오표기
// 판정 ±9시간 부근 · 결과 파일 mtime 나이 30분 정지 임계).
function minuteBoundaryClock() {
  const nextBoundary = (Math.floor(Date.now() / 60000) + 1) * 60000;
  let reads = 0;
  return {
    clock: () => nextBoundary - 1000 + 2000 * reads++,
    reads: () => reads,
  };
}

test("2R ⓐ(3R 분 경계 결정적 재현) 첫 단계와 둘째 단계 사이에 벽시계 분 · 초 경계가 지나가도 같은 라운드는 같은 라운드다 -> 계수 1 · history 1건 · dropped_at · DONE 줄 문면이 단계 사이에 같다", () => {
  // 이 칸이 «진짜 분 경계를 넘는» 시계를 쓰는지 먼저 못 박는다: 같은 가짜 시계의
  // 두 번 읽기를 단계마다 다시 계산하는 옛 꼴로 문면을 만들면 dropped_at 이 갈린다.
  const probe = minuteBoundaryClock().clock;
  const first = kstAgo(probe(), 120, { seconds: false });
  const second = kstAgo(probe(), 120, { seconds: false });
  assert.notEqual(first, second, "가짜 시계는 분 경계를 넘어야 한다");

  const fake = minuteBoundaryClock();
  const out = runSteps({
    steps: [
      { state: "BLOCKED", verdicts: ["rejected"] },
      { state: "DONE", verdicts: ["rejected"] },
      { state: "DONE", verdicts: ["rejected"] },
    ],
    clock: fake.clock,
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(
    streakOf(out[1].ledgerText),
    1,
    "같은 라운드 이중 소비는 +1 한 번(옛 도우미 꼴 = 분 경계에서 2)",
  );
  assert.equal(streakOf(out[2].ledgerText), 1);
  assert.equal(historyOf(out[2].ledgerText).length, 1);
  assert.equal(out[1].ledgerText, out[0].ledgerText);
  assert.ok(out[1].stdout.includes(DUP_LINE), out[1].stdout);
  assert.equal(
    out[1].droppedAtText,
    out[0].droppedAtText,
    "같은 라운드의 dropped_at 은 단계 사이에 같다",
  );
  assert.equal(out[2].droppedAtText, out[0].droppedAtText);
  assert.equal(
    out[2].doneAtText,
    out[1].doneAtText,
    "같은 doneMinAgo 의 DONE 시각은 단계 사이에 같다(초 경계)",
  );
  assert.equal(
    historyOf(out[0].ledgerText)[0].review_dropped_at,
    out[0].droppedAtText,
  );
  assert.equal(
    fake.reads(),
    1,
    "시계는 한 번의 연속 소비 안에서 한 번만 읽힌다",
  );
});

// ── 2R ⓒ 덜 세는 칸 0: 서로 다른 라운드의 진짜 반려는 옛 판처럼 다 센다 ─────
test("2R ⓒ 서로 다른 검토 라운드 둘(task_id 다름 · dropped_at 다름 · 같은 for:)이 DONE+rejected -> 계수 2 (옛 판 2 · 덜 세는 칸 0)", () => {
  const out = runSteps({
    steps: [
      {
        state: "DONE",
        verdicts: ["rejected"],
        roundId: "HYK-9514-review-1",
        droppedMinAgo: 150,
        doneMinAgo: 100,
      },
      {
        state: "DONE",
        verdicts: ["rejected"],
        roundId: "HYK-9514-review-2",
        droppedMinAgo: 90,
        doneMinAgo: 40,
      },
    ],
  });
  assert.equal(streakOf(out[1].ledgerText), 2);
  const history = historyOf(out[1].ledgerText);
  assert.deepEqual(
    history.map((h) => h.review_task_id),
    ["HYK-9514-review-1", "HYK-9514-review-2"],
  );
});

test("2R ⓒ 같은 task_id 재배달(dropped_at 다름) 둘이 DONE+rejected -> 계수 2 (dropped_at 이 열쇠에 들어 있다)", () => {
  const out = runSteps({
    steps: [
      {
        state: "DONE",
        verdicts: ["rejected"],
        droppedMinAgo: 150,
        doneMinAgo: 100,
      },
      {
        state: "DONE",
        verdicts: ["rejected"],
        droppedMinAgo: 90,
        doneMinAgo: 40,
      },
    ],
  });
  assert.equal(streakOf(out[1].ledgerText), 2);
  const history = historyOf(out[1].ledgerText);
  assert.notEqual(history[0].review_dropped_at, history[1].review_dropped_at);
});

// ── 2R ⓑ 옛 원장 줄 호환(판정 2020 (가)) ──────────────────────────────────
const LEGACY_AT = "2026-12-01 10:00:00";
const LEGACY_DONE = "2026-12-01 10:00:00 KST";
function legacyLedgerText() {
  return (
    JSON.stringify(
      {
        schema_version: 1,
        issues: {
          [ISSUE]: {
            streak: 1,
            history: [
              {
                task_id: FOR_ID,
                verdict: "rejected",
                at: LEGACY_AT,
                done_at: LEGACY_DONE,
              },
            ],
          },
        },
      },
      null,
      2,
    ) + "\n"
  );
}

test("2R ⓑ 새 칸 없는 옛 항목 뒤에 새 칸 있는 소비가 와도 옛 규칙대로 센다 -> 계수 2 · 옛 항목 바이트 그대로 · 새 항목만 칸 둘을 가진다", () => {
  const out = runSteps({
    steps: [{ state: "DONE", verdicts: ["rejected"] }],
    seedLedgerText: legacyLedgerText(),
  });
  assert.equal(streakOf(out[0].ledgerText), 2);
  const history = historyOf(out[0].ledgerText);
  assert.deepEqual(history[0], {
    task_id: FOR_ID,
    verdict: "rejected",
    at: LEGACY_AT,
    done_at: LEGACY_DONE,
  });
  assert.equal(history[1].review_task_id, ROUND_ID);
});

test("2R ⓑ 새 칸 없는 옛 항목 뒤에 «같은 task_id · verdict · done_at» 소비 -> 옛 규칙대로 중복(계수 1 그대로 · 원장 바이트 무변)", () => {
  // 옛 판이 중복으로 보던 꼴은 새 칸이 한쪽에만 있어도 그대로 중복이다.
  const dir = mkdtempSync(join(tmpdir(), "hyk514-legacy-"));
  try {
    const ledgerPath = join(dir, "reject-streak.json");
    writeFileSync(ledgerPath, legacyLedgerText(), "utf8");
    const reviewPath = join(dir, "review.md");
    writeFileSync(
      reviewPath,
      `task_id: ${FOR_ID}\nfor: ${FOR_ID}\nverdict: rejected\n\n>>> DONE: REVIEW @ ${LEGACY_DONE}\n`,
      "utf8",
    );
    const res = spawnSync(
      process.execPath,
      [
        join(HERE, "reject-streak.mjs"),
        "record",
        "--review",
        reviewPath,
        "--ledger",
        ledgerPath,
      ],
      { encoding: "utf8", env: isolatedChildEnv() },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /DUPLICATE/);
    assert.equal(readFileSync(ledgerPath, "utf8"), legacyLedgerText());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("2R ⓑ 새 칸 있는 항목 뒤에 새 칸 없는 소비(수동 record CLI)가 오면 옛 규칙 -> done_at 이 다르면 +1 · 새 항목에는 새 칸이 «없다»", () => {
  const dir = mkdtempSync(join(tmpdir(), "hyk514-legacy2-"));
  try {
    const ledgerPath = join(dir, "reject-streak.json");
    const seeded = {
      schema_version: 1,
      issues: {
        [ISSUE]: {
          streak: 1,
          history: [
            {
              task_id: FOR_ID,
              verdict: "rejected",
              at: LEGACY_AT,
              done_at: LEGACY_DONE,
              review_task_id: ROUND_ID,
              review_dropped_at: "2026-12-01 09:00 KST",
            },
          ],
        },
      },
    };
    writeFileSync(ledgerPath, JSON.stringify(seeded, null, 2) + "\n", "utf8");
    const reviewPath = join(dir, "review.md");
    writeFileSync(
      reviewPath,
      `task_id: ${FOR_ID}\nfor: ${FOR_ID}\nverdict: rejected\n\n>>> DONE: REVIEW @ 2026-12-01 11:00:00 KST\n`,
      "utf8",
    );
    const res = spawnSync(
      process.execPath,
      [
        join(HERE, "reject-streak.mjs"),
        "record",
        "--review",
        reviewPath,
        "--ledger",
        ledgerPath,
      ],
      { encoding: "utf8", env: isolatedChildEnv() },
    );
    assert.equal(res.status, 0, res.stderr);
    const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
    assert.equal(ledger.issues[ISSUE].streak, 2);
    assert.deepEqual(Object.keys(ledger.issues[ISSUE].history[1]), [
      "task_id",
      "verdict",
      "at",
      "done_at",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 순수 판정표: 마지막 항목(L) · 새 소비(N) -> 중복 여부. 기대값은 손으로 적었다.
const R1 = "HYK-9514-review-1";
const R2 = "HYK-9514-review-2";
const D1 = "2026-12-15 09:00 KST";
const D2 = "2026-12-15 10:00 KST";
function reviewText({ doneAt, verdict = "rejected", forId = FOR_ID }) {
  const done = doneAt
    ? `\n>>> DONE: REVIEW @ ${doneAt}\n`
    : "\n>>> BLOCKED: 합성\n";
  return `task_id: ${R1}\nfor: ${forId}\nverdict: ${verdict}\n${done}`;
}
function lastEntry(fields) {
  return { task_id: FOR_ID, verdict: "rejected", at: "t", ...fields };
}
function ledgerWith(entry) {
  return {
    schema_version: 1,
    issues: { [ISSUE]: { streak: 1, history: [entry] } },
  };
}
const X = "2026-12-15 09:30:00 KST";
const Y = "2026-12-15 10:30:00 KST";
const DUP_TABLE = [
  [
    "L 칸없음(done null) · N 칸있음(done null) -> 옛 규칙 중복",
    lastEntry({ done_at: null }),
    { doneAt: null, rt: R1, rd: D1 },
    true,
  ],
  [
    "L 칸없음(done X) · N 칸있음(done Y) -> 옛 규칙 새 항목",
    lastEntry({ done_at: X }),
    { doneAt: Y, rt: R1, rd: D1 },
    false,
  ],
  [
    "L 칸있음(done null) · N 칸있음 같은 라운드(done X) -> 새 규칙 중복",
    lastEntry({ done_at: null, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: X, rt: R1, rd: D1 },
    true,
  ],
  [
    "L 칸있음(done X) · N 칸있음 같은 라운드(done Y) -> 새 규칙 중복",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: Y, rt: R1, rd: D1 },
    true,
  ],
  [
    "L 칸있음 · N dropped_at 다름(done 다름) -> 새 항목",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: Y, rt: R1, rd: D2 },
    false,
  ],
  [
    "L 칸있음 · N review task_id 다름(done 다름) -> 새 항목",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: Y, rt: R2, rd: D1 },
    false,
  ],
  [
    "L 칸있음(done X) · N 칸없음(done Y) -> 옛 규칙 새 항목",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: Y },
    false,
  ],
  [
    "L 칸있음(done X) · N 칸없음(done X) -> 옛 규칙 중복",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: X },
    true,
  ],
  [
    "L 칸있음 · N 칸 반쪽(review task_id 만) -> 칸 없음으로 보고 옛 규칙(done 다름 -> 새 항목)",
    lastEntry({ done_at: X, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: Y, rt: R1 },
    false,
  ],
  [
    "같은 라운드여도 verdict 가 다르면(approved) 새 항목",
    lastEntry({ done_at: null, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: X, rt: R1, rd: D1, verdict: "approved" },
    false,
  ],
  [
    "같은 라운드여도 for: 값이 다르면 새 항목",
    lastEntry({ done_at: null, review_task_id: R1, review_dropped_at: D1 }),
    { doneAt: X, rt: R1, rd: D1, forId: "HYK-9514-coder-2" },
    false,
  ],
];
for (const [name, last, n, expectDup] of DUP_TABLE) {
  test(`2R ⓑ 판정표: ${name}`, () => {
    const result = computeRecord({
      reviewText: reviewText(n),
      ledger: ledgerWith(last),
      at: "t2",
      reviewTaskId: n.rt,
      reviewDroppedAt: n.rd,
    });
    assert.equal(result.ok, true);
    assert.equal(result.duplicate, expectDup);
  });
}

test("2R ⓑ 항목 모양: 칸 둘은 «값이 있을 때만» 적힌다(없으면 옛 모양 그대로 · 순서 task_id verdict at done_at review_task_id review_dropped_at)", () => {
  const base = { issueId: ISSUE, taskId: FOR_ID, verdict: "rejected", at: "t" };
  const keys = (ledger) => Object.keys(ledger.issues[ISSUE].history[0]);
  assert.deepEqual(keys(applyOutcome({}, base)), ["task_id", "verdict", "at"]);
  assert.deepEqual(keys(applyOutcome({}, { ...base, doneAt: X })), [
    "task_id",
    "verdict",
    "at",
    "done_at",
  ]);
  assert.deepEqual(
    keys(
      applyOutcome(
        {},
        {
          ...base,
          doneAt: null,
          reviewTaskId: undefined,
          reviewDroppedAt: null,
        },
      ),
    ),
    ["task_id", "verdict", "at", "done_at"],
  );
  assert.deepEqual(
    applyOutcome(
      {},
      { ...base, doneAt: X, reviewTaskId: R1, reviewDroppedAt: D1 },
    ).issues[ISSUE].history[0],
    {
      task_id: FOR_ID,
      verdict: "rejected",
      at: "t",
      done_at: X,
      review_task_id: R1,
      review_dropped_at: D1,
    },
  );
});

test("2R ⓑ lanes 보고는 새 칸이 있어도 없어도 바이트 같다(칸은 계수 읽기에 쓰이지 않는다)", () => {
  const plain = [
    { task_id: "HYK-9514-coder-1", verdict: "rejected", at: "a", done_at: X },
    { task_id: "HYK-9514-coder-1", verdict: "rejected", at: "b", done_at: Y },
  ];
  const withCells = plain.map((h) => ({
    ...h,
    review_task_id: R1,
    review_dropped_at: D1,
  }));
  const report = (history) =>
    formatLanesReport({
      ledger: {
        schema_version: 1,
        issues: { [ISSUE]: { streak: 2, history } },
      },
      issueId: ISSUE,
    });
  assert.deepEqual(report(withCells), report(plain));
});

// ── 2R ⓔ 핀 둘(판정 2020 (다)) ────────────────────────────────────────────
test("2R ⓔ⑴ 원장 경로 핀: 프로세스 cwd 가 harnessDir 본체와 «다른» 저장소여도 정지 종결의 계수 기록은 harnessDir 쪽 본체 원장에만 생기고 무관 cwd 저장소엔 0", () => {
  const [res] = runSteps({
    steps: [{ state: "BLOCKED", verdicts: ["rejected"] }],
    cwdRepo: true,
  });
  assert.equal(res.exit, 1);
  assert.equal(streakOf(res.ledgerText), 1, "harnessDir 쪽 본체 원장에 +1");
  assert.equal(
    res.otherLedgerText,
    null,
    "무관 cwd 저장소에는 원장이 생기지 않는다",
  );
});

test("2R ⓔ⑵ 호출 위치 핀: 정지 종결의 계수 기록 줄은 다른 부작용 줄(그림자 · 봉투 보관 · task 보관 · 중단 기록) «뒤» 맨 마지막에 찍힌다", () => {
  const [res] = runSteps({
    steps: [{ state: "BLOCKED", verdicts: ["rejected"] }],
  });
  const lines = res.stdout.split("\n").filter((l) => l.length > 0);
  const at = (needle) => lines.findIndex((l) => l.includes(needle));
  const record = at("reject-streak auto-record:");
  assert.ok(record >= 0, `기록 줄이 있어야 한다: ${res.stdout}`);
  for (const needle of [
    "retire-author-shadow:",
    "envelope-archive: review round preserved",
    "envelope-archive: review round TASK file preserved",
    "abort-record-writer:",
  ]) {
    const idx = at(needle);
    assert.ok(idx >= 0, `부작용 줄이 있어야 한다: ${needle}`);
    assert.ok(idx < record, `${needle} 줄이 계수 기록 줄보다 먼저여야 한다`);
  }
  assert.equal(record, lines.length - 1, "기록 줄이 마지막");
});

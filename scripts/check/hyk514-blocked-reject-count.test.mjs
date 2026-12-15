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

const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY_HANDSHAKE_PATH = join(HERE, "relay-handshake.mjs");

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
    { encoding: "utf8", cwd, env: isolatedChildEnv() },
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

// HYK-515 (책임자 판정 2026-12-20 1422 7-1 · 상신 1356 A «표지 뒤 기본 꺼짐»):
// 정지 종결(BLOCKED · NEEDS_INPUT) 검토 반려가 같은 for: 로 연속 두 번 오면 둘째가
// reject-streak.mjs 의 옛 중복 블록(task_id + verdict + done_at null === null)에
// 삼켜져 계수가 1 에 머문다(HYK-514 «정직 한계»). 이 파일이 고정하는 것:
//   ⭐표지 켬(관제실 표지 `reject-streak-stopped-key.flag` 있음 · 시험은 합성 임시
//   폴더의 표지 파일을 env 로 가리킨다):
//     A  같은 라벨 · dropped_at 보존 · 정지 rejected 두 번(본문 다름) -> 2
//     A' NEEDS_INPUT 판 · BLOCKED/NEEDS_INPUT 섞임 -> 2
//     B  같은 결과 파일 두 번 -> 1 (원장 바이트 무변 · DUPLICATE 한 줄)
//     C  다른 라벨 · 같은 for: -> 2
//     D  지문 없는 옛 null 항목 뒤 -> 1 (옛 규칙)
//     E  정상(DONE) 갈래 항목에는 result_fingerprint 키가 없다
//     F  514 정지 -> 같은 라운드 완료 -> 1
//     G  지문 칸 모양(/^[0-9a-f]{64}$/)
//   ⭐표지 꺼짐(없는 합성 경로 · 기본): A · A' · C 가 1(옛 판 값) · 원장에
//   `result_fingerprint` 글자 0.
// ⛔기대값은 이 파일 안에 손으로 적은 값(계수 1 · 2)이다 -- 프로덕션 함수로 만들지
// 않는다. ⛔지문 값은 시험이 스스로 계산해 대조하지 않는다(모양만 본다).
// ⛔실제 관제실 표지 · 실제 원장 · 실제 Orca 조회 0 -- 전부 저장소 밖 mkdtemp 의 합성
// git 저장소(+ 링크드 워크트리)에서만 돈다. 정지 종결 갈래는 Orca 조회에 닿지 않아
// 실제 소비 입구(scripts/relay/relay-consume.mjs)를 그대로 자식으로 띄운다. 정지 → 완료
// 칸(F)만 DONE 갈래(진위 그림자의 실 Orca 조회 결선)를 타므로 «조회 미결선» 구동 스크립트로
// 같은 결선 함수(wireRejectStreakStoppedKey)와 같은 CLI 함수를 부른다.
// 시계: 새 칸은 전부 시계를 주입한다(hyk514 3R roundTimes 재사용 · `clock` 인자 필수).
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
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { isolatedChildEnv } from "./admission-ledger-env-isolation.mjs";
import { CONTROL_ROOM_ROOT } from "./pm-guard.mjs";

// 시험 주입 전용 env 이름(손으로 적은 값 -- 자식이 내보낸 상수와 아래에서 대조한다).
const STOPPED_KEY_FLAG_ENV = "REJECT_STREAK_STOPPED_KEY_FLAG_PATH";

const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY_CONSUME_PATH = join(HERE, "..", "relay", "relay-consume.mjs");
const RELAY_HANDSHAKE_PATH = join(HERE, "relay-handshake.mjs");

const ISSUE = "HYK-9515";
const ROUND_ID = "HYK-9515-review-1";
const FOR_ID = "HYK-9515-coder-1";
const REC = (n) =>
  `reject-streak auto-record: ${ISSUE} <- ${FOR_ID} verdict=rejected -> streak=${n}`;
const DUP_LINE = `reject-streak auto-record: DUPLICATE -- ${ISSUE} <- ${FOR_ID} verdict=rejected already last-recorded (streak=1 unchanged), ledger not rewritten`;

// 시험 전용 시계(주입). 모듈 로드 때 «한 번» 읽어 고정한다 -- 시나리오마다 시계를 다시
// 읽지 않으므로 같은 라운드의 dropped_at · DONE 줄이 단계 사이에 갈라지지 않는다.
const ANCHOR_MS = Date.now();
const fixedClock = () => ANCHOR_MS;

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function initMainRepo() {
  const dir = mkdtempSync(join(tmpdir(), "hyk515-main-"));
  mkdirSync(join(dir, ".harness"), { recursive: true });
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

function addLinkedWorktree(mainDir) {
  const linkedDir = mkdtempSync(join(tmpdir(), "hyk515-linked-"));
  rmSync(linkedDir, { recursive: true, force: true });
  const branch = `wt-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  git(mainDir, ["worktree", "add", "-b", branch, linkedDir]);
  return linkedDir;
}

function normalize(text, dirs) {
  let out = text;
  for (const dir of dirs) {
    out = out.split(dir).join("<DIR>");
    out = out.split(dir.replace(/\\/g, "/")).join("<DIR>");
  }
  return out;
}

function kstAgo(nowMs, minAgo, { seconds }) {
  const iso = new Date(nowMs + 9 * 3600 * 1000 - minAgo * 60000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, seconds ? 19 : 16)} KST`;
}

// hyk514 3R roundTimes 와 같은 꼴: 시계를 «한 번» 읽고 같은 요청에는 같은 문자열.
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

// 한 단계 = 한 번의 소비. state: BLOCKED | NEEDS_INPUT | DONE.
function stepFiles(harnessDir, step, times) {
  const {
    state,
    verdicts = ["rejected"],
    reason = "합성 사유",
    roundId = ROUND_ID,
    forId = FOR_ID,
    droppedMinAgo = 120,
    doneMinAgo = 60,
  } = step;
  mkdirSync(harnessDir, { recursive: true });
  const head = git(harnessDir, ["rev-parse", "HEAD"]);
  writeFileSync(
    join(harnessDir, "review-task.md"),
    `task_id: ${roundId}\ndropped_at: ${times.at(droppedMinAgo, { seconds: false })}\nhead_commit: ${head}\n`,
    "utf8",
  );
  const verdictLines = verdicts.map((v) => `verdict: ${v}\n`).join("");
  const tail =
    state === "DONE"
      ? `>>> DONE: REVIEW @ ${times.at(doneMinAgo, { seconds: true })}\ndone_stamped_by: finalize-done\n`
      : `>>> ${state}: ${reason}\n`;
  writeFileSync(
    join(harnessDir, "review.md"),
    `task_id: ${roundId}\nfor: ${forId}\n${verdictLines}role: REVIEW\nhead_commit: ${head}\n\n${tail}`,
    "utf8",
  );
}

// 구동 스크립트(정지 → 완료 칸 전용): relay-consume 과 «같은» 결선 함수를 부른 뒤 같은
// CLI 함수를 부른다. 진위 그림자 조회(실 Orca)는 결선하지 않는다.
const DRIVER_SOURCE = (consumeUrl, handshakeUrl) =>
  `import { wireRejectStreakStoppedKey } from ${JSON.stringify(consumeUrl)};\n` +
  `import { runRelayHandshakeCli } from ${JSON.stringify(handshakeUrl)};\n` +
  `wireRejectStreakStoppedKey();\nrunRelayHandshakeCli();\n`;

function consume({ harnessDir, cwd, flagPath, dirs, via }) {
  const env = isolatedChildEnv({ [STOPPED_KEY_FLAG_ENV]: flagPath });
  const args =
    via.kind === "driver"
      ? [via.path, "review", harnessDir]
      : [RELAY_CONSUME_PATH, "review", harnessDir];
  const res = spawnSync(process.execPath, args, {
    encoding: "utf8",
    cwd,
    env,
  });
  assert.equal(res.error, undefined, `spawn must succeed: ${res.error}`);
  assert.notEqual(res.status, null, "process must not be signal-killed");
  return {
    exit: res.status,
    stdout: normalize(res.stdout ?? "", dirs),
    stderr: normalize(res.stderr ?? "", dirs),
  };
}

function ledgerPathOf(mainDir) {
  return join(mainDir, ".harness", "reject-streak.json");
}

function readLedgerText(mainDir) {
  const p = ledgerPathOf(mainDir);
  return existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : null;
}

// 합성 «본체 + 링크드 워크트리» 에서 단계들을 차례로 소비한다. `marker` = on | off.
// on = 합성 임시 폴더에 실제로 만든 표지 파일 · off = 없는 합성 경로.
function runSteps({
  steps,
  marker,
  clock,
  seedLedgerText = null,
  driver = false,
}) {
  assert.equal(typeof clock, "function", "새 칸은 시계를 주입해야 한다");
  const times = roundTimes(clock);
  const mainDir = initMainRepo();
  const linkedDir = addLinkedWorktree(mainDir);
  const scratch = mkdtempSync(join(tmpdir(), "hyk515-scratch-"));
  try {
    const flagPath = join(scratch, "reject-streak-stopped-key.flag");
    if (marker === "on") writeFileSync(flagPath, "on\n", "utf8");
    const via = { kind: "consume", path: null };
    if (driver) {
      via.kind = "driver";
      via.path = join(scratch, "driver.mjs");
      writeFileSync(
        via.path,
        DRIVER_SOURCE(
          pathToFileURL(RELAY_CONSUME_PATH).href,
          pathToFileURL(RELAY_HANDSHAKE_PATH).href,
        ),
        "utf8",
      );
    }
    if (seedLedgerText !== null) {
      writeFileSync(ledgerPathOf(mainDir), seedLedgerText, "utf8");
    }
    const harnessDir = join(linkedDir, ".harness");
    const dirs = [linkedDir, mainDir, scratch];
    const out = [];
    for (const step of steps) {
      stepFiles(harnessDir, step, times);
      const res = consume({
        harnessDir,
        cwd: mainDir,
        flagPath,
        dirs,
        via,
      });
      out.push({ ...res, ledgerText: readLedgerText(mainDir) });
    }
    return out;
  } finally {
    rmSync(linkedDir, { recursive: true, force: true });
    rmSync(mainDir, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

function streakOf(ledgerText) {
  if (ledgerText === null) return null;
  return JSON.parse(ledgerText).issues?.[ISSUE]?.streak ?? null;
}

function historyOf(ledgerText) {
  return JSON.parse(ledgerText).issues[ISSUE].history;
}

const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

// 지문 없는 «옛» 정지 항목 한 건이 있는 원장(515 이전 판이 남긴 모양).
const OLD_NULL_ENTRY_LEDGER =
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
              at: "2026-12-01 10:00:00",
              done_at: null,
            },
          ],
        },
      },
    },
    null,
    2,
  ) + "\n";

// ── 표지 켬 ─────────────────────────────────────────────────────────────────
for (const [name, steps] of [
  [
    "A BLOCKED 둘(같은 라벨 · 같은 dropped_at · 본문 다름)",
    [
      { state: "BLOCKED", reason: "첫 정지 사유" },
      { state: "BLOCKED", reason: "둘째 정지 사유(다른 본문)" },
    ],
  ],
  [
    "A' NEEDS_INPUT 둘(본문 다름)",
    [
      { state: "NEEDS_INPUT", reason: "첫 필요 입력" },
      { state: "NEEDS_INPUT", reason: "둘째 필요 입력(다른 본문)" },
    ],
  ],
  [
    "A' BLOCKED 뒤 NEEDS_INPUT(섞임)",
    [
      { state: "BLOCKED", reason: "첫 정지 사유" },
      { state: "NEEDS_INPUT", reason: "둘째는 필요 입력" },
    ],
  ],
]) {
  test(`표지 켬 ${name} -> 계수 2 · history 2건 · 둘째 기록 줄 streak=2`, () => {
    const out = runSteps({ steps, marker: "on", clock: fixedClock });
    assert.equal(out[0].exit, 1, "정지 종결의 종료 코드는 그대로 1");
    assert.equal(streakOf(out[0].ledgerText), 1);
    assert.ok(out[0].stdout.includes(REC(1)), out[0].stdout);
    assert.equal(streakOf(out[1].ledgerText), 2);
    assert.equal(historyOf(out[1].ledgerText).length, 2);
    assert.ok(out[1].stdout.includes(REC(2)), out[1].stdout);
    const history = historyOf(out[1].ledgerText);
    assert.notEqual(
      history[0].result_fingerprint,
      history[1].result_fingerprint,
      "본문이 다르면 지문이 다르다",
    );
  });
}

test("표지 켬 정지 셋(본문 모두 다름) -> 계수 3", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    steps: [
      { state: "BLOCKED", reason: "사유 1" },
      { state: "BLOCKED", reason: "사유 2" },
      { state: "NEEDS_INPUT", reason: "사유 3" },
    ],
  });
  assert.equal(streakOf(out[2].ledgerText), 3);
  assert.equal(historyOf(out[2].ledgerText).length, 3);
});

test("표지 켬 B 같은 결과 파일을 두 번 소비 -> 계수 1 · 둘째는 DUPLICATE 한 줄 · 원장 바이트 무변", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    steps: [
      { state: "BLOCKED", reason: "같은 본문" },
      { state: "BLOCKED", reason: "같은 본문" },
    ],
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(streakOf(out[1].ledgerText), 1);
  assert.equal(
    out[1].ledgerText,
    out[0].ledgerText,
    "중복이면 원장을 다시 쓰지 않는다",
  );
  assert.ok(out[1].stdout.includes(DUP_LINE), out[1].stdout);
  assert.equal(historyOf(out[1].ledgerText).length, 1);
});

test("표지 켬 C 다른 라벨 · 같은 for: 로 본문이 다른 정지 둘 -> 계수 2", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    steps: [
      {
        state: "BLOCKED",
        reason: "첫 정지",
        roundId: "HYK-9515-review-1",
        droppedMinAgo: 150,
      },
      {
        state: "BLOCKED",
        reason: "첫 정지",
        roundId: "HYK-9515-review-2",
        droppedMinAgo: 90,
      },
    ],
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(
    streakOf(out[1].ledgerText),
    2,
    "다른 검토 라벨의 둘째 정지 반려는 센다(결과 파일 본문의 task_id 줄이 달라 지문도 다르다)",
  );
  assert.equal(historyOf(out[1].ledgerText).length, 2);
});

test("표지 켬 D 지문 없는 옛 null 항목 뒤의 정지 반려 -> 계수 1(옛 규칙 · 원장 바이트 무변 · DUPLICATE 한 줄)", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    seedLedgerText: OLD_NULL_ENTRY_LEDGER,
    steps: [{ state: "BLOCKED", reason: "옛 항목 뒤의 다른 본문" }],
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(out[0].ledgerText, OLD_NULL_ENTRY_LEDGER);
  assert.ok(out[0].stdout.includes(DUP_LINE), out[0].stdout);
});

test("표지 켬 E 정상(DONE) 갈래 반려 항목에는 result_fingerprint 키가 없다", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    driver: true,
    steps: [{ state: "DONE", verdicts: ["rejected"] }],
  });
  const text = out[0].ledgerText;
  assert.notEqual(text, null, `DONE 반려는 계수에 오른다: ${out[0].stderr}`);
  assert.equal(streakOf(text), 1);
  assert.ok(
    !text.includes("result_fingerprint"),
    "DONE 갈래 호출은 한 글자도 안 바뀐다",
  );
});

test("표지 켬 F 514 정지 뒤 같은 라운드 완료 소비 -> 계수 1 · history 1건 · 둘째는 DUPLICATE 한 줄", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    driver: true,
    steps: [
      { state: "BLOCKED", reason: "정지" },
      { state: "DONE", verdicts: ["rejected"] },
    ],
  });
  assert.equal(streakOf(out[0].ledgerText), 1);
  assert.equal(streakOf(out[1].ledgerText), 1);
  assert.equal(historyOf(out[1].ledgerText).length, 1);
  assert.equal(out[1].ledgerText, out[0].ledgerText);
  assert.ok(out[1].stdout.includes(DUP_LINE), out[1].stdout);
});

test("표지 켬 G 정지 반려 항목의 칸 모양(키 집합 · 지문 64자 소문자 16진)", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    steps: [{ state: "BLOCKED", reason: "모양" }],
  });
  const [entry] = historyOf(out[0].ledgerText);
  assert.deepEqual(Object.keys(entry).sort(), [
    "at",
    "done_at",
    "result_fingerprint",
    "review_dropped_at",
    "review_task_id",
    "task_id",
    "verdict",
  ]);
  assert.match(entry.result_fingerprint, FINGERPRINT_RE);
  assert.equal(entry.done_at, null);
});

test("표지 켬 (정직 한계 고정 -- 고치지 않는다) 첫 본문 · 다른 본문 · 첫 본문으로 돌아온 셋째 -> 직전 항목 지문만 비교하므로 3", () => {
  const out = runSteps({
    marker: "on",
    clock: fixedClock,
    steps: [
      { state: "BLOCKED", reason: "본문 X" },
      { state: "BLOCKED", reason: "본문 Y" },
      { state: "BLOCKED", reason: "본문 X" },
    ],
  });
  assert.equal(
    streakOf(out[2].ledgerText),
    3,
    "닫히는 쪽 한계가 아니라 지문 과다 계수 칸: 본문이 되돌아오면 한 번 더 센다",
  );
});

test("표지 켬 · 분 경계를 넘는 가짜 시계에서도 같은 라운드의 dropped_at 은 단계 사이에 같고 계수는 2", () => {
  const nextBoundary = (Math.floor(Date.now() / 60000) + 1) * 60000;
  let reads = 0;
  const boundaryClock = () => nextBoundary - 1000 + 2000 * reads++;
  const out = runSteps({
    marker: "on",
    clock: boundaryClock,
    steps: [
      { state: "BLOCKED", reason: "경계 전" },
      { state: "BLOCKED", reason: "경계 뒤(본문 다름)" },
    ],
  });
  assert.equal(reads, 1, "시계는 한 번의 연속 소비 안에서 한 번만 읽힌다");
  assert.equal(streakOf(out[1].ledgerText), 2);
  const history = historyOf(out[1].ledgerText);
  assert.equal(history[0].review_dropped_at, history[1].review_dropped_at);
});

// ── 표지 꺼짐(없는 합성 경로 · 기본) ───────────────────────────────────────────
const OFF_CASES = [
  [
    "A BLOCKED 둘(본문 다름)",
    [
      { state: "BLOCKED", reason: "첫 정지 사유" },
      { state: "BLOCKED", reason: "둘째 정지 사유(다른 본문)" },
    ],
  ],
  [
    "A' NEEDS_INPUT 둘(본문 다름)",
    [
      { state: "NEEDS_INPUT", reason: "첫 필요 입력" },
      { state: "NEEDS_INPUT", reason: "둘째 필요 입력(다른 본문)" },
    ],
  ],
  [
    "C 다른 라벨 · 같은 for:",
    [
      {
        state: "BLOCKED",
        reason: "첫 정지",
        roundId: "HYK-9515-review-1",
        droppedMinAgo: 150,
      },
      {
        state: "BLOCKED",
        reason: "첫 정지",
        roundId: "HYK-9515-review-2",
        droppedMinAgo: 90,
      },
    ],
  ],
];
for (const [name, steps] of OFF_CASES) {
  test(`표지 꺼짐 ${name} -> 계수 1 (옛 판 값) · 원장에 result_fingerprint 글자 0 · 둘째는 DUPLICATE 한 줄 · 원장 바이트 무변`, () => {
    const out = runSteps({ steps, marker: "off", clock: fixedClock });
    assert.equal(out[0].exit, 1);
    assert.equal(streakOf(out[0].ledgerText), 1);
    assert.equal(streakOf(out[1].ledgerText), 1);
    assert.ok(
      !out[1].ledgerText.includes("result_fingerprint"),
      "꺼짐에서는 원장에 지문 글자가 0 이다",
    );
    assert.equal(out[1].ledgerText, out[0].ledgerText);
    assert.ok(out[1].stdout.includes(DUP_LINE), out[1].stdout);
    assert.ok(out[0].stdout.includes(REC(1)), out[0].stdout);
  });
}

test("표지 꺼짐 첫 항목의 칸 모양 -- 지문 · 새 키 없이 옛 판의 6칸(at 제외 값은 손으로 적은 값)", () => {
  const out = runSteps({
    marker: "off",
    clock: fixedClock,
    steps: [{ state: "BLOCKED", reason: "모양" }],
  });
  const [entry] = historyOf(out[0].ledgerText);
  assert.deepEqual(Object.keys(entry), [
    "task_id",
    "verdict",
    "at",
    "done_at",
    "review_task_id",
    "review_dropped_at",
  ]);
  assert.equal(entry.task_id, FOR_ID);
  assert.equal(entry.verdict, "rejected");
  assert.equal(entry.done_at, null);
  assert.equal(entry.review_task_id, ROUND_ID);
});

// ── 표지 읽기(결선) 단위 ───────────────────────────────────────────────────────
// scripts/check/* 는 scripts/relay/* 를 import 할 수 없다(eslint 경계) -- 단위 칸은
// 소비 입구 모듈을 «자식 프로세스» 에서 불러 결과를 JSON 한 줄로 받는다.
function inChild(body) {
  const code =
    `import * as consume from ${JSON.stringify(pathToFileURL(RELAY_CONSUME_PATH).href)};\n` +
    `import * as handshake from ${JSON.stringify(pathToFileURL(RELAY_HANDSHAKE_PATH).href)};\n` +
    `const out = await (async () => {\n${body}\n})();\n` +
    `process.stdout.write(JSON.stringify(out));\n`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: isolatedChildEnv(),
  });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

test("표지 기본 경로는 관제실 루트(CONTROL_ROOM_ROOT)에서만 파생된다 · env 가 비어 있지 않으면 env", () => {
  const got = inChild(`
    const E = consume.STOPPED_KEY_FLAG_ENV;
    return {
      envName: E,
      def: consume.STOPPED_KEY_FLAG_DEFAULT_PATH,
      none: consume.resolveStoppedKeyFlagPath({}),
      empty: consume.resolveStoppedKeyFlagPath({ [E]: "" }),
      set: consume.resolveStoppedKeyFlagPath({ [E]: "합성/경로" }),
    };
  `);
  const expectedDefault = `${CONTROL_ROOM_ROOT}/reject-streak-stopped-key.flag`;
  assert.equal(got.envName, STOPPED_KEY_FLAG_ENV);
  assert.equal(got.def, expectedDefault);
  assert.equal(got.none, expectedDefault);
  assert.equal(got.empty, expectedDefault);
  assert.equal(got.set, "합성/경로");
});

test("표지 «존재» 판정: 있으면 켬 · 없으면 꺼짐 · 확인하다 던지거나 참이 아닌 값이면 꺼짐(안전측)", () => {
  const got = inChild(`
    const env = { [consume.STOPPED_KEY_FLAG_ENV]: "합성/표지" };
    const seen = [];
    const on = consume.isStoppedKeyFlagOn(env, (p) => { seen.push(p); return true; });
    return {
      on,
      seen,
      off: consume.isStoppedKeyFlagOn(env, () => false),
      truthy: consume.isStoppedKeyFlagOn(env, () => "yes"),
      threw: consume.isStoppedKeyFlagOn(env, () => { throw new Error("권한 없음"); }),
    };
  `);
  assert.deepEqual(got, {
    on: true,
    seen: ["합성/표지"],
    off: false,
    truthy: false,
    threw: false,
  });
});

test("결선 함수는 이전 기본값을 돌려주고 on 불리언만 내려보낸다", () => {
  const got = inChild(`
    const env = { [consume.STOPPED_KEY_FLAG_ENV]: "합성/표지" };
    const first = consume.wireRejectStreakStoppedKey({ env, existsFn: () => true });
    const second = consume.wireRejectStreakStoppedKey({ env, existsFn: () => false });
    const last = handshake.configureRejectStreakStoppedKeyDefaults({});
    return { first: { ...first }, second: { ...second }, last: { ...last } };
  `);
  assert.deepEqual(got, {
    first: {},
    second: { on: true },
    last: { on: false },
  });
});

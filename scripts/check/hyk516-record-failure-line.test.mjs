// HYK-516 (책임자 판정 2026-12-16 1620 §3 · 1720 §1): 정지 종결(BLOCKED ·
// NEEDS_INPUT)로 닫힌 «검토 반려» 의 연속 반려 계수 기록(HYK-514)이 «실패» 하면
// 지금까지는 흔적 없이 삼켰다. 이 파일이 고정하는 것:
//   ⓐ 실패(원장 JSON 손상 · 원장 자리가 디렉터리 · 기록기가 던짐)에서 본체
//      `.harness/reject-streak-record-failures.jsonl` 에 «정확히 1줄»:
//      키 넷(at · role · task_id · reason) · reason 160자 이하 · 경로 글자 0.
//   ⓑ 정지 종결의 종료 코드 · stdout · stderr · 다른 부작용 파일 목록은 기록을
//      시도하지 않은 때(같은 합성 입력에서 verdict 만 approved)와 같다 · 성공
//      갈래와 «시도 안 한» 갈래(approved · 0줄 · 2줄 · CODER · VERIFY · 격리
//      아님)는 실패 파일을 만들지도 바꾸지도 않는다.
//   ⓒ 실패 줄 쓰기마저 실패해도(`.harness/` 폴더 없음 · 실패 파일 자리가 디렉터리)
//      종료 코드 · stdout · stderr 그대로 · 상한 200줄(199 → 200 · 200 이상은
//      바이트 무변).
//   ⓓ 같은 라운드가 두 번 실패하면 줄 둘(중복 판정 없음).
//
// ⛔기대값은 이 파일 안에 손으로 적은 값이다(프로덕션 함수로 만들지 않는다).
// ⛔실제 저장소 `.harness/` · 관제실 · 통역은 건드리지 않는다 -- 전부 저장소 밖
// mkdtemp 의 합성 git 저장소(+ 링크드 워크트리)에서만 돈다.
// 시계: 새 줄의 `at` 은 정지 종결이 받는 `now` 에서만 나온다 -- 자식 모듈 구동 칸이
// `now` 를 주입해 `TZ` 가 달라도 같은 ISO 문자열이 나옴을 못 박는다. 자식 CLI 칸은
// 실제 시계를 읽으므로 `at` 의 «모양» 만 본다. 심는 dropped_at 은 실행 시점
// 시계에서 한 시간 앞으로 만든다(HYK-514 시험과 같은 방법).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, dirname, basename, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { isolatedChildEnv } from "./admission-ledger-env-isolation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY_HANDSHAKE_PATH = join(HERE, "relay-handshake.mjs");

const ISSUE = "HYK-9516";
const ROUND_ID = "HYK-9516-review-1";
const FOR_ID = "HYK-9516-coder-1";
const FAILURE_FILE = "reject-streak-record-failures.jsonl";
const MAX_LINES = 200;
const MAX_REASON_CHARS = 160;
const BACKSLASH = String.fromCharCode(92);
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// 실행 시점 시계 기준 한 시간 전의 KST 문면(`YYYY-MM-DD HH:MM KST`).
function droppedAtOneHourAgo(nowMs = Date.now()) {
  const kstMs = nowMs + 9 * 3600 * 1000 - 3600 * 1000;
  const iso = new Date(kstMs).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} KST`;
}

function initMainRepo({ withHarnessSubdir = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hyk516-main-"));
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

function addLinkedWorktree(mainDir) {
  const linkedDir = mkdtempSync(join(tmpdir(), "hyk516-linked-"));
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

function writeRound(harnessDir, roleFile, content, nowMs = Date.now()) {
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(
    join(harnessDir, `${roleFile}-task.md`),
    `task_id: ${ROUND_ID}\ndropped_at: ${droppedAtOneHourAgo(nowMs)}\n`,
    "utf8",
  );
  writeFileSync(join(harnessDir, `${roleFile}.md`), content, "utf8");
}

function normalize(text, dirs) {
  let out = text;
  for (const dir of dirs) {
    out = out.split(dir).join("<DIR>");
    out = out.split(dir.split(sep).join("/")).join("<DIR>");
  }
  return out;
}

// 실제 소비 진입점(`node relay-handshake.mjs <role> <harnessDir>`)을 자식
// 프로세스로 돈다 -- HYK-514 시험과 같은 구동 방식.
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

// 폴더 안의 모든 이름(상대 · `/` 구분 · 정렬) -- `.git` 은 뺀다.
function listTree(root, prefix = "") {
  if (!existsSync(root)) return null;
  const names = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    names.push(rel);
    if (entry.isDirectory()) {
      names.push(...(listTree(join(root, entry.name), rel) ?? []));
    }
  }
  return names.sort();
}

function failurePathOf(mainDir) {
  return join(mainDir, ".harness", FAILURE_FILE);
}

function readFailureState(mainDir) {
  const p = failurePathOf(mainDir);
  if (!existsSync(p)) return { kind: "absent", text: null, lines: [] };
  if (statSync(p).isDirectory()) return { kind: "dir", text: null, lines: [] };
  const text = readFileSync(p, "utf8");
  const lines = text
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l));
  return { kind: "file", text, lines };
}

function readLedgerText(mainDir) {
  const p = join(mainDir, ".harness", "reject-streak.json");
  return existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : null;
}

// 본체 `.harness/` 안에 시험이 미리 심는 것들(원장 · 실패 파일 · 실패 파일 자리 디렉터리 · 임의 변형).
function seedMainHarness(
  mainDir,
  { seedLedgerText, seedFailureText, failureAsDir, mutateMain },
) {
  if (seedLedgerText !== null) {
    writeFileSync(
      join(mainDir, ".harness", "reject-streak.json"),
      seedLedgerText,
      "utf8",
    );
  }
  if (seedFailureText !== null) {
    writeFileSync(failurePathOf(mainDir), seedFailureText, "utf8");
  }
  if (failureAsDir) mkdirSync(failurePathOf(mainDir), { recursive: true });
  if (mutateMain) mutateMain(mainDir);
}

// 합성 «본체 + 링크드 워크트리» 한 벌로 `times` 번 소비한다.
function runRound({
  roleFile = "review",
  state = "BLOCKED",
  verdicts,
  seedLedgerText = null,
  mutateMain = null,
  withHarnessSubdir = true,
  seedFailureText = null,
  failureAsDir = false,
  times = 1,
}) {
  const mainDir = initMainRepo({ withHarnessSubdir });
  const linkedDir = addLinkedWorktree(mainDir);
  try {
    seedMainHarness(mainDir, {
      seedLedgerText,
      seedFailureText,
      failureAsDir,
      mutateMain,
    });
    writeRound(linkedDir, roleFile, resultText({ state, verdicts }));
    const dirs = [linkedDir, mainDir];
    const runs = [];
    for (let i = 0; i < times; i += 1) {
      runs.push(
        consume({
          roleFile,
          harnessDir: linkedDir,
          cwd: mainDir,
          dirsToNormalize: dirs,
        }),
      );
    }
    const failure = readFailureState(mainDir);
    return {
      ...runs[0],
      runs,
      ledgerText: readLedgerText(mainDir),
      failure,
      mainNames: listTree(join(mainDir, ".harness")),
      linkedNames: listTree(linkedDir),
      leakTokens: [basename(mainDir), basename(linkedDir), tmpdir()],
    };
  } finally {
    rmSync(linkedDir, { recursive: true, force: true });
    rmSync(mainDir, { recursive: true, force: true });
  }
}

function withoutFailureName(names) {
  return names === null ? null : names.filter((n) => n !== FAILURE_FILE);
}

// 기준선 대조: 종료 코드 · stdout · stderr · 다른 부작용 파일 목록이 같다.
function assertSameTermination(failing, control, label) {
  assert.equal(control.exit, 1, `${label}: 기준선의 종료 코드는 1`);
  assert.equal(failing.exit, control.exit, `${label}: 종료 코드`);
  assert.equal(failing.stdout, control.stdout, `${label}: stdout`);
  assert.equal(failing.stderr, control.stderr, `${label}: stderr`);
  assert.deepEqual(
    withoutFailureName(failing.mainNames),
    withoutFailureName(control.mainNames),
    `${label}: 본체 .harness 의 다른 부작용 파일 목록`,
  );
  assert.deepEqual(
    failing.linkedNames,
    control.linkedNames,
    `${label}: 링크드 워크트리 파일 목록`,
  );
}

function assertNoPathText(reason, leakTokens) {
  assert.ok(!reason.includes("/"), `사선 금지: ${reason}`);
  assert.ok(!reason.includes(BACKSLASH), `역사선 금지: ${reason}`);
  assert.ok(!reason.includes(sep), `경로 구분자 금지: ${reason}`);
  assert.doesNotMatch(
    reason,
    /(^|[^A-Za-z])[A-Za-z]:/,
    `드라이브 글자 금지: ${reason}`,
  );
  for (const token of leakTokens) {
    assert.ok(
      !reason.includes(token),
      `임시 폴더 이름 금지(${token}): ${reason}`,
    );
  }
}

const SEEDED_FAILURE_LINE = (n) => `{"seed":${n}}\n`;
function seededLines(count) {
  let out = "";
  for (let i = 0; i < count; i += 1) out += SEEDED_FAILURE_LINE(i);
  return out;
}

const CORRUPT_LEDGER = "{ 이건 JSON 이 아니다\n";
// 기록기가 «던지는» 원장: 모양 검사(issues 가 객체)는 통과하지만 history 가
// 순회 불가라 새 항목을 덧붙이는 자리에서 던진다.
const THROWING_LEDGER =
  JSON.stringify({
    schema_version: 1,
    issues: { [ISSUE]: { streak: 1, history: 5 } },
  }) + "\n";

// ── ⓐ 완료 조건 1: 실패 한 줄 ──────────────────────────────────────────────
const WRITABLE_FAILURES = [
  {
    name: "원장 JSON 손상",
    options: { seedLedgerText: CORRUPT_LEDGER },
    reasonHas: "LEDGER_INVALID_JSON",
    ledgerAfter: CORRUPT_LEDGER,
  },
  {
    name: "원장 자리가 디렉터리(읽기 실패)",
    options: {
      mutateMain: (mainDir) =>
        mkdirSync(join(mainDir, ".harness", "reject-streak.json"), {
          recursive: true,
        }),
    },
    reasonHas: "LEDGER_READ_FAILED",
    ledgerAfter: null,
  },
  {
    name: "기록기가 던짐(history 가 순회 불가)",
    options: { seedLedgerText: THROWING_LEDGER },
    reasonHas: "TypeError",
    ledgerAfter: THROWING_LEDGER,
  },
];

for (const sc of WRITABLE_FAILURES) {
  test(`ⓐ ${sc.name} -> 실패 파일에 정확히 1줄(키 넷 · role · task_id · reason ≤160 · 경로 글자 0) · 종료 코드·stdout·stderr·부작용 파일 목록은 기록을 시도하지 않은 때와 같다`, () => {
    const control = runRound({ verdicts: ["approved"], ...sc.options });
    const failing = runRound({ verdicts: ["rejected"], ...sc.options });
    assertSameTermination(failing, control, sc.name);
    assert.equal(
      control.failure.kind,
      "absent",
      "기준선(approved)은 실패 파일을 만들지 않는다",
    );
    assert.equal(failing.failure.kind, "file");
    assert.equal(failing.failure.lines.length, 1, "정확히 1줄");
    assert.ok(failing.failure.text.endsWith("\n"));
    assert.ok(
      failing.failure.text.startsWith('{"at":'),
      "키 순서: at 가 첫 키",
    );
    const row = failing.failure.lines[0];
    assert.deepEqual(Object.keys(row), ["at", "role", "task_id", "reason"]);
    assert.match(row.at, ISO_RE, "at 은 ISO(UTC) 문자열");
    assert.equal(row.role, "review");
    assert.equal(row.task_id, ROUND_ID);
    assert.equal(typeof row.reason, "string");
    assert.ok(
      row.reason.length > 0 && row.reason.length <= MAX_REASON_CHARS,
      `reason 길이 ${row.reason.length}`,
    );
    assert.ok(
      row.reason.includes(sc.reasonHas),
      `reason 에 ${sc.reasonHas}: ${row.reason}`,
    );
    assertNoPathText(row.reason, failing.leakTokens);
    assert.equal(failing.ledgerText, sc.ledgerAfter, "원장은 그대로");
    assert.ok(!failing.stderr.includes("reject-streak"));
  });
}

test("ⓐ NEEDS_INPUT 으로 닫혀도 같다 -> 실패 파일 1줄 · 종료 코드·stdout·stderr 는 기준선과 같다", () => {
  const options = { state: "NEEDS_INPUT", seedLedgerText: CORRUPT_LEDGER };
  const control = runRound({ verdicts: ["approved"], ...options });
  const failing = runRound({ verdicts: ["rejected"], ...options });
  assertSameTermination(failing, control, "NEEDS_INPUT");
  assert.equal(failing.failure.lines.length, 1);
  assert.equal(failing.failure.lines[0].task_id, ROUND_ID);
});

test("ⓐ 사유가 길거나 경로를 담은 오류 메시지여도 reason 은 160자 이하 · 경로 글자 0 (원장 자리 디렉터리 + 긴 합성 폴더 이름)", () => {
  const longName = `hyk516-${"x".repeat(150)}`;
  const failing = runRound({
    verdicts: ["rejected"],
    mutateMain: (mainDir) =>
      mkdirSync(join(mainDir, ".harness", "reject-streak.json", longName), {
        recursive: true,
      }),
  });
  assert.equal(failing.failure.lines.length, 1);
  const { reason } = failing.failure.lines[0];
  assert.ok(reason.length <= MAX_REASON_CHARS);
  assertNoPathText(reason, [...failing.leakTokens, longName]);
});

// HYK-516 P2-1 (판정 2026-12-16 2020 §2 ㄴ): «던짐» 갈래의 reason 은 오류의 «종류»
// (name · 있으면 code)만 담는다 -- 원문 오류 메시지가 다시 붙으면 빨강이 된다.
// 이 입력(history 가 순회 불가)의 TypeError 는 code 가 없으므로 기대값은 정확히
// `threw TypeError` 다(손으로 적은 값 · 플랫폼 갈래 무관). 일반 꼴은 `threw <name>`
// 또는 `threw <name> <대문자 code>` -- 그 뒤에 다른 글자가 붙으면 안 된다.
test("ⓐ HYK-516 P2-1 던짐 갈래의 reason 은 정확히 `threw <name>`(또는 `threw <name> <code>`) 꼴 -> 원문 오류 메시지가 붙지 않는다", () => {
  const failing = runRound({
    verdicts: ["rejected"],
    seedLedgerText: THROWING_LEDGER,
  });
  assert.equal(failing.failure.lines.length, 1, "정확히 1줄");
  const { reason } = failing.failure.lines[0];
  assert.equal(reason, "threw TypeError", `던짐 사유 정확 꼴: ${reason}`);
  assert.match(
    reason,
    /^threw [A-Za-z][A-Za-z0-9_]*( [A-Z][A-Z0-9_]*)?$/,
    `이름(· 코드) 뒤에 다른 글자 0: ${reason}`,
  );
});

// ── ⓑ 완료 조건 2: 시도하지 않은 갈래 · 성공 갈래는 실패 파일 0 ─────────────
const NO_ATTEMPT_VERDICTS = [
  ["approved", ["approved"]],
  ["verdict 0줄", []],
  ["rejected 둘(같은 값 둘)", ["rejected", "rejected"]],
  ["approved + rejected(다른 값 둘)", ["approved", "rejected"]],
];
for (const state of ["BLOCKED", "NEEDS_INPUT"]) {
  for (const [name, verdicts] of NO_ATTEMPT_VERDICTS) {
    test(`ⓑ ${state} + REVIEW + ${name} + 손상 원장 -> 실패 파일이 생기지 않는다(시도 안 함 = 실패 아님)`, () => {
      const r = runRound({ state, verdicts, seedLedgerText: CORRUPT_LEDGER });
      assert.equal(r.exit, 1);
      assert.equal(r.failure.kind, "absent");
      assert.equal(r.ledgerText, CORRUPT_LEDGER);
    });
    test(`ⓑ ${state} + REVIEW + ${name} + 이미 있는 실패 파일 -> 바이트 무변`, () => {
      const seeded = seededLines(3);
      const r = runRound({
        state,
        verdicts,
        seedLedgerText: CORRUPT_LEDGER,
        seedFailureText: seeded,
      });
      assert.equal(r.failure.text, seeded);
    });
  }
}

for (const roleFile of ["coder", "verify"]) {
  test(`ⓑ ${roleFile.toUpperCase()} 정지 종결 + rejected 1줄 + 손상 원장 -> 실패 파일이 생기지 않는다`, () => {
    const r = runRound({
      roleFile,
      verdicts: ["rejected"],
      seedLedgerText: CORRUPT_LEDGER,
    });
    assert.equal(r.exit, 1);
    assert.equal(r.failure.kind, "absent");
    assert.equal(r.ledgerText, CORRUPT_LEDGER);
  });
}

test("ⓑ 성공 갈래(계수 +1 이 기록됨) -> 실패 파일이 생기지 않는다 · 있던 파일은 바이트 무변", () => {
  const fresh = runRound({ verdicts: ["rejected"] });
  assert.equal(fresh.exit, 1);
  assert.notEqual(fresh.ledgerText, null, "계수가 +1 돼 원장이 생겼다");
  assert.equal(fresh.failure.kind, "absent");
  const seeded = seededLines(5);
  const withFile = runRound({
    verdicts: ["rejected"],
    seedFailureText: seeded,
  });
  assert.notEqual(withFile.ledgerText, null);
  assert.equal(withFile.failure.text, seeded);
});

test("ⓑ 같은 라운드를 두 번 소비해 둘째가 DUPLICATE(성공 갈래) 여도 실패 파일은 없다", () => {
  const r = runRound({ verdicts: ["rejected"], times: 2 });
  assert.ok(r.runs[1].stdout.includes("DUPLICATE"), r.runs[1].stdout);
  assert.equal(r.failure.kind, "absent");
});

test("ⓑ 격리 아님(harnessDir 가 어떤 git 워크트리에도 속하지 않음) -> 실패 파일 0 · 종료 코드·stdout·stderr 는 기준선과 같다", () => {
  function runUnisolated(verdict) {
    const mainDir = initMainRepo();
    const probeDir = mkdtempSync(join(tmpdir(), "hyk516-probe-"));
    try {
      writeFileSync(
        join(mainDir, ".harness", "reject-streak.json"),
        CORRUPT_LEDGER,
        "utf8",
      );
      writeRound(
        probeDir,
        "review",
        resultText({ state: "BLOCKED", verdicts: [verdict] }),
      );
      const out = consume({
        roleFile: "review",
        harnessDir: probeDir,
        cwd: mainDir,
        dirsToNormalize: [probeDir, mainDir],
      });
      return {
        ...out,
        failure: readFailureState(mainDir),
        mainNames: listTree(join(mainDir, ".harness")),
        probeNames: listTree(probeDir),
      };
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
  assert.equal(failing.failure.kind, "absent");
  assert.deepEqual(failing.mainNames, control.mainNames);
  assert.deepEqual(failing.probeNames, control.probeNames);
});

// ── ⓒ 완료 조건 3: 실패 줄 쓰기마저 실패해도 정지 종결은 그대로 ─────────────
test("ⓒ 실패 파일을 쓸 `.harness/` 폴더가 없음 -> 실패 줄 쓰기도 실패 · 던짐 전파 0 · 종료 코드·stdout·stderr 그대로 · 폴더를 새로 만들지 않는다", () => {
  const control = runRound({
    verdicts: ["approved"],
    withHarnessSubdir: false,
  });
  const failing = runRound({
    verdicts: ["rejected"],
    withHarnessSubdir: false,
  });
  assertSameTermination(failing, control, "폴더 없음");
  assert.equal(failing.failure.kind, "absent");
  assert.equal(failing.mainNames, null, "본체 .harness 를 만들어 내지 않는다");
  assert.ok(!failing.stderr.includes("Error"));
  assert.ok(!failing.stderr.includes("reject-streak"));
});

test("ⓒ 실패 파일 자리가 디렉터리 -> 쓰기 던짐을 삼킨다 · 종료 코드·stdout·stderr 그대로 · 디렉터리는 그대로", () => {
  const options = { seedLedgerText: CORRUPT_LEDGER, failureAsDir: true };
  const control = runRound({ verdicts: ["approved"], ...options });
  const failing = runRound({ verdicts: ["rejected"], ...options });
  assertSameTermination(failing, control, "실패 파일 자리 디렉터리");
  assert.equal(failing.failure.kind, "dir");
  assert.ok(!failing.stderr.includes("Error"));
});

test("ⓒ 상한: 이미 200줄인 실패 파일 -> 바이트 무변(조용히 안 쓴다) · 종료 코드·stdout·stderr 그대로", () => {
  const seeded = seededLines(MAX_LINES);
  const options = { seedLedgerText: CORRUPT_LEDGER, seedFailureText: seeded };
  const control = runRound({ verdicts: ["approved"], ...options });
  const failing = runRound({ verdicts: ["rejected"], ...options });
  assertSameTermination(failing, control, "200줄");
  assert.equal(failing.failure.text, seeded);
});

test("ⓒ 상한: 201줄 실패 파일도 바이트 무변", () => {
  const seeded = seededLines(MAX_LINES + 1);
  const failing = runRound({
    verdicts: ["rejected"],
    seedLedgerText: CORRUPT_LEDGER,
    seedFailureText: seeded,
  });
  assert.equal(failing.failure.text, seeded);
});

test("ⓒ 상한: 199줄 실패 파일 -> 200줄이 된다(마지막 줄이 새 줄 · 앞 199줄은 바이트 무변)", () => {
  const seeded = seededLines(MAX_LINES - 1);
  const failing = runRound({
    verdicts: ["rejected"],
    seedLedgerText: CORRUPT_LEDGER,
    seedFailureText: seeded,
  });
  assert.equal(failing.failure.lines.length, MAX_LINES);
  assert.ok(failing.failure.text.startsWith(seeded), "앞 199줄 바이트 무변");
  assert.equal(failing.failure.lines[MAX_LINES - 1].task_id, ROUND_ID);
});

// ── ⓓ 같은 라운드가 두 번 실패하면 ──────────────────────────────────────────
test("ⓓ 같은 라운드를 두 번 소비해 두 번 다 실패 -> 줄 둘(중복 판정 없음 · 계수 규칙 범위 밖) · 두 소비 모두 종료 코드·출력 같음", () => {
  const options = { seedLedgerText: CORRUPT_LEDGER, times: 2 };
  const control = runRound({ verdicts: ["approved"], ...options });
  const failing = runRound({ verdicts: ["rejected"], ...options });
  assert.equal(failing.failure.lines.length, 2);
  assert.equal(
    failing.failure.lines[0].task_id,
    failing.failure.lines[1].task_id,
  );
  assert.equal(
    failing.failure.lines[0].reason,
    failing.failure.lines[1].reason,
  );
  for (let i = 0; i < 2; i += 1) {
    assert.equal(failing.runs[i].exit, control.runs[i].exit);
    assert.equal(failing.runs[i].stdout, control.runs[i].stdout);
    assert.equal(failing.runs[i].stderr, control.runs[i].stderr);
  }
});

// ── ⓕ ⑴ `at` 은 정지 종결이 받는 `now` 에서만 나온다(시계 · TZ 무관) ────────
const INJECT_NOW_SCRIPT = [
  // 첫 인자는 자리표(inject)다 -- 소비 모듈의 «직접 실행» 판정이 argv[1] 글자를 보므로 그 자리에 모듈 주소를 두지 않는다.
  "const [href, role, harnessDir, nowMs] = process.argv.slice(2);",
  "const mod = await import(href);",
  "mod.checkRelayHandshake({ role, harnessDir, now: Number(nowMs) });",
].join("\n");

function runWithInjectedNow({ nowMs, tz }) {
  const mainDir = initMainRepo();
  const linkedDir = addLinkedWorktree(mainDir);
  try {
    writeFileSync(
      join(mainDir, ".harness", "reject-streak.json"),
      CORRUPT_LEDGER,
      "utf8",
    );
    writeRound(
      linkedDir,
      "review",
      resultText({ state: "BLOCKED", verdicts: ["rejected"] }),
      nowMs,
    );
    const res = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        INJECT_NOW_SCRIPT,
        "inject",
        pathToFileURL(RELAY_HANDSHAKE_PATH).href,
        "review",
        linkedDir,
        String(nowMs),
      ],
      { encoding: "utf8", cwd: mainDir, env: isolatedChildEnv({ TZ: tz }) },
    );
    assert.equal(res.error, undefined);
    assert.equal(
      res.status,
      0,
      `주입 자식은 0 으로 끝나야 한다: ${res.stderr}`,
    );
    return readFailureState(mainDir);
  } finally {
    rmSync(linkedDir, { recursive: true, force: true });
    rmSync(mainDir, { recursive: true, force: true });
  }
}

for (const tz of ["UTC", "Asia/Kolkata", "Pacific/Auckland"]) {
  test(`ⓕ ⑴ 주입한 now 가 그대로 실패 줄의 at 이 된다(자식 TZ=${tz}) -> 실제 시계 · 지역 시간대에 기대지 않는다`, () => {
    const nowMs = Date.now();
    const failure = runWithInjectedNow({ nowMs, tz });
    assert.equal(failure.lines.length, 1);
    assert.equal(failure.lines[0].at, new Date(nowMs).toISOString());
  });
}

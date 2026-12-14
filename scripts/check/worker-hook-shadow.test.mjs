// HYK-513-seat-hook-shadow-1 (coder-task.md §2ⓒ) -- tests for
// scripts/check/worker-hook-shadow.mjs, the shadow recorder a seat's
// `--mode shadow` settings file points at. Drives the real script as a child
// process (stdin JSON + env + cwd = a synthetic git repository under a fresh
// temp directory) and the exported pure builder with INJECTED guards. Nothing
// real is read or written. The synthetic V0/V1 comparison table (legitimate
// rows, known-bad rows, shadow-predicts-enforce) lives in
// scripts/supervisor/worker-seat-settings.test.mjs next to the generator.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SHADOW_LOG_ENV,
  SHADOW_MAX_LOG_BYTES,
  SHADOW_WRITE_TOOLS,
  buildErrorRecord,
  buildShadowRecord,
  isAbsoluteLogPath,
  reasonCode,
} from "./worker-hook-shadow.mjs";
import { checkRoleWrite } from "./role-guard.mjs";
import { checkDoneLineWrite } from "./done-line-write-guard.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RECORDER = path.join(HERE, "worker-hook-shadow.mjs");
const REAL_GUARDS = { checkRoleWrite, checkDoneLineWrite };

let sandbox;
let repoDir;

before(() => {
  sandbox = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), "hyk513-shadow-")),
  );
  repoDir = path.join(sandbox, "worktree");
  mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["init", "-q", repoDir], {
    stdio: "ignore",
    env: cleanEnv(),
  });
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(HARNESS_|GIT_)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

function runRecorder({ stdin, role = "CODER", log, script = RECORDER }) {
  const extra = {};
  if (role !== null) extra.HARNESS_ROLE = role;
  if (log !== undefined) extra[SHADOW_LOG_ENV] = log;
  return spawnSync(process.execPath, [script], {
    cwd: repoDir,
    input: typeof stdin === "string" ? stdin : JSON.stringify(stdin),
    encoding: "utf8",
    env: cleanEnv(extra),
    timeout: 60000,
  });
}

function writePayload(rel, extra = {}) {
  return {
    tool_name: "Write",
    tool_input: {
      file_path: path.join(repoDir, ...rel),
      content: "x",
      ...extra,
    },
  };
}

function lines(file) {
  const text = readFileSync(file, "utf8");
  return text === "" ? [] : text.trimEnd().split("\n");
}

let counter = 0;
function freshLog() {
  return path.join(sandbox, `log-${counter++}.jsonl`);
}

// ------------------------------------------------------------ env on / env off

test("env unset or empty: no record, no file anywhere, exit 0, stdout empty", () => {
  const entriesBefore = readdirSync(repoDir).length;
  for (const log of [undefined, ""]) {
    const r = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  }
  // no default log in the cwd (the synthetic worktree) or in the sandbox root
  assert.equal(
    readdirSync(repoDir).filter((n) => /\.jsonl?$/.test(n)).length,
    0,
  );
  assert.equal(
    readdirSync(sandbox).filter((n) => /\.jsonl$/.test(n) && !/^log-/.test(n))
      .length,
    0,
  );
  assert.equal(readdirSync(repoDir).length, entriesBefore);
});

test("env set: one line per call, appended; fields and types are fixed", () => {
  const log = freshLog();
  const t0 = Date.now();
  const r1 = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log });
  const r2 = runRecorder({
    stdin: writePayload([".harness", "verify.md"]),
    log,
  });
  const t1 = Date.now();
  for (const r of [r1, r2]) {
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  }
  const got = lines(log).map((l) => JSON.parse(l));
  assert.equal(got.length, 2);
  const [allow, deny] = got;
  assert.deepEqual(Object.keys(allow), [
    "v",
    "ts",
    "mode",
    "outcome",
    "role",
    "tool",
    "path",
    "verdict",
    "v1_exit",
    "deny_by",
    "role_guard",
    "done_line",
  ]);
  assert.equal(allow.v, 1);
  assert.equal(allow.mode, "shadow");
  assert.equal(allow.outcome, "judged");
  assert.equal(allow.role, "CODER");
  assert.equal(allow.tool, "Write");
  assert.equal(allow.path, path.join(repoDir, "src", "a.mjs"));
  assert.equal(allow.verdict, "allow");
  assert.equal(allow.v1_exit, 0);
  assert.deepEqual(allow.deny_by, []);
  assert.deepEqual(Object.keys(allow.role_guard), [
    "ok",
    "code",
    "reason",
    "warn",
  ]);
  assert.deepEqual(Object.keys(allow.done_line), ["ok", "code", "reason"]);
  assert.equal(deny.verdict, "deny");
  assert.equal(deny.v1_exit, 2);
  assert.deepEqual(deny.deny_by, ["role-guard"]);
  assert.equal(deny.role_guard.ok, false);
  assert.equal(deny.role_guard.code, "ROLE_OWNED_FILE");
  // ts: UTC ISO text, written by the child's own clock inside this window
  assert.match(allow.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const ts = Date.parse(allow.ts);
  assert.ok(ts >= t0 - 1000 && ts <= t1 + 1000, "ts is the child's real clock");
});

test("the written content is never stored", () => {
  const log = freshLog();
  runRecorder({
    stdin: writePayload(["src", "a.mjs"], {
      content: "SECRET-CONTENT-MARKER-513",
    }),
    log,
  });
  assert.equal(lines(log).length, 1);
  assert.equal(
    readFileSync(log, "utf8").includes("SECRET-CONTENT-MARKER-513"),
    false,
  );
});

test("a very long path is clipped and the record stays one short line", () => {
  const log = freshLog();
  const longName = "d".repeat(2500);
  runRecorder({ stdin: writePayload(["src", longName]), log });
  const [line] = lines(log);
  assert.ok(
    Buffer.byteLength(line) < 1500,
    `line bytes ${Buffer.byteLength(line)}`,
  );
  const rec = JSON.parse(line);
  assert.ok(rec.path.length <= 515);
  assert.equal(rec.verdict, "allow");
});

test("role missing is recorded as null with the guard's ROLE_UNSET warning", () => {
  const log = freshLog();
  const r = runRecorder({
    stdin: writePayload(["src", "a.mjs"]),
    role: null,
    log,
  });
  assert.equal(r.status, 0);
  const rec = JSON.parse(lines(log)[0]);
  assert.equal(rec.role, null);
  assert.equal(rec.role_guard.code, "ROLE_UNSET");
  assert.equal(rec.role_guard.warn, true);
  assert.equal(rec.verdict, "allow");
});

test("NotebookEdit is judged through notebook_path", () => {
  const log = freshLog();
  runRecorder({
    stdin: {
      tool_name: "NotebookEdit",
      tool_input: {
        notebook_path: path.join(repoDir, ".harness", "verify.md"),
      },
    },
    role: "CODER",
    log,
  });
  const rec = JSON.parse(lines(log)[0]);
  assert.equal(rec.tool, "NotebookEdit");
  assert.equal(rec.path, path.join(repoDir, ".harness", "verify.md"));
  assert.equal(rec.verdict, "deny");
});

test("calls that no guard would judge write no record (read tool, no path, non-object JSON)", () => {
  const log = freshLog();
  const inputs = [
    { tool_name: "Read", tool_input: { file_path: path.join(repoDir, "a") } },
    { tool_name: "Write", tool_input: {} },
    { tool_name: "Write" },
    "null",
    "[]",
    "42",
    '"text"',
  ];
  for (const stdin of inputs) {
    const r = runRecorder({ stdin, log });
    assert.equal(r.status, 0, JSON.stringify(stdin));
    assert.equal(r.stdout, "");
  }
  assert.equal(existsSync(log), false);
});

// ---------------------------------------------------- errors never reach exit

test("broken or empty stdin: exit 0, one STDIN_UNPARSEABLE error record, stdout empty", () => {
  const log = freshLog();
  for (const stdin of ["{not json", "", "   "]) {
    const r = runRecorder({ stdin, log });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
  const recs = lines(log).map((l) => JSON.parse(l));
  assert.equal(recs.length, 3);
  for (const rec of recs) {
    assert.equal(rec.outcome, "error");
    assert.equal(rec.error_code, "STDIN_UNPARSEABLE");
    assert.equal(rec.mode, "shadow");
    assert.equal(rec.role, "CODER");
  }
});

test("guard modules that cannot be imported: exit 0, GUARD_IMPORT_FAILED record, stdout empty", () => {
  // The recorder alone, in a tree with none of its sibling guard files.
  const lonely = path.join(sandbox, "lonely-judge", "scripts", "check");
  mkdirSync(lonely, { recursive: true });
  const copy = path.join(lonely, "worker-hook-shadow.mjs");
  copyFileSync(RECORDER, copy);
  const log = freshLog();
  const r = runRecorder({
    stdin: writePayload(["src", "a.mjs"]),
    log,
    script: copy,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  const rec = JSON.parse(lines(log)[0]);
  assert.equal(rec.outcome, "error");
  assert.equal(rec.error_code, "GUARD_IMPORT_FAILED");
  assert.equal(rec.tool, "Write");
});

function judgeTree(name, roleGuardSource) {
  const dir = path.join(sandbox, name, "scripts", "check");
  mkdirSync(dir, { recursive: true });
  copyFileSync(RECORDER, path.join(dir, "worker-hook-shadow.mjs"));
  writeFileSync(path.join(dir, "role-guard.mjs"), roleGuardSource);
  writeFileSync(
    path.join(dir, "done-line-write-guard.mjs"),
    "export function checkDoneLineWrite() { return { ok: true, reason: 'x' }; }\n",
  );
  return path.join(dir, "worker-hook-shadow.mjs");
}

test("a guard file with a syntax error is an import failure: exit 0, GUARD_IMPORT_FAILED record", () => {
  const script = judgeTree("syntax-judge", "this is not javascript (\n");
  const log = freshLog();
  const r = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log, script });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(JSON.parse(lines(log)[0]).error_code, "GUARD_IMPORT_FAILED");
});

test("a guard function that throws while judging: exit 0, JUDGE_THREW record", () => {
  const script = judgeTree(
    "throwing-judge",
    "export function checkRoleWrite() { throw new Error('boom'); }\n",
  );
  const log = freshLog();
  const r = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log, script });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  const rec = JSON.parse(lines(log)[0]);
  assert.equal(rec.outcome, "error");
  assert.equal(rec.error_code, "JUDGE_THREW");
});

test("log at its size cap: record skipped, file unchanged, one stderr line, exit 0", () => {
  const log = freshLog();
  writeFileSync(log, "");
  truncateSync(log, SHADOW_MAX_LOG_BYTES);
  const r = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.equal(statSync(log).size, SHADOW_MAX_LOG_BYTES);
  assert.match(r.stderr, /size cap/);
  assert.equal(r.stderr.trim().split("\n").length, 1);
  // one byte under the cap: still appends (the cap is checked before the write)
  truncateSync(log, SHADOW_MAX_LOG_BYTES - 1);
  const r2 = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log });
  assert.equal(r2.status, 0);
  assert.ok(statSync(log).size > SHADOW_MAX_LOG_BYTES - 1);
});

test("unwritable log (a directory, or a missing parent): exit 0, stdout empty, one stderr line, nothing created", () => {
  const asDir = path.join(sandbox, "log-is-a-dir.jsonl");
  mkdirSync(asDir);
  const r1 = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log: asDir });
  assert.equal(r1.status, 0);
  assert.equal(r1.stdout, "");
  assert.match(r1.stderr, /^worker-hook-shadow: log not (?:writable|readable)/);
  assert.equal(r1.stderr.trim().split("\n").length, 1);

  const missingParent = path.join(sandbox, "no-such-folder", "x.jsonl");
  const r2 = runRecorder({
    stdin: writePayload(["src", "a.mjs"]),
    log: missingParent,
  });
  assert.equal(r2.status, 0);
  assert.equal(r2.stdout, "");
  assert.match(r2.stderr, /log not writable \(ENOENT\)/);
  assert.equal(existsSync(path.join(sandbox, "no-such-folder")), false);
});

test("eight recorders appending to one log at once leave eight whole lines", async () => {
  const log = freshLog();
  const run = (i) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [RECORDER], {
        cwd: repoDir,
        env: cleanEnv({ HARNESS_ROLE: "CODER", [SHADOW_LOG_ENV]: log }),
        stdio: ["pipe", "ignore", "ignore"],
      });
      child.on("error", reject);
      child.on("close", (code) => resolve(code));
      child.stdin.end(JSON.stringify(writePayload(["src", `p${i}.mjs`])));
    });
  const codes = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(run));
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0, 0, 0]);
  const recs = lines(log).map((l) => JSON.parse(l));
  assert.equal(recs.length, 8);
  assert.deepEqual(recs.map((r) => path.basename(r.path)).sort(), [
    "p0.mjs",
    "p1.mjs",
    "p2.mjs",
    "p3.mjs",
    "p4.mjs",
    "p5.mjs",
    "p6.mjs",
    "p7.mjs",
  ]);
});

// -------------------------------------------------------- builder, injected guards

const FAKE_ROOT = "/synthetic/worktree";
const FAKE_INPUT = { file_path: `${FAKE_ROOT}/src/a.mjs` };
const allow = () => ({ ok: true, reason: "synthetic: allowed" });
const deny = () => ({ ok: false, reason: "synthetic: denied" });

test("builder reads the guards' answers (it does not decide by itself)", () => {
  const cell = (roleFn, doneFn) =>
    buildShadowRecord({
      role: "CODER",
      tool: "Write",
      toolInput: FAKE_INPUT,
      repoRoot: FAKE_ROOT,
      guards: { checkRoleWrite: roleFn, checkDoneLineWrite: doneFn },
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
  const aa = cell(allow, allow);
  assert.equal(aa.verdict, "allow");
  assert.equal(aa.v1_exit, 0);
  const da = cell(deny, allow);
  assert.deepEqual(
    [da.verdict, da.v1_exit, da.deny_by],
    ["deny", 2, ["role-guard"]],
  );
  const ad = cell(allow, deny);
  assert.deepEqual(
    [ad.verdict, ad.v1_exit, ad.deny_by],
    ["deny", 2, ["done-line-write-guard"]],
  );
  const dd = cell(deny, deny);
  assert.deepEqual(dd.deny_by, ["role-guard", "done-line-write-guard"]);
  assert.equal(aa.ts, "2026-12-13T00:00:00.000Z");
});

test("builder passes the same arguments the guards' own CLIs pass", () => {
  const seen = [];
  buildShadowRecord({
    role: "REVIEW",
    tool: "NotebookEdit",
    toolInput: { notebook_path: `${FAKE_ROOT}/n.ipynb`, new_source: "s" },
    repoRoot: FAKE_ROOT,
    guards: {
      checkRoleWrite: (a) => (seen.push(["role", a]), allow()),
      checkDoneLineWrite: (a) => (seen.push(["done", a]), allow()),
    },
  });
  assert.equal(seen[0][1].filePath, `${FAKE_ROOT}/n.ipynb`); // role-guard: file_path || notebook_path
  assert.equal(seen[0][1].role, "REVIEW");
  assert.equal(seen[0][1].repoRoot, FAKE_ROOT);
  assert.equal(seen[1][1].filePath, undefined); // done-line guard: file_path only
});

test("real guards through the builder: reason codes per guard branch (hand-written table)", () => {
  const root = FAKE_ROOT;
  const rec = (role, tool, rel, ti = {}) =>
    buildShadowRecord({
      role,
      tool,
      toolInput: {
        file_path: rel.startsWith("/") ? rel : `${root}/${rel}`,
        ...ti,
      },
      repoRoot: root,
      guards: REAL_GUARDS,
    });
  const table = [
    [
      rec("CODER", "Write", "src/a.mjs", { content: "x" }),
      "allow",
      "ROLE_ALLOWED",
      "NOT_RESULT_FILE",
    ],
    [
      rec("CODER", "Write", ".harness/verify.md", { content: "x" }),
      "deny",
      "ROLE_OWNED_FILE",
      "NO_DONE_LINE",
    ], // verify.md IS a regulated result file (no DONE line in this write)
    [
      rec("REVIEW", "Write", "src/a.mjs", { content: "x" }),
      "deny",
      "ROLE_LANE",
      "NOT_RESULT_FILE",
    ],
    [
      rec("REVIEW", "Write", ".harness/review.md", { content: "x" }),
      "allow",
      "ROLE_ALLOWED",
      "NO_DONE_LINE",
    ],
    [
      rec("PM", "Write", "src/a.mjs", { content: "x" }),
      "deny",
      "PM_IN_REPO",
      "NOT_RESULT_FILE",
    ],
    [
      // HYK-512 slice 2a: on Windows a driveless `/synthetic/...` has no known
      // location (rule B refuses PM), so the "genuinely outside" input is spelled
      // with a drive there (the Git-Bash `/c/...` form: it starts with `/`, which
      // the `rec` helper above leaves alone); elsewhere it is unchanged.
      rec(
        "PM",
        "Write",
        process.platform === "win32"
          ? "/c/synthetic-control-room/PM/pm.md"
          : "/synthetic/control-room/PM/pm.md",
        { content: "x" },
      ),
      "allow",
      "OUTSIDE_REPO",
      "OUTSIDE_REPO",
    ],
    [
      rec("ORCH", "Write", "src/a.mjs", { content: "x" }),
      "deny",
      "ORCH_LANE",
      "NOT_RESULT_FILE",
    ],
    [
      rec("CODER", "Write", ".harness/coder.md", {
        content: ">>> DONE: CODER @ 2026-12-13 08:00:00 KST",
      }),
      "deny",
      "ROLE_ALLOWED",
      "DONE_LINE_HAND_WRITTEN",
    ],
  ];
  for (const [r, verdict, roleCode, doneCode] of table) {
    assert.equal(r.verdict, verdict, JSON.stringify(r));
    assert.equal(r.role_guard.code, roleCode, JSON.stringify(r));
    assert.equal(r.done_line.code, doneCode, JSON.stringify(r));
  }
});

test("reasonCode: unknown wording is OTHER, never a guess; non-strings are OTHER", () => {
  assert.equal(reasonCode("something a guard never said"), "OTHER");
  assert.equal(reasonCode(undefined), "OTHER");
  assert.equal(reasonCode(42), "OTHER");
  assert.equal(reasonCode("role-guard: no file path provided"), "NO_PATH");
});

test("error record shape and the recorder's tool set (hand-written)", () => {
  const e = buildErrorRecord({
    role: "PM",
    tool: "Edit",
    errorCode: "X",
    now: new Date("2026-12-13T00:00:00.000Z"),
  });
  assert.deepEqual(e, {
    v: 1,
    ts: "2026-12-13T00:00:00.000Z",
    mode: "shadow",
    outcome: "error",
    role: "PM",
    tool: "Edit",
    error_code: "X",
  });
  assert.deepEqual(
    [...SHADOW_WRITE_TOOLS],
    ["Edit", "Write", "MultiEdit", "NotebookEdit"],
  );
  assert.equal(SHADOW_LOG_ENV, "HARNESS_HOOK_SHADOW_LOG");
  assert.equal(SHADOW_MAX_LOG_BYTES, 5 * 1024 * 1024);
});

// ------------------------------------- HYK-513-seat-hook-prep-1: absolute log path

// A relative / drive-relative / `~` log path would resolve against the hook's
// cwd (the worker's worktree) and create a file there. The recorder must skip:
// no file, no judgement, exactly one stderr line, exit 0, stdout empty. The
// expected values below are hand-written, not read back from the recorder.
// The same four values are "not absolute" on Windows AND on POSIX (a file
// literally named `C:x.jsonl` would be relative there), so no platform branch.
const NOT_ABSOLUTE_LOGS = [
  ["relative name", "rel-shadow.jsonl"],
  ["dot-relative", "./sub/rel-shadow.jsonl"],
  ["drive-relative C:x", "C:rel-shadow.jsonl"],
  ["tilde-leading", "~/rel-shadow.jsonl"],
];

for (const [label, value] of NOT_ABSOLUTE_LOGS) {
  test(`non-absolute log path (${label}): nothing created, one stderr line, exit 0, stdout empty`, () => {
    const cwdBefore = readdirSync(repoDir).sort();
    const sandboxBefore = readdirSync(sandbox).sort();
    const r = runRecorder({
      stdin: writePayload(["src", "a.mjs"]),
      log: value,
    });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(
      r.stderr,
      `worker-hook-shadow: log path is not absolute (${JSON.stringify(value)}) -- record skipped\n`,
    );
    assert.equal(r.stderr.trim().split("\n").length, 1);
    // the cwd (= the synthetic worktree) and the sandbox root are unchanged
    assert.deepEqual(readdirSync(repoDir).sort(), cwdBefore);
    assert.deepEqual(readdirSync(sandbox).sort(), sandboxBefore);
    assert.equal(existsSync(path.join(repoDir, path.basename(value))), false);
    assert.equal(existsSync(path.join(repoDir, "sub")), false);
  });
}

test("non-absolute log path: the guards are not even called (no judgement); absolute path is the control", () => {
  const marker = path.join(sandbox, "guard-called.marker");
  const script = judgeTree(
    "marker-judge",
    `import { writeFileSync } from "node:fs";\n` +
      `export function checkRoleWrite() { writeFileSync(${JSON.stringify(marker)}, "x"); return { ok: true, reason: "x" }; }\n`,
  );
  const r1 = runRecorder({
    stdin: writePayload(["src", "a.mjs"]),
    log: "rel-shadow.jsonl",
    script,
  });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r1.stdout, "");
  assert.match(r1.stderr, /log path is not absolute/);
  assert.equal(
    existsSync(marker),
    false,
    "guard must not run for a refused path",
  );

  const log = freshLog();
  const r2 = runRecorder({
    stdin: writePayload(["src", "a.mjs"]),
    log,
    script,
  });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(r2.stdout, "");
  assert.equal(r2.stderr, "");
  assert.equal(
    existsSync(marker),
    true,
    "control: guard runs for an absolute path",
  );
  assert.equal(lines(log).length, 1);
});

test("absolute log path (control): one record, same bytes-shape as before the change", () => {
  const log = freshLog();
  const r = runRecorder({ stdin: writePayload(["src", "a.mjs"]), log });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  const rec = JSON.parse(lines(log)[0]);
  assert.equal(rec.verdict, "allow");
  assert.equal(rec.v1_exit, 0);
});

test("isAbsoluteLogPath: hand-written table, one expectation set per platform", () => {
  const windows = process.platform === "win32";
  const table = [
    // [value, absolute on Windows, absolute on POSIX]
    ["C:\\logs\\a.jsonl", true, false],
    ["C:/logs/a.jsonl", true, false],
    ["\\\\host\\share\\a.jsonl", true, false],
    ["//host/share/a.jsonl", true, true],
    ["/logs/a.jsonl", false, true],
    ["\\logs\\a.jsonl", false, false],
    ["C:a.jsonl", false, false],
    ["a.jsonl", false, false],
    ["./a.jsonl", false, false],
    ["../a.jsonl", false, false],
    ["~/a.jsonl", false, false],
    ["", false, false],
  ];
  for (const [value, onWindows, onPosix] of table) {
    // both columns are checked on any host through the `platform` argument ...
    assert.equal(
      isAbsoluteLogPath(value, "win32"),
      onWindows,
      `win32 ${JSON.stringify(value)}`,
    );
    assert.equal(
      isAbsoluteLogPath(value, "linux"),
      onPosix,
      `linux ${JSON.stringify(value)}`,
    );
    // ... and the default (no argument) is the column of the host running this
    assert.equal(
      isAbsoluteLogPath(value),
      windows ? onWindows : onPosix,
      JSON.stringify(value),
    );
  }
  assert.equal(isAbsoluteLogPath(undefined), false);
  assert.equal(isAbsoluteLogPath(42), false);
});

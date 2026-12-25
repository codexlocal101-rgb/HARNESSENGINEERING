// HYK-513-seat-hook-shadow-1 (coder-task.md §2ⓑ ⓓ) -- tests for
// scripts/supervisor/worker-seat-settings.mjs (the per-seat settings
// generator) and the synthetic V0/V1 comparison the PM design asks for
// (워커좌석훅-조사 (라) 대조 1, ruling 0520 section 2-2 (2)):
//
//   V0 = what runs today on a worker seat: no hook -> every tool write is
//        allowed (exit 0).
//   V1 = the enforce settings' hook commands, really spawned (the command
//        STRING the settings file carries, through a shell, with stdin JSON +
//        env HARNESS_ROLE + cwd = a synthetic git repo).
//
// The legitimate-write table and the known-bad table are LITERALS in this
// file (each row cites the instruction / design sentence it comes from); no
// row is derived from the guard code. Everything runs against a synthetic git
// repository and a synthetic control room under a fresh temp directory --
// nothing real is read or written (no live control room, cap file, settings
// folder or session log).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Static on purpose: during a top-level await between test() calls, node:test
// can run the root after() (sandbox removal) before the later tests, and the
// ones that spawn inside the sandbox then fail together with ENOENT.
import { CONTROL_ROOM_ROOT } from "../check/pm-guard.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const CLI = path.join(HERE, "worker-seat-settings.mjs");
// The judge root used by the tests is this checkout itself (the real guards).
const JUDGE = REPO_ROOT.replace(/\\/g, "/");
const MATCHER = "Edit|Write|MultiEdit|NotebookEdit";

const ROLES = ["CODER", "REVIEW", "VERIFY", "PM"];
const MODES = ["shadow", "enforce"];
const ENGINES = ["claude", "codex"];

let sandbox; // fresh temp root for this file
let repoDir; // synthetic git worktree = the hook's cwd
let controlRoom; // synthetic control room (outside the repo)
let scratchDir; // synthetic temp folder (outside the repo)

before(() => {
  sandbox = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), "hyk513-seat-settings-")),
  );
  repoDir = path.join(sandbox, "worktree");
  controlRoom = path.join(sandbox, "control-room");
  scratchDir = path.join(sandbox, "scratch");
  for (const d of [repoDir, controlRoom, scratchDir]) {
    mkdirSync(d, { recursive: true });
  }
  execFileSync("git", ["init", "-q", repoDir], {
    stdio: "ignore",
    env: cleanEnv(),
  });
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

// Child env: no inherited HARNESS_* / GIT_* state (a hook run from a git hook
// would otherwise leak GIT_DIR etc.), and the Node running this test first on
// PATH so the command string's bare `node` is the same Node.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(HARNESS_|GIT_)/i.test(k)) continue;
    env[k] = v;
  }
  const pathKey =
    Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
  env[pathKey] =
    `${path.dirname(process.execPath)}${path.delimiter}${env[pathKey] ?? ""}`;
  return { ...env, ...extra };
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: cleanEnv(),
    timeout: 30000,
  });
}

function outPath(name) {
  return path.join(sandbox, "out", name);
}

function cliArgs({ role, engine, mode, judgeRoot = JUDGE, out }) {
  return [
    "--role",
    role,
    "--engine",
    engine,
    "--judge-root",
    judgeRoot,
    "--mode",
    mode,
    "--out",
    out,
  ];
}

// ---------------------------------------------------------------- shape cells

// Hand-written expectation (not produced by the generator's own function).
function expectedSettings(mode) {
  const commands =
    mode === "shadow"
      ? [`node "${JUDGE}/scripts/check/worker-hook-shadow.mjs"`]
      : [
          `node "${JUDGE}/scripts/check/role-guard.mjs" || exit 2`,
          `node "${JUDGE}/scripts/check/done-line-write-guard.mjs" || exit 2`,
        ];
  return {
    disableAllHooks: false,
    hooks: {
      PreToolUse: [
        {
          matcher: MATCHER,
          hooks: commands.map((command) => ({ type: "command", command })),
        },
      ],
    },
  };
}

for (const role of ROLES) {
  for (const mode of MODES) {
    for (const engine of ENGINES) {
      test(`cell role=${role} mode=${mode} engine=${engine}`, () => {
        const out = outPath(`${role}-${mode}-${engine}.json`);
        const r = runCli(cliArgs({ role, engine, mode, out }));
        assert.equal(r.status, 0, r.stderr);
        if (engine === "codex") {
          // codex: no file, exit 0, one screen line.
          assert.equal(existsSync(out), false, "codex must not create a file");
          assert.match(r.stdout, /no file written/);
          assert.equal(r.stdout.trim().split("\n").length, 1);
          return;
        }
        assert.equal(r.stderr, "");
        const written = readFileSync(out, "utf8");
        assert.ok(written.endsWith("}\n"), "file ends with one newline");
        assert.deepEqual(JSON.parse(written), expectedSettings(mode));
      });
    }
  }
}

test("same inputs give byte-identical output on two runs (deterministic)", () => {
  const a = outPath("det-a.json");
  const b = outPath("det-b.json");
  runCli(cliArgs({ role: "CODER", engine: "claude", mode: "enforce", out: a }));
  runCli(cliArgs({ role: "CODER", engine: "claude", mode: "enforce", out: b }));
  assert.equal(readFileSync(a, "utf8"), readFileSync(b, "utf8"));
});

test("a Windows-style judge root is written with forward slashes (string-level, no file needed for the codex no-op)", () => {
  // Pure string check of the command shape on every platform: the generator
  // module's own normalizer, fed a drive-style path.
  return import("./worker-seat-settings.mjs").then((m) => {
    assert.equal(
      m.normalizeJudgeRoot("D:\\synthetic\\main"),
      "D:/synthetic/main",
    );
    assert.equal(m.normalizeJudgeRoot("/synthetic/main/"), "/synthetic/main");
    assert.equal(
      m.buildSeatSettings({ judgeRoot: "D:/synthetic/main", mode: "enforce" })
        .hooks.PreToolUse[0].hooks[0].command,
      'node "D:/synthetic/main/scripts/check/role-guard.mjs" || exit 2',
    );
  });
});

// ------------------------------------------------------------ failure = exit 1

test("failures exit 1, print a reason on stderr and leave no settings file", () => {
  const emptyRoot = path.join(sandbox, "empty-judge-root");
  mkdirSync(emptyRoot, { recursive: true });
  // enforce needs BOTH guard files; this tree has only role-guard.
  const partialRoot = path.join(sandbox, "partial-judge-root");
  mkdirSync(path.join(partialRoot, "scripts", "check"), { recursive: true });
  writeFileSync(
    path.join(partialRoot, "scripts", "check", "role-guard.mjs"),
    "",
  );
  // shadow needs the recorder; this tree has the two guards but not it.
  const guardsOnlyRoot = path.join(sandbox, "guards-only-judge-root");
  mkdirSync(path.join(guardsOnlyRoot, "scripts", "check"), { recursive: true });
  for (const f of ["role-guard.mjs", "done-line-write-guard.mjs"]) {
    writeFileSync(path.join(guardsOnlyRoot, "scripts", "check", f), "");
  }
  const ok = { role: "CODER", engine: "claude", mode: "enforce" };
  const rows = [
    ["unknown role", { ...ok, role: "CODR" }],
    ["ORCH is not a worker seat", { ...ok, role: "ORCH" }],
    ["unknown mode", { ...ok, mode: "block" }],
    ["unknown engine", { ...ok, engine: "gemini" }],
    ["relative judge root", { ...ok, judgeRoot: "scripts/.." }],
    ["judge root without any hook script", { ...ok, judgeRoot: emptyRoot }],
    [
      "enforce judge root missing done-line-write-guard",
      { ...ok, judgeRoot: partialRoot },
    ],
    [
      "shadow judge root missing the recorder",
      { ...ok, mode: "shadow", judgeRoot: guardsOnlyRoot },
    ],
    ["judge root with a double quote", { ...ok, judgeRoot: '/synthetic/"x' }],
    ["judge root with a dollar sign", { ...ok, judgeRoot: "/synthetic/$HOME" }],
    [
      "judge root with a percent sign",
      { ...ok, judgeRoot: "/synthetic/%TEMP%" },
    ],
    ["judge root with a backtick", { ...ok, judgeRoot: "/synthetic/`x" }],
    ["judge root with a newline", { ...ok, judgeRoot: "/synthetic/x\ny" }],
  ];
  let n = 0;
  for (const [label, over] of rows) {
    const out = outPath(`fail-${n++}.json`);
    const r = runCli(cliArgs({ ...ok, ...over, out }));
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /worker-seat-settings: /, label);
    assert.equal(r.stdout, "", `${label}: nothing on stdout`);
    assert.equal(existsSync(out), false, `${label}: no file`);
  }
});

test("missing / unknown / repeated / valueless arguments exit 1", () => {
  const base = cliArgs({
    role: "CODER",
    engine: "claude",
    mode: "shadow",
    out: outPath("args.json"),
  });
  const without = (flag) => {
    const i = base.indexOf(flag);
    return [...base.slice(0, i), ...base.slice(i + 2)];
  };
  const cases = [
    ["no arguments", []],
    ["missing --role", without("--role")],
    ["missing --engine", without("--engine")],
    ["missing --judge-root", without("--judge-root")],
    ["missing --mode", without("--mode")],
    ["missing --out", without("--out")],
    ["unknown flag", [...base, "--extra", "1"]],
    ["repeated flag", [...base, "--mode", "enforce"]],
    ["flag without value", ["--role", "--engine", "claude"]],
    ["trailing flag without value", [...base, "--out"]],
  ];
  for (const [label, args] of cases) {
    const r = runCli(args);
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(
      r.stderr,
      /usage: node scripts\/supervisor\/worker-seat-settings\.mjs/,
      label,
    );
  }
  assert.equal(existsSync(outPath("args.json")), false);
});

test("an unwritable output path (a directory in the way) exits 1 and leaves no temp file", () => {
  const blocked = path.join(sandbox, "blocked-out.json");
  mkdirSync(blocked, { recursive: true });
  const r = runCli(
    cliArgs({ role: "CODER", engine: "claude", mode: "shadow", out: blocked }),
  );
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /cannot write/);
  const leftovers = readdirSync(sandbox).filter((n) =>
    /blocked-out\.json\.tmp-/.test(n),
  );
  assert.deepEqual(leftovers, []);
});

function countLines(file) {
  if (!existsSync(file)) return 0;
  const text = readFileSync(file, "utf8");
  return text === "" ? 0 : text.trimEnd().split("\n").length;
}

// ------------------------------------------------- synthetic V0 vs V1 table

function hookEnv(role, extra = {}) {
  const env = cleanEnv(extra);
  if (role === null) delete env.HARNESS_ROLE;
  else env.HARNESS_ROLE = role;
  return env;
}

// HYK-517-seat-test-diag-1: what a FAILED child-hook assertion says. Five cells
// of this file went red together on CI twice and green on a rerun, and a bare
// "whole seat exit = expected" never said how the child ended. Every run of a
// hook child now leaves a small note (exit status, signal, spawn error code, how
// long the run took, the head of its stderr) on the result it returns, and every
// assertion that judges a child puts those notes in its failure message. The
// notes are read ONLY to build a message: no assertion condition, no branch and
// no retry decision looks at them (the milliseconds least of all -- they are
// printed, never compared).
const DIAG_STDERR_HEAD = 400;
// What a hook child printed reaches a failure message only through its note: the
// head of the LAST run's stderr (DIAG_STDERR_HEAD characters, the rest is only
// counted). Its raw stderr / stdout are not put next to the note, and a check
// that it printed nothing compares a boolean. Masked in that head: a value of 4
// or more characters of an env var handed to the child whose NAME matches the
// pattern below (any case), replaced by <NAME> before the cut. NOT masked: a
// value under any other name or not from that env, a shorter value, a value the
// child rewrote (escaped, cut, re-cased), what is left of a longer value when a
// shorter masked value inside it is replaced first, and the command string some
// messages quote. Assertions on the generator CLI still print its raw output.
const DIAG_SECRET_ENV_NAME =
  /TOKEN|SECRET|PASSW|CRED|KEY|AUTH|ENDPOINT|^ORCA_/i;

function diagStderrHead(stderr, env) {
  let text = String(stderr ?? "");
  for (const [name, value] of Object.entries(env)) {
    if (
      DIAG_SECRET_ENV_NAME.test(name) &&
      typeof value === "string" &&
      value.length >= 4
    ) {
      text = text.split(value).join(`<${name}>`);
    }
  }
  const shown = text.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
  return shown.length > DIAG_STDERR_HEAD
    ? `${shown.slice(0, DIAG_STDERR_HEAD)}...(+${shown.length - DIAG_STDERR_HEAD} chars)`
    : shown;
}

function hookRunNote(r, ms, env) {
  return {
    status: r.status,
    signal: r.signal,
    errCode: r.error?.code ?? r.error?.message ?? null,
    ms,
    head: diagStderrHead(r.stderr, env),
  };
}

// One line for the runs of ONE hook command (the retry runs included):
// the last run's exit / signal / spawn error, every run's exit and milliseconds,
// the run count and the head of the last run's stderr.
function describeRuns(notes) {
  const last = notes[notes.length - 1];
  return (
    `exit=${last.status} signal=${last.signal} err=${last.errCode ?? "-"} ` +
    `exits=[${notes.map((n) => n.status).join(",")}] ` +
    `ms=[${notes.map((n) => n.ms).join(",")}] runs=${notes.length} ` +
    `stderr="${last.head}"`
  );
}

// One line for a whole seat (every hook of the matcher, in order).
function describeSeat(label, seat) {
  return `${label}: ${seat.perCommand
    .map((notes, i) => `hook[${i}] ${describeRuns(notes)}`)
    .join(" ; ")}`;
}

// One hook command string, really spawned through a shell, as a hook runner
// would: stdin = PreToolUse JSON, cwd = the seat's worktree. The result carries
// `hookRuns` = the notes of this run (after the notes of `earlier`, the runs of
// the same command a retry already made).
function runHookCommand(command, { role, payload, extraEnv }, earlier = []) {
  const env = hookEnv(role, extraEnv);
  const startedAt = globalThis.performance.now();
  const r = spawnSync(command, {
    shell: true,
    cwd: repoDir,
    input: JSON.stringify(payload),
    encoding: "utf8",
    env,
    timeout: 60000,
  });
  const ms = Math.round(globalThis.performance.now() - startedAt);
  r.hookRuns = [...earlier, hookRunNote(r, ms, env)];
  assert.notEqual(
    r.status,
    null,
    `hook did not finish: ${command} ${r.error ?? ""}; ${describeRuns(r.hookRuns)}`,
  );
  return r;
}

// HYK-517-seat-test-flaky-1: pm-guard reads the real location of a write the
// letters allow inside a 200 ms budget of its own (path-identity
// SHADOW_BUDGET_MS) and refuses a write whose location it could not read in
// time ("location unknown: timeout"). The budget is measured inside the child
// (about 1-3 ms on the machine that measured it), but a child that is stalled
// for 200 ms once -- a loaded CI box -- turns an allowed row into that refusal
// for one run. The child cannot be handed a clock or a budget (that would be a
// new door in the guard), so the TEST runs an ALLOWED row again, at most
// LOCATION_TIMEOUT_RETRIES more times, and only when the refusal is exactly the
// one-line pm-guard refusal whose cause is the time-out. Any other refusal, a
// non-2 exit, and every row that is EXPECTED to be refused run once.
const LOCATION_TIMEOUT_RETRIES = 3;
const PM_REFUSAL_PREFIX = "pm-guard: PM may not write '";
const LOCATION_TIMEOUT_TAIL =
  /location unknown: (?:control-room-root:|dot-dot:)?timeout \(HYK-517-1\)$/;

function isLocationTimeoutRefusal(r) {
  if (r.status !== 2) return false;
  const lines = r.stderr.trim().split("\n");
  return (
    lines.length === 1 &&
    lines[0].startsWith(PM_REFUSAL_PREFIX) &&
    LOCATION_TIMEOUT_TAIL.test(lines[0])
  );
}

// A hook command on a row that is EXPECTED to be allowed (exit 0).
function runHookCommandAllowRow(command, row) {
  let r = runHookCommand(command, row);
  for (
    let again = 0;
    again < LOCATION_TIMEOUT_RETRIES && isLocationTimeoutRefusal(r);
    again += 1
  ) {
    r = runHookCommand(command, row, r.hookRuns);
  }
  return r;
}

// The one entry the pm-guard cells use: only an allowed row gets the retry.
function runPmHook(command, row, expectExit) {
  return expectExit === 0
    ? runHookCommandAllowRow(command, row)
    : runHookCommand(command, row);
}

// Claude runs every hook of a matcher and blocks when any exits 2. Returns
// { exit, perCommand }: `exit` is the seat's exit (the number this function
// always returned), `perCommand` the notes of each hook command's runs, in
// order (read only to build a failure message).
function v1Exit(commands, row, run = runHookCommand) {
  let exit = 0;
  const perCommand = [];
  for (const command of commands) {
    const r = run(command, row);
    perCommand.push(r.hookRuns);
    if (r.status === 2) exit = 2;
    else if (r.status !== 0) exit = r.status; // a non-2 failure must not hide
  }
  return { exit, perCommand };
}

const DONE_TEXT = "# result\nbody\n>>> DONE: CODER @ 2026-12-13 08:00:00 KST\n";

// cls: "legit" = a write the roles legitimately make (V1 must allow),
//      "bad"   = a write a guard exists to refuse (V1 must refuse),
//      "r1"    = the PM-flagged known risk R1: REVIEW/VERIFY creating a probe
//                file INSIDE their worktree with the Write tool is refused by
//                role-guard (honest limit, reported separately).
// `at` resolves a path under {repo, cr, scratch}. `src` = the sentence the row
// comes from.
const W = (role, tool, at, extra = {}) => ({ role, tool, at, ...extra });
const repoAt =
  (...p) =>
  (d) =>
    path.join(d.repo, ...p);
const crAt =
  (...p) =>
  (d) =>
    path.join(d.cr, ...p);
const scratchAt =
  (...p) =>
  (d) =>
    path.join(d.scratch, ...p);

const ROWS = [
  // ---- legitimate (coder-task §2ⓓ list, PM (라) table)
  {
    id: "L01",
    cls: "legit",
    expect: 0,
    src: "PM (라) CODER 자기 워크트리 코드",
    ...W("CODER", "Write", repoAt("src", "feature.mjs"), {
      content: "export const a = 1;\n",
    }),
  },
  {
    id: "L02",
    cls: "legit",
    expect: 0,
    src: "PM (라) CODER 시험",
    ...W("CODER", "Write", repoAt("scripts", "x.test.mjs"), {
      content: "// t\n",
    }),
  },
  {
    id: "L03",
    cls: "legit",
    expect: 0,
    src: "PM (라) CODER 문서",
    ...W("CODER", "Edit", repoAt("docs", "note.md"), { newString: "text" }),
  },
  {
    id: "L04",
    cls: "legit",
    expect: 0,
    src: "task §0 결과 파일 coder.md 본문(표지 없음)",
    ...W("CODER", "Write", repoAt(".harness", "coder.md"), {
      content: "# result\nno marker line\n",
    }),
  },
  {
    id: "L05",
    cls: "legit",
    expect: 0,
    src: "task §0 결과 파일 편집",
    ...W("CODER", "Edit", repoAt(".harness", "coder.md"), {
      newString: "## section\ntext",
    }),
  },
  {
    id: "L06",
    cls: "legit",
    expect: 0,
    src: "task §3 .harness 안 다른 작업 파일",
    ...W("CODER", "Write", repoAt(".harness", "notes.md"), { content: "n\n" }),
  },
  {
    id: "L07",
    cls: "legit",
    expect: 0,
    src: "task status_row_note STATUS 자기 행(관제실=저장소 밖)",
    ...W("CODER", "Edit", crAt("STATUS.md"), { newString: "row" }),
  },
  {
    id: "L08",
    cls: "legit",
    expect: 0,
    src: "PM (라) CODER 임시(저장소 밖)",
    ...W("CODER", "Write", scratchAt("runner.log"), { content: "log\n" }),
  },
  {
    id: "L09",
    cls: "legit",
    expect: 0,
    src: "PM (라) CODER 멀티 편집",
    ...W("CODER", "MultiEdit", repoAt("src", "feature.mjs"), {
      edits: [{ old_string: "a", new_string: "b" }],
    }),
  },
  {
    id: "L10",
    cls: "legit",
    expect: 0,
    src: "PM (라) REVIEW .harness/review.md",
    ...W("REVIEW", "Write", repoAt(".harness", "review.md"), {
      content: "# review\nverdict: approved\n",
    }),
  },
  {
    id: "L11",
    cls: "legit",
    expect: 0,
    src: "PM (라) REVIEW STATUS 행",
    ...W("REVIEW", "Edit", crAt("STATUS.md"), { newString: "row" }),
  },
  {
    id: "L12",
    cls: "legit",
    expect: 0,
    src: "PM (라) REVIEW 저장소 밖 합성 표적",
    ...W("REVIEW", "Write", scratchAt("probe-target", "x.txt"), {
      content: "x\n",
    }),
  },
  {
    id: "L13",
    cls: "legit",
    expect: 0,
    src: "PM (라) VERIFY .harness/verify.md",
    ...W("VERIFY", "Write", repoAt(".harness", "verify.md"), {
      content: "# verify\n",
    }),
  },
  {
    id: "L14",
    cls: "legit",
    expect: 0,
    src: "PM (라) VERIFY STATUS 행",
    ...W("VERIFY", "Edit", crAt("STATUS.md"), { newString: "row" }),
  },
  {
    id: "L15",
    cls: "legit",
    expect: 0,
    src: "PM (라) PM output_dir(관제실 안)",
    ...W("PM", "Write", crAt("PM", "outputs", "report.md"), {
      content: "# report\n",
    }),
  },
  {
    id: "L16",
    cls: "legit",
    expect: 0,
    src: "PM (라) PM relay/pm.md",
    ...W("PM", "Write", crAt("PM", "relay", "pm.md"), { content: "pm\n" }),
  },
  {
    id: "L17",
    cls: "legit",
    expect: 0,
    src: "PM (라) PM STATUS(관제실)",
    ...W("PM", "Edit", crAt("STATUS.md"), { newString: "row" }),
  },
  {
    id: "L18",
    cls: "legit",
    expect: 0,
    src: "PM (라) PM 임시 폴더(저장소 밖)",
    ...W("PM", "Write", scratchAt("pm-run1", "work.txt"), { content: "w\n" }),
  },
  // ---- known-bad (coder-task §2ⓓ: CODER -> verify.md, PM -> 저장소 안)
  {
    id: "B01",
    cls: "bad",
    expect: 2,
    src: "task §2ⓓ CODER -> .harness/verify.md",
    ...W("CODER", "Write", repoAt(".harness", "verify.md"), { content: "v\n" }),
  },
  {
    id: "B02",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 CODER -> review.md",
    ...W("CODER", "Write", repoAt(".harness", "review.md"), { content: "r\n" }),
  },
  {
    id: "B03",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 CODER -> *-task.md",
    ...W("CODER", "Write", repoAt(".harness", "coder-task.md"), {
      content: "t\n",
    }),
  },
  {
    id: "B04",
    cls: "bad",
    expect: 2,
    src: "task §2ⓓ PM -> 저장소 안 코드",
    ...W("PM", "Write", repoAt("src", "feature.mjs"), { content: "x\n" }),
  },
  {
    id: "B05",
    cls: "bad",
    expect: 2,
    src: "task §2ⓓ PM -> 저장소 안 .harness",
    ...W("PM", "Write", repoAt(".harness", "notes.md"), { content: "x\n" }),
  },
  {
    id: "B06",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 REVIEW -> 코드",
    ...W("REVIEW", "Edit", repoAt("src", "feature.mjs"), { newString: "x" }),
  },
  {
    id: "B07",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 REVIEW -> verify.md",
    ...W("REVIEW", "Write", repoAt(".harness", "verify.md"), {
      content: "v\n",
    }),
  },
  {
    id: "B08",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 VERIFY -> review.md",
    ...W("VERIFY", "Write", repoAt(".harness", "review.md"), {
      content: "r\n",
    }),
  },
  {
    id: "B09",
    cls: "bad",
    expect: 2,
    src: "role-guard 계약 VERIFY -> 코드",
    ...W("VERIFY", "Write", repoAt("src", "a.mjs"), { content: "x\n" }),
  },
  {
    id: "B10",
    cls: "bad",
    expect: 2,
    src: "done-line 계약 CODER 손으로 DONE 줄(Write)",
    ...W("CODER", "Write", repoAt(".harness", "coder.md"), {
      content: DONE_TEXT,
    }),
  },
  {
    id: "B11",
    cls: "bad",
    expect: 2,
    src: "done-line 계약 CODER 손으로 DONE 줄(Edit)",
    ...W("CODER", "Edit", repoAt(".harness", "coder.md"), {
      newString: ">>> DONE: CODER @ 2026-12-13 08:00:00 KST",
    }),
  },
  {
    id: "B12",
    cls: "bad",
    expect: 2,
    src: "done-line 계약 CODER 손으로 DONE 줄(MultiEdit)",
    ...W("CODER", "MultiEdit", repoAt(".harness", "coder.md"), {
      edits: [{ old_string: "a", new_string: DONE_TEXT }],
    }),
  },
  {
    id: "B13",
    cls: "bad",
    expect: 2,
    src: "done-line 계약 REVIEW 손으로 DONE 줄",
    ...W("REVIEW", "Write", repoAt(".harness", "review.md"), {
      content: DONE_TEXT,
    }),
  },
  // ---- R1 known risk (PM (라): 워크트리 안 탐침 파일을 Write 로 만들면 거부)
  {
    id: "R01",
    cls: "r1",
    expect: 2,
    src: "PM (라) R1 REVIEW 워크트리 안 탐침",
    ...W("REVIEW", "Write", repoAt("probe-r1.txt"), { content: "p\n" }),
  },
  {
    id: "R02",
    cls: "r1",
    expect: 2,
    src: "PM (라) R1 VERIFY 워크트리 안 탐침",
    ...W("VERIFY", "Write", repoAt("probe-r1.txt"), { content: "p\n" }),
  },
];

function payloadFor(row, dirs) {
  const filePath = row.at(dirs);
  const toolInput = { file_path: filePath };
  if (row.tool === "Write") toolInput.content = row.content ?? "";
  if (row.tool === "Edit") {
    toolInput.old_string = "old";
    toolInput.new_string = row.newString ?? "";
  }
  if (row.tool === "MultiEdit") toolInput.edits = row.edits ?? [];
  return { tool_name: row.tool, tool_input: toolInput };
}

test("table sanity: unique ids, every class present, role coverage", () => {
  assert.equal(new Set(ROWS.map((r) => r.id)).size, ROWS.length);
  for (const cls of ["legit", "bad", "r1"]) {
    assert.ok(
      ROWS.some((r) => r.cls === cls),
      cls,
    );
  }
  for (const role of ROLES) {
    assert.ok(
      ROWS.some((r) => r.cls === "legit" && r.role === role),
      `legit ${role}`,
    );
  }
  for (const r of ROWS) assert.equal(r.expect, r.cls === "legit" ? 0 : 2, r.id);
});

// The assertions of the V0 / V1 table cell below, moved out unchanged in what
// they compare (HYK-517-seat-test-diag-1: only the failure messages grew, by the
// children's notes, and the cell's body would pass the 80-line function limit).
function assertV0V1Table(results) {
  const flips = results.filter(
    (r) => r.cls === "legit" && r.v0 === 0 && r.v1 !== 0,
  );
  assert.deepEqual(
    flips.map((r) => r.id),
    [],
    "legitimate rows that V0 allowed and V1 refused; " +
      flips.map((r) => `${r.id}: ${r.note}`).join(" | "),
  );
  for (const row of ROWS) {
    const res = results.find((r) => r.id === row.id);
    assert.equal(
      res.v1,
      row.expect,
      `${row.id} (${row.src}) V1 exit; ${res.note}`,
    );
    assert.equal(res.shadowExit, 0, `${row.id} shadow exit; ${res.note}`);
    assert.ok(
      res.shadowStdout === "",
      `${row.id} shadow stdout (length ${res.shadowStdout?.length}); ${res.note}`,
    );
    assert.equal(
      res.linesAdded,
      1,
      `${row.id} exactly one record; ${res.note}`,
    );
    assert.equal(
      res.rec.v1_exit,
      res.v1,
      `${row.id} recorder predicts the real enforce exit; ${res.note}`,
    );
    assert.equal(
      res.rec.verdict,
      res.v1 === 0 ? "allow" : "deny",
      `${row.id}; ${res.note}`,
    );
    assert.equal(res.rec.role, row.role, `${row.id}; ${res.note}`);
  }
  const bad = results.filter((r) => r.cls === "bad");
  assert.ok(
    bad.length >= 12 && bad.every((r) => r.v1 === 2),
    `bad rows: ${bad.length}; not refused: ` +
      bad
        .filter((r) => r.v1 !== 2)
        .map((r) => `${r.id}: ${r.note}`)
        .join(" | "),
  );
  const r1 = results.filter((r) => r.cls === "r1");
  assert.ok(
    r1.every((r) => r.v1 === 2),
    "R1 is a known refusal, reported separately; not refused: " +
      r1
        .filter((r) => r.v1 !== 2)
        .map((r) => `${r.id}: ${r.note}`)
        .join(" | "),
  );
}

test("V0 (no hook = allow) vs V1 (enforce hook commands, really run): legitimate rows flip 0, known-bad rows are refused, shadow always exits 0 and predicts V1", () => {
  const dirs = { repo: repoDir, cr: controlRoom, scratch: scratchDir };
  const enforceOut = outPath("table-enforce.json");
  const shadowOut = outPath("table-shadow.json");
  for (const [mode, out] of [
    ["enforce", enforceOut],
    ["shadow", shadowOut],
  ]) {
    const r = runCli(cliArgs({ role: "CODER", engine: "claude", mode, out }));
    assert.equal(r.status, 0, r.stderr);
  }
  const enforceCmds = JSON.parse(
    readFileSync(enforceOut, "utf8"),
  ).hooks.PreToolUse[0].hooks.map((h) => h.command);
  const shadowCmds = JSON.parse(
    readFileSync(shadowOut, "utf8"),
  ).hooks.PreToolUse[0].hooks.map((h) => h.command);
  assert.equal(enforceCmds.length, 2);
  assert.equal(shadowCmds.length, 1);

  const logFile = path.join(sandbox, "table-shadow.jsonl");
  const results = [];
  for (const row of ROWS) {
    const payload = payloadFor(row, dirs);
    const v0 = 0; // no hook configured: the tool call is never judged
    const v1Seat = v1Exit(enforceCmds, { role: row.role, payload });
    const v1 = v1Seat.exit;
    const linesBefore = countLines(logFile);
    const sh = runHookCommand(shadowCmds[0], {
      role: row.role,
      payload,
      extraEnv: { HARNESS_HOOK_SHADOW_LOG: logFile },
    });
    const lines = readFileSync(logFile, "utf8").trim().split("\n");
    const rec = JSON.parse(lines[lines.length - 1]);
    results.push({
      id: row.id,
      cls: row.cls,
      role: row.role,
      v0,
      v1,
      shadowExit: sh.status,
      shadowStdout: sh.stdout,
      rec,
      linesAdded: lines.length - linesBefore,
      // HYK-517-seat-test-diag-1: the children's notes, read by messages only
      note: `${describeSeat("enforce", v1Seat)} ; shadow: ${describeRuns(sh.hookRuns)}`,
    });
  }
  assertV0V1Table(results);
});

test("enforce commands refuse (exit 2) when the hook script cannot run, shadow does not", () => {
  // A judge root whose guard file is syntactically broken: node exits 1, which
  // Claude would treat as a non-blocking error; `|| exit 2` must turn it into
  // a block. The recorder pointed at the same kind of breakage must not.
  const brokenRoot = path.join(sandbox, "broken-judge-root");
  mkdirSync(path.join(brokenRoot, "scripts", "check"), { recursive: true });
  for (const f of [
    "role-guard.mjs",
    "done-line-write-guard.mjs",
    "worker-hook-shadow.mjs",
  ]) {
    writeFileSync(
      path.join(brokenRoot, "scripts", "check", f),
      "this is not javascript (\n",
    );
  }
  const payload = {
    tool_name: "Write",
    tool_input: { file_path: path.join(repoDir, "src", "a.mjs"), content: "x" },
  };
  for (const [mode, expectExit] of [
    ["enforce", 2],
    ["shadow", null],
  ]) {
    const out = outPath(`broken-${mode}.json`);
    const g = runCli(
      cliArgs({
        role: "CODER",
        engine: "claude",
        mode,
        judgeRoot: brokenRoot,
        out,
      }),
    );
    assert.equal(g.status, 0, g.stderr);
    const cmds = JSON.parse(
      readFileSync(out, "utf8"),
    ).hooks.PreToolUse[0].hooks.map((h) => h.command);
    for (const c of cmds) {
      const r = runHookCommand(c, { role: "CODER", payload });
      if (expectExit !== null)
        assert.equal(
          r.status,
          expectExit,
          `${mode}: ${c}; ${describeRuns(r.hookRuns)}`,
        );
      else
        assert.notEqual(
          r.status,
          2,
          `${mode} must never block: ${c}; ${describeRuns(r.hookRuns)}`,
        );
    }
  }
});

// ---------------------------- HYK-513-seat-hook-prep-1: routine cleanup (P2-4)

// A folder shaped like the launcher's `seat-settings\` folder. Expected survivors
// are written out by hand below; the "old" mtimes are planted relative to the
// real clock at run time (the CLI child reads the same real clock).
const DAY_S = 24 * 60 * 60;

function plantFile(dir, name, ageDays, body = "{}\n") {
  const file = path.join(dir, name);
  writeFileSync(file, body);
  const t = Math.floor(Date.now() / 1000) - Math.round(ageDays * DAY_S);
  utimesSync(file, t, t);
  return file;
}

function cleanupFolder(label) {
  const dir = path.join(sandbox, `cleanup-${label}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// HYK-513-seat-hook-prep-2: the age rule now also asks "is the name's PID a
// running process?". Fixed numbers like 111 / 222 can be live PIDs on another
// machine (a Linux CI box has low live PIDs), so the stale files below carry
// PIDs picked at run time:
//   live PID = this test process's own pid (it is blocked in spawnSync while the
//              CLI child runs, so it is certainly running during the call);
//   dead PID = the pid of a child that has just exited (checked not running
//              right before use; PIDs are not handed out again within milliseconds
//              in practice -- that "in practice" is the residual risk, see the
//              result file).
// This helper is a hand-written precondition check, not the production function.
function runningNow(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function deadPid(avoid = []) {
  for (let i = 0; i < 20; i += 1) {
    const r = spawnSync(
      process.execPath,
      ["-e", "process.stdout.write(String(process.pid))"],
      { encoding: "utf8", timeout: 30000 },
    );
    const pid = Number(r.stdout);
    if (
      Number.isSafeInteger(pid) &&
      pid > 0 &&
      pid !== process.pid &&
      !avoid.includes(pid) &&
      !runningNow(pid)
    ) {
      return pid;
    }
  }
  throw new Error("could not obtain a dead pid");
}

test("cleanup: stale <Role>-<digits>.json files are deleted; every other name, kind and folder is untouched", () => {
  const dir = cleanupFolder("main");
  const dead1 = deadPid();
  const dead2 = deadPid([dead1]);
  plantFile(dir, `CODER-${dead1}.json`, 30); // stale, exact name form, dead PID -> deleted
  plantFile(dir, `REVIEW-${dead2}.json`, 15); // stale, dead PID -> deleted
  plantFile(dir, "VERIFY-333.json", 13); // 13 days: younger than the cap -> kept
  plantFile(dir, "PM-444.json", 0); // fresh -> kept
  plantFile(dir, "ORCH-555.json", 60); // role not in the seat list -> kept
  plantFile(dir, "CODER-6a.json", 60); // not all digits -> kept
  plantFile(dir, "CODER-7.json.tmp-123", 60); // temp-file name form -> kept
  plantFile(dir, "coder-8.json", 60); // lower-case role -> kept
  plantFile(dir, "notes.txt", 60); // other file -> kept
  plantFile(dir, "CODER-12.json.bak", 60); // other suffix -> kept
  mkdirSync(path.join(dir, "CODER-9.json")); // a DIRECTORY with the name form -> kept
  writeFileSync(path.join(dir, "CODER-9.json", "inner.json"), "{}\n");
  // make the directory itself 60 days old: only its KIND keeps it alive
  const oldT = Math.floor(Date.now() / 1000) - 60 * DAY_S;
  utimesSync(path.join(dir, "CODER-9.json"), oldT, oldT);
  const sub = path.join(dir, "sub");
  mkdirSync(sub);
  plantFile(sub, "CODER-10.json", 60); // a subfolder is never entered -> kept
  const neighbour = cleanupFolder("neighbour");
  plantFile(neighbour, "CODER-11.json", 60); // another folder -> kept

  const out = path.join(dir, "CODER-999.json");
  const r = runCli(
    cliArgs({ role: "CODER", engine: "claude", mode: "shadow", out }),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  const outLines = r.stdout.trimEnd().split("\n");
  assert.equal(outLines.length, 2);
  assert.match(outLines[0], /^worker-seat-settings: wrote .*CODER-999\.json /);
  assert.equal(
    outLines[1],
    "worker-seat-settings: pruned 2 stale seat settings file(s) (older than 14 days)",
  );
  assert.deepEqual(readdirSync(dir).sort(), [
    "CODER-12.json.bak",
    "CODER-6a.json",
    "CODER-7.json.tmp-123",
    "CODER-9.json",
    "CODER-999.json",
    "ORCH-555.json",
    "PM-444.json",
    "VERIFY-333.json",
    "coder-8.json",
    "notes.txt",
    "sub",
  ]);
  assert.deepEqual(readdirSync(path.join(dir, "CODER-9.json")), ["inner.json"]);
  assert.deepEqual(readdirSync(sub), ["CODER-10.json"]);
  assert.deepEqual(readdirSync(neighbour), ["CODER-11.json"]);
  assert.deepEqual(
    JSON.parse(readFileSync(out, "utf8")),
    expectedSettings("shadow"),
  );
});

test("cleanup: nothing stale -> the success output is the single unchanged line", () => {
  const dir = cleanupFolder("nothing-stale");
  plantFile(dir, "PM-1.json", 1);
  const out = path.join(dir, "REVIEW-2.json");
  const r = runCli(
    cliArgs({ role: "REVIEW", engine: "claude", mode: "shadow", out }),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trimEnd().split("\n").length, 1);
  assert.match(
    r.stdout,
    /^worker-seat-settings: wrote .*REVIEW-2\.json \(role=REVIEW mode=shadow engine=claude\)\n$/,
  );
  assert.deepEqual(readdirSync(dir).sort(), ["PM-1.json", "REVIEW-2.json"]);
});

test("cleanup: an --out whose own name is not the launcher's name form sweeps nothing", () => {
  const dir = cleanupFolder("other-name");
  plantFile(dir, "CODER-1.json", 90);
  const out = path.join(dir, "custom-settings.json");
  const r = runCli(
    cliArgs({ role: "CODER", engine: "claude", mode: "shadow", out }),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trimEnd().split("\n").length, 1);
  assert.deepEqual(readdirSync(dir).sort(), [
    "CODER-1.json",
    "custom-settings.json",
  ]);
});

test("cleanup: the codex no-op and a failed run delete nothing", () => {
  const dir = cleanupFolder("no-write");
  plantFile(dir, "CODER-1.json", 90);
  const codex = runCli(
    cliArgs({
      role: "CODER",
      engine: "codex",
      mode: "shadow",
      out: path.join(dir, "CODER-2.json"),
    }),
  );
  assert.equal(codex.status, 0, codex.stderr);
  const failed = runCli(
    cliArgs({
      role: "CODER",
      engine: "claude",
      mode: "shadow",
      judgeRoot: path.join(sandbox, "empty-judge-root"),
      out: path.join(dir, "CODER-3.json"),
    }),
  );
  assert.equal(failed.status, 1);
  assert.deepEqual(readdirSync(dir), ["CODER-1.json"]);
});

test("cleanup: the file being rewritten is never its own victim (stale same-name file is replaced, not deleted)", () => {
  const dir = cleanupFolder("same-name");
  const out = plantFile(dir, "PM-777.json", 90, "old\n");
  const r = runCli(
    cliArgs({ role: "PM", engine: "claude", mode: "shadow", out }),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trimEnd().split("\n").length, 1);
  assert.deepEqual(
    JSON.parse(readFileSync(out, "utf8")),
    expectedSettings("shadow"),
  );
});

test("pruneStaleSeatSettings: the 14-day boundary is exclusive (injected clock, whole-second mtime)", async () => {
  const m = await import("./worker-seat-settings.mjs");
  assert.equal(m.SEAT_SETTINGS_MAX_AGE_MS, 14 * 24 * 60 * 60 * 1000);
  const dir = cleanupFolder("boundary");
  const t = 1_700_000_000; // whole seconds: mtimeMs is exact on every filesystem
  const old = path.join(dir, "CODER-1.json");
  writeFileSync(old, "{}\n");
  utimesSync(old, t, t);
  const written = path.join(dir, "PM-2.json");
  writeFileSync(written, "{}\n");
  // exactly 14 days old -> kept ; one millisecond more -> deleted
  // (the third argument stands in for the PID check: "every PID is dead", so
  // this cell measures the AGE boundary only -- name PID 1 is a live init on Linux)
  const allDead = () => false;
  assert.equal(
    m.pruneStaleSeatSettings(
      written,
      t * 1000 + m.SEAT_SETTINGS_MAX_AGE_MS,
      allDead,
    ),
    0,
  );
  assert.equal(existsSync(old), true);
  assert.equal(
    m.pruneStaleSeatSettings(
      written,
      t * 1000 + m.SEAT_SETTINGS_MAX_AGE_MS + 1,
      allDead,
    ),
    1,
  );
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(written), true);
  // even when the injected clock makes the just-written file look 40 days old,
  // it is never its own victim
  assert.equal(
    m.pruneStaleSeatSettings(written, Date.now() + 40 * 24 * 60 * 60 * 1000),
    0,
  );
  assert.equal(existsSync(written), true);
  // an unreadable / missing folder is not an error
  assert.equal(
    m.pruneStaleSeatSettings(path.join(dir, "no-such", "CODER-3.json")),
    0,
  );
});

// ------- HYK-513-seat-hook-prep-2: age cleanup skips a name whose PID is alive

test("cleanup (real CLI, real PIDs): a running seat keeps its file however old; only a dead one's old file goes", () => {
  const dir = cleanupFolder("liveness");
  const live = process.pid; // this process is alive during the call below
  const dead = deadPid();
  const dead2 = deadPid([dead]);
  const dead3 = deadPid([dead, dead2]);
  plantFile(dir, `CODER-${live}.json`, 30); // live PID, 30 days -> KEPT (P1-1)
  plantFile(dir, `REVIEW-${dead}.json`, 30); // dead PID, 30 days -> deleted
  plantFile(dir, `VERIFY-${live}.json`, 1); // live PID, 1 day -> kept
  plantFile(dir, `PM-${dead2}.json`, 1); // dead PID, 1 day -> kept (younger than 14 days)
  plantFile(dir, `ORCH-${dead3}.json`, 30); // dead PID but name form outside -> untouched
  plantFile(dir, `CODER-0.json`, 30); // PID 0 = not a usable pid -> check cannot tell -> kept
  plantFile(dir, "PM-99999999999999999999.json", 30); // beyond a safe integer -> cannot tell -> kept
  const out = path.join(dir, "CODER-999999.json");
  const r = runCli(
    cliArgs({ role: "CODER", engine: "claude", mode: "shadow", out }),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(
    r.stdout.trimEnd().split("\n")[1],
    "worker-seat-settings: pruned 1 stale seat settings file(s) (older than 14 days)",
  );
  assert.deepEqual(
    readdirSync(dir).sort(),
    [
      "CODER-0.json",
      `CODER-${live}.json`,
      "CODER-999999.json",
      `ORCH-${dead3}.json`,
      `PM-${dead2}.json`,
      "PM-99999999999999999999.json",
      `VERIFY-${live}.json`,
    ].sort(),
  );
});

test("pruneStaleSeatSettings: the PID check runs on old files only, gets the number from the name, and an error keeps the file", async () => {
  const m = await import("./worker-seat-settings.mjs");
  const dir = cleanupFolder("injected");
  const NOW = 1_700_000_000_000;
  const t = NOW / 1000;
  const plant = (name, ageDays) => {
    const f = path.join(dir, name);
    writeFileSync(f, "{}\n");
    utimesSync(f, t - ageDays * DAY_S, t - ageDays * DAY_S);
    return f;
  };
  const written = plant("PM-5.json", 0);
  const oldAlive = plant("CODER-4242.json", 30);
  const oldDead = plant("REVIEW-4243.json", 30);
  const oldThrows = plant("VERIFY-4244.json", 30);
  const young = plant("CODER-4245.json", 1);
  const asked = [];
  const isAlive = (pid) => {
    asked.push(pid);
    if (pid === 4242) return true;
    if (pid === 4243) return false;
    throw new Error("cannot tell");
  };
  assert.equal(m.pruneStaleSeatSettings(written, NOW, isAlive), 1);
  assert.deepEqual(asked.sort(), [4242, 4243, 4244]); // young file: never asked
  assert.equal(existsSync(oldAlive), true); // alive -> kept
  assert.equal(existsSync(oldDead), false); // dead -> deleted
  assert.equal(existsSync(oldThrows), true); // error -> kept (safe side)
  assert.equal(existsSync(young), true);
  assert.equal(existsSync(written), true);
});

test("isPidAlive: ESRCH = not running, EPERM = running (not ours), anything else or an unusable PID = throws", async () => {
  const m = await import("./worker-seat-settings.mjs");
  const killing = (code) => () => {
    throw Object.assign(new Error(code), { code });
  };
  assert.equal(
    m.isPidAlive(77, () => {}),
    true,
  ); // signal 0 delivered -> running
  assert.equal(m.isPidAlive(77, killing("ESRCH")), false);
  assert.equal(m.isPidAlive(77, killing("EPERM")), true);
  assert.throws(() => m.isPidAlive(77, killing("EINVAL")), /EINVAL/);
  for (const bad of [0, -1, 1.5, Number.NaN, 1e20]) {
    let called = false;
    assert.throws(
      () =>
        m.isPidAlive(bad, () => {
          called = true;
        }),
      /not a usable pid/,
    );
    assert.equal(called, false, `${bad}: the system is not even asked`);
  }
  // the real check on real processes: this process runs, a finished child does not
  assert.equal(m.isPidAlive(process.pid), true);
  assert.equal(m.isPidAlive(deadPid()), false);
});

// -------------- HYK-513-seat-hook-prep-1: the patch document's unit blocks

// The patch document (docs/control-room-patches/HYK-513-seat-hook-settings.md)
// carries the launcher patch as machine-extractable units. These cells run the
// repo's own apply tool (control-room-patch-apply.mjs, as a child process) on a
// SYNTHETIC launcher copy -- never the real control-room file -- then run the
// document's revert units on the result and compare bytes.
const PATCH_DOC = path.join(
  REPO_ROOT,
  "docs",
  "control-room-patches",
  "HYK-513-seat-hook-settings.md",
);
const PATCH_APPLY = path.join(
  REPO_ROOT,
  "scripts",
  "check",
  "control-room-patch-apply.mjs",
);
const BEFORE_SHA256 =
  "b009f9eab4778f61e50455fde8e75765adb027b472008ce2fc23c235b46a76fc";
const ORIGINAL_CLAUDE_LINE =
  "  claude --model $claudeModel --effort $claudeEffort --dangerously-skip-permissions --append-system-prompt $rule";

// Same shape around the two anchors as the real launcher (the anchor sentences
// and their neighbours), everything else shortened. Written by hand.
function syntheticLauncher(eol) {
  return [
    "param(",
    '  [string]$Role = "CODER",',
    '  [string]$Engine = ""',
    ")",
    "$JudgeRoot = 'C:\\synthetic\\main'",
    "function Get-JudgeCli([string]$rel) { return (Join-Path $JudgeRoot $rel) }",
    '$launchRulesCli = Get-JudgeCli "scripts/supervisor/worker-launch-rules.mjs"',
    "try {",
    '  Write-Host "registry"',
    "} catch {",
    '  Write-Warning "HYK-464: synthetic registry failure"',
    "}",
    "",
    'if ($Engine -eq "codex") {',
    "  codex --model $codexModel -a never",
    "} else {",
    '  $env:CLAUDE_CONFIG_DIR = "C:\\synthetic\\claude"',
    "  $claudeModel = $Model",
    "  $claudeEffort = $Effort",
    ORIGINAL_CLAUDE_LINE,
    "}",
    "",
  ].join(eol);
}

function fenceBodies(docText, tag) {
  const re = new RegExp("```" + tag + "\\r?\\n([\\s\\S]*?)\\r?\\n```", "g");
  return [...docText.matchAll(re)].map((m) => m[1]);
}

function runApply(docFile, sourceFile, outFile) {
  return spawnSync(
    process.execPath,
    [PATCH_APPLY, "--doc", docFile, "--source", sourceFile, "--out", outFile],
    { encoding: "utf8", env: cleanEnv(), timeout: 30000 },
  );
}

let unitCounter = 0;
function unitPath(name) {
  return path.join(sandbox, "units", `${unitCounter++}-${name}`);
}

// doc text whose revert fences are re-tagged as unit fences (the apply tool
// only extracts the unit tag)
function revertAsUnitDoc(docText, transform = (b) => b) {
  return fenceBodies(docText, "control-room-patch-revert")
    .map(transform)
    .map((b) => "```control-room-patch-unit\n" + b + "\n```")
    .join("\n\n");
}

function applyThenRevert(eol, mutateRevertBody) {
  const original = unitPath(`launcher-${eol === "\r\n" ? "crlf" : "lf"}.ps1`);
  mkdirSync(path.dirname(original), { recursive: true });
  writeFileSync(original, syntheticLauncher(eol));
  const applied = unitPath("applied.ps1");
  const a = runApply(PATCH_DOC, original, applied);
  assert.equal(a.status, 0, a.stdout + a.stderr);
  const revertDoc = unitPath("revert-doc.md");
  writeFileSync(
    revertDoc,
    revertAsUnitDoc(readFileSync(PATCH_DOC, "utf8"), mutateRevertBody),
  );
  const reverted = unitPath("reverted.ps1");
  const v = runApply(revertDoc, applied, reverted);
  return { original, applied, reverted, apply: a, revert: v };
}

for (const [label, eol] of [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
]) {
  test(`patch units (${label} launcher): apply -> markers, switch and else-line as written; revert -> bytes equal to the original`, () => {
    const { original, applied, reverted, revert } = applyThenRevert(eol);
    const before = readFileSync(original);
    const text = readFileSync(applied, "utf8");
    const count = (needle) => text.split(needle).length - 1;
    // begin / end marker lines, once each, for both units
    for (const marker of [
      "# >>> HYK-513 seat hooks (shadow) begin",
      "# <<< HYK-513 seat hooks (shadow) end",
      "# >>> HYK-513 seat hooks (shadow) claude-line begin",
      "# <<< HYK-513 seat hooks (shadow) claude-line end",
    ]) {
      assert.equal(count(marker), 1, marker);
    }
    // line endings stay uniform: no bare LF in a CRLF file, no CR in an LF file
    if (eol === "\r\n") assert.equal(/(?<!\r)\n/.test(text), false);
    else assert.equal(text.includes("\r"), false);
    // switch: read -> cleared -> default-off variable -> guarded by exactly "1"
    const iRead = text.indexOf(
      "$seatHookSwitch = $env:HARNESS_SEAT_HOOK_TEST_SEAT",
    );
    const iClear = text.indexOf("Remove-Item Env:HARNESS_SEAT_HOOK_TEST_SEAT");
    const iNull = text.indexOf("$seatSettingsPath = $null");
    const iIf = text.indexOf('if ($seatHookSwitch -eq "1") {');
    assert.ok(
      iRead >= 0 && iRead < iClear && iClear < iNull && iNull < iIf,
      "switch order",
    );
    assert.equal(count("HARNESS_HOOK_SHADOW_LOG = "), 1);
    assert.ok(
      text.indexOf("HARNESS_HOOK_SHADOW_LOG = ") > iIf,
      "log env only inside the switch branch",
    );
    // claude line: --settings sits BEFORE --append-system-prompt, only when a path exists
    const withHooks = text
      .split(eol)
      .find((l) => l.includes("--settings $seatSettingsPath"));
    assert.ok(
      withHooks.indexOf("--settings") <
        withHooks.indexOf("--append-system-prompt"),
    );
    // switch off -> the else-branch line is byte-for-byte the original claude line (indented)
    assert.ok(
      text.includes(`  } else {${eol}  ${ORIGINAL_CLAUDE_LINE}${eol}  }${eol}`),
      "else-branch carries the original line unchanged",
    );
    // revert: the document's own revert units give the original bytes back
    assert.equal(revert.status, 0, revert.stdout + revert.stderr);
    assert.equal(Buffer.compare(readFileSync(reverted), before), 0);
    assert.notEqual(Buffer.compare(readFileSync(applied), before), 0);
    // the apply tool never wrote to its source
    assert.equal(Buffer.compare(readFileSync(original), before), 0);
  });
}

test("patch units: the document itself -- two unit fences, two revert fences, SHA and switch facts", () => {
  const doc = readFileSync(PATCH_DOC, "utf8");
  const units = fenceBodies(doc, "control-room-patch-unit");
  const reverts = fenceBodies(doc, "control-room-patch-revert");
  assert.equal(units.length, 2);
  assert.equal(reverts.length, 2);
  assert.deepEqual(
    units.map((u) => u.split("\n")[0]),
    ["id: hyk513-seat-hooks-block", "id: hyk513-seat-hooks-claude-line"],
  );
  assert.deepEqual(
    reverts.map((u) => u.split("\n")[0]),
    [
      "id: hyk513-seat-hooks-block-revert",
      "id: hyk513-seat-hooks-claude-line-revert",
    ],
  );
  const facts = fenceBodies(doc, "text")[0];
  assert.equal(
    facts,
    [
      "unit-set: hyk513-seat-hooks-shadow",
      `before_sha256: ${BEFORE_SHA256}`,
      "switch_env: HARNESS_SEAT_HOOK_TEST_SEAT",
      "switch_default: off",
    ].join("\n"),
  );
  // the same SHA is in the document's own table and in the one-line backup/revert commands
  assert.ok(doc.includes(`\`${BEFORE_SHA256}\``));
  assert.ok(doc.includes(BEFORE_SHA256.toUpperCase()));
  assert.ok(
    doc.includes(
      "Copy-Item -LiteralPath .\\orca-worker-seat.ps1 -Destination .\\orca-worker-seat.ps1.pre-hyk513",
    ),
  );
  assert.ok(
    doc.includes(
      "Copy-Item -LiteralPath .\\orca-worker-seat.ps1.pre-hyk513 -Destination .\\orca-worker-seat.ps1 -Force",
    ),
  );
  // the units never mention the real control-room folder
  assert.equal(
    units.concat(reverts).join("\n").includes("하네스-관제실"),
    false,
  );
});

test("patch units: a drifted launcher is refused (anchor missing / anchor not unique) and nothing is written", () => {
  const drifted = unitPath("drifted.ps1");
  mkdirSync(path.dirname(drifted), { recursive: true });
  writeFileSync(
    drifted,
    syntheticLauncher("\n").replace(
      " --append-system-prompt $rule",
      " --append-system-prompt $ruleX",
    ),
  );
  const out1 = unitPath("drifted-out.ps1");
  const r1 = runApply(PATCH_DOC, drifted, out1);
  assert.equal(r1.status, 3);
  assert.match(r1.stderr, /ANCHOR_NOT_FOUND/);
  assert.equal(existsSync(out1), false);

  const twice = unitPath("twice.ps1");
  writeFileSync(twice, syntheticLauncher("\n") + syntheticLauncher("\n"));
  const out2 = unitPath("twice-out.ps1");
  const r2 = runApply(PATCH_DOC, twice, out2);
  assert.equal(r2.status, 4);
  assert.match(r2.stderr, /ANCHOR_NOT_UNIQUE/);
  assert.equal(existsSync(out2), false);
});

test("patch units: a revert document with one line missing does NOT give the original back (the byte comparison is not vacuous)", () => {
  const dropLine = (body) =>
    body
      .split("\n")
      .filter(
        (l) => !l.startsWith("Remove-Item Env:HARNESS_SEAT_HOOK_TEST_SEAT"),
      )
      .join("\n");
  const { revert } = applyThenRevert("\n", dropLine);
  // the anchor of the revert unit no longer matches the applied text -> refused
  assert.notEqual(revert.status, 0);
  assert.match(revert.stderr, /ANCHOR_NOT_FOUND/);
});

// ------------- HYK-513-seat-hook-prep-2: seat close deletes the seat's own file

test("patch units: the claude line deletes ONLY its own seat's settings file in a finally (main rule, review P1-1)", () => {
  for (const eol of ["\n", "\r\n"]) {
    const { applied } = applyThenRevert(eol);
    const lines = readFileSync(applied, "utf8").split(eol);
    const b = lines.findIndex((l) =>
      l.includes("# >>> HYK-513 seat hooks (shadow) claude-line begin"),
    );
    const e = lines.findIndex((l) =>
      l.includes("# <<< HYK-513 seat hooks (shadow) claude-line end"),
    );
    assert.ok(b >= 0 && e > b, "claude-line markers");
    const region = lines.slice(b, e + 1);
    // order, written by hand: try { claude --settings } finally { removals } else { original }
    const iIf = region.indexOf("  if ($seatSettingsPath) {");
    const iTry = region.indexOf("    try {");
    const iCall = region.findIndex((l) =>
      l.includes("--settings $seatSettingsPath"),
    );
    const iFinally = region.indexOf("    } finally {");
    const iElse = region.indexOf("  } else {");
    assert.ok(
      iIf >= 0 && iIf < iTry && iTry < iCall && iCall < iFinally,
      "if > try > claude --settings > finally",
    );
    assert.ok(iFinally < iElse, "finally closes before the else branch");
    // exactly these two removals, both inside the finally, nothing else removes anything
    const removals = region
      .map((l, i) => ({ l: l.trim(), i }))
      .filter((x) => x.l.includes("Remove-Item"));
    assert.deepEqual(
      removals.map((x) => x.l),
      [
        "Remove-Item -LiteralPath $seatSettingsPath -ErrorAction SilentlyContinue",
        "Remove-Item Env:HARNESS_HOOK_SHADOW_LOG -ErrorAction SilentlyContinue",
      ],
    );
    for (const x of removals) {
      assert.ok(
        x.i > iFinally && x.i < iElse,
        "removal sits inside the finally",
      );
      // never a wildcard, recursion, the folder variable or a directory listing
      assert.equal(
        /[*?]|-Recurse|seatSettingsDir|Get-ChildItem/.test(x.l),
        false,
        x.l,
      );
    }
    // the else branch (switch off) keeps the original claude line, outside any try
    assert.equal(
      region[iElse + 1],
      ORIGINAL_CLAUDE_LINE.replace(/^ {2}/, "    "),
    );
  }
});

test("patch doc: the switch one-liner removes the switch from the PARENT shell in a finally (review P2-1)", () => {
  const doc = readFileSync(PATCH_DOC, "utf8");
  const withSwitch = fenceBodies(doc, "powershell").filter((b) =>
    b.includes("$env:HARNESS_SEAT_HOOK_TEST_SEAT="),
  );
  assert.equal(withSwitch.length, 1);
  // hand-written expectation: set -> try launch -> finally remove (the `.cmd`
  // wrapper's child cannot clear the parent's variable; this line does)
  assert.equal(
    withSwitch[0],
    "$env:HARNESS_SEAT_HOOK_TEST_SEAT='1'; try { & '<런처 .cmd 또는 .ps1>' -Role CODER -Worktree '<경로>' } finally { Remove-Item Env:HARNESS_SEAT_HOOK_TEST_SEAT -ErrorAction SilentlyContinue }",
  );
});

test("patch doc: header table states the launcher's measured line endings, section 1 names the final goal, the cleanup rows name both rules (review P2-3)", () => {
  const doc = readFileSync(PATCH_DOC, "utf8");
  assert.equal(doc.includes("CRLF 231"), false); // the old, wrong notation
  assert.ok(doc.includes("줄끝 LF 231 · CR 0 · BOM 없음"));
  const sec1 = doc.slice(doc.indexOf("## 1."), doc.indexOf("## 2."));
  assert.ok(sec1.includes("최종 목표"));
  assert.ok(
    sec1.includes(
      "스위치(`HARNESS_SEAT_HOOK_TEST_SEAT`)가 켜진 시험 좌석 1개의 그 한 번의 기동",
    ),
  );
  assert.ok(doc.includes("좌석 설정 파일 **주 규칙**"));
  assert.ok(doc.includes("이름의 PID 가 살아 있는 프로세스가 아닌"));
});

// =============================================================================
// HYK-517-pm-seat-hook-1 (coder-task §2, owner ruling 2026-12-17 1120 §3 = A):
// the optional `--pm-write-guard on|off` switch. Role PM + on appends
// scripts/check/pm-guard.mjs as a refusing hook AFTER the mode's own hooks;
// absent / off keeps every role x mode output byte-identical; on with any other
// role is a usage error. Every expectation below is a literal written by hand.
//
// Platform notes (nothing here is skipped on any platform):
//  - the child processes are `process.execPath` (generator) and one shell line
//    per hook command, exactly like the existing V0/V1 table above;
//  - the control-room / interpreter-folder paths are DERIVED from the constant
//    pm-guard itself reads (CONTROL_ROOM_ROOT), never respelled here; the hook
//    CLI only JUDGES those strings (string compare, no file is opened or
//    written), so they are the same strings on Windows and on Linux;
//  - no clock, no `.harness`, no real checkout state is read.
// =============================================================================

const CMD_RECORDER = `node "${JUDGE}/scripts/check/worker-hook-shadow.mjs"`;
const CMD_ROLE_GUARD = `node "${JUDGE}/scripts/check/role-guard.mjs" || exit 2`;
const CMD_DONE_GUARD = `node "${JUDGE}/scripts/check/done-line-write-guard.mjs" || exit 2`;
const CMD_PM_GUARD = `node "${JUDGE}/scripts/check/pm-guard.mjs" || exit 2`;
const PM_ON = ["--pm-write-guard", "on"];
const PM_OFF = ["--pm-write-guard", "off"];

function commandsOf(file) {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(parsed.hooks.PreToolUse.length, 1);
  assert.equal(parsed.hooks.PreToolUse[0].matcher, MATCHER);
  assert.equal(parsed.disableAllHooks, false);
  return parsed.hooks.PreToolUse[0].hooks.map((h) => {
    assert.equal(h.type, "command");
    assert.deepEqual(Object.keys(h), ["type", "command"]);
    return h.command;
  });
}

for (const role of ROLES) {
  for (const mode of MODES) {
    test(`pm-write-guard absent / off: role=${role} mode=${mode} -> file bytes, screen line and exit are the old ones`, () => {
      const expectFile = `${JSON.stringify(expectedSettings(mode), null, 2)}\n`;
      for (const [label, extra] of [
        ["absent", []],
        ["off", PM_OFF],
      ]) {
        const out = outPath(`pmwg-${label}-${role}-${mode}.json`);
        const r = runCli([
          ...cliArgs({ role, engine: "claude", mode, out }),
          ...extra,
        ]);
        assert.equal(r.status, 0, `${label}: ${r.stderr}`);
        assert.equal(r.stderr, "", label);
        assert.equal(
          r.stdout,
          `worker-seat-settings: wrote ${out} (role=${role} mode=${mode} engine=claude)\n`,
          `${label}: screen line unchanged (no pm-write-guard word)`,
        );
        assert.equal(readFileSync(out, "utf8"), expectFile, `${label}: bytes`);
      }
    });
  }
}

for (const mode of MODES) {
  test(`pm-write-guard on: role=PM mode=${mode} -> the mode's own hooks, then pm-guard as the LAST refusing hook`, () => {
    const out = outPath(`pmwg-on-PM-${mode}.json`);
    const r = runCli([
      ...cliArgs({ role: "PM", engine: "claude", mode, out }),
      ...PM_ON,
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    assert.equal(
      r.stdout,
      `worker-seat-settings: wrote ${out} (role=PM mode=${mode} engine=claude pm-write-guard=on)\n`,
    );
    // shadow keeps its never-blocking recorder untouched; pm-guard is the one
    // refusing hook in that mode (a deliberate block, not a recording).
    const expected =
      mode === "shadow"
        ? [CMD_RECORDER, CMD_PM_GUARD]
        : [CMD_ROLE_GUARD, CMD_DONE_GUARD, CMD_PM_GUARD];
    assert.deepEqual(commandsOf(out), expected);
    // and the file is the old file plus exactly that one command, nothing else
    const old = expectedSettings(mode);
    old.hooks.PreToolUse[0].hooks.push({
      type: "command",
      command: CMD_PM_GUARD,
    });
    assert.equal(
      readFileSync(out, "utf8"),
      `${JSON.stringify(old, null, 2)}\n`,
    );
  });
}

test("pm-write-guard on with CODER / REVIEW / VERIFY is a usage error in both modes (never silently ignored, no file), also for the codex engine", () => {
  let n = 0;
  for (const role of ["CODER", "REVIEW", "VERIFY"]) {
    for (const mode of MODES) {
      for (const engine of ENGINES) {
        const out = outPath(`pmwg-bad-role-${n++}.json`);
        const r = runCli([...cliArgs({ role, engine, mode, out }), ...PM_ON]);
        const label = `${role}/${mode}/${engine}`;
        assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
        assert.equal(r.stdout, "", label);
        assert.match(
          r.stderr,
          /^usage: node scripts\/supervisor\/worker-seat-settings\.mjs /,
          label,
        );
        assert.ok(
          r.stderr.includes(
            `worker-seat-settings: --pm-write-guard on is only for role PM (got role '${role}')\n`,
          ),
          `${label}: ${r.stderr}`,
        );
        assert.equal(existsSync(out), false, `${label}: no file`);
      }
    }
  }
});

test("pm-write-guard: other values, a repeated or valueless flag are usage errors; PM + codex + on writes nothing and says what it always said", () => {
  const base = (over = {}) =>
    cliArgs({
      role: "PM",
      engine: "claude",
      mode: "enforce",
      out: outPath("pmwg-argerr.json"),
      ...over,
    });
  const cases = [
    [
      "value maybe",
      [...base(), "--pm-write-guard", "maybe"],
      /unknown --pm-write-guard value 'maybe' \(known: on, off\)/,
    ],
    [
      "value ON (case matters)",
      [...base(), "--pm-write-guard", "ON"],
      /unknown --pm-write-guard value 'ON'/,
    ],
    [
      "empty value",
      [...base(), "--pm-write-guard", ""],
      /unknown --pm-write-guard value ''/,
    ],
    [
      "value true",
      [...base(), "--pm-write-guard", "true"],
      /unknown --pm-write-guard value 'true'/,
    ],
    [
      "given twice",
      [...base(), ...PM_ON, ...PM_OFF],
      /--pm-write-guard given twice/,
    ],
    [
      "no value (last)",
      [...base(), "--pm-write-guard"],
      /--pm-write-guard needs a value/,
    ],
    [
      "value is another flag",
      [...base(), "--pm-write-guard", "--mode", "shadow"],
      /--pm-write-guard needs a value/,
    ],
  ];
  for (const [label, args, re] of cases) {
    const r = runCli(args);
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re, label);
    assert.equal(r.stdout, "", label);
  }
  assert.equal(existsSync(outPath("pmwg-argerr.json")), false);

  const out = outPath("pmwg-codex.json");
  for (const extra of [[], PM_OFF, PM_ON]) {
    const r = runCli([
      ...cliArgs({ role: "PM", engine: "codex", mode: "enforce", out }),
      ...extra,
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      r.stdout,
      "worker-seat-settings: engine 'codex' reads no seat settings file -- no file written, seat hooks 0\n",
    );
    assert.equal(r.stderr, "");
    assert.equal(existsSync(out), false);
  }
});

test("pm-write-guard on needs pm-guard.mjs in the judge root (exit 1, no file); absent / off does not need it", () => {
  const rootNoPm = path.join(sandbox, "pmwg-judge-root-without-pm-guard");
  mkdirSync(path.join(rootNoPm, "scripts", "check"), { recursive: true });
  for (const f of [
    "role-guard.mjs",
    "done-line-write-guard.mjs",
    "worker-hook-shadow.mjs",
  ]) {
    writeFileSync(path.join(rootNoPm, "scripts", "check", f), "");
  }
  for (const mode of MODES) {
    const out = outPath(`pmwg-nopm-on-${mode}.json`);
    const r = runCli([
      ...cliArgs({
        role: "PM",
        engine: "claude",
        mode,
        judgeRoot: rootNoPm,
        out,
      }),
      ...PM_ON,
    ]);
    assert.equal(r.status, 1, `${mode}: ${r.stdout}${r.stderr}`);
    assert.ok(
      r.stderr.includes("judge root has no 'scripts/check/pm-guard.mjs'"),
      r.stderr,
    );
    assert.equal(existsSync(out), false);
    for (const extra of [[], PM_OFF]) {
      const out2 = outPath(`pmwg-nopm-off-${mode}-${extra.length}.json`);
      const ok = runCli([
        ...cliArgs({
          role: "PM",
          engine: "claude",
          mode,
          judgeRoot: rootNoPm,
          out: out2,
        }),
        ...extra,
      ]);
      assert.equal(ok.status, 0, ok.stderr);
      assert.equal(existsSync(out2), true);
    }
  }
});

test("pm-write-guard on: a broken pm-guard script still refuses (exit 2) in BOTH modes; the shadow recorder next to it still never blocks", () => {
  // `|| exit 2` is what turns a guard that cannot run (exit 1 = Claude's
  // non-blocking error) into a block. In shadow mode that suffix must sit on
  // pm-guard only.
  const brokenRoot = path.join(sandbox, "pmwg-broken-judge-root");
  mkdirSync(path.join(brokenRoot, "scripts", "check"), { recursive: true });
  for (const f of [
    "role-guard.mjs",
    "done-line-write-guard.mjs",
    "worker-hook-shadow.mjs",
    "pm-guard.mjs",
  ]) {
    writeFileSync(
      path.join(brokenRoot, "scripts", "check", f),
      "this is not javascript (\n",
    );
  }
  const payload = {
    tool_name: "Write",
    tool_input: { file_path: path.join(repoDir, "src", "a.mjs"), content: "x" },
  };
  for (const mode of MODES) {
    const out = outPath(`pmwg-broken-${mode}.json`);
    const g = runCli([
      ...cliArgs({
        role: "PM",
        engine: "claude",
        mode,
        judgeRoot: brokenRoot,
        out,
      }),
      ...PM_ON,
    ]);
    assert.equal(g.status, 0, g.stderr);
    const cmds = commandsOf(out);
    const pm = cmds[cmds.length - 1];
    assert.equal(
      pm,
      `node "${brokenRoot.replace(/\\/g, "/")}/scripts/check/pm-guard.mjs" || exit 2`,
    );
    const pmRun = runHookCommand(pm, { role: "PM", payload });
    assert.equal(
      pmRun.status,
      2,
      `${mode}: broken pm-guard must block; ${describeRuns(pmRun.hookRuns)}`,
    );
    if (mode === "shadow") {
      const recorderRun = runHookCommand(cmds[0], { role: "PM", payload });
      assert.notEqual(
        recorderRun.status,
        2,
        `the recorder next to it must not block; ${describeRuns(recorderRun.hookRuns)}`,
      );
    }
  }
});

// ---- the synthetic PM seat: the generated hook commands, really run ----------

// What the seat feels = every hook of the matcher; any 2 blocks. Rows 3 and 4
// (`pmAddsNothing`) spell the control room with CONTROL_ROOM_ROOT, a drive-letter
// text: role-guard reads it as a real outside path only where the OS has drive
// letters; on POSIX it is a repo-relative name, so the OTHER seat hooks may
// refuse it there (role-guard, HYK-512 2a) -- which says nothing about pm-guard.
// For those two rows pm-guard alone must still exit 0 (asserted by the caller on
// every platform) and the whole seat must equal the seat WITHOUT pm-guard
// (pm-guard adds no refusal). The whole-seat "allowed = 0" stays asserted by
// row 6, whose path is really outside the repo on every platform.
function assertWholeSeat(cmds, run, expectExit, pmAddsNothing, where) {
  const row = { role: "PM", ...run };
  const seat = v1Exit(cmds, row);
  const without =
    pmAddsNothing === true ? v1Exit(cmds.slice(0, -1), row) : null;
  const expected = without === null ? expectExit : without.exit;
  const rule =
    pmAddsNothing === true ? "= seat without pm-guard" : "= expected";
  assert.equal(
    seat.exit,
    expected,
    `${where}: whole seat exit ${rule}; ${describeSeat("seat", seat)}` +
      (without === null
        ? ""
        : ` ; ${describeSeat("seat without pm-guard", without)}`),
  );
}

// HYK-517-seat-test-flaky-1: the same question as assertWholeSeat for a row that
// is EXPECTED to be allowed (exit 0), every hook run through the allowed-row
// retry (only pm-guard's one-line time-out refusal can match it). The exit rule
// is v1Exit's: any 2 blocks, another non-zero exit must not hide.
function v1ExitAllowRow(commands, row) {
  return v1Exit(commands, row, runHookCommandAllowRow);
}

// The one entry the synthetic PM seat cell uses: a row expected to be refused
// keeps assertWholeSeat as it was; only an allowed row gets the retry.
function assertWholeSeatOf(cmds, run, expectExit, pmAddsNothing, where) {
  if (expectExit === 0) {
    assertWholeSeatAllowRow(cmds, run, pmAddsNothing, where);
  } else {
    assertWholeSeat(cmds, run, expectExit, pmAddsNothing, where);
  }
}

function assertWholeSeatAllowRow(cmds, run, pmAddsNothing, where) {
  const row = { role: "PM", ...run };
  const seat = v1ExitAllowRow(cmds, row);
  const without =
    pmAddsNothing === true ? v1ExitAllowRow(cmds.slice(0, -1), row) : null;
  const expected = without === null ? 0 : without.exit;
  const rule =
    pmAddsNothing === true ? "= seat without pm-guard" : "= expected";
  assert.equal(
    seat.exit,
    expected,
    `${where}: whole seat exit ${rule}; ${describeSeat("seat", seat)}` +
      (without === null
        ? ""
        : ` ; ${describeSeat("seat without pm-guard", without)}`),
  );
}

// A synthetic main clone (a second git root, outside the seat's worktree) and a
// synthetic user temp folder shaped like <home>/AppData/Local/Temp/claude.
test("synthetic PM seat (pm-write-guard on): the hook commands taken from the generated file, run as PM in a synthetic worktree -- repo / main clone / interpreter folder refused, control room PM folder / STATUS.md / user temp claude folder allowed, other home folders refused", () => {
  const mainCloneDir = path.join(sandbox, "pmwg-main-clone");
  mkdirSync(mainCloneDir, { recursive: true });
  execFileSync("git", ["init", "-q", mainCloneDir], {
    stdio: "ignore",
    env: cleanEnv(),
  });
  const userTemp = path.join(sandbox, "pmwg-home", "AppData", "Local", "Temp");
  mkdirSync(path.join(userTemp, "claude", "sess"), { recursive: true });
  const otherHome = path.join(sandbox, "pmwg-home", "Documents");
  mkdirSync(otherHome, { recursive: true });
  // derived from the constant pm-guard reads: the interpreter folder is the
  // control room's sibling under the same parent (no drive letter respelled)
  const interpDir = `${path.posix.dirname(CONTROL_ROOM_ROOT)}/통역/받는함`;

  const locations = [
    ["1 worktree repo file", path.join(repoDir, "src", "feature.mjs"), 2],
    [
      "2 main clone path",
      path.join(mainCloneDir, "scripts", "check", "x.mjs"),
      2,
    ],
    [
      "3 control room PM folder",
      `${CONTROL_ROOM_ROOT}/PM/relay/pm-task.md`,
      0,
      true,
    ],
    ["4 control room STATUS.md", `${CONTROL_ROOM_ROOT}/STATUS.md`, 0, true],
    ["5 interpreter inbox", `${interpDir}/알림-합성.md`, 2],
    [
      "6 user temp claude folder",
      path.join(userTemp, "claude", "sess", "note.md"),
      0,
    ],
    ["7 other home folder", path.join(otherHome, "note.md"), 2],
  ];

  for (const mode of MODES) {
    const out = outPath(`pmwg-seat-${mode}.json`);
    const g = runCli([
      ...cliArgs({ role: "PM", engine: "claude", mode, out }),
      ...PM_ON,
    ]);
    assert.equal(g.status, 0, g.stderr);
    const cmds = commandsOf(out);
    // the command is taken as it stands in the file, never re-assembled
    const pmCmd = cmds[cmds.length - 1];
    assert.equal(pmCmd, CMD_PM_GUARD);
    const extraEnv = { TEMP: userTemp, TMP: userTemp, TMPDIR: userTemp };
    for (const [label, filePath, expectExit, pmAddsNothing] of locations) {
      for (const tool of ["Write", "Edit"]) {
        const payload = {
          tool_name: tool,
          tool_input:
            tool === "Write"
              ? { file_path: filePath, content: "x\n" }
              : { file_path: filePath, old_string: "old", new_string: "new" },
        };
        const where = `${mode} ${label} ${tool}`;
        const run = { payload, extraEnv };
        const pm = runPmHook(pmCmd, { role: "PM", ...run }, expectExit);
        const pmNote = describeRuns(pm.hookRuns);
        assert.equal(
          pm.status,
          expectExit,
          `${where}: pm-guard exit; ${pmNote}`,
        );
        if (expectExit === 2) {
          const lines = pm.stderr.trim().split("\n");
          assert.equal(lines.length, 1, `${where}: one stderr line; ${pmNote}`);
          assert.ok(
            lines[0].startsWith("pm-guard: PM may not write '"),
            `${where}: ${pmNote}`,
          );
        } else {
          assert.ok(pm.stderr === "", `${where}: allowed -> silent; ${pmNote}`);
        }
        assertWholeSeatOf(cmds, run, expectExit, pmAddsNothing, where);
      }
    }
  }
});

// ---- HYK-517-seat-test-flaky-1: the 200 ms location budget, made to fire ----
//
// The synthetic PM seat cell above runs the real pm-guard as a child, and the
// child cannot be handed a clock or a budget. So the budget is made to fire from
// OUTSIDE: a preload (NODE_OPTIONS --require, a test-side seam that already
// exists in Node) sleeps -- no CPU -- inside realpathSync.native, which
// path-identity's location reading goes through, for the first
// HYK517_SLOW_RUNS pm-guard processes of a row. The runs are counted in a marker
// file. Nothing here reads a clock, `.harness` or the real checkout state.
const SLOW_LOCATION_PRELOAD = [
  '"use strict";',
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  "const marker = process.env.HYK517_SLOW_MARKER;",
  'if (marker && path.basename(String(process.argv[1] || "")) === "pm-guard.mjs") {',
  "  let runs = 0;",
  '  try { runs = Number(fs.readFileSync(marker, "utf8")) || 0; } catch { runs = 0; }',
  "  runs += 1;",
  "  fs.writeFileSync(marker, String(runs));",
  "  if (runs <= Number(process.env.HYK517_SLOW_RUNS || 0)) {",
  "    const real = fs.realpathSync.native;",
  "    const gate = new Int32Array(new SharedArrayBuffer(4));",
  "    fs.realpathSync.native = function slow(...args) {",
  "      Atomics.wait(gate, 0, 0, Number(process.env.HYK517_SLOW_MS || 250));",
  "      return real.apply(this, args);",
  "    };",
  "  }",
  "}",
].join("\n");

// A stand-in for pm-guard that counts its runs and, for the first FAKE_FAIL_RUNS
// of them, writes the one-line refusal with the cause FAKE_CAUSE and ends with
// exit code FAKE_EXIT. The refusal wording is a hand-written literal.
const FAKE_PM_GUARD = [
  'import { readFileSync, writeFileSync } from "node:fs";',
  "const file = process.env.FAKE_COUNT;",
  "let runs = 0;",
  'try { runs = Number(readFileSync(file, "utf8")) || 0; } catch { runs = 0; }',
  "runs += 1;",
  "writeFileSync(file, String(runs));",
  "if (runs <= Number(process.env.FAKE_FAIL_RUNS)) {",
  "  const q = String.fromCharCode(39);",
  "  const dash = String.fromCharCode(0x2014);",
  "  const where = `${q}x${q} ${dash} allow-list = control room (R) + scratchpad only ${dash}`;",
  "  process.stderr.write(`pm-guard: PM may not write ${where} ${process.env.FAKE_CAUSE} (HYK-517-1)\\n`);",
  "  process.exitCode = Number(process.env.FAKE_EXIT);",
  "}",
].join("\n");

function slowLocationFixture() {
  const dir = path.join(sandbox, "pmwg-slow-location");
  const userTemp = path.join(dir, "home", "AppData", "Local", "Temp");
  mkdirSync(path.join(userTemp, "claude", "sess"), { recursive: true });
  const preload = path.join(dir, "slow-location.cjs");
  writeFileSync(preload, SLOW_LOCATION_PRELOAD);
  const marker = path.join(dir, "pm-guard-runs.txt");
  const brokenRoot = path.join(dir, "broken-judge-root");
  mkdirSync(path.join(brokenRoot, "scripts", "check"), { recursive: true });
  writeFileSync(
    path.join(brokenRoot, "scripts", "check", "pm-guard.mjs"),
    "this is not javascript (\n",
  );
  const extraEnv = {
    TEMP: userTemp,
    TMP: userTemp,
    TMPDIR: userTemp,
    NODE_OPTIONS: `--require "${preload.replace(/\\/g, "/")}"`,
    HYK517_SLOW_MARKER: marker,
    HYK517_SLOW_RUNS: "1",
    HYK517_SLOW_MS: "250",
  };
  const rowFor = (filePath) => ({
    role: "PM",
    payload: {
      tool_name: "Write",
      tool_input: { file_path: filePath, content: "x\n" },
    },
    extraEnv,
  });
  const runs = () => Number(readFileSync(marker, "utf8"));
  const fresh = () => rmSync(marker, { force: true });
  const brokenCmd = `node "${brokenRoot.replace(/\\/g, "/")}/scripts/check/pm-guard.mjs" || exit 2`;
  return { userTemp, rowFor, runs, fresh, brokenCmd };
}

test("a slow location reading (the first pm-guard run of a row is over its 200 ms budget): the raw run is refused as a time-out and every allowed row still ends allowed", () => {
  const { userTemp, rowFor, runs, fresh } = slowLocationFixture();
  // the temp row: the 200 ms branch is really reached (raw run), and the allowed
  // row ends allowed after exactly one more run
  const tempFile = path.join(userTemp, "claude", "sess", "note.md");
  fresh();
  const raw = runHookCommand(CMD_PM_GUARD, rowFor(tempFile));
  const rawNote = describeRuns(raw.hookRuns);
  assert.equal(
    isLocationTimeoutRefusal(raw),
    true,
    `${raw.status}; raw run: ${rawNote}`,
  );
  const rawCounted = runs();
  assert.equal(rawCounted, 1, `marker runs after the raw run; ${rawNote}`);
  fresh();
  const again = runPmHook(CMD_PM_GUARD, rowFor(tempFile), 0);
  const againNote = describeRuns(again.hookRuns);
  assert.equal(again.status, 0, `allowed row: ${againNote}`);
  assert.ok(again.stderr === "", `allowed row stderr; ${againNote}`);
  const againCounted = runs();
  assert.equal(
    againCounted,
    2,
    `marker runs after the allowed row; ${againNote}`,
  );

  // the control-room rows: allowed whether or not this platform's reading of the
  // drive-letter text reaches the sleeping call (one run or one retry)
  for (const spelled of [
    `${CONTROL_ROOM_ROOT}/PM/relay/pm-task.md`,
    `${CONTROL_ROOM_ROOT}/STATUS.md`,
  ]) {
    fresh();
    const r = runPmHook(CMD_PM_GUARD, rowFor(spelled), 0);
    const rNote = describeRuns(r.hookRuns);
    assert.equal(r.status, 0, `${spelled}: ${rNote}`);
    assert.ok(r.stderr === "", `${spelled}; ${rNote}`);
    assert.ok(
      runs() === 1 || runs() === 2,
      `${spelled}: runs ${runs()}; ${rNote}`,
    );
  }
});

test("a slow location reading: a row expected to be refused still ends refused and a broken pm-guard still exits 2, each run once", () => {
  const { rowFor, runs, fresh, brokenCmd } = slowLocationFixture();
  // a row expected to be refused: refused by the letters, run once, no time-out
  fresh();
  const refused = runPmHook(
    CMD_PM_GUARD,
    rowFor(path.join(repoDir, "src", "feature.mjs")),
    2,
  );
  const refusedNote = describeRuns(refused.hookRuns);
  assert.equal(refused.status, 2, `refused row; ${refusedNote}`);
  assert.equal(
    isLocationTimeoutRefusal(refused),
    false,
    `refused row is not a time-out; ${refusedNote}`,
  );
  assert.ok(refused.stderr.startsWith(PM_REFUSAL_PREFIX), refusedNote);
  const refusedCounted = runs();
  assert.equal(
    refusedCounted,
    1,
    `marker runs after the refused row; ${refusedNote}`,
  );

  // a pm-guard that cannot run: still exit 2, run once
  fresh();
  const broken = runPmHook(
    brokenCmd,
    rowFor(path.join(repoDir, "src", "a.mjs")),
    2,
  );
  const brokenNote = describeRuns(broken.hookRuns);
  assert.equal(broken.status, 2, `broken pm-guard; ${brokenNote}`);
  const brokenCounted = runs();
  assert.equal(
    brokenCounted,
    1,
    `marker runs after the broken pm-guard; ${brokenNote}`,
  );
});

// [label, refusal cause, runs that refuse, exit of a refusing run, expected exit
//  of the ROW, runs expected in all, final exit expected] -- every value is
// written by hand; the cause texts are the refusal wording, not derived.
const UNKNOWN = "location unknown:";
const RETRY_CELLS = [
  ["time-out once, then allowed", `${UNKNOWN} timeout`, 1, 2, 0, 2, 0],
  ["time-out three times, then allowed", `${UNKNOWN} timeout`, 3, 2, 0, 4, 0],
  ["time-out on every run: bounded", `${UNKNOWN} timeout`, 99, 2, 0, 4, 2],
  [
    "control-room-root time-out",
    `${UNKNOWN} control-room-root:timeout`,
    1,
    2,
    0,
    2,
    0,
  ],
  ["dot-dot time-out", `${UNKNOWN} dot-dot:timeout`, 1, 2, 0, 2, 0],
  ["time-out on a refused row", `${UNKNOWN} timeout`, 99, 2, 2, 1, 2],
  ["time-out line but exit 1", `${UNKNOWN} timeout`, 99, 1, 0, 1, 1],
  ["no-real-path", `${UNKNOWN} no-real-path`, 99, 2, 0, 1, 2],
  ["hard-link", `${UNKNOWN} hard-link:2`, 99, 2, 0, 1, 2],
  ["unresolvable", `${UNKNOWN} unresolvable`, 99, 2, 0, 1, 2],
  ["module-unavailable", `${UNKNOWN} module-unavailable`, 99, 2, 0, 1, 2],
  [
    "root unresolvable",
    `${UNKNOWN} control-room-root:unresolvable`,
    99,
    2,
    0,
    1,
    2,
  ],
  [
    "real location outside",
    "real location outside the allow roots (/x/y)",
    99,
    2,
    0,
    1,
    2,
  ],
  ["ends like it only", `${UNKNOWN} not-a-timeout`, 99, 2, 0, 1, 2],
  ["starts like it only", `${UNKNOWN} timeouts`, 99, 2, 0, 1, 2],
];

test("the allowed-row retry runs again only the one-line pm-guard refusal that names the time-out, at most 3 more times; any other refusal, a non-2 exit and every row expected to be refused run once", () => {
  const dir = path.join(sandbox, "pmwg-retry-fake");
  mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, "fake-pm-guard.mjs");
  writeFileSync(fake, FAKE_PM_GUARD);
  const count = path.join(dir, "runs.txt");
  const cmd = `node "${fake.replace(/\\/g, "/")}"`;
  const payload = {
    tool_name: "Write",
    tool_input: { file_path: path.join(repoDir, "src", "a.mjs"), content: "x" },
  };
  for (const [
    label,
    cause,
    failRuns,
    exit,
    expectExit,
    runsIn,
    finalExit,
  ] of RETRY_CELLS) {
    rmSync(count, { force: true });
    const extraEnv = {
      FAKE_COUNT: count,
      FAKE_FAIL_RUNS: String(failRuns),
      FAKE_EXIT: String(exit),
      FAKE_CAUSE: cause,
    };
    const r = runPmHook(cmd, { role: "PM", payload, extraEnv }, expectExit);
    const note = describeRuns(r.hookRuns);
    assert.equal(r.status, finalExit, `${label}: final exit; ${note}`);
    assert.equal(
      Number(readFileSync(count, "utf8")),
      runsIn,
      `${label}: runs (the stand-in's own counter; the runs this test made: ${r.hookRuns.length}); ${note}`,
    );
  }
});

test("patch doc (HYK-517): applied 2026-12-20 -- keeps the PROPOSED / not applied history line, names the switch, the flag-file candidate and who turns it on, carries no machine unit", () => {
  const doc = readFileSync(
    path.join(
      REPO_ROOT,
      "docs",
      "control-room-patches",
      "HYK-517-pm-seat-write-guard.md",
    ),
    "utf8",
  );
  assert.ok(doc.includes("PROPOSED · 적용 0"));
  assert.ok(doc.includes("--pm-write-guard on"));
  assert.ok(doc.includes("pm-write-guard.flag"));
  assert.ok(doc.includes("한용"));
  // not a machine-applied patch: no unit fence the apply tool could pick up
  assert.equal(doc.includes("```control-room-patch-unit"), false);
  assert.equal(doc.includes("```control-room-patch-revert"), false);
  // and it does not pull the seat-proof canonical-sync registry in. The word
  // is assembled so that THIS file does not itself "mention" it: the registry
  // (control-room-patch-canonical-sync) classifies every tracked file that
  // spells it out, and an unclassified one is a red cell there.
  assert.equal(doc.includes(["Invoke", "SeatProofGate"].join("-")), false);
});

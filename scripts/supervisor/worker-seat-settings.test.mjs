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
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

// One hook command string, really spawned through a shell, as a hook runner
// would: stdin = PreToolUse JSON, cwd = the seat's worktree.
function runHookCommand(command, { role, payload, extraEnv }) {
  const r = spawnSync(command, {
    shell: true,
    cwd: repoDir,
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: hookEnv(role, extraEnv),
    timeout: 60000,
  });
  assert.notEqual(
    r.status,
    null,
    `hook did not finish: ${command} ${r.error ?? ""}`,
  );
  return r;
}

// Claude runs every hook of a matcher and blocks when any exits 2.
function v1Exit(commands, row) {
  let exit = 0;
  for (const command of commands) {
    const r = runHookCommand(command, row);
    if (r.status === 2) exit = 2;
    else if (r.status !== 0) exit = r.status; // a non-2 failure must not hide
  }
  return exit;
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
    const v1 = v1Exit(enforceCmds, { role: row.role, payload });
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
    });
  }

  const flips = results.filter(
    (r) => r.cls === "legit" && r.v0 === 0 && r.v1 !== 0,
  );
  assert.deepEqual(
    flips.map((r) => r.id),
    [],
    "legitimate rows that V0 allowed and V1 refused",
  );
  for (const row of ROWS) {
    const res = results.find((r) => r.id === row.id);
    assert.equal(res.v1, row.expect, `${row.id} (${row.src}) V1 exit`);
    assert.equal(res.shadowExit, 0, `${row.id} shadow exit`);
    assert.equal(res.shadowStdout, "", `${row.id} shadow stdout`);
    assert.equal(res.linesAdded, 1, `${row.id} exactly one record`);
    assert.equal(
      res.rec.v1_exit,
      res.v1,
      `${row.id} recorder predicts the real enforce exit`,
    );
    assert.equal(res.rec.verdict, res.v1 === 0 ? "allow" : "deny", row.id);
    assert.equal(res.rec.role, row.role, row.id);
  }
  const bad = results.filter((r) => r.cls === "bad");
  assert.ok(bad.length >= 12 && bad.every((r) => r.v1 === 2));
  const r1 = results.filter((r) => r.cls === "r1");
  assert.ok(
    r1.every((r) => r.v1 === 2),
    "R1 is a known refusal, reported separately",
  );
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
        assert.equal(r.status, expectExit, `${mode}: ${c}`);
      else assert.notEqual(r.status, 2, `${mode} must never block: ${c}`);
    }
  }
});

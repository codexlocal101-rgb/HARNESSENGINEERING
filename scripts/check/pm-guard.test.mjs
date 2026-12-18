import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkPmGuard,
  CONTROL_ROOM_ROOT,
  isControlRoomPath,
  resolveTempRoot,
  startsUnderScratchpad,
} from "./pm-guard.mjs";
import { normalizeAbsolute } from "./path-normalize.mjs";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// HYK-309: every control-room fixture below is derived from the live
// CONTROL_ROOM_ROOT export instead of a second, independently hardcoded
// literal -- the old version hardcoded this repo's own live control-room
// path (and a matching repo path under this machine's account) a second
// time here, so an installed copy of this file kept asserting against THIS
// machine's path even after pm-guard.mjs itself was correctly substituted
// for the target (install.mjs copies this file raw; see coder.md for the
// full sweep). Deriving from the import makes the fixtures automatically
// correct wherever this file runs, live or installed.
const CONTROL_ROOM = `${CONTROL_ROOM_ROOT}/STATUS.md`;
// HYK-512-pm-temp-1: this literal used to be the "allowed scratchpad" fixture
// of cell (3). The temp-folder allow now means "starts under THIS user's real
// temp root + claude", so a literal with somebody else's spelling is exactly
// the hole it closed: cell (3b) pins that it is refused, and cell (3) was
// re-pointed to a synthetic real temp root (see withSyntheticTemp below).
const SCRATCHPAD =
  "C:/Users/anyuser/AppData/Local/Temp/claude/some-project/scratch.md";
// A generic repo path, deliberately unrelated to CONTROL_ROOM_ROOT and to
// any real machine account/project name -- these tests only need "some
// path that is not the control room and not the scratchpad."
const OTHER_REPO_FILE = "C:/repos/some-other-project/.harness/coder-task.md";
const OTHER_REPO_FILE_WSL =
  "/mnt/c/repos/some-other-project/.harness/coder-task.md";

// (11)/(12)/(13) exercise normalizeAbsolute's WSL/git-bash/backslash
// recognition of a Windows drive-letter path. Those forms only make sense
// when CONTROL_ROOM_ROOT is itself a drive-letter absolute path (true for
// this repo's own live value, and for any solo-full install) -- a
// team-local install substitutes a non-path sentinel (see pm-guard.mjs /
// install.mjs), for which these three forms are not meaningful and are
// skipped rather than asserting something false about a sentinel string.
const DRIVE_MATCH = /^([A-Za-z]):\/(.*)$/.exec(CONTROL_ROOM_ROOT);

test("(1) PM writing inside a repo is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "Write",
    filePath: OTHER_REPO_FILE,
  });
  assert.equal(result.ok, false);
});

test("(2) PM writing the control room is allowed", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "Edit",
    filePath: CONTROL_ROOM,
  });
  assert.equal(result.ok, true);
});

test("(3) PM writing the scratchpad (this user's real temp root + claude) is allowed", () => {
  withSyntheticTemp(({ claude, env }) => {
    const result = checkPmGuard({
      role: "PM",
      toolName: "Write",
      filePath: `${fwd(claude)}/some-project/scratch.md`,
      env,
    });
    assert.equal(result.ok, true);
  });
});

test("(3b) HYK-512-pm-temp-1: the old spelled-only scratchpad fixture (someone else's temp folder) is now refused", () => {
  withSyntheticTemp(({ env }) => {
    const result = checkPmGuard({
      role: "PM",
      toolName: "Write",
      filePath: SCRATCHPAD,
      env,
    });
    assert.equal(result.ok, false);
  });
});

test("(4) non-PM role is not regulated by pm-guard", () => {
  const result = checkPmGuard({
    role: "CODER",
    toolName: "Write",
    filePath: OTHER_REPO_FILE,
  });
  assert.equal(result.ok, true);
});

test("(5) unset role is not regulated by pm-guard", () => {
  const result = checkPmGuard({
    role: undefined,
    toolName: "Write",
    filePath: "C:/anywhere/file.md",
  });
  assert.equal(result.ok, true);
});

test("(6) PM calling a Linear write MCP tool (save_) is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__linear-server__save_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(7) PM calling a Linear write MCP tool (create_) is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__linear-server__create_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(8) PM calling a Linear write MCP tool (delete_) is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__linear-server__delete_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(9) PM calling a Linear read MCP tool is not blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__linear-server__list_issues",
    filePath: undefined,
  });
  assert.equal(result.ok, true);
});

// HYK-273: the `claude_ai_Linear` connector exposes the same save_/create_/
// delete_ write surface as `linear-server` under a different mcp__ prefix.
// The old regex (mcp__linear-server__ only) let this connector's writes
// through unblocked -- these three cases pin that gap shut and go RED again
// if the second prefix is ever dropped from LINEAR_WRITE_TOOL_RE.
test("(9b) PM calling the claude_ai_Linear connector's save_ tool is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__claude_ai_Linear__save_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(9c) PM calling the claude_ai_Linear connector's create_ tool is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__claude_ai_Linear__create_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(9d) PM calling the claude_ai_Linear connector's delete_ tool is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__claude_ai_Linear__delete_issue",
    filePath: undefined,
  });
  assert.equal(result.ok, false);
});

test("(9e) PM calling the claude_ai_Linear connector's read tool is not blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "mcp__claude_ai_Linear__list_issues",
    filePath: undefined,
  });
  assert.equal(result.ok, true);
});

test("(10) PM calling a non-write tool (Read) is not regulated", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "Read",
    filePath: "C:/anywhere/file.md",
  });
  assert.equal(result.ok, true);
});

test(
  "(11) WSL-style path into the control room is recognized and allowed",
  { skip: !DRIVE_MATCH },
  () => {
    const [, drive, rest] = DRIVE_MATCH;
    const result = checkPmGuard({
      role: "PM",
      toolName: "Write",
      filePath: `/mnt/${drive.toLowerCase()}/${rest}/STATUS.md`,
    });
    assert.equal(result.ok, true);
  },
);

test(
  "(12) Git-Bash-style path into the control room is recognized and allowed",
  { skip: !DRIVE_MATCH },
  () => {
    const [, drive, rest] = DRIVE_MATCH;
    const result = checkPmGuard({
      role: "PM",
      toolName: "Write",
      filePath: `/${drive.toLowerCase()}/${rest}/STATUS.md`,
    });
    assert.equal(result.ok, true);
  },
);

test(
  "(13) backslash-form control room path is recognized and allowed",
  { skip: !DRIVE_MATCH },
  () => {
    const result = checkPmGuard({
      role: "PM",
      toolName: "Edit",
      filePath: `${CONTROL_ROOM_ROOT.replace(/\//g, "\\")}\\PM\\relay\\pm-task.md`,
    });
    assert.equal(result.ok, true);
  },
);

test("(14) WSL-style path into a repo (not control room) is blocked", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "Write",
    filePath: OTHER_REPO_FILE_WSL,
  });
  assert.equal(result.ok, false);
});

test("(15) a path that merely starts with the control room name as a sibling dir is not fooled into passing", () => {
  const result = checkPmGuard({
    role: "PM",
    toolName: "Write",
    filePath: `${CONTROL_ROOM_ROOT}-아닌곳/file.md`,
  });
  assert.equal(result.ok, false);
});

// HYK-309 2R (REVIEW P2, judged worth closing rather than left as-is):
// (11)-(13) above are necessarily skip-only for team-local -- there is no
// control room to test writing into when CONTROL_ROOM_ROOT is the
// non-path sentinel, and that's correct, not a bug. But it also silently
// drops team-local's coverage of the WSL/git-bash/backslash
// format-equivalence property itself. These three always run, regardless
// of profile/DRIVE_MATCH, by calling the real allow-list logic
// (isControlRoomPath, now exported with an optional root override) against
// a synthetic root fully independent of whatever CONTROL_ROOM_ROOT this
// install actually carries -- restoring that generic coverage without
// pretending team-local has a control room to write into.
const SYNTHETIC_DRIVE_ROOT = "Z:/hyk309-synthetic-drive-root";

test("(16) WSL-style form of a synthetic root is recognized as that root, independent of profile/CONTROL_ROOM_ROOT", () => {
  const normalized = normalizeAbsolute(
    "/mnt/z/hyk309-synthetic-drive-root/STATUS.md",
  );
  assert.equal(isControlRoomPath(normalized, SYNTHETIC_DRIVE_ROOT), true);
});

test("(17) Git-Bash-style form of a synthetic root is recognized as that root, independent of profile/CONTROL_ROOM_ROOT", () => {
  const normalized = normalizeAbsolute(
    "/z/hyk309-synthetic-drive-root/STATUS.md",
  );
  assert.equal(isControlRoomPath(normalized, SYNTHETIC_DRIVE_ROOT), true);
});

test("(18) backslash form of a synthetic root is recognized as that root, independent of profile/CONTROL_ROOM_ROOT", () => {
  const normalized = normalizeAbsolute(
    `${SYNTHETIC_DRIVE_ROOT.replace(/\//g, "\\")}\\PM\\relay\\pm-task.md`,
  );
  assert.equal(isControlRoomPath(normalized, SYNTHETIC_DRIVE_ROOT), true);
});

test("(19) a synthetic root's sibling-name path is still correctly rejected, independent of profile/CONTROL_ROOM_ROOT", () => {
  const normalized = normalizeAbsolute(
    `${SYNTHETIC_DRIVE_ROOT}-not-it/file.md`,
  );
  assert.equal(isControlRoomPath(normalized, SYNTHETIC_DRIVE_ROOT), false);
});

// ---------------------------------------------------------------------------
// HYK-512 slice 1 (shadow): the pm-guard entry point computes a new
// location+identity verdict AFTER the old verdict is final, and records only
// divergences when HARNESS_PATH_SHADOW_LOG is set. Real CLI, synthetic paths
// and a synthetic log only; the hook result must be identical with and
// without the shadow.
// ---------------------------------------------------------------------------
const PM_GUARD_CLI = fileURLToPath(new URL("./pm-guard.mjs", import.meta.url));
const SHADOW_ENV = "HARNESS_PATH_SHADOW_LOG";

function pmShadowRun({ role = "PM", toolInput, log }) {
  const env = { ...process.env };
  delete env.HARNESS_ROLE;
  delete env[SHADOW_ENV];
  if (role !== undefined) env.HARNESS_ROLE = role;
  if (log !== undefined) env[SHADOW_ENV] = log;
  const r = spawnSync(process.execPath, [PM_GUARD_CLI], {
    input: JSON.stringify({ tool_name: "Write", tool_input: toolInput }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function withPmShadowDirs(fn) {
  const scratchParent = join(tmpdir(), "claude");
  const parentExisted = existsSync(scratchParent);
  mkdirSync(scratchParent, { recursive: true });
  const base = mkdtempSync(join(scratchParent, "hyk512-pm-"));
  const other = mkdtempSync(join(tmpdir(), "hyk512-pmo-"));
  const logDir = mkdtempSync(join(tmpdir(), "hyk512-pml-"));
  try {
    symlinkSync(
      other,
      join(base, "jx"),
      process.platform === "win32" ? "junction" : "dir",
    );
    return fn({ base, other, log: join(logDir, "shadow.jsonl"), logDir });
  } finally {
    rmSync(join(base, "jx"), { recursive: true, force: true });
    rmSync(base, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
    rmSync(logDir, { recursive: true, force: true });
    if (!parentExisted) {
      try {
        rmdirSync(scratchParent); // only the empty folder this cell created
      } catch {
        // not empty (someone else uses it): leave it alone.
      }
    }
  }
}

const pmShadowLines = (log) =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

// HYK-512-pm-temp-1: this cell used to expect "hook allow + one shadow
// divergence line" for a scratchpad path that is really a junction to
// elsewhere (the old hook judged the SPELLING; the shadow judged the real
// location). The hook itself now resolves the real location, so the junction
// escape is refused by the hook (exit 2) and the shadow agrees: nothing is
// recorded. Expectation changed allow -> refuse (listed in the round result).
// It holds on every machine: where the temp root is readable the junction
// target is outside <temp root>/claude; where it is not (e.g. no TMPDIR on a
// CI runner) the temp allow is closed.
test("(S1) shadow: a scratchpad path that is really a junction to elsewhere -> the hook now refuses it (exit 2) and the shadow records nothing; log on/off identical", () => {
  withPmShadowDirs(({ base, log }) => {
    const input = { file_path: `${base}/jx/x.md`, content: "x" };
    const baseRun = pmShadowRun({ toolInput: input });
    const withLog = pmShadowRun({ toolInput: input, log });
    assert.deepEqual(
      withLog,
      baseRun,
      "exit code, stdout and stderr identical with the shadow on",
    );
    assert.equal(baseRun.status, 2, "junction escape out of the scratchpad");
    assert.equal(
      pmShadowLines(log).length,
      0,
      "old = new (both refuse) -> nothing recorded",
    );
  });
});

test("(S2) shadow: env unset or empty -> no log file and the same verdict", () => {
  withPmShadowDirs(({ base, log }) => {
    const input = { file_path: `${base}/jx/x.md`, content: "x" };
    const unset = pmShadowRun({ toolInput: input });
    const empty = pmShadowRun({ toolInput: input, log: "" });
    assert.deepEqual(empty, unset);
    assert.equal(existsSync(log), false);
  });
});

test("(S3) shadow: same verdict (PM writing a repo-ish path -> deny) -> exit 2 unchanged and NO line", () => {
  withPmShadowDirs(({ log }) => {
    const input = { file_path: OTHER_REPO_FILE, content: "x" };
    const baseRun = pmShadowRun({ toolInput: input });
    const withLog = pmShadowRun({ toolInput: input, log });
    assert.equal(baseRun.status, 2);
    assert.deepEqual(withLog, baseRun);
    assert.equal(existsSync(log), false);
  });
});

test("(S4) shadow: a non-PM role is not regulated by pm-guard -> the shadow does not even run", () => {
  withPmShadowDirs(({ base, log }) => {
    const input = { file_path: `${base}/jx/x.md`, content: "x" };
    const r = pmShadowRun({ role: "CODER", toolInput: input, log });
    assert.equal(r.status, 0);
    assert.equal(existsSync(log), false);
  });
});

test("(S5) shadow: an unusable log path (a directory / missing folder) cannot change the hook result", () => {
  withPmShadowDirs(({ base, logDir }) => {
    const input = { file_path: `${base}/jx/x.md`, content: "x" };
    const baseRun = pmShadowRun({ toolInput: input });
    assert.deepEqual(pmShadowRun({ toolInput: input, log: logDir }), baseRun);
    assert.deepEqual(
      pmShadowRun({
        toolInput: input,
        log: join(logDir, "no", "such", "s.jsonl"),
      }),
      baseRun,
    );
  });
});

test("(S6) shadow: a missing or broken path-identity.mjs next to the hook cannot change the verdict", () => {
  withPmShadowDirs(({ base, log }) => {
    const input = { file_path: `${base}/jx/x.md`, content: "x" };
    const baseRun = pmShadowRun({ toolInput: input });
    const bodies = [
      null,
      "export const x = ;",
      "throw new Error('boom at load');",
    ];
    for (const body of bodies) {
      const sandbox = mkdtempSync(join(tmpdir(), "pm-guard-broken-"));
      try {
        const sc = join(sandbox, "scripts", "check");
        mkdirSync(sc, { recursive: true });
        const here = dirname(PM_GUARD_CLI);
        for (const f of ["pm-guard.mjs", "path-normalize.mjs"]) {
          copyFileSync(join(here, f), join(sc, f));
        }
        if (body !== null) writeFileSync(join(sc, "path-identity.mjs"), body);
        const env = { ...process.env, HARNESS_ROLE: "PM", [SHADOW_ENV]: log };
        const r = spawnSync(process.execPath, [join(sc, "pm-guard.mjs")], {
          input: JSON.stringify({ tool_name: "Write", tool_input: input }),
          encoding: "utf8",
          env,
        });
        assert.deepEqual(
          { status: r.status, stdout: r.stdout, stderr: r.stderr },
          baseRun,
          String(body),
        );
        assert.equal(existsSync(log), false);
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }
    }
  });
});

// ---------------------------------------------------------------------------
// HYK-512-pm-temp-1 (owner ruling 2026-12-13 2120 §1): the temp-folder allow is
// "the path, resolved to its real location, STARTS under <this user's real
// temp root>/claude/" -- not "the spelling contains appdata/local/temp/claude/".
// Every cell below builds its OWN synthetic temp root (a folder spelled
// <mkdtemp>/AppData/Local/Temp) and injects it through the `env` argument, so
// no cell depends on the machine's real temp root, and none writes outside the
// folder it creates (removed, junctions first, in `finally`).
//
// Platform branches carry hand-written expected values for BOTH sides: where a
// behaviour exists only on Windows (8.3 short names, drive-letter spellings,
// case-insensitive names) the other side's expected value is "refused" -- the
// cell never silently skips.
// ---------------------------------------------------------------------------
const WIN = process.platform === "win32";
const CASE_FOLDING_FS = WIN || process.platform === "darwin";

function fwd(p) {
  return p.replace(/\\/g, "/");
}

function pmAllows(filePath, env) {
  return checkPmGuard({ role: "PM", toolName: "Write", filePath, env }).ok;
}

function withSyntheticTemp(fn) {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), "hyk512pt-")));
  const root = join(top, "AppData", "Local", "Temp");
  const claude = join(root, "claude");
  mkdirSync(join(claude, "sess"), { recursive: true });
  const links = [];
  const link = (target, at) => {
    symlinkSync(target, at, WIN ? "junction" : "dir");
    links.push(at);
  };
  const env = { TEMP: root, TMP: root, TMPDIR: root };
  try {
    return fn({ top, root, claude, env, link });
  } finally {
    for (const at of links) rmSync(at, { recursive: true, force: true });
    rmSync(top, { recursive: true, force: true });
  }
}

test("(T1) PM writing under <real temp root>/claude is allowed: existing folder, new file, missing parents, backslash spelling", () => {
  withSyntheticTemp(({ claude, env }) => {
    const c = fwd(claude);
    assert.equal(pmAllows(`${c}/sess/a.md`, env), true, "existing folder");
    assert.equal(
      pmAllows(`${c}/sess/new/deeper/b.md`, env),
      true,
      "parents missing",
    );
    assert.equal(
      pmAllows(`${c}/fresh-session/c.md`, env),
      true,
      "new session folder",
    );
    assert.equal(
      pmAllows(`${claude.replace(/\//g, "\\")}\\sess\\d.md`, env),
      true,
      "backslash spelling",
    );
  });
});

test("(T2) the hole: a path that merely SPELLS appdata/local/temp/claude/ somewhere else is refused", () => {
  withSyntheticTemp(({ top, root, claude, env }) => {
    const other = join(top, "Other", "AppData", "Local", "Temp", "claude");
    mkdirSync(other, { recursive: true });
    const cases = [
      [
        "another folder that really exists, same spelling",
        `${fwd(other)}/x.md`,
      ],
      [
        "another drive, same spelling",
        "D:/elsewhere/AppData/Local/Temp/claude/y.md",
      ],
      [
        "a drive that is not there",
        "Z:/hyk512pt-nowhere/AppData/Local/Temp/claude/x.md",
      ],
      [
        "spelling nested inside the real temp root",
        `${fwd(root)}/zz/AppData/Local/Temp/claude/x.md`,
      ],
      [
        "a UNC-spelled share",
        "//hyk512pt-nohost/share/AppData/Local/Temp/claude/x.md",
      ],
      ["sibling name claude-evil", `${fwd(root)}/claude-evil/x.md`],
      ["the claude folder itself, no trailing part", `${fwd(claude)}`],
      ["a file directly in the temp root", `${fwd(root)}/x.md`],
      ["dot-dot out of claude", `${fwd(claude)}/../x.md`],
    ];
    for (const [label, p] of cases) {
      assert.equal(pmAllows(p, env), false, label);
    }
  });
});

test("(T3) root unreadable or unresolvable -> ONLY the temp allow closes; control room, non-PM and tools are untouched", () => {
  withSyntheticTemp(({ top, claude, env }) => {
    const inside = `${fwd(claude)}/sess/a.md`;
    assert.equal(pmAllows(inside, env), true, "baseline with a readable root");
    const unreadable = [
      ["no temp variable at all", {}],
      ["empty values", { TEMP: "", TMP: "", TMPDIR: "" }],
      [
        "relative value",
        { TEMP: "relative/tmp", TMP: "relative/tmp", TMPDIR: "relative/tmp" },
      ],
      [
        "absolute but not there",
        {
          TEMP: join(top, "nope"),
          TMP: join(top, "nope"),
          TMPDIR: join(top, "nope"),
        },
      ],
    ];
    for (const [label, e] of unreadable) {
      assert.equal(pmAllows(inside, e), false, `temp allow closed: ${label}`);
      assert.equal(
        pmAllows(`${CONTROL_ROOM_ROOT}/STATUS.md`, e),
        true,
        `control room allow untouched: ${label}`,
      );
      assert.equal(
        checkPmGuard({
          role: "CODER",
          toolName: "Write",
          filePath: inside,
          env: e,
        }).ok,
        true,
        `non-PM not regulated: ${label}`,
      );
      assert.equal(
        checkPmGuard({ role: "PM", toolName: "Read", filePath: inside, env: e })
          .ok,
        true,
        `non-write tool not regulated: ${label}`,
      );
    }
  });
});

test("(T3b) an injected env is authoritative: an unreadable one never falls back to the process's own temp variables; the default env IS the process env", () => {
  withSyntheticTemp(({ claude, root }) => {
    const names = ["TEMP", "TMP", "TMPDIR"];
    const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
    try {
      for (const n of names) process.env[n] = root;
      const inside = `${fwd(claude)}/sess/a.md`;
      assert.equal(
        pmAllows(inside, {}),
        false,
        "empty injected env must not borrow process.env",
      );
      assert.equal(
        checkPmGuard({ role: "PM", toolName: "Write", filePath: inside }).ok,
        true,
        "no env argument -> the process's own environment",
      );
    } finally {
      for (const n of names) {
        if (saved[n] === undefined) delete process.env[n];
        else process.env[n] = saved[n];
      }
    }
  });
});

test("(T4) which variable is read: Windows TEMP then TMP; elsewhere TMPDIR, TMP, TEMP; first non-empty wins; nothing readable -> null", () => {
  withSyntheticTemp(({ top }) => {
    const [a, b, c] = ["ta", "tb", "tc"].map((n) => {
      const d = join(top, n);
      mkdirSync(d);
      return d;
    });
    const key = (d) => (CASE_FOLDING_FS ? fwd(d).toLowerCase() : fwd(d));
    assert.equal(resolveTempRoot({ TEMP: a, TMP: b }, "win32"), key(a));
    assert.equal(resolveTempRoot({ TEMP: "", TMP: b }, "win32"), key(b));
    assert.equal(resolveTempRoot({ TMP: b }, "win32"), key(b));
    assert.equal(
      resolveTempRoot({ TMPDIR: a }, "win32"),
      null,
      "win32 ignores TMPDIR",
    );
    assert.equal(
      resolveTempRoot({ TMPDIR: a, TMP: b, TEMP: c }, "linux"),
      key(a),
    );
    assert.equal(resolveTempRoot({ TMP: b, TEMP: c }, "linux"), key(b));
    assert.equal(resolveTempRoot({ TEMP: c }, "linux"), key(c));
    assert.equal(resolveTempRoot({}, "win32"), null);
    assert.equal(resolveTempRoot({}, "linux"), null);
    assert.equal(resolveTempRoot({ TEMP: "relative" }, "win32"), null);
    assert.equal(resolveTempRoot({ TEMP: join(top, "nope") }, "win32"), null);
  });
});

function shortPathOf(p) {
  const r = spawnSync(
    "cmd.exe",
    ["/d", "/c", `for %I in ("${p}") do @echo %~sI`],
    { encoding: "utf8", windowsVerbatimArguments: true },
  );
  const out = (r.stdout || "").trim();
  return r.status === 0 && out !== "" ? out : p;
}

test("(T5) 8.3 short names: Windows resolves a short spelling of the real temp root (expected allow); elsewhere an 8.3-looking name is just a name (expected refuse)", () => {
  withSyntheticTemp(({ top, root, claude, env }) => {
    if (WIN) {
      const shortRoot = shortPathOf(root);
      const shortClaude = shortPathOf(claude);
      assert.equal(
        pmAllows(`${fwd(shortClaude)}/sess/short.md`, env),
        true,
        "path spelled short, root long",
      );
      assert.equal(
        pmAllows(`${fwd(claude)}/sess/long.md`, {
          TEMP: shortRoot,
          TMP: shortRoot,
        }),
        true,
        "root spelled short in the env, path long",
      );
      assert.equal(
        pmAllows(`${fwd(shortClaude)}/sess/both.md`, {
          TEMP: shortRoot,
          TMP: shortRoot,
        }),
        true,
        "both spelled short",
      );
    } else {
      assert.equal(
        pmAllows(`${fwd(top)}/APPDA~1/Local/Temp/claude/x.md`, env),
        false,
      );
      assert.equal(resolveTempRoot({ TMPDIR: `${root}~1` }, "linux"), null);
    }
  });
});

test("(T6) spellings: case, git-bash (/c/...) and WSL (/mnt/c/...) forms -- allowed on Windows, refused where a drive letter is not a path", () => {
  withSyntheticTemp(({ claude, env }) => {
    const c = fwd(claude);
    assert.equal(
      pmAllows(c.toUpperCase() + "/SESS/A.MD", env),
      CASE_FOLDING_FS,
      "all-upper-case spelling: allowed only on a case-insensitive filesystem",
    );
    if (WIN) {
      const drive = c[0].toLowerCase();
      const rest = c.slice(3);
      assert.equal(
        pmAllows(`/${drive}/${rest}/sess/g.md`, env),
        true,
        "git-bash form",
      );
      assert.equal(
        pmAllows(`/mnt/${drive}/${rest}/sess/w.md`, env),
        true,
        "WSL form",
      );
    } else {
      assert.equal(
        pmAllows("/c/hyk512pt-nowhere/AppData/Local/Temp/claude/g.md", env),
        false,
      );
      assert.equal(
        pmAllows("/mnt/c/hyk512pt-nowhere/AppData/Local/Temp/claude/w.md", env),
        false,
      );
    }
  });
});

test("(T6b) first-ever scratch write: <root>/claude does not exist yet -> lower-case spelling allowed everywhere; spelled CLAUDE allowed only where the filesystem folds case", () => {
  withSyntheticTemp(({ top }) => {
    const root2 = join(top, "Fresh", "AppData", "Local", "Temp");
    mkdirSync(root2, { recursive: true });
    const env2 = { TEMP: root2, TMP: root2, TMPDIR: root2 };
    const r = fwd(root2);
    assert.equal(pmAllows(`${r}/claude/sess/a.md`, env2), true);
    assert.equal(pmAllows(`${r}/CLAUDE/sess/a.md`, env2), CASE_FOLDING_FS);
  });
});

test("(T10) monotonic: a temp root whose spelling lacks the old marker (appdata/local/temp) is still refused -- the new allow never exceeds the old one", () => {
  withSyntheticTemp(({ top }) => {
    const plain = join(top, "PlainTemp");
    mkdirSync(join(plain, "claude", "sess"), { recursive: true });
    const env = { TEMP: plain, TMP: plain, TMPDIR: plain };
    assert.equal(pmAllows(`${fwd(plain)}/claude/sess/a.md`, env), false);
  });
});

test("(T7) links: a junction/symlink out of claude is refused; one that stays inside claude is allowed", () => {
  withSyntheticTemp(({ top, claude, env, link }) => {
    const outside = join(top, "outside");
    mkdirSync(outside);
    link(outside, join(claude, "jx"));
    link(join(claude, "sess"), join(claude, "jy"));
    assert.equal(pmAllows(`${fwd(claude)}/jx/x.md`, env), false, "escape");
    assert.equal(
      pmAllows(`${fwd(claude)}/jx/deeper/new/x.md`, env),
      false,
      "escape, missing parents",
    );
    assert.equal(pmAllows(`${fwd(claude)}/jy/x.md`, env), true, "internal hop");
  });
});

test("(T8) the comparison itself, on synthetic strings: it must START under <root>/claude/, not merely contain it", () => {
  const root = "/tmp/u/appdata/local/temp";
  assert.equal(startsUnderScratchpad(`${root}/claude/s/x.md`, root), true);
  assert.equal(
    startsUnderScratchpad(`/pre${root}/claude/s/x.md`, root),
    false,
    "contained, not started",
  );
  assert.equal(
    startsUnderScratchpad(`${root}/claude`, root),
    false,
    "the folder itself",
  );
  assert.equal(
    startsUnderScratchpad(`${root}/claude-evil/x.md`, root),
    false,
    "sibling name",
  );
  assert.equal(
    startsUnderScratchpad(`${root}/zz/appdata/local/temp/claude/x.md`, root),
    false,
    "claude folder must be directly under the root",
  );
  assert.equal(startsUnderScratchpad(`${root}/x.md`, root), false);
  assert.equal(
    startsUnderScratchpad(`${root}-2/claude/x.md`, root),
    false,
    "sibling root name",
  );
});

function pmHookRunEnv({ filePath, extra, dropTemp }) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (dropTemp && /^(temp|tmp|tmpdir)$/i.test(k)) continue;
    env[k] = v;
  }
  delete env[SHADOW_ENV];
  Object.assign(env, { HARNESS_ROLE: "PM" }, extra);
  const r = spawnSync(process.execPath, [PM_GUARD_CLI], {
    input: JSON.stringify({
      tool_name: "Write",
      tool_input: { file_path: filePath, content: "x" },
    }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stderr: r.stderr };
}

test("(T9) the real hook entry point reads the temp root from ITS environment: inside -> exit 0, hole -> exit 2, unusable temp variables -> only the control room passes", () => {
  withSyntheticTemp(({ top, root, claude }) => {
    const e = { TEMP: root, TMP: root, TMPDIR: root };
    const inside = `${fwd(claude)}/sess/a.md`;
    const hole = `${fwd(top)}/Other/AppData/Local/Temp/claude/x.md`;
    assert.equal(
      pmHookRunEnv({ filePath: inside, extra: e, dropTemp: true }).status,
      0,
    );
    const refused = pmHookRunEnv({ filePath: hole, extra: e, dropTemp: true });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /PM may not write/);
    // "Unreadable" is made with explicit values that point nowhere: on Windows
    // the OS puts a default TEMP back into a child whose environment lacks
    // one, so merely dropping the variables would not test this branch there.
    const nowhere = join(top, "no-such-temp-root");
    const unusable = { TEMP: nowhere, TMP: nowhere, TMPDIR: nowhere };
    assert.equal(
      pmHookRunEnv({ filePath: inside, extra: unusable, dropTemp: true })
        .status,
      2,
      "root unresolvable -> temp allow closed",
    );
    assert.equal(
      pmHookRunEnv({
        filePath: `${CONTROL_ROOM_ROOT}/STATUS.md`,
        extra: unusable,
        dropTemp: true,
      }).status,
      0,
      "control room unaffected",
    );
  });
});

// ---------------------------------------------------------------------------
// HYK-517 piece 1 (owner ruling 2026-12-17 1120 section 3 = A): a write the
// LETTERS allow (spelled control room, temp-folder spelling) is read once more by
// its REAL location and stays allowed only when every candidate spelling is local
// and inside one of the two allow roots (the control room's real root, <real temp
// root>/claude). Mixed or unknown location = refused; a write the letters refuse
// is never looked at again. The cells below are new; the cells above are
// untouched.
//
// How a synthetic control room reaches the real hook entry point: the same way the
// installer does it -- a COPY of pm-guard.mjs (+ path-normalize.mjs, + path-
// identity.mjs unless a cell wants it missing) in a sandbox folder whose one
// `export const CONTROL_ROOM_ROOT = "...";` line is rewritten to the synthetic
// folder (install.mjs substitutePmGuardControlRoom rewrites exactly that line).
// No environment switch and no extra parameter is added to the hook for tests: a
// guard whose allow root could be moved by its own environment would be a hole.
// Every folder here is a mkdtemp folder (removed in `finally`, links first); no
// real control-room, interpreter or repo file is written.
// ---------------------------------------------------------------------------
import { linkSync } from "node:fs";
import * as realIdentity from "./path-identity.mjs";

const CONTROL_ROOT_LINE = /^export const CONTROL_ROOM_ROOT = "[^"\n]*";$/m;

function makeHookCopy(
  top,
  controlRoot,
  { withIdentity = true, name = "hook-copy" } = {},
) {
  const dir = join(top, name, "scripts", "check");
  mkdirSync(dir, { recursive: true });
  const here = dirname(PM_GUARD_CLI);
  const source = readFileSync(PM_GUARD_CLI, "utf8");
  assert.match(source, CONTROL_ROOT_LINE, "the one substitutable line exists");
  writeFileSync(
    join(dir, "pm-guard.mjs"),
    source.replace(
      CONTROL_ROOT_LINE,
      `export const CONTROL_ROOM_ROOT = "${fwd(controlRoot)}";`,
    ),
  );
  copyFileSync(
    join(here, "path-normalize.mjs"),
    join(dir, "path-normalize.mjs"),
  );
  if (withIdentity) {
    copyFileSync(
      join(here, "path-identity.mjs"),
      join(dir, "path-identity.mjs"),
    );
  }
  return join(dir, "pm-guard.mjs");
}

function runHookCopy(script, { role = "PM", tool, filePath, env }) {
  const childEnv = { ...process.env, ...env, HARNESS_ROLE: role };
  delete childEnv[SHADOW_ENV];
  if (role === undefined) delete childEnv.HARNESS_ROLE;
  const toolInput =
    tool === "Edit"
      ? { file_path: filePath, old_string: "a", new_string: "b" }
      : { file_path: filePath, content: "x" };
  const r = spawnSync(process.execPath, [script], {
    input: JSON.stringify({ tool_name: tool, tool_input: toolInput }),
    encoding: "utf8",
    env: childEnv,
  });
  return { status: r.status, stderr: r.stderr };
}

// The synthetic machine: <top>/ctrl (control room, with PM/), repo/ (a worktree),
// main-clone/, interp/ (a sibling of the control room), home/, and the synthetic
// temp root with its claude folder (from withSyntheticTemp). Links: ctrl/jx and
// <claude>/jt are junctions into repo/; ctrl/PM/hl.txt is a hard link of
// repo/hard.txt.
function withPmMachine(fn) {
  return withSyntheticTemp((m) => {
    const { top, claude, link } = m;
    const dirs = {
      ctrl: join(top, "ctrl"),
      repo: join(top, "repo"),
      clone: join(top, "main-clone"),
      interp: join(top, "interp", "받는함"),
      home: join(top, "home", "Documents"),
    };
    mkdirSync(join(dirs.ctrl, "PM"), { recursive: true });
    mkdirSync(join(dirs.repo, "src"), { recursive: true });
    mkdirSync(join(dirs.clone, "src"), { recursive: true });
    mkdirSync(dirs.interp, { recursive: true });
    mkdirSync(dirs.home, { recursive: true });
    writeFileSync(join(dirs.repo, "hard.txt"), "x");
    link(dirs.repo, join(dirs.ctrl, "jx"));
    link(dirs.repo, join(claude, "jt"));
    // The other way round: repo-side names that really lead INTO an allow root.
    // The letters refuse them today, and they must stay refused (old refuse ->
    // new allow = 0).
    link(dirs.ctrl, join(dirs.repo, "to-ctrl"));
    link(claude, join(dirs.repo, "to-claude"));
    linkSync(join(dirs.repo, "hard.txt"), join(dirs.ctrl, "PM", "hl.txt"));
    const script = makeHookCopy(top, dirs.ctrl);
    return fn({ ...m, ...dirs, script });
  });
}

const PM_OLD_WORDS = (filePath) =>
  `pm-guard: PM may not write '${filePath}' — allow-list = control room (`;

test("(L1) HYK-517-1 hook CLI table, synthetic machine: control room PM folder / STATUS.md / temp claude stay allowed; repo, main clone, interpreter, home, junction into a repo (control room side and temp side), hard link, unknown host are refused -- Write and Edit", () => {
  withPmMachine(({ ctrl, repo, clone, interp, home, claude, env, script }) => {
    const c = fwd(ctrl);
    const rows = [
      // [label, spelled path, expected exit code]
      ["1 worktree repo file", `${fwd(repo)}/src/feature.mjs`, 2],
      ["2 main clone path", `${fwd(clone)}/src/feature.mjs`, 2],
      ["3 control room PM folder", `${c}/PM/new/deeper/pm-task.md`, 0],
      ["4 control room STATUS.md", `${c}/STATUS.md`, 0],
      ["5 interpreter inbox", `${fwd(interp)}/알림-합성.md`, 2],
      ["6 temp claude folder", `${fwd(claude)}/sess/a.md`, 0],
      ["7 home, somewhere else", `${fwd(home)}/note.md`, 2],
      [
        "8a control-room spelling, real = repo (junction)",
        `${c}/jx/src/new.md`,
        2,
      ],
      [
        "8b control-room spelling, real = repo (hard link)",
        `${c}/PM/hl.txt`,
        2,
      ],
      ["9a dot-dot that stays inside", `${c}/PM/../STATUS.md`, 0],
      [
        "9b dot-dot that leaves the control room",
        `${c}/PM/../../repo/src/x.md`,
        2,
      ],
      [
        "11 temp claude spelling, real = repo (junction)",
        `${fwd(claude)}/jt/src/new.md`,
        2,
      ],
      ["12 unknown host (remote UNC)", "//no-such-host-517/share/x.md", 2],
      [
        "13a repo spelling, real = control room (stays refused)",
        `${fwd(repo)}/to-ctrl/PM/x.md`,
        2,
      ],
      [
        "13b repo spelling, real = temp claude (stays refused)",
        `${fwd(repo)}/to-claude/sess/x.md`,
        2,
      ],
    ];
    for (const tool of ["Write", "Edit"]) {
      for (const [label, filePath, expected] of rows) {
        const r = runHookCopy(script, { tool, filePath, env });
        assert.equal(r.status, expected, `${tool} ${label}: ${r.stderr}`);
        if (expected === 0) {
          assert.equal(r.stderr, "", `${tool} ${label}: allow is silent`);
        } else {
          assert.ok(
            r.stderr.startsWith(PM_OLD_WORDS(filePath)),
            `${tool} ${label}: the refusal keeps the old words first: ${r.stderr}`,
          );
        }
      }
    }
  });
});

test("(L2) HYK-517-1 a write the letters already refused keeps EXACTLY the old words; one the letters allowed and the real location refuses gets the old words + one reason", () => {
  withPmMachine(({ ctrl, repo, claude, env, script }) => {
    const c = fwd(ctrl);
    const oldRefused = runHookCopy(script, {
      tool: "Write",
      filePath: `${fwd(repo)}/src/feature.mjs`,
      env,
    });
    assert.equal(
      oldRefused.stderr,
      `${PM_OLD_WORDS(`${fwd(repo)}/src/feature.mjs`)}${fwd(ctrl)}) + scratchpad only\n`,
      "old refusal: no added reason",
    );
    const viaJunction = runHookCopy(script, {
      tool: "Write",
      filePath: `${c}/jx/src/new.md`,
      env,
    });
    const head = `${PM_OLD_WORDS(`${c}/jx/src/new.md`)}${fwd(ctrl)}) + scratchpad only — `;
    assert.ok(viaJunction.stderr.startsWith(head), viaJunction.stderr);
    assert.match(
      viaJunction.stderr.slice(head.length),
      /^real location outside the allow roots \(.+\) \(HYK-517-1\)\n$/,
    );
    // A temp-folder spelling whose real location is elsewhere (a junction out of
    // the claude folder) was already refused by the letters branch itself
    // (HYK-512-pm-temp-1 resolves the real location there): old words, nothing added.
    const tempJunction = runHookCopy(script, {
      tool: "Write",
      filePath: `${fwd(claude)}/jt/src/new.md`,
      env,
    });
    assert.equal(tempJunction.status, 2);
    assert.ok(!/HYK-517-1/.test(tempJunction.stderr), tempJunction.stderr);
  });
});

test("(L3) HYK-517-1 location unknown = refused, whatever the cause: the hook copy has no path-identity.mjs / a broken one -> every write the letters allow is refused (module-unavailable); the letters-refused ones keep the old words; a non-PM role is untouched", () => {
  withSyntheticTemp(({ top, claude, env }) => {
    const ctrl = join(top, "ctrl");
    mkdirSync(join(ctrl, "PM"), { recursive: true });
    const missing = makeHookCopy(top, ctrl, { withIdentity: false });
    const allowedByLetters = [
      `${fwd(ctrl)}/PM/a.md`,
      `${fwd(claude)}/sess/a.md`,
    ];
    for (const filePath of allowedByLetters) {
      const r = runHookCopy(missing, { tool: "Write", filePath, env });
      assert.equal(r.status, 2, filePath);
      assert.match(r.stderr, /location unknown: module-unavailable/);
    }
    const refusedByLetters = runHookCopy(missing, {
      tool: "Write",
      filePath: `${fwd(top)}/elsewhere/a.md`,
      env,
    });
    assert.equal(refusedByLetters.status, 2);
    assert.ok(!/HYK-517-1/.test(refusedByLetters.stderr), "old words only");
    assert.equal(
      runHookCopy(missing, {
        role: "CODER",
        tool: "Write",
        filePath: `${fwd(ctrl)}/PM/a.md`,
        env,
      }).status,
      0,
      "not a PM session: not regulated",
    );
    // A broken module (throws at load) is the same as a missing one.
    writeFileSync(
      join(dirname(missing), "path-identity.mjs"),
      "throw new Error('boom at load');",
    );
    const broken = runHookCopy(missing, {
      tool: "Write",
      filePath: `${fwd(ctrl)}/PM/a.md`,
      env,
    });
    assert.equal(broken.status, 2);
    assert.match(broken.stderr, /location unknown: module-unavailable/);
  });
});

// ---- the verdict function with a stand-in resolver (no file system) ----------
// `standIn` answers resolveForEnforce from a table keyed by the text it is asked
// about; it records every text and the budget it was given.
function standInIdentity(answers) {
  const asked = [];
  return {
    asked,
    resolveForEnforce(text, options) {
      asked.push({ text, budgetMs: options.budgetMs });
      const answer =
        typeof answers === "function" ? answers(text, asked.length) : answers;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}
const REAL_ROOT = "/real/control-room";
const located = (...outside) => ({
  inside: [],
  anyLocal: true,
  unlocal: null,
  outside,
  timedOut: false,
  ms: 1,
});
const LETTERS_ALLOWED = `${CONTROL_ROOM_ROOT}/PM/a.md`;
const pmWith = (identity, identityOptions, filePath = LETTERS_ALLOWED, env) =>
  checkPmGuard({
    role: "PM",
    toolName: "Write",
    filePath,
    identity,
    identityOptions,
    env: env ?? {
      TEMP: "/nowhere-517",
      TMP: "/nowhere-517",
      TMPDIR: "/nowhere-517",
    },
  });

test("(L4) HYK-517-1 the rule on the resolver's answer: every candidate local AND inside a root -> allow; one candidate outside (mixed), or a location not known (timeout, remote, unresolvable, no outside field, an inside answer, a throwing / missing module) -> refuse", () => {
  const rootAnswer = located(REAL_ROOT);
  const ask = (target) =>
    standInIdentity((text) =>
      text === CONTROL_ROOM_ROOT ? rootAnswer : target,
    );
  const verdict = (target, opts) => pmWith(ask(target), opts);

  assert.equal(verdict(located(`${REAL_ROOT}/PM/a.md`)).ok, true, "inside");
  assert.equal(
    verdict(located(`${REAL_ROOT}/PM/a.md`, `${REAL_ROOT}/PM/b.md`)).ok,
    true,
    "two candidates, both inside",
  );
  const mixed = verdict(located(`${REAL_ROOT}/PM/a.md`, "/real/repo/a.md"));
  assert.equal(mixed.ok, false, "mixed: one candidate in a repo");
  assert.match(
    mixed.reason,
    /real location outside the allow roots \(\/real\/repo\/a\.md\)/,
  );
  assert.equal(
    verdict(located(`${REAL_ROOT}-sibling/PM/a.md`)).ok,
    false,
    "a sibling folder whose name merely starts like the root",
  );
  const causes = [
    [{ ...located(), timedOut: true }, "timeout"],
    [{ ...located(), unlocal: "remote:unc-remote" }, "remote:unc-remote"],
    [
      { ...located(), unlocal: "noncanonical:trailing-dot-space" },
      "noncanonical:trailing-dot-space",
    ],
    [{ ...located(), anyLocal: false }, "unresolvable"],
    [
      { inside: [], anyLocal: true, unlocal: null, timedOut: false, ms: 1 },
      "outside-unavailable",
    ],
    [
      {
        ...located(`${REAL_ROOT}/PM/a.md`),
        inside: [{ relative: "x", why: "inside" }],
      },
      "unexpected-inside",
    ],
    [null, "module-unavailable"],
    [new Error("boom"), "module-unavailable"],
  ];
  for (const [answer, cause] of causes) {
    const r = verdict(answer);
    assert.equal(r.ok, false, cause);
    assert.match(r.reason, new RegExp(`location unknown: ${cause}`), cause);
  }
  assert.equal(pmWith(null).ok, false, "no module");
  assert.match(
    pmWith(null).reason,
    /location unknown: control-room-root:module-unavailable|location unknown: module-unavailable/,
  );
  assert.equal(pmWith({}).ok, false, "a module without resolveForEnforce");
});

test("(L5) HYK-517-1 a write the letters refuse is never read by location (old refuse -> new allow = 0); identity undefined = the letters verdict alone", () => {
  const spy = standInIdentity(() => located(`${REAL_ROOT}/x`));
  const refused = pmWith(spy, undefined, OTHER_REPO_FILE);
  assert.equal(refused.ok, false);
  assert.equal(
    refused.reason,
    `pm-guard: PM may not write '${OTHER_REPO_FILE}' — allow-list = control room (${CONTROL_ROOM_ROOT}) + scratchpad only`,
    "old words, no added reason",
  );
  assert.equal(spy.asked.length, 0, "the resolver was not asked");
  // Not a write tool / not PM / Linear: decided before the location is read.
  const notWrite = checkPmGuard({
    role: "PM",
    toolName: "Read",
    filePath: LETTERS_ALLOWED,
    identity: spy,
  });
  assert.equal(notWrite.ok, true);
  assert.equal(spy.asked.length, 0);
  // Letters only (no identity given): the old verdict, byte for byte.
  const lettersOnly = checkPmGuard({
    role: "PM",
    toolName: "Write",
    filePath: LETTERS_ALLOWED,
  });
  assert.deepEqual(lettersOnly, {
    ok: true,
    reason: `pm-guard: PM write allowed for '${LETTERS_ALLOWED}'`,
  });
});

test("(L6) HYK-517-1 the control room's real root unreadable closes ONLY the control-room allow: the temp-folder allow (a separate root) stays", () => {
  withSyntheticTemp(({ claude, env }) => {
    const target = `${fwd(claude)}/sess/a.md`;
    const realTarget = realpathSync.native(join(claude, "sess"));
    const answers = (text) =>
      text === CONTROL_ROOM_ROOT
        ? { ...located(), timedOut: true }
        : text === target
          ? located(`${fwd(realTarget)}/a.md`)
          : located(`${REAL_ROOT}/PM/a.md`);
    const temp = pmWith(standInIdentity(answers), undefined, target, env);
    assert.equal(temp.ok, true, "temp claude write: allowed");
    const control = pmWith(
      standInIdentity(answers),
      undefined,
      LETTERS_ALLOWED,
      env,
    );
    assert.equal(control.ok, false, "control room write: closed");
    assert.match(control.reason, /location unknown: control-room-root:timeout/);
  });
});

test("(L7) HYK-517-1 the time budget is shared by the root read, the target read and the dot-dot read, and runs on an injected clock (never the real one)", () => {
  // The real resolver, an injected clock that moves 10 per reading, a 5 budget:
  // the first checkpoint is already over budget -> timeout -> refused.
  let now = 0;
  const clock = () => {
    now += 10;
    return now;
  };
  const slow = pmWith(realIdentity, { clock, budgetMs: 5 });
  assert.equal(slow.ok, false);
  assert.match(slow.reason, /location unknown: timeout/);
  // The budget the resolver is handed shrinks by what the earlier reads used.
  const answers = (text) =>
    text === CONTROL_ROOM_ROOT
      ? { ...located(REAL_ROOT), ms: 60 }
      : { ...located(`${REAL_ROOT}/PM/a.md`), ms: 30 };
  const spy = standInIdentity(answers);
  assert.equal(pmWith(spy, { budgetMs: 200 }).ok, true);
  assert.deepEqual(
    spy.asked.map((a) => a.budgetMs),
    [200, 140],
    "root read gets the whole budget, the target read what is left",
  );
  // A target read that used the whole rest of the budget is refused as a timeout.
  const used = standInIdentity((text) =>
    text === CONTROL_ROOM_ROOT
      ? { ...located(REAL_ROOT), ms: 60 }
      : { ...located(), timedOut: true, ms: 140 },
  );
  assert.match(
    pmWith(used, { budgetMs: 200 }).reason,
    /location unknown: timeout/,
  );
});

test("(L8) HYK-517-1 dot-dot second reading (windows spelling folded by Node's own win32 fold): the folded text is read too and BOTH readings must be inside; elsewhere nothing extra is read", () => {
  const spelled = `${CONTROL_ROOM_ROOT}/PM/../STATUS.md`;
  const insideBoth = standInIdentity((text) =>
    text === CONTROL_ROOM_ROOT
      ? located(REAL_ROOT)
      : located(`${REAL_ROOT}/x.md`),
  );
  assert.equal(pmWith(insideBoth, { platform: "win32" }, spelled).ok, true);
  assert.equal(insideBoth.asked.length, 3, "root, spelled text, folded text");
  assert.ok(
    !/\.\./.test(insideBoth.asked[2].text),
    "the third reading is the folded text",
  );
  const foldLeaves = standInIdentity((text, n) =>
    text === CONTROL_ROOM_ROOT
      ? located(REAL_ROOT)
      : n === 2
        ? located(`${REAL_ROOT}/x.md`)
        : located("/real/repo/x.md"),
  );
  const refused = pmWith(foldLeaves, { platform: "win32" }, spelled);
  assert.equal(refused.ok, false, "the folded reading leaves the control room");
  assert.match(refused.reason, /real location outside the allow roots/);
  const foldUnknown = standInIdentity((text, n) =>
    text === CONTROL_ROOM_ROOT || n === 2
      ? located(text === CONTROL_ROOM_ROOT ? REAL_ROOT : `${REAL_ROOT}/x.md`)
      : { ...located(), unlocal: "unresolvable:EACCES" },
  );
  assert.match(
    pmWith(foldUnknown, { platform: "win32" }, spelled).reason,
    /location unknown: dot-dot:unresolvable:EACCES/,
  );
  const elsewhere = standInIdentity((text) =>
    text === CONTROL_ROOM_ROOT
      ? located(REAL_ROOT)
      : located(`${REAL_ROOT}/x.md`),
  );
  assert.equal(pmWith(elsewhere, { platform: "linux" }, spelled).ok, true);
  assert.equal(elsewhere.asked.length, 2, "not windows: no folded reading");
});

test("(L9) HYK-517-1 a hard-linked file (more than one name) is refused as not known to be only here; a new file, a directory and a single-name file are not", () => {
  const answers = (text) =>
    text === CONTROL_ROOM_ROOT
      ? located(REAL_ROOT)
      : located(`${REAL_ROOT}/PM/a.md`);
  const stat = (over) => () => ({
    isFile: () => true,
    nlink: 1n,
    ...over,
  });
  const run = (statFn) => pmWith(standInIdentity(answers), { statFn });
  assert.equal(run(stat({})).ok, true, "one name");
  const linked = run(stat({ nlink: 2n }));
  assert.equal(linked.ok, false);
  assert.match(linked.reason, /location unknown: hard-link:2/);
  assert.equal(
    run(stat({ nlink: 3n, isFile: () => false })).ok,
    true,
    "a directory",
  );
  assert.equal(
    run(() => {
      const e = new Error("no such file");
      e.code = "ENOENT";
      throw e;
    }).ok,
    true,
    "a first write: the file does not exist yet",
  );
});

test("(L11) HYK-517-1 the control room's REAL root is what counts, not the spelled constant: a hook copy whose constant is a link to the control room allows the real folder's files and still refuses a junction inside it that leads out", () => {
  withPmMachine(({ top, ctrl, env, link }) => {
    const alias = join(top, "ctrl-alias");
    link(ctrl, alias);
    const script = makeHookCopy(top, alias, { name: "hook-copy-alias" });
    const a = fwd(alias);
    const through = runHookCopy(script, {
      tool: "Write",
      filePath: `${a}/PM/via-alias.md`,
      env,
    });
    assert.equal(
      through.status,
      0,
      `spelled through the alias: ${through.stderr}`,
    );
    const real = runHookCopy(script, {
      tool: "Write",
      filePath: `${fwd(ctrl)}/PM/via-real.md`,
      env,
    });
    assert.equal(
      real.status,
      2,
      "the real folder's own spelling is not the constant's spelling: letters refuse",
    );
    const out = runHookCopy(script, {
      tool: "Write",
      filePath: `${a}/jx/src/new.md`,
      env,
    });
    assert.equal(
      out.status,
      2,
      `a junction inside it that leads out: ${out.stderr}`,
    );
    assert.match(out.stderr, /real location outside the allow roots/);
  });
});

test("(L12) HYK-517-1 a linux host, emulated (injected platform + a fake file system where only the working folder chain exists, no file of this machine is touched): the constant's own spelling is read as the same folder and stays allowed; a backslash spelling is a different, single name there and is refused", () => {
  const cwd = "/home/runner/work/h/h";
  const chain = new Set([
    "/",
    "/home",
    "/home/runner",
    "/home/runner/work",
    "/home/runner/work/h",
    cwd,
  ]);
  const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  const identityOptions = {
    platform: "linux",
    clock: () => 0,
    base: cwd,
    home: "/home/runner",
    hostNames: new Set(["localhost"]),
    statFn: (p) => {
      if (chain.has(p)) {
        return { ino: 1n, dev: 1n, nlink: 1n, isFile: () => false };
      }
      throw enoent();
    },
    realpathFn: (p) => {
      if (chain.has(p)) return p;
      throw enoent();
    },
  };
  const env = {
    TMPDIR: "/nowhere-517",
    TMP: "/nowhere-517",
    TEMP: "/nowhere-517",
  };
  const verdict = (filePath) =>
    checkPmGuard({
      role: "PM",
      toolName: "Write",
      filePath,
      env,
      identity: realIdentity,
      identityOptions,
    });
  assert.equal(verdict(`${CONTROL_ROOM_ROOT}/STATUS.md`).ok, true);
  assert.equal(verdict(`${CONTROL_ROOM_ROOT}/PM/relay/pm-task.md`).ok, true);
  const backslashed = `${CONTROL_ROOM_ROOT.replace(/\//g, "\\")}\\PM\\relay\\pm-task.md`;
  const refused = verdict(backslashed);
  assert.equal(
    refused.ok,
    false,
    "a backslash is a name character on this host",
  );
  assert.match(refused.reason, /real location outside the allow roots/);
});

test("(L10) HYK-517-1 platform branches with hand-written expected values: a backslash-spelled control-room path is allowed where the backslash is a separator (windows) and refused where it is a name character (elsewhere: the raw spelling then lies under the working folder = a mixed candidate set); a trailing-space name is refused on windows (not a canonical name) and allowed elsewhere (an ordinary name)", () => {
  withPmMachine(({ ctrl, env, script }) => {
    const backslashed = `${ctrl.replace(/[\\/]/g, "\\")}\\PM\\x.md`;
    const r = runHookCopy(script, {
      tool: "Write",
      filePath: backslashed,
      env,
    });
    assert.equal(r.status, WIN ? 0 : 2, `backslash spelling: ${r.stderr}`);
    const spaced = runHookCopy(script, {
      tool: "Write",
      filePath: `${fwd(ctrl)}/PM/x.md `,
      env,
    });
    assert.equal(
      spaced.status,
      WIN ? 2 : 0,
      `trailing space: ${spaced.stderr}`,
    );
  });
});

// ---- HYK-517-pm-guard-empty-1: an answer with no real path is not an answer ----
// The resolver can say "local" and still list no real path (`anyLocal: true`,
// `outside: []`). Both checking loops then never run: before this piece that was
// an allow. Every cell below injects a clock that never moves (no real clock) and
// a stand-in resolver (no file of this machine is read, except the synthetic
// temp folder that the temp-folder letters need).
const EMPTY_CLOCK = { clock: () => 0 };
const noRealPathRefusal = (filePath) =>
  `pm-guard: PM may not write '${filePath}' — allow-list = control room (${CONTROL_ROOM_ROOT}) + scratchpad only — location unknown: no-real-path (HYK-517-1)`;
const pmTool = (toolName, filePath, identity, identityOptions, env) =>
  checkPmGuard({
    role: "PM",
    toolName,
    filePath,
    identity,
    identityOptions: { ...EMPTY_CLOCK, ...identityOptions },
    env: env ?? {
      TEMP: "/nowhere-517",
      TMP: "/nowhere-517",
      TMPDIR: "/nowhere-517",
    },
  });

test("(L13) HYK-517-pm-guard-empty-1 a resolver answer that is local but lists NO real path (anyLocal, outside []) = location unknown (no-real-path), refused: control-room letters and temp claude letters, Write and Edit, the exact words", () => {
  withSyntheticTemp(({ claude, env }) => {
    const tempFile = `${fwd(claude)}/sess/a.md`;
    for (const tool of ["Write", "Edit"]) {
      for (const [label, filePath] of [
        ["control room letters", LETTERS_ALLOWED],
        ["temp claude letters", tempFile],
      ]) {
        const empty = standInIdentity((text) =>
          text === CONTROL_ROOM_ROOT ? located(REAL_ROOT) : located(),
        );
        const r = pmTool(tool, filePath, empty, undefined, env);
        assert.equal(r.ok, false, `${tool} ${label}`);
        assert.equal(r.reason, noRealPathRefusal(filePath), `${tool} ${label}`);
        assert.equal(empty.asked.length, 2, "the root, then the target");
      }
    }
  });
});

test("(L14) HYK-517-pm-guard-empty-1 the empty answer on ONE reading is enough to refuse: only the second reading (the folded text of a dot-dot spelling) is empty, or only the first one is", () => {
  const spelled = `${CONTROL_ROOM_ROOT}/PM/../STATUS.md`;
  const win = { platform: "win32" };
  for (const emptyAt of [2, 3]) {
    const identity = standInIdentity((text, n) =>
      text === CONTROL_ROOM_ROOT
        ? located(REAL_ROOT)
        : n === emptyAt
          ? located()
          : located(`${REAL_ROOT}/STATUS.md`),
    );
    const r = pmTool("Write", spelled, identity, win);
    assert.equal(r.ok, false, `empty at reading ${emptyAt}`);
    assert.equal(r.reason, noRealPathRefusal(spelled), `reading ${emptyAt}`);
  }
});

test("(L15) HYK-517-pm-guard-empty-1 control cells: a reading with a real path inside a root stays allowed (one reading, and both readings of a dot-dot spelling); the other refusals keep their own words", () => {
  const spelled = `${CONTROL_ROOM_ROOT}/PM/../STATUS.md`;
  const inside = (text) =>
    text === CONTROL_ROOM_ROOT
      ? located(REAL_ROOT)
      : located(`${REAL_ROOT}/PM/a.md`);
  const one = pmTool("Write", LETTERS_ALLOWED, standInIdentity(inside));
  assert.deepEqual(one, {
    ok: true,
    reason: `pm-guard: PM write allowed for '${LETTERS_ALLOWED}'`,
  });
  const two = pmTool("Edit", spelled, standInIdentity(inside), {
    platform: "win32",
  });
  assert.equal(two.ok, true, "both readings have a real path inside");
  // The control room's own root answered empty: that closes only the control-room
  // allow, with the cause it always had (not the new one).
  const rootEmpty = pmTool(
    "Write",
    LETTERS_ALLOWED,
    standInIdentity((text) =>
      text === CONTROL_ROOM_ROOT ? located() : located(`${REAL_ROOT}/PM/a.md`),
    ),
  );
  assert.equal(rootEmpty.ok, false);
  assert.match(
    rootEmpty.reason,
    /location unknown: control-room-root:ambiguous/,
  );
  // A real path outside the roots and a non-answer keep their own words.
  const outside = pmTool(
    "Write",
    LETTERS_ALLOWED,
    standInIdentity((text) =>
      text === CONTROL_ROOM_ROOT
        ? located(REAL_ROOT)
        : located("/real/repo/a.md"),
    ),
  );
  assert.match(
    outside.reason,
    /real location outside the allow roots \(\/real\/repo\/a\.md\)/,
  );
  const unresolvable = pmTool(
    "Write",
    LETTERS_ALLOWED,
    standInIdentity((text) =>
      text === CONTROL_ROOM_ROOT
        ? located(REAL_ROOT)
        : { ...located(), anyLocal: false },
    ),
  );
  assert.match(
    unresolvable.reason,
    /location unknown: unresolvable \(HYK-517-1\)$/,
  );
});

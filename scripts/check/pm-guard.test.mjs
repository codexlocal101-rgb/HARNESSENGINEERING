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

// HYK-513-seat-hook-shadow-1 (coder-task.md §2ⓒ) -- the SHADOW RECORDER for
// worker-seat write hooks. It is the hook command the seat settings file
// (scripts/supervisor/worker-seat-settings.mjs --mode shadow) points at: for
// every Edit/Write/MultiEdit/NotebookEdit tool call it asks the SAME judgement
// functions the enforcing hooks use (role-guard.mjs checkRoleWrite and
// done-line-write-guard.mjs checkDoneLineWrite -- imported, never copied) what
// they WOULD decide, appends ONE jsonl line saying so, and ALWAYS lets the tool
// call through. The point is evidence: how many legitimate worker writes would
// an enforcing hook have refused (HYK-513 ruling 0520 section 2).
//
// Contract (every line is covered by worker-hook-shadow.test.mjs):
//   * Hook input = Claude PreToolUse stdin JSON; role = env HARNESS_ROLE;
//     repo root = `git rev-parse --show-toplevel` in the hook's cwd, else cwd
//     (the same derivation the guards' own CLI entry points use).
//   * The recorder is OFF unless env HARNESS_HOOK_SHADOW_LOG names a jsonl
//     file. Unset or empty -> no judgement, no write, no output, exit 0.
//   * The log path must be ABSOLUTE (HYK-513-seat-hook-prep-1). A relative or
//     drive-relative (`C:x`) or `~`-leading value would resolve against the
//     hook's cwd = the worker's worktree and create a file there, so it is
//     refused: no judgement, no write, ONE stderr line, exit 0.
//   * Exit code is ALWAYS 0 and stdout is ALWAYS empty for every error that
//     happens INSIDE this process -- broken stdin, a guard module that fails
//     to import, an unwritable log, a log at its size cap, a non-absolute log
//     path: none of them can reach the tool call. (Both entry-point throw
//     paths are also caught by process-level handlers.) What happens OUTSIDE
//     this process (no `node` on PATH, this file deleted or broken before it
//     starts) is not covered here -- that is exit 1 from the shell/node, which
//     Claude reads as a non-blocking hook error.
//   * One record is a single line well under the platform's atomic-append
//     size. Only tool name, path, role and the two verdicts are stored -- never
//     the written content.
//   * Size cap: once the log file is at SHADOW_MAX_LOG_BYTES the record is
//     skipped and ONE line goes to stderr (stderr only, never stdout).
//
// Honest limits: this observes Edit/Write-family tool calls only (not shell
// writes), only inside the hook's git root (role-guard does not regulate
// paths outside it), and the log file itself is writable by whoever can write
// the launcher. A skipped record (cap, unwritable log) is visible only on
// stderr, not in the log.

import { appendFileSync, readFileSync, statSync, writeSync } from "node:fs";
import { execFileSync } from "node:child_process";

export const SHADOW_LOG_ENV = "HARNESS_HOOK_SHADOW_LOG";
export const SHADOW_MAX_LOG_BYTES = 5 * 1024 * 1024;
export const SHADOW_WRITE_TOOLS = Object.freeze([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
]);
export const SHADOW_RECORD_VERSION = 1;

const MAX_PATH_CHARS = 512;
const MAX_REASON_CHARS = 200;

// Reason TEXT -> short stable code. This only labels what a guard already
// decided (the allow/deny itself always comes from the guard's own `ok`); an
// unlisted wording becomes OTHER, never a guess. Order matters (first match).
const REASON_CODES = Object.freeze([
  [/no file path provided/, "NO_PATH"],
  [/packet/, "PACKET_GATE"],
  [/concurrency cap/, "CAP_FILE"],
  [/HARNESS_ROLE unset or unrecognized/, "ROLE_UNSET"],
  [/outside the repo root/, "OUTSIDE_REPO"],
  [/PM may not write inside the repo/, "PM_IN_REPO"],
  [/ORCH may only write/, "ORCH_LANE"],
  [/hand-writing/, "DONE_LINE_HAND_WRITTEN"],
  [/may not write/, "ROLE_OWNED_FILE"],
  [/may only write/, "ROLE_LANE"],
  [/not a regulated result file/, "NOT_RESULT_FILE"],
  [/no '>>> DONE:' line/, "NO_DONE_LINE"],
  [/may (?:write|drop)|write allowed/, "ROLE_ALLOWED"],
]);

export function reasonCode(reason) {
  const text = typeof reason === "string" ? reason : "";
  for (const [re, code] of REASON_CODES) {
    if (re.test(text)) return code;
  }
  return "OTHER";
}

function clip(value, max) {
  const s = typeof value === "string" ? value : String(value ?? "");
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

function summarize(result) {
  const reason = typeof result?.reason === "string" ? result.reason : "";
  return {
    ok: result?.ok === true,
    code: reasonCode(reason),
    reason: clip(reason, MAX_REASON_CHARS),
  };
}

// Pure: tool call + the two guard functions -> one record object. `guards` is
// injected so a test can prove the recorder reads the guards' answer rather
// than deciding by itself; the CLI passes the real imported functions.
export function buildShadowRecord({
  role,
  tool,
  toolInput,
  repoRoot,
  guards,
  now = new Date(),
}) {
  const input = toolInput && typeof toolInput === "object" ? toolInput : {};
  const roleFilePath = input.file_path || input.notebook_path;
  const roleResult = guards.checkRoleWrite({
    role,
    filePath: roleFilePath,
    repoRoot,
    toolInput: input,
  });
  const doneResult = guards.checkDoneLineWrite({
    filePath: input.file_path,
    toolInput: input,
    repoRoot,
  });
  const denyBy = [];
  if (roleResult?.ok !== true) denyBy.push("role-guard");
  if (doneResult?.ok !== true) denyBy.push("done-line-write-guard");
  return {
    ...recordHead(now, "judged", role),
    tool,
    path: clip(roleFilePath, MAX_PATH_CHARS),
    verdict: denyBy.length === 0 ? "allow" : "deny",
    v1_exit: denyBy.length === 0 ? 0 : 2,
    deny_by: denyBy,
    role_guard: { ...summarize(roleResult), warn: roleResult?.warn === true },
    done_line: summarize(doneResult),
  };
}

function recordHead(now, outcome, role) {
  return {
    v: SHADOW_RECORD_VERSION,
    ts: now.toISOString(),
    mode: "shadow",
    outcome,
    role: typeof role === "string" && role ? role : null,
  };
}

export function buildErrorRecord({ role, tool, errorCode, now = new Date() }) {
  return {
    ...recordHead(now, "error", role),
    tool: typeof tool === "string" ? tool : null,
    error_code: errorCode,
  };
}

function stderrLine(text) {
  try {
    writeSync(2, `worker-hook-shadow: ${text}\n`);
  } catch {
    // stderr unavailable: nothing else to do, still exit 0.
  }
}

// Platform-literal absolute-path test (no `node:path` import). Windows: a
// drive letter followed by a separator (`C:\x`, `C:/x`) or a UNC / device
// prefix (`\\host\share`, `//host/share`). POSIX: a leading `/`. Everything
// else is refused: `rel.jsonl`, `./a`, `C:x` (drive-relative -- resolves
// against that drive's cwd), `~/a` (nothing expands it), `\x` (drive-less
// root on Windows).
const WINDOWS_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;
export function isAbsoluteLogPath(value, platform = process.platform) {
  if (typeof value !== "string") return false;
  return platform === "win32"
    ? WINDOWS_ABSOLUTE.test(value)
    : value.startsWith("/");
}

// -> true when a line was appended. Never throws.
function appendRecord(logPath, record) {
  let size = 0;
  try {
    size = statSync(logPath).size;
  } catch (err) {
    if (err?.code !== "ENOENT") {
      stderrLine(`log not readable (${err?.code ?? "ERR"}) -- record skipped`);
      return false;
    }
  }
  if (size >= SHADOW_MAX_LOG_BYTES) {
    stderrLine(
      `log at size cap (${size} >= ${SHADOW_MAX_LOG_BYTES} bytes) -- record skipped`,
    );
    return false;
  }
  try {
    appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");
    return true;
  } catch (err) {
    stderrLine(`log not writable (${err?.code ?? "ERR"}) -- record skipped`);
    return false;
  }
}

function readRepoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
  } catch {
    return process.cwd();
  }
}

async function loadGuards() {
  const role = await import(new URL("./role-guard.mjs", import.meta.url).href);
  const done = await import(
    new URL("./done-line-write-guard.mjs", import.meta.url).href
  );
  return {
    checkRoleWrite: role.checkRoleWrite,
    checkDoneLineWrite: done.checkDoneLineWrite,
  };
}

function readStdin() {
  // `readFileSync(0)` is the same stdin read the guards' CLIs use.
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

async function main() {
  const raw = readStdin();
  const logPath = process.env[SHADOW_LOG_ENV];
  if (!logPath) return;
  // Before any judgement or write: a non-absolute path would land inside the
  // hook's cwd (the worker's worktree). Skip, say so once, exit 0.
  if (!isAbsoluteLogPath(logPath)) {
    stderrLine(
      `log path is not absolute (${JSON.stringify(clip(logPath, 120))}) -- record skipped`,
    );
    return;
  }

  const role = process.env.HARNESS_ROLE;
  let hookInput;
  try {
    hookInput = JSON.parse(raw);
  } catch {
    appendRecord(
      logPath,
      buildErrorRecord({ role, tool: null, errorCode: "STDIN_UNPARSEABLE" }),
    );
    return;
  }
  const tool = hookInput?.tool_name;
  if (!SHADOW_WRITE_TOOLS.includes(tool)) return;
  const toolInput = hookInput.tool_input || {};
  if (!(toolInput.file_path || toolInput.notebook_path)) return;

  let guards;
  try {
    guards = await loadGuards();
  } catch {
    appendRecord(
      logPath,
      buildErrorRecord({ role, tool, errorCode: "GUARD_IMPORT_FAILED" }),
    );
    return;
  }
  let record;
  try {
    record = buildShadowRecord({
      role,
      tool,
      toolInput,
      repoRoot: readRepoRoot(),
      guards,
    });
  } catch {
    record = buildErrorRecord({ role, tool, errorCode: "JUDGE_THREW" });
  }
  appendRecord(logPath, record);
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/worker-hook-shadow.mjs");
if (invokedDirectly) {
  process.on("uncaughtException", () => process.exit(0));
  process.on("unhandledRejection", () => process.exit(0));
  try {
    await main();
  } catch {
    // swallowed on purpose: the recorder must never fail a tool call.
  }
  process.exit(0);
}

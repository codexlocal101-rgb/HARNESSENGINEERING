// HYK-513-seat-hook-shadow-1 (coder-task.md §2ⓑ) -- writes the per-seat
// settings file a launcher hands to a worker seat's CLI (`--settings <file>`)
// so the seat carries write hooks. Same shape as worker-launch-rules.mjs: the
// launcher calls ONE repo CLI and the repo decides the content.
//
//   node scripts/supervisor/worker-seat-settings.mjs \
//     --role <CODER|REVIEW|VERIFY|PM> --engine <engine> \
//     --judge-root <absolute path of the judge clone> \
//     --mode <shadow|enforce> --out <settings file to write>
//
//   shadow  -> one hook: the recorder (scripts/check/worker-hook-shadow.mjs).
//              Records what the guards would decide, never blocks.
//   enforce -> two hooks: role-guard.mjs and done-line-write-guard.mjs, each
//              followed by `|| exit 2`, so a guard that crashes or whose file
//              vanished is read as a BLOCK (Claude treats exit 1 as a
//              non-blocking error = fail-open; only exit 2 blocks).
//
// Optional: `--pm-write-guard on|off` (HYK-517-pm-seat-hook-1, owner ruling
// 2026-12-17 1120 section 3 = A; absent = off). With role PM and `on`, the PM
// write guard (scripts/check/pm-guard.mjs, control-room allow-list) is appended
// AFTER the mode's own hooks as a refusing hook (`|| exit 2`), also in shadow
// mode. `on` with any other role is a usage error (never silently ignored).
// Absent or `off` leaves every role x mode output byte-identical. The usage
// line below is deliberately unchanged for the same reason.
//
// Exit codes (the launcher reads 1 as "do not start the seat"):
//   0  wrote the file, or the engine has no settings hooks (nothing written)
//   1  anything wrong: bad/missing argument, judge root without the hook
//      scripts, unwritable output.
//
// The hook command points at the JUDGE ROOT's copy of each script (an
// absolute path passed in by the caller), never at the worker's own
// worktree: a worktree copy can be edited by the worker it is meant to
// constrain, and an old worktree may not have the file at all. The path is
// always an argument -- this file contains no machine path.
//
// Seat settings file lifetime (HYK-513-seat-hook-prep-1 review P2-4, then
// prep-2 review P1-1). The launcher names each seat's file `<Role>-<PID>.json`
// in one folder. MAIN rule = the launcher deletes ITS OWN seat's file when the
// seat closes (patch doc section 3, try/finally around the claude call). This
// generator only carries the SECONDARY rule, for files a seat that died
// abnormally (window closed, process killed -- no finally) left behind: when
// THIS call writes a file whose own name has that exact form, it also deletes
// sibling files in the same folder that (a) match `^(CODER|REVIEW|VERIFY|PM)-
// <digits>.json$` exactly, (b) are regular files (a link or folder is left
// alone), (c) have a modification time older than 14 days AND (d) whose name
// PID is not a live process. Age alone is not enough: the file is written once
// at seat start, so its mtime is the seat's START time and a seat that has run
// for more than 14 days is alive with an "old" file. If the liveness check
// cannot tell (it throws, or the PID is not a usable number) the file is KEPT.
// A reused PID reads as alive, so a stale file may survive longer: the wrong
// guess is always on the keep side. The file just written, every other name
// form, subfolders and every other folder are never touched. A cleanup problem
// is never an error: it cannot change the exit code or stop a seat from
// starting. One extra stdout line is printed only when something was deleted.
//
// Honest limits: the file content does not depend on the role (the role
// reaches the hooks through env HARNESS_ROLE at run time, set by the
// launcher); the role is validated so a typo cannot silently produce a file.
// ORCH is rejected -- its seat carries its guards in its own local settings.

import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { getEngineAttr, getKnownEngines } from "../check/engine-profile.mjs";

export const SEAT_ROLES = Object.freeze(["CODER", "REVIEW", "VERIFY", "PM"]);
export const SEAT_MODES = Object.freeze(["shadow", "enforce"]);
export const SEAT_MATCHER = "Edit|Write|MultiEdit|NotebookEdit";
export const SEAT_SETTINGS_NAME_RE =
  /^(?:CODER|REVIEW|VERIFY|PM)-[0-9]+\.json$/;
export const SEAT_SETTINGS_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const SHADOW_SCRIPT = "scripts/check/worker-hook-shadow.mjs";
const ENFORCE_SCRIPTS = Object.freeze([
  "scripts/check/role-guard.mjs",
  "scripts/check/done-line-write-guard.mjs",
]);
// HYK-517-pm-seat-hook-1: the PM seat's write guard (control-room allow-list).
// Only ever appended by the optional `--pm-write-guard on` switch, only for
// role PM, always as a refusing hook (see hookScriptsFor / buildSeatSettings).
const PM_GUARD_SCRIPT = "scripts/check/pm-guard.mjs";
export const PM_WRITE_GUARD_VALUES = Object.freeze(["on", "off"]);

class UsageError extends Error {}

// Forward-slash, absolute, free of characters that break a double-quoted shell
// word (both sh and cmd). Existence is checked separately.
export function normalizeJudgeRoot(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new UsageError("--judge-root is empty");
  }
  let root = value.trim();
  if (/[\0\r\n"`$%]/.test(root)) {
    throw new UsageError(
      "--judge-root contains a character that cannot sit inside a double-quoted hook command",
    );
  }
  if (root.includes("\\")) {
    if (!/^[a-zA-Z]:[\\/]/.test(root)) {
      throw new UsageError(
        "--judge-root contains a backslash outside a drive path",
      );
    }
    root = root.replace(/\\/g, "/");
  }
  root = root.replace(/\/+$/, "");
  if (!(/^[a-zA-Z]:\//.test(root) || root.startsWith("/"))) {
    throw new UsageError("--judge-root must be an absolute path");
  }
  return root;
}

// `pmWriteGuard` (default false = every mode's list exactly as before) appends
// the PM guard AFTER the mode's own hooks. The caller (generateSeatSettings)
// is the one place that allows it for role PM only.
export function hookScriptsFor(mode, pmWriteGuard = false) {
  const scripts = mode === "shadow" ? [SHADOW_SCRIPT] : [...ENFORCE_SCRIPTS];
  if (pmWriteGuard) scripts.push(PM_GUARD_SCRIPT);
  return scripts;
}

// Pure: validated inputs -> the settings object.
// The PM guard is a REFUSING hook in both modes: it is a deliberate block, not
// a recording, so even in shadow mode (where the recorder never blocks) it
// carries `|| exit 2` -- otherwise "on" would be a switch that does nothing.
export function buildSeatSettings({ judgeRoot, mode, pmWriteGuard = false }) {
  return {
    disableAllHooks: false,
    hooks: {
      PreToolUse: [
        {
          matcher: SEAT_MATCHER,
          hooks: hookScriptsFor(mode, pmWriteGuard).map((script) => ({
            type: "command",
            command: `node "${judgeRoot}/${script}"${
              mode === "enforce" || script === PM_GUARD_SCRIPT
                ? " || exit 2"
                : ""
            }`,
          })),
        },
      ],
    },
  };
}

function takeValue(argv, i, name) {
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) {
    throw new UsageError(`${name} needs a value`);
  }
  return v;
}

export function parseArgs(argv) {
  const out = {};
  const names = {
    "--role": "role",
    "--engine": "engine",
    "--judge-root": "judgeRoot",
    "--mode": "mode",
    "--out": "out",
  };
  // Optional: absent = not given (never "missing"). Its value is validated in
  // generateSeatSettings, together with the role it may be used for.
  const optionalNames = { "--pm-write-guard": "pmWriteGuard" };
  for (let i = 0; i < argv.length; i += 2) {
    const key = names[argv[i]] ?? optionalNames[argv[i]];
    if (!key) throw new UsageError(`unknown argument '${argv[i]}'`);
    if (key in out) throw new UsageError(`${argv[i]} given twice`);
    out[key] = takeValue(argv, i, argv[i]);
  }
  for (const [flag, key] of Object.entries(names)) {
    if (!(key in out)) throw new UsageError(`missing ${flag}`);
  }
  return out;
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function writeAtomically(target, text) {
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, target);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // nothing left to clean
    }
    throw new UsageError(`cannot write '${target}' (${err?.code ?? "ERR"})`);
  }
}

// Is a process with this PID running? true / false, or THROWS when it cannot
// tell (callers keep the file then). `kill` is injectable for tests only.
//   signal 0 delivers nothing; it only reports whether the PID can be signalled.
//   ESRCH = no such process -> false. EPERM = it exists but belongs to someone
//   else -> alive (true). Any other error, or a PID that is not a positive safe
//   integer (0 would address the whole process group), -> throw.
export function isPidAlive(pid, kill = (p, s) => process.kill(p, s)) {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error(`not a usable pid: ${pid}`);
  }
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    if (err?.code === "ESRCH") return false;
    if (err?.code === "EPERM") return true;
    throw err;
  }
}

// -> number of files deleted. Never throws (a cleanup problem is not an
// error). Only runs when the file just written has the launcher's own name
// form, so an arbitrary --out folder is never swept. `isAlive` is injectable
// for tests only.
export function pruneStaleSeatSettings(
  writtenPath,
  nowMs = Date.now(),
  isAlive = isPidAlive,
) {
  let removed = 0;
  try {
    const written = path.resolve(writtenPath);
    if (!SEAT_SETTINGS_NAME_RE.test(path.basename(written))) return 0;
    const dir = path.dirname(written);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !SEAT_SETTINGS_NAME_RE.test(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (full === written) continue;
      try {
        if (nowMs - statSync(full).mtimeMs <= SEAT_SETTINGS_MAX_AGE_MS)
          continue;
        // old enough -> only a DEAD seat's file may go. Throw = cannot tell = keep.
        const namePid = Number(/-([0-9]+)\.json$/.exec(entry.name)[1]);
        if (isAlive(namePid)) continue;
        rmSync(full, { force: true });
        removed += 1;
      } catch {
        // one file that cannot be inspected or deleted: leave it, go on
      }
    }
  } catch {
    // folder unreadable: nothing to clean, never an error
  }
  return removed;
}

// HYK-517: -> true only for `--pm-write-guard on` with role PM. Absent = off.
// A value other than on/off is a usage error, and "on" for any role but PM is
// a usage error too (never silently ignored -- a CODER/REVIEW/VERIFY seat must
// not quietly get, or quietly not get, the PM guard).
function resolvePmWriteGuard(args) {
  if (args.pmWriteGuard === undefined) return false;
  if (!PM_WRITE_GUARD_VALUES.includes(args.pmWriteGuard)) {
    throw new UsageError(
      `unknown --pm-write-guard value '${args.pmWriteGuard}' (known: ${PM_WRITE_GUARD_VALUES.join(", ")})`,
    );
  }
  const on = args.pmWriteGuard === "on";
  if (on && args.role !== "PM") {
    throw new UsageError(
      `--pm-write-guard on is only for role PM (got role '${args.role}')`,
    );
  }
  return on;
}

// -> { exitCode, stdout, stderr }. Argument and file problems come back as
// exitCode 1; only a non-usage fault (e.g. a broken engine registry) throws,
// and the CLI entry maps that to exit 1 too.
export function generateSeatSettings(argv) {
  try {
    const args = parseArgs(argv);
    if (!SEAT_ROLES.includes(args.role)) {
      throw new UsageError(
        `unknown role '${args.role}' (known: ${SEAT_ROLES.join(", ")})`,
      );
    }
    if (!SEAT_MODES.includes(args.mode)) {
      throw new UsageError(
        `unknown mode '${args.mode}' (known: ${SEAT_MODES.join(", ")})`,
      );
    }
    // Checked before the engine so the answer does not depend on it.
    const pmWriteGuard = resolvePmWriteGuard(args);
    const engines = getKnownEngines();
    if (!engines.includes(args.engine)) {
      throw new UsageError(
        `unknown engine '${args.engine}' (known: ${engines.join(", ")})`,
      );
    }
    // An engine without a settings home reads no settings file: nothing to
    // write, nothing to fail on (the launcher keeps going).
    if (getEngineAttr(args.engine, "homeDirName") === null) {
      return {
        exitCode: 0,
        stdout: `worker-seat-settings: engine '${args.engine}' reads no seat settings file -- no file written, seat hooks 0\n`,
        stderr: "",
      };
    }
    const judgeRoot = normalizeJudgeRoot(args.judgeRoot);
    for (const script of hookScriptsFor(args.mode, pmWriteGuard)) {
      if (!isFile(path.join(args.judgeRoot.trim(), script))) {
        throw new UsageError(
          `judge root has no '${script}' -- refusing to write a settings file that points at a missing hook`,
        );
      }
    }
    const settings = buildSeatSettings({
      judgeRoot,
      mode: args.mode,
      pmWriteGuard,
    });
    writeAtomically(args.out, `${JSON.stringify(settings, null, 2)}\n`);
    const pruned = pruneStaleSeatSettings(args.out);
    return {
      exitCode: 0,
      stdout:
        `worker-seat-settings: wrote ${args.out} (role=${args.role} mode=${args.mode} engine=${args.engine}${pmWriteGuard ? " pm-write-guard=on" : ""})\n` +
        (pruned > 0
          ? `worker-seat-settings: pruned ${pruned} stale seat settings file(s) (older than 14 days)\n`
          : ""),
      stderr: "",
    };
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return {
      exitCode: 1,
      stdout: "",
      stderr: `usage: node scripts/supervisor/worker-seat-settings.mjs --role <${SEAT_ROLES.join("|")}> --engine <engine> --judge-root <absolute path> --mode <${SEAT_MODES.join("|")}> --out <file>\nworker-seat-settings: ${err.message}\n`,
    };
  }
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/supervisor/worker-seat-settings.mjs");
if (invokedDirectly) {
  let result;
  try {
    result = generateSeatSettings(process.argv.slice(2));
  } catch (err) {
    result = {
      exitCode: 1,
      stdout: "",
      stderr: `worker-seat-settings: unexpected failure: ${err?.message ?? err}\n`,
    };
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}

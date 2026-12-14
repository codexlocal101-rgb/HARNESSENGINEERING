import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute } from "node:path";
import { normalizeAbsolute } from "./path-normalize.mjs";

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

// HYK-267: this is the 2nd-layer defense, not the 1st. The 1st layer is
// keeping the PM session's MCP config empty at launch (e.g. Claude's
// `--strict-mcp-config` + `{"mcpServers":{}}`) so no `mcp__*` tool exists to
// call in the first place -- that layer lives in the session's own launch
// line (control room's settings.local.json / seat launcher), outside this
// repo, and this script cannot see or verify it.
//
// This regex is a name-matching fallback for when that 1st layer is
// missing, misconfigured, or the connector changes shape. It is
// PRINCIPLED-INCOMPLETE: it can only list prefixes for connectors we know
// about today. HYK-273 found a live gap this way -- `mcp__linear-server__*`
// was listed but `mcp__claude_ai_Linear__*` (a different MCP connector
// exposing the same Linear write capability) was not, so it passed through
// unblocked. A 3rd connector with a 3rd tool-name prefix would reopen the
// exact same hole tomorrow. Do NOT read "this regex exists" as "Linear
// writes are blocked" -- read it as "the two prefixes we know about today
// are blocked; the 1st layer is what actually closes the class."
const LINEAR_WRITE_TOOL_RE =
  /^mcp__(linear-server|claude_ai_Linear)__(save_|create_|delete_)/;

// Fixed control-room root (PM's lane, outside every repo). Not configurable
// per-invocation: pm-guard is installed once, in the control room's own
// settings.local.json, and always regulates against this one root.
//
// HYK-309: this literal is THIS repo's own live solo-full control-room
// path -- correct for this repo's own instance, but install.mjs used to
// `copyRawFile` this module byte-for-byte into every target it installs,
// so every other install silently inherited this machine's own path
// instead of the target's. install.mjs now rewrites this exact
// `const CONTROL_ROOM_ROOT = "...";` line at install time (see
// substitutePmGuardControlRoom there) -- exported so pm-guard.test.mjs can
// derive its fixtures from whatever value is actually live, in this repo
// or an installed copy, instead of duplicating the literal a second time.
export const CONTROL_ROOM_ROOT = "D:/문서관리/하네스-관제실";

// HYK-512-pm-temp-1 (owner ruling 2026-12-13 2120 §1): the scratchpad allow
// used to be "the spelled path CONTAINS appdata/local/temp/claude/" -- so a
// folder with that spelling in ANY repo or drive passed (a live hole). It is
// now: the path, resolved to its REAL location, must START under
// `<this user's real temp root>/claude/`. The temp root is read from the
// environment (resolveTempRoot) and resolved to a real path; if it cannot be
// read or resolved, ONLY this allow closes (the control-room allow is a
// separate branch and is untouched).
//
// The old spelling below is kept for two reasons, neither of which is "the
// substring decides": (1) it is a NECESSARY, never sufficient, condition --
// so the new allow set is a subset of the old one by construction (this fix
// may only shrink what PM can write, "old refuse -> new allow = 0"); (2) its
// last segment is the single source of the `claude` folder name (this file's
// engine-name literal count is pinned by engine-name-literal-allowlist.json,
// which is outside this round's scope, so the name is derived, not respelled).
const SCRATCHPAD_MARKER = "appdata/local/temp/claude/";
const SCRATCHPAD_FOLDER = SCRATCHPAD_MARKER.split("/").filter(Boolean).pop();

// HYK-309 2R (REVIEW P2): exported with an optional `root` override (default
// preserves checkPmGuard's exact prior behavior, which always calls this
// with one argument) so pm-guard.test.mjs can exercise the WSL/git-bash/
// backslash-form recognition property against a synthetic root fully
// independent of whatever CONTROL_ROOM_ROOT this install happens to carry
// (a real control-room path for solo-full, a non-path sentinel for
// team-local) -- team-local's install has no control room to test writes
// into, but the format-equivalence property itself is generic and
// shouldn't silently lose coverage just because that particular profile
// has nothing configured to test it against.
export function isControlRoomPath(normalized, root = CONTROL_ROOM_ROOT) {
  const lower = normalized.toLowerCase();
  const rootLower = root.toLowerCase();
  return lower === rootLower || lower.startsWith(`${rootLower}/`);
}

// Comparison key: forward slashes, no trailing slash. Folded to lower case only
// where the filesystem itself is case-insensitive (Windows, macOS default) --
// on a case-sensitive filesystem `/X/y` and `/x/y` are different folders and
// must not be equated by a real-path comparison. (The marker pre-check below
// stays lower-case on every platform: it is the old, wider condition.)
const FOLD_CASE = process.platform === "win32" || process.platform === "darwin";
const fold = (s) => (FOLD_CASE ? s.toLowerCase() : s);
function pathKey(p) {
  return fold(p.replace(/\\/g, "/").replace(/\/+$/, ""));
}

// The one place the "starts under <temp root>/claude/" comparison lives, on
// two already-resolved keys. Exported so a test can pin it with synthetic
// strings on any platform (start-of-path, not "somewhere inside").
export function startsUnderScratchpad(realKey, rootKey) {
  return realKey.startsWith(`${rootKey}/${SCRATCHPAD_FOLDER}/`);
}

// The user's real temp root, or null when it cannot be read / resolved.
// Source = the environment variables the OS and Node themselves use for the
// per-user temp folder (Windows: TEMP then TMP; elsewhere: TMPDIR, TMP, TEMP
// -- the same order as os.tmpdir(), which is where the seat's scratchpad is
// created). os.tmpdir() itself is NOT used: when the variables are unset it
// silently falls back to a machine-wide folder (%SystemRoot%\temp, /tmp),
// which is not "this user's temp root" and must not become an allow root.
// The value must be an absolute path that really exists; it is resolved with
// realpath.native, which also expands 8.3 short names (ADMINI~1) and junction
// / symlink hops. Exported with injectable env/platform so tests can
// synthesize a temp root instead of depending on the machine's real one.
export function resolveTempRoot(
  env = process.env,
  platform = process.platform,
) {
  const names =
    platform === "win32" ? ["TEMP", "TMP"] : ["TMPDIR", "TMP", "TEMP"];
  let raw = "";
  for (const name of names) {
    const value = env ? env[name] : undefined;
    if (typeof value === "string" && value !== "") {
      raw = value;
      break;
    }
  }
  if (raw === "" || !isAbsolute(raw)) return null;
  try {
    return pathKey(realpathSync.native(raw));
  } catch {
    return null;
  }
}

// Resolves an absolute, already-normalized path to its real location even
// when the target (and some of its parents) do not exist yet -- a PM's first
// write to a new file is the normal case. The nearest EXISTING ancestor is
// resolved with realpath.native (8.3 names, junctions and symlinks included)
// and the not-yet-existing tail is appended unchanged. Returns null (= treat
// as "not provably inside") for anything that is not absolute on this host
// and for any filesystem error other than "does not exist". (UNC and device
// spellings never reach the filesystem as such: normalizeAbsolute has already
// collapsed their leading `//` into a rooted path on the current drive, which
// can only be looked up locally and never matches the temp root.)
function resolveRealPath(normalized) {
  if (!isAbsolute(normalized)) return null;
  let head = normalized;
  const tail = [];
  for (;;) {
    try {
      const real = pathKey(realpathSync.native(head));
      return tail.length > 0 ? `${real}/${fold(tail.join("/"))}` : real;
    } catch (error) {
      const code = error && error.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return null;
      const parent = dirname(head);
      if (parent === head || !isAbsolute(parent)) return null;
      tail.unshift(basename(head));
      head = parent;
    }
  }
}

function isScratchpadPath(normalized, env) {
  // Necessary condition (see the comment at SCRATCHPAD_MARKER): keeps the new
  // allow set inside the old one. Never sufficient on its own.
  if (!normalized.toLowerCase().includes(SCRATCHPAD_MARKER)) return false;
  const root = resolveTempRoot(env);
  if (root === null) return false;
  const real = resolveRealPath(normalized);
  if (real === null) return false;
  return startsUnderScratchpad(real, root);
}

// PM-only PreToolUse guard: outside a PM session this is a no-op (other
// roles are role-guard's concern). Inside a PM session, writes are
// allow-listed to the control room + scratchpad, and Linear's write MCP
// tools are blocked outright — PM proposes, it does not commit.
//
// `env` (default: the real process environment) is where the user's temp root
// is read from; tests inject a synthetic one. The hook entry point below never
// passes it.
export function checkPmGuard({ role, toolName, filePath, env = process.env }) {
  if (role !== "PM") {
    return { ok: true, reason: "pm-guard: not a PM session; not regulated" };
  }

  if (typeof toolName === "string" && LINEAR_WRITE_TOOL_RE.test(toolName)) {
    return {
      ok: false,
      reason: `pm-guard: PM may not call Linear write tool '${toolName}' (packet + human sign-off only)`,
    };
  }

  if (!WRITE_TOOLS.has(toolName)) {
    return {
      ok: true,
      reason: `pm-guard: '${toolName}' is not a regulated write tool`,
    };
  }

  if (typeof filePath !== "string" || filePath.length === 0) {
    return { ok: true, reason: "pm-guard: no file path provided" };
  }

  const normalized = normalizeAbsolute(filePath);
  if (isControlRoomPath(normalized) || isScratchpadPath(normalized, env)) {
    return { ok: true, reason: `pm-guard: PM write allowed for '${filePath}'` };
  }

  return {
    ok: false,
    reason: `pm-guard: PM may not write '${filePath}' — allow-list = control room (${CONTROL_ROOM_ROOT}) + scratchpad only`,
  };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("scripts/check/pm-guard.mjs");
if (invokedDirectly) {
  let raw = "";
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    // leave raw as ""
  }

  let hookInput;
  try {
    hookInput = JSON.parse(raw);
  } catch {
    console.error("pm-guard: no/malformed PreToolUse payload; allowing");
    process.exit(0);
  }

  const toolName = hookInput.tool_name;
  const toolInput = hookInput.tool_input || {};
  const filePath = toolInput.file_path || toolInput.notebook_path;

  const result = checkPmGuard({
    role: process.env.HARNESS_ROLE,
    toolName,
    filePath,
  });
  // HYK-512 slice 1 (shadow): verdict above is final; compute-only + record.
  // Loaded lazily inside try/catch (a missing/broken module never reaches the
  // hook result; copies of this file without it keep working).
  if (
    process.env.HARNESS_PATH_SHADOW_LOG &&
    process.env.HARNESS_ROLE === "PM" &&
    typeof filePath === "string"
  ) {
    try {
      const { shadowRecord } = await import("./path-identity.mjs");
      shadowRecord({
        guard: "pm",
        role: "PM",
        tool: toolName,
        rawPath: filePath,
        oldVerdict: result.ok ? "allow" : "deny",
        decide: (p) =>
          checkPmGuard({ role: "PM", toolName, filePath: p }).ok
            ? "allow"
            : "deny",
      });
    } catch {
      // shadow side only: never reaches the hook result.
    }
  }
  if (result.ok) {
    process.exit(0);
  }
  console.error(result.reason);
  process.exit(2);
}

import { readFileSync, realpathSync, statSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { execSync } from "node:child_process";
import {
  normalizeAbsolute,
  normalizeToRepoRelative,
} from "./path-normalize.mjs";
import { checkPacketGate } from "./packet-gate.mjs";

const KNOWN_ROLES = ["ORCH", "CODER", "REVIEW", "VERIFY", "PM"];
const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const TASK_FILE_RE = /^\.harness\/[^/]+-task\.md$/i;
const TASK_FILENAME_RE = /-task\.md$/i;
const PACKET_LINE_RE = /^packet:\s*(\S+)/m;
const CAP_FILE_RELATIVE = "scripts/supervisor/concurrency-cap.json";

function repoRoot() {
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf8",
    }).trim();
  } catch {
    return process.cwd();
  }
}

// E2ⓑ: any `<...>-task.md` write (regardless of location — in-repo
// `.harness/`, another repo's `.harness/`, or the control room's
// `PM\relay\`) whose content quotes a `packet:` line must point at a
// packet that has been human-signed (packet-gate). A parenthesized value
// (e.g. `(없음 — ...)`) is a narrative aside, not a path reference, and is
// skipped rather than treated as a missing/unsigned packet.
function checkPacketDirective({ filePath, toolInput }) {
  const normalizedSlashes = filePath.replace(/\\/g, "/");
  const basename = normalizedSlashes.split("/").pop() ?? "";
  if (!TASK_FILENAME_RE.test(basename)) {
    return null;
  }

  const content = toolInput?.content ?? toolInput?.new_string;
  if (typeof content !== "string") {
    return null;
  }

  const match = content.match(PACKET_LINE_RE);
  if (!match) {
    return null;
  }

  const packetPath = match[1];
  if (packetPath.startsWith("(")) {
    return null;
  }

  const isAbsolute =
    /^[a-zA-Z]:[\\/]/.test(packetPath) || packetPath.startsWith("/");
  if (!isAbsolute) {
    return {
      ok: false,
      reason: `role-guard: packet: '${packetPath}' must be an absolute path (relative packet references are rejected)`,
    };
  }

  const gateResult = checkPacketGate({ packetPath });
  if (!gateResult.ok) {
    return {
      ok: false,
      reason: `role-guard: task drop blocked — unsigned/invalid packet '${packetPath}': ${gateResult.reason}`,
    };
  }
  return null;
}

// HYK-474 slice C round 2 (owner ruling 0922 section 2-1): when HARNESS_ROLE is
// unset or unrecognized, "is this the cap file" is decided by whether the
// target is REALLY the same file as <repoRoot>/scripts/supervisor/
// concurrency-cap.json, not by how the path string is spelled. The shared
// normalizer (path-normalize.mjs) is deliberately untouched (HYK-512); every
// extra step lives here and runs for the unset/unknown-role case only.

// Names that mean "this machine" inside a UNC host position. HYK-512 slice 0
// round 3: an IPv6 address (`::1`, `fe80::...`) is not a spelling Windows takes
// as a UNC host (it wants `...ipv6-literal.net`); the text would be handed to a
// name lookup, so it is not "surely local" and is left out (denied).
function localHostNames() {
  const names = new Set(["localhost", "127.0.0.1"]);
  try {
    names.add(hostname().toLowerCase());
  } catch {
    // hostname unavailable: the other names still apply.
  }
  try {
    for (const infos of Object.values(networkInterfaces())) {
      for (const info of infos ?? []) {
        const address = String(info.address).toLowerCase();
        if (!address.includes(":")) names.add(address);
      }
    }
  } catch {
    // interface list unavailable: the other names still apply.
  }
  return names;
}

// HYK-512 slice 0 round 3: `127.x.x.x` means loopback only as a full dotted
// quad. A host NAME that merely starts with `127.` (`127.0.0.1.example`) is an
// ordinary remote name, so a bare prefix test would open a stat on it.
function isLocalHost(host) {
  const h = host.toLowerCase();
  return /^127(?:\.\d{1,3}){3}$/.test(h) || localHostNames().has(h);
}

// Peels the Windows spellings that name the SAME local file as an ordinary
// drive path: long-path prefixes (`\\?\C:\`, `\\.\C:\`, `\??\C:\`), the
// `\\?\UNC\` form, and UNC to this machine's administrative drive share
// (`\\localhost\C$\`, loopback / own-IP / own-hostname). Input uses `/` only.
// `unmappable: true` = a prefix or UNC form that cannot be turned into a local
// drive path (remote host, custom share, volume GUID, drive-relative `C:x`).
function peelPathAlias(slashed) {
  if (process.platform !== "win32") {
    // These are Windows spellings; elsewhere they are ordinary file names.
    return { path: slashed, unmappable: false };
  }
  let p = slashed;
  let m = p.match(/^\/\/[?.]\/UNC\/(.*)$/i);
  if (m) {
    p = `//${m[1]}`;
  } else if ((m = p.match(/^\/\/[?.]\/([a-zA-Z]:.*)$/))) {
    p = m[1];
  } else if ((m = p.match(/^\/\?\?\/([a-zA-Z]:.*)$/))) {
    p = m[1];
  } else if (/^\/\/[?.]\/|^\/\?\?\//.test(p)) {
    return { path: p, unmappable: true };
  }

  m = p.match(/^\/\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (m) {
    const share = m[2].match(/^([a-zA-Z])\$$/);
    if (share && isLocalHost(m[1])) {
      return { path: `${share[1]}:${m[3] ?? "/"}`, unmappable: false };
    }
    return { path: p, unmappable: true };
  }
  if (/^[a-zA-Z]:(?!\/)/.test(p)) {
    return { path: p, unmappable: true };
  }
  return { path: p, unmappable: false };
}

// For forms that cannot be mapped to a local path the filesystem cannot be
// asked, so the decision is made on the name alone, failing closed: a leaf
// that is the cap file's name, or any segment that looks like an 8.3 short
// name (`NAME~1`), may be the cap file -> treat it as the cap file.
// HYK-512 slice 0 round 3: only a spelling that is surely local reaches this
// name judgement (a spelling that is not surely local is denied before any
// judgement, see isKnownLocalSpelling), and the identity of a surely local
// spelling is asked from the file system first, so the literal compare is enough.
function mayBeCapByName(p) {
  const segments = p.split("/").filter(Boolean);
  const leaf = (segments[segments.length - 1] ?? "").toLowerCase();
  return (
    leaf === CAP_FILE_RELATIVE.split("/").pop() ||
    segments.some((s) => /~\d/.test(s))
  );
}

// Real, case-as-stored, 8.3-expanded form of an absolute `/`-separated path.
// The deepest existing ancestor is resolved with realpath(.native) and the
// not-yet-existing tail is appended unchanged, so a target that does not exist
// (yet) is still comparable. Only "does not exist" is tolerated; any other
// failure (access denied, loop, bad argument, ...) throws and the caller
// fails closed.
function canonicalizePath(absolute) {
  let current = withRootSlash(absolute.replace(/\/+$/, ""));
  const tail = [];
  for (;;) {
    const real = realpathOrNull(current);
    if (real !== null) {
      return tail.length ? `${real}/${[...tail].reverse().join("/")}` : real;
    }
    if (current === "/" || /^[a-zA-Z]:\/$/.test(current)) {
      return absolute.replace(/\/+$/, "");
    }
    const cut = current.lastIndexOf("/");
    tail.push(current.slice(cut + 1));
    current = withRootSlash(current.slice(0, cut));
  }
}

// "" -> "/" and "C:" -> "C:/" (a bare root must keep its slash for the fs).
function withRootSlash(p) {
  if (p === "") return "/";
  return /^[a-zA-Z]:$/.test(p) ? `${p}/` : p;
}

// realpath.native of an existing path, in `/` form; null when it does not
// exist. Any other failure (access denied, loop, NUL byte, ...) is rethrown.
function realpathOrNull(p) {
  try {
    return realpathSync
      .native(p)
      .replace(/\\/g, "/")
      .replace(/^\/\/\?\//, "")
      .replace(/\/+$/, "");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
}

// HYK-474 slice C round 3 (owner ruling 1247 section 2): stop following path
// SPELLINGS one by one (rounds 1 and 2 each lost to a spelling that was not in
// the list). Ask the operating system instead: stat the target EXACTLY as it
// was received (no trimming, no prefix peeling) and compare the file identity
// (volume `dev` + file number `ino`) with the identity of the repository's cap
// file, which is stat'ed again on every call (no cache). The same identity is
// the same file, whatever the spelling (long / device prefix, UNC, 8.3 name,
// trailing dot or space, junction, symlink, hard link, ...).
// -> { dev, ino } | null. null = stat failed (missing path, no permission,
// unreachable share, bad argument) or the file system gave no identity
// (`dev` or `ino` is 0): the caller falls back to the name judgement below.
function fileIdentity(p) {
  try {
    const s = statImpl(p, { bigint: true });
    if (s.dev === 0n || s.ino === 0n) return null;
    return { dev: s.dev, ino: s.ino };
  } catch {
    return null;
  }
}

// HYK-512 slice 0: the stat function used by fileIdentity. The default is
// node's statSync. The only way to replace it is this exported function, which
// a test imports and calls in-process; the hook CLI, its stdin and the
// environment cannot reach it (no env switch, by design).
let statImpl = statSync;
export function swapStatForTest(fn) {
  const previous = statImpl;
  statImpl = fn;
  return previous;
}

// HYK-512 slice 0 round 3 (owner ruling 2120 section 1, 2-1): the ONE list of
// spellings that are SURELY local, decided from the text alone. A name check
// cannot see a hard link under another name or an alternate data stream, so
// for an unset / unknown role every spelling that is not on this list is
// DENIED outright: no stat, no realpath, no name judgement (a stat would also
// open an SMB connection from the hook and can block for seconds). A spelling
// that is on the list keeps the real stat and the file-identity judgement, which
// is what sees hard links and streams. No DNS, no network: host names are only
// compared with this PC's own names (isLocalHost; a wrong comparison -- trailing
// dot, FQDN, short vs long name -- lands on "not local = denied").
// Every branch is exclusive of the others (a drive never also counts as
// "relative"), so removing one branch removes exactly its spellings; `why` is
// the reason it is surely local (the measured "cells if removed" per branch are
// in the round 3 result, and a test cell pins each branch).
// Windows only: elsewhere these are ordinary file names.
const SURELY_LOCAL = [
  {
    id: "drive",
    why: "a drive letter (`C:\\x`, `C:x`) names a volume of this PC; a mapped network drive is indistinguishable without asking the network (stated limit)",
    matches: (s) => /^[a-zA-Z]:/.test(s),
  },
  {
    id: "device-prefixed-drive",
    why: "`\\\\?\\C:`, `\\\\.\\C:`, `\\??\\C:` only add a long-path / device prefix in front of the same drive",
    matches: (s) => /^(?:\/\/[?.]|\/\?\?)\/[a-zA-Z]:/.test(s),
  },
  {
    id: "volume-guid",
    why: "`\\\\?\\Volume{GUID}` names a volume object of this PC, never a host",
    matches: (s) =>
      /^(?:\/\/[?.]|\/\?\?)\/Volume\{[0-9a-fA-F-]+\}(?:\/|$)/i.test(s),
  },
  {
    id: "this-pc-unc",
    why: "`\\\\host\\share` (also `\\\\?\\UNC\\`, `\\\\.\\UNC\\`, `\\??\\UNC\\`) whose host is this PC's own name, loopback or own address: the share is served by this PC",
    matches: (s) => {
      const device = s.match(/^(?:\/\/[?.]|\/\?\?)\/UNC\/(.*)$/i);
      const unc = device
        ? `//${device[1]}`
        : /^(?:\/\/[?.]|\/\?\?)\//.test(s)
          ? null
          : s.startsWith("//")
            ? s
            : null;
      const m = unc?.match(/^\/\/([^/]+)\/([^/]+)(?:\/|$)/);
      return Boolean(m) && isLocalHost(m[1]);
    },
  },
  {
    id: "cwd-relative",
    why: "no drive and no host (`x\\y`, `\\x`): resolved by whoever opens it against its own working directory, which is local while that directory is on a drive letter",
    matches: (s) => {
      if (/^(?:\/\/|\/\?\?\/|[a-zA-Z]:)/.test(s)) return false;
      try {
        return /^[a-zA-Z]:[\\/]/.test(process.cwd());
      } catch {
        return false;
      }
    },
  },
];

function isKnownLocalSpelling(p) {
  if (process.platform !== "win32") return true;
  const s = p.replace(/\\/g, "/");
  return SURELY_LOCAL.some((branch) => branch.matches(s));
}

// A path whose meaning does not depend on the current directory of whoever
// opens it. For other spellings (relative, drive-relative `C:x`, driveless
// `/x` on Windows) the hook process may resolve them differently from the
// writer, so "stat says a different file" is not conclusive for them.
function isFullyQualified(p) {
  return process.platform === "win32"
    ? /^(?:[a-zA-Z]:[\\/]|[\\/]{2})/.test(p)
    : p.startsWith("/");
}

// -> "same" (the OS says it is the cap file) | "different" (the OS says it is
// another file) | null (no usable identity: decide by name instead).
function judgeByIdentity(filePath, root) {
  let capIdentity;
  try {
    capIdentity = fileIdentity(
      `${normalizeAbsolute(root).replace(/\/+$/, "")}/${CAP_FILE_RELATIVE}`,
    );
  } catch {
    return null;
  }
  if (!capIdentity) return null;
  const targetIdentity = fileIdentity(filePath);
  if (!targetIdentity) return null;
  if (
    targetIdentity.dev === capIdentity.dev &&
    targetIdentity.ino === capIdentity.ino
  ) {
    return "same";
  }
  return isFullyQualified(filePath) ? "different" : null;
}

// -> "same" (really the cap file) | "unresolved" (could not be decided, so it
// may be the cap file) | null (a different file).
function judgeCapTarget(filePath, root) {
  const byIdentity = judgeByIdentity(filePath, root);
  if (byIdentity === "same") return "same";
  if (byIdentity === "different") return null;
  // No usable file identity (stat failed or none given): the round-2 name
  // judgement, unchanged, with the same fail-closed width.
  const { path, unmappable } = peelPathAlias(filePath.replace(/\\/g, "/"));
  if (unmappable) {
    return mayBeCapByName(path) ? "unresolved" : null;
  }
  try {
    const target = canonicalizePath(normalizeAbsolute(path, root));
    const cap = canonicalizePath(
      `${normalizeAbsolute(root).replace(/\/+$/, "")}/${CAP_FILE_RELATIVE}`,
    );
    return target.toLowerCase() === cap.toLowerCase() ? "same" : null;
  } catch {
    return "unresolved";
  }
}

function capUnresolvedDenial(role, filePath) {
  return {
    ok: false,
    reason: `role-guard: '${filePath}' could not be resolved to a real path, so it may be the concurrency cap file ('${CAP_FILE_RELATIVE}'); writes are denied when HARNESS_ROLE is unset or unrecognized ('${role ?? ""}') — cap 파일은 역할 미설정이면 거부 (판정 2125 §4-5; 해석 실패는 fail-closed, 판정 0922 §2-1); adjust the cap via the control-room override file (policy §4.11)`,
  };
}

// HYK-512 slice 0 round 3 (owner ruling 2120 section 2-4): the message a person
// reads when a spelling that is not surely local is refused.
const NOT_LOCAL_HINT =
  "역할이 정해지지 않은 좌석은 이 PC 밖 경로에 쓸 수 없다 · 역할을 정하거나 드라이브 경로로 써라";

function notLocalDenial(role, filePath) {
  return {
    ok: false,
    reason: `role-guard: '${filePath}' is not a path known to be on this PC (a drive path, this PC's own UNC name, or a path relative to a drive); the hook does not ask the file system or the network about it, and it is denied when HARNESS_ROLE is unset or unrecognized ('${role ?? ""}') — ${NOT_LOCAL_HINT} (판정 2120 §1)`,
  };
}

// HYK-474 slice C (owner ruling 2125 section 4-5): HARNESS_ROLE unset or
// unrecognized. The concurrency cap file is the one in-repo path that is
// denied in this case; every other path keeps the warn-and-allow behavior.
function decideWithoutKnownRole(role, relative) {
  if (relative.toLowerCase() === CAP_FILE_RELATIVE) {
    return {
      ok: false,
      reason: `role-guard: '${relative}' is the concurrency cap file; writes are denied when HARNESS_ROLE is unset or unrecognized ('${role ?? ""}') — cap 파일은 역할 미설정이면 거부 (판정 2125 §4-5); adjust the cap via the control-room override file (policy §4.11)`,
    };
  }
  return {
    ok: true,
    warn: true,
    reason: `role-guard: HARNESS_ROLE unset or unrecognized ('${role ?? ""}') — no role restriction applied for '${relative}'`,
  };
}

export function checkRoleWrite({ role, filePath, repoRoot: root, toolInput }) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    return { ok: false, reason: "role-guard: no file path provided" };
  }

  const packetCheck = checkPacketDirective({ filePath, toolInput });
  if (packetCheck) {
    return packetCheck;
  }

  if (!role || !KNOWN_ROLES.includes(role)) {
    // HYK-512 slice 0 round 3: not surely local -> denied, nothing is asked.
    if (!isKnownLocalSpelling(filePath)) {
      return notLocalDenial(role, filePath);
    }
    const capJudgement = judgeCapTarget(filePath, root);
    if (capJudgement === "same") {
      return decideWithoutKnownRole(role, CAP_FILE_RELATIVE);
    }
    if (capJudgement === "unresolved") {
      return capUnresolvedDenial(role, filePath);
    }
  }

  const { relative, insideRepo } = normalizeToRepoRelative(filePath, root);
  if (!insideRepo) {
    return {
      ok: true,
      reason: `role-guard: '${filePath}' is outside the repo root; not regulated`,
    };
  }

  if (!role || !KNOWN_ROLES.includes(role)) {
    return decideWithoutKnownRole(role, relative);
  }
  return decideForKnownRole(role, relative);
}

function decideForKnownRole(role, relative) {
  const isTaskFile = TASK_FILE_RE.test(relative);
  const isReviewFile = relative.toLowerCase() === ".harness/review.md";
  const isVerifyFile = relative.toLowerCase() === ".harness/verify.md";

  if (role === "PM") {
    return {
      ok: false,
      reason:
        "role-guard: PM may not write inside the repo; PM lane = control room",
    };
  }

  if (role === "ORCH") {
    if (isTaskFile) {
      return {
        ok: true,
        reason: `role-guard: ORCH may drop task file '${relative}'`,
      };
    }
    return {
      ok: false,
      reason: `role-guard: ORCH may only write .harness/<role>-task.md task files, not '${relative}'`,
    };
  }

  if (role === "CODER") {
    if (isReviewFile || isVerifyFile || isTaskFile) {
      return {
        ok: false,
        reason: `role-guard: CODER may not write '${relative}' (owned by another role or ORCH)`,
      };
    }
    return {
      ok: true,
      reason: `role-guard: CODER write allowed for '${relative}'`,
    };
  }

  if (role === "REVIEW") {
    if (isReviewFile) {
      return { ok: true, reason: `role-guard: REVIEW may write '${relative}'` };
    }
    return {
      ok: false,
      reason: `role-guard: REVIEW may only write .harness/review.md, not '${relative}'`,
    };
  }

  // role === "VERIFY"
  if (isVerifyFile) {
    return { ok: true, reason: `role-guard: VERIFY may write '${relative}'` };
  }
  return {
    ok: false,
    reason: `role-guard: VERIFY may only write .harness/verify.md, not '${relative}'`,
  };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("scripts/check/role-guard.mjs");
if (invokedDirectly) {
  let raw;
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    raw = "";
  }

  let hookInput;
  try {
    hookInput = JSON.parse(raw);
  } catch {
    // No/malformed PreToolUse payload: nothing to check against, allow.
    process.exit(0);
  }

  const toolName = hookInput.tool_name;
  if (!WRITE_TOOLS.has(toolName)) {
    process.exit(0);
  }

  const toolInput = hookInput.tool_input || {};
  const filePath = toolInput.file_path || toolInput.notebook_path;
  if (!filePath) {
    process.exit(0);
  }

  const result = checkRoleWrite({
    role: process.env.HARNESS_ROLE,
    filePath,
    repoRoot: repoRoot(),
    toolInput,
  });
  if (result.warn) {
    console.error(result.reason);
  }
  if (result.ok) {
    process.exit(0);
  }
  console.error(result.reason);
  process.exit(2);
}

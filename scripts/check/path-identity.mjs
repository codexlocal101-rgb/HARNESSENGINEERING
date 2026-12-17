// HYK-512 slice 1 (SHADOW) -- shared "location + file identity" path judgement.
//
// What this is: a PURE judgement helper (no file writes) plus one recorder that
// the four write hooks (role-guard, pm-guard, done-line-write-guard,
// report-style-guard) call AFTER their own old verdict is already decided.
// The old verdict is returned untouched; this module only computes what a
// "location (realpath) + identity (dev/ino)" judgement WOULD have said and
// records the cases where the two differ (or where the computation ran out of
// time) -- and only when env HARNESS_PATH_SHADOW_LOG is set. Enforcement (using
// the new verdict) is slice 2, a separate PR.
//
// Contract = HYK-512 design round 1 + the cross-critique errata sheet (E1~E5,
// M1~M6). The load-bearing rules:
//   - candidates = raw text, trimmed text, `~` expanded text (union, most
//     restrictive wins) -- we do not know what the writer trims.
//   - E2: a Windows prefix (`\\?\`, `\\.\`, `\??\`) is PEELED BEFORE any
//     stat / realpath. Node cannot open `\??\C:\x` (it resolves it to
//     `C:\??\C:\x`) but the real writer can, so stat-first would judge
//     "outside the repo" while the write lands on a protected file.
//   - UNC: local (localhost / loopback / own host or address + `X$` share) is
//     mapped to the drive by NAME; anything else is `remote` and is NEVER
//     stat'ed (no network access, ever).
//   - local: stat(bigint) + realpath.native of the deepest existing ancestor,
//     the not-yet-existing tail appended. E1/E3 tail rules (plain / literal
//     mode keeps trailing dot/space and flags it as a non-canonical name; the
//     `\\.\` Win32 mode strips them: leaf = all trailing dots and spaces, a
//     middle cell = one trailing dot unless the char before it is a dot).
//   - an ancestor stat failure that is not ENOENT/ENOTDIR = unresolvable.
//   - no cache of any identity (the writer replaces the file on every write).
//   - a deadline is checked BETWEEN steps; a single synchronous stat cannot be
//     interrupted (honest limit, see the report).
//
// Imports node builtins only (so a missing sibling can never break a hook).

import { appendFileSync, realpathSync, statSync } from "node:fs";
import { homedir, hostname, networkInterfaces } from "node:os";
import { performance } from "node:perf_hooks";

export const SHADOW_LOG_ENV = "HARNESS_PATH_SHADOW_LOG";
// 1620 section 3-2: time cap for ONE shadow computation (value set from the
// measured latency, see the round result file). Over the cap = skip + one
// "timeout" line.
export const SHADOW_BUDGET_MS = 200;
// Safety cap on the shadow log file: past this the recorder stops appending
// (hook verdicts are unaffected). Only divergences/timeouts are ever written.
export const SHADOW_LOG_MAX_BYTES = 5 * 1024 * 1024;

const KNOWN_ROLES = ["ORCH", "CODER", "REVIEW", "VERIFY", "PM"];
const RANK = { allow: 0, warn: 1, deny: 2 };
const CAP_LEAF = "concurrency-cap.json";

// Existing protected files per hook, used for the identity ("belonging") half:
// if the target is the SAME file (dev+ino) as one of these, it is that file
// whatever its spelling or hard-link location.
const PROTECTED_FILES = {
  role: [
    ".harness/review.md",
    ".harness/verify.md",
    ".harness/coder-task.md",
    ".harness/review-task.md",
    ".harness/verify-task.md",
    "scripts/supervisor/concurrency-cap.json",
  ],
  pm: [],
  done: [".harness/coder.md", ".harness/review.md", ".harness/verify.md"],
  style: [
    ".harness/coder-task.md",
    ".harness/review-task.md",
    ".harness/verify-task.md",
  ],
};

class ShadowTimeout extends Error {}
class Unresolvable extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------- context
function safeHome() {
  try {
    return homedir();
  } catch {
    return "";
  }
}

const pick = (v, d) => (v === undefined || v === null ? d : v);
const nonEmpty = (v) => (typeof v === "string" && v !== "" ? v : null);
const defaultClock = () => performance.now();

function makeCtx(o = {}) {
  const clock = pick(o.clock, defaultClock);
  const start = clock();
  const budget = pick(o.budgetMs, SHADOW_BUDGET_MS);
  const root = nonEmpty(o.root);
  return {
    platform: pick(o.platform, process.platform),
    root,
    base: nonEmpty(o.base) ?? root ?? process.cwd(),
    home: pick(o.home, safeHome()),
    stat: pick(o.statFn, statSync),
    real: pick(o.realpathFn, realpathSync.native),
    hostNames: pick(o.hostNames, null),
    protectedFiles: pick(o.protectedFiles, []),
    clock,
    start,
    budget,
    elapsed: () => clock() - start,
    tick() {
      if (clock() - start > budget) throw new ShadowTimeout("over budget");
    },
  };
}

// Names that mean "this machine" in a UNC host position (DNS lookup: none).
// Built once per process (a hook process is short-lived); tests inject their
// own set through `hostNames`.
let hostCache = null;
function localHosts(ctx) {
  if (ctx.hostNames) return ctx.hostNames;
  hostCache ??= buildHostNames();
  return hostCache;
}

function buildHostNames() {
  const names = new Set(["localhost", "127.0.0.1", "::1"]);
  try {
    names.add(hostname().toLowerCase());
  } catch {
    // hostname unavailable: the loopback names still apply.
  }
  try {
    for (const infos of Object.values(networkInterfaces())) {
      for (const info of pick(infos, [])) {
        names.add(String(info.address).toLowerCase());
      }
    }
  } catch {
    // interface list unavailable: the other names still apply.
  }
  return names;
}

function isLocalHost(host, ctx) {
  const h = host.toLowerCase();
  return /^127\./.test(h) || localHosts(ctx).has(h);
}

// ------------------------------------------------------------------ shape
// Windows-only spelling classes decided from the prefix alone.
function prefixShape(raw, hostNames) {
  if (/^[\\/]{2}\?[\\/]/.test(raw)) return "dev?";
  if (/^[\\/]{2}\.[\\/]/.test(raw)) return "dev.";
  if (/^[\\/]\?\?[\\/]/.test(raw)) return "nt";
  const unc = /^[\\/]{2}([^?.\\/][^\\/]*)/.exec(raw);
  if (!unc) return null;
  return isLocalHost(unc[1], { hostNames }) ? "unc-local" : "unc-remote";
}

const isWsName = (raw, cells) =>
  raw !== raw.trim() ||
  cells.some((c) => c !== "." && c !== ".." && /[. ]$/.test(c));

const isAbsoluteText = (raw, win) =>
  win ? /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(raw) : raw.startsWith("/");

function nameShape(raw, win) {
  const body = win ? raw.trim().replace(/^(?:[a-zA-Z]:)?/, "") : raw;
  if (win && body.includes(":")) return "ads";
  const cells = raw.split(/[\\/]+/).filter(Boolean);
  if (isWsName(raw, cells)) return "ws";
  if (raw.startsWith("~")) return "tilde";
  if (cells.some((c) => /~\d/.test(c))) return "8.3";
  return isAbsoluteText(raw, win) ? "plain" : "rel";
}

// Spelling class for the log (no I/O except the host-name set for UNC).
export function shapeOf(raw, platform = process.platform, hostNames = null) {
  if (typeof raw !== "string") return "plain";
  const win = platform === "win32";
  return (win ? prefixShape(raw, hostNames) : null) ?? nameShape(raw, win);
}

// -------------------------------------------------------------- candidates
// raw + trimmed + `~` expanded (+ slash-converted on non-Windows, where the old
// normalizer also turned `\` into `/`). Union, most restrictive wins.
function candidateTexts(raw, ctx) {
  const out = [];
  const add = (t) => {
    if (t.length > 0 && !out.includes(t)) out.push(t);
  };
  const base = [raw, raw.trim()];
  base.forEach(add);
  for (const t of base) {
    if (ctx.home && /^~(?=$|[\\/])/.test(t)) add(`${ctx.home}${t.slice(1)}`);
  }
  if (ctx.platform !== "win32") {
    for (const t of [...out]) if (t.includes("\\")) add(t.replace(/\\/g, "/"));
  }
  return out;
}

// ------------------------------------------------------------------ parse
const unres = (reason) => ({ kind: "unresolvable", reason });

function toDriveStyle(p) {
  let m = /^[\\/]mnt[\\/]([a-zA-Z])[\\/](.*)$/s.exec(p);
  if (m) return `${m[1].toUpperCase()}:/${m[2]}`;
  m = /^[\\/]([a-zA-Z])[\\/](.*)$/s.exec(p);
  return m ? `${m[1].toUpperCase()}:/${m[2]}` : p;
}

function foldCells(cells) {
  const out = [];
  for (const c of cells) {
    if (c === ".") continue;
    if (c === "..") out.pop();
    else out.push(c);
  }
  return out;
}

function splitCells(s) {
  return s.split(/[\\/]+/).filter((c) => c.length > 0);
}

// Colon in a cell (alternate data stream / `C:` in the middle) -> not a
// canonical name for a regulated role; the stream-stripped spelling is judged
// as an additional candidate (an ADS names the same file as its host).
function colonResult(root, cells) {
  const stripped = cells.map((c) => c.split(":")[0]);
  return {
    kind: "noncanonical",
    reason: "colon",
    stripped: stripped.includes("") ? null : `${root}${stripped.join("\\")}`,
  };
}

function localResult(root, cells, mode) {
  if (cells.some((c) => c.includes(":"))) return colonResult(root, cells);
  return { kind: "local", root, cells, mode };
}

function parseUnc(rest, ctx, mode) {
  const m = /^([^\\/]+)(?:[\\/]+([^\\/]+)(?:[\\/]+([\s\S]*))?)?$/.exec(rest);
  if (!m) return unres("unc-empty");
  const [, host, share, tail] = m;
  const drive = share ? /^([a-zA-Z])\$$/.exec(share) : null;
  if (drive && isLocalHost(host, ctx)) {
    const cells = foldCells(splitCells(tail ?? ""));
    return localResult(`${drive[1].toUpperCase()}:\\`, cells, mode);
  }
  // Not provably this machine's administrative drive share: never touch it.
  return { kind: "remote", reason: "unc-remote" };
}

// `\\?\` / `\\.\` / `\??\` -> the mode and the text after the prefix; a plain
// `\\host\share` -> mode "unc". This is the E2 peel: it runs BEFORE any fs call.
function peelPrefix(text) {
  let m = /^[\\/]{2}([?.])[\\/]([\s\S]*)$/.exec(text);
  if (m) return { mode: m[1] === "?" ? "lit" : "dev", rest: m[2] };
  m = /^[\\/]\?\?[\\/]([\s\S]*)$/.exec(text);
  if (m) return { mode: "nt", rest: m[1] };
  m = /^[\\/]{2}([\s\S]*)$/.exec(text);
  if (m) return { mode: "unc", rest: m[1] };
  return { mode: "plain", rest: text };
}

// After a device prefix: `UNC\host\share`, `Volume{guid}\...`; null = neither.
function parsePrefixedForms(s, ctx, mode) {
  const unc = /^UNC[\\/]([\s\S]*)$/i.exec(s);
  if (unc) return parseUnc(unc[1], ctx, mode);
  const vol = /^(Volume\{[0-9a-fA-F-]+\})(?:[\\/]+([\s\S]*))?$/.exec(s);
  if (!vol) return null;
  const root = `\\\\?\\${vol[1]}\\`;
  return localResult(root, foldCells(splitCells(vol[2] ?? "")), mode);
}

function parseDriveOrRelative(s, mode, ctx, depth) {
  const m = /^([a-zA-Z]):(?=[\\/]|$)([\s\S]*)$/.exec(s);
  if (m && m[2] !== "") {
    const root = `${m[1].toUpperCase()}:\\`;
    return localResult(root, foldCells(splitCells(m[2])), mode);
  }
  if (/^[a-zA-Z]:/.test(s)) return unres("drive-relative");
  if (mode !== "plain") return unres("device");
  if (/^[\\/]/.test(s)) return unres("driveless");
  if (depth > 0) return unres("relative-base");
  return parseWin32(`${ctx.base.replace(/[\\/]+$/, "")}\\${s}`, ctx, 1);
}

function parseWin32(text, ctx, depth) {
  if (/^~[^\\/]/.test(text)) return unres("tilde-user");
  const { mode, rest } = peelPrefix(toDriveStyle(text));
  if (mode === "unc") return parseUnc(rest, ctx, "plain");
  const prefixed =
    mode === "plain" ? null : parsePrefixedForms(rest, ctx, mode);
  return prefixed ?? parseDriveOrRelative(rest, mode, ctx, depth);
}

function parsePosix(text, ctx, depth) {
  if (/^~[^/]/.test(text)) return unres("tilde-user");
  if (text.startsWith("/")) {
    const cells = foldCells(text.split("/").filter(Boolean));
    return { kind: "local", root: "/", cells, mode: "plain" };
  }
  if (depth > 0) return unres("relative-base");
  return parsePosix(`${ctx.base.replace(/\/+$/, "")}/${text}`, ctx, 1);
}

function parseCandidate(text, ctx) {
  if (text.includes("\0")) return unres("nul");
  return ctx.platform === "win32"
    ? parseWin32(text, ctx, 0)
    : parsePosix(text, ctx, 0);
}

// --------------------------------------------------------------- resolving
function joinCells(root, cells, n, sep) {
  if (n === 0) return root;
  return (root.endsWith(sep) ? root : root + sep) + cells.slice(0, n).join(sep);
}

function stripLong(p) {
  return p.replace(/^\\\\\?\\(?=[a-zA-Z]:)/, "");
}

// Deepest existing ancestor: only "does not exist" is tolerated, any other
// failure (access denied, EISDIR on a prefixed root, loop, bad argument) is
// "unresolvable" -> fail closed for a regulated role.
function ancestorWalk(ctx, root, cells, sep) {
  let n = cells.length;
  for (;;) {
    ctx.tick();
    const p = joinCells(root, cells, n, sep);
    try {
      const st = ctx.stat(p, { bigint: true });
      const rp = ctx.real(p);
      return { n, st, rp };
    } catch (e) {
      const code = e?.code;
      if ((code === "ENOENT" || code === "ENOTDIR") && n > 0) {
        n -= 1;
        continue;
      }
      throw new Unresolvable(String(code ?? e?.name ?? "error"));
    }
  }
}

// Win32 (`\\.\`) tail cleaning (errata E3): leaf = every trailing dot/space,
// middle cell = ONE trailing dot unless the char before it is a dot.
function cleanDevTail(tail) {
  return tail.map((c, i) => {
    if (i === tail.length - 1) return c.replace(/[. ]+$/, "");
    if (c.length > 1 && c.endsWith(".") && c[c.length - 2] !== ".") {
      return c.slice(0, -1);
    }
    return c;
  });
}

// HYK-512 2a-3: true when Win32 would rename one of the first `n` cells (the
// ones that really exist) -- the same trimming `cleanDevTail` applies to a tail,
// read over the whole cell list so the last cell is the leaf. No file system
// access: names only.
function trimsExistingCell(cells, n) {
  const cleaned = cleanDevTail(cells);
  return cells.slice(0, n).some((c, i) => cleaned[i] !== c);
}

// HYK-512 2a-3: the same cells spelled with the literal prefix (`\\?\`), where
// no trimming happens -- the reading the walk itself made. It is handed back as
// one more candidate so that a refusal the plain reading gave (rule A) keeps
// its words; only an allow turns into the new refusal.
function literalSpelling(parsed) {
  const { root, cells } = parsed;
  const head = root.startsWith("\\\\?\\") ? root : `\\\\?\\${root}`;
  return head + cells.join("\\");
}

// The not-yet-existing tail on Windows: `\\.\` mode cleans it and resolves once
// more (returns that result); every other mode flags a trailing dot/space cell
// as a non-canonical name. null = nothing to do.
// HYK-512 2a-3 (enforce path only, `ctx.enforceTrim`): in `\\.\` mode a cell
// that EXISTS under its literal name but that the writer (Win32 / .NET / Node)
// would trim opens a different folder than the one this walk found (a junction
// of the trimmed name can lead into the repo), so the spelling has no known
// location (-> rule B) instead of being read as the literal, outside folder.
function tailRule(parsed, ctx, pass, n, tail) {
  const { cells, mode } = parsed;
  if (mode === "dev" && ctx.enforceTrim && trimsExistingCell(cells, n)) {
    return {
      kind: "noncanonical",
      reason: "existing-trailing-dot-space",
      stripped: literalSpelling(parsed),
    };
  }
  if (mode !== "dev") {
    return tail.some((c) => /[. ]$/.test(c))
      ? { kind: "noncanonical", reason: "trailing-dot-space" }
      : null;
  }
  if (pass > 0) return null;
  const cleaned = cleanDevTail(tail);
  if (cleaned.includes("")) throw new Unresolvable("empty-after-clean");
  if (cleaned.join("\\") === tail.join("\\")) return null;
  const next = { ...parsed, cells: [...cells.slice(0, n), ...cleaned] };
  return resolveLocal(next, ctx, 1);
}

function resolveLocal(parsed, ctx, pass) {
  const win = ctx.platform === "win32";
  const sep = win ? "\\" : "/";
  const { n, st, rp } = ancestorWalk(ctx, parsed.root, parsed.cells, sep);
  if (st.ino === 0n) throw new Unresolvable("ino0");
  const tail = parsed.cells.slice(n);
  const ruled =
    win && (tail.length > 0 || ctx.enforceTrim)
      ? tailRule(parsed, ctx, pass, n, tail)
      : null;
  if (ruled) return ruled;
  const realBase = win ? stripLong(rp) : rp;
  const canonical = tail.length
    ? (realBase.endsWith(sep) ? realBase : realBase + sep) + tail.join(sep)
    : realBase;
  return { kind: "local", canonical, st: tail.length ? null : st };
}

const fold = (s) => s.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const slashed = (s) => s.replace(/\\/g, "/").replace(/\/+$/, "");

function tryReal(ctx, p) {
  try {
    const r = ctx.real(p);
    return ctx.platform === "win32" ? stripLong(r) : r;
  } catch {
    return p;
  }
}

function memberOfProtected(ctx, st, rootReal) {
  if (!st || st.ino === 0n) return null;
  const sep = ctx.platform === "win32" ? "\\" : "/";
  const base = rootReal.replace(/[\\/]+$/, "");
  for (const rel of ctx.protectedFiles) {
    ctx.tick();
    try {
      const p = `${base}${sep}${rel.replace(/\//g, sep)}`;
      const s = ctx.stat(p, { bigint: true });
      if (s.ino !== 0n && s.dev === st.dev && s.ino === st.ino) return rel;
    } catch {
      // protected file absent or unreadable: it has no identity to match.
    }
  }
  return null;
}

// -> { inside, relative } of a canonical path against the real root.
function locate(canonical, rootReal) {
  if (!rootReal) return { inside: false, relative: null };
  const rf = fold(rootReal);
  const cf = fold(canonical);
  if (cf === rf) return { inside: true, relative: "" };
  if (!cf.startsWith(`${rf}/`)) return { inside: false, relative: null };
  const relative = slashed(canonical).slice(slashed(rootReal).length + 1);
  return { inside: true, relative };
}

// -> one candidate result: { text, kind, reason?, canonical?, relative?,
//    inside?, member?, effective? }  (kind = local|remote|unresolvable|
//    noncanonical). Throws ShadowTimeout only.
function resolveCandidate(text, ctx) {
  const parsed = parseCandidate(text, ctx);
  if (parsed.kind !== "local") return { text, ...parsed };
  let r;
  try {
    r = resolveLocal(parsed, ctx, 0);
  } catch (e) {
    if (!(e instanceof Unresolvable)) throw e;
    return { text, kind: "unresolvable", reason: e.reason };
  }
  if (r.kind !== "local") return { text, ...r };
  const rootReal = ctx.root ? tryReal(ctx, ctx.root) : null;
  const member = rootReal ? memberOfProtected(ctx, r.st, rootReal) : null;
  const { inside, relative } = locate(r.canonical, rootReal);
  let effective = r.canonical;
  if (member) effective = `${slashed(ctx.root)}/${member}`;
  else if (inside) effective = `${slashed(ctx.root)}/${relative}`;
  return {
    text,
    kind: "local",
    canonical: r.canonical,
    relative,
    inside,
    member,
    effective,
  };
}

// Public (pure, no writes): every candidate spelling resolved.
export function resolveWriteTarget(raw, opts = {}) {
  const ctx = makeCtx(opts);
  const queue = candidateTexts(raw, ctx);
  const results = [];
  for (let i = 0; i < queue.length; i += 1) {
    ctx.tick();
    const r = resolveCandidate(queue[i], ctx);
    results.push(r);
    if (r.stripped && !queue.includes(r.stripped)) queue.push(r.stripped);
  }
  return { candidates: results, ms: ctx.elapsed() };
}

// HYK-512 slice 2a (ENFORCE) -- the ONE entry the role guard calls, only when its
// own (letter based) verdict was "outside the repo, not regulated". The real
// location is resolved ONCE (same candidates, same fs steps, same budget as the
// shadow) and the answer is shaped for the two 2a rules:
//   inside   = [{ relative, why }]  every candidate that is `local` AND inside the
//              real root (why = "inside") or the same file (dev+ino) as a protected
//              file (why = "member:<file>", relative = that file) -- rule A input;
//   anyLocal = at least one candidate has a local identity;
//   unlocal  = the first candidate that has none, as "<kind>[:<reason>]"
//              (remote | unresolvable:<r> | noncanonical:<r>) -- rule B input;
//   timedOut = the budget ran out (rule B input, cause "timeout").
// Pure (no writes), never stats a remote host (a remote UNC candidate is parsed,
// not opened), never throws except for a programming error in an injected seam.
export function resolveForEnforce(raw, opts = {}) {
  const ctx = makeCtx({
    ...opts,
    protectedFiles: pick(opts.protectedFiles, PROTECTED_FILES.role),
  });
  ctx.enforceTrim = true;
  const acc = { inside: [], anyLocal: false, unlocal: null, outside: [] };
  const done = (timedOut) => ({
    ...acc,
    timedOut,
    ms: round3(ctx.elapsed()),
  });
  try {
    const queue = candidateTexts(raw, ctx);
    for (let i = 0; i < queue.length; i += 1) {
      ctx.tick();
      const c = resolveCandidate(queue[i], ctx);
      if (c.stripped && !queue.includes(c.stripped)) queue.push(c.stripped);
      collectEnforceCandidate(c, acc);
    }
    ctx.tick();
    return done(false);
  } catch (e) {
    if (!(e instanceof ShadowTimeout)) throw e;
    return done(true);
  }
}

// One resolved candidate into the answer of resolveForEnforce (`acc`): a
// candidate without a local identity sets `unlocal` (the first one is kept); a
// local one that is inside the real root or is a protected file is listed once
// per relative path. HYK-512 2c: a local candidate that is neither inside the
// real root nor a protected file adds its real absolute path to `outside` (once
// per path, candidate order) -- the one new field; a reader that does not know it
// sees the same answer it always saw.
function collectEnforceCandidate(c, acc) {
  if (c.kind !== "local") {
    acc.unlocal ??= c.reason ? `${c.kind}:${c.reason}` : c.kind;
    return;
  }
  acc.anyLocal = true;
  const relative = c.member ?? (c.inside ? c.relative : null);
  if (relative === null) {
    if (!acc.outside.includes(c.canonical)) acc.outside.push(c.canonical);
    return;
  }
  if (acc.inside.some((e) => e.relative === relative)) {
    return;
  }
  acc.inside.push({
    relative,
    why: c.member ? `member:${c.member}` : "inside",
  });
}

// ------------------------------------------------------------------ verdict
function mayBeCapByName(text) {
  const cells = splitCells(text);
  const leaf = (cells[cells.length - 1] ?? "").toLowerCase();
  return leaf === CAP_LEAF || cells.some((c) => /~\d/.test(c));
}

// What a regulated hook would do with a target it cannot resolve to a local
// path (remote / unresolvable / non-canonical name): fail closed.
// HYK-512 shadow-pre: for the role guard with an unset / unknown role, a
// `remote` candidate is denied WITHOUT the name check -- the same as slice 0
// (owner ruling 2120 section 1: a spelling that is not surely local is refused,
// nothing is asked). Other non-local kinds keep the name judgement.
function unsafeVerdict(guard, role, text, kind) {
  if (guard === "role") {
    if (KNOWN_ROLES.includes(role)) return "deny";
    if (kind === "remote") return "deny";
    return mayBeCapByName(text) ? "deny" : "warn";
  }
  if (guard === "pm") return role === "PM" ? "deny" : "allow";
  return "deny";
}

const round3 = (n) => Math.round(n * 1000) / 1000;

// One resolved candidate -> { verdict, reason }.
function judgeCandidate(c, o) {
  if (c.kind !== "local") {
    return {
      verdict: unsafeVerdict(o.guard, o.role, c.text, c.kind),
      reason: `${c.kind}:${c.reason}`,
    };
  }
  const verdict = o.decide(c.effective);
  if (!(verdict in RANK)) throw new TypeError(`decide returned '${verdict}'`);
  const reason = c.member
    ? `member:${c.member}`
    : c.inside
      ? "inside"
      : "outside";
  return { verdict, reason };
}

// judgeShadow({guard, role, rawPath, root, decide, ...injected})
//   decide(effectivePath) -> "allow" | "warn" | "deny"   (the hook's OWN old
//   decision function applied to the resolved path; supplied by the hook)
// -> { verdict, reason, shape, kind, ms, timedOut }
export function judgeShadow(o) {
  const ctx = makeCtx({
    ...o,
    protectedFiles: pick(o.protectedFiles, PROTECTED_FILES[o.guard] ?? []),
  });
  const shape = shapeOf(o.rawPath, ctx.platform, ctx.hostNames);
  const done = (extra) => ({ shape, ms: round3(ctx.elapsed()), ...extra });
  try {
    const queue = candidateTexts(o.rawPath, ctx);
    let best = null;
    for (let i = 0; i < queue.length; i += 1) {
      ctx.tick();
      const c = resolveCandidate(queue[i], ctx);
      if (c.stripped && !queue.includes(c.stripped)) queue.push(c.stripped);
      const j = judgeCandidate(c, o);
      if (!best || RANK[j.verdict] > RANK[best.verdict]) {
        best = { ...j, kind: c.kind };
      }
    }
    ctx.tick();
    return done({ ...best, timedOut: false });
  } catch (e) {
    if (!(e instanceof ShadowTimeout)) throw e;
    return done({
      verdict: null,
      reason: "timeout",
      kind: null,
      timedOut: true,
    });
  }
}

// ----------------------------------------------------------------- recorder
export function kstStamp(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return `${k.toISOString().slice(0, 19).replace("T", " ")} KST`;
}

// The record for one call, or null when old and new agree.
function buildLine(o, head) {
  try {
    const r = judgeShadow(o);
    const base = { ...head, shape: r.shape, old: o.oldVerdict };
    if (r.timedOut)
      return { ...base, timeout: true, ms: r.ms, path: o.rawPath };
    if (r.verdict === o.oldVerdict) return null;
    return {
      ...base,
      new: r.verdict,
      new_reason: r.reason,
      ms: r.ms,
      path: o.rawPath,
    };
  } catch (e) {
    return {
      ...head,
      shape: "?",
      old: o.oldVerdict,
      exception: String(e?.message ?? e).slice(0, 200),
      path: o.rawPath,
    };
  }
}

function appendLine(o, log, line) {
  try {
    let size = 0;
    try {
      size = Number(pick(o.logStatFn, statSync)(log).size);
    } catch {
      size = 0;
    }
    if (size >= SHADOW_LOG_MAX_BYTES) return false;
    pick(o.appendFn, appendFileSync)(log, `${JSON.stringify(line)}\n`, "utf8");
    return true;
  } catch {
    // a failed record never reaches the hook result.
    return false;
  }
}

// Never throws. Does NOTHING (no compute, no I/O) unless the log env var is a
// non-empty string. Writes one jsonl line only for: old/new divergence, time
// budget exceeded, or a shadow-side exception.
export function shadowRecord(o) {
  const log = pick(o.env, process.env)[SHADOW_LOG_ENV];
  if (typeof log !== "string" || log === "") return null;
  const head = {
    ts: kstStamp(o.now ? o.now() : new Date()),
    guard: o.guard,
    role: o.role ?? "",
    tool: o.tool ?? "",
  };
  const line = buildLine(o, head);
  return line && appendLine(o, log, line) ? line : null;
}

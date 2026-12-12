// HYK-512 slice 1 (shadow) -- human-readable summary of the shadow log written
// by path-identity.mjs (env HARNESS_PATH_SHADOW_LOG). Read-only: this tool
// never writes anything, never touches the network, always exits 0.
//
//   node scripts/check/path-shadow-report.mjs --log "$env:HARNESS_PATH_SHADOW_LOG"
//
// The log holds ONLY divergences (old verdict != new verdict), time-budget
// skips and shadow-side exceptions, so the number of calls that agreed is not
// known: `calls` and `same` print as `na` (honest -- see the round result).
import { readFileSync } from "node:fs";

const RANK = { allow: 0, warn: 1, deny: 2 };
const GUARDS = ["role", "pm", "done", "style"];

function emptySummary() {
  return {
    lines: 0,
    broken: 0,
    diverged: 0,
    timeout: 0,
    exception: 0,
    newDeny: 0,
    newAllow: 0,
    guard: { role: 0, pm: 0, done: 0, style: 0 },
    remote: 0,
    unresolved: 0,
    maxMs: 0,
    first: null,
    last: null,
    detail: [],
  };
}

const isRecord = (o) =>
  o !== null && typeof o === "object" && !Array.isArray(o);

function parseLine(raw) {
  try {
    const o = JSON.parse(raw);
    return isRecord(o) ? o : null;
  } catch {
    return null;
  }
}

function lineKind(o) {
  if (o.timeout === true) return "timeout";
  if (typeof o.exception === "string") return "exception";
  if (o.old in RANK && o.new in RANK) return "diverged";
  return null;
}

function noteMeta(s, o) {
  if (typeof o.ts === "string") {
    if (s.first === null || o.ts < s.first) s.first = o.ts;
    if (s.last === null || o.ts > s.last) s.last = o.ts;
  }
  if (o.guard in s.guard) s.guard[o.guard] += 1;
  if (typeof o.ms === "number" && o.ms > s.maxMs) s.maxMs = o.ms;
}

function addDiverged(s, o) {
  s.diverged += 1;
  if (RANK[o.new] === 2 && RANK[o.old] < 2) s.newDeny += 1;
  if (RANK[o.new] < RANK[o.old]) s.newAllow += 1;
  const why = String(o.new_reason ?? "");
  if (why.startsWith("remote:")) s.remote += 1;
  if (why.startsWith("unresolvable:")) s.unresolved += 1;
  s.detail.push(
    `  DIVERGED ${o.ts} ${o.guard} ${o.role} old=${o.old} new=${o.new} reason=${why} path=${o.path}`,
  );
}

function addTimeout(s, o) {
  s.timeout += 1;
  s.detail.push(
    `  TIMEOUT ${o.ts} ${o.guard} ${o.role} ms=${o.ms} shape=${o.shape} path=${o.path}`,
  );
}

function addException(s, o) {
  s.exception += 1;
  s.detail.push(
    `  EXCEPTION ${o.ts} ${o.guard} ${o.role} error=${o.exception} path=${o.path}`,
  );
}

const ADDERS = {
  diverged: addDiverged,
  timeout: addTimeout,
  exception: addException,
};

export function summarize(text) {
  const s = emptySummary();
  for (const raw of String(text).split(/\r?\n/)) {
    if (raw.trim() === "") continue;
    const o = parseLine(raw);
    const kind = o ? lineKind(o) : null;
    if (!kind) {
      s.broken += 1;
      continue;
    }
    s.lines += 1;
    noteMeta(s, o);
    ADDERS[kind](s, o);
  }
  return s;
}

export function formatReport(s) {
  const g = GUARDS.map((k) => `${k}:${s.guard[k]}`).join("/");
  const head =
    `path-shadow: window=${s.first ?? "-"}..${s.last ?? "-"} calls=na same=na ` +
    `lines=${s.lines} diverged=${s.diverged} timeout=${s.timeout} ` +
    `exception=${s.exception} new_deny=${s.newDeny} new_allow=${s.newAllow} ` +
    `guard=${g} remote=${s.remote} unresolved=${s.unresolved} ` +
    `max_ms=${s.maxMs} broken=${s.broken}`;
  return [head, ...s.detail].join("\n");
}

export function reportFromFile(logPath, readFn = readFileSync) {
  if (typeof logPath !== "string" || logPath === "") {
    return "path-shadow: no log path (pass --log <file> or set HARNESS_PATH_SHADOW_LOG)";
  }
  let text;
  try {
    text = readFn(logPath, "utf8");
  } catch (error) {
    return `path-shadow: cannot read log '${logPath}' (${error?.code ?? "error"})`;
  }
  return formatReport(summarize(text));
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/path-shadow-report.mjs");
if (invokedDirectly) {
  const i = process.argv.indexOf("--log");
  const logPath =
    i >= 0 ? process.argv[i + 1] : process.env.HARNESS_PATH_SHADOW_LOG;
  console.log(reportFromFile(logPath));
  process.exit(0);
}

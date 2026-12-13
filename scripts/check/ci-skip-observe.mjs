// HYK-368-ci-skip-observe-1 (slice 1, shadow) + HYK-368-skip-red-2-1 (slice 2,
// GATE): which test cells did the CI run SKIP, and are they in the
// hand-written CI-legitimate-skip registry? A skipped cell that is NOT in the
// registry -- or an observer that cannot tell -- turns the CI step RED.
//
// WHY: the green check a human sees at the merge button says nothing about
// cells that were skipped. A skip caused by something the job itself is
// supposed to guarantee (pwsh, gitleaks, POSIX sh) silently turns an
// enforcement cell off. This observer makes the skip names visible, as
// GitHub check-run annotations (readable anonymously), and since slice 2 it
// FAILS the step that calls it (ambient-sweep-report.mjs exits non-zero when
// this observer does) instead of only printing.
//
// WHAT IT READS: the per-run logs the canonical runner (isolated-suite-
// runner.mjs, via `npm test`) ALREADY writes inside the checkout --
// `.harness/full-runner-<N>.log` (spec reporter) and, when the serial family
// ran, `.harness/full-runner-<N>-serial.log`; the highest N wins. The runner's
// TAP file is deleted when the run ends, so the spec log is the only per-cell
// record that survives. A skipped cell is one spec line:
//   `﹣ <test name> (<ms>ms) # <reason>`   (U+FE63 symbol; `# SKIP` when no reason)
// The runner is NOT touched (no change to isolated-suite-runner.mjs).
//
// WHAT IT DECIDES (rc 1 = the calling step goes red; the closed side: whatever
// the observer cannot decide is red, never a silent zero):
//   rc 1  at least one skipped cell is NOT in the registry     -> ::error unregistered
//   rc 1  extracted skip count != the runner's own `skipped N`   -> ::error mismatch
//   rc 1  no `skipped N` summary line in the log(s)              -> ::error summary
//   rc 1  runner log directory / full-runner-<N>.log missing or unreadable,
//         registry unreadable or invalid, internal error
//                                  -> ::error "OBSERVATION UNAVAILABLE"
//   rc 0  everything else. A registry entry that matched no skipped cell this
//         run is only a ::warning (registry-unseen), never red.
//
// WHAT IT PRINTS (at most 5 annotations per run):
//   1 summary notice (counts + `step result: pass|FAIL`),
//   1 `unregistered` ERROR = EVERY skipped cell NOT in the registry, one body
//     line per cell (at most MAX_UNREGISTERED_SHOWN lines, then one
//     "N more ... not shown" line), then WHERE to add the missing entry: one
//     object appended to the `entries` array of scripts/check/ci-legit-skips.json
//     (with the shape of an existing entry) and the rule that a skip caused by
//     pwsh / gitleaks / POSIX sh missing is never registered,
//   1 `registered` notice = the same list shape for the cells the registry
//     covers (what passed as a legitimate skip is visible too),
//   1 registry-unseen WARNING, 1 cross-check ERROR (summary / mismatch).
// An annotation body has several lines; they are joined with `%0A` (the
// workflow-command data escape for a newline, with `%` -> `%25` first). An
// OBSERVATION UNAVAILABLE error names what could not be done and where to look.
//
// WHAT IT IS NOT: a check of what PASSED. It gates the skip list only; a test
// that never ran for another reason is not its business. It also cannot tell
// a legitimate skip from a hidden one by name alone (see HONEST LIMITS 2, 3).
//
// HONEST LIMITS: (1) the spec skip-line shape was captured on Node v26; CI
// pins Node 20 whose spec reporter was not run here -- the cross-check (extracted
// names vs the runner's own `skipped N` summary) is what notices a shape
// change, and since slice 2 that cross-check is RED, so a Node 20 shape that
// differs turns the CI step red (the CI run of the slice-2 change is its first
// measurement). (2) A test that silently `return`s instead of skipping is
// invisible to any log reader. (3) A skip name carries no file path: the
// registry matches by EXACT name (the whole skip name equals the whole `name`),
// so a cell is covered only by an entry that spells its name out in full; WHICH
// FILE a registered name belongs to is NOT read from the log -- a static test
// (ci-skip-observe.test.mjs) checks that each registered name is a literal test
// name in its own `file` and in no other test file. (4) The registry
// is hand-written from reading the sources and holds 25 entries: entries 1-7
// were counted at two real CI runs, entries 8-15 matched by name to CI notices
// or derived from the sources, entries 16-25 found NOT registered in one CI
// notice; a later CI run was reported (transcribed by the orchestrator, not
// measured by this change) as `25 skipped, 25 registered, 0 NOT registered`.
// (5) The number of annotations per group is a design choice, not a measured
// GitHub limit: "about 10 per step, 50 per job" comes from a GitHub community
// discussion (not from the docs), the maximum size of ONE annotation message
// was not measured here, and whether the `%0A` newlines survive into the
// anonymous REST `check-runs/<id>/annotations` `message` field is shown only
// by a CI run with this format. (6) Neither the red wording nor the exit code
// was run on Linux / Node 20 here; the CI run is the first real measurement.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LOG_DIR,
  pickLatestRunnerLogs,
  scrubName,
} from "./ci-fail-annotate.mjs";

// Lines listed inside ONE notice per group (NOT registered / registered); the
// rest is summed in a last "N more" line. Per-line text is cut to
// MAX_NAME_SHOWN + MAX_REASON_SHOWN characters, so a full notice is about
// 60 x 170 = 10 KB. (Size limit of one annotation message: see HONEST LIMITS.)
export const MAX_UNREGISTERED_SHOWN = 60;
export const MAX_REGISTERED_SHOWN = 60;
export const MAX_NAME_SHOWN = 100;
export const MAX_REASON_SHOWN = 60;
export const MAX_UNSEEN_IDS_SHOWN = 8;
export const DEFAULT_REGISTRY_PATH = fileURLToPath(
  new URL("./ci-legit-skips.json", import.meta.url),
);

const TITLE = "ci-skip-observe";
// eslint-disable-next-line no-control-regex -- stripping terminal escapes
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// spec reporter skip line: `<indent>﹣ <name> (<ms>ms)[ # <reason>]`
const SKIP_LINE_RE = /^\s*﹣ (.+?) \((\d+(?:\.\d+)?)ms\)(?: # (.*?))?\s*$/;
// fallback for a reporter that prints another symbol but still `# SKIP`
const SKIP_MARK_RE =
  /^\s*[^\s✔✖ℹ▶]\S* (.+?) \((\d+(?:\.\d+)?)ms\) # (SKIP)\s*$/;

function lastNumber(text, re) {
  const all = [...text.matchAll(re)];
  return all.length > 0 ? Number(all[all.length - 1][1]) : null;
}

// Pure: spec log text -> { skips: [{name, reason}], summarySkipped }.
// `summarySkipped` is the LAST `ℹ skipped N` (a nested child run can print an
// earlier fake summary, same reason ci-fail-annotate uses "last match").
export function extractSkips(text) {
  const clean = (typeof text === "string" ? text : "").replace(ANSI_RE, "");
  const skips = [];
  for (const line of clean.split(/\r?\n/)) {
    const m = SKIP_LINE_RE.exec(line) ?? SKIP_MARK_RE.exec(line);
    if (!m) continue;
    skips.push({ name: m[1], reason: m[3] ?? "SKIP" });
  }
  const summarySkipped =
    lastNumber(clean, /^ℹ skipped (\d+)\s*$/gm) ??
    lastNumber(clean, /^# skipped (\d+)\s*$/gm);
  return { skips, summarySkipped };
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim() !== "";
}

function isValidEntry(e) {
  return (
    Boolean(e) &&
    ["id", "name", "reason", "basis"].every((k) => isNonEmptyString(e[k]))
  );
}

// An entry that still carries the retired substring key `name_contains` and has
// no `name` is told so by name (HYK-368 exact-match slice): the same red path
// as any other invalid entry, with a reason that says what to rename.
function isOldKeyOnlyEntry(e) {
  return (
    Boolean(e) && Object.hasOwn(e, "name_contains") && !isNonEmptyString(e.name)
  );
}

// Returns an error string for the first invalid entry, or null.
function findEntryError(entries) {
  const seen = new Set();
  for (const [i, e] of entries.entries()) {
    if (isOldKeyOnlyEntry(e)) {
      return `entry #${i} still uses the retired key \`name_contains\` (substring match): rename it to \`name\` and give the cell's FULL test name`;
    }
    if (!isValidEntry(e)) {
      return `entry #${i} needs non-empty id / name / reason / basis`;
    }
    if (seen.has(e.id)) return `duplicate id ${e.id}`;
    seen.add(e.id);
  }
  return null;
}

// Reads + validates the registry. Never throws.
export function loadRegistry(path, { readFile = readFileSync } = {}) {
  let raw;
  try {
    raw = readFile(path, "utf8");
  } catch (err) {
    return { ok: false, error: `cannot read (${err?.code ?? err?.name})` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
  if (!parsed || !Array.isArray(parsed.entries)) {
    return { ok: false, error: "no `entries` array" };
  }
  const entryError = findEntryError(parsed.entries);
  if (entryError) return { ok: false, error: entryError };
  return { ok: true, entries: parsed.entries };
}

function escapeData(s) {
  return String(s)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function annotation(level, subtitle, body) {
  const title = subtitle ? `${TITLE} ${subtitle}` : TITLE;
  return `::${level} title=${title}::${escapeData(body)}`;
}
const notice = (subtitle, body) => annotation("notice", subtitle, body);
const warning = (subtitle, body) => annotation("warning", subtitle, body);
const error = (subtitle, body) => annotation("error", subtitle, body);

// Where a human looks when the observer itself is what failed (slice 2: such a
// failure is RED -- the closed side -- and the message says what to open).
const REGISTRY_REL_PATH = "scripts/check/ci-legit-skips.json";
const LOG_WHERE =
  "red on purpose: without the runner log this step cannot tell which test cells were skipped. Look at the 'check test suites' step above: the runner writes .harness/full-runner-<N>.log inside the checkout (no log = the runner did not start or died early)";
const REGISTRY_WHERE = `red on purpose: without a readable registry this step cannot tell which skips are legitimate. Open ${REGISTRY_REL_PATH}: it needs a top-level "entries" array, every entry a non-empty id / name / reason / basis, and unique ids`;
const INTERNAL_WHERE =
  "red on purpose: the skip observer itself failed. Re-run the job; if it repeats, run `node scripts/check/ci-skip-observe.mjs .harness` in the same checkout";
const CROSS_CHECK_WHERE =
  "red on purpose: the skip list cannot be trusted without the cross-check. Compare the skipped cells with the `skipped N` line at the end of .harness/full-runner-<N>.log (the 'check test suites' step above)";

// ONE red annotation + rc 1: the observer could not decide.
function unavailable(reason, where) {
  return {
    rc: 1,
    lines: [error("", `OBSERVATION UNAVAILABLE -- ${reason} -- ${where}`)],
  };
}

function readRunnerLogs(dir, { readdir, readFile }) {
  let names;
  try {
    names = readdir(dir);
  } catch {
    return {
      error: `runner log directory ${dir} is missing or unreadable`,
    };
  }
  const pick = pickLatestRunnerLogs(names);
  if (pick === null) return { error: `no full-runner-<N>.log under ${dir}` };
  const parts = [];
  for (const name of [pick.main, pick.serial]) {
    if (name === null) continue;
    try {
      parts.push(extractSkips(readFile(join(dir, name), "utf8")));
    } catch {
      return { error: `runner log ${name} is unreadable` };
    }
  }
  const summaries = parts
    .map((p) => p.summarySkipped)
    .filter((n) => n !== null);
  return {
    runNumber: pick.n,
    files: pick.serial === null ? "main" : "main+serial",
    skips: parts.flatMap((p) => p.skips),
    // null when NO log carried a summary line (cut off / other shape)
    summarySkipped:
      summaries.length === 0 ? null : summaries.reduce((a, n) => a + n, 0),
  };
}

// One body line = one skipped cell. A name / reason cannot hold a line break:
// SKIP_LINE_RE's `.` never matches CR, LF, U+2028 or U+2029, so a skip is
// extracted only from one physical line. `%` is escaped later by escapeData
// (`%` -> `%25` BEFORE the line joins become `%0A`), so a literal `%0A` typed
// inside a name stays text instead of becoming a second body line, and
// scrubName turns `::` into `: :` so a name cannot open a second workflow
// command.
function shorten(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function skipLabel(skip) {
  const name = shorten(scrubName(skip.name), MAX_NAME_SHOWN);
  const reason =
    skip.reason === "SKIP"
      ? ""
      : shorten(scrubName(skip.reason), MAX_REASON_SHOWN);
  return reason ? `${name} -- ${reason}` : name;
}

// The lines of ONE annotation for a whole group of skipped cells: a header
// line, one line per cell (at most `cap`), and a last "N more ... not shown"
// line when the group is longer than the cap. The lines are joined with "\n";
// annotation() encodes them as `%0A` (GitHub workflow-command data escaping).
function listBody(header, items, cap, moreWord) {
  const body = [header, ...items.slice(0, cap)];
  if (items.length > cap) {
    body.push(
      `${items.length - cap} more ${moreWord} skip(s) not shown (${items.length} total, ${cap} shown)`,
    );
  }
  return body;
}

// The red message for NOT-registered cells (slice 2): the header says what is
// wrong and where the fix goes, the cells follow, and the last lines show the
// shape of ONE entry and the rule that decides whether a cell may be
// registered at all.
function unregisteredError(unregistered) {
  const header = `NOT-registered skipped cells (${unregistered.length}) -- add ONE entry per cell to the \`entries\` array of ${REGISTRY_REL_PATH} (append an object after the last entry), or fix the cause of the skip:`;
  return error(
    "unregistered",
    [
      ...listBody(
        header,
        unregistered.map(skipLabel),
        MAX_UNREGISTERED_SHOWN,
        "NOT-registered",
      ),
      'Entry shape (copy an existing entry of that file): {"id": "<unique-short-id>", "name": "<the FULL cell name above, character for character>", "file": "<test file path>", "reason": "...", "basis": "...", "why_ci_cannot": "...", "recheck_when": "..."}',
      "Register ONLY a skip the CI job structurally cannot avoid. A skip caused by pwsh, gitleaks or POSIX sh missing is NOT registrable: the job guarantees those, so such a skip means the job itself broke -- fix the job.",
    ].join("\n"),
  );
}

function registeredNotice(registered) {
  return notice(
    "registered",
    listBody(
      `registered skipped cells (${registered.length}):`,
      registered.map((skip) => `[${skip.id}] ${skipLabel(skip)}`),
      MAX_REGISTERED_SHOWN,
      "registered",
    ).join("\n"),
  );
}

// Splits the skipped cells into registered (with the matching entry id) and
// NOT registered; `unseen` = registry entries that matched no skipped cell.
function classifySkips(skips, entries) {
  const registered = [];
  const unregistered = [];
  const matchedIds = new Set();
  for (const skip of skips) {
    // EXACT match: the whole skip name equals the whole registered `name`
    // (no substring, no case folding, no trimming).
    const hit = entries.find((e) => skip.name === e.name);
    if (hit) {
      registered.push({ ...skip, id: hit.id });
      matchedIds.add(hit.id);
    } else {
      unregistered.push(skip);
    }
  }
  const unseen = entries.filter((e) => !matchedIds.has(e.id));
  return { registered, unregistered, unseen };
}

function unseenWarning(unseen) {
  const shown = unseen.slice(0, MAX_UNSEEN_IDS_SHOWN).map((e) => e.id);
  const more =
    unseen.length > shown.length
      ? ` (+${unseen.length - shown.length} more)`
      : "";
  return warning(
    "registry-unseen",
    `${unseen.length} registry ${unseen.length === 1 ? "entry" : "entries"} matched no skipped cell this run: ${shown.join(", ")}${more}`,
  );
}

// The cross-check against the runner's own `skipped N` is part of the
// verdict: a count that cannot be confirmed means the extraction may have
// missed a skipped cell, so the closed side is red. Returns the ::error line,
// or null when the extracted count equals the runner's summary.
function crossCheckError(run) {
  if (run.summarySkipped === null) {
    return error(
      "summary",
      `no 'skipped N' summary line in the runner log(s) -- extracted count cannot be cross-checked (log cut off, or the reporter shape differs) -- ${CROSS_CHECK_WHERE}`,
    );
  }
  if (run.summarySkipped !== run.skips.length) {
    return error(
      "mismatch",
      `extracted ${run.skips.length} skip name(s) but the runner summary says skipped=${run.summarySkipped} -- some skipped cell was not extracted (shape differs? suite-level skip?) -- ${CROSS_CHECK_WHERE}`,
    );
  }
  return null;
}

function buildLines({ run, entries }) {
  const { registered, unregistered, unseen } = classifySkips(
    run.skips,
    entries,
  );
  const crossCheck = crossCheckError(run);
  const red = unregistered.length > 0 || crossCheck !== null;
  const lines = [
    notice(
      "",
      `run ${run.runNumber} [${run.files}]: ${run.skips.length} skipped · ${registered.length} registered · ${unregistered.length} NOT registered · ${unseen.length} registry ${unseen.length === 1 ? "entry" : "entries"} unseen · step result: ${red ? "FAIL" : "pass"}`,
    ),
  ];
  if (unregistered.length > 0) lines.push(unregisteredError(unregistered));
  if (registered.length > 0) lines.push(registeredNotice(registered));
  if (unseen.length > 0) lines.push(unseenWarning(unseen));
  if (crossCheck !== null) lines.push(crossCheck);
  return { rc: red ? 1 : 0, lines };
}

// Pure-ish core. Returns { rc, lines }: rc 1 = the calling step must go red
// (NOT-registered skip, failed cross-check, or an observer that could not
// decide); rc 0 = nothing to fail. Every input problem is an "OBSERVATION
// UNAVAILABLE" error line, never a thrown error or a silent zero.
export function observeSkips({
  dir = DEFAULT_LOG_DIR,
  registryPath = DEFAULT_REGISTRY_PATH,
  readdir = readdirSync,
  readFile = readFileSync,
} = {}) {
  try {
    const registry = loadRegistry(registryPath, { readFile });
    if (!registry.ok) {
      return unavailable(
        `registry ${registryPath} unreadable or invalid: ${registry.error}`,
        REGISTRY_WHERE,
      );
    }
    const run = readRunnerLogs(dir, { readdir, readFile });
    if (run.error) return unavailable(run.error, LOG_WHERE);
    return buildLines({ run, entries: registry.entries });
  } catch (err) {
    return unavailable(
      `internal error (${err?.name ?? "Error"})`,
      INTERNAL_WHERE,
    );
  }
}

// CLI body. Returns the verdict's rc (1 = red, 0 = pass). A closed stdout
// does not change the verdict.
export function runObserveCli(
  argv,
  {
    readdir = readdirSync,
    readFile = readFileSync,
    write = (s) => process.stdout.write(s),
  } = {},
) {
  const { rc, lines } = observeSkips({
    dir: argv[0] || DEFAULT_LOG_DIR,
    registryPath: argv[1] || DEFAULT_REGISTRY_PATH,
    readdir,
    readFile,
  });
  try {
    write(`${lines.join("\n")}\n`);
  } catch {
    // stdout closed: nothing left to report to; the verdict's rc still counts
  }
  return rc;
}

const invokedDirectly =
  process.argv[1] &&
  fileURLToPath(import.meta.url).replace(/\\/g, "/") ===
    process.argv[1].replace(/\\/g, "/");
if (invokedDirectly) {
  process.exitCode = runObserveCli(process.argv.slice(2));
}

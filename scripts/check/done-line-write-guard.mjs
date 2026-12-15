// HYK-186 2R §2 -- PreToolUse hook wiring `finalize-done.mjs` (built 1R) to
// the point workers actually complete their work: it blocks the Edit/Write/
// MultiEdit path from EVER introducing a `>>> DONE:` line into a `.harness/
// <role>.md` result file, and points the worker at
// `node scripts/relay/finalize-done.mjs <role> <harnessDir>` instead. This
// is the missing "결선" -- finalize-done.mjs existed since 1R but nothing
// called it (완료조건2's own text names this exact repo pattern: "장치는
// 있는데 아무것도 안 한다").
//
// ★신뢰 경계 (A) 판단 (coder-task.md §2-4): the CONSUMER side
// (relay-handshake.mjs's DONE_RE/parseKstTimestamp) is left completely
// untouched by this change -- it still accepts a hand-written `>>> DONE:`
// line exactly as before. Narrowing the consumer to "machine-only" would
// stop today's relay from recognizing ANY result file not written through
// this specific hook (every other repo/worktree in this harness that
// doesn't have this hook installed, every REVIEW/VERIFY round on a codex
// seat where this Claude-specific hook cannot even run) -- that is
// precisely the outage §2-4 warns against. So this round narrows only the
// PRODUCER side (this repo's own Claude Code sessions, via this hook), and
// only when the hook is actually installed (docs/harness-init.md) -- a
// worker in a session without it installed, or a codex seat, still
// falls back to hand-writing DONE, which the consumer still honors.
//
// Same install mechanism as role-guard.mjs (docs/harness-init.md 뒷단):
// added to `.claude/settings.local.json`'s PreToolUse hooks list by the
// harness-init installer, matched on tool_name in WRITE_TOOLS.

import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { normalizeToRepoRelative } from "./path-normalize.mjs";

// HYK-512 slice 2b (ENFORCE; owner ruling 1720 section 1): the shared location
// judgement of role-guard 2a / 2a-2 (resolveOutside = path-identity's
// resolveForEnforce behind the same time budget, unlocalCause, dotDotFolds,
// foldBudget) is read through ONE module handle, loaded lazily inside try/catch
// like path-identity below: a copy of this file without role-guard.mjs keeps
// loading, and a write that carries a `>>> DONE:` line while the judgement is
// unavailable is refused as "module-unavailable" (rule B), never let through.
let guardApi = null;
try {
  guardApi = await import("./role-guard.mjs");
} catch {
  guardApi = null;
}

// HYK-512 slice 2b round 2 (review 1R P1-1): the consumer (relay-handshake.mjs)
// does not read the raw text, it reads the text AFTER maskQuotedMarkerRegions
// (reject-streak.mjs), and that masking turns every character of an HTML comment
// that is not `\n` into a space -- a lone CR / U+2028 / U+2029 inside a comment is a
// line break in the raw text and none after the masking, so two raw lines become
// ONE line for the consumer while this hook's DONE regex (a line break stops `.`)
// saw two. The same masking function is loaded lazily here, exactly like
// role-guard.mjs above, and the DONE regex is put to BOTH texts (the raw one and the
// masked one): a hit in either is "a DONE line" -- a union that can only refuse
// more than the raw reading did. Without the module (missing, throws, no export)
// `wideShowsDoneLine` below stands in for the masked reading.
let maskApi = null;
try {
  maskApi = await import("./reject-streak.mjs");
} catch {
  maskApi = null;
}

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);
// Matches relay-handshake.mjs's own DONE_RE shape (column-0 anchored,
// case-insensitive keyword) -- this hook must recognize exactly the line
// the consumer recognizes, no looser and no stricter, or a worker could
// slip a DONE-shaped-but-not-quite line past this guard while the consumer
// still accepts it (or vice versa: this guard blocking something the
// consumer would have ignored anyway, a false block). Put to the raw text AND
// to the masked text the consumer reads (see textShowsDoneLine).
const DONE_LINE_RE = /^>>>\s*DONE:.*@/im;
// Stand-in for the masked reading when the masking module cannot be used. The
// masking only ever replaces characters (all but `\n`) by spaces, so a line the
// consumer takes is, in the RAW text, a line start `>>>`, then anything, then
// `DONE:`, then anything but `\n` (a blanked CR / U+2028 / U+2029 sits there), then
// `@` (regex: /^>>>[\s\S]*?DONE:[^\n]*@/im). It takes every text the consumer takes
// (a superset, by construction -- not by sampling) and also some it does not (a
// `>>>` line, later a `DONE:` and an `@` on one line; a comment-looking text in
// inline code). Written as a walk over the lines after the first `>>>` line start
// (the earliest start is the most permissive one), so its time is linear in the
// text. The ruling asked for a text with the line breaks folded to `\n`: that text
// shows nothing the raw text does not (`.` stops at every kind of line break alike
// and `\s` takes them all), so it would change no verdict.
function wideShowsDoneLine(text) {
  const head = /^>>>/m.exec(text);
  if (head === null) return false;
  for (const line of text.slice(head.index + 3).split("\n")) {
    const at = line.search(/done:/i);
    if (at !== -1 && line.includes("@", at + 5)) return true;
  }
  return false;
}
// The masking is not free (about 5 ms for 25 KB, 130 ms for 250 KB, seconds for a
// megabyte of comments): a text above this size is read by wideShowsDoneLine instead
// (never narrower than the consumer; it can refuse more).
const MASK_TEXT_LIMIT = 128 * 1024;

// The text the consumer reads: the same function, the same single argument.
// null = no usable masking module (the caller reads wideShowsDoneLine instead).
function maskedReading(text) {
  if (typeof maskApi?.maskQuotedMarkerRegions === "function") {
    try {
      const masked = maskApi.maskQuotedMarkerRegions(text);
      if (typeof masked === "string") return masked;
    } catch {
      // no usable masking: the stand-in decides
    }
  }
  return null;
}

// True when the DONE regex hits the raw text or the masked text. The masking only
// ever blanks characters, so a text without `>>>` cannot show a DONE line in
// either reading (and the masking, which is not free, is skipped for it).
function textShowsDoneLine(text) {
  if (DONE_LINE_RE.test(text)) return true;
  if (!text.includes(">>>")) return false;
  const masked = text.length <= MASK_TEXT_LIMIT ? maskedReading(text) : null;
  if (masked !== null) return DONE_LINE_RE.test(masked);
  return wideShowsDoneLine(text);
}
// Result files this hook regulates: .harness/<role>.md (NOT *-task.md --
// those are ORCH-owned and role-guard.mjs already blocks CODER from
// touching them; this hook only ever fires on the worker's OWN result
// file, whichever role wrote it).
const RESULT_FILE_RE = /^\.harness\/(coder|review|verify)\.md$/i;
// The same three files by identity (dev+ino): another name for one of them
// (hard link, short name, junction) is that result file whatever its spelling.
const RESULT_FILES = [
  ".harness/coder.md",
  ".harness/review.md",
  ".harness/verify.md",
];

function repoRoot() {
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf8",
    }).trim();
  } catch {
    return process.cwd();
  }
}

function extractNewContent(toolInput) {
  const t = toolInput ?? {};
  // Write: whole-file content. Edit: new_string (the replacement text
  // alone -- if the DONE line is being newly introduced by this edit, it
  // will appear in new_string; a pre-existing DONE line elsewhere in the
  // file that this edit doesn't touch is not this hook's concern, since it
  // was already written through some prior call this hook already saw).
  // MultiEdit: an `edits` array, each with its own new_string.
  if (typeof t.content === "string") return t.content;
  if (typeof t.new_string === "string") return t.new_string;
  if (Array.isArray(t.edits)) {
    return t.edits
      .map((e) => (typeof e?.new_string === "string" ? e.new_string : ""))
      .join("\n");
  }
  return "";
}

// The sentence a person reads when a hand-written DONE line is refused.
function blockedHandWrite(relative) {
  const role = relative.match(RESULT_FILE_RE)[1];
  return `done-line-write-guard: hand-writing '>>> DONE:' into '${relative}' is blocked -- caller-supplied timestamps are not accepted for this producer (완료조건2). Run 'node scripts/relay/finalize-done.mjs ${role} .harness' instead; it stamps the machine clock and appends the line for you. Write the rest of '${relative}' first (report body, no DONE line), then call finalize-done.mjs as your LAST step.`;
}

// rule A: the spelling really is a result file (`why` = inside | member:<file>;
// `via` = dot-dot when the fold of a `..` after a prefix head showed it).
function refuseAlias(filePath, entry, ms, via) {
  const shown = via === "" ? entry.why : `${entry.why}, ${via}`;
  return {
    ok: false,
    reason: `${blockedHandWrite(entry.relative)} -- HYK-512 2b: '${filePath}' is another spelling of the result file '${entry.relative}' (${shown})`,
    enforce: { rule: "A", cause: entry.why, ms },
  };
}

// rule B: the real location of the spelling is not known (`cause` = the word a
// person reads: remote / unresolvable:<r> / noncanonical:<r> / timeout /
// module-unavailable / dot-dot:<cause>).
function refuseUnknownLocation(filePath, cause, ms) {
  const hint =
    typeof guardApi?.ENFORCE_HINT === "string" ? guardApi.ENFORCE_HINT : "";
  return {
    ok: false,
    reason: `done-line-write-guard: this write to '${filePath}' carries a '>>> DONE:' line and its real location is not known to be outside the result files (${cause}) -- hand-writing '>>> DONE:' is blocked (caller-supplied timestamps are not accepted for this producer, 완료조건2). Run 'node scripts/relay/finalize-done.mjs <role> .harness' instead and write the rest of the result file without a DONE line; ${hint} (HYK-512 2b · 판정 1720 §1)`,
    enforce: { rule: "B", cause, ms },
  };
}

// One answer of the resolver -> { refusal } | { spent }. `via` = "" for the
// spelling as received, "dot-dot" for the text Node's own fold makes of it
// (2a-2): the words of 2a for a time-out / a module that is not there, the
// resolver's own word otherwise (prefixed with `dot-dot:` for the second reading).
function readAnswer(found, filePath, spentMs, via) {
  if (found === null) {
    return {
      refusal: refuseUnknownLocation(filePath, "module-unavailable", spentMs),
    };
  }
  const used = spentMs + (Number(found.ms) || 0);
  if (found.timedOut) {
    return { refusal: refuseUnknownLocation(filePath, "timeout", used) };
  }
  const hit = (Array.isArray(found.inside) ? found.inside : []).find((e) =>
    RESULT_FILE_RE.test(e.relative),
  );
  if (hit) return { refusal: refuseAlias(filePath, hit, used, via) };
  const unlocal = guardApi.unlocalCause(found);
  if (unlocal !== null) {
    const cause = via === "" ? unlocal : `${via}:${unlocal}`;
    return { refusal: refuseUnknownLocation(filePath, cause, used) };
  }
  return { spent: used };
}

// Rule A and rule B for a write that carries a DONE line and that the letters
// call "not a result file" / "outside the repo". Same two readings as role-guard
// 2a / 2a-2: the spelling as received, then (windows) the text Node's own fold
// makes of a `..` after a prefix head. null = nothing says it is a result file
// and the location is known: keep the old verdict. Every role gets the same
// answer (this hook has no role rule).
function judgeLocation({ filePath, root, identity, identityOptions }) {
  if (typeof guardApi?.resolveOutside !== "function") {
    return refuseUnknownLocation(filePath, "module-unavailable", 0);
  }
  const options = {
    ...identityOptions,
    protectedFiles: identityOptions?.protectedFiles ?? RESULT_FILES,
  };
  const first = readAnswer(
    guardApi.resolveOutside({
      filePath,
      root,
      identity,
      identityOptions: options,
    }),
    filePath,
    0,
    "",
  );
  if (first.refusal) return first.refusal;
  const folds = guardApi.dotDotFolds(
    filePath,
    identityOptions?.platform ?? process.platform,
  );
  if (folds === null) return null;
  if (folds.undeterminable) {
    return refuseUnknownLocation(filePath, "dot-dot:fold-unknown", first.spent);
  }
  let spent = first.spent;
  for (const text of folds.texts) {
    const read = readAnswer(
      guardApi.resolveOutside({
        filePath: text,
        root,
        identity,
        identityOptions: {
          ...options,
          budgetMs: Math.max(0, guardApi.foldBudget(identityOptions) - spent),
        },
      }),
      filePath,
      spent,
      "dot-dot",
    );
    if (read.refusal) return read.refusal;
    spent = read.spent;
  }
  return null;
}

// checkDoneLineWrite({filePath, toolInput, repoRoot}) -> {ok, reason}
// `identity` / `identityOptions` are test seams of the HYK-512 2b location
// judgement (a stand-in for the path-identity module / injected clock, stat,
// platform): the hook CLI passes neither, and there is no environment switch.
// Only a write whose new text carries a DONE line is ever looked up by location:
// every write without one keeps the old verdict and the old words, untouched.
export function checkDoneLineWrite({
  filePath,
  toolInput,
  repoRoot: root,
  identity,
  identityOptions,
}) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    return { ok: true, reason: "done-line-write-guard: no file path provided" };
  }
  const newContent = extractNewContent(toolInput);
  const carriesDoneLine = textShowsDoneLine(newContent);
  const { relative, insideRepo } = normalizeToRepoRelative(filePath, root);
  if (!insideRepo || !RESULT_FILE_RE.test(relative)) {
    // The letters say "not a result file". With a DONE line in the text, the real
    // location decides (2b); without one there is nothing to refuse.
    const notRegulated = {
      ok: true,
      reason: insideRepo
        ? `done-line-write-guard: '${relative}' is not a regulated result file`
        : `done-line-write-guard: '${filePath}' is outside the repo root; not regulated`,
    };
    if (!carriesDoneLine) return notRegulated;
    return (
      judgeLocation({ filePath, root, identity, identityOptions }) ??
      notRegulated
    );
  }
  if (!carriesDoneLine) {
    return {
      ok: true,
      reason: `done-line-write-guard: no '>>> DONE:' line in this write to '${relative}'`,
    };
  }
  return { ok: false, reason: blockedHandWrite(relative) };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/done-line-write-guard.mjs");
if (invokedDirectly) {
  let raw = "";
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    // no stdin -- raw stays ""
  }

  let hookInput;
  try {
    hookInput = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  const toolName = hookInput.tool_name;
  if (!WRITE_TOOLS.has(toolName)) {
    process.exit(0);
  }

  const toolInput = hookInput.tool_input || {};
  const filePath = toolInput.file_path;
  if (!filePath) {
    process.exit(0);
  }

  const root = repoRoot();
  const result = checkDoneLineWrite({ filePath, toolInput, repoRoot: root });
  // HYK-512 slice 1 (shadow): verdict above is final; compute-only + record.
  // Loaded lazily inside try/catch (a missing/broken module never reaches the
  // hook result; copies of this file without it keep working).
  try {
    if (process.env.HARNESS_PATH_SHADOW_LOG) {
      const { shadowRecord } = await import("./path-identity.mjs");
      shadowRecord({
        guard: "done",
        role: process.env.HARNESS_ROLE,
        tool: toolName,
        rawPath: filePath,
        root,
        oldVerdict: result.ok ? "allow" : "deny",
        decide: (p) =>
          checkDoneLineWrite({ filePath: p, toolInput, repoRoot: root }).ok
            ? "allow"
            : "deny",
      });
    }
  } catch {
    // shadow side only: never reaches the hook result.
  }
  if (result.ok) {
    process.exit(0);
  }
  console.error(result.reason);
  process.exit(2);
}

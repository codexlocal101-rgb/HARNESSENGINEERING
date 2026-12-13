// abs-path-literal-guard: finds absolute-path literals that point OUTSIDE this
// repository and flow into a filesystem / child-process call (HYK-476).
//
// Motivation (HYK-476, design doc docs/HYK-476-abs-path-inventory.md): a test
// that reads a "live worktree" absolute path (e.g. a `const ROOT =
// "C:\\Users\\...\\hyk442-blocked-door-1\\.harness\\coder.md"` that later feeds
// `readFileSync(ROOT)`) passes on the developer machine and ENOENTs on CI. The
// existing 1b grep (`C:\\Users\\`, a single-backslash pattern) could not even
// see that incident line (JS source writes the backslash twice).
//
// Classes (design doc section 7-2):
//   V1  an absolute-path literal is used DIRECTLY in the same call expression
//       as a node:fs / node:child_process call (any argument), or is the value
//       of a `cwd:` property.                                       -> violation
//   V2  `const X = <abs literal>` (or a path-building expression over it) and,
//       later in the SAME file, X is an argument of such a call or the value
//       of `cwd:` (the original incident shape).                    -> violation
//   V3  an absolute-path literal that does not flow into such a call (synthetic
//       input, comparison constant).                                -> COUNTED ONLY
//   V4  a literal inside a comment.                                 -> ignored
//
// Exception marker (same line, or the line directly above):
//   // abs-path-ok(<kind>): <reason, at least 10 characters>
//   kind is one of synthetic | frozen-fixture | env-gated | production-default.
//   An empty reason, a too-short reason or an unknown kind is itself a
//   violation (a bare marker must not silence the guard). A well-formed marker
//   with no literal on its line / the next line is reported as a stale-marker
//   WARNING.
//
// Modes: `--mode staged` / `--mode ci --base-sha <sha>` (changed files only)
// and `--mode full` (every tracked *.mjs/*.cjs/*.js, prints a count table).
// The changed-file list is built HERE with `git diff -z` (HYK-476 B-2): the
// shared quality-check.resolveChangedFiles reads the quoted, non -z output, so
// a non-ASCII file name arrives as `"\355\225..."` and would silently miss the
// `.mjs` filter -- with a red guard that would be a bypass.
//
// `--report-only` prints one `::warning file=..,line=..::` per finding plus one
// `::notice::` summary and exits 0 by itself -- also on an internal error (that
// case prints a `::warning` and still exits 0). Without `--report-only` any
// violation, any unreadable file and any internal error (changed-file list not
// obtainable, parse failure) exits 1 and prints one `::error file=..,line=..::`
// per violation (what flowed where + the two ways to fix it) plus one summary
// `::error` (HYK-476 B-2, ruling 1420 section 1). CI wires the changed-files
// scan WITHOUT `--report-only` (red) and the full scan WITH it (notice only).
//
// HONEST LIMITS (deliberately a text-level, single-file analysis):
//   - What this guard CANNOT see (docs/enforcement-known-gaps.md gap#118): a
//     `let` constant that is re-assigned, an imported / re-named binding of
//     another module's constant, a namespace import under another name
//     (`import * as x from "node:fs"; x.readFileSync(..)` is not matched), a
//     dynamic `import()` / `createRequire`, a glob helper that opens files
//     (`globSync`), a path split over several literals, and any flow that
//     reaches the filesystem inside ANOTHER function (the remaining
//     partial-count-report default is of that kind).
//   - A marker's REASON is checked only for kind and length; whether the reason
//     is TRUE is not visible to the guard (a human review has to read it).
//   - Flow is tracked only inside ONE file, by identifier NAME (no scoping):
//     a constant handed to another module, imported from another file, built
//     from an environment variable / os.homedir(), or used by a helper that
//     itself touches the filesystem is NOT seen (the design doc's remaining
//     real-reader line, scripts/supervisor/partial-count-report.mjs, is of that
//     kind).
//   - A name collision (a parameter named like a flagged constant) can produce
//     a false V2; a path split over several literals can produce a miss.
//   - Block comments are never markers; only `// abs-path-ok(...)` lines are.
//   - Template literals are scanned by their static parts; `${...}` parts are
//     opaque placeholders.
//   - In `--report-only` an internal error is reported as a warning and the
//     process still exits 0 (that is what keeps a CI step from turning red),
//     so a broken guard is visible only as that warning. A failure to even LOAD
//     this file (syntax error, file missing) is not swallowed by any code here
//     and makes node exit non-zero.
//   - The guard's own source and test are excluded (exact two paths) because
//     their job is to contain synthetic violating text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export const MARKER_KINDS = Object.freeze([
  "synthetic",
  "frozen-fixture",
  "env-gated",
  "production-default",
]);
export const MARKER_MIN_REASON_LENGTH = 10;

const TARGET_EXT_RE = /\.(mjs|cjs|js)$/;

export const SELF_EXCLUDED_FILES = new Set([
  "scripts/check/abs-path-literal-guard.mjs",
  "scripts/check/abs-path-literal-guard.test.mjs",
]);

// One regex for the backslash-1, backslash-2 and slash spellings: the literal's
// VALUE is decoded first (a JS `\\` becomes one `\`), then a single separator
// character is expected. `C:/Users/`, `C:\Users\`, `orca/workspaces`,
// `orca\workspaces`, and any `/Users/` (e.g. `/mnt/c/Users/`).
export const ABS_PATH_RE =
  /(?:[A-Za-z]:[\\/][Uu]sers[\\/]|[Oo]rca[\\/]workspaces|\/Users\/)/;

// Cheap pre-check: an absolute-path literal needs the raw text "Users" or
// "workspaces"; a marker needs "abs-path-ok".
const CANDIDATE_RE = /users|workspaces|abs-path-ok/i;

// ---------------------------------------------------------------------------
// tokenizer: strings / comments / template literals / regex literals
// ---------------------------------------------------------------------------

const REGEX_PRECEDING_WORDS = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "instanceof",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
]);
const REGEX_PRECEDING_PUNCT = "(,=:[!&|?{};+-*%<>~^";
const SPACE_CHARS = new Set([" ", "\t", "\n", "\r"]);

function isIdentChar(code) {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36 ||
    code > 127
  );
}

const SIMPLE_ESCAPES = new Set(["\\", "/", "'", '"', "`"]);

// Decodes the escape sequences that matter for path detection. Unknown escapes
// keep their backslash on purpose (`"C:\Users\x"` is not a real Windows path in
// JS, but a conservative reading still flags it).
export function decodeLiteral(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (ch !== "\\" || next === undefined) {
      out += ch;
    } else if (SIMPLE_ESCAPES.has(next)) {
      out += next;
      i++;
    } else {
      out += "\\";
    }
  }
  return out;
}

// Single pass over the source. `masked` has the same length as the source:
// comments -> spaces, string / template / regex interiors -> "_" (code and
// `${...}` code are kept), so call / paren / identifier scanning cannot be
// fooled by text.
class Scanner {
  constructor(source) {
    this.source = source;
    this.n = source.length;
    this.masked = source.split("");
    this.strings = []; // { start, end, value } -- value = decoded static text
    this.lineComments = []; // { start, line, text } -- `//` comments only
    this.lineStarts = [0];
    for (let i = 0; i < this.n; i++) {
      if (source.charCodeAt(i) === 10) this.lineStarts.push(i + 1);
    }
    this.prevSig = ""; // last significant token: a punctuation char or a word
  }

  lineOf(index) {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  blank(from, to, fill) {
    for (let k = from; k < to; k++) {
      const c = this.source.charCodeAt(k);
      if (c !== 10 && c !== 13) this.masked[k] = fill;
    }
  }

  // `i` is the opening quote. An unterminated quote ends at end of line.
  scanQuoted(i) {
    const { source, n } = this;
    const quote = source[i];
    let j = i + 1;
    while (j < n && source[j] !== quote && source[j] !== "\n") {
      j += source[j] === "\\" ? 2 : 1;
    }
    const closed = j < n && source[j] === quote;
    const end = closed ? j + 1 : j;
    const stop = Math.min(j, n);
    this.strings.push({
      start: i,
      end,
      value: decodeLiteral(source.slice(i + 1, stop)),
    });
    this.blank(i + 1, stop, "_");
    return end;
  }

  // `i` is the opening backtick; `${...}` parts are scanned as code.
  scanTemplate(i) {
    const { source, n } = this;
    let j = i + 1;
    let staticText = "";
    let staticFrom = j;
    while (j < n && source[j] !== "`") {
      if (source[j] === "\\") {
        staticText += source.slice(j, j + 2);
        j += 2;
      } else if (source[j] === "$" && source[j + 1] === "{") {
        this.blank(staticFrom, j, "_");
        staticText += "\u0000";
        j = this.scanCode(j + 2, true);
        staticFrom = j;
      } else {
        staticText += source[j];
        j++;
      }
    }
    this.blank(staticFrom, Math.min(j, n), "_");
    const end = j < n ? j + 1 : j;
    this.strings.push({ start: i, end, value: decodeLiteral(staticText) });
    return end;
  }

  regexAllowed() {
    const p = this.prevSig;
    if (p === "") return true;
    if (p.length === 1 && !isIdentChar(p.charCodeAt(0))) {
      return REGEX_PRECEDING_PUNCT.includes(p);
    }
    return REGEX_PRECEDING_WORDS.has(p);
  }

  // `i` is the opening slash. Returns the index after the literal, or -1 (a
  // regex literal never spans lines here).
  scanRegex(i) {
    const { source, n } = this;
    let j = i + 1;
    let inClass = false;
    while (j < n) {
      const ch = source[j];
      if (ch === "\n") return -1;
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "/" && !inClass) break;
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      j++;
    }
    if (j >= n) return -1;
    this.blank(i + 1, j, "_");
    return j + 1;
  }

  scanLineComment(i) {
    let eol = this.source.indexOf("\n", i);
    if (eol === -1) eol = this.n;
    const text = this.source.slice(i + 2, eol).replace(/\r$/, "");
    this.lineComments.push({ start: i, line: this.lineOf(i), text });
    this.blank(i, eol, " ");
    return eol;
  }

  scanBlockComment(i) {
    let close = this.source.indexOf("*/", i + 2);
    close = close === -1 ? this.n : close + 2;
    this.blank(i, close, " ");
    return close;
  }

  // A slash is a comment, a regex literal or a division sign.
  scanSlash(i) {
    const next = this.source[i + 1];
    if (next === "/") return this.scanLineComment(i);
    if (next === "*") return this.scanBlockComment(i);
    if (this.regexAllowed()) {
      const end = this.scanRegex(i);
      if (end !== -1) {
        this.prevSig = "/re/";
        return end;
      }
    }
    this.prevSig = "/";
    return i + 1;
  }

  scanWord(i) {
    let j = i + 1;
    while (j < this.n && isIdentChar(this.source.charCodeAt(j))) j++;
    this.prevSig = this.source.slice(i, j);
    return j;
  }

  // Returns the index after a comment / string / template / regex / word that
  // starts at `i`, or -1 when `i` is a plain punctuation character.
  scanSpecial(i) {
    const ch = this.source[i];
    if (ch === "/") return this.scanSlash(i);
    if (ch === "'" || ch === '"') {
      const end = this.scanQuoted(i);
      this.prevSig = ch;
      return end;
    }
    if (ch === "`") {
      const end = this.scanTemplate(i);
      this.prevSig = ch;
      return end;
    }
    if (isIdentChar(this.source.charCodeAt(i))) return this.scanWord(i);
    return -1;
  }

  // Scans code from `i`. With `stopAtBrace` it returns the index after the `}`
  // that closes the enclosing `${`.
  scanCode(i, stopAtBrace) {
    let depth = 0;
    while (i < this.n) {
      const special = this.scanSpecial(i);
      if (special !== -1) {
        i = special;
        continue;
      }
      const ch = this.source[i];
      if (ch === "}" && depth === 0 && stopAtBrace) return i + 1;
      if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      if (!SPACE_CHARS.has(ch)) this.prevSig = ch;
      i++;
    }
    return i;
  }
}

// Returns { masked, strings, lineComments, lineStarts, lineOf }.
export function tokenize(source) {
  const scanner = new Scanner(source);
  scanner.scanCode(0, false);
  return {
    masked: scanner.masked.join(""),
    strings: scanner.strings,
    lineComments: scanner.lineComments,
    lineStarts: scanner.lineStarts,
    lineOf: (index) => scanner.lineOf(index),
  };
}

// ---------------------------------------------------------------------------
// markers
// ---------------------------------------------------------------------------

const MARKER_HEAD_RE = /^\s*abs-path-ok\b/;
const MARKER_FULL_RE = /^\s*abs-path-ok\(([^)]*)\)\s*:\s*(.*?)\s*$/;

function markerProblem(match, kind, reason) {
  if (!match) {
    return "malformed marker (expected `abs-path-ok(<kind>): <reason>`)";
  }
  if (!MARKER_KINDS.includes(kind)) return `unknown kind "${kind}"`;
  if (reason.length === 0) return "empty reason";
  const length = [...reason].length;
  if (length < MARKER_MIN_REASON_LENGTH) {
    return `reason too short (${length} < ${MARKER_MIN_REASON_LENGTH})`;
  }
  return null;
}

export function parseMarker(comment) {
  if (!MARKER_HEAD_RE.test(comment.text)) return null;
  const m = comment.text.match(MARKER_FULL_RE);
  const kind = m ? m[1].trim() : "";
  const reason = m ? m[2] : "";
  const problem = markerProblem(m, kind, reason);
  return { line: comment.line, kind, reason, valid: problem === null, problem };
}

function collectMarkers(lineComments) {
  const markers = [];
  for (const c of lineComments) {
    const marker = parseMarker(c);
    if (marker) markers.push(marker);
  }
  const coveredLines = new Set();
  for (const mk of markers) {
    if (mk.valid) {
      coveredLines.add(mk.line);
      coveredLines.add(mk.line + 1);
    }
  }
  return { markers, coveredLines };
}

// ---------------------------------------------------------------------------
// call / cwd / binding scanning (on the masked text)
// ---------------------------------------------------------------------------

const FS_NAMES =
  "(?:access|appendFile|chmod|chown|copyFile|cp|createReadStream|createWriteStream|exists|lstat|mkdir|mkdtemp|open|opendir|readdir|readFile|readlink|realpath|rename|rm|rmdir|stat|symlink|truncate|unlink|utimes|watch|watchFile|writeFile)(?:Sync)?";
const CHILD_NAMES =
  "(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)";
const CALL_NAMES = `(?:${FS_NAMES}|${CHILD_NAMES}|require)`;
const BARE_CALL_RE = new RegExp(`(?<![\\w$.])(${CALL_NAMES})\\s*\\(`, "g");
const QUALIFIED_CALL_RE = new RegExp(
  `(?<![\\w$.])(?:fs|fsp|fsPromises|promises|child_process|childProcess|cp|nodeFs)\\s*\\.\\s*(?:promises\\s*\\.\\s*)?(${CALL_NAMES})\\s*\\(`,
  "g",
);
const CHDIR_RE = /(?<![\w$.])process\s*\.\s*(chdir)\s*\(/g;
const CWD_KEY_RE = /(?<![\w$])cwd\s*:/g;
const BINDING_RE = /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g;
const WRITE_ONLY_FIRST_ARG_RE = /^(?:writeFile|appendFile)(?:Sync)?$/;
// An initializer that is itself a path-building call (propagation only goes
// through these, aliases and template / concatenation expressions -- never
// through an object / array literal or an arbitrary function result).
const PATH_FN_START_RE =
  /^\s*(?:path\s*\.\s*(?:posix\s*\.\s*|win32\s*\.\s*)?)?(?:join|resolve|normalize|dirname|relative|format)\s*\(/;
const FUNCTION_INIT_RE =
  /^\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/;

// Index just after the `)` matching the `(` at openIdx (masked text), or -1.
function matchParen(masked, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    const c = masked[i];
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

// End of an expression that starts at `start` (masked text): a `;` or `,` at
// depth 0, or a closing bracket that has no opener inside the expression.
function expressionEnd(masked, start) {
  let depth = 0;
  const limit = Math.min(masked.length, start + 4000);
  for (let i = start; i < limit; i++) {
    const c = masked[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
    } else if ((c === ";" || c === ",") && depth === 0) return i;
  }
  return limit;
}

function identifierRegex(name) {
  const escaped = name.replace(/[$]/g, "\\$");
  return new RegExp(`(?<![\\w$.])${escaped}(?![\\w$])`, "g");
}

// `{ name: value }` / `, name: value` -- the identifier is a property KEY, not
// a use of the constant of the same name.
function isObjectKey(masked, index, length) {
  let after = index + length;
  while (after < masked.length && /\s/.test(masked[after])) after++;
  if (masked[after] !== ":") return false;
  let before = index - 1;
  while (before >= 0 && /\s/.test(masked[before])) before--;
  return before >= 0 && (masked[before] === "{" || masked[before] === ",");
}

function snippetOf(source, lineStarts, line) {
  const from = lineStarts[line - 1];
  const to = line < lineStarts.length ? lineStarts[line] - 1 : source.length;
  return source.slice(from, to).trim().slice(0, 120);
}

// A write call's later arguments are file CONTENT, not a path: only its first
// argument is a path candidate. Every other call contributes all its arguments.
function addCallRegion(regions, masked, name, open) {
  const close = matchParen(masked, open);
  if (close === -1) return;
  let to = close - 1;
  if (WRITE_ONLY_FIRST_ARG_RE.test(name)) {
    to = Math.min(to, expressionEnd(masked, open + 1));
  }
  regions.push({ from: open + 1, to });
}

// Argument regions of fs / child_process calls and `cwd:` value regions.
function collectRegions(masked) {
  const regions = [];
  let m;
  BARE_CALL_RE.lastIndex = 0;
  while ((m = BARE_CALL_RE.exec(masked)) !== null) {
    // Bare calls must not be method/function DEFINITIONS (`function stat(`).
    const before = masked.slice(Math.max(0, m.index - 12), m.index);
    if (/function\s*\*?\s*$/.test(before)) continue;
    addCallRegion(regions, masked, m[1], m.index + m[0].length - 1);
  }
  for (const re of [QUALIFIED_CALL_RE, CHDIR_RE]) {
    re.lastIndex = 0;
    while ((m = re.exec(masked)) !== null) {
      addCallRegion(regions, masked, m[1], m.index + m[0].length - 1);
    }
  }
  CWD_KEY_RE.lastIndex = 0;
  while ((m = CWD_KEY_RE.exec(masked)) !== null) {
    const from = m.index + m[0].length;
    regions.push({ from, to: expressionEnd(masked, from) });
  }
  return regions;
}

function inAnyRegion(regions, index) {
  return regions.some((r) => index >= r.from && index < r.to);
}

// ---------------------------------------------------------------------------
// V2: constants bound to an absolute-path literal
// ---------------------------------------------------------------------------

function collectBindings(masked, lineOf) {
  const bindings = [];
  BINDING_RE.lastIndex = 0;
  let m;
  while ((m = BINDING_RE.exec(masked)) !== null) {
    const from = m.index + m[0].length;
    bindings.push({
      name: m[1],
      from,
      to: expressionEnd(masked, from),
      line: lineOf(m.index),
    });
  }
  return bindings;
}

// name -> { defLine, tokenStarts }. A literal that is already a V1 hit is a call
// argument, so the constant it is bound to holds the call's RESULT, not a path:
// it does not seed taint.
function seedTaint(masked, bindings, absTokens, v1Tokens) {
  const tainted = new Map();
  for (const b of bindings) {
    if (FUNCTION_INIT_RE.test(masked.slice(b.from, b.to))) continue;
    const inside = absTokens.filter(
      (t) => t.start >= b.from && t.start < b.to && !v1Tokens.has(t),
    );
    if (inside.length > 0) {
      tainted.set(b.name, {
        defLine: b.line,
        tokenStarts: new Set(inside.map((t) => t.start)),
      });
    }
  }
  return tainted;
}

// The tainted constant whose name an initializer text builds on, when that
// initializer is itself path-building (alias, template / concatenation, or a
// path function call).
function taintSourceOf(text, tainted) {
  if (FUNCTION_INIT_RE.test(text) || /^\s*[{[]/.test(text)) return null;
  if (text.includes("(") && !PATH_FN_START_RE.test(text)) return null;
  for (const [name, info] of tainted) {
    if (identifierRegex(name).test(text)) return info;
  }
  return null;
}

// One-step-at-a-time propagation to a fixed point (bounded by the number of
// bindings).
function propagateTaint(masked, bindings, tainted) {
  for (let round = 0; round < bindings.length; round++) {
    let changed = false;
    for (const b of bindings) {
      if (tainted.has(b.name)) continue;
      const info = taintSourceOf(masked.slice(b.from, b.to), tainted);
      if (!info) continue;
      tainted.set(b.name, {
        defLine: info.defLine,
        tokenStarts: info.tokenStarts,
      });
      changed = true;
    }
    if (!changed) break;
  }
}

// Uses of tainted constants inside call / cwd regions.
function findV2Uses(masked, regions, tainted, lineOf) {
  const uses = [];
  const seen = new Set();
  const flowing = new Set();
  for (const [name, info] of tainted) {
    const re = identifierRegex(name);
    for (const r of regions) {
      const text = masked.slice(r.from, r.to);
      re.lastIndex = 0;
      let um;
      while ((um = re.exec(text)) !== null) {
        const index = r.from + um.index;
        if (seen.has(index) || isObjectKey(masked, index, name.length))
          continue;
        seen.add(index);
        uses.push({ name, index, line: lineOf(index), defLine: info.defLine });
        for (const ts of info.tokenStarts) flowing.add(ts);
      }
    }
  }
  return { uses, flowing };
}

// ---------------------------------------------------------------------------
// findings
// ---------------------------------------------------------------------------

const KIND_ORDER = ["V1", "V2", "V3", "marker-invalid", "stale-marker"];

function tokenFindings(absTokens, v1Tokens, flowing, lineOf, isCovered) {
  const findings = [];
  for (const t of absTokens) {
    const line = lineOf(t.start);
    if (v1Tokens.has(t)) {
      findings.push({
        kind: "V1",
        line,
        covered: isCovered(line),
        detail:
          "absolute-path literal used directly in a fs / child_process call or cwd:",
      });
    } else if (!flowing.has(t.start)) {
      findings.push({
        kind: "V3",
        line,
        covered: false,
        detail:
          "absolute-path literal that does not flow into a fs / child_process call (counted only)",
      });
    }
  }
  return findings;
}

function useFindings(uses, isCovered) {
  return uses.map((u) => ({
    kind: "V2",
    line: u.line,
    identifier: u.name,
    defLine: u.defLine,
    covered: isCovered(u.line, u.defLine),
    detail: `constant ${u.name} (absolute-path literal, line ${u.defLine}) flows into a fs / child_process call or cwd:`,
  }));
}

function markerFindings(markers, literalLines) {
  const findings = [];
  for (const mk of markers) {
    if (!mk.valid) {
      findings.push({
        kind: "marker-invalid",
        line: mk.line,
        covered: false,
        detail: `invalid abs-path-ok marker: ${mk.problem}`,
      });
    } else if (!literalLines.has(mk.line) && !literalLines.has(mk.line + 1)) {
      findings.push({
        kind: "stale-marker",
        line: mk.line,
        covered: false,
        detail: `abs-path-ok(${mk.kind}) marker with no absolute-path literal on its line or the next line`,
      });
    }
  }
  return findings;
}

function emptyCounts() {
  return {
    v1: 0,
    v2: 0,
    v3: 0,
    markersValid: 0,
    markersInvalid: 0,
    markersStale: 0,
    violations: 0,
  };
}

const COUNT_KEY = {
  V1: "v1",
  V2: "v2",
  V3: "v3",
  "marker-invalid": "markersInvalid",
  "stale-marker": "markersStale",
};

function isViolationFinding(f) {
  return (
    ((f.kind === "V1" || f.kind === "V2") && !f.covered) ||
    f.kind === "marker-invalid"
  );
}

function summarize(findings, markers) {
  const counts = emptyCounts();
  for (const f of findings) {
    counts[COUNT_KEY[f.kind]]++;
    if (isViolationFinding(f)) counts.violations++;
  }
  counts.markersValid = markers.filter((m) => m.valid).length;
  return counts;
}

// Returns { findings, markers, counts }.
//   findings[]  { kind: "V1"|"V2"|"V3"|"marker-invalid"|"stale-marker",
//                 line, identifier?, defLine?, covered, detail, snippet }
// A V1/V2 finding covered by a valid marker keeps covered=true and is not
// counted as a violation.
export function scanSource(source) {
  if (!CANDIDATE_RE.test(source)) {
    return { findings: [], markers: [], counts: emptyCounts() };
  }
  const { masked, strings, lineComments, lineStarts, lineOf } =
    tokenize(source);
  const absTokens = strings
    .filter((s) => ABS_PATH_RE.test(s.value))
    .sort((a, b) => a.start - b.start);
  const { markers, coveredLines } = collectMarkers(lineComments);
  const regions = collectRegions(masked);
  const v1Tokens = new Set(
    absTokens.filter((t) => inAnyRegion(regions, t.start)),
  );
  const bindings = collectBindings(masked, lineOf);
  const tainted = seedTaint(masked, bindings, absTokens, v1Tokens);
  propagateTaint(masked, bindings, tainted);
  const { uses, flowing } = findV2Uses(masked, regions, tainted, lineOf);

  const isCovered = (...lines) => lines.some((l) => coveredLines.has(l));
  // Lines that carry a literal, a flowing use or a flowing constant's
  // declaration: the neighbourhood a marker has to sit in to not be stale.
  const literalLines = new Set([
    ...absTokens.map((t) => lineOf(t.start)),
    ...uses.map((u) => u.line),
    ...[...tainted.values()].map((info) => info.defLine),
  ]);
  const findings = [
    ...tokenFindings(absTokens, v1Tokens, flowing, lineOf, isCovered),
    ...useFindings(uses, isCovered),
    ...markerFindings(markers, literalLines),
  ];
  findings.sort(
    (a, b) =>
      a.line - b.line ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );
  for (const f of findings) f.snippet = snippetOf(source, lineStarts, f.line);
  return { findings, markers, counts: summarize(findings, markers) };
}

// ---------------------------------------------------------------------------
// file set + report
// ---------------------------------------------------------------------------

function defaultReadFileText(cwd, file) {
  return readFileSync(join(cwd, file), "utf8");
}

function defaultReadBlobText({ cwd, file, mode }) {
  const ref = mode === "ci" ? `HEAD:${file}` : `:${file}`;
  return execFileSync("git", ["cat-file", "blob", ref], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function defaultListTracked(cwd) {
  const out = execFileSync("git", ["ls-files", "-z"], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split("\0").filter((f) => f.length > 0);
}

// A push event's `before` SHA is all zeros on the first push of a branch: not a
// usable base, so it is treated like a missing one (fail-closed).
const NULL_SHA_RE = /^0+$/;

// Parses `git diff -z --name-status` output: NUL-separated tokens, one status
// token then one path (two for a rename / copy -- the NEW path is scanned). A
// deleted row (the diff filter already drops it) is skipped: there is nothing
// left to read. A malformed run throws, and the caller turns that into a
// fail-closed result instead of scanning a guess.
export function parseNameStatusZ(out) {
  const tokens = String(out).split("\0");
  const files = [];
  let i = 0;
  while (i < tokens.length) {
    const status = tokens[i++];
    if (status === "") continue;
    const arity = /^[RC]/.test(status) ? 2 : 1;
    const paths = tokens.slice(i, i + arity);
    i += arity;
    if (paths.length < arity || paths.some((p) => p === "")) {
      throw new Error(
        `malformed git diff -z output near status ${JSON.stringify(status)}`,
      );
    }
    if (status[0] !== "D") files.push(paths[paths.length - 1]);
  }
  return files;
}

// The changed-file list for `ci` (base...HEAD) and `staged` (index vs HEAD),
// built with `-z` so a file name is never quoted or octal-escaped. Same filter
// as the shared resolver (`--diff-filter=ACMR`: no deletions).
export function resolveChangedFilesZ({ cwd, mode, baseSha, gitDiff } = {}) {
  const diff =
    gitDiff ??
    ((args) =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }));
  let args;
  let label;
  if (mode === "ci") {
    if (!baseSha || NULL_SHA_RE.test(baseSha)) {
      return {
        ok: false,
        reason:
          `CI base SHA missing or null (got ${JSON.stringify(baseSha)}) -- ` +
          `fail-closed. A misconfigured workflow must not pass by treating ` +
          `"no base" as "no changes."`,
      };
    }
    args = [
      "diff",
      "-z",
      "--name-status",
      "--diff-filter=ACMR",
      `${baseSha}...HEAD`,
    ];
    label = `git diff against base SHA ${baseSha}`;
  } else if (mode === "staged") {
    args = ["diff", "--cached", "-z", "--name-status", "--diff-filter=ACMR"];
    label = "git diff --cached";
  } else {
    return {
      ok: false,
      reason: `unknown mode ${JSON.stringify(mode)} (expected "staged" or "ci")`,
    };
  }
  try {
    return { ok: true, files: parseNameStatusZ(diff(args)) };
  } catch (err) {
    return {
      ok: false,
      reason: `${label} failed -- fail-closed (${err.message})`,
    };
  }
}

// Chooses the files to scan and how to read each one. Returns
// { ok:true, targets, readText } or { ok:false, error }.
function selectTargets(options) {
  const { cwd, mode, baseSha, files, gitDiff } = options;
  const readFileText = options.readFileText ?? defaultReadFileText;
  const readBlobText = options.readBlobText ?? defaultReadBlobText;
  const listTracked = options.listTracked ?? defaultListTracked;
  if (files) {
    return { ok: true, targets: files, readText: (f) => readFileText(cwd, f) };
  }
  if (mode === "full") {
    try {
      const targets = listTracked(cwd);
      return { ok: true, targets, readText: (f) => readFileText(cwd, f) };
    } catch (err) {
      return {
        ok: false,
        error: `failed to list tracked files (${err.message})`,
      };
    }
  }
  if (mode === "staged" || mode === "ci") {
    const changed = resolveChangedFilesZ({ cwd, mode, baseSha, gitDiff });
    if (!changed.ok) return { ok: false, error: changed.reason };
    return {
      ok: true,
      targets: changed.files,
      readText: (f) => readBlobText({ cwd, file: f, mode }),
    };
  }
  return {
    ok: false,
    error: `unknown mode ${JSON.stringify(mode)} (expected staged, ci or full)`,
  };
}

function emptyTotals(files) {
  return { files, ...emptyCounts() };
}

function addCounts(totals, counts) {
  for (const key of Object.keys(emptyCounts())) totals[key] += counts[key];
}

// Scans every target. Per-file problems become `errors` entries, never throws.
function scanTargets(scanned, readText) {
  const perFile = [];
  const errors = [];
  const totals = emptyTotals(scanned.length);
  for (const file of scanned) {
    let result;
    try {
      result = scanSource(readText(file));
    } catch (err) {
      errors.push({ file, error: `failed to read or scan (${err.message})` });
      continue;
    }
    if (result.findings.length === 0 && result.markers.length === 0) continue;
    perFile.push({ file, ...result });
    addCounts(totals, result.counts);
  }
  return { perFile, errors, totals };
}

// Runs the guard over the selected file set. Resolves to
// { ok:false, error } when the file set cannot be chosen.
export async function runAbsPathLiteralGuard(options = {}) {
  const selected = selectTargets(options);
  if (!selected.ok) return selected;
  const scanned = selected.targets.filter(
    (f) => TARGET_EXT_RE.test(f) && !SELF_EXCLUDED_FILES.has(f),
  );
  const { perFile, errors, totals } = scanTargets(scanned, selected.readText);
  return {
    ok: true,
    mode: options.mode,
    scanned: scanned.length,
    perFile,
    errors,
    totals,
  };
}

export function escapeData(s) {
  return String(s)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

export function escapeProperty(s) {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

const WARNING_CAPS = { full: 20, ci: 50, staged: 50 };

function internalErrorLine(message) {
  return `::warning title=abs-path-literal-guard::internal error -- ${escapeData(message)} (report-only: exit 0, the job result is not changed)`;
}

// Findings worth printing: violations and warnings, plus read errors.
function reportableOf(result) {
  const reportable = [];
  for (const entry of result.perFile) {
    for (const f of entry.findings) {
      const isViolation = isViolationFinding(f);
      if (isViolation || f.kind === "stale-marker") {
        reportable.push({ file: entry.file, f, isViolation });
      }
    }
  }
  for (const e of result.errors) {
    reportable.push({
      file: e.file,
      f: { kind: "read-error", line: 1, detail: e.error },
      isViolation: true,
    });
  }
  return reportable;
}

function summaryOf(result, mode) {
  const t = result.totals;
  return (
    `mode=${mode} files=${result.scanned} V1=${t.v1} V2=${t.v2} V3=${t.v3} ` +
    `markers(valid=${t.markersValid} invalid=${t.markersInvalid} stale=${t.markersStale}) ` +
    `violations=${t.violations} errors=${result.errors.length}`
  );
}

function reportOnlyLines(reportable, summary, mode) {
  const cap = WARNING_CAPS[mode] ?? 50;
  const shown = reportable.slice(0, cap);
  const lines = shown.map(
    (r) =>
      `::warning file=${escapeProperty(r.file)},line=${r.f.line},title=abs-path-literal-guard ${r.f.kind}::${escapeData(r.f.detail)}`,
  );
  const more = reportable.length - shown.length;
  const tail = more > 0 ? ` (+${more} more not shown)` : "";
  lines.push(
    `::notice title=abs-path-literal-guard (report-only)::${escapeData(summary)}${tail} -- report only, the job result is not changed`,
  );
  return lines;
}

// ---- the red (non --report-only) wording -----------------------------------
// One human-readable `::error` per violation: file + line as annotation
// properties, the message says WHAT flowed WHERE, WHY that is a problem and the
// TWO ways to fix it. A summary `::error` says why the step is red at all.
const GAP_DOC = "docs/enforcement-known-gaps.md gap#118";

function fixTwoWays() {
  return (
    "Fix it one of two ways: " +
    "(1) replace the literal with a SYNTHETIC root (a temp folder, or a path the test builds itself) so no real path is reached; " +
    "or (2) if it really never reaches a real path (or this production default must be this value), put " +
    "`// abs-path-ok(<kind>): <reason, 10+ characters>` on this line or the line directly above -- " +
    `kind = ${MARKER_KINDS.join(" | ")}; the reason says WHY it never reaches a real path / why the default must be this value.`
  );
}

function violationMessage(f) {
  const why =
    "Why red: a path that exists only on one machine passes there and fails (ENOENT) on CI.";
  if (f.kind === "marker-invalid") {
    return (
      `${f.detail}. A bare or malformed marker does not silence the guard. ` +
      `Fix the marker: kind must be one of ${MARKER_KINDS.join(" | ")} and the reason needs ${MARKER_MIN_REASON_LENGTH}+ characters saying WHY the literal never reaches a real path.`
    );
  }
  if (f.kind === "read-error") {
    return (
      `${f.detail}. The guard could not read or scan this changed file, so it cannot vouch for it. ` +
      "Fix the file (or the checkout) and re-run."
    );
  }
  return `${f.detail}. ${why} ${fixTwoWays()}`;
}

function failureLines(reportable, summary, mode) {
  const cap = WARNING_CAPS[mode] ?? 50;
  const violations = reportable.filter((r) => r.isViolation);
  const shown = violations.slice(0, cap);
  const lines = shown.map(
    (r) =>
      `::error file=${escapeProperty(r.file)},line=${r.f.line},title=abs-path-literal-guard ${r.f.kind}::${escapeData(violationMessage(r.f))}`,
  );
  for (const r of reportable.filter((x) => !x.isViolation)) {
    lines.push(
      `::warning file=${escapeProperty(r.file)},line=${r.f.line},title=abs-path-literal-guard ${r.f.kind}::${escapeData(r.f.detail)}`,
    );
  }
  const more = violations.length - shown.length;
  const tail = more > 0 ? ` (+${more} more not shown)` : "";
  lines.push(
    `::error title=abs-path-literal-guard::${violations.length} violation(s) in the files this change touched${tail} -- an absolute path outside this repository flows into a file read / write or a child process, or an abs-path-ok marker is invalid. ` +
      "This step is RED on purpose (HYK-476 B-2): fix each ::error line above (synthetic root, or a marker with a real reason). " +
      `The full-repository scan stays notice-only. What the guard cannot see, and why: ${GAP_DOC}. ${escapeData(summary)}`,
  );
  return lines;
}

function internalErrorFailLine(message) {
  return (
    `::error title=abs-path-literal-guard::internal error -- ${escapeData(message)} -- fail-closed: ` +
    "the guard could not finish, so this changed-files step is RED instead of silently passing. " +
    `Usual causes: the base commit is not in the checkout (check the base SHA the workflow passes and the checkout depth) or the guard itself broke. See ${GAP_DOC}.`
  );
}

// Turns a run result into output lines and an exit code. Every line goes to
// stdout (workflow commands are read from there).
export function formatReport(result, { reportOnly = false, mode = "ci" } = {}) {
  if (!result.ok) {
    if (reportOnly) {
      return {
        lines: [internalErrorLine(result.error)],
        exitCode: 0,
        stream: "stdout",
      };
    }
    return {
      lines: [internalErrorFailLine(result.error)],
      exitCode: 1,
      stream: "stdout",
    };
  }
  const reportable = reportableOf(result);
  const summary = summaryOf(result, mode);
  if (reportOnly) {
    return {
      lines: reportOnlyLines(reportable, summary, mode),
      exitCode: 0,
      stream: "stdout",
    };
  }
  if (reportable.some((r) => r.isViolation)) {
    return {
      lines: failureLines(reportable, summary, mode),
      exitCode: 1,
      stream: "stdout",
    };
  }
  const lines = reportable.map(
    (r) =>
      `::warning file=${escapeProperty(r.file)},line=${r.f.line},title=abs-path-literal-guard ${r.f.kind}::${escapeData(r.f.detail)}`,
  );
  lines.push(`abs-path-literal-guard: ${summary}`);
  return { lines, exitCode: 0, stream: "stdout" };
}

export function parseArgs(argv) {
  const out = {
    mode: "staged",
    baseSha: process.env.QUALITY_BASE_SHA,
    cwd: undefined,
    reportOnly: false,
  };
  const valueOf = { "--mode": "mode", "--base-sha": "baseSha", "--cwd": "cwd" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--report-only") out.reportOnly = true;
    else if (valueOf[argv[i]]) out[valueOf[argv[i]]] = argv[++i];
  }
  return out;
}

function defaultRepoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return process.cwd();
  }
}

// Whole CLI behaviour, returns the exit code. In report-only mode nothing can
// make it return non-zero: argument problems, git failures and thrown errors
// all become a `::warning` line.
export async function runCli(
  argv,
  {
    out = (l) => console.log(l),
    err = (l) => console.error(l),
    run = runAbsPathLiteralGuard,
  } = {},
) {
  const reportOnly = argv.includes("--report-only");
  try {
    const args = parseArgs(argv);
    const cwd = args.cwd ?? defaultRepoRoot();
    const result = await run({ cwd, mode: args.mode, baseSha: args.baseSha });
    const report = formatReport(result, { reportOnly, mode: args.mode });
    for (const l of report.lines) (report.stream === "stderr" ? err : out)(l);
    return report.exitCode;
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    if (reportOnly) {
      out(internalErrorLine(message));
      return 0;
    }
    out(internalErrorFailLine(message));
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/abs-path-literal-guard.mjs");
if (invokedDirectly) {
  process.exitCode = await runCli(process.argv.slice(2));
}

// abs-path-literal-guard.test.mjs -- HYK-476 slice A + B-1 + B-2.
//
// Synthetic inputs only: source text held in strings, and throw-away git
// repositories under os.tmpdir(). The real repository's full-scan values are
// NEVER asserted here (they are recorded in the round's result file). B-2: the
// changed-files scan is red (exit 1 + `::error` lines), the full scan stays
// report-only. Absolute-path text is assembled from parts so this file itself
// carries no absolute-path literal.
//
// Child processes: only `node <guard>` and `git` -- there is no child
// `node --test` here, so no reporter / Node-version dependent output is read.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import {
  MARKER_KINDS,
  SELF_EXCLUDED_FILES,
  escapeData,
  escapeProperty,
  formatReport,
  parseNameStatusZ,
  resolveChangedFilesZ,
  runCli,
  scanSource,
} from "./abs-path-literal-guard.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(dirname(HERE));
const GUARD = join(HERE, "abs-path-literal-guard.mjs");
const ENFORCE_YML = join(REPO_ROOT, ".github", "workflows", "enforce.yml");

// ---- synthetic text builders ------------------------------------------------
const BS = String.fromCharCode(92); // one backslash character
const DRIVE = ["C", ":"].join("");
const winPath = (...p) => [DRIVE, "Users", "Synthetic", ...p].join(BS);
const slashPath = (...p) => [DRIVE, "Users", "Synthetic", ...p].join("/");
// JSON.stringify yields the JS-escaped source spelling (backslashes doubled).
const lit = (s) => JSON.stringify(s);
const src = (...lines) => lines.join("\n");

const FORMS = [
  ["backslash x2 (JS-escaped source spelling)", lit(winPath("a.md"))],
  ["slash", lit(slashPath("a.md"))],
  ["orca/workspaces", lit(["data", "orca", "workspaces", "x"].join("/"))],
  ["/Users/ (mnt style)", lit(["", "mnt", "c", "Users", "x"].join("/"))],
  ["backslash x1 (String.raw)", "String.raw`" + winPath("a.md") + "`"],
];

function summary(result) {
  return result.findings.map(
    (f) => `${f.kind}@${f.line}${f.covered ? "*" : ""}`,
  );
}

// ---- V1 ---------------------------------------------------------------------
describe("V1 -- literal used directly in a fs / child_process call or cwd:", () => {
  for (const [name, L] of FORMS) {
    test(`readFileSync(<${name}>) is one uncovered V1`, () => {
      const r = scanSource(src(`readFileSync(${L}, "utf8");`));
      assert.deepEqual(summary(r), ["V1@1"]);
      assert.equal(r.counts.violations, 1);
    });
  }

  test("original incident shape: JS-escaped constant read through readFileSync (V2, line of the use)", () => {
    const incident = lit(
      [
        DRIVE,
        "Users",
        "Synthetic",
        "orca",
        "workspaces",
        "HARNESS",
        "hyk442-blocked-door-1",
        ".harness",
        "coder.md",
      ].join(BS),
    );
    const r = scanSource(
      src(
        'import { readFileSync } from "node:fs";',
        `const ROOT = ${incident};`,
        'const text = readFileSync(ROOT, "utf8");',
      ),
    );
    assert.deepEqual(summary(r), ["V2@3"]);
    assert.equal(r.findings[0].identifier, "ROOT");
    assert.equal(r.findings[0].defLine, 2);
    assert.equal(r.counts.v3, 0);
  });
});

describe("V1 -- nested literals, call kinds and non-path arguments", () => {
  test("a literal nested inside join() inside the call is still V1", () => {
    const r = scanSource(
      src(`const t = readFileSync(join(${lit(slashPath("x"))}, "a.md"));`),
    );
    assert.deepEqual(summary(r), ["V1@1"]);
  });

  for (const [callName, build] of [
    ["existsSync", (L) => `existsSync(${L});`],
    [
      "fs.promises.readFile (qualified)",
      (L) => `await fs.promises.readFile(${L});`,
    ],
    [
      "spawnSync cwd: literal",
      (L) => `spawnSync("git", ["status"], { cwd: ${L} });`,
    ],
    [
      "execFileSync cwd: literal",
      (L) => `execFileSync("git", [], { cwd: ${L} });`,
    ],
    ["process.chdir", (L) => `process.chdir(${L});`],
    ["require", (L) => `const m = require(${L});`],
    ["cwd: literal outside any call", (L) => `const opts = { cwd: ${L} };`],
  ]) {
    test(`${callName} with a literal is V1`, () => {
      const r = scanSource(src(build(lit(slashPath("p")))));
      assert.equal(r.counts.v1, 1, JSON.stringify(summary(r)));
      assert.equal(r.counts.violations, 1);
    });
  }

  test("a write call's CONTENT argument is not a path: writeFileSync(file, <literal>) is V3, not V1", () => {
    const r = scanSource(
      src(`writeFileSync(file, ${lit(winPath("p") + ">")});`),
    );
    assert.deepEqual(summary(r), ["V3@1"]);
    assert.equal(r.counts.violations, 0);
  });

  test("a write call's FIRST argument is a path: writeFileSync(<literal>, data) is V1", () => {
    const r = scanSource(src(`writeFileSync(${lit(slashPath("p"))}, data);`));
    assert.deepEqual(summary(r), ["V1@1"]);
  });

  test("regex .exec(<literal>) is not a child_process call (V3)", () => {
    const r = scanSource(
      src(`const m = pattern.exec(${lit(slashPath("p"))});`),
    );
    assert.deepEqual(summary(r), ["V3@1"]);
  });
});

// ---- V2 ---------------------------------------------------------------------
describe("V2 -- a constant bound to a literal flows into such a call in the same file", () => {
  const L = lit(slashPath("root"));
  test("const X = <literal>; existsSync(X) is V2", () => {
    const r = scanSource(src(`const X = ${L};`, "existsSync(X);"));
    assert.deepEqual(summary(r), ["V2@2"]);
    assert.equal(r.counts.v3, 0);
  });
  test("every use is one finding (3 uses -> V2 x3)", () => {
    const r = scanSource(
      src(`const X = ${L};`, "statSync(X);", "readdirSync(X);", "rmSync(X);"),
    );
    assert.deepEqual(summary(r), ["V2@2", "V2@3", "V2@4"]);
  });
  test("propagates through join() and a template literal (one fixed-point chain)", () => {
    const r = scanSource(
      src(
        `const A = ${L};`,
        'const B = join(A, "sub");',
        "const C = `${B}/leaf`;",
        "readFileSync(C);",
      ),
    );
    assert.deepEqual(summary(r), ["V2@4"]);
    assert.equal(r.findings[0].identifier, "C");
    assert.equal(r.findings[0].defLine, 1);
  });
  test("alias const B = A flows", () => {
    const r = scanSource(
      src(`const A = ${L};`, "const B = A;", "lstatSync(B);"),
    );
    assert.deepEqual(summary(r), ["V2@3"]);
  });
  test("cwd: X flows (the value of a cwd: property)", () => {
    const r = scanSource(
      src(`const X = ${L};`, 'spawnSync("git", ["status"], { cwd: X });'),
    );
    assert.deepEqual(summary(r), ["V2@2"]);
  });
  test("a constant that never reaches such a call is V3 (counted only)", () => {
    const r = scanSource(
      src(`const X = ${L};`, "console.log(X);", "assert.equal(f(X), 1);"),
    );
    assert.deepEqual(summary(r), ["V3@1"]);
    assert.equal(r.counts.violations, 0);
  });
  test("an object KEY with the same name is not a use", () => {
    const r = scanSource(
      src(`const X = ${L};`, "readFileSync(path, { X: 1 });"),
    );
    assert.deepEqual(summary(r), ["V3@1"]);
  });
  test("documented limit: a constant wrapped in an object literal is NOT followed", () => {
    const r = scanSource(
      src(`const X = ${L};`, "const o = { p: X };", "readFileSync(o.p);"),
    );
    assert.deepEqual(summary(r), ["V3@1"]);
  });
  test("a call RESULT bound to a name is not tainted by the literal inside the call (V1 only)", () => {
    const r = scanSource(
      src(`const text = readFileSync(${L});`, "writeFileSync(out, text);"),
    );
    assert.deepEqual(summary(r), ["V1@1"]);
  });
});

// ---- V3 / V4 ----------------------------------------------------------------
describe("V3 counted only / V4 comments ignored", () => {
  test("V3: synthetic data literals are counted, never violations", () => {
    const r = scanSource(
      src(
        `const a = ${lit(slashPath("a"))};`,
        `const o = { worktreePath: ${lit(winPath("b"))} };`,
        `assert.equal(f(), ${lit(slashPath("c"))});`,
      ),
    );
    assert.equal(r.counts.v3, 3);
    assert.equal(r.counts.v1 + r.counts.v2, 0);
    assert.equal(r.counts.violations, 0);
  });
  test("V4: a line comment holding a whole violating call is ignored", () => {
    const r = scanSource(src(`// readFileSync(${lit(slashPath("a"))});`));
    assert.deepEqual(summary(r), []);
  });
  test("V4: block comments (single and multi line) are ignored and keep line numbers", () => {
    const r = scanSource(
      src(
        "/*",
        ` readFileSync(${lit(slashPath("a"))});`,
        "*/",
        `readFileSync(${lit(slashPath("b"))});`,
      ),
    );
    assert.deepEqual(summary(r), ["V1@4"]);
  });
  test("V4: a trailing comment after real code is ignored", () => {
    const r = scanSource(src(`existsSync(p); // ${slashPath("x")}`));
    assert.deepEqual(summary(r), []);
  });
  test("a `//` inside a string does not start a comment", () => {
    const r = scanSource(
      src(`const u = "http://host/x"; readFileSync(${lit(slashPath("a"))});`),
    );
    assert.deepEqual(summary(r), ["V1@1"]);
  });
  test("a quote inside a regex literal does not swallow the rest of the file", () => {
    const r = scanSource(
      src("const re = /[\"']/g;", `readFileSync(${lit(slashPath("a"))});`),
    );
    assert.deepEqual(summary(r), ["V1@2"]);
  });
  test("a template literal's static part is scanned, its ${} part is code", () => {
    const r = scanSource(
      src("readFileSync(`" + slashPath("x") + "/${name}.md`);"),
    );
    assert.deepEqual(summary(r), ["V1@1"]);
  });
  test("a file with no candidate text returns zeros", () => {
    const r = scanSource(src("export const a = 1;"));
    assert.deepEqual(r.findings, []);
    assert.equal(r.counts.violations, 0);
  });
});

// ---- exception marker -------------------------------------------------------
describe("exception marker // abs-path-ok(<kind>): <reason>", () => {
  const L = lit(slashPath("m"));
  const REASON = "synthetic fixture path never touched";
  test("the four kinds are exactly the ruled set", () => {
    assert.deepEqual(
      [...MARKER_KINDS],
      ["synthetic", "frozen-fixture", "env-gated", "production-default"],
    );
  });
  for (const kind of [
    "synthetic",
    "frozen-fixture",
    "env-gated",
    "production-default",
  ]) {
    test(`kind ${kind}: same-line marker covers a V1`, () => {
      const r = scanSource(
        src(`readFileSync(${L}); // abs-path-ok(${kind}): ${REASON}`),
      );
      assert.deepEqual(summary(r), ["V1@1*"]);
      assert.equal(r.counts.violations, 0);
      assert.equal(r.counts.markersValid, 1);
    });
  }
  test("marker on the line directly above covers the next line", () => {
    const r = scanSource(
      src(`// abs-path-ok(synthetic): ${REASON}`, `readFileSync(${L});`),
    );
    assert.deepEqual(summary(r), ["V1@2*"]);
    assert.equal(r.counts.violations, 0);
  });
  test("a marker two lines above does NOT cover (and is stale)", () => {
    const r = scanSource(
      src(`// abs-path-ok(synthetic): ${REASON}`, "", `readFileSync(${L});`),
    );
    assert.deepEqual(summary(r), ["stale-marker@1", "V1@3"]);
    assert.equal(r.counts.violations, 1);
  });
  test("a V2 is covered by a marker at the use line or at the definition line", () => {
    const atDef = scanSource(
      src(
        `const X = ${L}; // abs-path-ok(frozen-fixture): ${REASON}`,
        "statSync(X);",
      ),
    );
    assert.deepEqual(summary(atDef), ["V2@2*"]);
    const atUse = scanSource(
      src(
        `const X = ${L};`,
        `statSync(X); // abs-path-ok(env-gated): ${REASON}`,
      ),
    );
    assert.deepEqual(summary(atUse), ["V2@2*"]);
  });
});

describe("exception marker -- invalid and stale forms", () => {
  const L = lit(slashPath("m"));
  const REASON = "synthetic fixture path never touched";
  test("empty reason is a violation, and the literal stays uncovered", () => {
    const r = scanSource(src(`readFileSync(${L}); // abs-path-ok(synthetic):`));
    assert.deepEqual(summary(r), ["V1@1", "marker-invalid@1"]);
    assert.equal(r.counts.violations, 2);
    assert.match(r.findings[1].detail, /empty reason/);
  });
  test("a reason of 9 characters is too short; 10 characters passes", () => {
    const short = scanSource(
      src(`readFileSync(${L}); // abs-path-ok(synthetic): ${"x".repeat(9)}`),
    );
    assert.equal(short.counts.markersInvalid, 1);
    assert.match(
      short.findings.find((f) => f.kind === "marker-invalid").detail,
      /too short/,
    );
    assert.equal(short.counts.violations, 2);
    const ok = scanSource(
      src(`readFileSync(${L}); // abs-path-ok(synthetic): ${"x".repeat(10)}`),
    );
    assert.equal(ok.counts.markersInvalid, 0);
    assert.equal(ok.counts.violations, 0);
  });
  test("an unknown kind is a violation", () => {
    const r = scanSource(
      src(`readFileSync(${L}); // abs-path-ok(whatever): ${REASON}`),
    );
    assert.equal(r.counts.markersInvalid, 1);
    assert.match(
      r.findings.find((f) => f.kind === "marker-invalid").detail,
      /unknown kind/,
    );
    assert.equal(r.counts.violations, 2);
  });
  test("a malformed marker (no kind / no colon) is a violation", () => {
    for (const text of [
      "// abs-path-ok: no kind given here",
      "// abs-path-ok(synthetic) missing colon here",
    ]) {
      const r = scanSource(src(text, `readFileSync(${L});`));
      assert.equal(r.counts.markersInvalid, 1, text);
    }
  });
  test("a well-formed marker with no literal near it is a stale-marker WARNING, not a violation", () => {
    const r = scanSource(
      src(`// abs-path-ok(synthetic): ${REASON}`, "const n = 1;"),
    );
    assert.deepEqual(summary(r), ["stale-marker@1"]);
    assert.equal(r.counts.violations, 0);
    assert.equal(r.counts.markersStale, 1);
  });
  test("marker text inside a string literal is not a marker", () => {
    const r = scanSource(
      src(
        `const s = "// abs-path-ok(synthetic): ${REASON}";`,
        `readFileSync(${L});`,
      ),
    );
    assert.equal(r.counts.markersValid, 0);
    assert.deepEqual(summary(r), ["V1@2"]);
  });
});

// ---- report formatting / exit codes (unit) ----------------------------------
const L = lit(slashPath("r"));
const buildResult = (perFileSources) => {
  const perFile = perFileSources.map(([file, text]) => ({
    file,
    ...scanSource(text),
  }));
  const totals = {
    files: perFile.length,
    v1: 0,
    v2: 0,
    v3: 0,
    markersValid: 0,
    markersInvalid: 0,
    markersStale: 0,
    violations: 0,
  };
  for (const e of perFile) {
    totals.v1 += e.counts.v1;
    totals.v2 += e.counts.v2;
    totals.v3 += e.counts.v3;
    totals.violations += e.counts.violations;
    totals.markersStale += e.counts.markersStale;
  }
  return {
    ok: true,
    mode: "ci",
    scanned: perFile.length,
    perFile,
    errors: [],
    totals,
  };
};

describe("report formatting", () => {
  test("report-only: ::warning per finding with file/line, one ::notice, exit 0", () => {
    const rep = formatReport(
      buildResult([["a/b.mjs", `readFileSync(${L});`]]),
      {
        reportOnly: true,
        mode: "ci",
      },
    );
    assert.equal(rep.exitCode, 0);
    assert.equal(rep.lines.length, 2);
    assert.match(
      rep.lines[0],
      /^::warning file=a\/b\.mjs,line=1,title=abs-path-literal-guard V1::[^\n]+$/,
    );
    assert.match(
      rep.lines[1],
      /^::notice title=abs-path-literal-guard \(report-only\)::mode=ci files=1 V1=1 /,
    );
    assert.equal(rep.lines.filter((l) => l.startsWith("::notice")).length, 1);
  });
  test("without report-only a V1 exits 1: one ::error naming file, line, what flowed and the two ways to fix; one summary ::error; stdout", () => {
    const rep = formatReport(
      buildResult([["a/b.mjs", `readFileSync(${L});`]]),
      {
        reportOnly: false,
        mode: "ci",
      },
    );
    assert.equal(rep.exitCode, 1);
    assert.equal(rep.stream, "stdout");
    const errors = rep.lines.filter((l) => l.startsWith("::error"));
    assert.equal(errors.length, 2, rep.lines.join("\n"));
    assert.match(
      errors[0],
      /^::error file=a\/b\.mjs,line=1,title=abs-path-literal-guard V1::/,
    );
    assert.match(
      errors[0],
      /absolute-path literal used directly in a fs \/ child_process call or cwd:/,
    );
    assert.match(errors[0], /fails \(ENOENT\) on CI/);
    assert.match(
      errors[0],
      /\(1\) replace the literal with a SYNTHETIC root \(a temp folder, or a path the test builds itself\)/,
    );
    assert.match(
      errors[0],
      /\(2\) .*`\/\/ abs-path-ok\(<kind>\): <reason, 10\+ characters>` on this line or the line directly above/,
    );
    assert.match(
      errors[0],
      /kind = synthetic \| frozen-fixture \| env-gated \| production-default/,
    );
    assert.match(
      errors[1],
      /^::error title=abs-path-literal-guard::1 violation\(s\) in the files this change touched -- .*RED on purpose \(HYK-476 B-2\).*The full-repository scan stays notice-only\..*docs\/enforcement-known-gaps\.md gap#118\. mode=ci files=1 V1=1 /,
    );
  });
});

describe("report formatting -- red wording for V2, marker, read error, stale marker", () => {
  test("a V2 error names the constant and the line it was declared on", () => {
    const rep = formatReport(
      buildResult([["a/b.mjs", `const X = ${L};\nstatSync(X);`]]),
      { reportOnly: false, mode: "ci" },
    );
    assert.equal(rep.exitCode, 1);
    const first = rep.lines[0];
    assert.match(
      first,
      /^::error file=a\/b\.mjs,line=2,title=abs-path-literal-guard V2::constant X \(absolute-path literal, line 1\) flows into a fs \/ child_process call or cwd:\./,
    );
  });
  test("an invalid marker is a violation whose fix text is about the marker, not the literal", () => {
    const rep = formatReport(
      buildResult([
        ["a/b.mjs", `readFileSync(${L}); // abs-path-ok(synthetic): short`],
      ]),
      { reportOnly: false, mode: "ci" },
    );
    assert.equal(rep.exitCode, 1);
    const marker = rep.lines.find((l) =>
      l.includes("title=abs-path-literal-guard marker-invalid"),
    );
    assert.ok(marker, rep.lines.join("\n"));
    assert.match(marker, /^::error file=a\/b\.mjs,line=1,/);
    assert.match(marker, /reason too short \(5 < 10\)/);
    assert.match(marker, /Fix the marker: kind must be one of synthetic/);
  });
  test("an unreadable changed file is red (it cannot be vouched for)", () => {
    const result = buildResult([]);
    result.errors = [
      { file: "x/y.mjs", error: "failed to read or scan (boom)" },
    ];
    const rep = formatReport(result, { reportOnly: false, mode: "ci" });
    assert.equal(rep.exitCode, 1);
    assert.match(
      rep.lines[0],
      /^::error file=x\/y\.mjs,line=1,title=abs-path-literal-guard read-error::failed to read or scan \(boom\)\. The guard could not read or scan this changed file/,
    );
  });
  test("without report-only and no violation exits 0 (a stale marker only warns, as a ::warning)", () => {
    const rep = formatReport(
      buildResult([
        [
          "a.mjs",
          "// abs-path-ok(synthetic): long enough reason\nconst a = 1;",
        ],
      ]),
      { reportOnly: false, mode: "ci" },
    );
    assert.equal(rep.exitCode, 0);
    assert.match(
      rep.lines[0],
      /^::warning file=a\.mjs,line=1,title=abs-path-literal-guard stale-marker::/,
    );
    assert.equal(rep.lines.filter((l) => l.startsWith("::error")).length, 0);
  });
});

describe("report formatting -- caps, internal errors, escaping", () => {
  test("report-only caps the warning lines and says how many were left out", () => {
    const many = Array.from(
      { length: 60 },
      (_, i) => `readFileSync(${lit(slashPath("f" + i))});`,
    ).join("\n");
    const rep = formatReport(buildResult([["many.mjs", many]]), {
      reportOnly: true,
      mode: "ci",
    });
    assert.equal(rep.lines.filter((l) => l.startsWith("::warning")).length, 50);
    assert.match(rep.lines.at(-1), /\(\+10 more not shown\)/);
    assert.equal(rep.exitCode, 0);
    const full = formatReport(buildResult([["many.mjs", many]]), {
      reportOnly: true,
      mode: "full",
    });
    assert.equal(
      full.lines.filter((l) => l.startsWith("::warning")).length,
      20,
    );
  });
  test("an internal error result: report-only warns and exits 0; otherwise exits 1", () => {
    const bad = { ok: false, error: "boom\nsecond line 100%" };
    const ro = formatReport(bad, { reportOnly: true, mode: "ci" });
    assert.equal(ro.exitCode, 0);
    assert.equal(ro.lines.length, 1);
    assert.match(
      ro.lines[0],
      /^::warning title=abs-path-literal-guard::internal error -- boom%0Asecond line 100%25/,
    );
    const strict = formatReport(bad, { reportOnly: false, mode: "ci" });
    assert.equal(strict.exitCode, 1);
    assert.equal(strict.lines.length, 1);
    assert.match(
      strict.lines[0],
      /^::error title=abs-path-literal-guard::internal error -- boom%0Asecond line 100%25 -- fail-closed: the guard could not finish, so this changed-files step is RED instead of silently passing\./,
    );
    assert.match(strict.lines[0], /docs\/enforcement-known-gaps\.md gap#118/);
  });
  test("workflow-command escaping", () => {
    assert.equal(escapeData("a%b\r\nc"), "a%25b%0D%0Ac");
    assert.equal(escapeProperty("a,b:c%"), "a%2Cb%3Ac%25");
  });
  test("runCli: an exception from the run step is exit 0 + ::warning in report-only, exit 1 otherwise", async () => {
    const lines = [];
    const errs = [];
    const boom = async () => {
      throw new Error("synthetic failure");
    };
    const ro = await runCli(
      ["--mode", "ci", "--base-sha", "x", "--report-only"],
      {
        out: (l) => lines.push(l),
        err: (l) => errs.push(l),
        run: boom,
      },
    );
    assert.equal(ro, 0);
    assert.match(
      lines[0],
      /^::warning title=abs-path-literal-guard::internal error -- synthetic failure/,
    );
    const strict = await runCli(["--mode", "ci", "--base-sha", "x"], {
      out: (l) => lines.push(l),
      err: (l) => errs.push(l),
      run: boom,
    });
    assert.equal(strict, 1);
    assert.match(
      lines.at(-1),
      /^::error title=abs-path-literal-guard::internal error -- synthetic failure -- fail-closed: /,
    );
    assert.deepEqual(errs, []);
  });
});

describe("self exclusion", () => {
  test("the guard's own two files are the exact exclusion list", () => {
    assert.deepEqual([...SELF_EXCLUDED_FILES].sort(), [
      "scripts/check/abs-path-literal-guard.mjs",
      "scripts/check/abs-path-literal-guard.test.mjs",
    ]);
  });
});

// ---- CLI against a synthetic git repository --------------------------------
function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo() {
  // The prefix holds a space on purpose: no argument may rely on a path
  // without whitespace (Windows and Linux alike).
  const dir = mkdtempSync(join(tmpdir(), "abs guard-"));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "synthetic@example.invalid"]);
  git(dir, ["config", "user.name", "synthetic"]);
  git(dir, ["config", "core.autocrlf", "false"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["config", "core.hooksPath", join(dir, "no-hooks")]);
  return dir;
}

function put(dir, rel, text) {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text, "utf8");
}

function commitAll(dir, message) {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function runGuard(dir, args) {
  const r = spawnSync(process.execPath, [GUARD, "--cwd", dir, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, QUALITY_BASE_SHA: "" },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const BAD = src(
  'import { readFileSync } from "node:fs";',
  `const ROOT = ${lit(winPath("hyk-synthetic", "x.md"))};`,
  'const t = readFileSync(ROOT, "utf8");',
  `readFileSync(${lit(slashPath("direct.md"))});`,
  "",
);
const CLEAN = 'export const ok = "nothing absolute here";\n';
let dir;
let base;

const prepare = () => {
  dir = makeRepo();
  put(dir, "src/clean.mjs", CLEAN);
  base = commitAll(dir, "base");
  put(dir, "src/bad.mjs", BAD);
  put(dir, "src/clean2.mjs", CLEAN);
  put(dir, "notes/readme.md", `docs mention ${slashPath("x")} here\n`);
  put(dir, "src/script.ps1", `Get-Content ${lit(winPath("x"))}\n`);
  commitAll(dir, "change");
};
const cleanup = () => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
};

describe("CLI in a synthetic git repository -- ci mode", () => {
  test("ci mode, report-only: exit 0, a ::warning per violation line, one ::notice, only the changed JS file scanned", () => {
    prepare();
    try {
      const r = runGuard(dir, [
        "--mode",
        "ci",
        "--base-sha",
        base,
        "--report-only",
      ]);
      assert.equal(r.status, 0, r.stderr);
      const lines = r.stdout.trim().split("\n");
      const warnings = lines.filter((l) => l.startsWith("::warning"));
      assert.equal(warnings.length, 2, r.stdout);
      assert.match(
        warnings[0],
        /^::warning file=src\/bad\.mjs,line=3,title=abs-path-literal-guard V2::/,
      );
      assert.match(
        warnings[1],
        /^::warning file=src\/bad\.mjs,line=4,title=abs-path-literal-guard V1::/,
      );
      const notices = lines.filter((l) => l.startsWith("::notice"));
      assert.equal(notices.length, 1);
      assert.match(
        notices[0],
        /files=2 V1=1 V2=1 V3=0 .*violations=2 errors=0/,
      );
    } finally {
      cleanup();
    }
  });

  test("ci mode without --report-only exits 1 and prints ::error lines naming file and line on stdout", () => {
    prepare();
    try {
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", base]);
      assert.equal(r.status, 1);
      assert.equal(r.stderr, "");
      assert.match(
        r.stdout,
        /^::error file=src\/bad\.mjs,line=3,title=abs-path-literal-guard V2::/m,
      );
      assert.match(
        r.stdout,
        /^::error file=src\/bad\.mjs,line=4,title=abs-path-literal-guard V1::/m,
      );
      assert.match(
        r.stdout,
        /^::error title=abs-path-literal-guard::2 violation\(s\) in the files this change touched/m,
      );
    } finally {
      cleanup();
    }
  });

  test("ci mode with a clean change set exits 0 even without --report-only", () => {
    prepare();
    try {
      const head = git(dir, ["rev-parse", "HEAD"]);
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", head]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /files=0 V1=0 V2=0/);
    } finally {
      cleanup();
    }
  });
});

describe("CLI in a synthetic git repository -- staged, full and exclusions", () => {
  test("staged mode reads the index (a staged violation is seen, an unstaged edit is not)", () => {
    dir = makeRepo();
    try {
      put(dir, "a.mjs", CLEAN);
      commitAll(dir, "base");
      put(dir, "a.mjs", BAD);
      const unstaged = runGuard(dir, ["--mode", "staged", "--report-only"]);
      assert.equal(unstaged.status, 0);
      assert.match(unstaged.stdout, /files=0 /);
      git(dir, ["add", "a.mjs"]);
      const staged = runGuard(dir, ["--mode", "staged"]);
      assert.equal(staged.status, 1);
      assert.match(
        staged.stdout,
        /^::error file=a\.mjs,line=3,title=abs-path-literal-guard V2::/m,
      );
      const stagedRo = runGuard(dir, ["--mode", "staged", "--report-only"]);
      assert.equal(stagedRo.status, 0);
      assert.match(stagedRo.stdout, /::warning file=a\.mjs,line=3,/);
    } finally {
      cleanup();
    }
  });

  test("full mode lists tracked JS only: counts line on the synthetic repo (ps1 / md / untracked ignored)", () => {
    prepare();
    try {
      put(dir, "untracked.mjs", BAD);
      const r = runGuard(dir, ["--mode", "full", "--report-only"]);
      assert.equal(r.status, 0, r.stderr);
      const notice = r.stdout.split("\n").find((l) => l.startsWith("::notice"));
      assert.match(
        notice,
        /mode=full files=3 V1=1 V2=1 V3=0 markers\(valid=0 invalid=0 stale=0\) violations=2 errors=0/,
      );
    } finally {
      cleanup();
    }
  });

  test("the guard's own two paths are not scanned, a similar name is", () => {
    dir = makeRepo();
    try {
      put(dir, "scripts/check/abs-path-literal-guard.mjs", BAD);
      put(dir, "scripts/check/abs-path-literal-guard.test.mjs", BAD);
      put(dir, "scripts/check/abs-path-literal-guard-extra.test.mjs", BAD);
      commitAll(dir, "files");
      const r = runGuard(dir, ["--mode", "full", "--report-only"]);
      assert.equal(r.status, 0);
      const notice = r.stdout.split("\n").find((l) => l.startsWith("::notice"));
      assert.match(notice, /files=1 V1=1 V2=1/);
      assert.match(
        r.stdout,
        /file=scripts\/check\/abs-path-literal-guard-extra\.test\.mjs,/,
      );
    } finally {
      cleanup();
    }
  });
});

describe("CLI in a synthetic git repository -- internal errors", () => {
  test("internal errors: bad base sha / missing base sha / unknown mode / not a repository -> report-only exit 0 + ::warning; strict exit 1", () => {
    prepare();
    try {
      const cases = [
        [
          "bad base sha",
          [
            "--mode",
            "ci",
            "--base-sha",
            "0123456789abcdef0123456789abcdef01234567",
          ],
        ],
        ["missing base sha", ["--mode", "ci"]],
        ["unknown mode", ["--mode", "nonsense"]],
      ];
      for (const [name, args] of cases) {
        const ro = runGuard(dir, [...args, "--report-only"]);
        assert.equal(ro.status, 0, `${name}: ${ro.stderr}`);
        const first = ro.stdout.trim().split("\n");
        assert.equal(first.length, 1, `${name}: ${ro.stdout}`);
        assert.match(
          first[0],
          /^::warning title=abs-path-literal-guard::internal error -- /,
          name,
        );
        const strict = runGuard(dir, args);
        assert.equal(strict.status, 1, `${name} strict`);
      }
      const notRepo = mkdtempSync(join(tmpdir(), "abs-guard-nogit-"));
      try {
        const ro = runGuard(notRepo, ["--mode", "full", "--report-only"]);
        assert.equal(ro.status, 0, ro.stderr);
        assert.match(
          ro.stdout,
          /^::warning title=abs-path-literal-guard::internal error -- failed to list tracked files/,
        );
      } finally {
        rmSync(notRepo, { recursive: true, force: true });
      }
    } finally {
      cleanup();
    }
  });
});

// ---- changed-file list built with -z (non-ASCII names, rename, delete) -------
const HANGUL = String.fromCodePoint(0xd55c, 0xae00); // two Hangul syllables
const BAD_ONE = src(
  'import { readFileSync } from "node:fs";',
  `readFileSync(${lit(slashPath("direct.md"))});`,
  "",
);
const ZCALL_CI = (base) => [
  "diff",
  "-z",
  "--name-status",
  "--diff-filter=ACMR",
  `${base}...HEAD`,
];

describe("parseNameStatusZ -- the NUL-separated name-status parser", () => {
  test("plain add / modify rows, a name with a space, an empty listing", () => {
    assert.deepEqual(parseNameStatusZ("M\0src/a.mjs\0A\0dir/b c.mjs\0"), [
      "src/a.mjs",
      "dir/b c.mjs",
    ]);
    assert.deepEqual(parseNameStatusZ(""), []);
  });
  test("a non-ASCII name arrives raw, not quoted or octal-escaped", () => {
    assert.deepEqual(parseNameStatusZ(`A\0src/${HANGUL}.mjs\0`), [
      `src/${HANGUL}.mjs`,
    ]);
  });
  test("a name holding a double quote, a tab and a newline is kept byte for byte", () => {
    const odd = 'we"ird\tna\nme.mjs';
    assert.deepEqual(parseNameStatusZ(`M\0${odd}\0`), [odd]);
  });
  test("rename (R100) and copy (C75) rows take the NEW path (two paths per row)", () => {
    assert.deepEqual(
      parseNameStatusZ(
        `R100\0old.mjs\0new ${HANGUL}.mjs\0C75\0a.mjs\0b.mjs\0M\0m.mjs\0`,
      ),
      [`new ${HANGUL}.mjs`, "b.mjs", "m.mjs"],
    );
  });
  test("a delete row is skipped even if the filter let it through", () => {
    assert.deepEqual(parseNameStatusZ("D\0gone.mjs\0M\0keep.mjs\0"), [
      "keep.mjs",
    ]);
  });
  test("a malformed run throws instead of guessing (missing path, empty path, lone rename path)", () => {
    for (const bad of ["M\0", "M\0\0", "R100\0only-one.mjs\0", "R100\0"]) {
      assert.throws(
        () => parseNameStatusZ(bad),
        /malformed git diff -z output/,
        JSON.stringify(bad),
      );
    }
  });
});

describe("resolveChangedFilesZ -- git arguments and fail-closed results", () => {
  test("ci mode asks git for exactly `diff -z --name-status --diff-filter=ACMR <base>...HEAD`", () => {
    const calls = [];
    const r = resolveChangedFilesZ({
      mode: "ci",
      baseSha: "abc123",
      gitDiff: (args) => {
        calls.push(args);
        return `M\0x.mjs\0`;
      },
    });
    assert.deepEqual(calls, [ZCALL_CI("abc123")]);
    assert.deepEqual(r, { ok: true, files: ["x.mjs"] });
  });
  test("staged mode asks git for exactly `diff --cached -z --name-status --diff-filter=ACMR`", () => {
    const calls = [];
    resolveChangedFilesZ({
      mode: "staged",
      gitDiff: (args) => {
        calls.push(args);
        return "";
      },
    });
    assert.deepEqual(calls, [
      ["diff", "--cached", "-z", "--name-status", "--diff-filter=ACMR"],
    ]);
  });
  test("missing / all-zero base SHA, unknown mode, git failure and unparsable output are all ok:false", () => {
    const never = () => assert.fail("git must not be called");
    for (const baseSha of [
      undefined,
      "",
      "0000000000000000000000000000000000000000",
    ]) {
      const r = resolveChangedFilesZ({ mode: "ci", baseSha, gitDiff: never });
      assert.equal(r.ok, false, String(baseSha));
      assert.match(r.reason, /CI base SHA missing or null/);
    }
    const unknown = resolveChangedFilesZ({ mode: "weird", gitDiff: never });
    assert.equal(unknown.ok, false);
    assert.match(unknown.reason, /unknown mode "weird"/);
    const boom = resolveChangedFilesZ({
      mode: "ci",
      baseSha: "abc",
      gitDiff: () => {
        throw new Error("exploded");
      },
    });
    assert.equal(boom.ok, false);
    assert.match(
      boom.reason,
      /git diff against base SHA abc failed -- fail-closed \(exploded\)/,
    );
    const garbled = resolveChangedFilesZ({
      mode: "staged",
      gitDiff: () => "R100\0lonely\0",
    });
    assert.equal(garbled.ok, false);
    assert.match(
      garbled.reason,
      /git diff --cached failed -- fail-closed \(malformed git diff -z output/,
    );
  });
});

describe("CLI in a synthetic git repository -- non-ASCII, renamed and deleted files", () => {
  test("control: git's default (non -z) listing quotes a Hangul name -- the hole the -z path closes", () => {
    dir = makeRepo();
    try {
      put(dir, "src/clean.mjs", CLEAN);
      const base0 = commitAll(dir, "base");
      put(dir, `src/${HANGUL}.mjs`, BAD_ONE);
      commitAll(dir, "change");
      const quoted = execFileSync(
        "git",
        [
          "-c",
          "core.quotepath=true",
          "diff",
          "--name-status",
          "--diff-filter=ACMR",
          `${base0}...HEAD`,
        ],
        { cwd: dir, encoding: "utf8" },
      );
      assert.match(quoted, /^A\t"src\/(\\\d{3})+\.mjs"$/m, quoted);
      assert.doesNotMatch(quoted, new RegExp(HANGUL));
    } finally {
      cleanup();
    }
  });

  test("ci mode: a Hangul-named violating .mjs is scanned and red, next to a name with a space and a plain name", () => {
    dir = makeRepo();
    try {
      put(dir, "src/clean.mjs", CLEAN);
      const base0 = commitAll(dir, "base");
      put(dir, `src/${HANGUL}.mjs`, BAD_ONE);
      put(dir, "src/plain bad.mjs", BAD_ONE);
      put(dir, "src/ascii-bad.mjs", BAD_ONE);
      put(dir, "src/clean2.mjs", CLEAN);
      commitAll(dir, "change");
      const strict = runGuard(dir, ["--mode", "ci", "--base-sha", base0]);
      assert.equal(strict.status, 1, strict.stdout);
      for (const name of [`${HANGUL}.mjs`, "plain bad.mjs", "ascii-bad.mjs"]) {
        assert.ok(
          strict.stdout.includes(
            `::error file=src/${name},line=2,title=abs-path-literal-guard V1::`,
          ),
          `${name}: ${strict.stdout}`,
        );
      }
      assert.match(
        strict.stdout,
        /::error title=abs-path-literal-guard::3 violation\(s\)/,
      );
      assert.match(strict.stdout, /files=4 V1=3 /);
      const ro = runGuard(dir, [
        "--mode",
        "ci",
        "--base-sha",
        base0,
        "--report-only",
      ]);
      assert.equal(ro.status, 0, ro.stderr);
      assert.match(ro.stdout, /files=4 V1=3 V2=0 V3=0 .*violations=3 errors=0/);
    } finally {
      cleanup();
    }
  });
});

describe("CLI in a synthetic git repository -- non-ASCII names, clean and staged", () => {
  test("ci mode: a clean Hangul-named .mjs is scanned (files counted) and stays green", () => {
    dir = makeRepo();
    try {
      put(dir, "src/clean.mjs", CLEAN);
      const base0 = commitAll(dir, "base");
      put(dir, `src/${HANGUL}.mjs`, CLEAN);
      commitAll(dir, "change");
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", base0]);
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /files=1 V1=0 V2=0 V3=0 /);
    } finally {
      cleanup();
    }
  });

  test("staged mode: a staged Hangul-named violation is red", () => {
    dir = makeRepo();
    try {
      put(dir, "src/clean.mjs", CLEAN);
      commitAll(dir, "base");
      put(dir, `src/${HANGUL}.mjs`, BAD_ONE);
      git(dir, ["add", "-A"]);
      const r = runGuard(dir, ["--mode", "staged"]);
      assert.equal(r.status, 1, r.stdout);
      assert.ok(
        r.stdout.includes(
          `::error file=src/${HANGUL}.mjs,line=2,title=abs-path-literal-guard V1::`,
        ),
        r.stdout,
      );
    } finally {
      cleanup();
    }
  });
});

describe("CLI in a synthetic git repository -- renamed and deleted files", () => {
  test("a renamed file is scanned under its NEW name (R row); a deleted violating file is not scanned (D row)", () => {
    dir = makeRepo();
    try {
      const body =
        Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join(
          "\n",
        ) + "\n";
      put(dir, `src/${HANGUL}-old.mjs`, body);
      put(dir, "src/doomed.mjs", BAD_ONE);
      const base0 = commitAll(dir, "base");
      git(dir, ["mv", `src/${HANGUL}-old.mjs`, `src/${HANGUL}-new.mjs`]);
      put(dir, `src/${HANGUL}-new.mjs`, body + BAD_ONE.split("\n")[1] + "\n");
      git(dir, ["rm", "-q", "src/doomed.mjs"]);
      commitAll(dir, "rename + delete");
      const names = execFileSync(
        "git",
        [
          "diff",
          "-z",
          "--name-status",
          "--diff-filter=ACMR",
          `${base0}...HEAD`,
        ],
        { cwd: dir, encoding: "utf8" },
      );
      assert.match(
        names,
        /^R\d+\0/,
        "git must report the move as a rename row",
      );
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", base0]);
      assert.equal(r.status, 1, r.stdout);
      assert.ok(
        r.stdout.includes(
          `::error file=src/${HANGUL}-new.mjs,line=41,title=abs-path-literal-guard V1::`,
        ),
        r.stdout,
      );
      assert.doesNotMatch(r.stdout, /doomed/);
      assert.match(r.stdout, /files=1 V1=1 /);
    } finally {
      cleanup();
    }
  });

  test("a change set that only deletes a violating file is green with files=0", () => {
    dir = makeRepo();
    try {
      put(dir, "src/doomed.mjs", BAD_ONE);
      const base0 = commitAll(dir, "base");
      git(dir, ["rm", "-q", "src/doomed.mjs"]);
      commitAll(dir, "delete");
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", base0]);
      assert.equal(r.status, 0, r.stdout);
      assert.match(r.stdout, /files=0 V1=0 V2=0 /);
    } finally {
      cleanup();
    }
  });
});

// ---- the CI step: red changed-files scan, notice-only full scan, EXACT text --
// B-2: the old test refused a list of swallowing WORDS (`|| true`, `set +e`,
// ...), so `|| echo ..` and `shell: bash {0}` slipped through (review 1R P2-2).
// This is an ALLOW-LIST: every non-blank, non-comment line of the step (its
// indentation included) must be one of the lines below, in this order. Anything
// else -- a swallowing suffix on a command, an extra key such as `shell:`,
// `continue-on-error:`, `if:`, `env:`, a third command -- is a failure.
const EXPECTED_STEP_LINES = [
  "      - name: abs-path-literal-guard -- out-of-repo absolute path literal scan (HYK-476 B-2 -- changed files = RED, full scan = notice only)",
  "        run: |",
  // 2R: the report-only full scan comes first and the red changed-files scan is
  // the LAST command, so the step's exit code is the changed-files scan's exit
  // code whatever the shell's -e setting is (see the exit-code describe below).
  "          node scripts/check/abs-path-literal-guard.mjs --mode full --report-only",
  '          node scripts/check/abs-path-literal-guard.mjs --mode ci --base-sha "${{ steps.quality_base.outputs.sha }}"',
];

// The step's own lines: from its `- name:` line to the line before the next
// `- name:` / the end of the file; blank lines and `#` comment lines dropped.
function stepLinesOf(ymlText, nameRe) {
  const lines = ymlText.split("\n").map((l) => l.replace(/\r$/, ""));
  const start = lines.findIndex((l) => nameRe.test(l));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*- name:/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines
    .slice(start, end)
    .filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
}

const STEP_NAME_RE = /^\s*- name: abs-path-literal-guard/;

const yml = readFileSync(ENFORCE_YML, "utf8");

describe("enforce.yml step: red changed-files scan, notice-only full scan, exact allow-list", () => {
  const ymlLines = yml.split("\n");
  const start = ymlLines.findIndex((l) => STEP_NAME_RE.test(l));
  const prevName = ymlLines.findIndex((l) =>
    /^\s*- name: live-harness-scratch-guard/.test(l),
  );

  test("the step exists exactly once", () => {
    assert.ok(start > 0, "step not found");
    assert.equal(ymlLines.filter((l) => STEP_NAME_RE.test(l)).length, 1);
  });
  test("it sits directly after the live-harness-scratch-guard step", () => {
    assert.ok(prevName > 0 && prevName < start);
    const between = ymlLines
      .slice(prevName + 1, start)
      .filter((l) => /^\s*- name:/.test(l));
    assert.deepEqual(between, []);
  });
  test("its lines are EXACTLY the allow-list: ci scan without --report-only (red), full scan with it (notice only)", () => {
    assert.deepEqual(stepLinesOf(yml, STEP_NAME_RE), EXPECTED_STEP_LINES);
  });
  test("the allow-list itself: the ci line has no --report-only, the full line has it", () => {
    assert.match(EXPECTED_STEP_LINES[2], / --mode full --report-only$/);
    assert.doesNotMatch(EXPECTED_STEP_LINES[3], /--report-only/);
    assert.match(EXPECTED_STEP_LINES[3], / --mode ci /);
  });
});

describe("enforce.yml step: swallowing mutants are rejected by the allow-list", () => {
  // The old word list could not see these; each variant is built from the real
  // step text and must now be REJECTED by the allow-list comparison.
  const isCiLine = (l) => /abs-path-literal-guard\.mjs --mode ci /.test(l);
  const isFullLine = (l) => /abs-path-literal-guard\.mjs --mode full /.test(l);
  const isNameLine = (l) => STEP_NAME_RE.test(l);
  const MUTANTS = [
    [
      "W1 --report-only put back on the ci line",
      isCiLine,
      (l) => [`${l} --report-only`],
    ],
    [
      "W2 `|| echo` after the ci line",
      isCiLine,
      (l) => [`${l} || echo swallowed`],
    ],
    [
      "W3 `shell: bash {0}` (no -e) under the step name",
      isNameLine,
      (l) => [l, "        shell: bash {0}"],
    ],
    [
      "W4 `continue-on-error: true` under the step name",
      isNameLine,
      (l) => [l, "        continue-on-error: true"],
    ],
    [
      "W5 `set +e` before the ci line",
      isCiLine,
      (l) => ["          set +e", l],
    ],
    [
      "W6 `if: always()` under the step name",
      isNameLine,
      (l) => [l, "        if: always()"],
    ],
    ["W7 `; exit 0` after the full line", isFullLine, (l) => [`${l}; exit 0`]],
    ["W8 a third command line", isFullLine, (l) => [l, "          echo extra"]],
  ];
  for (const [name, hit, edit] of MUTANTS) {
    test(`mutant ${name} is rejected by the allow-list`, () => {
      let touched = 0;
      const mutated = yml
        .split("\n")
        .flatMap((raw) => {
          const l = raw.replace(/\r$/, "");
          if (!hit(l)) return [l];
          touched++;
          return edit(l);
        })
        .join("\n");
      assert.equal(touched, 1, "the mutation must hit exactly one line");
      assert.notDeepEqual(
        stepLinesOf(mutated, STEP_NAME_RE),
        EXPECTED_STEP_LINES,
      );
    });
  }
});

// ---- 2R: the red step does not lean on the shell's -e setting ---------------
// Review 1R P2-3: with the changed-files scan on the FIRST line and the
// report-only scan (always exit 0) on the last, a shell without -e returned the
// last line's 0 and swallowed the red -- and a workflow-level
// `defaults: run: shell: bash {0}` survived all tests. Two independent
// assertions close it; each one alone leaves the other's mutant alive:
//   (1) the last command of the step's run block IS the red changed-files line
//       (no suffix, no --report-only), so the step exit code is that line's
//       whatever the shell does;
//   (2) no `defaults:` / `shell:` key anywhere in the workflow, so the shell
//       stays the GitHub default and no one can swap it for another.
// Expected values are hand-written below, not derived from the guard.
const CI_LINE_RE =
  /^ {10}node scripts\/check\/abs-path-literal-guard\.mjs --mode ci --base-sha "\$\{\{ steps\.quality_base\.outputs\.sha \}\}"$/;

// Commands of the step's `run: |` block: the lines indented deeper than `run:`,
// shell comment lines and blank lines dropped. null when the step or block is missing.
function runBlockCommandsOf(ymlText) {
  const lines = ymlText.split("\n").map((l) => l.replace(/\r$/, ""));
  const start = lines.findIndex((l) => STEP_NAME_RE.test(l));
  if (start === -1) return null;
  const runAt = lines.findIndex(
    (l, i) => i > start && /^ {8}run: \|\s*$/.test(l),
  );
  if (runAt === -1) return null;
  const cmds = [];
  for (let i = runAt + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "") continue;
    if (!/^ {10}\S/.test(l)) break; // dedent = end of the block scalar
    if (l.trim().startsWith("#")) continue;
    cmds.push(l);
  }
  return cmds;
}

function lastCommandIsRedChangedFilesLine(ymlText) {
  const cmds = runBlockCommandsOf(ymlText);
  if (!cmds || cmds.length === 0) return false;
  const last = cmds[cmds.length - 1];
  return CI_LINE_RE.test(last) && !/--report-only/.test(last);
}

// A mapping key `defaults` or `shell` (also as a list-item key or quoted) on any
// non-comment line, at any indentation: workflow, job and step level alike.
const SHELL_KEY_RE = /^\s*(?:-\s+)?["']?(?:defaults|shell)["']?\s*:/;
function shellKeyLinesOf(ymlText) {
  return ymlText
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => !l.trim().startsWith("#") && SHELL_KEY_RE.test(l));
}

describe("enforce.yml step: the red result does not depend on the shell's -e setting", () => {
  test("the real workflow: the last command of the step's run block is the changed-files line, no --report-only", () => {
    assert.equal(lastCommandIsRedChangedFilesLine(yml), true);
    const cmds = runBlockCommandsOf(yml);
    assert.equal(cmds.length, 2);
    assert.match(cmds[0], / --mode full --report-only$/);
  });
  test("the real workflow has no `defaults:` and no `shell:` key at workflow, job or step level", () => {
    assert.deepEqual(shellKeyLinesOf(yml), []);
  });
  test("no step name carries a `: ` (a plain YAML scalar with colon + space is a parse error: 6d1f914 had `B-2: changed files` and the workflow did not parse)", () => {
    const names = yml
      .split("\n")
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => /^\s*- name: /.test(l))
      .map((l) => l.replace(/^\s*- name: /, ""));
    const badPlain = (n) => !/^["']/.test(n) && /: |:$/.test(n); // a quoted scalar may hold `: `
    assert.ok(names.length >= 10, `step names found: ${names.length}`);
    assert.deepEqual(names.filter(badPlain), []);
    assert.equal(badPlain("scan (HYK-476 B-2: changed files = RED)"), true);
    assert.equal(badPlain("scan (HYK-476 B-2 -- changed files = RED)"), false);
    assert.equal(badPlain('"scan (B-2: quoted is fine)"'), false);
  });
  test("the key detector sees the shapes it must (and ignores comments)", () => {
    for (const bad of [
      "defaults:",
      "  defaults:",
      "    shell: bash {0}",
      "        shell: bash {0}",
      "      - shell: bash",
      '        "shell": bash',
      "        shell : bash",
    ]) {
      assert.equal(shellKeyLinesOf(bad).length, 1, bad);
    }
    for (const fine of [
      "      # `defaults:` / `shell:` in a comment",
      "        run: echo shell: nothing",
      "          echo defaults:",
      "  shellcheck: true",
    ]) {
      assert.deepEqual(shellKeyLinesOf(fine), [], fine);
    }
  });
});

// Each mutant is built from the real workflow text. `lastOk` / `keysOk` are
// the two assertions' verdicts that the MUTANT must produce: both must be
// spelled out so that dropping either assertion leaves some mutant alive.
const insertAfter = (text, anchorRe, add) => {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => anchorRe.test(l));
  assert.ok(at >= 0, `anchor ${anchorRe} not found`);
  lines.splice(at + 1, 0, ...add);
  return lines.join("\n");
};
const MUTANTS_2R = [
  [
    "Wb workflow-level defaults: run: shell: bash {0}",
    (t) =>
      t.replace(/^jobs:$/m, "defaults:\n  run:\n    shell: bash {0}\n\njobs:"),
    { lastOk: true, keysOk: false },
  ],
  [
    "Wb2 job-level defaults: run: shell: bash {0}",
    (t) =>
      insertAfter(t, /^ {4}runs-on: ubuntu-24\.04$/, [
        "    defaults:",
        "      run:",
        "        shell: bash {0}",
      ]),
    { lastOk: true, keysOk: false },
  ],
  [
    "Ws step-level shell: bash {0} under the step name",
    (t) =>
      insertAfter(t, /^ {6}- name: abs-path-literal-guard/, [
        "        shell: bash {0}",
      ]),
    { lastOk: true, keysOk: false },
  ],
  [
    "Wo the two commands put back in the old order (red line first)",
    (t) => {
      const lines = t.split("\n");
      const f = lines.findIndex((l) => / --mode full --report-only$/.test(l));
      const c = lines.findIndex((l) =>
        /abs-path-literal-guard\.mjs --mode ci /.test(l),
      );
      assert.equal(c, f + 1);
      [lines[f], lines[c]] = [lines[c], lines[f]];
      return lines.join("\n");
    },
    { lastOk: false, keysOk: true },
  ],
  [
    "Wt `|| true` after the changed-files line",
    (t) =>
      t.replace(
        /(abs-path-literal-guard\.mjs --mode ci --base-sha "[^"\n]*")$/m,
        "$1 || true",
      ),
    { lastOk: false, keysOk: true },
  ],
  [
    "Wr --report-only on the last line",
    (t) =>
      t.replace(
        /(abs-path-literal-guard\.mjs --mode ci --base-sha "[^"\n]*")$/m,
        "$1 --report-only",
      ),
    { lastOk: false, keysOk: true },
  ],
  [
    "We a trailing `exit 0` line after the changed-files line",
    (t) =>
      insertAfter(
        t,
        /abs-path-literal-guard\.mjs --mode ci --base-sha "[^"\n]*"$/,
        ["          exit 0"],
      ),
    { lastOk: false, keysOk: true },
  ],
];
describe("enforce.yml step: each of the two assertions kills its own mutants", () => {
  for (const [name, mutate, want] of MUTANTS_2R) {
    test(`mutant ${name}: the two assertions give ${JSON.stringify(want)}`, () => {
      const lf = yml.replace(/\r\n/g, "\n");
      const mutated = mutate(lf);
      assert.notEqual(mutated, lf, "the mutation must change the text");
      assert.equal(lastCommandIsRedChangedFilesLine(mutated), want.lastOk);
      assert.equal(shellKeyLinesOf(mutated).length === 0, want.keysOk);
    });
  }
  test("each assertion alone is not enough: some mutant passes (1) but fails (2), another passes (2) but fails (1)", () => {
    assert.ok(MUTANTS_2R.some(([, , w]) => w.lastOk && !w.keysOk));
    assert.ok(MUTANTS_2R.some(([, , w]) => !w.lastOk && w.keysOk));
  });
});

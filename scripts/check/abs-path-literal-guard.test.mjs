// abs-path-literal-guard.test.mjs -- HYK-476 slice A + B-1.
//
// Synthetic inputs only: source text held in strings, and throw-away git
// repositories under os.tmpdir(). The real repository's full-scan values are
// NEVER asserted here (they are recorded in the round's result file; the
// guard is report-only in this change). Absolute-path text is assembled from
// parts so this file itself carries no absolute-path literal.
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
  test("without report-only a violation exits 1 and prints plain file:line lines", () => {
    const rep = formatReport(
      buildResult([["a/b.mjs", `readFileSync(${L});`]]),
      {
        reportOnly: false,
        mode: "ci",
      },
    );
    assert.equal(rep.exitCode, 1);
    assert.match(rep.lines[0], /^a\/b\.mjs:1: V1: /);
    assert.equal(rep.stream, "stderr");
  });
  test("without report-only and no violation exits 0 (a stale marker only warns)", () => {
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
    assert.match(errs[0], /internal error -- synthetic failure -- fail-closed/);
  });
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

  test("ci mode without --report-only exits 1 and names file:line on stderr", () => {
    prepare();
    try {
      const r = runGuard(dir, ["--mode", "ci", "--base-sha", base]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /src\/bad\.mjs:3: V2: /);
      assert.match(r.stderr, /src\/bad\.mjs:4: V1: /);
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
      assert.match(staged.stderr, /a\.mjs:3: V2: /);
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

// ---- the CI step is report-only without swallowing -------------------------
describe("enforce.yml step: report-only without swallowing", () => {
  const yml = readFileSync(ENFORCE_YML, "utf8");
  const lines = yml.split("\n");
  const start = lines.findIndex((l) =>
    /^\s*- name: abs-path-literal-guard/.test(l),
  );
  const prevName = lines.findIndex((l) =>
    /^\s*- name: live-harness-scratch-guard/.test(l),
  );
  const end = (() => {
    for (let i = start + 1; i < lines.length; i++) {
      if (/^\s*- name:/.test(lines[i])) return i;
    }
    return lines.length;
  })();
  const step = lines.slice(start, end).join("\n");

  test("the step exists exactly once, named with report-only and HYK-476", () => {
    assert.ok(start > 0, "step not found");
    assert.equal(
      lines.filter((l) => /^\s*- name: abs-path-literal-guard/.test(l)).length,
      1,
    );
    assert.match(lines[start], /report-only/);
    assert.match(lines[start], /HYK-476/);
  });
  test("it sits directly after the live-harness-scratch-guard step", () => {
    assert.ok(prevName > 0 && prevName < start);
    const between = lines
      .slice(prevName + 1, start)
      .filter((l) => /^\s*- name:/.test(l));
    assert.deepEqual(between, []);
  });
  test("it runs the ci-mode scan and the full count, both with --report-only", () => {
    assert.match(
      step,
      /node scripts\/check\/abs-path-literal-guard\.mjs --mode ci --base-sha "\$\{\{ steps\.quality_base\.outputs\.sha \}\}" --report-only/,
    );
    assert.match(
      step,
      /node scripts\/check\/abs-path-literal-guard\.mjs --mode full --report-only/,
    );
  });
  test("no swallowing: no continue-on-error, no || true / : , no ; exit 0, no set +e, no if:", () => {
    for (const bad of [
      /continue-on-error/,
      /\|\|\s*(true|:|exit\s+0)/,
      /;\s*exit\s+0/,
      /set\s+\+e/,
      /^\s*if:/m,
      /\|\s*(cat|tee)\b/,
    ]) {
      assert.doesNotMatch(step, bad);
    }
  });
});

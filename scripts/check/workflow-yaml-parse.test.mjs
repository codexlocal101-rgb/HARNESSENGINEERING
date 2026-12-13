// HYK-368-install-gate-1 (judgment 1920 §7-2): every workflow file under
// `.github/workflows/` must be readable by a REAL YAML parser.
//
// Why this exists: the HYK-476 B-2 round-1 version of enforce.yml carried a
// step line `- name: x (B-2: y)` -- an unquoted `: ` inside a plain scalar --
// which is not valid YAML (prettier's yaml parser and PyYAML both failed at
// that line) yet the round-1 review approved it, because nothing in this
// repository ever read a workflow with a parser: quality-check lints only
// .mjs and does not format .yml. This file is that missing check.
//
// Parser choice: prettier's built-in yaml parser (`prettier.format` with
// `parser: "yaml"`), because prettier is ALREADY a devDependency
// (package.json) -- no new dependency, and its SyntaxError carries a
// line/column (`err.loc.start`) that this test reports with the file name.
//
// Zero workflow files is RED, never a quiet green: an empty (or missing)
// workflows folder means "nothing was checked", which is exactly the silent
// pass this test must not give. A blank (whitespace-only) file is RED too.
//
// HONEST LIMIT: "readable by this parser" is NOT "accepted by GitHub".
// GitHub Actions additionally validates the workflow schema (known keys,
// `on:`, `jobs:` shape, expression syntax) and rejects things a plain YAML
// parser reads happily; this test cannot see any of that. It catches only
// the class "the file is not even valid YAML". It also does not know that
// prettier's yaml parser and GitHub's can disagree on YAML corner cases.
//
// Installed targets: this file is deliberately NOT copied to solo-full
// targets (decision with values, install.mjs comment after the ambient-gate
// block): on a target without prettier in node_modules it cannot load prettier
// (red at load, not a skip), and install-net-closure.test.mjs runs every
// installed test on exactly such a target with 0 failures required. The
// installed enforce.yml is a verbatim copy of the file this test already
// parses here. The closure test pins this decision.
//
// Loading prettier (measured, 2026-12-13): the canonical runner
// (scripts/check/isolated-suite-runner.mjs, `npm test`, also CI) does not run
// tests in the checkout but in a fresh `git clone` of it under the temp
// folder, and that clone has NO node_modules -- a plain `import "prettier"`
// was RED there (runner run 1, ERR_MODULE_NOT_FOUND). So loadPrettier() first
// tries the normal import (works when run straight in a checkout), then
// falls back to the node_modules of this clone's git `origin`, which the
// runner's `git clone <root>` sets to the real checkout's path. HONEST LIMIT:
// that fallback reads the origin checkout's installed tooling (not its state);
// it works only while that checkout still has node_modules/prettier. If both
// routes fail the test is RED with both reasons -- never a skip, never green.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const WORKFLOWS_DIR = path.join(REPO_ROOT, ".github", "workflows");

// Imports prettier from `<root>/node_modules/prettier/index.mjs`.
export async function importPrettierFrom(root) {
  const entry = path.join(root, "node_modules", "prettier", "index.mjs");
  return import(pathToFileURL(entry).href);
}

function gitOriginPath(repoRoot) {
  try {
    const origin = execFileSync(
      "git",
      ["-C", repoRoot, "remote", "get-url", "origin"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    return path.isAbsolute(origin) ? origin : null;
  } catch {
    return null;
  }
}

export async function loadPrettier(repoRoot = REPO_ROOT) {
  let firstErr;
  try {
    return await import("prettier");
  } catch (err) {
    if (err?.code !== "ERR_MODULE_NOT_FOUND") throw err;
    firstErr = err;
  }
  const origin = gitOriginPath(repoRoot);
  let secondMessage = "no local-path git origin to look in";
  if (origin !== null) {
    try {
      return await importPrettierFrom(origin);
    } catch (err) {
      secondMessage = `${origin}: ${err?.code ?? err?.message}`;
    }
  }
  throw new Error(
    `prettier cannot be loaded -- ${firstErr.message} ; origin fallback: ${secondMessage}`,
  );
}

const prettier = await loadPrettier();

// Returns null when `text` parses, else `{ line, column, message }`.
// prettier's yaml parser throws a SyntaxError carrying `loc.start` (1-based
// line, 1-based column on the versions measured) for invalid YAML; the first
// message line is kept because later lines are a code frame.
async function parseOne(text) {
  try {
    await prettier.format(text, { parser: "yaml" });
    return null;
  } catch (err) {
    return {
      line: err?.loc?.start?.line ?? null,
      column: err?.loc?.start?.column ?? null,
      message: String(err?.message ?? err).split("\n")[0],
    };
  }
}

// Reads EVERY `.yml` / `.yaml` file directly inside `dir` (GitHub reads both
// spellings) and returns `{ files, failures }`. `failures[i]` =
// `{ file, line, column, message }`; line/column are null when the parser
// gave none. An unreadable / missing dir and a dir with no workflow file are
// reported as a failure with `file: null`.
export async function checkWorkflowDir(dir) {
  let names;
  try {
    names = readdirSync(dir)
      .filter((n) => /\.ya?ml$/i.test(n))
      .sort();
  } catch (err) {
    return {
      files: [],
      failures: [
        {
          file: null,
          line: null,
          column: null,
          message: `cannot read workflow folder ${dir}: ${err.code ?? err.message}`,
        },
      ],
    };
  }
  if (names.length === 0) {
    return {
      files: [],
      failures: [
        {
          file: null,
          line: null,
          column: null,
          message: `no workflow file (.yml/.yaml) under ${dir} -- nothing was checked`,
        },
      ],
    };
  }
  const failures = [];
  for (const name of names) {
    const text = readFileSync(path.join(dir, name), "utf8");
    if (text.trim() === "") {
      failures.push({
        file: name,
        line: null,
        column: null,
        message: "workflow file is blank",
      });
      continue;
    }
    const failure = await parseOne(text);
    if (failure) failures.push({ file: name, ...failure });
  }
  return { files: names, failures };
}

function describeFailures(failures) {
  return failures
    .map(
      (f) =>
        `${f.file ?? "(folder)"}:${f.line ?? "?"}:${f.column ?? "?"} ${f.message}`,
    )
    .join("\n");
}

async function withTempWorkflowDir(files, body) {
  const dir = mkdtempSync(path.join(tmpdir(), "hyk368ig-wfyaml-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(path.join(dir, name), text, "utf8");
    }
    return await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const REAL_ENFORCE_TEXT = readFileSync(
  path.join(WORKFLOWS_DIR, "enforce.yml"),
  "utf8",
);

// The round-1 B-2 defect shape, injected into a synthetic COPY of the real
// enforce.yml (never the real file): an unquoted `: ` inside a step name.
const ANCHOR_LINE = "      - name: hooks POSIX syntax check";
const DEFECT_LINE = `${ANCHOR_LINE} (B-2: y)`;

function defectCopy() {
  const mutated = REAL_ENFORCE_TEXT.replace(ANCHOR_LINE, DEFECT_LINE);
  assert.notEqual(
    mutated,
    REAL_ENFORCE_TEXT,
    "fixture assumption: the anchor step line must exist in enforce.yml exactly as written above",
  );
  const expectedLine =
    mutated.split(/\r?\n/).findIndex((l) => l === DEFECT_LINE) + 1;
  assert.ok(expectedLine > 0, "the injected defect line must be found");
  return { mutated, expectedLine };
}

test("every real workflow file under .github/workflows parses as YAML (and at least one exists)", async () => {
  const { files, failures } = await checkWorkflowDir(WORKFLOWS_DIR);
  assert.ok(
    files.includes("enforce.yml"),
    `expected enforce.yml among the files read; read ${JSON.stringify(files)}`,
  );
  assert.deepEqual(
    failures,
    [],
    `workflow YAML parse failures:\n${describeFailures(failures)}`,
  );
});

test("RED: the B-2 round-1 defect (`- name: x (B-2: y)`) in a synthetic copy of enforce.yml is reported with file and line", async () => {
  const { mutated, expectedLine } = defectCopy();
  await withTempWorkflowDir({ "enforce.yml": mutated }, async (dir) => {
    const { files, failures } = await checkWorkflowDir(dir);
    assert.deepEqual(files, ["enforce.yml"]);
    assert.equal(failures.length, 1, JSON.stringify(failures));
    assert.equal(failures[0].file, "enforce.yml");
    assert.equal(failures[0].line, expectedLine);
    assert.equal(typeof failures[0].column, "number");
    assert.ok(failures[0].message.length > 0);
  });
});

test("GREEN control: an unmodified synthetic copy of enforce.yml has no failure (so the RED above is the defect, not the copy)", async () => {
  await withTempWorkflowDir(
    { "enforce.yml": REAL_ENFORCE_TEXT },
    async (dir) => {
      const { files, failures } = await checkWorkflowDir(dir);
      assert.deepEqual(files, ["enforce.yml"]);
      assert.deepEqual(failures, [], describeFailures(failures));
    },
  );
});

test("CRLF line endings (a Windows autocrlf checkout) parse the same as LF", async () => {
  const crlf = REAL_ENFORCE_TEXT.replace(/\r?\n/g, "\r\n");
  await withTempWorkflowDir({ "enforce.yml": crlf }, async (dir) => {
    const { failures } = await checkWorkflowDir(dir);
    assert.deepEqual(failures, [], describeFailures(failures));
  });
});

test("ALL files are read, not just the first: a good a.yml plus a bad b.yml reports exactly b.yml", async () => {
  const { mutated } = defectCopy();
  await withTempWorkflowDir(
    { "a.yml": REAL_ENFORCE_TEXT, "b.yml": mutated, "notes.md": "a: b: c" },
    async (dir) => {
      const { files, failures } = await checkWorkflowDir(dir);
      assert.deepEqual(files, ["a.yml", "b.yml"]);
      assert.deepEqual(
        failures.map((f) => f.file),
        ["b.yml"],
      );
    },
  );
});

test("the bad file is found when it sorts FIRST too (not just last)", async () => {
  const { mutated } = defectCopy();
  await withTempWorkflowDir(
    { "a.yml": mutated, "b.yml": REAL_ENFORCE_TEXT },
    async (dir) => {
      const { failures } = await checkWorkflowDir(dir);
      assert.deepEqual(
        failures.map((f) => f.file),
        ["a.yml"],
      );
    },
  );
});

test(".yaml spelling is read as well", async () => {
  const { mutated } = defectCopy();
  await withTempWorkflowDir({ "x.yaml": mutated }, async (dir) => {
    const { files, failures } = await checkWorkflowDir(dir);
    assert.deepEqual(files, ["x.yaml"]);
    assert.deepEqual(
      failures.map((f) => f.file),
      ["x.yaml"],
    );
  });
});

test("zero workflow files is RED (never a quiet green): an empty folder, a folder with only a non-yaml file, and a missing folder", async () => {
  await withTempWorkflowDir({}, async (dir) => {
    const r = await checkWorkflowDir(dir);
    assert.deepEqual(r.files, []);
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].message, /no workflow file/);
  });
  await withTempWorkflowDir(
    { "README.md": "# not a workflow" },
    async (dir) => {
      const r = await checkWorkflowDir(dir);
      assert.deepEqual(r.files, []);
      assert.equal(r.failures.length, 1);
    },
  );
  await withTempWorkflowDir({}, async (dir) => {
    const r = await checkWorkflowDir(path.join(dir, "does-not-exist"));
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].message, /cannot read workflow folder/);
  });
});

test("a blank (whitespace-only) workflow file is RED", async () => {
  await withTempWorkflowDir({ "empty.yml": "  \n\n" }, async (dir) => {
    const r = await checkWorkflowDir(dir);
    assert.deepEqual(
      r.failures.map((f) => [f.file, f.message]),
      [["empty.yml", "workflow file is blank"]],
    );
  });
});

// The runner-clone fallback (see "Loading prettier" above): the path logic is
// proven here on a synthetic "origin" that holds a stub prettier; the real
// chain (runner clone -> origin -> real node_modules) is what `npm test` and
// CI exercise.
test("importPrettierFrom: finds <root>/node_modules/prettier/index.mjs, and rejects when the root has none", async () => {
  await withTempWorkflowDir({}, async (root) => {
    const pkgDir = path.join(root, "node_modules", "prettier");
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      path.join(pkgDir, "index.mjs"),
      'export async function format() { return "stub-from-origin"; }\n',
      "utf8",
    );
    const mod = await importPrettierFrom(root);
    assert.equal(
      await mod.format("a: 1", { parser: "yaml" }),
      "stub-from-origin",
    );
    await assert.rejects(importPrettierFrom(path.join(root, "nowhere")), {
      code: "ERR_MODULE_NOT_FOUND",
    });
  });
});

test("the prettier this file really uses is the real one: it throws a located SyntaxError for the B-2 shape (not a stub that formats anything)", async () => {
  await assert.rejects(
    prettier.format("steps:\n  - name: x (B-2: y)\n", { parser: "yaml" }),
    (err) => err?.loc?.start?.line === 2,
  );
});

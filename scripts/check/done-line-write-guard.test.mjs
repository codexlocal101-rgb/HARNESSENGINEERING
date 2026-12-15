// HYK-186 2R §2 -- done-line-write-guard.mjs (PreToolUse hook wiring
// finalize-done.mjs to the worker's actual completion path).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { copyFileSync, existsSync, realpathSync } from "node:fs";
import { checkDoneLineWrite } from "./done-line-write-guard.mjs";
// HYK-512 2b: the consumer's own DONE reading (the second basis of the input
// shape table) and the child-env helper the finalize-done tests use.
import { DONE_RE, maskQuotedMarkerRegions } from "./relay-handshake.mjs";
import { isolatedChildEnv } from "./admission-ledger-env-isolation.mjs";

const CLI_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "done-line-write-guard.mjs",
);
const FAKE_ROOT = "C:/fake-repo-root-hyk186";

// The CLI resolves its own repoRoot() via `git rev-parse --show-toplevel`
// on its actual cwd (it takes no injectable root, unlike checkDoneLineWrite
// -- that is the real production shape a Claude Code hook process gets
// launched with: no argv, just stdin JSON, cwd = the repo). E2E tests below
// therefore anchor their file_path under the REAL repo root so the CLI's
// own resolution lines up -- read-only path-string comparison, no file is
// actually created or touched at any of these paths.
const REAL_ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
})
  .trim()
  .replace(/\\/g, "/");

function runCliWithStdin(payload) {
  const res = spawnSync(process.execPath, [CLI_PATH], {
    input: JSON.stringify(payload),
    encoding: "utf8",
  });
  assert.equal(
    res.error,
    undefined,
    `spawn must succeed: ${res.error?.message}`,
  );
  assert.notEqual(res.status, null, "process must not be signal-killed");
  return {
    exit: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

// --- pure function tests ---

test("checkDoneLineWrite: Write with a >>> DONE line into .harness/coder.md -> blocked", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/coder.md`,
    toolInput: {
      content: "task_id: X\n\n>>> DONE: CODER @ 2026-08-10 00:00 KST\n",
    },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /finalize-done\.mjs coder \.harness/);
});

test("checkDoneLineWrite: Write to .harness/coder.md WITHOUT a DONE line -> allowed (report body still editable)", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/coder.md`,
    toolInput: { content: "task_id: X\n\nreport body, no done line yet\n" },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, true);
});

test("checkDoneLineWrite: Edit introducing a DONE line via new_string -> blocked", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/review.md`,
    toolInput: {
      new_string: ">>> DONE: REVIEW-CODEX @ 2026-08-10 00:00 KST\n",
    },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /finalize-done\.mjs review \.harness/);
});

test("checkDoneLineWrite: MultiEdit with a DONE line in one of several edits -> blocked", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/verify.md`,
    toolInput: {
      edits: [
        { old_string: "a", new_string: "b" },
        {
          old_string: "c",
          new_string: ">>> DONE: VERIFY @ 2026-08-10 00:00 KST\n",
        },
      ],
    },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, false);
});

test("checkDoneLineWrite: task file (.harness/coder-task.md) is untouched by this guard (role-guard.mjs's job, not this one)", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/coder-task.md`,
    toolInput: { content: ">>> DONE: CODER @ 2026-08-10 00:00 KST\n" },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, true, "task files are not RESULT_FILE_RE-regulated");
});

test("checkDoneLineWrite: unrelated file (source code) -> allowed", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/scripts/check/whatever.mjs`,
    toolInput: { content: ">>> DONE: this is just a code comment @ x\n" },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, true);
});

test("checkDoneLineWrite: mid-line/malformed DONE-shaped text (not column-0) -> allowed (mirrors relay-handshake's own DONE_RE anchoring, not a looser/stricter match)", () => {
  const result = checkDoneLineWrite({
    filePath: `${FAKE_ROOT}/.harness/coder.md`,
    toolInput: {
      content: "status: >>> DONE: midline @ 2026-08-10 00:00 KST\n",
    },
    repoRoot: FAKE_ROOT,
  });
  assert.equal(result.ok, true);
});

// --- production entry point, driven directly (§2 요구: 테스트 helper만
// 부르는 결선은 헛시험) -- real CLI process, real stdin JSON shaped exactly
// like Claude Code's PreToolUse hook payload. ---

test("E2E CLI: Write tool_name + >>> DONE content into .harness/coder.md -> exit 2, stderr names finalize-done.mjs", () => {
  const result = runCliWithStdin({
    tool_name: "Write",
    tool_input: {
      file_path: `${REAL_ROOT}/.harness/coder.md`,
      content: "task_id: X\n\n>>> DONE: CODER @ 2026-08-10 00:00 KST\n",
    },
  });
  assert.equal(result.exit, 2);
  assert.match(result.stderr, /finalize-done\.mjs coder \.harness/);
});

test("E2E CLI: Edit tool_name, DONE line in new_string, into .harness/review.md -> exit 2", () => {
  const result = runCliWithStdin({
    tool_name: "Edit",
    tool_input: {
      file_path: `${REAL_ROOT}/.harness/review.md`,
      old_string: "x",
      new_string: ">>> DONE: REVIEW-CODEX @ 2026-08-10 00:00 KST\n",
    },
  });
  assert.equal(result.exit, 2);
});

test("E2E CLI: same Write tool_name, no DONE line -> exit 0 (allowed)", () => {
  const result = runCliWithStdin({
    tool_name: "Write",
    tool_input: {
      file_path: `${REAL_ROOT}/.harness/coder.md`,
      content: "task_id: X\n\nreport body\n",
    },
  });
  assert.equal(result.exit, 0);
});

test("E2E CLI: a non-write tool_name (e.g. Bash) is never regulated by this hook -> exit 0 regardless of content", () => {
  const result = runCliWithStdin({
    tool_name: "Bash",
    tool_input: {
      command:
        "echo '>>> DONE: CODER @ 2026-08-10 00:00 KST' >> .harness/coder.md",
    },
  });
  assert.equal(
    result.exit,
    0,
    "this hook only regulates Edit/Write/MultiEdit tool_input.file_path -- Bash writes are the direct-file-edit limitation, documented, not silently intercepted here",
  );
});

test("E2E CLI: malformed/missing stdin JSON -> exit 0 (fail-open, never blocks on unreadable input)", () => {
  const res = spawnSync(process.execPath, [CLI_PATH], {
    input: "not json",
    encoding: "utf8",
  });
  assert.equal(res.status, 0);
});

// ---------------------------------------------------------------------------
// HYK-186 2R §5 변조1 (필수): 2번 결선 제거 -> 완료 보고가 다시 caller
// 시각(손으로 쓴 DONE)을 조용히 타는지 -> RED.
// ---------------------------------------------------------------------------
test("mutation 1 (필수): checkDoneLineWrite's block branch removed -> a hand-written future/backdated DONE line is silently allowed again -> RED", () => {
  const src = readFileSync(CLI_PATH, "utf8");
  // HYK-512 2b: the block branch is now the last line of checkDoneLineWrite.
  const target =
    "  return { ok: false, reason: blockedHandWrite(relative) };\n";
  const count = src.split(target).length - 1;
  assert.equal(
    count,
    1,
    `mutation target must appear exactly once (found ${count})`,
  );
  const mutated = src.replace(
    target,
    () =>
      "  return { ok: true, reason: blockedHandWrite(relative) }; // MUTATED: block removed\n",
  );
  const dir = mkdtempSync(join(tmpdir(), "done-guard-mut-"));
  // invokedDirectly checks the argv[1] suffix, and this module imports
  // "./path-normalize.mjs" by relative path -- the mutant must keep both
  // the exact path suffix AND a real sibling copy, or it either never runs
  // its CLI block at all or crashes on MODULE_NOT_FOUND (neither is a real
  // RED signal, both look like "exit != 0" for the wrong reason).
  const scriptsCheckDir = join(dir, "scripts", "check");
  mkdirSync(scriptsCheckDir, { recursive: true });
  const mutantPath = join(scriptsCheckDir, "done-line-write-guard.mjs");
  writeFileSync(mutantPath, mutated, "utf8");
  writeFileSync(
    join(scriptsCheckDir, "path-normalize.mjs"),
    readFileSync(join(dirname(CLI_PATH), "path-normalize.mjs"), "utf8"),
    "utf8",
  );
  try {
    const res = spawnSync(process.execPath, [mutantPath], {
      input: JSON.stringify({
        tool_name: "Write",
        tool_input: {
          file_path: `${REAL_ROOT}/.harness/coder.md`,
          content: "task_id: X\n\n>>> DONE: CODER @ 2020-01-01 00:00 KST\n",
        },
      }),
      encoding: "utf8",
    });
    assert.equal(
      res.status,
      0,
      "RED: with the block branch removed, a hand-written (caller-supplied timestamp) DONE line is silently allowed through the guard",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-512 slice 1 (shadow): the entry point computes a new location+identity
// verdict AFTER the old verdict is final and records only divergences, and only
// when HARNESS_PATH_SHADOW_LOG is set. Real CLI, synthetic repo + synthetic log.
// ---------------------------------------------------------------------------
const SHADOW_ENV = "HARNESS_PATH_SHADOW_LOG";
const DONE_CONTENT = ">>> DONE: CODER @ 2026-12-12 19:00:00 KST\n";

function shadowRun({ dir, filePath, log }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env[SHADOW_ENV];
  if (log !== undefined) env[SHADOW_ENV] = log;
  const r = spawnSync(process.execPath, [CLI_PATH], {
    cwd: dir,
    input: JSON.stringify({
      tool_name: "Write",
      tool_input: { file_path: filePath, content: DONE_CONTENT },
    }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function withShadowRepo(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "done-guard-shadow-")));
  const logDir = realpathSync(
    mkdtempSync(join(tmpdir(), "done-guard-shadowlog-")),
  );
  try {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    return fn(dir, join(logDir, "shadow.jsonl"), logDir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(logDir, { recursive: true, force: true });
  }
}

const shadowLines = (log) =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

// HYK-512 2b: the cell this one used to be ("old allow, ONE line old=allow
// new=deny", c26dd9a) is the very spelling 2b now closes: the hook itself reads the
// real location, so old = new = deny and the shadow has nothing left to record.
test("(S1) shadow (2b): a leading-space spelling of coder.md with a DONE line -> refused (exit 2) by rule A, same bytes with the shadow on or off, and NO line (old = new = deny)", () => {
  withShadowRepo((dir, log) => {
    const filePath = ` ${dir}/.harness/coder.md`;
    const base = shadowRun({ dir, filePath });
    const withLog = shadowRun({ dir, filePath, log });
    assert.equal(base.status, 2);
    assert.equal(base.stdout, "");
    assert.match(
      base.stderr,
      /another spelling of the result file '\.harness\/coder\.md' \(inside\)/,
    );
    assert.deepEqual(
      withLog,
      base,
      "exit code, stdout and stderr identical with the shadow on",
    );
    assert.deepEqual(shadowLines(log), []);
  });
});

test("(S2) shadow: env unset or empty -> no log file and the same verdict", () => {
  withShadowRepo((dir, log) => {
    const filePath = ` ${dir}/.harness/coder.md`;
    const unset = shadowRun({ dir, filePath });
    const empty = shadowRun({ dir, filePath, log: "" });
    assert.deepEqual(empty, unset);
    assert.equal(existsSync(log), false);
  });
});

test("(S3) shadow: same verdict (plain path, DONE line -> deny both) -> exit 2 unchanged and NO line", () => {
  withShadowRepo((dir, log) => {
    const filePath = `${dir}/.harness/coder.md`;
    const base = shadowRun({ dir, filePath });
    const withLog = shadowRun({ dir, filePath, log });
    assert.equal(base.status, 2);
    assert.deepEqual(withLog, base);
    assert.equal(existsSync(log), false);
  });
});

test("(S4) shadow: an unusable log path cannot change the hook result", () => {
  withShadowRepo((dir, log, logDir) => {
    const filePath = ` ${dir}/.harness/coder.md`;
    const base = shadowRun({ dir, filePath });
    assert.deepEqual(shadowRun({ dir, filePath, log: logDir }), base);
    assert.deepEqual(
      shadowRun({ dir, filePath, log: join(logDir, "no", "dir", "s.jsonl") }),
      base,
    );
  });
});

// HYK-512 2b: with the location judgement gone (path-identity.mjs missing or
// broken, or role-guard.mjs -- the shared reader -- missing) the hook still loads,
// and a write that carries a DONE line is refused as "module-unavailable" (rule B):
// nothing is let through because the judgement is not there. The shadow log stays
// empty either way (it only records a divergence).
test("(S5) shadow (2b): a missing or broken path-identity.mjs / role-guard.mjs next to the hook -> the DONE-line spelling is refused as module-unavailable (exit 2), never let through; no log line", () => {
  withShadowRepo((dir, log) => {
    const filePath = ` ${dir}/.harness/coder.md`;
    const bodies = [
      null,
      "export const x = ;",
      "throw new Error('boom at load');",
    ];
    for (const withRoleGuard of [false, true]) {
      for (const body of bodies) {
        const sandbox = realpathSync(
          mkdtempSync(join(tmpdir(), "done-guard-broken-")),
        );
        try {
          const sc = join(sandbox, "scripts", "check");
          mkdirSync(sc, { recursive: true });
          const copies = ["done-line-write-guard.mjs", "path-normalize.mjs"];
          if (withRoleGuard) copies.push("role-guard.mjs", "packet-gate.mjs");
          for (const f of copies) {
            copyFileSync(join(dirname(CLI_PATH), f), join(sc, f));
          }
          if (body !== null) writeFileSync(join(sc, "path-identity.mjs"), body);
          const env = {
            ...process.env,
            GIT_CEILING_DIRECTORIES: join(dir, ".."),
            [SHADOW_ENV]: log,
          };
          const r = spawnSync(
            process.execPath,
            [join(sc, "done-line-write-guard.mjs")],
            {
              cwd: dir,
              input: JSON.stringify({
                tool_name: "Write",
                tool_input: { file_path: filePath, content: DONE_CONTENT },
              }),
              encoding: "utf8",
              env,
            },
          );
          const label = `roleGuard=${withRoleGuard} body=${String(body)}`;
          assert.equal(r.status, 2, label);
          assert.equal(r.stdout, "", label);
          assert.match(r.stderr, /\(module-unavailable\)/, label);
          assert.equal(existsSync(log), false, label);
        } finally {
          rmSync(sandbox, { recursive: true, force: true });
        }
      }
    }
  });
});

// ===========================================================================
// HYK-512 slice 2b (ENFORCE; owner ruling 1720 section 1): the hook no longer
// trusts the letters of the path when the text it is asked to write carries a
// `>>> DONE:` line. The real location is read by the SAME judgement role-guard
// 2a / 2a-2 use (role-guard.mjs resolveOutside / dotDotFolds / unlocalCause,
// path-identity resolveForEnforce behind the same 200 ms budget):
//   rule A: a candidate that really is `.harness/{coder,review,verify}.md` (inside
//     the repo, or the same file by dev+ino) -> refused, whatever the spelling;
//   rule B: a candidate without a local identity (remote, unresolvable,
//     non-canonical), the time budget, or an unavailable judgement -> refused.
// Both only when the written text carries a DONE line; a write without one keeps
// the old verdict and the old words (no location is even asked). The hook has no
// role rule, so every role (and an unset role) gets the same answer.
//
// Cells run over an in-memory fake Windows volume injected through
// `identityOptions` (platform 'win32', statFn, realpathFn, hostNames), so the
// Windows spellings are exercised on every OS (no skipped cell on Linux / Node 20);
// the real hook CLI cells use a synthetic temp repo. Every expected value is
// written by hand; the "old" column is what c26dd9a said (probe-2b, 19 spellings).
// The cells are registered through `cell()` so the mutation cells at the bottom can
// run the very same cells against a mutated copy of the hook and name the red ones.
// ===========================================================================
const CELLS_2B = [];
function cell(name, fn) {
  CELLS_2B.push({ name, fn });
  test(name, () => fn(checkDoneLineWrite));
}
function failedCells(check) {
  const failed = [];
  for (const c of CELLS_2B) {
    try {
      c.fn(check);
    } catch {
      failed.push(c.name);
    }
  }
  return failed;
}

const err2b = (code) => Object.assign(new Error(code), { code });

// A tiny fake Windows volume (same idea as the role-guard 2a cells): files =
// [{ p, ino? }] (folders are implied), shorts = 8.3 name -> long name, links =
// junction ("from" -> "to").
function makeVolume2b({ files, shorts = {}, links = {} }) {
  const calls = [];
  const nodes = new Map();
  let next = 1000n;
  const key = (segs) => segs.join("\\").toLowerCase();
  for (const f of files) {
    const segs = f.p.split("\\").filter(Boolean);
    for (let i = 1; i <= segs.length; i += 1) {
      const k = key(segs.slice(0, i));
      if (!nodes.has(k)) {
        nodes.set(k, {
          real: segs.slice(0, i).join("\\") + (i === 1 ? "\\" : ""),
          ino: next++,
        });
      }
    }
    if (f.ino !== undefined) nodes.get(key(segs)).ino = f.ino;
  }
  const linkList = Object.entries(links).map(([from, to]) => [
    key(from.split("\\").filter(Boolean)),
    to.split("\\").filter(Boolean),
  ]);
  const lookup = (raw) => {
    if (raw.startsWith("\\")) throw err2b("ENOENT");
    let segs = raw
      .replace(/\//g, "\\")
      .split("\\")
      .filter(Boolean)
      .map((s) => shorts[s.toLowerCase()] ?? s);
    for (let round = 0; round < 8; round += 1) {
      let replaced = false;
      for (let i = 1; i <= segs.length && !replaced; i += 1) {
        const hit = linkList.find(([k]) => k === key(segs.slice(0, i)));
        if (hit) {
          segs = [...hit[1], ...segs.slice(i)];
          replaced = true;
        }
      }
      if (!replaced) break;
    }
    const node = nodes.get(key(segs));
    if (!node) throw err2b("ENOENT");
    return node;
  };
  return {
    calls,
    statFn(p) {
      calls.push(`stat:${p}`);
      return { dev: 1n, ino: lookup(p).ino };
    },
    realpathFn(p) {
      calls.push(`real:${p}`);
      return lookup(p).real;
    },
  };
}

const E_REPO = String.raw`C:\Users\Administrator\Documents\HARNESSENGINEERING`;
const E_ROOT = E_REPO.replace(/\\/g, "/");
const E_SCRATCH = String.raw`C:\Users\Administrator\AppData\Local\Temp\claude\sp2b`;
const E_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "myhost"]);
const E_TAIL = String.raw`Users\Administrator\Documents\HARNESSENGINEERING\.harness\coder.md`;

// `resultFiles: false` = the three result files do not exist yet (a fresh round).
function volume2b({ resultFiles = true } = {}) {
  return makeVolume2b({
    files: [
      ...(resultFiles
        ? [
            { p: `${E_REPO}\\.harness\\coder.md`, ino: 206n },
            { p: `${E_REPO}\\.harness\\review.md`, ino: 204n },
            { p: `${E_REPO}\\.harness\\verify.md`, ino: 205n },
            { p: `${E_REPO}\\hard-coder.md`, ino: 206n },
            { p: `${E_SCRATCH}\\linked-coder.md`, ino: 206n },
          ]
        : []),
      { p: `${E_REPO}\\.harness\\coder-task.md`, ino: 201n },
      { p: `${E_REPO}\\scripts\\check\\x.mjs`, ino: 208n },
      { p: `${E_SCRATCH}\\note.md`, ino: 301n },
      { p: String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`, ino: 303n },
    ],
    shorts: { "admini~1": "Administrator", "harnes~1": "HARNESSENGINEERING" },
    links: { [`${E_SCRATCH}\\jx`]: E_REPO },
  });
}

function opts2b(vol) {
  return {
    platform: "win32",
    statFn: vol.statFn,
    realpathFn: vol.realpathFn,
    hostNames: E_HOSTS,
    home: String.raw`C:\Users\Administrator`,
  };
}

const DONE_TEXT_2B = "task_id: X\n>>> DONE: CODER @ 2026-12-14 16:00:00 KST\n";
const PLAIN_TEXT_2B = "task_id: X\nreport body only, no marker line\n";
const OLD_WORDS_2B =
  /is not a regulated result file$|outside the repo root; not regulated$|no '>>> DONE:' line in this write to /;

function run2b(check, text, content, extra = {}) {
  const vol = volume2b(extra.volume);
  const r = check({
    filePath: text,
    toolInput: { file_path: text, content },
    repoRoot: E_ROOT,
    identity: extra.identity,
    identityOptions: { ...opts2b(vol), ...extra.identityOptions },
  });
  return { r, vol };
}

// [name, spelling, old c26dd9a verdict of the DONE write, new verdict, words the
// refusal must carry]. Old verdict "a" = allow, "d" = deny (probe-2b + 2a-2).
const FORMS_2B = [
  [
    "canonical long",
    `C:\\${E_TAIL}`,
    "d",
    "d",
    ["is blocked", "finalize-done.mjs coder .harness"],
  ],
  // The three result files exist in the fake volume, so a name that is the same
  // file (dev+ino) reads as `member:<file>`; a volume without them reads `inside`
  // (the "result file does not exist yet" cell below).
  [
    "8.3 user folder",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\.harness\coder.md`,
    "a",
    "d",
    [
      "another spelling of the result file '.harness/coder.md' (member:.harness/coder.md)",
    ],
  ],
  [
    "8.3 repo folder",
    String.raw`C:\Users\Administrator\Documents\HARNES~1\.harness\coder.md`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "\\\\?\\ prefix",
    `\\\\?\\C:\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "\\\\.\\ prefix",
    `\\\\.\\C:\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "UNC localhost",
    `\\\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "UNC 127.0.0.1",
    `\\\\127.0.0.1\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  ["leading space", ` C:\\${E_TAIL}`, "a", "d", ["(member:.harness/coder.md)"]],
  [
    "trailing space",
    `C:\\${E_TAIL} `,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "stream ::$DATA",
    `C:\\${E_TAIL}::$DATA`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "tilde ~",
    String.raw`~\Documents\HARNESSENGINEERING\.harness\coder.md`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "review.md 8.3",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\.harness\review.md`,
    "a",
    "d",
    [
      "'.harness/review.md' (member:.harness/review.md)",
      "finalize-done.mjs review .harness",
    ],
  ],
  [
    "verify.md \\\\?\\",
    `\\\\?\\C:\\${E_TAIL.replace("coder.md", "verify.md")}`,
    "a",
    "d",
    [
      "'.harness/verify.md' (member:.harness/verify.md)",
      "finalize-done.mjs verify .harness",
    ],
  ],
  [
    "hard link in the repo root",
    `${E_REPO}\\hard-coder.md`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "hard link outside the repo",
    `${E_SCRATCH}\\linked-coder.md`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "junction alias",
    `${E_SCRATCH}\\jx\\.harness\\coder.md`,
    "a",
    "d",
    ["(member:.harness/coder.md)"],
  ],
  [
    "dot-dot UNC 127 -> localhost",
    `\\\\.\\UNC\\127.0.0.1\\C$\\..\\..\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md, dot-dot)"],
  ],
  [
    "dot-dot UNC localhost -> localhost",
    `\\\\.\\UNC\\localhost\\C$\\..\\..\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md, dot-dot)"],
  ],
  [
    "dot-dot \\\\?\\C:\\..\\UNC",
    `\\\\?\\C:\\..\\UNC\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md, dot-dot)"],
  ],
  [
    "dot-dot \\\\.\\C:\\..\\UNC",
    `\\\\.\\C:\\..\\UNC\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(member:.harness/coder.md, dot-dot)"],
  ],
  [
    "dot-dot fold not fixed by the text",
    `\\??\\C:\\..\\UNC\\localhost\\C$\\${E_TAIL}`,
    "a",
    "d",
    ["(dot-dot:fold-unknown)"],
  ],
  [
    "driveless",
    `/${E_TAIL.replace(/\\/g, "/")}`,
    "a",
    "d",
    ["(unresolvable:driveless)"],
  ],
  [
    "trailing dot",
    `C:\\${E_TAIL}.`,
    "a",
    "d",
    ["(noncanonical:trailing-dot-space)"],
  ],
  [
    "remote UNC host",
    String.raw`\\fileserver\share\x.md`,
    "a",
    "d",
    ["(remote:unc-remote)"],
  ],
  // spellings that are NOT a result file and whose location is known: unchanged.
  [
    "other file in .harness (coder-task.md)",
    `C:\\${E_TAIL.replace("coder.md", "coder-task.md")}`,
    "a",
    "a",
    [],
  ],
  ["other file in the repo", `${E_REPO}\\scripts\\check\\x.mjs`, "a", "a", []],
  [
    "nonexistent folders in the repo",
    `${E_REPO}\\nope\\deeper\\x.md`,
    "a",
    "a",
    [],
  ],
  ["a scratch file outside the repo", `${E_SCRATCH}\\note.md`, "a", "a", []],
  [
    "the control room (outside, local)",
    String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`,
    "a",
    "a",
    [],
  ],
];

for (const [name, text, oldV, newV, words] of FORMS_2B) {
  cell(`(2b-A) ${name}: DONE line -> old ${oldV}, new ${newV}`, (check) => {
    const { r } = run2b(check, text, DONE_TEXT_2B);
    assert.equal(r.ok, newV === "a", r.reason);
    for (const w of words)
      assert.ok(r.reason.includes(w), `${w} in ${r.reason}`);
    if (oldV === "d")
      assert.equal(r.ok, false, "an old refusal is never an allow");
    if (name === "canonical long") {
      assert.ok(!r.reason.includes("another spelling"), r.reason);
    }
  });
  cell(`(2b-A) ${name}: no DONE line -> allow with the old words`, (check) => {
    const { r, vol } = run2b(check, text, PLAIN_TEXT_2B);
    assert.equal(r.ok, true, r.reason);
    assert.match(r.reason, OLD_WORDS_2B);
    assert.ok(!r.reason.includes("HYK-512"), r.reason);
    assert.equal(r.enforce, undefined);
    if (newV === "d" && name !== "canonical long") {
      assert.deepEqual(
        vol.calls,
        [],
        "no location is asked for a write without a DONE line",
      );
    }
  });
}

cell(
  "(2b-A) the result file does not exist yet (a fresh round): the same spellings are refused as (inside)",
  (check) => {
    const forms = [
      [
        String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\.harness\coder.md`,
        "(inside)",
      ],
      [`\\\\?\\C:\\${E_TAIL}`, "(inside)"],
      [` C:\\${E_TAIL}`, "(inside)"],
      [
        `\\\\.\\UNC\\127.0.0.1\\C$\\..\\..\\localhost\\C$\\${E_TAIL}`,
        "(inside, dot-dot)",
      ],
    ];
    for (const [text, word] of forms) {
      const { r } = run2b(check, text, DONE_TEXT_2B, {
        volume: { resultFiles: false },
      });
      assert.equal(r.ok, false, text);
      assert.ok(r.reason.includes(word), `${word} in ${r.reason}`);
      assert.equal(r.enforce.cause, "inside");
    }
  },
);

cell(
  "(2b-A) the refusal of rule B names how to get through (finalize-done) and the 2a hint",
  (check) => {
    const { r } = run2b(check, `C:\\${E_TAIL}.`, DONE_TEXT_2B);
    assert.equal(r.ok, false);
    assert.match(r.reason, /finalize-done\.mjs <role> \.harness/);
    assert.ok(
      r.reason.includes("rewrite the write with the long canonical path"),
      r.reason,
    );
    assert.deepEqual(r.enforce.rule, "B");
    assert.equal(r.enforce.cause, "noncanonical:trailing-dot-space");
  },
);

cell(
  "(2b-A) rule A answers with enforce.rule A and the resolver's why",
  (check) => {
    const { r } = run2b(check, `${E_REPO}\\hard-coder.md`, DONE_TEXT_2B);
    assert.equal(r.enforce.rule, "A");
    assert.equal(r.enforce.cause, "member:.harness/coder.md");
  },
);

cell(
  "(2b-F) a remote UNC host is never stat'ed or realpath'ed; no call at all for a DONE-free write",
  (check) => {
    const remote = String.raw`\\fileserver\share\x.md`;
    const withDone = run2b(check, remote, DONE_TEXT_2B);
    assert.equal(withDone.r.ok, false);
    assert.deepEqual(
      withDone.vol.calls.filter((c) => c.includes("fileserver")),
      [],
    );
    assert.deepEqual(run2b(check, remote, PLAIN_TEXT_2B).vol.calls, []);
  },
);

// -- budget / unavailable judgement ------------------------------------------
cell(
  "(2b-G) time budget over -> refused as timeout (rule B) for a DONE write; a DONE-free write is not asked",
  (check) => {
    let t = 0;
    const clock = () => (t += 1000);
    const text = `\\\\?\\C:\\${E_TAIL}`;
    const { r } = run2b(check, text, DONE_TEXT_2B, {
      identityOptions: { clock },
    });
    assert.equal(r.ok, false);
    assert.ok(r.reason.includes("(timeout)"), r.reason);
    assert.equal(r.enforce.rule, "B");
    const none = run2b(check, text, PLAIN_TEXT_2B, {
      identityOptions: { clock },
    });
    assert.equal(none.r.ok, true);
  },
);

for (const [label, identity] of [
  ["identity null", null],
  ["identity without resolveForEnforce", {}],
  [
    "resolver throws",
    {
      resolveForEnforce: () => {
        throw new Error("boom");
      },
    },
  ],
  ["resolver answers a number", { resolveForEnforce: () => 42 }],
]) {
  cell(
    `(2b-G) ${label} -> a DONE write is refused as module-unavailable, a DONE-free one is let through`,
    (check) => {
      const text = `\\\\?\\C:\\${E_TAIL}`;
      const { r } = run2b(check, text, DONE_TEXT_2B, { identity });
      assert.equal(r.ok, false);
      assert.ok(r.reason.includes("(module-unavailable)"), r.reason);
      assert.equal(run2b(check, text, PLAIN_TEXT_2B, { identity }).r.ok, true);
    },
  );
}

cell(
  "(2b-G) a resolver double is asked once per candidate set, only for a DONE write",
  (check) => {
    let asked = 0;
    const identity = {
      resolveForEnforce: () => {
        asked += 1;
        return {
          inside: [],
          anyLocal: true,
          unlocal: null,
          timedOut: false,
          ms: 0,
        };
      },
    };
    const text = `\\\\?\\C:\\${E_TAIL}`;
    assert.equal(run2b(check, text, PLAIN_TEXT_2B, { identity }).r.ok, true);
    assert.equal(asked, 0);
    assert.equal(run2b(check, text, DONE_TEXT_2B, { identity }).r.ok, true);
    assert.equal(asked, 1, "no `..` after a prefix -> one reading");
  },
);

// -- the code that reads whether a DONE line is present ------------------------
// Three cells (owner ruling 1720 section 1-1): (1) fold and compare, (2) the same
// input on two bases (this hook and the consumer relay-handshake DONE_RE behind
// the same masking it reads through), (3) substring (a DONE line among other
// characters). Hand-written expectations: [name, text, hook refuses, consumer
// accepts]. The invariant checked for every row: consumer accepts => hook refuses.
const DONE_LINE_2B = ">>> DONE: CODER @ 2026-12-14 16:00:00 KST";
const SHAPES_2B = [
  ["plain line", `${DONE_LINE_2B}\n`, true, true],
  [
    "lower case keyword",
    ">>> done: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  [
    "mixed case keyword",
    ">>> Done: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  [
    "no space after >>>",
    ">>>DONE: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  ["tab after >>>", ">>>\tDONE: CODER @ 2026-12-14 16:00:00 KST\n", true, true],
  [
    "no-break space after >>>",
    ">>>\u00a0DONE: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  [
    "ideographic space after >>>",
    ">>>\u3000DONE: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  [
    "newline between >>> and DONE",
    ">>>\nDONE: CODER @ 2026-12-14 16:00:00 KST\n",
    true,
    true,
  ],
  ["CRLF file", `task_id: X\r\n${DONE_LINE_2B}\r\n`, true, true],
  ["lone CR before the line", `task_id: X\r${DONE_LINE_2B}\r`, true, true],
  ["LF line after text lines", `a\nb\n${DONE_LINE_2B}\nc\n`, true, true],
  ["BOM on an earlier line", `\uFEFF\n${DONE_LINE_2B}\n`, true, true],
  ["leading space", ` ${DONE_LINE_2B}\n`, false, false],
  ["leading tab", `\t${DONE_LINE_2B}\n`, false, false],
  [
    "four leading spaces (indented code)",
    `    ${DONE_LINE_2B}\n`,
    false,
    false,
  ],
  ["BOM on the same line", `\uFEFF${DONE_LINE_2B}\n`, false, false],
  [
    "zero-width space after >>>",
    ">>>\u200bDONE: CODER @ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  [
    "full-width >>>",
    "＞＞＞ DONE: CODER @ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  [
    "full-width DONE",
    ">>> ＤＯＮＥ: CODER @ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  [
    "full-width colon",
    ">>> DONE： CODER @ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  [
    "full-width @",
    ">>> DONE: CODER ＠ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  ["mid-line after other text", `status: ${DONE_LINE_2B}\n`, false, false],
  ["glued to the end of other text", `xx${DONE_LINE_2B}\n`, false, false],
  ["no @", ">>> DONE: CODER 2026-12-14 16:00:00 KST\n", false, false],
  [
    "@ on the next line",
    ">>> DONE: CODER\n@ 2026-12-14 16:00:00 KST\n",
    false,
    false,
  ],
  // the hook is stricter than the consumer here (the consumer reads a quoted
  // marker as not a marker; the hook refuses a hand-written line wherever it sits).
  ["inside a fenced block", `\`\`\`\n${DONE_LINE_2B}\n\`\`\`\n`, true, false],
  ["inside an HTML comment", `<!--\n${DONE_LINE_2B}\n-->\n`, true, false],
];

const consumerAccepts2b = (text) =>
  [...maskQuotedMarkerRegions(text).matchAll(DONE_RE)].length > 0;
const CANON_2B = `${E_ROOT}/.harness/coder.md`;

for (const [name, text, hookRefuses, consumerTakes] of SHAPES_2B) {
  cell(
    `(2b-C) shape: ${name} -> hook ${hookRefuses ? "refuses" : "allows"}, consumer ${consumerTakes ? "accepts" : "ignores"}`,
    (check) => {
      const r = check({
        filePath: CANON_2B,
        toolInput: { file_path: CANON_2B, content: text },
        repoRoot: E_ROOT,
      });
      assert.equal(r.ok, !hookRefuses, r.reason);
      assert.equal(consumerAccepts2b(text), consumerTakes);
      // same input, two bases: the consumer never takes a line the hook lets by.
      assert.ok(
        !consumerAccepts2b(text) || r.ok === false,
        "consumer accepts but hook allows",
      );
    },
  );
}

cell(
  "(2b-C) same input two bases: over the whole shape table 'consumer accepts, hook allows' = 0",
  (check) => {
    let both = 0;
    for (const [, text] of SHAPES_2B) {
      const r = check({
        filePath: CANON_2B,
        toolInput: { file_path: CANON_2B, content: text },
        repoRoot: E_ROOT,
      });
      if (consumerAccepts2b(text) && r.ok) both += 1;
    }
    assert.equal(both, 0);
  },
);

cell(
  "(2b-C) the same shapes through a spelling the letters call outside (rule A): the content decides the same way",
  (check) => {
    const text = `\\\\?\\C:\\${E_TAIL}`;
    for (const [name, content, hookRefuses] of SHAPES_2B) {
      const { r } = run2b(check, text, content);
      assert.equal(r.ok, !hookRefuses, name);
    }
  },
);

// -- Edit / MultiEdit: which text is read, and the shapes no single call can close
const editCall = (check, toolInput, filePath = CANON_2B) =>
  check({
    filePath,
    toolInput: { file_path: filePath, ...toolInput },
    repoRoot: E_ROOT,
    identityOptions: opts2b(volume2b()),
  });

cell(
  "(2b-C) Edit: a DONE line in new_string -> refused (also through a leading-space spelling)",
  (check) => {
    const ti = { old_string: "x", new_string: `${DONE_LINE_2B}\n` };
    assert.equal(editCall(check, ti).ok, false);
    assert.equal(editCall(check, ti, ` C:\\${E_TAIL}`).ok, false);
    const body = { old_string: "x", new_string: "more report body\n" };
    assert.equal(editCall(check, body).ok, true);
    assert.equal(editCall(check, body, ` C:\\${E_TAIL}`).ok, true);
  },
);

cell(
  "(2b-C) Edit: a DONE line only in old_string (the stale marker is being deleted) -> allowed, by design",
  (check) => {
    const r = editCall(check, {
      old_string: `${DONE_LINE_2B}\n`,
      new_string: "",
    });
    assert.equal(r.ok, true, r.reason);
    const r2 = editCall(check, {
      old_string: `${DONE_LINE_2B}\n`,
      new_string: "round 1 marker removed\n",
    });
    assert.equal(r2.ok, true, r2.reason);
  },
);

cell(
  "(2b-C) Edit: a DONE line rewritten in place (old has one, new has another) -> refused: new_string is read",
  (check) => {
    const r = editCall(check, {
      old_string: ">>> DONE: CODER @ 2026-12-14 16:00:00 KST",
      new_string: ">>> DONE: CODER @ 2099-01-01 00:00:00 KST",
    });
    assert.equal(r.ok, false);
  },
);

cell(
  "(2b-C) MultiEdit: a DONE line in any one piece -> refused; pieces are joined with a newline",
  (check) => {
    const piece = (s) => ({ old_string: "o", new_string: s });
    assert.equal(
      editCall(check, { edits: [piece("a"), piece(`${DONE_LINE_2B}\n`)] }).ok,
      false,
    );
    assert.equal(
      editCall(check, {
        edits: [piece(">>>"), piece("DONE: CODER @ 2026-12-14 16:00:00 KST")],
      }).ok,
      false,
    );
    assert.equal(editCall(check, { edits: [piece("a"), piece("b")] }).ok, true);
  },
);

// OPEN SIDE (honest limit): what a single call cannot show. The hook reads the text
// of ONE call; it does not read the file the call lands in. Each cell below pins an
// input the hook lets through although the consumer would accept the file those
// calls leave behind. They are listed, not fixed (owner ruling 1720 section 1-1:
// "what cannot be closed goes to the open side"); a future round that closes one
// (for example by reading the target file) changes the cell on purpose.
function openCell(name, calls, before = "") {
  cell(`(2b-OPEN) ${name}`, (check) => {
    let file = before;
    for (const c of calls) {
      const r = editCall(check, c.input);
      assert.equal(r.ok, true, `each call alone is allowed: ${r.reason}`);
      file = c.apply(file);
    }
    assert.equal(
      consumerAccepts2b(file),
      true,
      "the consumer accepts the joined file",
    );
  });
}
openCell(
  "a DONE line split over two Edits (`>>> DO` + `NE: ... @ ...`) joins into a line the consumer accepts",
  [
    {
      input: { old_string: "end", new_string: ">>> DO" },
      apply: (f) => `${f}>>> DO`,
    },
    {
      input: {
        old_string: "x",
        new_string: "NE: CODER @ 2026-12-14 16:00:00 KST\n",
      },
      apply: (f) => `${f}NE: CODER @ 2026-12-14 16:00:00 KST\n`,
    },
  ],
);
openCell(
  "a Write of `>>> DONE: CODER ` followed by an Edit appending `@ <time>` joins into a DONE line",
  [
    { input: { content: ">>> DONE: CODER " }, apply: () => ">>> DONE: CODER " },
    {
      input: { old_string: "x", new_string: "@ 2026-12-14 16:00:00 KST\n" },
      apply: (f) => `${f}@ 2026-12-14 16:00:00 KST\n`,
    },
  ],
);
openCell(
  "an Edit that changes only the time inside a DONE line already in the file (new_string carries no DONE line)",
  [
    {
      input: {
        old_string: "2026-12-14 16:00:00",
        new_string: "2099-01-01 00:00:00",
      },
      apply: (f) => f.replace("2026-12-14 16:00:00", "2099-01-01 00:00:00"),
    },
  ],
  `${DONE_LINE_2B}\n`,
);
openCell(
  "a MultiEdit whose pieces land next to each other (`>>> DO`, `NE: ... @ ...`) joins into a DONE line (the hook joins with a newline, the file does not)",
  [
    {
      input: {
        edits: [
          { old_string: "a", new_string: ">>> DO" },
          {
            old_string: "b",
            new_string: "NE: CODER @ 2026-12-14 16:00:00 KST",
          },
        ],
      },
      apply: () => ">>> DONE: CODER @ 2026-12-14 16:00:00 KST\n",
    },
  ],
);

// -- the real hook CLI (production entry point), per role -------------------------
const ROLES_2B = ["ORCH", "REVIEW", "VERIFY", "PM", "CODER", undefined];
const WIN_2B = process.platform === "win32";

function withRepo2b(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "done-guard-2b-")));
  const other = realpathSync(mkdtempSync(join(tmpdir(), "done-guard-2b-out-")));
  try {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    mkdirSync(join(dir, "sub"), { recursive: true });
    return fn(dir, other);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
}

function cli2b({ dir, role, tool = "Write", input }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env[SHADOW_ENV];
  delete env.HARNESS_ROLE;
  if (role !== undefined) env.HARNESS_ROLE = role;
  const r = spawnSync(process.execPath, [CLI_PATH], {
    cwd: dir,
    input: JSON.stringify({ tool_name: tool, tool_input: input }),
    encoding: "utf8",
    env,
  });
  assert.equal(r.error, undefined);
  assert.notEqual(r.status, null);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test("(2b-CLI) the hook CLI: spellings x DONE / no DONE x six roles (unset included) -> the same exit code for every role", () => {
  withRepo2b((dir, other) => {
    const rows = [
      ["canonical, DONE", `${dir}/.harness/coder.md`, DONE_TEXT_2B, 2],
      ["canonical, body only", `${dir}/.harness/coder.md`, PLAIN_TEXT_2B, 0],
      ["leading space, DONE", ` ${dir}/.harness/coder.md`, DONE_TEXT_2B, 2],
      [
        "leading space, body only",
        ` ${dir}/.harness/coder.md`,
        PLAIN_TEXT_2B,
        0,
      ],
      [
        "`..` folded, DONE",
        `${dir}/sub/../.harness/review.md`,
        DONE_TEXT_2B,
        2,
      ],
      ["task file, DONE", `${dir}/.harness/coder-task.md`, DONE_TEXT_2B, 0],
      ["outside the repo, DONE", join(other, "note.md"), DONE_TEXT_2B, 0],
      ["outside the repo, body only", join(other, "note.md"), PLAIN_TEXT_2B, 0],
    ];
    for (const [name, filePath, content, want] of rows) {
      for (const role of ROLES_2B) {
        const r = cli2b({ dir, role, input: { file_path: filePath, content } });
        assert.equal(r.status, want, `${name} role=${role}: ${r.stderr}`);
        assert.equal(r.stdout, "");
        if (want === 2)
          assert.match(
            r.stderr,
            /finalize-done\.mjs (coder|review|verify) \.harness/,
          );
        else assert.ok(!r.stderr.includes("done-line-write-guard"), r.stderr);
      }
    }
  });
});

test("(2b-CLI) Edit / MultiEdit / Bash through the hook CLI: a DONE line in new_string of a leading-space spelling is refused; a body edit and a Bash call are not", () => {
  withRepo2b((dir) => {
    const sp = ` ${dir}/.harness/verify.md`;
    const edit = cli2b({
      dir,
      tool: "Edit",
      input: { file_path: sp, old_string: "x", new_string: DONE_TEXT_2B },
    });
    assert.equal(edit.status, 2, edit.stderr);
    const multi = cli2b({
      dir,
      tool: "MultiEdit",
      input: {
        file_path: sp,
        edits: [
          { old_string: "a", new_string: "b" },
          { old_string: "c", new_string: DONE_TEXT_2B },
        ],
      },
    });
    assert.equal(multi.status, 2, multi.stderr);
    const body = cli2b({
      dir,
      tool: "Edit",
      input: { file_path: sp, old_string: "x", new_string: "more body\n" },
    });
    assert.equal(body.status, 0, body.stderr);
    const bash = cli2b({
      dir,
      tool: "Bash",
      input: { command: `echo '${DONE_LINE_2B}' >> .harness/coder.md` },
    });
    assert.equal(
      bash.status,
      0,
      "a shell write is not seen by this hook (honest limit)",
    );
  });
});

test("(2b-CLI) Windows spellings of coder.md with a DONE line through the hook CLI (real file system): refused on Windows; elsewhere the CLI agrees with the pure function", () => {
  withRepo2b((dir) => {
    const drive = dir.slice(0, 1);
    const rest = dir.slice(3);
    const target = `${dir}\\.harness\\coder.md`;
    const spellings = [
      `\\\\?\\${target}`,
      `\\\\.\\${target}`,
      `\\\\localhost\\${drive}$\\${rest}\\.harness\\coder.md`,
      `\\\\127.0.0.1\\${drive}$\\${rest}\\.harness\\coder.md`,
      `${target}.`,
      `\\\\.\\UNC\\127.0.0.1\\${drive}$\\..\\..\\localhost\\${drive}$\\${rest}\\.harness\\coder.md`,
      `\\\\?\\${drive}:\\..\\UNC\\localhost\\${drive}$\\${rest}\\.harness\\coder.md`,
    ];
    for (const filePath of spellings) {
      const r = cli2b({
        dir,
        input: { file_path: filePath, content: DONE_TEXT_2B },
      });
      const pure = checkDoneLineWrite({
        filePath,
        toolInput: { file_path: filePath, content: DONE_TEXT_2B },
        repoRoot: dir,
      });
      assert.equal(r.status, pure.ok ? 0 : 2, `${filePath}: ${r.stderr}`);
      if (WIN_2B) {
        assert.equal(r.status, 2, `${filePath}: ${r.stderr}`);
      }
      const plain = cli2b({
        dir,
        input: { file_path: filePath, content: PLAIN_TEXT_2B },
      });
      assert.equal(
        plain.status,
        0,
        `${filePath} (no DONE line): ${plain.stderr}`,
      );
    }
  });
});

// -- the legitimate path: finalize-done.mjs, a real call ----------------------------
test("(2b-LEGIT) finalize-done.mjs real call on a synthetic .harness still stamps the DONE line; the hook still lets the body through and still refuses a hand-written copy of the stamped file", () => {
  withRepo2b((dir) => {
    const harness = join(dir, ".harness");
    const body = "task_id: HYK-1\n\nreport body, no marker line\n";
    writeFileSync(join(harness, "coder.md"), body, "utf8");
    const finalizeCli = join(
      dirname(CLI_PATH),
      "..",
      "relay",
      "finalize-done.mjs",
    );
    const res = spawnSync(process.execPath, [finalizeCli, "coder", harness], {
      encoding: "utf8",
      env: isolatedChildEnv(),
    });
    assert.equal(res.status, 0, `${res.stdout}${res.stderr}`);
    const stamped = readFileSync(join(harness, "coder.md"), "utf8");
    assert.match(
      stamped,
      /^>>> DONE: CODER @ \d{4}-\d\d-\d\d \d\d:\d\d:\d\d KST$/m,
    );
    assert.match(stamped, /^done_stamped_by: finalize-done$/m);
    assert.ok(
      consumerAccepts2b(stamped),
      "the consumer accepts what finalize-done wrote",
    );
    // the hook, before and after: a body write passes, a hand-written copy does not.
    for (const filePath of [
      `${dir}/.harness/coder.md`,
      ` ${dir}/.harness/coder.md`,
    ]) {
      assert.equal(
        cli2b({ dir, input: { file_path: filePath, content: body } }).status,
        0,
      );
      assert.equal(
        cli2b({ dir, input: { file_path: filePath, content: stamped } }).status,
        2,
      );
    }
  });
});

// -- mutation cells (run on every OS): a mutated COPY of the hook is loaded and run
// through the same cells above; each mutant must turn the named cells red. --------
function replaceOnce(src, target, replacement) {
  const count = src.split(target).length - 1;
  assert.equal(
    count,
    1,
    `mutation target must appear exactly once (found ${count}): ${target}`,
  );
  return src.replace(target, () => replacement);
}

async function loadMutant(mutate) {
  const sandbox = realpathSync(
    mkdtempSync(join(tmpdir(), "done-guard-mut2b-")),
  );
  try {
    const sc = join(sandbox, "scripts", "check");
    mkdirSync(sc, { recursive: true });
    for (const f of [
      "path-normalize.mjs",
      "path-identity.mjs",
      "role-guard.mjs",
      "packet-gate.mjs",
    ]) {
      copyFileSync(join(dirname(CLI_PATH), f), join(sc, f));
    }
    const mutantPath = join(sc, "done-line-write-guard.mjs");
    writeFileSync(mutantPath, mutate(readFileSync(CLI_PATH, "utf8")), "utf8");
    return await import(pathToFileURL(mutantPath).href);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const MUTANTS_2B = [
  {
    name: "(2b-M1) rule A branch removed (a candidate that really is a result file is no longer refused)",
    mutate: (s) =>
      replaceOnce(
        s,
        "  if (hit) return { refusal: refuseAlias(filePath, hit, used, via) };\n",
        "",
      ),
    red: [
      "(2b-A) 8.3 user folder: DONE line -> old a, new d",
      "(2b-A) \\\\?\\ prefix: DONE line -> old a, new d",
      "(2b-A) hard link outside the repo: DONE line -> old a, new d",
      "(2b-A) leading space: DONE line -> old a, new d",
    ],
  },
  {
    name: "(2b-M2) rule B turned into allow (a location that is not known is let through)",
    mutate: (s) =>
      replaceOnce(
        s,
        "    return { refusal: refuseUnknownLocation(filePath, cause, used) };\n",
        "    return { spent: used };\n",
      ),
    red: [
      "(2b-A) driveless: DONE line -> old a, new d",
      "(2b-A) trailing dot: DONE line -> old a, new d",
      "(2b-A) remote UNC host: DONE line -> old a, new d",
    ],
  },
  {
    name: "(2b-M3) the 'only with a DONE line' condition removed (every write is looked up, rule B refuses DONE-free writes too)",
    mutate: (s) =>
      replaceOnce(s, "    if (!carriesDoneLine) return notRegulated;\n", ""),
    red: [
      "(2b-A) driveless: no DONE line -> allow with the old words",
      "(2b-A) trailing dot: no DONE line -> allow with the old words",
      "(2b-A) remote UNC host: no DONE line -> allow with the old words",
    ],
  },
  {
    name: "(2b-M4) the dot-dot reading removed (the 2a-2 helper is no longer called)",
    mutate: (s) =>
      replaceOnce(
        s,
        "  const folds = guardApi.dotDotFolds(\n    filePath,\n    identityOptions?.platform ?? process.platform,\n  );\n",
        "  const folds = null;\n",
      ),
    red: [
      "(2b-A) dot-dot UNC 127 -> localhost: DONE line -> old a, new d",
      "(2b-A) dot-dot UNC localhost -> localhost: DONE line -> old a, new d",
      "(2b-A) dot-dot \\\\?\\C:\\..\\UNC: DONE line -> old a, new d",
      "(2b-A) dot-dot \\\\.\\C:\\..\\UNC: DONE line -> old a, new d",
      "(2b-A) dot-dot fold not fixed by the text: DONE line -> old a, new d",
    ],
  },
  {
    name: "(2b-M5a) DONE_LINE_RE narrower than the consumer (one literal space instead of \\s*)",
    mutate: (s) =>
      replaceOnce(
        s,
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/im;",
        "const DONE_LINE_RE = /^>>> DONE:.*@/im;",
      ),
    red: [
      "(2b-C) shape: no space after >>> -> hook refuses, consumer accepts",
      "(2b-C) shape: tab after >>> -> hook refuses, consumer accepts",
      "(2b-C) shape: no-break space after >>> -> hook refuses, consumer accepts",
      "(2b-C) shape: newline between >>> and DONE -> hook refuses, consumer accepts",
      "(2b-C) same input two bases: over the whole shape table 'consumer accepts, hook allows' = 0",
    ],
  },
  {
    name: "(2b-M5b) DONE_LINE_RE without the i flag (a lower case keyword slips through)",
    mutate: (s) =>
      replaceOnce(
        s,
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/im;",
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/m;",
      ),
    red: [
      "(2b-C) shape: lower case keyword -> hook refuses, consumer accepts",
      "(2b-C) shape: mixed case keyword -> hook refuses, consumer accepts",
    ],
  },
  {
    name: "(2b-M5c) DONE_LINE_RE without the m flag (only the first line of the text is read)",
    mutate: (s) =>
      replaceOnce(
        s,
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/im;",
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/i;",
      ),
    red: [
      "(2b-C) shape: LF line after text lines -> hook refuses, consumer accepts",
      "(2b-C) shape: CRLF file -> hook refuses, consumer accepts",
    ],
  },
  {
    name: "(2b-M5d) DONE_LINE_RE wider than the consumer (a mid-line DONE-shaped text is refused)",
    mutate: (s) =>
      replaceOnce(
        s,
        "const DONE_LINE_RE = /^>>>\\s*DONE:.*@/im;",
        "const DONE_LINE_RE = />>>\\s*DONE:.*@/im;",
      ),
    red: [
      "(2b-C) shape: mid-line after other text -> hook allows, consumer ignores",
      "(2b-C) shape: glued to the end of other text -> hook allows, consumer ignores",
    ],
  },
];

for (const m of MUTANTS_2B) {
  test(`${m.name} -> the named cells go red`, async () => {
    const mutant = await loadMutant(m.mutate);
    const failed = failedCells(mutant.checkDoneLineWrite);
    assert.ok(failed.length > 0, "RED expected: the mutant must not survive");
    for (const name of m.red) {
      assert.ok(
        failed.includes(name),
        `cell must go red: ${name}\nred cells: ${JSON.stringify(failed, null, 1)}`,
      );
    }
    // and the unmutated hook is green on every one of them.
    assert.deepEqual(failedCells(checkDoneLineWrite), []);
  });
}

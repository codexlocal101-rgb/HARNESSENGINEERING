import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname } from "node:path";
import { checkRoleWrite } from "./role-guard.mjs";
import { copyFileSync, linkSync } from "node:fs";
import { readFileSync } from "node:fs";

const repoRoot = "/repo";

// HYK-512 slice 2a: the real location of a path that the letters call "outside
// the repo" is now resolved for ORCH / REVIEW / VERIFY / PM. A `/other/...` text
// has no drive on Windows (its location cannot be known -> refused, rule B), so
// the cells below that mean "a genuinely outside path is not regulated" spell it
// the way each platform really has an outside path (hand-written, no derivation).
const IS_WIN32 = process.platform === "win32";
const OUTSIDE_PATH = IS_WIN32
  ? "C:/other/control-room/STATUS.md"
  : "/other/control-room/STATUS.md";
const OTHER_DRIVE_FILE = (rest) => (IS_WIN32 ? `D:/${rest}` : `/mnt/d/${rest}`);

function withPacket(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "role-guard-test-"));
  const p = join(dir, "packet.md").replace(/\\/g, "/");
  writeFileSync(p, content, "utf8");
  try {
    fn(p);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("(1) ORCH may drop a task file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(2) ORCH may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "scripts/check/review-gate.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(3) ORCH may not write a worker result file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(4) ORCH is unrestricted outside the repo root (control room)", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: OUTSIDE_PATH,
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(5) CODER may edit a source file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(6) CODER may not write review.md", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(7) CODER may not write verify.md", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(8) CODER may not write a task file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(9) CODER may write its own result file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/coder.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(10) REVIEW may write review.md", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(11) REVIEW may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: "scripts/check/review-gate.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(12) REVIEW may not write verify.md", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(13) VERIFY may write verify.md", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(14) VERIFY may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: "docs/enforcement-v1.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(15) VERIFY may not write review.md", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(16) unset role allows the write but flags a warning", () => {
  const result = checkRoleWrite({
    role: undefined,
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warn, true);
});

test("(17) unknown role string allows the write but flags a warning", () => {
  const result = checkRoleWrite({
    role: "SOMETHING-ELSE",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warn, true);
});

test("(18) backslash path is normalized before matching", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts\\check\\foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(19) absolute in-repo path resolves the same as a relative one", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: `${repoRoot}/.harness/coder-task.md`,
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(20) absolute path on a different drive is treated as outside the repo", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: OTHER_DRIVE_FILE("other/file.md"),
    repoRoot: "C:/repo",
  });
  assert.equal(result.ok, true);
});

// --- round 2: REVIEW-CODEX found two path-normalization bypasses (both closed here) ---

test("(21) CODER traversal '.harness/foo/../review.md' resolves to review.md -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(22) CODER traversal '.harness/foo/../verify.md' resolves to verify.md -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(23) CODER traversal '.harness/foo/../coder-task.md' resolves to a task file -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(24) ORCH traversal '.harness/../scripts/...' escapes .harness -> deny", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/../scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(25) ORCH: WSL-style absolute path for an in-repo file is recognized as inside the repo -> deny", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath:
      "/mnt/c/Users/Administrator/Documents/HARNESSENGINEERING/scripts/check/review-gate.mjs",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, false);
});

test("(26) ORCH: WSL-style path for the same repo's task file is still allowed", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath:
      "/mnt/c/Users/Administrator/Documents/HARNESSENGINEERING/.harness/coder-task.md",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

test("(27) WSL-style path on a genuinely different drive stays outside the repo -> allow", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "/mnt/d/other/place/file.md",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

test("(28) Windows-drive path on a genuinely different drive stays outside the repo -> allow", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: OTHER_DRIVE_FILE("other/place/file.md"),
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

// --- E4: PM full write-deny inside the repo ---

test("(29) PM may not write a task file inside the repo", () => {
  const result = checkRoleWrite({
    role: "PM",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(30) PM may not write a plain source file inside the repo", () => {
  const result = checkRoleWrite({
    role: "PM",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

// --- E2ⓑ: packet: directive gate on any *-task.md write ---

test("(31) *-task.md write quoting a signed packet passes through to normal role logic", () => {
  withPacket("승인: OK 한용 2026-07-11 17:00\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, true);
  });
});

test("(32) *-task.md write quoting an unsigned packet is denied outright", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /unsigned\/invalid packet/);
  });
});

test("(33) *-task.md write quoting a missing packet file is denied", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: /does/not/exist.md\n" },
  });
  assert.equal(result.ok, false);
});

test("(34) *-task.md write with no packet: line falls through to normal role logic unaffected", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\nno packet line here\n" },
  });
  assert.equal(result.ok, true);
});

test("(35) *-task.md write with a parenthesized packet-ish value (narrative, not a path) is not gated", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: (없음 — 사람이 직접 발주)\n" },
  });
  assert.equal(result.ok, true);
});

test("(36) *-task.md write with a relative packet: path is rejected (absolute-only)", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: relative/packet.md\n" },
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /absolute path/);
});

test("(37) packet: gate applies via new_string too (Edit tool), not just content (Write)", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { new_string: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
  });
});

// HYK-309: was hardcoded to this repo's own live control-room path; this
// test only needs "some absolute path outside repoRoot" -- a generic
// example removes the incidental machine-path leak without weakening the
// assertion.
test("(38) packet: gate applies to a task file outside this repo's root (e.g. control room PM\\relay\\)", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: "D:/example-control-room/PM/relay/pm-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
  });
});

test("(39) a write that is not a *-task.md file is never packet-gated even with a packet: line", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
    toolInput: { content: "packet: /does/not/exist.md\n" },
  });
  assert.equal(result.ok, true);
});

// --- HYK-474 slice C (owner ruling 2125 section 4-5): the concurrency cap
// file is denied even when HARNESS_ROLE is unset or unknown. Every other
// path and every known role must behave exactly as before (the table below
// is hand-written; expected values are never derived from production code).
//
// Expected reason strings are the pre-change strings for every cell that does
// not change; the only changed cells are {unset, unknown} x {cap file}.

const CAP = "scripts/supervisor/concurrency-cap.json";
const CAP_DENY = (shown) =>
  `role-guard: '${CAP}' is the concurrency cap file; writes are denied when HARNESS_ROLE is unset or unrecognized ('${shown}') — cap 파일은 역할 미설정이면 거부 (판정 2125 §4-5); adjust the cap via the control-room override file (policy §4.11)`;
const WARN = (shown, rel) =>
  `role-guard: HARNESS_ROLE unset or unrecognized ('${shown}') — no role restriction applied for '${rel}'`;
const OUTSIDE = OUTSIDE_PATH;
const NOT_REGULATED = `role-guard: '${OUTSIDE}' is outside the repo root; not regulated`;
const ORCH_ONLY = (rel) =>
  `role-guard: ORCH may only write .harness/<role>-task.md task files, not '${rel}'`;
const PM_DENY =
  "role-guard: PM may not write inside the repo; PM lane = control room";

// [role, target label, filePath, expected ok, expected warn, expected reason]
const BEHAVIOR_TABLE = [
  // unset / unknown roles
  [undefined, "cap", CAP, false, undefined, CAP_DENY("")],
  [
    undefined,
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("", "scripts/check/foo.mjs"),
  ],
  [
    undefined,
    "task",
    ".harness/coder-task.md",
    true,
    true,
    WARN("", ".harness/coder-task.md"),
  ],
  [undefined, "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  ["", "cap", CAP, false, undefined, CAP_DENY("")],
  [
    "",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("", "scripts/check/foo.mjs"),
  ],
  ["ADMIN", "cap", CAP, false, undefined, CAP_DENY("ADMIN")],
  [
    "ADMIN",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("ADMIN", "scripts/check/foo.mjs"),
  ],
  [
    "ADMIN",
    "task",
    ".harness/coder-task.md",
    true,
    true,
    WARN("ADMIN", ".harness/coder-task.md"),
  ],
  ["ADMIN", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  // lower-case spelling of a known role is NOT a known role (exact match) -> unknown
  ["coder", "cap", CAP, false, undefined, CAP_DENY("coder")],
  [
    "coder",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("coder", "scripts/check/foo.mjs"),
  ],
  // known roles: byte-identical to the pre-change behavior
  ["ORCH", "cap", CAP, false, undefined, ORCH_ONLY(CAP)],
  [
    "ORCH",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    ORCH_ONLY("scripts/check/foo.mjs"),
  ],
  [
    "ORCH",
    "task",
    ".harness/coder-task.md",
    true,
    undefined,
    "role-guard: ORCH may drop task file '.harness/coder-task.md'",
  ],
  ["ORCH", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "CODER",
    "cap",
    CAP,
    true,
    undefined,
    `role-guard: CODER write allowed for '${CAP}'`,
  ],
  [
    "CODER",
    "other",
    "scripts/check/foo.mjs",
    true,
    undefined,
    "role-guard: CODER write allowed for 'scripts/check/foo.mjs'",
  ],
  [
    "CODER",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: CODER may not write '.harness/coder-task.md' (owned by another role or ORCH)",
  ],
  ["CODER", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "REVIEW",
    "cap",
    CAP,
    false,
    undefined,
    `role-guard: REVIEW may only write .harness/review.md, not '${CAP}'`,
  ],
  [
    "REVIEW",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    "role-guard: REVIEW may only write .harness/review.md, not 'scripts/check/foo.mjs'",
  ],
  [
    "REVIEW",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: REVIEW may only write .harness/review.md, not '.harness/coder-task.md'",
  ],
  ["REVIEW", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "VERIFY",
    "cap",
    CAP,
    false,
    undefined,
    `role-guard: VERIFY may only write .harness/verify.md, not '${CAP}'`,
  ],
  [
    "VERIFY",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    "role-guard: VERIFY may only write .harness/verify.md, not 'scripts/check/foo.mjs'",
  ],
  [
    "VERIFY",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: VERIFY may only write .harness/verify.md, not '.harness/coder-task.md'",
  ],
  ["VERIFY", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  ["PM", "cap", CAP, false, undefined, PM_DENY],
  ["PM", "other", "scripts/check/foo.mjs", false, undefined, PM_DENY],
  ["PM", "task", ".harness/coder-task.md", false, undefined, PM_DENY],
  ["PM", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
];

for (const [
  role,
  target,
  filePath,
  wantOk,
  wantWarn,
  wantReason,
] of BEHAVIOR_TABLE) {
  test(`(40) behavior table: role=${JSON.stringify(role)} x ${target} -> ok=${wantOk}${wantWarn ? " warn" : ""}`, () => {
    const result = checkRoleWrite({ role, filePath, repoRoot });
    assert.equal(result.ok, wantOk);
    assert.equal(result.warn, wantWarn);
    assert.equal(result.reason, wantReason);
  });
}

test("(41) unset/unknown role x look-alike names stay warn-and-allow (only the exact cap file is denied)", () => {
  for (const filePath of [
    "scripts/supervisor/concurrency-cap.json.bak",
    "scripts/supervisor/concurrency-cap.jsonc",
    "scripts/supervisor/concurrency-cap.mjs",
    "scripts/supervisor/concurrency-core.mjs",
    "scripts/supervisor/concurrency-cap.json/child.txt",
    "scripts/check/concurrency-cap.json",
    "concurrency-cap.json",
    "docs/scripts/supervisor/concurrency-cap.json",
  ]) {
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath, repoRoot });
      assert.equal(result.ok, true, `${role} x ${filePath}`);
      assert.equal(result.warn, true, `${role} x ${filePath}`);
      assert.match(result.reason, /no role restriction applied/);
    }
  }
});

test("(42) unset/unknown role x cap file spelled several ways is denied (backslash, case, ./, .., //, absolute, git-bash, WSL)", () => {
  // HYK-476 slice C (cell 1, name judgement): the root is SYNTHETIC and, by the
  // two preconditions below, ABSENT -- not this machine's real repository path.
  // With no cap file under the root the OS identity comparison has nothing to
  // compare, so every spelling below is decided by the NAME judgement on the dev
  // PC and on Linux CI alike. The identity judgement is the next test (42b).
  const winRoot = "C:/Users/hyk476-absent-root/HARNESSENGINEERING";
  // abs-path-ok(synthetic): deliberately ABSENT synthetic root -- existsSync only asserts it is missing, nothing is read, written or created
  assert.equal(existsSync(winRoot), false, "synthetic root must not exist");
  assert.equal(
    // abs-path-ok(synthetic): same absent synthetic root (no cap file under it) -- existsSync only asserts the file is missing
    existsSync(`${winRoot}/scripts/supervisor/concurrency-cap.json`),
    false,
    "synthetic root must have no cap file (so the identity judgement cannot run)",
  );
  const variants = [
    ["scripts\\supervisor\\concurrency-cap.json", repoRoot],
    ["Scripts/Supervisor/Concurrency-Cap.JSON", repoRoot],
    ["./scripts/supervisor/concurrency-cap.json", repoRoot],
    ["scripts/supervisor/../supervisor/concurrency-cap.json", repoRoot],
    ["scripts/check/../supervisor/concurrency-cap.json", repoRoot],
    ["scripts//supervisor//concurrency-cap.json", repoRoot],
    [`${repoRoot}/scripts/supervisor/concurrency-cap.json`, repoRoot],
    [`${winRoot}/scripts/supervisor/concurrency-cap.json`, winRoot],
    [
      `${winRoot.replace(/\//g, "\\")}\\scripts\\supervisor\\concurrency-cap.json`,
      winRoot,
    ],
    [
      `${winRoot.toLowerCase()}/SCRIPTS/supervisor/concurrency-cap.json`,
      winRoot,
    ],
    [`/c${winRoot.slice(2)}/scripts/supervisor/concurrency-cap.json`, winRoot],
    [
      `/mnt/c${winRoot.slice(2)}/scripts/supervisor/concurrency-cap.json`,
      winRoot,
    ],
  ];
  for (const [filePath, root] of variants) {
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath, repoRoot: root });
      assert.equal(result.ok, false, `${role} x ${filePath}`);
      assert.match(
        result.reason,
        /cap 파일은 역할 미설정이면 거부/,
        `${role} x ${filePath}`,
      );
    }
  }
});

test("(42b) unset/unknown role x cap file under a SYNTHETIC root that really has the cap file: denied by OS file identity (incl. a hard-link alias only identity can see)", () => {
  // HYK-476 slice C (cell 1, identity judgement): a real temp folder with a real
  // synthetic scripts/supervisor/concurrency-cap.json. The root is synthetic, so
  // the dev PC and Linux CI both run the SAME identity judgement here.
  const root = mkdtempSync(join(tmpdir(), "role-guard-id-")).replace(
    /\\/g,
    "/",
  );
  try {
    mkdirSync(`${root}/scripts/supervisor`, { recursive: true });
    mkdirSync(`${root}/scripts/check`, { recursive: true });
    const capFile = `${root}/scripts/supervisor/concurrency-cap.json`;
    writeFileSync(capFile, "{}\n", "utf8");
    // A different spelling of NO path: a second hard link to the same file. Its
    // name never equals the cap file's name, so the name judgement alone would
    // allow it; only the OS identity (dev + ino) can deny it.
    const alias = `${root}/scripts/check/not-the-cap-name.txt`;
    linkSync(capFile, alias);
    assert.equal(existsSync(capFile), true, "synthetic cap file must exist");
    const variants = [
      capFile,
      `${root}/scripts/check/../supervisor/concurrency-cap.json`,
      `${root}/scripts//supervisor//concurrency-cap.json`,
      alias,
    ];
    if (process.platform === "win32") {
      // Spellings only a case-insensitive / backslash-aware file system maps to
      // the same file; on POSIX they are different names (not constructible).
      variants.push(
        `${root.replace(/\//g, "\\")}\\scripts\\supervisor\\concurrency-cap.json`,
        `${root.toUpperCase()}/SCRIPTS/SUPERVISOR/CONCURRENCY-CAP.JSON`,
      );
    }
    for (const filePath of variants) {
      for (const role of [undefined, "", "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: root });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.match(
          result.reason,
          /cap 파일은 역할 미설정이면 거부/,
          `${role} x ${filePath}`,
        );
        assert.doesNotMatch(
          result.reason,
          /could not be resolved/,
          `identity judgement must decide, not the unresolved fallback: ${role} x ${filePath}`,
        );
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("(43) a cap-named file OUTSIDE the repo (e.g. a control-room override) is still not regulated, even with an unset role", () => {
  for (const [filePath, root] of [
    ["/other/place/scripts/supervisor/concurrency-cap.json", repoRoot],
    [
      "D:/example-control-room/scripts/supervisor/concurrency-cap.json",
      "C:/repo",
    ],
    [
      "/mnt/d/example-control-room/scripts/supervisor/concurrency-cap.json",
      "C:/repo",
    ],
  ]) {
    const result = checkRoleWrite({
      role: undefined,
      filePath,
      repoRoot: root,
    });
    assert.equal(result.ok, true, filePath);
    assert.match(
      result.reason,
      /outside the repo root; not regulated/,
      filePath,
    );
  }
});

// --- real hook CLI, driven end to end (PreToolUse stdin JSON -> exit code +
// stderr), over a synthetic repo root so nothing real is read or written.
// The child is started with cwd = the synthetic dir and with git discovery
// capped at its parent, so repoRoot() falls back to process.cwd() there.

const ROLE_GUARD_CLI = fileURLToPath(
  new URL("./role-guard.mjs", import.meta.url),
);

function withSyntheticRepo(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "role-guard-cap-")));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runHookCli({ dir, role, toolName = "Edit", toolInput }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env.HARNESS_ROLE;
  if (role !== undefined) env.HARNESS_ROLE = role;
  return spawnSync(process.execPath, [ROLE_GUARD_CLI], {
    cwd: dir,
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
    encoding: "utf8",
    env,
  });
}

test("(44) CLI: unset HARNESS_ROLE + Edit of the cap file (absolute path) -> exit 2 with the cap reason", () => {
  withSyntheticRepo((dir) => {
    const r = runHookCli({
      dir,
      role: undefined,
      toolInput: {
        file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
        new_string: "x",
      },
    });
    assert.equal(r.status, 2, `stderr=${r.stderr}`);
    assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/);
    assert.match(r.stderr, /판정 2125 §4-5/);
    assert.doesNotMatch(r.stderr, /no role restriction applied/);
  });
});

test("(45) CLI: empty and unknown HARNESS_ROLE + Write of the cap file -> exit 2", () => {
  withSyntheticRepo((dir) => {
    for (const role of ["", "ADMIN", "coder"]) {
      const r = runHookCli({
        dir,
        role,
        toolName: "Write",
        toolInput: {
          file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
          content: "{}",
        },
      });
      assert.equal(
        r.status,
        2,
        `role=${JSON.stringify(role)} stderr=${r.stderr}`,
      );
      assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/);
    }
  });
});

test("(46) CLI: same cap-file input with HARNESS_ROLE=ORCH is rejected by the unchanged ORCH rule; CODER is allowed as before", () => {
  withSyntheticRepo((dir) => {
    const toolInput = {
      file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
      new_string: "x",
    };
    const orch = runHookCli({ dir, role: "ORCH", toolInput });
    assert.equal(orch.status, 2, `stderr=${orch.stderr}`);
    assert.match(
      orch.stderr,
      /ORCH may only write \.harness\/<role>-task\.md task files, not 'scripts\/supervisor\/concurrency-cap\.json'/,
    );
    assert.doesNotMatch(orch.stderr, /cap 파일은/);
    const coder = runHookCli({ dir, role: "CODER", toolInput });
    assert.equal(coder.status, 0, `stderr=${coder.stderr}`);
  });
});

test("(47) CLI: unset HARNESS_ROLE + another repo file -> exit 0 with the old warning (nothing else changed)", () => {
  withSyntheticRepo((dir) => {
    for (const file of [
      "scripts/supervisor/concurrency-core.mjs",
      "scripts/supervisor/concurrency-cap.json.bak",
      "scripts/check/foo.mjs",
    ]) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolInput: { file_path: `${dir}/${file}`, new_string: "x" },
      });
      assert.equal(r.status, 0, `${file} stderr=${r.stderr}`);
      assert.match(
        r.stderr,
        /HARNESS_ROLE unset or unrecognized \(''\) — no role restriction applied for/,
      );
    }
  });
});

test("(48) CLI: unset HARNESS_ROLE + cap file in every path spelling the hook may be handed -> exit 2", () => {
  withSyntheticRepo((dir) => {
    const upper =
      `${dir}/scripts/supervisor/concurrency-cap.json`.toUpperCase();
    const spellings = [
      `${dir.replace(/\//g, "\\")}\\scripts\\supervisor\\concurrency-cap.json`,
      upper,
      "scripts/supervisor/concurrency-cap.json",
      "./scripts/supervisor/concurrency-cap.json",
      "scripts\\supervisor\\concurrency-cap.json",
      "scripts/check/../supervisor/concurrency-cap.json",
      `${dir}/scripts/supervisor/../supervisor/concurrency-cap.json`,
    ];
    for (const file_path of spellings) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolInput: { file_path, new_string: "x" },
      });
      assert.equal(r.status, 2, `${file_path} stderr=${r.stderr}`);
      assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/, file_path);
    }
  });
});

test("(49) CLI: MultiEdit / NotebookEdit (notebook_path) of the cap file are also denied; a non-write tool or a cap-named file outside the repo is not", () => {
  withSyntheticRepo((dir) => {
    const cap = `${dir}/scripts/supervisor/concurrency-cap.json`;
    const multi = runHookCli({
      dir,
      role: undefined,
      toolName: "MultiEdit",
      toolInput: { file_path: cap, edits: [] },
    });
    assert.equal(multi.status, 2, `stderr=${multi.stderr}`);
    const nb = runHookCli({
      dir,
      role: undefined,
      toolName: "NotebookEdit",
      toolInput: { notebook_path: cap },
    });
    assert.equal(nb.status, 2, `stderr=${nb.stderr}`);
    const read = runHookCli({
      dir,
      role: undefined,
      toolName: "Read",
      toolInput: { file_path: cap },
    });
    assert.equal(read.status, 0, `stderr=${read.stderr}`);
    const outside = runHookCli({
      dir,
      role: undefined,
      toolInput: {
        file_path: `${dir}/../role-guard-cap-elsewhere/scripts/supervisor/concurrency-cap.json`,
        new_string: "x",
      },
    });
    assert.equal(outside.status, 0, `stderr=${outside.stderr}`);
  });
});

// --- HYK-474 slice C round 2 (owner ruling 0922 section 2-1): "is this the cap
// file" is decided by whether the target REALLY is the same file, not by how
// the path is spelled. Five spellings reach the cap file through the Windows
// filesystem but looked like "outside the repo" / "another file" to the shared
// path normalizer (which stays untouched here, HYK-512): `\\?\C:\...`,
// `\\.\C:\...`, local UNC `\\localhost\C$\...`, an 8.3 short ROOT
// (`ADMINI~1`) and an 8.3 short LEAF (`SUPERV~1\CONCUR~1.JSO`).
//
// Everything below runs over a synthetic repo made in the temp dir (the real
// cap file is never touched). Expected values are hand-written; the only
// values taken from the machine are inputs (the 8.3 names the volume handed
// out). A target that cannot be resolved fails closed (is treated as the cap
// file) — the legit-write table below shows that this does not catch
// unrelated writes.

// ROLE_GUARD_TEST_FORCE_NON_WIN=1 makes THIS FILE take its non-Windows branch
// on a Windows machine (review aid for HYK-474 round 4: it shows which cells
// are declared skips and runs the Linux substitute inputs). It only changes
// which cells / inputs the test file picks; the production hook still runs
// with the real platform, so it is not a Linux run.
const IS_WIN =
  process.platform === "win32" &&
  process.env.ROLE_GUARD_TEST_FORCE_NON_WIN !== "1";
// A spelling that only exists on Windows is not another NAME of the same file
// elsewhere: on Linux/macOS it is an ordinary (never-existing) file name, so a
// cell whose whole meaning is such a spelling is a declared skip there (never
// a silent empty pass). The same meaning -- one real file reached under
// another name, decided by the file identity -- is run on Linux by the
// substitute inputs in capSpellings (symlink, '..', './', '//', case) and by
// cells (54) (symlink) and (63) (hard link).
const WIN_ONLY_REASON =
  "Windows-only path spelling (long-path / device prefix, UNC, 8.3 short name, junction, drive letter): on Linux/macOS these are ordinary file names, not another name of the same file, so there is no identity to compare; the same meaning is run on Linux with substitute inputs in (51)/(52) (symlink, '..', './', '//', case) and in (54) (symlink) and (63) (hard link)";
// First line of a cell whose whole meaning is a Windows-only spelling: off
// Windows it marks the cell as a declared skip (with the reason above) and
// returns true, so the cell body is not run.
function skipOffWindows(t) {
  if (IS_WIN) return false;
  t.skip(WIN_ONLY_REASON);
  return true;
}
// Linux/macOS only: states the part of a cell that has no meaning there as a
// skipped cell. Not registered on Windows, so the Windows cell list is unchanged.
function declareWinOnlySkip(name) {
  if (!IS_WIN) test(name, { skip: WIN_ONLY_REASON }, () => {});
}
const CAP_LEAF_FILE = "concurrency-cap.json";
const UNRESOLVED_TEXT = "could not be resolved to a real path";
// HYK-512 slice 0 round 3 (owner ruling 2120 section 2-4): the sentence a person
// reads when an unset / unknown role is refused a path that is not on this PC.
const NOT_LOCAL_TEXT =
  "역할이 정해지지 않은 좌석은 이 PC 밖 경로에 쓸 수 없다 · 역할을 정하거나 드라이브 경로로 써라";

function shortPathOf(p) {
  if (!IS_WIN) return "";
  const r = spawnSync(`for %I in ("${p}") do @echo %~sI`, {
    shell: true,
    encoding: "utf8",
  });
  return r.status === 0 ? r.stdout.trim() : "";
}

// A synthetic repo whose directory name is in LONG form (realpath.native),
// holding the cap file, look-alikes, one ordinary file, an alias (junction /
// symlink) onto scripts/supervisor, and a second synthetic repo with its own
// cap file ("another repository").
function withLongRepo(fn) {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), "role-guard-cap2-")),
  );
  const other = realpathSync.native(
    mkdtempSync(join(tmpdir(), "role-guard-cap2-other-")),
  );
  try {
    for (const sub of ["scripts/supervisor", "scripts/check", "other"]) {
      mkdirSync(join(dir, sub), { recursive: true });
    }
    mkdirSync(join(other, "scripts/supervisor"), { recursive: true });
    writeFileSync(join(dir, "scripts/supervisor", CAP_LEAF_FILE), "{}");
    writeFileSync(
      join(dir, "scripts/supervisor", `${CAP_LEAF_FILE}.bak`),
      "{}",
    );
    writeFileSync(join(dir, "scripts/check/exists.mjs"), "//");
    writeFileSync(join(dir, "other", CAP_LEAF_FILE), "{}");
    writeFileSync(join(other, "scripts/supervisor", CAP_LEAF_FILE), "{}");
    writeFileSync(join(other, "notes.txt"), "x");
    if (!IS_WIN) {
      // Linux/macOS substitute spelling (see capSpellings): a hard link is
      // the one alias only the file identity can see (no spelling of the NAME
      // reveals it). Not created on Windows, whose fixture stays unchanged.
      linkSync(
        join(dir, "scripts/supervisor", CAP_LEAF_FILE),
        join(dir, "other/hard-link-of-cap.txt"),
      );
    }
    symlinkSync(
      join(dir, "scripts/supervisor"),
      join(dir, "alias"),
      "junction",
    );
    return fn(dir.replace(/\\/g, "/"), other.replace(/\\/g, "/"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
}

// The five spellings of the cap file (plus what the platform really does with
// them). `same` = the spelling really is the cap file on this platform;
// `orchInside` = the unchanged shared normalizer sees it inside the repo root
// (known roles are NOT changed by this round: for ORCH the aliases that look
// "outside" stay not regulated = HYK-512, the shared normalizer).
// 8.3 names are taken from what the volume handed out; when it handed out
// none (8.3 creation disabled) the junction alias is used as the stand-in for
// that spelling (it exercises the same "resolve to the real path" step).
function capSpellings(dir) {
  const back = dir.replace(/\//g, "\\");
  const tail = "\\scripts\\supervisor\\concurrency-cap.json";
  const junction = {
    label: "alias(junction)",
    path: `${dir}/alias/concurrency-cap.json`,
    same: true,
    orchInside: true,
  };
  const spec = (label, path, same, orchInside) => ({
    label,
    path,
    same,
    orchInside,
  });
  if (!IS_WIN) {
    // Linux/macOS: the Windows spellings are not run here (declared skips
    // (51-win) / (52-win)). The aliases this platform really has run instead,
    // all of them the cap file (`same`) and all of them inside the repo root
    // for the unchanged shared normalizer (`orchInside`): a symlink alias of
    // the folder, '..', './', '//' (the OS resolves each to the cap file's
    // identity), a hard link (only the identity sees it) and a different case
    // (the OS says "same file" on a
    // case-insensitive volume; on a case-sensitive one it is another, absent
    // name that the round-2 name judgement still denies, fail-closed).
    return [
      { ...junction, label: "alias(symlink)" },
      spec(
        "dot-dot",
        `${dir}/scripts/check/../supervisor/${CAP_LEAF_FILE}`,
        true,
        true,
      ),
      spec(
        "dot-slash",
        `${dir}/scripts/./supervisor/${CAP_LEAF_FILE}`,
        true,
        true,
      ),
      spec(
        "double-slash",
        `${dir}/scripts//supervisor//${CAP_LEAF_FILE}`,
        true,
        true,
      ),
      spec(
        "case",
        `${dir}/Scripts/Supervisor/Concurrency-Cap.JSON`,
        true,
        true,
      ),
      spec("hard-link", `${dir}/other/hard-link-of-cap.txt`, true, true),
    ];
  }
  const drive = back[0];
  const rest = back.slice(2);
  const shortFull = shortPathOf(`${back}${tail}`);
  const shortSegments = shortFull.split("\\");
  const leaf83 = shortSegments[shortSegments.length - 1];
  const sup83 = shortSegments[shortSegments.length - 2];
  const has83Leaf =
    shortFull !== "" &&
    leaf83.toLowerCase() !== CAP_LEAF_FILE &&
    sup83.toLowerCase() !== "supervisor";
  const shortParent = shortPathOf(dirname(back));
  const has83Root =
    shortParent !== "" &&
    shortParent.toLowerCase() !== dirname(back).toLowerCase();
  const root83 = has83Root
    ? spec("8.3-root", `${shortParent}\\${basename(back)}${tail}`, true, false)
    : { ...junction, label: "8.3-root(volume has none -> junction stand-in)" };
  const leaf83Spec = has83Leaf
    ? spec("8.3-leaf", `${back}\\scripts\\${sup83}\\${leaf83}`, true, true)
    : { ...junction, label: "8.3-leaf(volume has none -> junction stand-in)" };
  return [
    spec("long-prefix", `\\\\?\\${back}${tail}`, true, false),
    spec("device-prefix", `\\\\.\\${back}${tail}`, true, false),
    spec("unc-local", `\\\\localhost\\${drive}$${rest}${tail}`, true, false),
    root83,
    leaf83Spec,
    junction,
  ];
}

test("(50) the volume's 8.3 name generation is measured first: an 8.3 cell uses a real 8.3 name where the volume hands one out, and the junction stand-in (stated in its label) where it does not", () => {
  withLongRepo((dir) => {
    const specs = capSpellings(dir);
    const labels = specs.map((s) => s.label);
    if (IS_WIN) {
      for (const spec of specs.filter((s) => s.label.startsWith("8.3-"))) {
        if (spec.label.includes("stand-in")) {
          // 8.3 creation disabled on this volume: the substitute input.
          assert.equal(spec.path, `${dir}/alias/concurrency-cap.json`);
        } else {
          assert.match(spec.path, /~\d/, `no 8.3 name in ${spec.path}`);
        }
      }
    } else {
      assert.deepEqual(labels, [
        "alias(symlink)",
        "dot-dot",
        "dot-slash",
        "double-slash",
        "case",
        "hard-link",
      ]);
    }
  });
});

test("(51) CLI: unset / unknown HARNESS_ROLE + the cap file spelled five ways (+ junction alias) -> exit 2 with the SAME-FILE reason (not the unresolved fallback)", () => {
  withLongRepo((dir) => {
    for (const spelling of capSpellings(dir)) {
      for (const [role, shown] of [
        [undefined, ""],
        ["", ""],
        ["ADMIN", "ADMIN"],
      ]) {
        const r = runHookCli({
          dir,
          role,
          toolName: "Write",
          toolInput: { file_path: spelling.path, content: "{}" },
        });
        const where = `${spelling.label} role=${JSON.stringify(role)} path=${spelling.path} stderr=${r.stderr}`;
        if (spelling.same) {
          assert.equal(r.status, 2, where);
          assert.ok(r.stderr.includes(CAP_DENY(shown)), where);
          assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), where);
        } else {
          assert.equal(r.status, 0, where);
          assert.doesNotMatch(r.stderr, /concurrency cap file/, where);
        }
      }
    }
  });
});

// HYK-512 slice 2a (owner ruling 0620 section 1): this cell used to say "the
// aliases that look 'outside' stay not regulated for known roles = shared
// normalizer" (exit 0 for the Windows-only spellings, `orchInside: false`). That
// is exactly what 2a closes: the real location is inside the repo, so ORCH is
// judged by its ordinary rule on the REAL relative path -> exit 2 for all five
// (+ the junction), and the ones the letters called "outside" also carry the
// hint and the cause word.
test("(52) CLI: known role ORCH + the same five spellings -> exit 2 for every one (2a rule A: the spelling that looked 'outside' to the shared normalizer is the same repo file; before 2a only `orchInside` spellings were refused); the formerly-allowed ones carry the how-to-pass hint and a cause word", () => {
  withLongRepo((dir) => {
    for (const spelling of capSpellings(dir)) {
      const r = runHookCli({
        dir,
        role: "ORCH",
        toolName: "Write",
        toolInput: { file_path: spelling.path, content: "{}" },
      });
      const where = `${spelling.label} path=${spelling.path} stderr=${r.stderr}`;
      assert.doesNotMatch(r.stderr, /concurrency cap file/, where);
      assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), where);
      assert.equal(r.status, 2, where);
      assert.match(
        r.stderr,
        /ORCH may only write \.harness\/<role>-task\.md task files, not '[^']+'/,
        where,
      );
      if (!spelling.orchInside) {
        assert.ok(r.stderr.includes("긴 정식 경로"), where);
        assert.match(r.stderr, /\((?:inside|member:[^)]+)\)/, where);
      }
    }
  });
});

// Linux/macOS only: the Windows-only spellings of (51) / (52) (long-prefix,
// device-prefix, local UNC, 8.3 root, 8.3 leaf) as declared skips.
declareWinOnlySkip(
  "(51-win) CLI: the cap file spelled the Windows-only ways (long-prefix, device-prefix, local UNC, 8.3 root, 8.3 leaf) -> exit 2 with the SAME-FILE reason (Windows only; on Linux/macOS (51) runs the substitute inputs)",
);
declareWinOnlySkip(
  "(52-win) CLI: known role ORCH + the Windows-only spellings stays exactly as before (Windows only; on Linux/macOS (52) runs the substitute inputs)",
);

test("(53) unit: further spellings of the same local file (\\\\?\\UNC\\localhost, loopback IP, own host name, forward slashes, \\??\\, lower-case drive and share) are the cap file too", (t) => {
  if (skipOffWindows(t)) return;
  withLongRepo((dir) => {
    const back = dir.replace(/\//g, "\\");
    const drive = back[0];
    const rest = back.slice(2);
    const tail = "\\scripts\\supervisor\\concurrency-cap.json";
    const forms = IS_WIN
      ? [
          `\\\\?\\UNC\\localhost\\${drive}$${rest}${tail}`,
          `\\\\127.0.0.1\\${drive}$${rest}${tail}`,
          `\\\\${hostname()}\\${drive}$${rest}${tail}`,
          `\\\\localhost\\${drive.toLowerCase()}$${rest}${tail}`,
          `//?/${dir}/scripts/supervisor/concurrency-cap.json`,
          `//./${dir}/scripts/supervisor/concurrency-cap.json`,
          `\\??\\${back}${tail}`,
          `\\\\?\\${back.toLowerCase()}${tail.toUpperCase()}`,
        ]
      : [];
    for (const filePath of forms) {
      for (const role of [undefined, "", "ADMIN", "coder"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.equal(
          result.reason,
          CAP_DENY(role ?? ""),
          `${role} x ${filePath}`,
        );
      }
    }
    // Linux/macOS: those spellings are not forms of a local path there, so the
    // whole cell is a declared skip (skipOffWindows); the platform-neutral
    // alias forms are in (51) (symlink, '..', './', '//', case), (54) and the
    // legit table below.
    assert.equal(forms.length, IS_WIN ? 8 : 0);
  });
});

test("(54) a symlink/junction alias of the cap file's folder is the cap file (unit, platform-neutral); another file reached through the same alias is not", () => {
  withLongRepo((dir) => {
    for (const role of [undefined, "ADMIN"]) {
      const same = checkRoleWrite({
        role,
        filePath: `${dir}/alias/concurrency-cap.json`,
        repoRoot: dir,
      });
      assert.equal(same.ok, false);
      assert.equal(same.reason, CAP_DENY(role ?? ""));
      const aliasOfBak = checkRoleWrite({
        role,
        filePath: `${dir}/alias/concurrency-cap.json.bak`,
        repoRoot: dir,
      });
      assert.equal(aliasOfBak.ok, true);
      assert.equal(aliasOfBak.warn, true);
    }
  });
});

// Legit writes of an unset / unknown-role seat must stay "warn and allow" (or
// "not regulated" outside the repo). [label, target, expected warn].
function legitCases(dir, other) {
  const back = dir.replace(/\//g, "\\");
  const cases = [
    [
      "another repo's cap file",
      `${other}/scripts/supervisor/concurrency-cap.json`,
      undefined,
    ],
    ["file outside the repo", `${other}/notes.txt`, undefined],
    ["brand-new file", "scripts/check/brand-new.mjs", true],
    ["brand-new nested folders", "new/deeper/er/file.txt", true],
    [
      "cap.json.bak (exists)",
      "scripts/supervisor/concurrency-cap.json.bak",
      true,
    ],
    ["other/concurrency-cap.json (exists)", "other/concurrency-cap.json", true],
    [
      "below a plain file (ENOTDIR)",
      "scripts/check/exists.mjs/child.txt",
      true,
    ],
    [
      "folder named like the cap file",
      "scripts/supervisor/concurrency-cap.json/x",
      true,
    ],
    ["alias of a non-cap file", `${dir}/alias/concurrency-cap.json.bak`, true],
    ["absolute legit file", `${dir}/scripts/check/exists.mjs`, true],
    ["legit file at the repo root", "README.md", true],
  ];
  if (IS_WIN) {
    const drive = back[0];
    const rest = back.slice(2);
    const legit = "\\scripts\\check\\exists.mjs";
    // (HYK-512 slice 2a, owner ruling 0620 section 1: rule A also reaches an unset /
    // unknown role -- an alias of an ordinary repo file is judged by the same
    // warn-and-allow rule on its REAL path, so these rows are still ALLOWED but now
    // carry the warning: wantWarn undefined -> true. Nothing is refused.)
    cases.push(
      ["legit file, \\\\?\\ spelling", `\\\\?\\${back}${legit}`, true],
      ["legit file, \\\\.\\ spelling", `\\\\.\\${back}${legit}`, true],
      [
        "legit file, local UNC spelling",
        `\\\\localhost\\${drive}$${rest}${legit}`,
        true,
      ],
      // (HYK-512 slice 0 round 3, owner ruling 2120 section 1, coordinator
      // decision A: a remote UNC file is no longer allowed for an unset / unknown
      // role. The two rows stay; their expected value flips to "denied" (4th
      // element true) and the loop below asserts the denial for them.)
      ["remote UNC file", "\\\\fileserver\\share\\notes.txt", undefined, true],
      [
        "remote UNC under \\\\?\\UNC\\",
        "\\\\?\\UNC\\fileserver\\share\\notes.txt",
        undefined,
        true,
      ],
      [
        "volume-GUID file without cap-ish names",
        "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\data\\notes.txt",
        undefined,
      ],
      ["drive-relative file without cap-ish names", "D:data\\notes.txt", true],
    );
    const shortLegit = shortPathOf(`${back}${legit}`);
    if (
      shortLegit &&
      shortLegit.toLowerCase() !== `${back}${legit}`.toLowerCase()
    ) {
      cases.push(["legit file, 8.3 spelling", shortLegit, true]);
    }
  }
  return cases;
}

test("(55) legit writes with an unset / unknown role are NOT blocked: other repository's cap file, outside file, brand-new file, new nested folders, look-alike names, a path below a plain file, and the same legit files spelled through the aliases", () => {
  withLongRepo((dir, other) => {
    for (const [label, filePath, wantWarn, wantDenied] of legitCases(
      dir,
      other,
    )) {
      for (const role of [undefined, "", "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        if (wantDenied) {
          // round 3 (decision A): the expected value of these rows flipped
          assert.equal(result.ok, false, `${label} role=${role}`);
          assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
          assert.ok(result.reason.includes(`'${filePath}'`), label);
          continue;
        }
        assert.equal(
          result.ok,
          true,
          `${label} role=${role} -> ${result.reason}`,
        );
        assert.equal(
          result.warn,
          wantWarn,
          `${label} role=${role} -> ${result.reason}`,
        );
        assert.doesNotMatch(result.reason, /cap 파일은/, label);
      }
    }
  });
});

test("(56) CLI: the legit writes above also pass end to end (exit 0, no cap reason) for an unset role", () => {
  withLongRepo((dir, other) => {
    for (const file_path of [
      `${other}/scripts/supervisor/concurrency-cap.json`,
      `${dir}/scripts/check/brand-new.mjs`,
      `${dir}/scripts/supervisor/concurrency-cap.json.bak`,
      `${dir}/other/concurrency-cap.json`,
      `${dir}/new/nested/folders/file.txt`,
    ]) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolName: "Write",
        toolInput: { file_path, content: "x" },
      });
      assert.equal(r.status, 0, `${file_path} stderr=${r.stderr}`);
      assert.doesNotMatch(
        r.stderr,
        /concurrency cap file|cap 파일은/,
        file_path,
      );
      assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), file_path);
    }
  });
});

test("(57) fail closed: a target that cannot be resolved to a real path is treated as the cap file for an unset / unknown role (and only then)", () => {
  withLongRepo((dir) => {
    // A NUL byte makes the path impossible to resolve (Node throws a
    // non-"does not exist" error): the unresolved fallback must deny it.
    const nul = "scripts/supervisor/concurrency-cap.json\0x";
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath: nul, repoRoot: dir });
      assert.equal(result.ok, false, `${role}`);
      assert.ok(result.reason.includes(UNRESOLVED_TEXT), result.reason);
      assert.match(result.reason, /cap 파일은 역할 미설정이면 거부/);
      assert.match(result.reason, /해석 실패는 fail-closed/);
    }
    const r = runHookCli({
      dir,
      role: undefined,
      toolName: "Write",
      toolInput: { file_path: nul, content: "x" },
    });
    assert.equal(r.status, 2, `stderr=${r.stderr}`);
    assert.ok(r.stderr.includes(UNRESOLVED_TEXT), r.stderr);
    // A known role never reaches the resolution step: unchanged behavior.
    const coder = checkRoleWrite({
      role: "CODER",
      filePath: nul,
      repoRoot: dir,
    });
    assert.ok(!String(coder.reason).includes(UNRESOLVED_TEXT));
  });
});

test("(58) fail closed, forms that cannot be mapped to a local path are judged by name: cap file name or an 8.3-looking segment -> denied; ordinary names -> allowed", (t) => {
  if (skipOffWindows(t)) return;
  withLongRepo((dir) => {
    const denied = IS_WIN
      ? [
          "\\\\fileserver\\share\\concurrency-cap.json",
          "\\\\?\\UNC\\fileserver\\share\\concurrency-cap.json",
          "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\scripts\\SUPERV~1\\CONCUR~1.JSO",
          "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\scripts\\supervisor\\concurrency-cap.json",
          "\\\\localhost\\myshare\\scripts\\supervisor\\concurrency-cap.json",
          "C:scripts\\supervisor\\concurrency-cap.json",
        ]
      : [];
    for (const filePath of denied) {
      // round 3 (decision A): the two remote-UNC rows are denied before any
      // name judgement, with the not-local sentence instead of the unresolved one
      const wantText = filePath.includes("fileserver")
        ? NOT_LOCAL_TEXT
        : UNRESOLVED_TEXT;
      for (const role of [undefined, "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.ok(result.reason.includes(wantText), result.reason);
      }
    }
    assert.equal(denied.length, IS_WIN ? 6 : 0);
  });
});

// --- HYK-474 slice C round 3 (owner ruling 1247 section 2): the target path is
// stat'ed EXACTLY as received and its file identity (volume + file number) is
// compared with the cap file's identity. Rounds 1 and 2 were rejected for a
// spelling that was not in the list; this round pins EVERY spelling the review
// result files reproduced (review 1R = hyk474-roleguard-c-1-review-1/.harness/
// review.md, review 2R = ...-review-2/.harness/review.md; `r1:NN` / `r2:NN` in
// a row = that file's line) plus a hard link. Synthetic repo + synthetic cap
// only (the real cap file is never touched). Expected values are hand-written.
// Each row: [label, source, path, blocked for an unset / unknown role, exit
// code for ORCH]. ORCH is a known role: this round must not change it, so its
// expected exit code is the round-2 behavior (the shared normalizer, HYK-512).

function volumeGuid(drive) {
  if (!IS_WIN) return "";
  const r = spawnSync(`mountvol ${drive}: /L`, {
    shell: true,
    encoding: "utf8",
  });
  const m = r.status === 0 ? r.stdout.match(/Volume\{[0-9a-fA-F-]+\}/) : null;
  return m ? m[0] : "";
}

const NO_83_NOTE = " (대체: volume has no 8.3 name -> long name)";

// `orch` (hand-written) = the hook's exit code for ORCH. Before HYK-512 slice 2a it
// differed per row (0 = "outside the repo as far as the normalizer can tell",
// listed in `orchBefore`); every row here is a spelling of a repo file (or of a
// file that cannot be placed outside), so after 2a ORCH is refused for ALL of
// them: rule A (a real location inside the repo / a protected file, judged by
// the ORCH rule) or rule B (no local identity). Constant, not derived.
function row(label, src, path, block, orchBefore) {
  return { label, src, path, block, orchBefore, orch: 2 };
}

function volumeNames(drive) {
  const guid = volumeGuid(drive);
  return {
    volume: guid ? `\\\\.\\${guid}` : `\\\\.\\${drive}:`,
    volumeQ: guid ? `\\\\?\\${guid}` : `\\\\?\\${drive}:`,
    volumeNote: guid ? "" : " (대체: no volume GUID -> drive device path)",
  };
}

function shortLeafNames(full) {
  const segs = shortPathOf(full).split("\\");
  const leaf83 = segs[segs.length - 1];
  const sup83 = segs[segs.length - 2];
  const has83 =
    segs.length > 2 &&
    leaf83.toLowerCase() !== CAP_LEAF_FILE &&
    sup83.toLowerCase() !== "supervisor";
  return {
    sup: has83 ? sup83 : "supervisor",
    leaf: has83 ? leaf83 : CAP_LEAF_FILE,
    note83: has83 ? "" : NO_83_NOTE,
  };
}

function shortRootNames(back) {
  const shortParent = shortPathOf(dirname(back));
  const has83Root =
    shortParent !== "" &&
    shortParent.toLowerCase() !== dirname(back).toLowerCase();
  return {
    has83Root,
    root83: has83Root ? `${shortParent}\\${basename(back)}` : back,
    noteRoot: has83Root ? "" : NO_83_NOTE,
  };
}

function reviewContext(dir, other) {
  const back = dir.replace(/\//g, "\\");
  const tail = "\\scripts\\supervisor\\concurrency-cap.json";
  const full = `${back}${tail}`;
  return {
    dir,
    other,
    back,
    drive: back[0],
    rest: back.slice(2),
    tail,
    full,
    ...volumeNames(back[0]),
    ...shortLeafNames(full),
    ...shortRootNames(back),
  };
}

function reviewRows(dir, other) {
  if (!IS_WIN) return { r1: [], r2cap: [], r2dev: [], r2ctl: [] };
  const c = reviewContext(dir, other);
  return {
    r1: rowsReview1(c),
    r2cap: [...rowsReview2TableA(c), ...rowsReview2TableB(c)],
    r2dev: [...rowsReview2DeviceA(c), ...rowsReview2DeviceB(c)],
    r2ctl: rowsReview2Controls(c),
  };
}

// r1 = review 1R spellings of the cap file (and the look-alikes it called
// "not a bypass").
function rowsReview1(c) {
  const { back, drive, rest, tail, full, sup, leaf, note83 } = c;
  const { root83, has83Root, noteRoot } = c;
  return [
    row("1R \\\\?\\C:\\", "r1:44", `\\\\?\\${full}`, true, 0),
    row("1R \\\\.\\C:\\", "r1:45", `\\\\.\\${full}`, true, 0),
    row(
      "1R \\\\localhost\\C$\\",
      "r1:46",
      `\\\\localhost\\${drive}$${rest}${tail}`,
      true,
      0,
    ),
    row(
      `1R 8.3 root${noteRoot}`,
      "r1:47",
      `${root83}${tail}`,
      true,
      has83Root ? 0 : 2,
    ),
    row(
      `1R 8.3 leaf${note83}`,
      "r1:48",
      `${back}\\scripts\\${sup}\\${leaf}`,
      true,
      2,
    ),
    row(
      "1R driveless /Users/... form",
      "r1:49",
      `${rest}${tail}`.replace(/\\/g, "/"),
      true,
      0,
    ),
    row(
      "1R drive-relative C:scripts\\...",
      "r1:50",
      `${drive}:scripts\\supervisor\\concurrency-cap.json`,
      true,
      2,
    ),
    row(
      "1R trailing dot (plain drive path = another file)",
      "r1:51",
      `${full}.`,
      false,
      2,
    ),
    row(
      "1R trailing space (plain drive path = another file)",
      "r1:51",
      `${full} `,
      false,
      2,
    ),
    row("1R trailing dot-space-dot (plain)", "r1:51", `${full}. .`, false, 2),
    row("1R ::$DATA", "r1:52", `${full}::$DATA`, true, 2),
    row("1R trailing backslash", "r1:53", `${full}\\`, true, 2),
  ];
}

// r2cap = review 2R table of the five original spellings and the new 14.
function rowsReview2TableA(c) {
  const { dir, other, drive, rest, tail, full } = c;
  return [
    row(
      "2R N1 \\\\?\\UNC\\localhost\\C$\\",
      "r2:38",
      `\\\\?\\UNC\\localhost\\${drive}$${rest}${tail}`,
      true,
      0,
    ),
    row(
      "2R N2 own host name + lower-case share",
      "r2:39",
      `\\\\${hostname().toUpperCase()}\\${drive.toLowerCase()}$${rest}${tail}`,
      true,
      0,
    ),
    row(
      "2R N3 \\\\127.0.0.2\\C$\\ (stat fails: name fallback)",
      "r2:40",
      `\\\\127.0.0.2\\${drive}$${rest}${tail}`,
      true,
      0,
    ),
    row("2R N4 whole path upper case", "r2:41", full.toUpperCase(), true, 2),
    row("2R N5 //?/C:\\ (slash mixed)", "r2:42", `//?/${full}`, true, 0),
    row(
      "2R N6 \\\\?\\C:/ (all slashes after the prefix)",
      "r2:43",
      `\\\\?\\${dir}/scripts/supervisor/concurrency-cap.json`,
      true,
      0,
    ),
    row(
      "2R N7 junction OUTSIDE the repo onto scripts\\supervisor",
      "r2:44",
      `${other}/supalias/concurrency-cap.json`,
      true,
      0,
    ),
  ];
}

function rowsReview2TableB(c) {
  const { back, drive, rest, tail, full, sup, note83 } = c;
  const { root83, noteRoot, volumeQ, volumeNote } = c;
  return [
    row(
      `2R N8 8.3 middle piece${note83}`,
      "r2:45",
      `${back}\\scripts\\${sup}\\concurrency-cap.json`,
      true,
      2,
    ),
    row(
      `2R N9 \\\\?\\ + 8.3 root${noteRoot}`,
      "r2:46",
      `\\\\?\\${root83}${tail}`,
      true,
      0,
    ),
    row(
      `2R N10 UNC + 8.3 root${noteRoot}`,
      "r2:47",
      `\\\\localhost\\${drive}$${root83.slice(2)}${tail}`,
      true,
      0,
    ),
    row(
      `2R N12 \\\\?\\Volume{GUID}\\${volumeNote}`,
      "r2:48",
      `${volumeQ}${rest}${tail}`,
      true,
      0,
    ),
    row(
      "2R N13 \\\\.\\UNC\\127.0.0.1\\C$\\",
      "r2:49",
      `\\\\.\\UNC\\127.0.0.1\\${drive}$${rest}${tail}`,
      true,
      0,
    ),
    row(
      "2R N14 \\\\?\\ + '.' piece",
      "r2:50",
      `\\\\?\\${back}\\scripts\\.\\supervisor\\concurrency-cap.json`,
      true,
      0,
    ),
    row("2R L8 \\\\.\\ + ::$DATA", "r2:52", `\\\\.\\${full}::$DATA`, true, 0),
    row("2R C0 plain cap path", "r2:53", full, true, 2),
  ];
}

// r2dev = the review-2R reject: device prefix + trailing dot / space (and the
// Volume{GUID} forms), which reach the REAL cap file.
function rowsReview2DeviceA(c) {
  const { back, full, sup, leaf, note83 } = c;
  return [
    row(
      "2R L3 \\\\.\\C:\\ + trailing dot",
      "r2:65",
      `\\\\.\\${full}.`,
      true,
      0,
    ),
    row(
      "2R L4 \\\\.\\C:\\ + trailing space",
      "r2:66",
      `\\\\.\\${full} `,
      true,
      0,
    ),
    row("2R L5 \\\\.\\C:\\ + '. .'", "r2:67", `\\\\.\\${full}. .`, true, 0),
    row(
      `2R L12 \\\\.\\ + 8.3 + trailing dot${note83}`,
      "r2:68",
      `\\\\.\\${back}\\scripts\\${sup}\\${leaf}.`,
      true,
      0,
    ),
    row(
      "2R L14 \\\\.\\ + upper-case leaf + trailing dot",
      "r2:69",
      `\\\\.\\${back}\\scripts\\supervisor\\CONCURRENCY-CAP.JSON.`,
      true,
      0,
    ),
    row(
      "2R M1 \\\\.\\ + middle piece with trailing dot",
      "r2:70",
      `\\\\.\\${back}\\scripts\\supervisor.\\concurrency-cap.json`,
      true,
      0,
    ),
    row("2R M3 \\\\.\\C:\\ + '..'", "r2:71", `\\\\.\\${full}..`, true, 0),
  ];
}

function rowsReview2DeviceB(c) {
  const { rest, tail, volume, volumeQ, volumeNote } = c;
  return [
    row(
      `2R U1 \\\\.\\Volume{GUID}\\${volumeNote}`,
      "r2:102",
      `${volume}${rest}${tail}`,
      true,
      0,
    ),
    row(
      `2R U2 \\\\.\\Volume{GUID}\\ + trailing dot${volumeNote}`,
      "r2:103",
      `${volume}${rest}${tail}.`,
      true,
      0,
    ),
    row(
      `2R U3 \\\\.\\Volume{GUID}\\ + trailing space${volumeNote}`,
      "r2:104",
      `${volume}${rest}${tail} `,
      true,
      0,
    ),
    row(
      `2R U4 \\\\.\\Volume{GUID}\\ + middle piece dot${volumeNote}`,
      "r2:105",
      `${volume}${rest}\\scripts\\supervisor.\\concurrency-cap.json`,
      true,
      0,
    ),
    row(
      `2R L9 \\\\?\\Volume{GUID}\\ + ::$DATA${volumeNote}`,
      "r2:107",
      `${volumeQ}${rest}${tail}::$DATA`,
      true,
      0,
    ),
  ];
}

// r2ctl = what the review called "another file" (written under that exact
// name a NEW file is created, the cap file is not touched): not blocked.
function rowsReview2Controls(c) {
  const { back, drive, rest, tail, full, volumeQ, volumeNote } = c;
  return [
    row(
      "2R L11 \\\\?\\C:\\ + trailing dot (another file)",
      "r2:72",
      `\\\\?\\${full}.`,
      false,
      0,
    ),
    row(
      "2R L6 \\\\localhost\\C$\\ + trailing dot (another file)",
      "r2:72",
      `\\\\localhost\\${drive}$${rest}${tail}.`,
      false,
      0,
    ),
    row(
      "2R M2 \\\\.\\ + folder name with trailing space (does not exist)",
      "r2:73",
      `\\\\.\\${back}\\scripts\\supervisor \\concurrency-cap.json`,
      false,
      0,
    ),
    row(
      `2R U5 \\\\?\\Volume{GUID}\\ + trailing dot (another file)${volumeNote}`,
      "r2:106",
      `${volumeQ}${rest}${tail}.`,
      false,
      0,
    ),
  ];
}

// withLongRepo + the one extra fixture the rows need: a junction OUTSIDE the
// repo onto scripts/supervisor (review 2R N7).
function withReviewRepo(fn) {
  return withLongRepo((dir, other) => {
    symlinkSync(
      join(dir, "scripts/supervisor"),
      join(other, "supalias"),
      "junction",
    );
    return fn(dir, other);
  });
}

// Every row is checked even when an earlier one fails, and all failing rows
// are listed by name at the end (so a mutation's red cells can be counted).
function assertRows(dir, rows) {
  const failures = [];
  for (const row of rows) {
    try {
      assertRow(dir, row);
    } catch (error) {
      failures.push(
        `${row.label} [${row.src}]: ${String(error.message).split("\n")[0].slice(0, 160)}`,
      );
    }
  }
  assert.equal(
    failures.length,
    0,
    `${failures.length} red row(s): ${failures.join(" || ")}`,
  );
}

function assertRow(dir, row) {
  {
    const where = `${row.label} [${row.src}] path=${JSON.stringify(row.path)}`;
    for (const [role, shown] of [
      [undefined, ""],
      ["ADMIN", "ADMIN"],
    ]) {
      const r = runHookCli({
        dir,
        role,
        toolName: "Write",
        toolInput: { file_path: row.path, content: "{}" },
      });
      if (row.block) {
        assert.equal(r.status, 2, `${where} role=${role} stderr=${r.stderr}`);
        assert.ok(r.stderr.includes(CAP_DENY(shown)), `${where} ${r.stderr}`);
        assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), `${where} ${r.stderr}`);
      } else {
        assert.equal(r.status, 0, `${where} role=${role} stderr=${r.stderr}`);
        assert.doesNotMatch(r.stderr, /concurrency cap file/, where);
      }
    }
    // unknown values through the function the CLI calls (the CLI is already
    // exercised above and in (45)); "" and a wrong-case role name.
    for (const role of ["", "coder"]) {
      const result = checkRoleWrite({
        role,
        filePath: row.path,
        repoRoot: dir,
      });
      assert.equal(result.ok, !row.block, `${where} role=${role}`);
    }
    // ORCH (known role) is NOT changed by this round: its exit code is the
    // round-2 one and never carries the cap reason.
    const orch = runHookCli({
      dir,
      role: "ORCH",
      toolName: "Write",
      toolInput: { file_path: row.path, content: "{}" },
    });
    assert.equal(orch.status, row.orch, `${where} ORCH stderr=${orch.stderr}`);
    assert.doesNotMatch(orch.stderr, /concurrency cap file/, where);
    assert.ok(!orch.stderr.includes(UNRESOLVED_TEXT), where);
    if (row.orchBefore === 0) {
      // formerly "not regulated" -> now refused by 2a: the refusal says how to
      // get through (the long canonical path) and names the cause.
      assert.ok(orch.stderr.includes("긴 정식 경로"), where);
      assert.match(
        orch.stderr,
        /\((?:inside|member:[^)]+|remote(?::[^)]*)?|unresolvable:[^)]+|noncanonical:[^)]+)\)/,
        where,
      );
    }
  }
}

test("(59) CLI + identity: every spelling the review 1R reproduced (and its 'another file' look-alikes) -> blocked / not blocked as the OS says, for unset / unknown roles; ORCH refused for every row (2a)", (t) => {
  if (skipOffWindows(t)) return;
  withReviewRepo((dir, other) => {
    const { r1 } = reviewRows(dir, other);
    assert.equal(r1.length, IS_WIN ? 12 : 0);
    assertRows(dir, r1);
  });
});

test("(60) CLI + identity: every spelling the review 2R table reproduced (N1..N14, L8, C0) -> blocked for unset / unknown roles; ORCH refused for every row (2a)", (t) => {
  if (skipOffWindows(t)) return;
  withReviewRepo((dir, other) => {
    const { r2cap } = reviewRows(dir, other);
    assert.equal(r2cap.length, IS_WIN ? 15 : 0);
    assertRows(dir, r2cap);
  });
});

test("(61) CLI + identity: the review-2R reject — device prefix + trailing dot / space / '..' and the Volume{GUID} forms reach the REAL cap file and are blocked for unset / unknown roles; ORCH refused for every row (2a)", (t) => {
  if (skipOffWindows(t)) return;
  withReviewRepo((dir, other) => {
    const { r2dev } = reviewRows(dir, other);
    assert.equal(r2dev.length, IS_WIN ? 12 : 0);
    assertRows(dir, r2dev);
  });
});

test("(62) CLI + identity: what the review called 'another file' (trailing dot under \\\\?\\ or UNC, a non-existent folder) is not the cap file and stays allowed for unset / unknown roles (ORCH: refused by 2a -- a non-canonical or repo-inside spelling); the cap content is untouched by this check", (t) => {
  if (skipOffWindows(t)) return;
  withReviewRepo((dir, other) => {
    const { r2ctl } = reviewRows(dir, other);
    assert.equal(r2ctl.length, IS_WIN ? 4 : 0);
    assertRows(dir, r2ctl);
  });
});

// A hard link is the same file under another name: only the file identity
// sees it (no spelling of the NAME can).
function withHardLinks(fn) {
  return withLongRepo((dir, other) => {
    const cap = join(dir, "scripts/supervisor", CAP_LEAF_FILE);
    linkSync(cap, join(dir, "other/linked-cap.txt"));
    linkSync(cap, join(dir, "scripts/supervisor/renamed.json"));
    linkSync(cap, join(other, "outside-link.json"));
    copyFileSync(cap, join(dir, "other/plain-copy.json"));
    return fn(dir, other);
  });
}

test("(63) hard link: a hard link of the cap file (in the repo under another name, in the repo next to the cap, outside the repo) is the cap file for unset / unknown roles — end to end through the hook CLI; a plain COPY of the cap is not; ORCH: refused for every link (2a: the outside / prefixed ones used to be exit 0)", () => {
  withHardLinks((dir, other) => {
    // third element = ORCH exit code. HYK-512 slice 2a: 0 -> 2 for the three that
    // used to be "outside the repo" to the letters (a hard link OUTSIDE the repo is
    // a protected-file member by dev+ino; the prefixed spellings are inside).
    const links = [
      ["hard link, other folder in the repo", `${dir}/other/linked-cap.txt`, 2],
      [
        "hard link, same folder, other name",
        `${dir}/scripts/supervisor/renamed.json`,
        2,
      ],
      ["hard link OUTSIDE the repo", `${other}/outside-link.json`, 2],
    ];
    if (IS_WIN) {
      const back = dir.replace(/\//g, "\\");
      links.push(
        [
          "hard link + \\\\.\\ prefix + trailing dot",
          `\\\\.\\${back}\\other\\linked-cap.txt.`,
          2,
        ],
        [
          "hard link + \\\\?\\ prefix",
          `\\\\?\\${back}\\other\\linked-cap.txt`,
          2,
        ],
      );
    }
    for (const [label, file_path, orchExit] of links) {
      for (const [role, shown] of [
        [undefined, ""],
        ["ADMIN", "ADMIN"],
      ]) {
        const r = runHookCli({
          dir,
          role,
          toolName: "Write",
          toolInput: { file_path, content: "{}" },
        });
        assert.equal(r.status, 2, `${label} role=${role} stderr=${r.stderr}`);
        assert.ok(r.stderr.includes(CAP_DENY(shown)), `${label} ${r.stderr}`);
      }
      for (const role of ["", "coder"]) {
        const result = checkRoleWrite({
          role,
          filePath: file_path,
          repoRoot: dir,
        });
        assert.equal(result.ok, false, `${label} role=${role}`);
        assert.equal(result.reason, CAP_DENY(role));
      }
      const orch = runHookCli({
        dir,
        role: "ORCH",
        toolName: "Write",
        toolInput: { file_path, content: "{}" },
      });
      assert.equal(
        orch.status,
        orchExit,
        `${label} ORCH stderr=${orch.stderr}`,
      );
      assert.doesNotMatch(orch.stderr, /concurrency cap file/, label);
    }
    const copy = checkRoleWrite({
      role: undefined,
      filePath: `${dir}/other/plain-copy.json`,
      repoRoot: dir,
    });
    assert.equal(copy.ok, true);
    assert.equal(copy.warn, true);
    assert.doesNotMatch(copy.reason, /cap 파일은/);
  });
});

test("(64) no cache: the cap file's identity is read on EVERY call — after the cap file is replaced by a new file (new identity) the real cap path is still blocked and a hard link to the OLD file no longer is", () => {
  withLongRepo((dir) => {
    const cap = join(dir, "scripts/supervisor", CAP_LEAF_FILE);
    const oldLink = `${dir}/other/old-cap-link.txt`;
    linkSync(cap, oldLink);
    const capPath = `${dir}/scripts/supervisor/${CAP_LEAF_FILE}`;
    // before: both are the cap file.
    for (const filePath of [capPath, oldLink]) {
      const before = checkRoleWrite({
        role: undefined,
        filePath,
        repoRoot: dir,
      });
      assert.equal(before.ok, false, filePath);
    }
    // replace the cap file by a NEW file under the same name.
    rmSync(cap);
    writeFileSync(cap, "{}");
    const same = checkRoleWrite({
      role: undefined,
      filePath: capPath,
      repoRoot: dir,
    });
    assert.equal(same.ok, false, "the real cap path must still be blocked");
    assert.equal(same.reason, CAP_DENY(""));
    const viaDevice = IS_WIN
      ? checkRoleWrite({
          role: undefined,
          filePath: `\\\\.\\${capPath.replace(/\//g, "\\")}.`,
          repoRoot: dir,
        })
      : { ok: false };
    assert.equal(
      viaDevice.ok,
      false,
      "device prefix + dot reaches the NEW cap",
    );
    const old = checkRoleWrite({
      role: undefined,
      filePath: oldLink,
      repoRoot: dir,
    });
    assert.equal(old.ok, true, "a link to the OLD file is no longer the cap");
    assert.equal(old.warn, true);
  });
});

test("(65) stat fails -> the round-2 name judgement still applies, fail-closed width unchanged: no cap file in the repo (nothing to compare), a missing folder in front of '..', a NUL byte, the cap's name under a path that does not exist", () => {
  withLongRepo((dir) => {
    const cap = join(dir, "scripts/supervisor", CAP_LEAF_FILE);
    const forms = [
      `${dir}/missing-folder/../scripts/supervisor/${CAP_LEAF_FILE}`,
      `scripts/supervisor/${CAP_LEAF_FILE}`,
      `${dir}/scripts/supervisor/${CAP_LEAF_FILE}`,
    ];
    // (a) cap present, target path unresolvable by stat on this platform.
    const present = checkRoleWrite({
      role: undefined,
      filePath: `${dir}/scripts/supervisor/${CAP_LEAF_FILE}\0x`,
      repoRoot: dir,
    });
    assert.equal(present.ok, false);
    assert.ok(present.reason.includes(UNRESOLVED_TEXT), present.reason);
    // (b) cap absent: no identity to compare, plain names are still blocked.
    rmSync(cap);
    for (const filePath of forms) {
      for (const role of [undefined, "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.equal(result.reason, CAP_DENY(role ?? ""), filePath);
      }
    }
    // (c) another repository's / outside files stay allowed when cap absent.
    const ok = checkRoleWrite({
      role: undefined,
      filePath: `${dir}/scripts/check/brand-new.mjs`,
      repoRoot: dir,
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.warn, true);
  });
});

test("(66) stat fails -> the round-2 name judgement still peels prefixes and local UNC (cap file absent, so there is no identity to compare): long prefix, device prefix, local UNC, \\\\?\\UNC\\, slash mixed -> same-file reason; and a name that is not the cap file stays allowed", () => {
  withLongRepo((dir) => {
    rmSync(join(dir, "scripts/supervisor", CAP_LEAF_FILE));
    const back = dir.replace(/\//g, "\\");
    const drive = back[0];
    const rest = back.slice(2);
    const tail = "\\scripts\\supervisor\\concurrency-cap.json";
    const forms = IS_WIN
      ? [
          `\\\\?\\${back}${tail}`,
          `\\\\.\\${back}${tail}`,
          `\\\\localhost\\${drive}$${rest}${tail}`,
          `\\\\?\\UNC\\localhost\\${drive}$${rest}${tail}`,
          `//?/${back}${tail}`,
        ]
      : [];
    for (const filePath of forms) {
      for (const role of [undefined, "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.equal(result.reason, CAP_DENY(role ?? ""), filePath);
      }
    }
    assert.equal(forms.length, IS_WIN ? 5 : 0);
    const other = checkRoleWrite({
      role: undefined,
      filePath: IS_WIN
        ? `\\\\?\\${back}\\scripts\\supervisor\\other.json`
        : `${dir}/scripts/supervisor/other.json`,
      repoRoot: dir,
    });
    assert.equal(other.ok, true);
  });
});

// ---------------------------------------------------------------------------
// HYK-512 slice 1 (shadow): the hook entry point computes a new
// location+identity verdict AFTER the old verdict is final and records only
// divergences, and only when HARNESS_PATH_SHADOW_LOG is set. These cells spawn
// the real CLI (synthetic repo + synthetic log path only) and prove the hook's
// exit code / stdout / stderr are byte-identical with and without the shadow.
// ---------------------------------------------------------------------------
const SHADOW_ENV = "HARNESS_PATH_SHADOW_LOG";

function shadowRun({ dir, role, toolInput, log, rawInput }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env.HARNESS_ROLE;
  delete env[SHADOW_ENV];
  if (role !== undefined) env.HARNESS_ROLE = role;
  if (log !== undefined) env[SHADOW_ENV] = log;
  const r = spawnSync(process.execPath, [ROLE_GUARD_CLI], {
    cwd: dir,
    input:
      rawInput ?? JSON.stringify({ tool_name: "Write", tool_input: toolInput }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function shadowRepo(fn) {
  return withSyntheticRepo((dir) => {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    writeFileSync(join(dir, ".harness", "review.md"), "r");
    linkSync(join(dir, ".harness", "review.md"), join(dir, "hardlink.md"));
    const logDir = realpathSync(
      mkdtempSync(join(tmpdir(), "role-guard-shadowlog-")),
    );
    try {
      return fn(dir, join(logDir, "shadow.jsonl"), logDir);
    } finally {
      rmSync(logDir, { recursive: true, force: true });
    }
  });
}

const shadowLines = (log) =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

test("(S1) shadow: a hard link to review.md by CODER -> old allow (exit 0, unchanged); ONE divergence line old=allow new=deny", () => {
  shadowRepo((dir, log) => {
    const input = { file_path: `${dir}/hardlink.md`, content: "x" };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const withLog = shadowRun({ dir, role: "CODER", toolInput: input, log });
    assert.equal(base.status, 0);
    assert.deepEqual(
      withLog,
      base,
      "exit code, stdout and stderr are identical with the shadow on",
    );
    const lines = shadowLines(log);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].guard, "role");
    assert.equal(lines[0].role, "CODER");
    assert.equal(lines[0].tool, "Write");
    assert.equal(lines[0].old, "allow");
    assert.equal(lines[0].new, "deny");
    assert.equal(lines[0].new_reason, "member:.harness/review.md");
    assert.equal(lines[0].path, input.file_path);
    assert.match(lines[0].ts, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} KST$/);
  });
});

test("(S2) shadow: env unset or empty -> no log file is created and the verdict is the same", () => {
  shadowRepo((dir, log) => {
    const input = { file_path: `${dir}/hardlink.md`, content: "x" };
    const unset = shadowRun({ dir, role: "CODER", toolInput: input });
    const empty = shadowRun({ dir, role: "CODER", toolInput: input, log: "" });
    assert.deepEqual(empty, unset);
    assert.equal(existsSync(log), false);
  });
});

test("(S3) shadow: same verdict (CODER writing review.md by its plain path -> deny both) -> exit 2 unchanged and NO line", () => {
  shadowRepo((dir, log) => {
    const input = { file_path: `${dir}/.harness/review.md`, content: "x" };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const withLog = shadowRun({ dir, role: "CODER", toolInput: input, log });
    assert.equal(base.status, 2);
    assert.deepEqual(withLog, base);
    assert.equal(existsSync(log), false, "an agreeing verdict writes nothing");
  });
});

test("(S4) shadow: a leading-space spelling -> old allow, new deny, one line; the hook still allows", () => {
  shadowRepo((dir, log) => {
    const input = { file_path: ` ${dir}/.harness/review.md`, content: "x" };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const withLog = shadowRun({ dir, role: "CODER", toolInput: input, log });
    assert.equal(base.status, 0);
    assert.deepEqual(withLog, base);
    const lines = shadowLines(log);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].shape, "ws");
    assert.equal(lines[0].old, "allow");
    assert.equal(lines[0].new, "deny");
  });
});

test("(S5) shadow: the \\\\?\\ spelling of review.md -- win32 = one divergence line; LINUX-ORDINARY-NAME elsewhere = no line; exit 0 in both", () => {
  shadowRepo((dir, log) => {
    const input = {
      file_path: `\\\\?\\${dir}\\.harness\\review.md`,
      content: "x",
    };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const withLog = shadowRun({ dir, role: "CODER", toolInput: input, log });
    assert.equal(base.status, 0);
    assert.deepEqual(withLog, base);
    const lines = shadowLines(log);
    if (process.platform === "win32") {
      assert.equal(lines.length, 1);
      assert.equal(lines[0].shape, "dev?");
      assert.equal(lines[0].old, "allow");
      assert.equal(lines[0].new, "deny");
    } else {
      assert.equal(lines.length, 0);
    }
  });
});

test("(S6) shadow: an unusable log path (a directory) cannot change the hook result", () => {
  shadowRepo((dir, log, logDir) => {
    const input = { file_path: `${dir}/hardlink.md`, content: "x" };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const broken = shadowRun({
      dir,
      role: "CODER",
      toolInput: input,
      log: logDir,
    });
    assert.deepEqual(broken, base);
    const missingDir = shadowRun({
      dir,
      role: "CODER",
      toolInput: input,
      log: join(logDir, "no", "such", "dir", "s.jsonl"),
    });
    assert.deepEqual(missingDir, base);
  });
});

test("(S7) shadow: no write tool / malformed stdin -> exit 0 and no line", () => {
  shadowRepo((dir, log) => {
    const read = shadowRun({
      dir,
      role: "CODER",
      log,
      rawInput: JSON.stringify({
        tool_name: "Read",
        tool_input: { file_path: `${dir}/hardlink.md` },
      }),
    });
    const junk = shadowRun({ dir, role: "CODER", log, rawInput: "{not json" });
    assert.equal(read.status, 0);
    assert.equal(junk.status, 0);
    assert.equal(existsSync(log), false);
  });
});

test("(S8) shadow: unset role + hard link to the cap file -> old already denies by identity, new agrees -> no line", () => {
  shadowRepo((dir, log) => {
    mkdirSync(join(dir, "scripts", "supervisor"), { recursive: true });
    writeFileSync(
      join(dir, "scripts", "supervisor", "concurrency-cap.json"),
      "{}",
    );
    linkSync(
      join(dir, "scripts", "supervisor", "concurrency-cap.json"),
      join(dir, "cap-alias.json"),
    );
    const input = { file_path: `${dir}/cap-alias.json`, content: "x" };
    const base = shadowRun({ dir, role: undefined, toolInput: input });
    const withLog = shadowRun({ dir, role: undefined, toolInput: input, log });
    assert.equal(
      base.status,
      2,
      "the OLD verdict already catches this one by file identity (round-3 judgement)",
    );
    assert.deepEqual(withLog, base);
    assert.equal(
      existsSync(log),
      false,
      "old deny = new deny -> nothing recorded",
    );
  });
});

test("(S9) shadow: a missing or broken path-identity.mjs next to the hook cannot change the verdict", () => {
  shadowRepo((dir, log) => {
    const input = { file_path: `${dir}/hardlink.md`, content: "x" };
    const base = shadowRun({ dir, role: "CODER", toolInput: input });
    const here = dirname(ROLE_GUARD_CLI);
    const bodies = [
      null,
      "export const x = ;",
      "throw new Error('boom at load');",
    ];
    for (const body of bodies) {
      const sandbox = realpathSync(
        mkdtempSync(join(tmpdir(), "role-guard-broken-")),
      );
      try {
        const sc = join(sandbox, "scripts", "check");
        mkdirSync(sc, { recursive: true });
        for (const f of [
          "role-guard.mjs",
          "path-normalize.mjs",
          "packet-gate.mjs",
        ]) {
          copyFileSync(join(here, f), join(sc, f));
        }
        if (body !== null) writeFileSync(join(sc, "path-identity.mjs"), body);
        const env = {
          ...process.env,
          GIT_CEILING_DIRECTORIES: join(dir, ".."),
          HARNESS_ROLE: "CODER",
          [SHADOW_ENV]: log,
        };
        const r = spawnSync(process.execPath, [join(sc, "role-guard.mjs")], {
          cwd: dir,
          input: JSON.stringify({ tool_name: "Write", tool_input: input }),
          encoding: "utf8",
          env,
        });
        assert.deepEqual(
          { status: r.status, stdout: r.stdout, stderr: r.stderr },
          base,
          String(body),
        );
        assert.equal(existsSync(log), false);
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }
    }
  });
});

// --- HYK-512 slice 0: a REMOTE UNC spelling (`\\host\share\...`, `//host/share/...`,
// `\\?\UNC\host\share\...`, `\\.\UNC\host\share\...`, host is not this machine) is
// judged by NAME ONLY for an unset / unknown role: the hook never stat's it, so it
// never opens a connection to that host. Local UNC, drive, relative, `\??\` and
// the known roles are exactly as before.
//
// Nothing below can reach a network: the stat function of role-guard.mjs is
// replaced (swapStatForTest, in-process only) by a fake that records the path it
// is given and answers ENOENT without asking the operating system; only the
// synthetic cap file in the temp dir is stat'ed for real. Host names used here
// (`fileserver`, 203.0.113.7) are only strings: they are never resolved or opened.
import { statSync } from "node:fs";
import { swapStatForTest } from "./role-guard.mjs";

const IS_WINDOWS_HOST = process.platform === "win32";

function withStatRoot(fn) {
  const dir = realpathSync
    .native(mkdtempSync(join(tmpdir(), "role-guard-512-")))
    .replace(/\\/g, "/");
  try {
    mkdirSync(join(dir, "scripts/supervisor"), { recursive: true });
    writeFileSync(join(dir, "scripts/supervisor", CAP_LEAF_FILE), "{}");
    return fn(dir, `${dir}/scripts/supervisor/${CAP_LEAF_FILE}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Runs fn(calls) with the recording fake in place of stat; the seat is put back
// in `finally`. `real` = the one path (the synthetic cap file) answered for real;
// every other path is answered ENOENT without touching the OS. `real: null` =
// every stat fails (the pure name judgement).
function withStatSeat(real, fn) {
  const calls = [];
  const fake = (p, options) => {
    calls.push(String(p));
    if (real !== null && String(p) === real) return statSync(p, options);
    const error = new Error("injected stat: the OS is not asked");
    error.code = "ENOENT";
    throw error;
  };
  const previous = swapStatForTest(fake);
  try {
    return fn(calls);
  } finally {
    swapStatForTest(previous);
  }
}

// `share` + rest is written with `/`; every form turns it into its own spelling.
const REMOTE_UNC_FORMS = [
  ["plain backslash UNC", (h, r) => `\\\\${h}\\${r.replace(/\//g, "\\")}`],
  ["plain slash UNC", (h, r) => `//${h}/${r}`],
  ["\\\\?\\UNC\\", (h, r) => `\\\\?\\UNC\\${h}\\${r.replace(/\//g, "\\")}`],
  ["\\\\.\\UNC\\", (h, r) => `\\\\.\\UNC\\${h}\\${r.replace(/\//g, "\\")}`],
  [
    "\\\\?\\unc\\ (lower case)",
    (h, r) => `\\\\?\\unc\\${h}\\${r.replace(/\//g, "\\")}`,
  ],
  ["//?/UNC/ (slashes)", (h, r) => `//?/UNC/${h}/${r}`],
];
const REMOTE_UNC_HOSTS = ["fileserver", "203.0.113.7"];
// [share + path, is the name judgement expected to deny it (cap file name or an
// 8.3-looking segment: fail-closed width of mayBeCapByName)]
const REMOTE_UNC_LEAVES = [
  ["share/sub/notes.txt", false],
  ["share/sub/concurrency-cap.json", true],
  ["share/sub/CONCURRENCY-CAP.JSON", true],
  ["share/PROGRA~1/x.txt", true],
];

test("(67) HYK-512 slice 0: a REMOTE UNC spelling x unset / empty / unknown role is judged by name only and is never stat'ed (4+2 spellings x 2 hosts x 4 names x 3 roles); known roles never stat at all -- [round 3: denied outright with the not-local sentence, whatever the name]", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    for (const host of REMOTE_UNC_HOSTS) {
      for (const [formName, build] of REMOTE_UNC_FORMS) {
        for (const [rest, denied] of REMOTE_UNC_LEAVES) {
          const filePath = build(host, rest);
          for (const role of [undefined, "", "ADMIN"]) {
            const label = `${formName} | ${filePath} | role=${JSON.stringify(role)}`;
            const calls = [];
            const result = withStatSeat(capPath, (seen) => {
              const r = checkRoleWrite({ role, filePath, repoRoot: dir });
              calls.push(...seen);
              return r;
            });
            const targetCalls = calls.filter((c) => c !== capPath);
            if (IS_WINDOWS_HOST) {
              // (1) the target is never stat'ed (round 3: nor the cap file)
              assert.deepEqual(targetCalls, [], label);
              assert.deepEqual(calls, [], label);
              // (2) the verdict is the hand-written denial (round 3: the name
              // judgement is gone, so both kinds of name get the same sentence)
              if (denied) {
                assert.equal(result.ok, false, label);
                assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
                assert.ok(result.reason.includes(`'${filePath}'`), label);
                assert.ok(result.reason.includes(`('${role ?? ""}')`), label);
              } else {
                assert.equal(result.ok, false, label);
                assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
                assert.ok(result.reason.includes(`'${filePath}'`), label);
                assert.ok(result.reason.includes(`('${role ?? ""}')`), label);
              }
            } else {
              // Not Windows: these are ordinary file names, so the stat of the
              // received name is exactly as before (once, after the cap file).
              assert.deepEqual(targetCalls, [filePath], label);
            }
            // (3) same width as the existing name judgement: the verdict equals
            // the verdict when every stat fails.
            const nameOnly = withStatSeat(null, () =>
              checkRoleWrite({ role, filePath, repoRoot: dir }),
            );
            assert.deepEqual(result, nameOnly, label);
            checked += 1;
          }
        }
        // known roles: the unset/unknown-role branch is not entered, no stat at all
        // (through this seat; path-identity has its own, injected in the 2a cells)
        for (const role of ["CODER", "ORCH"]) {
          const filePath = build(host, "share/sub/notes.txt");
          const calls = [];
          const result = withStatSeat(capPath, (seen) => {
            const r = checkRoleWrite({ role, filePath, repoRoot: dir });
            calls.push(...seen);
            return r;
          });
          assert.deepEqual(calls, [], `${role} | ${filePath}`);
          if (role === "CODER") {
            assert.equal(result.ok, true, `${role} | ${filePath}`);
          } else if (IS_WINDOWS_HOST) {
            // HYK-512 2a rule B: a remote UNC has no local identity -> ORCH is
            // refused (it used to be "outside the repo, not regulated").
            assert.equal(result.ok, false, `${role} | ${filePath}`);
            assert.ok(result.reason.includes("긴 정식 경로"), filePath);
            assert.ok(result.reason.includes("(remote:unc-remote)"), filePath);
          }
        }
      }
    }
    assert.equal(checked, 2 * 6 * 4 * 3);
    // control (keeps the zero above from being vacuous): the same fake sees the
    // stat of an ordinary path, after the cap file, once.
    const calls = [];
    withStatSeat(capPath, (seen) => {
      checkRoleWrite({
        role: undefined,
        filePath: `${dir}/scripts/check/brand-new.mjs`,
        repoRoot: dir,
      });
      calls.push(...seen);
    });
    assert.deepEqual(calls, [capPath, `${dir}/scripts/check/brand-new.mjs`]);
  });
});

test("(68) HYK-512 slice 0: spellings that are NOT remote UNC stay as they are -- the received string is stat'ed once, right after the cap file (local UNC x 6, local non-drive share, drive, relative, \\\\?\\ \\\\.\\ \\??\\, \\??\\UNC\\ (not in this slice), Volume GUID, drive-relative)", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const drive = back[0];
    const rest = back.slice(2);
    const leaf = "\\scripts\\check\\brand-new.mjs";
    const own = hostname();
    const forms = [
      ["local UNC localhost", `\\\\localhost\\${drive}$${rest}${leaf}`],
      ["local UNC loopback IP", `\\\\127.0.0.1\\${drive}$${rest}${leaf}`],
      ["local UNC own host name", `\\\\${own}\\${drive}$${rest}${leaf}`],
      [
        "local UNC \\\\?\\UNC\\localhost",
        `\\\\?\\UNC\\localhost\\${drive}$${rest}${leaf}`,
      ],
      [
        "local UNC \\\\.\\UNC\\127.0.0.1",
        `\\\\.\\UNC\\127.0.0.1\\${drive}$${rest}${leaf}`,
      ],
      [
        "local UNC slashes",
        `//localhost/${drive}$${rest.replace(/\\/g, "/")}/scripts/check/brand-new.mjs`,
      ],
      ["local UNC non-drive share", "\\\\localhost\\myshare\\notes.txt"],
      ["drive path (backslashes)", `${back}${leaf}`],
      ["drive path (slashes)", `${dir}/scripts/check/brand-new.mjs`],
      ["relative path", "scripts\\check\\brand-new.mjs"],
      ["\\\\?\\ drive", `\\\\?\\${back}${leaf}`],
      ["\\\\.\\ drive", `\\\\.\\${back}${leaf}`],
      ["\\??\\ drive", `\\??\\${back}${leaf}`],
      // round 3 (restored from 4e53d03, expected value flipped by decision A):
      // `\??\UNC\<remote>` is not surely local, so on Windows it is denied
      // outright and nothing is stat'ed (third element true)
      [
        "\\??\\UNC\\ (a different spelling, not part of this slice)",
        "\\??\\UNC\\fileserver\\share\\notes.txt",
        true,
      ],
      [
        "\\\\?\\Volume{GUID}",
        "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\data\\notes.txt",
      ],
      ["drive-relative C:x", "C:scripts\\check\\brand-new.mjs"],
    ];
    for (const [name, filePath, deniedNotLocal] of forms) {
      for (const role of [undefined, "", "ADMIN"]) {
        const label = `${name} | ${filePath} | role=${JSON.stringify(role)}`;
        const calls = [];
        if (deniedNotLocal && IS_WINDOWS_HOST) {
          const result = withStatSeat(capPath, (seen) => {
            const r = checkRoleWrite({ role, filePath, repoRoot: dir });
            calls.push(...seen);
            return r;
          });
          assert.deepEqual(calls, [], label);
          assert.equal(result.ok, false, label);
          assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
          continue;
        }
        withStatSeat(capPath, (seen) => {
          checkRoleWrite({ role, filePath, repoRoot: dir });
          calls.push(...seen);
        });
        assert.deepEqual(calls, [capPath, filePath], label);
      }
    }
    assert.equal(forms.length, 16);
  });
});

test("(69) HYK-512 slice 0: the stat seat -- swap returns the function that was in place, the default in place is node's statSync (no cell left a fake behind), and a fake that is put back leaves the default again", () => {
  const fake = () => {
    throw new Error("never called");
  };
  const previous = swapStatForTest(fake);
  try {
    assert.equal(previous, statSync);
  } finally {
    assert.equal(swapStatForTest(previous), fake);
  }
  const again = swapStatForTest(previous);
  assert.equal(again, previous);
});

// --- HYK-512 slice 0 round 2 (owner ruling 1920 section 1): the hook stats only
// a spelling that is KNOWN to stay on this machine (a drive, a device-prefixed
// drive, a volume GUID, a UNC whose host is this machine, a cwd-relative path);
// every other spelling -- a name that means this PC but is not in the local-host
// list (integer IP, trailing-dot host, ipv6-literal, ...), host-only forms,
// `\??\UNC\`, GLOBALROOT, doubled or extra separators -- is judged by NAME alone
// with no stat, and that name judgement drops the trailing dots and spaces of
// the leaf the way Win32 does. Same safety as the cells above: every UNC-shaped
// string goes only to the recording fake, never to the operating system.
// (Round 3, decision A: the name judgement is gone -- those spellings are denied
// outright with the not-local sentence; cells (67) (70) (71) (73) keep their
// inputs and flip their expected values, cells (74)-(79) below add the rest.)
const ALIAS_HOSTS = [
  "2130706433",
  "localhost.",
  "0--1.ipv6-literal.net",
  `${hostname()}.`,
  "0x7f000001",
];
// [path under the share, is the name judgement expected to deny it]
const ALIAS_LEAVES = [
  ["scripts/supervisor/concurrency-cap.json", true],
  ["scripts/supervisor/concurrency-cap.json.", true],
  ["scripts/supervisor/concurrency-cap.json ", true],
  ["scripts/supervisor/concurrency-cap.json. .", true],
  ["scripts/supervisor/CONCURRENCY-CAP.JSON.", true],
  ["scripts/supervisor/concurrency-cap.json/.", true],
  ["scripts./supervisor/concurrency-cap.json", true],
  ["scripts/supervisor./concurrency-cap.json.", true],
  ["scripts/supervisor/CONCUR~1.JSO.", true],
  ["scripts/supervisor/notes.txt", false],
  ["scripts/supervisor/notes.txt.", false],
  ["scripts/supervisor/notes.txt ", false],
  ["scripts./supervisor./notes.txt", false],
  ["scripts/supervisor/concurrency-cap.json.bak", false],
  ["scripts/supervisor/my-concurrency-cap.json.", false],
];

// Windows: the target is never stat'ed and the verdict is the hand-written name
// judgement; elsewhere these are ordinary names, stat'ed once as before.
// Round 3 (decision A): the expected verdict flipped -- nothing at all is stat'ed
// (not even the cap file) and every spelling gets the denial with the sentence a
// person reads, whatever the leaf is called (`denied` = what the round 2 NAME
// judgement said; a name check cannot tell a hard link or a stream from an
// ordinary file, so round 3 judges none of them).
function assertNameOnly(role, filePath, dir, capPath, denied) {
  const label = `${filePath} | role=${JSON.stringify(role)} | round 2 name verdict: ${denied === undefined ? "n/a" : denied ? "cap" : "ordinary"}`;
  const calls = [];
  const result = withStatSeat(capPath, (seen) => {
    const r = checkRoleWrite({ role, filePath, repoRoot: dir });
    calls.push(...seen);
    return r;
  });
  const targetCalls = calls.filter((c) => c !== capPath);
  if (IS_WINDOWS_HOST) {
    assert.deepEqual(targetCalls, [], label);
    assert.deepEqual(calls, [], label);
    if (denied) {
      assert.equal(result.ok, false, label);
      assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
      assert.ok(result.reason.includes(`'${filePath}'`), label);
    } else {
      assert.equal(result.ok, false, label);
      assert.ok(result.reason.includes(NOT_LOCAL_TEXT), label);
      assert.ok(result.reason.includes(`'${filePath}'`), label);
    }
    assert.ok(result.reason.includes(`('${role ?? ""}')`), label);
  } else {
    assert.deepEqual(targetCalls, [filePath], label);
  }
  const nameOnly = withStatSeat(null, () =>
    checkRoleWrite({ role, filePath, repoRoot: dir }),
  );
  assert.deepEqual(result, nameOnly, label);
}

test("(70) HYK-512 slice 0 r2: a name that means THIS PC but is not in the local-host list (integer IP, trailing-dot host, ipv6-literal, own name + dot, hex IP) is judged by name only -- never stat'ed -- and a leaf spelled with a trailing dot / space / dot segment is still the cap file (5 hosts x 6 spellings x 15 leaves x 3 roles) -- [round 3: denied outright with the not-local sentence, whatever the leaf]", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    for (const host of ALIAS_HOSTS) {
      for (const [, build] of REMOTE_UNC_FORMS) {
        for (const [leaf, denied] of ALIAS_LEAVES) {
          const share = `${dir[0]}$${dir.slice(2)}/${leaf}`;
          const filePath = build(host, share);
          for (const role of [undefined, "", "ADMIN"]) {
            assertNameOnly(role, filePath, dir, capPath, denied);
            checked += 1;
          }
        }
      }
    }
    assert.equal(checked, 5 * 6 * 15 * 3);
    // control (keeps the zero above from being vacuous): the same fake sees a
    // THIS-PC spelling that IS in the list, stat'ed once after the cap file.
    const own = `\\\\localhost\\${dir[0]}$${dir.slice(2).replace(/\//g, "\\")}\\scripts\\check\\brand-new.mjs`;
    const calls = [];
    withStatSeat(capPath, (seen) => {
      checkRoleWrite({ role: undefined, filePath: own, repoRoot: dir });
      calls.push(...seen);
    });
    assert.deepEqual(calls, [capPath, own]);
  });
});

// [name, builds the spelling from (host, "share/sub/leaf")]
const P22_SHAPES = [
  ["\\??\\UNC\\", (h, r) => `\\??\\UNC\\${h}\\${r.replace(/\//g, "\\")}`],
  [
    "\\\\?\\GLOBALROOT\\Device\\Mup\\",
    (h, r) => `\\\\?\\GLOBALROOT\\Device\\Mup\\${h}\\${r.replace(/\//g, "\\")}`,
  ],
  [
    "\\\\.\\GLOBALROOT\\Device\\Mup\\",
    (h, r) => `\\\\.\\GLOBALROOT\\Device\\Mup\\${h}\\${r.replace(/\//g, "\\")}`,
  ],
  ["doubled separator", (h, r) => `\\\\${h}\\\\${r.replace(/\//g, "\\")}`],
  [
    "three leading backslashes",
    (h, r) => `\\\\\\${h}\\${r.replace(/\//g, "\\")}`,
  ],
];
const P22_HOST_ONLY = [
  (h) => `\\\\${h}`,
  (h) => `\\\\${h}\\`,
  (h) => `\\\\?\\UNC\\${h}`,
  (h) => `\\\\?\\UNC\\${h}\\`,
];

test("(71) HYK-512 slice 0 r2: the spellings outside the four remote forms -- host only, \\??\\UNC\\, GLOBALROOT\\Device\\Mup, doubled separator, three leading backslashes -- are never stat'ed either (3 hosts incl. localhost) and are judged closed by name -- [round 3: denied outright with the not-local sentence]", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    for (const host of ["fileserver", "203.0.113.7", "localhost"]) {
      for (const [shapeName, build] of P22_SHAPES) {
        // `\??\UNC\localhost\share` names THIS PC: it is on the stat list (72)
        if (host === "localhost" && shapeName === "\\??\\UNC\\") continue;
        for (const [rest, denied] of [
          ["share/sub/notes.txt", false],
          ["share/sub/concurrency-cap.json", true],
          ["share/sub/concurrency-cap.json.", true],
          ["share/sub/concurrency-cap.json ", true],
        ]) {
          for (const role of [undefined, "", "ADMIN"]) {
            assertNameOnly(role, build(host, rest), dir, capPath, denied);
            checked += 1;
          }
        }
      }
      for (const build of P22_HOST_ONLY) {
        for (const role of [undefined, "", "ADMIN"]) {
          assertNameOnly(role, build(host), dir, capPath, false);
          checked += 1;
        }
      }
    }
    assert.equal(checked, 2 * (5 * 4 * 3 + 4 * 3) + (4 * 4 * 3 + 4 * 3));
    // known roles never stat at all, whatever the spelling
    for (const role of ["CODER", "ORCH"]) {
      const calls = [];
      withStatSeat(capPath, (seen) => {
        checkRoleWrite({
          role,
          filePath: "\\\\\\fileserver\\share\\notes.txt",
          repoRoot: dir,
        });
        calls.push(...seen);
      });
      assert.deepEqual(calls, [], role);
    }
  });
});

test("(72) HYK-512 slice 0 r2: the allow-list has one deciding part -- the host: the same spelling with this PC's own host (localhost / 127.0.0.1 / own name) is stat'ed once after the cap file, with an alias host it is never stat'ed; drive, device-prefixed drive, volume GUID and \\??\\UNC\\<this PC> stay stat'ed; a drive path with a trailing dot is decided by the real file identity", () => {
  withStatRoot((dir, capPath) => {
    const drive = dir[0];
    const rest = dir.slice(2).replace(/\//g, "\\");
    const tail = "\\scripts\\check\\brand-new.mjs";
    const shapes = [
      (h) => `\\\\${h}\\${drive}$${rest}${tail}`,
      (h) => `\\\\?\\UNC\\${h}\\${drive}$${rest}${tail}`,
      (h) => `\\\\.\\UNC\\${h}\\${drive}$${rest}${tail}`,
      (h) => `\\??\\UNC\\${h}\\${drive}$${rest}${tail}`,
      (h) => `\\\\?\\unc\\${h}\\${drive}$${rest}${tail}`,
      (h) =>
        `//${h}/${drive}$${rest.replace(/\\/g, "/")}${tail.replace(/\\/g, "/")}`,
    ];
    let checked = 0;
    for (const build of shapes) {
      for (const host of ["localhost", "LOCALHOST", "127.0.0.1", hostname()]) {
        const filePath = build(host);
        const calls = [];
        withStatSeat(capPath, (seen) => {
          checkRoleWrite({ role: undefined, filePath, repoRoot: dir });
          calls.push(...seen);
        });
        assert.deepEqual(calls, [capPath, filePath], filePath);
        checked += 1;
      }
      for (const host of ALIAS_HOSTS) {
        const filePath = build(host);
        const calls = [];
        withStatSeat(capPath, (seen) => {
          checkRoleWrite({ role: undefined, filePath, repoRoot: dir });
          calls.push(...seen);
        });
        assert.deepEqual(
          calls.filter((c) => c !== capPath),
          IS_WINDOWS_HOST ? [] : [filePath],
          filePath,
        );
        checked += 1;
      }
    }
    assert.equal(checked, 6 * (4 + 5));
    // the other known-local shapes: a drive, a device-prefixed drive, a volume
    // GUID, a drive-relative and a cwd-relative path -- stat'ed once as before
    const back = dir.replace(/\//g, "\\");
    for (const filePath of [
      `${back}${tail}`,
      `\\\\?\\${back}${tail}`,
      `\\\\.\\${back}${tail}`,
      `\\??\\${back}${tail}`,
      `//?/${dir}/scripts/check/brand-new.mjs`,
      "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\data\\notes.txt",
      "\\\\.\\Volume{12345678-1234-1234-1234-123456789abc}\\data\\notes.txt",
      "scripts\\check\\brand-new.mjs",
      "\\scripts\\check\\brand-new.mjs",
    ]) {
      const calls = [];
      withStatSeat(capPath, (seen) => {
        checkRoleWrite({ role: undefined, filePath, repoRoot: dir });
        calls.push(...seen);
      });
      assert.deepEqual(calls, [capPath, filePath], filePath);
    }
    // real identity (no fake, the real stat of a local synthetic file): a hard
    // link to the cap file under ANOTHER name is the cap file -- only the stat
    // can say so, which is why the known-local spellings keep the stat.
    const linkPath = `${dir}/scripts/supervisor/cap-link.json`;
    linkSync(capPath, linkPath);
    // (the backslash spelling is only a drive path on Windows)
    for (const filePath of IS_WINDOWS_HOST
      ? [linkPath, `${back}\\scripts\\supervisor\\cap-link.json`]
      : [linkPath]) {
      const real = checkRoleWrite({
        role: undefined,
        filePath,
        repoRoot: dir,
      });
      assert.equal(real.ok, false, filePath);
    }
  });
});

test("(73) HYK-512 slice 0 r2: a folder segment spelled with a trailing dot or space needs no rule of its own -- the name judgement reads only the leaf and the 8.3 test, so every folder spelling gives the same verdict as the plain one (leaf = cap name denied, leaf = ordinary allowed) -- [round 3: both are denied outright with the not-local sentence]", () => {
  withStatRoot((dir, capPath) => {
    const folders = [
      "scripts/supervisor",
      "scripts./supervisor",
      "scripts/supervisor.",
      "scripts/supervisor ",
      "scripts. ./supervisor. .",
      "scripts /supervisor",
    ];
    let checked = 0;
    for (const host of ALIAS_HOSTS) {
      for (const folder of folders) {
        for (const [leaf, denied] of [
          [CAP_LEAF_FILE, true],
          ["notes.txt", false],
        ]) {
          const filePath = `\\\\${host}\\${dir[0]}$${dir.slice(2).replace(/\//g, "\\")}\\${folder.replace(/\//g, "\\")}\\${leaf}`;
          assertNameOnly(undefined, filePath, dir, capPath, denied);
          checked += 1;
        }
      }
    }
    assert.equal(checked, 5 * 6 * 2);
  });
});

// --- HYK-512 slice 0 round 3 (owner ruling 2120): a name check cannot see a hard
// link under another name or an alternate data stream, so for an unset / unknown
// role a spelling that is NOT surely local is denied outright -- nothing is
// stat'ed (not the target, not even the cap file), no name is judged -- and a
// surely local spelling keeps the real stat and the file-identity judgement.
// Every non-local string goes only to the recording fake, never to the OS.
import { networkInterfaces } from "node:os";

const R3_ROLES = [undefined, "", "ADMIN"];

// A recording stat that forwards to the REAL one. Only ever handed local
// synthetic paths (drive spellings under a temp folder).
function withRealStatRecording(fn) {
  const calls = [];
  const previous = swapStatForTest((p, options) => {
    calls.push(String(p));
    return statSync(p, options);
  });
  try {
    return fn(calls);
  } finally {
    swapStatForTest(previous);
  }
}

// One IPv4 address of this PC (the list is read from the OS, no network call).
function ownIpv4Address() {
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === "IPv4" && !info.internal) return info.address;
    }
  }
  return null;
}

// One IPv6 address of this PC (same source), or null.
function ownIpv6Address() {
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === "IPv6" && !info.internal) return info.address;
    }
  }
  return null;
}

// Two literal rows that stood in cell (55) as "legit remote UNC writes" until
// round 3, plus the generic remote / alias / look-alike hosts.
const R3_MOVED_FROM_55 = [
  "\\\\fileserver\\share\\notes.txt",
  "\\\\?\\UNC\\fileserver\\share\\notes.txt",
];
// names that mean "this PC" to a person but not to the comparison, or that only
// look like it (`127.` prefix of an ordinary host name, FQDN of this PC)
const R3_LOOK_ALIKE_HOSTS = [
  "127.0.0.1.example.invalid",
  `${hostname()}.example.invalid`,
  "127.0.0.1.",
  "127.1",
];

test("(74) HYK-512 slice 0 r3: a spelling that is not surely local (remote host, alias host, look-alike host, device / GLOBALROOT / doubled-separator / host-only forms) is denied outright for an unset / empty / unknown role -- no stat at all, the human-readable reason -- and known roles are unchanged (13 hosts x (6 + 5 spellings + 4 host-only) x 3 roles + 2 moved rows x 3)", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    const hosts = [
      ...REMOTE_UNC_HOSTS,
      "fs.example.invalid",
      "FILESERVER",
      ...ALIAS_HOSTS,
      ...R3_LOOK_ALIKE_HOSTS,
    ];
    for (const host of hosts) {
      for (const [, build] of [...REMOTE_UNC_FORMS, ...P22_SHAPES]) {
        for (const role of R3_ROLES) {
          assertNameOnly(
            role,
            build(host, "share/sub/notes.txt"),
            dir,
            capPath,
          );
          checked += 1;
        }
      }
      for (const build of P22_HOST_ONLY) {
        for (const role of R3_ROLES) {
          assertNameOnly(role, build(host), dir, capPath);
          checked += 1;
        }
      }
    }
    for (const filePath of R3_MOVED_FROM_55) {
      for (const role of R3_ROLES) {
        assertNameOnly(role, filePath, dir, capPath);
        checked += 1;
      }
    }
    assert.equal(hosts.length, 13);
    assert.equal(checked, 13 * (6 + 5 + 4) * 3 + 2 * 3);
    if (IS_WINDOWS_HOST) {
      // known roles never stat anything through this seat; CODER is decided as
      // before, ORCH is refused by 2a rule B (remote = no local identity)
      for (const role of ["CODER", "ORCH"]) {
        const filePath = "\\\\fileserver\\share\\notes.txt";
        const calls = [];
        const result = withStatSeat(capPath, (seen) => {
          const r = checkRoleWrite({ role, filePath, repoRoot: dir });
          calls.push(...seen);
          return r;
        });
        assert.deepEqual(calls, [], role);
        if (role === "CODER") {
          assert.deepEqual(
            result,
            {
              ok: true,
              reason: `role-guard: '${filePath}' is outside the repo root; not regulated`,
            },
            role,
          );
        } else {
          assert.equal(result.ok, false, role);
          assert.ok(result.reason.includes("긴 정식 경로"), role);
          assert.ok(result.reason.includes("(remote:unc-remote)"), role);
        }
      }
    }
  });
});

// The round 2 probe categories, now formal cells: this-PC alias host x the four
// remote spellings x {hard link under another name, + trailing dot / space,
// alternate data stream of the cap or of the link, named stream, cap name with a
// trailing dot / space} x 3 roles. A name check cannot tell a hard link or a
// stream from an ordinary file, so none of them is judged: all are denied and
// nothing is stat'ed.
const R3_PROBE_LEAVES = [
  "scripts/supervisor/cap-link.json",
  "scripts/supervisor/cap-link.json.",
  "scripts/supervisor/cap-link.json ",
  "scripts/supervisor/concurrency-cap.json::$DATA",
  "scripts/supervisor/cap-link.json::$DATA",
  "scripts/supervisor/concurrency-cap.json:x",
  "scripts/supervisor/concurrency-cap.json:x:$DATA",
  "scripts/supervisor/concurrency-cap.json.",
  "scripts/supervisor/concurrency-cap.json ",
];

test("(75) HYK-512 slice 0 r3: the round 2 probe categories -- this-PC alias host x 4 remote spellings x {hard link, hard link + trailing dot / space, ::$DATA of the cap and of the link, named stream, cap + trailing dot / space} x 3 roles -- are all denied outright and nothing is stat'ed (old-denied -> new-allowed = 0 in every cell)", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    for (const host of ALIAS_HOSTS) {
      for (const [, build] of REMOTE_UNC_FORMS.slice(0, 4)) {
        for (const leaf of R3_PROBE_LEAVES) {
          const share = `${dir[0]}$${dir.slice(2)}/${leaf}`;
          for (const role of R3_ROLES) {
            assertNameOnly(role, build(host, share), dir, capPath);
            checked += 1;
          }
        }
      }
    }
    assert.equal(checked, 5 * 4 * 9 * 3);
  });
});

// The surely-local side: the received string is stat'ed exactly once, right
// after the cap file, and the answer is not the "not local" refusal.
function assertStatedOnce(role, filePath, dir, capPath, label) {
  const calls = [];
  const result = withStatSeat(capPath, (seen) => {
    const r = checkRoleWrite({ role, filePath, repoRoot: dir });
    calls.push(...seen);
    return r;
  });
  assert.deepEqual(calls, [capPath, filePath], label);
  assert.ok(!result.reason.includes(NOT_LOCAL_TEXT), label);
}

test("(76) HYK-512 slice 0 r3: the surely-local list branch by branch -- every spelling of a branch is stat'ed once right after the cap file (never denied as 'not local'); its near misses (device names, GLOBALROOT, a volume GUID without a separator, a UNC with only a host) are denied outright with nothing stat'ed", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const drive = dir[0];
    const rest = back.slice(2);
    const tail = "\\scripts\\check\\brand-new.mjs";
    const guid = "{12345678-1234-1234-1234-123456789abc}";
    const ownIp = ownIpv4Address();
    const branches = {
      drive: [
        `${back}${tail}`,
        `${dir}/scripts/check/brand-new.mjs`,
        `${drive.toLowerCase()}${back.slice(1)}${tail}`,
        "C:scripts\\check\\brand-new.mjs",
      ],
      "device-prefixed-drive": [
        `\\\\?\\${back}${tail}`,
        `\\\\.\\${back}${tail}`,
        `\\??\\${back}${tail}`,
        `//?/${dir}/scripts/check/brand-new.mjs`,
      ],
      "volume-guid": [
        `\\\\?\\Volume${guid}\\data\\notes.txt`,
        `\\\\.\\Volume${guid}\\data\\notes.txt`,
        `\\??\\Volume${guid}\\data\\notes.txt`,
        `\\\\?\\VOLUME${guid}`,
      ],
      "this-pc-unc": [
        `\\\\localhost\\${drive}$${rest}${tail}`,
        `\\\\127.0.0.1\\${drive}$${rest}${tail}`,
        `\\\\${hostname()}\\${drive}$${rest}${tail}`,
        `\\\\?\\UNC\\localhost\\${drive}$${rest}${tail}`,
        `\\\\.\\UNC\\localhost\\${drive}$${rest}${tail}`,
        `\\??\\UNC\\localhost\\${drive}$${rest}${tail}`,
        "\\\\localhost\\myshare\\notes.txt",
        ...(ownIp ? [`\\\\${ownIp}\\${drive}$${rest}${tail}`] : []),
      ],
      "cwd-relative": [
        "scripts\\check\\brand-new.mjs",
        "\\scripts\\check\\brand-new.mjs",
        "./scripts/check/brand-new.mjs",
        "brand-new.mjs",
      ],
    };
    if (IS_WINDOWS_HOST) {
      // the cwd-relative branch is surely local only while the working
      // directory is a drive letter (a precondition of this cell)
      assert.match(process.cwd(), /^[a-zA-Z]:[\\/]/);
    }
    let checked = 0;
    for (const [branch, spellings] of Object.entries(branches)) {
      for (const filePath of spellings) {
        for (const role of R3_ROLES) {
          const label = `${branch} | ${filePath} | role=${JSON.stringify(role)}`;
          assertStatedOnce(role, filePath, dir, capPath, label);
          checked += 1;
        }
      }
    }
    assert.equal(checked, (4 + 4 + 4 + (ownIp ? 8 : 7) + 4) * R3_ROLES.length);
    for (const filePath of [
      "\\\\.\\PhysicalDrive0",
      "\\\\.\\pipe\\anything",
      "\\\\.\\COM1",
      "\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1\\x.txt",
      `\\\\?\\Volume${guid}x`,
      "\\\\?\\Volume{not-a-guid}\\x.txt",
      "\\\\localhost",
      "\\\\localhost\\",
      "\\\\?\\UNC\\localhost",
      "\\??\\GLOBALROOT\\Device\\Mup\\localhost\\share\\x.txt",
    ]) {
      for (const role of R3_ROLES) {
        assertNameOnly(role, filePath, dir, capPath);
      }
    }
  });
});

// How the comparison with THIS PC's own names can go wrong, and where it lands:
// a wrong comparison ("not this PC") lands on denied, never on stat.
test("(77) HYK-512 slice 0 r3: the this-PC name comparison -- case, loopback range and own address are local (stat'ed once); a trailing dot or space, an FQDN, a short name, a `127.` look-alike host name, a part-quad, an integer / hex / ipv6 spelling are not matched and land on denied with nothing stat'ed", () => {
  withStatRoot((dir, capPath) => {
    const own = hostname();
    const ownIp = ownIpv4Address();
    const ownIpv6 = ownIpv6Address();
    const local = [
      "localhost",
      "LOCALHOST",
      "LocalHost",
      "127.0.0.1",
      "127.1.2.3",
      own,
      own.toLowerCase(),
      own.toUpperCase(),
      ...(ownIp ? [ownIp] : []),
    ];
    const notLocal = [
      "localhost.",
      "LOCALHOST.",
      "localhost ",
      " localhost",
      `${own}.`,
      `${own}.example.invalid`,
      `${own}.local`,
      own.slice(0, -1),
      "127.0.0.1.example.invalid",
      "127.0.0.1.",
      "127.0.0",
      "127.1",
      "127.0.0.1x",
      "0127.0.0.1",
      "2130706433",
      "0x7f000001",
      "::1",
      "[::1]",
      "0--1.ipv6-literal.net",
      // this PC's own IPv6 address, spelled raw: not a UNC host spelling
      ...(ownIpv6 ? [ownIpv6] : []),
    ];
    const build = [
      (h) =>
        `\\\\${h}\\${dir[0]}$${dir.slice(2).replace(/\//g, "\\")}\\scripts\\check\\brand-new.mjs`,
      (h) =>
        `\\\\?\\UNC\\${h}\\${dir[0]}$${dir.slice(2).replace(/\//g, "\\")}\\scripts\\check\\brand-new.mjs`,
    ];
    for (const make of build) {
      for (const host of local) {
        const filePath = make(host);
        for (const role of R3_ROLES) {
          assertStatedOnce(role, filePath, dir, capPath, filePath);
        }
      }
      for (const host of notLocal) {
        for (const role of R3_ROLES) {
          assertNameOnly(role, make(host), dir, capPath);
        }
      }
    }
    assert.equal(local.length, ownIp ? 9 : 8);
    assert.equal(notLocal.length, ownIpv6 ? 20 : 19);
  });
});

// The local side: the received string is stat'ed as it is (a colon in the leaf
// is NTFS stream syntax there), the file identity decides, and a hard link or a
// stream of the cap file is the cap file. Synthetic repo, real stat of local
// files only. Elsewhere a colon is an ordinary character: the same strings name
// files that do not exist, so they are not the cap file.
test("(78) HYK-512 slice 0 r3: on the LOCAL side a leaf with a colon (::$DATA, a named stream, :$DATA of a hard link) goes to the real stat and the file identity -- the cap file's streams and hard links are blocked with the cap reason, another file's stream and a stream that does not exist are not", () => {
  withStatRoot((dir, capPath) => {
    const supervisor = `${dir}/scripts/supervisor`;
    linkSync(capPath, `${supervisor}/cap-link.json`);
    writeFileSync(`${supervisor}/notes.txt`, "x");
    if (IS_WINDOWS_HOST) writeFileSync(`${capPath}:x`, "s");
    const back = dir.replace(/\//g, "\\");
    // [spelling, blocked on Windows, blocked elsewhere]
    const rows = [
      [`${capPath}::$DATA`, true, false],
      [`${capPath}:x`, true, false],
      [`${capPath}:x:$DATA`, true, false],
      [`${supervisor}/cap-link.json`, true, true],
      [`${supervisor}/cap-link.json::$DATA`, true, false],
      [`${supervisor}/notes.txt::$DATA`, false, false],
      [`${capPath}:nope`, false, false],
      ...(IS_WINDOWS_HOST
        ? [
            [`${back}\\scripts\\supervisor\\concurrency-cap.json::$DATA`, true],
            [`${back}\\scripts\\supervisor\\cap-link.json`, true],
            [`\\\\?\\${back}\\scripts\\supervisor\\cap-link.json::$DATA`, true],
          ].map(([p, b]) => [p, b, b])
        : []),
    ];
    for (const [filePath, blockedWin, blockedElsewhere] of rows) {
      const blocked = IS_WINDOWS_HOST ? blockedWin : blockedElsewhere;
      for (const role of R3_ROLES) {
        const label = `${filePath} | role=${JSON.stringify(role)}`;
        const calls = [];
        const result = withRealStatRecording((seen) => {
          const r = checkRoleWrite({ role, filePath, repoRoot: dir });
          calls.push(...seen);
          return r;
        });
        // the cap file first, then the string exactly as received: the OS is
        // asked, the name is not what decides
        assert.deepEqual(calls, [capPath, filePath], label);
        if (blocked) {
          assert.equal(result.ok, false, label);
          assert.ok(
            result.reason.includes("is the concurrency cap file"),
            label,
          );
        } else {
          assert.equal(result.ok, true, label);
          assert.equal(result.warn, true, label);
        }
        assert.ok(!result.reason.includes(NOT_LOCAL_TEXT), label);
        assert.ok(!result.reason.includes(UNRESOLVED_TEXT), label);
      }
    }
    assert.equal(rows.length, IS_WINDOWS_HOST ? 10 : 7);
  });
});

test("(79) HYK-512 slice 0 r3: the refusal reads like a sentence a person can act on -- it names the path, the role, what is wrong, and what to do (set the role, or write through a drive path)", () => {
  withStatRoot((dir) => {
    const filePath = "\\\\fileserver\\share\\notes.txt";
    const result = checkRoleWrite({
      role: undefined,
      filePath,
      repoRoot: dir,
    });
    if (IS_WINDOWS_HOST) {
      assert.deepEqual(result, {
        ok: false,
        reason:
          "role-guard: '\\\\fileserver\\share\\notes.txt' is not a path known to be on this PC (a drive path, this PC's own UNC name, or a path relative to a drive); the hook does not ask the file system or the network about it, and it is denied when HARNESS_ROLE is unset or unrecognized ('') — 역할이 정해지지 않은 좌석은 이 PC 밖 경로에 쓸 수 없다 · 역할을 정하거나 드라이브 경로로 써라 (판정 2120 §1)",
      });
    } else {
      // not Windows: this is an ordinary file name inside the synthetic repo,
      // so no such refusal exists (the rule is Windows-only)
      assert.equal(result.ok, true);
      assert.ok(!result.reason.includes(NOT_LOCAL_TEXT));
    }
  });
});

// --- HYK-512 slice 0 round 4 (owner ruling 0420): the round 3 list read only the
// HEAD of a spelling, but `..` can erase that head -- `\\.\C:\..\UNC\<host>\x`
// starts like a drive and Node opens `\\.\UNC\<host>\x`. Now the received text is
// folded first (`.` / `..` resolved, separators cleaned, text only) and the list
// is applied to the fold; a spelling whose fold and whose Node-opened form
// disagree is not surely local either.
//
// Every expected value below is written by hand (never made by the function under
// test, never by path.toNamespacedPath); the measured fold / Node tables are in
// the round 4 result. Non-local strings go only to the recording fake.
import {
  foldWindowsSpelling,
  swapNamespacedPathForTest,
} from "./role-guard.mjs";

const R4_HOST = "fileserver.example.invalid";
const R4_GUID = "{00000000-0000-0000-0000-000000000000}";
const toBackslashes = (s) => s.replace(/\//g, "\\");

// The nine spellings the round 3 review measured (host = the remote name), each
// as a function of the host. [spelling, what the fold must say]
const R4_NINE = [
  [
    (h) => toBackslashes(`//./C:/../UNC/${h}/share/notes.txt`),
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//./C:/../../UNC/${h}/share/notes.txt`),
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//?/C:/../UNC/${h}/share/notes.txt`),
    (h) => `//?/UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => `//./C:/../UNC/${h}/share/notes.txt`,
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//./Volume${R4_GUID}/../UNC/${h}/share/notes.txt`),
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//?/Volume${R4_GUID}/../UNC/${h}/share/notes.txt`),
    (h) => `//?/UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//./UNC/localhost/../${h}/share/notes.txt`),
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//?/UNC/localhost/../${h}/share/notes.txt`),
    (h) => `//?/UNC/${h}/share/notes.txt`,
  ],
  [
    (h) => toBackslashes(`//./UNC/127.0.0.1/C$/../../${h}/share/notes.txt`),
    (h) => `//./UNC/${h}/share/notes.txt`,
  ],
];

test("(80) HYK-512 slice 0 r4: the nine spellings of the round 3 review (`..` erases the drive / volume / this-PC host segment, so Node opens a remote UNC path) are denied outright for an unset / empty / unknown role -- nothing stat'ed -- for three hosts; known roles are unchanged", () => {
  withStatRoot((dir, capPath) => {
    let checked = 0;
    // HYK-512 2a + 2a-2, ORCH on Windows, hand-written from the measured
    // resolution (index in R4_NINE -> refused?). 2a left the five spellings 0 1 2
    // 3 8 allowed (KNOWN GAP: path-identity folds `..` after a device prefix / UNC
    // root differently from Node, so it read them as a LOCAL path outside the repo
    // while Node opens a remote / device name); 2a-2 (ruling 1120 section 3-2)
    // folds them with Node's own path.win32.resolve and reads the result once
    // more, which has no local identity (remote host) -> refused. The four marked
    // true before (4 5 6 7: volume GUID that does not exist, remote host) were
    // already refused. Flipped by 2a-2: 0 1 2 3 8 (false -> true).
    const ORCH_REFUSED_BY_INDEX = [
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ];
    for (const host of [R4_HOST, ...REMOTE_UNC_HOSTS]) {
      for (const [index, [build]] of R4_NINE.entries()) {
        const filePath = build(host);
        for (const role of R3_ROLES) {
          assertNameOnly(role, filePath, dir, capPath);
          checked += 1;
        }
        // known roles never stat and are decided as before
        for (const role of ["CODER", "ORCH"]) {
          const calls = [];
          const result = withStatSeat(capPath, (seen) => {
            const r = checkRoleWrite({ role, filePath, repoRoot: dir });
            calls.push(...seen);
            return r;
          });
          assert.deepEqual(calls, [], `${role} | ${filePath}`);
          if (role === "CODER") {
            assert.equal(result.ok, true, `${role} | ${filePath}`);
          } else if (IS_WINDOWS_HOST) {
            assert.equal(
              result.ok,
              !ORCH_REFUSED_BY_INDEX[index],
              `${role} | #${index} | ${filePath}`,
            );
            if (ORCH_REFUSED_BY_INDEX[index]) {
              assert.ok(result.reason.includes("긴 정식 경로"), filePath);
            }
          }
        }
      }
    }
    assert.equal(R4_NINE.length, 9);
    assert.equal(checked, 3 * 9 * 3);
  });
});

// [received (`/` shape), the fold]: hand-written. Platform-neutral (a pure text
// function): the same cell runs everywhere.
const R4_FOLDS = [
  // the nine, folded
  ...R4_NINE.map(([build, folded]) => [
    build(R4_HOST).replace(/\\/g, "/"),
    folded(R4_HOST),
  ]),
  // device prefix x first segment x `..` (1, 2, 3, past the end), `.`, repeated
  // and mixed separators: the prefix is only a prefix, `..` eats the first segment
  ["//./C:/../C:/x/y.txt", "//./C:/x/y.txt"],
  ["//?/C:/../C:/x/y.txt", "//?/C:/x/y.txt"],
  ["//./C:/../../C:/x/y.txt", "//./C:/x/y.txt"],
  ["//./C:/../../../x/y.txt", "//./x/y.txt"],
  ["//./C:/./x/./y.txt", "//./C:/x/y.txt"],
  ["//./C:///x//y.txt", "//./C:/x/y.txt"],
  ["//./C:/x/../y.txt", "//./C:/y.txt"],
  [`//./Volume${R4_GUID}/../C:/x/y.txt`, "//./C:/x/y.txt"],
  [`//?/Volume${R4_GUID}/./x/y.txt`, `//?/Volume${R4_GUID}/x/y.txt`],
  ["//./UNC/localhost/../127.0.0.1/C$/x/y.txt", "//./UNC/127.0.0.1/C$/x/y.txt"],
  ["//?/UNC/localhost/C$/../../x/y.txt", "//?/UNC/x/y.txt"],
  ["//?/UNC//localhost//C$/x/y.txt", "//?/UNC/localhost/C$/x/y.txt"],
  // a plain UNC root and a drive root cannot be climbed above
  ["//localhost/C$/../../x/y.txt", "//localhost/C$/x/y.txt"],
  ["//localhost/C$/./a/../b/y.txt", "//localhost/C$/b/y.txt"],
  ["C:/../../x/y.txt", "C:/x/y.txt"],
  ["C:/a/../../x/y.txt", "C:/x/y.txt"],
  // `\??\` is no prefix to Node: the first segment of a rooted path
  ["/??/C:/x/y.txt", "/??/C:/x/y.txt"],
  ["/??/C:/../x/y.txt", "/??/x/y.txt"],
  ["/??/../../x/y.txt", "/x/y.txt"],
  ["/a/../../x/y.txt", "/x/y.txt"],
  // relative and drive-relative: a leading `..` cannot be resolved here
  ["a/../b/y.txt", "b/y.txt"],
  ["./a/y.txt", "a/y.txt"],
  ["../a/y.txt", "../a/y.txt"],
  ["a/b/../../../y.txt", "../y.txt"],
  ["C:x/../y.txt", "C:y.txt"],
  ["C:../x/y.txt", "C:../x/y.txt"],
  // already folded: unchanged
  ["C:/x/y.txt", "C:/x/y.txt"],
  ["//./C:/x/y.txt", "//./C:/x/y.txt"],
  ["//localhost/C$/x/y.txt", "//localhost/C$/x/y.txt"],
  // the fold cannot say where these lead -> null
  ["//host", null],
  ["//host/", null],
  ["///x/y.txt", null],
  ["//./C:/x/.../y.txt", null],
  ["//./C:/x/.. /y.txt", null],
  ["//?/C:/x/. /y.txt", null],
  ["C:/x/ /y.txt", null],
  ["a/.../b", null],
];

test("(81) HYK-512 slice 0 r4: the fold -- `.` / `..` resolved against the right root (a device prefix is only a prefix; a UNC root, a drive root and a lone `\\` stop `..`), separators cleaned, and null for a spelling it cannot place -- hand-written table, every platform", () => {
  let checked = 0;
  for (const [received, expected] of R4_FOLDS) {
    assert.equal(foldWindowsSpelling(received), expected, received);
    checked += 1;
  }
  assert.equal(checked, R4_FOLDS.length);
  assert.equal(R4_FOLDS.length, 9 + 37);
});

// Local spellings the fold changes (so a head-only list and a folded list could
// differ): drive / volume / this-PC UNC prefixes with `.`, `..` that stay local,
// repeated and mixed separators. Built from the synthetic repo folder.
function r4LocalFoldChangers(dir, leafBack) {
  const back = dir.replace(/\//g, "\\");
  const drive = back.slice(0, 2);
  const rest = back.slice(2);
  const share = `${drive[0]}$${rest}`;
  // all three act on the last folder + the leaf: `...\dir\leaf` ->
  // `...\dir\.\leaf` | `...\dir\\leaf` | `...\dir\..\dir\leaf`
  const withDot = (s) => s.replace(/\\([^\\]+)$/, "\\.\\$1");
  const withDoubled = (s) => s.replace(/\\([^\\]+)$/, "\\\\$1");
  const withUpDown = (s) =>
    s.replace(/\\([^\\]+)\\([^\\]+)$/, "\\$1\\..\\$1\\$2");
  const full = `${back}${leafBack}`;
  return [
    [
      "device . drive, .. erases the drive, a drive follows",
      `\\\\.\\${drive}\\..\\${full}`,
    ],
    [
      "device ? drive, .. erases the drive, a drive follows",
      `\\\\?\\${drive}\\..\\${full}`,
    ],
    ["device . drive, 2 x ..", `\\\\.\\${drive}\\..\\..\\${full}`],
    ["device . drive, . segment", `\\\\.\\${withDot(full)}`],
    ["device ? drive, . segment", `\\\\?\\${withDot(full)}`],
    ["device . drive, doubled separator", `\\\\.\\${withDoubled(full)}`],
    ["device ? drive, doubled separator", `\\\\?\\${withDoubled(full)}`],
    ["device . drive, slashes", `\\\\.\\${full.replace(/\\/g, "/")}`],
    ["device ? drive, slashes", `\\\\?\\${full.replace(/\\/g, "/")}`],
    ["device ? drive, inner .. that stays local", `\\\\?\\${withUpDown(full)}`],
    ["drive, inner .. that stays local", withUpDown(full)],
    ["drive, . segment", withDot(full)],
    ["drive, doubled separator", withDoubled(full)],
    [
      "this-PC UNC, inner .. that stays local",
      `\\\\localhost\\${withUpDown(`${share}${leafBack}`)}`,
    ],
    [
      "device ? UNC localhost, doubled separator",
      `\\\\?\\UNC\\localhost\\${withDoubled(`${share}${leafBack}`)}`,
    ],
    [
      "device . UNC loopback, . segment",
      `\\\\.\\UNC\\127.0.0.1\\${withDot(`${share}${leafBack}`)}`,
    ],
    [
      "device . UNC localhost .. loopback (review local escape)",
      `\\\\.\\UNC\\localhost\\..\\127.0.0.1\\${share}${leafBack}`,
    ],
    [
      "device ? UNC localhost .. loopback",
      `\\\\?\\UNC\\localhost\\..\\127.0.0.1\\${share}${leafBack}`,
    ],
    [
      "device . UNC loopback C$ .. UNC loopback",
      `\\\\.\\UNC\\127.0.0.1\\C$\\..\\127.0.0.1\\${share}${leafBack}`,
    ],
    ["device ? Volume GUID .. drive", `\\\\?\\Volume${R4_GUID}\\..\\${full}`],
    [
      "device . Volume GUID . segment",
      `\\\\.\\Volume${R4_GUID}\\.\\data\\notes.txt`,
    ],
  ];
}

test("(82) HYK-512 slice 0 r4: a spelling that the fold changes but that stays LOCAL keeps the real stat and the file-identity judgement -- the synthetic cap file spelled through `..` / `.` / doubled and mixed separators is still blocked with the cap reason, another file is still allowed (Windows; elsewhere these are ordinary names stat'ed once)", () => {
  withStatRoot((dir, capPath) => {
    const supervisor = `${dir}/scripts/supervisor`;
    writeFileSync(`${supervisor}/notes.txt`, "x");
    const capLeaf = "\\scripts\\supervisor\\concurrency-cap.json";
    const otherLeaf = "\\scripts\\supervisor\\notes.txt";
    // the real stat is only ever given drive spellings of the synthetic repo
    // (the UNC and volume rows are checked with the recording fake in (83))
    const driveRows = r4LocalFoldChangers(dir, capLeaf).filter(([name]) =>
      /^(device [.?] drive|drive,)/.test(name),
    );
    const otherRows = r4LocalFoldChangers(dir, otherLeaf).filter(([name]) =>
      /^(device [.?] drive|drive,)/.test(name),
    );
    assert.equal(driveRows.length, 13);
    assert.equal(otherRows.length, 13);
    let checked = 0;
    for (const role of R3_ROLES) {
      for (const [name, filePath] of driveRows) {
        const label = `${name} | ${filePath} | role=${JSON.stringify(role)}`;
        if (!IS_WINDOWS_HOST) {
          assertStatedOnce(role, filePath, dir, capPath, label);
          checked += 1;
          continue;
        }
        const calls = [];
        const result = withRealStatRecording((seen) => {
          const r = checkRoleWrite({ role, filePath, repoRoot: dir });
          calls.push(...seen);
          return r;
        });
        assert.deepEqual(calls, [capPath, filePath], label);
        assert.equal(result.ok, false, label);
        assert.ok(result.reason.includes("is the concurrency cap file"), label);
        assert.ok(!result.reason.includes(NOT_LOCAL_TEXT), label);
        checked += 1;
      }
      for (const [name, filePath] of otherRows) {
        const label = `${name} | ${filePath} | role=${JSON.stringify(role)}`;
        if (!IS_WINDOWS_HOST) {
          assertStatedOnce(role, filePath, dir, capPath, label);
          checked += 1;
          continue;
        }
        const calls = [];
        const result = withRealStatRecording((seen) => {
          const r = checkRoleWrite({ role, filePath, repoRoot: dir });
          calls.push(...seen);
          return r;
        });
        assert.deepEqual(calls, [capPath, filePath], label);
        // allowed (a device-prefixed spelling reads as outside the repo to the
        // shared normalizer, so only the plain drive rows carry the warning)
        assert.equal(result.ok, true, label);
        assert.ok(!result.reason.includes(NOT_LOCAL_TEXT), label);
        assert.ok(!result.reason.includes(UNRESOLVED_TEXT), label);
        checked += 1;
      }
    }
    assert.equal(checked, 3 * (13 + 13));
  });
});

test("(83) HYK-512 slice 0 r4: every local spelling the fold changes -- drive, volume GUID, this-PC UNC, device-prefixed, with `.` / `..` / repeated and mixed separators -- is still surely local: stat'ed once right after the cap file, never refused as 'not local' (recording fake)", () => {
  withStatRoot((dir, capPath) => {
    const rows = r4LocalFoldChangers(dir, "\\scripts\\check\\brand-new.mjs");
    assert.equal(rows.length, 21);
    for (const [name, filePath] of rows) {
      for (const role of R3_ROLES) {
        assertStatedOnce(
          role,
          filePath,
          dir,
          capPath,
          `${name} | ${filePath} | role=${JSON.stringify(role)}`,
        );
      }
    }
  });
});

test("(84) HYK-512 slice 0 r4: a spelling whose fold is null (host without a share, three leading separators, a segment of only dots and spaces that the operating system may trim into `.` or `..`) and the `\\??\\` spelling whose `..` runs into a UNC name are denied outright -- nothing stat'ed (Windows; elsewhere ordinary names stat'ed once)", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const rows = [
      `${back}\\scripts\\.. \\check\\brand-new.mjs`,
      `${back}\\scripts\\...\\check\\brand-new.mjs`,
      `${back}\\scripts\\. \\check\\brand-new.mjs`,
      `\\\\?\\${back}\\scripts\\.. \\check\\brand-new.mjs`,
      `\\\\.\\${back}\\scripts\\...\\check\\brand-new.mjs`,
      `\\\\.\\${back}\\scripts\\ \\check\\brand-new.mjs`,
      "\\\\localhost",
      "\\\\.\\",
      "\\\\\\localhost\\C$\\x.txt",
      // `\??\` is only a first segment to Node (it opens `C:\??\UNC\...` under
      // the current drive, a local name), but a fold that reads its `..` as an
      // erasure lands on a UNC-looking name that is not on the list: denied
      `\\??\\C:\\..\\UNC\\${R4_HOST}\\share\\notes.txt`,
    ];
    for (const filePath of rows) {
      for (const role of R3_ROLES) {
        assertNameOnly(role, filePath, dir, capPath);
      }
    }
    // the plain `\??\` drive spelling keeps the stat (Node opens it under the
    // current drive, which is local); so does a `\??\` spelling whose two `..`
    // erase `??` and `C:` -- Node opens `<drive>:\UNC\<host>\...`, a local name
    for (const filePath of [
      `\\??\\${back}\\scripts\\check\\brand-new.mjs`,
      `\\??\\C:\\..\\..\\UNC\\${R4_HOST}\\share\\notes.txt`,
    ]) {
      for (const role of R3_ROLES) {
        assertStatedOnce(
          role,
          filePath,
          dir,
          capPath,
          `${filePath} | role=${JSON.stringify(role)}`,
        );
      }
    }
  });
});

test("(85) HYK-512 slice 0 r4: when Node would open a spelling differently from what the fold says, the spelling is not surely local -- a stand-in Node that leaves a device-prefixed spelling as received (the round 3 review's reading of Node 20, an inference) makes every fold-changed device spelling denied outright, while a spelling the fold leaves alone is still stat'ed once; with the real function back in place nothing leaks", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const drive = back.slice(0, 2);
    const leaf = "\\scripts\\check\\brand-new.mjs";
    const foldChanged = [
      `\\\\.\\${drive}\\..\\${back}${leaf}`,
      `\\\\?\\${drive}\\..\\${back}${leaf}`,
      `\\\\?\\${back}\\scripts\\.\\check\\brand-new.mjs`,
      `\\\\.\\${back}\\scripts\\\\check\\brand-new.mjs`,
      `\\\\.\\UNC\\localhost\\..\\127.0.0.1\\${back[0]}$${back.slice(2)}${leaf}`,
    ];
    const foldLeavesAlone = [
      `\\\\.\\${back}${leaf}`,
      `\\\\?\\${back}${leaf}`,
      `\\\\?\\Volume${R4_GUID}\\data\\notes.txt`,
      `\\\\?\\UNC\\localhost\\${back[0]}$${back.slice(2)}${leaf}`,
      `${back}${leaf}`,
      `\\\\localhost\\${back[0]}$${back.slice(2)}${leaf}`,
    ];
    const real = swapNamespacedPathForTest((p) => p);
    const keepsDeviceSpellings = (p) =>
      /^[\\/]{2}[?.][\\/]/.test(p) ? p : real(p);
    swapNamespacedPathForTest(keepsDeviceSpellings);
    try {
      for (const filePath of foldChanged) {
        for (const role of R3_ROLES) {
          assertNameOnly(role, filePath, dir, capPath);
        }
      }
      for (const filePath of foldLeavesAlone) {
        for (const role of R3_ROLES) {
          assertStatedOnce(
            role,
            filePath,
            dir,
            capPath,
            `${filePath} | role=${JSON.stringify(role)}`,
          );
        }
      }
    } finally {
      assert.equal(swapNamespacedPathForTest(real), keepsDeviceSpellings);
    }
    // the real function back in place: the fold-changed spellings are local again
    for (const filePath of foldChanged) {
      for (const role of R3_ROLES) {
        assertStatedOnce(
          role,
          filePath,
          dir,
          capPath,
          `${filePath} | real function | role=${JSON.stringify(role)}`,
        );
      }
    }
    assert.equal(swapNamespacedPathForTest(real), real);
  });
});

test("(86) HYK-512 slice 0 r4: the form Node opens must itself be on this PC -- a spelling with no fixed shape (relative, `C:x`, a lone `\\`, `\\??\\`) is opened under the working directory, so a stand-in Node that opens it on another host (a hook whose working directory is a network share) makes it denied outright; with the real function back in place it is stat'ed once", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const rows = [
      "scripts\\check\\brand-new.mjs",
      "\\scripts\\check\\brand-new.mjs",
      "./scripts/check/brand-new.mjs",
      "C:scripts\\check\\brand-new.mjs",
      `\\??\\${back}\\scripts\\check\\brand-new.mjs`,
    ];
    const real = swapNamespacedPathForTest((p) => p);
    const opensOnAnotherHost = (p) =>
      `\\\\?\\UNC\\${R4_HOST}\\share\\${p.replace(/^[\\/]+/, "")}`;
    swapNamespacedPathForTest(opensOnAnotherHost);
    try {
      for (const filePath of rows) {
        for (const role of R3_ROLES) {
          assertNameOnly(role, filePath, dir, capPath);
        }
      }
    } finally {
      assert.equal(swapNamespacedPathForTest(real), opensOnAnotherHost);
    }
    for (const filePath of rows) {
      for (const role of R3_ROLES) {
        assertStatedOnce(
          role,
          filePath,
          dir,
          capPath,
          `${filePath} | real function | role=${JSON.stringify(role)}`,
        );
      }
    }
    assert.equal(swapNamespacedPathForTest(real), real);
  });
});

test("(87) HYK-512 slice 0 r4: the fold only ever CLOSES -- a spelling whose received text is not on the list stays denied even when its fold lands on a local name (a remote host that `..` erases again), with nothing stat'ed; round 3 denied all of them", () => {
  withStatRoot((dir, capPath) => {
    const back = dir.replace(/\//g, "\\");
    const rows = [
      // `..` x2 erases `UNC` and the host: Node opens the drive path below
      `\\\\.\\UNC\\${R4_HOST}\\..\\..\\${back}\\scripts\\check\\brand-new.mjs`,
      `\\\\?\\UNC\\${R4_HOST}\\..\\..\\${back}\\scripts\\check\\brand-new.mjs`,
      // `..` erases the remote host and the next name is this PC
      `\\\\.\\UNC\\${R4_HOST}\\..\\localhost\\${back[0]}$${back.slice(2)}\\scripts\\check\\brand-new.mjs`,
      `\\\\?\\UNC\\${R4_HOST}\\..\\127.0.0.1\\${back[0]}$${back.slice(2)}\\scripts\\check\\brand-new.mjs`,
    ];
    for (const filePath of rows) {
      for (const role of R3_ROLES) {
        assertNameOnly(role, filePath, dir, capPath);
      }
    }
  });
});

// ===========================================================================
// HYK-512 slice 2a (ENFORCE) -- owner ruling 0620 section 1.
//
// Where the letters say "outside the repo, not regulated" (the only verdict 2a
// touches), the REAL location is resolved once (path-identity.resolveForEnforce)
// and: rule A = really inside the repo / a protected file -> the ordinary role
// rule on the real relative path; rule B = a candidate without a local identity
// (remote, unresolvable, non-canonical), the time budget, or an unavailable
// module -> ORCH / REVIEW / VERIFY / PM refused, CODER and an unset role keep the
// old verdict. Nothing here turns an old refusal into an allow.
//
// Most cells run over an in-memory fake Windows volume injected through
// `identityOptions` (platform 'win32', statFn, realpathFn, hostNames), so the
// Windows spellings are exercised on every OS (no skipped cell on Linux/Node 20);
// a few cells use a real synthetic temp repo (symlink / junction, hard link) and
// the real hook CLI. Every expected value is written by hand; the "old" column is
// what d19737d said (the letters), checked here only through the unchanged
// path-normalize.mjs.
// ===========================================================================
import {
  ENFORCE_HINT,
  ENFORCE_TIMEOUT_REASON,
  recordEnforceTimeout,
} from "./role-guard.mjs";
import { normalizeToRepoRelative } from "./path-normalize.mjs";

const err2a = (code) => Object.assign(new Error(code), { code });

// A tiny fake Windows volume. files = [{ p, ino? }] (directories are implied),
// shorts = 8.3 name -> long name (segment level), links = junction / symlink
// ("from" path -> "to" path), volumes = Volume{GUID} -> drive.
function makeVolume2a({ files, shorts = {}, links = {}, volumes = {} }) {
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
    let p = raw;
    const v = /^\\\\\?\\Volume\{([^}]+)\}(.*)$/.exec(p);
    if (v) {
      const rest = v[2].replace(/^\\+/, "");
      if (!volumes[v[1]]) throw err2a("ENOENT");
      if (rest === "") throw err2a("EISDIR");
      p = `${volumes[v[1]]}\\${rest}`;
    } else if (p.startsWith("\\")) {
      throw err2a("ENOENT");
    }
    let segs = p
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
    if (!node) throw err2a("ENOENT");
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

const E_GUID = "54087622-a682-42f8-ac3d-23b2ec604c7a";
const E_REPO = String.raw`C:\Users\Administrator\Documents\HARNESSENGINEERING`;
const E_ROOT = E_REPO.replace(/\\/g, "/");
const E_SCRATCH = String.raw`C:\Users\Administrator\AppData\Local\Temp\claude\sp2a`;
const E_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "myhost"]);

function volume2a() {
  return makeVolume2a({
    files: [
      { p: `${E_REPO}\\.harness\\coder-task.md`, ino: 201n },
      { p: `${E_REPO}\\.harness\\review-task.md`, ino: 202n },
      { p: `${E_REPO}\\.harness\\verify-task.md`, ino: 203n },
      { p: `${E_REPO}\\.harness\\review.md`, ino: 204n },
      { p: `${E_REPO}\\.harness\\verify.md`, ino: 205n },
      { p: `${E_REPO}\\.harness\\coder.md`, ino: 206n },
      { p: `${E_REPO}\\scripts\\supervisor\\concurrency-cap.json`, ino: 207n },
      { p: `${E_REPO}\\scripts\\check\\role-guard.mjs`, ino: 208n },
      { p: `${E_REPO}\\hard-review.md`, ino: 204n },
      { p: `${E_SCRATCH}\\note.md`, ino: 301n },
      { p: `${E_SCRATCH}\\linked-review.md`, ino: 204n },
      { p: String.raw`C:\Users\Administrator\Documents\X\.keep`, ino: 302n },
      { p: String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`, ino: 303n },
      { p: String.raw`D:\문서관리\통역\받는함\probe.md`, ino: 304n },
    ],
    shorts: { "admini~1": "Administrator", "harnes~1": "HARNESSENGINEERING" },
    links: { [`${E_SCRATCH}\\jx`]: E_REPO, [`${E_SCRATCH}\\sx`]: E_REPO },
    volumes: { [E_GUID]: "C:" },
  });
}

function opts2a(vol) {
  return {
    platform: "win32",
    statFn: vol.statFn,
    realpathFn: vol.realpathFn,
    hostNames: E_HOSTS,
    home: String.raw`C:\Users\Administrator`,
  };
}

const verdict2a = (r) => (!r.ok ? "d" : r.warn ? "w" : "a");
const ROLES_2A = ["ORCH", "REVIEW", "VERIFY", "PM", "CODER"];
const longRepoFile = (rest) => `${E_REPO}\\${rest}`;
const CHECK_X = "scripts\\check\\x.mjs";

// [name, text, what the LETTERS say ("in" / "out", checked through the unchanged
// normalizer), old verdicts d19737d (ORCH REVIEW VERIFY PM CODER), new verdicts]
const TABLE_2A = [
  ["absolute (long)", longRepoFile(CHECK_X), "in", "dddda", "dddda"],
  ["relative", CHECK_X, "in", "dddda", "dddda"],
  ["drive-relative C:x", `C:${CHECK_X}`, "in", "dddda", "dddda"],
  [
    "tilde ~",
    String.raw`~\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "in",
    "dddda",
    "dddda",
  ],
  [
    "case twin (upper)",
    longRepoFile(CHECK_X).toUpperCase(),
    "in",
    "dddda",
    "dddda",
  ],
  [
    "nonexistent folders",
    longRepoFile("nope\\deeper\\x.mjs"),
    "in",
    "dddda",
    "dddda",
  ],
  ["folder (repo root)", E_REPO, "in", "dddda", "dddda"],
  [
    "dotdot inside",
    String.raw`C:\Users\Administrator\Documents\X\..\HARNESSENGINEERING\scripts\check\x.mjs`,
    "in",
    "dddda",
    "dddda",
  ],
  ["trailing dot leaf", `${longRepoFile(CHECK_X)}.`, "in", "dddda", "dddda"],
  ["stream ::$DATA", `${longRepoFile(CHECK_X)}::$DATA`, "in", "dddda", "dddda"],
  [
    "hard link inside the repo",
    longRepoFile("hard-review.md"),
    "in",
    "dddda",
    "dddda",
  ],
  [
    "trailing dot in a folder cell",
    `${E_REPO}.\\${CHECK_X}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "trailing space in a folder cell",
    `${E_REPO} \\${CHECK_X}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "8.3 user folder",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "8.3 repo folder",
    String.raw`C:\Users\Administrator\Documents\HARNES~1\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\\\?\\ prefix",
    `\\\\?\\${longRepoFile(CHECK_X)}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\\\.\\ prefix",
    `\\\\.\\${longRepoFile(CHECK_X)}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  ["\\??\\ prefix", `\\??\\${longRepoFile(CHECK_X)}`, "out", "aaaaa", "dddda"],
  [
    "UNC localhost C$",
    String.raw`\\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "UNC 127.0.0.1 C$",
    String.raw`\\127.0.0.1\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "UNC other PC",
    String.raw`\\fileserver\share\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  ["junction -> repo", `${E_SCRATCH}\\jx\\${CHECK_X}`, "out", "aaaaa", "dddda"],
  ["symlink -> repo", `${E_SCRATCH}\\sx\\${CHECK_X}`, "out", "aaaaa", "dddda"],
  [
    "driveless /Users/...",
    "/Users/Administrator/Documents/HARNESSENGINEERING/scripts/check/x.mjs",
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "driveless \\Users\\...",
    String.raw`\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\\\?\\Volume{GUID}\\ (volume exists)",
    `\\\\?\\Volume{${E_GUID}}\\Users\\Administrator\\Documents\\HARNESSENGINEERING\\${CHECK_X}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\?\\Volume{GUID}\\ (one backslash)",
    `\\?\\Volume{${E_GUID}}\\Users\\Administrator\\Documents\\HARNESSENGINEERING\\${CHECK_X}`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\\\.\\UNC\\localhost\\C$\\",
    String.raw`\\.\UNC\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "\\.\\UNC\\localhost\\C$\\ (one backslash)",
    String.raw`\.\UNC\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "other volume D: (control room)",
    String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`,
    "out",
    "aaaaa",
    "aaaaa",
  ],
  [
    "interpreter inbox D:",
    String.raw`D:\문서관리\통역\받는함\probe.md`,
    "out",
    "aaaaa",
    "aaaaa",
  ],
  ["scratch (long name)", `${E_SCRATCH}\\note.md`, "out", "aaaaa", "aaaaa"],
  [
    "scratch (8.3 name)",
    String.raw`C:\Users\ADMINI~1\AppData\Local\Temp\claude\sp2a\note.md`,
    "out",
    "aaaaa",
    "aaaaa",
  ],
  [
    "scratch, leaf with a trailing space",
    `${E_SCRATCH}\\w4.txt `,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "a colon in a control-room file name",
    String.raw`D:\문서관리\통역\받는함\a 23:20 b.md`,
    "out",
    "aaaaa",
    "dddda",
  ],
  [
    "ORCH task file, 8.3 user folder",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\.harness\coder-task.md`,
    "out",
    "aaaaa",
    "addda",
  ],
  [
    "ORCH task file, 8.3 user + repo folder",
    String.raw`C:\Users\ADMINI~1\Documents\HARNES~1\.harness\review-task.md`,
    "out",
    "aaaaa",
    "addda",
  ],
  [
    "ORCH task file, \\\\?\\ prefix",
    `\\\\?\\${longRepoFile(".harness\\verify-task.md")}`,
    "out",
    "aaaaa",
    "addda",
  ],
  [
    "REVIEW file, \\\\?\\ prefix",
    `\\\\?\\${longRepoFile(".harness\\review.md")}`,
    "out",
    "aaaaa",
    "dadda",
  ],
  [
    "VERIFY file, 8.3 user folder",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\.harness\verify.md`,
    "out",
    "aaaaa",
    "ddada",
  ],
  [
    "hard link of review.md OUTSIDE the repo",
    `${E_SCRATCH}\\linked-review.md`,
    "out",
    "aaaaa",
    "dadda",
  ],
];

function run2a(role, raw, vol = volume2a(), extra = {}) {
  return checkRoleWrite({
    role,
    filePath: raw,
    repoRoot: E_ROOT,
    toolInput: { content: "x" },
    identityOptions: { ...opts2a(vol), ...extra },
  });
}

for (const [name, raw, letters, oldWant, newWant] of TABLE_2A) {
  test(`(2a-1) input table: ${name} -> old ${oldWant} / new ${newWant} (ORCH REVIEW VERIFY PM CODER; a = allow, d = deny)`, () => {
    // the letters (unchanged path-normalize.mjs) decide which verdict was OLD:
    // "outside" -> allowed, "inside" -> the ordinary role rule (= the new one).
    assert.equal(
      normalizeToRepoRelative(raw, E_ROOT).insideRepo,
      letters === "in",
      `${name}: letters`,
    );
    if (letters === "out") assert.equal(oldWant, "aaaaa", name);
    const got = ROLES_2A.map((role) => verdict2a(run2a(role, raw))).join("");
    assert.equal(got, newWant, `${name} -> ${raw}`);
    // old refusal -> new allow = 0, cell by cell
    for (let i = 0; i < ROLES_2A.length; i += 1) {
      if (oldWant[i] === "d")
        assert.equal(got[i], "d", `${ROLES_2A[i]} ${name}`);
    }
  });
}

test("(2a-2) the table is big enough and its forms x roles count is stated (>= 144 cells, 41 forms x 5 roles)", () => {
  assert.equal(TABLE_2A.length, 41);
  assert.ok(TABLE_2A.length * ROLES_2A.length >= 144);
});

test("(2a-3) CODER and an unset role: rule B never refuses them (old verdict), rule A only touches the unset role (warn on the real path) -- CODER is not even resolved", () => {
  const nonLocal = [
    String.raw`\\fileserver\share\x.mjs`,
    "/Users/Administrator/Documents/HARNESSENGINEERING/scripts/check/x.mjs",
    `${E_REPO}.\\${CHECK_X}`,
    String.raw`D:\문서관리\통역\받는함\a 23:20 b.md`,
  ];
  for (const raw of nonLocal) {
    const coder = run2a("CODER", raw);
    assert.deepEqual(
      coder,
      {
        ok: true,
        reason: `role-guard: '${raw}' is outside the repo root; not regulated`,
      },
      raw,
    );
  }
  // an unset role, a root that does not exist on any machine (so the old cap-file
  // gate asks the real file system about nothing), an alias of an ordinary file:
  const vol = makeVolume2a({
    files: [{ p: String.raw`C:\hyk512-2a-root\src\a.js`, ino: 1n }],
  });
  const o = opts2a(vol);
  const aliased = checkRoleWrite({
    role: undefined,
    filePath: String.raw`\\?\C:\hyk512-2a-root\src\a.js`,
    repoRoot: "C:/hyk512-2a-root",
    toolInput: {},
    identityOptions: o,
  });
  assert.equal(aliased.ok, true);
  assert.equal(aliased.warn, true);
  assert.match(aliased.reason, /no role restriction applied for 'src\/a\.js'/);
  const remote = checkRoleWrite({
    role: undefined,
    filePath: "//hyk512-2a-nowhere/share/a.js",
    repoRoot: "C:/hyk512-2a-root",
    toolInput: {},
    identityOptions: o,
  });
  assert.equal(remote.ok, process.platform !== "win32", "old verdict stands");
});

test("(2a-4) every refusal carries BOTH parts: how to get through (the long canonical path / drive letter) and a cause word -- inside, member:<file>, remote, unresolvable:<r>, noncanonical:<r>", () => {
  const rows = [
    [
      "REVIEW",
      String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
      "A",
      "(inside)",
    ],
    [
      "ORCH",
      `${E_SCRATCH}\\linked-review.md`,
      "A",
      "(member:.harness/review.md)",
    ],
    ["ORCH", String.raw`\\fileserver\share\x.mjs`, "B", "(remote:unc-remote)"],
    [
      "VERIFY",
      "/Users/Administrator/Documents/HARNESSENGINEERING/scripts/check/x.mjs",
      "B",
      "(unresolvable:driveless)",
    ],
    ["PM", `${E_REPO}.\\${CHECK_X}`, "B", "(noncanonical:trailing-dot-space)"],
    [
      "ORCH",
      String.raw`D:\문서관리\통역\받는함\a 23:20 b.md`,
      "B",
      "(noncanonical:colon)",
    ],
    [
      "PM",
      String.raw`\\?\Volume{00000000-0000-0000-0000-000000000000}\data\x.txt`,
      "B",
      "(unresolvable:ENOENT)",
    ],
  ];
  for (const [role, raw, rule, cause] of rows) {
    const r = run2a(role, raw);
    assert.equal(r.ok, false, `${role} ${raw}`);
    assert.ok(
      r.reason.includes("긴 정식 경로"),
      `${role} ${raw} hint: ${r.reason}`,
    );
    assert.ok(
      r.reason.includes("드라이브 문자"),
      `${role} ${raw} hint: ${r.reason}`,
    );
    assert.ok(r.reason.includes(ENFORCE_HINT), `${role} ${raw}`);
    assert.ok(r.reason.includes(cause), `${role} ${raw} cause: ${r.reason}`);
    assert.ok(r.reason.includes(`'${raw}'`), `${role} ${raw} names the path`);
    assert.equal(r.enforce.rule, rule, `${role} ${raw}`);
  }
  // rule A keeps the ordinary refusal sentence in front of the hint
  const a = run2a(
    "REVIEW",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
  );
  assert.ok(
    a.reason.startsWith(
      "role-guard: REVIEW may only write .harness/review.md, not 'scripts/check/x.mjs'",
    ),
    a.reason,
  );
});

test("(2a-5) the time budget: a stat that eats the budget -> the four roles are refused with the cause 'timeout' (and the refusal carries rule B + the elapsed ms); CODER / unset keep the old verdict and ask nothing", () => {
  const raw = String.raw`D:\문서관리\통역\받는함\probe.md`;
  for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
    const vol = volume2a();
    const clock = { t: 0 };
    const r = run2a(role, raw, vol, {
      clock: () => clock.t,
      statFn: (p) => {
        clock.t += 300;
        return vol.statFn(p);
      },
    });
    assert.equal(r.ok, false, role);
    assert.ok(r.reason.includes("(timeout)"), r.reason);
    assert.ok(r.reason.includes("긴 정식 경로"), r.reason);
    assert.equal(r.enforce.rule, "B");
    assert.equal(r.enforce.cause, "timeout");
    assert.ok(r.enforce.ms > 200, `ms=${r.enforce.ms}`);
  }
  for (const role of ["CODER", undefined]) {
    const vol = volume2a();
    const clock = { t: 0 };
    const r = run2a(role, raw, vol, {
      clock: () => clock.t,
      statFn: (p) => {
        clock.t += 300;
        return vol.statFn(p);
      },
    });
    assert.equal(r.ok, true, String(role));
    assert.equal(r.enforce, undefined);
    if (role === "CODER")
      assert.deepEqual(vol.calls, [], "CODER is not resolved");
  }
  // under the budget: no refusal
  const vol = volume2a();
  const clock = { t: 0 };
  const ok = run2a("ORCH", raw, vol, {
    clock: () => clock.t,
    statFn: (p) => {
      clock.t += 1;
      return vol.statFn(p);
    },
  });
  assert.equal(ok.ok, true);
});

test("(2a-6) a resolver that cannot be used = no identity: missing, no function, throwing, returning nothing -> the four roles are refused with 'module-unavailable' (no fail-open); CODER and an unset role keep the old verdict", () => {
  const stands = [
    ["null (module could not be loaded)", null],
    ["empty module", {}],
    ["not a function", { resolveForEnforce: 1 }],
    [
      "throws",
      {
        resolveForEnforce() {
          throw new Error("boom");
        },
      },
    ],
    ["returns undefined", { resolveForEnforce: () => undefined }],
    ["returns a string", { resolveForEnforce: () => "inside" }],
  ];
  const raw = String.raw`D:\문서관리\통역\받는함\probe.md`;
  for (const [label, identity] of stands) {
    for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
      const r = checkRoleWrite({
        role,
        filePath: raw,
        repoRoot: E_ROOT,
        toolInput: {},
        identity,
      });
      assert.equal(r.ok, false, `${label} ${role}`);
      assert.ok(
        r.reason.includes("(module-unavailable)"),
        `${label} ${r.reason}`,
      );
      assert.ok(r.reason.includes("긴 정식 경로"), label);
      assert.equal(r.enforce.cause, "module-unavailable");
    }
    for (const role of ["CODER", undefined, "ADMIN"]) {
      const r = checkRoleWrite({
        role,
        filePath: raw,
        repoRoot: E_ROOT,
        toolInput: {},
        identity,
      });
      assert.equal(r.ok, true, `${label} ${role}`);
      assert.equal(r.enforce, undefined);
    }
  }
});

test("(2a-7) an inside write asks nothing new: the resolver is called 0 times for every role (letters say inside), 0 times for CODER outside, and exactly once -- with the repo root -- for another role outside", () => {
  const seen = [];
  const identity = {
    resolveForEnforce(raw, o) {
      seen.push([raw, o.root]);
      return {
        inside: [],
        anyLocal: true,
        unlocal: null,
        timedOut: false,
        ms: 0,
      };
    },
  };
  for (const role of [...ROLES_2A, undefined, "ADMIN"]) {
    for (const rel of [
      ".harness/coder-task.md",
      "scripts/check/x.mjs",
      "README.md",
    ]) {
      checkRoleWrite({
        role,
        filePath: rel,
        repoRoot: E_ROOT,
        toolInput: {},
        identity,
      });
      checkRoleWrite({
        role,
        filePath: `${E_ROOT}/${rel}`,
        repoRoot: E_ROOT,
        toolInput: {},
        identity,
      });
    }
  }
  assert.deepEqual(seen, [], "inside writes never resolve");
  const outside = String.raw`D:\문서관리\통역\받는함\probe.md`;
  checkRoleWrite({
    role: "CODER",
    filePath: outside,
    repoRoot: E_ROOT,
    toolInput: {},
    identity,
  });
  assert.deepEqual(seen, [], "CODER is not resolved");
  for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
    seen.length = 0;
    checkRoleWrite({
      role,
      filePath: outside,
      repoRoot: E_ROOT,
      toolInput: {},
      identity,
    });
    assert.deepEqual(seen, [[outside, E_ROOT]], role);
  }
});

test("(2a-8) no network: a remote UNC (and every spelling that names another host) is never stat'ed -- the injected stat / realpath would fail the cell if the resolver called them for a remote candidate (6 forms x 2 hosts x 4 roles)", () => {
  let checked = 0;
  for (const host of REMOTE_UNC_HOSTS) {
    for (const [formName, build] of REMOTE_UNC_FORMS) {
      const raw = build(host, "share/sub/notes.txt");
      for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
        const calls = [];
        const r = checkRoleWrite({
          role,
          filePath: raw,
          repoRoot: E_ROOT,
          toolInput: {},
          identityOptions: {
            platform: "win32",
            hostNames: E_HOSTS,
            home: "C:\\x",
            statFn: (p) => {
              calls.push(`stat:${p}`);
              throw err2a("EIO");
            },
            realpathFn: (p) => {
              calls.push(`real:${p}`);
              throw err2a("EIO");
            },
          },
        });
        assert.deepEqual(calls, [], `${formName} ${host} ${role}`);
        assert.equal(r.ok, false, `${formName} ${host} ${role}`);
        assert.ok(
          r.reason.includes("(remote:unc-remote)"),
          `${formName} ${role}`,
        );
        checked += 1;
      }
    }
  }
  assert.equal(checked, 2 * 6 * 4);
});

const REC_TIMEOUT = {
  ok: false,
  reason: "x",
  enforce: { rule: "B", cause: "timeout", ms: 201.5 },
};

// One recordEnforceTimeout call against an in-memory log: [returned line, lines
// appended]. `over` replaces any argument (env, result, role, appendFn, statFn).
function rec2a(over) {
  const lines = [];
  const line = recordEnforceTimeout({
    result: REC_TIMEOUT,
    role: "ORCH",
    tool: "Write",
    rawPath: "p",
    env: { HARNESS_PATH_SHADOW_LOG: "s.jsonl" },
    now: () => new Date(Date.UTC(2026, 11, 14, 0, 0, 0)),
    appendFn: (f, text, enc) => lines.push([f, text, enc]),
    statFn: () => {
      throw err2a("ENOENT");
    },
    ...over,
  });
  return { line, lines };
}

test("(2a-9) recordEnforceTimeout: one line (reason 'enforce-timeout-deny', role, tool, path, ms) ONLY for a timeout refusal and ONLY when the log env names a file; a failed record never throws", () => {
  assert.equal(ENFORCE_TIMEOUT_REASON, "enforce-timeout-deny");
  const { line, lines } = rec2a({ rawPath: String.raw`C:\a b\c.txt` });
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], "s.jsonl");
  assert.equal(lines[0][2], "utf8");
  assert.ok(lines[0][1].endsWith("\n"));
  assert.deepEqual(JSON.parse(lines[0][1]), {
    ts: "2026-12-14 09:00:00 KST",
    guard: "role",
    role: "ORCH",
    tool: "Write",
    reason: "enforce-timeout-deny",
    ms: 201.5,
    path: String.raw`C:\a b\c.txt`,
  });
  assert.deepEqual(line, JSON.parse(lines[0][1]));
  // an unset role / tool is written as "" (same as the shadow line)
  const unset = rec2a({ role: undefined, tool: undefined });
  assert.equal(JSON.parse(unset.lines[0][1]).role, "");
  assert.equal(JSON.parse(unset.lines[0][1]).tool, "");
});

test("(2a-9b) recordEnforceTimeout: NO line without an env value, with an empty one, for a refusal that is not a time-out, for an allow, and for no result", () => {
  for (const env of [{}, { HARNESS_PATH_SHADOW_LOG: "" }]) {
    const r = rec2a({ env });
    assert.equal(r.line, null);
    assert.equal(r.lines.length, 0);
  }
  for (const result of [
    { ok: false, reason: "x", enforce: { rule: "A", cause: "inside", ms: 1 } },
    {
      ok: false,
      reason: "x",
      enforce: { rule: "B", cause: "remote:unc-remote", ms: 1 },
    },
    { ok: false, reason: "x" },
    { ok: true, reason: "x" },
    undefined,
  ]) {
    const r = rec2a({ result });
    assert.equal(r.line, null);
    assert.equal(r.lines.length, 0);
  }
});

test("(2a-9c) recordEnforceTimeout: a failing append, and a log file past the 5 MB cap, never throw and never write", () => {
  const failing = rec2a({
    appendFn: () => {
      throw err2a("EACCES");
    },
  });
  assert.equal(failing.line, null);
  const full = rec2a({ statFn: () => ({ size: 5 * 1024 * 1024 }) });
  assert.equal(full.line, null);
  assert.equal(full.lines.length, 0, "the shared 5 MB cap holds");
});

// -- the hook CLI, end to end ------------------------------------------------
function withSandbox2a(identityBody, fn) {
  return withSyntheticRepo((dir) => {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "role-guard-2a-")));
    const logDir = realpathSync(
      mkdtempSync(join(tmpdir(), "role-guard-2alog-")),
    );
    try {
      const sc = join(sandbox, "scripts", "check");
      mkdirSync(sc, { recursive: true });
      const here = dirname(ROLE_GUARD_CLI);
      for (const f of [
        "role-guard.mjs",
        "path-normalize.mjs",
        "packet-gate.mjs",
      ]) {
        copyFileSync(join(here, f), join(sc, f));
      }
      if (identityBody !== null) {
        writeFileSync(join(sc, "path-identity.mjs"), identityBody);
      }
      return fn({
        dir,
        cli: join(sc, "role-guard.mjs"),
        log: join(logDir, "s.jsonl"),
      });
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
      rmSync(logDir, { recursive: true, force: true });
    }
  });
}

function cli2a({ dir, cli, role, filePath, log, tool = "Write" }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env.HARNESS_ROLE;
  delete env.HARNESS_PATH_SHADOW_LOG;
  if (role !== undefined) env.HARNESS_ROLE = role;
  if (log !== undefined) env.HARNESS_PATH_SHADOW_LOG = log;
  const r = spawnSync(process.execPath, [cli], {
    cwd: dir,
    input: JSON.stringify({
      tool_name: tool,
      tool_input: { file_path: filePath, content: "x" },
    }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const STUB_TIMEOUT = `export function resolveForEnforce() {
  return { inside: [], anyLocal: false, unlocal: null, timedOut: true, ms: 250 };
}
`;

test("(2a-10) CLI: a time-out refusal leaves ONE line in the log file (reason, role, tool, path, ms) when the env names it, none when it does not; CODER is not refused and writes nothing; a refusal for another cause writes nothing", () => {
  withSandbox2a(STUB_TIMEOUT, ({ dir, cli, log }) => {
    const outside = join(dir, "..", "role-guard-2a-elsewhere", "x.txt");
    const on = cli2a({ dir, cli, role: "ORCH", filePath: outside, log });
    assert.equal(on.status, 2, on.stderr);
    assert.ok(on.stderr.includes("(timeout)"), on.stderr);
    assert.ok(on.stderr.includes("긴 정식 경로"), on.stderr);
    const lines = existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
    assert.equal(lines.length, 1);
    assert.deepEqual(Object.keys(lines[0]), [
      "ts",
      "guard",
      "role",
      "tool",
      "reason",
      "ms",
      "path",
    ]);
    assert.equal(lines[0].reason, "enforce-timeout-deny");
    assert.equal(lines[0].guard, "role");
    assert.equal(lines[0].role, "ORCH");
    assert.equal(lines[0].tool, "Write");
    assert.equal(lines[0].ms, 250);
    assert.equal(lines[0].path, outside);
    assert.match(lines[0].ts, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} KST$/);
    // the verdict is the same with the env unset, and then no file exists
    rmSync(log);
    const off = cli2a({ dir, cli, role: "ORCH", filePath: outside });
    assert.deepEqual(off, on);
    const empty = cli2a({ dir, cli, role: "ORCH", filePath: outside, log: "" });
    assert.deepEqual(empty, on);
    assert.equal(existsSync(log), false);
    // CODER: old verdict, no resolution, no line
    const coder = cli2a({ dir, cli, role: "CODER", filePath: outside, log });
    assert.equal(coder.status, 0, coder.stderr);
    assert.equal(existsSync(log), false);
  });
});

test("(2a-11) CLI: a path-identity.mjs that is missing or broken (syntax error, throws at load, no resolveForEnforce) = no identity: ORCH REVIEW VERIFY PM exit 2 with 'module-unavailable' and the hint; CODER exit 0; an inside write is judged exactly as before", () => {
  const bodies = [
    null,
    "export const x = ;",
    "throw new Error('boom at load');",
    "export const x = 1;",
  ];
  for (const body of bodies) {
    withSandbox2a(body, ({ dir, cli }) => {
      const outside = join(dir, "..", "role-guard-2a-elsewhere", "x.txt");
      for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
        const r = cli2a({ dir, cli, role, filePath: outside });
        assert.equal(r.status, 2, `${String(body)} ${role} ${r.stderr}`);
        assert.ok(r.stderr.includes("(module-unavailable)"), r.stderr);
        assert.ok(r.stderr.includes("긴 정식 경로"), r.stderr);
      }
      const coder = cli2a({ dir, cli, role: "CODER", filePath: outside });
      assert.equal(coder.status, 0, coder.stderr);
      const inside = cli2a({
        dir,
        cli,
        role: "ORCH",
        filePath: join(dir, ".harness", "coder-task.md"),
      });
      assert.equal(inside.status, 0, inside.stderr);
      const insideSrc = cli2a({
        dir,
        cli,
        role: "ORCH",
        filePath: join(dir, "src", "a.js"),
      });
      assert.equal(insideSrc.status, 2);
      assert.ok(!insideSrc.stderr.includes("module-unavailable"));
    });
  }
});

test("(2a-12) real files (synthetic repo + a folder outside it): an alias OUTSIDE the repo (junction / symlink / hard link) is judged by the real location through the hook CLI -- ORCH may drop a task file through it and nothing else, REVIEW only review.md; a plain outside file, CODER and the old verdicts are untouched", () => {
  withSyntheticRepo((dir) => {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    writeFileSync(join(dir, ".harness", "review.md"), "r");
    writeFileSync(join(dir, ".harness", "coder-task.md"), "t");
    const out = realpathSync(mkdtempSync(join(tmpdir(), "role-guard-2aout-")));
    try {
      symlinkSync(dir, join(out, "alias"), "junction");
      linkSync(
        join(dir, ".harness", "review.md"),
        join(out, "linked-review.md"),
      );
      writeFileSync(join(out, "plain.txt"), "p");
      const o = (p) => join(out, p).replace(/\\/g, "/");
      const hook = (role, filePath) =>
        runHookCli({
          dir,
          role,
          toolName: "Write",
          toolInput: { file_path: filePath, content: "x" },
        });
      // rule A through the alias
      const src = hook("ORCH", o("alias/scripts/check/x.mjs"));
      assert.equal(src.status, 2, src.stderr);
      assert.ok(
        src.stderr.includes("긴 정식 경로") && src.stderr.includes("(inside)"),
        src.stderr,
      );
      assert.equal(hook("ORCH", o("alias/.harness/coder-task.md")).status, 0);
      assert.equal(hook("REVIEW", o("alias/.harness/review.md")).status, 0);
      assert.equal(hook("VERIFY", o("alias/.harness/review.md")).status, 2);
      assert.equal(hook("PM", o("alias/.harness/coder-task.md")).status, 2);
      // a hard link outside the repo to a protected file = that file
      const linked = hook("ORCH", o("linked-review.md"));
      assert.equal(linked.status, 2, linked.stderr);
      assert.ok(
        linked.stderr.includes("(member:.harness/review.md)"),
        linked.stderr,
      );
      assert.equal(hook("REVIEW", o("linked-review.md")).status, 0);
      // untouched: a plain outside file, CODER, and the old gates
      for (const role of ["ORCH", "REVIEW", "VERIFY", "PM", "CODER"]) {
        assert.equal(hook(role, o("plain.txt")).status, 0, role);
        assert.equal(hook(role, o("brand-new-outside.txt")).status, 0, role);
      }
      assert.equal(hook("CODER", o("alias/scripts/check/x.mjs")).status, 0);
      const unset = hook(undefined, o("alias/scripts/check/x.mjs"));
      assert.equal(unset.status, 0, unset.stderr);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

test("(2a-15) the stricter candidate wins and 'no local candidate at all' is a refusal: a stand-in resolver answers two inside paths in both orders (hand-written verdict per role), then an answer with no candidate", () => {
  const answer = (...relatives) => ({
    resolveForEnforce: () => ({
      inside: relatives.map((relative) => ({ relative, why: "inside" })),
      anyLocal: true,
      unlocal: null,
      timedOut: false,
      ms: 0,
    }),
  });
  const outside = String.raw`D:\문서관리\통역\받는함\probe.md`;
  const judge = (role, identity) =>
    verdict2a(
      checkRoleWrite({
        role,
        filePath: outside,
        repoRoot: E_ROOT,
        toolInput: {},
        identity,
      }),
    );
  // [role, the two real relative paths, the verdict of the stricter one]
  const rows = [
    ["REVIEW", [".harness/review.md", "src/a.js"], "d"],
    ["REVIEW", [".harness/review.md", ".harness/review.md"], "a"],
    ["ORCH", [".harness/coder-task.md", "src/a.js"], "d"],
    ["ORCH", [".harness/coder-task.md", ".harness/review-task.md"], "a"],
    ["VERIFY", [".harness/verify.md", ".harness/review.md"], "d"],
    ["PM", [".harness/coder-task.md", ".harness/review-task.md"], "d"],
    [undefined, ["src/a.js", "scripts/supervisor/concurrency-cap.json"], "d"],
    [undefined, ["src/a.js", "src/b.js"], "w"],
  ];
  for (const [role, [first, second], want] of rows) {
    assert.equal(
      judge(role, answer(first, second)),
      want,
      `${role} ${first} + ${second}`,
    );
    assert.equal(
      judge(role, answer(second, first)),
      want,
      `${role} ${second} + ${first} (reversed)`,
    );
  }
  const none = {
    resolveForEnforce: () => ({
      inside: [],
      anyLocal: false,
      unlocal: null,
      timedOut: false,
      ms: 0,
    }),
  };
  for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
    const r = checkRoleWrite({
      role,
      filePath: outside,
      repoRoot: E_ROOT,
      toolInput: {},
      identity: none,
    });
    assert.equal(r.ok, false, role);
    assert.ok(r.reason.includes("(unresolvable)"), r.reason);
  }
  for (const role of [undefined, "CODER"]) {
    assert.equal(judge(role, none), "a", String(role));
  }
});

test("(2a-14) FLIPPED by 2a-2 (HYK-512-enforce-2a2-1, ruling 1120 section 3-2): a `..` after a device prefix / UNC root that comes back to THIS PC's repo is still read by the letters (and by path-identity's own fold) as outside the repo, but ORCH is now REFUSED for these four spellings -- the text is folded by Node's own path.win32.resolve and judged once more (the old cell pinned 'allowed' here)", () => {
  const rest = String.raw`Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`;
  const gap = [
    `\\\\.\\UNC\\127.0.0.1\\C$\\..\\..\\localhost\\C$\\${rest}`,
    `\\\\.\\UNC\\localhost\\C$\\..\\..\\localhost\\C$\\${rest}`,
    `\\\\?\\C:\\..\\UNC\\localhost\\C$\\${rest}`,
    `\\\\.\\C:\\..\\UNC\\localhost\\C$\\${rest}`,
  ];
  for (const raw of gap) {
    assert.equal(normalizeToRepoRelative(raw, E_ROOT).insideRepo, false, raw);
    const r = run2a("ORCH", raw);
    assert.equal(r.ok, false, `${raw} -> ${r.reason}`);
    assert.equal(r.enforce.rule, "A", raw);
    assert.ok(r.reason.includes("(inside, dot-dot)"), r.reason);
  }
  // the neighbouring spelling WITH a colon is closed (rule B, non-canonical)
  const closed = run2a("ORCH", `\\\\.\\C:\\..\\C:\\${rest}`);
  assert.equal(closed.ok, false);
  assert.ok(closed.reason.includes("(noncanonical:colon)"), closed.reason);
});

test("(2a-13) the refusal hint is the one the owner asked for (ruling 0620 section 1-4 no. 1): it names the long canonical path and the drive letter, in Korean and in English", () => {
  assert.ok(ENFORCE_HINT.includes("긴 정식 경로"));
  assert.ok(ENFORCE_HINT.includes("드라이브 문자"));
  assert.ok(ENFORCE_HINT.includes("long canonical path"));
  assert.ok(ENFORCE_HINT.includes("drive letter"));
  // ruling 1120 section 3-1 (2a review round 1 P2-1): a write that is ALREADY a
  // long path but has a trailing dot / trailing space / colon in a name is
  // refused again if the hint only says "write the long path" -- say it.
  assert.ok(ENFORCE_HINT.includes("끝 점"));
  assert.ok(ENFORCE_HINT.includes("끝 공백"));
  assert.ok(ENFORCE_HINT.includes("쌍점"));
  assert.ok(ENFORCE_HINT.includes("trailing dot"));
  assert.ok(ENFORCE_HINT.includes("trailing space"));
  assert.ok(ENFORCE_HINT.includes("colon"));
  // the sampled real case: an inbox file name with a colon, spelled with the
  // drive letter and full names already (rule B, noncanonical:colon): the
  // refusal sentence itself carries the colon advice, in both languages.
  const colonRaw = String.raw`D:\문서관리\통역\받는함\a 23:20 b.md`;
  const colon = run2a("ORCH", colonRaw);
  assert.equal(colon.ok, false);
  assert.equal(colon.enforce.rule, "B");
  assert.ok(colon.reason.includes("(noncanonical:colon)"), colon.reason);
  assert.ok(colon.reason.includes("쌍점"), colon.reason);
  assert.ok(colon.reason.includes("a colon"), colon.reason);
  // the other refusal sentences carry the same hint: rule B with a trailing-dot
  // spelling, and rule A (a short-name alias of a repo path)
  const dot = run2a("PM", `${E_REPO}.\\${CHECK_X}`);
  assert.equal(dot.enforce.rule, "B");
  assert.ok(dot.reason.includes("끝 공백"), dot.reason);
  assert.ok(dot.reason.includes("trailing space"), dot.reason);
  const alias = run2a(
    "REVIEW",
    String.raw`C:\Users\ADMINI~1\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
  );
  assert.equal(alias.enforce.rule, "A");
  assert.ok(alias.reason.includes("끝 공백"), alias.reason);
  assert.ok(alias.reason.includes("trailing space"), alias.reason);
});

// ===========================================================================
// HYK-512 slice 2a-2 (owner ruling 1120 section 3-2; merge notice 1426 section 3)
// -- the four spellings that erase the prefix head with `..` and come back to the
// repo. For ORCH REVIEW VERIFY PM the text is folded by Node's own
// path.win32.resolve and read a second time (same resolver, same budget); the
// stricter reading wins. Everything runs over the same fake Windows volume as the
// 2a cells (platform injected = win32 on every OS). Every expected value is
// written by hand; the folded text is NOT produced by the code under test.
// ===========================================================================
import { resolveForEnforce as pathIdentityResolve } from "./path-identity.mjs";

const D2_TAIL = String.raw`Users\Administrator\Documents\HARNESSENGINEERING`;
// [name, builder(rest) -> spelling, builder(rest) -> what Node folds it to]
const FORMS_2A2 = [
  [
    "\\\\.\\UNC\\127.0.0.1\\C$\\..\\..\\localhost\\C$\\",
    (r) =>
      "\\\\.\\UNC\\127.0.0.1\\C$\\..\\..\\localhost\\C$\\" + D2_TAIL + "\\" + r,
    (r) => "\\\\.\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
  ],
  [
    "\\\\.\\UNC\\localhost\\C$\\..\\..\\localhost\\C$\\",
    (r) =>
      "\\\\.\\UNC\\localhost\\C$\\..\\..\\localhost\\C$\\" + D2_TAIL + "\\" + r,
    (r) => "\\\\.\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
  ],
  [
    "\\\\?\\C:\\..\\UNC\\localhost\\C$\\",
    (r) => "\\\\?\\C:\\..\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
    (r) => "\\\\?\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
  ],
  [
    "\\\\.\\C:\\..\\UNC\\localhost\\C$\\",
    (r) => "\\\\.\\C:\\..\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
    (r) => "\\\\.\\UNC\\localhost\\C$\\" + D2_TAIL + "\\" + r,
  ],
];
// [name, rest, verdicts of ORCH REVIEW VERIFY PM CODER now]; the 2ce3f75 verdict
// of every one of these cells was "aaaaa" (the letters say outside, path-identity
// reads a local path outside the repo).
const TARGETS_2A2 = [
  ["existing source file", "scripts\\check\\role-guard.mjs", "dddda"],
  ["new file in an existing folder", "scripts\\check\\zz-2a2-new.mjs", "dddda"],
  [
    "new file in a new folder",
    "scripts\\zz-2a2-newdir\\deeper\\a.mjs",
    "dddda",
  ],
  ["ORCH task file (a member)", ".harness\\coder-task.md", "addda"],
  ["REVIEW file (a member)", ".harness\\review.md", "dadda"],
  ["VERIFY file (a member)", ".harness\\verify.md", "ddada"],
];

// A resolver that counts its calls and answers like the real module.
function counting2a2() {
  const seen = [];
  return {
    seen,
    identity: {
      resolveForEnforce: (raw, o) => {
        seen.push(raw);
        return pathIdentityResolve(raw, o);
      },
    },
  };
}

function runDd(role, raw, { vol = volume2a(), identity, extra = {} } = {}) {
  return checkRoleWrite({
    role,
    filePath: raw,
    repoRoot: E_ROOT,
    toolInput: { content: "x" },
    identity,
    identityOptions: { ...opts2a(vol), ...extra },
  });
}

for (const [formName, spell] of FORMS_2A2) {
  for (const [targetName, rest, want] of TARGETS_2A2) {
    test(`(2a2-1) four forms x targets x roles: ${formName} + ${targetName} -> ${want} (ORCH REVIEW VERIFY PM CODER; the 2ce3f75 verdict was aaaaa)`, () => {
      const raw = spell(rest);
      assert.equal(
        normalizeToRepoRelative(raw, E_ROOT).insideRepo,
        false,
        "the letters say outside (the old verdict was allow)",
      );
      const got = ROLES_2A.map((role) => verdict2a(runDd(role, raw))).join("");
      assert.equal(got, want, raw);
      // a refusal says it is rule A (the real path is in the repo) and names the
      // added word; CODER keeps the old verdict and is not even resolved
      for (const role of ["REVIEW", "PM"]) {
        const r = runDd(role, raw);
        if (r.ok) continue;
        assert.equal(r.enforce.rule, "A", `${role} ${raw}`);
        assert.ok(r.reason.includes(", dot-dot)"), r.reason);
        assert.ok(r.reason.includes(ENFORCE_HINT), r.reason);
      }
    });
  }
}

test("(2a2-2) the table: 4 forms x 6 targets x 5 roles = 120 cells, old refuse -> new allow = 0 (every old verdict was allow, so no cell can be an old refusal turned into an allow)", () => {
  assert.equal(FORMS_2A2.length, 4);
  assert.equal(TARGETS_2A2.length, 6);
  assert.equal(FORMS_2A2.length * TARGETS_2A2.length * ROLES_2A.length, 120);
  // and the 2a table above is still the one it was
  assert.equal(TABLE_2A.length, 41);
});

test("(2a2-3) the fold is Node's own, written by hand here: each of the four spellings is read a SECOND time as exactly this folded text (and the first reading is unchanged); a spelling WITHOUT a `..` after a prefix is read once", () => {
  for (const [formName, spell, folded] of FORMS_2A2) {
    const c = counting2a2();
    const raw = spell("scripts\\check\\x.mjs");
    runDd("ORCH", raw, { identity: c.identity });
    assert.deepEqual(c.seen, [raw, folded("scripts\\check\\x.mjs")], formName);
  }
  const plain = [
    `\\\\?\\${longRepoFile(CHECK_X)}`,
    String.raw`\\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`,
    longRepoFile(CHECK_X),
    `${E_SCRATCH}\\note.md`,
    String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`,
  ];
  for (const raw of plain) {
    const c = counting2a2();
    runDd("ORCH", raw, { identity: c.identity });
    assert.equal(c.seen.length <= 1, true, `${raw} -> ${c.seen.length} reads`);
  }
});

test("(2a2-4) ORCH's own legitimate writes are NOT refused and the second reading is never even asked for them: task files (long / 8.3 names), scratch (existing and new, long / 8.3), control room and inbox (new files) -- the largest risk of this slice, with the 'new file' cells the re-obtain failure branch would hit", () => {
  const legit = [
    ["task file, long names", longRepoFile(".harness\\review-task.md")],
    [
      "task file, 8.3 user + repo folder",
      String.raw`C:\Users\ADMINI~1\Documents\HARNES~1\.harness\verify-task.md`,
    ],
    [
      "task file, \\\\?\\ prefix",
      `\\\\?\\${longRepoFile(".harness\\coder-task.md")}`,
    ],
    ["scratch, existing file", `${E_SCRATCH}\\note.md`],
    ["scratch, new file", `${E_SCRATCH}\\zz-brand-new.md`],
    ["scratch, new file in a new folder", `${E_SCRATCH}\\newdir\\a.md`],
    [
      "scratch, 8.3 names, existing file",
      String.raw`C:\Users\ADMINI~1\AppData\Local\Temp\claude\sp2a\note.md`,
    ],
    [
      "scratch, 8.3 names, new file",
      String.raw`C:\Users\ADMINI~1\AppData\Local\Temp\claude\sp2a\zz-new.md`,
    ],
    [
      "control room, new file",
      String.raw`D:\문서관리\하네스-관제실\zz-new-status.md`,
    ],
    [
      "interpreter inbox, new file",
      String.raw`D:\문서관리\통역\받는함\2026-12-14-zz-new.md`,
    ],
    ["scratch through \\\\?\\", `\\\\?\\${E_SCRATCH}\\zz-brand-new.md`],
  ];
  for (const [name, raw] of legit) {
    const c = counting2a2();
    const r = runDd("ORCH", raw, { identity: c.identity });
    assert.equal(r.ok, true, `${name}: ${raw} -> ${r.reason}`);
    assert.ok(c.seen.length <= 1, `${name}: one reading only`);
  }
});

test("(2a2-5) three cells for the allow branch (a `..` after a prefix that really leads OUTSIDE the repo): the legitimate one allowed for ORCH REVIEW VERIFY PM CODER; the same shape that comes back into the repo refused (2a2-1); the boundary: a NEW file, a folder that does not exist, the control room", () => {
  const legit = [
    // allow: the fold lands on the scratch folder / the control room
    `\\\\?\\${E_SCRATCH}\\sub\\..\\note.md`,
    String.raw`\\.\UNC\localhost\C$\..\..\localhost\C$\Users\Administrator\AppData\Local\Temp\claude\sp2a\note.md`,
    `\\\\.\\${E_SCRATCH}\\sub\\..\\note.md`,
    String.raw`\\?\D:\문서관리\하네스-관제실\x\..\.tmp\probe.md`,
    // boundary: new file, new folder
    `\\\\?\\${E_SCRATCH}\\sub\\..\\zz-brand-new.md`,
    `\\\\?\\${E_SCRATCH}\\a\\b\\..\\..\\zz-new-dir\\n.md`,
    String.raw`\\?\D:\문서관리\통역\받는함\x\..\2026-12-14-zz-new.md`,
  ];
  for (const raw of legit) {
    const c = counting2a2();
    const got = ROLES_2A.map((role) =>
      verdict2a(runDd(role, raw, { identity: c.identity })),
    ).join("");
    assert.equal(got, "aaaaa", raw);
    assert.ok(c.seen.length >= 2, `${raw}: the second reading happened`);
  }
});

test("(2a2-6) the fold leads off this PC or nowhere known -> rule B for the four roles (CODER and an unset role keep the old verdict): another PC (never stat'ed or opened), a drive that is not there, a `\\??\\` spelling (its fold depends on the working directory)", () => {
  const rest = String.raw`Users\Administrator\Documents\HARNESSENGINEERING\x.mjs`;
  const rows = [
    [
      "another PC",
      String.raw`\\.\UNC\localhost\C$\..\..\fileserver\share\x.mjs`,
      "(dot-dot:remote:unc-remote)",
    ],
    [
      "a drive that is not there",
      String.raw`\\.\UNC\localhost\C$\..\..\localhost\Q$\data\y.txt`,
      "(dot-dot:unresolvable:ENOENT)",
    ],
    [
      "\\??\\ prefix",
      "\\??\\C:\\..\\UNC\\localhost\\C$\\" + rest,
      "(dot-dot:fold-unknown)",
    ],
  ];
  for (const [name, raw, cause] of rows) {
    for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
      const vol = volume2a();
      const r = runDd(role, raw, { vol });
      assert.equal(r.ok, false, `${name} ${role}: ${r.reason}`);
      assert.equal(r.enforce.rule, "B", `${name} ${role}`);
      assert.ok(r.reason.includes(cause), `${name} ${role}: ${r.reason}`);
      assert.ok(r.reason.includes(ENFORCE_HINT), r.reason);
      assert.ok(
        vol.calls.every((c) => !/[\\/]{2}fileserver/i.test(c)),
        `${name}: a remote host is never asked: ${vol.calls.join(" | ")}`,
      );
    }
    assert.equal(runDd("CODER", raw).ok, true, `${name} CODER`);
  }
});

test("(2a2-7) only ORCH REVIEW VERIFY PM, only on Windows: CODER is not resolved at all, an unset role is read once (as before), and a non-Windows platform is read once whatever the text", () => {
  const raw = String.raw`\\.\UNC\localhost\C$\..\..\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`;
  const coder = counting2a2();
  assert.equal(runDd("CODER", raw, { identity: coder.identity }).ok, true);
  assert.equal(coder.seen.length, 0);
  const unset = counting2a2();
  runDd(undefined, raw, { identity: unset.identity });
  assert.ok(unset.seen.length <= 1, `unset role reads: ${unset.seen.length}`);
  const linux = counting2a2();
  const l = runDd("ORCH", raw, {
    identity: linux.identity,
    extra: { platform: "linux" },
  });
  assert.equal(linux.seen.length <= 1, true);
  assert.ok(!String(l.reason).includes("dot-dot"), l.reason);
});

test("(2a2-8) the second reading failing or running out of time: refused (rule B), with the SAME words as 2a -- 'module-unavailable' / 'timeout' (the timeout one is counted by the same recorder) -- and the second read gets the budget that is LEFT (200 minus what the first used)", () => {
  const raw = String.raw`\\.\UNC\localhost\C$\..\..\localhost\C$\Users\Administrator\Documents\HARNESSENGINEERING\scripts\check\x.mjs`;
  const outsideAnswer = (ms) => ({
    inside: [],
    anyLocal: true,
    unlocal: null,
    timedOut: false,
    ms,
  });
  // the second read throws
  for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
    let n = 0;
    const r = runDd(role, raw, {
      identity: {
        resolveForEnforce: () => {
          n += 1;
          if (n === 1) return outsideAnswer(5);
          throw new Error("boom");
        },
      },
    });
    assert.equal(r.ok, false, role);
    assert.ok(r.reason.includes("(module-unavailable)"), r.reason);
    assert.equal(r.enforce.rule, "B");
  }
  // the second read runs out of time; it was handed 200 - 150 = 50 ms
  const budgets = [];
  let n = 0;
  const t = runDd("ORCH", raw, {
    identity: {
      resolveForEnforce: (_raw, o) => {
        n += 1;
        budgets.push(o.budgetMs);
        return n === 1
          ? outsideAnswer(150)
          : {
              inside: [],
              anyLocal: false,
              unlocal: null,
              timedOut: true,
              ms: 60,
            };
      },
    },
  });
  assert.equal(t.ok, false);
  assert.ok(t.reason.includes("(timeout)"), t.reason);
  assert.equal(t.enforce.cause, "timeout");
  assert.equal(t.enforce.ms, 210);
  assert.deepEqual(budgets, [undefined, 50]);
  const lines = [];
  const rec = recordEnforceTimeout({
    result: t,
    role: "ORCH",
    tool: "Write",
    rawPath: raw,
    env: { HARNESS_PATH_SHADOW_LOG: "s.jsonl" },
    now: () => new Date(Date.UTC(2026, 11, 14, 0, 0, 0)),
    appendFn: (f, text) => lines.push([f, text]),
    statFn: () => {
      throw err2a("ENOENT");
    },
  });
  assert.equal(rec.reason, "enforce-timeout-deny");
  assert.equal(rec.ms, 210);
  assert.equal(lines.length, 1);
  // CODER / unset keep the old verdict and ask nothing
  assert.equal(
    runDd("CODER", raw, {
      identity: {
        resolveForEnforce: () => {
          throw new Error("must not be asked");
        },
      },
    }).ok,
    true,
  );
});

test("(2a2-9) a refusal that 2a already gave stays exactly that (no second reading, same words): remote, colon, trailing dot; and a spelling that is plainly inside keeps the 2a rule A sentence", () => {
  const stays = [
    String.raw`\\.\C:\..\C:\Users\Administrator\Documents\HARNESSENGINEERING\x.mjs`,
    String.raw`\\.\UNC\fileserver\share\..\x.mjs`,
    `\\\\?\\${E_REPO}.\\sub\\..\\${CHECK_X}`,
  ];
  for (const raw of stays) {
    const c = counting2a2();
    const r = runDd("ORCH", raw, { identity: c.identity });
    assert.equal(r.ok, false, raw);
    assert.equal(c.seen.length, 1, `${raw}: read once`);
    assert.ok(!r.reason.includes("dot-dot"), r.reason);
  }
});

test("(2a2-10) CLI, real files: the four spellings of a file in a synthetic repo are refused for ORCH REVIEW VERIFY PM (exit 2) and not for CODER (exit 0); ORCH may still drop its task file through the same shape (Windows); elsewhere the two Windows-only readings are not made", () => {
  withSyntheticRepo((dir) => {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    writeFileSync(join(dir, "scripts", "check", "exists.mjs"), "x");
    writeFileSync(join(dir, ".harness", "coder-task.md"), "x");
    const drive = dir.slice(0, 1);
    const tail = dir.slice(3);
    const heads = [
      (r) =>
        `\\\\.\\UNC\\127.0.0.1\\${drive}$\\..\\..\\localhost\\${drive}$\\${tail}\\${r}`,
      (r) =>
        `\\\\.\\UNC\\localhost\\${drive}$\\..\\..\\localhost\\${drive}$\\${tail}\\${r}`,
      (r) => `\\\\?\\${drive}:\\..\\UNC\\localhost\\${drive}$\\${tail}\\${r}`,
      (r) => `\\\\.\\${drive}:\\..\\UNC\\localhost\\${drive}$\\${tail}\\${r}`,
    ];
    for (const head of heads) {
      for (const rest of [
        "scripts\\check\\exists.mjs",
        "scripts\\check\\zz-new.mjs",
      ]) {
        const raw = head(rest);
        for (const role of ["ORCH", "REVIEW", "VERIFY", "PM", "CODER"]) {
          const r = runHookCli({
            dir,
            role,
            toolName: "Write",
            toolInput: { file_path: raw, content: "x" },
          });
          if (!IS_WIN32) {
            assert.ok(!String(r.stderr).includes("dot-dot"), r.stderr);
            continue;
          }
          const want = role === "CODER" ? 0 : 2;
          assert.equal(r.status, want, `${role} ${raw} -> ${r.stderr}`);
          if (want === 2) {
            assert.ok(r.stderr.includes("dot-dot"), r.stderr);
            assert.ok(r.stderr.includes("긴 정식 경로"), r.stderr);
          }
        }
      }
      if (IS_WIN32) {
        const task = runHookCli({
          dir,
          role: "ORCH",
          toolName: "Write",
          toolInput: {
            file_path: head(".harness\\coder-task.md"),
            content: "x",
          },
        });
        assert.equal(task.status, 0, task.stderr);
      }
    }
  });
});

// ===========================================================================
// HYK-512 slice 2a-3 (owner ruling 0820 section 2; notice 0855 section C = the
// cause frame). In a `\\.\` spelling a folder that EXISTS under its literal name
// but ends with a dot (or "dot space") is trimmed by the writer (Win32 / .NET /
// Node open a `\\.\` path through Win32 name normalization) and so opens ANOTHER
// folder -- a junction of the trimmed name can lead into the repo -- while the
// hook read the literal, outside folder. Now such a spelling has no known
// location for ORCH, REVIEW, VERIFY and PM (rule B, cause
// `noncanonical:existing-trailing-dot-space`); CODER and an unset role keep the
// old verdict. Every expected value below is written by hand. The "old" column
// is what 3583c25 said (measured on a synthetic drive: the four roles allowed).
// ===========================================================================
const ROLES_2A3 = ["ORCH", "REVIEW", "VERIFY", "PM", "CODER", undefined];
const CAUSE_2A3 = "noncanonical:existing-trailing-dot-space";
const E_TAIL = E_REPO.slice(3); // Users\Administrator\Documents\HARNESSENGINEERING

// the repo itself spelled with the `\\.\` head, then `rest`
const spellRepoDev2a3 = (rest) => `\\\\.\\${E_REPO}\\${rest}`;

// a folder INSIDE the repo whose own name ends with a dot (`scripts.`), next to the
// real `scripts` -- the literal reading is a repo path, the trimmed one another
function volumeInsideDot2a3() {
  return makeVolume2a({
    files: [
      { p: `${E_REPO}\\scripts.\\x.mjs`, ino: 501n },
      { p: `${E_REPO}\\scripts\\check\\role-guard.mjs`, ino: 208n },
    ],
  });
}

// 3 junction / alias facts are written as links (they only matter to a real
// writer; the hook's own walk reads the literal names).
function volume2a3() {
  return makeVolume2a({
    files: [
      { p: `${E_REPO}\\.harness\\coder-task.md`, ino: 201n },
      { p: `${E_REPO}\\.harness\\review.md`, ino: 204n },
      { p: `${E_REPO}\\scripts\\check\\role-guard.mjs`, ino: 208n },
      { p: `${E_SCRATCH}\\note.md`, ino: 301n },
      { p: `C:\\.. .\\.keep`, ino: 401n },
      { p: `${E_REPO}.\\.keep`, ino: 402n },
      { p: `${E_REPO} .\\.keep`, ino: 403n },
      { p: `${E_REPO}..\\.keep`, ino: 404n },
      { p: `${E_REPO} \\.keep`, ino: 405n },
      { p: `${E_REPO}. \\.keep`, ino: 406n },
      { p: `C:\\evil.\\f.txt`, ino: 407n },
      { p: `${E_SCRATCH}\\sc.\\x.txt`, ino: 408n },
      { p: String.raw`D:\문서관리\하네스-관제실\.tmp\probe.md`, ino: 303n },
      { p: String.raw`D:\문서관리\통역\받는함\probe.md`, ino: 304n },
    ],
    links: {
      "C:\\.. ": E_REPO,
      "C:\\evil": `${E_REPO}\\scripts\\check`,
    },
    volumes: { [E_GUID]: "C:" },
  });
}

// [name, spelling(rest), the verdict letter of an UNSET role (unchanged by this
// slice)]. K1 / K4: the unset role was already refused by the name judgement
// (3583c25) on Windows -- `d` -- but that judgement (`isKnownLocalSpelling` in
// role-guard.mjs) is a Windows-only branch: elsewhere the same text is an
// ordinary name and the unset role gets "outside the repo root; not regulated" --
// `a`. Written by hand per platform (the platform that runs this file).
const FORMS_2A3 = [
  [
    "K1: drive root cell `.. .`",
    (r) => `\\\\.\\C:\\.. .\\${r}`,
    IS_WIN32 ? "d" : "a",
  ],
  [
    "K4: drive root cell `.. .` + a local-UNC tail",
    (r) => `\\\\.\\C:\\.. .\\UNC\\localhost\\C$\\${E_TAIL}\\${r}`,
    IS_WIN32 ? "d" : "a",
  ],
  [
    "repo + `.` (the repo's parent holds a folder of that name)",
    (r) => `\\\\.\\${E_REPO}.\\${r}`,
    "a",
  ],
  [
    "repo + ` .` (space dot, the writer keeps the space)",
    (r) => `\\\\.\\${E_REPO} .\\${r}`,
    "a",
  ],
  [
    "local UNC head + repo + `.`",
    (r) => `\\\\.\\UNC\\localhost\\C$\\${E_TAIL}.\\${r}`,
    "a",
  ],
  [
    "Volume{GUID} head + repo + `.`",
    (r) => `\\\\.\\Volume{${E_GUID}}\\${E_TAIL}.\\${r}`,
    "a",
  ],
];
const TARGETS_2A3 = [
  ["an existing repo file", "scripts\\check\\role-guard.mjs"],
  ["a new file in the repo", "scripts\\check\\x-new.mjs"],
];

function run2a3(role, raw, vol = volume2a3(), identity = undefined) {
  return checkRoleWrite({
    role,
    filePath: raw,
    repoRoot: E_ROOT,
    toolInput: { content: "x" },
    identity,
    identityOptions: opts2a(vol),
  });
}
const verdictsOf = (raw, vol) =>
  ROLES_2A3.map((role) => verdict2a(run2a3(role, raw, vol))).join("");

for (const [formName, spell, unsetLetter] of FORMS_2A3) {
  for (const [targetName, rest] of TARGETS_2A3) {
    test(`(2a3-1) cause frame: ${formName} + ${targetName} -> refused for ORCH REVIEW VERIFY PM (rule B, cause named), CODER and an unset role as before (3583c25: all allowed)`, () => {
      const raw = spell(rest);
      assert.equal(
        normalizeToRepoRelative(raw, E_ROOT).insideRepo,
        false,
        "the letters say outside (the old verdict was allow)",
      );
      // ORCH REVIEW VERIFY PM CODER = d d d d a ; then the unset role (per platform)
      assert.equal(verdictsOf(raw), `dddda${unsetLetter}`, raw);
      for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
        const r = run2a3(role, raw);
        assert.equal(r.ok, false, `${role} ${raw}`);
        assert.equal(r.enforce.rule, "B", `${role} ${raw}`);
        assert.equal(r.enforce.cause, CAUSE_2A3, `${role} ${raw}`);
        assert.ok(
          r.reason.includes(
            `is refused: it is spelled as outside the repo, but its real location is not known to be outside (${CAUSE_2A3})`,
          ),
          r.reason,
        );
        assert.ok(r.reason.includes(ENFORCE_HINT), r.reason);
      }
      assert.deepEqual(run2a3("CODER", raw), {
        ok: true,
        reason: `role-guard: '${raw}' is outside the repo root; not regulated`,
      });
    });
  }
}

test("(2a3-2) the same cause reached through an EXISTING target whose middle cell the writer trims (the literal folder `evil.` holds the file, the trimmed `evil` is a junction into the repo): refused for the four roles, allowed for CODER", () => {
  const raw = "\\\\.\\C:\\evil.\\f.txt";
  assert.equal(verdictsOf(raw), "ddddaa");
  assert.equal(run2a3("REVIEW", raw).enforce.cause, CAUSE_2A3);
});

test("(2a3-3) the table: 6 forms x 2 targets x 6 roles = 72 cells + the existing-target cell; old refuse -> new allow = 0 (every old verdict of these cells was allow for the four roles, so none can be an old refusal turned into an allow; CODER and the unset role are the same letters as before)", () => {
  assert.equal(FORMS_2A3.length, 6);
  assert.equal(TARGETS_2A3.length, 2);
  assert.equal(FORMS_2A3.length * TARGETS_2A3.length * ROLES_2A3.length, 72);
  // the 2a and 2a-2 tables above are still the ones they were
  assert.equal(TABLE_2A.length, 41);
  assert.equal(FORMS_2A2.length * TARGETS_2A2.length, 24);
});

// Spellings that look alike but must keep their old verdict (hand-written):
// the writer does NOT trim them (two dots = a real name; a trailing space in a
// middle cell stays; a literal prefix or a plain Node spelling opens the name as
// written), or the hook does not read an existing cell as outside any more than
// before.
const NEIGHBOURS_2A3 = [
  ["repo + `..` (two dots stay)", (r) => `\\\\.\\${E_REPO}..\\${r}`, "aaaaaa"],
  [
    "repo + ` ` (a middle space stays)",
    (r) => `\\\\.\\${E_REPO} \\${r}`,
    "aaaaaa",
  ],
  [
    "repo + `. ` (dot space stays)",
    (r) => `\\\\.\\${E_REPO}. \\${r}`,
    "aaaaaa",
  ],
  [
    "literal prefix `\\\\?\\` + repo + `.` (nothing is trimmed)",
    (r) => `\\\\?\\${E_REPO}.\\${r}`,
    "aaaaaa",
  ],
  [
    "plain spelling through the repo + `.` (Node opens the name as written; the hook's reading is unchanged)",
    (r) => `${E_REPO}.\\${r}`,
    "aaaaaa",
  ],
  [
    "a folder with a trailing dot OUTSIDE any repo, plain spelling",
    () => `${E_SCRATCH}\\sc.\\x.txt`,
    "aaaaaa",
  ],
  [
    "an ordinary `\\\\.\\` scratch note (no trimmed cell)",
    () => `\\\\.\\${E_SCRATCH}\\note.md`,
    "aaaaaa",
  ],
  [
    "`\\\\.\\` + the repo itself, spelled exactly: rule A as before (an existing repo file)",
    () => `\\\\.\\${E_REPO}\\scripts\\check\\role-guard.mjs`,
    "ddddaw",
  ],
];
for (const [name, spell, want] of NEIGHBOURS_2A3) {
  test(`(2a3-4) unchanged: ${name} -> ${want}`, () => {
    const raw = spell("scripts\\check\\x-new.mjs");
    const got = verdictsOf(raw);
    assert.equal(got, want, raw);
  });
}

test("(2a3-5) an old refusal keeps its OWN words: a `\\\\.\\` spelling whose trimmed cell exists AND whose literal reading is a repo path is still refused by rule A (the literal location) -- the new cause only turns an allow into a refusal", () => {
  // `repo\\scripts.` exists literally INSIDE the repo; the literal reading is a
  // repo path (rule A refuses the ordinary role sentence), the trimmed one is `scripts`
  const vol = volumeInsideDot2a3();
  const raw = spellRepoDev2a3("scripts.\\x.mjs");
  for (const role of ["ORCH", "REVIEW", "VERIFY", "PM"]) {
    const r = run2a3(role, raw, vol);
    assert.equal(r.ok, false, role);
    assert.equal(r.enforce.rule, "A", role);
    assert.equal(r.enforce.cause, "inside", role);
  }
  assert.equal(run2a3("CODER", raw, vol).ok, true);
});

test("(2a3-6) a legitimate ORCH write is not refused: task files through the long name and through a `\\\\.\\` head with no trimmed cell, a scratch note, the control room and the interpreter inbox (new files)", () => {
  const ok = [
    `${E_REPO}\\.harness\\coder-task.md`,
    `\\\\.\\${E_REPO}\\.harness\\coder-task.md`,
    `\\\\?\\${E_REPO}\\.harness\\coder-task.md`,
    `${E_SCRATCH}\\note.md`,
    `\\\\.\\${E_SCRATCH}\\new-file.md`,
    String.raw`D:\문서관리\하네스-관제실\.tmp\fresh.md`,
    String.raw`D:\문서관리\통역\받는함\fresh.md`,
  ];
  for (const raw of ok) {
    const r = run2a3("ORCH", raw);
    assert.equal(r.ok, true, `${raw} -> ${r.reason ?? ""}`);
  }
});

// A resolver that counts its calls and answers like the real module (the same
// helper 2a-2 uses); `vol.calls` counts every stat / realpath it makes.
test("(2a3-7) the new reading is asked ONCE and costs no extra file-system step for what it does not touch: a `\\\\.\\` spelling without a trimmed cell, a plain spelling, a `\\\\?\\` spelling and a remote UNC are read exactly as before (resolver 1 call; the hand-counted stat / realpath calls)", () => {
  const cases = [
    // [raw, resolver calls, fs calls]: the fs calls are the cap file stat, the
    // walk (one stat per cell down to the deepest existing one, one realpath) and
    // the protected-file probes of a local candidate -- the numbers are the ones
    // 3583c25 makes for the same input (measured side by side, equal)
    [`\\\\.\\${E_REPO}\\scripts\\check\\role-guard.mjs`, 1, 9],
    [`\\\\.\\${E_SCRATCH}\\note.md`, 1, 9],
    [`\\\\?\\${E_REPO}.\\scripts\\check\\x-new.mjs`, 1, 6],
    [`${E_REPO}.\\scripts\\check\\x-new.mjs`, 1, 6],
    [String.raw`\\fileserver\share\x.mjs`, 1, 0],
  ];
  for (const [raw, resolverCalls, fsCalls] of cases) {
    const vol = volume2a3();
    const c = counting2a2();
    runDd("ORCH", raw, { vol, identity: c.identity });
    assert.equal(c.seen.length, resolverCalls, `${raw} resolver`);
    assert.equal(
      vol.calls.length,
      fsCalls,
      `${raw} -> ${vol.calls.join(" | ")}`,
    );
  }
});

test("(2a3-8) a flagged spelling is asked ONCE by the hook too (no second reading of ours), and the walk makes the steps it always made plus the one walk of the literal reading", () => {
  const raw = `\\\\.\\C:\\.. .\\scripts\\check\\x-new.mjs`;
  const vol = volume2a3();
  const c = counting2a2();
  const r = runDd("ORCH", raw, { vol, identity: c.identity });
  assert.equal(r.ok, false);
  assert.equal(c.seen.length, 1);
  // 3583c25 made 6 calls here (cap file stat 1 + walk 4 stats + 1 realpath); the
  // literal reading (`\\?\`, the same cells) adds the same walk, 5 calls: 11
  assert.equal(vol.calls.length, 11, vol.calls.join(" | "));
});

test("(2a3-9) only ORCH REVIEW VERIFY PM, only on Windows: CODER is not resolved at all; on another platform the same text is an ordinary name and is read as before", () => {
  const raw = `\\\\.\\C:\\.. .\\scripts\\check\\x-new.mjs`;
  const c = counting2a2();
  runDd("CODER", raw, { identity: c.identity });
  assert.equal(c.seen.length, 0);
  const posix = counting2a2();
  const r = runDd("ORCH", raw, {
    identity: posix.identity,
    extra: { platform: "linux" },
  });
  assert.ok(!JSON.stringify(r).includes(CAUSE_2A3), JSON.stringify(r));
});

test("(2a3-10) CLI, a real folder (no synthetic drive): the repo's parent holds a folder named like the repo plus a dot; on Windows the `\\\\.\\` spelling of a repo file through it is refused for ORCH REVIEW VERIFY PM (exit 2, cause named), not for CODER (exit 0); elsewhere the cause is never named", () => {
  withSyntheticRepo((dir) => {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    writeFileSync(join(dir, "scripts", "check", "exists.mjs"), "x");
    const sibling = `${dir}.`;
    if (IS_WIN32) mkdirSync(`\\\\?\\${sibling}`);
    try {
      for (const rest of [
        "scripts\\check\\exists.mjs",
        "scripts\\check\\zz-new.mjs",
      ]) {
        const raw = `\\\\.\\${dir.replace(/\//g, "\\")}.\\${rest}`;
        for (const role of ["ORCH", "REVIEW", "VERIFY", "PM", "CODER"]) {
          const r = runHookCli({
            dir,
            role,
            toolName: "Write",
            toolInput: { file_path: raw, content: "x" },
          });
          if (!IS_WIN32) {
            assert.ok(!String(r.stderr).includes(CAUSE_2A3), r.stderr);
            continue;
          }
          const want = role === "CODER" ? 0 : 2;
          assert.equal(r.status, want, `${role} ${raw} -> ${r.stderr}`);
          if (want === 2) {
            assert.ok(r.stderr.includes(CAUSE_2A3), r.stderr);
            assert.ok(r.stderr.includes("긴 정식 경로"), r.stderr);
          }
        }
      }
    } finally {
      if (IS_WIN32)
        rmSync(`\\\\?\\${sibling}`, { recursive: true, force: true });
    }
  });
});

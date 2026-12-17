import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  checkReportStyle,
  classifyWatchedPath,
  matchSignatureA,
  matchSignatureB,
} from "./report-style-guard.mjs";

// HYK-143: report-style-guard. known-bad(5단 골격 세트·지침 복사) / known-good(정상 태스크의
// "한계" 단어·게이트 카드 인용·이 태스크 파일 자체) / UNJUDGABLE / 비대상 경로 / 매니페스트 자기 등재.

function repoRoot() {
  return execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim();
}
const ROOT = repoRoot();
const TASK_PATH = `${ROOT}/.harness/coder-task.md`;

function status(
  content,
  { filePath = TASK_PATH, toolName = "Write", toolInput } = {},
) {
  return checkReportStyle({
    toolName,
    filePath,
    toolInput: toolInput ?? { content },
    repoRoot: ROOT,
  });
}

// ---------------------------------------------------------------------------
// 감시 대상 경로 분류
// ---------------------------------------------------------------------------
test("classifyWatchedPath: watched vs non-watched", () => {
  assert.equal(
    classifyWatchedPath(`${ROOT}/.harness/coder-task.md`, ROOT),
    "harness-task",
  );
  assert.equal(
    classifyWatchedPath(`${ROOT}/.harness/review-task.md`, ROOT),
    "harness-task",
  );
  assert.equal(
    classifyWatchedPath(`${ROOT}/templates/harness-init/x.md`, ROOT),
    "templates",
  );
  assert.equal(
    classifyWatchedPath(
      "D:/문서관리/하네스-관제실/PM/relay/coder-task.md",
      ROOT,
    ),
    "pm-relay-task",
  );
  assert.equal(
    classifyWatchedPath(
      "C:/Users/x/.claude-team/projects/p/memory/note.md",
      ROOT,
    ),
    "memory",
  );
  // non-watched
  assert.equal(
    classifyWatchedPath(`${ROOT}/scripts/check/foo.mjs`, ROOT),
    null,
  );
  assert.equal(classifyWatchedPath(`${ROOT}/.harness/review.md`, ROOT), null); // not a *-task.md
  assert.equal(
    classifyWatchedPath(`${ROOT}/docs/enforcement-v1.md`, ROOT),
    null,
  );
  assert.equal(classifyWatchedPath(undefined, ROOT), null);
});

// ---------------------------------------------------------------------------
// HYK-164: repo-relative(insideRepo) 판정이 절대경로(/pm/relay/, /memory/) 폴백보다
// 먼저 발동해야 한다 -- repo/worktree가 우연히 `.../PM/relay/...` 아래에 체크아웃되어도
// repo 내부 파일은 항상 repo 라벨(harness-task/templates)로 분류되어야 함.
// ---------------------------------------------------------------------------
test("HYK-164 core regression: repo checked out under a .../PM/relay/... path still classifies its own .harness/*-task.md as harness-task, not pm-relay-task", () => {
  const fakeRoot = "D:/문서관리/하네스-관제실/PM/relay/review-wt-hyk164";
  const filePath = `${fakeRoot}/.harness/coder-task.md`;
  assert.equal(classifyWatchedPath(filePath, fakeRoot), "harness-task");
});
test("HYK-164 core regression: repo checked out under .../PM/relay/... still classifies templates/** as templates", () => {
  const fakeRoot = "D:/문서관리/하네스-관제실/PM/relay/review-wt-hyk164";
  const filePath = `${fakeRoot}/templates/harness-init/x.md`;
  assert.equal(classifyWatchedPath(filePath, fakeRoot), "templates");
});
test("HYK-164 fallback preserved: outside-repo absolute PM/relay/*-task.md is still pm-relay-task", () => {
  const fakeRoot = "D:/문서관리/하네스-관제실/CTRL/some-other-repo";
  assert.equal(
    classifyWatchedPath(
      "D:/문서관리/하네스-관제실/PM/relay/pm-task.md",
      fakeRoot,
    ),
    "pm-relay-task",
  );
});
test("HYK-164 fallback preserved: outside-repo absolute /memory/ path is still memory", () => {
  const fakeRoot = "D:/문서관리/하네스-관제실/CTRL/some-other-repo";
  assert.equal(
    classifyWatchedPath(
      "C:/Users/x/.claude-team/projects/p/memory/note.md",
      fakeRoot,
    ),
    "memory",
  );
});
test("HYK-164 Windows path variants: backslashes and mixed case (PM/Relay) still classify correctly", () => {
  const fakeRoot = "D:\\문서관리\\하네스-관제실\\PM\\Relay\\review-wt-hyk164";
  const insidePath = `${fakeRoot}\\.harness\\coder-task.md`;
  assert.equal(classifyWatchedPath(insidePath, fakeRoot), "harness-task");

  const outsideRoot = "D:\\문서관리\\하네스-관제실\\CTRL\\some-other-repo";
  const outsidePath = "D:\\문서관리\\하네스-관제실\\PM\\Relay\\pm-task.md";
  assert.equal(classifyWatchedPath(outsidePath, outsideRoot), "pm-relay-task");
});

// ---------------------------------------------------------------------------
// HYK-164-coder-2 (review-1 반려 수리): root(두 번째 인자) 미지정/이상값 호출에서도
// repo-relative 판정을 시도하지 않고 절대경로 폴백으로 안전하게 내려가야 한다 -- 예외 0.
// ---------------------------------------------------------------------------
test("HYK-164-coder-2 regression: root omitted -- external pm/relay task path still classifies as pm-relay-task, no throw", () => {
  assert.doesNotThrow(() => {
    const r = classifyWatchedPath(
      "D:/문서관리/하네스-관제실/PM/relay/coder-task.md",
      undefined,
    );
    assert.equal(r, "pm-relay-task");
  });
});
test("HYK-164-coder-2 regression: root omitted -- external memory path still classifies as memory, no throw", () => {
  assert.doesNotThrow(() => {
    const r = classifyWatchedPath(
      "C:/Users/x/.claude-team/projects/p/memory/note.md",
      undefined,
    );
    assert.equal(r, "memory");
  });
});
test("HYK-164-coder-2 regression: root omitted -- non-watched path is still null, no throw", () => {
  assert.doesNotThrow(() => {
    const r = classifyWatchedPath(`${ROOT}/scripts/check/foo.mjs`, undefined);
    assert.equal(r, null);
  });
});
test("HYK-164-coder-2 regression: checkReportStyle with root omitted does not throw and returns a normal status", () => {
  const r = checkReportStyle({
    toolName: "Write",
    filePath: "D:/문서관리/하네스-관제실/PM/relay/coder-task.md",
    toolInput: { content: "ordinary task content" },
  });
  assert.equal(r.status, "PASS");
  assert.equal(r.ok, true);
});
test("HYK-164-coder-2 regression: root as empty string / null / number is handled without throw (defined fallback, not fail-open)", () => {
  for (const badRoot of ["", null, 0, 42]) {
    assert.doesNotThrow(
      () => {
        const r = classifyWatchedPath(
          "D:/문서관리/하네스-관제실/PM/relay/coder-task.md",
          badRoot,
        );
        assert.equal(r, "pm-relay-task");
      },
      `root=${JSON.stringify(badRoot)} must not throw`,
    );
  }
});

// ---------------------------------------------------------------------------
// known-bad: 5단 보고 골격 세트 (signature B)
// ---------------------------------------------------------------------------
test("BLOCK: 5-part report skeleton set as headings", () => {
  const r = status(
    "task_id: x\n\n## 결론\n좋음\n\n## 진단\n원인 A\n\n## 정직 한계\n없음\n",
  );
  assert.equal(r.status, "BLOCK");
  assert.equal(r.signature, "B");
});
test("BLOCK: skeleton as bold-numbered items (**1. 결론**)", () => {
  assert.equal(
    status("**1. 결론**\na\n**2. 진단**\nb\n**5. 정직 한계**\nc\n").status,
    "BLOCK",
  );
});
test("BLOCK: skeleton as plain numbered items (1. 결론)", () => {
  assert.equal(status("1. 결론\n2. 진단\n3. 정직 한계\n").status, "BLOCK");
});

// ---------------------------------------------------------------------------
// known-bad: 지침 자체 복사 (signature A)
// ---------------------------------------------------------------------------
test("BLOCK: report-style guide title heading copied", () => {
  const r = status("# 기술 답변 톤\n항상 결론부터 쓴다.\n");
  assert.equal(r.status, "BLOCK");
  assert.equal(r.signature, "A");
});
test("BLOCK: guide slug as a heading", () => {
  assert.equal(status("## orchestrator-report-style\n...\n").status, "BLOCK");
});

// ---------------------------------------------------------------------------
// known-good (계약 §5): "한계" 단어 산문 · 게이트 카드 인용 · 이 태스크 파일 자체
// ---------------------------------------------------------------------------
test("PASS: prose use of 한계/결론/진단 words is not a skeleton", () => {
  assert.equal(
    status("## 계약\n이번 한계는 A다. 결론적으로 진행한다. 진단 결과 양호.\n")
      .status,
    "PASS",
  );
});
test("PASS: only 2 of the 3 skeleton tokens present", () => {
  assert.equal(status("## 결론\nx\n## 진단\ny\n").status, "PASS");
});
test("PASS: a gate-card citation", () => {
  assert.equal(
    status("게이트: RG1·RG2·RG8 준수. 한계: Tier2.\n").status,
    "PASS",
  );
});
test("PASS: a HYK-143-style task file (cites the guide slug/filename + prose skeleton words) is known-good", () => {
  // known-good §5: an HYK-143-family task file references the style guide's *filename* in
  // prose/backticks and even quotes the bare slug in its §2A spec text, AND uses the words
  // 결론/진단/한계 in prose -- none of that is a leak, so it must pass.
  //
  // HYK-143-coder-3 (CI fix): this used to `readFileSync` the live `.harness/coder-task.md`,
  // but `.harness/` is gitignored, so a clean CI checkout hit ENOENT (run 29305800475).
  // The fixture below inlines the exact adversarial known-good properties of that task file
  // (bare-slug backtick, `.md` filename citation, prose skeleton tokens, and a non-guide
  // heading) so the test is environment-independent -- no real file read.
  const taskFileFixture = [
    "task_id: HYK-143-coder-1",
    "게이트: 상시 S1·S3·S4(honesty note)",
    "",
    "# HYK-143 coder-1 — report-style-guard: 보고 형식의 작업 문서 유입 기계 차단",
    "",
    "## 배경",
    "사람 대상 보고 톤 지침(관제실 `orchestrator-report-style.md`)이 도입됨. 이 보고 형식이",
    "워커 태스크 파일로 새어 들어가는 것을 기계로 차단하라는 지시.",
    "",
    "## 계약",
    "2. 차단 시그니처: A. 지침 자체 복사(`기술 답변 톤` 헤딩 또는 `orchestrator-report-style` 문자열),",
    "   B. 5단 보고 골격 세트(`결론`·`진단`·`정직 한계`가 모두 구조 항목일 때만).",
    "   ('한계'·'결론' 단어의 일반 산문 사용은 통과 — known-good로 증명.) 결론적으로 진단 결과 양호.",
    "",
    "## 상시",
    "이번 한계는 Tier2. push·PR·커밋 금지.",
    "",
  ].join("\n");
  const r = status(taskFileFixture);
  assert.equal(
    r.status,
    "PASS",
    `an HYK-143-style task file must be known-good, got: ${r.reason}`,
  );
});
test("PASS: a task merely naming orchestrator-report-style.md (filename citation) is not a copy", () => {
  assert.equal(
    status(
      "배경: 관제실 `orchestrator-report-style.md` 지침 도입됨. 결론 단어는 여기 산문.\n",
    ).status,
    "PASS",
  );
});

// ---------------------------------------------------------------------------
// UNJUDGABLE / SKIP
// ---------------------------------------------------------------------------
test("UNJUDGABLE: watched path but no string content (fail-open)", () => {
  const r = checkReportStyle({
    toolName: "Write",
    filePath: TASK_PATH,
    toolInput: {},
    repoRoot: ROOT,
  });
  assert.equal(r.status, "UNJUDGABLE");
  assert.equal(r.ok, true);
});
test("UNJUDGABLE: no file path (fail-open)", () => {
  const r = checkReportStyle({
    toolName: "Write",
    filePath: undefined,
    toolInput: { content: "# 기술 답변 톤" },
    repoRoot: ROOT,
  });
  assert.equal(r.status, "UNJUDGABLE");
  assert.equal(r.ok, true);
});
test("SKIP: non-watched path is never inspected (even with a skeleton)", () => {
  const r = status("## 결론\n## 진단\n## 정직 한계\n", {
    filePath: `${ROOT}/scripts/check/x.mjs`,
  });
  assert.equal(r.status, "SKIP");
});
test("SKIP: non-write tool", () => {
  assert.equal(
    checkReportStyle({
      toolName: "Read",
      filePath: TASK_PATH,
      toolInput: {},
      repoRoot: ROOT,
    }).status,
    "SKIP",
  );
});
test("Edit tool uses new_string, not content", () => {
  const r = checkReportStyle({
    toolName: "Edit",
    filePath: TASK_PATH,
    toolInput: { new_string: "## 결론\n## 진단\n## 정직 한계\n" },
    repoRoot: ROOT,
  });
  assert.equal(r.status, "BLOCK");
});

// ---------------------------------------------------------------------------
// signature helpers directly
// ---------------------------------------------------------------------------
test("matchSignatureA/B helpers", () => {
  assert.equal(matchSignatureA("# 기술 답변 톤\n").matched, true);
  assert.equal(
    matchSignatureA("`orchestrator-report-style` 를 언급만 함").matched,
    false,
  ); // prose/backtick citation, not a heading
  assert.equal(
    matchSignatureB("## 결론\n## 진단\n## 정직 한계\n").matched,
    true,
  );
  assert.equal(matchSignatureB("## 결론\n## 진단\n").matched, false);
});

// ---------------------------------------------------------------------------
// selfcheck manifest 자기 등재 (HYK-133 R5 전례): 이 체커가 자신의 매니페스트 등재를
// 자기 테스트로 검증한다.
// ---------------------------------------------------------------------------
test("self-registration: report-style-guard is listed in enforcement-inventory.json with matching script+test", () => {
  const manifest = JSON.parse(
    readFileSync(
      join(ROOT, "scripts", "check", "enforcement-inventory.json"),
      "utf8",
    ),
  );
  const entry = manifest.checks.find((c) => c.id === "report-style-guard");
  assert.ok(
    entry,
    "report-style-guard must be registered in enforcement-inventory.json",
  );
  assert.equal(entry.script, "scripts/check/report-style-guard.mjs");
  assert.equal(entry.test, "scripts/check/report-style-guard.test.mjs");
});

// ---------------------------------------------------------------------------
// HYK-512 slice 1 (shadow): the entry point computes a new location+identity
// verdict AFTER the old verdict is final and records only divergences, and only
// when HARNESS_PATH_SHADOW_LOG is set. Real CLI, synthetic repo + synthetic log.
// ---------------------------------------------------------------------------
const STYLE_GUARD_CLI = fileURLToPath(
  new URL("./report-style-guard.mjs", import.meta.url),
);
const SHADOW_ENV = "HARNESS_PATH_SHADOW_LOG";
const LEAK_CONTENT = "## 기술 답변 톤\n본문\n";

function styleShadowRun({ dir, filePath, log }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env[SHADOW_ENV];
  if (log !== undefined) env[SHADOW_ENV] = log;
  const r = spawnSync(process.execPath, [STYLE_GUARD_CLI], {
    cwd: dir,
    input: JSON.stringify({
      tool_name: "Write",
      tool_input: { file_path: filePath, content: LEAK_CONTENT },
    }),
    encoding: "utf8",
    env,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function withStyleShadowRepo(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "style-guard-shadow-")));
  const logDir = realpathSync(
    mkdtempSync(join(tmpdir(), "style-guard-shadowlog-")),
  );
  try {
    mkdirSync(join(dir, "templates"), { recursive: true });
    return fn(dir, join(logDir, "shadow.jsonl"), logDir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(logDir, { recursive: true, force: true });
  }
}

const styleShadowLines = (log) =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

// HYK-512 2c: the cell this one used to be ("old not watched, exit 0, ONE line
// old=allow new=deny", slice 1) is the very spelling 2c now closes: the hook itself
// reads the real location of a spelling the letters call "not watched", so
// old = new = deny and the shadow has nothing left to record (the same turn 2b took
// for its S1 / S5).
test("(S1) shadow (2c): a leading-space spelling of a templates/ file with the style heading -> checked by its real location (exit 2, signature A), same bytes with the shadow on or off, and NO line (old = new = deny)", () => {
  withStyleShadowRepo((dir, log) => {
    const filePath = ` ${dir}/templates/x.md`;
    const base = styleShadowRun({ dir, filePath });
    const withLog = styleShadowRun({ dir, filePath, log });
    assert.equal(base.status, 2);
    assert.equal(base.stdout, "");
    assert.match(base.stderr, /leaking into templates path/);
    assert.match(
      base.stderr,
      /HYK-512 2c: the letters call .* not watched, but it is another spelling of a watched templates path \(inside\)/,
    );
    assert.deepEqual(
      withLog,
      base,
      "exit code, stdout and stderr identical with the shadow on",
    );
    assert.deepEqual(styleShadowLines(log), []);
  });
});

test("(S2) shadow: env unset or empty -> no log file and the same verdict", () => {
  withStyleShadowRepo((dir, log) => {
    const filePath = ` ${dir}/templates/x.md`;
    const unset = styleShadowRun({ dir, filePath });
    const empty = styleShadowRun({ dir, filePath, log: "" });
    assert.deepEqual(empty, unset);
    assert.equal(existsSync(log), false);
  });
});

test("(S3) shadow: same verdict (plain path, style heading -> BLOCK both) -> exit 2 unchanged and NO line", () => {
  withStyleShadowRepo((dir, log) => {
    const filePath = `${dir}/templates/x.md`;
    const base = styleShadowRun({ dir, filePath });
    const withLog = styleShadowRun({ dir, filePath, log });
    assert.equal(base.status, 2);
    assert.deepEqual(withLog, base);
    assert.equal(existsSync(log), false);
  });
});

test("(S4) shadow: an unusable log path cannot change the hook result", () => {
  withStyleShadowRepo((dir, log, logDir) => {
    const filePath = ` ${dir}/templates/x.md`;
    const base = styleShadowRun({ dir, filePath });
    assert.deepEqual(styleShadowRun({ dir, filePath, log: logDir }), base);
    assert.deepEqual(
      styleShadowRun({
        dir,
        filePath,
        log: join(logDir, "no", "dir", "s.jsonl"),
      }),
      base,
    );
  });
});

// HYK-512 2c: with the location judgement gone (path-identity.mjs missing or broken,
// or role-guard.mjs -- the shared reader -- missing) the hook still loads, and a
// spelling the letters call "not watched" is judged as "unknown location": the
// content check runs (signature A -> exit 2 with `unknown-location:module-unavailable`),
// it is neither let through unchecked nor refused for the location alone. The shadow
// log stays empty either way (it only records a divergence).
test("(S5) shadow (2c): a missing or broken path-identity.mjs / role-guard.mjs next to the hook -> the spelling is content-checked as an unknown location (exit 2 for the style heading, module-unavailable), never let through unchecked; no log line", () => {
  withStyleShadowRepo((dir, log) => {
    const filePath = ` ${dir}/templates/x.md`;
    const bodies = [
      null,
      "export const x = ;",
      "throw new Error('boom at load');",
    ];
    for (const withRoleGuard of [false, true]) {
      for (const body of bodies) {
        const sandbox = realpathSync(
          mkdtempSync(join(tmpdir(), "style-guard-broken-")),
        );
        try {
          const sc = join(sandbox, "scripts", "check");
          mkdirSync(sc, { recursive: true });
          const copies = ["report-style-guard.mjs", "path-normalize.mjs"];
          if (withRoleGuard) copies.push("role-guard.mjs", "packet-gate.mjs");
          for (const f of copies) {
            copyFileSync(join(dirname(STYLE_GUARD_CLI), f), join(sc, f));
          }
          if (body !== null) writeFileSync(join(sc, "path-identity.mjs"), body);
          const env = {
            ...process.env,
            GIT_CEILING_DIRECTORIES: join(dir, ".."),
            [SHADOW_ENV]: log,
          };
          const run = (content) =>
            spawnSync(process.execPath, [join(sc, "report-style-guard.mjs")], {
              cwd: dir,
              input: JSON.stringify({
                tool_name: "Write",
                tool_input: { file_path: filePath, content },
              }),
              encoding: "utf8",
              env,
            });
          const label = `roleGuard=${withRoleGuard} body=${String(body)}`;
          const leak = run(LEAK_CONTENT);
          assert.equal(leak.status, 2, label);
          assert.equal(leak.stdout, "", label);
          assert.match(
            leak.stderr,
            /unknown-location:module-unavailable/,
            label,
          );
          const plain = run("an ordinary note\n");
          assert.equal(plain.status, 0, label);
          assert.equal(withoutGitNoise(plain.stderr), "", label);
          assert.equal(existsSync(log), false, label);
        } finally {
          rmSync(sandbox, { recursive: true, force: true });
        }
      }
    }
  });
});

// ===========================================================================
// HYK-512 slice 2c (ENFORCE; owner ruling 1020 section 7-2): the hook no longer
// trusts the letters of the path when they say "not a watched work document". The
// real location is read by the SAME judgement role-guard 2a / 2a-2 and
// done-line-write-guard 2b use (role-guard.mjs resolveOutside / dotDotFolds /
// unlocalCause, path-identity resolveForEnforce behind the same 200 ms budget):
//   * the real location IS a watched work document (inside the repo, the same file
//     by dev+ino as a task file, or outside the repo as a `PM/relay/*-task.md` drop
//     or a `/memory/` folder) -> the content check as it is today (signatures A, B);
//   * the real location is NOT KNOWN (remote, unresolvable, non-canonical, the time
//     budget, an unavailable judgement, a fold the text does not fix) -> the SAME
//     content check (never a refusal for the location alone);
//   * the location is known and not watched -> the old SKIP, word for word.
// A path the letters call watched keeps the old verdict and the old words (the
// resolver is not even asked). The cells run over an in-memory fake Windows volume
// injected through `identityOptions` (platform 'win32', statFn, realpathFn,
// hostNames), so the Windows spellings run on every OS (no skipped cell on Linux /
// Node 20); the real-hook cells use a synthetic temp repo and real hard links.
// Every expected value is written by hand; the fake volume has no drive of a real
// user (the abs-path-literal-guard has nothing to flag).
// ===========================================================================
const winPath = (...parts) => parts.join("\\");
const LONG_HEAD = String.raw`\\?\ `.trim();
const DEV_HEAD = String.raw`\\.\ `.trim();
const W_ROOT_WIN = winPath("C:", "work", "repo");
const W_ROOT = W_ROOT_WIN.replace(/\\/g, "/");
const W_SCRATCH = winPath("C:", "scratch");
const W_CTL = winPath("C:", "ctl");
const W_HOME = winPath("C:", "home");
const W_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "myhost"]);
const W_TASK_TAIL = winPath("work", "repo", ".harness", "coder-task.md");

const err2c = (code) => Object.assign(new Error(code), { code });

// A tiny fake Windows volume (same idea as the role-guard 2a / done-line 2b cells):
// files = [{ p, ino? }] (folders are implied), shorts = 8.3 name -> long name,
// links = junction ("from" -> "to").
function makeVolume2c({ files, shorts = {}, links = {} }) {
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
    if (raw.startsWith("\\")) throw err2c("ENOENT");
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
    if (!node) throw err2c("ENOENT");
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

function volume2c() {
  return makeVolume2c({
    files: [
      { p: winPath(W_ROOT_WIN, ".harness", "coder-task.md"), ino: 201n },
      { p: winPath(W_ROOT_WIN, ".harness", "review-task.md"), ino: 202n },
      { p: winPath(W_ROOT_WIN, ".harness", "verify-task.md"), ino: 203n },
      { p: winPath(W_ROOT_WIN, ".harness", "coder.md"), ino: 206n },
      { p: winPath(W_ROOT_WIN, "hard-task.md"), ino: 201n },
      {
        p: winPath(W_ROOT_WIN, "templates", "harness-init", "x.md"),
        ino: 210n,
      },
      { p: winPath(W_ROOT_WIN, "scripts", "check", "x.mjs"), ino: 208n },
      { p: winPath(W_SCRATCH, "note.md"), ino: 301n },
      { p: winPath(W_SCRATCH, "hard-task.md"), ino: 201n },
      { p: winPath(W_CTL, "PM", "relay", "pm-task.md"), ino: 401n },
      { p: winPath(W_CTL, "notes", "plain.md"), ino: 403n },
      { p: winPath(W_HOME, "p", "memory", "note.md"), ino: 501n },
      { p: winPath(W_HOME, "p", "other", "plain.md"), ino: 502n },
    ],
    shorts: { "repo~1": "repo", "rela~1": "relay", "memdir~1": "memory" },
    links: { [winPath(W_SCRATCH, "jx")]: W_ROOT_WIN },
  });
}

function opts2c(vol) {
  return {
    platform: "win32",
    statFn: vol.statFn,
    realpathFn: vol.realpathFn,
    hostNames: W_HOSTS,
    home: W_HOME,
  };
}

const A_TEXT = "## 기술 답변 톤\n본문\n";
const B_TEXT = "## 결론\n## 진단\n## 정직 한계\n";
const NONE_TEXT = "an ordinary work note\n";

function check2c(spelling, content, extra = {}) {
  const vol = extra.volume ?? volume2c();
  const tool = extra.tool ?? "Write";
  const toolInput =
    extra.toolInput ??
    (tool === "Edit" ? { new_string: content } : { content });
  const r = checkReportStyle({
    toolName: tool,
    filePath: spelling,
    toolInput,
    repoRoot: extra.repoRoot === undefined ? W_ROOT : extra.repoRoot,
    identity: extra.identity,
    identityOptions: { ...opts2c(vol), ...extra.identityOptions },
  });
  return { r, vol };
}

// the old sentences, written out by hand (what 5ea7562 said for a watched path)
const oldBlockA = (label, p) =>
  `report-style-guard: BLOCK -- report-tone style guide leaking into ${label} path '${p}' (signature A: report-style-guide heading copied at line 1: ## 기술 답변 톤)`;
const oldBlockB = (label, p) =>
  `report-style-guard: BLOCK -- report skeleton leaking into ${label} path '${p}' (signature B: 5-part report skeleton set present as structural items: 결론@L1, 진단@L2, 정직 한계@L3)`;
const oldPass = (label, p) =>
  `report-style-guard: PASS -- ${label} path '${p}' carries no report-style signature`;
const oldSkip = (p) =>
  `report-style-guard: '${p}' is not a watched work-document path; not checked`;

// [name, spelling the letters call "not watched", real classification, `why`]. Every
// one of these was an old SKIP (5ea7562) -- a style heading written through it went
// through unchecked.
const REAL_FORMS_2C = [
  [
    "8.3 repo folder (coder task file)",
    winPath("C:", "work", "REPO~1", ".harness", "coder-task.md"),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "8.3 repo folder (review task file)",
    winPath("C:", "work", "REPO~1", ".harness", "review-task.md"),
    "harness-task",
    "member:.harness/review-task.md",
  ],
  [
    "8.3 repo folder (templates)",
    winPath("C:", "work", "REPO~1", "templates", "harness-init", "x.md"),
    "templates",
    "inside",
  ],
  [
    "\\\\?\\ prefix",
    `${LONG_HEAD}${winPath("C:", W_TASK_TAIL)}`,
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "\\\\.\\ prefix",
    `${DEV_HEAD}${winPath("C:", W_TASK_TAIL)}`,
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "\\\\?\\ prefix + 8.3 (verify task file)",
    `${LONG_HEAD}${winPath("C:", "work", "REPO~1", ".harness", "verify-task.md")}`,
    "harness-task",
    "member:.harness/verify-task.md",
  ],
  [
    "UNC localhost",
    winPath("", "", "localhost", "C$", W_TASK_TAIL),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "UNC 127.0.0.1",
    winPath("", "", "127.0.0.1", "C$", W_TASK_TAIL),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "leading space",
    ` ${winPath("C:", W_TASK_TAIL)}`,
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "trailing space",
    `${winPath("C:", W_TASK_TAIL)} `,
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "stream ::$DATA",
    `${winPath("C:", W_TASK_TAIL)}::$DATA`,
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "hard link in the repo root",
    winPath(W_ROOT_WIN, "hard-task.md"),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "hard link outside the repo",
    winPath(W_SCRATCH, "hard-task.md"),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "junction alias",
    winPath(W_SCRATCH, "jx", ".harness", "coder-task.md"),
    "harness-task",
    "member:.harness/coder-task.md",
  ],
  [
    "memory folder by its 8.3 name",
    winPath(W_HOME, "p", "MEMDIR~1", "note.md"),
    "memory",
    "outside",
  ],
  [
    "memory folder by 8.3 name + \\\\?\\ prefix",
    `${LONG_HEAD}${winPath(W_HOME, "p", "memdir~1", "note.md")}`,
    "memory",
    "outside",
  ],
  [
    "PM/relay task drop by the 8.3 name of relay",
    winPath(W_CTL, "PM", "RELA~1", "pm-task.md"),
    "pm-relay-task",
    "outside",
  ],
  [
    "dot-dot UNC 127 -> localhost",
    winPath(String.raw`\\.\UNC\127.0.0.1\C$\..\..\localhost\C$`, W_TASK_TAIL),
    "harness-task",
    "member:.harness/coder-task.md, dot-dot",
  ],
  [
    "dot-dot UNC localhost -> localhost",
    winPath(String.raw`\\.\UNC\localhost\C$\..\..\localhost\C$`, W_TASK_TAIL),
    "harness-task",
    "member:.harness/coder-task.md, dot-dot",
  ],
  [
    "dot-dot \\\\?\\C:\\..\\UNC",
    winPath(String.raw`\\?\C:\..\UNC\localhost\C$`, W_TASK_TAIL),
    "harness-task",
    "member:.harness/coder-task.md, dot-dot",
  ],
];

const wordsReal = (p, label, why) =>
  ` -- HYK-512 2c: the letters call '${p}' not watched, but it is another spelling of a watched ${label} path (${why})`;
const wordsUnknown = (p, cause) =>
  ` -- HYK-512 2c: the letters call '${p}' not watched and its real location is not known (unknown-location:${cause}); the content is checked as for a watched path`;

for (const [name, spelling, label, why] of REAL_FORMS_2C) {
  test(`(2c-real) ${name}: the letters say not watched, the real location is ${label} (${why}) -> signature A and B BLOCK with the old sentence + the 2c words; no signature PASS`, () => {
    const words = wordsReal(spelling, label, why);
    const a = check2c(spelling, A_TEXT).r;
    assert.equal(a.status, "BLOCK");
    assert.equal(a.ok, false);
    assert.equal(a.signature, "A");
    assert.equal(a.reason, `${oldBlockA(label, spelling)}${words}`);
    const b = check2c(spelling, B_TEXT).r;
    assert.equal(b.status, "BLOCK");
    assert.equal(b.signature, "B");
    assert.equal(b.reason, `${oldBlockB(label, spelling)}${words}`);
    const none = check2c(spelling, NONE_TEXT).r;
    assert.equal(none.status, "PASS");
    assert.equal(none.ok, true);
    assert.equal(none.reason, `${oldPass(label, spelling)}${words}`);
  });
}

// [name, spelling, cause]: the location cannot be read -> unknown-location:<cause>.
const UNKNOWN_FORMS_2C = [
  [
    "remote UNC host",
    winPath("", "", "fileserver", "share", "sub", "x.md"),
    "remote:unc-remote",
  ],
  ["driveless", winPath("", "work", "repo", "x.md"), "unresolvable:driveless"],
  [
    "trailing-dot folder that is not there",
    winPath("C:", "work", "repo.", "x.md"),
    "noncanonical:trailing-dot-space",
  ],
  [
    "stream of an outside file",
    `${winPath(W_SCRATCH, "note.md")}::$DATA`,
    "noncanonical:colon",
  ],
  ["tilde of another user", String.raw`~other\x.md`, "unresolvable:tilde-user"],
  [
    "dot-dot fold the text does not fix",
    winPath(String.raw`\??\C:\..\UNC\localhost\C$`, W_TASK_TAIL),
    "dot-dot:fold-unknown",
  ],
];

for (const [name, spelling, cause] of UNKNOWN_FORMS_2C) {
  test(`(2c-unknown) ${name}: the real location is not known (${cause}) -> the content check as for a watched path: signature A and B BLOCK, no signature PASS -- never a refusal for the location alone`, () => {
    const words = wordsUnknown(spelling, cause);
    const a = check2c(spelling, A_TEXT).r;
    assert.equal(a.status, "BLOCK");
    assert.equal(a.signature, "A");
    assert.equal(
      a.reason,
      `${oldBlockA("unknown-location", spelling)}${words}`,
    );
    const b = check2c(spelling, B_TEXT).r;
    assert.equal(b.status, "BLOCK");
    assert.equal(b.signature, "B");
    assert.equal(
      b.reason,
      `${oldBlockB("unknown-location", spelling)}${words}`,
    );
    const none = check2c(spelling, NONE_TEXT).r;
    assert.equal(none.status, "PASS");
    assert.equal(none.ok, true);
    assert.equal(
      none.reason,
      `${oldPass("unknown-location", spelling)}${words}`,
    );
  });
}

// What stands in for "the judgement is not there / does not answer": the same
// "unknown location", whatever the way it fails.
const UNAVAILABLE_2C = [
  [
    "a path-identity without resolveForEnforce",
    { identity: {} },
    "module-unavailable",
  ],
  [
    "a resolver that throws",
    {
      identity: {
        resolveForEnforce() {
          throw new Error("boom");
        },
      },
    },
    "module-unavailable",
  ],
  [
    "a resolver that answers a number",
    { identity: { resolveForEnforce: () => 42 } },
    "module-unavailable",
  ],
  [
    "a clock that runs over the 200 ms budget",
    (() => {
      let t = 0;
      return { identityOptions: { clock: () => (t += 1000) } };
    })(),
    "timeout",
  ],
  [
    "a resolver whose answer has no `outside` field for a local candidate",
    {
      identity: {
        resolveForEnforce: () => ({
          inside: [],
          anyLocal: true,
          unlocal: null,
          timedOut: false,
          ms: 0,
        }),
      },
    },
    "outside-unavailable",
  ],
];

for (const [name, extra, cause] of UNAVAILABLE_2C) {
  test(`(2c-unavailable) ${name}: the location is not known (${cause}) -> content check (A BLOCK, none PASS), words say unknown-location:${cause}`, () => {
    const spelling = winPath(W_SCRATCH, "note.md");
    const words = wordsUnknown(spelling, cause);
    const a = check2c(spelling, A_TEXT, extra).r;
    assert.equal(a.status, "BLOCK");
    assert.equal(
      a.reason,
      `${oldBlockA("unknown-location", spelling)}${words}`,
    );
    const none = check2c(spelling, NONE_TEXT, extra).r;
    assert.equal(none.status, "PASS");
    assert.equal(
      none.reason,
      `${oldPass("unknown-location", spelling)}${words}`,
    );
  });
}

// A location that IS known and is not a watched work document keeps the old SKIP,
// whatever the text says (signature A, B or none): the old words, byte for byte.
const KNOWN_OUTSIDE_2C = [
  ["a file outside the repo", winPath(W_SCRATCH, "note.md")],
  [
    "a control-room file that is not a task drop",
    winPath(W_CTL, "notes", "plain.md"),
  ],
  [
    "a folder next to the memory folder",
    winPath(W_HOME, "p", "other", "plain.md"),
  ],
  [
    "a plain repo file by its 8.3 repo folder",
    winPath("C:", "work", "REPO~1", "scripts", "check", "x.mjs"),
  ],
  [
    "the result file coder.md by its 8.3 repo folder (not a task file)",
    winPath("C:", "work", "REPO~1", ".harness", "coder.md"),
  ],
  [
    "a plain repo file with the \\\\?\\ prefix",
    `${LONG_HEAD}${winPath(W_ROOT_WIN, "scripts", "check", "x.mjs")}`,
  ],
  [
    "a plain repo file, plain spelling",
    winPath(W_ROOT_WIN, "scripts", "check", "x.mjs"),
  ],
];

for (const [name, spelling] of KNOWN_OUTSIDE_2C) {
  test(`(2c-skip) ${name}: the location is known and not watched -> SKIP with the old words, for a style heading, a skeleton and a plain text alike`, () => {
    for (const text of [A_TEXT, B_TEXT, NONE_TEXT]) {
      const r = check2c(spelling, text).r;
      assert.deepEqual(r, {
        status: "SKIP",
        ok: true,
        reason: oldSkip(spelling),
      });
    }
  });
}

// A path the letters call watched is never looked up: the verdict and the words are
// the old ones, and the resolver is not asked even once.
const LETTER_FORMS_2C = [
  ["harness-task", `${W_ROOT}/.harness/coder-task.md`],
  ["templates", `${W_ROOT}/templates/harness-init/x.md`],
  ["pm-relay-task", `${W_CTL.replace(/\\/g, "/")}/PM/relay/pm-task.md`],
  ["memory", `${W_HOME.replace(/\\/g, "/")}/p/memory/note.md`],
];

for (const [label, spelling] of LETTER_FORMS_2C) {
  test(`(2c-letters) ${label}: a path the letters call watched keeps the old verdict and the old words, byte for byte, and the location judgement is not asked`, () => {
    let asked = 0;
    const identity = {
      resolveForEnforce() {
        asked += 1;
        return null;
      },
    };
    const a = check2c(spelling, A_TEXT, { identity }).r;
    assert.deepEqual(a, {
      status: "BLOCK",
      ok: false,
      signature: "A",
      reason: oldBlockA(label, spelling),
    });
    const b = check2c(spelling, B_TEXT, { identity }).r;
    assert.deepEqual(b, {
      status: "BLOCK",
      ok: false,
      signature: "B",
      reason: oldBlockB(label, spelling),
    });
    assert.deepEqual(check2c(spelling, NONE_TEXT, { identity }).r, {
      status: "PASS",
      ok: true,
      reason: oldPass(label, spelling),
    });
    assert.deepEqual(
      check2c(spelling, NONE_TEXT, { identity, toolInput: {} }).r,
      {
        status: "UNJUDGABLE",
        ok: true,
        reason: `report-style-guard: UNJUDGABLE -- watched path (${label}) but no string content on tool_input (fail-open)`,
      },
    );
    assert.equal(asked, 0);
  });
}

test("(2c-tools) the four write tools: Write / Edit / NotebookEdit read the text (content or new_string); MultiEdit (no string content) is UNJUDGABLE -- fail-open, as before -- for a real watched location and an unknown one, and SKIP for a known place", () => {
  const alias = winPath("C:", "work", "REPO~1", ".harness", "coder-task.md");
  const words = wordsReal(
    alias,
    "harness-task",
    "member:.harness/coder-task.md",
  );
  for (const tool of ["Write", "Edit", "NotebookEdit"]) {
    const r = check2c(alias, A_TEXT, { tool }).r;
    assert.equal(r.status, "BLOCK", tool);
    assert.equal(r.reason, `${oldBlockA("harness-task", alias)}${words}`, tool);
  }
  const multi = { edits: [{ old_string: "a", new_string: A_TEXT }] };
  const realMulti = check2c(alias, "", {
    tool: "MultiEdit",
    toolInput: multi,
  }).r;
  assert.deepEqual(realMulti, {
    status: "UNJUDGABLE",
    ok: true,
    reason: `report-style-guard: UNJUDGABLE -- watched path (harness-task) but no string content on tool_input (fail-open)${words}`,
  });
  const remote = winPath("", "", "fileserver", "share", "x.md");
  const unknownMulti = check2c(remote, "", {
    tool: "MultiEdit",
    toolInput: multi,
  }).r;
  assert.deepEqual(unknownMulti, {
    status: "UNJUDGABLE",
    ok: true,
    reason: `report-style-guard: UNJUDGABLE -- watched path (unknown-location) but no string content on tool_input (fail-open)${wordsUnknown(remote, "remote:unc-remote")}`,
  });
  const plain = winPath(W_SCRATCH, "note.md");
  assert.deepEqual(
    check2c(plain, "", { tool: "MultiEdit", toolInput: multi }).r,
    {
      status: "SKIP",
      ok: true,
      reason: oldSkip(plain),
    },
  );
  // a tool that is not a write is never looked up
  const readVol = volume2c();
  assert.deepEqual(
    check2c(alias, A_TEXT, { tool: "Read", volume: readVol }).r,
    {
      status: "SKIP",
      ok: true,
      reason: "report-style-guard: tool 'Read' is not a write; not checked",
    },
  );
  assert.deepEqual(readVol.calls, []);
});

test("(2c-no-path) no file path is UNJUDGABLE (fail-open) as before and nothing is looked up", () => {
  const vol = volume2c();
  const r = check2c(undefined, A_TEXT, { volume: vol }).r;
  assert.deepEqual(r, {
    status: "UNJUDGABLE",
    ok: true,
    reason: "report-style-guard: UNJUDGABLE -- no file path (fail-open)",
  });
  assert.deepEqual(vol.calls, []);
});

test("(2c-root) the repo root as the hook passes it, in the other spelling (backslashes, lower case): the same real classification", () => {
  const alias = winPath("C:", "work", "REPO~1", ".harness", "coder-task.md");
  for (const repoRoot of [W_ROOT_WIN, W_ROOT.toLowerCase()]) {
    const r = check2c(alias, A_TEXT, { repoRoot }).r;
    assert.equal(r.status, "BLOCK", repoRoot);
    assert.match(r.reason, /another spelling of a watched harness-task path/);
  }
});

// ---------------------------------------------------------------------------
// the real hook, a synthetic repo, real hard links (no Windows spelling is faked
// here; the cells above carry those on every OS)
// ---------------------------------------------------------------------------
function withRepo2c(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "style-guard-2c-")));
  const other = realpathSync(
    mkdtempSync(join(tmpdir(), "style-guard-2c-out-")),
  );
  try {
    mkdirSync(join(dir, ".harness"), { recursive: true });
    mkdirSync(join(dir, "templates"), { recursive: true });
    writeFileSync(join(dir, ".harness", "coder-task.md"), "task\n");
    return fn(dir, other);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
}

// git's own complaint when the synthetic repo is not a git repository (the hook
// asks `git rev-parse` for its root and falls back to the working folder): not the
// hook's words, and the same before and after 2c.
const withoutGitNoise = (stderr) =>
  stderr.replace(/^fatal: not a git repository[^\n]*\n/, "");

function hook2c(dir, filePath, content) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env[SHADOW_ENV];
  const r = spawnSync(process.execPath, [STYLE_GUARD_CLI], {
    cwd: dir,
    input: JSON.stringify({
      tool_name: "Write",
      tool_input: { file_path: filePath, content },
    }),
    encoding: "utf8",
    env,
  });
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: withoutGitNoise(r.stderr),
  };
}

test("(2c-cli-hardlink) the real hook: a hard link of the task file (inside the repo, and in another folder) is the task file whatever its name -> exit 2 for the style heading, exit 0 and silence without it", () => {
  withRepo2c((dir, other) => {
    const inRepo = join(dir, "alias-task.md");
    const outside = join(other, "alias-task.md");
    linkSync(join(dir, ".harness", "coder-task.md"), inRepo);
    linkSync(join(dir, ".harness", "coder-task.md"), outside);
    for (const p of [inRepo, outside]) {
      const bad = hook2c(dir, p, A_TEXT);
      assert.equal(bad.status, 2, p);
      assert.equal(bad.stdout, "", p);
      assert.equal(
        bad.stderr,
        `${oldBlockA("harness-task", p)}${wordsReal(p, "harness-task", "member:.harness/coder-task.md")}\n`,
        p,
      );
      const good = hook2c(dir, p, NONE_TEXT);
      assert.deepEqual(good, { status: 0, stdout: "", stderr: "" }, p);
    }
  });
});

test("(2c-cli-skip) the real hook: a plain file (inside the repo, outside it, a path that is not there) is a known place that is not watched -> exit 0 and silence even for the style heading", () => {
  withRepo2c((dir, other) => {
    writeFileSync(join(dir, "plain.md"), "x\n");
    writeFileSync(join(other, "plain.md"), "x\n");
    for (const p of [
      join(dir, "plain.md"),
      join(other, "plain.md"),
      join(other, "not-there", "new.md"),
    ]) {
      assert.deepEqual(
        hook2c(dir, p, A_TEXT),
        { status: 0, stdout: "", stderr: "" },
        p,
      );
    }
  });
});

test("(2c-cli-letters) the real hook: the plain spelling of the task file (watched by the letters) says exactly the old words, nothing of 2c", () => {
  withRepo2c((dir) => {
    const p = `${dir}/.harness/coder-task.md`;
    const r = hook2c(dir, p, A_TEXT);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `${oldBlockA("harness-task", p)}\n`);
  });
});

// ---------------------------------------------------------------------------
// HYK-512 2c repair round 2 (review round 1, P1): the SECOND (dot-dot) reading was
// not pinned by any cell. Two cells, written the way role-guard 2a-2 pins the same
// two branches ((2a2-6), (2a2-8)); they use the injected platform / volume /
// resolver of the cells above, so they run the same on every OS, with no real
// clock, no real disk and no real drive.
// ---------------------------------------------------------------------------
test("(2c-dotdot-unknown) the second (dot-dot) reading cannot place the folded text -> the location is unknown: another PC (never asked), a drive that is not there -> signature A BLOCK (the hook's exit 2) and no signature PASS (exit 0), words say unknown-location:dot-dot:<why> -- never SKIP as a known place", () => {
  const rows = [
    [
      "another PC",
      String.raw`\\.\UNC\localhost\C$\..\..\fileserver\share\x.md`,
      "dot-dot:remote:unc-remote",
    ],
    [
      "a drive that is not there",
      String.raw`\\.\UNC\localhost\C$\..\..\localhost\Q$\data\y.md`,
      "dot-dot:unresolvable:ENOENT",
    ],
  ];
  for (const [name, spelling, cause] of rows) {
    const words = wordsUnknown(spelling, cause);
    const vol = volume2c();
    // the resolver's 200 ms budget runs on an injected clock that never moves
    const extra = { volume: vol, identityOptions: { clock: () => 0 } };
    const a = check2c(spelling, A_TEXT, extra).r;
    assert.equal(a.status, "BLOCK", name);
    assert.equal(a.ok, false, name);
    assert.equal(a.signature, "A", name);
    assert.equal(
      a.reason,
      `${oldBlockA("unknown-location", spelling)}${words}`,
      name,
    );
    assert.ok(a.reason.includes("unknown-location:dot-dot:"), a.reason);
    const none = check2c(spelling, NONE_TEXT, extra).r;
    assert.equal(none.status, "PASS", name);
    assert.equal(none.ok, true, name);
    assert.equal(
      none.reason,
      `${oldPass("unknown-location", spelling)}${words}`,
      name,
    );
    assert.ok(
      vol.calls.every((c) => !/[\\/]{2}fileserver/i.test(c)),
      `${name}: a remote host is never asked: ${vol.calls.join(" | ")}`,
    );
  }
});

test("(2c-dotdot-budget) the second (dot-dot) reading is handed the budget that is LEFT (200 minus what the first reading used; a third reading, 200 minus both), and one that runs out of time is an unknown location (timeout) -> content check (A BLOCK, none PASS)", () => {
  const answer = (ms, timedOut = false) => ({
    inside: [],
    outside: [],
    anyLocal: true,
    unlocal: null,
    timedOut,
    ms,
  });
  // a fresh stand-in resolver per check (it answers from `answers`, in order)
  const run = (spelling, answers) => {
    const once = (content) => {
      const seen = [];
      const budgets = [];
      const identity = {
        resolveForEnforce(raw, o) {
          seen.push(raw);
          budgets.push(o.budgetMs);
          return answers[seen.length - 1];
        },
      };
      const extra = { identity, identityOptions: { budgetMs: 200 } };
      return { seen, budgets, r: check2c(spelling, content, extra).r };
    };
    const first = once(A_TEXT);
    return {
      seen: first.seen,
      budgets: first.budgets,
      a: first.r,
      none: once(NONE_TEXT).r,
    };
  };
  const spelling = String.raw`\\.\UNC\localhost\C$\..\..\localhost\C$\work\repo\x.md`;
  const folded = String.raw`\\.\UNC\localhost\C$\work\repo\x.md`;
  const words = wordsUnknown(spelling, "timeout");
  // one folded text: the first reading used 150 ms, the second is handed 200 - 150
  const one = run(spelling, [answer(150), answer(60, true)]);
  assert.deepEqual(one.seen.slice(0, 2), [spelling, folded]);
  assert.deepEqual(one.budgets.slice(0, 2), [200, 50]);
  assert.equal(one.a.status, "BLOCK");
  assert.equal(one.a.signature, "A");
  assert.equal(
    one.a.reason,
    `${oldBlockA("unknown-location", spelling)}${words}`,
  );
  assert.equal(one.none.status, "PASS");
  assert.equal(
    one.none.reason,
    `${oldPass("unknown-location", spelling)}${words}`,
  );
  // two folded texts (the spelling as received, and with its trailing space cut):
  // what the second reading used is taken off before the third one
  const spaced = `${spelling} `;
  const two = run(spaced, [answer(150), answer(30), answer(40, true)]);
  assert.deepEqual(two.budgets.slice(0, 3), [200, 50, 20]);
  assert.equal(two.a.status, "BLOCK");
  assert.equal(
    two.a.reason,
    `${oldBlockA("unknown-location", spaced)}${wordsUnknown(spaced, "timeout")}`,
  );
});

// HYK-459-ci-fail-annot-1: drives scripts/check/ci-fail-annotate.mjs for real
// (pure functions AND the CLI through a child node process) against output
// samples shaped like what `npm test` (isolated-suite-runner.mjs -> node
// --test spec reporter on stdout) writes, plus a structure check of the two
// enforce.yml steps this round touched.
//
// Sample provenance (universal-claim discipline): the spec/TAP SHAPES below
// were captured on this machine (Node v26.2.0, 2026-11-20) from a throwaway
// failing test file. Node 20 (CI's pin) was NOT run here -- the parser
// accepts both the `test at <rel>:L:C` and the `test at file:///<abs>:L:C`
// header spellings so a version difference in that one spelling cannot
// silently empty the extraction, but "the Node 20 spec reporter prints
// exactly this" is an unmeasured assumption; the first real CI failure is
// the first real Node 20 sample.
//
// Workflow reads use the WORKING-TREE enforce.yml (not `git show HEAD:`), the
// same choice hyk359-ambient-env-regression.test.mjs made and for the same
// reason: the mutation round proves RED against an in-place uncommitted edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as annotateNs from "./ci-fail-annotate.mjs";
import {
  MAX_ANNOTATIONS,
  RUNNER_LOG_PREFIX,
  DEFAULT_LOG_DIR,
  extractFailures,
  extractFromLogDir,
  pickLatestRunnerLogs,
  buildAnnotations,
  annotateOutput,
  scrubName,
  normalizeTestPath,
} from "./ci-fail-annotate.mjs";
import {
  RUNNER_LOG_PREFIX as PRODUCER_LOG_PREFIX,
  allocateRunSlot,
} from "./runner-receipt-writer.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SCRIPT = join(HERE, "ci-fail-annotate.mjs");
const ROOT = join(HERE, "..", "..");
const ENFORCE_YML_PATH = join(ROOT, ".github", "workflows", "enforce.yml");

// ---------------------------------------------------------------------------
// sample builders
// ---------------------------------------------------------------------------
const SPEC_SUMMARY = (tests, fail) =>
  [
    `ℹ tests ${tests}`,
    "ℹ suites 0",
    `ℹ pass ${tests - fail}`,
    `ℹ fail ${fail}`,
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 94.2678",
  ].join("\n");

// `loc` is the `test at <loc>` spelling; err is an indented error body.
function specOutput(failures, { tests = 40, withSummary = true } = {}) {
  const stream = [
    "[isolated-suite-runner] test-concurrency=2 (auto)",
    "✔ passing one (0.7ms)",
    ...failures.map((f) => `✖ ${f.name} (1.1ms)`),
  ];
  const block = failures.flatMap((f) => [
    `test at ${f.loc}`,
    `✖ ${f.name} (1.1ms)`,
    // errLines = the error body exactly as the reporter prints it (each
    // message line indented by two spaces); default = a plain assertion
    ...(
      f.errLines ?? [
        "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
        "",
        "1 !== 2",
        ...(f.err ? [f.err] : []),
      ]
    ).map((l) => `  ${l}`),
    "      at TestContext.<anonymous> (file:///home/runner/work/x/y.mjs:1:1)",
    "",
  ]);
  const out = [...stream];
  if (withSummary) {
    out.push(SPEC_SUMMARY(tests, failures.length));
    if (failures.length > 0) out.push("", "✖ failing tests:", "", ...block);
  }
  return out.join("\n") + "\n";
}

function manyFailures(n) {
  return Array.from({ length: n }, (_, i) => ({
    loc: `scripts/check/file${i}.test.mjs:${10 + i}:3`,
    name: `case number ${i}`,
  }));
}

function annotationLines(lines) {
  return lines.filter((l) => l.startsWith("::"));
}

function runCli(args, { env = {} } = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

// A runner-log directory shaped like `.harness/` after `npm test`: the main
// pass log full-runner-<n>.log and, optionally, its -serial.log twin. `fn`
// gets the directory path.
function withLogDir(mainText, { serial = null, n = 1 } = {}, fn) {
  const dir = mkdtempSync(join(tmpdir(), "ci-fail-annotate-"));
  try {
    writeFileSync(join(dir, `${RUNNER_LOG_PREFIX}${n}.log`), mainText, "utf8");
    if (serial !== null) {
      writeFileSync(
        join(dir, `${RUNNER_LOG_PREFIX}${n}-serial.log`),
        serial,
        "utf8",
      );
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// ⑴ failing output sample -> file + name annotations
// ---------------------------------------------------------------------------
test("⑴ 실패 출력 표본(spec): 실패 둘 -> 파일 경로 · 줄 · 이름이 든 ::error 주석 2건 (상대·절대·file:// 세 표기 모두 repo 상대 경로로)", () => {
  const text = specOutput([
    { loc: "scripts/check/foo.test.mjs:8:1", name: "failing top level" },
    {
      loc: "/home/runner/work/_temp/iso-clone-ab12/scripts/relay/bar.test.mjs:13:3",
      name: "nested failing case",
    },
    {
      loc: "file:///home/runner/work/_temp/iso-clone-ab12/templates/harness-init/baz.test.mjs:5:1",
      name: "third one",
    },
  ]);
  const r = extractFailures(text);
  assert.equal(r.items.length, 3);
  assert.deepEqual(
    r.items.map((i) => [i.file, i.line, i.name]),
    [
      ["scripts/check/foo.test.mjs", 8, "failing top level"],
      ["scripts/relay/bar.test.mjs", 13, "nested failing case"],
      ["templates/harness-init/baz.test.mjs", 5, "third one"],
    ],
  );
  const lines = annotationLines(buildAnnotations(r));
  assert.equal(lines.length, 3);
  // HYK-459-ci-fail-msg-1: the default error body of specOutput carries an
  // assertion message, so the line now ends with " -- <first message line>"
  // (before this round the same line ended right after the test name).
  assert.equal(
    lines[0],
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::failing top level -- AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
  );
  assert.match(
    lines[1],
    /^::error file=scripts\/relay\/bar\.test\.mjs,line=13,/,
  );
  assert.match(
    lines[2],
    /file=templates\/harness-init\/baz\.test\.mjs,line=5,/,
  );
});

test("⑴ CLI 구동: 러너 로그 디렉터리(full-runner-<N>.log)를 읽어 stdout 에 ::error 줄을 내고 종료 코드는 0 (실제 자식 node 프로세스)", () => {
  const text = specOutput([
    { loc: "scripts/check/foo.test.mjs:8:1", name: "failing top level" },
  ]);
  withLogDir(text, {}, (p) => {
    const res = runCli([p]);
    assert.equal(res.status, 0);
    const lines = annotationLines(res.stdout.split(/\r?\n/));
    assert.equal(lines.length, 1);
    assert.match(
      lines[0],
      /^::error file=scripts\/check\/foo\.test\.mjs,line=8,/,
    );
    assert.match(
      lines[0],
      /::failing top level -- AssertionError \[ERR_ASSERTION\]: Expected values to be strictly equal:$/,
    );
  });
});

test("⑴ 윈도 모양 표본: 역슬래시 경로 · 드라이브 문자도 repo 상대 슬래시 경로로 (Windows 가정을 일부러 합성)", () => {
  assert.deepEqual(
    normalizeTestPath(
      "C:\\Users\\x\\clone-1\\scripts\\check\\foo.test.mjs:12:5",
    ),
    { file: "scripts/check/foo.test.mjs", line: 12 },
  );
  assert.deepEqual(normalizeTestPath("scripts/check/foo.test.mjs:7:1"), {
    file: "scripts/check/foo.test.mjs",
    line: 7,
  });
  assert.equal(normalizeTestPath("::error file=evil"), null);
});

test("⑴ TAP 모양 표본(not ok + location): 파일 · 줄 · 이름 추출", () => {
  const tap = [
    "TAP version 13",
    "# Subtest: ok one",
    "ok 1 - ok one",
    "# Subtest: failing top level with : colon and 100% pct",
    "not ok 2 - failing top level with : colon and 100% pct",
    "  ---",
    "  duration_ms: 0.7035",
    "  type: 'test'",
    "  location: '/home/runner/work/_temp/iso/scripts/check/foo.test.mjs:8:1'",
    "  failureType: 'testCodeFailure'",
    "  ...",
    "1..2",
    "# tests 2",
    "# pass 1",
    "# fail 1",
  ].join("\n");
  const r = extractFailures(tap);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].file, "scripts/check/foo.test.mjs");
  assert.equal(r.items[0].line, 8);
  const line = annotationLines(buildAnnotations(r))[0];
  assert.match(line, /::failing top level with : colon and 100%25 pct$/);
});

// ---------------------------------------------------------------------------
// ⑵ sweep re-run failures
// ---------------------------------------------------------------------------
test('⑵ 스윕이 다시 돌린 실패("Failing test(s) (file:line -- name)"): 안쪽 실패 파일·이름이 주석으로, 바깥 시험(스윕 자신)도 함께', () => {
  const outerName =
    "HYK-359 완료조건4: CI-canonical 시험 디렉토리 전체가 떠도는 원장 env 아래에서도 fail 0";
  // the message hyk359-ambient-env-regression.test.mjs:492 builds, as the
  // spec reporter prints it inside the failing-tests block
  const text = specOutput(
    [
      {
        loc: "scripts/check/hyk359-ambient-env-regression.test.mjs:1587:1",
        name: outerName,
        errLines: [
          "AssertionError [ERR_ASSERTION]: 2 test(s) failed under a floating ambient ledger env across the swept CI-canonical set -- isolation regressed. Failing test(s) (file:line -- name):",
          "/home/runner/work/_temp/sweep-clone/scripts/check/inner-a.test.mjs:41:3 -- inner failing alpha",
          "scripts/relay/inner-b.test.mjs:7:1 -- inner failing beta",
          "full raw stdout preserved at: /tmp/hyk359-ambient-regression-abc/sweep-full-stdout.log",
          "status=1",
        ],
      },
    ],
    { tests: 5000 },
  );
  const r = extractFailures(text);
  const names = r.items.map((i) => i.name);
  assert.ok(names.includes("inner failing alpha"), JSON.stringify(names));
  assert.ok(names.includes("inner failing beta"), JSON.stringify(names));
  assert.ok(names.includes(outerName), JSON.stringify(names));
  const alpha = r.items.find((i) => i.name === "inner failing alpha");
  assert.equal(alpha.file, "scripts/check/inner-a.test.mjs");
  assert.equal(alpha.line, 41);
  // inner (specific) failures are ranked ahead of the generic wrapper test
  assert.ok(
    names.indexOf("inner failing alpha") < names.indexOf(outerName),
    "inner sweep failures must come before the wrapper test",
  );
  assert.equal(new Set(names).size, names.length, "no duplicate entries");
});

// ---------------------------------------------------------------------------
// ⑶ timeout-cut output
// ---------------------------------------------------------------------------
test("⑶ 시간 초과로 끊긴 출력(요약 줄 없음 · ✖ 없음): 뽑지 못했다 주석 정확히 1건 + 끊김 사유 (0건으로 조용히 끝나지 않는다)", () => {
  const cut = [
    "[isolated-suite-runner] test-concurrency=2 (auto)",
    "✔ passing one (0.7ms)",
    "✔ passing two (0.8ms)",
    "▶ suite still running",
  ].join("\n");
  const r = extractFailures(cut);
  assert.equal(r.items.length, 0);
  assert.equal(r.summary, null);
  const lines = annotationLines(buildAnnotations(r));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^::error title=failed tests not extracted::/);
  assert.match(lines[0], /cut off|no test summary/);
});

test("⑶ 끊긴 출력이라도 그 전에 찍힌 ✖ 줄은 이름으로 쓴다 + 끊김 경고 1건", () => {
  const cut = [
    "✔ passing one (0.7ms)",
    "✖ already failed before the cut (3.1ms)",
    "▶ suite still running",
  ].join("\n");
  const r = extractFailures(cut);
  assert.deepEqual(
    r.items.map((i) => i.name),
    ["already failed before the cut"],
  );
  const lines = annotationLines(buildAnnotations(r));
  assert.equal(lines.filter((l) => l.startsWith("::error ")).length, 1);
  assert.equal(
    lines.filter((l) => /^::warning title=output cut off/.test(l)).length,
    1,
  );
});

// ---------------------------------------------------------------------------
// ⑷ zero failures
// ---------------------------------------------------------------------------
test("⑷ 실패 0 출력: 함수 값은 items 0 · 주석 0 (이 단계가 failure() 에서만 돈다는 사실과 별개)", () => {
  const text = specOutput([], { tests: 100 });
  const r = extractFailures(text);
  assert.equal(r.items.length, 0);
  assert.equal(r.summary.fail, 0);
  assert.deepEqual(buildAnnotations(r, { stepFailed: false }), []);
});

test("⑷ 단계는 실패했는데 출력은 fail 0: CLI 는 조용히 0건으로 끝내지 않고 사유를 단 주석 1건", () => {
  withLogDir(specOutput([], { tests: 100 }), {}, (p) => {
    const res = runCli([p]);
    assert.equal(res.status, 0);
    const lines = annotationLines(res.stdout.split(/\r?\n/));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^::error title=failed tests not extracted::/);
    assert.match(lines[0], /fail 0/);
  });
});

// ---------------------------------------------------------------------------
// ⑸ over 10
// ---------------------------------------------------------------------------
test("⑸ 상한: 정확히 10건 -> 주석 10 · 나머지 줄 0 / 11건 -> 10 + 나머지 1건 줄 / 13건 -> 10 + 나머지 3건 줄", () => {
  assert.equal(MAX_ANNOTATIONS, 10);
  const mk = (n) =>
    annotationLines(
      buildAnnotations(
        extractFailures(specOutput(manyFailures(n), { tests: 80 })),
      ),
    );
  const ten = mk(10);
  assert.equal(ten.length, 10);
  assert.equal(ten.filter((l) => l.startsWith("::error ")).length, 10);
  const eleven = mk(11);
  assert.equal(eleven.filter((l) => l.startsWith("::error ")).length, 10);
  const rest11 = eleven.filter((l) => !l.startsWith("::error "));
  assert.equal(rest11.length, 1);
  assert.match(
    rest11[0],
    /^::warning title=more failed tests::1 more failed test\(s\)/,
  );
  const thirteen = mk(13);
  assert.equal(thirteen.filter((l) => l.startsWith("::error ")).length, 10);
  const rest13 = thirteen.filter((l) => !l.startsWith("::error "));
  assert.equal(rest13.length, 1);
  assert.match(rest13[0], /3 more failed test\(s\)/);
  assert.match(rest13[0], /13 failed in total/);
});

// ---------------------------------------------------------------------------
// ⑹ env-like / secret-like strings never reach an annotation
// ---------------------------------------------------------------------------
test("⑹ 환경 변수 모양 · 비밀 모양 문자열이 출력에 섞여도 주석에는 0 (이름 안 · 오류 본문 · 실제 env 값 세 경로)", () => {
  // built at run time so no secret-shaped literal sits in this source file
  const ghToken = "gh" + "p_" + "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2";
  const awsKey = "AK" + "IA" + "ABCDEFGHIJKLMNOP";
  const bearer = "Bearer " + "zz9plural-token-value-7f3a";
  const hex64 = "9f2c71ab".repeat(8);
  const envCanary = "canary-env-value-7e31-HYK459";
  const nameWithEnv = `reads NODE_AUTH_TOKEN=tok-${hex64.slice(0, 12)}xyz and ${bearer} then ${ghToken} ${awsKey} ${hex64} done`;
  const text = specOutput(
    [
      {
        loc: "scripts/check/foo.test.mjs:8:1",
        name: nameWithEnv,
        // key words split so this source line itself never looks like a
        // credential assignment to a secret scanner
        err: `GITHUB_${"TOKEN"}=${ghToken} AWS_SECRET_${"ACCESS_KEY"}=secret-body-value-1 PASS${"WORD"}: hunter2-body`,
      },
      {
        loc: "scripts/check/bar.test.mjs:9:1",
        name: `echoes HYK459_SECRET_KEY value ${envCanary} verbatim`,
      },
    ],
    { tests: 10 },
  );
  const lines = buildAnnotations(extractFailures(text), {
    env: { HYK459_SECRET_KEY: envCanary },
  });
  const joined = lines.join("\n");
  for (const forbidden of [
    ghToken,
    awsKey,
    bearer,
    "zz9plural-token-value-7f3a",
    hex64,
    "secret-body-value-1",
    "hunter2-body",
    envCanary,
    "tok-9f2c71ab9f2c",
  ]) {
    assert.equal(
      joined.includes(forbidden),
      false,
      `annotation text must not contain ${forbidden.slice(0, 12)}…`,
    );
  }
  assert.match(joined, /\[filtered\]/);
  assert.match(joined, /reads /, "the harmless part of the name survives");

  // the same through the real CLI + a real process env value
  withLogDir(text, {}, (p) => {
    const res = runCli([p], { env: { HYK459_SECRET_KEY: envCanary } });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.includes(envCanary), false);
    assert.equal(res.stdout.includes(ghToken), false);
    assert.equal(res.stderr.includes(envCanary), false);
  });
});

test("⑹ scrubName: 직접 구동 — 이름 안의 VAR=값 · 토큰 모양 · 긴 불투명 문자열은 [filtered], 평범한 이름은 그대로", () => {
  assert.equal(scrubName("plain test name 100% ok"), "plain test name 100% ok");
  assert.match(
    scrubName("uses MY_SECRET=abc123 inline"),
    /uses \[filtered\] inline/,
  );
  assert.equal(
    scrubName("x " + "9f2c71ab".repeat(6) + " y").includes("9f2c71ab"),
    false,
  );
});

// ---------------------------------------------------------------------------
// escaping + name safety
// ---------------------------------------------------------------------------
test("GitHub 명령 이스케이프: 이름 안의 % · 줄바꿈 · :: 가 한 줄 주석을 깨거나 새 명령을 만들지 못한다", () => {
  const r = {
    items: [
      {
        file: "scripts/check/a,b.test.mjs",
        line: 3,
        name: "50% done\n::error title=injected::boo\r\nend",
      },
    ],
    summary: { tests: 3, fail: 1 },
    cut: false,
  };
  const lines = buildAnnotations(r);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].includes("\n"), false);
  assert.equal(lines[0].includes("\r"), false);
  assert.match(lines[0], /50%25 done%0A/);
  // a comma in the path would end the file= property early -> escaped
  assert.match(lines[0], /file=scripts\/check\/a%2Cb\.test\.mjs,/);
  // only one command on the line
  assert.equal((lines[0].match(/::error /g) ?? []).length, 1);
});

test("긴 이름은 잘라서 한 줄 길이를 묶는다 · 제어 문자는 제거", () => {
  const lines = buildAnnotations({
    items: [{ file: null, line: null, name: "n".repeat(900) + "\u0007bell" }],
    summary: { tests: 1, fail: 1 },
    cut: false,
  });
  assert.ok(lines[0].length < 600, `line length ${lines[0].length}`);
  assert.equal(lines[0].includes("\u0007"), false);
});

// ---------------------------------------------------------------------------
// HYK-459-ci-fail-msg-1: the first line of the assertion message rides along
// ---------------------------------------------------------------------------
// A failing test's annotation line ends with " -- <first message line>" (the
// first non-empty line of the spec error block / the TAP YAML `error:` value),
// scrubbed with the name rules (plus the message rules, see the msg-3 cells)
// and capped at MAX_MESSAGE_LEN characters.
// Expected values below are written by hand; none is built by production code.
const MSG_SEP = " -- ";
const MSG_447 =
  'shadow: broken pm-guard must block; exit=1 signal=null err=- exits=[1] ms=[12] runs=1 stderr="boom: first stderr line"';

// a TAP failure shaped like Node 26's (`error:` key at two spaces, location
// before it, a `stack: |-` block after it), `errorLines` verbatim
function tapFailure(name, loc, errorLines, { indent = "" } = {}) {
  return [
    `# Subtest: ${name}`,
    `not ok 1 - ${name}`,
    "  ---",
    "  duration_ms: 0.7",
    "  type: 'test'",
    `  location: '${loc}'`,
    "  failureType: 'testCodeFailure'",
    ...errorLines,
    "  code: 'ERR_ASSERTION'",
    "  stack: |-",
    "    TestContext.<anonymous> (file:///x/y.mjs:5:10)",
    "    error: stack body line that only looks like a key",
    "  ...",
  ].map((l) => `${indent}${l}`);
}

function tapLog(blocks) {
  return [
    "TAP version 13",
    ...blocks.flat(),
    `1..${blocks.length}`,
    `# tests ${blocks.length}`,
    "# pass 0",
    `# fail ${blocks.length}`,
    "",
  ].join("\n");
}

test("메시지 ⑴ spec 꼴: 실패 시험 줄 뒤에 오류 블록 첫 줄이 ' -- ' 로 붙는다 · 줄끝 CRLF 입력도 같다 · 447 꼴 한 줄(exit= … stderr=)이 그대로 읽힌다", () => {
  const text = specOutput([
    {
      loc: "scripts/supervisor/worker-seat-settings.test.mjs:1861:3",
      name: "pm-guard blocks",
      errLines: [
        `AssertionError [ERR_ASSERTION]: ${MSG_447}`,
        "",
        "1 !== 2",
        "",
      ],
    },
  ]);
  const want = `::error file=scripts/supervisor/worker-seat-settings.test.mjs,line=1861,title=failed test::pm-guard blocks${MSG_SEP}AssertionError [ERR_ASSERTION]: ${MSG_447}`;
  assert.deepEqual(annotationLines(buildAnnotations(extractFailures(text))), [
    want,
  ]);
  const crlf = text.replace(/\n/g, "\r\n");
  assert.deepEqual(annotationLines(buildAnnotations(extractFailures(crlf))), [
    want,
  ]);
  for (const piece of [
    "exit=1 signal=null err=- exits=[1] ms=[12] runs=1",
    'stderr="boom: first stderr line"',
  ]) {
    assert.ok(want.includes(piece), `the 447 line must keep ${piece}`);
  }
});

test("메시지 ⑴ TAP 꼴: `error: |-` 블록 첫 줄 · 작은따옴표 · 역따옴표 · 큰따옴표 한 줄 값이 모두 읽히고, 들여쓰기 안쪽(stack 본문)의 `error:` 모양 줄은 읽지 않는다 · 중첩 시험도 읽는다", () => {
  const loc = "C:\\\\work\\\\clone\\\\scripts\\\\check\\\\foo.test.mjs:8:1";
  const text = tapLog([
    tapFailure("block form", loc, [
      "  error: |-",
      "    first block line: exit=1",
      "    ",
      "    1 !== 2",
    ]),
    tapFailure("single quoted", loc, ["  error: 'one line msg'"]),
    tapFailure("backtick form", loc, ['  error: `it\'s a "quoted" msg`']),
    tapFailure("double quoted", loc, ['  error: "double quoted msg"']),
    tapFailure("no error key", loc, []),
    tapFailure("nested child", loc, ["  error: 'child boom'"], {
      indent: "  ",
    }),
  ]);
  const r = extractFailures(text);
  const got = Object.fromEntries(r.items.map((i) => [i.name, i.message]));
  assert.equal(got["block form"], "first block line: exit=1");
  assert.equal(got["single quoted"], "one line msg");
  assert.equal(got["backtick form"], `it's a "quoted" msg`);
  assert.equal(got["double quoted"], "double quoted msg");
  assert.equal(got["no error key"], undefined);
  assert.equal(got["nested child"], "child boom");
  const lines = annotationLines(buildAnnotations(r));
  assert.equal(
    lines[0],
    `::error file=scripts/check/foo.test.mjs,line=8,title=failed test::block form${MSG_SEP}first block line: exit=1`,
  );
  assert.equal(
    lines[4],
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::no error key",
  );
});

test("메시지 ⑵ 여러 줄 메시지는 첫 비어 있지 않은 줄만 (spec · TAP 둘 다)", () => {
  const spec = specOutput([
    {
      loc: "scripts/check/foo.test.mjs:8:1",
      name: "multi",
      errLines: ["first line", "second line", "", "fourth line"],
    },
  ]);
  const specLine = annotationLines(buildAnnotations(extractFailures(spec)))[0];
  assert.ok(specLine.endsWith(`::multi${MSG_SEP}first line`), specLine);
  const tap = tapLog([
    tapFailure("multi", "scripts/check/foo.test.mjs:8:1", [
      "  error: |-",
      "    ",
      "    first tap line",
      "    second tap line",
    ]),
  ]);
  const tapLine = annotationLines(buildAnnotations(extractFailures(tap)))[0];
  assert.ok(tapLine.endsWith(`::multi${MSG_SEP}first tap line`), tapLine);
  for (const l of [specLine, tapLine]) {
    assert.equal(l.includes("second"), false);
    assert.equal(l.includes("fourth"), false);
  }
});

test("메시지 ⑶ 상한: MAX_MESSAGE_LEN 은 400 · 정확히 400 자는 그대로 · 401 자부터는 끝을 잘라 … 로 표시해 꼬리가 400 자", () => {
  assert.equal(annotateNs.MAX_MESSAGE_LEN, 400);
  const tailOf = (msg) => {
    const text = specOutput([
      {
        loc: "scripts/check/foo.test.mjs:8:1",
        name: "long message",
        errLines: [msg],
      },
    ]);
    const line = annotationLines(buildAnnotations(extractFailures(text)))[0];
    const at = line.indexOf(MSG_SEP);
    assert.ok(at > 0, line);
    return line.slice(at + MSG_SEP.length);
  };
  assert.equal(tailOf("m".repeat(400)), "m".repeat(400));
  assert.equal(tailOf("m".repeat(401)), `${"m".repeat(399)}…`);
  const huge = tailOf("word ".repeat(300));
  assert.equal(huge.length, 400);
  assert.ok(huge.endsWith("…"));
  // the message cap does not touch the name cap (names stay at 200)
  const nameLine = annotationLines(
    buildAnnotations({
      items: [{ file: null, line: null, name: "n".repeat(900) }],
      summary: { tests: 1, fail: 1 },
      cut: false,
    }),
  )[0];
  assert.equal(nameLine, `::error title=failed test::${"n".repeat(199)}…`);
});

test("메시지 ⑷ 가림: 민감한 이름의 env 값 · 토큰 모양 · 긴 불투명 문자열이 새지 않고, 비밀 이름 대입은 그 이름부터 줄 끝까지 한 번에 가려진다 · 직접 항목의 `::` · % · CR/LF 는 이스케이프된다 (spec · TAP · 직접 항목)", () => {
  // built at run time so no secret-shaped literal sits in this source file
  const ghToken = "gh" + "p_" + "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2";
  const awsKey = "AK" + "IA" + "ABCDEFGHIJKLMNOP";
  const bearer = "Bearer " + "zz9plural-token-value-7f3a";
  const hex64 = "9f2c71ab".repeat(8);
  const envCanary = "canary-env-value-7e31-HYK459MSG";
  const dirty = `reads ${bearer} ${ghToken} ${awsKey} ${hex64} NODE_AUTH_${"TOKEN"}=tok-secret-body-9 env ${envCanary} end ::error title=injected::boo 50% done`;
  const env = { HYK459_MSG_SECRET_KEY: envCanary };
  const forbidden = [
    ghToken,
    awsKey,
    bearer,
    "zz9plural-token-value-7f3a",
    hex64,
    "tok-secret-body-9",
    envCanary,
  ];
  const spec = specOutput([
    {
      loc: "scripts/check/foo.test.mjs:8:1",
      name: "plain name",
      errLines: [dirty],
    },
  ]);
  const tap = tapLog([
    tapFailure("plain name", "scripts/check/foo.test.mjs:8:1", [
      `  error: '${dirty}'`,
    ]),
  ]);
  for (const [label, text] of [
    ["spec", spec],
    ["tap", tap],
  ]) {
    const lines = buildAnnotations(extractFailures(text), { env });
    assert.equal(lines.length, 1, label);
    const [line] = lines;
    for (const f of forbidden) {
      assert.equal(
        line.includes(f),
        false,
        `${label}: leaked ${f.slice(0, 10)}…`,
      );
    }
    assert.match(line, /reads \[filtered\]/, label);
    assert.ok(
      line.endsWith(
        `::plain name -- reads [filtered] [filtered] [filtered] [filtered] [filtered]`,
      ),
      `${label}: ${line}`,
    );
    assert.equal((line.match(/::error /g) ?? []).length, 1, label);
    assert.equal(line.includes("\n"), false, label);
  }
  // CR / LF / % inside a directly built item: one line, escaped
  const direct = buildAnnotations({
    items: [
      {
        file: null,
        line: null,
        name: "n",
        message: "50% a\rb\n::error title=injected::x",
      },
    ],
    summary: { tests: 1, fail: 1 },
    cut: false,
  });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].includes("\n"), false);
  assert.equal(direct[0].includes("\r"), false);
  assert.match(direct[0], /50%25 a%0Db%0A: :error title=injected: :x$/);
  assert.equal((direct[0].match(/::error /g) ?? []).length, 1);
});

test("메시지 ⑸ 무변: 메시지가 없는 로그는 옛 판과 같은 줄 — 오류 본문 없는 spec 블록 · stack 줄만 있는 본문 · error 칸 없는 TAP · 스윕 안쪽 항목 · ✖ 줄만 있는 끊긴 출력", () => {
  // spec block with no error text at all, and one whose body is only a frame
  const spec = specOutput(
    [
      { loc: "scripts/check/foo.test.mjs:8:1", name: "no body", errLines: [] },
      {
        loc: "scripts/check/bar.test.mjs:9:1",
        name: "frame only",
        errLines: ["    at somewhere (file:///x.mjs:1:1)"],
      },
    ],
    { tests: 5 },
  );
  assert.deepEqual(annotationLines(buildAnnotations(extractFailures(spec))), [
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::no body",
    "::error file=scripts/check/bar.test.mjs,line=9,title=failed test::frame only",
  ]);
  // TAP without an error key (the existing TAP cell's shape)
  const tap = tapLog([
    tapFailure("tap plain", "scripts/check/foo.test.mjs:8:1", []),
  ]);
  assert.deepEqual(annotationLines(buildAnnotations(extractFailures(tap))), [
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::tap plain",
  ]);
  // sweep inner items carry no message of their own
  const sweep = specOutput(
    [
      {
        loc: "scripts/check/hyk359-ambient-env-regression.test.mjs:1587:1",
        name: "wrapper",
        errLines: [
          "AssertionError [ERR_ASSERTION]: 1 test(s) failed. Failing test(s) (file:line -- name):",
          "scripts/check/inner-a.test.mjs:41:3 -- inner failing alpha",
        ],
      },
    ],
    { tests: 9 },
  );
  assert.deepEqual(annotationLines(buildAnnotations(extractFailures(sweep))), [
    "::error file=scripts/check/inner-a.test.mjs,line=41,title=failed test::inner failing alpha",
    `::error file=scripts/check/hyk359-ambient-env-regression.test.mjs,line=1587,title=failed test::wrapper${MSG_SEP}AssertionError [ERR_ASSERTION]: 1 test(s) failed. Failing test(s) (file:line -- name):`,
  ]);
  // timeout-cut stream lines
  const cut = ["✔ ok (1ms)", "✖ already failed (3.1ms)", "▶ running"].join(
    "\n",
  );
  assert.deepEqual(buildAnnotations(extractFailures(cut)), [
    "::error title=failed test::already failed",
    "::warning title=output cut off::the runner log has no test summary line -- the failed-test list above may be incomplete",
  ]);
});

test("메시지 ⑹ 개수 · 종료 코드 무변: 메시지가 달린 실패 13건 -> 오류 10건 + 나머지 1줄(개수 문구 그대로) · CLI 종료 코드 0 · 메시지 값(env 포함)이 stdout 에 새지 않는다", () => {
  const failures = manyFailures(13).map((f, i) => ({
    ...f,
    errLines: [`reason number ${i} exit=1`],
  }));
  const text = specOutput(failures, { tests: 80 });
  const lines = annotationLines(buildAnnotations(extractFailures(text)));
  assert.equal(lines.filter((l) => l.startsWith("::error ")).length, 10);
  assert.ok(
    lines
      .filter((l) => l.startsWith("::error "))
      .every((l, i) => l.endsWith(`${MSG_SEP}reason number ${i} exit=1`)),
  );
  const rest = lines.filter((l) => !l.startsWith("::error "));
  assert.equal(rest.length, 1);
  assert.match(
    rest[0],
    /3 more failed test\(s\) not shown \(13 failed in total, 10 shown\)/,
  );

  const canary = "canary-cli-env-value-4b19-HYK459MSG";
  const withEnv = specOutput([
    {
      loc: "scripts/check/foo.test.mjs:8:1",
      name: "cli message",
      errLines: [`stderr="saw ${canary} here" exit=1`],
    },
  ]);
  withLogDir(withEnv, {}, (p) => {
    const res = runCli([p], { env: { HYK459_MSG_API_KEY: canary } });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.includes(canary), false);
    assert.match(
      res.stdout,
      /::cli message -- stderr="saw \[filtered\] here" exit=1/,
    );
    assert.equal(res.stderr, "");
  });
});

// ---------------------------------------------------------------------------
// HYK-459-ci-fail-msg-2: the message has a stronger rule list than the names
// ---------------------------------------------------------------------------
// Keywords and fake secrets are glued at run time so no secret-shaped literal
// sits in this file. Every expected string is written by hand.
const KW_TOKEN = "TOK" + "EN";
const KW_token = "tok" + "en";
const KW_API_KEY = "API_" + "KEY";
const KW_PASS = "PASS" + "WORD";
const KW_Pass = "Pass" + "word";
const KW_pass = "pass" + "word";
const FAKE = "s3cr" + "et-V1";
const FAKE_A = "alpha" + "-v2";
const FAKE_B = "bravo" + "-v3";
const HEX40 = "9f2c71ab".repeat(5);
const HEX64 = "9f2c71ab".repeat(8);
// every run between `+` / `/` is under 32 characters, so only a base64 rule
// can see these as one value
const B64_PARTS = [
  "AbC1dEf2GhI3",
  "jKl4MnO5pQr6",
  "StU7vWx8YzA9",
  "bCd0EfG1hIj2",
];
const B64_PLUS = B64_PARTS.join("+");
const B64_PAD = `${B64_PARTS.slice(0, 3).join("/")}==`;

// [cell, input, expected scrubMessage output, strings that must be gone]
const HIDE_CASES = [
  ["G1", `${KW_TOKEN}: ${FAKE}`, "[filtered]", [FAKE]],
  ["G2", `${KW_API_KEY}: ${FAKE}`, "[filtered]", [FAKE]],
  ["G3 lower", `${KW_pass}=${FAKE}`, "[filtered]", [FAKE]],
  ["G3 capital", `${KW_Pass}: ${FAKE}`, "[filtered]", [FAKE]],
  ["G4 json", `{"${KW_token}":"${FAKE}"}`, `{"[filtered]`, [FAKE]],
  [
    "G4 escaped json",
    `{\\"${KW_token}\\":\\"${FAKE}\\"}`,
    `{\\"[filtered]`,
    [FAKE],
  ],
  [
    "G5 double quoted",
    `${KW_pass}="${FAKE_A} ${FAKE_B}" next`,
    "[filtered]",
    [FAKE_A, FAKE_B],
  ],
  [
    "G5 single quoted",
    `${KW_pass}: '${FAKE_A} ${FAKE_B}' next`,
    "[filtered]",
    [FAKE_A, FAKE_B],
  ],
  [
    "G5 upper name",
    `${KW_PASS}="${FAKE_A} ${FAKE_B}" next`,
    "[filtered]",
    [FAKE_A, FAKE_B],
  ],
  [
    "G5 escaped quoted",
    `{\\"${KW_pass}\\":\\"${FAKE_A} ${FAKE_B}\\"}`,
    `{\\"[filtered]`,
    [FAKE_A, FAKE_B],
  ],
  [
    "G5 quote never closed",
    `${KW_pass}="${FAKE_A} ${FAKE_B}`,
    "[filtered]",
    [FAKE_A, FAKE_B],
  ],
  [
    "G5 closing quote glued to text",
    `${KW_API_KEY}:'x_${KW_token}:'${FAKE}`,
    "[filtered]",
    [FAKE],
  ],
  ["G6", `x-api-key: ${FAKE}`, "[filtered]", [FAKE]],
  ["G6 dash upper", `API-${"KEY"}: ${FAKE}`, "[filtered]", [FAKE]],
  ["G7", `Authorization: Bearer ${FAKE}`, "Authorization: [filtered]", [FAKE]],
  ["G7 after a keyword", `${KW_token}: Bearer ${FAKE}`, "[filtered]", [FAKE]],
  [
    "G7 PEM header after a keyword",
    `private_${"key"}: -----BEGIN RSA PRIVATE ${"KEY"}----- x`,
    "[filtered]",
    ["BEGIN RSA"],
  ],
  [
    "G7 key after a key",
    `${KW_token}=db_${KW_pass}: ${FAKE}`,
    "[filtered]",
    [FAKE],
  ],
  ["G8 hex40", `sha ${HEX40} end`, "sha [filtered] end", [HEX40]],
  ["G8 hex64", `sha ${HEX64} end`, "sha [filtered] end", [HEX64]],
  ["G9 plus", `blob ${B64_PLUS} end`, "blob [filtered] end", B64_PARTS],
  ["G9 padded", `blob ${B64_PAD} end`, "blob [filtered] end", B64_PARTS],
  [
    "G9 after Basic",
    `Authorization: Basic ${B64_PLUS}`,
    "Authorization: [filtered]",
    B64_PARTS,
  ],
];

for (const [cell, input, want, gone] of HIDE_CASES) {
  test(`메시지 ⑺ 강한 가림 ${cell}: scrubMessage 직접 — 값 글자 0 · 가림 글자 있음`, () => {
    const got = annotateNs.scrubMessage(input);
    for (const g of gone) {
      assert.equal(got.includes(g), false, `${cell}: leaked ${g.slice(0, 4)}…`);
    }
    assert.ok(got.includes("[filtered]"), `${cell}: no mask in ${got}`);
    assert.equal(got, want, cell);
  });
}

test("메시지 ⑺ 강한 가림(G1~G9): spec 로그 · TAP 로그 -> annotateOutput 까지 지나도 값 0 · 가림 글자 있음", () => {
  const loc = "scripts/check/foo.test.mjs:8:1";
  const head =
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::plain name -- ";
  for (const [cell, input, want, gone] of HIDE_CASES) {
    const spec = specOutput([{ loc, name: "plain name", errLines: [input] }]);
    const tap = tapLog([
      tapFailure("plain name", loc, ["  error: |-", `    ${input}`]),
    ]);
    for (const [label, text] of [
      ["spec", spec],
      ["tap", tap],
    ]) {
      const lines = annotationLines(annotateOutput(text, { env: {} }));
      assert.equal(lines.length, 1, `${cell} ${label}`);
      for (const g of gone) {
        assert.equal(
          lines[0].includes(g),
          false,
          `${cell} ${label}: leaked ${g.slice(0, 4)}…`,
        );
      }
      assert.equal(lines[0], `${head}${want}`, `${cell} ${label}`);
    }
  }
});

test("메시지 ⑻ 상한: 가림이 먼저 · 400 자 자름이 나중 — 상한 경계에 걸친 대입꼴은 이름부터 가림 글자 하나가 되고 값이 새지 않으며 꼬리는 400 자 (G10)", () => {
  const value = "Zq" + "9-secret-value-G10";
  const filler = "word ".repeat(78); // 390 characters
  const input = `${filler}${KW_TOKEN}: ${value}`;
  const want = `${filler}[filtered]`;
  assert.equal(want.length, 400);
  const got = annotateNs.scrubMessage(input);
  assert.equal(got.includes("Zq"), false);
  assert.equal(got, want);
  const [line] = annotationLines(
    annotateOutput(
      specOutput([
        {
          loc: "scripts/check/foo.test.mjs:8:1",
          name: "boundary",
          errLines: [input],
        },
      ]),
      { env: {} },
    ),
  );
  assert.equal(line.includes("Zq"), false);
  assert.ok(line.endsWith(`::boundary${MSG_SEP}${want}`), line);
});

// [cell, input, expected scrubMessage output]
const KEEP_CASES = [
  [
    "K1 seat cause line",
    'exit=1 signal=null err=- exits=[1,1] ms=[12,9] runs=2 stderr="Error: boom"',
    'exit=1 signal=null err=- exits=[1,1] ms=[12,9] runs=2 stderr="Error: boom"',
  ],
  [
    "K2 runner path",
    "failed in /home/runner/work/HARNESSENGINEERING/HARNESSENGINEERING/scripts/supervisor/worker-seat-settings.test.mjs:352:10",
    "failed in /home/runner/work/HARNESSENGINEERING/HARNESSENGINEERING/scripts/supervisor/worker-seat-settings.test.mjs:352:10",
  ],
  [
    "K3 windows path",
    "cannot find D:\\a\\HARNESSENGINEERING\\HARNESSENGINEERING\\scripts\\check\\foo.test.mjs:12:5",
    "cannot find D:\\a\\HARNESSENGINEERING\\HARNESSENGINEERING\\scripts\\check\\foo.test.mjs:12:5",
  ],
  [
    "K4 numbers",
    "Expected values to be strictly equal: 41 !== 42",
    "Expected values to be strictly equal: 41 !== 42",
  ],
  [
    "K5 secret next to the cause",
    `exit=1 {"${KW_token}":"${FAKE}","ms":12} runs=2`,
    `exit=1 {"[filtered]`,
  ],
  [
    "K6 keyword without an assignment",
    `Unexpected ${KW_token} } in JSON`,
    `Unexpected ${KW_token} } in JSON`,
  ],
];

test('메시지 ⑼ 지나치지 않음(K1~K6): 비밀 이름 «앞» 의 원인 값(exit= · 경로 · 숫자)과 대입 없는 키워드 글은 그대로 · K5 는 이름부터 줄 끝까지 — 뒤의 `"ms":12` · `runs=2` 는 받아들인 손실 — 직접 · spec · TAP', () => {
  const loc = "scripts/check/foo.test.mjs:8:1";
  const head =
    "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::plain name -- ";
  for (const [cell, input, want] of KEEP_CASES) {
    assert.equal(annotateNs.scrubMessage(input), want, cell);
    const spec = specOutput([{ loc, name: "plain name", errLines: [input] }]);
    const tap = tapLog([
      tapFailure("plain name", loc, ["  error: |-", `    ${input}`]),
    ]);
    for (const text of [spec, tap]) {
      assert.deepEqual(
        annotationLines(annotateOutput(text, { env: {} })),
        [`${head}${want}`],
        cell,
      );
    }
  }
});

test("이름 가림 무변(N1 · 이름 쪽 옛 구멍 · known-gaps 5): 강한 규칙은 메시지에만 — scrubName 은 옛 판과 같은 출력(일부러 둔 것)", () => {
  assert.equal(scrubName(`${KW_TOKEN}: v1`), `${KW_TOKEN}: v1`);
  const unchanged = [
    `${KW_TOKEN}: ${FAKE}`,
    `${KW_API_KEY}: ${FAKE}`,
    `${KW_pass}=${FAKE}`,
    `${KW_Pass}: ${FAKE}`,
    `{"${KW_token}":"${FAKE}"}`,
    `{\\"${KW_token}\\":\\"${FAKE}\\"}`,
    `${KW_pass}="${FAKE_A} ${FAKE_B}" next`,
    `x-api-key: ${FAKE}`,
    `blob ${B64_PLUS} end`,
    `blob ${B64_PAD} end`,
  ];
  for (const input of unchanged) {
    assert.equal(scrubName(input), input);
  }
  assert.equal(
    scrubName(`Authorization: Bearer ${FAKE}`),
    "Authorization: [filtered]",
  );
  assert.equal(scrubName(`sha ${HEX40} end`), "sha [filtered] end");
});

// ---------------------------------------------------------------------------
// HYK-459-ci-fail-msg-3: from a secret name followed by `:` or `=` to the end of
// the line is one mask; where the value ends is not worked out at all
// ---------------------------------------------------------------------------
const KW_secret = "sec" + "ret";
const KW_creds = "creden" + "tials";
const MASK_LOC = "scripts/check/foo.test.mjs:8:1";
const MASK_HEAD =
  "::error file=scripts/check/foo.test.mjs,line=8,title=failed test::plain name -- ";

// direct call + spec log + TAP log: the whole output is written by hand and no
// `gone` string is left anywhere in it
function assertMasked(cell, input, want, gone, env = {}) {
  const got = annotateNs.scrubMessage(input, env);
  for (const g of gone) {
    assert.equal(got.includes(g), false, `${cell}: leaked ${g.slice(0, 4)}…`);
  }
  assert.equal(got, want, cell);
  const spec = specOutput([
    { loc: MASK_LOC, name: "plain name", errLines: [input] },
  ]);
  const tap = tapLog([
    tapFailure("plain name", MASK_LOC, ["  error: |-", `    ${input}`]),
  ]);
  for (const [label, text] of [
    ["spec", spec],
    ["tap", tap],
  ]) {
    const lines = annotationLines(annotateOutput(text, { env }));
    assert.deepEqual(lines, [`${MASK_HEAD}${want}`], `${cell} ${label}`);
    for (const g of gone) {
      assert.equal(lines[0].includes(g), false, `${cell} ${label}`);
    }
  }
}

test("메시지 ⑽ H1 이름 뒤의 이름: 열쇠 뒤에 또 비밀 이름 대입이 와도(세 겹 포함) 첫 이름부터 줄 끝까지 가려진다", () => {
  const cases = [
    [`${KW_token}: ${KW_pass}: ${FAKE}`, "[filtered]"],
    [`Invalid ${KW_token}: ${KW_TOKEN}: ${FAKE}`, "Invalid [filtered]"],
    [
      `Error: missing ${KW_secret}: ${KW_API_KEY}: ${FAKE}`,
      "Error: missing [filtered]",
    ],
    [`bad ${KW_creds}: ${KW_pass}: ${FAKE}`, "bad [filtered]"],
    [`${KW_token}=${KW_pass}: ${FAKE}`, "[filtered]"],
    [`${KW_secret} = ${KW_token} = ${FAKE}`, "[filtered]"],
    [`x_${KW_token}: ${KW_pass}: ${FAKE}`, "[filtered]"],
    [`a_${KW_token}: ${KW_pass}: ${KW_secret}: ${FAKE}`, "[filtered]"],
  ];
  for (const [input, want] of cases) assertMasked("H1", input, want, [FAKE]);
});

test("메시지 ⑽ H2 공백으로 시작하는 따옴표 값: 닫는 따옴표에 글이 붙어도 · 닫히지 않아도 이름부터 전부 가려진다", () => {
  const cases = [
    [`${KW_pass}=" ${FAKE}"x`, "[filtered]"],
    [`${KW_pass}: ' ${FAKE} ${FAKE_B}'뒤`, "[filtered]"],
    [`${KW_pass}: ' ${FAKE}'｜next`, "[filtered]"],
    [`stderr="${KW_pass}=' ${FAKE}'" runs=2`, 'stderr="[filtered]'],
    [`${KW_pass}=" ${FAKE}`, "[filtered]"],
  ];
  for (const [input, want] of cases) {
    assertMasked("H2", input, want, [FAKE, FAKE_B]);
  }
});

test("메시지 ⑽ H3 이름 맨 앞 대입꼴 · 따옴표 열쇠 · 역슬래시 따옴표 열쇠: 이름 글자까지 가려진다", () => {
  const cases = [
    [`${KW_TOKEN}: ${FAKE}`, "[filtered]"],
    [`${KW_API_KEY}: ${FAKE}`, "[filtered]"],
    [`${KW_pass}=${FAKE}`, "[filtered]"],
    [`{"${KW_token}":"${FAKE}"}`, '{"[filtered]'],
    [`{\\"${KW_token}\\":\\"${FAKE}\\"}`, '{\\"[filtered]'],
  ];
  for (const [input, want] of cases) assertMasked("H3", input, want, [FAKE]);
});

// the eight words, written out by hand (the last three in all three spellings)
const H4_NAMES = [
  "tok" + "en",
  "sec" + "ret",
  "pass" + "word",
  "pass" + "wd",
  "creden" + "tial",
  "api" + "_key",
  "api" + "-key",
  "api" + "key",
  "private" + "_key",
  "private" + "-key",
  "private" + "key",
  "access" + "_key",
  "access" + "-key",
  "access" + "key",
];

test("메시지 ⑽ H4 여덟 낱말: 낱말마다 `이름: 값 값` · 대문자 · 따옴표 열쇠 · `:=` · 벌어진 `=` 이 모두 이름부터 가려진다", () => {
  for (const name of H4_NAMES) {
    assertMasked(`H4 ${name}`, `${name}: ${FAKE_A} ${FAKE_B}`, "[filtered]", [
      FAKE_A,
      FAKE_B,
    ]);
    assertMasked(
      `H4 ${name} upper`,
      `${name.toUpperCase()}=${FAKE_A} ${FAKE_B}`,
      "[filtered]",
      [FAKE_A, FAKE_B],
    );
    assertMasked(
      `H4 ${name} quoted key`,
      `{"${name}":"${FAKE}"}`,
      '{"[filtered]',
      [FAKE],
    );
  }
  assertMasked("H4 :=", `${KW_token} := ${FAKE}`, "[filtered]", [FAKE]);
  assertMasked("H4 spaced", `${KW_token}   =   ${FAKE}`, "[filtered]", [FAKE]);
});

test("메시지 ⑽ H5 걸침: 이름 «앞» 에서 시작해 이름을 덮는 다른 모양(긴 base64 · VAR=값 · Bearer · 민감한 env 값)이 있으면 그 시작부터 가려진다", () => {
  assertMasked(
    "H5 base64 glued",
    `${B64_PLUS}${KW_pass}: ${FAKE}`,
    "[filtered]",
    [...B64_PARTS, FAKE],
  );
  // 35 characters left of the name, 44 with the name and its `=`
  const short = `${B64_PARTS[0]}+${B64_PARTS[1]}+StU7vWx8+`;
  assertMasked(
    "H5 base64 long only with the name",
    `blob ${short}${KW_pass}=${FAKE}`,
    "blob [filtered]",
    [B64_PARTS[0], B64_PARTS[1], "StU7vWx8", FAKE],
  );
  assertMasked(
    "H5 VAR=value",
    `FOO=${FAKE_A},${KW_pass}=${FAKE}`,
    "[filtered]",
    [FAKE_A, FAKE],
  );
  assertMasked(
    "H5 Bearer",
    `x Bearer ${FAKE_A}.${KW_pass}: ${FAKE}`,
    "x [filtered]",
    [FAKE_A, FAKE],
  );
  const env = { HYK459_MSG_SECRET: "front.part." + "pass" };
  assertMasked(
    "H5 env value across the name",
    `saw front.part.${KW_pass}: ${FAKE}`,
    "saw [filtered]",
    ["front", FAKE],
    env,
  );
  // `Basic` only starts a word once the env value glued before it is masked
  assertMasked(
    "H5 shape opened by an env value",
    `qqqqqqqqBasic Sec9+${KW_pass}: ${FAKE}`,
    "[filtered][filtered]",
    ["Sec9", FAKE],
    { HYK459_MSG_SECRET: "q".repeat(8) },
  );
  // the env value moves the cut, then the base64 run across the new cut moves it
  assertMasked(
    "H5 two steps",
    `blob ${B64_PLUS}+front.part.${KW_pass}: ${FAKE}`,
    "blob [filtered]",
    [...B64_PARTS, "front", FAKE],
    env,
  );
  // the base64 run moves the cut, then the token shape across the new cut does
  const ghHead = "gh" + "p_" + "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8";
  assertMasked(
    "H5 until nothing moves",
    `blob ${ghHead}+StU7vWx8YzA9bCd0${KW_pass}: ${FAKE}`,
    "blob [filtered]",
    ["gh" + "p_", "StU7vWx8", FAKE],
  );
  // cut moved into the middle of a long opaque run: the run's front goes too
  assertMasked(
    "H5 opaque run across the moved cut",
    `id ${"9f2c71ab".repeat(3)}9f2ctail.part.${KW_pass}: ${FAKE}`,
    "id [filtered]",
    ["9f2c71ab", FAKE],
    { HYK459_MSG_SECRET: "tail.part." + "pass" },
  );
});

test("메시지 ⑽ H6 env 값이 이름 낱말과 같아도 이름을 먼저 지우지 않아 뒤의 값이 남지 않는다", () => {
  const env = { HYK459_MSG_SECRET: KW_pass };
  assertMasked("H6", `${KW_pass}: ${FAKE}`, "[filtered]", [FAKE], env);
});

test("메시지 ⑽ H7 상한 경계: 가린 뒤에 400 자로 자른다 — 가림 글자가 경계에 걸려도 값 0 · 꼬리 400", () => {
  const value = "Zq" + "9-secret-value-H7";
  const over = "word ".repeat(79); // 395 characters
  const wantOver = `${over}[fil…`;
  assert.equal(wantOver.length, 400);
  assertMasked(
    "H7 mask across the cap",
    `${over}${KW_TOKEN}: ${value}`,
    wantOver,
    ["Zq"],
  );
  const envValue = "Zw" + "8-env-value-across-cap";
  const filler = "word ".repeat(78); // 390 characters
  const wantEnv = `${filler}[filtered…`;
  assert.equal(wantEnv.length, 400);
  assertMasked(
    "H7 env value across the cap",
    `${filler}${envValue} ${KW_TOKEN}: ${value}`,
    wantEnv,
    ["Zw8", "Zq"],
    { HYK459_MSG_SECRET: envValue },
  );
});

test("메시지 ⑽ P1 · P2 지나치지 않음: 이름 «앞» 의 exit= · signal= · 러너 경로 · 줄 번호 · 숫자는 그대로 읽힌다", () => {
  assertMasked(
    "P1",
    `exit=1 signal=null ${KW_pass}=${FAKE} runs=2`,
    "exit=1 signal=null [filtered]",
    [FAKE],
  );
  const cause =
    "failed in /home/runner/work/HARNESSENGINEERING/HARNESSENGINEERING/scripts/supervisor/worker-seat-settings.test.mjs:352:10 exit=1 ms=[12]";
  assertMasked("P2", `${cause} ${KW_token}: ${FAKE}`, `${cause} [filtered]`, [
    FAKE,
  ]);
});

test("메시지 ⑽ `::` · % 는 비밀 이름이 없는 줄에서 지금처럼 이스케이프된다 (⑷ 재료에서 대입만 뺀 것 · spec · TAP)", () => {
  const ghToken = "gh" + "p_" + "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2";
  const awsKey = "AK" + "IA" + "ABCDEFGHIJKLMNOP";
  const bearer = "Bearer " + "zz9plural-token-value-7f3a";
  const hex64 = "9f2c71ab".repeat(8);
  const envCanary = "canary-env-value-7e31-HYK459MSG";
  const dirty = `reads ${bearer} ${ghToken} ${awsKey} ${hex64} env ${envCanary} end ::error title=injected::boo 50% done`;
  const env = { HYK459_MSG_SECRET_KEY: envCanary };
  const spec = specOutput([
    { loc: MASK_LOC, name: "plain name", errLines: [dirty] },
  ]);
  const tap = tapLog([
    tapFailure("plain name", MASK_LOC, [`  error: '${dirty}'`]),
  ]);
  for (const [label, text] of [
    ["spec", spec],
    ["tap", tap],
  ]) {
    const lines = buildAnnotations(extractFailures(text), { env });
    assert.deepEqual(
      lines,
      [
        `${MASK_HEAD}reads [filtered] [filtered] [filtered] [filtered] env [filtered] end : :error title=injected: :boo 50%25 done`,
      ],
      label,
    );
  }
});

// ---------------------------------------------------------------------------
// HYK-459-ci-fail-msg-4: what may sit between the name and `:` / `=`, and
// characters a terminal does not show
// ---------------------------------------------------------------------------
const ESC = "\u001b";
const ZWSP = "\u200b";
// half of the name, so a zero-width character can sit inside it
const HALF_A = "pass";
const HALF_B = "wo" + "rd";

test("메시지 ⑾ 낀 글자 ⑴ 공백 뒤 따옴표 · ⑵ 따옴표 둘: 이름부터 줄 끝까지 가려진다", () => {
  const cases = [
    [`"${KW_pass} ": "${FAKE}"`, '"[filtered]'],
    [`${KW_token} " : ${FAKE}`, "[filtered]"],
    [`'"${KW_token}"' : ${FAKE}`, `'"[filtered]`],
    [`{\\"${KW_token} \\" : \\"${FAKE}\\"}`, '{\\"[filtered]'],
  ];
  for (const [input, want] of cases) assertMasked("⑾ 1-2", input, want, [FAKE]);
});

test("메시지 ⑾ 낀 글자 ⑶ 문자 집합 전환 ESC: `ESC ( B` 가 이름 뒤 · 이름 가운데 · 쌍점 앞에 와도 가려진다", () => {
  const cases = [
    [`${KW_token}${ESC}(B: ${FAKE}`, "[filtered]"],
    [`${KW_token}${ESC}(B${ESC}[m : ${FAKE}`, "[filtered]"],
    [`${KW_token}${ESC})0 : ${FAKE}`, "[filtered]"],
    [`${HALF_A}${ESC}(B${HALF_B}: ${FAKE}`, "[filtered]"],
  ];
  for (const [input, want] of cases) assertMasked("⑾ 3", input, want, [FAKE]);
});

test("메시지 ⑾ 낀 글자 ⑷ 글자로 찍힌 색(역슬래시 + x1B / u001b · 대소문자 둘 다): 이름 뒤에 와도 가려진다", () => {
  const cases = [];
  for (const code of ["x1B", "x1b", "u001b", "u001B", "X1B", "U001B"]) {
    cases.push([`${KW_token}\\${code}[39m: ${FAKE}`, "[filtered]"]);
  }
  cases.push(
    [`${KW_token}\\x1B[39m\\u001b[0m " : ${FAKE}`, "[filtered]"],
    [`${KW_token}\\\\u001b[38;5;196m: ${FAKE}`, "[filtered]"],
    // what `tput sgr0` prints, spelled out
    [`${KW_token}\\x1B(B\\x1B[m: ${FAKE}`, "[filtered]"],
    // the code in front of the name is part of the same word
    [`'\\x1B[31m${KW_token}\\x1B[39m: ${FAKE}'`, "'\\x1B[[filtered]"],
  );
  for (const [input, want] of cases) assertMasked("⑾ 4", input, want, [FAKE]);
});

test("메시지 ⑾ 낀 글자 ⑸ 너비 0 글자가 이름 가운데 · ⑹ 이름과 쌍점 사이: 가려진다", () => {
  const zeroWidth = [ZWSP, "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad"];
  for (const z of zeroWidth) {
    const code = z.codePointAt(0).toString(16);
    assertMasked(
      `⑾ 5 U+${code}`,
      `${HALF_A}${z}${HALF_B}: ${FAKE}`,
      "[filtered]",
      [FAKE],
    );
    assertMasked(`⑾ 6 U+${code}`, `${KW_pass}${z}: ${FAKE}`, "[filtered]", [
      FAKE,
    ]);
    assertMasked(
      `⑾ 6 U+${code} with spaces`,
      `${KW_token} ${z}${z} " : ${FAKE}`,
      "[filtered]",
      [FAKE],
    );
  }
});

test("메시지 ⑾ 낀 글자 ⑺ 등호판: 위 꼴의 `=` 도 가려진다", () => {
  const cases = [
    [`"${KW_pass} "= "${FAKE}"`, '"[filtered]'],
    [`${KW_token} " = ${FAKE}`, "[filtered]"],
    [`'"${KW_token}"' = ${FAKE}`, `'"[filtered]`],
    [`${KW_token}${ESC}(B=${FAKE}`, "[filtered]"],
    [`${KW_token}\\x1B[39m=${FAKE}`, "[filtered]"],
    [`${KW_token}\\u001b[39m = ${FAKE}`, "[filtered]"],
    [`${HALF_A}${ZWSP}${HALF_B}=${FAKE}`, "[filtered]"],
    [`${KW_pass}${ZWSP}=${FAKE}`, "[filtered]"],
  ];
  for (const [input, want] of cases) assertMasked("⑾ 7", input, want, [FAKE]);
});

test("메시지 ⑾ 낀 글자 ⑻ 이름이 줄 가운데: 앞글은 그대로 — 앞글에 너비 0 글자나 문자 집합 전환이 있어도 자리가 어긋나지 않는다", () => {
  const cases = [
    [`exit=1 cause ${KW_pass} ": ${FAKE} runs=2`, "exit=1 cause [filtered]"],
    [`a${ZWSP}b ${HALF_A}${ZWSP}${HALF_B}: ${FAKE}`, `a${ZWSP}b [filtered]`],
    [
      `${ZWSP}${ZWSP}one ${ZWSP} two ${KW_token}${ZWSP}: ${FAKE}`,
      `${ZWSP}${ZWSP}one ${ZWSP} two [filtered]`,
    ],
    // the ESC byte itself is dropped from the printed line, as before
    [
      `${ESC}(Bexit=1${ZWSP} ${HALF_A}${ZWSP}${HALF_B}: ${FAKE}`,
      `(Bexit=1${ZWSP} [filtered]`,
    ],
    // the earlier of the two places wins
    [`${HALF_A}${ZWSP}${HALF_B}: ${FAKE} ${KW_token}: x`, "[filtered]"],
    [`${KW_token}: x ${HALF_A}${ZWSP}${HALF_B}: ${FAKE}`, "[filtered]"],
    // here the charset switch takes the name's first letter: the line as it
    // is still finds it
    [`${ESC}(Access_${"key"}: ${FAKE}`, "([filtered]"],
    // ... and stays the cut when the other look only finds a later name
    [`${ESC}(Access_${"key"}: ${FAKE} ${KW_token}: x`, "([filtered]"],
  ];
  for (const [input, want] of cases) assertMasked("⑾ 8", input, want, [FAKE]);
});

test("메시지 ⑾ 시험 빈칸: 역따옴표 열쇠 · 두 번 나오는 env 값 · 색 글자가 이름 가운데", () => {
  assertMasked("backtick key", `\`${KW_token}\`: ${FAKE}`, "`[filtered]", [
    FAKE,
  ]);
  // the value shows twice; the second one runs across the name
  assertMasked(
    "env value twice",
    `front.part.${HALF_A} zz front.part.${KW_pass}: ${FAKE}`,
    "[filtered] zz [filtered]",
    ["front", FAKE],
    { HYK459_MSG_SECRET: "front.part." + HALF_A },
  );
  // direct call: the log reader strips color codes on its own
  const got = annotateNs.scrubMessage(
    `to${ESC}[31m${"ken"}${ESC}[39m: ${FAKE}`,
  );
  assert.equal(got, "[filtered]");
});

test("메시지 ⑾ 지나치지 않음: 이름 뒤에 쌍점이나 등호가 없는 보통 글은 글자 그대로", () => {
  const plain = [
    `read${"Token"} is not a function`,
    `${KW_token}-check.mjs:41:7`,
    `the ${KW_token} is missing: retry`,
    `expected '${KW_token}' to equal`,
    `the ${KW_token}\\x1B[39m is missing: retry`,
    `the ${HALF_A}${ZWSP}${HALF_B} is missing: retry`,
    `${ESC}(B${KW_token} "and" then: retry`,
  ];
  for (const input of plain) {
    const want = input.replace(ESC, "");
    assert.equal(annotateNs.scrubMessage(input), want);
  }
  for (const input of plain.slice(0, 6)) {
    assertMasked("⑾ keep", input, input, []);
  }
});

test("이름 가림 무변(msg-4 꼴): 사이에 낀 꼴 · 너비 0 글자 — scrubName 은 옛 판과 같은 출력", () => {
  const unchanged = [
    `"${KW_pass} ": "${FAKE}"`,
    `${KW_token}\\x1B[39m: ${FAKE}`,
    `${HALF_A}${ZWSP}${HALF_B}: ${FAKE}`,
  ];
  for (const input of unchanged) assert.equal(scrubName(input), input);
  assert.equal(
    scrubName(`${KW_token}${ESC}(B: ${FAKE}`),
    `${KW_token}(B: ${FAKE}`,
  );
});

// ---------------------------------------------------------------------------
// CLI always exits 0
// ---------------------------------------------------------------------------
test("CLI 는 어떤 입력에서도 종료 코드 0: 인자 없음(.harness 기본값) · 없는 디렉터리 · 로그 없는 디렉터리 · 파일을 디렉터리 자리에 · 쓰레기 바이트 · 빈 로그 — 그리고 매번 주석 1건 이상(조용한 0건 없음)", () => {
  const cases = [];
  // no args -> default ".harness" relative to the child's cwd; run it in an
  // empty temp dir so the real repo's .harness is never read
  const emptyCwd = mkdtempSync(join(tmpdir(), "ci-fail-annotate-cwd-"));
  try {
    cases.push([
      "no args",
      spawnSync(process.execPath, [SCRIPT], {
        encoding: "utf8",
        cwd: emptyCwd,
      }),
    ]);
  } finally {
    rmSync(emptyCwd, { recursive: true, force: true });
  }
  // HYK-510: 공용 os.tmpdir() 바로 아래 고정 이름 대신, 이 시험이 mkdtemp 로 만든
  // 합성 부모 폴더 안의 없는 하위 폴더를 «없는 폴더» 로 준다.
  const absentParent = mkdtempSync(join(tmpdir(), "ci-fail-annotate-absent-"));
  try {
    cases.push([
      "missing dir",
      runCli([join(absentParent, "ci-fail-annotate-nonexistent-dir-0")]),
    ]);
  } finally {
    rmSync(absentParent, { recursive: true, force: true });
  }
  const bareDir = mkdtempSync(join(tmpdir(), "ci-fail-annotate-bare-"));
  try {
    // a directory that exists but holds no full-runner-<N>.log
    cases.push(["no logs in dir", runCli([bareDir])]);
  } finally {
    rmSync(bareDir, { recursive: true, force: true });
  }
  withLogDir("x", {}, (dir) => {
    // a FILE where a directory is expected
    cases.push([
      "file instead of dir",
      runCli([join(dir, "full-runner-1.log")]),
    ]);
  });
  withLogDir(
    Buffer.from([0, 255, 254, 1, 2, 3]).toString("latin1"),
    {},
    (p) => {
      cases.push(["garbage bytes", runCli([p])]);
    },
  );
  withLogDir("", {}, (p) => {
    cases.push(["empty log", runCli([p])]);
  });
  for (const [label, res] of cases) {
    assert.equal(
      res.status,
      0,
      `${label}: exit ${res.status} stderr=${res.stderr}`,
    );
    const lines = annotationLines(res.stdout.split(/\r?\n/));
    assert.ok(
      lines.length >= 1,
      `${label}: expected at least one annotation, got ${JSON.stringify(res.stdout)}`,
    );
    assert.match(
      lines[0],
      /^::error title=failed tests not extracted::/,
      label,
    );
  }
});

test("러너 로그 고르기: 가장 큰 N 의 full-runner-<N>.log 와 같은 N 의 -serial.log 쌍만 읽는다 (옛 N 의 실패는 섞이지 않는다) · 직렬 패스 실패도 합쳐진다", () => {
  assert.deepEqual(
    pickLatestRunnerLogs([
      "full-runner-1.log",
      "full-runner-10.log",
      "full-runner-9.log",
      "full-runner-9-serial.log",
      "full-runner-10-serial.log",
      "runner-receipt-run10.json",
      "full-runner-x.log",
    ]),
    {
      n: 10,
      main: "full-runner-10.log",
      serial: "full-runner-10-serial.log",
    },
  );
  assert.equal(pickLatestRunnerLogs(["runner-receipt-run1.json"]), null);
  assert.equal(
    pickLatestRunnerLogs(["full-runner-3.log", "full-runner-2-serial.log"])
      .serial,
    null,
  );

  const dir = mkdtempSync(join(tmpdir(), "ci-fail-annotate-pick-"));
  try {
    writeFileSync(
      join(dir, "full-runner-1.log"),
      specOutput([
        { loc: "scripts/check/stale.test.mjs:1:1", name: "stale run failure" },
      ]),
    );
    writeFileSync(
      join(dir, "full-runner-2.log"),
      specOutput([
        {
          loc: "scripts/check/main-pass.test.mjs:2:1",
          name: "main pass failure",
        },
      ]),
    );
    writeFileSync(
      join(dir, "full-runner-2-serial.log"),
      specOutput(
        [
          {
            loc: "templates/harness-init/serial.test.mjs:3:1",
            name: "serial pass failure",
          },
        ],
        { tests: 7 },
      ),
    );
    const r = extractFromLogDir(dir);
    assert.deepEqual(r.items.map((i) => i.name).sort(), [
      "main pass failure",
      "serial pass failure",
    ]);
    assert.equal(r.runNumber, 2);
    assert.equal(r.summary.fail, 2);
    assert.equal(r.summary.tests, 47);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("생산자-소비자 연결: runner-receipt-writer 의 allocateRunSlot 이 실제로 할당한 로그 경로를 이 스크립트가 읽는다 + 접두사·직렬 이름·디렉터리 이름이 러너 소스와 같다 (이름이 바뀌면 RED)", () => {
  assert.equal(RUNNER_LOG_PREFIX, PRODUCER_LOG_PREFIX);
  assert.equal(DEFAULT_LOG_DIR, ".harness");
  const runnerSource = readFileSync(
    join(HERE, "isolated-suite-runner.mjs"),
    "utf8",
  );
  assert.ok(
    runnerSource.includes('join(root, ".harness")'),
    'isolated-suite-runner.mjs no longer allocates its slot under join(root, ".harness")',
  );
  assert.ok(
    runnerSource.includes('mainLogPath.replace(/\\.log$/, "-serial.log")'),
    "isolated-suite-runner.mjs no longer derives the -serial.log name this reader pairs with",
  );
  const dir = mkdtempSync(join(tmpdir(), "ci-fail-annotate-slot-"));
  try {
    const slot = allocateRunSlot({ harnessDir: dir });
    writeFileSync(
      slot.logPath,
      specOutput([
        {
          loc: "scripts/check/real-slot.test.mjs:4:1",
          name: "found via the real allocator",
        },
      ]),
    );
    assert.equal(
      basename(slot.logPath),
      `${PRODUCER_LOG_PREFIX}${slot.runNumber}.log`,
    );
    const res = runCli([dir]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /found via the real allocator/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("annotateOutput(text) = extract + build 한 번에 (함수 직접)", () => {
  const out = annotateOutput(
    specOutput([{ loc: "scripts/check/foo.test.mjs:8:1", name: "one" }]),
  );
  assert.equal(annotationLines(out).length, 1);
});

// ---------------------------------------------------------------------------
// ⑺ enforce.yml structure (the working-tree file, parsed line-wise)
// ---------------------------------------------------------------------------
// the indented body of a `run: |` block that starts after line index `from`
function readRunBlock(lines, from) {
  const body = [];
  for (let j = from; j < lines.length; j++) {
    const l = lines[j];
    if (l.trim() === "") {
      body.push("");
    } else if (/^ {9,}/.test(l)) {
      body.push(l.trim());
    } else {
      break;
    }
  }
  return body.join("\n").trim();
}

function readStepKeys(step) {
  step.keys = new Map();
  step.run = null;
  for (let i = 1; i < step.lines.length; i++) {
    const km = /^ {8}([A-Za-z][\w-]*):(.*)$/.exec(step.lines[i]);
    if (!km) continue;
    const value = km[2].trim();
    step.keys.set(km[1], value);
    if (km[1] !== "run") continue;
    step.run = /^[|>]/.test(value) ? readRunBlock(step.lines, i + 1) : value;
  }
}

function readSteps(text) {
  const steps = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^ {6}- name: (.*)$/.exec(line);
    if (m) {
      cur = { name: m[1].trim(), lines: [line] };
      steps.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  steps.forEach(readStepKeys);
  return steps;
}

const TEST_STEP_NAME =
  "check test suites (scripts/check + scripts/relay + scripts/relay/adapters + scripts/supervisor + templates/harness-init *.test.mjs)";

function workflow() {
  const text = readFileSync(ENFORCE_YML_PATH, "utf8");
  const steps = readSteps(text);
  const i = steps.findIndex((s) => s.name === TEST_STEP_NAME);
  return { text, steps, i };
}

// The `check test suites` step exactly as it stood at base 41df4ce (the head
// of PR 389): command, name and the two env lines. HYK-459 must not touch it
// -- the exit code of this step IS the job result, and an unchanged command
// with no pipe keeps it by construction. Pinned as a literal (not read from
// git) so the cell keeps working after the base commit stops being a
// convenient thing to fetch.
const BASE_TEST_STEP_TEXT = [
  `      - name: ${TEST_STEP_NAME}`,
  "        run: npm test",
  "        env:",
  '          HARNESS_FULL_AMBIENT_SWEEP: "1"',
  "          HARNESS_AMBIENT_SWEEP_MARKER: ${{ runner.temp }}/ambient-sweep-ran.json",
].join("\n");

test("⑺ enforce.yml 시험 단계: base 41df4ce 와 바이트 동일 — 이름 · run: npm test(파이프 · pipefail · tee 없음) · env 두 줄 · shell/if/예외 키 없음", () => {
  const { text, steps, i } = workflow();
  assert.notEqual(i, -1, "test step not found by its exact name");
  const step = steps[i];
  // byte-identical head of the step block, and it occurs exactly once
  assert.equal(
    step.lines.slice(0, 5).join("\n"),
    BASE_TEST_STEP_TEXT,
    "the test step's first five lines must equal the base-41df4ce text byte for byte",
  );
  assert.equal(text.split(BASE_TEST_STEP_TEXT).length - 1, 1);
  assert.equal(
    step.run,
    "npm test",
    "the test step must run exactly `npm test`",
  );
  for (const key of [
    "shell",
    "if",
    "continue-on-error",
    "timeout-minutes",
    "working-directory",
  ]) {
    assert.equal(
      step.keys.has(key),
      false,
      `the test step must not carry ${key}:`,
    );
  }
  assert.deepEqual([...step.keys.keys()], ["run", "env"]);
});

test("⑺ enforce.yml 요약 단계: 시험 단계 바로 다음 · if: failure() 정확히 그 값 · 예외 키 없음 · 러너 로그 디렉터리(.harness)로 새 스크립트 호출 · || echo 로 항상 exit 0 · 다음 단계는 ambient-sweep 보고 · 워크플로 전체에서 step-level if: 는 이것 하나", () => {
  const { text, steps, i } = workflow();
  const ann = steps[i + 1];
  assert.ok(ann, "no step after the test step");
  assert.match(ann.name, /^annotate failed test suites \(HYK-459 /);
  assert.equal(
    ann.keys.get("if"),
    "failure()",
    "summary step must run on failure() only",
  );
  for (const key of ["continue-on-error", "shell", "needs", "env"]) {
    assert.equal(
      ann.keys.has(key),
      false,
      `summary step must not carry ${key}:`,
    );
  }
  assert.equal(
    ann.run,
    `node scripts/check/ci-fail-annotate.mjs ${DEFAULT_LOG_DIR} || echo "::error title=failed tests not extracted::the annotate script itself failed to run -- open the step log"`,
  );
  // exit 0 by construction: the script itself exits 0 (CLI tests above) and a
  // failure to even start it is turned into an annotation, never a non-zero
  assert.equal(
    /\bexit\s+[1-9]/.test(ann.run),
    false,
    "no explicit non-zero exit",
  );
  assert.equal(/\bset -e\b/.test(ann.run), false);
  assert.match(steps[i + 2].name, /^ambient-sweep report \(HYK-477\)$/);
  // exactly one step-level if: in the whole workflow, and it is this one
  assert.deepEqual(
    steps.filter((s) => s.keys.has("if")).map((s) => s.name),
    [ann.name],
  );
  assert.equal(/continue-on-error/.test(text), false);
});

test("⑺ 합성 직접 구동: 구조 판독기는 파이프가 붙은 시험 단계 · if: always() 요약 단계 · 다른 키가 낀 단계를 구별한다 (헛시험이 아님)", () => {
  const fake = [
    "      - name: " + TEST_STEP_NAME,
    "        run: |",
    '          npm test 2>&1 | tee "$RUNNER_TEMP/x.log"',
    "        env:",
    '          HARNESS_FULL_AMBIENT_SWEEP: "1"',
    "      - name: annotate failed test suites (HYK-459 x)",
    "        if: always()",
    "        run: echo hi",
    "",
  ].join("\n");
  const steps = readSteps(fake);
  assert.equal(steps.length, 2);
  assert.notEqual(steps[0].run, "npm test");
  assert.notEqual(steps[0].lines.slice(0, 5).join("\n"), BASE_TEST_STEP_TEXT);
  assert.equal(steps[1].keys.get("if"), "always()");
});

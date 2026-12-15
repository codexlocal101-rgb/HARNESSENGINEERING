// HYK-368-ci-skip-observe-1: drives scripts/check/ci-skip-observe.mjs against
// SYNTHETIC runner logs written into mkdtemp dirs -- never the real `.harness`,
// never a real CI run, never a real GitHub call. Every expected value below is
// a hand-written literal (the observer's own output is never used to build an
// expectation).
//
// What is pinned: (1) the spec-reporter skip-line extraction, (2) the
// registry comparison (registered / NOT registered / registry-unseen), (3) the
// "observation unavailable" ERROR for every missing/unreadable input (never a
// silent zero), (4) the verdict (HYK-368-skip-red-2-1, slice 2 GATE): rc 1 for
// a NOT-registered skip, a failed cross-check or an observer that cannot tell,
// rc 0 otherwise -- and a registry entry nobody skipped is only a ::warning,
// (5) the annotation caps, (6) the real registry file's own shape + the
// "executor-absent skips are NOT registered" rule, (7) the wiring in
// ambient-sweep-report.mjs lives in ambient-sweep-report.test.mjs (the report
// line's bytes unchanged, the observer's verdict folded into the exit code).
//
// HONEST LIMIT: the spec skip-line shape (`﹣ <name> (<ms>ms) # <reason>`) was
// captured on this machine's Node (v26); CI pins Node 20 whose spec reporter
// was NOT run here. A shape change degrades to the "extracted count != runner
// summary" ERROR (red, slice 2), never to a silent 0 -- and the first CI run of
// this change is where that would show.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractSkips,
  observeSkips,
  runObserveCli,
  loadRegistry,
  MAX_UNREGISTERED_SHOWN,
  MAX_REGISTERED_SHOWN,
} from "./ci-skip-observe.mjs";

const SKIP = "﹣"; // ﹣ small hyphen-minus: the spec reporter's skip symbol
const INFO = "ℹ"; // ℹ

function skipLine(name, reason, indent = "") {
  return `${indent}${SKIP} ${name} (0.5ms) # ${reason}`;
}
function passLine(name, indent = "") {
  return `${indent}✔ ${name} (0.5ms)`;
}
function summaryLines({ tests, skipped }) {
  return [
    `${INFO} tests ${tests}`,
    `${INFO} suites 0`,
    `${INFO} pass ${tests - skipped}`,
    `${INFO} fail 0`,
    `${INFO} cancelled 0`,
    `${INFO} skipped ${skipped}`,
    `${INFO} todo 0`,
    `${INFO} duration_ms 12.5`,
  ];
}
function spec(lines) {
  return `${lines.join("\n")}\n`;
}

// Hand-written expected text of the slice-2 red annotation (never built from
// the production module). `n` is the NOT-registered count in the header.
const UNREG_ERR = "::error title=ci-skip-observe unregistered::";
function unregHeader(n) {
  return `NOT-registered skipped cells (${n}) -- add ONE entry per cell to the \`entries\` array of scripts/check/ci-legit-skips.json (append an object after the last entry), or fix the cause of the skip:`;
}
const ENTRY_SHAPE_LINE =
  'Entry shape (copy an existing entry of that file): {"id": "<unique-short-id>", "name": "<the FULL cell name above, character for character>", "file": "<test file path>", "reason": "...", "basis": "...", "why_ci_cannot": "...", "recheck_when": "..."}';
const REGISTRABLE_RULE_LINE =
  "Register ONLY a skip the CI job structurally cannot avoid. A skip caused by pwsh, gitleaks or POSIX sh missing is NOT registrable: the job guarantees those, so such a skip means the job itself broke -- fix the job.";
const LOG_WHERE_TEXT =
  "red on purpose: without the runner log this step cannot tell which test cells were skipped. Look at the 'check test suites' step above: the runner writes .harness/full-runner-<N>.log inside the checkout (no log = the runner did not start or died early)";
const REGISTRY_WHERE_TEXT =
  'red on purpose: without a readable registry this step cannot tell which skips are legitimate. Open scripts/check/ci-legit-skips.json: it needs a top-level "entries" array, every entry a non-empty id / name / reason / basis, and unique ids';
const INTERNAL_WHERE_TEXT =
  "red on purpose: the skip observer itself failed. Re-run the job; if it repeats, run `node scripts/check/ci-skip-observe.mjs .harness` in the same checkout";
const CROSS_CHECK_WHERE_TEXT =
  "red on purpose: the skip list cannot be trusted without the cross-check. Compare the skipped cells with the `skipped N` line at the end of .harness/full-runner-<N>.log (the 'check test suites' step above)";
// the whole `unregistered` annotation for cells already formatted as body lines
function unregError(cellLines) {
  return (
    UNREG_ERR +
    [
      unregHeader(cellLines.length),
      ...cellLines,
      ENTRY_SHAPE_LINE,
      REGISTRABLE_RULE_LINE,
    ].join("%0A")
  );
}

const REGISTRY = {
  version: 1,
  entries: [
    {
      id: "alpha",
      name: "synthetic-alpha cell",
      file: "scripts/check/synthetic.test.mjs",
      reason: "synthetic reason A",
      basis: "synthetic basis A",
    },
    {
      id: "beta",
      name: "synthetic-beta cell",
      file: "scripts/check/synthetic.test.mjs",
      reason: "synthetic reason B",
      basis: "synthetic basis B",
    },
  ],
};

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "ci-skip-observe-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function writeLog(dir, name, text) {
  writeFileSync(join(dir, name), text, "utf8");
}
function writeRegistry(dir, obj = REGISTRY) {
  const p = join(dir, "registry.json");
  writeFileSync(p, typeof obj === "string" ? obj : JSON.stringify(obj), "utf8");
  return p;
}

test("extractSkips: spec 줄에서 skip 칸 이름과 사유만 뽑는다 (통과·todo 줄은 안 뽑고, 들여쓰기·색 문자 무관)", () => {
  const text = spec([
    passLine("plain pass"),
    skipLine("opt skip true", "SKIP"),
    skipLine("opt skip reason", "no pwsh here (사유: 실행기 부재)"),
    "▶ suite A",
    skipLine("nested skipped", "nested reason", "  "),
    `  ✔ todo one (0.1ms) # later`,
    `\u001b[90m${SKIP} colored skip (0.1ms) # SKIP\u001b[39m`,
    ...summaryLines({ tests: 6, skipped: 4 }),
  ]);
  const { skips, summarySkipped } = extractSkips(text);
  assert.deepEqual(skips, [
    { name: "opt skip true", reason: "SKIP" },
    { name: "opt skip reason", reason: "no pwsh here (사유: 실행기 부재)" },
    { name: "nested skipped", reason: "nested reason" },
    { name: "colored skip", reason: "SKIP" },
  ]);
  assert.equal(summarySkipped, 4);
});

test("extractSkips: 입력이 문자열이 아니거나 비어 있으면 skip 0 · 요약 null (던지지 않는다)", () => {
  assert.deepEqual(extractSkips(undefined), {
    skips: [],
    summarySkipped: null,
  });
  assert.deepEqual(extractSkips(""), { skips: [], summarySkipped: null });
});

test("1b RED→GREEN: 합성 spec 로그에 등록 밖 skip 1개 -> ::error 에 그 이름 + 등록부에 넣을 자리, rc 1 (slice 2)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("synthetic-alpha cell", "SKIP"),
        skipLine("brand new unregistered cell", "pwsh 없음 -- 검증 불가"),
        ...summaryLines({ tests: 10, skipped: 2 }),
      ]),
    );
    const registryPath = writeRegistry(dir);
    const res = observeSkips({ dir, registryPath });
    assert.equal(res.rc, 1);
    // 1b (판정 1520 §1 ①): the NOT-registered group is ONE annotation with a
    // header line + one body line per cell, newlines encoded as `%0A`; the
    // registered group is a second (notice) annotation. Slice 2: the
    // NOT-registered one is an ::error that also says where the entry goes.
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 2 skipped · 1 registered · 1 NOT registered · 1 registry entry unseen · step result: FAIL",
      unregError(["brand new unregistered cell -- pwsh 없음 -- 검증 불가"]),
      "::notice title=ci-skip-observe registered::registered skipped cells (1):%0A[alpha] synthetic-alpha cell",
      "::warning title=ci-skip-observe registry-unseen::1 registry entry matched no skipped cell this run: beta",
    ]);
  });
});

test("등록 안 skip -> 등록 밖 0 (등록 밖 줄이 없다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-2.log",
      spec([
        skipLine("synthetic-alpha cell", "SKIP"),
        skipLine("synthetic-beta cell", "reason B"),
        ...summaryLines({ tests: 5, skipped: 2 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    // 0 NOT registered: no `unregistered` notice at all; the two registered
    // cells are listed (with their registry ids) in the `registered` notice.
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 2 [main]: 2 skipped · 2 registered · 0 NOT registered · 0 registry entries unseen · step result: pass",
      "::notice title=ci-skip-observe registered::registered skipped cells (2):%0A[alpha] synthetic-alpha cell%0A[beta] synthetic-beta cell -- reason B",
    ]);
    assert.ok(
      !res.lines.some((l) => l.includes("ci-skip-observe unregistered")),
    );
  });
});

test("skip 0 건 + 요약 skipped 0 -> 정상 0건 notice (관측 불가가 아니다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([passLine("only pass"), ...summaryLines({ tests: 1, skipped: 0 })]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 0 skipped · 0 registered · 0 NOT registered · 2 registry entries unseen · step result: pass",
      "::warning title=ci-skip-observe registry-unseen::2 registry entries matched no skipped cell this run: alpha, beta",
    ]);
  });
});

test("가장 큰 N 의 main + serial 로그를 함께 읽는다 (작은 N 은 안 읽는다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("stale old run skip", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    writeLog(
      dir,
      "full-runner-3.log",
      spec([
        skipLine("main pass skip", "SKIP"),
        ...summaryLines({ tests: 2, skipped: 1 }),
      ]),
    );
    writeLog(
      dir,
      "full-runner-3-serial.log",
      spec([
        skipLine("serial family skip", "serial reason"),
        ...summaryLines({ tests: 3, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    assert.equal(
      res.lines[0],
      "::notice title=ci-skip-observe::run 3 [main+serial]: 2 skipped · 0 registered · 2 NOT registered · 2 registry entries unseen · step result: FAIL",
    );
    // main-log skip first, then the serial-log skip, both in ONE annotation.
    assert.equal(
      res.lines[1],
      unregError(["main pass skip", "serial family skip -- serial reason"]),
    );
    assert.ok(!res.lines.some((l) => l.includes("stale old run skip")));
  });
});

test("관측 불가: 로그 디렉터리 없음 -> 'OBSERVATION UNAVAILABLE' ::error 1건 · rc 1 + 어디를 볼지 (0건으로 접지 않는다)", () => {
  withDir((dir) => {
    const res = observeSkips({
      dir: join(dir, "no-such-dir"),
      registryPath: writeRegistry(dir),
    });
    assert.equal(res.rc, 1);
    assert.equal(res.lines.length, 1);
    assert.match(
      res.lines[0],
      /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- runner log directory .*no-such-dir is missing or unreadable -- red on purpose: /,
    );
    assert.ok(res.lines[0].endsWith(` -- ${LOG_WHERE_TEXT}`));
    assert.ok(!res.lines[0].includes("0 skipped"));
  });
});

test("관측 불가: 디렉터리는 있으나 full-runner-<N>.log 가 없음 -> ::error 1건 · rc 1", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "unrelated.txt"), "x", "utf8");
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    assert.equal(res.lines.length, 1);
    assert.match(
      res.lines[0],
      /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- no full-runner-<N>\.log under .* -- red on purpose: /,
    );
    assert.ok(res.lines[0].endsWith(` -- ${LOG_WHERE_TEXT}`));
  });
});

test("관측 불가: 로그 읽기 실패(주입) -> ::error 1건 · rc 1", () => {
  withDir((dir) => {
    writeLog(dir, "full-runner-1.log", "x");
    const registryPath = writeRegistry(dir);
    const res = observeSkips({
      dir,
      registryPath,
      readFile: (p, enc) => {
        if (String(p).endsWith("full-runner-1.log")) throw new Error("EIO");
        return readFileSync(p, enc);
      },
    });
    assert.equal(res.rc, 1);
    assert.equal(res.lines.length, 1);
    assert.equal(
      res.lines[0],
      `::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- runner log full-runner-1.log is unreadable -- ${LOG_WHERE_TEXT}`,
    );
  });
});

test("관측 불가: 등록부가 없거나 깨짐 -> ::error 1건(등록부 사유 + 열어 볼 파일) · rc 1", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([skipLine("x", "SKIP"), ...summaryLines({ tests: 1, skipped: 1 })]),
    );
    const missing = observeSkips({ dir, registryPath: join(dir, "nope.json") });
    const broken = observeSkips({
      dir,
      registryPath: writeRegistry(dir, "{ not json"),
    });
    const invalid = observeSkips({
      dir,
      registryPath: writeRegistry(dir, {
        version: 1,
        entries: [{ id: "a", name: "" }],
      }),
    });
    for (const res of [missing, broken, invalid]) {
      assert.equal(res.rc, 1);
      assert.equal(res.lines.length, 1);
      assert.match(
        res.lines[0],
        /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- registry .* unreadable or invalid: /,
      );
      assert.ok(res.lines[0].endsWith(` -- ${REGISTRY_WHERE_TEXT}`));
    }
  });
});

test("요약 줄 없음(끊긴 로그) -> 이름은 보이되 '교차 확인 불가' ::error 가 붙고 rc 1", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([skipLine("cut off skip", "SKIP")]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    assert.ok(
      res.lines.includes(
        `::error title=ci-skip-observe summary::no 'skipped N' summary line in the runner log(s) -- extracted count cannot be cross-checked (log cut off, or the reporter shape differs) -- ${CROSS_CHECK_WHERE_TEXT}`,
      ),
    );
    assert.ok(res.lines.includes(unregError(["cut off skip"])));
  });
});

test("추출 수 != 요약 skipped -> '불일치' ::error · rc 1 (모양이 달라 못 뽑은 skip 이 조용히 빠지지 않는다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("only one extracted", "SKIP"),
        ...summaryLines({ tests: 4, skipped: 3 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    assert.ok(
      res.lines.includes(
        `::error title=ci-skip-observe mismatch::extracted 1 skip name(s) but the runner summary says skipped=3 -- some skipped cell was not extracted (shape differs? suite-level skip?) -- ${CROSS_CHECK_WHERE_TEXT}`,
      ),
    );
  });
});

// Helper for the cap cells: a log with `n` NOT-registered skips named
// `unreg cell 1..n`, and the body of the `unregistered` ::error split on the
// `%0A` newline encoding.
function unregisteredBodyLines(n) {
  let body = [];
  withDir((dir) => {
    const skips = [];
    for (let i = 1; i <= n; i++)
      skips.push(skipLine(`unreg cell ${i}`, "SKIP"));
    writeLog(
      dir,
      "full-runner-1.log",
      spec([...skips, ...summaryLines({ tests: n, skipped: n })]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    const notices = res.lines.filter((l) => l.startsWith(UNREG_ERR));
    assert.equal(notices.length, 1, "exactly ONE unregistered annotation");
    assert.ok(
      !notices[0].includes("\n"),
      "an annotation is a single stdout line",
    );
    body = notices[0].slice(UNREG_ERR.length).split("%0A");
    // total annotations: summary + unregistered + registry-unseen = 3 (<= 5)
    assert.equal(res.lines.length, 3, `lines=${res.lines.length}`);
  });
  return body;
}

test("annotation 상한: 등록 밖 63건 -> 이름 60줄 + '3 more' 1줄 + 안내 2줄 (::error 는 1장 · 총 annotation 수 상한 안)", () => {
  assert.equal(MAX_UNREGISTERED_SHOWN, 60);
  const body = unregisteredBodyLines(63);
  // header + 60 name lines + 1 "more" line + 2 guidance lines
  assert.equal(body.length, 64);
  assert.equal(body[0], unregHeader(63));
  assert.equal(body[1], "unreg cell 1");
  assert.equal(body[60], "unreg cell 60");
  assert.equal(
    body[61],
    "3 more NOT-registered skip(s) not shown (63 total, 60 shown)",
  );
  assert.equal(body[62], ENTRY_SHAPE_LINE);
  assert.equal(body[63], REGISTRABLE_RULE_LINE);
  assert.ok(!body.includes("unreg cell 61"));
});

test("annotation 상한(경계): 등록 밖 정확히 60건 -> 60줄 전부, '외 n' 줄 없음 / 61건 -> 60줄 + '1 more' (안내 2줄은 둘 다 뒤에 붙는다)", () => {
  const exactly60 = unregisteredBodyLines(60);
  assert.equal(exactly60.length, 63); // header + 60 + 2 guidance
  assert.equal(exactly60[0], unregHeader(60));
  assert.equal(exactly60[60], "unreg cell 60");
  assert.deepEqual(exactly60.slice(61), [
    ENTRY_SHAPE_LINE,
    REGISTRABLE_RULE_LINE,
  ]);
  assert.ok(!exactly60.some((l) => l.includes("more NOT-registered")));
  const over = unregisteredBodyLines(61);
  assert.equal(over.length, 64);
  assert.equal(over[0], unregHeader(61));
  assert.equal(over[60], "unreg cell 60");
  assert.equal(
    over[61],
    "1 more NOT-registered skip(s) not shown (61 total, 60 shown)",
  );
  assert.deepEqual(over.slice(62), [ENTRY_SHAPE_LINE, REGISTRABLE_RULE_LINE]);
  assert.ok(!over.includes("unreg cell 61"));
});

test("등록 밖 8건 -> 예전에는 5건에서 잘렸지만 이제 ::error 1장에 8줄 전부 (다섯 건 상한 폐기) + 안내 2줄", () => {
  const body = unregisteredBodyLines(8);
  assert.deepEqual(body, [
    unregHeader(8),
    "unreg cell 1",
    "unreg cell 2",
    "unreg cell 3",
    "unreg cell 4",
    "unreg cell 5",
    "unreg cell 6",
    "unreg cell 7",
    "unreg cell 8",
    ENTRY_SHAPE_LINE,
    REGISTRABLE_RULE_LINE,
  ]);
});

test("등록 안 notice 도 같은 상한: 등록 안 61건 -> 60줄([id] 붙음) + '1 more registered' 1줄, 등록 밖 notice 는 없다", () => {
  withDir((dir) => {
    // exact-match registry: one entry per cell (a1 .. a61), name = the whole
    // skip name `synthetic-alpha cell <i>`
    const skips = [];
    const entries = [];
    for (let i = 1; i <= 61; i++) {
      skips.push(skipLine(`synthetic-alpha cell ${i}`, "SKIP"));
      entries.push({
        id: `a${i}`,
        name: `synthetic-alpha cell ${i}`,
        file: "scripts/check/synthetic.test.mjs",
        reason: "synthetic reason",
        basis: "synthetic basis",
      });
    }
    writeLog(
      dir,
      "full-runner-1.log",
      spec([...skips, ...summaryLines({ tests: 61, skipped: 61 })]),
    );
    const res = observeSkips({
      dir,
      registryPath: writeRegistry(dir, { version: 1, entries }),
    });
    assert.equal(res.rc, 0);
    assert.equal(MAX_REGISTERED_SHOWN, 60);
    const notices = res.lines.filter((l) =>
      l.startsWith("::notice title=ci-skip-observe registered::"),
    );
    assert.equal(notices.length, 1);
    const body = notices[0]
      .slice("::notice title=ci-skip-observe registered::".length)
      .split("%0A");
    assert.equal(body.length, 62);
    assert.equal(body[0], "registered skipped cells (61):");
    assert.equal(body[1], "[a1] synthetic-alpha cell 1");
    assert.equal(body[60], "[a60] synthetic-alpha cell 60");
    assert.equal(
      body[61],
      "1 more registered skip(s) not shown (61 total, 60 shown)",
    );
    assert.ok(
      !res.lines.some((l) => l.includes("ci-skip-observe unregistered")),
    );
  });
});

test("긴 이름 · 긴 사유는 줄 안에서 잘린다(이름 100자 · 사유 60자 + '…'), 줄 수는 늘지 않는다", () => {
  withDir((dir) => {
    const longName = `${"n".repeat(99)}XYZ`; // 102 chars -> first 99 + "…"
    const longReason = `${"r".repeat(59)}XYZ`; // 62 chars -> first 59 + "…"
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(longName, longReason),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(
      res.lines[1],
      unregError([`${"n".repeat(99)}… -- ${"r".repeat(59)}…`]),
    );
  });
});

test("이름 안의 '::' · 줄바꿈 · 시크릿 모양은 두 번째 워크플로 명령을 못 연다 (scrub + 이스케이프)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("evil ::error::boom 100%", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    const nameLine = res.lines.find((l) => l.includes("unregistered"));
    assert.equal(nameLine, unregError(["evil : :error: :boom 100%25"]));
  });
});

// 1520 §1-2 ⓐ (must not weaken): with several names in ONE notice, a name can
// still neither open a second workflow command nor forge an extra body line.
test("이름 안의 '::' · '%0A' · '%0D' · '%' 는 여러 이름이 든 notice 1장에서도 줄을 위장하지 못한다 (본문 줄 수 = 헤더 + 이름 수)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("forge %0A::error::line two", "reason %0D::warning::x"),
        skipLine("::error::first", "SKIP"),
        skipLine("plain 100% name", "SKIP"),
        ...summaryLines({ tests: 3, skipped: 3 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    // the whole result is single stdout lines (no raw CR / LF anywhere)
    for (const l of res.lines)
      assert.ok(!/[\r\n]/.test(l), `raw newline in ${l}`);
    // `%` is escaped to `%25` FIRST, so the typed text `%0A` / `%0D` stays
    // text (`%250A` / `%250D`) and only our own joins are real `%0A`.
    assert.equal(
      res.lines[1],
      unregError([
        "forge %250A: :error: :line two -- reason %250D: :warning: :x",
        ": :error: :first",
        "plain 100%25 name",
      ]),
    );
    // exactly header + 3 cells + 2 guidance lines = 6 body lines
    const body = res.lines[1].slice(UNREG_ERR.length).split("%0A");
    assert.equal(body.length, 6);
    // and no body line carries a `::` that could open a second command
    for (const l of body) assert.ok(!l.includes("::"), `:: in body line ${l}`);
  });
});

test("로그 안에서 이름이 물리적으로 두 줄로 쪼개져 있어도 notice 는 추출된 skip 하나당 한 줄이다 (CR 이 낀 줄은 추출 안 됨 -> 불일치 notice)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      `${SKIP} head of a name\nreal tail (0.5ms) # SKIP\n${SKIP} cr\rinside (0.5ms) # SKIP\n${summaryLines({ tests: 2, skipped: 2 }).join("\n")}\n`,
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 1);
    // only `real tail` is extracted (fallback shape: first token + name); the
    // line with a lone CR inside the name does not match at all.
    assert.equal(res.lines[1], unregError(["tail"]));
    assert.ok(
      res.lines.includes(
        `::error title=ci-skip-observe mismatch::extracted 1 skip name(s) but the runner summary says skipped=2 -- some skipped cell was not extracted (shape differs? suite-level skip?) -- ${CROSS_CHECK_WHERE_TEXT}`,
      ),
    );
  });
});

test("CLI(runObserveCli): 관측 불가 입력은 1 을 돌려주고 ::error 줄을 쓴다 (없는 디렉터리 · 던지는 readdir · 단 stdout 이 닫혀도 판정은 그대로)", () => {
  const written = [];
  const rc1 = runObserveCli(["no-such-dir-anywhere"], {
    write: (s) => written.push(s),
  });
  assert.equal(rc1, 1);
  assert.match(
    written.join(""),
    /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE/,
  );
  const written2 = [];
  const rc2 = runObserveCli(["x"], {
    readdir: () => {
      throw new TypeError("boom");
    },
    write: (s) => written2.push(s),
  });
  assert.equal(rc2, 1);
  assert.match(
    written2.join(""),
    /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE/,
  );
  // stdout closed -> the verdict (here 1: the directory does not exist) stays
  const rc3 = runObserveCli(["x"], {
    write: () => {
      throw new Error("EPIPE");
    },
  });
  assert.equal(rc3, 1);
});

test("CLI(runObserveCli): 판정 0 은 0 · 판정 1 은 1 — stdout 이 닫혀도 판정이 바뀌지 않는다 (초록 → 0 · 빨강 → 1)", () => {
  withDir((dir) => {
    const closed = () => {
      throw new Error("EPIPE");
    };
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("synthetic-alpha cell", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const registryPath = writeRegistry(dir);
    assert.equal(runObserveCli([dir, registryPath], { write: closed }), 0);
    writeLog(
      dir,
      "full-runner-2.log",
      spec([
        skipLine("not in the registry", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    assert.equal(runObserveCli([dir, registryPath], { write: closed }), 1);
  });
});

test("CLI(spawnSync): 실제 프로세스 exit code 1 + 등록 밖 이름과 등록부 자리가 stdout 에 나온다 (slice 2 · 게이트)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("cli unregistered cell", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const script = fileURLToPath(
      new URL("./ci-skip-observe.mjs", import.meta.url),
    );
    const res = spawnSync(process.execPath, [script, dir, writeRegistry(dir)], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    // whole stdout, byte for byte: summary, the one `unregistered` ::error,
    // registry-unseen (the synthetic registry's two entries matched nothing).
    assert.equal(
      res.stdout,
      "::notice title=ci-skip-observe::run 1 [main]: 1 skipped · 0 registered · 1 NOT registered · 2 registry entries unseen · step result: FAIL\n" +
        `${unregError(["cli unregistered cell"])}\n` +
        "::warning title=ci-skip-observe registry-unseen::2 registry entries matched no skipped cell this run: alpha, beta\n",
    );
  });
});

test("CLI(spawnSync): 등록 안 skip 만 있으면 실제 프로세스 exit code 0 (경고만 stdout 에 · ::error 없음)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("synthetic-alpha cell", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const script = fileURLToPath(
      new URL("./ci-skip-observe.mjs", import.meta.url),
    );
    const res = spawnSync(process.execPath, [script, dir, writeRegistry(dir)], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.equal(
      res.stdout,
      "::notice title=ci-skip-observe::run 1 [main]: 1 skipped · 1 registered · 0 NOT registered · 1 registry entry unseen · step result: pass\n" +
        "::notice title=ci-skip-observe registered::registered skipped cells (1):%0A[alpha] synthetic-alpha cell\n" +
        "::warning title=ci-skip-observe registry-unseen::1 registry entry matched no skipped cell this run: beta\n",
    );
  });
});

// ---------------------------------------------------------------------------
// The REAL registry file (scripts/check/ci-legit-skips.json).
// ---------------------------------------------------------------------------
const REAL_REGISTRY_PATH = fileURLToPath(
  new URL("./ci-legit-skips.json", import.meta.url),
);

test("실제 등록부: 읽히고, 항목은 «정확히» 25개(id 손글씨 리터럴 · 이상/이하 비교 아님)이며 각 항목에 사유·근거·why_ci_cannot·recheck_when 이 있다", () => {
  const reg = loadRegistry(REAL_REGISTRY_PATH);
  assert.equal(reg.ok, true, `registry error: ${reg.error}`);
  // 1520 §1-2 ⓑ: the registry is EXACTLY this list, in this order. Not
  // `>= 7`, not "contains": adding, dropping or renaming an entry is a
  // reviewed diff of this literal.
  assert.deepEqual(
    reg.entries.map((e) => e.id),
    [
      "control-room-dispatch-worker",
      "settings-local-guard-47",
      "settings-local-guard-58",
      "installed-hooks-existence",
      "installed-hooks-same-modules",
      "installed-hooks-second-checkout",
      "installed-precommit-gitleaks-copy",
      "codex-doctor-baseline",
      "codex-doctor-override-flip",
      "codex-doctor-mangled-key",
      "claude-doctor-autoupdater",
      "derive-effect-b5-driveless",
      "hyk468-live-fixture",
      "hyk501-n11-launcher-dryrun-first",
      "hyk501-n11-explicit-overrides",
      "role-guard-win-only-51",
      "role-guard-win-only-52",
      "role-guard-win-only-53",
      "role-guard-win-only-58",
      "role-guard-win-only-59",
      "role-guard-win-only-60",
      "role-guard-win-only-61",
      "role-guard-win-only-62",
      "schedule-plan-conhost-exec",
      "install-net-closure-real-lock",
    ],
  );
  assert.equal(reg.entries.length, 25);
  for (const e of reg.entries) {
    assert.ok(e.reason.length > 10, `${e.id}: reason too short`);
    assert.ok(e.basis.length > 10, `${e.id}: basis too short`);
    // 1320 §4-1: every entry says WHY the CI job cannot give the missing
    // thing and WHEN to look again.
    assert.ok(
      typeof e.why_ci_cannot === "string" && e.why_ci_cannot.length > 10,
      `${e.id}: why_ci_cannot missing or too short`,
    );
    assert.ok(
      typeof e.recheck_when === "string" && e.recheck_when.length > 10,
      `${e.id}: recheck_when missing or too short`,
    );
  }
  // the 7 pre-existing entries now carry the cells' FULL runtime names (the old
  // `name_contains` fragments are the front/middle parts of these)
  assert.deepEqual(
    reg.entries.slice(0, 7).map((e) => e.name),
    [
      "실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip",
      "(47) real-repo regression guard: the actual enforcement-inventory.json + the actual repo .claude/settings.local.json agree (report-style-guard drift closed, HYK-160 라이더ⓐ)",
      "(58) real-repo regression guard: EXPECTED_INJECTED_HOOKS all appear in the actual repo settings.local.json + user-level settings.json (both real files, additive check against live wiring)",
      "NC-1 install/measurement (environment-conditional): installed .git/hooks/* also exist with a sane size, when this checkout has them installed",
      "NC-1 install/measurement (environment-conditional): the INSTALLED copies (when present) reference the same modules as the tracked mirror",
      "NC-1 install/measurement (additional, environment-conditional): the same location-dependent mechanism reproduces against this machine's two REAL checkouts -- corroborates, does not replace, the synthetic proof above",
      "NC-1 gitleaks/measurement (environment-conditional): the INSTALLED pre-commit copy (when present) also documents the fail-open branch",
    ],
  );
  // no entry still carries the retired substring key
  assert.deepEqual(
    reg.entries.filter((e) => Object.hasOwn(e, "name_contains")),
    [],
  );
});

test("실제 등록부: 실행기 부재 skip(pwsh · gitleaks · sh)은 등록하지 않는다 -> 등록 밖으로 보인다 (설계 E14 기준)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(
          "⑧ ps1 -- 파서 검증: 실행기 없음",
          "pwsh/powershell 이 이 기계에 없다 -- 파서 검증 불가(사유: 실행기 부재)",
        ),
        skipLine(
          "NC-1 gitleaks/attack: a synthetic dummy secret staged for commit -> BLOCKED (protect --staged, local hook's real invocation)",
          "gitleaks not on PATH",
        ),
        skipLine("hyk462 bash 의존 시험: POSIX sh 없음", "POSIX 셸이 없다"),
        ...summaryLines({ tests: 3, skipped: 3 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    // slice 2: a skip caused by pwsh / gitleaks / POSIX sh missing is NOT
    // registered, so the CI step goes RED -- the job's own guarantee broke.
    assert.equal(res.rc, 1);
    assert.match(res.lines[0], /3 skipped · 0 registered · 3 NOT registered/);
    // all three executor-absent cells are in the ONE `unregistered` ::error
    // (name cut at 100 chars with `…`, reason cut at 60)
    const unregistered = res.lines.filter((l) =>
      l.includes("ci-skip-observe unregistered"),
    );
    assert.deepEqual(unregistered, [
      unregError([
        "⑧ ps1 -- 파서 검증: 실행기 없음 -- pwsh/powershell 이 이 기계에 없다 -- 파서 검증 불가(사유: 실행기 부재)",
        "NC-1 gitleaks/attack: a synthetic dummy secret staged for commit -> BLOCKED (protect --staged, loca… -- gitleaks not on PATH",
        "hyk462 bash 의존 시험: POSIX sh 없음 -- POSIX 셸이 없다",
      ]),
    ]);
    assert.ok(!res.lines.some((l) => l.includes("ci-skip-observe registered")));
  });
});

test("실제 등록부: 정당 skip 7건의 실제 시험 이름(전체)이 모두 '등록됨'으로 분류된다", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(
          "실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip",
          "control room absent",
        ),
        skipLine(
          "(47) real-repo regression guard: the actual enforcement-inventory.json + the actual repo .claude/settings.local.json agree (report-style-guard drift closed, HYK-160 라이더ⓐ)",
          "settings.local.json absent",
        ),
        skipLine(
          "(58) real-repo regression guard: EXPECTED_INJECTED_HOOKS all appear in the actual repo settings.local.json + user-level settings.json (both real files, additive check against live wiring)",
          "settings.local.json absent",
        ),
        skipLine(
          "NC-1 install/measurement (environment-conditional): installed .git/hooks/* also exist with a sane size, when this checkout has them installed",
          "no installed hooks",
        ),
        skipLine(
          "NC-1 install/measurement (environment-conditional): the INSTALLED copies (when present) reference the same modules as the tracked mirror",
          "no installed hooks",
        ),
        skipLine(
          "NC-1 install/measurement (additional, environment-conditional): the same location-dependent mechanism reproduces against this machine's two REAL checkouts -- corroborates, does not replace, the synthetic proof above",
          "no second checkout",
        ),
        skipLine(
          "NC-1 gitleaks/measurement (environment-conditional): the INSTALLED pre-commit copy (when present) also documents the fail-open branch",
          "no installed hooks",
        ),
        ...summaryLines({ tests: 7, skipped: 7 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    // 7 registered, 0 NOT registered. The registry now has 25 entries, so the
    // 18 added after the first 7 are unseen in THIS log (shown by id: 8 = the
    // id cap, then "(+10 more)").
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 7 skipped · 7 registered · 0 NOT registered · 18 registry entries unseen · step result: pass",
      "::notice title=ci-skip-observe registered::registered skipped cells (7):" +
        "%0A[control-room-dispatch-worker] 실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip -- control room absent" +
        "%0A[settings-local-guard-47] (47) real-repo regression guard: the actual enforcement-inventory.json + the actual repo .claude/se… -- settings.local.json absent" +
        "%0A[settings-local-guard-58] (58) real-repo regression guard: EXPECTED_INJECTED_HOOKS all appear in the actual repo settings.loc… -- settings.local.json absent" +
        "%0A[installed-hooks-existence] NC-1 install/measurement (environment-conditional): installed .git/hooks/* also exist with a sane s… -- no installed hooks" +
        "%0A[installed-hooks-same-modules] NC-1 install/measurement (environment-conditional): the INSTALLED copies (when present) reference t… -- no installed hooks" +
        "%0A[installed-hooks-second-checkout] NC-1 install/measurement (additional, environment-conditional): the same location-dependent mechani… -- no second checkout" +
        "%0A[installed-precommit-gitleaks-copy] NC-1 gitleaks/measurement (environment-conditional): the INSTALLED pre-commit copy (when present) a… -- no installed hooks",
      "::warning title=ci-skip-observe registry-unseen::18 registry entries matched no skipped cell this run: codex-doctor-baseline, codex-doctor-override-flip, codex-doctor-mangled-key, claude-doctor-autoupdater, derive-effect-b5-driveless, hyk468-live-fixture, hyk501-n11-launcher-dryrun-first, hyk501-n11-explicit-overrides (+10 more)",
    ]);
  });
});

// 1b ⓓ: the skipped cells of the two real CI runs (PR 406 head 5622fc8 and
// master f02bd1c: "17 skipped · 7 registered · 10 NOT registered", ORCH-158
// 1302). The 7 registered names are the cells above; of the 10 NOT-registered
// ones, the names known from the CI notice (5), the local reproduction and the
// sources are the 8 below. Names are copied from the test sources
// (hyk379-update-suppress-effect :153/:162/:177/:191, hyk378-derive-effect :334,
// hyk468-2r-real-reader :128, hyk501-effect :794/:811). HONEST LIMIT: only 8 of
// the 10 are identified (1302's cell 7 is the already-registered
// installed-hooks-second-checkout; the code has 2 N11 cells, not 3) -- the log
// below therefore carries 15 skipped cells, not 17.
const CI_CELLS_NEW_8 = [
  [
    "★근본 행동: `codex doctor --all` WITHOUT the extracted override reports startup update check as true (baseline, before asserting the flip below)",
    "SKIP_REASON: no `codex` executable found on PATH (expected on CI without codex installed)",
  ],
  [
    "★근본 행동: `codex doctor --all` WITH the exact override extracted from the applied fixture flips startup update check to false",
    "SKIP_REASON: no `codex` executable found on PATH (expected on CI without codex installed)",
  ],
  [
    "★되돌림 변이 (행동 축): a mangled override key (typo) does NOT flip startup update check to false -- proves the GREEN result above is not vacuous (any -c flag would not do)",
    "SKIP_REASON: no `codex` executable found on PATH (expected on CI without codex installed)",
  ],
  [
    "★근본 행동: `claude doctor` with DISABLE_AUTOUPDATER=1 (the exact value the applied fixture sets) reports auto-updates disabled by that env var",
    "SKIP_REASON: no `claude` executable found on PATH (expected on CI without claude installed)",
  ],
  [
    "B5: ★fail-loud on a DRIVE-LESS worktree path -- Join-Path throws 'Cannot find drive' (Linux CI shape, emulated on Windows with an unused drive letter found at runtime); the block must catch it on the launch arm, not crash",
    "SKIP_REASON: drive letters exist only on Windows; the Linux CI itself is the real drive-less condition and B2's literal already exercises it there",
  ],
  [
    "ⓒ-live 갇힌 실물(라이브 대조, HYK442_LIVE_CODER_MD_PATH 설정 시에만): 동결 픽스처와 별개로 실제 라이브 파일도 여전히 같은 모양·같은 확정값인지 직접 확인한다",
    "skip: live fixture absent (set HYK442_LIVE_CODER_MD_PATH=<hyk442-blocked-door-1/.harness/coder.md의 절대경로> to enable)",
  ],
  [
    "★N11 (synthetic drive, Windows): the applied memory-gate dry-runs the launcher BEFORE measuring; a non-zero launcher exit ends it with CLOSED_ENGINE_PROFILE_UNRESOLVED, no measurement step in the log, and only non-empty arguments were passed",
    "SKIP_REASON: the memory-gate synthetic drive needs Windows (state file writing uses Get-CimInstance / Get-Counter)",
  ],
  [
    "N11 (synthetic drive, Windows): explicit -Model/-Effort/-Engine reach the launcher dry-run; nothing explicit means nothing passed",
    "SKIP_REASON: the memory-gate synthetic drive needs Windows (state file writing uses Get-CimInstance / Get-Counter)",
  ],
];
const CI_CELLS_OLD_7 = [
  [
    "실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip",
    "control room absent",
  ],
  [
    "(47) real-repo regression guard: the actual enforcement-inventory.json + the actual repo .claude/settings.local.json agree (report-style-guard drift closed, HYK-160 라이더ⓐ)",
    "settings.local.json absent",
  ],
  [
    "(58) real-repo regression guard: EXPECTED_INJECTED_HOOKS all appear in the actual repo settings.local.json + user-level settings.json (both real files, additive check against live wiring)",
    "settings.local.json absent",
  ],
  [
    "NC-1 install/measurement (environment-conditional): installed .git/hooks/* also exist with a sane size, when this checkout has them installed",
    "no installed hooks",
  ],
  [
    "NC-1 install/measurement (environment-conditional): the INSTALLED copies (when present) reference the same modules as the tracked mirror",
    "no installed hooks",
  ],
  [
    "NC-1 install/measurement (additional, environment-conditional): the same location-dependent mechanism reproduces against this machine's two REAL checkouts -- corroborates, does not replace, the synthetic proof above",
    "no second checkout",
  ],
  [
    "NC-1 gitleaks/measurement (environment-conditional): the INSTALLED pre-commit copy (when present) also documents the fail-open branch",
    "no installed hooks",
  ],
];

// HYK-368-register-unregistered-10-1: the 10 cells the CI notice of PR 410
// (check-run 150395702658) listed as NOT registered. The 8 role-guard names +
// reason are the real skip lines of `ROLE_GUARD_TEST_FORCE_NON_WIN=1 node --test
// --test-reporter=spec scripts/check/role-guard.test.mjs` (8 skipped); the other
// two are copied from their test sources (schedule-plan-core.test.mjs :335/:339,
// install-net-closure.test.mjs :1825/:1830). HONEST LIMIT: the last two are
// source literals, not a measured skip line (they run on Windows), and no Linux /
// Node 20 run was possible here.
const ROLE_GUARD_WIN_ONLY_REASON =
  "Windows-only path spelling (long-path / device prefix, UNC, 8.3 short name, junction, drive letter): on Linux/macOS these are ordinary file names, not another name of the same file, so there is no identity to compare; the same meaning is run on Linux with substitute inputs in (51)/(52) (symlink, '..', './', '//', case) and in (54) (symlink) and (63) (hard link)";
const CI_CELLS_NEW_10 = [
  [
    "(51-win) CLI: the cap file spelled the Windows-only ways (long-prefix, device-prefix, local UNC, 8.3 root, 8.3 leaf) -> exit 2 with the SAME-FILE reason (Windows only; on Linux/macOS (51) runs the substitute inputs)",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(52-win) CLI: known role ORCH + the Windows-only spellings stays exactly as before (Windows only; on Linux/macOS (52) runs the substitute inputs)",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(53) unit: further spellings of the same local file (\\\\?\\UNC\\localhost, loopback IP, own host name, forward slashes, \\??\\, lower-case drive and share) are the cap file too",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(58) fail closed, forms that cannot be mapped to a local path are judged by name: cap file name or an 8.3-looking segment -> denied; ordinary names -> allowed",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(59) CLI + identity: every spelling the review 1R reproduced (and its 'another file' look-alikes) -> blocked / not blocked as the OS says, for unset / unknown roles; ORCH refused for every row (2a)",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(60) CLI + identity: every spelling the review 2R table reproduced (N1..N14, L8, C0) -> blocked for unset / unknown roles; ORCH refused for every row (2a)",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(61) CLI + identity: the review-2R reject — device prefix + trailing dot / space / '..' and the Volume{GUID} forms reach the REAL cap file and are blocked for unset / unknown roles; ORCH refused for every row (2a)",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "(62) CLI + identity: what the review called 'another file' (trailing dot under \\\\?\\ or UNC, a non-existent folder) is not the cap file and stays allowed for unset / unknown roles (ORCH: refused by 2a -- a non-canonical or repo-inside spelling); the cap content is untouched by this check",
    ROLE_GUARD_WIN_ONLY_REASON,
  ],
  [
    "HYK-369 P1-3: buildSchedulePlan이 실제로 만드는 plan.commandLine 문자열 그대로 돌리면 watch.log/last-run.json이 생긴다 -- admission 세 변수가 떠 있어도 같은 결과(1/1)",
    "Windows 전용(schtasks/conhost) -- 다른 플랫폼에서는 실행 자체가 성립하지 않는다",
  ],
  [
    "install-net-closure ⓓ (Windows only): removeSyntheticTarget's real rmSync call rides out a real, transient open-handle Windows file lock",
    "실제 파일 잠금은 Windows 전용 의미론(FileShare.None 열린 핸들이 rmSync의 삭제를 막음) -- Linux/macOS 에서는 열린 fd가 있어도 unlink가 막히지 않아 이 칸이 재현하는 경합 자체가 생기지 않는다(review-3R lockprobe 실측과 같은 posture, 이 라운드는 포터블화를 시도하지 않는다)",
  ],
];

function ciLog(cells) {
  return spec([
    ...cells.map(([name, reason]) => skipLine(name, reason)),
    ...summaryLines({ tests: 1452, skipped: cells.length }),
  ]);
}

test("1b ⓓ: 이번 CI 런의 skip 칸 이름(옛 7 + 새 8 + 새 10 = 25칸)을 합성 spec 로그로 넣으면 «0 NOT registered · 0 registry entries unseen» 이고 등록 안 notice 에 25줄이 다 있다", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      ciLog([...CI_CELLS_OLD_7, ...CI_CELLS_NEW_8, ...CI_CELLS_NEW_10]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    assert.equal(res.rc, 0);
    assert.equal(res.lines.length, 2, res.lines.join("\n"));
    assert.equal(
      res.lines[0],
      "::notice title=ci-skip-observe::run 1 [main]: 25 skipped · 25 registered · 0 NOT registered · 0 registry entries unseen · step result: pass",
    );
    const body = res.lines[1]
      .slice("::notice title=ci-skip-observe registered::".length)
      .split("%0A");
    assert.equal(body.length, 26); // header + 25
    assert.equal(body[0], "registered skipped cells (25):");
    // the 8 added ids appear, in log order, each on its own line
    assert.deepEqual(
      body.slice(8, 16).map((l) => l.slice(0, l.indexOf("]") + 1)),
      [
        "[codex-doctor-baseline]",
        "[codex-doctor-override-flip]",
        "[codex-doctor-mangled-key]",
        "[claude-doctor-autoupdater]",
        "[derive-effect-b5-driveless]",
        "[hyk468-live-fixture]",
        "[hyk501-n11-launcher-dryrun-first]",
        "[hyk501-n11-explicit-overrides]",
      ],
    );
    // the 10 cells added by HYK-368-register-unregistered-10-1: each log cell
    // lands on its OWN entry (first match wins; with exact `name` matching an
    // overlap cannot happen any more, and another id here would show a swap)
    assert.deepEqual(
      body.slice(16).map((l) => l.slice(0, l.indexOf("]") + 1)),
      [
        "[role-guard-win-only-51]",
        "[role-guard-win-only-52]",
        "[role-guard-win-only-53]",
        "[role-guard-win-only-58]",
        "[role-guard-win-only-59]",
        "[role-guard-win-only-60]",
        "[role-guard-win-only-61]",
        "[role-guard-win-only-62]",
        "[schedule-plan-conhost-exec]",
        "[install-net-closure-real-lock]",
      ],
    );
    // `DISABLE_AUTOUPDATER=1` is shown as `[filtered]` (scrubName treats
    // `NAME=value` as a possible secret) -- matching used the RAW name.
    assert.equal(
      body[11],
      "[claude-doctor-autoupdater] ★근본 행동: `claude doctor` with [filtered] (the exact value the applied fixture sets) reports auto-upd… -- SKIP_REASON: no `claude` executable found on PATH (expected…",
    );
  });
});

test("1b ⓓ 변이: 새 8칸 중 N11 두 칸의 이름이 코드와 어긋나면(Windows -> Linux) «2 NOT registered» 로 보인다 — 이름 틀림이 조용히 등록으로 넘어가지 않는다", () => {
  withDir((dir) => {
    const typoed = CI_CELLS_NEW_8.map(([name, reason]) => [
      name.replace("(synthetic drive, Windows)", "(synthetic drive, Linux)"),
      reason,
    ]);
    writeLog(
      dir,
      "full-runner-1.log",
      ciLog([...CI_CELLS_OLD_7, ...typoed, ...CI_CELLS_NEW_10]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    assert.equal(res.rc, 1);
    assert.equal(
      res.lines[0],
      "::notice title=ci-skip-observe::run 1 [main]: 25 skipped · 23 registered · 2 NOT registered · 2 registry entries unseen · step result: FAIL",
    );
    assert.equal(
      res.lines[1],
      unregError([
        "★N11 (synthetic drive, Linux): the applied memory-gate dry-runs the launcher BEFORE measuring; a no… -- SKIP_REASON: the memory-gate synthetic drive needs Windows …",
        "N11 (synthetic drive, Linux): explicit -Model/-Effort/-Engine reach the launcher dry-run; nothing e… -- SKIP_REASON: the memory-gate synthetic drive needs Windows …",
      ]),
    );
    assert.ok(
      res.lines.includes(
        "::warning title=ci-skip-observe registry-unseen::2 registry entries matched no skipped cell this run: hyk501-n11-launcher-dryrun-first, hyk501-n11-explicit-overrides",
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// HYK-368-skip-red-2-1 (slice 2, GATE): the verdict table. Every row is a
// hand-written (input, expected rc, expected severities) literal against the
// SYNTHETIC two-entry registry (alpha / beta); logs are mkdtemp files.
// ---------------------------------------------------------------------------
function severities(lines) {
  return lines.map((l) => l.slice(2, l.indexOf(" "))); // notice | warning | error
}

test("slice 2 판정표: 등록 밖 1 → 1 · 등록 밖 0 → 0 · 요약 불일치 → 1 · 요약 없음 → 1 · 등록 안 보임만 → 0 (경고) — 입력마다 rc 와 annotation 등급", () => {
  const rows = [
    {
      label: "등록 밖 1 (+ 등록 안 1)",
      log: [
        skipLine("synthetic-alpha cell", "SKIP"),
        skipLine("surprise cell", "SKIP"),
        ...summaryLines({ tests: 3, skipped: 2 }),
      ],
      rc: 1,
      severities: ["notice", "error", "notice", "warning"],
    },
    {
      label: "등록 밖 0 (둘 다 등록 안)",
      log: [
        skipLine("synthetic-alpha cell", "SKIP"),
        skipLine("synthetic-beta cell", "SKIP"),
        ...summaryLines({ tests: 3, skipped: 2 }),
      ],
      rc: 0,
      severities: ["notice", "notice"],
    },
    {
      label: "등록 안 보임만 (skip 0건 · 요약 0)",
      log: [passLine("only pass"), ...summaryLines({ tests: 1, skipped: 0 })],
      rc: 0,
      severities: ["notice", "warning"],
    },
    {
      label: "요약 불일치 (추출 1 · 요약 2) -- 등록 안 skip 이어도 빨강",
      log: [
        skipLine("synthetic-alpha cell", "SKIP"),
        ...summaryLines({ tests: 3, skipped: 2 }),
      ],
      rc: 1,
      severities: ["notice", "notice", "warning", "error"],
    },
    {
      label: "요약 줄 없음 -- 등록 안 skip 이어도 빨강",
      log: [skipLine("synthetic-alpha cell", "SKIP")],
      rc: 1,
      severities: ["notice", "notice", "warning", "error"],
    },
    {
      label: "깨진 skip 줄 (이름 뒤 (<ms>ms) 가 없어 추출 안 됨 · 요약은 1)",
      log: [
        `${SKIP} broken line without a duration`,
        ...summaryLines({ tests: 1, skipped: 1 }),
      ],
      rc: 1,
      severities: ["notice", "warning", "error"],
    },
  ];
  for (const row of rows) {
    withDir((dir) => {
      writeLog(dir, "full-runner-1.log", spec(row.log));
      const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
      assert.equal(res.rc, row.rc, `${row.label}: rc`);
      assert.deepEqual(
        severities(res.lines),
        row.severities,
        `${row.label}: severities`,
      );
    });
  }
});

test("slice 2: 등록 안 보임만이면 rc 0 · ::warning 1건 · ::error 0건 (경고는 잡을 빨갛게 하지 않는다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("synthetic-alpha cell", "SKIP"),
        ...summaryLines({ tests: 2, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.equal(res.lines.filter((l) => l.startsWith("::error")).length, 0);
    assert.deepEqual(
      res.lines.filter((l) => l.startsWith("::warning")),
      [
        "::warning title=ci-skip-observe registry-unseen::1 registry entry matched no skipped cell this run: beta",
      ],
    );
  });
});

test("slice 2: 빨강 문구는 «칸 이름 원문 · 등록부 파일 · entries 배열 · 항목 모양 · 실행기 부재 비등록 규칙» 을 모두 말한다", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("pwsh 의존 칸: 실행기 없음", "pwsh 없음"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    const red = res.lines.find((l) => l.startsWith(UNREG_ERR));
    assert.ok(red, "an unregistered ::error exists");
    const body = red.slice(UNREG_ERR.length).split("%0A");
    assert.ok(body[0].includes("scripts/check/ci-legit-skips.json"));
    assert.ok(body[0].includes("`entries` array"));
    assert.ok(body[0].includes("ONE entry per cell"));
    assert.equal(body[1], "pwsh 의존 칸: 실행기 없음 -- pwsh 없음");
    assert.ok(
      !body[2].includes("name_contains"),
      "entry shape line no longer names the retired substring key",
    );
    for (const key of [
      '"id"',
      '"name"',
      '"file"',
      '"reason"',
      '"basis"',
      '"why_ci_cannot"',
      '"recheck_when"',
    ]) {
      assert.ok(body[2].includes(key), `entry shape line names ${key}`);
    }
    assert.ok(
      /pwsh, gitleaks or POSIX sh missing is NOT registrable/.test(body[3]),
    );
  });
});

test("slice 2 관측기 자체 오류: readdir 가 이터러블이 아닌 값을 돌려주는 내부 오류 -> ::error 1건 · rc 1 (조용한 0 이 아니다)", () => {
  withDir((dir) => {
    const res = observeSkips({
      dir,
      registryPath: writeRegistry(dir),
      readdir: () => 5,
    });
    assert.equal(res.rc, 1);
    assert.deepEqual(res.lines, [
      `::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- internal error (TypeError) -- ${INTERNAL_WHERE_TEXT}`,
    ]);
  });
});

// ---------------------------------------------------------------------------
// HYK-368 exact-match slice (owner ruling 2026-12-14 0520 §8-4, candidate C):
// a skipped cell is registered ONLY when its WHOLE name equals a registry
// entry's `name` -- no substring, no case folding, no trimming. Every expected
// value below is a hand-written literal.
// ---------------------------------------------------------------------------
const EXACT_NAME = "synthetic-exact cell: the full registered name";
const EXACT_REGISTRY = {
  version: 1,
  entries: [
    {
      id: "exact",
      name: EXACT_NAME,
      file: "scripts/check/synthetic.test.mjs",
      reason: "synthetic reason",
      basis: "synthetic basis",
    },
  ],
};
const EXACT_HEAD_REGISTERED =
  "::notice title=ci-skip-observe::run 1 [main]: 1 skipped · 1 registered · 0 NOT registered · 0 registry entries unseen · step result: pass";
const EXACT_HEAD_UNREGISTERED =
  "::notice title=ci-skip-observe::run 1 [main]: 1 skipped · 0 registered · 1 NOT registered · 1 registry entry unseen · step result: FAIL";

test("정확 일치(합성 등록부): 전체 이름 같음만 등록 — 앞 조각 · 뒤 덧붙임 · 앞 덧붙임 · 대소문자 한 글자 · 앞 공백 · 뒤 공백은 전부 미등록(빨강)", () => {
  const rows = [
    { label: "⑴ 전체 이름 같음", skip: EXACT_NAME, registered: true },
    {
      label: "⑵ 등록 이름의 앞부분만 같은 skip",
      skip: "synthetic-exact cell: the full registered",
      registered: false,
    },
    {
      label: "⑶ 등록 이름 뒤에 글자가 더 붙은 skip",
      skip: `${EXACT_NAME} -- and more`,
      registered: false,
    },
    {
      label: "⑶ 등록 이름 앞에 글자가 더 붙은 skip",
      skip: `prefix ${EXACT_NAME}`,
      registered: false,
    },
    {
      label: "⑷ 대소문자 한 글자만 다름(첫 글자)",
      skip: `S${EXACT_NAME.slice(1)}`,
      registered: false,
    },
    {
      label: "⑷ 앞 공백 하나만 다름",
      skip: ` ${EXACT_NAME}`,
      registered: false,
    },
    {
      label: "⑷ 뒤 공백 하나만 다름",
      skip: `${EXACT_NAME} `,
      registered: false,
    },
  ];
  for (const row of rows) {
    withDir((dir) => {
      writeLog(
        dir,
        "full-runner-1.log",
        spec([
          skipLine(row.skip, "SKIP"),
          ...summaryLines({ tests: 1, skipped: 1 }),
        ]),
      );
      const res = observeSkips({
        dir,
        registryPath: writeRegistry(dir, EXACT_REGISTRY),
      });
      assert.equal(res.rc, row.registered ? 0 : 1, `${row.label}: rc`);
      assert.equal(
        res.lines[0],
        row.registered ? EXACT_HEAD_REGISTERED : EXACT_HEAD_UNREGISTERED,
        `${row.label}: summary notice`,
      );
      assert.equal(
        res.lines.some((l) => l.startsWith(UNREG_ERR)),
        !row.registered,
        `${row.label}: unregistered ::error present iff not registered`,
      );
      assert.equal(
        res.lines.some((l) => l.includes("ci-skip-observe registered")),
        row.registered,
        `${row.label}: registered notice present iff registered`,
      );
    });
  }
});

test("정확 일치: 옛 키 `name_contains` 만 있는 등록 칸 = 등록부 읽기 실패와 같은 빨강 (사유가 옛 키 · 바꿀 이름을 말한다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(EXACT_NAME, "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const registryPath = writeRegistry(dir, {
      version: 1,
      entries: [
        {
          id: "old",
          name_contains: EXACT_NAME,
          file: "scripts/check/synthetic.test.mjs",
          reason: "synthetic reason",
          basis: "synthetic basis",
        },
      ],
    });
    const res = observeSkips({ dir, registryPath });
    assert.equal(res.rc, 1);
    assert.deepEqual(res.lines, [
      `::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- registry ${registryPath} unreadable or invalid: entry #0 still uses the retired key \`name_contains\` (substring match): rename it to \`name\` and give the cell's FULL test name -- ${REGISTRY_WHERE_TEXT}`,
    ]);
  });
});

// --- static cross-check: registered name <-> literal test name in the repo ---
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
// A test DECLARATION head: test( / it( / describe( / suite( /
// declareWinOnlySkip( (optionally .skip / .only / .todo; `t.test(` matches
// too), followed by the name literal. A name that only appears as DATA (an
// array element, `name:` field, `skipLine(` argument, const assignment) is not
// a declaration.
const DECL_HEAD_SOURCE = String.raw`(?<![\w$])(?:test|it|describe|suite|declareWinOnlySkip)(?:\.(?:skip|only|todo))?\s*\(\s*`;
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
// The three ways a JS source can spell the literal `name`.
function sourceSpellings(name) {
  const base = name.replace(/\\/g, "\\\\");
  return [
    `"${base.replace(/"/g, '\\"')}"`,
    `'${base.replace(/'/g, "\\'")}'`,
    `\`${base.replace(/`/g, "\\`").replace(/\$\{/g, () => "\\${")}\``,
  ];
}
function declaresTestName(source, name) {
  return sourceSpellings(name).some(
    (lit) =>
      source.includes(lit) &&
      new RegExp(DECL_HEAD_SOURCE + escapeRegExp(lit)).test(source),
  );
}

test("정적 대조 판정기(합성 소스): 시험 이름 자리의 리터럴만 선언으로 센다 — 데이터 자리 · 이름 일부 · 다른 따옴표 · 이스케이프", () => {
  const N = "A cell: x -> y";
  assert.equal(declaresTestName(`test("${N}", () => {});`, N), true);
  assert.equal(
    declaresTestName(`test(\n  "${N}",\n  { skip: 1 },\n);`, N),
    true,
  );
  assert.equal(declaresTestName(`test('${N}', () => {});`, N), true);
  assert.equal(declaresTestName(`test(\`${N}\`, () => {});`, N), true);
  assert.equal(declaresTestName(`t.test("${N}", () => {});`, N), true);
  assert.equal(declaresTestName(`it.skip("${N}", () => {});`, N), true);
  assert.equal(declaresTestName(`describe("${N}", () => {});`, N), true);
  assert.equal(declaresTestName(`declareWinOnlySkip(\n  "${N}",\n);`, N), true);
  // data positions are NOT declarations
  assert.equal(declaresTestName(`const X =\n  "${N}";`, N), false);
  assert.equal(declaresTestName(`skipLine("${N}", "SKIP");`, N), false);
  assert.equal(declaresTestName(`[\n  "${N}",\n  "reason",\n]`, N), false);
  assert.equal(declaresTestName(`{ name: "${N}" }`, N), false);
  assert.equal(declaresTestName(`mytest("${N}", () => {});`, N), false);
  // the literal must be the WHOLE name, not a part of a longer or shorter one
  assert.equal(declaresTestName(`test("${N} and more", () => {});`, N), false);
  assert.equal(declaresTestName(`test("x ${N}", () => {});`, N), false);
  assert.equal(declaresTestName(`test("A cell: x", () => {});`, N), false);
  // backslashes / quotes in the name are matched in their SOURCE spelling
  const B = "(53) \\\\?\\UNC spelling 'q' \"d\" `b`";
  assert.equal(
    declaresTestName(
      `test("(53) \\\\\\\\?\\\\UNC spelling 'q' \\"d\\" \`b\`", () => {});`,
      B,
    ),
    true,
  );
  assert.equal(
    declaresTestName(`test("(53) \\\\?\\UNC spelling", () => {});`, B),
    false,
  );
});

// HYK-368-skip-exact-2: how the static registry cell picks SOURCE-REPO mode
// (judge every registered entry) or INSTALLED-COPY mode (judge only the files
// an installed copy holds). `inSourceRepo` is decided ONLY by whether the
// installer source is tracked -- so if that one file stops being tracked, the
// real harness repo silently falls into the weak installed mode. `sourceSignal`
// is a SECOND, independent sign of the source repo: tracked
// templates/harness-init/*.test.mjs. The installer copies exactly one file
// into an installed target's templates/harness-init/ (project-context.
// template.md, install.mjs "copyRawFile" call) and never those *.test.mjs, so
// an installed copy has no such tracked file.
function detectRepoMode(repoRoot) {
  const env = { ...process.env };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];
  const lsFiles = (...pathspecs) => {
    const r = spawnSync("git", ["ls-files", "-z", "--", ...pathspecs], {
      cwd: repoRoot,
      encoding: "utf8",
      env,
    });
    assert.equal(r.status, 0, `git ls-files failed: ${r.error ?? r.stderr}`);
    return r.stdout.split("\0").filter(Boolean);
  };
  const installerLs = lsFiles("templates/harness-init/install.mjs");
  const inSourceRepo = installerLs.includes(
    "templates/harness-init/install.mjs",
  );
  const sourceSignalFiles = lsFiles("templates/harness-init/*.test.mjs");
  return {
    inSourceRepo,
    sourceSignal: sourceSignalFiles.length > 0,
    sourceSignalFiles,
  };
}
// The wrong state: the source repo is recognisable by the independent signal
// but the mode choice said "installed copy".
function weakModeInSourceRepo(mode) {
  return mode.sourceSignal && !mode.inSourceRepo;
}

test("정적 등록부 칸의 모드 선택: 소스 저장소 신호(templates/harness-init/*.test.mjs 추적)가 있는데 inSourceRepo 가 거짓이면(설치기 파일 추적이 빠져 약한 모드로 떨어짐) 빨강, 설치본(신호 없음)에서는 조용히 통과", () => {
  const mode = detectRepoMode(REPO_ROOT);
  assert.equal(
    weakModeInSourceRepo(mode),
    false,
    `source repo signal present (${mode.sourceSignalFiles.length} tracked templates/harness-init/*.test.mjs) but inSourceRepo=${mode.inSourceRepo}: templates/harness-init/install.mjs is not tracked, so the static registry cell fell into the weak installed-copy mode and no longer reports a registered file that is missing`,
  );
});

test("정적 등록부 칸의 모드 선택(합성 저장소): 소스꼴 · 설치본꼴 · 설치기 파일만 빠진 소스꼴 · 신호만 빠진 꼴 네 가지를 각각 가른다", () => {
  const cases = [
    {
      label: "source-like (installer + *.test.mjs tracked)",
      files: [
        "templates/harness-init/install.mjs",
        "templates/harness-init/install-net-closure.test.mjs",
      ],
      expect: { inSourceRepo: true, sourceSignal: true, weak: false },
    },
    {
      label:
        "installed-copy-like (only project-context.template.md under templates/harness-init)",
      files: [
        "templates/harness-init/project-context.template.md",
        "scripts/check/ci-skip-observe.test.mjs",
      ],
      expect: { inSourceRepo: false, sourceSignal: false, weak: false },
    },
    {
      label: "source repo whose installer file is no longer tracked",
      files: [
        "templates/harness-init/project-context.template.md",
        "templates/harness-init/install-net-closure.test.mjs",
      ],
      expect: { inSourceRepo: false, sourceSignal: true, weak: true },
    },
    {
      label: "installer tracked but no *.test.mjs under templates/harness-init",
      files: ["templates/harness-init/install.mjs"],
      expect: { inSourceRepo: true, sourceSignal: false, weak: false },
    },
  ];
  for (const c of cases) {
    const dir = mkdtempSync(join(tmpdir(), "hyk368se2-"));
    try {
      const env = { ...process.env };
      for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) {
        delete env[k];
      }
      const git = (...args) =>
        spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
      assert.equal(git("init", "-q").status, 0, `${c.label}: git init`);
      for (const f of c.files) {
        mkdirSync(join(dir, f, ".."), { recursive: true });
        writeFileSync(join(dir, f), "// synthetic\n");
      }
      assert.equal(git("add", "-A").status, 0, `${c.label}: git add`);
      const mode = detectRepoMode(dir);
      assert.deepEqual(
        {
          inSourceRepo: mode.inSourceRepo,
          sourceSignal: mode.sourceSignal,
          weak: weakModeInSourceRepo(mode),
        },
        c.expect,
        c.label,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// Message helper for the static registry cell below (wording only; it never
// decides red/green). When a registered name no longer matches a literal test
// name, the red must say WHAT to change: which entry, which file, the nearest
// CURRENT test name(s) in that file (same leading "(NN)" token) and where in the
// registry to set it. Names are read back from the source with the escapes
// undone, i.e. in the same form the registry stores them.
function nearestDeclaredNames(source, name) {
  const lead = /^\([^)]*\)|^[^\s:]+/.exec(name)?.[0] ?? "";
  if (lead === "") return { lead, names: [] };
  const re = new RegExp(
    DECL_HEAD_SOURCE +
      "([\"'`])(" +
      escapeRegExp(lead) +
      "(?:\\\\.|(?!\\1)[^\\\\\\n])*)\\1",
    "g",
  );
  const names = [];
  for (const m of source.matchAll(re)) {
    names.push(m[2].replace(/\\(.)/g, "$1"));
  }
  return { lead, names: [...new Set(names)] };
}
function staleNameMessage(e, source) {
  const { lead, names } = nearestDeclaredNames(source, e.name);
  const nearest =
    names.length > 0
      ? `nearest current test name(s) in ${e.file} starting with ${JSON.stringify(lead)}: ${names.map((n) => JSON.stringify(n)).join(" | ")}`
      : `no test in ${e.file} starts with ${JSON.stringify(lead)} -- if that test was removed, delete this entry from the registry`;
  return [
    `${e.id}: name is not a literal test name in its file ${e.file}: ${JSON.stringify(e.name)}`,
    `  ${nearest}`,
    `  fix: in scripts/check/ci-legit-skips.json set "name" of the entry whose "id" is ${JSON.stringify(e.id)} to the current test name, character for character`,
    "  also: if this name is copied in this file's synthetic skip log table (scripts/check/ci-skip-observe.test.mjs), change that copy too",
  ].join("\n");
}

test("실제 등록부(합성 아님) 정적 대조: 등록된 `name` 마다 그 `file` 안에 리터럴 시험 이름으로 있고, 다른 시험 파일에는 시험 이름으로 없다", (t) => {
  const reg = loadRegistry(REAL_REGISTRY_PATH);
  assert.equal(reg.ok, true, `registry error: ${reg.error}`);
  const ls = spawnSync("git", ["ls-files", "-z", "--", "*.test.mjs"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(ls.status, 0, `git ls-files failed: ${ls.error ?? ls.stderr}`);
  const testFiles = ls.stdout.split("\0").filter(Boolean);
  assert.ok(
    testFiles.includes("scripts/check/ci-skip-observe.test.mjs"),
    "git ls-files lists this very file (repo-relative, forward slashes)",
  );
  const sources = new Map(
    testFiles.map((f) => [f, readFileSync(join(REPO_ROOT, f), "utf8")]),
  );
  // This file is also INSTALLED into other repos (install-net-closure.test.mjs
  // runs every installed *.test.mjs inside a synthetic target that holds only a
  // subset of the test files). The installer source is tracked only in the real
  // harness repo: there EVERY entry is judged and a missing registered file is
  // red; in an installed copy only the entries whose file was installed are
  // judged (the rest cannot be looked at from there). The mode choice lives in
  // detectRepoMode() so the guard cell below reads the SAME computation.
  const { inSourceRepo } = detectRepoMode(REPO_ROOT);
  if (!inSourceRepo) {
    t.diagnostic(
      "static registry cell ran in INSTALLED-COPY (weak) mode: only registered entries whose file is installed here were judged",
    );
  }
  const problems = [];
  for (const e of reg.entries) {
    if (!sources.has(e.file)) {
      if (inSourceRepo) {
        problems.push(`${e.id}: file ${e.file} is not a tracked *.test.mjs`);
      }
      continue;
    }
    if (!declaresTestName(sources.get(e.file), e.name)) {
      problems.push(staleNameMessage(e, sources.get(e.file)));
    }
    const others = testFiles.filter(
      (f) => f !== e.file && declaresTestName(sources.get(f), e.name),
    );
    if (others.length > 0) {
      problems.push(
        `${e.id}: name is ALSO a literal test name in: ${others.join(", ")} (its file is ${e.file})`,
      );
    }
  }
  assert.deepEqual(problems, []);
});

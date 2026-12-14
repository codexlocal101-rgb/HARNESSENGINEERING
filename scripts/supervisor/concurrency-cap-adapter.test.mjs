// HYK-193 1R (coder-task.md §2, §3, §5) -- concurrency-cap-adapter.mjs 계약
// 시험.
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 이 시험은 실제 값 파일(`concurrency-cap.json`)이 아니라 mkdtemp에
//    합성한 사본 파일을 읽는다 -- 실제 값 파일이 이 스키마를 따르는지는
//    별도로 concurrency-cap-check.test.mjs(§4 확인 명령)와
//    quality-check(JSON 파싱) 양쪽에서 확인한다.
// 2. `readConcurrencyCap`이 반환한 `cap`이 `concurrency-core.mjs`의
//    `globalCap` 인자에 실제로 결선돼 있는지는 이 시험의 범위 밖이다
//    (live=false, 호출자 없음 -- concurrency-core.test.mjs의 "S-5
//    regression" 시험 머리 주석 참조).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  readConcurrencyCap,
  CONCURRENCY_CAP_REASON,
  CONCURRENCY_CAP_SCHEMA_VERSION,
  readCapPolicy,
  resolveEffectiveCap,
  formatCapSourceLine,
  buildCapOverrideRecord,
  formatCapOverrideNotice,
  CAP_OVERRIDE_SCHEMA_VERSION,
  defaultRefExists,
} from "./concurrency-cap-adapter.mjs";
import { mkdirSync } from "node:fs";

function withTempCapFile(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "nc-concurrency-cap-"));
  const filePath = join(dir, "concurrency-cap.json");
  try {
    if (content !== undefined) writeFileSync(filePath, content, "utf8");
    return fn(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 양성 경로 -- 스키마가 온전한 파일은 정확한 값을 반환한다.
// ---------------------------------------------------------------------------
test("readConcurrencyCap: well-formed file -> ok:true with the exact cap value", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, true);
      assert.equal(result.cap, 2);
      assert.equal(result.capPath, capPath);
    },
  );
});

// ---------------------------------------------------------------------------
// HYK-193 §5 -- "값을 바꿔 넣으면 판정이 따라 움직인다"를 어댑터 층에서
// 행동으로 증명한다: 같은 경로에 다른 값을 쓰면 어댑터가 그 새 값을
// 그대로 반환한다(캐시하거나 이전 값을 고수하지 않는다).
// ---------------------------------------------------------------------------
test("readConcurrencyCap reacts to the file's actual content -- writing a different value changes the return value (not merely 'code that reads a file exists')", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const before = readConcurrencyCap({ capPath });
      assert.equal(before.ok, true);
      assert.equal(before.cap, 2);

      writeFileSync(
        capPath,
        JSON.stringify({
          schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
          global_hard_cap: 7,
        }),
        "utf8",
      );
      const after = readConcurrencyCap({ capPath });
      assert.equal(after.ok, true);
      assert.equal(
        after.cap,
        7,
        "changing the committed file's content must change what the adapter returns",
      );
    },
  );
});

test("readConcurrencyCap: global_hard_cap=0 is a structurally valid (if unusual) value -- adapter does not special-case zero", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 0,
    }),
    (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, true);
      assert.equal(result.cap, 0);
    },
  );
});

// ---------------------------------------------------------------------------
// fail-closed -- 부재·읽기 실패·형식 위반·스키마 불일치 전부 실패 객체
// (⛔숫자 기본값 폴백 없음).
// ---------------------------------------------------------------------------
test("readConcurrencyCap: file does not exist -> ok:false, FILE_UNREADABLE, no fallback number", () => {
  withTempCapFile(undefined, (capPath) => {
    const result = readConcurrencyCap({ capPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.FILE_UNREADABLE);
    assert.equal(result.cap, undefined);
  });
});

test("readConcurrencyCap: readFn throws -> ok:false, FILE_UNREADABLE, no throw escapes", () => {
  const result = readConcurrencyCap({
    capPath: "/does/not/matter",
    readFn: () => {
      throw new Error("simulated read failure");
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, CONCURRENCY_CAP_REASON.FILE_UNREADABLE);
});

test("readConcurrencyCap: malformed JSON -> ok:false, MALFORMED_JSON", () => {
  withTempCapFile("{ this is not json", (capPath) => {
    const result = readConcurrencyCap({ capPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.MALFORMED_JSON);
  });
});

const SCHEMA_VIOLATIONS = [
  {
    label: "missing schema_version",
    body: { global_hard_cap: 2 },
  },
  {
    label: "wrong schema_version string",
    body: { schema_version: "concurrency-cap/v2", global_hard_cap: 2 },
  },
  {
    label: "schema_version is not a string",
    body: { schema_version: 1, global_hard_cap: 2 },
  },
  {
    label: "missing global_hard_cap",
    body: { schema_version: CONCURRENCY_CAP_SCHEMA_VERSION },
  },
  {
    label: "global_hard_cap is a string",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: "2",
    },
  },
  {
    label: "global_hard_cap is negative",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: -1,
    },
  },
  {
    label: "global_hard_cap is not an integer",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2.5,
    },
  },
  {
    label: "global_hard_cap is NaN-producing (Infinity)",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: Infinity,
    },
  },
  {
    label: "top-level is an array",
    body: [CONCURRENCY_CAP_SCHEMA_VERSION, 2],
  },
  {
    label: "top-level is null",
    body: null,
  },
];
for (const { label, body } of SCHEMA_VIOLATIONS) {
  test(`readConcurrencyCap: schema violation (${label}) -> ok:false, SCHEMA_MISMATCH (denominator: ${SCHEMA_VIOLATIONS.length})`, () => {
    withTempCapFile(JSON.stringify(body), (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, false);
      assert.equal(result.reason, CONCURRENCY_CAP_REASON.SCHEMA_MISMATCH);
    });
  });
}

test("false-positive count is 0 across all schema-violation fixtures above (every one produced ok:false)", () => {
  const falsePositives = SCHEMA_VIOLATIONS.filter(({ body }) => {
    let result;
    withTempCapFile(JSON.stringify(body), (capPath) => {
      result = readConcurrencyCap({ capPath });
    });
    return result.ok !== false;
  });
  assert.deepEqual(
    falsePositives.map((f) => f.label),
    [],
    `denominator=${SCHEMA_VIOLATIONS.length}, false positives=${falsePositives.length}`,
  );
});

// ---------------------------------------------------------------------------
// fail-closed / INVALID_ARGUMENTS -- 인자 자체가 이상한 경우.
// ---------------------------------------------------------------------------
for (const badArgs of [null, undefined, "x", 1, [], true]) {
  test(`fail-closed: readConcurrencyCap(${JSON.stringify(badArgs)}) -> INVALID_ARGUMENTS`, () => {
    const result = readConcurrencyCap(badArgs);
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
  });
}

for (const badPath of [null, undefined, "", 1, [], {}]) {
  test(`fail-closed: capPath=${JSON.stringify(badPath)} -> INVALID_ARGUMENTS`, () => {
    const result = readConcurrencyCap({ capPath: badPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
  });
}

test("fail-closed: readFn provided but not a function -> INVALID_ARGUMENTS, real fs is never touched", () => {
  const result = readConcurrencyCap({
    capPath: "/does/not/matter",
    readFn: "not-a-function",
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
});

// ---------------------------------------------------------------------------
// throw 0 -- 이 어댑터의 어떤 공개 경로도 예외를 던지지 않는다
// (approval-authority-adapter.mjs 선례와 같은 원칙).
// ---------------------------------------------------------------------------
test("readConcurrencyCap never throws across every fixture above (adversarial sweep)", () => {
  const attempts = [
    () => readConcurrencyCap(null),
    () => readConcurrencyCap({}),
    () => readConcurrencyCap({ capPath: "" }),
    () =>
      readConcurrencyCap({
        capPath: "/nonexistent/path/concurrency-cap.json",
      }),
    () =>
      readConcurrencyCap({
        capPath: "/x",
        readFn: () => {
          throw new Error("boom");
        },
      }),
    () =>
      readConcurrencyCap({
        capPath: "/x",
        readFn: () => "{ not json",
      }),
  ];
  for (const attempt of attempts) {
    assert.doesNotThrow(attempt);
  }
});

// ===========================================================================
// HYK-474 조각 A (판정 2222 §2) -- resolveEffectiveCap 순수 판정 시험.
//
// 기대값(applied · 상태 낱말 · 출력 줄)은 전부 이 시험 안에 손으로 적은
// 리터럴이다(⛔프로덕션 함수로 기대값을 만들지 않는다). 시각은 고정 문자열
// `now` 로 주입하고 실제 시계는 읽지 않는다. 저장소 정책 값(상한 2 · 상한의
// 상한 3 · 만료 상한 12h)도 이 시험의 상수다.
//
// 정직 한계: 이 시험은 «판정 함수»를 본다 -- 배달기가 실제로 이 판정을
// 부르는지(조각 B)와 관제실 덮어쓰기 파일이 누가 쓰는지는 보지 않는다.
// 덮어쓰기 파일은 ORCH 가 쓸 수 있으므로 위조 방지가 아니다.
// ===========================================================================
const REPO_POLICY = { cap: 2, ceiling: 3, maxHours: 12 };
const FIXED_NOW = "2026-12-10T14:00:00.000Z"; // = 2026-12-10 23:00:00 KST
const OUTBOX_REF = "D:\\문서관리\\통역\\보내는함\\2026-12-10-2222-판정.md";
const INBOX_REF = "D:\\문서관리\\통역\\받는함\\2026-12-10-2138-상신.md";
const KNOWN_REFS = new Set([OUTBOX_REF, INBOX_REF]);
const refExistsStub = (p) => KNOWN_REFS.has(p);

function overrideText(patch = {}) {
  return JSON.stringify({
    schema_version: CAP_OVERRIDE_SCHEMA_VERSION,
    global_hard_cap: 3,
    reason: "병렬 레인 하나 더",
    reason_ref: OUTBOX_REF,
    written_at: "2026-12-10 22:00:00 KST",
    expires_at: "2026-12-11 04:00:00 KST",
    written_by: { role: "ORCH", label: "ORCH-158", seat: "pane:key" },
    extension_count: 1,
    ...patch,
  });
}

function resolveWith(text, over = {}) {
  return resolveEffectiveCap({
    repo: REPO_POLICY,
    overrideText: text,
    now: FIXED_NOW,
    refExists: refExistsStub,
    ...over,
  });
}

test("HYK-474 resolve: no override file (null / undefined) -> repo value, ABSENT, ext '-'", () => {
  for (const absent of [null, undefined]) {
    const r = resolveWith(absent);
    assert.equal(r.ok, true);
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "ABSENT");
    assert.equal(r.extensionCount, null);
  }
});

test("HYK-474 resolve: recorded + unexpired + raising with an outbox (보내는함) reason_ref -> APPLIED applied=3", () => {
  const r = resolveWith(overrideText());
  assert.equal(r.ok, true);
  assert.equal(r.applied, 3);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
  assert.equal(r.repo, 2);
  assert.equal(r.ceiling, 3);
  assert.equal(r.extensionCount, 1);
  assert.equal(r.expires, "2026-12-11 04:00:00 KST");
  assert.equal(r.reasonRef, OUTBOX_REF);
  assert.equal(r.reason, "병렬 레인 하나 더");
});

test("HYK-474 resolve: same raise but reason_ref is an inbox (받는함) file -> UNRECORDED, repo value", () => {
  const r = resolveWith(overrideText({ reason_ref: INBOX_REF }));
  assert.equal(r.applied, 2);
  assert.equal(r.source, "repo");
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: the word 보내는함 only in the FILE NAME does not make a raise valid (folder segment required)", () => {
  const sneaky = "D:\\문서관리\\통역\\받는함\\보내는함.md";
  const r = resolveWith(overrideText({ reason_ref: sneaky }), {
    refExists: (p) => p === sneaky,
  });
  assert.equal(r.applied, 2);
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: forward-slash outbox path is recognised too (platform-independent segment check)", () => {
  const ref = "/data/통역/보내는함/판정.md";
  const r = resolveWith(overrideText({ reason_ref: ref }), {
    refExists: (p) => p === ref,
  });
  assert.equal(r.applied, 3);
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: LOWERING (value < repo) with an inbox reason_ref is valid -> APPLIED applied=1 (ORCH alone)", () => {
  const r = resolveWith(
    overrideText({ global_hard_cap: 1, reason_ref: INBOX_REF }),
  );
  assert.equal(r.applied, 1);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: value equal to repo value is not a raise -> APPLIED with an inbox reason_ref", () => {
  const r = resolveWith(
    overrideText({ global_hard_cap: 2, reason_ref: INBOX_REF }),
  );
  assert.equal(r.applied, 2);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: expired (now >= expires_at) -> EXPIRED, repo value; one millisecond earlier it is still APPLIED", () => {
  const at = "2026-12-10T19:00:00.000Z"; // = 2026-12-11 04:00:00 KST = expires_at
  const expired = resolveWith(overrideText(), { now: at });
  assert.equal(expired.applied, 2);
  assert.equal(expired.source, "repo");
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.extensionCount, 1);
  const before = resolveWith(overrideText(), {
    now: "2026-12-10T18:59:59.999Z",
  });
  assert.equal(before.applied, 3);
  assert.equal(before.status, "APPLIED");
});

test("HYK-474 resolve: window longer than override_max_hours -> WINDOW_INVALID; exactly 12h is fine, 12h+1s is not", () => {
  const exact = resolveWith(
    overrideText({ expires_at: "2026-12-11 10:00:00 KST" }),
  );
  assert.equal(exact.status, "APPLIED");
  const over = resolveWith(
    overrideText({ expires_at: "2026-12-11 10:00:01 KST" }),
  );
  assert.equal(over.applied, 2);
  assert.equal(over.status, "WINDOW_INVALID");
});

test("HYK-474 resolve: expires_at not after written_at -> WINDOW_INVALID", () => {
  for (const expires of [
    "2026-12-10 22:00:00 KST",
    "2026-12-10 21:00:00 KST",
  ]) {
    const r = resolveWith(overrideText({ expires_at: expires }));
    assert.equal(r.applied, 2);
    assert.equal(r.status, "WINDOW_INVALID");
  }
});

test("HYK-474 resolve: written_at more than 5 minutes in the future -> FUTURE_DATED; exactly 5 minutes is accepted", () => {
  const edge = resolveWith(
    overrideText({ written_at: "2026-12-10 23:05:00 KST" }),
  );
  assert.equal(edge.status, "APPLIED");
  const future = resolveWith(
    overrideText({ written_at: "2026-12-10 23:05:01 KST" }),
  );
  assert.equal(future.applied, 2);
  assert.equal(future.status, "FUTURE_DATED");
});

const RECORD_FIELDS = [
  ["reason", { reason: "" }],
  ["reason missing", { reason: undefined }],
  ["reason_ref empty", { reason_ref: "" }],
  ["reason_ref missing", { reason_ref: undefined }],
  ["written_at empty", { written_at: "" }],
  ["expires_at missing", { expires_at: undefined }],
  ["written_by.role empty", { written_by: { role: "" } }],
  ["written_by missing", { written_by: undefined }],
  ["extension_count missing", { extension_count: undefined }],
  ["extension_count negative", { extension_count: -1 }],
  ["extension_count not an integer", { extension_count: 1.5 }],
];
for (const [label, patch] of RECORD_FIELDS) {
  test(`HYK-474 resolve: record field blank (${label}) -> UNRECORDED, repo value (denominator: ${RECORD_FIELDS.length})`, () => {
    const r = resolveWith(overrideText(patch));
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "UNRECORDED");
  });
}

test("HYK-474 resolve: reason_ref points at a file that does not exist -> UNRECORDED", () => {
  const r = resolveWith(overrideText(), { refExists: () => false });
  assert.equal(r.applied, 2);
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: refExists missing or throwing -> UNRECORDED, never a throw", () => {
  for (const refExists of [
    undefined,
    "no",
    () => {
      throw new Error("boom");
    },
  ]) {
    let r;
    assert.doesNotThrow(() => {
      r = resolveWith(overrideText(), { refExists });
    });
    assert.equal(r.applied, 2);
    assert.equal(r.status, "UNRECORDED");
  }
});

test("HYK-474 resolve: above override_ceiling -> ABOVE_CEILING, repo value, NOT clamped (applied is 2, never 3)", () => {
  const r = resolveWith(overrideText({ global_hard_cap: 4 }));
  assert.equal(r.applied, 2);
  assert.equal(r.source, "repo");
  assert.equal(r.status, "ABOVE_CEILING");
  assert.equal(r.overrideValue, 4);
  assert.notEqual(
    r.applied,
    3,
    "clamping to the ceiling would silently apply an unrecorded value",
  );
});

test("HYK-474 resolve: the ceiling itself (3) is allowed, ceiling+1 is not", () => {
  assert.equal(resolveWith(overrideText({ global_hard_cap: 3 })).applied, 3);
  assert.equal(resolveWith(overrideText({ global_hard_cap: 4 })).applied, 2);
});

const POLICY_GAPS = [
  ["ceiling missing", { cap: 2, maxHours: 12 }],
  ["max_hours missing", { cap: 2, ceiling: 3 }],
  ["ceiling not an integer", { cap: 2, ceiling: "3", maxHours: 12 }],
  ["ceiling negative", { cap: 2, ceiling: -1, maxHours: 12 }],
  ["max_hours zero", { cap: 2, ceiling: 3, maxHours: 0 }],
  ["max_hours NaN", { cap: 2, ceiling: 3, maxHours: Number.NaN }],
];
for (const [label, repo] of POLICY_GAPS) {
  test(`HYK-474 resolve: repo policy key problem (${label}) -> POLICY_UNSET, repo value (denominator: ${POLICY_GAPS.length})`, () => {
    const r = resolveWith(overrideText(), { repo });
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "POLICY_UNSET");
  });
}

const MALFORMED_TEXTS = [
  ["not json", "{ this is not json"],
  ["empty string", ""],
  ["top level array", "[]"],
  ["top level null", "null"],
  [
    "wrong schema_version",
    overrideText({ schema_version: "concurrency-cap-override/v0" }),
  ],
  ["value is a string", overrideText({ global_hard_cap: "3" })],
  ["value is negative", overrideText({ global_hard_cap: -1 })],
  ["value is not an integer", overrideText({ global_hard_cap: 2.5 })],
  [
    "written_at wrong shape",
    overrideText({ written_at: "2026-12-10 22:00 KST" }),
  ],
  [
    "expires_at wrong zone",
    overrideText({ expires_at: "2026-12-11 04:00:00 UTC" }),
  ],
  [
    "expires_at impossible date",
    overrideText({ expires_at: "2026-02-31 04:00:00 KST" }),
  ],
];
for (const [label, text] of MALFORMED_TEXTS) {
  test(`HYK-474 resolve: malformed override (${label}) -> MALFORMED, falls back to the repo value, no throw (denominator: ${MALFORMED_TEXTS.length})`, () => {
    let r;
    assert.doesNotThrow(() => {
      r = resolveWith(text);
    });
    assert.equal(r.ok, true);
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "MALFORMED");
  });
}

test("HYK-474 resolve: bad arguments -> ok:false INVALID_ARGUMENTS (never a number), no throw", () => {
  const bad = [
    null,
    {},
    { repo: { cap: -1 } },
    { repo: { cap: "2" }, now: FIXED_NOW },
    { repo: REPO_POLICY, now: "not a time" },
    { repo: REPO_POLICY },
  ];
  for (const args of bad) {
    let r;
    assert.doesNotThrow(() => {
      r = resolveEffectiveCap(args);
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
    assert.equal(r.applied, undefined);
  }
});

test("HYK-474 resolve: result does not depend on the real clock -- the same text flips only when the injected now moves", () => {
  const text = overrideText();
  assert.equal(
    resolveWith(text, { now: "2026-12-10T14:00:00.000Z" }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: new Date("2026-12-10T14:00:00.000Z") }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: Date.parse("2026-12-10T14:00:00.000Z") }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: "2027-01-01T00:00:00.000Z" }).status,
    "EXPIRED",
  );
});

test("HYK-474 CAP_SOURCE line: exact text for APPLIED / ABSENT / EXPIRED / ABOVE_CEILING (ext count is a number in the line)", () => {
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText({ extension_count: 2 })),
      "ab12cd34",
    ),
    "CAP_SOURCE source=override applied=3 repo=2 ceiling=3 override=APPLIED expires=2026-12-11 04:00:00 KST ext=2 sha=ab12cd34",
  );
  assert.equal(
    formatCapSourceLine(resolveWith(null), null),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ABSENT expires=- ext=- sha=-",
  );
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText(), { now: "2026-12-10T19:00:00.000Z" }),
      "ab12cd34",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=EXPIRED expires=2026-12-11 04:00:00 KST ext=1 sha=ab12cd34",
  );
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText({ global_hard_cap: 4, extension_count: 0 })),
      "00000000",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ABOVE_CEILING expires=2026-12-11 04:00:00 KST ext=0 sha=00000000",
  );
  assert.equal(
    formatCapSourceLine(
      resolveEffectiveCap({
        repo: { cap: 2 },
        overrideText: "{}",
        now: FIXED_NOW,
      }),
      "11111111",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=unset override=POLICY_UNSET expires=- ext=- sha=11111111",
  );
});

test("HYK-474 notice: record + notice text carry value · reason · expiry · ext as numbers", () => {
  const record = buildCapOverrideRecord(
    resolveWith(overrideText({ extension_count: 3 })),
    {
      at: "2026-12-10T14:00:00.000Z",
      sha8: "ab12cd34",
    },
  );
  assert.deepEqual(record, {
    at: "2026-12-10T14:00:00.000Z",
    sha: "ab12cd34",
    status: "APPLIED",
    source: "override",
    applied: 3,
    repo: 2,
    ceiling: 3,
    value: 3,
    ext: 3,
    expires: "2026-12-11 04:00:00 KST",
    reason: "병렬 레인 하나 더",
    reason_ref: OUTBOX_REF,
  });
  assert.equal(
    formatCapOverrideNotice(record),
    `- [2026-12-10T14:00:00.000Z] CAP_OVERRIDE APPLIED source=override applied=3 repo=2 value=3 ceiling=3 expires=2026-12-11 04:00:00 KST ext=3 sha=ab12cd34 reason="병렬 레인 하나 더" reason_ref=${OUTBOX_REF}\n`,
  );
});

// ---------------------------------------------------------------------------
// readCapPolicy -- 저장소 값 파일의 두 정책 키(override_ceiling ·
// override_max_hours). readConcurrencyCap 은 건드리지 않는다.
// ---------------------------------------------------------------------------
test("HYK-474 readCapPolicy: committed concurrency-cap.json carries override_ceiling=3 and override_max_hours=12 (owner ruling 2222)", () => {
  const real = join(
    dirname(fileURLToPath(import.meta.url)),
    "concurrency-cap.json",
  );
  const r = readCapPolicy({ capPath: real });
  assert.equal(r.ok, true);
  assert.equal(r.ceiling, 3);
  assert.equal(r.maxHours, 12);
});

test("HYK-474 readCapPolicy: reads the file ONCE and returns the same cap readConcurrencyCap returns; missing keys -> null", () => {
  let reads = 0;
  const body = JSON.stringify({
    schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
    global_hard_cap: 2,
  });
  const readFn = () => {
    reads += 1;
    return body;
  };
  const r = readCapPolicy({ capPath: "/x", readFn });
  assert.equal(reads, 1);
  assert.deepEqual(r, {
    ok: true,
    cap: 2,
    capPath: "/x",
    ceiling: null,
    maxHours: null,
  });
  const plain = readConcurrencyCap({ capPath: "/x", readFn });
  assert.deepEqual(plain, { ok: true, cap: 2, capPath: "/x" });
});

test("HYK-474 readCapPolicy: failures are exactly readConcurrencyCap's failures (fail-closed unchanged)", () => {
  withTempCapFile("{ not json", (capPath) => {
    assert.deepEqual(
      readCapPolicy({ capPath }),
      readConcurrencyCap({ capPath }),
    );
  });
  withTempCapFile(undefined, (capPath) => {
    assert.deepEqual(
      readCapPolicy({ capPath }),
      readConcurrencyCap({ capPath }),
    );
  });
  for (const bad of [null, undefined, {}, { capPath: "/x", readFn: "no" }]) {
    assert.deepEqual(readCapPolicy(bad), readConcurrencyCap(bad));
  }
});

test("HYK-474 readCapPolicy: extra policy keys do not change readConcurrencyCap's result (byte contract of the old reader)", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
      override_ceiling: 3,
      override_max_hours: 12,
    }),
    (capPath) => {
      assert.deepEqual(readConcurrencyCap({ capPath }), {
        ok: true,
        cap: 2,
        capPath,
      });
      const p = readCapPolicy({ capPath });
      assert.equal(p.ceiling, 3);
      assert.equal(p.maxHours, 12);
    },
  );
});

// ===========================================================================
// HYK-474 조각 A 2R -- 검토 1R P1 수리: reason_ref 는 «실존하는 일반 파일»만
// 근거가 되고, 경로에 `.` · `..` · 빈 칸이 하나라도 있으면 정규화하지 않고
// 거부한다(올림 · 내림 같게). 1R 판은 보내는함 «폴더 자체» · `..` 경로로 올림이
// APPLIED(applied=3) 되었다.
//
// 이 칸들은 «실제» defaultRefExists 를 쓴다(스텁 아님) -- 합성 임시 폴더에
// 통역/보내는함/ruling.md · 통역/받는함/note.md 를 만들고(받는함 아래 `보내는함`
// 폴더는 «없다»), 검토 재현 입력 4개를 그대로 넣는다. 기대값은 전부 이 시험의
// 리터럴이다. 시각은 FIXED_NOW 주입(실제 시계 0).
//
// 정직 한계: 보내는함 검사는 여전히 «폴더 이름이 보내는함인 칸» 모양만 본다(P2-1
// 은 책임자 판정 대기 -- 이 칸들이 진짜 통역 뿌리를 증명하지 않는다).
// ===========================================================================
function withRefTree(fn) {
  const base = mkdtempSync(join(tmpdir(), "cap-ref-tree-"));
  try {
    const outbox = join(base, "통역", "보내는함");
    const inbox = join(base, "통역", "받는함");
    mkdirSync(outbox, { recursive: true });
    mkdirSync(inbox, { recursive: true });
    const outFile = join(outbox, "ruling.md");
    const inFile = join(inbox, "note.md");
    writeFileSync(outFile, "판정\n");
    writeFileSync(inFile, "상신\n");
    fn({ base, outbox, inbox, outFile, inFile });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

function resolveReal(ref, value) {
  return resolveWith(
    overrideText({ reason_ref: ref, global_hard_cap: value }),
    { refExists: defaultRefExists },
  );
}

test("HYK-474 2R ref: control -- a real regular file under 보내는함 raises to 3, a real file under 받는함 lowers to 1 (real defaultRefExists)", () => {
  withRefTree((t) => {
    const up = resolveReal(t.outFile, 3);
    assert.equal(up.status, "APPLIED");
    assert.equal(up.applied, 3);
    const down = resolveReal(t.inFile, 1);
    assert.equal(down.status, "APPLIED");
    assert.equal(down.applied, 1);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = the 보내는함 FOLDER itself (trailing separator) -> UNRECORDED, repo value 2", () => {
  withRefTree((t) => {
    const r = resolveReal(`${t.outbox}/`, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    const bare = resolveReal(t.outbox, 3);
    assert.equal(bare.status, "UNRECORDED");
    assert.equal(bare.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <보내는함>/. -> UNRECORDED, repo value 2", () => {
  withRefTree((t) => {
    const r = resolveReal(`${t.outbox}/.`, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <보내는함>/../받는함/note.md (real file, dot-dot walks into the inbox) -> UNRECORDED", () => {
  withRefTree((t) => {
    const ref = `${t.outbox}/../받는함/note.md`;
    assert.equal(
      defaultRefExists(ref),
      true,
      "premise: the OS folds this path onto the real inbox file",
    );
    const r = resolveReal(ref, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <받는함>/보내는함/../note.md (the 받는함/보내는함 folder does not exist) -> UNRECORDED", () => {
  withRefTree((t) => {
    const ref = `${t.inbox}/보내는함/../note.md`;
    const r = resolveReal(ref, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: dot-dot / dot / empty path segment is rejected BEFORE refExists is asked (fake refExists always true), raising and lowering alike", () => {
  const refs = [
    "D:\\문서관리\\통역\\보내는함\\..\\받는함\\x.md",
    "D:\\문서관리\\통역\\보내는함\\.\\x.md",
    "D:\\문서관리\\통역\\보내는함\\\\x.md",
    "D:/문서관리/통역/보내는함/../받는함/x.md",
    "/data/통역/보내는함/./x.md",
    "/data/통역/보내는함//x.md",
    "D:\\문서관리\\통역\\보내는함\\...\\x.md",
  ];
  for (const ref of refs) {
    for (const value of [3, 1]) {
      const r = resolveWith(
        overrideText({ reason_ref: ref, global_hard_cap: value }),
        { refExists: () => true },
      );
      assert.equal(r.status, "UNRECORDED", `${ref} value=${value}`);
      assert.equal(r.applied, 2, `${ref} value=${value}`);
      assert.equal(r.source, "repo", `${ref} value=${value}`);
    }
  }
});

test("HYK-474 2R ref: LOWERING (value 1) with a folder / dot / dot-dot / missing reason_ref -> UNRECORDED, repo value 2 (same rule as raising)", () => {
  withRefTree((t) => {
    const refs = [
      `${t.inbox}/`,
      t.inbox,
      `${t.inbox}/.`,
      `${t.inbox}/../받는함/note.md`,
      `${t.outbox}/../받는함/note.md`,
      `${t.inbox}/없는파일.md`,
    ];
    for (const ref of refs) {
      const r = resolveReal(ref, 1);
      assert.equal(r.status, "UNRECORDED", ref);
      assert.equal(r.applied, 2, ref);
      assert.equal(r.source, "repo", ref);
    }
  });
});

test("HYK-474 2R ref: defaultRefExists accepts only an existing REGULAR file with an absolute path (folder · missing · relative · non-string -> false)", () => {
  withRefTree((t) => {
    assert.equal(defaultRefExists(t.outFile), true);
    assert.equal(defaultRefExists(t.inFile), true);
    assert.equal(defaultRefExists(t.outbox), false);
    assert.equal(defaultRefExists(`${t.outbox}/`), false);
    assert.equal(defaultRefExists(t.base), false);
    assert.equal(defaultRefExists(join(t.outbox, "none.md")), false);
    assert.equal(defaultRefExists("통역/보내는함/ruling.md"), false);
    for (const bad of [undefined, null, 3, {}]) {
      assert.equal(defaultRefExists(bad), false);
    }
  });
});

test("HYK-474 2R ref: a clean absolute path with a leading root / UNC prefix is NOT mistaken for an empty segment (POSIX and UNC raise still APPLIED with an accepting refExists)", () => {
  for (const ref of [
    "/data/통역/보내는함/판정.md",
    "\\\\server\\share\\통역\\보내는함\\판정.md",
    "D:\\통역\\보내는함\\판정.md",
    "D:/통역/보내는함/판정.md",
  ]) {
    const r = resolveWith(overrideText({ reason_ref: ref }), {
      refExists: () => true,
    });
    assert.equal(r.status, "APPLIED", ref);
    assert.equal(r.applied, 3, ref);
  }
});

// ===========================================================================
// HYK-474 조각 B (판정 0220 §2 · 0620 §3-1 · 1247 §3 · 1320 §2) -- 근거 뿌리 인자.
//
// `evidenceRoot` 가 undefined 면 위 조각 A 거동 그대로(순수 함수 옛 거동 -- 칸
// 전부 무변), null · 문자열이면 strict: ① 올림 근거는 `<뿌리>/보내는함/` 아래 실재
// 파일 ② 내림 근거는 `<뿌리>/보내는함/` 또는 `<뿌리>/받는함/` 아래(뿌리 null 이면 내림도
// 무시 -- 3R · 판정 1822 §3-2) ③ written_by.role 정확히 "ORCH" ④ `\\?\` `\\.\` `\??\` 접두 · 명명
// 파이프 · `:`(대체 스트림) 거부. «아래»는 문자열이 아니라 파일 신원(stat bigint
// dev+ino)과 realpath 부모 사슬로 본다(판정 1247 §3).
//
// 실물 파일시스템에서 만든 합성 트리만 쓴다(mkdtemp) -- 실제 관제실 · 통역 0.
// 기대값은 전부 이 시험의 리터럴이다. 시각은 FIXED_NOW 주입.
//
// 정직 한계: 하드 링크는 못 가린다(아래 «하드 링크» 칸이 «받아들인다»를 값으로
// 고정한다 · 판정 0620 §3-1). ORCH 는 보내는함에도 쓸 수 있고 role 도 ORCH 가 적는
// 글자다 -- 위조 방지가 아니다. Linux · Node 20 에서는 이 기계에서 재지 못했다.
// ===========================================================================
import {
  symlinkSync,
  linkSync,
  mkdirSync as mkdirSyncB,
  readdirSync as readdirSyncB,
  writeFileSync as writeFileSyncB,
  mkdtempSync as mkdtempSyncB,
  rmSync as rmSyncB,
} from "node:fs";
import { execFileSync } from "node:child_process";
import {
  EVIDENCE_BUDGET_MS,
  isUnsafeRefPath,
  verifyRefUnderRoot,
} from "./concurrency-cap-adapter.mjs";

// <base>/통역/{보내는함,받는함} + <base>/밖/{보내는함,받는함} (뿌리 «밖» 쌍둥이) +
// <base>/통역2/보내는함 (다른 뿌리 · 같은 폴더 이름)
function withEvidenceTree(fn) {
  const base = mkdtempSyncB(join(tmpdir(), "cap-ev-"));
  try {
    const t = { base, root: join(base, "통역") };
    t.outbox = join(t.root, "보내는함");
    t.inbox = join(t.root, "받는함");
    t.outsideOut = join(base, "밖", "보내는함");
    t.outsideIn = join(base, "밖", "받는함");
    t.otherOut = join(base, "통역2", "보내는함");
    for (const d of [
      t.outbox,
      t.inbox,
      t.outsideOut,
      t.outsideIn,
      t.otherOut,
    ]) {
      mkdirSyncB(d, { recursive: true });
    }
    t.outFile = join(t.outbox, "ruling.md");
    t.inFile = join(t.inbox, "note.md");
    t.outsideFile = join(t.outsideOut, "ruling.md");
    t.outsideInFile = join(t.outsideIn, "note.md");
    t.otherFile = join(t.otherOut, "ruling.md");
    for (const f of [
      t.outFile,
      t.inFile,
      t.outsideFile,
      t.outsideInFile,
      t.otherFile,
    ]) {
      writeFileSyncB(f, "판정\n");
    }
    return fn(t);
  } finally {
    rmSyncB(base, { recursive: true, force: true });
  }
}

function linkDir(target, linkPath) {
  symlinkSync(
    target,
    linkPath,
    process.platform === "win32" ? "junction" : "dir",
  );
}

// 실제 파일시스템 판정(defaultRefExists) + 뿌리 인자.
function resolveStrict(ref, value, root, patch = {}) {
  return resolveWith(
    overrideText({ reason_ref: ref, global_hard_cap: value, ...patch }),
    { refExists: defaultRefExists, evidenceRoot: root },
  );
}
// 문자열 모양 칸용 -- refExists 는 항상 true(파일시스템 판정을 건너뛰어 strict 가 «모양»을 직접 보게 한다).
function resolveShape(ref, value, root) {
  return resolveWith(
    overrideText({ reason_ref: ref, global_hard_cap: value }),
    { refExists: () => true, evidenceRoot: root },
  );
}
function assertIgnored(r, status, applied = 2) {
  assert.equal(r.ok, true);
  assert.equal(r.status, status, `${r.status}: ${r.detail}`);
  assert.equal(r.applied, applied);
  assert.equal(r.source, "repo");
}

// 4R(검토 2R P1-1): 장치 접두(`\\?\`) 입력은 «고정 문자열»이다 -- 실제 임시 경로를 붙이지
// 않는다. 실제 경로를 붙이면 리눅스에서 `\\?\/tmp/..` 가 되어 조각 A 의 빈 칸 규칙이 먼저
// UNRECORDED 를 낸다(Windows 에서만 REF_UNSAFE_PATH). 이 고정 문자열은 두 플랫폼 모두
// 접두 규칙(isUnsafeRefPath · 파일시스템을 보지 않는 문자열 판정)이 REF_UNSAFE_PATH 로 받는다
// -- 아래 UNSAFE_REFS 첫 줄(`\\?\D:\...` · 값 1 · 값 3 · 뿌리 있음 · 없음)과 같은 모양.
const DEVICE_PREFIX_INBOX_REF = "\\\\?\\D:\\통역\\받는함\\note.md";

test("HYK-474 B evidence: control -- real 보내는함 file raises to 3, real 받는함 / 보내는함 files lower to 1 under the given root (APPLIED)", () => {
  withEvidenceTree((t) => {
    const up = resolveStrict(t.outFile, 3, t.root);
    assert.equal(up.status, "APPLIED");
    assert.equal(up.applied, 3);
    assert.equal(up.source, "override");
    assert.equal(resolveStrict(t.inFile, 1, t.root).applied, 1);
    assert.equal(resolveStrict(t.outFile, 1, t.root).applied, 1);
    // 같은 값(2)은 올림이 아니다 -- 받는함 근거도 통한다.
    assert.equal(resolveStrict(t.inFile, 2, t.root).status, "APPLIED");
  });
});

test("HYK-474 B evidence: NO ROOT (null · empty · blank · non-string) -> a RAISE is ignored: ROOT_UNSET, repo value 2, source repo", () => {
  withEvidenceTree((t) => {
    for (const noRoot of [null, "", "   ", 7, {}, false]) {
      assertIgnored(resolveStrict(t.outFile, 3, noRoot), "ROOT_UNSET");
    }
    assert.equal(
      resolveStrict(t.outFile, 3, null).detail,
      "raising the cap needs an evidence root argument (none given -- ignored)",
    );
  });
});

test("HYK-474 B evidence: argument ABSENT (undefined) keeps the slice-A behaviour exactly -- a raise with a 보내는함 ref is APPLIED (the pure function's old contract)", () => {
  withEvidenceTree((t) => {
    const r = resolveWith(overrideText({ reason_ref: t.outFile }), {
      refExists: defaultRefExists,
    });
    assert.equal(r.status, "APPLIED");
    assert.equal(r.applied, 3);
    // 옛 거동에는 role 검사도 없다(조각 A 와 같다).
    const pm = resolveWith(
      overrideText({
        reason_ref: t.outFile,
        written_by: { role: "PM", label: "x", seat: "y" },
      }),
      { refExists: defaultRefExists },
    );
    assert.equal(pm.status, "APPLIED");
  });
});

test("HYK-474 3R evidence: NO ROOT -> a LOWERING (or equal value) is ignored too -- ROOT_UNSET, repo value (owner ruling 1822 §3-2; 2R cell asserted APPLIED); role / shape checks stay as they were (§3-3)", () => {
  withEvidenceTree((t) => {
    assertIgnored(resolveStrict(t.inFile, 1, null), "ROOT_UNSET");
    assertIgnored(resolveStrict(t.outFile, 2, null), "ROOT_UNSET");
    // ...모양 거부는 뿌리와 무관하게 먼저 건다(뿌리 없는 내림에도 그대로).
    assertIgnored(
      resolveShape(DEVICE_PREFIX_INBOX_REF, 1, null),
      "REF_UNSAFE_PATH",
    );
    // ...그리고 ORCH 가 아니면 내림도 무시.
    assertIgnored(
      resolveStrict(t.inFile, 1, null, {
        written_by: { role: "PM", label: "x", seat: "y" },
      }),
      "ROLE_NOT_ORCH",
    );
  });
});

test("HYK-474 B evidence: a file OUTSIDE the root is ignored even when a folder called 보내는함 is in its path (raise + lowering)", () => {
  withEvidenceTree((t) => {
    assertIgnored(resolveStrict(t.outsideFile, 3, t.root), "REF_OUTSIDE_ROOT");
    assertIgnored(resolveStrict(t.otherFile, 3, t.root), "REF_OUTSIDE_ROOT");
    assertIgnored(
      resolveStrict(t.outsideInFile, 1, t.root),
      "REF_OUTSIDE_ROOT",
    );
    assertIgnored(resolveStrict(t.outsideFile, 1, t.root), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 B evidence: a folder NAMED 보내는함 inside 받는함 is not the root's outbox (name is not identity)", () => {
  withEvidenceTree((t) => {
    const fake = join(t.inbox, "보내는함");
    mkdirSyncB(fake);
    const ref = join(fake, "ruling.md");
    writeFileSyncB(ref, "가짜\n");
    assertIgnored(resolveStrict(ref, 3, t.root), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 B evidence: a raise with a 받는함 file under the root is still UNRECORDED (slice-A outbox rule runs first and is unchanged)", () => {
  withEvidenceTree((t) => {
    assertIgnored(resolveStrict(t.inFile, 3, t.root), "UNRECORDED");
  });
});

test("HYK-474 B evidence: `..` out of the root is rejected before anything else (slice-A rule, UNRECORDED), raising and lowering", () => {
  withEvidenceTree((t) => {
    const up = `${t.outbox}/../../밖/보내는함/ruling.md`;
    assertIgnored(resolveStrict(up, 3, t.root), "UNRECORDED");
    const down = `${t.inbox}/../../밖/받는함/note.md`;
    assertIgnored(resolveStrict(down, 1, t.root), "UNRECORDED");
  });
});

test("HYK-474 B evidence: a JUNCTION / directory link inside 보내는함 that leads OUTSIDE the root -> REF_OUTSIDE_ROOT (the path text says 보내는함, the real file is outside)", () => {
  withEvidenceTree((t) => {
    const link = join(t.outbox, "link");
    linkDir(t.outsideOut, link);
    const ref = join(link, "ruling.md");
    assert.equal(
      defaultRefExists(ref),
      true,
      "the link really resolves to a file",
    );
    assertIgnored(resolveStrict(ref, 3, t.root), "REF_OUTSIDE_ROOT");
    const inLink = join(t.inbox, "link");
    linkDir(t.outsideIn, inLink);
    assertIgnored(
      resolveStrict(join(inLink, "note.md"), 1, t.root),
      "REF_OUTSIDE_ROOT",
    );
  });
});

test("HYK-474 B evidence: the root's 보내는함 itself being a link to somewhere else is not a genuine outbox -> REF_OUTSIDE_ROOT", () => {
  withEvidenceTree((t) => {
    const root2 = join(t.base, "통역3");
    mkdirSyncB(root2);
    linkDir(t.outsideOut, join(root2, "보내는함"));
    const ref = join(root2, "보내는함", "ruling.md");
    assert.equal(defaultRefExists(ref), true);
    assertIgnored(resolveStrict(ref, 3, root2), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 B evidence: a FILE symbolic link inside 보내는함 pointing at a file outside the root -> REF_OUTSIDE_ROOT [environment: Windows needs the symlink-creation privilege (Developer Mode or an elevated account) -- without it symlinkSync throws EPERM and this cell is RED on purpose, not skipped; Linux needs nothing]", () => {
  withEvidenceTree((t) => {
    const link = join(t.outbox, "pointer.md");
    symlinkSync(t.outsideFile, link, "file");
    assert.equal(defaultRefExists(link), true);
    assertIgnored(resolveStrict(link, 3, t.root), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 B evidence: the ROOT given as a link to the real root still works, and a root pointing at the WRONG place ignores the raise", () => {
  withEvidenceTree((t) => {
    const alias = join(t.base, "alias-root");
    linkDir(t.root, alias);
    // 근거 파일은 «진짜 경로»로 · 뿌리는 링크로 넘겨도 같은 폴더다(신원).
    assert.equal(resolveStrict(t.outFile, 3, alias).status, "APPLIED");
    assertIgnored(
      resolveStrict(t.outFile, 3, t.outsideOut),
      "REF_OUTSIDE_ROOT",
    );
  });
});

test("HYK-474 B evidence: root missing / a plain file / unresolvable -> the raise AND the lowering are ignored (fail-closed, repo value)", () => {
  withEvidenceTree((t) => {
    assertIgnored(
      resolveStrict(t.outFile, 3, join(t.base, "없는뿌리")),
      "REF_OUTSIDE_ROOT",
    );
    assertIgnored(resolveStrict(t.outFile, 3, t.outFile), "REF_OUTSIDE_ROOT");
    assertIgnored(
      resolveStrict(t.inFile, 1, join(t.base, "없는뿌리")),
      "REF_OUTSIDE_ROOT",
    );
  });
});

test("HYK-474 B evidence: CASE -- a differently-cased root or ref path is the same folder on Windows (APPLIED); on a case-sensitive FS the cased ref does not exist (UNRECORDED)", () => {
  withEvidenceTree((t) => {
    // 고정 낱말(cap-ev-)의 대소문자를 뒤집는다 -- mkdtemp 의 무작위 꼬리가 우연히 같은
    // 대소문자로 나오는 경우(리눅스에서 약 4%)에 «뒤집은 경로 = 원래 경로» 가 되지 않게 한다.
    const upperRef = t.outFile.toUpperCase();
    const lowerRoot =
      process.platform === "win32"
        ? t.root.toLowerCase()
        : t.root.replace("cap-ev-", "CAP-EV-");
    if (process.platform === "win32") {
      const a = resolveStrict(upperRef, 3, t.root);
      assert.equal(a.status, "APPLIED", a.detail);
      const b = resolveStrict(t.outFile, 3, lowerRoot);
      assert.equal(b.status, "APPLIED", b.detail);
      // 대소문자가 달라도 뿌리 «밖» 파일은 여전히 밖이다.
      assertIgnored(
        resolveStrict(t.outsideFile.toUpperCase(), 3, t.root),
        "REF_OUTSIDE_ROOT",
      );
    } else {
      assertIgnored(resolveStrict(upperRef, 3, t.root), "UNRECORDED");
      assert.equal(
        resolveStrict(t.outFile, 3, lowerRoot).status,
        "REF_OUTSIDE_ROOT",
      );
    }
  });
});

test("HYK-474 B evidence: 8.3 SHORT NAMES -- a short-name alias of a file under the root is inside (APPLIED), of a file outside is outside; non-Windows has no short names (a made-up ~1 path does not exist -> UNRECORDED) [environment: on Windows the temp volume must generate 8.3 names (NTFS default; OFF on Dev Drive / ReFS or after `fsutil 8dot3name set`) -- where it is off the notEqual below fails and this cell is RED on purpose, not skipped]", () => {
  const base = mkdtempSyncB(join(tmpdir(), "cap-ev-short-"));
  try {
    const root = join(base, "evidence-root-long-name");
    const outbox = join(root, "보내는함");
    const outsideOut = join(base, "outside-folder-long-name", "보내는함");
    mkdirSyncB(outbox, { recursive: true });
    mkdirSyncB(outsideOut, { recursive: true });
    const inside = join(outbox, "ruling-with-a-long-file-name.md");
    const outside = join(outsideOut, "ruling-with-a-long-file-name.md");
    writeFileSyncB(inside, "판정\n");
    writeFileSyncB(outside, "판정\n");
    if (process.platform === "win32") {
      const shortOf = (p, fmt) =>
        execFileSync(
          "cmd.exe",
          ["/d", "/c", `for %I in ("${p}") do @echo ${fmt}`],
          {
            encoding: "utf8",
            windowsVerbatimArguments: true,
          },
        ).trim();
      const shortRoot = shortOf(root, "%~sI");
      const shortOutsideDir = shortOf(
        join(base, "outside-folder-long-name"),
        "%~sI",
      );
      const shortFile = shortOf(inside, "%~snxI");
      assert.notEqual(
        shortRoot.toLowerCase(),
        root.toLowerCase(),
        "this volume must generate 8.3 names for the cell to mean anything (Windows volume with 8.3 generation required; Dev Drive / ReFS / `fsutil 8dot3name set` turn it off)",
      );
      const shortInside = `${shortRoot}\\보내는함\\${shortFile}`;
      assert.equal(defaultRefExists(shortInside), true);
      const ok = resolveStrict(shortInside, 3, root);
      assert.equal(ok.status, "APPLIED", ok.detail);
      const okShortRoot = resolveStrict(inside, 3, shortRoot);
      assert.equal(okShortRoot.status, "APPLIED", okShortRoot.detail);
      const shortOutside = `${shortOutsideDir}\\보내는함\\${shortFile}`;
      assert.equal(defaultRefExists(shortOutside), true);
      assertIgnored(resolveStrict(shortOutside, 3, root), "REF_OUTSIDE_ROOT");
    } else {
      assertIgnored(
        resolveStrict(
          join(base, "EVIDEN~1", "보내는함", "RULING~1.MD"),
          3,
          root,
        ),
        "UNRECORDED",
      );
    }
  } finally {
    rmSyncB(base, { recursive: true, force: true });
  }
});

// [이름, 경로, strict 판정 상태]. `\\.\` · `//./` 접두는 조각 A 의 «`.` 칸» 규칙이
// 먼저 막는다(UNRECORDED) -- 어느 쪽이든 무시되지만, 접두 거부(REF_UNSAFE_PATH)만이
// 그 앞에서 막는 칸은 `\\?\` 계열 · `\??\` · 스트림 · NUL 이다.
const UNSAFE_REFS = [
  ["\\\\?\\ prefix", "\\\\?\\D:\\통역\\보내는함\\판정.md", "REF_UNSAFE_PATH"],
  ["\\\\.\\ prefix", "\\\\.\\D:\\통역\\보내는함\\판정.md", "UNRECORDED"],
  [
    "\\\\?\\UNC\\ prefix",
    "\\\\?\\UNC\\server\\share\\통역\\보내는함\\판정.md",
    "REF_UNSAFE_PATH",
  ],
  ["//?/ slash pair", "//?/D:/통역/보내는함/판정.md", "REF_UNSAFE_PATH"],
  ["//./ slash pair", "//./D:/통역/보내는함/판정.md", "UNRECORDED"],
  ["\\??\\ NT prefix", "\\??\\D:\\통역\\보내는함\\판정.md", "REF_UNSAFE_PATH"],
  ["named pipe", "\\\\.\\pipe\\cap-override-evidence", "UNRECORDED"],
  [
    "file alternate stream",
    "D:\\통역\\보내는함\\판정.md:evil",
    "REF_UNSAFE_PATH",
  ],
  [
    "file stream with type",
    "D:\\통역\\보내는함\\판정.md:evil:$DATA",
    "REF_UNSAFE_PATH",
  ],
  [
    "folder alternate stream",
    "D:\\통역\\보내는함\\하위:evil\\판정.md",
    "REF_UNSAFE_PATH",
  ],
  [
    "folder index stream",
    "D:\\통역\\보내는함\\하위::$INDEX_ALLOCATION\\판정.md",
    "REF_UNSAFE_PATH",
  ],
  ["posix colon", "/data/통역/보내는함/판정.md:evil", "REF_UNSAFE_PATH"],
  ["NUL byte", "D:\\통역\\보내는함\\판정.md\0.txt", "REF_UNSAFE_PATH"],
];

test(`HYK-474 B evidence: device prefixes / named pipe / alternate stream / NUL are ignored by SHAPE (REF_UNSAFE_PATH, or UNRECORDED where the slice-A dot rule fires first), raising and lowering, with or without a root (denominator: ${UNSAFE_REFS.length})`, () => {
  withEvidenceTree((t) => {
    for (const [name, ref, status] of UNSAFE_REFS) {
      for (const root of [t.root, null]) {
        for (const value of [3, 1]) {
          const r = resolveShape(ref, value, root);
          assert.equal(r.status, status, `${name} value=${value}: ${r.detail}`);
          assert.equal(r.applied, 2, name);
          assert.equal(r.source, "repo", name);
        }
      }
      assert.equal(isUnsafeRefPath(ref), true, name);
    }
    assert.equal(isUnsafeRefPath("D:\\통역\\보내는함\\판정.md"), false);
    assert.equal(isUnsafeRefPath("/data/통역/보내는함/판정.md"), false);
    assert.equal(
      isUnsafeRefPath("\\\\server\\share\\통역\\보내는함\\판정.md"),
      false,
    );
    assert.equal(isUnsafeRefPath(""), true);
    assert.equal(isUnsafeRefPath(undefined), true);
  });
});

test("HYK-474 B evidence: a REAL alternate data stream on a file under 보내는함 is rejected (Windows NTFS); elsewhere the stream path does not exist (UNRECORDED)", () => {
  withEvidenceTree((t) => {
    const ref = `${t.outFile}:evil`;
    if (process.platform === "win32") {
      writeFileSyncB(ref, "스트림\n");
      assert.equal(
        defaultRefExists(ref),
        true,
        "the stream is a stat-able file",
      );
      assertIgnored(resolveStrict(ref, 3, t.root), "REF_UNSAFE_PATH");
    } else {
      assertIgnored(resolveStrict(ref, 3, t.root), "UNRECORDED");
    }
  });
});

const ROLE_CASES = [
  ["lower-case orch", "orch"],
  ["leading space", " ORCH"],
  ["trailing space", "ORCH "],
  ["a label, not the role", "ORCH-158"],
  ["another role", "PM"],
  ["number", 7],
  ["object", {}],
];

test(`HYK-474 B evidence: written_by.role must be exactly "ORCH" -- case, spaces, labels, other roles, non-strings are ROLE_NOT_ORCH (raise and lowering; denominator: ${ROLE_CASES.length})`, () => {
  withEvidenceTree((t) => {
    // 문자열 role 은 ROLE_NOT_ORCH · 숫자 · 객체 role 은 기록 필수 검사가 먼저 UNRECORDED.
    for (const [name, role] of ROLE_CASES) {
      const wb = { role, label: "ORCH-158", seat: "pane:key" };
      const status = typeof role === "string" ? "ROLE_NOT_ORCH" : "UNRECORDED";
      assert.equal(
        resolveStrict(t.outFile, 3, t.root, { written_by: wb }).status,
        status,
        name,
      );
      assert.equal(
        resolveStrict(t.inFile, 1, t.root, { written_by: wb }).status,
        status,
        name,
      );
      assert.equal(
        resolveStrict(t.inFile, 1, t.root, { written_by: wb }).applied,
        2,
        name,
      );
    }
    // role 이 없거나 written_by 가 없으면 기록 필수 검사(UNRECORDED)가 먼저 막는다.
    assertIgnored(
      resolveStrict(t.outFile, 3, t.root, { written_by: {} }),
      "UNRECORDED",
    );
    assertIgnored(
      resolveStrict(t.outFile, 3, t.root, { written_by: undefined }),
      "UNRECORDED",
    );
  });
});

test("HYK-474 B evidence: HARD LINK inside 보내는함 to a file kept outside is ACCEPTED -- the stated honest limit (owner ruling 0620 §3-1), pinned as a value", () => {
  withEvidenceTree((t) => {
    const hard = join(t.outbox, "hard.md");
    linkSync(t.outsideFile, hard);
    const r = resolveStrict(hard, 3, t.root);
    assert.equal(r.status, "APPLIED");
    assert.equal(r.applied, 3);
  });
});

test("HYK-474 B evidence: verifyRefUnderRoot answers directly -- ok for the outbox file, outside status + a detail text for others, never a throw on garbage", () => {
  withEvidenceTree((t) => {
    assert.deepEqual(verifyRefUnderRoot(t.outFile, t.root, ["보내는함"]), {
      ok: true,
    });
    assert.deepEqual(
      verifyRefUnderRoot(t.inFile, t.root, ["보내는함"]).status,
      "REF_OUTSIDE_ROOT",
    );
    assert.deepEqual(
      verifyRefUnderRoot(t.inFile, t.root, ["보내는함", "받는함"]),
      { ok: true },
    );
    for (const bad of [undefined, null, 5, "", "relative/x.md", t.outbox]) {
      assert.doesNotThrow(() => verifyRefUnderRoot(bad, t.root, ["보내는함"]));
      assert.equal(verifyRefUnderRoot(bad, t.root, ["보내는함"]).ok, false);
    }
  });
});

test("HYK-474 B evidence: a root-less raise never gets past the verdict ORDER -- expired / above-ceiling / window problems keep their slice-A status (ROOT_UNSET only replaces would-be APPLIED)", () => {
  withEvidenceTree((t) => {
    assertIgnored(resolveStrict(t.outFile, 4, null), "ABOVE_CEILING");
    assertIgnored(
      resolveStrict(t.outFile, 3, null, {
        expires_at: "2026-12-10 22:30:00 KST",
      }),
      "EXPIRED",
    );
  });
});

// ===========================================================================
// HYK-474 조각 B 3R (검토 1R P1-1 · 판정 1822 §3-1 · §3-2) → 6R(판정 2020 §1) --
// 「글자 접기로만 같은 쌍둥이 뿌리」 칸 + 뿌리 없는 내림 무시.
//
// 입력 = 글자 접기로만 같은 «쌍둥이 뿌리»(KELVIN SIGN U+212A 는 toLowerCase 로 'k' 와
// 같다 · NTFS 는 서로 다른 폴더로 둔다). 공용 모듈의 inside 는 소문자로 접어 비교하므로
// 이 입력을 «뿌리 안» 으로 본다 -- 어댑터의 «정확 접두 한 줄»(근거 canonical 이 뿌리
// canonical + 구분자로 대소문자 그대로 시작하는가 · 판정 2020 §1)만이 거부한다. 그 한 줄
// 을 지우는 변이가 아래 칸 전부(어댑터 3 · admission 자식 2 · cap-check 자식 2 = 쌍둥이 7칸)를
// 빨강으로 만든다(결과 파일 ⓓ 표).
//
// ⚠️ 정직 한계 -- 변이를 «가르는 곳은 쌍둥이가 실제로 두 폴더가 되는 파일시스템뿐»이다:
//  * Windows(NTFS): 켈빈 쌍둥이는 두 폴더이고 공용 모듈이 «뿌리 안» 으로 본다 -- 한 줄을 지우면
//    칸이 빨강이 된다. 칸이 «실제로 모듈의 접기를 통과시키는가» 는 칸 안에서 값으로 확인한다
//    (그 확인이 깨지면 칸이 비어 있다는 뜻이라 빨강).
//  * Linux(대소문자 구분 · 켈빈 쌍둥이는 당연히 두 폴더): 모듈은 플랫폼과 무관하게 접어 비교한다
//    (path-identity.mjs `fold`) -- 같은 입력이 모듈에서 inside 로 나오고 같은 한 줄이 거부한다
//    〔추론 -- 이 기계에서 리눅스 실행 0 · CI 가 첫 값〕. 합성 가상 파일시스템 칸(아래 6R 절)이
//    posix 규칙(`/` 구분자 · 대소문자 구분)을 플랫폼 주입으로 이 기계에서도 값으로 고정한다.
// =========================================================================
import { statSync as statSyncK, realpathSync as realpathSyncK } from "node:fs";
import { sep as pathSepK } from "node:path";

const foldWin = (p) => p.replace(/\\/g, "/").toLowerCase();

// <base>/rootk/<이름>(진짜 뿌리) + <base>/root\u212A/<이름>/보내는함/ruling.md(쌍둥이).
// mode "file": 진짜 뿌리에도 진짜 보내는함 + 파일 · 근거 = 쌍둥이 파일.
// mode "junction": 진짜 뿌리의 `보내는함` 이 쌍둥이 `보내는함` 으로 가는 정션 · 근거 =
//   진짜 뿌리 경로(`<뿌리>/보내는함/ruling.md`)로 열린다.
function makeKelvinTwin(base, mode) {
  const realTop = join(base, "rootk");
  const twinTop = join(base, "root\u212A");
  const name = mode === "file" ? "통역" : "통역J";
  const root = join(realTop, name);
  const twinOutbox = join(twinTop, name, "보내는함");
  mkdirSyncB(root, { recursive: true });
  mkdirSyncB(twinOutbox, { recursive: true });
  const twinFile = join(twinOutbox, "ruling.md");
  writeFileSyncB(twinFile, "쌍둥이\n");
  const a = statSyncK(realTop, { bigint: true });
  const b = statSyncK(twinTop, { bigint: true });
  assert.ok(
    a.dev !== b.dev || a.ino !== b.ino,
    "the twin must be a DIFFERENT folder from the real root's parent (this filesystem folds U+212A -- the cell cannot isolate the exact-prefix line here)",
  );
  const out = { root, twinFile, ref: twinFile, realFile: null };
  if (mode === "file") {
    const outbox = join(root, "보내는함");
    mkdirSyncB(outbox);
    out.realFile = join(outbox, "ruling.md");
    writeFileSyncB(out.realFile, "진짜\n");
    if (process.platform === "win32") {
      assert.ok(
        foldWin(realpathSyncK.native(twinFile)).startsWith(
          `${foldWin(realpathSyncK.native(outbox))}/`,
        ),
        "Windows precondition: the twin path must PASS the case-folded comparison (else this cell does not isolate the exact-prefix line)",
      );
    }
  } else {
    linkDir(twinOutbox, join(root, "보내는함"));
    out.ref = join(root, "보내는함", "ruling.md");
    if (process.platform === "win32") {
      const folderReal = realpathSyncK.native(join(root, "보내는함"));
      assert.equal(
        foldWin(folderReal.slice(0, folderReal.lastIndexOf(pathSepK))),
        foldWin(realpathSyncK.native(root)),
        "Windows precondition: the junction target's parent must PASS the case-folded comparison (else this cell does not isolate the exact-prefix line)",
      );
    }
  }
  return out;
}

function withKelvinTwin(mode, fn) {
  const base = mkdtempSyncB(join(tmpdir(), "cap-ev-"));
  try {
    return fn(makeKelvinTwin(base, mode));
  } finally {
    rmSyncB(base, { recursive: true, force: true });
  }
}

test("HYK-474 6R evidence [twin cell T1 · exact-prefix line L11 -- discriminates where the twin is a real second folder (Windows NTFS; Linux by inference)]: a KELVIN-SIGN twin root's 보내는함 file is OUTSIDE the real root -> REF_OUTSIDE_ROOT (raise and lowering), the real file is APPLIED", () => {
  withKelvinTwin("file", (x) => {
    assertIgnored(resolveStrict(x.twinFile, 3, x.root), "REF_OUTSIDE_ROOT");
    assertIgnored(resolveStrict(x.twinFile, 1, x.root), "REF_OUTSIDE_ROOT");
    // 통제: 같은 뿌리의 진짜 파일은 통한다(트리가 멀쩡하다는 값).
    assert.equal(resolveStrict(x.realFile, 3, x.root).status, "APPLIED");
    assert.equal(resolveStrict(x.realFile, 1, x.root).applied, 1);
  });
});

test("HYK-474 6R evidence [twin cell T2 · exact-prefix line L11, junction form -- discriminates where the twin is a real second folder (Windows NTFS; Linux by inference)]: the real root's 보내는함 being a JUNCTION to a KELVIN-twin root's 보내는함 -> REF_OUTSIDE_ROOT (raise and lowering)", () => {
  withKelvinTwin("junction", (x) => {
    assert.equal(
      defaultRefExists(x.ref),
      true,
      "the evidence really opens through the junction",
    );
    assertIgnored(resolveStrict(x.ref, 3, x.root), "REF_OUTSIDE_ROOT");
    assertIgnored(resolveStrict(x.ref, 1, x.root), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 3R evidence (owner ruling 1822 §3-2): NO ROOT -> a LOWERING of ANY value / ANY existing file is ignored (review probes L1: value 0 + an unrelated existing file; L3: value 1 + a repo-like file) -- ROOT_UNSET with the lowering detail, repo value 2, source repo; every no-root form", () => {
  withEvidenceTree((t) => {
    for (const noRoot of [null, "", "   ", 7, {}, false]) {
      for (const [ref, value] of [
        [t.outsideFile, 0], // L1: 통역과 무관한 아무 실존 파일 + 값 0(전면 정지가 될 값)
        [t.inFile, 1], // 뿌리 아래 받는함 파일이라도 뿌리 인자가 없으면 무시
        [t.outFile, 2], // 같은 값
        [t.otherFile, 1], // L3 모양: 다른 뿌리의 실존 파일
      ]) {
        const r = resolveStrict(ref, value, noRoot);
        assertIgnored(r, "ROOT_UNSET");
        assert.equal(
          r.detail,
          "lowering the cap (or keeping it) also needs an evidence root argument (none given -- ignored)",
        );
      }
    }
    // 뿌리가 있으면 같은 근거가 통한다(통제) -- 뿌리 인자 «하나만» 달라서 갈리는 칸이다.
    assert.equal(resolveStrict(t.inFile, 1, t.root).applied, 1);
    assert.equal(resolveStrict(t.outFile, 2, t.root).status, "APPLIED");
  });
});

test("HYK-474 3R evidence (owner ruling 1822 §3-3): the role and shape checks still run on a root-less LOWERING, BEFORE the root test -- ROLE_NOT_ORCH / REF_UNSAFE_PATH, not ROOT_UNSET", () => {
  withEvidenceTree((t) => {
    assertIgnored(
      resolveStrict(t.inFile, 1, null, {
        written_by: { role: "PM", label: "x", seat: "y" },
      }),
      "ROLE_NOT_ORCH",
    );
    assertIgnored(
      resolveShape(DEVICE_PREFIX_INBOX_REF, 1, null),
      "REF_UNSAFE_PATH",
    );
    assertIgnored(resolveShape(`${t.inFile}:evil`, 1, null), "REF_UNSAFE_PATH");
  });
});

// ===========================================================================
// HYK-474 조각 B 4R (검토 2R P1-2 · 판정 2157 §1) → 6R -- 폴더 «이름» 층을 지키는 칸.
//
// 6R 판에서 이 층 = «뿌리 바로 아래 첫 마디가 허용 폴더 이름(글자 그대로)인가» 한 줄
// (어댑터 `folderSet.has(rest[0])` · 층 L12). 이 층은 «뿌리의 보내는함 이 링크로 같은
// 뿌리의 다른 폴더를 가리키는» 길을 막는 유일한 층이다 -- 그 링크는 realpath 가 뿌리 안
// 이라서 inside · 정확 접두 둘 다 통과한다.
// 아래 칸은 입력이 «이름만 틀리고 나머지는 전부 통과하는» 모양이라는 것을 칸 안에서 값으로
// 확인한다(그 확인이 깨지면 칸이 비어 있다는 뜻이라 빨강).
//
// 리눅스에서도 같다: 디렉터리 심볼릭(권한 불필요)의 realpath 마지막 칸이 `받는함` · `기타`
// 이고 부모는 뿌리 그대로라서 «이름 층만» 거부한다 -- Windows 정션과 같은 판정이다. 대소문자 ·
// 8.3 · 장치 접두 같은 Windows 표기에 기대지 않는다.
// ⚠️ 정직 한계: 하드 링크는 못 가린다 · ORCH 는 보내는함에도 쓸 수 있다(위 3R 절과 같다).
// ===========================================================================
import { basename as basenameN } from "node:path";

// 링크 폴더 `<root>/<linkName>` 가 «이름 말고는 전부 진짜»인 모양인지 값으로 확인한다:
// realpath 의 마지막 칸 = 기대 이름 · 그 부모 = 뿌리(문자열 · 파일 신원 둘 다).
function assertOnlyTheNameDiffers(root, linkName, targetName) {
  const real = realpathSyncK.native(join(root, linkName));
  assert.equal(basenameN(real), targetName, "the link resolves to the target");
  assert.notEqual(targetName, linkName);
  assert.equal(
    foldWin(dirname(real)),
    foldWin(realpathSyncK.native(root)),
    "the link target's parent is the root (so only the folder-NAME line is left)",
  );
  const a = statSyncK(dirname(real), { bigint: true });
  const b = statSyncK(root, { bigint: true });
  assert.ok(
    a.dev === b.dev && a.ino === b.ino,
    "the link target's parent is the same folder as the root (so only the folder-NAME line is left)",
  );
}

test("HYK-474 4R evidence [layer L12 · first-cell folder NAME line -- discriminates on Windows AND Linux]: the root's 보내는함 being a link to the SAME root's 받는함 (C50) or to another folder of the same root (C51) is not a genuine outbox -> the RAISE is REF_OUTSIDE_ROOT", () => {
  withEvidenceTree((t) => {
    // C50: 보내는함 -> 같은 뿌리의 받는함.  근거 = <뿌리>/보내는함/note.md (실물은 받는함 파일)
    const rootA = join(t.base, "통역A");
    mkdirSyncB(join(rootA, "받는함"), { recursive: true });
    writeFileSyncB(join(rootA, "받는함", "note.md"), "받는함 파일\n");
    linkDir(join(rootA, "받는함"), join(rootA, "보내는함"));
    const refA = join(rootA, "보내는함", "note.md");
    assert.equal(defaultRefExists(refA), true, "the evidence really opens");
    assertOnlyTheNameDiffers(rootA, "보내는함", "받는함");
    assertIgnored(resolveStrict(refA, 3, rootA), "REF_OUTSIDE_ROOT");
    // 같은 근거라도 «내림»은 통한다 -- 실물이 진짜 받는함 아래이기 때문(설계 · 이 경로가
    // 올림만 막는 것이 이름 층이다).
    const lowered = resolveStrict(refA, 1, rootA);
    assert.equal(lowered.status, "APPLIED", lowered.detail);
    assert.equal(lowered.applied, 1);

    // C51: 보내는함 -> 같은 뿌리의 다른 폴더(기타).
    const rootB = join(t.base, "통역B");
    mkdirSyncB(join(rootB, "기타"), { recursive: true });
    writeFileSyncB(join(rootB, "기타", "note.md"), "기타 파일\n");
    linkDir(join(rootB, "기타"), join(rootB, "보내는함"));
    const refB = join(rootB, "보내는함", "note.md");
    assert.equal(defaultRefExists(refB), true);
    assertOnlyTheNameDiffers(rootB, "보내는함", "기타");
    assertIgnored(resolveStrict(refB, 3, rootB), "REF_OUTSIDE_ROOT");
    // 받는함 도 없으니 내림도 근거가 어느 «진짜 폴더» 아래에도 없다.
    assertIgnored(resolveStrict(refB, 1, rootB), "REF_OUTSIDE_ROOT");
  });
});

test("HYK-474 4R evidence [layer L12 · first-cell folder NAME line, the 받는함 side]: the root's 받는함 being a link to another folder of the same root (C53) is not a genuine inbox -> the LOWERING through it is REF_OUTSIDE_ROOT; the real 보내는함 file of the same root still lowers (control)", () => {
  withEvidenceTree((t) => {
    const root = join(t.base, "통역C");
    mkdirSyncB(join(root, "보내는함"), { recursive: true });
    mkdirSyncB(join(root, "기타"), { recursive: true });
    writeFileSyncB(join(root, "보내는함", "ruling.md"), "진짜 보내는함\n");
    writeFileSyncB(join(root, "기타", "note.md"), "기타 파일\n");
    linkDir(join(root, "기타"), join(root, "받는함"));
    const ref = join(root, "받는함", "note.md");
    assert.equal(defaultRefExists(ref), true);
    assertOnlyTheNameDiffers(root, "받는함", "기타");
    assertIgnored(resolveStrict(ref, 1, root), "REF_OUTSIDE_ROOT");
    assertIgnored(resolveStrict(ref, 2, root), "REF_OUTSIDE_ROOT");
    // 통제: 같은 뿌리의 진짜 보내는함 파일은 내림도 올림도 통한다.
    const real = join(root, "보내는함", "ruling.md");
    assert.equal(resolveStrict(real, 1, root).applied, 1);
    assert.equal(resolveStrict(real, 3, root).status, "APPLIED");
  });
});

test("HYK-474 4R evidence (review 2R P2-b, probe C52): the root's 받는함 being a link to the root's REAL 보내는함 -> a LOWERING opened through the 받는함 path is APPLIED (the file really sits under the genuine outbox), a RAISE through it is UNRECORDED (slice-A: no 보내는함 folder in the path text)", () => {
  withEvidenceTree((t) => {
    const root = join(t.base, "통역D");
    mkdirSyncB(join(root, "보내는함"), { recursive: true });
    writeFileSyncB(join(root, "보내는함", "ruling.md"), "진짜 보내는함\n");
    linkDir(join(root, "보내는함"), join(root, "받는함"));
    const ref = join(root, "받는함", "ruling.md");
    assert.equal(defaultRefExists(ref), true);
    const lowered = resolveStrict(ref, 1, root);
    assert.equal(lowered.status, "APPLIED", lowered.detail);
    assert.equal(lowered.applied, 1);
    assertIgnored(resolveStrict(ref, 3, root), "UNRECORDED");
  });
});

// ---------------------------------------------------------------------------
// 4R 층별 변이 표(판정 2157 §1-2)에서 «살아남은» 변이를 잡는 칸 -- 아래 다섯 칸은 전부
// 플랫폼 무관(리눅스 · Windows 같은 입력 · 같은 기대값)이다.
// ---------------------------------------------------------------------------

test("HYK-474 4R evidence [mutation M4 · verifyRefUnderRoot regular-file check]: a DIRECTORY inside 보내는함 is not a regular file -> REF_OUTSIDE_ROOT even when refExists says yes (direct call and through resolve)", () => {
  withEvidenceTree((t) => {
    const sub = join(t.outbox, "하위");
    mkdirSyncB(sub);
    const direct = verifyRefUnderRoot(sub, t.root, ["보내는함"]);
    assert.equal(direct.ok, false);
    assert.equal(direct.status, "REF_OUTSIDE_ROOT");
    assert.equal(direct.detail, "reason_ref is not a regular file");
    // resolveShape 의 refExists 는 늘 true -- 일반 파일 판정은 verifyRefUnderRoot 가 한다.
    const r = resolveShape(sub, 3, t.root);
    assertIgnored(r, "REF_OUTSIDE_ROOT");
    assert.equal(r.detail, "reason_ref is not a regular file");
  });
});

test("HYK-474 4R evidence [mutation M5 · verifyRefUnderRoot root-is-a-folder check]: an evidence root that is a plain FILE says so (detail text), not the generic outside text", () => {
  withEvidenceTree((t) => {
    const direct = verifyRefUnderRoot(t.outFile, t.outFile, ["보내는함"]);
    assert.equal(direct.ok, false);
    assert.equal(direct.status, "REF_OUTSIDE_ROOT");
    assert.equal(direct.detail, "evidence root is not a folder");
    const r = resolveStrict(t.outFile, 3, t.outFile);
    assertIgnored(r, "REF_OUTSIDE_ROOT");
    assert.equal(r.detail, "evidence root is not a folder");
  });
});

test("HYK-474 4R evidence [mutation M40 · isUnderOutbox excludes the LAST segment]: a FILE literally named 보내는함 (no extension) inside 받는함 does not make a raise valid -> UNRECORDED (slice-A outbox rule), with a fake refExists and with the real file", () => {
  withEvidenceTree((t) => {
    const named = "/data/통역/받는함/보내는함";
    const pure = resolveWith(overrideText({ reason_ref: named }), {
      refExists: (p) => p === named,
    });
    assert.equal(pure.status, "UNRECORDED");
    assert.equal(pure.applied, 2);
    const fake = join(t.inbox, "보내는함");
    writeFileSyncB(fake, "이름만 보내는함인 파일\n");
    assert.equal(defaultRefExists(fake), true);
    assertIgnored(resolveStrict(fake, 3, t.root), "UNRECORDED");
  });
});

test("HYK-474 4R evidence [mutation M38 · defaultRefExists absolute-path shape]: a RELATIVE reason_ref is never an existing reference even when it resolves from the current directory (the answer must not depend on where the process runs)", () => {
  withEvidenceTree((t) => {
    const here = process.cwd();
    try {
      process.chdir(t.root);
      const rel = "보내는함/ruling.md";
      assert.equal(
        statSyncK(rel).isFile(),
        true,
        "precondition: the relative path really resolves from this directory",
      );
      assert.equal(defaultRefExists(rel), false);
      assert.equal(defaultRefExists(`./${rel}`), false);
      assertIgnored(resolveStrict(rel, 3, t.root), "UNRECORDED");
    } finally {
      process.chdir(here);
    }
    assert.equal(defaultRefExists(t.outFile), true);
  });
});

// ---------------------------------------------------------------------------
// 파일 신원을 못 쓰는 파일시스템(ino 0 -- FAT · exFAT · 일부 네트워크 공유)과 «볼륨이 다르고
// inode 번호만 겹치는» 두 볼륨은 이 기계 · CI 에서 만들 수 없다. `fs.statSync` 를 시험 동안만
// 바꿔(결과의 ino · dev 만 덮어쓴다 · syncBuiltinESMExports 로 어댑터와 공용 모듈의 ESM
// 바인딩에 반영 · finally 로 복원) 그 두 환경을 «합성»한다. 합성이라는 한계는 칸 이름에
// 적는다 -- 실제 FAT · 두 볼륨 실행이 아니다(〔못쟀다〕).
// 6R(판정 1820 §2 · 2020 §1): 어댑터는 신원 층을 따로 들고 있지 않다 -- 공용 모듈이 신원을
// 못 얻으면(ino 0) «거부» 다(옛 판 = 문자열 층만 남겨 받았다 · 그 칸의 기대가 거부로 바뀐다).
// ---------------------------------------------------------------------------
import fsNs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

function withStatFake(fake, fn) {
  const real = fsNs.statSync;
  fsNs.statSync = (...args) => {
    const st = real(...args);
    if (args[1] && args[1].bigint) fake(st, String(args[0]));
    return st;
  };
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fsNs.statSync = real;
    syncBuiltinESMExports();
  }
}

test("HYK-474 6R evidence [P1-A · layer L10 identity-unavailable refusal -- SYNTHESIZED identity-less filesystem (ino 0) via a stat fake; not a real FAT]: with no file identity NOTHING is accepted -- even the real 보내는함 / 받는함 files (raise and lowering) -> REF_OUTSIDE_ROOT with the identity detail; the old build accepted them on the string layers alone", () => {
  withEvidenceTree((t) => {
    const realIno = statSyncK(t.outFile, { bigint: true }).ino;
    assert.notEqual(
      realIno,
      0n,
      "precondition: this filesystem has real inode numbers",
    );
    // 가짜 하나: «모든» 경로의 ino 0 (뿌리와 근거 둘 다 신원을 못 얻는다).
    withStatFake(
      (st) => {
        st.ino = 0n;
      },
      () => {
        assert.equal(
          statSyncK(t.outFile, { bigint: true }).ino,
          0n,
          "the fake is active (ino 0 = identity unavailable)",
        );
        for (const [ref, value] of [
          [t.outFile, 3],
          [t.outFile, 1],
          [t.inFile, 1],
          [t.inFile, 2],
        ]) {
          const r = resolveStrict(ref, value, t.root);
          assertIgnored(r, "REF_OUTSIDE_ROOT");
          assert.equal(
            r.detail,
            "evidence root has no usable file identity (unresolvable: ino0)",
          );
        }
      },
    );
    // 가짜 둘째: «근거 파일만» ino 0(뿌리는 신원이 있다) -- 근거 쪽 사유 줄.
    withStatFake(
      (st, p) => {
        if (p.endsWith("ruling.md") || p.endsWith("note.md")) st.ino = 0n;
      },
      () => {
        const r = resolveStrict(t.outFile, 3, t.root);
        assertIgnored(r, "REF_OUTSIDE_ROOT");
        assert.equal(
          r.detail,
          "reason_ref has no usable file identity (unresolvable: ino0)",
        );
        assertIgnored(resolveStrict(t.inFile, 1, t.root), "REF_OUTSIDE_ROOT");
      },
    );
    assert.equal(
      statSyncK(t.outFile, { bigint: true }).ino,
      realIno,
      "the fake is gone",
    );
    // 가짜를 벗기면 같은 입력이 통한다(통제 -- 위 거부는 «신원 없음» 때문이다).
    assert.equal(resolveStrict(t.outFile, 3, t.root).status, "APPLIED");
    assert.equal(resolveStrict(t.inFile, 1, t.root).applied, 1);
  });
});

test("HYK-474 6R evidence [twin cell T3 · exact-prefix line L11 -- discriminates where the twin is a real second folder (Windows NTFS; Linux by inference); SYNTHESIZED 'two volumes with colliding inode numbers' via a stat fake]: a twin folder with the SAME inode number on ANOTHER volume is not the real folder -> REF_OUTSIDE_ROOT (the adapter has no dev / ino comparison of its own any more -- the exact-prefix line decides)", () => {
  withKelvinTwin("file", (x) => {
    const hash = (s) => {
      let h = 7n;
      for (const ch of s)
        h = (h * 131n + BigInt(ch.codePointAt(0))) % 0xffffffffn;
      return h + 1n;
    };
    withStatFake(
      (st, p) => {
        let real;
        try {
          real = realpathSyncK.native(p);
        } catch {
          return;
        }
        // inode 번호 = «대소문자를 접은» 실제 경로의 해시(쌍둥이와 진짜가 같은 번호) ·
        // 볼륨 번호 = 쌍둥이 쪽(K 가 U+212A)이면 2 아니면 1.
        st.ino = hash(foldWin(real));
        st.dev = real.includes("rootK") ? 2n : 1n;
      },
      () => {
        assertIgnored(resolveStrict(x.twinFile, 3, x.root), "REF_OUTSIDE_ROOT");
        assertIgnored(resolveStrict(x.twinFile, 1, x.root), "REF_OUTSIDE_ROOT");
        // 통제: 진짜 파일은 같은 가짜 아래에서도 통한다.
        assert.equal(resolveStrict(x.realFile, 3, x.root).status, "APPLIED");
      },
    );
  });
});

// ===========================================================================
// HYK-474 조각 B 6R (판정 1820 §2 · 2020 §1 = A) -- 공용 모듈 `resolveWriteTarget` 로 교체 +
// 「정확 접두 한 줄」 뒤에 더한 칸. 층 이름은 결과 파일 ⓗ 표와 같다:
//   L10 근거 · 뿌리가 «신원을 못 얻으면» 거부 (P1-A ino 0 · P1-B 조상 stat 오류 · 시간 초과)
//   L11 ★정확 접두 한 줄 (근거 canonical 이 뿌리 canonical + 구분자로 «대소문자 그대로» 시작)
//   L12 뿌리 바로 아래 첫 마디 = 허용 폴더 이름(글자 그대로) + 그 아래 파일 이름
// 아래 «합성 가상 파일시스템» 칸은 플랫폼 주입(`io.platform`)으로 posix / win32 규칙을 이 기계
// (Windows)에서도 CI(Linux)에서도 «같은 입력 · 같은 기대값» 으로 고정한다 -- 실제 디스크를
// 만들지 않는다. 실제 Linux 실행 값은 〔못쟀다〕(CI 가 첫 값).
// ⚠️ 정직 한계: 하드 링크는 못 가린다 · ORCH 는 보내는함에도 쓸 수 있다 · 공용 모듈의 두 번째
// 소비자라서 모듈 API 가 바뀌면 이 칸들도 움직인다.
// ===========================================================================
const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
const eacces = () => Object.assign(new Error("EACCES"), { code: "EACCES" });

// entries: {경로: "file" | "dir" | "file:ino0" | "dir:ino0"}. 키는 정확 일치(대소문자 구분 ·
// 끝 구분자는 stat 이 떼고 본다). hooks.onStat(path, nthCallOnThatPath) 가 던지면 그 오류가 난다.
function makeVirtualFs(entries, hooks = {}) {
  const key = (p) => {
    const s = p.replace(/[\\/]+$/, "");
    return s === "" ? p : s;
  };
  const map = new Map(Object.entries(entries).map(([k, v]) => [key(k), v]));
  const calls = new Map();
  const inos = new Map();
  let next = 100n;
  const statFn = (p) => {
    const k = key(p);
    calls.set(k, (calls.get(k) ?? 0) + 1);
    if (hooks.onStat) hooks.onStat(k, calls.get(k));
    const kind = map.get(k);
    if (kind === undefined) throw enoent();
    if (!inos.has(k)) inos.set(k, next++);
    return {
      isFile: () => kind.startsWith("file"),
      isDirectory: () => kind.startsWith("dir"),
      ino: kind.endsWith(":ino0") ? 0n : inos.get(k),
      dev: 1n,
    };
  };
  const realpathFn = (p) => {
    if (!map.has(key(p))) throw enoent();
    return key(p);
  };
  return { statFn, realpathFn };
}

const POSIX_TREE = {
  "/": "dir",
  "/data": "dir",
  "/data/통역": "dir",
  "/data/통역/보내는함": "dir",
  "/data/통역/보내는함/ruling.md": "file",
  "/data/통역/받는함": "dir",
  "/data/통역/받는함/note.md": "file",
  "/data/통역/보내는함X": "dir",
  "/data/통역/보내는함X/note.md": "file",
  "/data/통역/loose.md": "file",
  "/data/통역F": "dir",
  "/data/통역F/받는함": "file",
  "/data/통역2": "dir",
  "/data/통역2/보내는함": "dir",
  "/data/통역2/보내는함/ruling.md": "file",
  "/data/통역 사본": "dir",
  "/data/통역 사본/보내는함": "dir",
  "/data/통역 사본/보내는함/ruling.md": "file",
  "/data/root": "dir",
  "/data/root/보내는함": "dir",
  "/data/root/보내는함/ruling.md": "file",
  "/data/ROOT": "dir",
  "/data/ROOT/보내는함": "dir",
  "/data/ROOT/보내는함/ruling.md": "file",
  "/data/rootk": "dir",
  "/data/rootk/통역": "dir",
  "/data/rootk/통역/보내는함": "dir",
  "/data/rootk/통역/보내는함/ruling.md": "file",
  "/data/root\u212A": "dir",
  "/data/root\u212A/통역": "dir",
  "/data/root\u212A/통역/보내는함": "dir",
  "/data/root\u212A/통역/보내는함/ruling.md": "file",
  "/보내는함": "dir",
  "/보내는함/x.md": "file",
};

const OUT = ["보내는함"];
const BOTH = ["보내는함", "받는함"];
// 7R 좁히는 한 줄의 사유 줄(손으로 적은 값).
const NARROW_DETAIL =
  "reason_ref and evidence root must both be absolute paths (drive-letter form on Windows, '/' form elsewhere)";
const NON_CANONICAL_DETAIL =
  "reason_ref path has an empty, '.' or '..' segment (not normalised, rejected)";
// [이름, 뿌리, 근거, 폴더 집합, 기대 ok]
const POSIX_BOUNDARY_CELLS = [
  [
    "control: file under the root's 보내는함",
    "/data/통역",
    "/data/통역/보내는함/ruling.md",
    OUT,
    true,
  ],
  [
    "root given WITH a trailing separator",
    "/data/통역/",
    "/data/통역/보내는함/ruling.md",
    OUT,
    true,
  ],
  [
    "root given with TWO trailing separators",
    "/data/통역//",
    "/data/통역/보내는함/ruling.md",
    OUT,
    true,
  ],
  [
    "control: 받는함 file under BOTH folders",
    "/data/통역",
    "/data/통역/받는함/note.md",
    BOTH,
    true,
  ],
  [
    "받는함 file under the RAISE folder set (보내는함 only)",
    "/data/통역",
    "/data/통역/받는함/note.md",
    OUT,
    false,
  ],
  [
    "root name is the START of another folder name (통역 / 통역2)",
    "/data/통역",
    "/data/통역2/보내는함/ruling.md",
    OUT,
    false,
  ],
  [
    "root name is the start of 'name + space' folder (통역 / 통역 사본)",
    "/data/통역",
    "/data/통역 사본/보내는함/ruling.md",
    OUT,
    false,
  ],
  [
    "folder name is the START of another folder name (보내는함 / 보내는함X)",
    "/data/통역",
    "/data/통역/보내는함X/note.md",
    BOTH,
    false,
  ],
  [
    "a file directly under the root (no folder in between)",
    "/data/통역",
    "/data/통역/loose.md",
    BOTH,
    false,
  ],
  [
    "a regular FILE that is itself named 받는함, directly under the root (the folder name is the LAST cell)",
    "/data/통역F",
    "/data/통역F/받는함",
    BOTH,
    false,
  ],
  [
    "CASE: the twin 'ROOT' is another folder on a case-sensitive FS",
    "/data/root",
    "/data/ROOT/보내는함/ruling.md",
    OUT,
    false,
  ],
  [
    "control: 'root' itself",
    "/data/root",
    "/data/root/보내는함/ruling.md",
    OUT,
    true,
  ],
  [
    "KELVIN twin root on a case-sensitive FS",
    "/data/rootk/통역",
    "/data/root\u212A/통역/보내는함/ruling.md",
    OUT,
    false,
  ],
  [
    "control: the real root next to the Kelvin twin",
    "/data/rootk/통역",
    "/data/rootk/통역/보내는함/ruling.md",
    OUT,
    true,
  ],
  [
    "root is the file-system root '/' (prefix is just '/')",
    "/",
    "/보내는함/x.md",
    OUT,
    true,
  ],
  [
    "root is the file-system root '/' · folder missing at the top",
    "/",
    "/data/통역/보내는함/ruling.md",
    OUT,
    false,
  ],
];

test(`HYK-474 6R evidence [prefix boundary + separator + case, posix rules injected via platform:'linux' on a SYNTHESIZED virtual file system; denominator: ${POSIX_BOUNDARY_CELLS.length}] -- the posix separator is '/', the comparison is case-sensitive, and a root that is only the START of another name is not that root`, () => {
  const vfs = makeVirtualFs(POSIX_TREE);
  for (const [name, root, ref, folders, ok] of POSIX_BOUNDARY_CELLS) {
    const r = verifyRefUnderRoot(ref, root, folders, {
      ...vfs,
      platform: "linux",
    });
    assert.equal(r.ok, ok, `${name}: ${JSON.stringify(r)}`);
    if (!ok) {
      assert.equal(r.status, "REF_OUTSIDE_ROOT", name);
      assert.equal(
        r.detail,
        `reason_ref is not a real file under the evidence root's ${folders.join(" / ")} folder (links and case are resolved first)`,
        name,
      );
    }
  }
});

const WIN_TREE = {
  "C:\\": "dir",
  "C:\\data": "dir",
  "C:\\data\\통역": "dir",
  "C:\\data\\통역\\보내는함": "dir",
  "C:\\data\\통역\\보내는함\\ruling.md": "file",
  "C:\\data\\통역2": "dir",
  "C:\\data\\통역2\\보내는함": "dir",
  "C:\\data\\통역2\\보내는함\\ruling.md": "file",
  "C:\\data\\rootk": "dir",
  "C:\\data\\rootk\\통역": "dir",
  "C:\\data\\rootk\\통역\\보내는함": "dir",
  "C:\\data\\rootk\\통역\\보내는함\\ruling.md": "file",
  "C:\\data\\root\u212A": "dir",
  "C:\\data\\root\u212A\\통역": "dir",
  "C:\\data\\root\u212A\\통역\\보내는함": "dir",
  "C:\\data\\root\u212A\\통역\\보내는함\\ruling.md": "file",
  "C:\\보내는함": "dir",
  "C:\\보내는함\\x.md": "file",
};
const WIN_BOUNDARY_CELLS = [
  ["control", "C:\\data\\통역", "C:\\data\\통역\\보내는함\\ruling.md", true],
  [
    "root with a trailing backslash",
    "C:\\data\\통역\\",
    "C:\\data\\통역\\보내는함\\ruling.md",
    true,
  ],
  [
    "root name is the start of another folder name",
    "C:\\data\\통역",
    "C:\\data\\통역2\\보내는함\\ruling.md",
    false,
  ],
  [
    "KELVIN twin root",
    "C:\\data\\rootk\\통역",
    "C:\\data\\root\u212A\\통역\\보내는함\\ruling.md",
    false,
  ],
  [
    "control: the real root next to the twin",
    "C:\\data\\rootk\\통역",
    "C:\\data\\rootk\\통역\\보내는함\\ruling.md",
    true,
  ],
  ["root is the drive root 'C:\\'", "C:\\", "C:\\보내는함\\x.md", true],
];

test(`HYK-474 6R evidence [win32 rules injected via platform:'win32' on a SYNTHESIZED virtual file system -- the separator is a backslash; denominator: ${WIN_BOUNDARY_CELLS.length}]: boundary + twin cells give the same verdicts as the posix table`, () => {
  const vfs = makeVirtualFs(WIN_TREE);
  for (const [name, root, ref, ok] of WIN_BOUNDARY_CELLS) {
    const r = verifyRefUnderRoot(ref, root, OUT, { ...vfs, platform: "win32" });
    assert.equal(r.ok, ok, `${name}: ${JSON.stringify(r)}`);
  }
});

test("HYK-474 6R evidence [P1-B · layer L10 ancestor-stat refusal -- injected statFn, SYNTHESIZED virtual file system]: the file stats fine for the adapter, then the shared module's walk meets a stat error that is NOT ENOENT / ENOTDIR on the ancestor -> refused with that error code in the detail; without the error the same input is accepted (control)", () => {
  const ref = "/data/통역/보내는함/ruling.md";
  const clean = makeVirtualFs(POSIX_TREE);
  assert.deepEqual(
    verifyRefUnderRoot(ref, "/data/통역", OUT, { ...clean, platform: "linux" }),
    { ok: true },
  );
  const broken = makeVirtualFs(POSIX_TREE, {
    onStat(p) {
      // 7R: 모듈이 «첫째로» 푼다(그 뒤 어댑터는 모듈이 돌려준 실제 경로를 stat) -- 모듈의 조회에서
      // 잎이 «없다» 고 하고, 그러면 모듈이 한 칸 올라가 조상을 보는데 거기서 권한 오류가 난다.
      // (6R 은 어댑터의 «일반 파일인가» 검사가 먼저라 «1번째는 통과 · 2번째부터 없음» 이었다 --
      // 기대값(아래 detail)은 그대로다.)
      if (p === ref) throw enoent();
      if (p === "/data/통역/보내는함") throw eacces();
    },
  });
  const r = verifyRefUnderRoot(ref, "/data/통역", OUT, {
    ...broken,
    platform: "linux",
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, "REF_OUTSIDE_ROOT");
  assert.equal(
    r.detail,
    "reason_ref has no usable file identity (unresolvable: EACCES)",
  );
});

test("HYK-474 6R evidence [P1-B on the REAL tree · layer L10]: the same ancestor-stat error injected over the real file system -> refused (and the real outbox file is accepted without it)", () => {
  withEvidenceTree((t) => {
    const norm = (s) => s.replace(/\\/g, "/").toLowerCase();
    // 7R: 모듈이 첫째로 푼다 -- 근거의 잎은 «없다» · 조상(보내는함)은 «권한 오류».
    const statFn = (p, o) => {
      if (norm(p) === norm(t.outFile)) throw enoent();
      if (norm(p) === norm(t.outbox)) throw eacces();
      return statSyncK(p, o);
    };
    const r = verifyRefUnderRoot(t.outFile, t.root, OUT, { statFn });
    assert.equal(r.ok, false);
    assert.equal(
      r.detail,
      "reason_ref has no usable file identity (unresolvable: EACCES)",
    );
    assert.deepEqual(verifyRefUnderRoot(t.outFile, t.root, OUT), { ok: true });
  });
});

test("HYK-474 6R evidence [layer L10b · the shared module's time budget -- injected clock, SYNTHESIZED virtual file system]: the budget is 2000 ms; a judgement that took 1000 ms is accepted, one that took 2500 ms is refused with the time-budget detail, and a throwing clock is refused (never a throw out of the adapter)", () => {
  assert.equal(EVIDENCE_BUDGET_MS, 2000);
  const ref = "/data/통역/보내는함/ruling.md";
  const vfs = makeVirtualFs(POSIX_TREE);
  const stepClock = (elapsed) => {
    let first = true;
    return () => {
      if (first) {
        first = false;
        return 0;
      }
      return elapsed;
    };
  };
  const call = (clock) =>
    verifyRefUnderRoot(ref, "/data/통역", OUT, {
      ...vfs,
      platform: "linux",
      clock,
    });
  assert.deepEqual(call(stepClock(1000)), { ok: true });
  const slow = call(stepClock(2500));
  assert.equal(slow.ok, false);
  assert.equal(slow.status, "REF_OUTSIDE_ROOT");
  assert.equal(
    slow.detail,
    "path judgement ran over its time budget (2000 ms)",
  );
  const boom = call(() => {
    throw new Error("clock exploded");
  });
  assert.equal(boom.ok, false);
  assert.equal(boom.detail, "path judgement failed");
});

test("HYK-474 6R evidence [layer L10c · the EVIDENCE ROOT's own identity -- SYNTHESIZED virtual file system]: a root the shared module cannot give an identity (ino 0) refuses even when the file is fine; the detail names the root", () => {
  const ref = "/data/통역/보내는함/ruling.md";
  const vfs = makeVirtualFs({ ...POSIX_TREE, "/data/통역": "dir:ino0" });
  const r = verifyRefUnderRoot(ref, "/data/통역", OUT, {
    ...vfs,
    platform: "linux",
  });
  assert.equal(r.ok, false);
  assert.equal(
    r.detail,
    "evidence root has no usable file identity (unresolvable: ino0)",
  );
  // 같은 입력에서 근거만 신원이 없으면 근거 쪽 사유가 난다(뿌리가 먼저 보이는 순서의 반대면).
  const vfs2 = makeVirtualFs({ ...POSIX_TREE, [ref]: "file:ino0" });
  assert.equal(
    verifyRefUnderRoot(ref, "/data/통역", OUT, { ...vfs2, platform: "linux" })
      .detail,
    "reason_ref has no usable file identity (unresolvable: ino0)",
  );
});

test("HYK-474 6R evidence [layers L10d + L10e · degenerate answers of the shared module -- SYNTHESIZED virtual file system]: an empty candidate list (an empty-string path the injected stat accepts) is refused for the root and for the evidence, and a root the module cannot resolve back to ITSELF (a '..' form whose realpath is not normalised) is refused", () => {
  const ref = "/data/통역/보내는함/ruling.md";
  const opts = (vfs) => ({ ...vfs, platform: "linux" });
  // 7R: 빈 글자열은 «절대 경로 꼴이 아님» 으로 좁히는 한 줄이 먼저 거부한다(6R 은 모듈의 빈 후보
  // 목록 줄이 거부했다 -- 7R 이 그 줄을 뺐고 8R 이 되살렸다 · 되살린 줄은 아래 8R 칸(L10f~h)이 주입으로
  // 가른다 · 이 칸의 실제 입력은 여전히 좁히는 줄이 먼저 거부해 사유 줄이 NARROW_DETAIL 이다).
  const emptyRef = makeVirtualFs({ ...POSIX_TREE, "": "file" });
  const a = verifyRefUnderRoot("", "/data/통역", OUT, opts(emptyRef));
  assert.equal(a.ok, false);
  assert.equal(a.detail, NARROW_DETAIL);
  const emptyRoot = makeVirtualFs({ ...POSIX_TREE, "": "dir" });
  const b = verifyRefUnderRoot(ref, "", OUT, opts(emptyRoot));
  assert.equal(b.ok, false);
  assert.equal(b.detail, NARROW_DETAIL);
  // 뿌리 글자 `/data/통역/../통역` 는 어휘적으로 `/data/통역` 이지만 이 가상 realpath 는 `..` 를
  // 풀지 않아 «뿌리의 realpath» 가 글자 그대로 남는다 -> 모듈이 뿌리를 뿌리 «안» 으로 못 본다.
  const vfs = makeVirtualFs(POSIX_TREE);
  const dotted = "/data/통역/../통역";
  assert.deepEqual(verifyRefUnderRoot(ref, "/data/통역", OUT, opts(vfs)), {
    ok: true,
  });
  const staticStat = (p, o) => vfs.statFn(p.replace("/../통역", ""), o);
  const c = verifyRefUnderRoot(ref, dotted, OUT, {
    statFn: staticStat,
    realpathFn: vfs.realpathFn,
    platform: "linux",
  });
  assert.equal(c.ok, false);
  assert.equal(
    c.detail,
    "reason_ref is not a real file under the evidence root's 보내는함 folder (links and case are resolved first)",
  );
  // 같은 뿌리를 «두 번째 realpath 부터는 한 칸 위» 로 푸는 가상 realpath -> 모듈이 뿌리를 뿌리
  // 자신(relative 빈 문자열)이 아니라 «그 아래» 로 본다 -> 거부.
  let rootRealCalls = 0;
  const flipping = {
    statFn: vfs.statFn,
    realpathFn: (p) => {
      if (p === "/data/통역") {
        rootRealCalls += 1;
        if (rootRealCalls >= 2) return "/data";
      }
      return vfs.realpathFn(p);
    },
    platform: "linux",
  };
  const d = verifyRefUnderRoot(ref, "/data/통역", OUT, flipping);
  assert.equal(d.ok, false);
  assert.equal(
    d.detail,
    "reason_ref is not a real file under the evidence root's 보내는함 folder (links and case are resolved first)",
  );
  assert.ok(rootRealCalls >= 2, "the flipping realpath really was asked twice");
});

test("HYK-474 6R evidence [prefix boundary on the REAL tree · layers L11 + L12 + stat checks]: a sibling folder whose name STARTS with the root's name is outside (통역2 · '통역 사본' · '통역.bak'), the root works with and without a trailing separator, a loose file directly under the root and a folder named like a prefix of 보내는함 are refused, and the root / the folder themselves are not regular files", () => {
  withEvidenceTree((t) => {
    for (const name of ["통역2", "통역 사본", "통역.bak"]) {
      const dir = join(t.base, name, "보내는함");
      mkdirSyncB(dir, { recursive: true });
      const file = join(dir, "ruling.md");
      writeFileSyncB(file, "접두만 같은 형제\n");
      assertIgnored(resolveStrict(file, 3, t.root), "REF_OUTSIDE_ROOT");
      assertIgnored(resolveStrict(file, 1, t.root), "REF_OUTSIDE_ROOT");
    }
    const sep = process.platform === "win32" ? "\\" : "/";
    assert.equal(
      resolveStrict(t.outFile, 3, `${t.root}${sep}`).status,
      "APPLIED",
    );
    assert.equal(
      resolveStrict(t.outFile, 3, `${t.root}${sep}${sep}`).status,
      "APPLIED",
    );
    const loose = join(t.root, "loose.md");
    writeFileSyncB(loose, "뿌리 바로 아래 파일\n");
    assertIgnored(resolveStrict(loose, 1, t.root), "REF_OUTSIDE_ROOT");
    const prefixFolder = join(t.root, "보내는함X");
    mkdirSyncB(prefixFolder);
    const inPrefixFolder = join(prefixFolder, "note.md");
    writeFileSyncB(inPrefixFolder, "폴더 이름이 앞부분만 같다\n");
    assertIgnored(resolveStrict(inPrefixFolder, 1, t.root), "REF_OUTSIDE_ROOT");
    assert.equal(
      verifyRefUnderRoot(t.outbox, t.root, OUT).detail,
      "reason_ref is not a regular file",
    );
    assert.equal(
      verifyRefUnderRoot(t.root, t.root, OUT).detail,
      "reason_ref is not a regular file",
    );
  });
});

// 접으면 같아지는 글자 표(판정 2020 §1-1 ②). [이름, 접은 짝(뿌리 이름에 쓰는 보통 글자),
// 쌍둥이 글자, 이 기계 NTFS 에서 두 폴더가 되는가(손으로 적은 값 · 〔직접〕 2026-12-13 프로브)].
// 〔직접〕 NTFS 프로브: 켈빈 · 옹스트롬 · 옴 · 점 있는 İ · 긴 s = 두 폴더 / 전각 K · 전각 A = 한 폴더
// (NTFS 가 전각 대소문자를 같은 이름으로 본다 -> «안 됨» · 같은 폴더라 쌍둥이 근거는 정당하게 통한다).
// 리눅스 = 대소문자 구분 파일시스템이라 일곱 줄 전부 두 폴더다(〔추론〕 · CI 가 첫 값).
const FOLD_GLYPHS = [
  ["KELVIN SIGN U+212A", "k", "\u212A", true],
  ["ANGSTROM SIGN U+212B", "\u00E5", "\u212B", true],
  ["OHM SIGN U+2126", "\u03C9", "\u2126", true],
  ["LATIN CAPITAL I WITH DOT ABOVE U+0130", "i\u0307", "\u0130", true],
  ["LATIN SMALL LONG S U+017F", "s", "\u017F", true],
  ["FULLWIDTH LATIN CAPITAL K U+FF2B", "\uFF4B", "\uFF2B", false],
  ["FULLWIDTH LATIN CAPITAL A U+FF21", "\uFF41", "\uFF21", false],
];

test(`HYK-474 6R evidence [fold-equal glyph table · layer L11; denominator: ${FOLD_GLYPHS.length}]: for every glyph, a REAL twin folder is refused wherever this file system really makes two folders; where it makes ONE folder (NTFS fullwidth) the 'twin' path is the very same folder and is accepted`, () => {
  for (const [name, partner, glyph, twoOnNtfs] of FOLD_GLYPHS) {
    const base = mkdtempSyncB(join(tmpdir(), "cap-ev-"));
    try {
      const root = join(base, `r${partner}`, "통역");
      const twinTop = join(base, `r${glyph}`);
      mkdirSyncB(join(root, "보내는함"), { recursive: true });
      const realFile = join(root, "보내는함", "ruling.md");
      writeFileSyncB(realFile, "진짜\n");
      mkdirSyncB(join(twinTop, "통역", "보내는함"), { recursive: true });
      const twinFile = join(twinTop, "통역", "보내는함", "ruling.md");
      writeFileSyncB(twinFile, "쌍둥이\n");
      const names = readdirSyncB(base).filter((n) => n.startsWith("r"));
      const a = statSyncK(join(base, `r${partner}`), { bigint: true });
      const b = statSyncK(twinTop, { bigint: true });
      const two = names.length === 2 && (a.dev !== b.dev || a.ino !== b.ino);
      if (process.platform === "win32") {
        assert.equal(two, twoOnNtfs, `${name}: NTFS twin-folder fact changed`);
      } else if (process.platform === "linux") {
        assert.equal(two, true, `${name}: a case-sensitive FS keeps both`);
      }
      // 통제: 진짜 파일은 늘 통한다.
      assert.equal(resolveStrict(realFile, 3, root).status, "APPLIED", name);
      if (two) {
        assertIgnored(resolveStrict(twinFile, 3, root), "REF_OUTSIDE_ROOT");
        assertIgnored(resolveStrict(twinFile, 1, root), "REF_OUTSIDE_ROOT");
      } else {
        // 한 폴더다 -- 쌍둥이 경로가 가리키는 파일은 뿌리 «안» 의 진짜 파일이다.
        assert.equal(resolveStrict(twinFile, 3, root).status, "APPLIED", name);
      }
    } finally {
      rmSyncB(base, { recursive: true, force: true });
    }
  }
});

// ===========================================================================
// HYK-474 조각 B 7R (판정 2026-12-14 0020 = A) -- «같은 근거를 두 번, 서로 다른 기준으로 본다»
// 를 닫는다. 6R 검토 1R P1-1: 상대 경로 reason_ref 의 «일반 파일인가» 를 작업 폴더 기준으로,
// «뿌리 아래인가» 를 뿌리 기준(공용 모듈의 base 기본값)으로 따로 풀어 옛 판이 거부한 입력을
// 받았다. 7R 은 두 가지를 한다:
//   ⑴ 좁히는 한 줄(판정 0020 §2-1): 근거와 뿌리가 «이 플랫폼의 절대 경로 꼴» 이 아니면 거부
//      -- Windows = 드라이브 문자 꼴(`C:\` · `C:/`) · 그 밖 = `/` 꼴. 같은 파일의
//      ABSOLUTE_PATH_SHAPE 를 쓰되, 그것이 받는 `\\`(UNC · 장치) · 한 칸 `/` 는 Windows 에서
//      드라이브 문자가 없는 꼴이라 공용 모듈이 «다른 곳»으로 풀 수 있어(UNC 관리 공유 · /c/… ·
//      /mnt/c/…) 옛 판이 거부한 것을 새 판이 받는 길이었다(입력 꼴 표 〔직접〕).
//   ⑵ 한 번 푼 경로 공유(판정 0020 §2-2): «근거가 일반 파일인가 · 뿌리가 폴더인가» 를 원 문자열이
//      아니라 공용 모듈이 돌려준 «실제 경로(canonical)» 에 대해 한다 -- 한 번 푼 것을 두 판정이
//      같이 쓴다. 원 문자열을 따로 stat 하는 길 0.
// 두 변이(판정 0020 §2-4): ⑴ 한 줄만 지움 → 아래 «좁힘» 칸 빨강 · ⑵ 원 문자열 stat 으로 되돌림
// → 아래 «한 번 푼 경로» 칸 빨강. 둘은 서로를 가리지 않는다(좁힘 칸은 canonical 이 멀쩡해도
// 거부 · 한 번 푼 경로 칸은 좁힘을 통과하는 절대 경로 입력으로 가른다).
// ⚠️ 정직 한계: 리눅스 실행은 이 기계에서 못 쟀다(CI 가 첫 값) -- 리눅스 규칙은 platform 주입 ·
// 가상 파일시스템으로만 본다. 하드 링크는 못 가린다 · ORCH 도 보내는함에 쓸 수 있다.
// ===========================================================================
import { relative as relativeN } from "node:path";

const sepN = process.platform === "win32" ? "\\" : "/";

// 작업 폴더를 «뿌리 밖 가짜 폴더» 로 두는 칸. 가짜 폴더 안에 뿌리와 같은 모양의 폴더 · 파일이
// 있다(cwd 에만 있는 파일 · 양쪽에 있는 파일 · 받는함 파일 · 물결 이름 폴더). 칸이 끝나면 cwd 를
// 되돌린다(다른 칸에 새지 않게).
function withFakeCwd(t, fn) {
  const fake = join(t.base, "가짜작업");
  mkdirSyncB(join(fake, "보내는함"), { recursive: true });
  mkdirSyncB(join(fake, "받는함"), { recursive: true });
  mkdirSyncB(join(fake, "~", "보내는함"), { recursive: true });
  writeFileSyncB(join(fake, "보내는함", "only-cwd.md"), "작업 폴더에만\n");
  writeFileSyncB(join(fake, "보내는함", "ruling.md"), "양쪽에\n");
  writeFileSyncB(join(fake, "받는함", "note.md"), "양쪽에\n");
  writeFileSyncB(join(fake, "~", "보내는함", "only-tilde.md"), "물결\n");
  const prev = process.cwd();
  process.chdir(fake);
  try {
    return fn(fake);
  } finally {
    process.chdir(prev);
  }
}

const isFileHere = (p) => {
  try {
    return statSyncK(p).isFile();
  } catch {
    return false;
  }
};

test("HYK-474 7R evidence [narrowing line · P1-1 relative reason_ref -- REAL tree, cwd = a fake folder OUTSIDE the root]: a relative reason_ref (cwd-only file · file present in BOTH the cwd and the root · a 받는함 file · dot prefix · forward slashes · drive-relative · tilde · up-dir) is refused with the absolute-path detail, whichever folder it would resolve under; the same file by its absolute path is accepted (control)", () => {
  withEvidenceTree((t) => {
    withFakeCwd(t, (fake) => {
      const cells = [
        ["cwd-only file", `보내는함${sepN}only-cwd.md`, OUT],
        ["file in BOTH the cwd and the root", `보내는함${sepN}ruling.md`, OUT],
        [
          "받는함 file in both (lowering folder set)",
          `받는함${sepN}note.md`,
          BOTH,
        ],
        ["dot prefix", `.${sepN}보내는함${sepN}ruling.md`, OUT],
        ["forward slashes", "보내는함/ruling.md", OUT],
        [
          "drive-relative (letter + colon, no separator)",
          `C:보내는함${sepN}only-cwd.md`,
          OUT,
        ],
        [
          "tilde folder in the cwd",
          `~${sepN}보내는함${sepN}only-tilde.md`,
          OUT,
        ],
        ["tilde-user", "~nobody/보내는함/ruling.md", OUT],
        ["up-dir to the REAL root", relativeN(fake, t.outFile), OUT],
      ];
      for (const [name, ref, folders] of cells) {
        const r = verifyRefUnderRoot(ref, t.root, folders);
        assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
        assert.equal(r.status, "REF_OUTSIDE_ROOT", name);
        assert.equal(r.detail, NARROW_DETAIL, name);
      }
      assert.deepEqual(verifyRefUnderRoot(t.outFile, t.root, OUT), {
        ok: true,
      });
      assert.deepEqual(verifyRefUnderRoot(t.inFile, t.root, BOTH), {
        ok: true,
      });
    });
  });
});

test("HYK-474 7R evidence [narrowing line · relative EVIDENCE ROOT -- REAL tree, cwd = a fake folder OUTSIDE the root and cwd = the root's parent]: a relative root (bare name · dot · up-dir · drive-relative · tilde) is refused with the absolute-path detail even when the absolute reason_ref is a genuine outbox file; the same root by its absolute path is accepted (control)", () => {
  withEvidenceTree((t) => {
    withFakeCwd(t, (fake) => {
      const rels = [
        ["bare name that does NOT exist in the cwd", "통역"],
        ["dot", "."],
        ["up-dir to the real root", relativeN(fake, t.root)],
        ["drive-relative", `C:${relativeN(fake, t.root)}`],
        ["tilde", `~${sepN}통역`],
      ];
      for (const [name, root] of rels) {
        const r = verifyRefUnderRoot(t.outFile, root, OUT);
        assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
        assert.equal(r.detail, NARROW_DETAIL, name);
      }
      assert.deepEqual(verifyRefUnderRoot(t.outFile, t.root, OUT), {
        ok: true,
      });
    });
    // cwd = the root's PARENT: the bare root name `통역` is a real folder from here.
    const prev = process.cwd();
    process.chdir(t.base);
    try {
      const r = verifyRefUnderRoot(t.outFile, "통역", OUT);
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.equal(r.detail, NARROW_DETAIL);
      const both = verifyRefUnderRoot(
        `통역${sepN}보내는함${sepN}ruling.md`,
        "통역",
        OUT,
      );
      assert.equal(both.ok, false, JSON.stringify(both));
      assert.equal(both.detail, NARROW_DETAIL);
    } finally {
      process.chdir(prev);
    }
  });
});

test("HYK-474 7R evidence [P1-1 end to end · resolveEffectiveCap with an injected refExists that resolves against the cwd]: the three relative inputs 6R accepted (cwd-only file raise · file in both raise · 받는함 file lowering) are IGNORED -- REF_OUTSIDE_ROOT, repo value 2, source repo", () => {
  withEvidenceTree((t) => {
    withFakeCwd(t, () => {
      const cases = [
        [`보내는함${sepN}only-cwd.md`, 3],
        [`보내는함${sepN}ruling.md`, 3],
        [`받는함${sepN}note.md`, 1],
      ];
      for (const [ref, value] of cases) {
        const r = resolveWith(
          overrideText({ reason_ref: ref, global_hard_cap: value }),
          { refExists: isFileHere, evidenceRoot: t.root },
        );
        assertIgnored(r, "REF_OUTSIDE_ROOT");
        assert.equal(r.detail, NARROW_DETAIL, ref);
      }
    });
  });
});

// 가상 파일시스템 · Windows 규칙(platform:'win32'). 키 = 모듈이 돌려주는 canonical(백슬래시).
// «별칭» 칸은 원 문자열 자체도 실존 파일로 보이게 한다(진짜 `\\localhost\C$\…` 는 SMB 루프백으로
// 열리는 파일이다) -- 그래도 모듈이 드라이브 경로로 풀어 줘서 «받는» 입력이다.
const WIN_ALIAS_TREE = {
  ...WIN_TREE,
  "\\\\localhost\\C$\\data\\통역\\보내는함\\ruling.md": "file",
  "\\\\localhost\\C$\\data\\통역": "dir",
  "//localhost/C$/data/통역/보내는함/ruling.md": "file",
  "\\\\?\\C:\\data\\통역\\보내는함\\ruling.md": "file",
  "\\\\.\\C:\\data\\통역\\보내는함\\ruling.md": "file",
};
const WIN_REF = "C:\\data\\통역\\보내는함\\ruling.md";
const WIN_ROOT = "C:\\data\\통역";
// [이름, 근거, 뿌리] -- 전부 거부 + 절대 경로 사유. (Windows 표기 칸은 platform:'win32' 주입으로만 돈다.)
const WIN_NARROW_CELLS = [
  [
    "UNC loopback admin share (raw string also resolves as a file)",
    "\\\\localhost\\C$\\data\\통역\\보내는함\\ruling.md",
    WIN_ROOT,
  ],
  [
    "UNC forward slashes",
    "//localhost/C$/data/통역/보내는함/ruling.md",
    WIN_ROOT,
  ],
  [
    "literal prefix \\\\?\\ drive form",
    "\\\\?\\C:\\data\\통역\\보내는함\\ruling.md",
    WIN_ROOT,
  ],
  [
    "device prefix \\\\.\\ drive form",
    "\\\\.\\C:\\data\\통역\\보내는함\\ruling.md",
    WIN_ROOT,
  ],
  [
    "git-bash style /c/ (the shared module maps it to C:)",
    "/c/data/통역/보내는함/ruling.md",
    WIN_ROOT,
  ],
  [
    "WSL style /mnt/c/ (the shared module maps it to C:)",
    "/mnt/c/data/통역/보내는함/ruling.md",
    WIN_ROOT,
  ],
  [
    "rooted without a drive (backslash)",
    "\\data\\통역\\보내는함\\ruling.md",
    WIN_ROOT,
  ],
  ["rooted without a drive (slash)", "/data/통역/보내는함/ruling.md", WIN_ROOT],
  [
    "ROOT as UNC loopback admin share",
    WIN_REF,
    "\\\\localhost\\C$\\data\\통역",
  ],
  ["ROOT as git-bash style /c/", WIN_REF, "/c/data/통역"],
  ["ROOT as WSL style /mnt/c/", WIN_REF, "/mnt/c/data/통역"],
  ["ROOT drive-relative", WIN_REF, "C:data\\통역"],
  [
    "BOTH as git-bash style /c/",
    "/c/data/통역/보내는함/ruling.md",
    "/c/data/통역",
  ],
];

test(`HYK-474 7R evidence [narrowing line · win32 rules injected via platform:'win32' on a SYNTHESIZED virtual file system; denominator: ${WIN_NARROW_CELLS.length}]: only a drive-letter absolute path is an absolute path on Windows -- UNC (the shared module maps a LOCAL admin share to its drive by name) · \\\\?\\ \\\\.\\ prefixes · /c/ and /mnt/c/ spellings (the module maps them to C:) · drive-less rooted forms are refused as «not absolute» BEFORE anything is resolved; the drive-letter control is accepted`, () => {
  const vfs = makeVirtualFs(WIN_ALIAS_TREE);
  const io = { ...vfs, platform: "win32" };
  assert.deepEqual(verifyRefUnderRoot(WIN_REF, WIN_ROOT, OUT, io), {
    ok: true,
  });
  assert.deepEqual(
    verifyRefUnderRoot(
      "C:/data/통역/보내는함/ruling.md",
      "C:/data/통역",
      OUT,
      io,
    ),
    { ok: true },
    "forward-slash drive form is still an absolute path",
  );
  for (const [name, ref, root] of WIN_NARROW_CELLS) {
    const r = verifyRefUnderRoot(ref, root, OUT, io);
    assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
    assert.equal(r.status, "REF_OUTSIDE_ROOT", name);
    assert.equal(r.detail, NARROW_DETAIL, name);
  }
});

// 가상 파일시스템 · POSIX 규칙(platform:'linux'). 드라이브 문자 꼴은 리눅스에서 «상대 이름» 이다.
const POSIX_NARROW_CELLS = [
  [
    "relative name that exists under the root (module base = root)",
    "보내는함/ruling.md",
    "/data/통역",
  ],
  [
    "drive-letter form whose `..` walks back into the root (module folds `..` lexically, the kernel would not)",
    "C:/../보내는함/ruling.md",
    "/data/통역",
  ],
  [
    "drive-letter form with backslashes",
    "C:\\data\\통역\\보내는함\\ruling.md",
    "/data/통역",
  ],
  ["relative ROOT", "/data/통역/보내는함/ruling.md", "data/통역"],
  ["drive-letter ROOT", "/data/통역/보내는함/ruling.md", "C:/data/통역"],
  [
    "UNC-looking name",
    "\\\\localhost\\C$\\data\\통역\\보내는함\\ruling.md",
    "/data/통역",
  ],
];

test(`HYK-474 7R evidence [narrowing line · posix rules injected via platform:'linux' on a SYNTHESIZED virtual file system; denominator: ${POSIX_NARROW_CELLS.length}]: only a '/' path is absolute -- a relative name the shared module would put under the root (its base is the root), a drive-letter spelling and a UNC-looking name are refused as «not absolute»; the '/' control is accepted`, () => {
  const vfs = makeVirtualFs(POSIX_TREE);
  const io = { ...vfs, platform: "linux" };
  assert.deepEqual(
    verifyRefUnderRoot("/data/통역/보내는함/ruling.md", "/data/통역", OUT, io),
    { ok: true },
  );
  for (const [name, ref, root] of POSIX_NARROW_CELLS) {
    const r = verifyRefUnderRoot(ref, root, OUT, io);
    assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
    assert.equal(r.status, "REF_OUTSIDE_ROOT", name);
    assert.equal(r.detail, NARROW_DETAIL, name);
  }
});

test("HYK-474 7R evidence [narrowing line · REAL machine, UNC loopback admin share of the temp tree's own drive (Windows) / a UNC-looking string (elsewhere)]: the same real outbox file spelled through the local admin share is refused as «not absolute» -- 6R accepted it (the shared module maps the share to its drive by name) while the pre-6R adapter refused it", () => {
  withEvidenceTree((t) => {
    const unc =
      process.platform === "win32"
        ? `\\\\localhost\\${t.outFile[0].toUpperCase()}$${t.outFile.slice(2)}`
        : "\\\\localhost\\C$\\tmp\\ruling.md";
    const r = verifyRefUnderRoot(unc, t.root, OUT);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.detail, NARROW_DETAIL);
    const rootUnc =
      process.platform === "win32"
        ? `\\\\localhost\\${t.root[0].toUpperCase()}$${t.root.slice(2)}`
        : "\\\\localhost\\C$\\tmp";
    const r2 = verifyRefUnderRoot(t.outFile, rootUnc, OUT);
    assert.equal(r2.ok, false, JSON.stringify(r2));
    assert.equal(r2.detail, NARROW_DETAIL);
  });
});

// 한 번 푼 경로 공유 칸(판정 0020 §2-2): 절대 경로 꼴이라 좁힘을 통과하는 입력으로, «원 문자열은
// 일반 파일 · 모듈이 돌려준 실제 경로는 폴더(또는 없음)» 인 상황을 realpath 주입으로 만든다.
// 원 문자열을 stat 하는 판은 이 칸들을 받아 버린다.
function withRealpathAlias(entries, aliasMap) {
  const vfs = makeVirtualFs(entries);
  return {
    statFn: vfs.statFn,
    realpathFn: (p) => {
      for (const [from, to] of Object.entries(aliasMap)) {
        if (p.replace(/[\\/]+$/, "") === from) return to;
      }
      return vfs.realpathFn(p);
    },
    platform: "win32",
  };
}

test("HYK-474 7R evidence [one resolution shared by both checks · layer «candidate real path is a regular file»; win32 rules, SYNTHESIZED virtual file system]: the spelling stats as a FILE but the shared module's real path is a FOLDER (or does not exist) -> «not a regular file» / «could not be resolved»; a real path that really is a file is accepted (control) -- the check never stats the raw string", () => {
  const base = {
    ...WIN_TREE,
    "C:\\data\\통역\\보내는함\\alias.md": "file",
    "C:\\data\\통역\\보내는함\\real.md": "file",
    "C:\\data\\통역\\보내는함\\folder-like": "dir",
  };
  const ref = "C:\\data\\통역\\보내는함\\alias.md";
  const control = withRealpathAlias(base, {
    [ref]: "C:\\data\\통역\\보내는함\\real.md",
  });
  assert.deepEqual(verifyRefUnderRoot(ref, WIN_ROOT, OUT, control), {
    ok: true,
  });
  const toFolder = withRealpathAlias(base, {
    [ref]: "C:\\data\\통역\\보내는함\\folder-like",
  });
  const a = verifyRefUnderRoot(ref, WIN_ROOT, OUT, toFolder);
  assert.equal(a.ok, false, JSON.stringify(a));
  assert.equal(a.status, "REF_OUTSIDE_ROOT");
  assert.equal(a.detail, "reason_ref is not a regular file");
  const toMissing = withRealpathAlias(base, {
    [ref]: "C:\\data\\통역\\보내는함\\ghost.md",
  });
  const b = verifyRefUnderRoot(ref, WIN_ROOT, OUT, toMissing);
  assert.equal(b.ok, false, JSON.stringify(b));
  assert.equal(
    b.detail,
    "reason_ref / evidence root could not be resolved (ENOENT)",
  );
});

test("HYK-474 7R evidence [one resolution shared by both checks · layer «root real path is a folder»; win32 rules, SYNTHESIZED virtual file system]: the root spelling stats as a FOLDER but the shared module's real path is a FILE -> «evidence root is not a folder»; a real path that really is a folder is accepted (control)", () => {
  const withAlias = { ...WIN_TREE, "C:\\data\\alias-root": "dir" };
  const base = { ...withAlias, "C:\\data\\통역": "file" };
  const control = withRealpathAlias(withAlias, {
    "C:\\data\\alias-root": "C:\\data\\통역",
  });
  assert.deepEqual(
    verifyRefUnderRoot(WIN_REF, "C:\\data\\alias-root", OUT, control),
    { ok: true },
  );
  const toFile = withRealpathAlias(base, {
    "C:\\data\\alias-root": "C:\\data\\통역",
  });
  const r = verifyRefUnderRoot(WIN_REF, "C:\\data\\alias-root", OUT, toFile);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.status, "REF_OUTSIDE_ROOT");
  assert.equal(r.detail, "evidence root is not a folder");
});

// 좁히는 한 줄의 짝(근거의 빈 칸 · `.` · `..` 마디): 공용 모듈은 이 마디를 «글자로» 접어 풀지만
// 리눅스 커널은 «실제로» 푼다(`file/` = ENOTDIR · `ghost/..` = ENOENT). Windows 는 두 판 모두 글자로
// 접어 같다(입력 꼴 표). 가상 파일시스템 · 실제 트리 두 쪽으로 같은 거부를 본다.
const NONCANON_POSIX_REFS = [
  [
    "trailing separator after a FILE (kernel: ENOTDIR)",
    "/data/통역/보내는함/ruling.md/",
  ],
  [
    "`..` through a folder that does not exist (kernel: ENOENT)",
    "/data/통역/보내는함/ghost/../ruling.md",
  ],
  [
    "`.` segment after the file (kernel: ENOTDIR)",
    "/data/통역/보내는함/ruling.md/.",
  ],
  ["doubled separator", "/data/통역//보내는함/ruling.md"],
];

test(`HYK-474 7R evidence [narrowing line's partner · empty / '.' / '..' segment in the reason_ref; posix rules injected via platform:'linux' on a SYNTHESIZED virtual file system; denominator: ${NONCANON_POSIX_REFS.length}]: the shared module folds these segments by TEXT while a Linux kernel resolves them for real -- the pure function refuses them itself (the operating path already does in checkReason); the clean spelling is accepted (control)`, () => {
  const io = { ...makeVirtualFs(POSIX_TREE), platform: "linux" };
  assert.deepEqual(
    verifyRefUnderRoot("/data/통역/보내는함/ruling.md", "/data/통역", OUT, io),
    { ok: true },
  );
  for (const [name, ref] of NONCANON_POSIX_REFS) {
    const r = verifyRefUnderRoot(ref, "/data/통역", OUT, io);
    assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
    assert.equal(r.status, "REF_OUTSIDE_ROOT", name);
    assert.equal(r.detail, NON_CANONICAL_DETAIL, name);
  }
});

test("HYK-474 7R evidence [narrowing line's partner · REAL tree]: a real outbox file spelled with a trailing separator · a `.` segment · a `..` segment through an existing folder · a doubled separator is refused as not normalised (Windows folds all of them to the real file, so the pre-6R adapter accepted them); the clean absolute path is accepted (control)", () => {
  withEvidenceTree((t) => {
    const f = t.outFile;
    const spellings = [
      `${f}${sepN}`,
      `${t.outbox}${sepN}.${sepN}ruling.md`,
      `${t.outbox}${sepN}..${sepN}보내는함${sepN}ruling.md`,
      `${t.outbox}${sepN}${sepN}ruling.md`,
    ];
    for (const ref of spellings) {
      const r = verifyRefUnderRoot(ref, t.root, OUT);
      assert.equal(r.ok, false, `${ref}: ${JSON.stringify(r)}`);
      assert.equal(r.detail, NON_CANONICAL_DETAIL, ref);
    }
    assert.deepEqual(verifyRefUnderRoot(f, t.root, OUT), { ok: true });
  });
});

// ===========================================================================
// HYK-474 조각 B 8R (책임자 판정 2026-12-14 0520 §8-6 · 7R 검토 P2-1) -- «빈 후보 목록이면 공허하게 참».
// 공용 모듈이 후보를 «하나도» 돌려주지 않으면(뿌리 쪽이든 근거 쪽이든) 후보 «전부 local» 도 «전부 stat 통과»
// 도 «전부 뿌리 안» 도 공허하게 참이 되어 근거가 받아졌다(7R 이 빈 후보 거부 줄을 «죽은 층» 이라 뺀 자리).
// 오늘의 공용 모듈은 비어 있지 않은 입력이면 원 글자를 늘 후보로 넣어 실제 입력으로는 닿지 않는다 -- 그래서
// 이 칸들은 `io.resolveFn`(시험 주입 통로 1개)으로만 빈 후보를 만든다. 줄을 되살리는 까닭은 공용 모듈 API 가
// 바뀔 때(HYK-512 강제 조각)의 fail-open 방지다. 기대값은 전부 손으로 적은 글자다(프로덕션 함수로 만들지 않는다).
// ⚠️ 정직 한계: 실제 입력으로는 닿지 않는 줄이라 이 칸들은 «공용 모듈 API 가 바뀔 때만» 의미가 있다.
// ===========================================================================
import { resolveWriteTarget as sharedResolve } from "../check/path-identity.mjs";

// 손으로 적은 거부 결과(status 는 기존 REF_OUTSIDE_ROOT · 새 이름 0).
const noCandidateOnRoot = {
  ok: false,
  status: "REF_OUTSIDE_ROOT",
  detail: "evidence root has no usable file identity (no candidate)",
};
const noCandidateOnRef = {
  ok: false,
  status: "REF_OUTSIDE_ROOT",
  detail: "reason_ref has no usable file identity (no candidate)",
};
// 지정한 글자(들)에 대해서만 후보 0개를 돌려주고 그 밖은 공용 모듈 그대로인 주입 판정기.
const emptyCandidatesFor =
  (...emptied) =>
  (p, opts) =>
    emptied.includes(p) ? { candidates: [] } : sharedResolve(p, opts);

test("HYK-474 8R evidence [control · io.resolveFn channel]: the SAME real input the three cells below inject empty candidates into is accepted without any injection, and with a pass-through resolveFn (so the channel itself refuses nothing)", () => {
  withEvidenceTree((t) => {
    for (const folders of [OUT, BOTH]) {
      assert.deepEqual(verifyRefUnderRoot(t.outFile, t.root, folders), {
        ok: true,
      });
      const asked = [];
      const passThrough = (p, opts) => {
        asked.push(p);
        return sharedResolve(p, opts);
      };
      assert.deepEqual(
        verifyRefUnderRoot(t.outFile, t.root, folders, {
          resolveFn: passThrough,
        }),
        { ok: true },
      );
      // 뿌리 1번 · 근거 1번 -- 원 글자 그대로(공용 모듈에 넘기는 인자가 바뀌지 않았다).
      assert.deepEqual(asked, [t.root, t.outFile]);
    }
    // 받는함 근거도 내림 집합에서 같은 모양으로 받는다(통제).
    assert.deepEqual(
      verifyRefUnderRoot(t.inFile, t.root, BOTH, {
        resolveFn: emptyCandidatesFor("not-a-path-asked"),
      }),
      { ok: true },
    );
  });
});

test("HYK-474 8R evidence [layer L10f · empty candidate list on the REFERENCE side -- injected io.resolveFn over the REAL tree]: the shared module giving the evidence file zero candidates is refused (every check over an empty list is vacuously true), for the raising and the lowering folder sets", () => {
  withEvidenceTree((t) => {
    for (const folders of [OUT, BOTH]) {
      assert.deepEqual(
        verifyRefUnderRoot(t.outFile, t.root, folders, {
          resolveFn: emptyCandidatesFor(t.outFile),
        }),
        noCandidateOnRef,
      );
    }
  });
});

test("HYK-474 8R evidence [layer L10g · empty candidate list on the ROOT side -- injected io.resolveFn over the REAL tree]: the shared module giving the evidence root zero candidates is refused, for the raising and the lowering folder sets", () => {
  withEvidenceTree((t) => {
    for (const folders of [OUT, BOTH]) {
      assert.deepEqual(
        verifyRefUnderRoot(t.outFile, t.root, folders, {
          resolveFn: emptyCandidatesFor(t.root),
        }),
        noCandidateOnRoot,
      );
    }
  });
});

test("HYK-474 8R evidence [layer L10h · empty candidate lists on BOTH sides -- injected io.resolveFn over the REAL tree]: refused, and the root's reason is the one given (the root is judged first)", () => {
  withEvidenceTree((t) => {
    for (const folders of [OUT, BOTH]) {
      assert.deepEqual(
        verifyRefUnderRoot(t.outFile, t.root, folders, {
          resolveFn: emptyCandidatesFor(t.root, t.outFile),
        }),
        noCandidateOnRoot,
      );
    }
  });
});

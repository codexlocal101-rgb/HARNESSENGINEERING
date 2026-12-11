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
  writeFileSync as writeFileSyncB,
  mkdtempSync as mkdtempSyncB,
  rmSync as rmSyncB,
} from "node:fs";
import { execFileSync } from "node:child_process";
import {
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
      resolveShape(`\\\\?\\${t.inFile}`, 1, null),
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
// HYK-474 조각 B 3R (검토 1R P1-1 · 판정 1822 §3-1 · §3-2) -- 파일 «신원» 두 층을
// 지키는 칸 + 뿌리 없는 내림 무시.
//
// 두 층 = ① `chainReachesFolder`(근거 파일의 «실제 부모 사슬»이 `<뿌리>/<폴더>` 와
// 같은 파일 신원(dev+ino)에 닿는가) ② `genuineRootFolder` 안의 «폴더 부모 신원 = 뿌리
// 신원» 검사. 문자열 층(realpath 문자열 접기 비교)과 겹치므로 «둘 다 지워도» 2R 의
// 칸 전부가 초록이었다(검토 1R). 아래 두 칸은 «문자열 층은 통과시키고 신원 층만
// 거부하는» 입력을 만든다 = 글자 접기로만 같은 «쌍둥이 뿌리»(KELVIN SIGN U+212A 는
// toLowerCase 로 'k' 와 같다 · NTFS 는 서로 다른 폴더로 둔다).
//
// ⚠️ 정직 한계 -- 변이를 «가르는 곳은 Windows 뿐»이다:
//  * Windows(NTFS · foldPath 가 소문자로 접는다): 쌍둥이 경로가 문자열 층을 통과하므로
//    신원 층을 지우면(M2 · M2b) 칸이 빨강이 된다. 칸이 «실제로 문자열 층을 통과시키는가»는
//    칸 안에서 값으로 확인한다(그 확인이 깨지면 칸이 비어 있다는 뜻이라 빨강).
//  * Linux(foldPath 는 소문자로 접지 않는다): 쌍둥이는 문자열 층이 먼저 거부한다 -- 칸은
//    값(REF_OUTSIDE_ROOT)을 단언하지만 신원 층 변이를 가르지 못한다. 리눅스에서 «문자열은
//    같고 신원만 다른» 입력은 한 프로세스 안의 단일 마운트로는 만들 수 없다(realpath 가
//    정규 문자열을 돌려주므로 문자열이 같으면 같은 폴더다 · 바인드 마운트 · 대소문자 구분
//    폴더 속성은 권한 · 기능이 필요해 안 만들었다 · 〔추론〕 실제 리눅스 실행 0).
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
    "the twin must be a DIFFERENT folder from the real root's parent (this filesystem folds U+212A -- the cell cannot isolate the identity layer here)",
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
        "Windows precondition: the twin path must PASS the case-folded string layer (else this cell does not isolate the identity layer)",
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
        "Windows precondition: the junction target's parent must PASS the case-folded string layer (else this cell does not isolate the identity layer)",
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

test("HYK-474 3R evidence [mutation M2 · chainReachesFolder identity -- discriminates on WINDOWS ONLY; on Linux the string layer rejects first, value cell only]: a KELVIN-SIGN twin root's 보내는함 file is OUTSIDE the real root -> REF_OUTSIDE_ROOT (raise and lowering), the real file is APPLIED", () => {
  withKelvinTwin("file", (x) => {
    assertIgnored(resolveStrict(x.twinFile, 3, x.root), "REF_OUTSIDE_ROOT");
    assertIgnored(resolveStrict(x.twinFile, 1, x.root), "REF_OUTSIDE_ROOT");
    // 통제: 같은 뿌리의 진짜 파일은 통한다(트리가 멀쩡하다는 값).
    assert.equal(resolveStrict(x.realFile, 3, x.root).status, "APPLIED");
    assert.equal(resolveStrict(x.realFile, 1, x.root).applied, 1);
  });
});

test("HYK-474 3R evidence [mutation M2b · genuineRootFolder parent identity -- discriminates on WINDOWS ONLY; on Linux the string layer rejects first, value cell only]: the real root's 보내는함 being a JUNCTION to a KELVIN-twin root's 보내는함 -> REF_OUTSIDE_ROOT (raise and lowering)", () => {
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
      resolveShape(`\\\\?\\${t.inFile}`, 1, null),
      "REF_UNSAFE_PATH",
    );
    assertIgnored(resolveShape(`${t.inFile}:evil`, 1, null), "REF_UNSAFE_PATH");
  });
});

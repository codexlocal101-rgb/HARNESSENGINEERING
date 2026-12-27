// HYK-390-auth-enforce-1 (판정 #20261201-0540a 2): 영수증 «진위 차단» -- 이미 있는
// 진위 그림자 판정(HYK-390 + HYK-392) 뒤에 «표지 하나»(`receipt-auth-enforce.json` ·
// 배달 원장과 같은 폴더 · 기본 꺼짐)로 거부 갈래를 짓는다. 이 시험이 고정하는 것:
//   ⓑ 표지 판정(켜짐은 JSON 객체 ∧ enabled 정확히 true 뿐 · 사유 토큰은 경우마다 다름)
//   ⓒ 꺼짐(기본) = 병합 전과 같음(위조 · 조회 실패 · 포인터 불일치 · 포인터 부재가 «통과 +
//      그림자 기록만» · 기대값은 이 파일에 손으로 적었다)
//   ⓓ 켜짐 = CODER · REVIEW 소비만 거부(사유 코드 + 부작용 0) · AUTHENTIC · 손 정정 고정
//      두 줄 · PM(역할 밖)은 통과
//   소비 출력의 «진위 차단 켜짐/꺼짐(사유 토큰)» 한 줄 · 실 CLI 입구(자식 프로세스 · TZ=UTC)
//
// ⛔실제 `.harness` · 관제실 · 실제 배달 원장 · 실제 Orca(`orca`) · 실제 표지 파일을
// 읽거나 만들지 않는다 -- 입력은 전부 mkdtemp 합성 원장 · 합성 포인터 · 주입 조회 stub 이다.
// 자식 프로세스 칸은 PATH 에서 orca 가 있는 디렉터리를 뺀 환경 + TZ=UTC 로 띄운다.
// ⛔이 파일은 일부러 «이름공간 import»(`import * as`)만 쓴다 -- 새 export 가 없는 base 위에서도
// 파일이 로드되어 칸마다 따로 빨갛게 되도록(RED 먼저). 소비 입구(scripts/relay)는 import 하지
// 않고(eslint 경계) 자식 프로세스로만 구동한다.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
  existsSync,
  rmSync,
  cpSync,
  symlinkSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname, delimiter, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as hs from "./relay-handshake.mjs";
import {
  isolatedChildEnv,
  isolatedChildEnvWithLedger,
} from "./admission-ledger-env-isolation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HANDSHAKE_SRC = join(HERE, "relay-handshake.mjs");
const ENTRY_PATH = join(HERE, "..", "relay", "relay-consume.mjs");
const OLD_CLI_PATH = HANDSHAKE_SRC;
const SHADOW_SUFFIX = ".auth-shadow.jsonl";
const SHADOW_FALLBACK_NAME = "dispatch-receipt-auth-shadow.jsonl";
const FLAG_NAME = "receipt-auth-enforce.json";

const SCRATCH_ROOT = mkdtempSync(join(tmpdir(), "hyk390-enforce-"));
after(() => {
  rmSync(SCRATCH_ROOT, { recursive: true, force: true });
});

// ---- 시각 도우미(TZ 와 무관: 전부 UTC 접근자 + KST 는 +9h 로 직접 계산) -------------
function p2(n) {
  return String(n).padStart(2, "0");
}
function kstMinute(ms) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
}
function kstSecond(ms) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  return `${kstMinute(ms)}:${p2(d.getUTCSeconds())} KST`;
}

const NOW_MS = Date.now();
const DROPPED_MS = Math.floor((NOW_MS - 30 * 60 * 1000) / 1000) * 1000;
const DONE_MS = Math.floor((NOW_MS - 10 * 60 * 1000) / 1000) * 1000;
const RECORDED_MS = DROPPED_MS + 60 * 1000;

const LABEL = "HYK-390-E";
const RUNTIME_ID = "task_eeeeeeeeeeee";
const DISPATCH_ID = "ctx_enforce_1";
const PANE =
  "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222";
const OTHER_PANE =
  "99999999-9999-9999-9999-999999999999:88888888-8888-8888-8888-888888888888";

// 손으로 적은 기대값(새 코드에서 뽑지 않는다).
const OK_REASON = `relay handshake ok for ${LABEL}`;
const CODE = {
  UNAUTHENTIC: "DISPATCH_RECORD_UNAUTHENTIC",
  LOOKUP_FAILED: "DISPATCH_AUTH_LOOKUP_FAILED",
  POINTER_MISMATCH: "DISPATCH_LEDGER_POINTER_MISMATCH",
  POINTER_ABSENT: "DISPATCH_LEDGER_POINTER_ABSENT",
};
const ON_LINE =
  "receipt-auth-enforce: 진위 차단 켜짐(RECEIPT_AUTH_ENFORCE_ENABLED) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)";
const offLine = (token) =>
  `receipt-auth-enforce: 진위 차단 꺼짐(${token}) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)`;
const FLAG_ON = '{"enabled": true}';

// ---- 합성 세계 -------------------------------------------------------------------
// <root>/wt/.harness = harnessDir(좌석 워크트리 안) · <root>/ctrl = 관제실 모사(원장 + 표지).
function makeWorld(prefix) {
  const root = mkdtempSync(join(SCRATCH_ROOT, prefix));
  const wt = join(root, "wt");
  const harnessDir = join(wt, ".harness");
  const ctrl = join(root, "ctrl");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(ctrl, { recursive: true });
  return {
    root,
    wt,
    harnessDir,
    ctrl,
    ledgerPath: join(ctrl, "receipts.jsonl"),
    flagPath: join(ctrl, FLAG_NAME),
  };
}
function g1Block() {
  return `dispatch_verified: yes\ntask_id_from_dispatch: ${RUNTIME_ID}\npane_match: ${PANE} == ${PANE} ? 일치\n`;
}
function writeRound(
  w,
  { prefix = "coder", roleName = "CODER", label = LABEL, extra = "" } = {},
) {
  writeFileSync(
    join(w.harnessDir, `${prefix}-task.md`),
    `task_id: ${label}\ndropped_at: ${kstMinute(DROPPED_MS)} KST\n`,
    "utf8",
  );
  writeFileSync(
    join(w.harnessDir, `${prefix}.md`),
    `task_id: ${label}\n${extra}${g1Block()}\n>>> DONE: ${roleName} @ ${kstSecond(DONE_MS)}\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
}
function receipt(over = {}) {
  return {
    recorded_at: new Date(RECORDED_MS).toISOString(),
    runtime_task_id: RUNTIME_ID,
    dispatch_id: DISPATCH_ID,
    assignee_pane_key: PANE,
    dispatch_timestamp_utc: new Date(DROPPED_MS).toISOString(),
    dispatch_timestamp_source: "response.dispatched_at",
    role: "coder",
    harness_task_label: LABEL,
    ...over,
  };
}
function writeLedger(path, records) {
  writeFileSync(
    path,
    records.map((r) => `${JSON.stringify(r)}\n`).join(""),
    "utf8",
  );
}
function writePointer(w, value) {
  writeFileSync(join(w.harnessDir, "dispatch-receipt-path.txt"), value, "utf8");
}
function setFlag(w, text) {
  writeFileSync(w.flagPath, text, "utf8");
}
function readShadow(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}
// 정상 세계 1개(원장 + 포인터 + 라운드 파일).
function normalWorld(prefix, { flag } = {}) {
  const w = makeWorld(prefix);
  writeRound(w);
  writeLedger(w.ledgerPath, [receipt()]);
  writePointer(w, w.ledgerPath);
  if (flag !== undefined) setFlag(w, flag);
  return w;
}

// ---- 합성 Orca 응답 stub(주입 · 실 orca 0) --------------------------------------
const found = (over = {}) => ({
  ok: true,
  found: true,
  dispatch: {
    id: DISPATCH_ID,
    task_id: RUNTIME_ID,
    assignee_pane_key: PANE,
    ...(over.dispatch ?? {}),
  },
  ...(over.top ?? {}),
});
function recordingStub(response) {
  const calls = [];
  const fn = (arg) => {
    calls.push(arg);
    return typeof response === "function" ? response(arg) : response;
  };
  fn.calls = calls;
  return fn;
}

// ---- 소비 구동: 표지 결선 + 표준 출력 줄 잡기 ------------------------------------
function captureLogs(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    return { result: fn(), lines };
  } finally {
    console.log = original;
  }
}
// 소비 입구(relay-consume.mjs 의 wireReceiptAuthEnforce)와 «같은 결선» -- scripts/check 는
// scripts/relay 를 import 할 수 없어(eslint 경계) 같은 꼴(실 fs 를 읽는 판정 함수 + 호출자가
// 명시한 신뢰 원장 경로 주입)을 여기서 직접 한다. 입구 자체는 아래 «CLI» 칸(자식 프로세스 ·
// 실 입구)과 relay-consume.test.mjs 의 결선 칸(입구 wire 함수 직접 호출)이 구동한다.
// `spy` = 판정 함수가 불렸는지 세는 자리(신뢰 경로가 없으면 표지 읽기가 0 임을 보이는 용).
function wireEnforce(trustedLedgerPath, spy) {
  return hs.configureReceiptAuthEnforceDefaults({
    trustedLedgerPath,
    judgeFlag: (path) => {
      if (spy) spy.calls.push(path);
      return hs.judgeReceiptAuthEnforceFlag({
        trustedLedgerPath: path,
        existsFn: existsSync,
        readFn: readFileSync,
      });
    },
  });
}
// 표지를 결선한 채(= 소비 입구가 하는 일) 프로덕션 진입점 checkRelayHandshake 를 구동한다.
// `trustedLedger` = ORCH 가 명시 인자로 넘기는 신뢰 원장 경로(기본 = 합성 ctrl 원장 · 없음은
// `trustedLedger: undefined`). `explicitLedger` = 코어에 직접 넘기는 dispatchLedgerPath
// (운영 CLI 는 이 키를 안 넘긴다 -- 기본은 «넘김» 이라 옛 칸 모양 유지 · CLI 모양은 undefined).
function consume(w, opts = {}) {
  const { role = "coder", wire = true, spy, ...rest } = opts;
  const explicit =
    "explicitLedger" in opts ? opts.explicitLedger : w.ledgerPath;
  const trusted = "trustedLedger" in opts ? opts.trustedLedger : w.ledgerPath;
  delete rest.explicitLedger;
  delete rest.trustedLedger;
  const previous = wire ? wireEnforce(trusted, spy) : undefined;
  try {
    return captureLogs(() =>
      hs.checkRelayHandshake({
        role,
        harnessDir: w.harnessDir,
        now: NOW_MS,
        ...(explicit ? { dispatchLedgerPath: explicit } : {}),
        ...rest,
      }),
    );
  } finally {
    if (wire) hs.configureReceiptAuthEnforceDefaults(previous);
  }
}
const enforceLines = (lines) =>
  lines.filter((l) => l.startsWith("receipt-auth-enforce:"));

// 폴더 지문(상대 경로 -> sha256) -- 부작용 0 대조용.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else
        out[relative(dir, p).replace(/\\/g, "/")] = createHash("sha256")
          .update(readFileSync(p))
          .digest("hex");
    }
  };
  walk(dir);
  return out;
}

// ======================================================================================
// ⓑ 표지 판정 -- 경우마다 사유 토큰이 다르다(표지 칸 표)
// ======================================================================================
function judgeFlagWith(setup, extra = {}) {
  const dir = mkdtempSync(join(SCRATCH_ROOT, "flag-"));
  setup(join(dir, FLAG_NAME), dir);
  return hs.judgeReceiptAuthEnforceFlag({
    trustedLedgerPath: join(dir, "receipts.jsonl"),
    existsFn: existsSync,
    readFn: readFileSync,
    ...extra,
  });
}
const put = (text) => (flagPath) => writeFileSync(flagPath, text, "utf8");
for (const [name, setup, expected] of [
  ["파일 없음", () => {}, { on: false, reason: "RECEIPT_AUTH_ENFORCE_ABSENT" }],
  ["빈 파일", put(""), { on: false, reason: "RECEIPT_AUTH_ENFORCE_EMPTY" }],
  ["공백뿐", put(" \n\t"), { on: false, reason: "RECEIPT_AUTH_ENFORCE_EMPTY" }],
  [
    "폴더",
    (flagPath) => mkdirSync(flagPath),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_IS_DIRECTORY" },
  ],
  [
    "깨진 JSON",
    put('{"enabled": tru'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_NOT_JSON" },
  ],
  [
    "배열",
    put('[{"enabled": true}]'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_VALUE_IS_ARRAY" },
  ],
  [
    "문자열",
    put('"true"'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_VALUE_IS_STRING" },
  ],
  [
    "숫자",
    put("1"),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_VALUE_IS_NUMBER" },
  ],
  [
    "null",
    put("null"),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_NOT_OBJECT" },
  ],
  [
    "불리언 최상위",
    put("true"),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_NOT_OBJECT" },
  ],
  [
    "키 없음 {}",
    put("{}"),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ENABLED_KEY_MISSING" },
  ],
  [
    "enabled:false",
    put('{"enabled": false}'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE" },
  ],
  [
    'enabled:"true"(문자열)',
    put('{"enabled": "true"}'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE" },
  ],
  [
    "enabled:1(숫자)",
    put('{"enabled": 1}'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE" },
  ],
  [
    "enabled:null",
    put('{"enabled": null}'),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE" },
  ],
  [
    "enabled:true",
    put('{"enabled": true}'),
    { on: true, reason: "RECEIPT_AUTH_ENFORCE_ENABLED" },
  ],
  [
    "enabled:true + 다른 키(켜짐은 이 한 조건뿐 · 다른 키는 무관)",
    put('{"enabled": true, "note": "x"}'),
    { on: true, reason: "RECEIPT_AUTH_ENFORCE_ENABLED" },
  ],
]) {
  test(`(ⓑ 표지-${name}) -> ${expected.on ? "켜짐" : "꺼짐"} · ${expected.reason}`, () => {
    assert.deepEqual(judgeFlagWith(setup), expected);
  });
}

test("(ⓑ 표지-신뢰 경로 없음) 신뢰 원장 경로가 없으면(undefined · 빈 문자열 · 문자열 아님) 꺼짐 · NO_TRUSTED_PATH (던지지 않는다 · 표지를 읽지도 않는다)", () => {
  for (const trustedLedgerPath of [undefined, "", null, 5]) {
    assert.deepEqual(
      hs.judgeReceiptAuthEnforceFlag({
        trustedLedgerPath,
        existsFn: () => {
          throw new Error("신뢰 경로가 없으면 존재 확인도 하지 않는다");
        },
        readFn: () => FLAG_ON,
      }),
      { on: false, reason: "RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH" },
    );
  }
});

test("(ⓑ 표지-신뢰 경로의 폴더만) 표지는 신뢰 원장 경로의 폴더에서만 읽힌다 -- 다른 폴더의 켜짐 표지 · 모르는 주입 키(옛 fallbackDir 꼴)는 효과 0", () => {
  const withFlag = mkdtempSync(join(SCRATCH_ROOT, "fb-on-"));
  writeFileSync(join(withFlag, FLAG_NAME), FLAG_ON, "utf8");
  const without = mkdtempSync(join(SCRATCH_ROOT, "fb-off-"));
  assert.deepEqual(
    hs.judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: undefined,
      fallbackDir: withFlag,
      existsFn: existsSync,
      readFn: readFileSync,
    }),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH" },
    "옛 대체 폴더 주입 키는 존재하지 않는다(켜짐 표지가 있어도 무시)",
  );
  assert.deepEqual(
    hs.judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: join(without, "receipts.jsonl"),
      fallbackDir: withFlag,
      existsFn: existsSync,
      readFn: readFileSync,
    }),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_ABSENT" },
    "신뢰 경로의 폴더만 본다",
  );
  assert.deepEqual(
    hs.judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: join(withFlag, "receipts.jsonl"),
      existsFn: existsSync,
      readFn: readFileSync,
    }),
    { on: true, reason: "RECEIPT_AUTH_ENFORCE_ENABLED" },
  );
});

test("(ⓑ 표지-읽기 실패) 읽기 · 존재 확인이 던지면 꺼짐 + READ_FAILED(던지지 않는다)", () => {
  const ledgerPath = join(SCRATCH_ROOT, "x", "receipts.jsonl");
  assert.deepEqual(
    hs.judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: ledgerPath,
      existsFn: () => true,
      readFn: () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    }),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_READ_FAILED" },
  );
  assert.deepEqual(
    hs.judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: ledgerPath,
      existsFn: () => {
        throw new Error("boom");
      },
      readFn: () => FLAG_ON,
    }),
    { on: false, reason: "RECEIPT_AUTH_ENFORCE_READ_FAILED" },
  );
});

test("(ⓑ 표지-토큰) 사유 토큰은 얼린 상수 14종 · 서로 다르고 모두 RECEIPT_AUTH_ENFORCE_ 로 시작", () => {
  const values = Object.values(hs.RECEIPT_AUTH_ENFORCE_REASON);
  assert.equal(values.length, 14);
  assert.equal(new Set(values).size, 14);
  assert.ok(values.every((v) => v.startsWith("RECEIPT_AUTH_ENFORCE_")));
  assert.equal(Object.isFrozen(hs.RECEIPT_AUTH_ENFORCE_REASON), true);
  assert.equal(hs.RECEIPT_AUTH_ENFORCE_FLAG_FILENAME, FLAG_NAME);
});

// ======================================================================================
// ⓒ 꺼짐(기본) = 병합 전과 같음 -- 네 경우 모두 «통과 + 그림자 기록만»
// ======================================================================================
function assertOffNeutral({ result, lines }, tokenExpected) {
  assert.equal(result.ok, true, `꺼짐이면 통과: ${result.reason}`);
  assert.equal(result.reason, OK_REASON);
  assert.deepEqual(enforceLines(lines), [offLine(tokenExpected)]);
}

test("(ⓒ 꺼짐-위조) 표지 파일 없음 + 위조 줄(Orca 에 없는 dispatch) -> 소비 ok:true · 사유 무변 · 그림자 UNAUTHENTIC 기록 · 꺼짐 줄 1개", () => {
  const w = normalWorld("off-forged-");
  const out = consume(w, {
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_ABSENT");
  const rows = readShadow(w.ledgerPath + SHADOW_SUFFIX);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verdict, "DISPATCH_RECORD_UNAUTHENTIC");
});

test("(ⓒ 꺼짐-조회 실패) 표지 파일 없음 + Orca 조회 실패 -> 소비 ok:true · 사유 무변 · 그림자 LOOKUP_FAILED 기록", () => {
  const w = normalWorld("off-lookup-");
  const out = consume(w, {
    orcaDispatchLookup: recordingStub({
      ok: false,
      reason: "runtime unavailable",
    }),
  });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_ABSENT");
  const rows = readShadow(w.ledgerPath + SHADOW_SUFFIX);
  assert.equal(rows[0].verdict, "DISPATCH_AUTH_LOOKUP_FAILED");
});

test("(ⓒ 꺼짐-포인터 불일치) 표지 파일 없음 + 명시 원장과 워커 포인터가 다름 -> 소비 ok:true · 그림자 POINTER_MISMATCH 기록", () => {
  const w = normalWorld("off-mismatch-");
  writePointer(w, join(w.wt, "my-own-ledger.jsonl"));
  const out = consume(w, { orcaDispatchLookup: recordingStub(found()) });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_ABSENT");
  const rows = readShadow(w.ledgerPath + SHADOW_SUFFIX);
  assert.equal(rows[0].verdict, "DISPATCH_LEDGER_POINTER_MISMATCH");
});

test("(ⓒ 꺼짐-포인터 부재) 포인터 없음(운영 CLI 모양: 코어에 원장 경로 안 넘김) + 신뢰 경로는 넘겼으나 표지 없음 -> 소비 ok:true · 그림자 LEDGER_POINTER_ABSENT 기록 · 사유 ABSENT", () => {
  const w = makeWorld("off-absent-");
  writeRound(w);
  const stub = recordingStub(found());
  const out = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: stub,
  });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_ABSENT");
  const rows = readShadow(join(w.harnessDir, SHADOW_FALLBACK_NAME));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verdict, "LEDGER_POINTER_ABSENT");
  assert.equal(stub.calls.length, 0);
});

// ---- A-3: 명시 경로(신뢰 원장 경로) 없음 = 꺼짐 + 사유 줄 · 포인터 폴더의 표지는 읽지 않는다 ----
test("(ⓒ A-3 신뢰 경로 없음) 입구가 결선됐는데 호출자가 신뢰 경로를 안 넘김 -> 소비 ok:true(병합 전과 같음) · 꺼짐 줄 NO_TRUSTED_PATH 정확히 1개 · 판정 함수(표지 읽기) 호출 0", () => {
  const w = normalWorld("a3-notrusted-", { flag: FLAG_ON });
  const spy = { calls: [] };
  const out = consume(w, {
    trustedLedger: undefined,
    spy,
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH");
  assert.deepEqual(spy.calls, [], "신뢰 경로가 없으면 표지 읽기 0");
});

test("(ⓒ A-3 포인터 폴더 표지 무시) 포인터가 가리키는 폴더(워커가 쓰는 값)에 켜짐 표지가 있어도 신뢰 경로 없으면 읽지 않는다 -- 위조 줄 통과 · NO_TRUSTED_PATH", () => {
  const w = makeWorld("a3-pointerflag-");
  writeRound(w);
  const forgedDir = join(w.wt, "forged");
  mkdirSync(forgedDir);
  const forged = join(forgedDir, "ledger.jsonl");
  writeLedger(forged, [receipt({ dispatch_id: "forged-never-dispatched" })]);
  writeFileSync(join(forgedDir, FLAG_NAME), FLAG_ON, "utf8");
  setFlag(w, FLAG_ON);
  writePointer(w, forged);
  const spy = { calls: [] };
  const out = consume(w, {
    explicitLedger: undefined,
    trustedLedger: undefined,
    spy,
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertOffNeutral(out, "RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH");
  assert.deepEqual(spy.calls, []);
});

for (const [name, text, token] of [
  [
    "enabled:false",
    '{"enabled": false}',
    "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE",
  ],
  [
    'enabled:"true"',
    '{"enabled": "true"}',
    "RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE",
  ],
  ["깨진 JSON", "{", "RECEIPT_AUTH_ENFORCE_NOT_JSON"],
  ["빈 파일", "", "RECEIPT_AUTH_ENFORCE_EMPTY"],
]) {
  test(`(ⓒ 꺼짐-표지 ${name}) 표지가 있어도 켜짐이 아니면 위조 줄이 통과 · 꺼짐 줄에 사유 토큰`, () => {
    const w = normalWorld("off-flag-", { flag: text });
    const out = consume(w, {
      orcaDispatchLookup: recordingStub({ ok: true, found: false }),
    });
    assertOffNeutral(out, token);
  });
}

test("(ⓒ 꺼짐-미결선) 입구가 표지를 결선하지 않으면(옛 CLI 직접 실행 모양) 표지 파일이 켜짐이어도 코어는 읽지 않는다 · 꺼짐 줄도 없다 -- 병합 전과 바이트 동일", () => {
  const w = normalWorld("off-unwired-", { flag: FLAG_ON });
  const out = consume(w, {
    wire: false,
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assert.equal(out.result.ok, true);
  assert.equal(out.result.reason, OK_REASON);
  assert.deepEqual(enforceLines(out.lines), []);
});

// ======================================================================================
// ⓓ 켜짐 = 거부(CODER · REVIEW 소비만)
// ======================================================================================
function assertRefused({ result, lines }, code, { keyIncludes } = {}) {
  assert.equal(result.ok, false, "켜짐 + 위반 -> ok:false");
  assert.equal(result.state, code);
  assert.ok(
    result.reason.startsWith(
      `${code} (HYK-390/HYK-392 진위 차단 켜짐 RECEIPT_AUTH_ENFORCE_ENABLED)`,
    ),
    `사유가 코드로 시작: ${result.reason}`,
  );
  assert.ok(result.reason.includes("부작용 0"));
  if (keyIncludes) assert.ok(result.reason.includes(keyIncludes));
  assert.deepEqual(enforceLines(lines), [ON_LINE], "켜짐 줄 정확히 1개");
}

test("(ⓓ 켜짐-위조 T1) 지어낸 dispatch(Orca 에 없음) -> ok:false · DISPATCH_RECORD_UNAUTHENTIC · 불일치 키 dispatch_id", () => {
  const w = normalWorld("on-forged-", { flag: FLAG_ON });
  const out = consume(w, {
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertRefused(out, CODE.UNAUTHENTIC, { keyIncludes: "[dispatch_id]" });
  assert.equal(
    readShadow(w.ledgerPath + SHADOW_SUFFIX).length,
    1,
    "그림자 기록은 그대로 1줄",
  );
});

for (const [name, dispatchOver, key] of [
  ["pane", { assignee_pane_key: OTHER_PANE }, "assignee_pane_key"],
  ["runtime task_id", { task_id: "task_ffffffffffff" }, "runtime_task_id"],
]) {
  test(`(ⓓ 켜짐-불일치 T3-${name}) Orca 기록과 ${name} 가 다르다 -> ok:false · DISPATCH_RECORD_UNAUTHENTIC · 키 ${key}`, () => {
    const w = normalWorld("on-t3-", { flag: FLAG_ON });
    const out = consume(w, {
      orcaDispatchLookup: recordingStub(found({ dispatch: dispatchOver })),
    });
    assertRefused(out, CODE.UNAUTHENTIC, { keyIncludes: `[${key}]` });
  });
}

test("(ⓓ 켜짐-재생 T4) 진짜 id 인데 본문 첫 낱말이 다른 라벨 -> 진위 차단만 켜서는 ok:true · AUTHENTIC · label_check different 로 기록", () => {
  const w = normalWorld("on-t4-", { flag: FLAG_ON });
  const out = consume(w, {
    orcaDispatchLookup: recordingStub(
      found({ top: { taskFirstWord: "HYK-OTHER-1" } }),
    ),
  });
  assert.equal(out.result.ok, true, out.result.reason);
  assert.equal(out.result.reason, OK_REASON);
  assert.deepEqual(enforceLines(out.lines), [ON_LINE]);
  const row = readShadow(w.ledgerPath + SHADOW_SUFFIX)[0];
  assert.equal(row.verdict, "AUTHENTIC");
  assert.equal(row.evidence.label_check, "different");
});

for (const [name, stub] of [
  [
    "ok:false 응답(런타임 부재 T6)",
    () => ({ ok: false, reason: "runtime unavailable" }),
  ],
  [
    "예외",
    () => {
      throw new Error("spawn orca ENOENT");
    },
  ],
]) {
  test(`(ⓓ 켜짐-조회 실패 T6) Orca 조회 ${name} -> ok:false · DISPATCH_AUTH_LOOKUP_FAILED(UNAUTHENTIC 아님)`, () => {
    const w = normalWorld("on-lookup-", { flag: FLAG_ON });
    const out = consume(w, { orcaDispatchLookup: stub });
    assertRefused(out, CODE.LOOKUP_FAILED);
    assert.notEqual(out.result.state, CODE.UNAUTHENTIC);
  });
}

test("(ⓓ 켜짐-조회 미결선) 조회 함수가 없으면(lookup_not_wired) -> 조회 실패 = ok:false · DISPATCH_AUTH_LOOKUP_FAILED", () => {
  const w = normalWorld("on-notwired-", { flag: FLAG_ON });
  const out = consume(w, {});
  assertRefused(out, CODE.LOOKUP_FAILED, { keyIncludes: "lookup_not_wired" });
});

test("(ⓓ 켜짐-포인터 불일치 T5a) 명시 원장과 워커 포인터가 다르다 -> ok:false · DISPATCH_LEDGER_POINTER_MISMATCH · 조회 0", () => {
  const w = normalWorld("on-t5a-", { flag: FLAG_ON });
  writePointer(w, join(w.wt, "my-own-ledger.jsonl"));
  const stub = recordingStub(found());
  const out = consume(w, { orcaDispatchLookup: stub });
  assertRefused(out, CODE.POINTER_MISMATCH, {
    keyIncludes: "[ledger_pointer]",
  });
  assert.equal(stub.calls.length, 0, "포인터 우회는 Orca 조회 전에 가려진다");
});

test("(ⓓ 켜짐-포인터 불일치 T5b) 포인터가 워크트리 «안» 위조 원장을 가리킨다(표지는 신뢰 경로의 폴더에만 있다) -> ok:false · DISPATCH_LEDGER_POINTER_MISMATCH · 기록은 신뢰 원장 옆", () => {
  const w = makeWorld("on-t5b-");
  writeRound(w);
  const forgedDir = join(w.wt, "forged");
  mkdirSync(forgedDir);
  const forged = join(forgedDir, "ledger.jsonl");
  writeLedger(forged, [receipt({ dispatch_id: "forged-never-dispatched" })]);
  setFlag(w, FLAG_ON);
  writePointer(w, forged);
  const out = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertRefused(out, CODE.POINTER_MISMATCH);
  assert.equal(
    readShadow(w.ledgerPath + SHADOW_SUFFIX)[0].verdict,
    "DISPATCH_LEDGER_POINTER_MISMATCH",
    "판정 기록은 신뢰 원장 옆",
  );
  assert.equal(
    existsSync(forged + SHADOW_SUFFIX),
    false,
    "워커가 돌린 위조 원장 옆에는 기록하지 않는다",
  );
});

test("(ⓓ 켜짐-포인터 불일치 T5c 워크트리 «밖» 다른 폴더) 포인터가 워크트리 밖 다른 폴더의 위조 원장을 가리킨다 -> ok:false · DISPATCH_LEDGER_POINTER_MISMATCH · Orca 조회 0", () => {
  const w = makeWorld("on-t5c-");
  writeRound(w);
  const elsewhere = join(w.root, "elsewhere");
  mkdirSync(elsewhere);
  const forged = join(elsewhere, "receipts.jsonl");
  writeLedger(forged, [receipt({ dispatch_id: "forged-never-dispatched" })]);
  setFlag(w, FLAG_ON);
  writePointer(w, forged);
  const stub = recordingStub({ ok: true, found: false });
  const out = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: stub,
  });
  assertRefused(out, CODE.POINTER_MISMATCH);
  assert.equal(stub.calls.length, 0, "포인터 우회는 Orca 조회 전에 가려진다");
});

test("(ⓓ 켜짐-정상 영수증 포인터 = 신뢰 경로) 포인터가 신뢰 경로와 같은 곳(표기만 다른 경로 포함) + 일치 stub -> ok:true · AUTHENTIC", () => {
  const w = normalWorld("on-t2b-", { flag: FLAG_ON });
  // join() 은 ".." 를 접어 버리므로 문자열로 이어 «표기만 다른» 같은 경로를 만든다.
  writePointer(w, `${w.ctrl}/../ctrl/receipts.jsonl`);
  const stub = recordingStub(found());
  const { result, lines } = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: stub,
  });
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(enforceLines(lines), [ON_LINE]);
  assert.equal(stub.calls.length, 1);
});

test("(ⓓ 켜짐-포인터 부재 HYK-392) 포인터가 없고(코어에 원장 경로 0) 신뢰 경로 폴더의 표지가 켜짐 -> ok:false · DISPATCH_LEDGER_POINTER_ABSENT", () => {
  const w = makeWorld("on-absent-");
  writeRound(w);
  setFlag(w, FLAG_ON);
  const stub = recordingStub(found());
  const out = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: stub,
  });
  assertRefused(out, CODE.POINTER_ABSENT);
  assert.equal(stub.calls.length, 0);
  const rows = readShadow(join(w.harnessDir, SHADOW_FALLBACK_NAME));
  assert.equal(
    rows[0].verdict,
    "LEDGER_POINTER_ABSENT",
    "그림자 기록의 판정 값은 그대로",
  );
});

test("(ⓓ 켜짐-포인터 빈 파일) 포인터 파일이 있으나 비어 있으면 포인터 부재와 같다 -> ok:false · DISPATCH_LEDGER_POINTER_ABSENT", () => {
  const w = makeWorld("on-absent-empty-");
  writeRound(w);
  setFlag(w, FLAG_ON);
  writePointer(w, "  \n");
  const out = consume(w, {
    explicitLedger: undefined,
    orcaDispatchLookup: recordingStub(found()),
  });
  assertRefused(out, CODE.POINTER_ABSENT);
});

test("(ⓓ 켜짐-그림자 판정 불능) 그림자 기록 쓰기가 예외(기록 경로가 디렉터리)면 «모른다» -> 켜짐은 ok:false · DISPATCH_AUTH_LOOKUP_FAILED, 꺼짐은 그대로 ok:true", () => {
  const on = normalWorld("on-throw-", { flag: FLAG_ON });
  mkdirSync(on.ledgerPath + SHADOW_SUFFIX);
  const onOut = consume(on, { orcaDispatchLookup: recordingStub(found()) });
  assertRefused(onOut, CODE.LOOKUP_FAILED, { keyIncludes: "판정 불능" });
  const off = normalWorld("off-throw-");
  mkdirSync(off.ledgerPath + SHADOW_SUFFIX);
  const offOut = consume(off, { orcaDispatchLookup: recordingStub(found()) });
  assertOffNeutral(offOut, "RECEIPT_AUTH_ENFORCE_ABSENT");
});

// ---- 켜짐이어도 통과하는 것 ------------------------------------------------------------
test("(ⓓ 켜짐-통과 T2) 정상 줄 + 일치 stub -> ok:true · AUTHENTIC · 켜짐 줄 1개", () => {
  const w = normalWorld("on-ok-", { flag: FLAG_ON });
  const stub = recordingStub(found());
  const { result, lines } = consume(w, { orcaDispatchLookup: stub });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.reason, OK_REASON);
  assert.deepEqual(enforceLines(lines), [ON_LINE]);
  assert.equal(stub.calls.length, 1);
  assert.equal(
    readShadow(w.ledgerPath + SHADOW_SUFFIX)[0].verdict,
    "AUTHENTIC",
  );
});

const FIXED_HAND_CORRECTIONS = [
  { dispatch_id: "ctx_899b3d4cc47f", harness_task_label: "HYK-285-wake-1" },
  {
    dispatch_id: "ctx_fcdd887df48b",
    harness_task_label: "HYK-285-wake-review-1",
  },
];
for (const [i, fixed] of FIXED_HAND_CORRECTIONS.entries()) {
  test(`(ⓓ 켜짐-통과 T7 고정 ${i + 1}) 08-18 손 정정 줄(${fixed.harness_task_label}) -> ok:true · HAND_CORRECTION_EXISTING · Orca 조회 0`, () => {
    const w = makeWorld("on-hand-");
    writeRound(w, { label: fixed.harness_task_label });
    writeLedger(w.ledgerPath, [
      receipt({
        ...fixed,
        correction: "hand",
        correction_authority: "owner",
        correction_reason: "x",
      }),
    ]);
    writePointer(w, w.ledgerPath);
    setFlag(w, FLAG_ON);
    const stub = recordingStub({ ok: true, found: false }); // 조회됐다면 UNAUTHENTIC
    const { result, lines } = consume(w, { orcaDispatchLookup: stub });
    assert.equal(result.ok, true, result.reason);
    assert.equal(
      result.reason,
      `relay handshake ok for ${fixed.harness_task_label}`,
    );
    assert.deepEqual(enforceLines(lines), [ON_LINE]);
    assert.equal(stub.calls.length, 0);
    assert.equal(
      readShadow(w.ledgerPath + SHADOW_SUFFIX)[0].verdict,
      "HAND_CORRECTION_EXISTING",
    );
  });
}

test("(ⓓ 켜짐-통과 T7 목록 밖) correction* 키가 있어도 고정 목록 밖이면 일반 판정 -> 위조 줄이면 거부", () => {
  const w = makeWorld("on-hand-out-");
  writeRound(w);
  writeLedger(w.ledgerPath, [receipt({ correction: "hand" })]);
  writePointer(w, w.ledgerPath);
  setFlag(w, FLAG_ON);
  const out = consume(w, {
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertRefused(out, CODE.UNAUTHENTIC);
});

test("(ⓓ 켜짐-통과 PM) PM 소비는 위조 줄이어도 켜져도 지금과 같다 -- 역할 밖(그림자 기록 0 · 조회 0)", () => {
  const w = makeWorld("on-pm-");
  writeRound(w, { prefix: "pm", roleName: "PM" });
  writeLedger(w.ledgerPath, [receipt({ role: "pm" })]);
  writePointer(w, w.ledgerPath);
  setFlag(w, FLAG_ON);
  const stub = recordingStub({ ok: true, found: false });
  const { result, lines } = consume(w, {
    role: "pm",
    orcaDispatchLookup: stub,
  });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.reason, OK_REASON);
  assert.deepEqual(enforceLines(lines), [ON_LINE]);
  assert.equal(stub.calls.length, 0);
  assert.equal(readShadow(w.ledgerPath + SHADOW_SUFFIX).length, 0);
});

test("(ⓓ 켜짐-통과 VERIFY) VERIFY 소비도 역할 밖 -> 통과", () => {
  const w = makeWorld("on-verify-");
  writeRound(w, { prefix: "verify", roleName: "VERIFY" });
  writeLedger(w.ledgerPath, [receipt({ role: "verify" })]);
  writePointer(w, w.ledgerPath);
  setFlag(w, FLAG_ON);
  const { result } = consume(w, {
    role: "verify",
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assert.equal(result.ok, true, result.reason);
});

// REVIEW 라운드는 «판정 대상 커밋» 결속(HYK-383)이 있어 합성 워크트리가 git 저장소여야
// 한다 -- mkdtemp 안에서 빈 커밋 1개만 만든다(원격 0 · 훅 0 · 서명 0 · GIT_* 상속 0).
function initSyntheticGitHead(dir) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  const emptyHooks = mkdtempSync(join(SCRATCH_ROOT, "nohooks-"));
  const git = (args) =>
    spawnSync(
      "git",
      [
        "-c",
        `core.hooksPath=${emptyHooks}`,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, encoding: "utf8", env },
    );
  assert.equal(git(["init", "-q"]).status, 0);
  assert.equal(git(["commit", "-q", "--allow-empty", "-m", "x"]).status, 0);
  const head = git(["rev-parse", "HEAD"]);
  assert.equal(head.status, 0);
  return head.stdout.trim();
}

test("(ⓓ 켜짐-REVIEW) REVIEW 소비도 거부 대상 -- 위조 줄이면 ok:false · DISPATCH_RECORD_UNAUTHENTIC", () => {
  const w = makeWorld("on-review-");
  const head = initSyntheticGitHead(w.wt);
  writeRound(w, {
    prefix: "review",
    roleName: "REVIEW",
    extra: `for: HYK-390-E-coder-1\nverdict: approved\nhead_commit: ${head}\n`,
  });
  writeFileSync(
    join(w.harnessDir, "review-task.md"),
    `task_id: ${LABEL}\ndropped_at: ${kstMinute(DROPPED_MS)} KST\nhead_commit: ${head}\n`,
    "utf8",
  );
  writeLedger(w.ledgerPath, [receipt({ role: "review" })]);
  writePointer(w, w.ledgerPath);
  setFlag(w, FLAG_ON);
  const out = consume(w, {
    role: "review",
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assertRefused(out, CODE.UNAUTHENTIC);
  const rows = readShadow(w.ledgerPath + SHADOW_SUFFIX);
  assert.equal(rows[0].role, "review");
});

// ======================================================================================
// 거부 때 소비 부작용 0(원장 반납 · 소비 영수증 · 봉투 보관) -- 통과 때는 부작용이 있다
// ======================================================================================
test("(ⓓ 부작용) 켜짐 거부 때 harnessDir · 원장 폴더에 «그림자 기록 1줄» 말고 아무것도 생기거나 바뀌지 않는다(통과 소비는 더 쓴다)", () => {
  // 통과 소비(대조군): 같은 세계 · 켜짐 · 일치 stub -> 부작용 파일이 생긴다.
  const ok = normalWorld("se-ok-", { flag: FLAG_ON });
  const okBefore = { h: snapshot(ok.harnessDir), c: snapshot(ok.ctrl) };
  const passed = consume(ok, { orcaDispatchLookup: recordingStub(found()) });
  assert.equal(passed.result.ok, true, passed.result.reason);
  const okAfter = { h: snapshot(ok.harnessDir), c: snapshot(ok.ctrl) };
  const okNewHarness = Object.keys(okAfter.h).filter(
    (k) => okBefore.h[k] !== okAfter.h[k],
  );
  assert.ok(
    okNewHarness.length > 1,
    `통과 소비는 부작용 파일을 쓴다(대조군 · 비어 있으면 이 시험이 헛것): ${okNewHarness.join(",")}`,
  );

  // 거부 소비: 같은 모양의 세계 · 켜짐 · 위조 stub.
  const bad = normalWorld("se-bad-", { flag: FLAG_ON });
  const before = { h: snapshot(bad.harnessDir), c: snapshot(bad.ctrl) };
  const refused = consume(bad, {
    orcaDispatchLookup: recordingStub({ ok: true, found: false }),
  });
  assert.equal(refused.result.ok, false);
  const after = { h: snapshot(bad.harnessDir), c: snapshot(bad.ctrl) };
  const changedHarness = Object.keys(after.h).filter(
    (k) => before.h[k] !== after.h[k],
  );
  const changedCtrl = Object.keys(after.c).filter(
    (k) => before.c[k] !== after.c[k],
  );
  // 거부 «앞» 단계(DONE 줄 첫 관측 기록 · 결과 파일 판정 첫머리)가 남기는 파일 1개는
  // 기존 거부 경로(예: G1 불일치 · 그림자 순서 시험)도 똑같이 남기는 것이다 -- 이 칸이
  // 막는 것은 그 «뒤» 완료 부작용(원장 반납 · 소비 영수증 · 봉투 · 반려 원장 · 보관)이다.
  assert.deepEqual(
    changedHarness,
    ["coder-done-first-observation.jsonl"],
    `harnessDir 에 거부 소비가 남긴 변화: ${changedHarness.join(",")}`,
  );
  assert.deepEqual(
    changedCtrl,
    ["receipts.jsonl.auth-shadow.jsonl"],
    "원장 폴더의 변화는 그림자 기록 파일 1개뿐(원장 줄 · 영수증 무변)",
  );
  assert.equal(
    after.c["receipts.jsonl"],
    before.c["receipts.jsonl"],
    "원장 본체 바이트 무변",
  );
});

// ======================================================================================
// 소비 출력의 켜짐/꺼짐 한 줄 + 실 CLI 입구(자식 프로세스 · TZ=UTC · 실 orca 0)
// ======================================================================================
function envWithoutOrcaUtc() {
  const base = { ...process.env };
  const pathKey =
    Object.keys(base).find((k) => k.toLowerCase() === "path") ?? "PATH";
  const kept = String(base[pathKey] ?? "")
    .split(delimiter)
    .filter(
      (dir) =>
        dir &&
        !["orca", "orca.exe", "orca.cmd", "orca.bat", "orca.ps1"].some((n) =>
          existsSync(join(dir, n)),
        ),
    );
  for (const k of Object.keys(base)) {
    if (k.toLowerCase() === "path") delete base[k];
  }
  return {
    ...isolatedChildEnv({ [pathKey]: kept.join(delimiter) }, base),
    TZ: "UTC",
  };
}
function runChild(scriptPath, args) {
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    env: envWithoutOrcaUtc(),
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.notEqual(r.status, null, `signal ${r.signal}`);
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

// ORCH 가 소비를 부르는 «운영 호출 모양»: <역할> <harnessDir> --trusted-dispatch-ledger <절대경로>.
const TRUSTED_FLAG = "--trusted-dispatch-ledger";
const opArgs = (w, role = "coder", ledger = w.ledgerPath) => [
  role,
  w.harnessDir,
  TRUSTED_FLAG,
  ledger,
];
const enforceOnly = (stdout) =>
  stdout.split(/\r?\n/).filter((l) => l.startsWith("receipt-auth-enforce:"));
// 거부 소비의 부작용 0: 완료 부작용(라운드 보관 · 소비 영수증 · 반려 원장)이 안 생겼다.
function assertNoCompletionSideEffects(w) {
  assert.equal(existsSync(join(w.harnessDir, "rounds")), false, "rounds/ 0");
  assert.equal(
    existsSync(join(w.harnessDir, "receipts")),
    false,
    "receipts/ 0",
  );
}

test("(CLI 꺼짐 · 명시 경로 있음 · 표지 없음) 실 입구 -> 종료 0 · 꺼짐 줄 정확히 1개(사유 ABSENT) · 거부 줄 0 (A-4: 명시 경로만으로 소비가 거부되지 않는다)", () => {
  const w = normalWorld("cli-off-");
  const r = runChild(ENTRY_PATH, opArgs(w));
  assert.equal(r.exit, 0, r.stderr);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_ABSENT"),
  ]);
  assert.equal(r.stderr.includes("DISPATCH_"), false);
});

test("(CLI 꺼짐 · 명시 경로 있음 · 표지 enabled:false) 실 입구 -> 종료 0 · 꺼짐 줄(ENABLED_NOT_TRUE) · 위조 줄이어도 통과(기록만)", () => {
  const w = normalWorld("cli-off-false-", { flag: '{"enabled": false}' });
  const r = runChild(ENTRY_PATH, opArgs(w));
  assert.equal(r.exit, 0, r.stderr);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_ENABLED_NOT_TRUE"),
  ]);
});

test("(CLI A-3 명시 경로 없음) 실 입구 · 인자 없이 부름 · 표지는 켜짐이어도 -> 종료 0 · 꺼짐 줄 NO_TRUSTED_PATH 정확히 1개(조용히 지나가지 않는다) · 거부 0", () => {
  const w = normalWorld("cli-a3-", { flag: FLAG_ON });
  const r = runChild(ENTRY_PATH, ["coder", w.harnessDir]);
  assert.equal(r.exit, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH"),
  ]);
  assert.equal(r.stderr.includes("DISPATCH_"), false);
});

test("(CLI A-3 포인터 폴더 표지 무시) 실 입구 · 인자 없음 · 포인터가 가리키는 폴더에만 켜짐 표지 -> 종료 0 · NO_TRUSTED_PATH (포인터 폴더는 신뢰 뿌리가 아니다)", () => {
  const w = makeWorld("cli-a3-ptr-");
  writeRound(w);
  const forgedDir = join(w.wt, "forged");
  mkdirSync(forgedDir);
  const forged = join(forgedDir, "ledger.jsonl");
  writeLedger(forged, [receipt({ dispatch_id: "forged-never-dispatched" })]);
  writeFileSync(join(forgedDir, FLAG_NAME), FLAG_ON, "utf8");
  writePointer(w, forged);
  const r = runChild(ENTRY_PATH, ["coder", w.harnessDir]);
  assert.equal(r.exit, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH"),
  ]);
});

// ---- A-2: 검토자 탐침 «세 줄» + 392 를 운영 입구(자식 프로세스 · 명시 경로 · 표지 켜짐)로 ----
// 표지 `{"enabled": true}` 는 «합성 관제실 폴더(ctrl)» 에만 있다. 위조 줄 = 지어낸 dispatch.
const FORGED_DISPATCH = "forged-never-dispatched";
function forgedWorld(prefix, where) {
  const w = makeWorld(prefix);
  writeRound(w);
  setFlag(w, FLAG_ON);
  let ledger = w.ledgerPath;
  if (where === "inside") {
    ledger = join(w.wt, "forged-ledger.jsonl");
  } else if (where === "outside") {
    const elsewhere = join(w.root, "elsewhere");
    mkdirSync(elsewhere);
    ledger = join(elsewhere, "receipts.jsonl");
  }
  // 392(포인터 부재)는 원장 줄이 정상이어도(위조가 아니어도) 포인터가 없으면 거부 대상이다.
  writeLedger(ledger, [
    receipt(where === "absent" ? {} : { dispatch_id: FORGED_DISPATCH }),
  ]);
  if (where !== "absent") writePointer(w, ledger);
  return { w, ledger };
}
for (const [name, where, code] of [
  [
    "탐침 1 포인터 = 정상 자리(ctrl 원장)의 위조 줄",
    "ctrl",
    CODE.LOOKUP_FAILED,
  ],
  [
    "탐침 2 포인터를 워크트리 «안» 위조 원장으로 돌림",
    "inside",
    CODE.POINTER_MISMATCH,
  ],
  [
    "탐침 3 포인터를 워크트리 «밖» 다른 폴더 위조 원장으로 돌림",
    "outside",
    CODE.POINTER_MISMATCH,
  ],
  ["392 포인터 부재(포인터 파일 없음)", "absent", CODE.POINTER_ABSENT],
]) {
  test(`(CLI 켜짐 A-2 ${name}) 실 입구 · 명시 경로 · 표지 켜짐 -> 종료 1 · 표준 오류 ${code} · 켜짐 줄 1개 · 완료 부작용 0`, () => {
    const { w, ledger } = forgedWorld("cli-a2-", where);
    const ctrlBefore = snapshot(w.ctrl);
    const ledgerBefore = readFileSync(ledger);
    const r = runChild(ENTRY_PATH, opArgs(w));
    assert.equal(r.exit, 1, `stdout=${r.stdout} stderr=${r.stderr}`);
    assert.ok(r.stderr.startsWith(`${code} `), r.stderr);
    assert.deepEqual(enforceOnly(r.stdout), [ON_LINE]);
    assertNoCompletionSideEffects(w);
    assert.ok(
      readFileSync(ledger).equals(ledgerBefore),
      "원장 본체 바이트 무변",
    );
    assert.deepEqual(
      Object.keys(snapshot(w.ctrl)).filter((k) => ctrlBefore[k] === undefined),
      where === "absent" ? [] : ["receipts.jsonl.auth-shadow.jsonl"],
      "신뢰 폴더의 새 파일 = 판정 기록 1개뿐(392 는 기록이 워크트리 harnessDir 쪽)",
    );
  });
}

test("(CLI 켜짐 A-2 표지가 위조 원장 옆에만 있으면) 실 입구 · 명시 경로 · ctrl 에는 표지 없음 · 포인터 = 워크트리 안 위조 원장(옆에 켜짐 표지) -> 꺼짐 줄(ABSENT) · 위조 표지가 신뢰 뿌리가 아님을 고정(표지 자리는 신뢰 경로 폴더 뿐)", () => {
  const { w, ledger } = forgedWorld("cli-a2-flagpos-", "inside");
  rmSync(w.flagPath);
  writeFileSync(join(dirname(ledger), FLAG_NAME), FLAG_ON, "utf8");
  const r = runChild(ENTRY_PATH, opArgs(w));
  assert.equal(r.exit, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_ABSENT"),
  ]);
});

for (const [i, fixed] of FIXED_HAND_CORRECTIONS.entries()) {
  test(`(CLI 켜짐 통과 · 손 정정 고정 ${i + 1}) 실 입구 · 명시 경로 · 표지 켜짐 · ${fixed.harness_task_label} -> 종료 0 · 켜짐 줄 1개 (Orca 조회 없이 통과)`, () => {
    const w = makeWorld("cli-hand-");
    writeRound(w, { label: fixed.harness_task_label });
    writeLedger(w.ledgerPath, [
      receipt({
        ...fixed,
        correction: "hand",
        correction_authority: "owner",
        correction_reason: "x",
      }),
    ]);
    writePointer(w, w.ledgerPath);
    setFlag(w, FLAG_ON);
    const r = runChild(ENTRY_PATH, opArgs(w));
    assert.equal(r.exit, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
    assert.deepEqual(enforceOnly(r.stdout), [ON_LINE]);
  });
}

test("(CLI 켜짐 통과 · PM) 실 입구 · 명시 경로 · 표지 켜짐 · PM 소비는 위조 줄이어도 -> 종료 0 · 켜짐 줄 1개(역할 밖)", () => {
  const w = makeWorld("cli-pm-");
  writeRound(w, { prefix: "pm", roleName: "PM" });
  writeLedger(w.ledgerPath, [
    receipt({ role: "pm", dispatch_id: FORGED_DISPATCH }),
  ]);
  writePointer(w, w.ledgerPath);
  setFlag(w, FLAG_ON);
  const r = runChild(ENTRY_PATH, opArgs(w, "pm"));
  assert.equal(r.exit, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
  assert.deepEqual(enforceOnly(r.stdout), [ON_LINE]);
});

// ---- A-1: 인자 오류 = 사용법 오류(소비 0 · 종료 1 · 아무것도 쓰지 않는다) -- 조용히 무시 0 ----
for (const [name, argsFor] of [
  [
    "등호형 --trusted-dispatch-ledger=<경로>",
    (w) => ["coder", w.harnessDir, `${TRUSTED_FLAG}=${w.ledgerPath}`],
  ],
  ["값 빠짐", (w) => ["coder", w.harnessDir, TRUSTED_FLAG]],
  [
    "값 자리에 다른 옵션",
    (w) => ["coder", w.harnessDir, TRUSTED_FLAG, "--other"],
  ],
  ["빈 값", (w) => ["coder", w.harnessDir, TRUSTED_FLAG, ""]],
  [
    "상대 경로",
    (w) => [
      "coder",
      w.harnessDir,
      TRUSTED_FLAG,
      join("ctrl", "receipts.jsonl"),
    ],
  ],
  ["알 수 없는 옵션", (w) => ["coder", w.harnessDir, "--bogus"]],
  ["알 수 없는 위치 인자", (w) => ["coder", w.harnessDir, "extra"]],
  [
    "중복 지정",
    (w) => [
      "coder",
      w.harnessDir,
      TRUSTED_FLAG,
      w.ledgerPath,
      TRUSTED_FLAG,
      w.ledgerPath,
    ],
  ],
  [
    "값 뒤 남는 인자",
    (w) => ["coder", w.harnessDir, TRUSTED_FLAG, w.ledgerPath, "extra"],
  ],
  ["harnessDir 앞에 둠", (w) => ["coder", TRUSTED_FLAG, w.ledgerPath]],
  ["역할 자리에 옵션", (w) => [TRUSTED_FLAG, w.ledgerPath, w.harnessDir]],
]) {
  test(`(CLI A-1 사용법 오류-${name}) 실 입구 -> 종료 1 · 표준 오류 usage · 표준 출력 0 · 소비 0(harnessDir · 원장 폴더 변화 0 · 조용히 무시 0)`, () => {
    const w = normalWorld("cli-usage-", { flag: FLAG_ON });
    const before = { h: snapshot(w.harnessDir), c: snapshot(w.ctrl) };
    const r = runChild(ENTRY_PATH, argsFor(w));
    assert.equal(r.exit, 1, `stdout=${r.stdout} stderr=${r.stderr}`);
    assert.ok(
      r.stderr.startsWith("usage: node scripts/relay/relay-consume.mjs"),
      r.stderr,
    );
    assert.ok(r.stderr.includes("소비 0(사용법 오류)"), r.stderr);
    assert.equal(r.stdout, "", "표준 출력 0(꺼짐/켜짐 줄도 없다)");
    assert.deepEqual(snapshot(w.harnessDir), before.h, "harnessDir 무변");
    assert.deepEqual(snapshot(w.ctrl), before.c, "원장 폴더 무변");
  });
}

test("(CLI 옛 입구) 옛 CLI(relay-handshake.mjs 직접 실행)는 표지를 결선하지 않는다 -- 표지가 켜짐이어도 종료 0 · 켜짐/꺼짐 줄 0", () => {
  const w = normalWorld("cli-old-", { flag: FLAG_ON });
  const r = runChild(OLD_CLI_PATH, ["coder", w.harnessDir]);
  assert.equal(r.exit, 0, r.stderr);
  assert.equal(r.stdout.includes("receipt-auth-enforce:"), false);
});

// ======================================================================================
// 소스 규율: 코어는 파일을 읽지 않는다(I/O 는 입구) · 표지 파일을 만들지 않는다
// ======================================================================================
test("(소스) 진위 차단 구역은 fs · 프로세스 호출이 없고 표지 파일을 쓰지 않는다 · 입구가 읽기 함수를 주입한다", () => {
  const src = readFileSync(HANDSHAKE_SRC, "utf8");
  const begin = src.indexOf("---- HYK-390-auth-enforce-1 «진위 차단»");
  const end = src.indexOf("---- 「진위 차단」 END");
  assert.ok(begin > 0 && end > begin, "구역 표지 두 개");
  const block = src.slice(begin, end).replace(/\/\/[^\n]*/g, "");
  assert.equal(
    /\b(readFileSync|writeFileSync|appendFileSync|existsSync|mkdirSync|rmSync|unlinkSync|spawn|spawnSync|execFileSync|execSync)\s*\(/.test(
      block,
    ),
    false,
    "구역 안 직접 fs/프로세스 호출 0 (주입된 existsFn · readFn 만)",
  );
  const entry = readFileSync(ENTRY_PATH, "utf8").replace(/\/\/[^\n]*/g, "");
  assert.equal(
    /writeFileSync|appendFileSync|mkdirSync|unlinkSync|rmSync/.test(entry),
    false,
    "입구도 표지를 쓰지 않는다",
  );
  assert.match(entry, /existsSync/);
  assert.match(entry, /readFileSync/);
});

test("(소스) 거부 갈래는 완료 부작용 «앞»에서 값을 돌려준다 -- 판정 호출이 runCompletionSideEffects 호출보다 앞선다", () => {
  const src = readFileSync(HANDSHAKE_SRC, "utf8");
  const enforceAt = src.indexOf(
    "const enforceRefusal = judgeReceiptAuthEnforcement(",
  );
  const sideEffectsAt = src.indexOf(
    "const sideEffectVerdict = runCompletionSideEffects(",
  );
  assert.ok(enforceAt > 0 && sideEffectsAt > 0);
  assert.ok(enforceAt < sideEffectsAt);
});

test("(소스 A-1) 표지 자리 · 기준 원장은 «신뢰 경로» 에서만 정한다 -- resolveAuthEnforce 는 포인터 · 원장 경로 해석 · harnessDir 를 쓰지 않고, 대체 폴더(fallbackDir) 키는 코어 · 입구 어디에도 없다", () => {
  const src = readFileSync(HANDSHAKE_SRC, "utf8");
  const start = src.indexOf("function resolveAuthEnforce(");
  const end = src.indexOf("\n}\n", start);
  assert.ok(start > 0 && end > start, "함수 경계");
  const body = src.slice(start, end).replace(/\/\/[^\n]*/g, "");
  assert.equal(
    /resolveDispatchLedgerPath|readDispatchReceiptPointerFile|dispatchLedgerPath|harnessDir/.test(
      body,
    ),
    false,
    "표지 판정 입구가 포인터 · 호출 인자 · harnessDir 에서 표지 자리를 유도하지 않는다",
  );
  const code = (p) =>
    readFileSync(p, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
  assert.equal(/fallbackDir/.test(code(HANDSHAKE_SRC)), false);
  assert.equal(/fallbackDir/.test(code(ENTRY_PATH)), false);
});

test("(ⓒ A-4 명시 경로 + 표지 꺼짐 = 미결선 소비와 같다) 신뢰 경로를 넘겼으나 표지가 없거나 enabled:false 이면 ok · 사유 · 부작용 파일 · 그림자 기록 줄이 입구 미결선 소비와 같다(손 기대값 ok:true · 사유 무변)", () => {
  for (const [name, flag] of [
    ["표지 없음", undefined],
    ["enabled:false", '{"enabled": false}'],
  ]) {
    const base = normalWorld("a4-base-", { flag });
    const wired = normalWorld("a4-wired-", { flag });
    const lookup = () => recordingStub({ ok: true, found: false });
    const a = consume(base, { wire: false, orcaDispatchLookup: lookup() });
    const b = consume(wired, { orcaDispatchLookup: lookup() });
    assert.deepEqual(b.result, a.result, `${name}: 소비 결과 동등`);
    assert.equal(b.result.ok, true);
    assert.equal(b.result.reason, OK_REASON);
    assert.deepEqual(
      Object.keys(snapshot(wired.harnessDir)).sort(),
      Object.keys(snapshot(base.harnessDir)).sort(),
      `${name}: harnessDir 부작용 파일 같음(원장 반납 · 영수증 · 봉투 · rounds/)`,
    );
    assert.deepEqual(
      Object.keys(snapshot(wired.ctrl)).sort(),
      Object.keys(snapshot(base.ctrl)).sort(),
    );
    assert.deepEqual(
      readShadow(wired.ledgerPath + SHADOW_SUFFIX),
      readShadow(base.ledgerPath + SHADOW_SUFFIX),
      `${name}: 그림자 기록 줄 내용 같음(신뢰 경로는 꺼짐일 때 그림자에 전달되지 않는다)`,
    );
  }
});

test("(기본값) 이 저장소는 표지 파일을 만들지 않는다 -- 합성 폴더 밖 어디에도 receipt-auth-enforce.json 이 새로 생기지 않았다(시험 작업 폴더 검사)", () => {
  assert.equal(existsSync(join(HERE, FLAG_NAME)), false);
  assert.equal(existsSync(join(HERE, "..", "relay", FLAG_NAME)), false);
});

// ======================================================================================
// HYK-528 «진위 차단 입구 관문» -- 관제실 자리의 표지가 켜져 있는데 이번 소비에 진위 차단이
// 안 걸려 있으면, 어느 입구로 와도 거부한다. 관제실 자리는 전부 합성 폴더다.
// ======================================================================================
const ROOT_ENV = "RECEIPT_AUTH_ENFORCE_ROOT_DIR";
const ENTRY_CODE = "RECEIPT_AUTH_ENTRY_NOT_ENFORCED";
const WATCH_PATH = join(HERE, "..", "relay", "watch-result.mjs");
const RETRY_COMMAND =
  "node scripts/relay/relay-consume.mjs <역할> <harnessDir> --trusted-dispatch-ledger <절대경로>";

function gateEnv(roomDir, base = envWithoutOrcaUtc()) {
  const env = { ...base };
  delete env[ROOT_ENV];
  if (roomDir !== undefined) env[ROOT_ENV] = roomDir;
  return env;
}
function withRootEnv(roomDir, fn) {
  const previous = process.env[ROOT_ENV];
  process.env[ROOT_ENV] = roomDir;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env[ROOT_ENV];
    else process.env[ROOT_ENV] = previous;
  }
}
function makeRoom(w, flag) {
  const room = join(w.root, "room");
  mkdirSync(room, { recursive: true });
  if (flag === "폴더") mkdirSync(join(room, FLAG_NAME));
  else if (flag !== undefined)
    writeFileSync(join(room, FLAG_NAME), flag, "utf8");
  return room;
}
const ENTRIES = [
  {
    name: "옛 입구",
    args: (w, role) => [OLD_CLI_PATH, role, w.harnessDir],
    refusedExit: 1,
    stderrHead: `${ENTRY_CODE} (HYK-528): `,
  },
  {
    name: "인자 뺀 relay-consume",
    args: (w, role) => [ENTRY_PATH, role, w.harnessDir],
    refusedExit: 1,
    stderrHead: `${ENTRY_CODE} (HYK-528): `,
  },
  {
    name: "watch-result",
    args: (w, role) => [
      WATCH_PATH,
      "--role",
      role,
      "--harness-dir",
      w.harnessDir,
      "--interval-s",
      "1",
      "--max-wait-s",
      "1",
    ],
    refusedExit: 5,
    stderrHead: `WATCH_UNJUDGABLE: ${ENTRY_CODE} (HYK-528): `,
  },
];
function runNode(args, env, extra = {}) {
  const r = spawnSync(process.execPath, args, {
    encoding: "utf8",
    env,
    timeout: 60_000, // 끝없이 도는 입구는 여기서 실패한다.
    ...extra,
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.notEqual(r.status, null, `signal ${r.signal}`);
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}
const shadowCount = (w) =>
  readShadow(w.ledgerPath + SHADOW_SUFFIX).length +
  readShadow(join(w.harnessDir, SHADOW_FALLBACK_NAME)).length;
// 자리 반납 관측: 자식에게 «없는» 입장 원장을 준다 -- 반납을 시도하면 실패해 옛 입구가 종료 3.
const admissionEnv = (w, room) =>
  gateEnv(
    room,
    isolatedChildEnvWithLedger(
      {
        admissionLedgerPath: join(w.root, "admission.json"),
        admissionLockPath: join(w.root, "admission-ledger.lock"),
      },
      {},
      envWithoutOrcaUtc(),
    ),
  );

for (const entry of ENTRIES) {
  test(`(528 ㄱ ${entry.name}) 관제실 자리 표지 켜짐 -> 거부 · 완료 부작용 0(영수증 · 보관 · 자리 반납 · 그림자 줄)`, () => {
    // 대조군: 같은 모양 · 표지 없음 -> 통과하고 부작용이 있다(관측 장치가 헛것이 아님).
    const open = normalWorld("528-a-open-");
    const openRun = runNode(
      entry.args(open, "coder"),
      admissionEnv(open, makeRoom(open)),
    );
    assert.equal(
      openRun.exit,
      entry.name === "watch-result" ? 0 : 3,
      openRun.stderr,
    );
    assert.equal(existsSync(join(open.harnessDir, "rounds")), true);
    assert.ok(shadowCount(open) > 0, "대조군은 그림자 줄을 남긴다");

    const w = normalWorld("528-a-");
    const room = makeRoom(w, FLAG_ON);
    const before = {
      h: snapshot(w.harnessDir),
      c: snapshot(w.ctrl),
      r: snapshot(room),
    };
    const r = runNode(entry.args(w, "coder"), admissionEnv(w, room));
    assert.equal(r.exit, entry.refusedExit, `${r.stdout}${r.stderr}`);
    assert.ok(r.stderr.startsWith(entry.stderrHead), r.stderr);
    assert.ok(r.stderr.includes(RETRY_COMMAND), r.stderr);
    assert.ok(r.stderr.includes("부작용 0"), r.stderr);
    assert.equal(r.stderr.includes("reservation release"), false, r.stderr);
    assertNoCompletionSideEffects(w);
    assert.equal(shadowCount(w), 0, "그림자 줄 0");
    assert.equal(existsSync(join(w.root, "admission.json")), false);
    assert.deepEqual(
      Object.keys(snapshot(w.harnessDir)).filter((k) => !(k in before.h)),
      ["coder-done-first-observation.jsonl"],
    );
    assert.deepEqual(snapshot(w.ctrl), before.c);
    assert.deepEqual(snapshot(room), before.r);
  });
}

test("(528 ㄴ) 옛 입구에서 거부된 라운드를 결과 그대로 신뢰 원장 인자를 준 소비로 다시 부르면 통과한다(주입 조회)", () => {
  const w = normalWorld("528-b-", { flag: FLAG_ON });
  const resultPath = join(w.harnessDir, "coder.md");
  const resultBefore = readFileSync(resultPath);
  const refused = runNode(ENTRIES[0].args(w, "coder"), gateEnv(w.ctrl));
  assert.equal(refused.exit, 1, refused.stderr);
  assert.ok(refused.stderr.startsWith(`${ENTRY_CODE} `), refused.stderr);
  const { result } = withRootEnv(w.ctrl, () =>
    consume(w, { orcaDispatchLookup: recordingStub(found()) }),
  );
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.reason, OK_REASON);
  assert.ok(readFileSync(resultPath).equals(resultBefore));
});

test("(528 ㄷ) 신뢰 원장 인자가 표지 없는 다른 폴더를 가리키면 거부한다(관제실 자리 표지 켜짐)", () => {
  const w = normalWorld("528-c-", { flag: FLAG_ON });
  const elsewhere = join(w.root, "elsewhere");
  mkdirSync(elsewhere);
  const other = join(elsewhere, "receipts.jsonl");
  writeLedger(other, [receipt()]);
  writePointer(w, other);
  const r = runNode(
    [ENTRY_PATH, ...opArgs(w, "coder", other)],
    gateEnv(w.ctrl),
  );
  assert.equal(r.exit, 1, `${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.startsWith(`${ENTRY_CODE} `), r.stderr);
  assert.deepEqual(enforceOnly(r.stdout), [
    offLine("RECEIPT_AUTH_ENFORCE_ABSENT"),
  ]);
  assertNoCompletionSideEffects(w);
  assert.equal(existsSync(other + SHADOW_SUFFIX), false);
});

test("(528 ㄹ) 신뢰 원장 인자 + 그 폴더 표지 켜짐이면 관문은 끼어들지 않는다 -- 통과와 기존 거부 코드 넷이 그대로", () => {
  const run = (name, arrange, response) => {
    const w = normalWorld(name, { flag: FLAG_ON });
    const opts = arrange(w) ?? {};
    return withRootEnv(w.ctrl, () =>
      consume(w, {
        orcaDispatchLookup: recordingStub(response ?? found()),
        ...opts,
      }),
    ).result;
  };
  const passed = run("528-d-ok-", () => {});
  assert.equal(passed.ok, true, passed.reason);
  assert.equal(
    run("528-d-forged-", () => {}, { ok: true, found: false }).state,
    CODE.UNAUTHENTIC,
  );
  assert.equal(
    run("528-d-lookup-", () => {}, { ok: false, reason: "x" }).state,
    CODE.LOOKUP_FAILED,
  );
  assert.equal(
    run("528-d-mismatch-", (w) => {
      writePointer(w, join(w.wt, "my-own-ledger.jsonl"));
    }).state,
    CODE.POINTER_MISMATCH,
  );
  assert.equal(
    run("528-d-absent-", (w) => {
      rmSync(join(w.harnessDir, "dispatch-receipt-path.txt"));
      return { explicitLedger: undefined };
    }).state,
    CODE.POINTER_ABSENT,
  );
});

for (const [name, flag] of [
  ["표지 없음", undefined],
  ["enabled:false", '{"enabled": false}'],
  ["깨진 JSON", "{"],
  ["BOM 붙은 JSON", `\uFEFF${FLAG_ON}`],
  ["폴더", "폴더"],
]) {
  test(`(528 ㅁ ${name}) 관제실 자리 표지가 켜짐이 아니면 세 입구의 종료 코드 · 출력 · 남는 파일 이름이 관문 없는 소비와 같다`, () => {
    for (const entry of ENTRIES) {
      const observe = (roomFlag, useRoom) => {
        const w = normalWorld("528-e-");
        const room = useRoom ? makeRoom(w, roomFlag) : undefined;
        const r = runNode(entry.args(w, "coder"), gateEnv(room));
        const mask = (s) => s.split(w.root).join("<root>");
        return {
          exit: r.exit,
          stdout: mask(r.stdout),
          stderr: mask(r.stderr),
          files: Object.keys(snapshot(w.harnessDir))
            .map((k) => k.replace(/\d{8}T?\d{6,}/g, "<t>"))
            .sort(),
        };
      };
      // 기준 = 환경 값 없음(임시 폴더 라운드라 관문을 건너뛴다).
      const base = observe(undefined, false);
      assert.equal(base.exit, 0, `${entry.name}: ${base.stderr}`);
      assert.deepEqual(observe(flag, true), base, entry.name);
    }
  });
}

for (const [prefix, roleName] of [
  ["pm", "PM"],
  ["verify", "VERIFY"],
]) {
  test(`(528 ㅂ ${roleName}) 옛 입구의 ${roleName} 소비도 거부한다`, () => {
    const w = makeWorld("528-f-");
    writeRound(w, { prefix, roleName });
    writeLedger(w.ledgerPath, [receipt({ role: prefix })]);
    writePointer(w, w.ledgerPath);
    setFlag(w, FLAG_ON);
    const r = runNode(ENTRIES[0].args(w, prefix), gateEnv(w.ctrl));
    assert.equal(r.exit, 1, `${r.stdout}${r.stderr}`);
    assert.ok(r.stderr.startsWith(`${ENTRY_CODE} `), r.stderr);
    assertNoCompletionSideEffects(w);
  });
}

for (const [name, resultText] of [
  ["결과 파일 없음", null],
  ["DONE 없음", `task_id: ${LABEL}\n작업 중\n`],
  ["BLOCKED", `task_id: ${LABEL}\n>>> BLOCKED: 막힘\n`],
]) {
  test(`(528 ㅈ ${name}) 아직 안 끝난 · 멈춘 라운드의 답은 표지가 켜져도 지금과 같다`, () => {
    for (const entry of [ENTRIES[0], ENTRIES[2]]) {
      const observe = (flag) => {
        const w = normalWorld("528-i-");
        const resultPath = join(w.harnessDir, "coder.md");
        if (resultText === null) rmSync(resultPath);
        else writeFileSync(resultPath, resultText, "utf8");
        const r = runNode(entry.args(w, "coder"), gateEnv(makeRoom(w, flag)));
        const mask = (s) => s.split(w.root).join("<root>");
        return {
          exit: r.exit,
          stdout: mask(r.stdout),
          stderr: mask(r.stderr),
        };
      };
      const off = observe(undefined);
      assert.notEqual(off.exit, 0);
      assert.equal(off.stderr.includes(ENTRY_CODE), false);
      assert.deepEqual(observe(FLAG_ON), off, entry.name);
    }
  });
}

// ---- 임시 폴더 예외: 환경 값 없이 · 관제실 상수를 켜진 합성 폴더로 바꾼 복제본 -----------
// 자식의 TEMP · TMP · TMPDIR 를 합성 폴더의 하위로 바꾸므로 «임시 폴더 밖» 라운드도 진짜
// 임시 폴더 안에만 쓴다. 시계는 구동 스크립트의 `now` 로 주입한다.
function makeClone({ withPmGuard = true } = {}) {
  const base = mkdtempSync(join(SCRATCH_ROOT, "528-clone-"));
  for (const dir of ["check", "relay"]) {
    cpSync(join(HERE, "..", dir), join(base, "scripts", dir), {
      recursive: true,
      filter: (src) => !src.endsWith(".test.mjs"),
    });
  }
  const room = join(base, "room");
  mkdirSync(room);
  writeFileSync(join(room, FLAG_NAME), FLAG_ON, "utf8");
  const guard = join(base, "scripts", "check", "pm-guard.mjs");
  if (withPmGuard) {
    const line = /^export const CONTROL_ROOM_ROOT = "[^"]*";$/gm;
    const src = readFileSync(guard, "utf8");
    assert.equal(src.match(line)?.length, 1, "상수 줄 정확히 1개");
    writeFileSync(
      guard,
      src.replace(
        line,
        () => `export const CONTROL_ROOM_ROOT = ${JSON.stringify(room)};`,
      ),
      "utf8",
    );
  } else {
    rmSync(guard);
  }
  writeFileSync(
    join(base, "scripts", "check", "drive-gate.mjs"),
    [
      'import { checkRelayHandshake } from "./relay-handshake.mjs";',
      "const [harnessDir, now] = process.argv.slice(2);",
      'const r = checkRelayHandshake({ role: "coder", harnessDir, now: Number(now) });',
      "process.stdout.write(`\\n${JSON.stringify({ ok: r.ok, state: r.state ?? null })}\\n`);",
      "",
    ].join("\n"),
    "utf8",
  );
  const temp = join(base, "temporary-folder-long-name");
  mkdirSync(temp);
  return { base, room, temp };
}
function roundAt(wt) {
  const harnessDir = join(wt, ".harness");
  mkdirSync(harnessDir, { recursive: true });
  const w = { harnessDir };
  writeRound(w);
  return harnessDir;
}
const cloneEnv = (temp) => ({
  ...gateEnv(undefined),
  TEMP: temp,
  TMP: temp,
  TMPDIR: temp,
});
function drive(clone, harnessDir, temp = clone.temp) {
  const r = runNode(
    [
      join(clone.base, "scripts", "check", "drive-gate.mjs"),
      harnessDir,
      String(NOW_MS),
    ],
    cloneEnv(temp),
  );
  assert.equal(r.exit, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}
const PASSED = { ok: true, state: null };
const REFUSED = { ok: false, state: ENTRY_CODE };
// 8.3 짧은 이름(Windows · 볼륨에서 켜져 있을 때만 다르다). 아니면 받은 값 그대로.
function shortSpelling(path) {
  if (process.platform !== "win32") return path;
  const r = spawnSync(
    "cmd.exe",
    ["/d", "/c", `for %I in ("${path}") do @echo %~sI`],
    { encoding: "utf8", windowsVerbatimArguments: true },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() || path;
}

test("(528 ㅅ 위치) 임시 폴더 안 = 통과 · 밖 = 거부 · 이름 앞부분만 같은 형제 = 거부 · 임시 폴더를 못 풀면 거부", () => {
  const clone = makeClone();
  assert.deepEqual(
    drive(clone, roundAt(join(clone.temp, "inside"))),
    PASSED,
    "안",
  );
  assert.deepEqual(
    drive(clone, roundAt(join(clone.base, "outside"))),
    REFUSED,
    "밖",
  );
  assert.deepEqual(
    drive(clone, roundAt(`${clone.temp}-sibling`)),
    REFUSED,
    "형제",
  );
  assert.deepEqual(
    drive(
      clone,
      roundAt(join(clone.temp, "unresolvable")),
      join(clone.base, "no-such-temp"),
    ),
    REFUSED,
    "못 풂",
  );
  const cli = runNode(
    [
      join(clone.base, "scripts", "check", "relay-handshake.mjs"),
      "coder",
      roundAt(join(clone.base, "outside-cli")),
    ],
    cloneEnv(clone.temp),
  );
  assert.equal(cli.exit, 1, cli.stderr);
  assert.ok(cli.stderr.startsWith(`${ENTRY_CODE} `), cli.stderr);
});

test("(528 ㅅ 다른 드라이브) 임시 폴더와 드라이브가 다른 라운드는 거부한다", () => {
  const clone = makeClone();
  assert.deepEqual(
    drive(clone, roundAt(join(clone.temp, "before"))),
    PASSED,
    "바꾸기 전 = 임시 폴더 안",
  );
  const core = join(clone.base, "scripts", "check", "relay-handshake.mjs");
  const source = readFileSync(core, "utf8");
  // 이 칸은 코어가 임시 폴더를 읽는 식의 «글자» 를 바꿔 끼워 잰다.
  const readsTemp = "realpathSync.native(tmpdir())";
  assert.equal(
    source.split(readsTemp).length,
    2,
    `이 칸은 relay-handshake.mjs 의 글자 \`${readsTemp}\` 1곳을 바꿔 끼워 잰다. 그 식을 뜻이 같게 고쳤으면 이 칸의 readsTemp 글자도 같이 고쳐라`,
  );
  // 윈도우의 `relative` 는 드라이브가 다르면 `..` 가 아니라 절대 경로를 낸다. 글자 경로라
  // 그 드라이브가 없어도 된다(리눅스에서는 상대 경로로 풀려 `..` 비교에서 거부된다).
  const letter = /^q:/i.test(clone.base) ? "R" : "Q";
  const elsewhere = JSON.stringify(`${letter}:\\hyk528-other-drive`);
  writeFileSync(
    core,
    source.replace(readsTemp, () => elsewhere),
    "utf8",
  );
  assert.deepEqual(
    drive(clone, roundAt(join(clone.temp, "after"))),
    REFUSED,
    "다른 드라이브",
  );
});

test("(528 ㅅ 실제 경로) 링크는 실제 위치로 판정한다 · 짧은 이름과 긴 이름이 섞여도 같은 답", (t) => {
  const clone = makeClone();
  const link = (target, path) =>
    symlinkSync(
      target,
      path,
      process.platform === "win32" ? "junction" : "dir",
    );
  const inner = join(clone.temp, "linked-inner");
  roundAt(inner);
  link(inner, join(clone.base, "link-into-temp"));
  assert.deepEqual(
    drive(clone, join(clone.base, "link-into-temp", ".harness")),
    PASSED,
    "밖의 링크 -> 안",
  );
  const outer = join(clone.base, "linked-outer");
  roundAt(outer);
  link(outer, join(clone.temp, "link-out-of-temp"));
  assert.deepEqual(
    drive(clone, join(clone.temp, "link-out-of-temp", ".harness")),
    REFUSED,
    "안의 링크 -> 밖",
  );
  const shortTemp = shortSpelling(clone.temp);
  t.diagnostic(`짧은 이름이 긴 이름과 다름: ${shortTemp !== clone.temp}`);
  const longRound = roundAt(join(clone.temp, "spelled-long-name"));
  assert.deepEqual(drive(clone, longRound, shortTemp), PASSED, "TEMP 만 짧음");
  const second = roundAt(join(clone.temp, "spelled-long-name-2"));
  assert.deepEqual(
    drive(clone, shortSpelling(second)),
    PASSED,
    "라운드만 짧음",
  );
});

test("(528 ㅇ) pm-guard 가 없는 복제본 = 관문 없음(로드가 깨지지 않는다) -- 옛 입구 · watch-result", () => {
  const clone = makeClone({ withPmGuard: false });
  const old = runNode(
    [
      join(clone.base, "scripts", "check", "relay-handshake.mjs"),
      "coder",
      roundAt(join(clone.base, "outside-old")),
    ],
    cloneEnv(clone.temp),
  );
  assert.equal(old.exit, 0, old.stderr);
  const watch = runNode(
    [
      join(clone.base, "scripts", "relay", "watch-result.mjs"),
      "--role",
      "coder",
      "--harness-dir",
      roundAt(join(clone.base, "outside-watch")),
      "--interval-s",
      "1",
      "--max-wait-s",
      "1",
    ],
    cloneEnv(clone.temp),
  );
  assert.equal(watch.exit, 0, watch.stderr);
});

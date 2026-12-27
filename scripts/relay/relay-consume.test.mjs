// HYK-390-auth-shadow-2 (판정 2026-11-17 17:05 ④ · 21:04 ③): 새 relay 쪽 소비
// 입구(relay-consume.mjs)의 시험.
//
// 입구가 하는 일은 둘뿐이다: ⑴ 실 Orca 조회(createDispatchAuthLookup)를 그림자
// 기본값으로 «결선» ⑵ 지금 CLI 와 같은 소비 함수(runRelayHandshakeCli)를 부른다.
// 그래서 이 시험은 ⓐ 결선된 조회가 소비(checkRelayHandshake 프로덕션 진입점)
// 안에서 판정 값으로 남는지(진짜 · 위조 의심 · 조회 실패 각 1건) ⓑ 새 입구와 옛
// CLI 의 종료 코드 · 표준 출력 · 표준 오류가 같은 합성 입력에서 같은지 ⓒ 조회가
// 던지거나 · 시간 초과이거나 · 비동기여도 소비 결과가 무변인지를 본다.
//
// 모두 합성 원장(mkdtemp) + 주입 spawnSyncFn(실 orca 0). 자식 프로세스를 띄우는
// 시험도 PATH 에서 orca 가 있는 디렉터리를 뺀 환경으로 띄운다 -- 실 orca 실행 0.
// ⛔`import()` 는 «시험 안에서만» 쓴다(입구가 없는 base 위에서 시험마다 따로
// 빨갛게 되도록 · 입구 소스 자체의 동적 import 금지는 소스 스캔 시험이 고정).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  checkRelayHandshake,
  configureAuthShadowDefaults,
  configureReceiptAuthEnforceDefaults,
  AUTH_SHADOW_DEFAULT_TIMEOUT_MS,
} from "../check/relay-handshake.mjs";
import { isolatedChildEnv } from "../check/admission-ledger-env-isolation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRY_PATH = join(HERE, "relay-consume.mjs");
const OLD_CLI_PATH = join(HERE, "..", "check", "relay-handshake.mjs");
const SHADOW_SUFFIX = ".auth-shadow.jsonl";

const SCRATCH_ROOT = mkdtempSync(join(tmpdir(), "hyk390-consume-"));
after(() => rmSync(SCRATCH_ROOT, { recursive: true, force: true }));

const LABEL = "HYK-390-C";
const RUNTIME_ID = "task_cccccccccccc";
const DISPATCH_ID = "ctx_consume_1";
const PANE =
  "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222";
const NOW_MS = Date.now();
const DROPPED_MS = Math.floor((NOW_MS - 30 * 60 * 1000) / 1000) * 1000;
const DONE_MS = Math.floor((NOW_MS - 10 * 60 * 1000) / 1000) * 1000;

function kst(ms, withSeconds) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const p2 = (n) => String(n).padStart(2, "0");
  const base = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(
    d.getUTCDate(),
  )} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  return withSeconds ? `${base}:${p2(d.getUTCSeconds())} KST` : `${base} KST`;
}

// 합성 «좌석 워크트리»: <wt>/.harness = harnessDir, 원장은 워크트리 밖 ctrl/.
function makeWorld(prefix, { doneLabel = LABEL } = {}) {
  const root = mkdtempSync(join(SCRATCH_ROOT, prefix));
  const harnessDir = join(root, "wt", ".harness");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(join(root, "ctrl"), { recursive: true });
  const ledgerPath = join(root, "ctrl", "receipts.jsonl");
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${LABEL}\ndropped_at: ${kst(DROPPED_MS, false)}\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "coder.md"),
    `task_id: ${doneLabel}\ndispatch_verified: yes\ntask_id_from_dispatch: ${RUNTIME_ID}\npane_match: ${PANE} == ${PANE} ? 일치\n\n>>> DONE: CODER @ ${kst(DONE_MS, true)}\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
  writeFileSync(
    ledgerPath,
    `${JSON.stringify({
      recorded_at: new Date(DROPPED_MS + 60_000).toISOString(),
      runtime_task_id: RUNTIME_ID,
      dispatch_id: DISPATCH_ID,
      assignee_pane_key: PANE,
      dispatch_timestamp_utc: new Date(DROPPED_MS).toISOString(),
      dispatch_timestamp_source: "response.dispatched_at",
      role: "coder",
      harness_task_label: LABEL,
    })}\n`,
    "utf8",
  );
  writeFileSync(join(harnessDir, "dispatch-receipt-path.txt"), ledgerPath);
  return { root, harnessDir, ledgerPath };
}

function readShadow(ledgerPath) {
  const p = ledgerPath + SHADOW_SUFFIX;
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

// dispatch-show 응답을 흉내 내는 주입 spawnSync(실 orca 0).
function fakeSpawnSync(stdoutObject, calls = []) {
  return (cmd, argv, opts) => {
    calls.push({ cmd, argv, opts });
    return {
      status: 0,
      signal: null,
      stdout: JSON.stringify(stdoutObject),
      stderr: "",
    };
  };
}
const showOk = (over = {}) => ({
  ok: true,
  result: {
    dispatch: {
      id: DISPATCH_ID,
      task_id: RUNTIME_ID,
      assignee_pane_key: PANE,
      status: "dispatched",
      ...over,
    },
  },
});

function consumeInProcess(w) {
  return checkRelayHandshake({
    role: "coder",
    harnessDir: w.harnessDir,
    now: NOW_MS,
    dispatchLedgerPath: w.ledgerPath,
  });
}

// 입구가 결선한 기본값을 시험 뒤 되돌린다(다른 시험에 새지 않게).
async function withWiring(spawnSyncFn, body) {
  const mod = await import("./relay-consume.mjs");
  const previous = mod.wireAuthShadowLookup({ spawnSyncFn });
  try {
    return await body(mod);
  } finally {
    configureAuthShadowDefaults(previous);
  }
}

// --------------------------------------------------------------------------
// ⓐ 결선: 입구가 조회를 이으면 그림자 기록이 «진짜 · 위조 의심 · 조회 실패»
// 판정으로 남고(lookup_not_wired 아님), 소비 결과는 미결선 소비와 같다.
// --------------------------------------------------------------------------
test("(결선-진짜) 입구가 조회를 이으면 정상 줄 -> AUTHENTIC · dispatch-show 읽기 전용 1회 · 소비 무변", async () => {
  const w = makeWorld("wire-ok-");
  const unwired = consumeInProcess(w);
  const calls = [];
  const wired = await withWiring(fakeSpawnSync(showOk(), calls), () =>
    consumeInProcess(w),
  );
  assert.equal(wired.ok, true);
  assert.deepEqual(wired, unwired, "결선 있음/없음 소비 결과 동등");
  const rows = readShadow(w.ledgerPath);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].evidence.lookup_failure, "lookup_not_wired");
  assert.equal(rows[1].verdict, "AUTHENTIC");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "orca");
  assert.deepEqual(calls[0].argv, [
    "orchestration",
    "dispatch-show",
    "--task",
    RUNTIME_ID,
    "--preamble",
    "--json",
  ]);
});

test("(결선-위조) 입구가 조회를 이으면 Orca 에 없는 dispatch -> DISPATCH_RECORD_UNAUTHENTIC · 소비 무변", async () => {
  const w = makeWorld("wire-forged-");
  const unwired = consumeInProcess(w);
  const wired = await withWiring(
    fakeSpawnSync({ ok: true, result: { dispatch: null } }),
    () => consumeInProcess(w),
  );
  assert.equal(wired.ok, true);
  assert.deepEqual(wired, unwired);
  const last = readShadow(w.ledgerPath).at(-1);
  assert.equal(last.verdict, "DISPATCH_RECORD_UNAUTHENTIC");
  assert.deepEqual(last.mismatch_keys, ["dispatch_id"]);
});

test("(결선-조회실패) 입구가 조회를 이어도 Orca 가 못 답하면 DISPATCH_AUTH_LOOKUP_FAILED(lookup_not_wired 가 아님) · 소비 무변", async () => {
  const w = makeWorld("wire-fail-");
  const unwired = consumeInProcess(w);
  const wired = await withWiring(
    fakeSpawnSync({ ok: false, reason: "runtime unavailable" }),
    () => consumeInProcess(w),
  );
  assert.deepEqual(wired, unwired);
  const last = readShadow(w.ledgerPath).at(-1);
  assert.equal(last.verdict, "DISPATCH_AUTH_LOOKUP_FAILED");
  assert.notEqual(last.evidence.lookup_failure, "lookup_not_wired");
});

// --------------------------------------------------------------------------
// ⓒ 조회가 던지거나 · 시간 초과이거나 · 비동기여도 소비 결과 무변(시험 고정)
// --------------------------------------------------------------------------
for (const [name, spawnSyncFn, failure] of [
  [
    "spawn 이 예외를 던진다",
    () => {
      throw new Error("spawn orca ENOENT");
    },
    "not_ok",
  ],
  [
    "spawnSync 시한 초과(ETIMEDOUT 오류 반환)",
    () => ({
      status: null,
      signal: "SIGTERM",
      error: Object.assign(new Error("spawnSync orca ETIMEDOUT"), {
        code: "ETIMEDOUT",
      }),
    }),
    "timeout",
  ],
]) {
  test(`(무변) 입구의 조회가 ${name} -> 소비 결과 무변 · 프로세스 안 죽음 · 조회 실패 기록`, async () => {
    const w = makeWorld("inv-");
    const unwired = consumeInProcess(w);
    const wired = await withWiring(spawnSyncFn, () => consumeInProcess(w));
    assert.equal(wired.ok, true);
    assert.deepEqual(wired, unwired);
    const last = readShadow(w.ledgerPath).at(-1);
    assert.equal(last.verdict, "DISPATCH_AUTH_LOOKUP_FAILED");
    assert.equal(last.evidence.lookup_failure, failure);
  });
}

// --------------------------------------------------------------------------
// 조회 대기 상한 = 값 하나(소비 쪽 상수). 입구가 실 조회의 spawn 시한에도
// «같은 값»을 건다(어댑터의 별도 기본값이 아니라).
// --------------------------------------------------------------------------
test("(상한) 입구의 조회는 spawn 시한에 AUTH_SHADOW_DEFAULT_TIMEOUT_MS(10000) 를 건다 -- 값이 한 곳", async () => {
  const w = makeWorld("cap-");
  const calls = [];
  await withWiring(fakeSpawnSync(showOk(), calls), () => consumeInProcess(w));
  assert.equal(AUTH_SHADOW_DEFAULT_TIMEOUT_MS, 10_000);
  assert.equal(calls[0].opts.timeout, AUTH_SHADOW_DEFAULT_TIMEOUT_MS);
});

// --------------------------------------------------------------------------
// ⓑ 옛 CLI 와 새 입구: 같은 합성 입력 -> 종료 코드 · 표준 출력 · 표준 오류 동등.
// 자식은 PATH 에서 orca 를 뺀 환경 -> 실 orca 0 (조회는 «못 답함»으로 끝난다).
// --------------------------------------------------------------------------
function envWithoutOrca() {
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
  return isolatedChildEnv({ [pathKey]: kept.join(delimiter) }, base);
}

function runChild(scriptPath, args) {
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    env: envWithoutOrca(),
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.notEqual(r.status, null, `signal ${r.signal}`);
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

const scrub = (text, root) => text.split(root).join("<ROOT>");

// HYK-390-auth-enforce-1: 새 입구는 소비마다 «진위 차단 꺼짐(사유 토큰)» 한 줄을 표준
// 출력에 «더» 찍는다(꺼진 채 조용히 지나가지 않게). 아래 «입구 = 옛 CLI» 동등 칸의 뜻은
// 그대로다 -- 그 줄 «한 줄»을 빼면 표준 출력이 옛 CLI 와 같다(줄 1개 추가 뜻의 고침만).
// 옛 단언: 입구 표준 출력 == 옛 CLI 표준 출력. 새 단언: (입구 표준 출력 - 표지 줄 1개)
// == 옛 CLI 표준 출력 · 표지 줄은 정확히 `expectLine`(0 또는 1)개.
const ENFORCE_OFF_LINE_RE =
  /^receipt-auth-enforce: 진위 차단 꺼짐\(RECEIPT_AUTH_ENFORCE_[A-Z_]+\) -- 표지 receipt-auth-enforce\.json\(HYK-390\/HYK-392\)\r?\n/gm;
function stripEnforceLine(stdout, expectLine = 1) {
  const found = stdout.match(ENFORCE_OFF_LINE_RE) ?? [];
  assert.equal(found.length, expectLine, `표지 줄 개수 ${expectLine}`);
  return stdout.replace(ENFORCE_OFF_LINE_RE, "");
}

test("(입구=옛CLI) 정상 소비: 종료 코드 · 표준 출력(표지 줄 1개 제외) · 표준 오류가 같고, 그림자 기록만 달라진다(옛 = lookup_not_wired · 새 = 조회 시도)", () => {
  const oldW = makeWorld("cli-old-");
  const newW = makeWorld("cli-new-");
  const oldRun = runChild(OLD_CLI_PATH, ["coder", oldW.harnessDir]);
  const newRun = runChild(ENTRY_PATH, ["coder", newW.harnessDir]);
  assert.equal(oldRun.exit, 0, oldRun.stderr);
  assert.equal(newRun.exit, oldRun.exit);
  assert.equal(
    scrub(stripEnforceLine(newRun.stdout), newW.root),
    scrub(oldRun.stdout, oldW.root),
  );
  assert.equal(
    scrub(newRun.stderr, newW.root),
    scrub(oldRun.stderr, oldW.root),
  );
  const oldRow = readShadow(oldW.ledgerPath).at(-1);
  const newRow = readShadow(newW.ledgerPath).at(-1);
  assert.equal(oldRow.evidence.lookup_failure, "lookup_not_wired");
  assert.equal(newRow.verdict, "DISPATCH_AUTH_LOOKUP_FAILED");
  assert.notEqual(newRow.evidence.lookup_failure, "lookup_not_wired");
});

for (const [name, argvFor, setup, expectLine] of [
  ["인자 없음(사용법)", () => [], () => {}, 0],
  ["모르는 역할", () => ["nobody"], () => {}, 0],
  [
    "라운드 거부(task_id 불일치 -> 종료 코드 1 · 거부 사유 stderr)",
    (w) => ["coder", w.harnessDir],
    (w) =>
      writeFileSync(
        join(w.harnessDir, "coder.md"),
        "task_id: HYK-OTHER\n\n>>> DONE: CODER @ 2026-01-01 00:00:00 KST\n",
        "utf8",
      ),
    1,
  ],
  [
    "task 파일 없음",
    (w) => ["coder", join(w.root, "nowhere", ".harness")],
    () => {},
    1,
  ],
]) {
  test(`(입구=옛CLI) ${name}: 종료 코드 · 표준 출력(표지 줄 ${expectLine}개 제외) · 표준 오류 동등`, () => {
    const w = makeWorld("cli-rej-");
    setup(w);
    const oldRun = runChild(OLD_CLI_PATH, argvFor(w));
    const newRun = runChild(ENTRY_PATH, argvFor(w));
    assert.equal(newRun.exit, oldRun.exit);
    assert.notEqual(oldRun.exit, 0, "거부/사용법 경로가 실제로 거부했다");
    assert.equal(
      scrub(stripEnforceLine(newRun.stdout, expectLine), w.root),
      scrub(oldRun.stdout, w.root),
    );
    assert.equal(scrub(newRun.stderr, w.root), scrub(oldRun.stderr, w.root));
  });
}

// --------------------------------------------------------------------------
// 입구 소스 규율: 소비 함수를 «복사하지 않고 불러야» 한다 · orca 를 직접
// 실행하지 않는다(G9) · 동적 import 로 경계를 피하지 않는다 · 한 줄 의미.
// --------------------------------------------------------------------------
test("(소스) 입구는 export 된 소비 함수를 부르고 orca 직접 실행 · 동적 import · 판정 복사를 하지 않는다", () => {
  const src = readFileSync(ENTRY_PATH, "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.match(code, /runRelayHandshakeCli\s*\(/, "소비 함수 호출");
  assert.match(code, /configureAuthShadowDefaults\s*\(/, "결선 호출");
  assert.match(code, /createDispatchAuthLookup\s*\(/, "실 조회 생성");
  assert.equal(/\bimport\s*\(/.test(code), false, "동적 import 0");
  assert.equal(
    /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(/.test(code),
    false,
    "입구 자신은 프로세스를 띄우지 않는다(어댑터의 execFn 만)",
  );
  assert.equal(/["'`]orca["'`]/.test(code), false, "orca 리터럴 0");
  // HYK-390-auth-enforce-2: 사용법 오류(소비 0)를 `process.exitCode = 1` 로 끝내려고 «종료 호출»
  // `process.exit(` 만 막는 꼴로 좁혔다(옛: `process\.exit` 접두 전체). 옛 CLI 의 종료 호출 ·
  // argv[2] · argv[3] 읽기 · 소비 함수(checkRelayHandshake) 복사 금지는 그대로다.
  assert.equal(
    /checkRelayHandshake|process\.exit\s*\(|process\.argv\[[23]\]/.test(code),
    false,
    "CLI 본문(인자 해석 · 종료 코드)을 복사하지 않는다",
  );
});

test("(소스) 입구를 import 만 해서는 아무것도 실행되지 않는다(직접 실행일 때만 소비)", async () => {
  const mod = await import("./relay-consume.mjs");
  assert.equal(typeof mod.runRelayConsume, "function");
  assert.equal(typeof mod.wireAuthShadowLookup, "function");
  assert.equal(typeof mod.wireReceiptAuthEnforce, "function");
  assert.equal(typeof mod.parseRelayConsumeArgs, "function");
});

// --------------------------------------------------------------------------
// HYK-390-auth-enforce-1: 입구의 표지 결선(wireReceiptAuthEnforce). 새 칸 -- 위 칸들의
// 뜻은 그대로다. 합성 원장 폴더의 표지 파일만 읽는다(실 표지 0).
// --------------------------------------------------------------------------
test("(표지 결선) wireReceiptAuthEnforce 가 이은 판정은 «신뢰 원장 경로의 폴더 표지»만 읽는다 -- 없음 = 꺼짐 · {enabled:true} = 켜짐 · 이전 기본값을 돌려준다", async () => {
  const mod = await import("./relay-consume.mjs");
  const w = makeWorld("enforce-wire-");
  const previous = mod.wireReceiptAuthEnforce({
    trustedLedgerPath: w.ledgerPath,
  });
  try {
    const first = await consumeWithCapture(w);
    assert.equal(first.ok, true);
    assert.deepEqual(first.lines, [
      "receipt-auth-enforce: 진위 차단 꺼짐(RECEIPT_AUTH_ENFORCE_ABSENT) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)",
    ]);
    writeFileSync(
      join(dirname(w.ledgerPath), "receipt-auth-enforce.json"),
      '{"enabled": true}',
      "utf8",
    );
    const second = await consumeWithCapture(w);
    assert.deepEqual(second.lines, [
      "receipt-auth-enforce: 진위 차단 켜짐(RECEIPT_AUTH_ENFORCE_ENABLED) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)",
    ]);
    // 켜짐 + 조회 미결선(이 칸은 그림자 조회를 안 이었다) = 조회 실패 -> 거부.
    assert.equal(second.ok, false);
    assert.match(second.reason, /^DISPATCH_AUTH_LOOKUP_FAILED /);
  } finally {
    configureReceiptAuthEnforceDefaults(previous);
  }
  assert.deepEqual(
    Object.keys(previous),
    [],
    "결선 전 기본값은 빈 객체(미결선 = 꺼짐)",
  );
});

async function consumeWithCapture(w) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    const res = consumeInProcess(w);
    return {
      ok: res.ok,
      reason: res.reason,
      lines: lines.filter((l) => l.startsWith("receipt-auth-enforce:")),
    };
  } finally {
    console.log = original;
  }
}

// --------------------------------------------------------------------------
// HYK-390-auth-enforce-2: 입구의 «명시 인자 해석»(parseRelayConsumeArgs) · 신뢰 경로 결선.
// --------------------------------------------------------------------------
const FLAG = "--trusted-dispatch-ledger";
const ABS = join(tmpdir(), "x", "receipts.jsonl");
test("(인자 해석) 명시 원장 경로 인자: 정상 모양만 받고 그 밖(등호형 · 값 빠짐 · 상대 경로 · 알 수 없음 · 중복 · 자리 오류)은 전부 사용법 오류 -- 조용히 무시 0", async () => {
  const { parseRelayConsumeArgs } = await import("./relay-consume.mjs");
  const parse = (...a) => parseRelayConsumeArgs(["node", "x", ...a]);
  assert.deepEqual(parse(), { ok: true }, "인자 없음은 옛 CLI 사용법에 맡김");
  assert.deepEqual(parse("coder"), { ok: true });
  assert.deepEqual(parse("coder", "H"), { ok: true });
  assert.deepEqual(parse("coder", "H", FLAG, ABS), {
    ok: true,
    trustedLedgerPath: ABS,
  });
  for (const bad of [
    ["coder", "H", `${FLAG}=${ABS}`],
    ["coder", "H", FLAG],
    ["coder", "H", FLAG, ""],
    ["coder", "H", FLAG, "--other"],
    ["coder", "H", FLAG, join("rel", "receipts.jsonl")],
    ["coder", "H", "--bogus"],
    ["coder", "H", "extra"],
    ["coder", "H", FLAG, ABS, FLAG, ABS],
    ["coder", "H", FLAG, ABS, "extra"],
    ["coder", FLAG, ABS],
    ["coder", FLAG],
    [FLAG, ABS, "H"],
  ]) {
    const got = parse(...bad);
    assert.equal(got.ok, false, `사용법 오류여야 함: ${bad.join(" ")}`);
    assert.equal(typeof got.reason, "string");
    assert.ok(got.reason.length > 0);
  }
});

// 운영 호출 모양(코어에 dispatchLedgerPath 를 안 넘김 -- CLI 와 같다)으로 «실제 입구 결선 함수»
// 를 써서 소비한다. Orca 는 주입 spawnSync(실 orca 0).
async function consumeAsOperational(w, { trustedLedgerPath, spawnSyncFn }) {
  const mod = await import("./relay-consume.mjs");
  const prevShadow = mod.wireAuthShadowLookup({ spawnSyncFn });
  const prevEnforce = mod.wireReceiptAuthEnforce({ trustedLedgerPath });
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: w.harnessDir,
      now: NOW_MS,
    });
    return {
      result,
      lines: lines.filter((l) => l.startsWith("receipt-auth-enforce:")),
    };
  } finally {
    console.log = original;
    configureAuthShadowDefaults(prevShadow);
    configureReceiptAuthEnforceDefaults(prevEnforce);
  }
}
const ledgerLine = (over = {}) =>
  `${JSON.stringify({
    recorded_at: new Date(DROPPED_MS + 60_000).toISOString(),
    runtime_task_id: RUNTIME_ID,
    dispatch_id: DISPATCH_ID,
    assignee_pane_key: PANE,
    dispatch_timestamp_utc: new Date(DROPPED_MS).toISOString(),
    dispatch_timestamp_source: "response.dispatched_at",
    role: "coder",
    harness_task_label: LABEL,
    ...over,
  })}\n`;
const ON =
  "receipt-auth-enforce: 진위 차단 켜짐(RECEIPT_AUTH_ENFORCE_ENABLED) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)";
const NOT_FOUND = fakeSpawnSync({ ok: true, result: { dispatch: null } });

for (const [name, where, state] of [
  ["탐침 1 포인터 = 정상 자리 위조 줄", "ctrl", "DISPATCH_RECORD_UNAUTHENTIC"],
  [
    "탐침 2 포인터 = 워크트리 안 위조 원장",
    "inside",
    "DISPATCH_LEDGER_POINTER_MISMATCH",
  ],
  [
    "탐침 3 포인터 = 워크트리 밖 다른 폴더 위조 원장",
    "outside",
    "DISPATCH_LEDGER_POINTER_MISMATCH",
  ],
  ["392 포인터 파일 없음", "absent", "DISPATCH_LEDGER_POINTER_ABSENT"],
]) {
  test(`(입구 결선 · 켜짐 A-2 ${name}) 입구의 실제 결선 함수 + 명시 경로 + 표지 켜짐 -> ok:false · ${state}`, async () => {
    const w = makeWorld("op-");
    writeFileSync(
      join(dirname(w.ledgerPath), "receipt-auth-enforce.json"),
      '{"enabled": true}',
      "utf8",
    );
    let ledger = w.ledgerPath;
    if (where === "inside")
      ledger = join(dirname(w.harnessDir), "forged.jsonl");
    if (where === "outside") {
      mkdirSync(join(w.root, "elsewhere"));
      ledger = join(w.root, "elsewhere", "receipts.jsonl");
    }
    writeFileSync(ledger, ledgerLine({ dispatch_id: "forged" }), "utf8");
    if (where === "absent") {
      rmSync(join(w.harnessDir, "dispatch-receipt-path.txt"));
    } else {
      writeFileSync(join(w.harnessDir, "dispatch-receipt-path.txt"), ledger);
    }
    const out = await consumeAsOperational(w, {
      trustedLedgerPath: w.ledgerPath,
      spawnSyncFn: NOT_FOUND,
    });
    assert.equal(out.result.ok, false, out.result.reason);
    assert.equal(out.result.state, state);
    assert.deepEqual(out.lines, [ON]);
    assert.equal(existsSync(join(w.harnessDir, "rounds")), false, "부작용 0");
  });
}

test("(입구 결선 · 켜짐 정상) 포인터 = 명시 경로 · 일치하는 Orca 응답 -> ok:true · 켜짐 줄 1개", async () => {
  const w = makeWorld("op-ok-");
  writeFileSync(
    join(dirname(w.ledgerPath), "receipt-auth-enforce.json"),
    '{"enabled": true}',
    "utf8",
  );
  const out = await consumeAsOperational(w, {
    trustedLedgerPath: w.ledgerPath,
    spawnSyncFn: fakeSpawnSync(showOk()),
  });
  assert.equal(out.result.ok, true, out.result.reason);
  assert.deepEqual(out.lines, [ON]);
});

test("(입구 결선 · A-3 명시 경로 없음) 입구가 신뢰 경로 없이 결선되면 표지가 켜짐이어도 꺼짐 줄 NO_TRUSTED_PATH · 위조 줄 통과(기록만)", async () => {
  const w = makeWorld("op-notrusted-");
  writeFileSync(
    join(dirname(w.ledgerPath), "receipt-auth-enforce.json"),
    '{"enabled": true}',
    "utf8",
  );
  writeFileSync(w.ledgerPath, ledgerLine({ dispatch_id: "forged" }), "utf8");
  const out = await consumeAsOperational(w, {
    trustedLedgerPath: undefined,
    spawnSyncFn: NOT_FOUND,
  });
  assert.equal(out.result.ok, true, out.result.reason);
  assert.deepEqual(out.lines, [
    "receipt-auth-enforce: 진위 차단 꺼짐(RECEIPT_AUTH_ENFORCE_NO_TRUSTED_PATH) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)",
  ]);
});

// --------------------------------------------------------------------------
// HYK-528 본문 라벨 설정(`receipt-label-enforce.json`): 입구의 실제 결선 함수 + 실제
// 어댑터(주입 spawnSync 가 preamble 을 답한다). 합성 원장 폴더만.
// --------------------------------------------------------------------------
const AUTH_FLAG = "receipt-auth-enforce.json";
const LABEL_FLAG = "receipt-label-enforce.json";
const OFF_ABSENT =
  "receipt-auth-enforce: 진위 차단 꺼짐(RECEIPT_AUTH_ENFORCE_ABSENT) -- 표지 receipt-auth-enforce.json(HYK-390/HYK-392)";
const LABEL_ON =
  "receipt-label-enforce: 본문 라벨 차단 켜짐(RECEIPT_AUTH_ENFORCE_ENABLED) -- 설정 receipt-label-enforce.json(HYK-528)";
const showWithFirstWord = (word, over = {}) => ({
  ok: true,
  result: {
    ...showOk(over).result,
    ...(word === null
      ? {}
      : { preamble: `머리말\n=== TASK ===\n${word}: harness CODER` }),
  },
});
const putFlag = (w, name, text = '{"enabled": true}') =>
  writeFileSync(join(dirname(w.ledgerPath), name), text, "utf8");

async function consumeWithLabel(w, stdoutObject) {
  const mod = await import("./relay-consume.mjs");
  const prevShadow = mod.wireAuthShadowLookup({
    spawnSyncFn: fakeSpawnSync(stdoutObject),
  });
  const prevEnforce = mod.wireReceiptAuthEnforce({
    trustedLedgerPath: w.ledgerPath,
  });
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: w.harnessDir,
      now: NOW_MS,
    });
    return {
      result,
      lines: lines.filter((l) => /^receipt-(auth|label)-enforce:/.test(l)),
    };
  } finally {
    console.log = original;
    configureAuthShadowDefaults(prevShadow);
    configureReceiptAuthEnforceDefaults(prevEnforce);
  }
}

const WORDS = { same: LABEL, different: "HYK-390-other", unreadable: null };
for (const marker of [false, true]) {
  for (const setting of [false, true]) {
    for (const [check, word] of Object.entries(WORDS)) {
      const refused = marker && setting && check === "different";
      test(`(HYK-528 설정 표) 표지 ${marker ? "켜짐" : "꺼짐"} · 설정 ${setting ? "켜짐" : "꺼짐"} · ${check} -> ${refused ? "거부" : "통과"}`, async () => {
        const w = makeWorld("label-table-");
        if (marker) putFlag(w, AUTH_FLAG);
        if (setting) putFlag(w, LABEL_FLAG);
        const out = await consumeWithLabel(w, showWithFirstWord(word));
        const row = readShadow(w.ledgerPath).at(-1);
        assert.equal(row.verdict, "AUTHENTIC");
        assert.equal(row.evidence.label_check, check);
        assert.deepEqual(row.mismatch_keys, []);
        const expected = marker
          ? [ON, ...(setting ? [LABEL_ON] : [])]
          : [OFF_ABSENT];
        assert.deepEqual(out.lines, expected);
        assert.equal(out.result.ok, !refused, out.result.reason);
        if (!refused) {
          assert.equal(out.result.reason, `relay handshake ok for ${LABEL}`);
          return;
        }
        assert.equal(out.result.state, "DISPATCH_TASK_LABEL_MISMATCH");
        assert.match(out.result.reason, /^DISPATCH_TASK_LABEL_MISMATCH /);
        assert.equal(out.result.reason.includes(word), false, "첫 낱말 0");
        assert.equal(existsSync(join(w.harnessDir, "rounds")), false);
        assert.equal(
          existsSync(`${w.ledgerPath}.caller-shadow.jsonl`),
          false,
          "부작용 0",
        );
      });
    }
  }
}

for (const [name, text] of [
  ["빈 파일", ""],
  ["깨진 JSON", "{"],
  ["배열", '[{"enabled": true}]'],
  ["문자열", '"true"'],
  ["숫자", "1"],
  ["null", "null"],
  ["true", "true"],
  ["키 없음", "{}"],
  ["enabled false", '{"enabled": false}'],
  ['enabled "true"', '{"enabled": "true"}'],
  ["enabled 1", '{"enabled": 1}'],
]) {
  test(`(HYK-528 설정 깨진 꼴-${name}) = 꺼짐: different 여도 통과 · 설정 줄 0`, async () => {
    const w = makeWorld("label-broken-");
    putFlag(w, AUTH_FLAG);
    putFlag(w, LABEL_FLAG, text);
    const out = await consumeWithLabel(w, showWithFirstWord("HYK-390-other"));
    assert.equal(out.result.ok, true, out.result.reason);
    assert.deepEqual(out.lines, [ON]);
  });
}

test("(HYK-528 설정 폴더) 설정 자리가 폴더여도 꺼짐", async () => {
  const w = makeWorld("label-dir-");
  putFlag(w, AUTH_FLAG);
  mkdirSync(join(dirname(w.ledgerPath), LABEL_FLAG));
  const out = await consumeWithLabel(w, showWithFirstWord("HYK-390-other"));
  assert.equal(out.result.ok, true, out.result.reason);
  assert.deepEqual(out.lines, [ON]);
});

test("(HYK-528 차례) 진위 거부가 먼저 · 설정 꺼짐의 진위 거부 글은 옛 label_check 그대로, 켜짐이면 실제 값", async () => {
  const otherPane =
    "99999999-9999-9999-9999-999999999999:88888888-8888-8888-8888-888888888888";
  const answer = showWithFirstWord("HYK-390-other", {
    assignee_pane_key: otherPane,
  });
  for (const setting of [false, true]) {
    const w = makeWorld("label-order-");
    putFlag(w, AUTH_FLAG);
    if (setting) putFlag(w, LABEL_FLAG);
    const out = await consumeWithLabel(w, answer);
    assert.equal(out.result.state, "DISPATCH_RECORD_UNAUTHENTIC");
    assert.ok(
      out.result.reason.includes(
        `근거 {"label_check":"${setting ? "different" : "unavailable"}"} --`,
      ),
      out.result.reason,
    );
    assert.equal(
      readShadow(w.ledgerPath).at(-1).evidence.label_check,
      "different",
      "기록 줄은 늘 실제 값",
    );
  }
});

test("(HYK-528 설정 판정) 표지가 꺼져 있으면 설정 판정을 부르지 않는다 · 판정이 던지면 꺼짐", async () => {
  const w = makeWorld("label-judge-");
  const calls = [];
  const prevShadow = configureAuthShadowDefaults({
    orcaDispatchLookup: () => ({
      ok: true,
      found: true,
      taskFirstWord: "HYK-390-other",
      dispatch: {
        id: DISPATCH_ID,
        task_id: RUNTIME_ID,
        assignee_pane_key: PANE,
      },
    }),
  });
  const run = (on) => {
    const previous = configureReceiptAuthEnforceDefaults({
      trustedLedgerPath: w.ledgerPath,
      judgeFlag: () => ({ on, reason: "X" }),
      judgeLabelFlag: (path) => {
        calls.push(path);
        throw new Error("boom");
      },
    });
    try {
      return checkRelayHandshake({
        role: "coder",
        harnessDir: w.harnessDir,
        now: NOW_MS,
      });
    } finally {
      configureReceiptAuthEnforceDefaults(previous);
    }
  };
  try {
    assert.equal(run(false).ok, true);
    assert.deepEqual(calls, []);
    assert.equal(run(true).ok, true);
    assert.deepEqual(calls, [w.ledgerPath]);
  } finally {
    configureAuthShadowDefaults(prevShadow);
  }
});

// HYK-528 2R: 가짜 Orca 는 인자에 따라 2026-12-28 에 잰 답 모양으로 답한다.
function orcaByArgs(withBody, plain, calls) {
  return (cmd, argv) => {
    calls.push(argv.includes("--preamble") ? "with-body" : "plain");
    const answer = argv.includes("--preamble") ? withBody : plain;
    return {
      status: answer.ok ? 0 : 1,
      signal: null,
      stdout: JSON.stringify(answer),
      stderr: "",
    };
  };
}
const refusedWith = (code) => ({ ok: false, error: { code, message: "no" } });
const NO_SUCH_DISPATCH = { ok: true, result: { dispatch: null } };

async function consumeAgainst(prefix, marker, withBody, plain) {
  const w = makeWorld(prefix);
  if (marker) putFlag(w, AUTH_FLAG);
  const calls = [];
  const out = await consumeAsOperational(w, {
    trustedLedgerPath: w.ledgerPath,
    spawnSyncFn: orcaByArgs(withBody, plain, calls),
  });
  return { w, calls, result: out.result, row: readShadow(w.ledgerPath).at(-1) };
}

test("(HYK-528 2R 입구) 인자를 모르는 Orca · 표지 켜짐 = 통과 · AUTHENTIC · unreadable", async () => {
  const { calls, result, row } = await consumeAgainst(
    "no-flag-",
    true,
    refusedWith("invalid_argument"),
    showOk(),
  );
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(calls, ["with-body", "plain"]);
  assert.equal(row.verdict, "AUTHENTIC");
  assert.deepEqual(row.mismatch_keys, []);
  assert.deepEqual(row.evidence, { label_check: "unreadable" });
});

for (const marker of [true, false]) {
  test(`(HYK-528 2R 입구) 지어낸 줄(실 답 모양) · 표지 ${marker ? "켜짐 = UNAUTHENTIC 거부" : "꺼짐 = 통과 · 같은 판정 기록"}`, async () => {
    const { w, calls, result, row } = await consumeAgainst(
      "forged-shape-",
      marker,
      refusedWith("runtime_error"),
      NO_SUCH_DISPATCH,
    );
    assert.deepEqual(calls, ["with-body", "plain"]);
    assert.equal(row.verdict, "DISPATCH_RECORD_UNAUTHENTIC");
    assert.deepEqual(row.mismatch_keys, ["dispatch_id"]);
    assert.deepEqual(row.evidence, { dispatch: "not_found" });
    assert.equal(result.ok, !marker, result.reason);
    if (!marker) return;
    assert.equal(result.state, "DISPATCH_RECORD_UNAUTHENTIC");
    assert.ok(
      result.reason.includes(
        '불일치 키 [dispatch_id] · 근거 {"dispatch":"not_found"} --',
      ),
      result.reason,
    );
    assert.equal(existsSync(join(w.harnessDir, "rounds")), false, "부작용 0");
  });
}

// `no_active_sender_terminal` 답은 일으켜 보지 못했다 -- 설치된 명령줄의 «코드를 읽은 모양».
for (const code of ["runtime_error", "no_active_sender_terminal"]) {
  test(`(HYK-528 3R 입구) ${code} + 배달 있음 · 표지 켜짐 = 통과 · AUTHENTIC · unreadable`, async () => {
    const { calls, result, row } = await consumeAgainst(
      "third-pass-",
      true,
      refusedWith(code),
      showOk(),
    );
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(calls, ["with-body", "plain"]);
    assert.equal(row.verdict, "AUTHENTIC");
    assert.deepEqual(row.mismatch_keys, []);
    assert.deepEqual(row.evidence, { label_check: "unreadable" });
  });
}

test("(HYK-528 3R 입구) runtime_error + 배달은 있는데 pane 이 다름 · 표지 켜짐 = UNAUTHENTIC · assignee_pane_key", async () => {
  const { calls, result, row } = await consumeAgainst(
    "third-pane-",
    true,
    refusedWith("runtime_error"),
    showOk({
      assignee_pane_key:
        "99999999-9999-9999-9999-999999999999:88888888-8888-8888-8888-888888888888",
    }),
  );
  assert.deepEqual(calls, ["with-body", "plain"]);
  assert.equal(result.ok, false);
  assert.equal(result.state, "DISPATCH_RECORD_UNAUTHENTIC");
  assert.equal(row.verdict, "DISPATCH_RECORD_UNAUTHENTIC");
  assert.deepEqual(row.mismatch_keys, ["assignee_pane_key"]);
});

test("(HYK-528 2R 입구) 죽은 Orca · 표지 켜짐 = LOOKUP_FAILED · 조회 1번 · 거부 글에 label_check 없음", async () => {
  const { calls, result, row } = await consumeAgainst(
    "dead-orca-",
    true,
    refusedWith("runtime_unavailable"),
    showOk(),
  );
  assert.deepEqual(calls, ["with-body"]);
  assert.equal(result.state, "DISPATCH_AUTH_LOOKUP_FAILED");
  assert.ok(
    result.reason.includes('근거 {"lookup_failure":"not_ok"} --'),
    result.reason,
  );
  assert.deepEqual(row.evidence, { lookup_failure: "not_ok" });
});

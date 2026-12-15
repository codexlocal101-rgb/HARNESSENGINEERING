// HYK-268-caller-shadow-2 · 신원 축 조각 B -- 소비 «호출자 그림자 기록» 시험.
//
// 무엇을 고정하나: 소비(DONE 경로)가 1건 끝날 때마다 ⑴ 소비 영수증에 `binding` 의
// «형제 칸» `caller` 가 생기고 ⑵ `<명시 원장>.caller-shadow.jsonl` 에 줄 1개가 쌓인다.
// 그 칸의 relation 은 조각 A(`judgeActorIdentity`)가 계산한다 -- 이 시험은 그 함수를
// 부르지 않는다(기대값은 아래 «손으로 정한 값» 뿐 · 헛시험 차단). ⛔차단 0: 소비 결과
// (종료 코드 · 사유 · 영수증 binding · 보관 파일 · 원장 바이트)는 그림자가 있든 없든
// 같다.
//
// 모든 칸은 «프로덕션 진입점을 자식 프로세스로» 구동한다 -- 새 입구
// `scripts/relay/relay-consume.mjs`(`--trusted-dispatch-ledger`) · 옛 입구
// `scripts/check/relay-handshake.mjs`(포인터 파일). 세계는 전부 mkdtemp 합성이다:
// 합성 pane key · 합성 환경 값 · 합성 등록부 · 합성 배달 원장 · 합성 승인 원장. 실제
// `.harness` · 관제실 원장 · 실제 좌석 등록부 · 실제 Orca 는 읽지도 부르지도 않는다
// (자식 PATH 에서 orca 를 뺀다 · 자식 환경에서 ORCA_/HARNESS_ 값을 지우고 합성 값만
// 심는다 · 자식 cwd 는 합성 폴더). 값(pane key)은 화면에 찍지 않는다.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  cpSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { runAdmissionCli } from "../supervisor/admission-cli.mjs";
import { isolatedChildEnvWithLedger } from "./admission-ledger-env-isolation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NEW_ENTRY = join(HERE, "..", "relay", "relay-consume.mjs");
const OLD_ENTRY = join(HERE, "relay-handshake.mjs");
const SHADOW_SUFFIX = ".caller-shadow.jsonl";
const REGISTRY_NAME = "seat-launch-registry.jsonl";

const SCRATCH_ROOT = mkdtempSync(join(tmpdir(), "hyk268-caller-"));
after(() => rmSync(SCRATCH_ROOT, { recursive: true, force: true }));

const LABEL = "HYK-268-CS";
const RUNTIME_ID = "task_dddddddddddd";
const DISPATCH_ID = "ctx_caller_shadow_1";
// 합성 pane key(배정 pane / 다른 pane). pane8 = 앞 8자.
const PANE_ASSIGNEE =
  "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222";
const PANE_OTHER =
  "33333333-3333-3333-3333-333333333333:44444444-4444-4444-4444-444444444444";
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

const jsonl = (rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join("");

// 합성 세계 1개. 좌석 워크트리 = <root>/wt/.harness · 배달 원장 · 등록부 = <root>/ctrl/.
// `registry` = 줄 객체 배열(없으면 등록부 파일 없음) · `pointer` = false 면 포인터
// 파일 없음(= 원장 경로 없음). `doneLabel` 이 라벨과 다르면 소비가 거부된다.
function makeWorld(
  prefix,
  {
    registry,
    pointer = true,
    doneLabel = LABEL,
    assignee = PANE_ASSIGNEE,
  } = {},
) {
  const root = mkdtempSync(join(SCRATCH_ROOT, prefix));
  const harnessDir = join(root, "wt", ".harness");
  const ctrl = join(root, "ctrl");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(ctrl, { recursive: true });
  const ledgerPath = join(ctrl, "receipts.jsonl");
  const resultText = `task_id: ${doneLabel}\ndispatch_verified: yes\ntask_id_from_dispatch: ${RUNTIME_ID}\npane_match: ${assignee} == ${assignee} ? 일치\n\n>>> DONE: CODER @ ${kst(DONE_MS, true)}\ndone_stamped_by: finalize-done\n`;
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${LABEL}\ndropped_at: ${kst(DROPPED_MS, false)}\n`,
    "utf8",
  );
  writeFileSync(join(harnessDir, "coder.md"), resultText, "utf8");
  writeFileSync(
    ledgerPath,
    jsonl([
      {
        recorded_at: new Date(DROPPED_MS + 60_000).toISOString(),
        runtime_task_id: RUNTIME_ID,
        dispatch_id: DISPATCH_ID,
        assignee_pane_key: assignee,
        dispatch_timestamp_utc: new Date(DROPPED_MS).toISOString(),
        dispatch_timestamp_source: "response.dispatched_at",
        role: "coder",
        harness_task_label: LABEL,
      },
    ]),
    "utf8",
  );
  if (pointer) {
    writeFileSync(join(harnessDir, "dispatch-receipt-path.txt"), ledgerPath);
  }
  if (registry) {
    writeFileSync(join(ctrl, REGISTRY_NAME), jsonl(registry), "utf8");
  }
  // 합성 승인 원장(소비가 «자리 반납» 후속효과를 해야 영수증이 써진다).
  const admLedger = join(ctrl, "adm.json");
  const admLock = join(ctrl, "adm.lock");
  runAdmissionCli([
    "init-cutover",
    "--ledger",
    admLedger,
    "--lock",
    admLock,
    "--live-seats",
    "[]",
  ]);
  runAdmissionCli([
    "admit",
    "--ledger",
    admLedger,
    "--lock",
    admLock,
    "--reservation-id",
    LABEL,
    "--cap",
    "1",
  ]);
  return { root, harnessDir, ctrl, ledgerPath, resultText, admLedger, admLock };
}

// 자식 환경: 실제 ORCA_/HARNESS_ 값은 전부 지우고 합성 값만 심는다 · PATH 에서 orca 뺌.
function childEnv(w, { pane, role, tz } = {}) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ORCA_|HARNESS_)/i.test(k)) continue;
    base[k] = v;
  }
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
  const env = isolatedChildEnvWithLedger(
    { admissionLedgerPath: w.admLedger, admissionLockPath: w.admLock },
    { [pathKey]: kept.join(delimiter) },
    base,
  );
  if (pane !== undefined) env.ORCA_PANE_KEY = pane;
  if (role !== undefined) env.HARNESS_ROLE = role;
  if (tz !== undefined) env.TZ = tz;
  return env;
}

// entry = "new"(relay-consume · 신뢰 원장 명시 인자) | "old"(옛 CLI · 포인터 파일).
function consume(w, entry, envOpts, scriptOverride) {
  const script = scriptOverride ?? (entry === "new" ? NEW_ENTRY : OLD_ENTRY);
  const args = ["coder", w.harnessDir];
  if (entry === "new") args.push("--trusted-dispatch-ledger", w.ledgerPath);
  const r = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: childEnv(w, envOpts),
    cwd: w.root,
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.notEqual(r.status, null, `signal ${r.signal}`);
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

function readShadowRows(w) {
  const p = w.ledgerPath + SHADOW_SUFFIX;
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function readReceipt(w) {
  const dir = join(w.harnessDir, "receipts");
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return {
    names,
    receipt: names.length
      ? JSON.parse(readFileSync(join(dir, names[0]), "utf8"))
      : null,
  };
}

// 손으로 정한 «기대 binding»(소비 결과 무변의 기준). 지문 = 결과 파일 전체의 sha256.
function expectedBinding(w) {
  return {
    taskId: LABEL,
    role: "CODER",
    droppedAt: kst(DROPPED_MS, false),
    resultFingerprint: createHash("sha256")
      .update(w.resultText, "utf8")
      .digest("hex"),
    doneAt: kst(DONE_MS, true),
  };
}
const EXPECTED_EFFECTS = {
  envelopeArchived: true,
  taskArchived: true,
  admissionReturned: true,
};

// 소비가 «성공해 영수증을 썼다»는 전제(헛시험 차단: 전제가 깨지면 칸이 아니라 세계가 틀린 것).
function assertConsumedOk(w, run) {
  assert.equal(
    run.exit,
    0,
    `소비 종료 코드(stderr 앞부분: ${run.stderr.slice(0, 300)})`,
  );
  const { names, receipt } = readReceipt(w);
  assert.equal(names.length, 1, `영수증 파일 1개(실제 ${names.join(",")})`);
  assert.deepEqual(
    receipt.binding,
    expectedBinding(w),
    "binding 은 base 와 같다",
  );
  assert.deepEqual(receipt.effects, EXPECTED_EFFECTS);
  return receipt;
}

const REGISTRY_PM_FIRST_ORCH_FORGED = (pane) => [
  { paneKey: pane, role: "PM", engine: "claude" },
  { paneKey: pane, role: "ORCH", engine: "claude" },
];

// ---- 칸 1~4: 이름 붙은 relation 칸(새 입구) ---------------------------------

test("caller SELF_ASSIGNEE: 워커가 자기 라운드를 소비한다(env pane = 배정 pane) -> 영수증 caller + 그림자 줄 1(새 입구)", () => {
  const w = makeWorld("self-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "new", { pane: PANE_ASSIGNEE, role: "CODER" });
  const receipt = assertConsumedOk(w, run);
  const expected = {
    pane8: "11111111",
    relation: "SELF_ASSIGNEE",
    env_vs_registry: "MATCH",
    env_role: "CODER",
    registry_role: "CODER",
    entry: "relay-consume",
    reason: null,
  };
  assert.deepEqual(receipt.caller, expected);
  const rows = readShadowRows(w);
  assert.equal(rows.length, 1, "소비 1건 = 그림자 줄 1");
  assert.equal(rows[0].role, "CODER");
  assert.equal(rows[0].label, LABEL);
  assert.deepEqual(rows[0].caller, expected);
  assert.equal(rows[0].ledger_source, "trusted");
  assert.ok(Number.isFinite(Date.parse(rows[0].ts)), "ts 는 시각");
});

test("caller OTHER_PANE: ORCH 좌석이 남의 라운드를 소비한다(env pane ≠ 배정 pane · 등록부 ORCH) -> OTHER_PANE", () => {
  const w = makeWorld("other-", {
    registry: [
      { paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" },
      { paneKey: PANE_OTHER, role: "ORCH", engine: "claude" },
    ],
  });
  const run = consume(w, "new", { pane: PANE_OTHER, role: "ORCH" });
  const receipt = assertConsumedOk(w, run);
  assert.deepEqual(receipt.caller, {
    pane8: "33333333",
    relation: "OTHER_PANE",
    env_vs_registry: "MATCH",
    env_role: "ORCH",
    registry_role: "ORCH",
    entry: "relay-consume",
    reason: null,
  });
  assert.equal(readShadowRows(w)[0].caller.relation, "OTHER_PANE");
});

test("caller NO_PANE: env pane 이 없다(사람 수동 소비 · env 지운 위조) -> NO_PANE · pane8 null · 소비는 통과", () => {
  const w = makeWorld("nopane-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "new", {});
  const receipt = assertConsumedOk(w, run);
  assert.deepEqual(receipt.caller, {
    pane8: null,
    relation: "NO_PANE",
    env_vs_registry: "ENV_UNSET",
    env_role: null,
    registry_role: null,
    entry: "relay-consume",
    reason: null,
  });
  assert.equal(readShadowRows(w).length, 1);
});

test("caller 등록부 위조 무시: 같은 pane 의 처음 줄 PM · 나중 줄 ORCH 위조 -> registry_role = PM · env 주장 ORCH 와 MISMATCH", () => {
  const w = makeWorld("forged-", {
    registry: REGISTRY_PM_FIRST_ORCH_FORGED(PANE_OTHER),
  });
  const run = consume(w, "new", { pane: PANE_OTHER, role: "ORCH" });
  const receipt = assertConsumedOk(w, run);
  assert.equal(receipt.caller.registry_role, "PM", "처음 줄이 이긴다");
  assert.equal(receipt.caller.env_vs_registry, "MISMATCH");
  assert.equal(receipt.caller.env_role, "ORCH");
  assert.equal(receipt.caller.relation, "OTHER_PANE");
  assert.equal(readShadowRows(w)[0].caller.registry_role, "PM");
});

// ---- 칸 5: 옛 입구도 같은 함수 안에서 기록 --------------------------------

test("caller 옛 입구(old-cli · 포인터 파일): 같은 소비에 caller 칸 + 그림자 줄 1 · entry = old-cli · 표준 출력에 그림자 줄 없음", () => {
  const w = makeWorld("old-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "old", { pane: PANE_ASSIGNEE, role: "CODER" });
  const receipt = assertConsumedOk(w, run);
  assert.equal(receipt.caller.entry, "old-cli");
  assert.equal(receipt.caller.relation, "SELF_ASSIGNEE");
  const rows = readShadowRows(w);
  assert.equal(rows.length, 1, "옛 입구도 소비 1건 = 줄 1");
  assert.equal(rows[0].caller.entry, "old-cli");
  assert.equal(rows[0].ledger_source, "pointer");
  assert.ok(
    !/호출자 그림자/.test(run.stdout + run.stderr),
    "정상 기록이면 소비 출력에 그림자 문구가 없다(옛 CLI 출력 바이트 무변)",
  );
});

// ---- 칸 6: 자식 시계 · TZ=UTC 1회 ------------------------------------------

test("caller TZ=UTC 자식: 시간대를 UTC 로 둔 자식 소비도 같은 caller 를 남긴다(ts 는 ISO · 로컬 시각 단언 0)", () => {
  const w = makeWorld("tz-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "new", {
    pane: PANE_ASSIGNEE,
    role: "CODER",
    tz: "UTC",
  });
  const receipt = assertConsumedOk(w, run);
  assert.equal(receipt.caller.relation, "SELF_ASSIGNEE");
  const row = readShadowRows(w)[0];
  assert.match(row.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

// ---- 칸 7~9: null + 사유 토큰(던지지 않는다 · 소비를 막지 않는다) -------------

test("caller 명시 원장 경로 없음(옛 입구 · 포인터 없음): 그림자 줄 0 · 소비 출력에 «호출자 그림자 기록 생략(NO_LEDGER_PATH)» 1줄 · caller 는 남고 등록부 값은 null", () => {
  const w = makeWorld("noledger-", {
    pointer: false,
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "old", { pane: PANE_ASSIGNEE, role: "CODER" });
  const receipt = assertConsumedOk(w, run);
  assert.equal(readShadowRows(w).length, 0, "줄을 쓰지 않는다");
  assert.equal(
    run.stdout
      .split(/\r?\n/)
      .filter((l) => l === "호출자 그림자 기록 생략(NO_LEDGER_PATH)").length,
    1,
    "생략 1줄(표준 출력)",
  );
  assert.deepEqual(receipt.caller, {
    pane8: "11111111",
    relation: "NO_RECORD",
    env_vs_registry: null,
    env_role: "CODER",
    registry_role: null,
    entry: "old-cli",
    reason: "NO_LEDGER_PATH",
  });
});

test("caller 등록부 파일 없음: caller 는 남고 env_vs_registry · registry_role 은 null + REGISTRY_ABSENT · relation 은 배정 기록으로 계산 · 그림자 줄 1", () => {
  const w = makeWorld("noregistry-", {});
  const run = consume(w, "new", { pane: PANE_ASSIGNEE, role: "CODER" });
  const receipt = assertConsumedOk(w, run);
  assert.deepEqual(receipt.caller, {
    pane8: "11111111",
    relation: "SELF_ASSIGNEE",
    env_vs_registry: null,
    env_role: "CODER",
    registry_role: null,
    entry: "relay-consume",
    reason: "REGISTRY_ABSENT",
  });
  assert.equal(readShadowRows(w).length, 1);
});

// ---- P2-C1: IDENTITY_UNAVAILABLE 갈래(격리 복제에서 조각 A 모듈을 못 찾을 때) ------------

// 소비기(relay-handshake.mjs)는 조각 A 판정기(actor-identity.mjs) · 등록부 읽기
// (seat-origin-registry.mjs)를 «선택적 동적 import» 로 불러온다. 두 파일이 없는 복제본에서
// 소비를 돌리면 caller 의 relation 계열 칸은 null · reason = IDENTITY_UNAVAILABLE 로
// 내려앉고 소비 자체는 그대로여야 한다. 복제본 = 실제 scripts 트리에서 시험 파일 · 이 두
// 파일만 뺀 것(합성 임시 폴더 · 실제 파일은 읽기만).
function stageScriptsWithout(omitted) {
  const stageRoot = mkdtempSync(join(SCRATCH_ROOT, "stage-"));
  const scriptsDir = join(HERE, "..");
  cpSync(scriptsDir, join(stageRoot, "scripts"), {
    recursive: true,
    filter: (src) => {
      const name = src.replace(/\\/g, "/").split("/").pop();
      return !/\.test\.mjs$/.test(name) && !omitted.includes(name);
    },
  });
  return stageRoot;
}

test("caller IDENTITY_UNAVAILABLE: 조각 A 판정기 · 등록부 읽기 모듈이 없는 복제본에서 소비하면 relation 계열 칸은 null · reason = IDENTITY_UNAVAILABLE · 소비는 그대로(종료 0 · binding · effects 무변) · 그림자 줄 1", () => {
  const stage = stageScriptsWithout([
    "actor-identity.mjs",
    "seat-origin-registry.mjs",
  ]);
  const stagedEntry = join(stage, "scripts", "check", "relay-handshake.mjs");
  assert.ok(existsSync(stagedEntry), "복제본에 소비기가 있다(세계 전제)");
  assert.ok(
    !existsSync(join(stage, "scripts", "check", "actor-identity.mjs")),
    "복제본에 조각 A 판정기가 없다(세계 전제)",
  );
  const w = makeWorld("unavail-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(
    w,
    "old",
    { pane: PANE_ASSIGNEE, role: "CODER" },
    stagedEntry,
  );
  const receipt = assertConsumedOk(w, run);
  const expected = {
    pane8: "11111111",
    relation: null,
    env_vs_registry: null,
    env_role: null,
    registry_role: null,
    entry: "old-cli",
    reason: "IDENTITY_UNAVAILABLE",
  };
  assert.deepEqual(receipt.caller, expected);
  const rows = readShadowRows(w);
  assert.equal(rows.length, 1, "소비 1건 = 그림자 줄 1");
  assert.deepEqual(rows[0].caller, expected);
});

test("caller 그림자 쓰기 실패(줄 파일 자리가 폴더): 소비 결과 무변(종료 0 · 영수증 caller 포함) + 표준 오류에 «호출자 그림자 기록 실패» 1줄(조용히 삼키지 않는다)", () => {
  const w = makeWorld("writefail-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  mkdirSync(w.ledgerPath + SHADOW_SUFFIX); // appendFile 이 EISDIR 로 실패한다
  const run = consume(w, "new", { pane: PANE_ASSIGNEE, role: "CODER" });
  const receipt = assertConsumedOk(w, run);
  assert.equal(
    receipt.caller.relation,
    "SELF_ASSIGNEE",
    "영수증 caller 는 그대로",
  );
  const failLines = run.stderr
    .split(/\r?\n/)
    .filter((l) => l.startsWith("호출자 그림자 기록 실패("));
  assert.equal(
    failLines.length,
    1,
    `실패 1줄(stderr: ${run.stderr.slice(0, 300)})`,
  );
});

// ---- 칸 10: 소비 결과 무변 -------------------------------------------------

test("소비 결과 무변: 같은 합성 세계에서 caller 기록이 쌓이든(정상) 못 쌓이든(쓰기 실패 · 원장 경로 없음) 종료 코드 · binding · effects · 보관 파일 · 원장 바이트가 같다", () => {
  const ok = makeWorld("same-ok-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const failing = makeWorld("same-fail-", {
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  mkdirSync(failing.ledgerPath + SHADOW_SUFFIX);
  const none = makeWorld("same-none-", { pointer: false });
  const ledgerBefore = readFileSync(ok.ledgerPath, "utf8");
  const runs = [
    [ok, consume(ok, "new", { pane: PANE_ASSIGNEE, role: "CODER" })],
    [failing, consume(failing, "new", { pane: PANE_ASSIGNEE, role: "CODER" })],
    [none, consume(none, "old", { pane: PANE_ASSIGNEE, role: "CODER" })],
  ];
  for (const [w, run] of runs) {
    assertConsumedOk(w, run); // 종료 0 · binding · effects 손으로 정한 값
    assert.deepEqual(
      readdirSync(w.harnessDir).sort(),
      [
        "coder-done-first-observation.jsonl",
        "coder-task.md",
        "coder.md",
        // base(진위 그림자)의 기존 동작: 포인터가 있으면 포인터 파일만 · 없으면 폴더 안
        // 고정 이름의 진위 그림자 줄 파일이 생긴다 -- 호출자 그림자와 무관한 값.
        ...(existsSync(join(w.harnessDir, "dispatch-receipt-path.txt"))
          ? ["dispatch-receipt-path.txt"]
          : ["dispatch-receipt-auth-shadow.jsonl"]),
        "receipts",
        "retire-author-shadow",
        "rounds",
      ].sort(),
      "좌석 폴더에 caller 때문에 생기는 파일 0",
    );
  }
  assert.equal(
    readFileSync(ok.ledgerPath, "utf8"),
    ledgerBefore,
    "배달 원장 바이트 무변",
  );
});

test("소비 거부는 그대로: 결과 파일 라벨이 틀리면 종료 1 · 영수증 0 · 그림자 줄 0 · 사유는 표준 오류(그림자가 거부를 만들지도 가리지도 않는다)", () => {
  const w = makeWorld("reject-", {
    doneLabel: "HYK-268-OTHER",
    registry: [{ paneKey: PANE_ASSIGNEE, role: "CODER", engine: "claude" }],
  });
  const run = consume(w, "new", { pane: PANE_ASSIGNEE, role: "CODER" });
  assert.equal(run.exit, 1, `종료 1(stderr: ${run.stderr.slice(0, 200)})`);
  assert.equal(readReceipt(w).names.length, 0, "영수증 0");
  assert.equal(readShadowRows(w).length, 0, "거부된 소비는 그림자 줄 0");
  assert.ok(run.stderr.length > 0, "거부 사유는 표준 오류에 있다");
});

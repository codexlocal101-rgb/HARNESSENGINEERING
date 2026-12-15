// HYK-419-refused-door-shadow-1 (판정 0320 §1 ⓐ · PM 설계 1R S2) -- R형 문 그림자
// 판정 코어 + 그 두 호출자(배달 게이트 그림자 줄 · 그림자 CLI 꼬리)의 시험.
//
// 구성:
//   §A 순수 코어(retirement-refused-door-core.mjs) -- 합성 사실만 넣는다.
//   §B 게이트(dispatch-gate-decision.mjs) 실 spawn -- 합성 세계(mkdtemp)로 R형 ·
//      비R형 · 판정 실패(주입) 각각에서 «결정 · 종료 코드 무변, R형만 줄 1개».
//   §C 그림자 CLI(retirement-auto-author-shadow-cli.mjs buildShadowLine) -- R형
//      입력(`--at=REFUSED`)일 때만 꼬리, 기록 작성기 호출 0.
//
// ⛔실제 관제실 · 실제 저장소 `.harness` · 실제 원장을 읽거나 쓰지 않는다 --
// 모든 파일은 mkdtemp 안에서만 만든다(HYK-312 사고 재발 방지 · 판정 #20261120-1424).
// 시각은 전부 문자열 고정값이고 로컬 시각 생성자 · toLocale* 에 기대지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { writeLedger } from "./reject-streak.mjs";
import { writeRetirementRecord } from "./retirement-record-writer.mjs";
import { createEmptyLedger } from "../supervisor/admission-ledger-core.mjs";
import { RETIREMENT_BLOCK_REASON } from "./retirement-record-core.mjs";
import {
  judgeRefusedDoor,
  REFUSED_STATE,
  REFUSED_STATE_EXPECTED_REASON,
  REFUSED_DOOR_CODE,
} from "./retirement-refused-door-core.mjs";
import { buildShadowLine } from "./retirement-auto-author-shadow-cli.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE_PATH = join(HERE, "dispatch-gate-decision.mjs");
const CORE_PATH = join(HERE, "retirement-refused-door-core.mjs");

const LABEL = "HYK-9419-refused-door-round";
const FP = "a".repeat(64);
const FP_OTHER = "b".repeat(64);
const STALE_REASON = RETIREMENT_BLOCK_REASON.DONE_PREDATES_DROPPED_AT;
const RUNNER_REASON =
  RETIREMENT_BLOCK_REASON.CONSUMPTION_REFUSED_RUNNER_CONTRACT;
const ONE_B_BLOCK =
  "1b_exec_line: node scripts/check/dispatch-gate-decision.mjs <task-path>\n1b_shown: ALLOW 또는 REJECT 한 줄과 사유\n1b_reach_path: CLI 종료코드가 관제실 화면에 즉시 뜬다\n";

// ---------------------------------------------------------------------------
// §A 순수 코어
// ---------------------------------------------------------------------------

function okFacts(overrides = {}) {
  return {
    refusalState: REFUSED_STATE.STALE,
    harnessTaskLabel: LABEL,
    liveFingerprint: FP,
    archives: [
      {
        path: "rounds/CODER-r1.md",
        taskIdEcho: LABEL,
        fingerprint: FP,
        envelopeBindingValid: true,
      },
    ],
    confirmedReasonCodes: [STALE_REASON],
    ...overrides,
  };
}

test("§A-1 OPEN_R: 합성 STALE 라운드와 합성 러너 계약 라운드 각 1 -- 지문 · 에코 일치 + 사유 정확히 1개 참", () => {
  const stale = judgeRefusedDoor(okFacts());
  assert.equal(stale.code, REFUSED_DOOR_CODE.OPEN_R);
  assert.equal(stale.open, true);
  assert.equal(stale.reason, STALE_REASON);
  assert.equal(stale.archivePath, "rounds/CODER-r1.md");
  const runner = judgeRefusedDoor(
    okFacts({
      refusalState: REFUSED_STATE.RUNNER_CONTRACT,
      confirmedReasonCodes: [RUNNER_REASON],
    }),
  );
  assert.equal(runner.code, REFUSED_DOOR_CODE.OPEN_R);
  assert.equal(runner.reason, RUNNER_REASON);
});

test("§A-2 위조 변형 각각이 «서로 다른 이름 있는 닫힘 코드»로 닫히고, 그 어떤 것도 OPEN_R 이 아니다", () => {
  const variants = {
    wrongReason: okFacts({ confirmedReasonCodes: [RUNNER_REASON] }),
    reasonBothTrue: okFacts({
      confirmedReasonCodes: [STALE_REASON, RUNNER_REASON],
    }),
    reasonNoneTrue: okFacts({ confirmedReasonCodes: [] }),
    wrongFingerprint: okFacts({
      archives: [
        {
          path: "rounds/CODER-r1.md",
          taskIdEcho: LABEL,
          fingerprint: FP_OTHER,
          envelopeBindingValid: true,
        },
      ],
    }),
    otherRoundEvidence: okFacts({
      archives: [
        {
          path: "rounds/CODER-r1.md",
          taskIdEcho: "HYK-9999-some-other-round",
          fingerprint: FP,
          envelopeBindingValid: true,
        },
      ],
    }),
    archiveMissing: okFacts({ archives: [] }),
    archiveTwoCopies: okFacts({
      archives: [
        { path: "rounds/CODER-r1.md", taskIdEcho: LABEL, fingerprint: FP },
        { path: "rounds/CODER-r2.md", taskIdEcho: LABEL, fingerprint: FP },
      ],
    }),
    bindingBroken: okFacts({
      archives: [
        {
          path: "rounds/CODER-r1.md",
          taskIdEcho: LABEL,
          fingerprint: FP,
          envelopeBindingValid: false,
        },
      ],
    }),
    labelMissing: okFacts({ harnessTaskLabel: "" }),
    notRefusedType: okFacts({ refusalState: "BLOCKED_TERMINATION" }),
  };
  const expected = {
    wrongReason: REFUSED_DOOR_CODE.REASON_MISMATCH,
    reasonBothTrue: REFUSED_DOOR_CODE.REASON_AMBIGUOUS,
    reasonNoneTrue: REFUSED_DOOR_CODE.REASON_UNCONFIRMED,
    wrongFingerprint: REFUSED_DOOR_CODE.FINGERPRINT_MISMATCH,
    otherRoundEvidence: REFUSED_DOOR_CODE.ARCHIVE_ECHO_MISMATCH,
    archiveMissing: REFUSED_DOOR_CODE.ARCHIVE_MISSING,
    archiveTwoCopies: REFUSED_DOOR_CODE.ARCHIVE_AMBIGUOUS,
    bindingBroken: REFUSED_DOOR_CODE.ENVELOPE_BINDING_INVALID,
    labelMissing: REFUSED_DOOR_CODE.LABEL_MISSING,
    notRefusedType: REFUSED_DOOR_CODE.NOT_REFUSED_TYPE,
  };
  const seen = new Set();
  for (const [name, facts] of Object.entries(variants)) {
    const verdict = judgeRefusedDoor(facts);
    assert.equal(verdict.code, expected[name], `변형 ${name}`);
    assert.equal(verdict.open, false, `변형 ${name} 은 열리면 안 된다`);
    seen.add(verdict.code);
  }
  assert.equal(
    seen.size,
    Object.keys(variants).length,
    "변형마다 코드가 서로 달라야 한다(조용히 합치지 않는다)",
  );
});

test("§A-3 사유는 «정확히 1개 참»: 1개 + 그것이 거부 상태가 가리키는 사유일 때만 -- 모든 상태 × 사유 조합 전수(2 × 7)", () => {
  const allReasons = Object.values(RETIREMENT_BLOCK_REASON);
  for (const state of Object.values(REFUSED_STATE)) {
    for (const reason of allReasons) {
      const verdict = judgeRefusedDoor(
        okFacts({ refusalState: state, confirmedReasonCodes: [reason] }),
      );
      const shouldOpen = reason === REFUSED_STATE_EXPECTED_REASON[state];
      assert.equal(
        verdict.code === REFUSED_DOOR_CODE.OPEN_R,
        shouldOpen,
        `${state} × ${reason}`,
      );
    }
  }
});

test("§A-4 지문 대조: 사본 지문과 live 지문이 둘 다 비어 있으면(우연한 undefined 일치) 통과시키지 않는다", () => {
  const verdict = judgeRefusedDoor(
    okFacts({
      liveFingerprint: undefined,
      archives: [
        {
          path: "rounds/CODER-r1.md",
          taskIdEcho: LABEL,
          fingerprint: undefined,
        },
      ],
    }),
  );
  assert.equal(verdict.code, REFUSED_DOOR_CODE.FINGERPRINT_MISMATCH);
});

test("§A-5 다른 라운드 사본이 섞여 있어도 «이 라운드의 사본 하나»만 증거다(에코로 거른다)", () => {
  const verdict = judgeRefusedDoor(
    okFacts({
      archives: [
        {
          path: "rounds/CODER-r1.md",
          taskIdEcho: "HYK-9999-some-other-round",
          fingerprint: FP_OTHER,
        },
        { path: "rounds/CODER-r2.md", taskIdEcho: LABEL, fingerprint: FP },
      ],
    }),
  );
  assert.equal(verdict.code, REFUSED_DOOR_CODE.OPEN_R);
  assert.equal(verdict.archivePath, "rounds/CODER-r2.md");
});

test("§A-6 시간 축 없음(B1): 사실에 시각 필드를 얹어도 판정이 바뀌지 않는다 + 소스에 시계 · 입출력 · 환경 접근이 없다", () => {
  const base = judgeRefusedDoor(okFacts());
  const withTimes = judgeRefusedDoor(
    okFacts({
      admittedAt: "2000-01-01T00:00:00.000Z",
      nowMs: 0,
      elapsedMs: 1,
      recordedAt: "2099-12-31T00:00:00.000Z",
    }),
  );
  assert.deepEqual(withTimes, base);
  const source = readFileSync(CORE_PATH, "utf8");
  const codeOnly = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  for (const forbidden of [
    "node:fs",
    "node:child_process",
    "process.env",
    "Date",
    "setTimeout",
    "performance",
    "24",
  ]) {
    assert.equal(
      codeOnly.includes(forbidden),
      false,
      `코어 코드에 ${forbidden} 가 있으면 안 된다`,
    );
  }
  assert.deepEqual(
    [...codeOnly.matchAll(/^import .* from "(.*)";$/gm)].map((m) => m[1]),
    ["./retirement-record-core.mjs"],
  );
});

test("§A-7 던지지 않는다: 깨진 입력(null · 숫자 · 빈 객체 · 배열 아닌 목록)은 닫힘 코드로 접힌다", () => {
  assert.equal(judgeRefusedDoor(null).code, REFUSED_DOOR_CODE.FACTS_MALFORMED);
  assert.equal(judgeRefusedDoor(7).code, REFUSED_DOOR_CODE.FACTS_MALFORMED);
  assert.equal(judgeRefusedDoor({}).code, REFUSED_DOOR_CODE.NOT_REFUSED_TYPE);
  assert.equal(
    judgeRefusedDoor(okFacts({ archives: "x" })).code,
    REFUSED_DOOR_CODE.FACTS_MALFORMED,
  );
  assert.equal(
    judgeRefusedDoor(okFacts({ confirmedReasonCodes: null })).code,
    REFUSED_DOOR_CODE.FACTS_MALFORMED,
  );
});

test("§A-8 결과 파일의 사유 «낱말»은 입력이 아니다: 사유 서술이 사실에 얹혀도 재확인 목록이 비면 닫힌다", () => {
  const verdict = judgeRefusedDoor(
    okFacts({
      confirmedReasonCodes: [],
      claimedReason: STALE_REASON,
      resultText: `block_reason: ${STALE_REASON}\n`,
    }),
  );
  assert.equal(verdict.code, REFUSED_DOOR_CODE.REASON_UNCONFIRMED);
});

// ---------------------------------------------------------------------------
// 합성 세계(임시 폴더) -- §B · §C 공용
// ---------------------------------------------------------------------------

function withFixtureDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "rdshadow-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function envelopeArchiveText(body, { omitSha = false, wrongSha = false } = {}) {
  const sha = wrongSha ? "0".repeat(64) : sha256(body);
  const shaField = omitSha ? "" : ` content_sha256=${sha}`;
  return `<!-- envelope-archive: role=CODER archived_at=2026-11-03 09:00:00 KST kind=unconsumed_result${shaField} -->\n${body}`;
}

// 결과 아카이브 사본 1장(변형 하나만): ok | missing | wrongFingerprint |
// otherRound | badBinding.
function writeWorldArchive(dir, archive, resultText, doneAt) {
  if (archive === "missing") return;
  let body = resultText;
  if (archive === "wrongFingerprint") body = `${resultText}tampered\n`;
  if (archive === "otherRound") {
    body = `task_id: HYK-9999-some-other-round\n>>> DONE: CODER @ ${doneAt}\n`;
  }
  writeFileSync(
    join(dir, "rounds", "CODER-r1.md"),
    envelopeArchiveText(body, { wrongSha: archive === "badBinding" }),
    "utf8",
  );
}

// kind: "STALE"(DONE 이 dropped_at 보다 앞) | "RUNNER"(러너 계약 거부 기록 + 영수증)
// | "PLAIN"(거부 증거 없음 = R형 아님).
// 변형 옵션은 «위조 한 가지씩»만 건다.
function buildWorld(dir, options = {}) {
  const {
    kind = "STALE",
    archive = "ok", // ok | missing | wrongFingerprint | otherRound | badBinding
    tamperReceipt = false,
    alsoStale = false,
    label = LABEL,
  } = options;
  const role = "coder";
  const doneAt =
    kind === "STALE" || alsoStale
      ? "2026-11-03 09:00:00 KST"
      : "2026-11-03 10:30:00 KST";
  const resultText = `task_id: ${label}\n>>> DONE: CODER @ ${doneAt}\n`;
  writeFileSync(join(dir, `${role}.md`), resultText, "utf8");
  mkdirSync(join(dir, "rounds"), { recursive: true });
  // 직전 라운드가 보존한 task 파일 사본(= dropped_at 의 정본 출처)
  writeFileSync(
    join(dir, "rounds", `${role}-task-r1.md`),
    `task_id: ${label}\ndropped_at: 2026-11-03 10:00 KST\n${ONE_B_BLOCK}`,
    "utf8",
  );
  writeWorldArchive(dir, archive, resultText, doneAt);
  if (kind === "RUNNER")
    writeRunnerRefusal(dir, label, resultText, tamperReceipt);
  const taskPath = join(dir, `${role}-task.md`);
  writeFileSync(
    taskPath,
    `task_id: ${label}-next\ndropped_at: 2026-11-03 11:00 KST\n${ONE_B_BLOCK}`,
    "utf8",
  );
  const ledgerPath = join(dir, "reject-streak.json");
  writeLedger(ledgerPath, { schema_version: 1, issues: {} });
  const admissionLedgerPath = join(dir, "admission-ledger.json");
  writeFileSync(
    admissionLedgerPath,
    JSON.stringify(createEmptyLedger("2026-11-03T00:00:00.000Z")) + "\n",
    "utf8",
  );
  return {
    role,
    dir,
    taskPath,
    label,
    resultText,
    ledgerPath,
    admissionLedgerPath,
  };
}

// relay-handshake.mjs persistRunnerContractRefusalRecordIfApplicable 가 남기는 것과
// 같은 모양(그 writer 의 동작은 relay-handshake 쪽 시험이 고정한다).
function writeRunnerRefusal(dir, label, resultText, tamperReceipt) {
  const headCommit = "b".repeat(40);
  const receiptBody = JSON.stringify({
    schema_version: 2,
    runner_exit: 1,
    runner_status: "TESTS_FAILED",
    head_commit: headCommit,
    finished_at: "2026-11-03 09:55:00 KST",
  });
  const trueSha = sha256(receiptBody);
  writeFileSync(
    join(dir, "runner-receipt-run4.json"),
    tamperReceipt
      ? receiptBody.replace("TESTS_FAILED", "TESTS_FAILEX")
      : receiptBody,
    "utf8",
  );
  mkdirSync(join(dir, "receipts"), { recursive: true });
  const refusal = {
    label,
    role: "CODER",
    blockReasonCode: RUNNER_REASON,
    resultFingerprintSha256: sha256(resultText),
    receipts: [
      {
        path: "runner-receipt-run4.json",
        sha256: trueSha,
        runner_exit: 1,
        head_commit: headCommit,
      },
    ],
    reason: "consecutive runner receipt gate (HYK-485): runner_exit=1",
    recordedAt: "2026-11-03T01:00:00.000Z",
  };
  writeFileSync(
    join(dir, "receipts", `CODER-runner-contract-refused-${label}.json`),
    JSON.stringify(refusal, null, 2) + "\n",
    "utf8",
  );
}

// HYK-419-flagpin-1: 은퇴 작성 표지(retire-author-write.flag)를 «어느 OS 에서도 없는 경로»
// -- 이 칸의 합성 폴더 안에서 만들지 않는 파일 -- 로 고정해 자식 게이트에 준다. 이 시험의 비교
// (R형 세계 · 대역 코어 · 던짐 주입)는 «표지가 꺼진 게이트» 위에서만 뜻이 있다: env 가 켜졌거나
// 관제실 기본 경로에 진짜 표지가 생긴 기계에서는 작성 결선이 끼어 비교가 어긋난다(S3 검토 ⓕ).
function runGateAt(gatePath, world) {
  const result = spawnSync(
    process.execPath,
    [
      gatePath,
      world.taskPath,
      "--ledger",
      world.ledgerPath,
      "--admission-ledger-path",
      world.admissionLedgerPath,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        RETIRE_AUTHOR_WRITE_FLAG_PATH: join(
          world.dir,
          "never-created-retire-author-write.flag",
        ),
      },
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

const SHADOW_LINE_RE =
  /^dispatch-gate-decision \(shadow[^\n]*refused-door=(\S+) label=(\S+)$/gm;

function shadowLines(stderr) {
  return [...stderr.matchAll(SHADOW_LINE_RE)].map((m) => ({
    code: m[1],
    label: m[2],
    raw: m[0],
  }));
}

function stripShadowLines(stderr) {
  return stderr.replace(SHADOW_LINE_RE, "").replace(/\n\n+/g, "\n");
}

// 게이트의 «정적 import 닫힘»(같은 폴더 `./x.mjs` 만)을 소스에서 직접 구한다 --
// dispatch-gate-decision-deps.mjs 의 목록에 기대지 않으므로(그 파일은 설치 복사
// 목록 밖이라 이 시험을 설치 대상에 둘 수 없게 만든다) 설치된 대상에서도 같은
// 방식으로 돈다. 새 정적 import 가 생기면 닫힘이 스스로 따라간다.
function collectStaticSiblingClosure(entryName) {
  const seen = new Set();
  const queue = [entryName];
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const source = readFileSync(join(HERE, name), "utf8");
    for (const m of source.matchAll(
      /^\s*(?:import|export)[^;]*?from\s+"\.\/([^"/]+\.mjs)"/gm,
    )) {
      queue.push(m[1]);
    }
  }
  seen.delete(entryName);
  return [...seen];
}

// 격리 clone: 실제 게이트 + 실제 형제 목록을 임시 폴더에 올리고, R형 문 코어만
// 시험이 정한 «대역»으로 바꾼다(판정 함수 실패 주입 · 판정 대상 아님 고정).
function stageGateWithStubCore(dir, stubSource) {
  const scriptsCheckDir = join(dir, "scripts", "check");
  mkdirSync(scriptsCheckDir, { recursive: true });
  writeFileSync(
    join(scriptsCheckDir, "dispatch-gate-decision.mjs"),
    readFileSync(GATE_PATH, "utf8"),
    "utf8",
  );
  for (const name of collectStaticSiblingClosure(
    "dispatch-gate-decision.mjs",
  )) {
    writeFileSync(
      join(scriptsCheckDir, name),
      readFileSync(join(HERE, name), "utf8"),
      "utf8",
    );
  }
  writeFileSync(
    join(scriptsCheckDir, "retirement-refused-door-core.mjs"),
    stubSource,
    "utf8",
  );
  return join(scriptsCheckDir, "dispatch-gate-decision.mjs");
}

const STUB_EXPORTS = `
export const REFUSED_STATE = { STALE: "STALE_DONE_PREDATES_DROP", RUNNER_CONTRACT: "CONSUMPTION_REFUSED_RUNNER_CONTRACT" };
export const REFUSED_STATE_EXPECTED_REASON = { STALE_DONE_PREDATES_DROP: "DONE_PREDATES_DROPPED_AT", CONSUMPTION_REFUSED_RUNNER_CONTRACT: "CONSUMPTION_REFUSED_RUNNER_CONTRACT" };
export const REFUSED_DOOR_CODE = { NOT_REFUSED_TYPE: "NOT_REFUSED_TYPE" };
`;
const STUB_THROWS = `${STUB_EXPORTS}export function judgeRefusedDoor() { throw new Error("injected judge failure"); }\n`;
const STUB_NOT_R = `${STUB_EXPORTS}export function judgeRefusedDoor() { return { code: "NOT_REFUSED_TYPE", open: false }; }\n`;

// ---------------------------------------------------------------------------
// §B 게이트
// ---------------------------------------------------------------------------

test("§B-1 STALE R형 라운드(은퇴 기록 없음): 그림자 줄 «정확히 1개» refused-door=OPEN_R · 화면에 «아무것도 막지 않음» 글자 · 이름표 일치", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const r = runGateAt(GATE_PATH, world);
    const lines = shadowLines(r.stderr);
    assert.equal(lines.length, 1, `그림자 줄 1개 기대, stderr: ${r.stderr}`);
    assert.equal(lines[0].code, REFUSED_DOOR_CODE.OPEN_R);
    assert.equal(lines[0].label, LABEL);
    assert.match(lines[0].raw, /아무것도 막지 않음 · 기록 0/);
    assert.equal(r.stdout.includes("refused-door="), false);
  });
});

test("§B-2 러너 계약 R형 라운드: 그림자 줄 1개 refused-door=OPEN_R", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "RUNNER" });
    const r = runGateAt(GATE_PATH, world);
    const lines = shadowLines(r.stderr);
    assert.equal(lines.length, 1, `stderr: ${r.stderr}`);
    assert.equal(lines[0].code, REFUSED_DOOR_CODE.OPEN_R);
  });
});

test("§B-3 R형 아님(거부 증거 없는 평범한 미소비 라운드): 그림자 줄 0개 -- «판정 대상 아님»", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "PLAIN" });
    const r = runGateAt(GATE_PATH, world);
    assert.equal(shadowLines(r.stderr).length, 0, `stderr: ${r.stderr}`);
    assert.equal(r.stderr.includes("refused-door="), false);
  });
});

// 게이트는 첫 실행에서 task 파일에 결과 경로 블록을 «제자리 주입» 하므로(두 번째
// 실행은 화면 줄이 달라진다) 비교할 실행마다 «새 세계» 를 만들고, 임시 폴더 경로는
// <DIR> 로 정규화해 비교한다.
function runFreshWorld(worldOptions, stubSource) {
  return withFixtureDir((dir) => {
    const world = buildWorld(dir, worldOptions);
    const gatePath =
      stubSource === undefined
        ? GATE_PATH
        : stageGateWithStubCore(join(dir, "staged"), stubSource);
    const r = runGateAt(gatePath, world);
    return {
      status: r.status,
      stdout: r.stdout.split(dir).join("<DIR>"),
      stderr: r.stderr.split(dir).join("<DIR>"),
    };
  });
}

test("§B-4 게이트 결정 · 종료 코드 무변: R형 세계에서 «코어를 판정 대상 아님으로 고정한 clone» 과 stdout · 종료 코드가 같고 stderr 는 그림자 줄 1개만 다르다", () => {
  const live = runFreshWorld({ kind: "STALE" });
  const baseline = runFreshWorld({ kind: "STALE" }, STUB_NOT_R);
  assert.equal(shadowLines(live.stderr).length, 1);
  assert.equal(shadowLines(baseline.stderr).length, 0);
  assert.equal(live.status, baseline.status, "종료 코드 무변");
  assert.notEqual(live.status, 0, "은퇴 기록이 없으니 원래 REJECT 다");
  assert.equal(live.stdout, baseline.stdout, "stdout 무변");
  assert.equal(
    stripShadowLines(live.stderr),
    stripShadowLines(baseline.stderr),
    "그림자 줄을 뺀 stderr 는 바이트 무변",
  );
});

test("§B-5 판정 함수 실패(주입): 코어가 던져도 게이트 결정 · 종료 코드 · stdout · stderr 가 «비R형 기준선» 과 바이트가 같다(그림자 줄도 0)", () => {
  const thrown = runFreshWorld({ kind: "STALE" }, STUB_THROWS);
  const baseline = runFreshWorld({ kind: "STALE" }, STUB_NOT_R);
  assert.equal(thrown.status, baseline.status);
  assert.notEqual(thrown.status, 0);
  assert.equal(thrown.stdout, baseline.stdout);
  assert.equal(thrown.stderr, baseline.stderr);
  assert.equal(thrown.stderr.includes("injected judge failure"), false);
});

test("§B-5b 비R형(PLAIN) 세계에서도 코어 대역 3종(실제 · 판정 대상 아님 · 던짐)의 화면 · 종료 코드가 바이트 무변 -- 비R형은 어느 경우에도 새 줄이 없다", () => {
  const real = runFreshWorld({ kind: "PLAIN" });
  const notR = runFreshWorld({ kind: "PLAIN" }, STUB_NOT_R);
  const thrown = runFreshWorld({ kind: "PLAIN" }, STUB_THROWS);
  for (const r of [notR, thrown]) {
    assert.equal(r.status, real.status);
    assert.equal(r.stdout, real.stdout);
    assert.equal(r.stderr, real.stderr);
  }
  assert.equal(shadowLines(real.stderr).length, 0);
});

test("§B-6 위조 변형 5종이 게이트 줄에서도 «서로 다른 코드» -- 틀린 사유 · 사유 둘 다 참 · 틀린 지문 · 다른 라운드 증거 · 결과 아카이브 없음", () => {
  const cases = [
    {
      name: "틀린 사유",
      options: { kind: "STALE", tamperReceipt: true, makeRefusalRecord: true },
      expected: REFUSED_DOOR_CODE.REASON_MISMATCH,
    },
    {
      name: "사유 둘 다 참",
      options: { kind: "RUNNER", alsoStale: true },
      expected: REFUSED_DOOR_CODE.REASON_AMBIGUOUS,
    },
    {
      name: "틀린 지문",
      options: { kind: "STALE", archive: "wrongFingerprint" },
      expected: REFUSED_DOOR_CODE.FINGERPRINT_MISMATCH,
    },
    {
      name: "다른 라운드 증거",
      options: { kind: "STALE", archive: "otherRound" },
      expected: REFUSED_DOOR_CODE.ARCHIVE_ECHO_MISMATCH,
    },
    {
      name: "결과 아카이브 없음",
      options: { kind: "STALE", archive: "missing" },
      expected: REFUSED_DOOR_CODE.ARCHIVE_MISSING,
    },
    {
      name: "봉투 결속 어긋남",
      options: { kind: "STALE", archive: "badBinding" },
      expected: REFUSED_DOOR_CODE.ENVELOPE_BINDING_INVALID,
    },
    {
      name: "러너 영수증 변조(사유 재확인 불가)",
      options: { kind: "RUNNER", tamperReceipt: true },
      expected: REFUSED_DOOR_CODE.REASON_UNCONFIRMED,
    },
  ];
  const seen = new Set();
  for (const c of cases) {
    withFixtureDir((dir) => {
      const world = buildWorld(dir, c.options);
      if (c.options.makeRefusalRecord) {
        writeRunnerRefusal(dir, world.label, world.resultText, true);
      }
      const r = runGateAt(GATE_PATH, world);
      const lines = shadowLines(r.stderr);
      assert.equal(lines.length, 1, `${c.name}: stderr ${r.stderr}`);
      assert.equal(lines[0].code, c.expected, c.name);
      assert.notEqual(r.status, 0, `${c.name}: 여전히 REJECT`);
      seen.add(lines[0].code);
    });
  }
  assert.equal(seen.size, cases.length, "서로 다른 코드");
});

function writeRecordForWorld(world, archiveFingerprintClaimed) {
  const write = writeRetirementRecord({
    role: "CODER",
    harnessDir: world.dir,
    harnessTaskLabel: world.label,
    archivePath: "rounds/CODER-r1.md",
    archiveFingerprintClaimed,
    blockReasonCode: STALE_REASON,
    successorLabel: `${world.label}-next`,
    recordedAt: "2026-11-03 10:02:00 KST",
    evidence: "synthetic record for the shadow-line absence test",
  });
  assert.equal(write.ok, true, `기록 작성 전제: ${write.reason}`);
}

test("§B-7 은퇴 기록이 «이미 있는» 라운드(RETIRED 이든 거부이든)는 화면에 그림자 줄 0 -- 기록이 없는 R형에서만 줄이 나온다", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    writeRecordForWorld(world, sha256(world.resultText));
    const r = runGateAt(GATE_PATH, world);
    assert.equal(r.status, 0, `RETIRED -> ALLOW 기대, stderr: ${r.stderr}`);
    assert.equal(shadowLines(r.stderr).length, 0);
  });
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    writeRecordForWorld(world, FP_OTHER);
    const r = runGateAt(GATE_PATH, world);
    assert.notEqual(r.status, 0, "틀린 지문 기록은 소비자 쪽에서 거부");
    assert.equal(shadowLines(r.stderr).length, 0);
  });
});

test("§B-8 이 줄을 읽는 코드는 없다: 저장소 안에서 `refused-door=` 를 만드는 곳은 게이트 한 곳뿐이고 읽는 곳은 시험뿐이다", () => {
  const gateSource = readFileSync(GATE_PATH, "utf8");
  const gateCodeOnly = gateSource
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  assert.equal(gateCodeOnly.split("refused-door=").length - 1, 1);
  const cliSource = readFileSync(
    join(HERE, "retirement-auto-author-shadow-cli.mjs"),
    "utf8",
  );
  const cliCodeOnly = cliSource
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  assert.equal(cliCodeOnly.includes("refused-door="), false);
  assert.equal(cliCodeOnly.split("rdoor=").length - 1, 2); // 정상 꼬리 + OBSERVATION_ERROR 꼬리
});

// ---------------------------------------------------------------------------
// §C 그림자 CLI
// ---------------------------------------------------------------------------

function cliArgs(world, extra = {}) {
  return {
    role: "CODER",
    taskId: world.label,
    harnessDir: world.dir,
    doneAt: "2026-11-03 10:30:00 KST",
    ...extra,
  };
}

test("§C-1 R형 입력(--at=REFUSED): 지점 꼬리 «앞» 에 ` rdoor=<코드>` 꼬리가 붙고 그 꼬리만 떼면 같은 호출의 다른 꼬리 줄과 바이트가 같다", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const withTail = buildShadowLine(
      cliArgs(world, { observationPoint: "REFUSED" }),
    );
    // HYK-419-refused-door-shadow-2: rdoor 는 지점 꼬리 앞 · 줄 맨 끝은 지점 꼬리다
    // (S1 기록 파서가 지점 꼬리를 줄 끝에 고정해 읽는다).
    assert.match(withTail, / rdoor=OPEN_R at=REFUSED gate=\S+ successor=\S+$/);
    const injected = buildShadowLine(
      cliArgs(world, {
        observationPoint: "REFUSED",
        refusedDoorJudgeFn: () => ({ code: "X" }),
      }),
    );
    assert.equal(
      withTail.replace(" rdoor=OPEN_R", ""),
      injected.replace(" rdoor=X", ""),
    );
    assert.equal(withTail.split(" rdoor=").length - 1, 1);
  });
});

test("§C-2 R형이 아닌 입력(지점 없음 · 다른 지점)의 줄은 꼬리가 없고, 판정 함수는 호출조차 되지 않는다", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    let calls = 0;
    const spy = () => {
      calls += 1;
      return { code: "SHOULD_NOT_APPEAR" };
    };
    for (const observationPoint of [
      undefined,
      "DONE",
      "BLOCKED_TERMINATION",
      "refused",
    ]) {
      const line = buildShadowLine(
        cliArgs(world, { observationPoint, refusedDoorJudgeFn: spy }),
      );
      assert.equal(line.includes("rdoor="), false, `지점 ${observationPoint}`);
    }
    assert.equal(calls, 0);
  });
});

test("§C-3 R형 입력에서 판정 함수가 던지면 ` rdoor=OBSERVATION_ERROR` 로 정직하게 적고 앞부분 · 반환(던지지 않음)은 그대로다", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const line = buildShadowLine(
      cliArgs(world, {
        observationPoint: "REFUSED",
        refusedDoorJudgeFn: () => {
          throw new Error("boom");
        },
      }),
    );
    assert.match(line, /^retire-author-shadow: /);
    assert.match(
      line,
      / rdoor=OBSERVATION_ERROR at=REFUSED gate=\S+ successor=\S+$/,
    );
    assert.equal(line.includes("boom"), false);
  });
});

test("§C-4 기록 작성 · 반납 호출 0: 표지가 켜져 있고 작성기가 호출되면 던지게 해 두어도 R형 입력의 줄에 wrote=/write= 가 없다", () => {
  withFixtureDir((dir) => {
    const world = buildWorld(dir, { kind: "RUNNER" });
    const line = buildShadowLine(
      cliArgs(world, {
        observationPoint: "REFUSED",
        flagExistsFn: () => true,
        writeRecordFn: () => {
          throw new Error("작성기가 불리면 안 된다");
        },
      }),
    );
    assert.match(line, / rdoor=OPEN_R at=REFUSED gate=\S+ successor=\S+$/);
    assert.equal(/ wrote=| write=FAILED/.test(line), false);
    const source = readFileSync(
      join(HERE, "retirement-auto-author-shadow-cli.mjs"),
      "utf8",
    );
    const tailFn = source.slice(
      source.indexOf("function buildRefusedDoorTail"),
      source.indexOf("export function buildShadowLine"),
    );
    assert.equal(
      /writeRetirementRecord|writeRecordFn|spawn(Sync)?\(|execFile|writeFileSync/.test(
        tailFn,
      ),
      false,
    );
  });
});

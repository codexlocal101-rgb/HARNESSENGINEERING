// HYK-419-gate-author-1 (S3 · 책임자 판정 2026-12-15 1320 · PM 설계 1R §다 S3 §칠 §바) --
// 다음 배달 게이트가 «은퇴 기록이 없는 거부형(R형) 라운드»의 은퇴 기록을 표지
// (retire-author-write.flag)가 켜졌을 때만 한 번 쓰고, 기존 소비자(게이트 은퇴 축 · 어댑터)가
// 그것을 받아 자리를 반납하는 결선의 시험.
//
// 구성:
//   §A 표지 꺼짐 = 바이트 무변(라운드 꼴 표)
//   §B «사람 손 0» 합성 칸 -- 합성 STALE · 러너 계약(실제 relay 거부 길이 만든 세계) 라운드
//   §C 위조 저항 -- 기존 소비자(게이트 은퇴 축 · 어댑터)가 위조 변형을 각각 거부
//   §D 한 번만 쓰기   §E 쓰기 실패가 배달을 막지 않음   §F successorLabel 대조(그림자)
//   §G 거부 소비 시도는 쓰지 않는다   §H 작성 판단 단위 칸(층별 변이 표의 킬러)   §I 등록 · 구조
//
// ⛔실제 관제실 · 실제 저장소 `.harness` · 실제 원장을 읽거나 쓰지 않는다 -- 모든 파일은
// mkdtemp 안에서만 만들고, 표지 파일도 임시 폴더 안에 «합성»한다(진짜 관제실 표지 파일은
// 만들지 않는다). 시각은 전부 문자열 고정값이고 로컬 시각 생성자 · toLocale* 에 기대지 않는다.
// 자식 `node --test` 를 띄우지 않으므로 리포터 · Node 판 모양에 기대지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { writeLedger } from "./reject-streak.mjs";
import {
  createEmptyLedger,
  admitReservation,
} from "../supervisor/admission-ledger-core.mjs";
import { writeRetirementRecord } from "./retirement-record-writer.mjs";
import { RETIREMENT_BLOCK_REASON } from "./retirement-record-core.mjs";
import {
  authorRetirementRecordAtGate,
  compareSuccessorLabels,
  isGateAuthorFlagOn,
  resolveGateAuthorFlagPath,
  GATE_AUTHOR_CALL_SITE,
  GATE_AUTHOR_FLAG_DEFAULT_PATH,
  GATE_AUTHOR_FLAG_ENV,
  GATE_AUTHOR_OUTCOME,
  GATE_AUTHOR_RECORD_SOURCE,
} from "./retirement-gate-author.mjs";
import {
  resolveRetireAuthorWriteFlagPath,
  RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH,
} from "./retirement-auto-author-shadow-cli.mjs";
import { checkRelayHandshake, parseKstTimestamp } from "./relay-handshake.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE_PATH = join(HERE, "dispatch-gate-decision.mjs");
const ADAPTER_PATH = join(HERE, "admission-completion-adapter.mjs");

const LABEL = "HYK-9419-gate-author-round";
const NEXT_LABEL = `${LABEL}-next`;
const STALE_REASON = RETIREMENT_BLOCK_REASON.DONE_PREDATES_DROPPED_AT;
const RUNNER_REASON =
  RETIREMENT_BLOCK_REASON.CONSUMPTION_REFUSED_RUNNER_CONTRACT;
const ONE_B_BLOCK =
  "1b_exec_line: node scripts/check/dispatch-gate-decision.mjs <task-path>\n1b_shown: ALLOW 또는 REJECT 한 줄과 사유\n1b_reach_path: CLI 종료코드가 관제실 화면에 즉시 뜬다\n";
// 게이트가 이 결선에서 stderr 에 남기는 그림자 줄의 공통 머리(닫힌 낱말만 뒤따른다).
const AUTHOR_SHADOW_RE =
  /^dispatch-gate-decision \(shadow -- 아무것도 막지 않음\) (retire-gate-author|successor-compare|retire-gate-release)=(\S+)(?: door=(\S+))? label=(\S+)$/gm;

// ---------------------------------------------------------------------------
// 공용 도우미
// ---------------------------------------------------------------------------

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function envelopeArchiveText(body, { omitSha = false, wrongSha = false } = {}) {
  const sha = wrongSha ? "0".repeat(64) : sha256(body);
  const shaField = omitSha ? "" : ` content_sha256=${sha}`;
  return `<!-- envelope-archive: role=CODER archived_at=2026-11-03 09:00:00 KST kind=unconsumed_result${shaField} -->\n${body}`;
}

function listTree(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir, { withFileTypes: true })
      .map((d) => d)
      .sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const rel = prefix === "" ? name.name : `${prefix}/${name.name}`;
      if (name.isDirectory()) walk(join(dir, name.name), rel);
      else out.push(rel);
    }
  };
  walk(root, "");
  return out;
}

// 합성 세계 -- harnessDir(= `<dir>/harness`)에는 하네스 파일만, 원장 · 표지 · 잠금은
// `<dir>/side` 에 둔다(`.harness` 파일 목록 비교가 사이드 파일에 흔들리지 않게).
//   kind: STALE(DONE 이 dropped_at 보다 앞) | RUNNER(러너 계약 거부 기록 + 영수증) |
//         PLAIN(거부 증거 없는 미소비 = N형) | BOOTSTRAP(결과 파일 없음)
//   archive: ok | missing | wrongFingerprint | otherRound | badBinding | twoCopies
//   record:  없음 | ok | wrongFingerprint | wrongReason | otherLabel (사람 손 기록 합성)
// 세계 객체(경로 묶음) -- 합성 세계와 relay 세계가 같은 모양을 쓴다.
function makeWorldObject({
  dir,
  harnessDir,
  sideDir,
  rejectLedgerPath,
  resultText,
}) {
  return {
    dir,
    harnessDir,
    sideDir,
    taskPath: join(harnessDir, "coder-task.md"),
    rejectLedgerPath,
    admissionLedgerPath: join(sideDir, "admission-ledger.json"),
    flagPath: join(sideDir, "retire-author-write.flag"),
    neverFlagPath: join(sideDir, "never-created.flag"),
    lockPath: join(sideDir, "admission.lock"),
    resultText,
  };
}

// 이 라벨의 예약이 ACTIVE 로 «막고 있는» 합성 admission 원장(정식 입장 함수로 만든다).
function writeAdmissionLedger(path, { label, epoch, now }) {
  const admit = admitReservation(createEmptyLedger(epoch), {
    reservationId: label,
    cap: 2,
    now,
    role: "CODER",
    seatKey: null,
  });
  assert.equal(admit.ok, true, "전제: 합성 예약 입장");
  writeFileSync(path, `${JSON.stringify(admit.ledger)}\n`, "utf8");
}

function buildWorld(dir, options = {}) {
  const { kind, archive, tamperReceipt, alsoStale, record, nextLabel } = {
    kind: "STALE",
    archive: "ok",
    tamperReceipt: false,
    alsoStale: false,
    record: null,
    nextLabel: NEXT_LABEL,
    ...options,
  };
  const harnessDir = join(dir, "harness");
  const sideDir = join(dir, "side");
  mkdirSync(join(harnessDir, "rounds"), { recursive: true });
  mkdirSync(sideDir, { recursive: true });
  const doneAt =
    kind === "STALE" || alsoStale
      ? "2026-11-03 09:00:00 KST"
      : "2026-11-03 10:30:00 KST";
  const resultText = `task_id: ${LABEL}\n>>> DONE: CODER @ ${doneAt}\n`;
  if (kind !== "BOOTSTRAP") {
    writeFileSync(join(harnessDir, "coder.md"), resultText, "utf8");
    writeFileSync(
      join(harnessDir, "rounds", "coder-task-r1.md"),
      `task_id: ${LABEL}\ndropped_at: 2026-11-03 10:00 KST\n${ONE_B_BLOCK}`,
      "utf8",
    );
    writeArchive(harnessDir, archive, resultText, doneAt);
  }
  if (kind === "RUNNER") {
    writeRunnerRefusal(harnessDir, LABEL, resultText, tamperReceipt);
  }
  const taskPath = join(harnessDir, "coder-task.md");
  writeFileSync(
    taskPath,
    `task_id: ${nextLabel}\ndropped_at: 2026-11-03 11:00 KST\n${ONE_B_BLOCK}`,
    "utf8",
  );
  const rejectLedgerPath = join(sideDir, "reject-streak.json");
  writeLedger(rejectLedgerPath, { schema_version: 1, issues: {} });
  const world = makeWorldObject({
    dir,
    harnessDir,
    sideDir,
    rejectLedgerPath,
    resultText,
  });
  assert.equal(world.taskPath, taskPath);
  writeAdmissionLedger(world.admissionLedgerPath, {
    label: LABEL,
    epoch: "2026-11-03T00:00:00.000Z",
    now: "2026-11-03T08:00:00.000Z",
  });
  if (record) writeHandRecord(world, record);
  return world;
}

function writeArchive(harnessDir, archive, resultText, doneAt) {
  if (archive === "missing") return;
  let body = resultText;
  if (archive === "wrongFingerprint") body = `${resultText}tampered\n`;
  if (archive === "otherRound") {
    body = `task_id: HYK-9999-some-other-round\n>>> DONE: CODER @ ${doneAt}\n`;
  }
  if (archive === "oneByte") {
    // 머리의 content_sha256 은 «원래 본문»의 값 그대로 두고 본문 한 글자만 바꾼다.
    const original = envelopeArchiveText(resultText);
    writeFileSync(
      join(harnessDir, "rounds", "CODER-r1.md"),
      original.replace(">>> DONE", ">>> DONF"),
      "utf8",
    );
    return;
  }
  writeFileSync(
    join(harnessDir, "rounds", "CODER-r1.md"),
    envelopeArchiveText(body, { wrongSha: archive === "badBinding" }),
    "utf8",
  );
  if (archive === "twoCopies") {
    writeFileSync(
      join(harnessDir, "rounds", "CODER-r2.md"),
      envelopeArchiveText(body),
      "utf8",
    );
  }
}

// relay-handshake.mjs persistRunnerContractRefusalRecordIfApplicable 가 남기는 것과 같은 모양.
function writeRunnerRefusal(harnessDir, label, resultText, tamperReceipt) {
  const headCommit = "b".repeat(40);
  const receiptBody = JSON.stringify({
    schema_version: 2,
    runner_exit: 1,
    runner_status: "TESTS_FAILED",
    head_commit: headCommit,
    finished_at: "2026-11-03 09:55:00 KST",
  });
  writeFileSync(
    join(harnessDir, "runner-receipt-run4.json"),
    tamperReceipt
      ? receiptBody.replace("TESTS_FAILED", "TESTS_FAILEX")
      : receiptBody,
    "utf8",
  );
  mkdirSync(join(harnessDir, "receipts"), { recursive: true });
  const refusal = {
    label,
    role: "CODER",
    blockReasonCode: RUNNER_REASON,
    resultFingerprintSha256: sha256(resultText),
    receipts: [
      {
        path: "runner-receipt-run4.json",
        sha256: sha256(receiptBody),
        runner_exit: 1,
        head_commit: headCommit,
      },
    ],
    reason: "consecutive runner receipt gate (HYK-485): runner_exit=1",
    recordedAt: "2026-11-03T01:00:00.000Z",
  };
  writeFileSync(
    join(harnessDir, "receipts", `CODER-runner-contract-refused-${label}.json`),
    `${JSON.stringify(refusal, null, 2)}\n`,
    "utf8",
  );
}

// 사람 손으로 쓴 은퇴 기록 합성(진짜 작성기 · 변형 한 가지씩).
function writeHandRecord(world, variant) {
  const resultFp = sha256(world.resultText);
  const base = {
    role: "CODER",
    harnessDir: world.harnessDir,
    harnessTaskLabel: LABEL,
    archivePath: "rounds/CODER-r1.md",
    archiveFingerprintClaimed: resultFp,
    blockReasonCode: STALE_REASON,
    successorLabel: NEXT_LABEL,
    recordedAt: "2026-11-03 10:02:00 KST",
    evidence: { source: "hand-written test record" },
  };
  const variants = {
    ok: {},
    wrongFingerprint: { archiveFingerprintClaimed: "c".repeat(64) },
    wrongReason: { blockReasonCode: RUNNER_REASON },
    otherLabel: { harnessTaskLabel: "HYK-9999-someone-else" },
    runnerOk: {
      blockReasonCode: RUNNER_REASON,
      evidenceReceiptPath: `receipts/CODER-runner-contract-refused-${LABEL}.json`,
    },
    otherSuccessor: { successorLabel: "HYK-0000-a-different-next-round" },
  };
  const result = writeRetirementRecord({ ...base, ...variants[variant] });
  assert.equal(result.ok, true, `전제: 사람 손 기록 합성 ${result.reason}`);
}

function normalize(world, text) {
  return String(text ?? "")
    .split(world.dir)
    .join("<DIR>")
    .replace(/"recordedAt":"[^"]*"/g, '"recordedAt":"<T>"')
    .replace(/\\/g, "/");
}

// flag: "on"(합성 표지 파일 생성 · env 가 그 경로를 가리킴) | "off"(env 가 «없는 경로»)
//       | "default"(env 미설정 -> 기본 경로)
function runGate(gatePath, world, { flag = "off", extraEnv = {} } = {}) {
  const env = { ...process.env };
  delete env.RETIRE_AUTHOR_WRITE_FLAG_PATH;
  delete env.DISPATCH_RECEIPT_PATH;
  env.ADMISSION_LEDGER_PATH = world.admissionLedgerPath;
  env.ADMISSION_LOCK_PATH = world.lockPath;
  if (flag === "on") {
    writeFileSync(world.flagPath, "on\n", "utf8");
    env.RETIRE_AUTHOR_WRITE_FLAG_PATH = world.flagPath;
  } else if (flag === "off") {
    env.RETIRE_AUTHOR_WRITE_FLAG_PATH = world.neverFlagPath;
  }
  Object.assign(env, extraEnv);
  const result = spawnSync(
    process.execPath,
    [
      gatePath,
      world.taskPath,
      "--ledger",
      world.rejectLedgerPath,
      "--admission-ledger-path",
      world.admissionLedgerPath,
    ],
    { encoding: "utf8", env },
  );
  return {
    status: result.status,
    stdout: normalize(world, result.stdout),
    stderr: normalize(world, result.stderr),
  };
}

function shadowLines(stderr) {
  return [...stderr.matchAll(AUTHOR_SHADOW_RE)].map((m) => ({
    kind: m[1],
    word: m[2],
    door: m[3],
    label: m[4],
    raw: m[0],
  }));
}

function stripAuthorShadowLines(stderr) {
  return stderr.replace(AUTHOR_SHADOW_RE, "").replace(/\n\n+/g, "\n");
}

function retirementFiles(world) {
  const dir = join(world.harnessDir, "retirements");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

function readLedger(world) {
  return JSON.parse(readFileSync(world.admissionLedgerPath, "utf8"));
}

function reservationStatus(world) {
  return readLedger(world).reservations[LABEL]?.status;
}

function runAdapter(world, label = LABEL) {
  const env = { ...process.env };
  env.ADMISSION_LEDGER_PATH = world.admissionLedgerPath;
  env.ADMISSION_LOCK_PATH = world.lockPath;
  const r = spawnSync(
    process.execPath,
    [ADAPTER_PATH, label, world.harnessDir, "RETIREMENT_RELEASED", "CODER"],
    { encoding: "utf8", env },
  );
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// 게이트의 «정적 import 닫힘»(같은 폴더 `./x.mjs` 만)을 소스에서 직접 구한다 --
// dispatch-gate-decision-deps.mjs 에 기대지 않는다(그 파일은 설치 복사 목록 밖이라 이
// 시험을 설치 대상에 둘 수 없게 만든다). 새 정적 import 가 생기면 닫힘이 스스로 따라간다.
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

// 격리 clone: 실제 게이트 + 실제 형제 닫힘을 임시 폴더에 올리고, 지정한 형제만 시험이
// 정한 «대역»으로 바꾼다.
function stageGate(stageDir, overrides = {}) {
  const scriptsCheckDir = join(stageDir, "scripts", "check");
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
      overrides[name] ?? readFileSync(join(HERE, name), "utf8"),
      "utf8",
    );
  }
  return join(scriptsCheckDir, "dispatch-gate-decision.mjs");
}

// 작성 모듈을 «아무것도 안 하는 대역» 으로 바꾼 clone = 이 조각의 모든 동작이 꺼진 게이트.
const STUB_AUTHOR_OFF = `
export const GATE_AUTHOR_CALL_SITE = { DELIVERY_GATE: "DELIVERY_GATE" };
export const GATE_AUTHOR_OUTCOME = { WROTE: "WROTE" };
export const GATE_AUTHOR_RECORD_SOURCE = "retirement-gate-author";
export function authorRetirementRecordAtGate() { return { attempted: false }; }
export function compareSuccessorLabels() { return "NONE"; }
export function isGateAuthorFlagOn() { return false; }
`;

// HYK-419-flagpin-1: «표지 환경변수 미설정(= 기본 경로)» 칸(§A-2)은 작성 모듈의 기본 경로
// (`GATE_AUTHOR_FLAG_DEFAULT_PATH` = 관제실 루트 + `/retire-author-write.flag`)를 본다. 그
// 경로가 진짜 관제실이면 이 칸의 답이 «그 기계에 진짜 표지가 있는가» 에 달려 버린다(S4 에서
// 표지를 켠 기계에서 빨강). 그래서 이 칸 전용으로 작성 모듈 clone 의 기본 경로 한 줄만
// «어느 OS 에서도 없는 경로»(임시 폴더 아래 만들지 않는 폴더의 파일)로 갈아 끼운 게이트 clone
// 위에서 돈다 -- env 미설정 → 기본 경로 해석 코드는 그대로 타고, 가리키는 곳만 없는 곳이다.
// 기존 stageGate 이음매(형제 소스 갈아 끼우기)만 쓴다.
const ABSENT_FLAG_DEFAULT_PATH = `${tmpdir().replace(/\\/g, "/")}/hyk419-flagpin-never-created-control-room/retire-author-write.flag`;

function authorModuleWithAbsentDefaultFlag() {
  const original = readFileSync(
    join(HERE, "retirement-gate-author.mjs"),
    "utf8",
  );
  const pinned = original.replace(
    /^export const GATE_AUTHOR_FLAG_DEFAULT_PATH = .*;$/m,
    `export const GATE_AUTHOR_FLAG_DEFAULT_PATH = ${JSON.stringify(ABSENT_FLAG_DEFAULT_PATH)};`,
  );
  assert.notEqual(
    pinned,
    original,
    "전제: 작성 모듈의 기본 경로 한 줄을 찾아 갈아 끼웠다",
  );
  return pinned;
}

// ---------------------------------------------------------------------------
// §A 표지 꺼짐 = 바이트 무변 (판정 1320 §2 · 첫 일)
// ---------------------------------------------------------------------------

const KIND_MATRIX = [
  { name: "R형 STALE · 기록 없음", options: { kind: "STALE" } },
  { name: "R형 러너 계약 · 기록 없음", options: { kind: "RUNNER" } },
  {
    name: "N형(거부 증거 없는 미소비) · 기록 없음",
    options: { kind: "PLAIN" },
  },
  { name: "결과 파일 없음(첫 배달)", options: { kind: "BOOTSTRAP" } },
  {
    name: "은퇴 기록 있음 · 정상 기록(RETIRED -> 허용)",
    options: { kind: "STALE", record: "ok" },
  },
  {
    name: "은퇴 기록 있음 · 틀린 지문(거부)",
    options: { kind: "STALE", record: "wrongFingerprint" },
  },
  {
    name: "R형 STALE · 아카이브 없음",
    options: { kind: "STALE", archive: "missing" },
  },
  {
    name: "R형 러너 계약 · 영수증 변조",
    options: { kind: "RUNNER", tamperReceipt: true },
  },
];

function snapshotWorldOutcome(world, run) {
  return {
    status: run.status,
    stdout: run.stdout,
    stderr: run.stderr,
    harnessFiles: listTree(world.harnessDir),
    admissionLedger: readFileSync(world.admissionLedgerPath, "utf8"),
    rejectLedger: readFileSync(world.rejectLedgerPath, "utf8"),
  };
}

for (const kindCase of KIND_MATRIX) {
  test(`§A 표지 꺼짐 바이트 무변: ${kindCase.name} -- 이 조각이 꺼진 clone 과 결정 · 종료 코드 · 화면 · 원장 2파일 · .harness 파일 목록이 같다`, () => {
    const real = withTempDir("gaA-real-", (dir) => {
      const world = buildWorld(dir, kindCase.options);
      return snapshotWorldOutcome(
        world,
        runGate(GATE_PATH, world, { flag: "off" }),
      );
    });
    const baseline = withTempDir("gaA-base-", (dir) => {
      const world = buildWorld(dir, kindCase.options);
      const stagedGate = stageGate(join(dir, "staged"), {
        "retirement-gate-author.mjs": STUB_AUTHOR_OFF,
      });
      return snapshotWorldOutcome(
        world,
        runGate(stagedGate, world, { flag: "off" }),
      );
    });
    assert.deepEqual(real, baseline);
    assert.equal(
      /retire-gate-author=|successor-compare=|retire-gate-release=/.test(
        real.stderr,
      ),
      false,
      "표지 꺼짐: 이 조각의 그림자 줄이 나오면 안 된다",
    );
    assert.equal(
      real.harnessFiles.some((f) => f.startsWith("retirements/")),
      kindCase.options.record !== undefined && kindCase.options.record !== null,
      "표지 꺼짐: 사람이 쓴 기록 밖에 retirements 파일이 생기면 안 된다",
    );
  });
}

test("§A-2 «표지 환경변수 미설정»(기본 경로) 도 꺼짐이다 -- 이 기계에는 관제실 표지 파일이 없고, 결정 · 화면이 꺼진 clone 과 같다", () => {
  const real = withTempDir("gaA2-real-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const pinnedGate = stageGate(join(dir, "staged"), {
      "retirement-gate-author.mjs": authorModuleWithAbsentDefaultFlag(),
    });
    return snapshotWorldOutcome(
      world,
      runGate(pinnedGate, world, { flag: "default" }),
    );
  });
  const baseline = withTempDir("gaA2-base-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const stagedGate = stageGate(join(dir, "staged"), {
      "retirement-gate-author.mjs": STUB_AUTHOR_OFF,
    });
    return snapshotWorldOutcome(
      world,
      runGate(stagedGate, world, { flag: "default" }),
    );
  });
  assert.deepEqual(real, baseline);
  assert.notEqual(real.status, 0, "은퇴 기록이 없으니 원래 REJECT 다");
});

test("§A-3 표지 검사를 지우면 이 칸들이 빨개진다는 «증거 칸»: 표지가 켜진 같은 세계는 꺼진 세계와 결정이 다르다(헛시험 아님)", () => {
  const off = withTempDir("gaA3-off-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    return runGate(GATE_PATH, world, { flag: "off" });
  });
  const on = withTempDir("gaA3-on-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    return runGate(GATE_PATH, world, { flag: "on" });
  });
  assert.notEqual(off.status, 0);
  assert.equal(on.status, 0);
});

// ---------------------------------------------------------------------------
// §B «사람 손 0» 합성 칸 -- 표지를 켠 합성 세계에서 기록 1 · ALLOW · 예약 COMPLETED
// ---------------------------------------------------------------------------

function assertAuthoredRecord(
  world,
  expectedReason,
  {
    label = LABEL,
    next = NEXT_LABEL,
    archivePath = "rounds/CODER-r1.md",
    ...extra
  } = {},
) {
  const files = retirementFiles(world);
  assert.deepEqual(files, ["CODER-retire-r1.json"], "기록은 정확히 1개");
  const record = JSON.parse(
    readFileSync(join(world.harnessDir, "retirements", files[0]), "utf8"),
  );
  assert.equal(record.role, "CODER");
  assert.equal(record.harnessTaskLabel, label);
  assert.equal(record.archivePath, archivePath);
  assert.equal(record.archiveFingerprintClaimed, sha256(world.resultText));
  assert.equal(record.blockReasonCode, expectedReason);
  assert.equal(record.successorLabel, next);
  assert.equal(record.evidence.source, GATE_AUTHOR_RECORD_SOURCE);
  assert.equal(record.evidence.callSite, "DELIVERY_GATE");
  assert.equal(record.evidence.refusedDoor, "OPEN_R");
  assert.equal(typeof record.recordedAt, "string");
  for (const [key, value] of Object.entries(extra)) {
    assert.equal(record[key], value, key);
  }
  return record;
}

test("사람 손 0 ① 합성 STALE 라운드: 표지 켜짐 -> 게이트가 기록 1개를 쓰고 · 기존 은퇴 축이 그것을 받아 ALLOW(종료 0) · 어댑터가 예약을 COMPLETED(RETIREMENT_RELEASED)로 반납", () => {
  withTempDir("gaB1-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    assert.equal(reservationStatus(world), "ACTIVE", "전제: 자리가 막혀 있다");
    const off = withTempDir("gaB1-off-", (offDir) => {
      const offWorld = buildWorld(offDir, { kind: "STALE" });
      return runGate(GATE_PATH, offWorld, { flag: "off" });
    });
    assert.notEqual(off.status, 0, "전제: 표지 꺼짐이면 같은 세계는 REJECT");
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(on.status, 0, `ALLOW 기대, stderr: ${on.stderr}`);
    assert.match(on.stdout, /dispatch-gate-decision: ALLOW/);
    assertAuthoredRecord(world, STALE_REASON);
    const lines = shadowLines(on.stderr);
    assert.deepEqual(
      lines.map((l) => `${l.kind}=${l.word}`),
      [
        "retire-gate-author=WROTE",
        "successor-compare=MATCH",
        "retire-gate-release=RELEASED",
      ],
    );
    const reservation = readLedger(world).reservations[LABEL];
    assert.equal(reservation.status, "COMPLETED");
    assert.equal(reservation.completion_reason, "RETIREMENT_RELEASED");
    // 기록 파일 밖에 새로 생긴 하네스 파일은 task 스냅샷(게이트가 원래 남기는 것)뿐이다.
    const added = listTree(world.harnessDir).filter(
      (f) => !f.startsWith("rounds/") || f.includes("task-r2"),
    );
    assert.deepEqual(
      added.sort(),
      [
        "coder-task.md",
        "coder.md",
        "retirements/CODER-retire-r1.json",
        "rounds/coder-task-r2.md",
      ].sort(),
    );
  });
});

test("HYK-532: 낡은 결과(머리 번호가 가장 새 배달의 것이 아님)면 표지가 켜져 있어도 WROTE 가 안 나오고 자리도 그대로다 -- 번호가 맞는 같은 세계는 WROTE(대조)", () => {
  for (const [header, stale] of [
    ["task_000000000001", true],
    ["task_000000000002", false],
  ]) {
    withTempDir("gaStale-", (dir) => {
      const world = buildWorld(dir, { kind: "STALE" });
      const resultText = `task_id_from_dispatch: ${header}\n${world.resultText}`;
      writeFileSync(join(world.harnessDir, "coder.md"), resultText, "utf8");
      writeArchive(world.harnessDir, "ok", resultText);
      const receipts = join(world.sideDir, "dispatch-receipts.jsonl");
      const rows = [1, 2].map((n) =>
        JSON.stringify({
          recorded_at: `2026-11-0${n + 1}T0${n}:00:00.000Z`,
          runtime_task_id: `task_00000000000${n}`,
          dispatch_id: `ctx_${n}`,
          role: "CODER",
          harness_task_label: LABEL,
        }),
      );
      writeFileSync(receipts, `${rows.join("\n")}\n`, "utf8");
      const before = readFileSync(world.admissionLedgerPath, "utf8");
      const run = runGate(GATE_PATH, world, {
        flag: "on",
        extraEnv: { DISPATCH_RECEIPT_PATH: receipts },
      });
      const words = shadowLines(run.stderr).map((l) => `${l.kind}=${l.word}`);
      if (stale) {
        assert.notEqual(run.status, 0, run.stderr);
        assert.match(run.stderr, /REJECT_STALE_DISPATCH_RESULT/);
        assert.deepEqual(words, []);
        assert.deepEqual(retirementFiles(world), []);
        assert.equal(readFileSync(world.admissionLedgerPath, "utf8"), before);
      } else {
        assert.equal(run.status, 0, run.stderr);
        assert.ok(words.includes("retire-gate-author=WROTE"), String(words));
        assert.equal(reservationStatus(world), "COMPLETED");
      }
    });
  }
});

test("사람 손 0 ② 러너 계약 거부 라운드(실제 relay 거부 길이 만든 세계): 표지 켜짐 -> 기록 1 · ALLOW · 반납 -- 증거 영수증 경로가 기록에 실린다", () => {
  withTempDir("gaB2-", (dir) => {
    const world = buildRelayRefusedWorld(dir);
    assert.equal(
      reservationStatus_(world, RELAY_LABEL),
      "ACTIVE",
      "전제: 자리가 막혀 있다",
    );
    assert.deepEqual(retirementFiles(world), [], "전제: 은퇴 기록 0");
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(on.status, 0, `ALLOW 기대, stderr: ${on.stderr}`);
    const archives = readdirSync(join(world.harnessDir, "rounds")).filter((n) =>
      /^coder-r\d+\.md$/i.test(n),
    );
    assert.equal(archives.length, 1, "전제: relay 가 보관한 결과 사본 1개");
    const record = assertAuthoredRecord(world, RUNNER_REASON, {
      label: RELAY_LABEL,
      next: `${RELAY_LABEL}-next`,
      archivePath: `rounds/${archives[0]}`,
    });
    assert.match(
      record.evidenceReceiptPath,
      /^receipts\/coder-runner-contract-refused-/,
    );
    assert.equal(reservationStatus_(world, RELAY_LABEL), "COMPLETED");
    assert.deepEqual(
      shadowLines(on.stderr).map((l) => `${l.kind}=${l.word}`),
      [
        "retire-gate-author=WROTE",
        "successor-compare=MATCH",
        "retire-gate-release=RELEASED",
      ],
    );
  });
});

test("사람 손 0 ③ 다른 축이 먼저 거부하면(1-B 선언 없는 task) 기록은 이미 쓰였어도 반납은 걸지 않는다 -- 다음 게이트 호출이 ALLOW 면 «자기 기록»이라 그때 반납한다(기록은 여전히 1개)", () => {
  withTempDir("gaB3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const goodTask = readFileSync(world.taskPath, "utf8");
    writeFileSync(
      world.taskPath,
      `task_id: ${NEXT_LABEL}\ndropped_at: 2026-11-03 11:00 KST\n`,
      "utf8",
    );
    const blocked = runGate(GATE_PATH, world, { flag: "on" });
    assert.notEqual(
      blocked.status,
      0,
      "전제: 1-B 선언이 없어 다른 축이 거부한다",
    );
    assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
    assert.equal(
      shadowLines(blocked.stderr).some((l) => l.kind === "retire-gate-release"),
      false,
      "최종 ALLOW 가 아니면 반납을 걸지 않는다",
    );
    assert.equal(reservationStatus(world), "ACTIVE");
    const bytes = readFileSync(
      join(world.harnessDir, "retirements", "CODER-retire-r1.json"),
      "utf8",
    );
    writeFileSync(world.taskPath, goodTask, "utf8");
    const allowed = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
    assert.equal(
      readFileSync(
        join(world.harnessDir, "retirements", "CODER-retire-r1.json"),
        "utf8",
      ),
      bytes,
      "덮어쓰기 0",
    );
    assert.deepEqual(
      shadowLines(allowed.stderr).map((l) => `${l.kind}=${l.word}`),
      ["successor-compare=MATCH", "retire-gate-release=RELEASED"],
    );
    assert.equal(reservationStatus(world), "COMPLETED");
  });
});

// ---------------------------------------------------------------------------
// 실제 relay 거부 길(checkRelayHandshake)이 만든 «러너 계약 거부» 세계 -- 사람 손이 아니라
// 프로덕션 코드가 보관 사본 · 거부 1줄 기록을 남긴다. 그 뒤 다음 라운드 task 를 덮어쓴다.
// ---------------------------------------------------------------------------

const RELAY_LABEL = "HYK-9419-relay-refused-round";
const RELAY_NOW_MS = parseKstTimestamp("2026-11-02 09:00:00 KST").getTime();

function initGitHead(dir) {
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], {
    cwd: dir,
  });
  execFileSync("git", ["config", "user.name", "test"], { cwd: dir });
  execFileSync(
    "git",
    ["commit", "-q", "--allow-empty", "-m", "hyk419 gate-author fixture"],
    { cwd: dir },
  );
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  })
    .trim()
    .toLowerCase();
}

function receiptJson(headCommit, overrides = {}) {
  return JSON.stringify(
    {
      schema_version: 2,
      runner_exit: 0,
      runner_status: "OK",
      tests: 10,
      pass: 10,
      fail: 0,
      skip: 0,
      head_commit: headCommit,
      finished_at: "2026-11-02 06:09:00 KST",
      ...overrides,
    },
    null,
    2,
  );
}

function relayRefusalEnv(world, flagOn) {
  return {
    ADMISSION_LEDGER_PATH: world.admissionLedgerPath,
    ADMISSION_LOCK_PATH: world.lockPath,
    RETIRE_AUTHOR_WRITE_FLAG_PATH: flagOn
      ? world.flagPath
      : world.neverFlagPath,
  };
}

function withEnv(overrides, fn) {
  const saved = {};
  for (const [key, value] of Object.entries(overrides)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// 러너 계약 거부를 만드는 라운드 파일 묶음(run3=0 · run4=1 · run5=0 · 정본 = 최신 초록 사본)
// -- 관제실 HYK-433 2R 봉투 사본과 같은 모양(기존 relay 시험과 같은 합성). 결과 본문을 돌려준다.
function writeRelayRunnerRound(harnessDir, sha) {
  const resultText = `task_id: ${RELAY_LABEL}\n\n>>> DONE: CODER @ 2026-11-02 07:00:00 KST\ndone_stamped_by: finalize-done\n`;
  writeFileSync(join(harnessDir, "coder.md"), resultText, "utf8");
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: ${RELAY_LABEL}\ndropped_at: 2026-11-02 05:00 KST\nrunner_contract: full-2x\n`,
    "utf8",
  );
  const run3 = receiptJson(sha, { finished_at: "2026-11-02 06:03:42 KST" });
  const run4 = receiptJson(sha, {
    runner_exit: 1,
    runner_status: "TESTS_FAILED",
    fail: 1,
    pass: 9,
    finished_at: "2026-11-02 06:29:50 KST",
  });
  const run5 = receiptJson(sha, { finished_at: "2026-11-02 06:53:03 KST" });
  writeFileSync(join(harnessDir, "runner-receipt-run3.json"), run3, "utf8");
  writeFileSync(join(harnessDir, "runner-receipt-run4.json"), run4, "utf8");
  writeFileSync(join(harnessDir, "runner-receipt-run5.json"), run5, "utf8");
  writeFileSync(join(harnessDir, "runner-receipt.json"), run5, "utf8");
  return resultText;
}

// 반환 세계의 harnessDir = relay 가 구동된 폴더(git 저장소 · coder.md · 영수증 · rounds/ ·
// receipts/). 표지는 «켜지 않은 채»(= env 가 없는 경로) 거부 길을 한 번 돈다.
function buildRelayRefusedWorld(
  dir,
  { relayRuns = 1, flagOnDuringRelay = false } = {},
) {
  const harnessDir = join(dir, "harness");
  const sideDir = join(dir, "side");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(sideDir, { recursive: true });
  const resultText = writeRelayRunnerRound(harnessDir, initGitHead(harnessDir));
  // relay 세계의 harnessDir 은 git 저장소(러너 영수증의 head_commit 때문)이므로, 게이트의
  // «--ledger 는 taskPath 와 같은 저장소» 결속을 맞추려고 거부 연속 원장만 그 안에 둔다.
  const rejectLedgerPath = join(harnessDir, "reject-streak.json");
  writeLedger(rejectLedgerPath, { schema_version: 1, issues: {} });
  const world = makeWorldObject({
    dir,
    harnessDir,
    sideDir,
    rejectLedgerPath,
    resultText,
  });
  writeAdmissionLedger(world.admissionLedgerPath, {
    label: RELAY_LABEL,
    epoch: "2026-11-02T00:00:00.000Z",
    now: "2026-11-02T00:00:00.000Z",
  });
  if (flagOnDuringRelay) writeFileSync(world.flagPath, "on\n", "utf8");
  const results = [];
  for (let i = 0; i < relayRuns; i += 1) {
    results.push(
      withEnv(relayRefusalEnv(world, flagOnDuringRelay), () =>
        checkRelayHandshake({
          role: "coder",
          harnessDir,
          now: RELAY_NOW_MS,
        }),
      ),
    );
  }
  world.relayResults = results;
  // 다음 라운드 task 로 덮는다(게이트가 도는 시점의 실제 모양).
  writeFileSync(
    world.taskPath,
    `task_id: ${RELAY_LABEL}-next\ndropped_at: 2026-11-02 08:00 KST\n${ONE_B_BLOCK}`,
    "utf8",
  );
  return world;
}

// relay 세계는 라벨이 다르므로 §B ② 의 기록 검증이 쓰는 상수를 맞추는 얇은 어댑터다.
// (assertAuthoredRecord 가 LABEL · NEXT_LABEL 을 쓰므로 relay 세계에서는 필드를 직접 대조한다.)

// ---------------------------------------------------------------------------
// §C 위조 저항 -- 소비자 두 곳(게이트 은퇴 축 · 어댑터)은 이 조각이 한 줄도 바꾸지 않았다.
// 시험은 «실제 소비자»로 ⑴ 이 조각이 쓴 기록이 받아들여진다 ⑵ 위조 변형이 각각 기존
// 거부 코드로 거부된다를 증명한다.
// ---------------------------------------------------------------------------

const REJECT_PHRASE = {
  FINGERPRINT: /지문 대조 실패/,
  UNCONFIRMED: /독립적으로 재확인되지 않음/,
  ARCHIVE_MISSING: /아카이브 사본\(\.harness\/rounds\/\)이 존재하지 않음/,
  BINDING: /원문 결속 필드/,
  NO_CANDIDATE: /일치하는 은퇴 기록 후보가 하나도 없음/,
};

const FORGERY_CELLS = [
  {
    name: "지문 바꿈(기록이 주장하는 지문이 다르다)",
    world: { kind: "STALE", record: "wrongFingerprint" },
    gate: REJECT_PHRASE.FINGERPRINT,
    adapter: REJECT_PHRASE.FINGERPRINT,
  },
  {
    name: "틀린 사유(사유가 live 파일로 재확인되지 않는다)",
    world: { kind: "STALE", record: "wrongReason" },
    gate: REJECT_PHRASE.UNCONFIRMED,
    adapter: REJECT_PHRASE.UNCONFIRMED,
  },
  {
    name: "라벨 다름(다른 라운드의 기록)",
    world: { kind: "STALE", record: "otherLabel" },
    gate: REJECT_PHRASE.NO_CANDIDATE,
    adapter: REJECT_PHRASE.NO_CANDIDATE,
  },
  {
    name: "task_id 에코 불일치(보관 사본이 다른 라운드의 것)",
    world: { kind: "STALE", record: "ok", archive: "otherRound" },
    gate: REJECT_PHRASE.ARCHIVE_MISSING,
    adapter: REJECT_PHRASE.ARCHIVE_MISSING,
  },
  {
    name: "보관 사본 0개",
    world: { kind: "STALE", record: "ok", archive: "missing" },
    gate: REJECT_PHRASE.ARCHIVE_MISSING,
    adapter: REJECT_PHRASE.ARCHIVE_MISSING,
  },
  {
    name: "보관 사본 2개(같은 이름표 사본이 둘 -- 어느 것인지 못 고른다)",
    world: { kind: "STALE", record: "ok", archive: "twoCopies" },
    gate: REJECT_PHRASE.FINGERPRINT,
    adapter: REJECT_PHRASE.FINGERPRINT,
  },
  {
    name: "봉투 결속 어긋남 · 아카이브 바이트 한 글자(머리 content_sha256 은 그대로)",
    world: { kind: "STALE", record: "ok", archive: "oneByte" },
    gate: REJECT_PHRASE.BINDING,
    adapter: REJECT_PHRASE.FINGERPRINT,
  },
  {
    name: "봉투 결속 필드가 틀린 값",
    world: { kind: "STALE", record: "ok", archive: "badBinding" },
    gate: REJECT_PHRASE.BINDING,
    // 어댑터는 live 결과 파일의 에코가 맞으면 live 를 증거로 쓰고 사본 결속은 보지 않는다
    // (HYK-461 2R §2-A) -- 지문은 사본 본문과 같으므로 어댑터는 받아들인다. 측정값 그대로.
    adapter: null,
  },
];

for (const cell of FORGERY_CELLS) {
  test(`§C 위조 변형 · ${cell.name}: 실제 소비자(게이트 은퇴 축 + 어댑터)가 기존 거부 문구로 거부한다 -- 표지는 꺼짐`, () => {
    withTempDir("gaC-", (dir) => {
      const world = buildWorld(dir, cell.world);
      const gate = runGate(GATE_PATH, world, { flag: "off" });
      assert.notEqual(gate.status, 0, `게이트 거부 기대: ${gate.stderr}`);
      assert.match(gate.stderr, cell.gate);
      assert.equal(reservationStatus(world), "ACTIVE");
      const adapter = runAdapter(world);
      if (cell.adapter === null) {
        assert.equal(adapter.status, 0, `측정값: ${adapter.stderr}`);
      } else {
        assert.notEqual(adapter.status, 0, "어댑터 거부 기대");
        assert.match(adapter.stderr, cell.adapter);
        assert.equal(reservationStatus(world), "ACTIVE", "반납 0");
      }
    });
  });
}

test("§C-2 긍정 대조: 사람 손으로 쓴 «정상» 기록은 게이트도 어댑터도 받는다(위 거부 칸이 헛시험이 아님을 보이는 대조군)", () => {
  withTempDir("gaC2-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "ok" });
    const gate = runGate(GATE_PATH, world, { flag: "off" });
    assert.equal(gate.status, 0, gate.stderr);
    const adapter = runAdapter(world);
    assert.equal(adapter.status, 0, adapter.stderr);
    assert.equal(reservationStatus(world), "COMPLETED");
  });
});

test("§C-3 live 결과 파일을 같은 이름표로 덮어쓰면(본문 변조) 게이트도 어댑터도 지문 불일치로 거부한다", () => {
  withTempDir("gaC3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "ok" });
    writeFileSync(
      join(world.harnessDir, "coder.md"),
      `${world.resultText}forged tail\n`,
      "utf8",
    );
    const gate = runGate(GATE_PATH, world, { flag: "off" });
    assert.notEqual(gate.status, 0);
    assert.match(gate.stderr, REJECT_PHRASE.FINGERPRINT);
    const adapter = runAdapter(world);
    assert.notEqual(adapter.status, 0);
    assert.match(adapter.stderr, REJECT_PHRASE.FINGERPRINT);
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

test("§C-4 위조 변형 세계에서 «표지를 켜도» 이 조각은 쓰지 않는다 -- 문이 닫혀 기록 0 · 결정은 표지 꺼짐과 같다(사유 둘 다 참 · 틀린 지문 · 다른 라운드 · 보관 사본 없음 · 결속 어긋남 · 영수증 변조)", () => {
  const cases = [
    {
      name: "사유 둘 다 참",
      options: { kind: "RUNNER", alsoStale: true },
      door: "REASON_AMBIGUOUS",
    },
    {
      name: "틀린 지문",
      options: { kind: "STALE", archive: "wrongFingerprint" },
      door: "FINGERPRINT_MISMATCH",
    },
    {
      name: "다른 라운드 증거",
      options: { kind: "STALE", archive: "otherRound" },
      door: "ARCHIVE_ECHO_MISMATCH",
    },
    {
      name: "보관 사본 없음",
      options: { kind: "STALE", archive: "missing" },
      door: "ARCHIVE_MISSING",
    },
    {
      name: "보관 사본 2개",
      options: { kind: "STALE", archive: "twoCopies" },
      door: "ARCHIVE_AMBIGUOUS",
    },
    {
      name: "봉투 결속 어긋남",
      options: { kind: "STALE", archive: "badBinding" },
      door: "ENVELOPE_BINDING_INVALID",
    },
    {
      name: "러너 영수증 변조",
      options: { kind: "RUNNER", tamperReceipt: true },
      door: "REASON_UNCONFIRMED",
    },
    {
      name: "R형 아님(N형)",
      options: { kind: "PLAIN" },
      door: "NOT_REFUSED_TYPE",
    },
  ];
  const seenDoors = new Set();
  for (const c of cases) {
    const off = withTempDir("gaC4-off-", (dir) => {
      const world = buildWorld(dir, c.options);
      return runGate(GATE_PATH, world, { flag: "off" });
    });
    withTempDir("gaC4-on-", (dir) => {
      const world = buildWorld(dir, c.options);
      const on = runGate(GATE_PATH, world, { flag: "on" });
      assert.equal(on.status, off.status, `${c.name}: 종료 코드 무변`);
      assert.notEqual(on.status, 0, `${c.name}: 여전히 REJECT`);
      assert.equal(on.stdout, off.stdout, `${c.name}: stdout 무변`);
      assert.deepEqual(retirementFiles(world), [], `${c.name}: 기록 0`);
      assert.equal(reservationStatus(world), "ACTIVE", `${c.name}: 반납 0`);
      const author = shadowLines(on.stderr).filter(
        (l) => l.kind === "retire-gate-author",
      );
      if (c.door === "NOT_REFUSED_TYPE") {
        assert.equal(author.length, 1);
      } else {
        assert.equal(author.length, 1, `${c.name}: 작성 시도 줄 1개`);
      }
      assert.equal(author[0].word, "DOOR_CLOSED");
      assert.equal(author[0].door, c.door, c.name);
      seenDoors.add(author[0].door);
    });
  }
  assert.equal(
    seenDoors.size,
    cases.length,
    "닫힘 코드가 변형마다 서로 다르다",
  );
});

test("§C-5 정직 한계 칸(측정값): «사유 둘 다 참» 세계에서 사람이 한 사유만 주장하는 기록을 손으로 쓰면 기존 소비자는 받는다 -- 소비자는 주장한 사유 하나만 재확인한다(배타성은 작성 쪽에서만 지켜진다)", () => {
  withTempDir("gaC5-", (dir) => {
    const world = buildWorld(dir, { kind: "RUNNER", alsoStale: true });
    writeHandRecord(world, "runnerOk");
    const gate = runGate(GATE_PATH, world, { flag: "off" });
    assert.equal(gate.status, 0, `측정값: ${gate.stderr}`);
    const adapter = runAdapter(world);
    assert.equal(adapter.status, 0, `측정값: ${adapter.stderr}`);
  });
});

test("§C-6 «작성기의 사전 재확인을 뺀» 모사: 작성 모듈에 거짓 판정(문 열림 · 러너 계약 사유 1개 참)을 주입해 틀린 사유 기록을 쓰게 해도, 실제 소비자(게이트 은퇴 축 + 어댑터)가 독립 재확인으로 거부한다 -- 반납 0", () => {
  withTempDir("gaC6-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      judgeRefusedDoorFn: () => ({
        ...OPEN_DOOR,
        reason: RUNNER_REASON,
        refusalState: "CONSUMPTION_REFUSED_RUNNER_CONTRACT",
      }),
      recheckFn: () => ({
        reason: RUNNER_REASON,
        confirmed: true,
        via: "confirmRetirementBlockReason",
        confirmedCodes: [RUNNER_REASON],
        evidenceReceiptPath: `receipts/CODER-runner-contract-refused-${LABEL}.json`,
      }),
    });
    assert.equal(
      out.outcome,
      GATE_AUTHOR_OUTCOME.WROTE,
      "전제: 거짓 입력으로는 써진다",
    );
    const gate = runGate(GATE_PATH, world, { flag: "off" });
    assert.notEqual(gate.status, 0, `소비자 거부 기대: ${gate.stderr}`);
    assert.match(gate.stderr, REJECT_PHRASE.UNCONFIRMED);
    const adapter = runAdapter(world);
    assert.notEqual(adapter.status, 0);
    assert.match(adapter.stderr, REJECT_PHRASE.UNCONFIRMED);
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

test("§C-7 KNOWN GAP(지금 거동을 값으로 고정 · 소비자 두 곳은 이 조각이 한 줄도 안 바꿨다): «STALE 이 아닌» 라운드(DONE 이 자기 dropped_at 뒤)에서 사람이 STALE 사유 기록을 손으로 쓰면 게이트 은퇴 축은 거부하지만 어댑터는 받아 예약을 반납한다 -- 어댑터의 STALE 재확인은 live task 의 dropped_at(다음 라운드 것)을 읽기 때문이다", () => {
  withTempDir("gaC7-", (dir) => {
    const world = buildWorld(dir, { kind: "PLAIN", record: "ok" });
    const gate = runGate(GATE_PATH, world, { flag: "off" });
    assert.notEqual(
      gate.status,
      0,
      "게이트는 보관 사본의 dropped_at 으로 재확인해 거부한다",
    );
    assert.match(gate.stderr, REJECT_PHRASE.UNCONFIRMED);
    const adapter = runAdapter(world);
    assert.equal(
      adapter.status,
      0,
      `측정값(어댑터는 받는다): ${adapter.stderr}`,
    );
    assert.equal(reservationStatus(world), "COMPLETED");
    // 이 조각이 이 구멍을 넓히지 않는다는 근거: 같은 세계에서 표지를 켜도 «쓰지 않는다»
    // (문이 STALE 로 확인하지 못한다) -- 게이트가 쓰는 기록은 게이트도 받는 기록뿐이다.
  });
  withTempDir("gaC7b-", (dir) => {
    const world = buildWorld(dir, { kind: "PLAIN" });
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.notEqual(on.status, 0);
    assert.deepEqual(retirementFiles(world), []);
  });
});

// ---------------------------------------------------------------------------
// §D 한 번만 쓰기
// ---------------------------------------------------------------------------

test("§D-1 같은 라운드에 게이트가 세 번 불려도 기록은 1개 · 두 번째부터는 쓰지 않고 기존 기록을 읽어 같은 결정(ALLOW) · 기록 바이트 무변", () => {
  withTempDir("gaD1-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const first = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(first.status, 0, first.stderr);
    const recordPath = join(
      world.harnessDir,
      "retirements",
      "CODER-retire-r1.json",
    );
    const bytes = readFileSync(recordPath, "utf8");
    for (let i = 0; i < 2; i += 1) {
      const again = runGate(GATE_PATH, world, { flag: "on" });
      assert.equal(again.status, first.status, `${i + 2}번째 결정 같음`);
      assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
      assert.equal(readFileSync(recordPath, "utf8"), bytes, "덮어쓰기 0");
      assert.equal(
        shadowLines(again.stderr).some((l) => l.kind === "retire-gate-author"),
        false,
        "두 번째부터는 작성 시도 자체가 없다",
      );
      assert.equal(reservationStatus(world), "COMPLETED");
    }
    assert.equal(
      existsSync(`${world.admissionLedgerPath}.completion-failures.jsonl`),
      false,
      "이미 반납된 예약에 반납이 다시 걸려도(자기 기록 재시도) 어댑터는 멱등이라 실패 감사 줄이 늘지 않는다",
    );
  });
});

test("§D-4 끄기 = 표지 파일 삭제 즉시: 표지를 켜고 쓰인 «자기 기록»이 있어도 표지가 꺼지면 이 조각의 그림자 줄 · 반납 호출이 전혀 없다(기록은 기존 소비자가 받으므로 ALLOW 는 그대로)", () => {
  withTempDir("gaD4-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const goodTask = readFileSync(world.taskPath, "utf8");
    writeFileSync(
      world.taskPath,
      `task_id: ${NEXT_LABEL}\ndropped_at: 2026-11-03 11:00 KST\n`,
      "utf8",
    );
    const blocked = runGate(GATE_PATH, world, { flag: "on" });
    assert.notEqual(blocked.status, 0);
    assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
    writeFileSync(world.taskPath, goodTask, "utf8");
    const off = runGate(GATE_PATH, world, { flag: "off" });
    assert.equal(off.status, 0, off.stderr);
    assert.equal(shadowLines(off.stderr).length, 0, off.stderr);
    assert.equal(
      reservationStatus(world),
      "ACTIVE",
      "표지가 꺼져 있으면 반납 호출 0",
    );
  });
});

test("§D-5 반납 자식의 원장은 «게이트가 본 원장(인자)» 하나다: 환경 ADMISSION_LEDGER_PATH 가 미끼 사본을 가리켜도 반납은 인자 원장에만 닿고 미끼는 바이트 무변(ACTIVE)", () => {
  withTempDir("gaD5-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    // 미끼 = 진짜 합성 원장의 바이트 사본(같은 라벨의 예약이 ACTIVE). 환경에만 이 경로를 준다 --
    // 게이트 인자(--admission-ledger-path)는 진짜 합성 원장이다(runGate 가 준다).
    const decoyPath = join(world.sideDir, "decoy-admission-ledger.json");
    const decoyBytes = readFileSync(world.admissionLedgerPath, "utf8");
    writeFileSync(decoyPath, decoyBytes, "utf8");
    assert.equal(
      JSON.parse(decoyBytes).reservations[LABEL].status,
      "ACTIVE",
      "전제: 미끼 예약도 ACTIVE",
    );
    const out = runGate(GATE_PATH, world, {
      flag: "on",
      extraEnv: { ADMISSION_LEDGER_PATH: decoyPath },
    });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      shadowLines(out.stderr).map((l) => `${l.kind}=${l.word}`),
      [
        "retire-gate-author=WROTE",
        "successor-compare=MATCH",
        "retire-gate-release=RELEASED",
      ],
    );
    assert.equal(
      reservationStatus(world),
      "COMPLETED",
      "반납은 게이트가 본 원장(인자)에 닿는다",
    );
    assert.equal(
      readFileSync(decoyPath, "utf8"),
      decoyBytes,
      "환경이 가리킨 미끼 원장은 한 바이트도 안 바뀐다",
    );
    assert.equal(
      JSON.parse(readFileSync(decoyPath, "utf8")).reservations[LABEL].status,
      "ACTIVE",
    );
  });
});

test("§D-2 작성 모듈 단위: 이 라운드 기록이 이미 있으면 ALREADY_RECORDED -- 작성기는 호출되지 않는다", () => {
  withTempDir("gaD2-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "ok" });
    let writes = 0;
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      writeRecordFn: () => {
        writes += 1;
        return { ok: true };
      },
    });
    assert.equal(out.outcome, GATE_AUTHOR_OUTCOME.ALREADY_RECORDED);
    assert.equal(writes, 0);
  });
});

test("§D-3 «동시 두 호출» 모사(둘 다 같은 이름 r1 을 노린다 -- 목록 읽기를 비운 채로 고정): 배타적 생성이라 하나만 만들어지고 다른 하나는 WRITE_FAILED · 파일 바이트는 첫 쓰기 그대로", () => {
  withTempDir("gaD3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    // 두 호출이 «같은 순간의 같은 디렉터리 목록»을 본 상황: 작성 모듈의 중복 확인 목록도,
    // 작성기가 번호를 매길 때 보는 목록도 둘 다 비어 있다 -> 둘 다 r1 을 노린다.
    const input = {
      ...okAuthorInput(world),
      readdirFn: () => [],
      writeRecordFn: (params) =>
        writeRetirementRecord({ ...params, readdirFn: () => [] }),
    };
    let tick = 0;
    const first = authorRetirementRecordAtGate({
      ...input,
      now: () => `first-${(tick += 1)}`,
    });
    const second = authorRetirementRecordAtGate({
      ...input,
      now: () => `second-${(tick += 1)}`,
    });
    assert.equal(first.outcome, GATE_AUTHOR_OUTCOME.WROTE);
    assert.equal(second.outcome, GATE_AUTHOR_OUTCOME.WRITE_FAILED);
    assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
    const record = JSON.parse(
      readFileSync(
        join(world.harnessDir, "retirements", "CODER-retire-r1.json"),
        "utf8",
      ),
    );
    assert.equal(record.recordedAt, "first-1");
  });
});

// ---------------------------------------------------------------------------
// §E 쓰기 실패가 배달을 막지 않는다
// ---------------------------------------------------------------------------

const STUB_WRITER_THROWS = `export function writeRetirementRecord() { throw new Error("injected writer failure"); }\n`;
const STUB_WRITER_WRITES_BAD = `
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function writeRetirementRecord({ harnessDir, role, harnessTaskLabel }) {
  mkdirSync(join(harnessDir, "retirements"), { recursive: true });
  writeFileSync(join(harnessDir, "retirements", role + "-retire-r1.json"), JSON.stringify({
    role, harnessTaskLabel, archivePath: "rounds/CODER-r1.md",
    archiveFingerprintClaimed: "d".repeat(64), blockReasonCode: "DONE_PREDATES_DROPPED_AT",
    successorLabel: "HYK-0-x", recordedAt: "t", evidence: { source: "retirement-gate-author" },
  }));
  return { ok: true, reason: "stub wrote a bad record", path: join(harnessDir, "retirements", role + "-retire-r1.json") };
}
`;

function authorFailureCell(name, overrides, expectWord) {
  test(`§E ${name}: 표지 켜짐이어도 게이트 결정 · 종료 코드 · stdout 은 표지 꺼짐과 같고(REJECT), stderr 는 작성 시도 줄 1개만 다르다`, () => {
    const off = withTempDir("gaE-off-", (dir) => {
      const world = buildWorld(dir, { kind: "STALE" });
      const staged = stageGate(join(dir, "staged"), overrides);
      return runGate(staged, world, { flag: "off" });
    });
    withTempDir("gaE-on-", (dir) => {
      const world = buildWorld(dir, { kind: "STALE" });
      const staged = stageGate(join(dir, "staged"), overrides);
      const on = runGate(staged, world, { flag: "on" });
      assert.equal(on.status, off.status);
      assert.notEqual(on.status, 0);
      assert.equal(on.stdout, off.stdout);
      const authorLines = shadowLines(on.stderr).filter(
        (l) => l.kind === "retire-gate-author",
      );
      assert.equal(authorLines.length, 1, on.stderr);
      assert.equal(authorLines[0].word, expectWord);
      assert.equal(on.stderr.includes("injected"), false, "자유 글 복사 0");
      assert.equal(reservationStatus(world), "ACTIVE");
    });
  });
}

authorFailureCell(
  "작성기 예외(작성기가 던진다)",
  { "retirement-record-writer.mjs": STUB_WRITER_THROWS },
  "ERROR",
);

test("§E-2 경로 없음 · 쓰기 거부(retirements 자리에 «파일»이 놓여 mkdir 이 실패한다): 게이트 결정은 표지 꺼짐과 같다 · 줄 1개 WRITE_FAILED", () => {
  const off = withTempDir("gaE2-off-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    return runGate(GATE_PATH, world, { flag: "off" });
  });
  withTempDir("gaE2-on-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    writeFileSync(join(world.harnessDir, "retirements"), "blocker\n", "utf8");
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(on.status, off.status);
    assert.equal(on.stdout, off.stdout);
    const lines = shadowLines(on.stderr).filter(
      (l) => l.kind === "retire-gate-author",
    );
    assert.deepEqual(
      lines.map((l) => l.word),
      ["WRITE_FAILED"],
    );
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

test("§E-3 재평가 실패 모사(작성기가 소비자가 받지 않는 기록을 쓴다 -- 틀린 지문): 쓴 쪽의 주장이 아니라 «디스크에서 다시 읽은 소비자 판정»이 결과다 -> 결정은 거부 · 반납 0", () => {
  withTempDir("gaE3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const staged = stageGate(join(dir, "staged"), {
      "retirement-record-writer.mjs": STUB_WRITER_WRITES_BAD,
    });
    const on = runGate(staged, world, { flag: "on" });
    assert.notEqual(on.status, 0, `거부 기대: ${on.stderr}`);
    assert.deepEqual(
      shadowLines(on.stderr)
        .filter((l) => l.kind === "retire-gate-author")
        .map((l) => l.word),
      ["WROTE"],
    );
    assert.match(on.stderr, REJECT_PHRASE.FINGERPRINT);
    assert.equal(
      shadowLines(on.stderr).some((l) => l.kind === "retire-gate-release"),
      false,
      "RETIRED 가 아니면 반납을 걸지 않는다",
    );
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

const STUB_WRITER_CLAIMS_OK_WRITES_NOTHING = `export function writeRetirementRecord() { return { ok: true, reason: "stub: claimed ok, wrote nothing", path: "retirements/CODER-retire-r1.json" }; }\n`;

test("§E-5 재귀 가드: 작성기가 ok 만 주장하고 파일은 안 쓰면(디스크에는 기록이 없다) 게이트는 재평가에서 다시 쓰려 들지 않고 거부로 끝난다 -- 작성 시도 줄은 정확히 1개", () => {
  withTempDir("gaE5-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const staged = stageGate(join(dir, "staged"), {
      "retirement-record-writer.mjs": STUB_WRITER_CLAIMS_OK_WRITES_NOTHING,
    });
    const on = runGate(staged, world, { flag: "on" });
    assert.notEqual(on.status, 0, on.stderr);
    assert.deepEqual(
      shadowLines(on.stderr)
        .filter((l) => l.kind === "retire-gate-author")
        .map((l) => l.word),
      ["WROTE"],
    );
    assert.deepEqual(retirementFiles(world), []);
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

test("§E-4 작성 모듈이 던져도 게이트는 표지 꺼짐과 같은 결정을 낸다(작성 모듈 자체를 던지는 대역으로 바꾼 clone)", () => {
  const throwingAuthor = `${STUB_AUTHOR_OFF.replace(
    "export function authorRetirementRecordAtGate() { return { attempted: false }; }",
    'export function authorRetirementRecordAtGate() { throw new Error("injected author failure"); }',
  ).replace(
    "export function isGateAuthorFlagOn() { return false; }",
    "export function isGateAuthorFlagOn() { return true; }",
  )}`;
  const off = withTempDir("gaE4-off-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const staged = stageGate(join(dir, "staged"), {
      "retirement-gate-author.mjs": STUB_AUTHOR_OFF,
    });
    return runGate(staged, world, { flag: "off" });
  });
  withTempDir("gaE4-on-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const staged = stageGate(join(dir, "staged"), {
      "retirement-gate-author.mjs": throwingAuthor,
    });
    const on = runGate(staged, world, { flag: "on" });
    assert.equal(on.status, off.status);
    assert.equal(on.stdout, off.stdout);
    assert.equal(on.stderr.includes("injected author failure"), false);
    assert.equal(retirementFiles(world).length, 0);
  });
});

// ---------------------------------------------------------------------------
// §F successorLabel 대조 = 기록(그림자 줄)만
// ---------------------------------------------------------------------------

test("§F-1 순수 대조 표: 일치 · 불일치 · 없음", () => {
  assert.equal(compareSuccessorLabels("A-1", "A-1"), "MATCH");
  assert.equal(compareSuccessorLabels("A-1", "A-2"), "MISMATCH");
  assert.equal(compareSuccessorLabels("", "A-2"), "NONE");
  assert.equal(compareSuccessorLabels("A-1", null), "NONE");
  assert.equal(compareSuccessorLabels(undefined, undefined), "NONE");
  assert.equal(compareSuccessorLabels(5, "5"), "NONE");
});

test("§F-2 게이트: 사람이 쓴 기록의 후속 이름표가 지금 배달 라벨과 «다르면» 줄만 MISMATCH 이고 결정 · 종료 코드 · stdout 은 표지 꺼짐과 같다(막지 않는다)", () => {
  const off = withTempDir("gaF2-off-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "otherSuccessor" });
    return runGate(GATE_PATH, world, { flag: "off" });
  });
  withTempDir("gaF2-on-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "otherSuccessor" });
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(
      off.status,
      0,
      "전제: 사람 기록은 후속 이름표가 비어 있지 않으면 받는다",
    );
    assert.equal(on.status, off.status);
    assert.equal(on.stdout, off.stdout);
    assert.deepEqual(
      shadowLines(on.stderr).map((l) => `${l.kind}=${l.word}`),
      ["successor-compare=MISMATCH"],
    );
    assert.equal(
      shadowLines(off.stderr).length,
      0,
      "표지 꺼짐에서는 이 줄이 나오지 않는다",
    );
    assert.equal(
      stripAuthorShadowLines(on.stderr),
      stripAuthorShadowLines(off.stderr),
      "그림자 줄을 뺀 stderr 는 바이트 무변",
    );
    assert.equal(
      shadowLines(on.stderr).some((l) => l.kind === "retire-gate-release"),
      false,
      "사람이 쓴 기록에는 반납을 걸지 않는다",
    );
    assert.equal(reservationStatus(world), "ACTIVE");
  });
});

test("§F-3 게이트: 사람이 쓴 기록의 후속 이름표가 같으면 MATCH · 은퇴 기록이 없는 세계에서는 대조 줄이 없다", () => {
  withTempDir("gaF3a-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE", record: "ok" });
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.deepEqual(
      shadowLines(on.stderr).map((l) => `${l.kind}=${l.word}`),
      ["successor-compare=MATCH"],
    );
  });
  withTempDir("gaF3b-", (dir) => {
    const world = buildWorld(dir, { kind: "PLAIN" });
    const on = runGate(GATE_PATH, world, { flag: "on" });
    assert.equal(
      shadowLines(on.stderr).some((l) => l.kind === "successor-compare"),
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// §G 거부 소비 시도는 쓰지 않는다
// ---------------------------------------------------------------------------

test("§G-1 실제 relay 거부 길을 «표지 켜진 채» 세 번 구동해도 은퇴 기록은 0개 -- 쓰는 지점은 다음 배달 게이트 한 곳뿐이다", () => {
  withTempDir("gaG1-", (dir) => {
    const world = buildRelayRefusedWorld(dir, {
      relayRuns: 3,
      flagOnDuringRelay: true,
    });
    assert.equal(world.relayResults.length, 3);
    for (const result of world.relayResults) {
      assert.equal(result.ok, false, "전제: 소비는 거부된다");
      assert.equal(result.state, "CONSUMPTION_REFUSED_RUNNER_CONTRACT");
    }
    assert.deepEqual(
      retirementFiles(world),
      [],
      "거부 소비 시도 3번 -> 기록 0",
    );
    assert.equal(
      existsSync(join(world.harnessDir, "retirements")),
      false,
      "retirements 폴더 자체가 생기지 않는다",
    );
    assert.equal(reservationStatus_(world, RELAY_LABEL), "ACTIVE");
  });
});

function reservationStatus_(world, label) {
  return readLedger(world).reservations[label]?.status;
}

test("§G-2 작성 모듈은 «다른 호출 지점» 낱말로 불리면 표지가 켜져 있어도 거부한다(CALL_SITE_REFUSED) -- 판정 함수 · 작성기는 호출조차 되지 않는다", () => {
  withTempDir("gaG2-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    writeFileSync(world.flagPath, "on\n", "utf8");
    const calls = { judge: 0, recheck: 0, write: 0 };
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      callSite: "CONSUME_REFUSAL",
      judgeRefusedDoorFn: () => {
        calls.judge += 1;
        return { open: true };
      },
      recheckFn: () => {
        calls.recheck += 1;
        return {};
      },
      writeRecordFn: () => {
        calls.write += 1;
        return { ok: true };
      },
    });
    assert.equal(out.outcome, GATE_AUTHOR_OUTCOME.CALL_SITE_REFUSED);
    assert.deepEqual(calls, { judge: 0, recheck: 0, write: 0 });
  });
});

test("§G-3 구조: 작성 모듈을 부르는 코드는 게이트 한 곳뿐이다 -- relay-handshake.mjs · 소비자 두 곳 · 작성기 · 거부 코어는 이 모듈을 import 하지도 부르지도 않는다", () => {
  const callers = [];
  for (const name of readdirSync(HERE)) {
    if (!name.endsWith(".mjs") || name.endsWith(".test.mjs")) continue;
    if (name === "retirement-gate-author.mjs") continue;
    const source = readFileSync(join(HERE, name), "utf8");
    if (
      source.includes("retirement-gate-author.mjs") ||
      source.includes("authorRetirementRecordAtGate")
    ) {
      callers.push(name);
    }
  }
  // 부르는 코드는 게이트 하나뿐이다. 이름을 «적어 두는» 등록 목록(dispatch-gate-decision-deps.mjs)은
  // 설치 복사 목록 밖 파일이라 설치본에는 없다 -- 있을 때만 «이름만 적고 함수는 부르지 않음» 을 본다.
  assert.deepEqual(
    callers.filter((name) => name !== "dispatch-gate-decision-deps.mjs"),
    ["dispatch-gate-decision.mjs"],
  );
  if (existsSync(join(HERE, "dispatch-gate-decision-deps.mjs"))) {
    const depsSource = readFileSync(
      join(HERE, "dispatch-gate-decision-deps.mjs"),
      "utf8",
    );
    assert.equal(depsSource.includes("authorRetirementRecordAtGate"), false);
  }
});

// ---------------------------------------------------------------------------
// §H 작성 판단 단위 칸 (층별 변이 표의 킬러 · 판정 함수는 대역으로 주입)
// ---------------------------------------------------------------------------

const OPEN_DOOR = {
  open: true,
  code: "OPEN_R",
  reason: STALE_REASON,
  refusalState: "STALE_DONE_PREDATES_DROP",
  archivePath: "rounds/CODER-r1.md",
};
const ONE_REASON = {
  reason: STALE_REASON,
  confirmed: true,
  via: "confirmRetirementBlockReason",
  confirmedCodes: [STALE_REASON],
};

function okAuthorInput(world, overrides = {}) {
  writeFileSync(world.flagPath, "on\n", "utf8");
  return {
    env: { RETIRE_AUTHOR_WRITE_FLAG_PATH: world.flagPath },
    callSite: GATE_AUTHOR_CALL_SITE.DELIVERY_GATE,
    role: "coder",
    harnessDir: world.harnessDir,
    harnessTaskLabel: LABEL,
    liveFingerprint: sha256(world.resultText),
    judgeRefusedDoorFn: () => OPEN_DOOR,
    recheckFn: () => ONE_REASON,
    successorFn: () => NEXT_LABEL,
    now: () => "2026-11-03T12:00:00.000Z",
    ...overrides,
  };
}

test("§H-1 표지 꺼짐: 판정 함수 · 재확인 · 후속 이름표 함수 · 작성기가 «하나도» 호출되지 않는다(디스크 접근 0)", () => {
  withTempDir("gaH1-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const calls = [];
    const spy = (name) => () => {
      calls.push(name);
      return { open: true };
    };
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      env: { RETIRE_AUTHOR_WRITE_FLAG_PATH: world.neverFlagPath },
      judgeRefusedDoorFn: spy("judge"),
      recheckFn: spy("recheck"),
      successorFn: spy("successor"),
      writeRecordFn: spy("write"),
      readdirFn: spy("readdir"),
    });
    assert.deepEqual(out, { attempted: false });
    assert.deepEqual(calls, []);
    assert.deepEqual(retirementFiles(world), []);
  });
});

test("§H-2 표지 확인이 던지면 꺼짐이다(권한 · 경로 형식) -- 기본 경로도 «없음» 으로 읽힌다(Linux 에서 D: 경로 = 상대 경로 · 없음)", () => {
  assert.equal(
    isGateAuthorFlagOn({}, () => {
      throw new Error("EACCES");
    }),
    false,
  );
  assert.equal(
    isGateAuthorFlagOn({}, () => false),
    false,
  );
  assert.equal(
    isGateAuthorFlagOn({}, () => "yes"),
    false,
    "=== true 만 켜짐",
  );
  assert.equal(
    isGateAuthorFlagOn({}, () => true),
    true,
  );
  const probed = [];
  isGateAuthorFlagOn({}, (p) => {
    probed.push(p);
    return false;
  });
  assert.deepEqual(probed, [GATE_AUTHOR_FLAG_DEFAULT_PATH]);
});

test("§H-3 R형 문이 «열리지 않으면» 쓰지 않는다 -- 닫힘 코드가 그대로 실린다", () => {
  withTempDir("gaH3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    let writes = 0;
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      judgeRefusedDoorFn: () => ({ open: false, code: "FINGERPRINT_MISMATCH" }),
      writeRecordFn: () => {
        writes += 1;
        return { ok: true };
      },
    });
    assert.deepEqual(out, {
      attempted: true,
      outcome: GATE_AUTHOR_OUTCOME.DOOR_CLOSED,
      door: "FINGERPRINT_MISMATCH",
    });
    assert.equal(writes, 0);
  });
});

test("§H-4 사유 재확인이 «정확히 1개 참»이 아니면 쓰지 않는다 -- 0개 · 2개 · 확인 안 됨(confirmed:false) · 목록 없음", () => {
  withTempDir("gaH4-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const variants = [
      { ...ONE_REASON, confirmedCodes: [] },
      { ...ONE_REASON, confirmedCodes: [STALE_REASON, RUNNER_REASON] },
      { ...ONE_REASON, confirmed: false },
      { reason: STALE_REASON, confirmed: true },
      null,
    ];
    for (const recheck of variants) {
      let writes = 0;
      const out = authorRetirementRecordAtGate({
        ...okAuthorInput(world),
        recheckFn: () => recheck,
        writeRecordFn: () => {
          writes += 1;
          return { ok: true };
        },
      });
      assert.equal(
        out.outcome,
        GATE_AUTHOR_OUTCOME.REASON_NOT_EXACTLY_ONE,
        JSON.stringify(recheck),
      );
      assert.equal(writes, 0);
    }
  });
});

test("§H-5 재확인의 1개 사유가 R형 문이 가리킨 사유와 다르면 쓰지 않는다(REASON_DISAGREES_WITH_DOOR)", () => {
  withTempDir("gaH5-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    let writes = 0;
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      recheckFn: () => ({
        ...ONE_REASON,
        reason: RUNNER_REASON,
        confirmedCodes: [RUNNER_REASON],
      }),
      writeRecordFn: () => {
        writes += 1;
        return { ok: true };
      },
    });
    assert.equal(out.outcome, GATE_AUTHOR_OUTCOME.REASON_DISAGREES_WITH_DOOR);
    assert.equal(writes, 0);
  });
});

test("§H-6 후속 이름표가 없거나(null · 빈 값) 이 라운드의 이름표와 같으면 쓰지 않는다 -- 같은 라운드를 다시 보내는 것은 은퇴 선언이 아니다", () => {
  withTempDir("gaH6-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    for (const [successor, outcome] of [
      [null, GATE_AUTHOR_OUTCOME.SUCCESSOR_MISSING],
      ["", GATE_AUTHOR_OUTCOME.SUCCESSOR_MISSING],
      ["   ", GATE_AUTHOR_OUTCOME.SUCCESSOR_MISSING],
      [LABEL, GATE_AUTHOR_OUTCOME.SUCCESSOR_NOT_DISTINCT],
    ]) {
      let writes = 0;
      const out = authorRetirementRecordAtGate({
        ...okAuthorInput(world),
        successorFn: () => successor,
        writeRecordFn: () => {
          writes += 1;
          return { ok: true };
        },
      });
      assert.equal(out.outcome, outcome, JSON.stringify(successor));
      assert.equal(writes, 0);
    }
  });
});

test("§H-7 판정 함수 · 재확인 · 후속 이름표 함수가 던지면 던지지 않고 ERROR 로 접힌다(쓰기 0)", () => {
  withTempDir("gaH7-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    for (const key of ["judgeRefusedDoorFn", "recheckFn", "successorFn"]) {
      const out = authorRetirementRecordAtGate({
        ...okAuthorInput(world),
        [key]: () => {
          throw new Error("boom");
        },
      });
      assert.deepEqual(out, {
        attempted: true,
        outcome: GATE_AUTHOR_OUTCOME.ERROR,
      });
    }
    assert.deepEqual(retirementFiles(world), []);
  });
});

test("§H-8 작성기가 던지거나 {ok:false} 를 돌려주면 ERROR / WRITE_FAILED -- 던지지 않는다", () => {
  withTempDir("gaH8-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const thrown = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      writeRecordFn: () => {
        throw new Error("boom");
      },
    });
    assert.equal(thrown.outcome, GATE_AUTHOR_OUTCOME.ERROR);
    const refused = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      writeRecordFn: () => ({ ok: false, reason: "no" }),
    });
    assert.equal(refused.outcome, GATE_AUTHOR_OUTCOME.WRITE_FAILED);
  });
});

test("§H-9 쓰는 기록의 모양(손으로 적은 기대값): 필드 · 사유 · 증거 영수증 경로 · 후속 이름표 · 증거 출처", () => {
  withTempDir("gaH9-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    let captured;
    const out = authorRetirementRecordAtGate({
      ...okAuthorInput(world),
      recheckFn: () => ({
        ...ONE_REASON,
        evidenceReceiptPath: "receipts\\x.json",
      }),
      writeRecordFn: (params) => {
        captured = params;
        return {
          ok: true,
          path: join(world.harnessDir, "retirements", "CODER-retire-r7.json"),
        };
      },
    });
    assert.deepEqual(out, {
      attempted: true,
      outcome: GATE_AUTHOR_OUTCOME.WROTE,
      recordRelPath: "retirements/CODER-retire-r7.json",
    });
    assert.equal(captured.role, "CODER");
    assert.equal(captured.harnessDir, world.harnessDir);
    assert.equal(captured.harnessTaskLabel, LABEL);
    assert.equal(captured.archivePath, "rounds/CODER-r1.md");
    assert.equal(captured.archiveFingerprintClaimed, sha256(world.resultText));
    assert.equal(captured.blockReasonCode, STALE_REASON);
    assert.equal(captured.successorLabel, NEXT_LABEL);
    assert.equal(captured.recordedAt, "2026-11-03T12:00:00.000Z");
    assert.equal(captured.evidenceReceiptPath, "receipts/x.json");
    assert.deepEqual(captured.evidence, {
      source: "retirement-gate-author",
      callSite: "DELIVERY_GATE",
      refusedDoor: "OPEN_R",
      refusalState: "STALE_DONE_PREDATES_DROP",
      recheckVia: "confirmRetirementBlockReason",
    });
    assert.equal(typeof captured.writeFileFn, "function");
  });
});

// ---------------------------------------------------------------------------
// §I 등록 · 구조 · 리눅스 모사
// ---------------------------------------------------------------------------

test("§I-1 표지 해석은 그림자 CLI 와 «값이 같다»(env 이름 · 기본 경로 · 비어 있는 env · 설정된 env) -- 순환 import 를 피한 복제의 동치를 시험이 고정한다", () => {
  assert.equal(GATE_AUTHOR_FLAG_ENV, "RETIRE_AUTHOR_WRITE_FLAG_PATH");
  assert.equal(
    GATE_AUTHOR_FLAG_DEFAULT_PATH,
    RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH,
  );
  for (const env of [
    {},
    { RETIRE_AUTHOR_WRITE_FLAG_PATH: "" },
    { RETIRE_AUTHOR_WRITE_FLAG_PATH: "   " },
    { RETIRE_AUTHOR_WRITE_FLAG_PATH: "x/y.flag" },
    undefined,
  ]) {
    assert.equal(
      resolveGateAuthorFlagPath(env ?? {}),
      resolveRetireAuthorWriteFlagPath(env ?? {}),
      JSON.stringify(env),
    );
  }
});

test("§I-2 게이트의 정적 import 닫힘에 새 형제 넷(작성 모듈 · 작성기 · pm-guard · path-normalize)이 들어 있고, 작성 모듈의 import 는 정확히 둘이다", () => {
  const closure = collectStaticSiblingClosure("dispatch-gate-decision.mjs");
  for (const name of [
    "retirement-gate-author.mjs",
    "retirement-record-writer.mjs",
    "pm-guard.mjs",
    "path-normalize.mjs",
  ]) {
    assert.equal(closure.includes(name), true, name);
  }
  const source = readFileSync(join(HERE, "retirement-gate-author.mjs"), "utf8");
  const codeOnly = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  assert.deepEqual(
    [...codeOnly.matchAll(/^import .*?from "(\.\/[^"]+)";$/gms)].map(
      (m) => m[1],
    ),
    ["./pm-guard.mjs", "./retirement-record-writer.mjs"],
  );
  assert.equal(
    codeOnly.includes("dispatch-gate-decision.mjs"),
    false,
    "게이트를 import 하지 않는다(순환 0)",
  );
});

test("§I-3 격리 clone(게이트 + 정적 닫힘만 올린 임시 폴더)에서도 표지 켜짐 STALE 라운드가 기록 1 · ALLOW 로 끝난다 -- 새 import 가 닫힘 목록에서 빠지면 로드가 깨진다(반납 스폰만 어댑터가 없어 FAILED)", () => {
  withTempDir("gaI3-", (dir) => {
    const world = buildWorld(dir, { kind: "STALE" });
    const staged = stageGate(join(dir, "staged"));
    const on = runGate(staged, world, { flag: "on" });
    assert.equal(on.status, 0, on.stderr);
    assert.deepEqual(retirementFiles(world), ["CODER-retire-r1.json"]);
    assert.deepEqual(
      shadowLines(on.stderr).map((l) => `${l.kind}=${l.word}`),
      [
        "retire-gate-author=WROTE",
        "successor-compare=MATCH",
        "retire-gate-release=FAILED",
      ],
    );
    assert.equal(
      reservationStatus(world),
      "ACTIVE",
      "어댑터가 없으면 반납은 실패로 남고 배달은 그대로다",
    );
  });
});

test("§I-4 결과 파일을 «게이트 시점에 아직 덮이지 않은 라운드»로만 본다: 게이트가 쓰는 시각 · 경로에 이 기계의 로컬 시각 · 경로 구분자 가정이 없다(grep 0)", () => {
  const source = readFileSync(join(HERE, "retirement-gate-author.mjs"), "utf8");
  for (const pattern of [
    /new Date\(\s*\d/,
    /getHours|getMinutes|getDate\(|getMonth|getFullYear/,
    /toLocale/,
    /process\.platform/,
    /"\\\\"/,
  ]) {
    assert.equal(pattern.test(source), false, String(pattern));
  }
});

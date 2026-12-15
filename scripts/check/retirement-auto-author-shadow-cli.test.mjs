// HYK-419-wire-1 -- retirement-auto-author-shadow-cli.mjs 단위/CLI 시험.
// buildShadowLine을 직접 호출하는 단위 시험과, 실제 `node ...cli.mjs`
// 서브프로세스를 spawnSync로 돌리는 CLI 시험 둘 다 포함한다(relay-
// handshake.mjs가 실제로 스폰하는 것과 같은 모양).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawnSync, execFileSync } from "node:child_process";
import { buildShadowLine } from "./retirement-auto-author-shadow-cli.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { existsSync, readdirSync } from "node:fs";
import {
  resolveRetireAuthorWriteFlagPath,
  RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH,
} from "./retirement-auto-author-shadow-cli.mjs";
import { checkRetirementRecord } from "./retirement-record-core.mjs";
import { confirmRetirementBlockReason } from "./retirement-block-reason-shared.mjs";
import { autoCompleteAdmission } from "./admission-completion-adapter.mjs";
import { CONTROL_ROOM_ROOT } from "./pm-guard.mjs";

const CHECK_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(CHECK_DIR, "retirement-auto-author-shadow-cli.mjs");

function tmpDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

// HYK-412 1R -- 아래 픽스처들이 재현하는 실물 모양: 링크드 워크트리
// (workerDir, 실 워커 워크트리의 대응물)와 그 워크트리가 속한 메인 저장소
// (mainRepoDir)를 진짜 `git worktree add`로 만든다. mainRepoDir/.harness/
// admission-ledger-path.json 포인터는 mainRepoDir에만 두고 workerDir/
// .harness/에는 절대 두지 않는다 -- coder-task.md §2 함정 문단이 실측한
// "워커 워크트리의 .harness/에는 그 포인터 파일이 없다"는 바로 이 모양이다.
// ⛔실물 관제실 경로는 절대 쓰지 않는다 -- 포인터가 가리키는 ledger/receipt
// 파일도 이 픽스처 안의 격리 사본이다(§0).
function initGitRepo(dir) {
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "init"], {
    cwd: dir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t.test",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t.test",
    },
  });
}

function addWorktree(mainRepoDir, workerDir, branch) {
  execFileSync("git", ["worktree", "add", "-q", "-b", branch, workerDir], {
    cwd: mainRepoDir,
  });
}

function writeLedgerFixture(ledgerPath) {
  writeFileSync(
    ledgerPath,
    JSON.stringify({
      schema_version: "admission-ledger/v1",
      epoch: "2026-01-01T00:00:00.000Z",
      reservations: {},
    }),
    "utf8",
  );
}

function makeLinkedWorktreeFixture(prefix) {
  const mainRepoDir = tmpDir(`${prefix}-main-`);
  const workerDir = join(tmpDir(`${prefix}-holder-`), "worker");
  initGitRepo(mainRepoDir);
  addWorktree(mainRepoDir, workerDir, `${prefix}-branch`);
  const harnessDir = join(workerDir, ".harness");
  mkdirSync(join(harnessDir, "rounds"), { recursive: true });
  return { mainRepoDir, workerDir, harnessDir };
}

function cleanupLinkedWorktreeFixture({ mainRepoDir, workerDir }) {
  rmSync(dirname(workerDir), { recursive: true, force: true });
  rmSync(mainRepoDir, { recursive: true, force: true });
}

// HYK-412 2R (검토 P1-1 반려 픽스처와 같은 모양, coder-task.md §9 원문의
// 재현 명령 그대로) -- bare 저장소(`git init --bare`) 하나를 만들고, 그
// bare에 커밋 하나를 올린 뒤(별도 seed 워킹카피에서 커밋 -> push, bare
// 저장소 자신은 워킹트리가 없어 직접 커밋할 수 없다), 그 bare에서
// `git worktree add`로 링크드 워크트리를 뽑는다. 이 워크트리의 `.git`
// 파일은 `gitdir: <bare>/worktrees/<이름>`을 가리킨다(일반 링크드
// 워크트리의 `<메인>/.git/worktrees/<이름>`과 달리 `.git` 세그먼트가
// 없다 -- 검토자가 실측한 바로 그 모양).
function makeBareRepoLinkedWorktreeFixture(prefix) {
  const bareHolderDir = tmpDir(`${prefix}-bare-holder-`);
  const bareDir = join(bareHolderDir, `${prefix}-bare.git`);
  execFileSync("git", ["init", "-q", "--bare", bareDir]);
  const seedDir = tmpDir(`${prefix}-seed-`);
  execFileSync("git", ["init", "-q", "-b", "main", seedDir]);
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "init"], {
    cwd: seedDir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t.test",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t.test",
    },
  });
  execFileSync("git", ["remote", "add", "origin", bareDir], { cwd: seedDir });
  execFileSync("git", ["push", "-q", "origin", "main"], { cwd: seedDir });
  const workerDir = join(tmpDir(`${prefix}-holder-`), "worker");
  execFileSync("git", ["worktree", "add", "-q", workerDir, "main"], {
    cwd: bareDir,
  });
  const harnessDir = join(workerDir, ".harness");
  mkdirSync(join(harnessDir, "rounds"), { recursive: true });
  return { bareDir, seedDir, workerDir, harnessDir };
}

function cleanupBareRepoLinkedWorktreeFixture({ bareDir, seedDir, workerDir }) {
  rmSync(dirname(workerDir), { recursive: true, force: true });
  rmSync(dirname(bareDir), { recursive: true, force: true });
  rmSync(seedDir, { recursive: true, force: true });
}

function withoutShadowEnv(fn) {
  const prior = {
    ADMISSION_LEDGER_PATH: process.env.ADMISSION_LEDGER_PATH,
    DISPATCH_RECEIPT_PATH: process.env.DISPATCH_RECEIPT_PATH,
  };
  delete process.env.ADMISSION_LEDGER_PATH;
  delete process.env.DISPATCH_RECEIPT_PATH;
  try {
    return fn();
  } finally {
    for (const key of Object.keys(prior)) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

// ---------------------------------------------------------------------------
// buildShadowLine 단위 시험 -- 형식 고정(되돌림 변이 ⓓ의 실제 대상).
// ---------------------------------------------------------------------------

test("buildShadowLine: harnessDir가 없으면(존재하지 않는 role/taskId) ASSEMBLE_FAILED, 형식 고정", () => {
  const line = buildShadowLine({
    role: "coder",
    taskId: "HYK-419-CLI-1",
    harnessDir: "C:/definitely/not/a/real/path",
    doneAt: "2026-08-01 07:10:05 KST",
  });
  assert.match(
    line,
    /^retire-author-shadow: ASSEMBLE_FAILED reason=MISSING_ARGS label=HYK-419-CLI-1 \(shadow -- 아무것도 차단하지 않음\)$/,
  );
});

test("buildShadowLine: 항상 정확히 한 줄이고, 접두어/접미어가 고정이다(인자가 비어도 예외 없이)", () => {
  const line = buildShadowLine({});
  assert.match(line, /^retire-author-shadow: /);
  assert.match(line, /\(shadow -- 아무것도 차단하지 않음\)$/);
  assert.equal(line.includes("\n"), false);
});

// ---------------------------------------------------------------------------
// 실제 서브프로세스 CLI 시험 -- relay-handshake.mjs가 스폰하는 것과 같은
// 모양(node <cli> <role> <taskId> <harnessDir> <doneAt>).
// ---------------------------------------------------------------------------

test("CLI: 실제 harnessDir(빈 rounds/, ledger/receipt 미설정)를 넘기면 stdout에 한 줄, exit 0", () => {
  const harnessDir = tmpDir("hyk419-shadow-cli-");
  try {
    mkdirSync(join(harnessDir, "rounds"), { recursive: true });
    const res = spawnSync(
      process.execPath,
      [
        CLI_PATH,
        "coder",
        "HYK-419-CLI-2",
        harnessDir,
        "2026-08-01 07:10:05 KST",
      ],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    const lines = res.stdout.trim().split("\n");
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^retire-author-shadow: /);
    assert.match(lines[0], /label=HYK-419-CLI-2/);
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
  }
});

test("CLI: 인자가 아예 없어도 exit 0, 한 줄만 찍는다(운영 오용에도 절대 nonzero로 안 죽는다)", () => {
  const res = spawnSync(process.execPath, [CLI_PATH], { encoding: "utf8" });
  assert.equal(res.status, 0, `stderr: ${res.stderr}`);
  const lines = res.stdout.trim().split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^retire-author-shadow: /);
});

test("CLI: rounds/가 파일이라(디렉터리 아님) 조립이 실제로 실패해도 exit 0", () => {
  const harnessDir = tmpDir("hyk419-shadow-cli-");
  const ledgerDir = tmpDir("hyk419-shadow-cli-ledger-");
  try {
    const ledgerPath = join(ledgerDir, "l.json");
    const receiptPath = join(ledgerDir, "r.jsonl");
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        schema_version: "admission-ledger/v1",
        epoch: "2026-01-01T00:00:00.000Z",
        reservations: {},
      }),
      "utf8",
    );
    writeFileSync(receiptPath, "", "utf8");
    writeFileSync(join(harnessDir, "rounds"), "not a directory", "utf8");
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "coder", "HYK-419-CLI-3", harnessDir, "x"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          ADMISSION_LEDGER_PATH: ledgerPath,
          DISPATCH_RECEIPT_PATH: receiptPath,
        },
      },
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.match(
      res.stdout.trim(),
      /^retire-author-shadow: ASSEMBLE_FAILED reason=ROUNDS_DIR_UNREADABLE/,
    );
  } finally {
    rmSync(harnessDir, { recursive: true, force: true });
    rmSync(ledgerDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-412 1R -- env 없이도 판정에 도달하는지(완료 조건 1) + 경로 못 찾음과
// 진짜 부재를 구별하는지(완료 조건 2)를 직접 고정한다.
// ---------------------------------------------------------------------------

test("HYK-412: env 없이도(포인터 파일만으로) 링크드 워크트리에서 조립이 성공해 JUDGED에 도달한다", () => {
  const fixture = makeLinkedWorktreeFixture("hyk412-resolve-ok");
  const sideDir = tmpDir("hyk412-resolve-ok-side-");
  try {
    const ledgerPath = join(sideDir, "ledger.json");
    const receiptPath = join(sideDir, "receipts.jsonl");
    writeLedgerFixture(ledgerPath);
    writeFileSync(receiptPath, "", "utf8");
    mkdirSync(join(fixture.mainRepoDir, ".harness"), { recursive: true });
    writeFileSync(
      join(fixture.mainRepoDir, ".harness", "admission-ledger-path.json"),
      JSON.stringify({ ledgerPath }),
      "utf8",
    );
    writeFileSync(
      join(fixture.harnessDir, "dispatch-receipt-path.txt"),
      receiptPath,
      "utf8",
    );

    const line = withoutShadowEnv(() =>
      buildShadowLine({
        role: "coder",
        taskId: "HYK-412-RESOLVE-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      }),
    );
    assert.match(
      line,
      /^retire-author-shadow: JUDGED reason=\S+ label=HYK-412-RESOLVE-1 \(shadow -- 아무것도 차단하지 않음\)$/,
      `조립이 판정까지 도달해야 한다, 실제: ${line}`,
    );
  } finally {
    rmSync(sideDir, { recursive: true, force: true });
    cleanupLinkedWorktreeFixture(fixture);
  }
});

test("HYK-412: env도 포인터 파일도 없으면 LEDGER_PATH_UNRESOLVABLE/RECEIPT_PATH_UNRESOLVABLE(경로를 못 찾음 -- '모른다')", () => {
  const fixture = makeLinkedWorktreeFixture("hyk412-unresolvable");
  try {
    const line = withoutShadowEnv(() =>
      buildShadowLine({
        role: "coder",
        taskId: "HYK-412-UNRESOLVABLE-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      }),
    );
    assert.match(
      line,
      /^retire-author-shadow: ASSEMBLE_FAILED reason=LEDGER_PATH_UNRESOLVABLE label=HYK-412-UNRESOLVABLE-1/,
      `포인터 파일이 아예 없으면 "경로를 못 찾음"이어야 한다, 실제: ${line}`,
    );
  } finally {
    cleanupLinkedWorktreeFixture(fixture);
  }
});

test("HYK-412: 포인터 파일은 있는데 가리키는 ledger가 진짜 없으면 여전히 LEDGER_UNREADABLE(진짜 부재 -- fail-closed 유지, 완료 조건 2)", () => {
  const fixture = makeLinkedWorktreeFixture("hyk412-genuine-absent");
  try {
    mkdirSync(join(fixture.mainRepoDir, ".harness"), { recursive: true });
    writeFileSync(
      join(fixture.mainRepoDir, ".harness", "admission-ledger-path.json"),
      JSON.stringify({
        ledgerPath: join(fixture.mainRepoDir, "definitely-not-there.json"),
      }),
      "utf8",
    );

    const line = withoutShadowEnv(() =>
      buildShadowLine({
        role: "coder",
        taskId: "HYK-412-GENUINE-ABSENT-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      }),
    );
    assert.match(
      line,
      /^retire-author-shadow: ASSEMBLE_FAILED reason=LEDGER_UNREADABLE label=HYK-412-GENUINE-ABSENT-1/,
      `경로는 확보했으나 그 파일이 진짜 없으면 LEDGER_UNREADABLE(구별된 사유)이어야 한다, 실제: ${line}`,
    );
    assert.doesNotMatch(
      line,
      /LEDGER_PATH_UNRESOLVABLE/,
      "경로를 찾았다면 '경로를 못 찾음' 사유로 뭉뚱그리면 안 된다",
    );
  } finally {
    cleanupLinkedWorktreeFixture(fixture);
  }
});

test("HYK-412: env가 있으면 여전히 최우선(포인터 파일보다 env가 이긴다) -- 회귀 방지", () => {
  const fixture = makeLinkedWorktreeFixture("hyk412-env-priority");
  const sideDir = tmpDir("hyk412-env-priority-side-");
  try {
    const wrongLedgerDir = tmpDir("hyk412-env-priority-wrong-ledger-");
    mkdirSync(join(fixture.mainRepoDir, ".harness"), { recursive: true });
    writeFileSync(
      join(fixture.mainRepoDir, ".harness", "admission-ledger-path.json"),
      JSON.stringify({
        ledgerPath: join(wrongLedgerDir, "should-not-be-used.json"),
      }),
      "utf8",
    );
    const envLedgerPath = join(sideDir, "env-ledger.json");
    const envReceiptPath = join(sideDir, "env-receipts.jsonl");
    writeLedgerFixture(envLedgerPath);
    writeFileSync(envReceiptPath, "", "utf8");

    const prior = {
      ADMISSION_LEDGER_PATH: process.env.ADMISSION_LEDGER_PATH,
      DISPATCH_RECEIPT_PATH: process.env.DISPATCH_RECEIPT_PATH,
    };
    process.env.ADMISSION_LEDGER_PATH = envLedgerPath;
    process.env.DISPATCH_RECEIPT_PATH = envReceiptPath;
    let line;
    try {
      line = buildShadowLine({
        role: "coder",
        taskId: "HYK-412-ENV-PRIORITY-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      });
    } finally {
      for (const key of Object.keys(prior)) {
        if (prior[key] === undefined) delete process.env[key];
        else process.env[key] = prior[key];
      }
    }
    assert.match(
      line,
      /^retire-author-shadow: JUDGED /,
      `env가 있으면 그 값으로 조립이 성공해야 한다(잘못된 포인터 파일 값을 쓰면 실패한다), 실제: ${line}`,
    );
    rmSync(wrongLedgerDir, { recursive: true, force: true });
  } finally {
    rmSync(sideDir, { recursive: true, force: true });
    cleanupLinkedWorktreeFixture(fixture);
  }
});

// ---------------------------------------------------------------------------
// HYK-412 2R (검토 P1-1 반려 -- coder-task.md §9 원문) -- bare 저장소 기반
// 링크드 워크트리 배치를 격리 픽스처로 직접 구동한다. 검토자가 실측한
// 것과 같은 모양(`gitdir: <bare>/worktrees/<이름>`, `.git` 세그먼트
// 없음)을 재현하고, 완료조건 2ⓐ(판정 도달)를 시험으로 고정한다.
// ---------------------------------------------------------------------------

test("HYK-412 2R: bare 저장소 기반 링크드 워크트리에서도 env 없이 JUDGED에 도달한다(P1-1 수리)", () => {
  const fixture = makeBareRepoLinkedWorktreeFixture("hyk412-bare");
  const sideDir = tmpDir("hyk412-bare-side-");
  try {
    // 검토자 실측 모양 재확인: .git 파일이 "<bare>/worktrees/<이름>"을
    // 가리키고, 그 경로에 ".git" 세그먼트가 없다.
    const dotGit = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-dir"],
      {
        cwd: fixture.workerDir,
        encoding: "utf8",
      },
    ).trim();
    assert.match(
      dotGit,
      /worktrees[\\/][^\\/]+$/,
      "픽스처가 실제로 링크드 워크트리 모양인지 사전 확인",
    );

    const ledgerPath = join(sideDir, "ledger.json");
    const receiptPath = join(sideDir, "receipts.jsonl");
    writeLedgerFixture(ledgerPath);
    writeFileSync(receiptPath, "", "utf8");
    mkdirSync(join(fixture.bareDir, ".harness"), { recursive: true });
    writeFileSync(
      join(fixture.bareDir, ".harness", "admission-ledger-path.json"),
      JSON.stringify({ ledgerPath }),
      "utf8",
    );
    writeFileSync(
      join(fixture.harnessDir, "dispatch-receipt-path.txt"),
      receiptPath,
      "utf8",
    );

    const line = withoutShadowEnv(() =>
      buildShadowLine({
        role: "coder",
        taskId: "HYK-412-BARE-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      }),
    );
    assert.match(
      line,
      /^retire-author-shadow: JUDGED reason=\S+ label=HYK-412-BARE-1 \(shadow -- 아무것도 차단하지 않음\)$/,
      `bare 저장소 기반 링크드 워크트리에서도 조립이 판정까지 도달해야 한다, 실제: ${line}`,
    );
  } finally {
    rmSync(sideDir, { recursive: true, force: true });
    cleanupBareRepoLinkedWorktreeFixture(fixture);
  }
});

test("HYK-412 2R: bare 배치에서도 포인터 파일이 진짜 없으면 여전히 LEDGER_PATH_UNRESOLVABLE(경계 명시, fail-closed 유지)", () => {
  const fixture = makeBareRepoLinkedWorktreeFixture("hyk412-bare-unresolvable");
  try {
    const line = withoutShadowEnv(() =>
      buildShadowLine({
        role: "coder",
        taskId: "HYK-412-BARE-UNRESOLVABLE-1",
        harnessDir: fixture.harnessDir,
        doneAt: "2026-09-03 20:00:00 KST",
      }),
    );
    assert.match(
      line,
      /^retire-author-shadow: ASSEMBLE_FAILED reason=LEDGER_PATH_UNRESOLVABLE label=HYK-412-BARE-UNRESOLVABLE-1/,
      `bare 배치라도 포인터 파일 자체가 없으면 "경로를 못 찾음"이어야 한다, 실제: ${line}`,
    );
  } finally {
    cleanupBareRepoLinkedWorktreeFixture(fixture);
  }
});

// ---------------------------------------------------------------------------
// HYK-412 2R -- 다른 CWD(검토자 실측: cwd=C:/Windows/Temp)에서도 판정에
// 도달하는지 CLI 서브프로세스로 직접 구동한다(1R 성과 불변 확인, 완료
// 조건 3). 이 CLI는 harnessDir을 인자로 받을 뿐 process.cwd()를 참조하지
// 않는다 -- os.tmpdir()을 "관련 없는 다른 cwd"로 써서 이식성 있게
// 재현한다(검토자의 C:/Windows/Temp와 같은 성질: 픽스처 트리 밖의,
// 항상 존재가 보장된 디렉터리).
// ---------------------------------------------------------------------------

test("HYK-412 2R: 다른 CWD(os.tmpdir() 자신)에서 CLI를 실행해도 JUDGED에 도달한다(1R 성과 불변)", () => {
  const fixture = makeLinkedWorktreeFixture("hyk412-other-cwd");
  const sideDir = tmpDir("hyk412-other-cwd-side-");
  try {
    const ledgerPath = join(sideDir, "ledger.json");
    const receiptPath = join(sideDir, "receipts.jsonl");
    writeLedgerFixture(ledgerPath);
    writeFileSync(receiptPath, "", "utf8");
    mkdirSync(join(fixture.mainRepoDir, ".harness"), { recursive: true });
    writeFileSync(
      join(fixture.mainRepoDir, ".harness", "admission-ledger-path.json"),
      JSON.stringify({ ledgerPath }),
      "utf8",
    );
    writeFileSync(
      join(fixture.harnessDir, "dispatch-receipt-path.txt"),
      receiptPath,
      "utf8",
    );

    const res = spawnSync(
      process.execPath,
      [
        CLI_PATH,
        "coder",
        "HYK-412-OTHER-CWD-1",
        fixture.harnessDir,
        "2026-09-03 20:00:00 KST",
      ],
      {
        encoding: "utf8",
        cwd: tmpdir(),
        env: (() => {
          const env = { ...process.env };
          delete env.ADMISSION_LEDGER_PATH;
          delete env.DISPATCH_RECEIPT_PATH;
          return env;
        })(),
      },
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.match(
      res.stdout.trim(),
      /^retire-author-shadow: JUDGED reason=\S+ label=HYK-412-OTHER-CWD-1 \(shadow -- 아무것도 차단하지 않음\)$/,
      `다른 cwd에서도 판정까지 도달해야 한다, 실제: ${res.stdout}`,
    );
  } finally {
    rmSync(sideDir, { recursive: true, force: true });
    cleanupLinkedWorktreeFixture(fixture);
  }
});

// ---------------------------------------------------------------------------
// HYK-419-autoauthor-shadow-1 (책임자 판정 0922 §3 ⓐ·ⓒ) -- 결선 그림자:
// 문이 열린 라운드(AUTHORIZED_DRAFT)의 JUDGED 줄 «끝»에
// `would-author reason=<code|none> confirmed=<true|false> via=<...>` 가
// 덧붙는다. 기대 문자열은 전부 이 시험 안에 손으로 적은 값이다(프로덕션
// 함수로 만들지 않는다). 합성 .harness · 합성 결과/task 파일만 쓴다.
// ---------------------------------------------------------------------------

const AAS_LABEL = "HYK-419-AAS-1";
const AAS_DONE_AT = "2026-09-03 20:00:00 KST";
const AAS_SUCCESSOR = "HYK-419-next-1";
const AAS_HAND_PREFIX = `retire-author-shadow: JUDGED reason=AUTHORIZED_DRAFT label=${AAS_LABEL} (shadow -- 아무것도 차단하지 않음)`;
const AAS_CLOSED_LINE = `retire-author-shadow: JUDGED reason=GATE_CLOSED label=${AAS_LABEL} (shadow -- 아무것도 차단하지 않음)`;
const AAS_VIA_CONFIRMED = "confirmRetirementBlockReason";

function sha256Of(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeGateOpenFixture(prefix) {
  const harnessDir = tmpDir(`${prefix}-h-`);
  const sideDir = tmpDir(`${prefix}-s-`);
  mkdirSync(join(harnessDir, "rounds"), { recursive: true });
  const ledgerPath = join(sideDir, "ledger.json");
  const receiptPath = join(sideDir, "receipts.jsonl");
  writeFileSync(
    ledgerPath,
    JSON.stringify({
      schema_version: "admission-ledger/v1",
      epoch: "2026-01-01T00:00:00.000Z",
      reservations: {
        [AAS_LABEL]: {
          status: "ACTIVE",
          admitted_at: "2026-01-01T00:00:00.000Z",
        },
      },
    }),
    "utf8",
  );
  writeFileSync(
    receiptPath,
    `${JSON.stringify({ role: "coder", harness_task_label: AAS_LABEL })}\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "rounds", "coder-task-r1.md"),
    `task_id: ${AAS_LABEL}\n`,
    "utf8",
  );
  return { harnessDir, sideDir, ledgerPath, receiptPath };
}

function cleanupGateOpenFixture(fx) {
  rmSync(fx.harnessDir, { recursive: true, force: true });
  rmSync(fx.sideDir, { recursive: true, force: true });
}

// HYK-419-flagpin-1: 은퇴 작성 표지(retire-author-write.flag)를 «어느 OS 에서도 없는 경로» 로
// 고정한다 -- 이 칸 전용 합성 폴더(sideDir) 안의, 만들지 않는 파일. 이렇게 두지 않으면 표지
// env 가 켜졌거나 관제실 기본 경로에 진짜 표지가 생긴 기계에서 이 폴더의 칸들이 «문이 열린
// 줄» 을 보고 빨강이 된다(표지 유무와 무관해야 하는 칸이다). 표지를 일부러 켜는 칸은
// `writeFlagPath` 인자로 따로 준다(인자가 env 보다 우선).
function neverFlagPathFor(fx) {
  return join(fx.sideDir, "never-created-retire-author-write.flag");
}

function withFixtureEnv(fx, fn) {
  const prior = {
    ADMISSION_LEDGER_PATH: process.env.ADMISSION_LEDGER_PATH,
    DISPATCH_RECEIPT_PATH: process.env.DISPATCH_RECEIPT_PATH,
    RETIRE_AUTHOR_WRITE_FLAG_PATH: process.env.RETIRE_AUTHOR_WRITE_FLAG_PATH,
  };
  process.env.ADMISSION_LEDGER_PATH = fx.ledgerPath;
  process.env.DISPATCH_RECEIPT_PATH = fx.receiptPath;
  process.env.RETIRE_AUTHOR_WRITE_FLAG_PATH = neverFlagPathFor(fx);
  try {
    return fn();
  } finally {
    for (const key of Object.keys(prior)) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

function gateOpenLine(
  fx,
  {
    resultText,
    taskText,
    successor = AAS_SUCCESSOR,
    mirrorTaskToArchive = false,
  },
) {
  if (resultText !== undefined) {
    writeFileSync(join(fx.harnessDir, "coder.md"), resultText, "utf8");
  }
  if (taskText !== undefined) {
    writeFileSync(join(fx.harnessDir, "coder-task.md"), taskText, "utf8");
  }
  if (mirrorTaskToArchive && taskText !== undefined) {
    // HYK-419 2R-2: 정본 출처 = 이 라벨의 라운드 아카이브 사본 -> 같은 dropped_at 을 사본에도 둔다.
    writeFileSync(
      join(fx.harnessDir, "rounds", "coder-task-r1.md"),
      `task_id: ${AAS_LABEL}\n${taskText.replace(/^task_id:.*\n/m, "")}`,
      "utf8",
    );
  }
  return withFixtureEnv(fx, () =>
    buildShadowLine({
      role: "coder",
      taskId: AAS_LABEL,
      harnessDir: fx.harnessDir,
      doneAt: AAS_DONE_AT,
      successorLabel: successor,
    }),
  );
}

function aasSuffix(reason, confirmed, via) {
  return ` would-author reason=${reason} confirmed=${confirmed} via=${via}`;
}

const AAS_DONE_OK = ">>> DONE: CODER @ 2026-09-03 20:00:00 KST\n";

// 결과 파일의 지문과 영수증 바이트의 sha256 까지 맞는 «거부 기록» 한 벌을
// 합성한다(relay-handshake.mjs 가 쓰는 모양과 같다 -- 프로덕션 writer 는
// 부르지 않는다).
function writeRefusalFixture(fx, resultText, { tamperReceipt = false } = {}) {
  mkdirSync(join(fx.harnessDir, "receipts"), { recursive: true });
  const receiptBody = JSON.stringify({
    runner_exit: 1,
    head_commit: "b".repeat(40),
  });
  writeFileSync(
    join(fx.harnessDir, "runner-receipt-run1.json"),
    receiptBody,
    "utf8",
  );
  const refusal = {
    label: AAS_LABEL,
    role: "coder",
    blockReasonCode: "CONSUMPTION_REFUSED_RUNNER_CONTRACT",
    resultFingerprintSha256: sha256Of(resultText),
    receipts: [
      {
        path: "runner-receipt-run1.json",
        sha256: sha256Of(receiptBody),
        runner_exit: 1,
        head_commit: "b".repeat(40),
      },
    ],
    reason: "synthetic",
    recordedAt: "2026-09-03T11:00:00.000Z",
  };
  writeFileSync(
    join(
      fx.harnessDir,
      "receipts",
      `coder-runner-contract-refused-${AAS_LABEL}.json`,
    ),
    JSON.stringify(refusal, null, 2),
    "utf8",
  );
  if (tamperReceipt) {
    writeFileSync(
      join(fx.harnessDir, "runner-receipt-run1.json"),
      JSON.stringify({ runner_exit: 0, head_commit: "b".repeat(40) }),
      "utf8",
    );
  }
}

test("HYK-419-aas ⓒ 바이트 무변: 문이 열린 줄은 «이전 판과 같은 앞부분 + 끝에 덧붙인 칸»이고, 닫힌 문 줄은 한 바이트도 안 바뀐다", () => {
  const fx = makeGateOpenFixture("aas-bytes");
  try {
    const open = gateOpenLine(fx, {
      resultText: ">>> DONE: CODER @ not-a-time\n",
    });
    assert.equal(
      open,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.ok(open.startsWith(AAS_HAND_PREFIX), "앞부분 바이트 무변");
    assert.equal(open.includes("\n"), false);
    // 같은 라운드에서 후속 이름표만 없으면 문이 닫힌다(실제 relay 호출 모양과
    // 같다 -- 이 판 이전과 같은 출력이어야 한다).
    const closed = gateOpenLine(fx, {
      resultText: ">>> DONE: CODER @ not-a-time\n",
      successor: null,
    });
    assert.equal(closed, AAS_CLOSED_LINE);
    assert.equal(closed.includes("would-author"), false);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ DONE_TIMESTAMP_NOT_PARSEABLE: 파일 사실이 참이면 confirmed=true, 사실이 아니면 confirmed=false", () => {
  const fx = makeGateOpenFixture("aas-ts");
  try {
    assert.equal(
      gateOpenLine(fx, { resultText: ">>> DONE: CODER @ not-a-time\n" }),
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.equal(
      gateOpenLine(fx, { resultText: AAS_DONE_OK }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ DONE_PREDATES_DROPPED_AT: done < dropped_at 이면 true, 파일을 바꿔 done >= dropped_at 이면 false", () => {
  const fx = makeGateOpenFixture("aas-predates");
  try {
    assert.equal(
      gateOpenLine(fx, {
        resultText: AAS_DONE_OK,
        taskText: "task_id: x\ndropped_at: 2026-09-03 21:00 KST\n",
        mirrorTaskToArchive: true,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_PREDATES_DROPPED_AT", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.equal(
      gateOpenLine(fx, {
        resultText: AAS_DONE_OK,
        taskText: "task_id: x\ndropped_at: 2026-09-03 19:00 KST\n",
        mirrorTaskToArchive: true,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ DONE_PREDATES_DROPPED_AT: task 파일에 dropped_at 줄이 둘이면(주석/따옴표 위조 덧붙임 흉내) 고르지 않고 false", () => {
  const fx = makeGateOpenFixture("aas-predates-two");
  try {
    assert.equal(
      gateOpenLine(fx, {
        resultText: AAS_DONE_OK,
        taskText:
          "dropped_at: 2026-09-03 19:00 KST\n<!--\ndropped_at: 2026-09-03 21:00 KST\n-->\n",
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ CONSUMPTION_REFUSED_RUNNER_CONTRACT: 거부 기록·영수증이 live 파일로 맞으면 true, 영수증 바이트를 바꾸면 false", () => {
  const fx = makeGateOpenFixture("aas-refused");
  try {
    writeFileSync(join(fx.harnessDir, "coder.md"), AAS_DONE_OK, "utf8");
    writeRefusalFixture(fx, AAS_DONE_OK);
    assert.equal(
      gateOpenLine(fx, {}),
      `${AAS_HAND_PREFIX}${aasSuffix("CONSUMPTION_REFUSED_RUNNER_CONTRACT", true, AAS_VIA_CONFIRMED)}`,
    );
    writeRefusalFixture(fx, AAS_DONE_OK, { tamperReceipt: true });
    assert.equal(
      gateOpenLine(fx, {}),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ 위조 흉내: 결과 파일에 사유 낱말만 적고 사실은 거짓이면 confirmed=false(낱말은 입력이 아니다)", () => {
  const fx = makeGateOpenFixture("aas-forged");
  try {
    // 사유 낱말만 적었다: DONE 표지 0개처럼 보이게 쓰되 원장은 ACTIVE(좌석
    // 소실이 아님) · 거부 기록 없음 · dropped_at 없음 -> 사실은 전부 거짓.
    const forged =
      "AUTHOR_SEAT_LOST_BEFORE_STAMP CONSUMPTION_REFUSED_RUNNER_CONTRACT DONE_TIMESTAMP_NOT_PARSEABLE\n";
    assert.equal(
      gateOpenLine(fx, { resultText: forged }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓓ 사람 판단 사유(DONE_REWRITE_LOCKED·TASK_CONTRACT_PROHIBITS_REPAIR)만 해당하는 라운드는 reason=none", () => {
  const fx = makeGateOpenFixture("aas-human");
  try {
    const humanOnly = `${AAS_DONE_OK}DONE_REWRITE_LOCKED TASK_CONTRACT_PROHIBITS_REPAIR\n`;
    assert.equal(
      gateOpenLine(fx, { resultText: humanOnly }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓑ 후보가 둘 이상 참이면 고르지 않는다(reason=none via=ambiguous)", () => {
  const fx = makeGateOpenFixture("aas-ambiguous");
  try {
    writeFileSync(join(fx.harnessDir, "coder.md"), AAS_DONE_OK, "utf8");
    writeRefusalFixture(fx, AAS_DONE_OK);
    assert.equal(
      gateOpenLine(fx, {
        taskText: "dropped_at: 2026-09-03 21:00 KST\n",
        mirrorTaskToArchive: true,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "ambiguous")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓐ RUNNER_GREEN_UNREACHABLE_AT_HEAD 는 재확인 가능 집합 소속이지만 그림자 입력으로 닿을 수 없다: 완벽한 live 영수증이 있어도 후보가 되지 않는다", () => {
  const fx = makeGateOpenFixture("aas-runner-green");
  try {
    const head = "c".repeat(40);
    writeFileSync(
      join(fx.harnessDir, "runner-receipt-run1.json"),
      JSON.stringify({ head_commit: head, runner_exit: 1 }),
      "utf8",
    );
    assert.equal(
      gateOpenLine(fx, { resultText: `head_commit: ${head}\n${AAS_DONE_OK}` }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas CLI 서브프로세스: 문이 열린 라운드도 exit 0 · 정확히 한 줄 · 손으로 적은 기대 줄과 같다", () => {
  const fx = makeGateOpenFixture("aas-cli");
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      ">>> DONE: CODER @ not-a-time\n",
      "utf8",
    );
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "coder", AAS_LABEL, fx.harnessDir, AAS_DONE_AT, AAS_SUCCESSOR],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          ADMISSION_LEDGER_PATH: fx.ledgerPath,
          DISPATCH_RECEIPT_PATH: fx.receiptPath,
          RETIRE_AUTHOR_WRITE_FLAG_PATH: neverFlagPathFor(fx),
        },
      },
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.equal(
      res.stdout,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}\n`,
    );
    // 후속 이름표 인자가 없으면(relay-handshake 가 실제로 스폰하는 4인자
    // 모양) 이 판 이전과 같은 닫힌 문 줄이다.
    const closed = spawnSync(
      process.execPath,
      [CLI_PATH, "coder", AAS_LABEL, fx.harnessDir, AAS_DONE_AT],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          ADMISSION_LEDGER_PATH: fx.ledgerPath,
          DISPATCH_RECEIPT_PATH: fx.receiptPath,
          RETIRE_AUTHOR_WRITE_FLAG_PATH: neverFlagPathFor(fx),
        },
      },
    );
    assert.equal(closed.status, 0, `stderr: ${closed.stderr}`);
    assert.equal(closed.stdout, `${AAS_CLOSED_LINE}\n`);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-aas ⓑ 작성기 참조는 표지 검사 뒤 한 곳뿐(소스 글자 대조 -- 공유 모듈 0 · CLI 따옴표 참조 1 · 호출 1)", () => {
  // 따옴표 문자열 안에 작성기 이름이 있으면(정적 import · 동적 import · spawn
  // 인자 어느 모양이든) 호출 경로가 생긴 것이다. 주석 속 이름은 호출이 아니다.
  // HYK-419 2R-2: CLI 는 따옴표 참조(import 줄) 정확히 1 · 호출 정확히 1 이고,
  // 그 한 호출이 «표지 검사 뒤에서만» 닿는다는 것은 아래 «ⓓ 표지 없음» 행동
  // 칸(작성기 호출 0 · 퇴역 기록 파일 0)이 지킨다.
  const quotedWriterRef =
    /["'`][^"'`\n]*retirement-record-writer[^"'`\n]*["'`]/;
  const src = readFileSync(CLI_PATH, "utf8");
  const refs = src.match(new RegExp(quotedWriterRef.source, "g")) ?? [];
  assert.equal(refs.length, 1);
  assert.equal((src.match(/writeRecordFn\(/g) ?? []).length, 1);
  const sharedSrc = readFileSync(
    join(CHECK_DIR, "retirement-block-reason-shared.mjs"),
    "utf8",
  );
  assert.equal(quotedWriterRef.test(sharedSrc), false);
});

// ---------------------------------------------------------------------------
// HYK-419-autoauthor-shadow-2 (판정 1822 §4 · 1520 §2 · 0520 §4) -- 새 칸.
// 기대 문자열은 전부 이 시험 안에 손으로 적은 값이다. 합성 폴더 · 합성 표지만.
// ---------------------------------------------------------------------------

const AS2_OTHER_LABEL = "HYK-419-OTHER-ROUND-1";
const AS2_WRITER_RECORD_REL = "retirements/CODER-retire-r1.json";

function as2WriteArchiveCopy(fx, text) {
  writeFileSync(
    join(fx.harnessDir, "rounds", "coder-task-r1.md"),
    text,
    "utf8",
  );
}

function as2Line(fx, { successor = AAS_SUCCESSOR, ...rest } = {}) {
  return withFixtureEnv(fx, () =>
    buildShadowLine({
      role: "coder",
      taskId: AAS_LABEL,
      harnessDir: fx.harnessDir,
      doneAt: AAS_DONE_AT,
      successorLabel: successor,
      ...rest,
    }),
  );
}

function as2FlagFile(fx) {
  const flagPath = join(fx.sideDir, "retire-author-write.flag");
  writeFileSync(flagPath, "", "utf8");
  return flagPath;
}

function as2Files(dir) {
  return readdirSync(dir, { recursive: true }).map(String).sort();
}

test("HYK-419-as2 ⓒ 입력 B: dropped_at 줄이 live · 아카이브 사본 모두 «주석 표지 사이»에만 있으면 정본처럼 못 읽어 confirmed=false(1R 판은 true)", () => {
  const fx = makeGateOpenFixture("as2-b");
  try {
    const task = `task_id: ${AAS_LABEL}\n<!--\ndropped_at: 2026-09-03 21:00 KST\n-->\n`;
    as2WriteArchiveCopy(fx, task);
    assert.equal(
      gateOpenLine(fx, { resultText: AAS_DONE_OK, taskText: task }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓒ 입력 A: 아카이브 사본 dropped_at 19:00 · DONE 20:00 인데 live task 파일만 «다음 라운드»(내일 09:00)면 정본대로 19:00 을 읽어 confirmed=false(1R 판은 true)", () => {
  const fx = makeGateOpenFixture("as2-a");
  try {
    as2WriteArchiveCopy(
      fx,
      `task_id: ${AAS_LABEL}\ndropped_at: 2026-09-03 19:00 KST\n`,
    );
    assert.equal(
      gateOpenLine(fx, {
        resultText: AAS_DONE_OK,
        taskText: `task_id: HYK-419-NEXT-ROUND-1\ndropped_at: 2026-09-04 09:00 KST\n`,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓒ 입력 C: live 결과 파일이 «다른 라벨»의 것이면(DONE 시각 파싱 불가여도) confirmed=false via=resultLabelMismatch(1R 판은 true)", () => {
  const fx = makeGateOpenFixture("as2-c");
  try {
    assert.equal(
      gateOpenLine(fx, {
        resultText: `task_id: ${AS2_OTHER_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "resultLabelMismatch")}`,
    );
    // task_id 선언이 둘이면(어느 것이 맞는지 못 고른다) 마찬가지로 막는다.
    assert.equal(
      gateOpenLine(fx, {
        resultText: `task_id: ${AAS_LABEL}\n\ntask_id: ${AS2_OTHER_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "resultLabelMismatch")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓒ 정상 입력은 그대로 true: 라벨이 맞는 결과 파일 · 아카이브 사본과 live 가 같은 dropped_at(21:00 > DONE 20:00)", () => {
  const fx = makeGateOpenFixture("as2-normal");
  try {
    const task = `task_id: ${AAS_LABEL}\ndropped_at: 2026-09-03 21:00 KST\n`;
    as2WriteArchiveCopy(fx, task);
    assert.equal(
      gateOpenLine(fx, {
        resultText: `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ 2026-09-03 20:00:00 KST\n`,
        taskText: task,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_PREDATES_DROPPED_AT", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.equal(
      gateOpenLine(fx, {
        resultText: `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓒ live 에만 dropped_at 이 있으면(아카이브 사본에는 없음) 정본 출처에서 읽히지 않아 confirmed=false(1R 판은 true)", () => {
  const fx = makeGateOpenFixture("as2-liveonly");
  try {
    // 합성 폴더의 아카이브 사본 = `task_id: <라벨>` 한 줄뿐(dropped_at 없음).
    // live task 파일에만 21:00(> DONE 20:00) 이 있다 -- 1R 판은 live 를 읽어 true.
    assert.equal(
      gateOpenLine(fx, {
        resultText: AAS_DONE_OK,
        taskText: "task_id: x\ndropped_at: 2026-09-03 21:00 KST\n",
      }),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓑ 관측 지점 꼬리: 지점이 없으면 닫힌 문 줄은 이 판 이전과 바이트가 같고, 지점이 있으면 끝에 at= gate= successor= 만 붙는다", () => {
  const fx = makeGateOpenFixture("as2-point");
  try {
    assert.equal(as2Line(fx, { successor: null }), AAS_CLOSED_LINE);
    assert.equal(
      as2Line(fx, {
        successor: null,
        observationPoint: "BLOCKED_TERMINATION",
      }),
      `${AAS_CLOSED_LINE} at=BLOCKED_TERMINATION gate=SUCCESSOR_LABEL_MISSING successor=none(unknown-at-consume)`,
    );
    // 형식에 맞지 않는 지점 표지(소문자 · 공백)는 무시한다 -- 줄이 무변.
    assert.equal(
      as2Line(fx, { successor: null, observationPoint: "blocked x" }),
      AAS_CLOSED_LINE,
    );
    // 문이 열린 줄: 앞부분 · would-author 꼬리 뒤에 지점 꼬리가 마지막에 붙는다.
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    assert.equal(
      as2Line(fx, { observationPoint: "BLOCKED_TERMINATION" }),
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)} at=BLOCKED_TERMINATION gate=OPEN successor=given`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓑ 문이 닫힌 이유(gate=)가 줄에 보인다: 방금 admit 된 라운드는 TOO_RECENT · 조립 불가는 gate=n/a", () => {
  const fx = makeGateOpenFixture("as2-gate");
  try {
    writeFileSync(
      fx.ledgerPath,
      JSON.stringify({
        schema_version: "admission-ledger/v1",
        epoch: "2026-01-01T00:00:00.000Z",
        reservations: {
          [AAS_LABEL]: {
            status: "ACTIVE",
            admitted_at: new Date().toISOString(),
          },
        },
      }),
      "utf8",
    );
    assert.equal(
      as2Line(fx, { observationPoint: "BLOCKED_TERMINATION" }),
      `${AAS_CLOSED_LINE} at=BLOCKED_TERMINATION gate=TOO_RECENT successor=given`,
    );
    rmSync(fx.ledgerPath, { force: true });
    assert.equal(
      as2Line(fx, { observationPoint: "BLOCKED_TERMINATION" }),
      `retire-author-shadow: ASSEMBLE_FAILED reason=LEDGER_UNREADABLE label=${AAS_LABEL} (shadow -- 아무것도 차단하지 않음) at=BLOCKED_TERMINATION gate=n/a successor=given`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓑ CLI 서브프로세스: --at= 은 위치 인자 어디에 놓여도 떼어 내고, 없으면 인자 해석이 이전과 같다", () => {
  const fx = makeGateOpenFixture("as2-argv");
  try {
    const run = (args) =>
      spawnSync(process.execPath, [CLI_PATH, ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          ADMISSION_LEDGER_PATH: fx.ledgerPath,
          DISPATCH_RECEIPT_PATH: fx.receiptPath,
          RETIRE_AUTHOR_WRITE_FLAG_PATH: join(fx.sideDir, "no-such.flag"),
        },
      });
    const trailing = run([
      "coder",
      AAS_LABEL,
      fx.harnessDir,
      AAS_DONE_AT,
      "--at=BLOCKED_TERMINATION",
    ]);
    assert.equal(trailing.status, 0, `stderr: ${trailing.stderr}`);
    assert.equal(
      trailing.stdout,
      `${AAS_CLOSED_LINE} at=BLOCKED_TERMINATION gate=SUCCESSOR_LABEL_MISSING successor=none(unknown-at-consume)\n`,
    );
    const leading = run([
      "--at=BLOCKED_TERMINATION",
      "coder",
      AAS_LABEL,
      fx.harnessDir,
      AAS_DONE_AT,
    ]);
    assert.equal(leading.stdout, trailing.stdout);
    const plain = run(["coder", AAS_LABEL, fx.harnessDir, AAS_DONE_AT]);
    assert.equal(plain.stdout, `${AAS_CLOSED_LINE}\n`);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 표지 경로 해석: 기본 경로 문자열 · env 주입 · 빈 env 는 기본으로", () => {
  // HYK-419-autoauthor-shadow-4: 기대값 = pm-guard CONTROL_ROOM_ROOT 상수 +
  // 손으로 적은 잎 이름(프로덕션 함수로 만들지 않는다). 관제실 경로 글자 0.
  const expectedDefault = `${CONTROL_ROOM_ROOT}/retire-author-write.flag`;
  assert.equal(RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH, expectedDefault);
  assert.equal(resolveRetireAuthorWriteFlagPath({}), expectedDefault);
  assert.equal(
    resolveRetireAuthorWriteFlagPath({ RETIRE_AUTHOR_WRITE_FLAG_PATH: "" }),
    expectedDefault,
  );
  assert.equal(
    resolveRetireAuthorWriteFlagPath({
      RETIRE_AUTHOR_WRITE_FLAG_PATH: "x/y.flag",
    }),
    "x/y.flag",
  );
});

test("HYK-419-as2 ⓓ 표지 없음: 문이 열리고 재확인이 참이어도 작성 0 · 줄은 이 판 이전과 바이트가 같고 harnessDir 파일 목록도 그대로다", () => {
  const fx = makeGateOpenFixture("as2-noflag");
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    const before = as2Files(fx.harnessDir);
    const writes = [];
    const line = as2Line(fx, {
      writeFlagPath: join(fx.sideDir, "no-such.flag"),
      writeRecordFn: (payload) => {
        writes.push(payload);
        return { ok: true, path: "x" };
      },
    });
    assert.equal(
      line,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.deepEqual(writes, [], "작성기를 부르지 않았다");
    assert.deepEqual(as2Files(fx.harnessDir), before, "파일 상태 무변");
    assert.equal(existsSync(join(fx.harnessDir, "retirements")), false);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 표지 확인이 던지면(권한 · 경로 형식) «없음» 으로 접는다: 작성 0 · 줄은 표지 없음과 바이트가 같고 harnessDir 파일 목록도 그대로다", () => {
  const fx = makeGateOpenFixture("as2-flagthrows");
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    const before = as2Files(fx.harnessDir);
    const writes = [];
    const line = as2Line(fx, {
      writeFlagPath: join(fx.sideDir, "never-read.flag"),
      flagExistsFn: () => {
        throw new Error("EACCES");
      },
      writeRecordFn: (payload) => {
        writes.push(payload);
        return { ok: true, path: "x" };
      },
    });
    assert.equal(
      line,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}`,
    );
    assert.deepEqual(writes, [], "작성기를 부르지 않았다");
    assert.deepEqual(as2Files(fx.harnessDir), before, "파일 상태 무변");
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 표지 있음 + 문 열림 + 재확인 참: 은퇴 기록 정확히 1건이 합성 폴더에 쓰이고 줄 끝에 wrote= 가 붙는다", () => {
  const fx = makeGateOpenFixture("as2-write");
  try {
    const archiveText = `task_id: ${AAS_LABEL}\n`;
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    const line = as2Line(fx, { writeFlagPath: as2FlagFile(fx) });
    assert.equal(
      line,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)} wrote=${AS2_WRITER_RECORD_REL}`,
    );
    assert.deepEqual(readdirSync(join(fx.harnessDir, "retirements")), [
      "CODER-retire-r1.json",
    ]);
    assert.deepEqual(
      JSON.parse(
        readFileSync(join(fx.harnessDir, AS2_WRITER_RECORD_REL), "utf8"),
      ),
      {
        role: "CODER",
        harnessTaskLabel: AAS_LABEL,
        archivePath: "rounds/coder-task-r1.md",
        archiveFingerprintClaimed: sha256Of(archiveText),
        blockReasonCode: "DONE_TIMESTAMP_NOT_PARSEABLE",
        successorLabel: AAS_SUCCESSOR,
        recordedAt: AAS_DONE_AT,
        evidence: {
          source: "retirement-auto-author-shadow-cli",
          gateState: "OPEN",
          recheckVia: "confirmRetirementBlockReason",
        },
      },
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 표지가 있어도 작성 0: 재확인 거짓 · 사람 판단 사유 · 문 닫힘 · 결과 파일이 다른 라벨", () => {
  const fx = makeGateOpenFixture("as2-noauthor");
  try {
    const flagPath = as2FlagFile(fx);
    const calls = [];
    const opts = {
      writeFlagPath: flagPath,
      writeRecordFn: (payload) => {
        calls.push(payload);
        return { ok: true, path: "x" };
      },
    };
    const header = `task_id: ${AAS_LABEL}\n\n`;
    // ① 재확인 거짓(DONE 시각이 정상)
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `${header}${AAS_DONE_OK}`,
      "utf8",
    );
    assert.equal(
      as2Line(fx, opts),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
    // ② 사람 판단 사유만 해당
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `${header}${AAS_DONE_OK}DONE_REWRITE_LOCKED TASK_CONTRACT_PROHIBITS_REPAIR\n`,
      "utf8",
    );
    assert.equal(
      as2Line(fx, opts),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "none")}`,
    );
    // ③ 문 닫힘(후속 이름표 없음) -- 사실이 참이어도 작성 0
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `${header}>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    assert.equal(as2Line(fx, { ...opts, successor: null }), AAS_CLOSED_LINE);
    // ④ 결과 파일이 다른 라벨
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AS2_OTHER_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    assert.equal(
      as2Line(fx, opts),
      `${AAS_HAND_PREFIX}${aasSuffix("none", false, "resultLabelMismatch")}`,
    );
    assert.deepEqual(calls, []);
    assert.equal(existsSync(join(fx.harnessDir, "retirements")), false);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 작성기가 실패하면 줄에 write=FAILED(...) 한 줄만(개행 0) · 던져도 OBSERVATION_ERROR 한 줄로 흡수 -- 소비를 막지 않는다", () => {
  const fx = makeGateOpenFixture("as2-writefail");
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    const line = as2Line(fx, {
      writeFlagPath: as2FlagFile(fx),
      writeRecordFn: () => ({ ok: false, reason: "disk\nfull" }),
    });
    assert.equal(
      line,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)} write=FAILED(disk full)`,
    );
    assert.equal(line.includes("\n"), false);
    // 작성기가 던져도(계약 위반) buildShadowLine 자신은 OBSERVATION_ERROR 한 줄로 흡수한다.
    const thrown = as2Line(fx, {
      writeFlagPath: as2FlagFile(fx),
      writeRecordFn: () => {
        throw new Error("boom");
      },
    });
    assert.equal(
      thrown,
      `retire-author-shadow: OBSERVATION_ERROR reason=boom label=${AAS_LABEL} (shadow -- 아무것도 차단하지 않음)`,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 거부 기록(CONSUMPTION_REFUSED_RUNNER_CONTRACT)으로 확인된 라운드는 evidenceReceiptPath 가 기록에 실리고, 그 기록의 사유가 live 파일로 정본 재확인에서 다시 참이다", () => {
  const fx = makeGateOpenFixture("as2-refused-write");
  try {
    const resultText = `task_id: ${AAS_LABEL}\n\n${AAS_DONE_OK}`;
    writeFileSync(join(fx.harnessDir, "coder.md"), resultText, "utf8");
    writeRefusalFixture(fx, resultText);
    assert.equal(
      as2Line(fx, { writeFlagPath: as2FlagFile(fx) }),
      `${AAS_HAND_PREFIX}${aasSuffix("CONSUMPTION_REFUSED_RUNNER_CONTRACT", true, AAS_VIA_CONFIRMED)} wrote=${AS2_WRITER_RECORD_REL}`,
    );
    const record = JSON.parse(
      readFileSync(join(fx.harnessDir, AS2_WRITER_RECORD_REL), "utf8"),
    );
    assert.equal(record.blockReasonCode, "CONSUMPTION_REFUSED_RUNNER_CONTRACT");
    assert.equal(
      record.evidenceReceiptPath,
      `receipts/coder-runner-contract-refused-${AAS_LABEL}.json`,
    );
    assert.equal(
      confirmRetirementBlockReason(
        record,
        resultText,
        undefined,
        fx.harnessDir,
        fx.ledgerPath,
      ),
      true,
    );
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ CLI 서브프로세스: env 로 주입한 표지가 있으면 기록이 쓰이고, 없는 경로를 주입하면 안 쓴다(기본 경로는 읽지 않는다)", () => {
  const fx = makeGateOpenFixture("as2-cli-write");
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    const run = (flagPath) =>
      spawnSync(
        process.execPath,
        [
          CLI_PATH,
          "coder",
          AAS_LABEL,
          fx.harnessDir,
          AAS_DONE_AT,
          AAS_SUCCESSOR,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            ADMISSION_LEDGER_PATH: fx.ledgerPath,
            DISPATCH_RECEIPT_PATH: fx.receiptPath,
            RETIRE_AUTHOR_WRITE_FLAG_PATH: flagPath,
          },
        },
      );
    const off = run(join(fx.sideDir, "no-such.flag"));
    assert.equal(off.status, 0, `stderr: ${off.stderr}`);
    assert.equal(
      off.stdout,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)}\n`,
    );
    assert.equal(existsSync(join(fx.harnessDir, "retirements")), false);
    const on = run(as2FlagFile(fx));
    assert.equal(on.status, 0, `stderr: ${on.stderr}`);
    assert.equal(
      on.stdout,
      `${AAS_HAND_PREFIX}${aasSuffix("DONE_TIMESTAMP_NOT_PARSEABLE", true, AAS_VIA_CONFIRMED)} wrote=${AS2_WRITER_RECORD_REL}\n`,
    );
    assert.equal(readdirSync(join(fx.harnessDir, "retirements")).length, 1);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ 쓰인 기록은 «기록 자신의 주장»에 대해 정본 기록 검사(checkRetirementRecord)를 통과한다 -- 사유는 live 파일로 정본 재확인이 다시 참", () => {
  const fx = makeGateOpenFixture("as2-recordcheck");
  try {
    const resultText = `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`;
    writeFileSync(join(fx.harnessDir, "coder.md"), resultText, "utf8");
    as2Line(fx, { writeFlagPath: as2FlagFile(fx) });
    const record = JSON.parse(
      readFileSync(join(fx.harnessDir, AS2_WRITER_RECORD_REL), "utf8"),
    );
    const archiveBytes = readFileSync(
      join(fx.harnessDir, record.archivePath),
      "utf8",
    );
    const verdict = checkRetirementRecord({
      role: "CODER",
      harnessTaskLabel: AAS_LABEL,
      candidates: [
        {
          record,
          archiveExists: true,
          envelopeBindingValid: null,
          archiveFingerprintMatches:
            sha256Of(archiveBytes) === record.archiveFingerprintClaimed,
          liveFingerprintMatches: null,
          blockReasonConfirmed: confirmRetirementBlockReason(
            record,
            resultText,
            undefined,
            fx.harnessDir,
            fx.ledgerPath,
          ),
        },
      ],
    });
    assert.equal(verdict.state, "RETIRED", verdict.reason);
  } finally {
    cleanupGateOpenFixture(fx);
  }
});

test("HYK-419-as2 ⓓ KNOWN GAP(지금 거동을 고정): 쓰인 기록을 «실제 소비자»(admission-completion-adapter RETIREMENT_RELEASED)에 먹이면 거부된다 -- 문(결과 아카이브 없음)과 소비자(결과 아카이브 요구)가 서로 다른 아카이브를 가리킨다", () => {
  const fx = makeGateOpenFixture("as2-consumer");
  const savedLock = process.env.ADMISSION_LOCK_PATH;
  try {
    writeFileSync(
      join(fx.harnessDir, "coder.md"),
      `task_id: ${AAS_LABEL}\n\n>>> DONE: CODER @ not-a-time\n`,
      "utf8",
    );
    writeFileSync(
      fx.ledgerPath,
      JSON.stringify({
        schema_version: "admission-ledger/v1",
        epoch: "2026-01-01T00:00:00.000Z",
        reservations: {
          [AAS_LABEL]: {
            status: "ACTIVE",
            role: "CODER",
            admitted_at: "2026-01-01T00:00:00.000Z",
            completed_at: null,
            suspect_at: null,
            flagged_unjudgeable_at: null,
            source: "admission",
          },
        },
      }),
      "utf8",
    );
    as2Line(fx, { writeFlagPath: as2FlagFile(fx) });
    assert.equal(
      readdirSync(join(fx.harnessDir, "retirements")).length,
      1,
      "전제: 기록 1건이 쓰였다",
    );
    process.env.ADMISSION_LOCK_PATH = join(fx.sideDir, "ledger.lock");
    const outcome = withFixtureEnv(fx, () =>
      autoCompleteAdmission({
        reservationId: AAS_LABEL,
        reason: "RETIREMENT_RELEASED",
        harnessDir: fx.harnessDir,
        role: "CODER",
      }),
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reasonCode, "RETIREMENT_EVIDENCE_MISSING");
    assert.match(
      outcome.reason,
      /이 가리키는 아카이브 사본\(\.harness\/rounds\/\)이 존재하지 않음/,
    );
    const ledger = JSON.parse(readFileSync(fx.ledgerPath, "utf8"));
    assert.equal(ledger.reservations[AAS_LABEL].status, "ACTIVE");
  } finally {
    if (savedLock === undefined) delete process.env.ADMISSION_LOCK_PATH;
    else process.env.ADMISSION_LOCK_PATH = savedLock;
    cleanupGateOpenFixture(fx);
  }
});

// HYK-491-teardown-arm-1 (coder-task.md §2 ⓒ, 1b_exec_line) -- 그림자
// (HYK-464)가 ELIGIBLE로 가린 워크트리를 실제로 치우는 "무장(armed)"
// 실행 경로의 시험. 프로덕션 진입점(runWatchOnce)을 합성 git 저장소
// (`git init` + `git worktree add`) + 합성 워크트리 + 합성 감시 폴더 +
// 가짜 orca exec로 직접 구동한다(헛시험 방지 -- teardown-shadow-wire.
// test.mjs와 동일 원칙). 판정 축(gitFn/lsRemoteFn/isAncestorFn/existsFn/
// readFileFn/listHarnessFilesFn/readFileBufferFn)은 전부 "실" 기본값을
// 그대로 쓴다(teardownShadow: {archiveRoot} -- 프로덕션과 거의 동일한
// 결선) -- 가짜로 대체하는 것은 ⓐ 미소비 판정이 쓰는 감지기 자식
// 프로세스(JSON, 기존 unconsumedExecFn 관례)와 ⓑ orca exec
// (resourceResidue.orcaExecFn) 둘뿐이다(§live_send_ban: 실 orca 호출
// 0 -- 실제 `orca` 바이너리는 호출되지 않는다, execFn 자체가 가짜다).
//
// ★경로 주의(실측): Windows에서 os.tmpdir()은 8.3 짧은 이름(ADMINI~1)을
// 돌릴 수 있는데, `git worktree list --porcelain`은 같은 디렉터리를
// 긴 이름(Administrator)으로 보고한다 -- fs 호출은 둘 다 같은 물리
// 위치로 풀리지만, computeCanonicalPathDigest 대조(미소비 판정의
// findUnconsumedEntryForWorktree 등)는 "같은 경로"로 보지 않는다. 그래서
// 이 스위트는 워크트리 생성 뒤 **항상** `listWorktreePaths(mainRoot)`로
// 되읽은 "git이 실제로 보고하는 문자열"을 fixture·대조 키로 쓴다(직접
// 만든 경로 변수는 git 호출 인자로만 쓴다).
//
// 이 스위트가 증명하는 것:
// 1. armed 기본값 off(플래그 파일 부재) -- 이 라운드가 더한 어떤 로그
//    토큰·받는함 파일도 생기지 않는다(§2 비타협 ⓘ "바이트 동작 동일").
//    orca exec는 단 한 번도 불리지 않는다(파괴 호출 0).
// 2. armed on + 양성 1 -- 고정 순서(SHA 선기록 -> 아카이브+sha256
//    IDENTICAL -> 좌석 0 -> 어댑터 제거 -> 브랜치 복원 -> 재관측)가
//    전부 실물로 일어난다(가짜 exec가 받은 "worktree","rm" 원문 1건,
//    실제 파일 사라짐, 실제 브랜치 복원, 사본 sha256 == 원본).
// 3. 음성: keep-reason 있음 + 미소비 있음(그림자 판정 자체가 거부) ->
//    제거 0. 좌석 1개 있음(이 라운드가 더한 추가 안전판) -> 제거 0.
// 4. 중간 실패: 아카이브 쓰기 실패/제거 명령 실패 -> 그 뒤 단계 0,
//    브랜치 손실 0(실제 그대로 존재). 브랜치 복원 실패 -> SHA 선기록
//    파일은 그대로 남아 복구 가능(손실이 아니라 "수동 복구 대기").
// 5. 한 회차에 양성 2 + 음성 1 -> 양성만 순서대로 제거, 음성은 가짜
//    exec의 "worktree","rm" 호출 목록에 전혀 나타나지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { runWatchOnce } from "./watch-run.mjs";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}
function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

// 합성 저장소: origin(bare) + main(실제 작업 트리, master 브랜치) --
// ⓐ 병합 완료 축(ls-remote + merge-base --is-ancestor)이 실 git으로
// 동작하려면 "진짜" origin/master가 있어야 한다(가짜 lsRemoteFn을 주면
// 그 축의 실물 검증이 안 된다, 1b_exec_line의 취지).
function setupRepo() {
  const parent = fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-repo-"));
  const originRoot = path.join(parent, "origin.git");
  const mainRoot = path.join(parent, "main");
  fs.mkdirSync(originRoot, { recursive: true });
  git(originRoot, ["init", "-q", "--bare"]);
  fs.mkdirSync(mainRoot, { recursive: true });
  git(mainRoot, ["init", "-q", "-b", "master"]);
  git(mainRoot, ["config", "user.email", "t@example.com"]);
  git(mainRoot, ["config", "user.name", "T"]);
  // HYK-491-teardown-arm-2 (coder-task.md §2 product_scope P1-1 수리 --
  // 새 checkWorkingTreeCleanForArm이 `git status --porcelain`을 실제로
  // 본다): 이 기계의 전역 core.autocrlf=true가 커밋 직후에도 README.md를
  // "LF -> CRLF 치환 예정"으로 dirty 처리해 모든 양성 시험을 거짓
  // TEARDOWN_ARM_WORKING_TREE_DIRTY로 빠뜨렸다(이 레포 다른 시험의 기존
  // 관례, queue-observation-adapter.test.mjs:71 참조 -- 같은 이유로 이미
  // 끈다). 끄지 않으면 "진짜 커밋 안 된 변경"과 "줄바꿈 정규화 예정"을
  // 구별할 수 없다.
  git(mainRoot, ["config", "core.autocrlf", "false"]);
  git(mainRoot, ["remote", "add", "origin", originRoot]);
  fs.writeFileSync(path.join(mainRoot, "README.md"), "root\n");
  // HYK-491-teardown-arm-2 (coder-task.md §2 product_scope P1-1 수리 --
  // 검토 1R P1-1의 전제 "실물과 같은 모양": `.harness/`는 실 저장소에서
  // git-ignore된다(harness_gitignore_note). 이 .gitignore가 없으면
  // makeEligibleHarness가 쓰는 `.harness/*` 고정물 자체가 매번 "??
  // .harness/"(미추적)로 잡혀 새 checkWorkingTreeCleanForArm이 모든
  // 양성 시험을 거짓 TEARDOWN_ARM_WORKING_TREE_DIRTY로 빠뜨린다.
  fs.writeFileSync(path.join(mainRoot, ".gitignore"), ".harness/\n");
  git(mainRoot, ["add", "."]);
  git(mainRoot, ["commit", "-q", "-m", "init"]);
  git(mainRoot, ["push", "-q", "origin", "master"]);
  return { parent, originRoot, mainRoot };
}

function addWorktree({ mainRoot, parent }, name, branch) {
  const wtPath = path.join(parent, name);
  git(mainRoot, ["worktree", "add", "-q", "-b", branch, wtPath, "master"]);
}

function writeHarnessFile(wtPath, relPath, content) {
  const full = path.join(wtPath, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function makeEligibleHarness(wtPath) {
  // roundEvidence(§B1) >=1 + keep-reason 없음(기본) -- unconsumed는
  // 호출자가 top-level execFn(unconsumedExecFn)으로 따로 채운다.
  writeHarnessFile(
    wtPath,
    ".harness/receipts/CODER-receipt-r1.json",
    JSON.stringify({ ok: true }),
  );
  writeHarnessFile(wtPath, ".harness/coder.md", "task_id: FIXTURE-1\n");
}

// git이 실제로 보고하는 문자열 그대로(인덱스 0 = main, 그 뒤는 생성
// 순서) -- 이 스위트의 유일한 경로 진실 소스(위 "경로 주의" 참조).
function listWorktreePaths(mainRoot) {
  const stdout = git(mainRoot, ["worktree", "list", "--porcelain"]);
  return stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length).trim());
}

// HYK-510 b-1: watchDir 의 부모(dirname)를 이 칸만의 폴더로 -- 감시 폴더의 부모에서
// 통제 파일(stop-reasons.json · admission-ledger.json 등)을 읽는 생산 코드가 공용 임시
// 폴더의 남의 파일을 읽지 않게 한다. 정리는 칸 뒤 부모째(cleanup 목록에 부모를 준다).
function tmpWatchDir() {
  const watchDir = path.join(
    fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-watch-")),
    "watch",
  );
  fs.mkdirSync(watchDir);
  return watchDir;
}
function tmpNotifyDir() {
  return fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-notify-"));
}
function tmpArchiveRoot() {
  return fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-archive-"));
}

function armFlag(watchDir, extra = {}) {
  fs.writeFileSync(
    path.join(watchDir, "teardown-arm.json"),
    JSON.stringify({ armed: true, ...extra }),
  );
}

// 감지기(자식 프로세스) 자리 -- 미소비 축 fixture(teardown-shadow-wire.
// test.mjs의 unconsumedExecFn과 동일 관례, 새로 구현하지 않는다). rows의
// worktreePath는 반드시 listWorktreePaths가 돌려준 문자열이어야 한다.
function unconsumedExecFn(rows) {
  const entries = rows.map(({ worktreePath, kind, role = "coder" }) => {
    if (kind === "NA")
      return { worktreePath, status: "UNCONSUMED_NOT_APPLICABLE" };
    return {
      worktreePath,
      status: "UNCONSUMED_JUDGED",
      verdict: kind === "CONSUMED" ? "CONSUMED" : "SUSPECTED_UNCONSUMED",
      resultFile: { path: `.harness/${role}.md` },
    };
  });
  return () =>
    JSON.stringify({
      verdict: "PROGRESSING",
      reasonCode: "OK",
      unconsumed: {
        status: "JUDGED",
        totalWorktrees: entries.length,
        worstWorktreePaths: [],
        worstCount: 0,
        worktrees: entries,
      },
    });
}

// 가짜 orca exec -- terminal list(좌석 0 확인) + worktree rm(실제
// 어댑터가 받을 argv를 그대로 받아, 실제 git worktree remove + branch -D
// 로 "orca worktree rm이 브랜치도 함께 지운다"는 실측 계약을 충실히
// 모사한다). 실 `orca` 바이너리는 절대 호출하지 않는다(live_send_ban).
// argv에서 지운 워크트리의 브랜치 이름을 찾아낸다(가짜 exec가 "orca
// worktree rm은 브랜치도 함께 지운다"는 실측 계약을 충실히 모사하는 데
// 쓴다). buildFakeOrcaExecFn의 복잡도를 낮추려고 분리.
function findBranchForWorktreePath(mainRoot, targetPath) {
  const listing = git(mainRoot, ["worktree", "list", "--porcelain"]);
  for (const block of listing.split(/\n\n+/)) {
    if (block.split(/\r?\n/)[0] !== `worktree ${targetPath}`) continue;
    const m = /^branch refs\/heads\/(.+)$/m.exec(block);
    if (m) return m[1];
  }
  return null;
}

// 가짜 exec의 "worktree","rm" 처리 -- 실제 git worktree remove + branch
// -D로 orca의 실측 계약을 모사한다(실 `orca` 바이너리는 호출하지
// 않는다). buildFakeOrcaExecFn에서 분리(복잡도 분산).
function handleFakeWorktreeRemove(mainRoot, argv, removeBehavior) {
  if (typeof removeBehavior === "function") {
    const res = removeBehavior(argv);
    if (res) return res;
  }
  const pathArg = argv.find((a) => a.startsWith("path:"));
  const targetPath = pathArg.slice("path:".length);
  const branch = findBranchForWorktreePath(mainRoot, targetPath);
  git(mainRoot, ["worktree", "remove", "--force", targetPath]);
  if (branch) {
    try {
      git(mainRoot, ["branch", "-D", branch]);
    } catch {
      // 가짜 exec도 ok:true를 돌린다 -- 실제 orca worktree rm처럼 브랜치
      // 삭제 실패는 조용히 무시되는 경로를 모사한다(이 축의 실패 시나리오는
      // 별도 removeBehavior로 직접 주입한다).
    }
  }
  return { ok: true, result: {} };
}

function buildFakeOrcaExecFn({
  mainRoot,
  terminals = [],
  removeBehavior,
} = {}) {
  const calls = [];
  const exec = (argv) => {
    calls.push(argv);
    if (argv[0] === "worktree" && argv[1] === "list") {
      const paths = listWorktreePaths(mainRoot);
      return {
        ok: true,
        result: { worktrees: paths.map((p) => ({ path: p, id: `wtid:${p}` })) },
      };
    }
    if (argv[0] === "terminal" && argv[1] === "list") {
      return { ok: true, result: { terminals } };
    }
    if (argv[0] === "worktree" && argv[1] === "rm") {
      return handleFakeWorktreeRemove(mainRoot, argv, removeBehavior);
    }
    return { ok: false, reason: `unexpected argv: ${JSON.stringify(argv)}` };
  };
  exec.calls = calls;
  return exec;
}

function removeCalls(execFn) {
  return execFn.calls.filter((a) => a[0] === "worktree" && a[1] === "rm");
}

function readNoticeText(notifyDir) {
  const name = fs
    .readdirSync(notifyDir)
    .find((n) => n.startsWith("teardown-arm-notify-"));
  assert.ok(name, "expected a teardown-arm-notify-*.md file");
  return fs.readFileSync(path.join(notifyDir, name), "utf8");
}

// 같은 notifyDir에 두 번 이상 tick이 돌면 받는함 파일이 여러 장 쌓인다
// (파일명이 ISO now를 담는다) -- readNoticeText는 .find()의 첫 매치만
// 보므로(알파벳순 == 시간순) 두 번째 이후 tick의 받는함을 확인할 때는
// 이 함수(정렬 뒤 마지막)를 쓴다.
function readLatestNoticeText(notifyDir) {
  const names = fs
    .readdirSync(notifyDir)
    .filter((n) => n.startsWith("teardown-arm-notify-"))
    .sort();
  assert.ok(names.length > 0, "expected a teardown-arm-notify-*.md file");
  return fs.readFileSync(path.join(notifyDir, names[names.length - 1]), "utf8");
}

function cleanup(dirs) {
  for (const d of dirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // best-effort
    }
  }
}

test("1. armed off(기본값, 플래그 파일 없음): 양성 워크트리가 있어도 teardown_arm_ 로그 토큰·받는함 파일·orca exec 호출이 전혀 없다(바이트 동작 동일)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-eligible", "feature/eligible");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=1/);
    assert.equal(result.line.includes("teardown_arm_"), false);
    assert.equal(execFn.calls.length, 0, "armed=off must never call orca exec");
    const notices = fs
      .readdirSync(notifyDir)
      .filter((n) => n.startsWith("teardown-arm-notify-"));
    assert.equal(notices.length, 0);
    assert.equal(fs.existsSync(wtPath), true, "worktree must remain untouched");
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

// SHA 선기록 파일 + 아카이브 사본의 sha256 IDENTICAL을 검증한다(테스트
// 2의 몸통 길이를 줄이려고 분리). 기대 레코드도 돌려준다(record.sha
// 등을 뒤이은 브랜치 복원 대조에 쓴다).
function assertShaRecordAndArchiveCopy({
  archiveRoot,
  worktreePath,
  branch,
  originalBuffer,
}) {
  const digestDirs = fs.readdirSync(archiveRoot);
  assert.equal(digestDirs.length, 1);
  const recordPath = path.join(archiveRoot, digestDirs[0], "sha-record.json");
  assert.equal(fs.existsSync(recordPath), true);
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  assert.equal(record.worktreePath, worktreePath);
  assert.equal(record.branch, branch);
  assert.match(record.sha, /^[0-9a-f]{40}$/);

  const copyPath = path.join(
    archiveRoot,
    digestDirs[0],
    "harness-archive",
    ".harness",
    "receipts",
    "CODER-receipt-r1.json",
  );
  assert.equal(fs.existsSync(copyPath), true);
  assert.equal(sha256(fs.readFileSync(copyPath)), sha256(originalBuffer));
  return record;
}

test("2. armed on + 양성 1: 고정 순서(SHA 선기록 -> 아카이브 sha256 IDENTICAL -> 좌석 0 -> 어댑터 제거 -> 브랜치 복원 -> 재관측)가 실물로 일어난다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-eligible", "feature/eligible");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const originalBuffer = fs.readFileSync(
    path.join(wtPath, ".harness/receipts/CODER-receipt-r1.json"),
  );
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_attempted=true/);
    assert.match(result.line, /teardown_arm_processed=1/);
    assert.match(result.line, /teardown_arm_removed=1/);

    const rmCalls = removeCalls(execFn);
    assert.equal(rmCalls.length, 1);
    assert.deepEqual(rmCalls[0], [
      "worktree",
      "rm",
      "--worktree",
      `path:${wtPath}`,
      "--json",
    ]);

    // SHA 선기록 + 아카이브 사본 sha256 IDENTICAL.
    const record = assertShaRecordAndArchiveCopy({
      archiveRoot,
      worktreePath: wtPath,
      branch: "feature/eligible",
      originalBuffer,
    });

    // 제거 실물 + 브랜치 복원.
    assert.equal(
      fs.existsSync(wtPath),
      false,
      "worktree directory must be gone",
    );
    const branchSha = git(repo.mainRoot, [
      "rev-parse",
      "feature/eligible",
    ]).trim();
    assert.equal(branchSha, record.sha);

    // 받는함 1장.
    const noticeText = readNoticeText(notifyDir);
    assert.match(noticeText, /제거됨\(SUCCEEDED\)/);
    assert.match(noticeText, new RegExp(wtPath.replace(/[/\\]/g, "[/\\\\]")));
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("3a. 음성 -- keep-reason.md 있음: armed on이어도 제거 0(그림자 판정이 이미 거부, 무장 실행 자체가 열리지 않는다)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-keepreason", "feature/keepreason");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  writeHarnessFile(
    wtPath,
    ".harness/keep-reason.md",
    "사유: 아직 보존\n2026-11-06\n",
  );
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=0/);
    assert.match(result.line, /TEARDOWN_KEEP_REASON_PRESENT/);
    assert.equal(result.line.includes("teardown_arm_attempted=true"), false);
    assert.equal(removeCalls(execFn).length, 0);
    assert.equal(fs.existsSync(wtPath), true);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("3b. 음성 -- 미소비 라운드 있음: armed on이어도 제거 0", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-unconsumed", "feature/unconsumed");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "SUSPECTED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=0/);
    assert.match(result.line, /TEARDOWN_UNCONSUMED_ROUNDS_PRESENT/);
    assert.equal(result.line.includes("teardown_arm_attempted=true"), false);
    assert.equal(removeCalls(execFn).length, 0);
    assert.equal(fs.existsSync(wtPath), true);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("3c. 음성 -- 좌석 1개 있음(그림자 ELIGIBLE이지만 이 라운드의 추가 안전판이 막는다): 제거 0, 재시도 가능한 상태 그대로", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-seatbusy", "feature/seatbusy");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({
      mainRoot: repo.mainRoot,
      terminals: [{ handle: "term_x", worktreePath: wtPath, connected: false }],
    });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=1/);
    assert.match(result.line, /teardown_arm_processed=1/);
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(removeCalls(execFn).length, 0);
    assert.equal(fs.existsSync(wtPath), true);
    assert.match(readNoticeText(notifyDir), /TEARDOWN_ARM_SEAT_PRESENT/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("4a. 중간 실패 -- 아카이브 쓰기 실패: 제거 명령 0, 브랜치 손실 0(워크트리·브랜치 그대로)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-archivefail", "feature/archivefail");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: {
          archiveRoot,
          writeArchiveBufferFn: () => {
            throw new Error("disk full (synthetic)");
          },
        },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_processed=1/);
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(
      removeCalls(execFn).length,
      0,
      "ARCHIVE step must fail before REMOVE",
    );
    assert.equal(fs.existsSync(wtPath), true);
    const branchSha = git(repo.mainRoot, [
      "rev-parse",
      "feature/archivefail",
    ]).trim();
    assert.match(branchSha, /^[0-9a-f]{40}$/);
    assert.match(
      readNoticeText(notifyDir),
      /TEARDOWN_ARM_ARCHIVE_WRITE_FAILED/,
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("4b. 중간 실패 -- 제거 명령 실패(가짜 exec ok:false): 워크트리·브랜치 그대로(손실 0)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-rmfail", "feature/rmfail");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({
      mainRoot: repo.mainRoot,
      removeBehavior: () => ({ ok: false, reason: "synthetic rm failure" }),
    });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(
      fs.existsSync(wtPath),
      true,
      "fake exec returning ok:false must not touch disk",
    );
    const branchSha = git(repo.mainRoot, [
      "rev-parse",
      "feature/rmfail",
    ]).trim();
    assert.match(branchSha, /^[0-9a-f]{40}$/);
    assert.match(
      readNoticeText(notifyDir),
      /orca-adapter: ARCHIVE_TEARDOWN_REMOVE_FAILED/,
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("4c. 중간 실패 -- 브랜치 복원 실패: SHA 선기록 파일이 남아 있어 수동 복구 가능(손실이 아니라 복구 대기)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-restorefail", "feature/restorefail");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: {
          archiveRoot,
          repoRootGitFn: (argv, repoRootPath) => {
            if (argv[0] === "branch" && argv.length === 3) {
              throw new Error("synthetic branch restore failure");
            }
            return execFileSync("git", argv, {
              cwd: repoRootPath,
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
            });
          },
        },
        orcaExecFn: execFn,
      },
    });
    // HYK-491-teardown-arm-2 (coder-task.md §2 product_scope P2-4 수리,
    // 검토 1R P2-4 실측): 워크트리는 "실제로" 지워졌다(아래 existsSync
    // 단언) -- 브랜치 복원만 실패했을 뿐이다. 1R의 `removed=0` 단언은
    // 그 자체가 P2-4 버그였다(로그가 실제 제거를 덜 셈) -- 2R은 "워크
    // 트리가 실제로 없어진 수"를 센다.
    assert.match(result.line, /teardown_arm_removed=1/);
    assert.equal(
      fs.existsSync(wtPath),
      false,
      "worktree was actually removed before restore ran",
    );
    const digestDirs = fs.readdirSync(archiveRoot);
    assert.equal(digestDirs.length, 1);
    const record = JSON.parse(
      fs.readFileSync(
        path.join(archiveRoot, digestDirs[0], "sha-record.json"),
        "utf8",
      ),
    );
    assert.equal(record.branch, "feature/restorefail");
    assert.match(record.sha, /^[0-9a-f]{40}$/);
    const noticeText = readNoticeText(notifyDir);
    assert.match(noticeText, /TEARDOWN_ARM_BRANCH_RESTORE_FAILED/);
    assert.match(noticeText, new RegExp(record.sha));
    // P2-4: 받는함에 손 복원 명령이 그대로 적혀 있어야 한다.
    assert.match(
      noticeText,
      new RegExp(
        `로컬 브랜치 없음 -- 복원 명령: git branch feature/restorefail ${record.sha}`,
      ),
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("5. 한 회차 양성 2 + 음성 1: 양성만 순서대로 제거되고 음성은 가짜 exec의 worktree,rm 호출 목록에 전혀 나타나지 않는다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-a-eligible", "feature/a-eligible");
  addWorktree(repo, "wt-b-keepreason", "feature/b-keepreason");
  addWorktree(repo, "wt-c-eligible", "feature/c-eligible");
  const [mainPath, wtA, wtBlocked, wtC] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtA);
  makeEligibleHarness(wtBlocked);
  writeHarnessFile(
    wtBlocked,
    ".harness/keep-reason.md",
    "사유: 보존\n2026-11-06\n",
  );
  makeEligibleHarness(wtC);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtA, kind: "CONSUMED" },
        { worktreePath: wtBlocked, kind: "CONSUMED" },
        { worktreePath: wtC, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=2/);
    assert.match(result.line, /teardown_arm_processed=2/);
    assert.match(result.line, /teardown_arm_removed=2/);
    const rmCalls = removeCalls(execFn);
    assert.equal(rmCalls.length, 2);
    const removedPaths = rmCalls.map((a) =>
      a[a.indexOf("--worktree") + 1].slice("path:".length),
    );
    assert.deepEqual(removedPaths, [wtA, wtC]);
    assert.equal(removedPaths.includes(wtBlocked), false);
    assert.equal(fs.existsSync(wtA), false);
    assert.equal(fs.existsSync(wtC), false);
    assert.equal(fs.existsSync(wtBlocked), true);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("6. 아카이브 사본이 손상됐으면(원본·사본 sha256 불일치) 제거 0 -- 대조 자체가 값을 내는지(변이 ② 표적)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-corrupt", "feature/corrupt");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: {
          archiveRoot,
          // 실제로는 그대로 쓰지만, 되읽을 때 조작된 바이트를 돌려준다
          // (쓰기 자체는 성공 -- "쓴 것"과 "대조에 쓰는 것"을 갈라서,
          // 대조 단계 자신이 값을 내는지를 가린다).
          readArchiveBufferFn: () => Buffer.from("TAMPERED BYTES"),
        },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(
      removeCalls(execFn).length,
      0,
      "ARCHIVE_COMPARE must fail before REMOVE",
    );
    assert.equal(fs.existsSync(wtPath), true);
    assert.match(readNoticeText(notifyDir), /TEARDOWN_ARM_ARCHIVE_MISMATCH/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

// ---------------------------------------------------------------------------
// HYK-491-teardown-arm-2 (coder-task.md §2 product_scope, 검토 1R P1-1/P1-2/
// P2-2/P2-3/P2-6 수리) -- 아래부터는 2R이 더한 시험이다.
// ---------------------------------------------------------------------------

test("7. 음성 -- 커밋 안 된 변경(추적 수정, P1-1): armed on + ELIGIBLE이어도 porcelain 확인이 제거를 막고 변경을 보존한다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-dirty-tracked", "feature/dirty-tracked");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  fs.writeFileSync(path.join(wtPath, "README.md"), "UNCOMMITTED EDIT\n");
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=1/);
    assert.match(result.line, /teardown_arm_processed=1/);
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(removeCalls(execFn).length, 0, "--force must never run");
    assert.equal(fs.existsSync(wtPath), true, "worktree must survive");
    assert.equal(
      fs.readFileSync(path.join(wtPath, "README.md"), "utf8"),
      "UNCOMMITTED EDIT\n",
      "uncommitted tracked edit must survive",
    );
    assert.match(readNoticeText(notifyDir), /TEARDOWN_ARM_WORKING_TREE_DIRTY/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("8. 음성 -- 커밋 안 된 변경(미추적, P1-1): armed on + ELIGIBLE이어도 porcelain 확인이 제거를 막고 새 파일을 보존한다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-dirty-untracked", "feature/dirty-untracked");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  fs.writeFileSync(
    path.join(wtPath, "work-in-progress.txt"),
    "UNCOMMITTED EDIT\n",
  );
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_removed=0/);
    assert.equal(removeCalls(execFn).length, 0, "--force must never run");
    assert.equal(fs.existsSync(wtPath), true);
    assert.equal(
      fs.existsSync(path.join(wtPath, "work-in-progress.txt")),
      true,
      "untracked work-in-progress file must survive",
    );
    assert.match(readNoticeText(notifyDir), /TEARDOWN_ARM_WORKING_TREE_DIRTY/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("9. 음성 -- 본체(main checkout, P2-6): armed on + 본체가 다른 ELIGIBLE 조건을 전부 만족해도 인덱스 0 축이 막는다(제거 0)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-sibling", "feature/sibling");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(mainPath);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "CONSUMED" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /TEARDOWN_MAIN_CHECKOUT:1/);
    assert.match(result.line, /teardown_arm_processed=1/);
    assert.match(result.line, /teardown_arm_removed=1/);
    const rmCalls = removeCalls(execFn);
    assert.equal(rmCalls.length, 1);
    assert.equal(
      rmCalls.some((a) => a.includes(`path:${mainPath}`)),
      false,
      "main checkout must never appear in a remove call",
    );
    assert.equal(
      fs.existsSync(mainPath),
      true,
      "main checkout must never be removed",
    );
    assert.equal(fs.existsSync(wtPath), false);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("10. 아카이브 기본 위치(P2-2): archiveRoot 미지정이면 감시 폴더의 부모 아카이브 아래 <날짜>-teardown-arm/<이름>-final 에 쓰인다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-defaultarchive", "feature/defaultarchive");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchParent = fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-ctrl-"));
  const watchDir = path.join(watchParent, "watch");
  fs.mkdirSync(watchDir, { recursive: true });
  const notifyDir = tmpNotifyDir();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: {},
        orcaExecFn: execFn,
      },
    });
    const expectedFinalDir = path.join(
      watchParent,
      "아카이브",
      "2026-11-06-teardown-arm",
      "wt-defaultarchive-final",
    );
    assert.equal(
      fs.existsSync(path.join(expectedFinalDir, "sha-record.json")),
      true,
    );
    assert.equal(
      fs.existsSync(
        path.join(
          expectedFinalDir,
          "harness-archive",
          ".harness",
          "receipts",
          "CODER-receipt-r1.json",
        ),
      ),
      true,
    );
    assert.equal(fs.existsSync(wtPath), false);
  } finally {
    cleanup([repo.parent, watchParent, notifyDir]);
  }
});

// 테스트 11을 위한 1차 제거(아래 test()의 몸통 길이를 줄이려고 분리) --
// 아카이브가 실제로 생기고, 사본 sha256이 원본과 같은지까지 확인한다.
function runArchiveReuseFirstTick({
  repo,
  mainPath,
  wtPath,
  notifyDir,
  archiveRoot,
  watchDir,
}) {
  const firstBuffer = fs.readFileSync(
    path.join(wtPath, ".harness/receipts/CODER-receipt-r1.json"),
  );
  const execFn1 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
  runWatchOnce({
    repoRoot: repo.mainRoot,
    watchDir,
    notifyDir,
    now: Date.parse("2026-11-06T09:00:00+09:00"),
    execFn: unconsumedExecFn([
      { worktreePath: mainPath, kind: "NA" },
      { worktreePath: wtPath, kind: "CONSUMED" },
    ]),
    resourceResidue: {
      worktreeListFn: () => ({
        ok: true,
        worktrees: listWorktreePaths(repo.mainRoot),
      }),
      teardownShadow: { archiveRoot },
      orcaExecFn: execFn1,
    },
  });
  assert.equal(fs.existsSync(wtPath), false);
  const finalDir = path.join(archiveRoot, "wt-reuse-final");
  const copyPath = path.join(
    finalDir,
    "harness-archive",
    ".harness",
    "receipts",
    "CODER-receipt-r1.json",
  );
  assert.equal(fs.existsSync(copyPath), true);
  assert.equal(sha256(fs.readFileSync(copyPath)), sha256(firstBuffer));
  return { finalDir, copyPath, firstBuffer };
}

// 같은 경로에 새 워크트리를 다시 만든다(다른 브랜치, 다른 .harness
// 내용 -- rounds/SECOND-only.md가 1차 아카이브에 없던 파일이다).
function recreateWorktreeAtReusedPath(repo, wtPath) {
  git(repo.mainRoot, [
    "worktree",
    "add",
    "-q",
    "-b",
    "feature/reuse-2",
    wtPath,
    "master",
  ]);
  makeEligibleHarness(wtPath);
  writeHarnessFile(wtPath, ".harness/rounds/SECOND-only.md", "second\n");
}

test("11. 아카이브 경로 재사용(P2-3): 같은 워크트리 경로가 2차로 제거 대상이 되면 기존 아카이브를 덮어쓰지 않고 건너뛴다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-reuse", "feature/reuse-1");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const { finalDir, copyPath, firstBuffer } = runArchiveReuseFirstTick({
      repo,
      mainPath,
      wtPath,
      notifyDir,
      archiveRoot,
      watchDir,
    });
    recreateWorktreeAtReusedPath(repo, wtPath);

    const execFn2 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result2 = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:05:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn2,
      },
    });
    assert.match(result2.line, /teardown_arm_removed=0/);
    assert.equal(
      removeCalls(execFn2).length,
      0,
      "must skip before calling remove",
    );
    assert.equal(
      fs.existsSync(wtPath),
      true,
      "second worktree at the reused path must remain",
    );
    // 기존 아카이브 바이트 무변(섞이지 않음).
    assert.equal(sha256(fs.readFileSync(copyPath)), sha256(firstBuffer));
    assert.equal(
      fs.existsSync(
        path.join(
          finalDir,
          "harness-archive",
          ".harness",
          "rounds",
          "SECOND-only.md",
        ),
      ),
      false,
      "second round file must not leak into the first archive",
    );
    assert.match(
      readLatestNoticeText(notifyDir),
      /TEARDOWN_ARM_ARCHIVE_ALREADY_EXISTS/,
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

// HYK-491-teardown-arm-2 (coder-task.md §2 product_scope P1-2 수리, 검토
// 1R P1-2 실측 "이상 값 7종이 전부 on으로 샌다") -- 9종 각각 off로
// 새고, 사유 토큰이 구분되는지 각 시나리오를 독립 test()로 확인한다.
const ARM_FLAG_INVALID_VALUE_CASES = [
  {
    name: "없음(파일 없음)",
    setup: () => {},
    reason: "TEARDOWN_ARM_FLAG_ABSENT",
  },
  {
    name: "빈 파일",
    setup: (watchDir) =>
      fs.writeFileSync(path.join(watchDir, "teardown-arm.json"), ""),
    reason: "TEARDOWN_ARM_FLAG_EMPTY",
  },
  {
    name: "JSON 아님",
    setup: (watchDir) =>
      fs.writeFileSync(path.join(watchDir, "teardown-arm.json"), "not json{"),
    reason: "TEARDOWN_ARM_FLAG_NOT_JSON",
  },
  {
    name: "폴더",
    setup: (watchDir) => fs.mkdirSync(path.join(watchDir, "teardown-arm.json")),
    reason: "TEARDOWN_ARM_FLAG_IS_DIRECTORY",
  },
  {
    name: '문자열 "true"',
    setup: (watchDir) =>
      fs.writeFileSync(
        path.join(watchDir, "teardown-arm.json"),
        JSON.stringify("true"),
      ),
    reason: "TEARDOWN_ARM_FLAG_VALUE_IS_STRING",
  },
  {
    name: "숫자 1",
    setup: (watchDir) =>
      fs.writeFileSync(path.join(watchDir, "teardown-arm.json"), "1"),
    reason: "TEARDOWN_ARM_FLAG_VALUE_IS_NUMBER",
  },
  {
    name: "false",
    setup: (watchDir) =>
      fs.writeFileSync(
        path.join(watchDir, "teardown-arm.json"),
        JSON.stringify({ armed: false }),
      ),
    reason: "TEARDOWN_ARM_FLAG_ARMED_NOT_TRUE",
  },
  {
    name: "키 없음",
    setup: (watchDir) =>
      fs.writeFileSync(
        path.join(watchDir, "teardown-arm.json"),
        JSON.stringify({ other: 1 }),
      ),
    reason: "TEARDOWN_ARM_FLAG_ARMED_KEY_MISSING",
  },
  {
    name: "배열",
    setup: (watchDir) =>
      fs.writeFileSync(path.join(watchDir, "teardown-arm.json"), "[]"),
    reason: "TEARDOWN_ARM_FLAG_VALUE_IS_ARRAY",
  },
];

for (const c of ARM_FLAG_INVALID_VALUE_CASES) {
  test(`12. 무장 파일 이상 값 -- ${c.name}: off로 새고 사유 토큰이 구분된다(제거 0, orca exec 호출 0, P2-① 로그 꼬리 사유 토큰)`, () => {
    const repo = setupRepo();
    addWorktree(repo, "wt-invalidflag", "feature/invalidflag");
    const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
    makeEligibleHarness(wtPath);
    const watchDir = tmpWatchDir();
    const notifyDir = tmpNotifyDir();
    const archiveRoot = tmpArchiveRoot();
    try {
      c.setup(watchDir);
      const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
      const result = runWatchOnce({
        repoRoot: repo.mainRoot,
        watchDir,
        notifyDir,
        now: Date.parse("2026-11-06T09:00:00+09:00"),
        execFn: unconsumedExecFn([
          { worktreePath: mainPath, kind: "NA" },
          { worktreePath: wtPath, kind: "CONSUMED" },
        ]),
        resourceResidue: {
          worktreeListFn: () => ({
            ok: true,
            worktrees: listWorktreePaths(repo.mainRoot),
          }),
          teardownShadow: { archiveRoot },
          orcaExecFn: execFn,
        },
      });
      // HYK-491-arm-followup-1 (coder-task.md §2 product_scope P2-①): 무장
      // 파일 "없음"(ABSENT)만 로그 줄 바이트 동일을 유지한다 -- 그 밖의
      // 8종(파일이 "있는데" on이 아닌 경우)은 꼬리 칸에 사유 토큰 원문
      // 1개(`teardown_arm_off_reason=<토큰>`)가 실려야 한다(#352 약속은
      // "파일 없음"에만 적용, 책임자 판정 2026-11-06 16:0x §1 ⓘ).
      if (c.reason === "TEARDOWN_ARM_FLAG_ABSENT") {
        assert.equal(
          result.line.includes("teardown_arm_"),
          false,
          `case ${c.name}: file-absent must stay byte-identical to the base log line`,
        );
      } else {
        assert.match(
          result.line,
          new RegExp(`teardown_arm_off_reason=${c.reason}(\\s|$)`),
          `case ${c.name}: file-present-but-not-on must carry the off reason token in the log tail`,
        );
      }
      assert.equal(
        execFn.calls.length,
        0,
        `case ${c.name}: armed must be off, orca exec must never be called`,
      );
      assert.equal(fs.existsSync(wtPath), true);
      const armResult =
        result.resourceResidueResult.teardownShadowResult.armResult;
      assert.equal(armResult.armed, false);
      assert.equal(armResult.flagReason, c.reason);
    } finally {
      cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
    }
  });
}

// ---------------------------------------------------------------------------
// HYK-491-arm-followup-1 (coder-task.md §2 product_scope P2-①~④, 검토 2R
// §3 재현 원문) -- 아래부터는 이 라운드가 더한 시험이다.
// ---------------------------------------------------------------------------

test("13. P2-① on 일 때 confirmed_by/at 도 로그 꼬리에 기록만 된다(판정 불사용)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-confirmedby", "feature/confirmedby");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir, {
      confirmed_by: "hanyoung",
      at: "2026-11-07T10:00:00+09:00",
    });
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_arm_removed=1/);
    assert.match(result.line, /teardown_arm_confirmed_by=hanyoung/);
    assert.match(result.line, /teardown_arm_at=2026-11-07T10:00:00\+09:00/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("14. P2-④ 무장 파일 읽기 실패(EACCES)는 TEARDOWN_ARM_FLAG_NOT_JSON과 구분되는 TEARDOWN_ARM_FLAG_READ_FAILED 로 off", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-readfail", "feature/readfail");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    const flagPath = path.join(watchDir, "teardown-arm.json");
    fs.writeFileSync(flagPath, JSON.stringify({ armed: true }));
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      // 다른 모든 경로는 실 fs로 위임 -- 무장 파일 자체만 EACCES로
      // 읽기를 막는다(이 라운드가 더하는 유일한 주입구).
      readFn: (p, enc) => {
        if (p === flagPath) {
          const err = new Error("synthetic read failure");
          err.code = "EACCES";
          throw err;
        }
        return fs.readFileSync(p, enc);
      },
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(
      result.line,
      /teardown_arm_off_reason=TEARDOWN_ARM_FLAG_READ_FAILED(\s|$)/,
    );
    assert.equal(execFn.calls.length, 0);
    assert.equal(fs.existsSync(wtPath), true);
    const armResult =
      result.resourceResidueResult.teardownShadowResult.armResult;
    assert.equal(armResult.armed, false);
    assert.equal(armResult.flagReason, "TEARDOWN_ARM_FLAG_READ_FAILED");
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("15. P2-② 음성 -- 커밋 안 된 변경이 있는 워크트리는 «그 워크트리만» 건너뛰고 뒤 워크트리는 계속 처리된다(전체 중단 폐지)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-dirty-order-a", "feature/dirty-order-a");
  addWorktree(repo, "wt-clean-order-b", "feature/clean-order-b");
  const [mainPath, wtDirty, wtClean] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtDirty);
  makeEligibleHarness(wtClean);
  fs.writeFileSync(path.join(wtDirty, "README.md"), "UNCOMMITTED EDIT\n");
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtDirty, kind: "CONSUMED" },
        { worktreePath: wtClean, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.match(result.line, /teardown_shadow_eligible=2/);
    assert.match(result.line, /teardown_arm_processed=2/);
    assert.match(
      result.line,
      /teardown_arm_removed=1/,
      "the dirty worktree must not count as removed, but the clean one after it must",
    );
    const rmCalls = removeCalls(execFn);
    assert.equal(rmCalls.length, 1, "only the clean worktree must be rm'd");
    assert.equal(fs.existsSync(wtDirty), true, "dirty worktree must survive");
    assert.equal(
      fs.readFileSync(path.join(wtDirty, "README.md"), "utf8"),
      "UNCOMMITTED EDIT\n",
    );
    assert.equal(
      fs.existsSync(wtClean),
      false,
      "clean worktree after it must still be removed",
    );
    const noticeText = readNoticeText(notifyDir);
    assert.match(noticeText, /TEARDOWN_ARM_WORKING_TREE_DIRTY/);
    // HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-E 수리,
    // 검토 1R P2-E 실측): 건너뜀(전체 중단 아님)인 항목은 받는함 머리말
    // ("전부가 순서대로 처리됐다")과 같은 낱말을 써야 한다 -- "중단"이
    // 아니라 "건너뜀".
    assert.match(noticeText, /- 결과: 건너뜀\(WORKING_TREE_CHECK\)/);
    assert.doesNotMatch(noticeText, /- 결과: 중단\(WORKING_TREE_CHECK\)/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("16. P2-② 자기 아카이브 같은 날 재시도(IDENTICAL): 지금 .harness 와 파일별 sha256 같으면 재사용해 다음 단계로 진행해 제거까지 간다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-identical-retry", "feature/identical-retry-1");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir);
    const execFn1 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn1,
      },
    });
    assert.equal(fs.existsSync(wtPath), false, "first tick must remove it");
    const finalDir = path.join(archiveRoot, "wt-identical-retry-final");
    const copyPath = path.join(
      finalDir,
      "harness-archive",
      ".harness",
      "receipts",
      "CODER-receipt-r1.json",
    );
    const firstCopyBuffer = fs.readFileSync(copyPath);

    // 같은 경로 · 같은 브랜치(1차 tick이 복원해 둔 feature/identical-
    // retry-1) · 같은 내용(makeEligibleHarness는 결정적)으로 다시
    // 워크트리를 만든다 -- 아카이브는 이미 있지만 내용이 IDENTICAL.
    // HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-C 수리):
    // 재사용 조건이 이제 sha-record.json의 worktreePath·sha·branch까지
    // 대조한다 -- "같은 날 안전한 재시도"는 브랜치까지 같은 경우를
    // 말한다(새 브랜치는 "다른 신원"이라 거부 대상, 아래 19번대 시험).
    git(repo.mainRoot, [
      "worktree",
      "add",
      "-q",
      wtPath,
      "feature/identical-retry-1",
    ]);
    makeEligibleHarness(wtPath);

    const execFn2 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result2 = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:05:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn2,
      },
    });
    assert.match(result2.line, /teardown_arm_removed=1/);
    assert.equal(removeCalls(execFn2).length, 1);
    assert.equal(
      fs.existsSync(wtPath),
      false,
      "second tick must remove it too (reused archive)",
    );
    // 기존 아카이브 바이트 무변(재사용 -- 다시 쓰지 않았다).
    assert.equal(sha256(fs.readFileSync(copyPath)), sha256(firstCopyBuffer));
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

// 테스트 17을 위한 1차 제거(몸통 길이를 줄이려고 분리, 테스트 11의
// runArchiveReuseFirstTick과 동일 관례) -- 아카이브가 실제로 생기고,
// 그 사본 버퍼를 돌려준다(2차 tick에서 "무변"을 대조하는 데 쓴다).
function runArchiveMismatchFirstTick({
  repo,
  mainPath,
  wtReuse,
  notifyDir,
  archiveRoot,
  watchDir,
}) {
  armFlag(watchDir);
  const execFn1 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
  runWatchOnce({
    repoRoot: repo.mainRoot,
    watchDir,
    notifyDir,
    now: Date.parse("2026-11-06T09:00:00+09:00"),
    execFn: unconsumedExecFn([
      { worktreePath: mainPath, kind: "NA" },
      { worktreePath: wtReuse, kind: "CONSUMED" },
    ]),
    resourceResidue: {
      worktreeListFn: () => ({
        ok: true,
        worktrees: listWorktreePaths(repo.mainRoot),
      }),
      teardownShadow: { archiveRoot },
      orcaExecFn: execFn1,
    },
  });
  assert.equal(fs.existsSync(wtReuse), false);
  const finalDir = path.join(archiveRoot, "wt-reuse-diff-final");
  const copyPath = path.join(
    finalDir,
    "harness-archive",
    ".harness",
    "receipts",
    "CODER-receipt-r1.json",
  );
  return { copyPath, firstCopyBuffer: fs.readFileSync(copyPath) };
}

// 테스트 17을 위한 2차 설정(몸통 길이를 줄이려고 분리): 같은 경로를
// 다른 내용(추가 파일)으로 재사용 + 그 뒤에 새 워크트리 하나를 더
// 더한다(건너뜀이 뒤 워크트리를 막지 않는지 확인하는 데 쓴다).
//
// HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-A 수리,
// 검토 1R P2-A 실측): `git worktree list --porcelain`은 "마지막에 더한
// 것 = 끝"이 아니라 `.git/worktrees` 아래 폴더 이름의 사전순으로 나온다
// (직접 재현: after-reuse-diff · clean-order-b · dirty-order-a ·
// reuse-diff 순, review-1 §3 P2-A 원문). 1R이 쓴 이름 "wt-after-reuse-
// diff"는 "wt-reuse-diff"보다 사전순으로 "앞"이다(a < r) -- 그래서 실제
// 처리 순서는 after가 먼저, reuse-diff(건너뜀 대상)가 나중이었고, base
// (중단)와 HEAD(건너뜀 뒤 계속) 결과가 똑같이 나와(마지막 항목이라 뒤가
// 없다) 이 시험은 base에서도 통과하는 헛시험이었다. 이름을 "wt-zz-
// after"로 바꿔 사전순으로 반드시 뒤에 오게 한다(z > r) -- 그리고 실제
// 순서를 추측하지 않고 listWorktreePaths로 직접 확인한다.
function setupMismatchedReuseAndExtraWorktree({ repo, mainPath, wtReuse }) {
  git(repo.mainRoot, [
    "worktree",
    "add",
    "-q",
    "-b",
    "feature/reuse-diff-2",
    wtReuse,
    "master",
  ]);
  makeEligibleHarness(wtReuse);
  writeHarnessFile(wtReuse, ".harness/rounds/EXTRA.md", "extra\n");
  addWorktree(repo, "wt-zz-after", "feature/zz-after");
  const allPaths = listWorktreePaths(repo.mainRoot);
  const wtAfter = allPaths.find((p) => p !== mainPath && p !== wtReuse);
  assert.ok(
    wtAfter,
    "expected a third worktree path distinct from main/wtReuse",
  );
  // 처리 순서 단언(추측 조립 0) -- eligibleEntries는 이 배열 순서를
  // 그대로 보존하므로, wtReuse가 wtAfter보다 앞에 와야만 "건너뜀 뒤
  // 계속"을 실제로 재는 시험이 된다(그렇지 않으면 위에서 적은 헛시험
  // 모양으로 되돌아간다).
  const reuseIndex = allPaths.indexOf(wtReuse);
  const afterIndex = allPaths.indexOf(wtAfter);
  assert.ok(
    reuseIndex >= 0 && afterIndex >= 0 && reuseIndex < afterIndex,
    `expected wtReuse(index ${reuseIndex}) before wtAfter(index ${afterIndex}) in git worktree list order: ${JSON.stringify(allPaths)}`,
  );
  makeEligibleHarness(wtAfter);
  return wtAfter;
}

test("17. P2-② 아카이브 재사용 불일치도 그 워크트리만 건너뛰고(기존 아카이브 바이트 무변) 뒤 워크트리는 계속 처리된다", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-reuse-diff", "feature/reuse-diff-1");
  const [mainPath, wtReuse] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtReuse);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    const { copyPath, firstCopyBuffer } = runArchiveMismatchFirstTick({
      repo,
      mainPath,
      wtReuse,
      notifyDir,
      archiveRoot,
      watchDir,
    });

    const wtAfter = setupMismatchedReuseAndExtraWorktree({
      repo,
      mainPath,
      wtReuse,
    });

    const execFn2 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result2 = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:05:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtReuse, kind: "CONSUMED" },
        { worktreePath: wtAfter, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn2,
      },
    });
    assert.match(result2.line, /teardown_arm_processed=2/);
    assert.match(result2.line, /teardown_arm_removed=1/);
    assert.equal(
      fs.existsSync(wtReuse),
      true,
      "mismatched reuse must be skipped, not removed",
    );
    assert.equal(
      fs.existsSync(wtAfter),
      false,
      "worktree after the skipped one must still be removed",
    );
    assert.equal(
      sha256(fs.readFileSync(copyPath)),
      sha256(firstCopyBuffer),
      "existing archive bytes from the first tick must remain untouched",
    );
    const latestNotice = readLatestNoticeText(notifyDir);
    assert.match(latestNotice, /TEARDOWN_ARM_ARCHIVE_ALREADY_EXISTS/);
    // P2-E: 건너뜀(뒤 워크트리는 계속 처리됨)을 "중단"으로 표기하지
    // 않는다 -- 머리말/항목 줄 문구 일치.
    assert.match(latestNotice, /- 결과: 건너뜀\(ARCHIVE_EXISTS_CHECK\)/);
    assert.doesNotMatch(latestNotice, /- 결과: 중단\(ARCHIVE_EXISTS_CHECK\)/);
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

test("18. P2-③ 아카이브 날짜 폴더는 KST 기준이다(now = KST 08:30, UTC 날짜와 다른 경계 칸)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-kstdate", "feature/kstdate");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchParent = fs.mkdtempSync(path.join(tmpdir(), "nc-hyk491-kst-"));
  const watchDir = path.join(watchParent, "watch");
  fs.mkdirSync(watchDir);
  const notifyDir = tmpNotifyDir();
  try {
    armFlag(watchDir);
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    // KST 2026-11-07 08:30 == UTC 2026-11-06 23:30 -- UTC 날짜 슬라이스를
    // 그대로 쓰면 "2026-11-06"(전날) 폴더가 되고, KST 기준이면
    // "2026-11-07"(당일) 폴더가 된다.
    runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-07T08:30:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: {},
        orcaExecFn: execFn,
      },
    });
    const kstDir = path.join(
      watchParent,
      "아카이브",
      "2026-11-07-teardown-arm",
      "wt-kstdate-final",
    );
    const utcDir = path.join(
      watchParent,
      "아카이브",
      "2026-11-06-teardown-arm",
      "wt-kstdate-final",
    );
    assert.equal(fs.existsSync(path.join(kstDir, "sha-record.json")), true);
    assert.equal(fs.existsSync(utcDir), false);
    assert.equal(fs.existsSync(wtPath), false);
  } finally {
    cleanup([repo.parent, watchParent, notifyDir]);
  }
});

// HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-B, 검토 1R
// P2-B 실측): 시험 17은 파일 «집합»이 달라서(EXTRA.md 추가) 집합
// 비교에서 먼저 걸린다 -- 집합은 같은데 내용만 다른 경우(파일별
// sha256 대조, resolveExistingArmArchive의 for 루프)를 지키는 시험이
// 없었다. 그 가드가 없으면(변이 M5) 내용이 바뀐 .harness를 실제로
// 지운다(review-1 §2ⓔ M5 아래 F 탐침). 이 시험은 sha-record.json의
// worktreePath·sha·branch는 전부 일치시키고(P2-C 축과 분리) 파일
// «이름 집합»만 같게, 내용만 다르게 둔다.
// 테스트 19를 위한 1차 제거(몸통 길이를 줄이려고 분리, 테스트 11/17과
// 동일 관례) -- 아카이브가 실제로 생기고, 사본 버퍼를 돌려준다.
function runContentDiffFirstTick({
  repo,
  mainPath,
  wtPath,
  notifyDir,
  archiveRoot,
  watchDir,
}) {
  armFlag(watchDir);
  const execFn1 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
  runWatchOnce({
    repoRoot: repo.mainRoot,
    watchDir,
    notifyDir,
    now: Date.parse("2026-11-06T09:00:00+09:00"),
    execFn: unconsumedExecFn([
      { worktreePath: mainPath, kind: "NA" },
      { worktreePath: wtPath, kind: "CONSUMED" },
    ]),
    resourceResidue: {
      worktreeListFn: () => ({
        ok: true,
        worktrees: listWorktreePaths(repo.mainRoot),
      }),
      teardownShadow: { archiveRoot },
      orcaExecFn: execFn1,
    },
  });
  assert.equal(fs.existsSync(wtPath), false, "first tick must remove it");
  const finalDir = path.join(archiveRoot, "wt-content-diff-final");
  const copyPath = path.join(
    finalDir,
    "harness-archive",
    ".harness",
    "receipts",
    "CODER-receipt-r1.json",
  );
  return { copyPath, firstCopyBuffer: fs.readFileSync(copyPath) };
}

// 테스트 19를 위한 2차 설정(몸통 길이를 줄이려고 분리): 같은 경로 ·
// 같은 브랜치(1차 tick이 복원한 feature/content-diff-1, sha-record와
// 신원 전부 일치) -- 그러나 파일 «집합»은 같게 두고 내용만 다르게
// 쓴다(집합 비교는 통과, 내용 sha256 대조에서 걸려야 한다). 그 뒤에
// 새 워크트리를 더해 처리 순서를 단언한다(P2-A와 같은 관례).
function setupContentMismatchAndExtraWorktree({ repo, mainPath, wtPath }) {
  git(repo.mainRoot, [
    "worktree",
    "add",
    "-q",
    wtPath,
    "feature/content-diff-1",
  ]);
  writeHarnessFile(
    wtPath,
    ".harness/receipts/CODER-receipt-r1.json",
    JSON.stringify({ ok: true, changed: true }),
  );
  writeHarnessFile(wtPath, ".harness/coder.md", "task_id: FIXTURE-1\n");

  addWorktree(repo, "wt-zz-after-content", "feature/zz-after-content");
  const allPaths = listWorktreePaths(repo.mainRoot);
  const wtAfter = allPaths.find((p) => p !== mainPath && p !== wtPath);
  assert.ok(wtAfter, "expected a third worktree path");
  const reuseIndex = allPaths.indexOf(wtPath);
  const afterIndex = allPaths.indexOf(wtAfter);
  assert.ok(
    reuseIndex >= 0 && afterIndex >= 0 && reuseIndex < afterIndex,
    `expected wtPath(index ${reuseIndex}) before wtAfter(index ${afterIndex}): ${JSON.stringify(allPaths)}`,
  );
  makeEligibleHarness(wtAfter);
  return wtAfter;
}

test("19. P2-B 같은 파일 집합 · 내용만 다른 자기 아카이브는 재사용 거부(파일별 sha256 가드)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-content-diff", "feature/content-diff-1");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    const { copyPath, firstCopyBuffer } = runContentDiffFirstTick({
      repo,
      mainPath,
      wtPath,
      notifyDir,
      archiveRoot,
      watchDir,
    });
    const wtAfter = setupContentMismatchAndExtraWorktree({
      repo,
      mainPath,
      wtPath,
    });

    const execFn2 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result2 = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:05:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
        { worktreePath: wtAfter, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn2,
      },
    });
    assert.match(result2.line, /teardown_arm_processed=2/);
    assert.match(result2.line, /teardown_arm_removed=1/);
    assert.equal(
      fs.existsSync(wtPath),
      true,
      "content-mismatched reuse must be skipped, not removed",
    );
    assert.equal(
      fs.existsSync(wtAfter),
      false,
      "worktree after the skipped one must still be removed",
    );
    assert.equal(
      sha256(fs.readFileSync(copyPath)),
      sha256(firstCopyBuffer),
      "existing archive bytes must remain untouched (no overwrite)",
    );
    assert.match(
      readLatestNoticeText(notifyDir),
      /TEARDOWN_ARM_ARCHIVE_ALREADY_EXISTS/,
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

// HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-C, 검토 1R
// P2-C 실측 M·N·O): 재사용 경로가 sha-record.json을 "지금" 관측값과
// 대조하지 않았다 -- 옛 SHA가 남아 있어도(M), 다른 경로의 같은
// basename도(N), 기록 자체가 없어도(O) 파일 내용만 보면 통과했다. 네
// 경우(기록 없음·다른 worktreePath·다른 sha·다른 branch) 각각 재사용을
// 거부하는지 독립 test()로 확인한다 -- 합법적 재시도(같은 경로·같은
// 브랜치·같은 내용)를 먼저 만든 뒤 선기록 파일«만» 변조해 "지금 관측"과
// "선기록"을 isolate해서 어긋나게 한다.
const SHA_RECORD_MISMATCH_CASES = [
  {
    name: "기록 없음(sha-record.json 삭제)",
    corrupt: (recordPath) => fs.rmSync(recordPath),
  },
  {
    name: "다른 worktreePath",
    corrupt: (recordPath) => {
      const rec = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      rec.worktreePath = rec.worktreePath + "-tampered";
      fs.writeFileSync(recordPath, JSON.stringify(rec));
    },
  },
  {
    name: "다른 sha",
    corrupt: (recordPath) => {
      const rec = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      rec.sha = "0".repeat(40);
      fs.writeFileSync(recordPath, JSON.stringify(rec));
    },
  },
  {
    name: "다른 branch",
    corrupt: (recordPath) => {
      const rec = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      rec.branch = "feature/totally-different-branch";
      fs.writeFileSync(recordPath, JSON.stringify(rec));
    },
  },
];

// 테스트 20을 위한 1차 제거(몸통 길이를 줄이려고 분리) -- 아카이브가
// 생기고, sha-record.json 경로 + 사본 버퍼를 돌려준다.
function runShaRecordFirstTick({
  repo,
  mainPath,
  wtPath,
  notifyDir,
  archiveRoot,
  watchDir,
}) {
  armFlag(watchDir);
  const execFn1 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
  runWatchOnce({
    repoRoot: repo.mainRoot,
    watchDir,
    notifyDir,
    now: Date.parse("2026-11-06T09:00:00+09:00"),
    execFn: unconsumedExecFn([
      { worktreePath: mainPath, kind: "NA" },
      { worktreePath: wtPath, kind: "CONSUMED" },
    ]),
    resourceResidue: {
      worktreeListFn: () => ({
        ok: true,
        worktrees: listWorktreePaths(repo.mainRoot),
      }),
      teardownShadow: { archiveRoot },
      orcaExecFn: execFn1,
    },
  });
  assert.equal(fs.existsSync(wtPath), false, "first tick must remove it");
  const finalDir = path.join(archiveRoot, "wt-shrecord-final");
  const recordPath = path.join(finalDir, "sha-record.json");
  const copyPath = path.join(
    finalDir,
    "harness-archive",
    ".harness",
    "receipts",
    "CODER-receipt-r1.json",
  );
  const firstCopyBuffer = fs.readFileSync(copyPath);
  assert.equal(fs.existsSync(recordPath), true);
  return { recordPath, copyPath, firstCopyBuffer };
}

for (const c of SHA_RECORD_MISMATCH_CASES) {
  test(`20. P2-C sha-record.json 대조 -- ${c.name}: 재사용 거부(덮어쓰기 금지 무변)`, () => {
    const repo = setupRepo();
    addWorktree(repo, "wt-shrecord", "feature/shrecord-1");
    const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
    makeEligibleHarness(wtPath);
    const watchDir = tmpWatchDir();
    const notifyDir = tmpNotifyDir();
    const archiveRoot = tmpArchiveRoot();
    try {
      const { recordPath, copyPath, firstCopyBuffer } = runShaRecordFirstTick({
        repo,
        mainPath,
        wtPath,
        notifyDir,
        archiveRoot,
        watchDir,
      });

      // 합법적 재시도 모양(같은 경로 · 같은 브랜치 · 같은 내용)으로
      // 다시 워크트리를 만든 뒤, 선기록 파일«만» 변조한다.
      git(repo.mainRoot, [
        "worktree",
        "add",
        "-q",
        wtPath,
        "feature/shrecord-1",
      ]);
      makeEligibleHarness(wtPath);
      c.corrupt(recordPath);

      const execFn2 = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
      const result2 = runWatchOnce({
        repoRoot: repo.mainRoot,
        watchDir,
        notifyDir,
        now: Date.parse("2026-11-06T09:05:00+09:00"),
        execFn: unconsumedExecFn([
          { worktreePath: mainPath, kind: "NA" },
          { worktreePath: wtPath, kind: "CONSUMED" },
        ]),
        resourceResidue: {
          worktreeListFn: () => ({
            ok: true,
            worktrees: listWorktreePaths(repo.mainRoot),
          }),
          teardownShadow: { archiveRoot },
          orcaExecFn: execFn2,
        },
      });
      assert.match(result2.line, /teardown_arm_removed=0/);
      assert.equal(
        removeCalls(execFn2).length,
        0,
        "must refuse reuse before calling remove",
      );
      assert.equal(
        fs.existsSync(wtPath),
        true,
        "worktree with mismatched sha-record must remain",
      );
      assert.equal(
        sha256(fs.readFileSync(copyPath)),
        sha256(firstCopyBuffer),
        "existing archive bytes must remain untouched (no overwrite)",
      );
      assert.match(
        readLatestNoticeText(notifyDir),
        /TEARDOWN_ARM_ARCHIVE_ALREADY_EXISTS/,
      );
    } finally {
      cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
    }
  });
}

// HYK-491-arm-followup-3 (coder-task.md §2 product_scope P2-D, 검토 1R
// P2-D 실측): confirmed_by·at이 이스케이프 없이 로그 줄에 실리면
// 공백·개행이 그대로 끼어들어 watch.log가 여러 줄로 갈라지고, 공백으로
// 나뉘는 가짜 teardown_arm_* 토큰이 꼬리에 섞인다. 공백·제어문자를
// 치환하면 (1) 한 줄을 유지하고 (2) 값 안의 "teardown_arm_removed=99"
// 같은 문구가 독립된 "낱말"(공백으로 나뉜 토큰)이 되지 않는다.
test("21. P2-D confirmed_by/at 의 공백·개행·가짜 토큰이 로그 줄에 섞이지 않는다(한 줄 유지)", () => {
  const repo = setupRepo();
  addWorktree(repo, "wt-confirmedby-escape", "feature/confirmedby-escape");
  const [mainPath, wtPath] = listWorktreePaths(repo.mainRoot);
  makeEligibleHarness(wtPath);
  const watchDir = tmpWatchDir();
  const notifyDir = tmpNotifyDir();
  const archiveRoot = tmpArchiveRoot();
  try {
    armFlag(watchDir, {
      confirmed_by: "han young\nFAKE_LINE teardown_arm_removed=99",
      at: "2026-11-07T10:00:00+09:00 extra token",
    });
    const execFn = buildFakeOrcaExecFn({ mainRoot: repo.mainRoot });
    const result = runWatchOnce({
      repoRoot: repo.mainRoot,
      watchDir,
      notifyDir,
      now: Date.parse("2026-11-06T09:00:00+09:00"),
      execFn: unconsumedExecFn([
        { worktreePath: mainPath, kind: "NA" },
        { worktreePath: wtPath, kind: "CONSUMED" },
      ]),
      resourceResidue: {
        worktreeListFn: () => ({
          ok: true,
          worktrees: listWorktreePaths(repo.mainRoot),
        }),
        teardownShadow: { archiveRoot },
        orcaExecFn: execFn,
      },
    });
    assert.equal(
      result.line.includes("\n"),
      false,
      "watch.log line must stay one line",
    );
    assert.match(
      result.line,
      /teardown_arm_removed=1(\s|$)/,
      "the real removed count must stay 1",
    );
    const tokens = result.line.split(" ");
    assert.equal(
      tokens.filter((t) => t === "teardown_arm_removed=99").length,
      0,
      "no forged teardown_arm_removed token must appear as its own word",
    );
    assert.equal(
      tokens.filter((t) => t.startsWith("teardown_arm_removed=")).length,
      1,
      "exactly one real teardown_arm_removed token must exist",
    );
    assert.match(
      result.line,
      /teardown_arm_confirmed_by=han_young_FAKE_LINE_teardown_arm_removed=99 /,
    );
    assert.match(
      result.line,
      /teardown_arm_at=2026-11-07T10:00:00\+09:00_extra_token(\s|$)/,
    );
  } finally {
    cleanup([repo.parent, path.dirname(watchDir), notifyDir, archiveRoot]);
  }
});

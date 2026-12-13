// HYK-411 1R -- 러너 자기 종료코드 영수증을 소비 쪽이 fail-closed로
// 요구하는지 고정한다(coder-task.md §2-3).
//
// 실사고 원문(coder-task.md §1): `npm test 2>&1 | tail -N`의 파이프라인
// 종료코드는 마지막 명령(tail)의 것이다 -- 실패한 러너가 exit 0으로 보인다.
// HYK-408 1R에서는 워커가 낡은 수치를 "검증"으로 보고했고, ORCH가 총계
// 불일치를 이상히 여겨 되물어서만 잡혔다(기계가 막은 게 아니었다).
//
// 이 축(resolveRunnerReceiptVerdict, relay-handshake.mjs)은 결과 파일이
// 표준 실행 관용구(`npm test; echo "exit=$?"`)가 남기는 칼럼 0의 단독
// `exit=<n>` 줄로 "전체 러너 결과"를 주장할 때만 작동하고, 그 주장이
// 있으면 `<harnessDir>/runner-receipt.json`(isolated-suite-runner.mjs가
// 스스로 쓰는 영수증)을 요구한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  statSync,
  rmSync,
} from "node:fs";
import { join, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import {
  checkRelayHandshake,
  resolveRunnerReceiptVerdict,
  resolveConsecutiveRunnerReceiptsVerdict,
  countRunnerExitClaims,
  resultClaimsRunnerResults,
  RUNNER_RECEIPT_REJECT_REASON,
  RUNNER_RECEIPT_RUN_PREFIX,
  parseKstTimestamp,
} from "./relay-handshake.mjs";
import { RELAY_HANDSHAKE_STATIC_SIBLINGS } from "./relay-handshake-fixture-siblings.mjs";
import { isolatedChildEnv } from "./admission-ledger-env-isolation.mjs";

// HYK-414 1R -- 이 파일의 모든 픽스처는 절대시각(dropped_at 06:00 /
// finished_at 06:09:00 / DONE 06:10:00, 전부 2026-09-01 KST)을 쓴다.
// checkRelayHandshake의 `now`를 기본값(Date.now(), 진짜 시계)에 맡기면
// checkTimezoneMislabel 가드가 "값이 지금과 정확히 9시간 차 ±10분"일 때
// 합성 픽스처를 실제 UTC/KST 오라벨로 오판한다 -- 즉 이 시험은 하루 중
// 그 창(대략 15:00~15:30 KST 부근, 시스템 로컬 시간대에 따라 달라짐)에
// 도는 순간에만 실패했다(coder-task.md §1, 실측: 15:09/15:12 fail,
// 15:22 pass, 코드 변경 0으로 시계만 이동). 고정하는 `now`는 픽스처의
// 마지막 절대시각(DONE 06:10:00)보다 살짝 뒤인 06:15:00으로 둬 시계
// 의존을 0으로 만든다 -- 어느 시각에 돌려도 이 값은 바뀌지 않는다.
const FIXED_NOW_MS = parseKstTimestamp("2026-09-01 06:15:00 KST").getTime();

const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY_HANDSHAKE_PATH = join(HERE, "relay-handshake.mjs");
// relay-handshake.mjs's real static sibling dependency list (single source,
// scripts/check/relay-handshake-fixture-siblings.mjs) -- the mutated copy
// below is written to a FRESH tmpdir with no other files, so its relative
// imports resolve only if these are copied alongside it.
const SIBLING_DEPS = RELAY_HANDSHAKE_STATIC_SIBLINGS;

// HYK-510 2R 조각 a(판정 2322 §3-3 ④): 픽스처 폴더가 공용 임시 폴더 «바로 아래»라서 프로덕션의
// «저장소 루트 찾기»(retirement-auto-author-shadow-cli.mjs findGitEntry)가 `<임시폴더>/.git` 과
// 조상의 `.git` 까지 올라가 확인했다(추적 실측). 실행마다 새 합성 부모(mkdtemp) «안»에 픽스처를
// 만들고, 그 부모에 `.git` 경계(유효하지 않은 gitfile)를 둬 탐색이 거기서 멈추게 한다 -- JS 탐색은
// 파일이라 startDir 를 돌려주고(`.git` 이 아무 데도 없을 때와 같은 값), git 은 fail-closed(저장소
// 아님)로 끝난다. 폴더 안에서 `git init` 하는 픽스처는 자기 `.git` 이 먼저 잡힌다. 프로덕션 무변.
const SYNTHETIC_PARENT = mkdtempSync(join(tmpdir(), "hyk510-rr-parent-"));
writeFileSync(
  join(SYNTHETIC_PARENT, ".git"),
  "HYK-510 synthetic repo boundary -- not a git repository\n",
  "utf8",
);
process.on("exit", () => {
  rmSync(SYNTHETIC_PARENT, { recursive: true, force: true });
});

function withFixtureDir(prefix, fn) {
  const dir = mkdtempSync(join(SYNTHETIC_PARENT, prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// HYK-383(relay-handshake-head-commit.test.mjs)와 동일 함정: fn이 async면
// `fn(dir)`는 Promise를 즉시 반환하고, await 없이는 바로 이어지는 finally의
// rmSync가 그 비동기 작업이 실제로 끝나기 «전에» dir를 지운다(경쟁 조건) --
// 아래 되돌림 변이 시험들(async fn)은 반드시 이 변형을 쓰고 반드시 await한다.
async function withFixtureDirAsync(prefix, fn) {
  const dir = mkdtempSync(join(SYNTHETIC_PARENT, prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 실제 git 저장소를 만들고 그 HEAD(40-hex SHA)를 반환한다 -- 이 축은
// harnessDir의 실제 HEAD를 기계가 직접 읽어 영수증과 대조한다
// (relay-handshake-head-commit.test.mjs의 ensureGitHeadCommit과 동일).
function ensureGitHeadCommit(dir) {
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], {
    cwd: dir,
  });
  execFileSync("git", ["config", "user.name", "test"], { cwd: dir });
  execFileSync(
    "git",
    ["commit", "-q", "--allow-empty", "-m", "runner-receipt test fixture"],
    { cwd: dir },
  );
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  }).trim();
}

function writeCoderRound(dir, { resultBody }) {
  writeFileSync(
    join(dir, "coder-task.md"),
    "task_id: HYK-411-T\ndropped_at: 2026-09-01 06:00 KST\n",
    "utf8",
  );
  writeFileSync(
    join(dir, "coder.md"),
    // HYK-418 §2-1: relay-handshake now rejects a well-formed DONE line
    // with no finalize-done marker (fail-closed) -- carry the marker so
    // this shared fixture keeps exercising the runner-receipt wiring under
    // test, not this promotion's rejection.
    `task_id: HYK-411-T\n${resultBody}\n>>> DONE: CODER @ 2026-09-01 06:10:00 KST\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
}

function writeReceipt(dir, receipt) {
  writeFileSync(
    join(dir, "runner-receipt.json"),
    JSON.stringify(receipt, null, 2),
    "utf8",
  );
}

// HYK-485 §2-2: 회차별(run-scoped) 사본 -- isolated-suite-runner.mjs가
// allocateRunSlot/writeNumberedRunnerReceipt로 기계로 남기는 파일과 같은
// 이름 규약.
function writeNumberedReceipt(dir, n, receipt) {
  writeFileSync(
    join(dir, `${RUNNER_RECEIPT_RUN_PREFIX}${n}.json`),
    JSON.stringify(receipt, null, 2),
    "utf8",
  );
}

// 두 번(이상) 러너를 돌렸다는 표준 관용구 주장 -- coder-task.md §5 "2회
// 연속 초록 · 분리 프로세스로"가 남기는 그대로(회차마다 exit=<n> 줄 반복).
const TWO_RUN_CLAIM_BODY =
  'npm test; echo "exit=$?"\nexit=0\nnpm test; echo "exit=$?"\nexit=0';

function baseReceipt(headCommit, overrides = {}) {
  return {
    schema_version: 1,
    runner_exit: 0,
    tests: 10,
    pass: 10,
    fail: 0,
    skip: 0,
    head_commit: headCommit,
    finished_at: "2026-09-01 06:09:00 KST",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// (0) 판별 함수 자체: 표준 관용구만 "주장"으로 인정한다.
// ---------------------------------------------------------------------------
test("(rr-0a) resultClaimsRunnerResults: 칼럼 0의 단독 'exit=<n>' 줄이 있으면 true", () => {
  assert.equal(
    resultClaimsRunnerResults("npm test output...\nexit=0\nmore text\n"),
    true,
  );
});

test("(rr-0b) resultClaimsRunnerResults: 'exit='이 문장 중간에만 있으면 false(과차단 방지 -- 우연한 언급을 주장으로 오인하지 않는다)", () => {
  assert.equal(
    resultClaimsRunnerResults("I saw exit=0 mentioned in the log once.\n"),
    false,
  );
});

test("(rr-0c) resultClaimsRunnerResults: 'exit=' 줄이 아예 없으면 false", () => {
  assert.equal(resultClaimsRunnerResults("verdict: approved\n"), false);
});

// ---------------------------------------------------------------------------
// (rr-mask) HYK-411 exit-claim-mask -- 2026-09-27 실사고 고정.
//
// 픽스처 원문: D:\문서관리\하네스-관제실\증거\2026-09-27-HYK411-거짓양성-
// 고정물-coder.md §5-4(그 라운드가 실제로 소비를 막은 정확한 그 문단만
// 잘랐다 -- 나머지 문단은 이 정규식/마스킹 축과 무관해 픽스처 크기만
// 키운다). 원문 그대로 인용했다(재구성/요약 아님).
// ---------------------------------------------------------------------------
const HYK411_QUOTED_EXIT_FIXTURE =
  "⚠️ 주의: 이건 **버전관리된 `hooks/pre-commit`을 직접 실행**한 결과다.\n" +
  "```\n" +
  "$ sh hooks/pre-commit\n" +
  "...\n" +
  "workflow-push-branch-guard: .github/workflows/enforce.yml 의 push 트리거가 기본 가지(main)를 포함한다 (default branch source: git symbolic-ref refs/remotes/origin/HEAD)\n" +
  "exit=0\n" +
  "```\n" +
  "실제 `git commit`이 부르는 `.git/hooks/pre-commit`(설치된 복사본)은 이번 라운드에서 재설치하지 않았다.\n";

test("(rr-mask-a) resultClaimsRunnerResults: 코드펜스 «안»에 인용된 'exit=0'은 주장이 아니다(HYK-411 실사고 고정물, 수리 후 false)", () => {
  assert.equal(resultClaimsRunnerResults(HYK411_QUOTED_EXIT_FIXTURE), false);
});

test("(rr-mask-b) 대조군: 같은 문서에 코드펜스 «밖» 칼럼 0 단독 'exit=0'이 하나 더 있으면 여전히 true(약화 아님)", () => {
  const withRealClaim = `${HYK411_QUOTED_EXIT_FIXTURE}\nexit=0\n`;
  assert.equal(resultClaimsRunnerResults(withRealClaim), true);
});

test("(rr-mask-c) countRunnerExitClaims: 인용된 'exit=0'은 0으로 센다(HYK-485 연속 계수 축도 같은 마스킹을 거친다)", () => {
  assert.equal(countRunnerExitClaims(HYK411_QUOTED_EXIT_FIXTURE), 0);
});

test("(rr-mask-d) countRunnerExitClaims: 인용된 것 1개 + 진짜 것 2개가 섞이면 진짜 2개만 센다(과차단 아님 + 약화 아님을 같은 표본으로)", () => {
  const mixed = `${HYK411_QUOTED_EXIT_FIXTURE}\nexit=0\nexit=0\n`;
  assert.equal(countRunnerExitClaims(mixed), 2);
});

// (rr-unclosed) HYK-411 2차 -- 닫히지 않은 펜스는 «문서 끝까지» 마스킹하면
// 진짜 주장이 조용히 안 세어진다(fail-open, 극성이 뒤집힌 축). 세 칸을 같은
// 표본 모양으로 고정한다: ⓐ닫힌 펜스 안 인용(안 센다) ⓑ닫히지 않은 펜스
// 뒤 진짜 주장(센다) ⓒ펜스 밖 진짜 주장(센다).
test("(rr-unclosed-a) 닫힌 펜스 안의 인용 'exit=0'은 안 센다(ⓐ)", () => {
  assert.equal(countRunnerExitClaims("```\nexit=0\n```\n"), 0);
  assert.equal(resultClaimsRunnerResults("```\nexit=0\n```\n"), false);
});

test("(rr-unclosed-b) 닫히지 않은 펜스 «뒤»의 진짜 주장 두 개는 센다(ⓑ · 옛 마스킹이면 0 이 된다)", () => {
  const unclosedThenClaims = "```\n$ sh hooks/pre-commit\nexit=0\nexit=0\n";
  assert.equal(countRunnerExitClaims(unclosedThenClaims), 2);
  assert.equal(resultClaimsRunnerResults(unclosedThenClaims), true);
});

test("(rr-unclosed-c) 펜스 밖의 진짜 주장은 센다(ⓒ)", () => {
  assert.equal(countRunnerExitClaims("```\nquoted\n```\nexit=0\n"), 1);
  assert.equal(resultClaimsRunnerResults("```\nquoted\n```\nexit=0\n"), true);
});

test("(rr-mask-e) checkRelayHandshake 종단: 인용만 있는 결과 파일은 runner-receipt.json 없이도 정상 소비된다(2026-09-27 실사고의 정확한 재현 -- 이 시험이 수리 «전» 코드에서는 RUNNER_RECEIPT_MISSING으로 실패해야 한다)", () => {
  withFixtureDir("hyk411-quoted-claim-", (dir) => {
    ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: HYK411_QUOTED_EXIT_FIXTURE });
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(
      result.ok,
      true,
      `인용된 exit=0만 있는 라운드는 이 축의 영향을 받지 않아야 한다: ${result.reason}`,
    );
  });
});

// ---------------------------------------------------------------------------
// (ⓓ) ★주장 없는 라운드는 영향 0 -- 과차단 금지의 핵심 표본. 영수증이
// 없어도, runner_exit이 있어도 없어도 정상 소비돼야 한다.
// ---------------------------------------------------------------------------
test("(rr-d) ★주장 없는 라운드는 영수증이 전혀 없어도 정상 소비된다(과차단 아님을 증명)", () => {
  withFixtureDir("hyk411-no-claim-", (dir) => {
    writeCoderRound(dir, { resultBody: "verdict: approved" });
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(
      result.ok,
      true,
      `claim이 없는 라운드는 이 축의 영향을 받지 않아야 한다: ${result.reason}`,
    );
  });
});

test("(rr-d2) resolveRunnerReceiptVerdict 직접 확인: 주장 없는 resultContent -> 즉시 {ok:true, skipped:true}", () => {
  const r = resolveRunnerReceiptVerdict({
    resultContent: "verdict: approved\n",
    harnessDir: "/does/not/matter",
  });
  assert.deepEqual(r, { ok: true, skipped: true });
});

// ---------------------------------------------------------------------------
// (ⓒ) 영수증 없음 + 러너 결과 주장 -> 거부(MISSING).
// ---------------------------------------------------------------------------
test("(rr-c) ⓒ 영수증 없음 + 러너 결과 주장 -> 소비 거부(MISSING)", () => {
  withFixtureDir("hyk411-missing-", (dir) => {
    ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, RUNNER_RECEIPT_REJECT_REASON.MISSING);
    assert.match(result.reason, /runner-receipt\.json is missing/);
  });
});

// ---------------------------------------------------------------------------
// (ⓐ) 파이프로 숨긴 빨간 실행 표본 -- 영수증의 runner_exit != 0 -> 거부(RED).
// ---------------------------------------------------------------------------
test("(rr-a)★ ⓐ 파이프로 숨긴 빨간 실행: exit=0으로 보고했지만 영수증 runner_exit=1 -> 소비 거부(RED)", () => {
  withFixtureDir("hyk411-red-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    // 파이프가 숨긴 정확한 형태: 결과 파일은 exit=0을 신고하지만(파이프
    // 뒤에서 관찰된 값), 러너 자신이 쓴 영수증은 진실(runner_exit=1)을
    // 담고 있다.
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(sha, { runner_exit: 1, fail: 3, pass: 7 }));
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, RUNNER_RECEIPT_REJECT_REASON.RED);
    assert.match(result.reason, /runner_exit=1/);
  });
});

// ---------------------------------------------------------------------------
// (ⓑ) 낡은 head_commit 영수증 표본 -- HYK-408 실피해의 정확한 형태.
// ---------------------------------------------------------------------------
test("(rr-b)★ ⓑ 낡은 head_commit 영수증: 영수증이 이전 커밋의 것 -> 소비 거부(STALE, HYK-408 재발 방지)", () => {
  withFixtureDir("hyk411-stale-", (dir) => {
    const oldSha = ensureGitHeadCommit(dir);
    execFileSync(
      "git",
      ["commit", "-q", "--allow-empty", "-m", "new commit after the receipt"],
      { cwd: dir },
    );
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(oldSha)); // 낡은 커밋 값 그대로.
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, RUNNER_RECEIPT_REJECT_REASON.STALE);
    assert.match(result.reason, /does not match this worktree's actual HEAD/);
  });
});

// ---------------------------------------------------------------------------
// 정상 경로: 초록 + 신선한 head_commit -> 정상 소비.
// ---------------------------------------------------------------------------
test("(rr-ok) 정상 경로: runner_exit=0 + head_commit이 실제 HEAD와 일치 -> 정상 소비 성공", () => {
  withFixtureDir("hyk411-ok-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(sha));
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, true, `expected clean pass: ${result.reason}`);
  });
});

// ---------------------------------------------------------------------------
// (rr-clock-sweep) ★HYK-414 1R -- 이 결함의 직접적 반증. `now`를 24시간
// 전부에 걸쳐 훑어, (a) 결함이 실재했음(now를 벽시계에 맡겼다면 픽스처
// 날짜의 특정 시간대에서만 떨어졌을 것)을 같은 (rr-ok) 픽스처로 재현하고,
// (b) 이 파일의 실제 프로덕션 호출(위 모든 checkRelayHandshake 호출)은
// `now: FIXED_NOW_MS`만 쓰고 있어 그 결함이 있는 시간대에 도달할 길이
// 없음을 함께 못박는다.
// ---------------------------------------------------------------------------
test("(rr-clock-sweep)★ now를 하루 24시간에 걸쳐 훑는다: (a) now를 벽시계에 맡겼다면 걸렸을 시간대(픽스처+9h 부근)가 실제로 있고, (b) 이 파일이 실제로 쓰는 FIXED_NOW_MS는 그 시간대 밖이라 안전하다", () => {
  withFixtureDir("hyk411-sweep-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(sha));

    // (a) 결함 재현: droppedAt(06:00)/doneAt(06:10:00)의 정확히 +9h인
    // 14~15시대는 checkTimezoneMislabel의 "값이 지금과 정확히 9시간 차
    // ±10분"(TZ_MISLABEL_TOLERANCE_MS=10분) 창에 들어 소비가 거부된다 --
    // 이게 `now`를 안 넘겼을 때(=Date.now() 기본값) 실제 관측된 실패
    // (coder-task.md §1: 15:09/15:12 fail, 15:22 pass)의 원인 그 자체다.
    const hourlyResults = [];
    for (let hour = 0; hour < 24; hour++) {
      const hourMs = parseKstTimestamp(
        `2026-09-01 ${String(hour).padStart(2, "0")}:00:00 KST`,
      ).getTime();
      const result = checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: hourMs,
      });
      hourlyResults.push({
        hour,
        ok: result.ok,
        state: result.ok ? null : result.state,
      });
    }

    // 시간대 0~6시(=droppedAt 06:00 이전)는 droppedAt이 now보다 "미래"로
    // 보여 별개 축(checkFutureSkew, 진짜 미래 시각 거부)이 정당하게
    // 걸린다 -- 이 축(TZ 오라벨)과 무관하니 여기서는 걸러내고, 오직
    // "TZ 오라벨로 의심" 상태만 이 시험의 관심사로 본다.
    const tzMislabelHours = hourlyResults
      .filter((r) => !r.ok && /TZ_MISLABEL/.test(String(r.state)))
      .map((r) => r.hour);
    assert.ok(
      tzMislabelHours.length > 0,
      `기대: now를 벽시계에 맡기면 TZ 오라벨로 의심돼 걸리는 시간대가 있어야 결함 재현이다(발견된 시간대 없음 -- sweep이 결함을 못 잡고 있다는 뜻일 수 있어 확인 필요): ${JSON.stringify(hourlyResults)}`,
    );
    assert.ok(
      tzMislabelHours.every((h) => h >= 14 && h <= 15),
      `기대: TZ 오라벨 거부는 픽스처(06:00/06:10:00)+9h 부근(14~15시)에만 몰려야 한다(그 밖에서 나오면 이 축과 무관한 별개 결함): ${JSON.stringify(hourlyResults)}`,
    );

    // (b) 수리 확인: 이 파일의 실제 프로덕션 호출은 전부 FIXED_NOW_MS를
    // 쓴다 -- 그 값이 위에서 재현한 위험 시간대(14~15시) 밖에 있어야
    // "수리가 위험을 실제로 피했다"고 말할 수 있다.
    const fixedHour = new Date(FIXED_NOW_MS).getUTCHours(); // UTC로 봐도 되는 이유: 아래는 danger set과의 상대 비교가 아니라 절대 시각 재계산이라서 무관 -- 대신 실제 판정으로 직접 확인한다.
    const fixedResult = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(
      fixedResult.ok,
      true,
      `FIXED_NOW_MS(${new Date(FIXED_NOW_MS).toISOString()}, hour=${fixedHour} UTC)가 위험 시간대에 걸렸다 -- 상수를 다시 골라야 한다: ${fixedResult.reason}`,
    );
  });
});

// ---------------------------------------------------------------------------
// INVALID: 영수증이 있지만 JSON이 아니거나 필수 필드가 없다.
// ---------------------------------------------------------------------------
test("(rr-invalid-json) 영수증이 유효한 JSON이 아니다 -> 소비 거부(INVALID)", () => {
  withFixtureDir("hyk411-badjson-", (dir) => {
    ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeFileSync(join(dir, "runner-receipt.json"), "{ not json", "utf8");
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, RUNNER_RECEIPT_REJECT_REASON.INVALID);
  });
});

test("(rr-invalid-fields) 영수증에 필수 필드(runner_exit/head_commit)가 없다 -> 소비 거부(INVALID)", () => {
  withFixtureDir("hyk411-badfields-", (dir) => {
    ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeFileSync(
      join(dir, "runner-receipt.json"),
      JSON.stringify({ schema_version: 1 }),
      "utf8",
    );
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, RUNNER_RECEIPT_REJECT_REASON.INVALID);
  });
});

// ---------------------------------------------------------------------------
// 사유 구별: MISSING/RED/STALE/INVALID 넷은 서로 다른 code다(HYK-413
// "유휴/과차단 미구별" 재발 방지 -- 조용히 하나로 뭉뚱그리지 않는다).
// ---------------------------------------------------------------------------
test("(rr-codes-distinct) MISSING/RED/STALE/INVALID 네 코드는 서로 전부 다르다", () => {
  const codes = Object.values(RUNNER_RECEIPT_REJECT_REASON);
  assert.equal(new Set(codes).size, codes.length);
});

// ---------------------------------------------------------------------------
// (ⓔ) 되돌림 변이 -- 검사를 끄면 ⓐⓑⓒ가 다시 통과하는지 직접 확인한다.
// 바이트 동일 복원 + git status 확인은 CLAUDE.md 작업 규율(임시 파일은
// 워크트리 안, 승인 프롬프트를 유발할 명령 회피)에 맞춰 읽기 전용 문자열
// 치환 + 되돌리기로 수행한다(파일을 실제로 건드리지 않는다 -- 소스를
// 메모리에서 치환한 사본을 파일로 써서 그 사본만 import한다,
// relay-handshake-head-commit.test.mjs (8)의 관례 그대로).
// ---------------------------------------------------------------------------
function assertExactlyOneMatch(src, target, label) {
  const count = src.split(target).length - 1;
  assert.equal(
    count,
    1,
    `mutation target "${label}" must appear exactly once in the current working-tree source (found ${count})`,
  );
}

async function importMutatedRelayHandshake(mutatedSrc, label) {
  const mutDir = mkdtempSync(join(tmpdir(), `hyk411-mut-${label}-`));
  for (const dep of SIBLING_DEPS) {
    writeFileSync(
      join(mutDir, dep),
      readFileSync(join(HERE, dep), "utf8"),
      "utf8",
    );
  }
  const mutPath = join(mutDir, "relay-handshake.mjs");
  writeFileSync(mutPath, mutatedSrc, "utf8");
  const mod = await import(
    `file://${mutPath.replace(/\\/g, "/")}?t=${Date.now()}`
  );
  return { mod, mutDir };
}

test("(rr-e1)★ 되돌림 변이: 소비 축(checkRelayHandshake 결선) 자체를 제거하면 -- (rr-a)의 파이프 은폐 빨간 실행 표본이 다시 통과한다(RED, load-bearing 증명)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  // HYK-423 3R §2: call-site text updated -- `resultContent` is now
  // `resultContent: judgedRegion` (the same DONE-line-bounded region the
  // observation fingerprint uses, coder.md ⑵) so this gate can no longer be
  // fed content placed after the DONE line. The wiring this mutation proves
  // load-bearing (resolveRunnerReceiptVerdict + the ok:false return) is
  // unchanged, only its input's scope narrowed; deleting this whole block
  // still removes both the gate AND that scoping, so the RED assertion
  // below still proves the gate itself is load-bearing.
  //
  // HYK-438-honest-red-2: call-site text updated again -- `role` is now
  // threaded through to the gate (검토 1R P1-1 수리, REVIEW-family 역할
  // 조건을 isHonestRedBackedRejection에 거는 데 필요한 값) -- this block's
  // text must match the current working-tree source byte-for-byte or
  // assertExactlyOneMatch fails closed (found 0) rather than silently
  // matching nothing.
  const target =
    "  const runnerReceiptVerdict = resolveRunnerReceiptVerdict({\n    resultContent,\n    harnessDir,\n    requiredRuns: runnerContractActivation.requiredRuns,\n    contractDirective: runnerContractActivation.directive,\n    role,\n  });\n  if (!runnerReceiptVerdict.ok) return runnerReceiptVerdict;\n\n";
  assertExactlyOneMatch(src, target, "runner receipt wiring block");
  const mutated = src.replace(target, "");
  assert.equal(mutated.length, src.length - target.length);

  await withFixtureDirAsync("hyk411-mut-e1-fixture-", async (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(sha, { runner_exit: 1 }));
    const { mod, mutDir } = await importMutatedRelayHandshake(mutated, "e1");
    try {
      const result = mod.checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: FIXED_NOW_MS,
      });
      assert.equal(
        result.ok,
        true,
        "RED: with the wiring removed, a receipt reporting runner_exit=1 is wrongly consumed as success",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  // 파일은 애초에 건드리지 않았다(치환은 메모리 문자열에서만 일어났다) --
  // 그래도 §2-3 ⓔ의 "바이트 동일 복원 + git status 확인" 요구를 문자
  // 그대로 만족시키기 위해 명시적으로 재확인한다.
  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

test("(rr-e2)★ 되돌림 변이: runner_exit 대조를 제거하면 -- (rr-a) 빨간 실행이 다시 통과한다(RED)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  const target =
    "  if (receipt.runner_exit !== 0) {\n    return {\n      ok: false,\n      code: RUNNER_RECEIPT_REJECT_REASON.RED,\n      reason: `runner receipt gate (HYK-411): runner receipt at ${found.path} reports runner_exit=${receipt.runner_exit} (non-zero) -- the runner itself observed a failed run, refusing to consume a result claiming green (파이프가 숨긴 빨간 실행 차단)${contractSuffix}`,\n    };\n  }\n";
  assertExactlyOneMatch(src, target, "runner_exit RED comparison");
  const mutated = src.replace(target, "");

  await withFixtureDirAsync("hyk411-mut-e2-fixture-", async (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(sha, { runner_exit: 1 }));
    const { mod, mutDir } = await importMutatedRelayHandshake(mutated, "e2");
    try {
      const result = mod.checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: FIXED_NOW_MS,
      });
      assert.equal(
        result.ok,
        true,
        "RED: with the runner_exit comparison removed, a red receipt is wrongly consumed as success",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

test("(rr-e3)★ 되돌림 변이: head_commit 대조를 제거하면 -- (rr-b) 낡은 영수증이 다시 통과한다(RED, HYK-408 재발 방지 증명)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  const target =
    "  if (receipt.head_commit.toLowerCase() !== actualHead.sha) {\n    return {\n      ok: false,\n      code: RUNNER_RECEIPT_REJECT_REASON.STALE,\n      reason: `runner receipt gate (HYK-411): runner receipt at ${found.path} head_commit '${receipt.head_commit}' does not match this worktree's actual HEAD '${actualHead.sha}' -- refusing to consume a stale/reused runner result (HYK-408 1R 실피해 재발 방지)${contractSuffix}`,\n    };\n  }\n";
  assertExactlyOneMatch(src, target, "head_commit STALE comparison");
  const mutated = src.replace(target, "");

  await withFixtureDirAsync("hyk411-mut-e3-fixture-", async (dir) => {
    const oldSha = ensureGitHeadCommit(dir);
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "moved on"], {
      cwd: dir,
    });
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=0' });
    writeReceipt(dir, baseReceipt(oldSha));
    const { mod, mutDir } = await importMutatedRelayHandshake(mutated, "e3");
    try {
      const result = mod.checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: FIXED_NOW_MS,
      });
      assert.equal(
        result.ok,
        true,
        "RED: with the head_commit comparison removed, a stale receipt is wrongly consumed as success",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

// ===========================================================================
// HYK-485 §2-2: resolveConsecutiveRunnerReceiptsVerdict -- 회차별 영수증
// 2개를 기계로 대조한다. 1개뿐이면 «측정 불능»(HYK-480 1R 실사고의 정확한
// 형태: 정직하게 두 번 돌렸지만 기계 증거는 2회차 영수증 하나뿐이었다).
// ===========================================================================

test("(cr-0) countRunnerExitClaims: 0/1/2/3회 -- 같은 표준 관용구를 세기만 한다(새 정규식 아님)", () => {
  assert.equal(countRunnerExitClaims("verdict: approved"), 0);
  assert.equal(countRunnerExitClaims('npm test; echo "exit=$?"\nexit=0'), 1);
  assert.equal(countRunnerExitClaims(TWO_RUN_CLAIM_BODY), 2);
  assert.equal(
    countRunnerExitClaims(
      `${TWO_RUN_CLAIM_BODY}\nnpm test; echo "exit=$?"\nexit=1`,
    ),
    3,
  );
});

test("(cr-skip) resolveConsecutiveRunnerReceiptsVerdict 직접 확인: 0/1회 주장은 이 축의 영향 밖(과차단 금지) -- 즉시 {ok:true, skipped:true}", () => {
  assert.deepEqual(
    resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: "verdict: approved",
      harnessDir: "/does/not/matter",
    }),
    { ok: true, skipped: true },
  );
  assert.deepEqual(
    resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: 'npm test; echo "exit=$?"\nexit=0',
      harnessDir: "/does/not/matter",
    }),
    { ok: true, skipped: true },
  );
});

test("(cr-1)★ 2회 주장 + 회차별 영수증 0개 -> 소비 거부(MEASUREMENT_UNAVAILABLE, NOT RED/TESTS_FAILED)", () => {
  withFixtureDir("hyk485-cr1-", (dir) => {
    ensureGitHeadCommit(dir);
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE);
    assert.match(r.reason, /측정 불능/);
  });
});

test("(cr-2)★ HYK-480 1R 실사고의 정확한 형태 재현: 2회 주장 + 회차별 영수증 1개뿐(2회차만 남고 1회차가 덮어써진 모양) -> 소비 거부(MEASUREMENT_UNAVAILABLE)", () => {
  withFixtureDir("hyk485-cr2-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE);
    assert.match(r.reason, /only 1 numbered receipt/);
  });
});

test("(cr-3) 2회 주장 + 회차별 영수증 2개, 그중 하나 runner_exit != 0 -> 소비 거부(RED)", () => {
  withFixtureDir("hyk485-cr3-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, {
        runner_exit: 1,
        fail: 1,
        finished_at: "2026-09-01 06:09:00 KST",
      }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.RED);
  });
});

test("(cr-4) 2회 주장 + 회차별 영수증 2개, 그중 하나 head_commit 낡음 -> 소비 거부(STALE)", () => {
  withFixtureDir("hyk485-cr4-", (dir) => {
    const oldSha = ensureGitHeadCommit(dir);
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "moved on"], {
      cwd: dir,
    });
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(oldSha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.STALE);
  });
});

test("(cr-5) 2회 주장 + 회차별 영수증 2개, finished_at 서로 같음(같은 실행을 두 번 셈한 모양) -> 소비 거부(INVALID)", () => {
  withFixtureDir("hyk485-cr5-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    const same = "2026-09-01 06:09:00 KST";
    writeNumberedReceipt(dir, 1, baseReceipt(sha, { finished_at: same }));
    writeNumberedReceipt(dir, 2, baseReceipt(sha, { finished_at: same }));
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.INVALID);
    assert.match(r.reason, /same finished_at/);
  });
});

test("(cr-6) 2회 주장 + 회차별 영수증 2개, 그중 하나 runner_status=MEASUREMENT_UNAVAILABLE_OOM -> 소비 거부(MEASUREMENT_UNAVAILABLE, RED 아님)", () => {
  withFixtureDir("hyk485-cr6-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, {
        runner_exit: 1,
        runner_status: "MEASUREMENT_UNAVAILABLE_OOM",
        finished_at: "2026-09-01 06:09:00 KST",
      }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE);
  });
});

test("(cr-ok)★ 정상 경로: 2회 주장 + 회차별 영수증 2개 -- finished_at 서로 다름 · head_commit 동일 · 둘 다 fail 0 -> 정상 소비 성공", () => {
  withFixtureDir("hyk485-cr-ok-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, true, `expected clean pass: ${r.reason}`);
  });
});

test("(cr-pipeline)★ HYK-480 1R 실사고 재발 방지, checkRelayHandshake 전체 파이프라인: 2회 러너를 주장하는 라운드에서 회차별 영수증이 1개(2회차)뿐이면 -- «2회 초록»으로 조용히 통과하지 않고 MEASUREMENT_UNAVAILABLE로 거부된다", () => {
  withFixtureDir("hyk485-cr-pipeline-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: TWO_RUN_CLAIM_BODY });
    writeReceipt(dir, baseReceipt(sha)); // "latest" -- 2회차 값 그대로 남는다.
    writeNumberedReceipt(dir, 2, baseReceipt(sha)); // 1회차 사본은 없다(실사고 재현).
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(
      result.code,
      RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE,
    );
  });
});

test("(cr-pipeline-ok) checkRelayHandshake 전체 파이프라인: 2회 러너를 주장하고 회차별 영수증 2개가 모두 갖춰지면 정상 소비된다", () => {
  withFixtureDir("hyk485-cr-pipeline-ok-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: TWO_RUN_CLAIM_BODY });
    writeReceipt(dir, baseReceipt(sha));
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, true, `expected clean pass: ${result.reason}`);
  });
});

test("(cr-e1)★ 되돌림 변이: consecutiveRunnerReceiptsVerdict 결선 자체를 제거하면 -- (cr-pipeline)의 HYK-480 재현 표본이 다시 통과한다(RED, load-bearing 증명)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  const target =
    "\n  // HYK-485 §2-2: runnerReceiptVerdict와 같은 자리 원칙(§4 무회귀) -- 같은\n  // resultContent/harnessDir을 넘긴다. 0/1회 주장 라운드는 skip으로 빠져\n  // 나가 이 축이 존재하기 전과 완전히 동일하게 움직인다(과차단 금지).\n  const consecutiveRunnerReceiptsVerdict =\n    resolveConsecutiveRunnerReceiptsVerdict({\n      resultContent,\n      harnessDir,\n      requiredRuns: runnerContractActivation.requiredRuns,\n      contractDirective: runnerContractActivation.directive,\n    });\n  if (!consecutiveRunnerReceiptsVerdict.ok)\n    return consecutiveRunnerReceiptsVerdict;\n";
  assertExactlyOneMatch(src, target, "consecutive runner receipt wiring block");
  const mutated = src.replace(target, "");

  await withFixtureDirAsync("hyk485-mut-cr-e1-", async (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: TWO_RUN_CLAIM_BODY });
    writeReceipt(dir, baseReceipt(sha));
    writeNumberedReceipt(dir, 2, baseReceipt(sha)); // 1회차 사본 없음.
    const { mod, mutDir } = await importMutatedRelayHandshake(mutated, "cr-e1");
    try {
      const result = mod.checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: FIXED_NOW_MS,
      });
      assert.equal(
        result.ok,
        true,
        "RED: with the wiring removed, a 2-run claim backed by only 1 numbered receipt is wrongly consumed as success",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

// ===========================================================================
// HYK-485 §2-2 2R (검토 P1-2, rounds/REVIEW-r1.md): 발동 조건이 «워커가
// 결과 파일에 무엇을 적었는가»(claimCount)에만 달려 있으면, 옛 idiom을
// 요구하지 않는 실행선을 쓰는 라운드(이 라운드 자신의 coder-task.md §5가
// 정확히 그 형태)에서 회차별 영수증이 실제로 2개 있어도 이 축이 «한 번도
// 발동하지 않는다»(검토 재현: countRunnerExitClaims(.harness/coder.md) = 0).
// 발동 조건에 "이 라운드의 실제 HEAD와 head_commit이 일치하는 회차별
// 영수증이 2개 이상 실물로 있는가"를 OR로 더해 고친다.
// ===========================================================================

test("(cr-machine-1)★ P1-2 재현 그 자체: 산문 주장 0회(옛 idiom 없음) + 회차별 영수증 2개가 실물로(실제 HEAD와 일치) 존재 -> 더 이상 skip되지 않고 실제로 대조한다(기계 산출물 축)", () => {
  withFixtureDir("hyk485-cr-machine-1-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: "verdict: approved -- no 'exit=' idiom anywhere",
      harnessDir: dir,
    });
    assert.equal(countRunnerExitClaims("verdict: approved"), 0);
    assert.equal(
      r.ok,
      true,
      `expected the machine-evidence leg alone to trigger a real (passing) verdict, not a skip: ${JSON.stringify(r)}`,
    );
    assert.notEqual(r.skipped, true);
  });
});

test("(cr-machine-2)★ 같은 조건, 그중 하나 runner_exit != 0 -> 산문 주장이 전혀 없어도 실물 영수증만으로 RED 거부된다(산문에 기대지 않는다는 증명)", () => {
  withFixtureDir("hyk485-cr-machine-2-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, {
        runner_exit: 1,
        fail: 1,
        finished_at: "2026-09-01 06:09:00 KST",
      }),
    );
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: "verdict: approved",
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.RED);
  });
});

test("(cr-machine-skip)★ 검토 P2-3 과발동 방지: 산문 주장 0/1회 + 실제 HEAD와 일치하는 영수증도 0/1개뿐 -> 여전히 skip(러너와 무관한 라운드를 막지 않는다)", () => {
  withFixtureDir("hyk485-cr-machine-skip-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    // 일치하는 영수증 0개: 디렉터리 자체는 실재하지만 회차별 파일이 없다.
    assert.deepEqual(
      resolveConsecutiveRunnerReceiptsVerdict({
        resultContent: "verdict: approved",
        harnessDir: dir,
      }),
      { ok: true, skipped: true },
    );
    // 일치하는 영수증 1개뿐 -- 아직 "2개 이상"이 아니므로 여전히 skip.
    writeNumberedReceipt(dir, 1, baseReceipt(sha));
    assert.deepEqual(
      resolveConsecutiveRunnerReceiptsVerdict({
        resultContent: "verdict: approved",
        harnessDir: dir,
      }),
      { ok: true, skipped: true },
    );
  });
});

test("(cr-machine-skip-stale)★ 검토 P2-3 과발동 방지, 핵심 시나리오: 다른(낡은) 커밋의 회차별 영수증이 2개 이상 남아 있어도 -- 이번 라운드의 실제 HEAD와 일치하지 않으면 여전히 skip(러너와 무관한 미래 라운드가 이전 라운드의 잔재 때문에 막히지 않는다)", () => {
  withFixtureDir("hyk485-cr-machine-skip-stale-", (dir) => {
    const oldSha = ensureGitHeadCommit(dir);
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "moved on"], {
      cwd: dir,
    });
    // 이전 라운드(oldSha)가 남긴 회차별 영수증 2개 -- 이번 라운드는 손대지
    // 않았다(러너를 다시 돌리지 않은 라운드를 흉내낸다).
    writeNumberedReceipt(dir, 1, baseReceipt(oldSha));
    writeNumberedReceipt(dir, 2, baseReceipt(oldSha));
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: "verdict: approved",
      harnessDir: dir,
    });
    assert.deepEqual(r, { ok: true, skipped: true });
  });
});

test("(cr-p2-1)★ 검토 P2-1: 회차별 영수증 자리 중 하나가 0바이트 자리표시자(allocateRunSlot 자신의 예약, 강제 종료로 내용이 덮어써지지 못함) -> INVALID가 아니라 MEASUREMENT_UNAVAILABLE", () => {
  withFixtureDir("hyk485-cr-p2-1-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(dir, 1, baseReceipt(sha));
    writeFileSync(join(dir, `${RUNNER_RECEIPT_RUN_PREFIX}2.json`), "", "utf8");
    const r = resolveConsecutiveRunnerReceiptsVerdict({
      resultContent: TWO_RUN_CLAIM_BODY,
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE);
    assert.doesNotMatch(r.reason, /not valid JSON/);
    assert.match(r.reason, /empty placeholder/);
  });
});

test("(cr-machine-e1)★ 되돌림 변이: 실물 축(matchingReceiptCount)을 되돌려 발동 조건을 claimCount만으로 되돌리면 -- (cr-machine-1)의 P1-2 재현 표본이 다시 skip으로 접힌다(RED, load-bearing 증명)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  const target =
    '  const claimCount = countRunnerExitClaims(resultContent);\n  const matchingReceiptCount = actualHead.ok\n    ? countCurrentHeadNumberedReceipts(harnessDir, actualHead.sha)\n    : 0;\n  // HYK-425 §2 item2/item3: "요구 회차 = max(계약 N, 주장 개수)" -- `none`/\n  // 계약 줄 없음(requiredRuns=0)에서는 effectiveRequired === claimCount라\n  // 아래 skip 판정이 이 축이 생기기 전과 바이트 하나도 다르지 않다(무회귀).\n  // `full-1x`(requiredRuns=1)는 여기서 effectiveRequired를 최대 1로만\n  // 끌어올리므로 claimCount가 0이어도 이 축(2회 연속)은 계속 skip된다 --\n  // 2회 연속 요구는 `full-2x`에서만 켜진다(§2 item2 "full-2x 이면 ... 회차\n  // 영수증 검사를 요구한다").\n  const effectiveRequired = Math.max(requiredRuns, claimCount);\n  if (effectiveRequired < 2 && matchingReceiptCount < 2) {\n    return { ok: true, skipped: true };\n  }';
  assertExactlyOneMatch(src, target, "consecutive gate trigger condition");
  const mutated = src.replace(
    target,
    "  const claimCount = countRunnerExitClaims(resultContent);\n  if (claimCount < 2) {\n    return { ok: true, skipped: true };\n  }",
  );

  await withFixtureDirAsync("hyk485-mut-cr-machine-e1-", async (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeNumberedReceipt(
      dir,
      1,
      baseReceipt(sha, { finished_at: "2026-09-01 06:08:00 KST" }),
    );
    writeNumberedReceipt(
      dir,
      2,
      baseReceipt(sha, { finished_at: "2026-09-01 06:09:00 KST" }),
    );
    const { mod, mutDir } = await importMutatedRelayHandshake(
      mutated,
      "cr-machine-e1",
    );
    try {
      const r = mod.resolveConsecutiveRunnerReceiptsVerdict({
        resultContent: "verdict: approved -- no 'exit=' idiom anywhere",
        harnessDir: dir,
      });
      assert.equal(
        r.skipped,
        true,
        "RED: with the trigger reverted to claimCount-only, real 2-receipt machine evidence is wrongly skipped again (the exact P1-2 reproduction)",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

// ===========================================================================
// HYK-477 §2-4: runner_status 소비자 -- MEASUREMENT_UNAVAILABLE_OOM은
// runner_exit도 0이 아니므로(classifySpawnOutcome, exitCode:1), 이 검사가
// 없으면 RED(「시험 실패」)로 조용히 접힌다. 이 축은 그 접힘을 막는다.
// ===========================================================================

test("(rs-1)★ resolveRunnerReceiptVerdict 직접 확인: runner_status=MEASUREMENT_UNAVAILABLE_OOM인 영수증 -> 소비 거부(MEASUREMENT_UNAVAILABLE, RED 아님)", () => {
  withFixtureDir("hyk477-rs1-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeReceipt(
      dir,
      baseReceipt(sha, {
        schema_version: 2,
        runner_exit: 1,
        runner_status: "MEASUREMENT_UNAVAILABLE_OOM",
        fail: null,
      }),
    );
    const r = resolveRunnerReceiptVerdict({
      resultContent: 'npm test; echo "exit=$?"\nexit=1',
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE);
    assert.notEqual(r.code, RUNNER_RECEIPT_REJECT_REASON.RED);
    assert.match(r.reason, /측정 불능/);
  });
});

test("(rs-2) schema v1 영수증(runner_status 필드 자체가 없음)은 이 새 축의 영향을 받지 않는다(무회귀) -- runner_exit != 0이면 그대로 RED", () => {
  withFixtureDir("hyk477-rs2-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeReceipt(dir, baseReceipt(sha, { runner_exit: 1, fail: 1 })); // v1, no runner_status
    const r = resolveRunnerReceiptVerdict({
      resultContent: 'npm test; echo "exit=$?"\nexit=1',
      harnessDir: dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, RUNNER_RECEIPT_REJECT_REASON.RED);
  });
});

test("(rs-pipeline)★ checkRelayHandshake 전체 파이프라인: runner_status=MEASUREMENT_UNAVAILABLE_OOM -> 거부 문장이 RED('시험 실패' 어휘)가 아니라 '측정 불능'이다", () => {
  withFixtureDir("hyk477-rs-pipeline-", (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=1' });
    writeReceipt(
      dir,
      baseReceipt(sha, {
        schema_version: 2,
        runner_exit: 1,
        runner_status: "MEASUREMENT_UNAVAILABLE_OOM",
        fail: null,
      }),
    );
    const result = checkRelayHandshake({
      role: "coder",
      harnessDir: dir,
      now: FIXED_NOW_MS,
    });
    assert.equal(result.ok, false);
    assert.equal(
      result.code,
      RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE,
    );
    // RED's wording ("the runner itself observed a failed run") must NOT
    // appear -- this is the concrete "다른 문장" §2-4 asks for, not just a
    // different code.
    assert.doesNotMatch(
      result.reason,
      /the runner itself observed a failed run/,
    );
    assert.match(result.reason, /측정 불능/);
  });
});

test("(rs-e1)★ 되돌림 변이: runner_status 검사를 제거하면 -- (rs-1)의 측정 불능 표본이 RED로 (문장이) 접힌다(측정 불능 구별이 load-bearing임을 증명)", async () => {
  const src = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  const target =
    '  // HYK-477 §2-4: runner_status는 schema v2부터 있는 필드다 -- v1 영수증\n  // (필드 자체가 undefined)은 이 비교가 항상 false가 되어 자연히 통과하고\n  // 아래 runner_exit 검사로 넘어간다(무회귀). 이 검사를 runner_exit 검사\n  // "앞"에 두는 순서가 핵심이다: classifySpawnOutcome은\n  // MEASUREMENT_UNAVAILABLE_OOM도 exitCode 1(0이 아님)로 남기므로, 순서가\n  // 바뀌면 이 값이 먼저 RED로 접혀 이 분기에 영영 도달하지 못한다 --\n  // §2-3이 분류기 안에서 고친 바로 그 왜곡이 소비 쪽에서 재발하는 것과\n  // 같은 형태다.\n  if (receipt.runner_status === MEASUREMENT_UNAVAILABLE_OOM_STATUS) {\n    return {\n      ok: false,\n      code: RUNNER_RECEIPT_REJECT_REASON.MEASUREMENT_UNAVAILABLE,\n      reason: `runner receipt gate (HYK-477): runner receipt at ${found.path} reports runner_status=${MEASUREMENT_UNAVAILABLE_OOM_STATUS} -- 측정 불능(measurement unavailable), NOT a test failure: the runner was forcibly killed (OOM/signal) before node --test produced a real result (HYK-467 규율) -- fail-closed all the same (소비는 여전히 거부한다), but reported with a distinct code/문장 so a reader cannot mistake this for "the tests failed"${contractSuffix}`,\n    };\n  }\n';
  assertExactlyOneMatch(
    src,
    target,
    "runner_status MEASUREMENT_UNAVAILABLE check",
  );
  const mutated = src.replace(target, "");

  await withFixtureDirAsync("hyk477-mut-rs-e1-", async (dir) => {
    const sha = ensureGitHeadCommit(dir);
    writeCoderRound(dir, { resultBody: 'npm test; echo "exit=$?"\nexit=1' });
    writeReceipt(
      dir,
      baseReceipt(sha, {
        schema_version: 2,
        runner_exit: 1,
        runner_status: "MEASUREMENT_UNAVAILABLE_OOM",
        fail: null,
      }),
    );
    const { mod, mutDir } = await importMutatedRelayHandshake(mutated, "rs-e1");
    try {
      const result = mod.checkRelayHandshake({
        role: "coder",
        harnessDir: dir,
        now: FIXED_NOW_MS,
      });
      assert.equal(
        result.ok,
        false,
        "still rejected either way (fail-closed 유지)",
      );
      assert.equal(
        result.code,
        RUNNER_RECEIPT_REJECT_REASON.RED,
        "RED: with the runner_status check removed, an OOM receipt collapses into the generic RED code/문장 -- exactly the §2-4 problem this check exists to prevent",
      );
    } finally {
      rmSync(mutDir, { recursive: true, force: true });
    }
  });

  const after = readFileSync(RELAY_HANDSHAKE_PATH, "utf8");
  assert.equal(
    after,
    src,
    "원본 relay-handshake.mjs는 한 바이트도 변경되지 않았다",
  );
});

// ---------------------------------------------------------------------------
// HYK-510 2R 조각 a(판정 2322 §3-3 ④) -- `<임시폴더>/.git` 이 «있어도» 같은 결과(1/1).
// 합성 TMP(env TEMP/TMP/TMPDIR 를 자식에 주입 -- 실제 os.tmpdir() 에는 아무것도 만들지 않는다)
// 의 루트에 진짜 `git init` 저장소 + `.harness/admission-ledger-path.json` 포인터(합성 독
// 원장)를 두고, 자식이 정상 경로 두 칸((rr-ok) · (rr-d))만 돌려 둘 다 초록이고 적대 TMP 에
// 새로 생긴 것이 0 임을 본다.
// ---------------------------------------------------------------------------
test("HYK-510 2R a: 공용 임시 폴더 루트에 진짜 `.git` 저장소 + `.harness` 포인터가 있어도(합성 TMP 주입) 같은 결과 · 적대 TMP 에 새로 생긴 것 0 (1/1)", () => {
  if (process.env.HYK510_HOSTILE_TMP_CHILD === "1") return;
  const hostile = mkdtempSync(join(tmpdir(), "hyk510-hostile-tmp-"));
  try {
    execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: hostile });
    mkdirSync(join(hostile, ".harness"), { recursive: true });
    writeFileSync(
      join(hostile, ".harness", "admission-ledger-path.json"),
      JSON.stringify({ ledgerPath: join(hostile, "poison-ledger.jsonl") }),
      "utf8",
    );
    const before = readdirSync(hostile).sort();
    // 자식은 «새 node --test 실행» -- 부모 러너가 심은 NODE_TEST_CONTEXT 를 물려주면
    // "run() is being called recursively" 로 파일을 건너뛴다.
    const childEnv = {
      ...process.env,
      TEMP: hostile,
      TMP: hostile,
      TMPDIR: hostile,
      HYK510_HOSTILE_TMP_CHILD: "1",
    };
    delete childEnv.NODE_TEST_CONTEXT;
    // 합성 TMP 주입이 «실제로 먹는다»는 증거(HYK-510 2R 2R · 변이 «주입 제거» 를 가르는 줄): 같은
    // env 로 뜬 자식 node 가 보는 os.tmpdir() 이 적대 TMP 다(win32 = TEMP/TMP · POSIX = TMPDIR).
    // 주입이 빠지면 자식 시험은 실제 임시 폴더에서 돌아 아래 «새로 생긴 것 0» 이 공허해진다.
    const tmpProbe = spawnSync(
      process.execPath,
      ["-e", "process.stdout.write(require('node:os').tmpdir())"],
      { encoding: "utf8", env: childEnv },
    );
    assert.equal(
      tmpProbe.stdout,
      hostile,
      "합성 TMP 주입이 자식에 먹지 않았다",
    );
    const r = spawnSync(
      process.execPath,
      [
        "--test",
        "--test-reporter=tap",
        "--test-name-pattern=\\(rr-ok\\)",
        "--test-name-pattern=\\(rr-d\\)",
        fileURLToPath(import.meta.url),
      ],
      { encoding: "utf8", env: childEnv },
    );
    const out = `${r.stdout}\n${r.stderr}`;
    assert.equal(r.status, 0, out);
    // HYK-510 2R 2R(판정 0312 §6-2): 요약 줄 `# tests N` 은 단언하지 않는다 -- 이름 필터로 걸러진
    // 칸을 Node >= 22 는 출력에서 빼고(`# tests 2`) Node 20(CI)은 skip 으로 세어(`# tests <파일
    // 전체 칸 수>`) 판마다 모양이 다르다. 두 판에서 같은 것만 본다: 실행된(SKIP 아닌) `ok` 줄
    // 이름 둘 · `not ok` 0 · `# pass 2` · `# fail 0`.
    const tap = parseTapTopLevel(r.stdout);
    assert.deepEqual(tap.notOk, [], out);
    assert.equal(tap.executedOk.length, 2, out);
    assert.ok(
      tap.executedOk.some((n) => n.includes("(rr-ok)")),
      out,
    );
    assert.ok(
      tap.executedOk.some((n) => n.includes("(rr-d)")),
      out,
    );
    assert.match(r.stdout, /^# pass 2$/m, out);
    assert.match(r.stdout, /^# fail 0$/m, out);
    assert.deepEqual(readdirSync(hostile).sort(), before);
  } finally {
    rmSync(hostile, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// HYK-510 2R 2R(판정 0312 §6-2 · 검토 1R 변이 M4) -- 합성 루트 `.git` 경계 칸(1/1).
// 경계(위 SYNTHETIC_PARENT/.git)를 빼면 프로덕션의 «저장소 루트 찾기»(findGitEntry)가 합성 부모
// «밖»(<TMP>/.git · 조상 `.git`)까지 올라가며 확인한다. «밖에 진짜 `.git` 이 있느냐»는 기계마다
// 달라서 결과(출력)만 봐서는 경계 유무가 가려지지 않는다 -- 그래서 «탐침 자체»를 센다: 자식(합성
// 픽스처의 harnessDir 에서 그림자 관측 CLI 를 실제로 구동)에 `NODE_OPTIONS=--import=<추적기>` 를
// 주어 `.git` 이름으로 끝나는 경로에 대한 existsSync/statSync/lstatSync 호출을 로그로 남기게 하고,
// 전부가 합성 부모 안인지 본다. 경계 있음 = 탐색이 SYNTHETIC_PARENT/.git 에서 멈춤(밖 0) · 경계
// 없음 = 합성 부모 위로 올라감(밖 >= 1 -- 밖에 `.git` 이 없어도 «확인»은 일어난다). 실제 사용자 홈 ·
// TEMP 상위의 `.git` 유무에 결과가 달라지지 않는다. 추적기는 자식 안 fs 호출만 감싼다.
// ---------------------------------------------------------------------------
const GIT_PROBE_TRACER_SOURCE = `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const log = process.env.HYK510_GIT_PROBE_LOG;
if (log) {
  const append = fs.appendFileSync;
  for (const name of ["existsSync", "statSync", "lstatSync"]) {
    const orig = fs[name];
    fs[name] = function (p, ...rest) {
      if (typeof p === "string" && /[\\\\/]\\.git$/.test(p)) append(log, p + "\\n");
      return orig.call(this, p, ...rest);
    };
  }
  syncBuiltinESMExports();
}
`;

test("HYK-510 2R 2R: 합성 부모 `.git` 경계 -- 그림자 관측 CLI 자식의 `.git` 탐침이 합성 부모 안에서 멈춘다(밖 탐침 0) · 경계는 유효하지 않은 gitfile (1/1)", () => {
  const boundary = join(SYNTHETIC_PARENT, ".git");
  assert.equal(statSync(boundary).isFile(), true);
  assert.match(
    readFileSync(boundary, "utf8"),
    /^HYK-510 synthetic repo boundary/,
  );
  withFixtureDir("tbound-", (dir) => {
    const harnessDir = join(dir, ".harness");
    mkdirSync(harnessDir, { recursive: true });
    const log = join(dir, "git-probes.log");
    const env = isolatedChildEnv({
      HYK510_GIT_PROBE_LOG: log,
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --import=data:text/javascript;base64,${Buffer.from(GIT_PROBE_TRACER_SOURCE).toString("base64")}`.trim(),
    });
    const r = spawnSync(
      process.execPath,
      [
        join(HERE, "retirement-auto-author-shadow-cli.mjs"),
        "coder",
        "HYK-510-T",
        harnessDir,
        "2026-09-01 06:10:00 KST",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(r.error, undefined);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    const probes = existsSync(log)
      ? readFileSync(log, "utf8").split("\n").filter(Boolean)
      : [];
    // 추적기가 살아 있다는 증거(없으면 «밖 0» 이 공허하게 참이 된다): 합성 세계 안 탐침 + 경계 확인.
    assert.ok(probes.length >= 1, `추적기 로그가 비었다 -- ${r.stderr}`);
    assert.ok(
      probes.includes(boundary),
      `경계 탐침 없음: ${probes.join(" | ")}`,
    );
    const inside = SYNTHETIC_PARENT + sep;
    assert.deepEqual(
      probes.filter((p) => !p.startsWith(inside)),
      [],
      "합성 부모 밖 `.git` 탐침이 있다 -- `.git` 경계가 빠졌다",
    );
  });
});

// ---------------------------------------------------------------------------
// HYK-510 2R 2R(판정 0312 §6-2) -- 자식 `node --test` TAP 판독을 Node 20 · 22+ 같은 꼴로.
// 최상위 `ok N - 이름` 줄 중 `# SKIP`/`# TODO` 지시어가 붙은 줄(Node 20 이 이름 필터로 걸러진
// 칸을 이렇게 낸다)은 «실행된 칸»에서 뺀다. Node >= 22 는 걸러진 칸을 아예 내지 않으므로 같은
// 답이 된다. 아래 칸이 두 판 모양의 합성 TAP 으로 그 «같은 답»을 직접 가른다(Node 20 실행 0).
// ---------------------------------------------------------------------------
function parseTapTopLevel(stdout) {
  const executedOk = [];
  const notOk = [];
  for (const line of String(stdout).split(/\r?\n/)) {
    const m = /^(not )?ok \d+ - (.*)$/.exec(line);
    if (!m) continue;
    if (m[1]) {
      notOk.push(m[2]);
    } else if (!/ # (?:SKIP|TODO)\b/i.test(m[2])) {
      executedOk.push(m[2]);
    }
  }
  return { executedOk, notOk };
}

test("HYK-510 2R 2R: TAP 판독기는 Node 20 모양(걸러진 칸 `# SKIP`)과 Node 22+ 모양(걸러진 칸 생략)에서 같은 답을 낸다 (1/1)", () => {
  const node22 = [
    "TAP version 13",
    "ok 1 - (rr-ok) 정상 경로",
    "ok 2 - (rr-d) 다른 정상 경로",
    "1..2",
    "# tests 2",
    "# pass 2",
    "# fail 0",
    "# skipped 0",
  ].join("\n");
  const node20 = [
    "TAP version 13",
    "ok 1 - 다른 칸 # SKIP test name does not match pattern",
    "ok 2 - (rr-ok) 정상 경로",
    "ok 3 - 또 다른 칸 # SKIP test name does not match pattern",
    "ok 4 - (rr-d) 다른 정상 경로",
    "1..4",
    "# tests 4",
    "# pass 2",
    "# fail 0",
    "# skipped 2",
  ].join("\n");
  const a = parseTapTopLevel(node22);
  const b = parseTapTopLevel(node20);
  assert.deepEqual(a, b);
  assert.deepEqual(a, {
    executedOk: ["(rr-ok) 정상 경로", "(rr-d) 다른 정상 경로"],
    notOk: [],
  });
  // 빨간 칸은 두 판 모두에서 notOk 로 드러난다.
  assert.deepEqual(parseTapTopLevel("ok 1 - 가\nnot ok 2 - 나\n").notOk, [
    "나",
  ]);
});

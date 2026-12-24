// HYK-519-window-catchup-1 (책임자 판정 2026-12-21 1317 §3 · 통지 1443 나.③ · PM 설계 1R «창 따라잡기») --
// PC 가 24시간 넘게 잔 뒤 깬 첫 회차가 GitHub 목록 세 개를 «마지막으로 덮인 끝» 부터 읽어 잔 구간의 구멍을 0 으로 만든다.
//   · 덮지 못한 구간(한 쪽 100건 꽉 참 · 조회 실패 · 앞 줄 없음 · 깬 회차 0)은 지금처럼 «끊김» -- 새 끊김 칸 · 새 문면 0.
//   · 가드 1조건: 하루 통째로 잔 날의 GitHub 구멍은 «깬 날 GitHub 칸이 수일 때만» 0 으로 센다(없으면 따라잡기 실패가 건너뜀으로 접힌다).
//   · 평일(앞 날 마지막 회차와의 공백 ≤ 24시간) 입력은 조회 주소 · 보고서 · 일별 줄 · 상태가 옛 판과 바이트가 같다. 새 수집 0 · 호출 수 무변 · 2쪽 0.
//
// ⛔헛시험 금지: 프로덕션 export(githubCatchUpPlan · lastDailyLineTickAtMs · restTodayBoundary · computeMachineScope · collectGithubHumanActions ·
// runPartialCountOnce · rolloverDailyState · recordDailyTick · runPartialCountStep)를 직접 구동한다 -- 사본 import 0.
// 기대값은 이 파일 안에서 손으로 적은 값(구멍 분 · 끊김/건너뜀 문면 · 조회 주소의 since 문자열 · 수)이다 -- 기대값을 프로덕션 함수로 만들지 않는다.
// ⛔실제 GitHub 호출 0 · 실제 관제실 watch 폴더 읽기 · 쓰기 0 -- 전부 주입한 합성 응답 · mkdtemp 합성 저장소 · 합성 watch 폴더.
// ⛔실행 환경 무관: 시각은 전부 «+09:00» 명시 Date.parse(KST) -- 로컬 시각 생성자 · 로컬 접근자 · toLocale* 0 · 새 칸은 시계를 인자로 받는다(실제 시계 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import * as core from "./partial-count-core.mjs";
import * as report from "./partial-count-report.mjs";
import * as watchRun from "./watch-run.mjs";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TICK = 15 * MIN;
const kst = (day, hms) => Date.parse(`${day}T${hms}+09:00`);

const REPO = "example/fixture";
const ALLOWLIST_PATH = "scripts/supervisor/approver-allowlist.json";
const BOTS_PATH = "scripts/supervisor/github-bot-accounts.json";
const CONFIG_PATH = "scripts/supervisor/partial-count-machine-scope.json";
const HUMAN = "human-fixture";
const KEYS = ["closedPrs", "issueComments", "reviewComments"];

// 시험 날짜 -- D = 마지막으로 일한 날(금) · D1 = 줄 없는 잔 날 · D2 = 깬 날.
const D0 = "2026-12-17";
const D = "2026-12-18";
const D1 = "2026-12-19";
const D2 = "2026-12-20";
const D3 = "2026-12-21";

const cleanups = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(d);
  return d;
}
test.after(() => {
  for (const d of cleanups) fs.rmSync(d, { recursive: true, force: true });
});

function git(cwd, args) {
  return execFileSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_CONFIG_SYSTEM: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_AUTHOR_NAME: "fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.com",
      GIT_COMMITTER_NAME: "fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.com",
    },
  }).trim();
}

// 합성 저장소 -- origin/master 에 허용 목록 · 봇 목록 · 설정 v4(쉼 켬)가 있다. 한 번만 만든다(git 호출은 캐시).
let sharedRepo = null;
function repoOf() {
  if (sharedRepo) return sharedRepo;
  const dir = tmpDir("nc-catchup-repo-");
  git(dir, ["init", "-q"]);
  fs.mkdirSync(path.join(dir, "scripts", "supervisor"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ALLOWLIST_PATH),
    JSON.stringify({
      schema_version: "approver-allowlist/v1",
      repo: REPO,
      approvers: [{ login: "approver-fixture", id: 1 }],
    }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, BOTS_PATH),
    JSON.stringify({
      schema_version: "github-bot-accounts/v1",
      bots: [{ login: "bot-fixture" }],
    }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, CONFIG_PATH),
    JSON.stringify({
      schema_version: "partial-count-machine-scope/v4",
      observationDays: 7,
      minDeliveredPerDay: 3,
      lastTickCutoffKst: "23:15",
      criterionChangedOn: "2026-11-01",
      lowDayHandling: "skip",
      lowDayHandlingChangedOn: "2026-11-10",
      restAfterWrapUp: true,
      restAfterWrapUpFrom: "2026-12-10",
      restMaxAwakeMinutes: 20,
    }),
    "utf8",
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "root"]);
  git(dir, ["remote", "add", "origin", `https://github.com/${REPO}.git`]);
  git(dir, ["update-ref", "refs/remotes/origin/master", "HEAD"]);
  const real = report.createProcessGitPort(dir);
  const cache = new Map();
  sharedRepo = {
    dir,
    git: {
      run(args) {
        const k = args.join("\u0000");
        if (!cache.has(k)) cache.set(k, real.run(args));
        return cache.get(k);
      },
    },
  };
  return sharedRepo;
}

// ---- 합성 GitHub 응답(책임자 실측 칸 목록만 · 본문 칸 0) -------------------------------------------------------------------------
const iso = (ms) => new Date(ms).toISOString();
const ok200 = (json) => ({ ok: true, status: 200, json, linkHeader: null });
const FAIL404 = { ok: false, status: 404, json: null, linkHeader: null };
const RATE_LIMITED = {
  ok: false,
  status: 429,
  json: null,
  linkHeader: null,
  headers: { "retry-after": "60" },
};
const itemOf = (w) => {
  if (w.kind === "closedPr") {
    return {
      id: w.id,
      number: w.id - 4000,
      state: "closed",
      closed_at: iso(w.atMs),
      merged_at: null,
      updated_at: iso(w.atMs),
      user: { login: HUMAN },
    };
  }
  return {
    id: w.id,
    user: { login: HUMAN },
    [w.kind === "issueComment" ? "issue_url" : "pull_request_url"]:
      `https://api.github.com/repos/${REPO}/${w.kind === "issueComment" ? "issues" : "pulls"}/7`,
    created_at: iso(w.atMs),
    updated_at: iso(w.atMs),
  };
};
const KIND_OF = {
  closedPrs: "closedPr",
  issueComments: "issueComment",
  reviewComments: "reviewComment",
};
// 가짜 fetchJson -- 목록 응답은 실제 의미를 흉내낸다(닫힌 PR = 닫힌 시각이 지금 이전인 것 최신순 100건 · 댓글 = since 이후 최신순 100건).
// calls 에 {key, url} 를 쌓는다. failFor(key, nowMs) = "500" | "429" | null.
function worldFetch({ world, nowMs, calls, failFor = () => null }) {
  return async ({ url }) => {
    const p = url.replace(`https://api.github.com/repos/${REPO}`, "");
    const key = /^\/pulls\?/.test(p)
      ? "closedPrs"
      : /^\/issues\/comments\?/.test(p)
        ? "issueComments"
        : /^\/pulls\/comments\?/.test(p)
          ? "reviewComments"
          : null;
    if (key === null) return FAIL404;
    calls.push({ key, url });
    const fail = failFor(key, nowMs);
    if (fail === "500") {
      return { ok: false, status: 500, json: null, linkHeader: null };
    }
    if (fail === "429") return RATE_LIMITED;
    const since = /[?&]since=([^&]+)/.exec(p);
    const sinceMs = since
      ? Date.parse(decodeURIComponent(since[1]))
      : -Infinity;
    return ok200(
      world
        .filter(
          (w) =>
            w.kind === KIND_OF[key] && w.atMs <= nowMs && w.atMs >= sinceMs,
        )
        .sort((a, b) => b.atMs - a.atMs)
        .slice(0, 100)
        .map(itemOf),
    );
  };
}

let seq = 9000;
const ev = (kind, atMs) => ({ kind, atMs, id: (seq += 1) });

// ---- 한 회차씩 돌리는 시뮬레이터(감시 단계 결선과 같은 순서: 마감 → 보고 → 기록) -------------------------------------------------------
let sharedRoot = null;
const quietRoot = () => (sharedRoot ??= tmpDir("nc-catchup-run-"));
// 배달 0건 = 빈 합성 영수증 파일(파일 없음은 «배달 모름» 이라 쉼 판정이 안 된다).
const emptyReceipts = (root) => {
  const file = path.join(root, "none.jsonl");
  fs.writeFileSync(file, "", "utf8");
  return file;
};

async function simulate({
  world,
  ticks,
  catchUp = true,
  evidence = { markers: [], sleeps: [], unreadable: [] },
  failFor,
  state: state0 = null,
  lines: lines0 = [],
}) {
  const repo = repoOf();
  const root = quietRoot();
  let state = state0;
  const lines = [...lines0];
  const out = [];
  for (const t of ticks) {
    const rolled = core.rolloverDailyState({
      state,
      nowMs: t,
      closedDays: new Set(lines.map((l) => l.day)),
    });
    if (rolled.closedLine) lines.push(rolled.closedLine);
    const calls = [];
    const result = await report.runPartialCountOnce({
      now: t,
      repoRoot: repo.dir,
      dispatchReceiptsPath: emptyReceipts(root),
      watchLogPath: path.join(root, "watch.log"),
      extraRepoRoots: [],
      archiveRoot: path.join(root, "archive-missing"),
      allowlistPath: ALLOWLIST_PATH,
      githubBotAccountsPath: BOTS_PATH,
      fetchJson: worldFetch({ world, nowMs: t, calls, failFor }),
      git: repo.git,
      gitWorktreeListExecFn: () => "",
      machineScopeDailyLines: lines,
      machineScopeRest: { today: rolled.state, collect: async () => evidence },
      ...(catchUp ? { githubCatchUpState: rolled.state } : {}),
    });
    state = core.recordDailyTick({
      state: rolled.state,
      nowMs: t,
      tick: result.dailyTick,
      concurrentActive: 0,
    });
    out.push({
      t,
      calls,
      text: result.reportText,
      tick: result.dailyTick,
      state,
      lines: lines.map((l) => ({ ...l })),
    });
  }
  return { out, lines, state };
}

const every = (day, from, to) => {
  const ticks = [];
  for (let t = kst(day, from); t <= kst(day, to); t += TICK) ticks.push(t);
  return ticks;
};
const SCOPE_PREFIX = "기계 계수 범위 기준: ";
const scopeLineOf = (text) =>
  text.split("\n").find((l) => l.startsWith(SCOPE_PREFIX));
const sleptDaysOf = (text) =>
  Number(/ · 잔 날 (\d+)일\(/.exec(scopeLineOf(text))[1]);
const lastBreakOf = (text) =>
  /마지막 끊김 (\S+) (.*?) — /.exec(scopeLineOf(text)).slice(1, 3);

// ---- 잠 시나리오 공통 입력 -------------------------------------------------------------------------------------------------------------
//   12-18(D) 21:15 ~ 22:00 회차 4 번(마지막 회차 22:00) → 12-19(D1) 줄 없음(잠) → 12-20(D2) 04:00 첫 회차(공백 30시간).
//   목록 순번(시각에서만 정해진다 · 손으로 적은 값): 21:15 댓글·리뷰 / 21:30 리뷰·PR / 21:45 PR·댓글 / 22:00 댓글·리뷰
//   → 잠들기 전 마지막으로 덮인 끝 = 닫힌 PR 21:45 · 대화 댓글 22:00 · 리뷰 줄 댓글 22:00.
//   깬 회차 순번: 04:00 댓글·리뷰 / 04:15 리뷰·PR / 04:30 PR·댓글 / 04:45 댓글·리뷰 / 05:00 리뷰·PR.
const PRE_TICKS = every(D, "21:15:00", "22:00:00");
const W1 = kst(D2, "04:00:00");
const W2 = kst(D2, "04:15:00");
const W3 = kst(D2, "04:30:00");
const WAKE_TICKS = [W1, W2, W3];
const LAST_TICK = kst(D, "22:00:00");
// 쉼 증거 -- 표지(12-18 21:10) ∧ 절전(22:05 → 04:55 -> 깸 03:55) ∧ 깨어 있던 토막 5분 · 5분(≤ 20).
const SLEEP_EVIDENCE = {
  markers: [{ day: D, atMs: kst(D, "21:10:00"), name: "marker-d" }],
  sleeps: [{ startMs: kst(D, "22:05:00"), endMs: kst(D2, "03:55:00") }],
  unreadable: [],
  deliveries: [],
};
// 잔 동안(12-19) 사람 손 사건 셋 -- 목록마다 하나. + 잠들기 전(R 앞) 사건 하나(그날 범위 밖이라 깬 날 칸에 안 든다).
const SLEEP_WORLD = () => [
  ev("closedPr", kst(D, "20:00:00")),
  ev("closedPr", kst(D1, "09:00:00")),
  ev("issueComment", kst(D1, "12:00:00")),
  ev("reviewComment", kst(D1, "18:00:00")),
];
const sleepTicks = [...PRE_TICKS, ...WAKE_TICKS];

// ===========================================================================================================================
// 순수 함수 -- githubCatchUpPlan · lastDailyLineTickAtMs · restTodayBoundary
// ===========================================================================================================================
const freshState = (day) => ({
  schema: core.DAILY_STATE_SCHEMA,
  day,
  firstTickAtMs: null,
  lastTickAtMs: null,
  firstWindowStartMs: null,
  ticks: 0,
  gapCount: 0,
  gapTotalMs: 0,
  githubListCover: {
    closedPrs: [[kst(D0, "21:00:00"), kst(D, "21:45:00")]],
    issueComments: [[kst(D0, "21:00:00"), kst(D, "22:00:00")]],
    reviewComments: [[kst(D0, "21:00:00"), kst(D, "22:00:00")]],
  },
});

test("C1 평일 첫 회차(앞 줄 마지막 회차와의 공백 ≤ 24시간) = 그날 범위 시작 R = 지금 - 24시간 · 목록별 따라잡기 없음(null) -- 공백 정확히 24시간도 같다", () => {
  const nowMs = kst(D1, "08:00:00");
  for (const gapMs of [10 * HOUR, 23 * HOUR + 30 * MIN, 24 * HOUR]) {
    const plan = core.githubCatchUpPlan({
      state: freshState(D1),
      lastLineTickAtMs: nowMs - gapMs,
      nowMs,
      windowMs: DAY,
    });
    assert.deepEqual(
      plan,
      { rangeStartMs: kst(D, "08:00:00"), listStartMs: null },
      `공백 ${gapMs / MIN}분`,
    );
  }
});

test("C1 공백이 24시간 + 1ms 가 되는 순간부터 따라잡는다(경계) -- R = 앞 줄 마지막 회차 - 60분", () => {
  const nowMs = kst(D1, "08:00:00");
  const plan = core.githubCatchUpPlan({
    state: freshState(D1),
    lastLineTickAtMs: nowMs - DAY - 1,
    nowMs,
    windowMs: DAY,
  });
  assert.equal(plan.rangeStartMs, nowMs - DAY - 1 - HOUR);
  assert.notEqual(plan.listStartMs, null);
});

test("C2 30시간 잠(마지막 12-18 22:00 · 깸 12-20 04:00) -> R = 12-18 21:00 · 목록별 시작 = 각 목록이 마지막으로 덮은 끝(닫힌 PR 21:45 · 대화 댓글 22:00 · 리뷰 줄 댓글 22:00)", () => {
  const plan = core.githubCatchUpPlan({
    state: freshState(D2),
    lastLineTickAtMs: LAST_TICK,
    nowMs: W1,
    windowMs: DAY,
  });
  assert.equal(plan.rangeStartMs, kst(D, "21:00:00"));
  assert.deepEqual(plan.listStartMs, {
    closedPrs: kst(D, "21:45:00"),
    issueComments: kst(D, "22:00:00"),
    reviewComments: kst(D, "22:00:00"),
  });
});

test("C3 상태에 덮음 구간이 없거나 R 을 품지 못하면(이틀 넘게 잠) 그 목록 시작 = R -- 구간이 R 앞에서 끝나도 같다 · 합쳐진 구간 끝을 쓴다", () => {
  const R = kst(D, "21:00:00");
  const none = core.githubCatchUpPlan({
    state: { ...freshState(D2), githubListCover: undefined },
    lastLineTickAtMs: LAST_TICK,
    nowMs: W1,
    windowMs: DAY,
  });
  assert.deepEqual(none.listStartMs, {
    closedPrs: R,
    issueComments: R,
    reviewComments: R,
  });
  const before = core.githubCatchUpPlan({
    state: {
      ...freshState(D2),
      githubListCover: {
        closedPrs: [[kst(D0, "00:00:00"), kst(D, "20:00:00")]],
        issueComments: [[kst(D, "21:30:00"), kst(D, "22:00:00")]],
        reviewComments: [
          [kst(D0, "00:00:00"), kst(D, "21:10:00")],
          [kst(D, "21:05:00"), kst(D, "21:50:00")],
        ],
      },
    },
    lastLineTickAtMs: LAST_TICK,
    nowMs: W1,
    windowMs: DAY,
  });
  assert.deepEqual(before.listStartMs, {
    closedPrs: R,
    issueComments: R,
    reviewComments: kst(D, "21:50:00"),
  });
});

test("C3 같은 날 이어지는 회차(상태 회차 > 0) -- 따라잡은 날이면 R = 상태 firstWindowStartMs · 아직 못 덮은 목록만 옛 끝에서 · 따라잡은 목록은 지금 - 24시간 · 평일 날(창 표기 = 첫 회차 - 24시간)이면 따라잡기 없음", () => {
  const nowMs = kst(D2, "04:30:00");
  const caughtUp = {
    ...freshState(D2),
    ticks: 2,
    firstTickAtMs: W1,
    lastTickAtMs: W2,
    firstWindowStartMs: kst(D, "21:00:00"),
    githubListCover: {
      closedPrs: [[kst(D0, "21:00:00"), kst(D, "21:45:00")]],
      issueComments: [[kst(D0, "21:00:00"), kst(D2, "04:00:00")]],
      reviewComments: [[kst(D0, "21:00:00"), kst(D2, "04:15:00")]],
    },
  };
  const plan = core.githubCatchUpPlan({
    state: caughtUp,
    lastLineTickAtMs: LAST_TICK,
    nowMs,
    windowMs: DAY,
  });
  assert.equal(plan.rangeStartMs, kst(D, "21:00:00"));
  assert.deepEqual(plan.listStartMs, {
    closedPrs: kst(D, "21:45:00"),
    issueComments: kst(D1, "04:30:00"),
    reviewComments: kst(D1, "04:30:00"),
  });
  const weekday = core.githubCatchUpPlan({
    state: { ...caughtUp, firstWindowStartMs: W1 - DAY },
    lastLineTickAtMs: LAST_TICK,
    nowMs,
    windowMs: DAY,
  });
  assert.deepEqual(weekday, {
    rangeStartMs: nowMs - DAY,
    listStartMs: null,
  });
});

test("C3 입력이 없거나 오늘 상태가 아니면 따라잡기 없음 -- 앞 줄 없음(F3) · 상태 null · 어제 상태(줄 쓰기 실패) · 앞 줄 시각이 숫자가 아님", () => {
  const nowMs = W1;
  const plain = { rangeStartMs: nowMs - DAY, listStartMs: null };
  for (const [name, input] of [
    ["앞 줄 없음", { state: freshState(D2), lastLineTickAtMs: null }],
    ["앞 줄 시각 숫자 아님", { state: freshState(D2), lastLineTickAtMs: "x" }],
    ["상태 null", { state: null, lastLineTickAtMs: LAST_TICK }],
    ["상태 없음", { state: undefined, lastLineTickAtMs: LAST_TICK }],
    ["어제 상태", { state: freshState(D1), lastLineTickAtMs: LAST_TICK }],
    [
      "모양 깨진 상태",
      { state: { day: D2, ticks: "x" }, lastLineTickAtMs: LAST_TICK },
    ],
  ]) {
    assert.deepEqual(
      core.githubCatchUpPlan({ ...input, nowMs, windowMs: DAY }),
      plain,
      name,
    );
  }
  assert.deepEqual(
    core.githubCatchUpPlan({
      state: freshState(D2),
      lastLineTickAtMs: LAST_TICK,
      nowMs: NaN,
      windowMs: DAY,
    }).listStartMs,
    null,
    "시계 모름",
  );
});

test("lastDailyLineTickAtMs: 오늘 앞 날 줄들의 마지막 회차 중 가장 늦은 값 · 오늘 줄 · 마지막 회차 없는 줄 · 다른 스키마는 무시 · 줄 없음 = null", () => {
  const line = (day, lastTickAtMs, over = {}) => ({
    schema: core.DAILY_SCHEMA,
    day,
    lastTickAtMs,
    ...over,
  });
  const nowMs = kst(D2, "04:00:00");
  assert.equal(
    core.lastDailyLineTickAtMs({
      lines: [
        line(D0, kst(D0, "23:00:00")),
        line(D, kst(D, "22:00:00")),
        line(D2, kst(D2, "03:00:00")),
        line("2026-12-16", null),
        line("2026-12-15", kst("2026-12-15", "10:00:00"), { schema: "x/v0" }),
      ],
      nowMs,
    }),
    kst(D, "22:00:00"),
  );
  for (const lines of [[], null, undefined, "x", [null, 3]]) {
    assert.equal(core.lastDailyLineTickAtMs({ lines, nowMs }), null);
  }
  assert.equal(
    core.lastDailyLineTickAtMs({ lines: [line(D, 1)], nowMs: NaN }),
    null,
  );
});

test("restTodayBoundary 새 칸: 오늘 첫 회차 전(회차 0)이면 창 시작 = 따라잡은 R(없으면 지금 - 창) · GitHub 칸 «모름» · 회차 > 0 이면 오늘 칸이 수일 때만 githubKnown", () => {
  const windowMs = DAY;
  const zero = core.restTodayBoundary({
    state: { day: D2, ticks: 0 },
    nowMs: W1,
    windowMs,
    rangeStartMs: kst(D, "21:00:00"),
  });
  assert.deepEqual(zero, {
    firstTickAtMs: W1,
    windowStartMs: kst(D, "21:00:00"),
  });
  assert.equal(
    core.restTodayBoundary({
      state: { day: D2, ticks: 0 },
      nowMs: W1,
      windowMs,
    }).windowStartMs,
    W1 - DAY,
    "R 를 안 주면 옛 값",
  );
  const base = {
    day: D2,
    ticks: 3,
    firstTickAtMs: W1,
    firstWindowStartMs: kst(D, "21:00:00"),
  };
  for (const [cell, known] of [
    [3, true],
    [0, true],
    [null, false],
    [undefined, false],
    ["x", false],
    [-1, false],
  ]) {
    const b = core.restTodayBoundary({
      state: { ...base, githubHumanActions: cell },
      nowMs: W3,
      windowMs,
    });
    assert.equal(b.githubKnown === true, known, String(cell));
    assert.equal(b.windowStartMs, kst(D, "21:00:00"));
  }
});

// ===========================================================================================================================
// 가드 · 구멍 0 판정(허용 판정 세 칸) -- computeMachineScope 직접 구동 · 하루 통째로 잔 날
// ===========================================================================================================================
const CFG = {
  observationDays: 7,
  minDeliveredPerDay: 3,
  lastTickCutoffKst: "23:15",
  criterionChangedOn: "2026-11-01",
  lowDayHandling: "skip",
  lowDayHandlingChangedOn: "2026-11-10",
};
const dayLine = (day, first, last, over = {}) => ({
  schema: core.DAILY_SCHEMA,
  day,
  windowStartMs: kst(day, first) - DAY,
  windowEndMs: kst(day, last),
  closedAtMs: kst(day, last) + HOUR,
  firstTickAtMs: kst(day, first),
  lastTickAtMs: kst(day, last),
  ticks: 50,
  lnConfirmed: 0,
  lnUnchecked: 0,
  collectorFails: [],
  coverageGaps: { count: 0, totalMs: 0 },
  concurrentTracksMax: 2,
  delivered: 7,
  uncountedExampleIds: [],
  permissionHumanAnswers: 0,
  permissionUndecidable: 0,
  githubHumanActions: 0,
  ...over,
});
const scopeWith = (today, { lines, nowMs = W1 } = {}) =>
  core.computeMachineScope({
    lines: lines ?? [dayLine(D, "00:00:00", "22:00:00")],
    nowMs,
    ...CFG,
    rest: {
      fromDay: "2026-12-10",
      maxAwakeMinutes: 20,
      evidence: SLEEP_EVIDENCE,
      today,
    },
  });
const HOLE_UNREADABLE = ["잔 동안 GitHub 창 구멍 판독 불가"];

test("C8 가드: 구멍 ≤ 0 이어도 깬 날 GitHub 칸이 «수» 일 때만 건너뜀(잔 날) -- 칸 모름(없음 · null · 수 아님) = 끊김 «판독 불가» · 새 문면 0", () => {
  const known = scopeWith({
    firstTickAtMs: W1,
    windowStartMs: kst(D, "21:00:00"),
    githubKnown: true,
  });
  assert.equal(known.sleptDays, 1);
  assert.equal(
    known.lastBreak.day,
    D,
    "잔 날을 지나 그 앞 날(줄 있음)에서 끊김",
  );
  for (const over of [{}, { githubKnown: false }, { githubKnown: "yes" }]) {
    const unknown = scopeWith({
      firstTickAtMs: W1,
      windowStartMs: kst(D, "21:00:00"),
      ...over,
    });
    assert.equal(unknown.sleptDays, 0, JSON.stringify(over));
    assert.equal(unknown.lastBreak.day, D1);
    assert.deepEqual(unknown.lastBreak.reasons, HOLE_UNREADABLE);
  }
});

test("C8 가드는 구멍이 있는 날을 «판독 불가» 로 바꾸지 않는다 -- 구멍 > 0 이면 칸이 수여도 옛 문면(구멍 N시간 M분) · 창 시작을 모르면 옛 «판독 불가»", () => {
  const hole = scopeWith({
    firstTickAtMs: W1,
    windowStartMs: kst(D, "22:00:00") + 40 * MIN,
    githubKnown: true,
  });
  assert.deepEqual(hole.lastBreak.reasons, ["잔 동안 GitHub 창 구멍 40분"]);
  const hole2 = scopeWith({
    firstTickAtMs: W1,
    windowStartMs: kst(D1, "04:00:00"),
    githubKnown: false,
  });
  assert.deepEqual(hole2.lastBreak.reasons, [
    "잔 동안 GitHub 창 구멍 6시간 0분",
  ]);
  const noStart = scopeWith({
    firstTickAtMs: W1,
    windowStartMs: null,
    githubKnown: true,
  });
  assert.deepEqual(noStart.lastBreak.reasons, HOLE_UNREADABLE);
});

test("C8 다음 경계가 «줄» 이면 그 줄의 GitHub 칸이 수일 때만 건너뜀(0 도 수) -- null · 칸 없음 = 판독 불가 · 줄 쪽 창 시작이 앞 줄을 덮었어도 같다", () => {
  // 12-18 줄 + 12-20 줄(12-19 줄 없음) -- 시계는 12-20 06:00(어제 = 12-19 부터 거슬러 센다 · 12-20 줄 자체는 판정 대상이 아니라 «다음 경계» 로만 읽힌다).
  const prev = dayLine(D, "00:00:00", "22:00:00");
  const sleepers = (nextLine) => ({
    lines: [prev, nextLine],
    nowMs: kst(D2, "06:00:00"),
  });
  const next = (over) =>
    dayLine(D2, "04:00:00", "05:50:00", {
      windowStartMs: kst(D, "21:00:00"),
      ...over,
    });
  for (const cell of [0, 5]) {
    const s = scopeWith(null, sleepers(next({ githubHumanActions: cell })));
    assert.equal(s.sleptDays, 1, `칸 ${cell}`);
  }
  const nullCell = scopeWith(
    null,
    sleepers(next({ githubHumanActions: null })),
  );
  assert.equal(nullCell.sleptDays, 0);
  assert.equal(nullCell.lastBreak.day, D1);
  assert.deepEqual(nullCell.lastBreak.reasons, HOLE_UNREADABLE);
  const noCell = next({});
  delete noCell.githubHumanActions;
  const none = scopeWith(null, sleepers(noCell));
  assert.deepEqual(none.lastBreak.reasons, HOLE_UNREADABLE);
});

// ===========================================================================================================================
// 수집기 직접 -- 목록별 시작(since 손 문자열) · 덮음 구간 · 닫힌 PR 주소 무변 · 입력 없으면 옛 모양
// ===========================================================================================================================
async function collectDirect({ nowMs, listStartMs, world = [], failFor }) {
  const repo = repoOf();
  const calls = [];
  const g = await report.collectGithubHumanActions({
    fetchJson: worldFetch({ world, nowMs, calls, failFor }),
    git: repo.git,
    allowlistPath: ALLOWLIST_PATH,
    botAccountsPath: BOTS_PATH,
    windowStartMs: nowMs - DAY,
    windowEndMs: nowMs,
    budget: 3,
    ...(listStartMs ? { listStartMs } : {}),
  });
  return { g, calls };
}

test("C4 목록별 시작: 댓글 두 목록 since = 그 목록 시작의 ISO 손 문자열 · 닫힌 PR 주소는 무변 · 입력이 없으면 지금 - 24시간 (옛 판과 같은 주소)", async () => {
  const listStartMs = {
    closedPrs: kst(D, "21:45:00"),
    issueComments: kst(D, "22:00:00"),
    reviewComments: kst(D, "21:50:00"),
  };
  const withStarts = await collectDirect({ nowMs: W1, listStartMs });
  const urlOf = (calls, key) => calls.find((c) => c.key === key).url;
  const base = `https://api.github.com/repos/${REPO}`;
  assert.equal(
    urlOf(withStarts.calls, "closedPrs"),
    `${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100`,
  );
  assert.equal(
    urlOf(withStarts.calls, "issueComments"),
    `${base}/issues/comments?since=2026-12-18T13:00:00.000Z&sort=created&direction=desc&per_page=100`,
  );
  assert.equal(
    urlOf(withStarts.calls, "reviewComments"),
    `${base}/pulls/comments?since=2026-12-18T12:50:00.000Z&sort=created&direction=desc&per_page=100`,
  );
  assert.equal(withStarts.calls.length, 3, "호출 수 무변(목록당 1)");
  // 덮음 구간 = 그 목록이 실제로 읽은 [시작, 지금].
  assert.deepEqual(withStarts.g.listCover, {
    closedPrs: { startMs: kst(D, "21:45:00"), endMs: W1 },
    issueComments: { startMs: kst(D, "22:00:00"), endMs: W1 },
    reviewComments: { startMs: kst(D, "21:50:00"), endMs: W1 },
  });
  const plain = await collectDirect({ nowMs: W1 });
  assert.equal(
    urlOf(plain.calls, "issueComments"),
    `${base}/issues/comments?since=2026-12-18T19:00:00.000Z&sort=created&direction=desc&per_page=100`,
    "입력 없음 = 지금 - 24시간 = 12-19 04:00 KST = 12-18 19:00Z",
  );
  assert.deepEqual(plain.g.listCover.issueComments, {
    startMs: W1 - DAY,
    endMs: W1,
  });
});

test("C4 목록별 시작으로 읽으면 그 시작 뒤 사건만 센다 -- 시작 앞 사건은 창 밖 · 지금 - 24시간(12-19 04:00) 앞의 잔 구간 사건도 목록 시작 뒤면 센다", async () => {
  const world = [
    ev("closedPr", kst(D, "21:00:00")),
    ev("closedPr", kst(D1, "01:00:00")),
    ev("closedPr", kst(D1, "09:00:00")),
    ev("issueComment", kst(D1, "02:00:00")),
    ev("issueComment", kst(D1, "12:00:00")),
    ev("reviewComment", kst(D, "21:55:00")),
    ev("reviewComment", kst(D1, "03:00:00")),
    ev("reviewComment", kst(D1, "18:00:00")),
  ];
  const { g } = await collectDirect({
    nowMs: W1,
    world,
    listStartMs: {
      closedPrs: kst(D, "21:45:00"),
      issueComments: kst(D, "22:00:00"),
      reviewComments: kst(D, "22:00:00"),
    },
  });
  assert.equal(g.unmergedClose, 2, "12-18 21:00 PR 는 시작 21:45 앞");
  assert.equal(g.comment, 2);
  assert.equal(
    g.reviewComment,
    2,
    "12-18 21:55 는 시작 22:00 앞(since 로 걸러짐)",
  );
  assert.equal(g.humanTotal, 6);
});

// ===========================================================================================================================
// 종단 -- 30시간 잠 · 따라잡기 성공 = 구멍 0 · 건너뜀(허용 판정 세 칸 · 구멍 0)
// ===========================================================================================================================
test("C5 종단: 30시간 잔 뒤 깬 첫 회차들이 목록 세 개를 마지막으로 덮은 끝부터 읽어 구멍 0 -- 창 표기 = 12-18 21:00 · 깬 날 칸 = 수(잔 동안 사건 셋) · 잔 날 1일(건너뜀) · 구멍 문면 없음", async () => {
  const sim = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: sleepTicks,
    evidence: SLEEP_EVIDENCE,
  });
  const [w1, w2, w3] = sim.out.slice(PRE_TICKS.length);
  // 깬 회차 1: 순번 = 댓글 · 리뷰 -- 둘 다 마지막으로 덮은 끝(12-18 22:00 = 13:00Z)부터.
  assert.deepEqual(
    w1.calls.map((c) => c.url.replace(/^.*?\/(issues|pulls)\//, "$1/")),
    [
      "issues/comments?since=2026-12-18T13:00:00.000Z&sort=created&direction=desc&per_page=100",
      "pulls/comments?since=2026-12-18T13:00:00.000Z&sort=created&direction=desc&per_page=100",
    ],
  );
  assert.equal(w1.state.firstWindowStartMs, kst(D, "21:00:00"), "창 표기 = R");
  // 깬 회차 2: 리뷰(이미 04:00 까지 덮음 → 지금 - 24시간) · 닫힌 PR(마지막 끝 21:45 부터 -- 주소는 무변).
  assert.equal(
    w2.calls[0].url.includes("since=2026-12-18T19:15:00.000Z"),
    true,
    "04:00 까지 덮인 목록은 평소 시작(지금 - 24시간)으로 돌아온다",
  );
  assert.equal(w2.calls.length, 2);
  assert.equal(w3.calls.length, 2, "회차당 호출 수 무변(목록 2)");
  for (const step of [w1, w2, w3]) {
    for (const c of step.calls) assert.equal(/page=2/.test(c.url), false);
  }
  // 깬 날 칸 = 수(잔 동안 사건 셋 -- 잠들기 전 12-18 20:00 PR 는 그날 범위 12-18 21:00 앞이라 안 든다).
  assert.equal(w2.state.githubHumanActions, 3);
  assert.equal(w2.state.githubHumanActionsGap, undefined);
  // 보고: 깬 회차 1 · 2 = 깬 날 칸을 모르는 동안은 끊김(판독 불가 · 1~2 회차 보수 깜빡임) · 3 = 건너뜀.
  assert.equal(sleptDaysOf(w3.text), 1);
  assert.equal(
    scopeLineOf(w3.text).includes("잔 동안 GitHub 창 구멍"),
    false,
    scopeLineOf(w3.text),
  );
  assert.equal(sleptDaysOf(w1.text), 0);
  assert.deepEqual(lastBreakOf(w1.text), [D1, HOLE_UNREADABLE[0]]);
  assert.deepEqual(lastBreakOf(w2.text), [D1, HOLE_UNREADABLE[0]]);
});

test("C6 헛시험 방지 대조: 같은 입력에 따라잡기를 끄면(깬 날 상태 미전달) 깬 날 칸 = null «덮지 못함» · 잔 날 끊김 «구멍 6시간 0분» -- C5 가 우연히 초록이 아님", async () => {
  const sim = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: sleepTicks,
    evidence: SLEEP_EVIDENCE,
    catchUp: false,
  });
  const [w1, w2, w3] = sim.out.slice(PRE_TICKS.length);
  assert.equal(w2.state.firstWindowStartMs, kst(D1, "04:00:00"));
  assert.equal(w3.state.githubHumanActions, null);
  assert.match(w3.state.githubHumanActionsGap, /덮지 못함/);
  for (const step of [w1, w2, w3]) {
    assert.equal(sleptDaysOf(step.text), 0);
    assert.deepEqual(lastBreakOf(step.text), [
      D1,
      "잔 동안 GitHub 창 구멍 6시간 0분",
    ]);
  }
});

test("C7 한 쪽 100건 꽉 참 = 덮지 못함 = 끊김: 대화 댓글이 잔 동안 100건 이상이면 그 목록은 덮음 0 · 깬 날 칸 null «목록 대화 댓글 덮지 못함» · 잔 날 끊김(판독 불가) · 2쪽 0", async () => {
  const burst = Array.from({ length: 105 }, (_, i) =>
    ev("issueComment", kst(D1, "10:00:00") + i * MIN),
  );
  const sim = await simulate({
    world: [...SLEEP_WORLD(), ...burst],
    ticks: sleepTicks,
    evidence: SLEEP_EVIDENCE,
  });
  const steps = sim.out.slice(PRE_TICKS.length);
  const last = steps[steps.length - 1];
  assert.equal(last.state.githubHumanActions, null);
  assert.match(last.state.githubHumanActionsGap, /목록 대화 댓글 덮지 못함/);
  assert.equal(
    /닫힌 PR 덮지 못함|리뷰 줄 댓글 덮지 못함/.test(
      last.state.githubHumanActionsGap,
    ),
    false,
    "꽉 찬 목록만 빈틈",
  );
  for (const step of steps) {
    assert.equal(sleptDaysOf(step.text), 0);
    assert.deepEqual(lastBreakOf(step.text), [D1, HOLE_UNREADABLE[0]]);
    for (const c of step.calls) assert.equal(/page=2/.test(c.url), false);
  }
});

test("C8 가드 종단: 따라잡기가 목록 하나를 못 덮은 채 구멍 식만 0 이 되는 입력(R ≤ 앞 회차) -- 깬 날 칸이 null 인 동안 건너뜀으로 접히지 않는다(접힘 0)", async () => {
  // 대화 댓글 목록이 깬 날 내내 실패(500) -- 창 표기 R 은 앞 회차를 덮지만 깬 날 칸은 null.
  const sim = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: sleepTicks,
    evidence: SLEEP_EVIDENCE,
    failFor: (key, nowMs) =>
      key === "issueComments" && nowMs >= W1 ? "500" : null,
  });
  const steps = sim.out.slice(PRE_TICKS.length);
  const last = steps[steps.length - 1];
  assert.equal(last.state.firstWindowStartMs, kst(D, "21:00:00"));
  assert.equal(last.state.githubHumanActions, null);
  assert.match(last.state.githubHumanActionsGap, /목록 대화 댓글 덮지 못함/);
  assert.equal(sleptDaysOf(last.text), 0);
  assert.deepEqual(lastBreakOf(last.text), [D1, HOLE_UNREADABLE[0]]);
});

test("C9 앞 줄이 없으면(F3 · 일별 줄 못 읽음) 따라잡지 않는다 -- 같은 잠이라도 깬 날 창 = 지금 - 24시간 · 끊김(구멍 6시간 0분) · 새 끊김 칸 0", async () => {
  // 마지막 날 상태만 있고 줄이 없는 입력: 줄을 쓰지 못한 채(skipRecord 꼴) 시작한다.
  const pre = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: PRE_TICKS,
    evidence: SLEEP_EVIDENCE,
  });
  const out = [];
  let state = pre.state;
  for (const t of WAKE_TICKS) {
    const calls = [];
    const rolled = core.rolloverDailyState({
      state,
      nowMs: t,
      closedDays: new Set([D]), // 마감 줄은 이미 있다고 보고 줄 목록에는 넣지 않는다(= 앞 줄을 읽지 못한 입력).
    });
    const result = await report.runPartialCountOnce({
      now: t,
      repoRoot: repoOf().dir,
      dispatchReceiptsPath: emptyReceipts(quietRoot()),
      watchLogPath: path.join(quietRoot(), "watch.log"),
      extraRepoRoots: [],
      archiveRoot: path.join(quietRoot(), "archive-missing"),
      allowlistPath: ALLOWLIST_PATH,
      githubBotAccountsPath: BOTS_PATH,
      fetchJson: worldFetch({ world: SLEEP_WORLD(), nowMs: t, calls }),
      git: repoOf().git,
      gitWorktreeListExecFn: () => "",
      machineScopeDailyLines: [],
      machineScopeRest: {
        today: rolled.state,
        collect: async () => SLEEP_EVIDENCE,
      },
      githubCatchUpState: rolled.state,
    });
    state = core.recordDailyTick({
      state: rolled.state,
      nowMs: t,
      tick: result.dailyTick,
      concurrentActive: 0,
    });
    out.push({ calls, state, text: result.reportText });
  }
  assert.equal(out[2].state.firstWindowStartMs, kst(D1, "04:00:00"));
  assert.equal(
    out[0].calls[0].url.includes("since=2026-12-18T19:00:00.000Z"),
    true,
    "앞 줄 없음 = 평소 시작",
  );
  assert.equal(sleptDaysOf(out[2].text), 0);
});

test("C9 깬 회차 0: 깬 날 첫 회차의 보고 시점에는 깬 날 칸이 아직 없다 -- 첫 회차 보고 = 끊김(판독 불가) · 회차 1 기록 뒤 칸이 수가 되기 전(리스트 하나 못 덮음)에도 끊김", async () => {
  const sim = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: [...PRE_TICKS, W1],
    evidence: SLEEP_EVIDENCE,
  });
  const w1 = sim.out[sim.out.length - 1];
  assert.equal(w1.state.ticks, 1);
  assert.equal(
    w1.state.githubHumanActions,
    null,
    "두 목록만 불러 세 번째가 비었다",
  );
  assert.equal(sleptDaysOf(w1.text), 0);
  assert.deepEqual(lastBreakOf(w1.text), [D1, HOLE_UNREADABLE[0]]);
});

test("C11 F1 다음 날 저절로 풀림: 꽉 찬 날 뒤 다음 날(공백 ≤ 24시간) = 평소 시작으로 돌아온다(따라잡기 없음) · 앞 줄의 깬 날 칸이 null 이라 잔 날은 계속 끊김(앞 줄 쪽 가드)", async () => {
  const burst = Array.from({ length: 105 }, (_, i) =>
    ev("issueComment", kst(D1, "10:00:00") + i * MIN),
  );
  const next = kst(D3, "03:00:00");
  const sim = await simulate({
    world: [...SLEEP_WORLD(), ...burst],
    ticks: [...sleepTicks, next, next + TICK],
    evidence: SLEEP_EVIDENCE,
  });
  const n1 = sim.out[sim.out.length - 2];
  assert.equal(n1.state.firstWindowStartMs, next - DAY, "평소 창 표기");
  for (const c of n1.calls) {
    if (c.key !== "closedPrs") {
      assert.equal(
        c.url.includes(`since=${new Date(next - DAY).toISOString()}`),
        true,
        "다음 날은 지금 - 24시간 부터",
      );
    }
  }
  const closed = sim.lines.find((l) => l.day === D2);
  assert.equal(closed.githubHumanActions, null, "깬 날 줄 = 끊김 그대로");
  assert.match(closed.githubHumanActionsGap, /목록 대화 댓글 덮지 못함/);
  // 이 합성 입력의 깬 날 줄은 수집 실패 · 배달 값 없음 사유가 있어 끊김이라 보고가 잔 날까지 거슬러 가지 않는다 -- 그 날(12-20)에서 끊긴다.
  assert.equal(lastBreakOf(n1.text)[0], D2);
});

test("C12 rate limit 뒤 다음 순번: 첫 회차 첫 목록이 429 면 덮음이 자라지 않아 그 목록의 다음 호출도 같은 시작 -- 따라잡기 없는 채로 R 만 앞당기지 않는다", async () => {
  const sim = await simulate({
    world: [...SLEEP_WORLD()],
    ticks: [...PRE_TICKS, W1, W2, W3],
    evidence: SLEEP_EVIDENCE,
    failFor: (key, nowMs) =>
      key === "issueComments" && nowMs === W1 ? "429" : null,
  });
  const steps = sim.out.slice(PRE_TICKS.length);
  // 깬 회차 1: 대화 댓글 429 → 리뷰는 «rate limit 뒤 중단» (호출 1).
  assert.equal(steps[0].calls.length, 1);
  assert.equal(
    steps[0].calls[0].url.includes("since=2026-12-18T13:00:00.000Z"),
    true,
  );
  // 대화 댓글의 다음 호출(깬 회차 3 · 순번 PR · 댓글) = 같은 시작.
  const again = steps[2].calls.find((c) => c.key === "issueComments");
  assert.equal(again.url.includes("since=2026-12-18T13:00:00.000Z"), true);
  assert.equal(steps[2].state.firstWindowStartMs, kst(D, "21:00:00"));
});

// ===========================================================================================================================
// 평일 바이트 같음(C10) -- 따라잡기 켬 · 끔 두 판의 회차별 조회 주소 · 보고서 · 회차 값 · 상태 · 마감 줄
// ===========================================================================================================================
test("C10 평일 사흘(공백 23시간 30분 · 정확히 24시간 포함): 따라잡기 켬 · 끔 모든 칸이 바이트까지 같다(조회 주소 · 보고서 · 회차 값 · 상태 JSON · 마감 줄)", async () => {
  const world = [
    ev("closedPr", kst("2026-12-14", "08:10:00")),
    ev("issueComment", kst("2026-12-14", "08:20:00")),
    ev("reviewComment", kst("2026-12-15", "08:40:00")),
    ev("issueComment", kst("2026-12-16", "09:10:00")),
  ];
  const ticks = [
    ...every("2026-12-14", "08:00:00", "08:45:00"),
    ...every("2026-12-15", "08:15:00", "09:00:00"), // 앞 날 마지막 08:45 → 23시간 30분
    ...every("2026-12-16", "09:00:00", "09:45:00"), // 앞 날 마지막 09:00 → 정확히 24시간
  ];
  const transcript = (sim) =>
    JSON.stringify(
      sim.out.map((s) => ({
        t: s.t,
        urls: s.calls.map((c) => c.url),
        text: s.text,
        tick: s.tick,
        state: s.state,
        lines: s.lines,
      })),
    );
  const on = await simulate({ world, ticks, catchUp: true });
  const off = await simulate({ world, ticks, catchUp: false });
  assert.equal(on.out.length, 12);
  assert.equal(transcript(on), transcript(off));
  assert.equal(on.lines.length, 2);
  // 첫 회차마다 창 표기 = 지금 - 24시간(옛 판 값).
  assert.equal(
    on.out[4].state.firstWindowStartMs,
    kst("2026-12-14", "08:15:00"),
  );
  assert.equal(
    on.out[8].state.firstWindowStartMs,
    kst("2026-12-15", "09:00:00"),
  );
});

// ===========================================================================================================================
// 감시 단계 결선 -- 오늘 일별 상태를 옵션으로 넘긴다 · 실제 감시 단계 종단(합성 watch 폴더)
// ===========================================================================================================================
function writeWatchDir({ lines, state }) {
  const dir = tmpDir("nc-catchup-watch-");
  fs.writeFileSync(
    path.join(dir, "partial-count-daily.jsonl"),
    lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
    "utf8",
  );
  if (state) {
    fs.writeFileSync(
      path.join(dir, "partial-count-daily-state.json"),
      `${JSON.stringify(state, null, 2)}\n`,
      "utf8",
    );
  }
  return dir;
}

test("결선: 감시 단계가 보고 단계에 githubCatchUpState = 오늘 일별 상태를 넘긴다(그 밖 옵션 키 무변) -- 날이 바뀌면 새 날 상태(회차 0)", async () => {
  const pre = await simulate({
    world: SLEEP_WORLD(),
    ticks: PRE_TICKS,
    evidence: SLEEP_EVIDENCE,
  });
  let captured = null;
  const watchDir = writeWatchDir({ lines: [], state: pre.state });
  await watchRun.runPartialCountStep({
    watchDir,
    now: W1,
    runPartialCountOnceFn: async (options) => {
      captured = options;
      return { reportText: "x\n" };
    },
    options: { marker: "kept" },
  });
  assert.equal(captured.githubCatchUpState.day, D2, "오늘(깬 날) 상태");
  assert.equal(captured.githubCatchUpState.ticks, 0);
  assert.equal(
    captured.githubCatchUpState.githubListCover.issueComments.length > 0,
    true,
    "어제까지의 덮음 구간이 이어받아져 있다",
  );
  assert.equal(captured.marker, "kept");
  assert.deepEqual(
    captured.machineScopeDailyLines.map((l) => l.day),
    [D],
    "방금 마감한 앞 날 줄",
  );
});

test("결선 종단: 실제 감시 단계가 깬 첫 회차를 따라잡는다 -- 앞 날 줄 마지막 회차 12-18 22:00 → 일별 상태 창 표기 12-18 21:00 · 조회 주소 since = 마지막으로 덮은 끝", async () => {
  const pre = await simulate({
    world: SLEEP_WORLD(),
    ticks: PRE_TICKS,
    evidence: SLEEP_EVIDENCE,
  });
  const watchDir = writeWatchDir({ lines: [], state: pre.state });
  const calls = [];
  await watchRun.runPartialCountStep({
    watchDir,
    now: W1,
    options: {
      repoRoot: repoOf().dir,
      dispatchReceiptsPath: emptyReceipts(quietRoot()),
      watchLogPath: path.join(quietRoot(), "watch.log"),
      extraRepoRoots: [],
      archiveRoot: path.join(quietRoot(), "archive-missing"),
      allowlistPath: ALLOWLIST_PATH,
      githubBotAccountsPath: BOTS_PATH,
      fetchJson: worldFetch({ world: SLEEP_WORLD(), nowMs: W1, calls }),
      git: repoOf().git,
      gitWorktreeListExecFn: () => "",
    },
  });
  const written = JSON.parse(
    fs.readFileSync(
      path.join(watchDir, "partial-count-daily-state.json"),
      "utf8",
    ),
  );
  assert.equal(written.day, D2);
  assert.equal(written.firstWindowStartMs, kst(D, "21:00:00"));
  assert.equal(
    calls.some((c) =>
      c.url.includes("since=2026-12-18T13:00:00.000Z&sort=created"),
    ),
    true,
  );
});

// ===========================================================================================================================
// 호출 수 무변 · 새 수집 0 · 실물 설정 무변
// ===========================================================================================================================
test("호출 수 무변: 따라잡는 깬 회차도 회차당 목록 호출 ≤ 2 · 쪽 하나 · 다른 REST 호출 0 -- 평일 회차와 같다", async () => {
  const sim = await simulate({
    world: SLEEP_WORLD(),
    ticks: sleepTicks,
    evidence: SLEEP_EVIDENCE,
  });
  for (const step of sim.out) {
    assert.equal(step.calls.length <= 2, true, `${iso(step.t)}`);
    assert.equal(
      step.calls.every(
        (c) => /per_page=100/.test(c.url) && !/page=2/.test(c.url),
      ),
      true,
    );
  }
  assert.equal(sim.out.at(-1).calls.length, 2);
});

test("목록 키 이름 점검(헛시험 방지): 시험의 세 목록 이름이 프로덕션 GITHUB_LIST_KEYS 와 같다", () => {
  assert.deepEqual([...core.GITHUB_LIST_KEYS], KEYS);
});

// ===========================================================================================================================
// HYK-519-window-catchup-2 (검토 1R P1) -- 약 3일 닿는 잠에서 잔 구간 사건이 깬 날 3일 보존 가지치기에 시각이 지워져 «0(앎)» 으로 접히던 구멍.
//   수리 = 오늘 상태의 사건 시각 보존 하한을 min(지금 - 3일, 그날 범위 시작) 으로 -- 범위 안 사건의 시각은 그날 마감까지 지킨다(평일은 하한 무변).
//   ⛔기대값은 전부 손으로 적은 값(사건 수 · 시각) · 시계는 +09:00 명시 · 합성 응답 · 실제 GitHub 0.
// ===========================================================================================================================
const lineOfDay = (sim, day) => sim.lines.find((l) => l.day === day);

test("C13 금 밤 → 월 같은 3일 닿는 잠: 잔 구간(금 23:00) 대화 댓글이 월 23:45 회차에도 월 줄에 1 로 남는다 -- 월 줄 0 으로 접히지 않는다 · 금 15:00 닫힌 PR 은 범위 앞이라 안 센다", async () => {
  const FRI = "2026-12-18";
  const MON = "2026-12-21";
  const world = [
    ev("closedPr", kst(FRI, "15:00:00")),
    ev("issueComment", kst(FRI, "23:00:00")),
  ];
  const ticks = [
    ...every(FRI, "21:15:00", "22:00:00"), // 금 마지막 회차 22:00
    ...every(MON, "09:00:00", "23:45:00"), // 깸 09:00(공백 59시간) ~ 23:45 15분 간격 -- 금 23:00 + 72시간 = 월 23:00 뒤 회차 포함
    kst("2026-12-22", "00:05:00"), // 날이 바뀌어 월 줄이 마감된다
  ];
  const sim = await simulate({ world, ticks, evidence: SLEEP_EVIDENCE });
  const wake = sim.out.slice(4); // 월 09:00 부터 -- 09:00 = 0 · 23:00 = 56 · 23:45 = 59
  assert.equal(wake.length, 61);
  assert.equal(
    wake[0].state.firstWindowStartMs,
    kst(FRI, "21:00:00"),
    "창 표기 = 금 21:00(R = 마지막 회차 - 60분)",
  );
  // 월 09:15 부터 칸 1(금 23:00 댓글을 R 부터 읽어 셈) -- 월 23:00 이후 회차(월 23:45)에서도 1 이어야 한다(옛: 0).
  assert.equal(wake[1].state.githubHumanActions, 1);
  assert.equal(wake[56].state.githubHumanActions, 1, "월 23:00 회차");
  assert.equal(
    wake[59].state.githubHumanActions,
    1,
    "월 23:45 회차(금 23:00 + 72시간 뒤)",
  );
  assert.equal(wake[59].state.githubHumanActionsGap, undefined);
  // 사건 시각이 상태에 남아 있다(금 23:00 대화 댓글).
  assert.equal(
    Object.values(wake[59].state.githubItemAtMs).includes(kst(FRI, "23:00:00")),
    true,
    "잔 구간 사건의 시각이 3일 보존에 지워지지 않는다",
  );
  // 마감 줄(월) = 1 -- 0(앎)도 null 도 아니다.
  assert.equal(lineOfDay(sim, MON).githubHumanActions, 1);
  assert.equal(lineOfDay(sim, MON).githubHumanActionsGap, undefined);
});

test("C13 72시간 잠(목 21:00 마지막 → 일 21:00 깸): 잔 구간 사건 A(첫날 21:30)는 깬 날 3일 경계(+72시간 = 21:30) 뒤 회차 21:45 에도 남고 · 대조 사건 B(잔 날 10:00)와 함께 마감 2", async () => {
  const DA = "2026-12-14";
  const DB = "2026-12-16";
  const WAKE = "2026-12-17";
  const world = [
    ev("closedPr", kst(DA, "15:00:00")),
    ev("issueComment", kst(DA, "21:30:00")),
    ev("issueComment", kst(DB, "10:00:00")),
  ];
  const ticks = [
    ...every(DA, "20:15:00", "21:00:00"),
    ...every(WAKE, "21:00:00", "21:45:00"), // 깸 21:00 · 21:15 · 21:30 · 21:45
    kst("2026-12-18", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks, evidence: SLEEP_EVIDENCE });
  const wake = sim.out.slice(4);
  assert.equal(wake.length, 5);
  assert.equal(wake[1].state.githubHumanActions, 2, "21:15 -- 사건 A · B");
  assert.equal(
    wake[3].state.githubHumanActions,
    2,
    "21:45 -- A 가 3일 경계 뒤에도 남는다(옛: 1)",
  );
  assert.equal(lineOfDay(sim, WAKE).githubHumanActions, 2);
});

test("C13 대조: 잔 날(10:00)에만 사건이 있는 72시간 잠 = 마감 1 -- 3일 경계 안 사건은 옛 판과 같다", async () => {
  const world = [ev("issueComment", kst("2026-12-16", "10:00:00"))];
  const ticks = [
    ...every("2026-12-14", "20:15:00", "21:00:00"),
    ...every("2026-12-17", "21:00:00", "21:45:00"),
    kst("2026-12-18", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks, evidence: SLEEP_EVIDENCE });
  assert.equal(lineOfDay(sim, "2026-12-17").githubHumanActions, 1);
});

test("C13 순수: 오늘 상태의 사건 시각 보존 하한 = min(지금 - 3일, 그날 범위 시작) -- 범위 안 사건은 3일 뒤에도 지키고 범위 앞 · 평일 상태의 3일 앞 사건은 옛 판대로 버린다", () => {
  const now = kst("2026-12-21", "23:45:00");
  const cover = (startMs) => ({
    closedPrs: [[startMs, now - 15 * MIN]],
    issueComments: [[startMs, now - 15 * MIN]],
    reviewComments: [[startMs, now - 15 * MIN]],
  });
  const tickOf = () => ({
    githubHumanActions: 0,
    githubListCover: Object.fromEntries(
      KEYS.map((k) => [k, { startMs: now - 30 * MIN, endMs: now }]),
    ),
    githubItemAtMs: {},
    confirmedEventIds: [],
    collectorFails: [],
  });
  // (1) 따라잡은 날: 창 표기 = 금 21:00(월 23:45 - 72시간 = 금 23:45 보다 앞).
  const windowStart = kst("2026-12-18", "21:00:00");
  const catchUpState = {
    schema: core.DAILY_STATE_SCHEMA,
    day: "2026-12-21",
    firstTickAtMs: kst("2026-12-21", "09:00:00"),
    lastTickAtMs: now - 15 * MIN,
    firstWindowStartMs: windowStart,
    ticks: 3,
    gapCount: 0,
    gapTotalMs: 0,
    githubListCover: cover(windowStart),
    githubItemAtMs: {
      before: kst("2026-12-18", "20:30:00"), // 범위 시작 앞 -- 버린다
      sleptSpan: kst("2026-12-18", "23:00:00"), // 범위 안 · 지금 - 72시간 앞 -- 지킨다(수리)
      fresh: kst("2026-12-21", "20:00:00"),
    },
  };
  const kept = core.recordDailyTick({
    state: catchUpState,
    nowMs: now,
    tick: tickOf(),
    concurrentActive: 0,
  });
  assert.deepEqual(Object.keys(kept.githubItemAtMs).sort(), [
    "fresh",
    "sleptSpan",
  ]);
  // (2) 평일 상태: 창 표기 = 첫 회차 - 24시간 -> 하한 = 지금 - 3일 그대로(옛 판과 같음).
  const weekdayStart = kst("2026-12-20", "08:00:00");
  const weekdayState = {
    ...catchUpState,
    firstTickAtMs: kst("2026-12-21", "08:00:00"),
    firstWindowStartMs: weekdayStart,
    githubListCover: cover(weekdayStart),
    githubItemAtMs: {
      stale: kst("2026-12-18", "23:00:00"), // 지금 - 72시간(금 23:45) 앞 -- 버린다
      edge: kst("2026-12-18", "23:45:00"), // 정확히 경계 -- 지킨다(옛: ms >= keep)
      fresh: kst("2026-12-21", "20:00:00"),
    },
  };
  const weekday = core.recordDailyTick({
    state: weekdayState,
    nowMs: now,
    tick: tickOf(),
    concurrentActive: 0,
  });
  assert.deepEqual(Object.keys(weekday.githubItemAtMs).sort(), [
    "edge",
    "fresh",
  ]);
});

// ===========================================================================================================================
// HYK-519-window-catchup-3 (검토 2R P2-1 · P2-3) -- 깬 날이 앞 줄 날보다 3달력일 이상 뒤일 때 «앞 줄 마지막 회차 앞 60분 꼬리(R ~ L)» 사건이
//   앞 줄과 깬 날 줄에 두 번 세이던 구멍(앞 줄이 센 식별자 장부 countedEventIds 를 2일만 보존) + 72시간 넘는 공백의 회차 0 갈래.
//   수리 = 마감한 날의 장부를 «그날 범위 시작 R 이 걸친 날» 까지 늘려 넘긴다(평일은 하한 무변).
//   ⛔기대값은 전부 손으로 적은 값(사건 수) · 시계는 +09:00 명시 · 합성 응답 · 실제 GitHub 0.
// ===========================================================================================================================

// 시각 두 개 사이를 15분 간격으로(날을 건너도 된다).
const spanTicks = (fromMs, toMs) => {
  const ticks = [];
  for (let t = fromMs; t <= toMs; t += TICK) ticks.push(t);
  return ticks;
};

test("C14 금 밤 → 월(3달력일): 금 21:30 꼬리 댓글은 금 줄이 이미 센 사건이라 월 줄에 다시 세이지 않는다 -- 월 줄 1(금 23:00 잔 구간) · 2 가 아니다", async () => {
  const FRI = "2026-12-18";
  const MON = "2026-12-21";
  const world = [
    ev("issueComment", kst(FRI, "21:30:00")), // R(21:00) ~ L(22:00) 꼬리 -- 금 줄이 센다
    ev("issueComment", kst(FRI, "23:00:00")), // 마지막 회차 뒤 -- 월 줄만 센다
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-17", "20:00:00"), kst(FRI, "22:00:00")), // 목 20:00 부터 금 22:00 까지 -- 금 줄이 목록 셋을 덮는다
    ...every(MON, "09:00:00", "23:45:00"),
    kst("2026-12-22", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  assert.equal(lineOfDay(sim, FRI).githubHumanActions, 1, "금 줄 = 21:30 하나");
  assert.equal(lineOfDay(sim, MON).githubHumanActions, 1, "월 줄 = 23:00 하나");
  assert.equal(lineOfDay(sim, MON).githubHumanActionsGap, undefined);
});

test("C14 72시간 잠(월 21:00 마지막 → 목 21:00 깸): R 정각(20:00:00) 꼬리 댓글은 월 줄이 센 사건이라 목 줄에 다시 세이지 않는다 -- 목 줄 2(잔 구간 21:00:01 · 21:30) · 월 줄 2(R 1초 앞 PR · R 정각 댓글)", async () => {
  const MON = "2026-12-14";
  const THU = "2026-12-17";
  const world = [
    ev("closedPr", kst(MON, "19:59:59")), // R 1초 앞 -- 월 줄만
    ev("issueComment", kst(MON, "20:00:00")), // R 정각 · L 앞 꼬리 -- 월 줄이 센다 · 목 범위에도 든다
    ev("issueComment", kst(MON, "21:00:01")), // L 1초 뒤 -- 목 줄만
    ev("reviewComment", kst(MON, "21:30:00")), // L 뒤 30분 -- 목 줄만
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-13", "20:00:00"), kst(MON, "21:00:00")),
    ...every(THU, "21:00:00", "23:45:00"),
    kst("2026-12-18", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  assert.equal(lineOfDay(sim, MON).githubHumanActions, 2, "월 줄 = PR · 댓글");
  assert.equal(
    lineOfDay(sim, THU).githubHumanActions,
    2,
    "목 줄 = 21:00:01 · 21:30 (옛: 3)",
  );
  assert.equal(lineOfDay(sim, THU).githubHumanActionsGap, undefined);
});

test("C14 토 22:00 → 화 09:00 깸(공백 59시간 · 깬 날 12:00 까지만 돎): 토 21:30 꼬리 댓글이 화 줄에 다시 세이지 않는다 -- 화 줄 1(일 10:00 잔 구간)", async () => {
  const SAT = "2026-12-05";
  const TUE = "2026-12-08";
  const world = [
    ev("issueComment", kst(SAT, "21:30:00")), // 꼬리 -- 토 줄이 센다
    ev("issueComment", kst("2026-12-06", "10:00:00")), // 잔 구간 -- 화 줄만
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-04", "20:00:00"), kst(SAT, "22:00:00")),
    ...every(TUE, "09:00:00", "12:00:00"),
    kst("2026-12-09", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  assert.equal(lineOfDay(sim, SAT).githubHumanActions, 1, "토 줄 = 21:30");
  assert.equal(
    lineOfDay(sim, TUE).githubHumanActions,
    1,
    "화 줄 = 일 10:00 (옛: 2)",
  );
});

test("C14 꼬리 시작(R)이 앞 날로 걸치는 경우: 금 00:30 마지막 회차 → R = 목 23:30 -- 목 23:35 꼬리 사건 셋(목록마다 하나 · 목 줄 또는 금 줄이 한 번 센 것)이 월 줄에 다시 세이지 않는다 · 월 줄 1(토 10:00 잔 구간)", async () => {
  const THU = "2026-12-17";
  const FRI = "2026-12-18";
  const MON = "2026-12-21";
  // 한 회차는 목록 둘만 부른다 -- 23:35 사건은 목 23:45 회차가 부른 목록이면 목 줄이, 아니면 금 00:00 회차가 부른 목록이면 금 줄이 센다(어느 쪽이든 한 번).
  const world = [
    ev("closedPr", kst(THU, "23:35:00")),
    ev("issueComment", kst(THU, "23:35:00")),
    ev("reviewComment", kst(THU, "23:35:00")),
    ev("issueComment", kst("2026-12-19", "10:00:00")), // 잔 구간 -- 월 줄만
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-16", "20:00:00"), kst(FRI, "00:30:00")), // 목 → 금 자정을 건너 금 00:30 이 마지막
    ...every(MON, "09:00:00", "23:45:00"),
    kst("2026-12-22", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  assert.equal(
    lineOfDay(sim, THU).githubHumanActions +
      lineOfDay(sim, FRI).githubHumanActions,
    3,
    "23:35 사건 셋은 목 줄 · 금 줄에 한 번씩만",
  );
  assert.equal(
    lineOfDay(sim, MON).githubHumanActions,
    1,
    "월 줄 = 토 10:00 (장부가 금 하루만이면 목 꼬리가 다시 세여 1 보다 크다)",
  );
});

test("C14 대조: 공백 2달력일(월 22:30 → 수 04:30 · 30시간)은 장부가 2일 보존 안이라 꼬리 댓글이 두 줄에 겹치지 않는다(수리 전에도 같음)", async () => {
  const world = [
    ev("issueComment", kst("2026-12-14", "22:00:00")),
    ev("issueComment", kst("2026-12-15", "10:00:00")),
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-13", "20:00:00"), kst("2026-12-14", "22:30:00")),
    ...spanTicks(kst("2026-12-16", "04:30:00"), kst("2026-12-16", "23:45:00")),
    kst("2026-12-17", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  assert.equal(
    lineOfDay(sim, "2026-12-14").githubHumanActions,
    1,
    "앞 줄 = 22:00",
  );
  assert.equal(
    lineOfDay(sim, "2026-12-16").githubHumanActions,
    1,
    "깬 날 줄 = 12-15 10:00",
  );
});

test("C14 순수: 마감한 날의 장부 보존 하한 = min(오늘 - 2일, 마지막 회차 - 60분 이 든 날) -- 평일은 옛 하한 · 3달력일 이상은 꼬리 시작일까지 · 회차 없는 상태는 옛 하한", () => {
  const stateOf = (day, lastTickAtMs, counted, ticks = 3) => ({
    schema: core.DAILY_STATE_SCHEMA,
    day,
    firstTickAtMs: ticks > 0 ? lastTickAtMs - HOUR : null,
    lastTickAtMs: ticks > 0 ? lastTickAtMs : null,
    firstWindowStartMs: ticks > 0 ? lastTickAtMs - HOUR - DAY : null,
    ticks,
    gapCount: 0,
    gapTotalMs: 0,
    confirmedEventIds: [],
    eventIdsPartial: false,
    countedEventIds: counted,
  });
  const keysAfter = (state, nowMs) =>
    Object.keys(
      core.rolloverDailyState({ state, nowMs, closedDays: new Set() }).state
        .countedEventIds,
    ).sort();
  // (1) 평일: 12-16 22:00 마지막 → 12-17 09:00 -- 오늘 - 2일 = 12-15 앞(12-14)만 버린다(옛 하한).
  assert.deepEqual(
    keysAfter(
      stateOf("2026-12-16", kst("2026-12-16", "22:00:00"), {
        "2026-12-14": ["gh:a"],
        "2026-12-15": ["gh:b"],
      }),
      kst("2026-12-17", "09:00:00"),
    ),
    ["2026-12-15", "2026-12-16"],
  );
  // (2) 금 22:00 마지막 → 월 09:00 (3달력일) -- 꼬리 시작일 = 금(21:00) · 금 장부는 지킨다(옛: 비었음) · 목 이전은 버린다.
  assert.deepEqual(
    keysAfter(
      stateOf("2026-12-18", kst("2026-12-18", "22:00:00"), {
        "2026-12-16": ["gh:a"],
        "2026-12-17": ["gh:b"],
      }),
      kst("2026-12-21", "09:00:00"),
    ),
    ["2026-12-18"],
  );
  // (3) 금 00:30 마지막(꼬리 시작 = 목 23:30) → 월 09:00 -- 목 · 금 둘 다 지킨다 · 수 이전은 버린다.
  assert.deepEqual(
    keysAfter(
      stateOf("2026-12-18", kst("2026-12-18", "00:30:00"), {
        "2026-12-16": ["gh:a"],
        "2026-12-17": ["gh:b"],
      }),
      kst("2026-12-21", "09:00:00"),
    ),
    ["2026-12-17", "2026-12-18"],
  );
  // (4) 회차 없는 상태(마지막 회차 null) → 월 09:00 -- 옛 하한(오늘 - 2일 = 토) 그대로 · 아무것도 늘리지 않는다.
  assert.deepEqual(
    keysAfter(
      stateOf("2026-12-18", null, { "2026-12-17": ["gh:b"] }, 0),
      kst("2026-12-21", "09:00:00"),
    ),
    [],
  );
});

test("C15 72시간 넘는 공백(목 22:00 → 월 10:00 · 84시간 · 깬 회차 0 에서 이미 3일 하한 앞): 회차 0 갈래의 범위 시작 = 첫 회차 창 시작 -- 하한 앞 잔 구간 사건(목 22:30 · 금 01:00)도 월 줄에 4 로 남는다", async () => {
  const THU = "2026-12-10";
  const MON = "2026-12-14";
  const world = [
    ev("issueComment", kst(THU, "22:30:00")), // 월 10:00 - 72시간(금 10:00) 앞 · L 뒤 -- 월 줄
    ev("reviewComment", kst("2026-12-11", "01:00:00")), // 같음
    ev("closedPr", kst("2026-12-12", "09:00:00")),
    ev("issueComment", kst("2026-12-13", "20:00:00")),
  ];
  const ticks = [
    ...spanTicks(kst("2026-12-09", "20:00:00"), kst(THU, "22:00:00")),
    ...every(MON, "10:00:00", "23:45:00"),
    kst("2026-12-15", "00:05:00"),
  ];
  const sim = await simulate({ world, ticks });
  const wake = sim.out.filter((o) => core.kstDayOf(o.t) === MON);
  assert.equal(
    wake[0].state.firstWindowStartMs,
    kst(THU, "21:00:00"),
    "창 표기 = 목 21:00(R = 마지막 회차 - 60분) -- 회차 0",
  );
  assert.equal(
    lineOfDay(sim, THU).githubHumanActions,
    0,
    "목 줄 = 사건 0(잔 구간 사건은 L 뒤)",
  );
  assert.equal(
    lineOfDay(sim, MON).githubHumanActions,
    4,
    "월 줄 = 4(회차 0 에서 3일 하한 앞 둘 포함)",
  );
});

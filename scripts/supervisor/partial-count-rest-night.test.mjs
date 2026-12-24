// HYK-255-night-rest-1 (한용 «1안» #20261220-1737 · 책임자 판정 2026-12-20 1920 §1~§5 · PM 설계 R1~R17) --
// «밤 정리 뒤 PC 가 잔 시간 = 쉬는 시간». 조각 1(코드만 · 실물 설정 v3 그대로 = 쉼 꺼짐 · 병합해도 라이브 보고서 바이트 무변).
// 쉼 = ⓐ 받는함 «밤 정리 끝» 표지 ∧ ⓑ 전원 기록 절전 구간 ∧ ⓒ 계수기 공백 가장자리(깨어 있던 토막마다 ≤ 분 값) 셋이 «모두» 맞물릴 때만.
// 하루 통째로 잔 날 = GitHub 24시간 창 구멍 0 일 때만 건너뜀 · 정리 뒤 사람 손(ㄴ 사건) · 수집기 실패는 끊김 그대로.
//
// ⛔헛시험 금지: 프로덕션 export(computeMachineScope · judgeRestInterval · pickWrapUpMarkers · parseSleepEventsXml · pairSleepIntervals · restTodayBoundary ·
// restEvidenceSinceMs · renderMachineScopeLine · collectRestEvidence · createPowerLogPort · runPartialCountStep · runPartialCountOnce)를 직접 구동한다 -- 사본 import 0.
// 기대값은 이 파일 안에서 손으로 정한 값(날짜 · 건수 · 사유 문면)이다 -- 같은 함수로 기대값을 만들지 않는다.
// ⛔실제 받는함 · 실제 전원 기록 · 실제 관제실 watch 폴더 · 실제 wevtutil 호출 0 -- 전부 주입한 합성 입력(가짜 포트) · mkdtemp 합성 저장소.
// ⛔실행 환경 무관: 시각은 전부 «+09:00» 명시 Date.parse -- 로컬 시각 생성자 · 로컬 접근자 · toLocale* 0 · 새 칸은 시계를 인자로 받는다(실제 시계 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import * as core from "./partial-count-core.mjs";
import * as report from "./partial-count-report.mjs";
import * as watchRun from "./watch-run.mjs";

const cleanups = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(d);
  return d;
}
test.after(() => {
  for (const d of cleanups) fs.rmSync(d, { recursive: true, force: true });
});

// ---- 합성 설정(실물 설정과 일부러 다른 값 -- 코드가 실물 값을 박았다면 기존 코드 리터럴 시험이 잡는다) --------------------------------------
const CFG = {
  observationDays: 7,
  minDeliveredPerDay: 3,
  lastTickCutoffKst: "23:15",
  criterionChangedOn: "2026-11-01",
  lowDayHandling: "skip",
  lowDayHandlingChangedOn: "2026-11-10",
};
const REST_FROM = "2026-12-10";
const MAX_AWAKE_MIN = 20;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const D15 = "2026-12-15";
const D16 = "2026-12-16";
const D17 = "2026-12-17";
const D18 = "2026-12-18";
const D19 = "2026-12-19";
const D20 = "2026-12-20";

// 그날 KST «HH:MM:SS» -> epoch ms.
const kst = (day, hms) => Date.parse(`${day}T${hms}+09:00`);

// 그날 일별 줄 -- 일한 날 모양(확인 0 · 미조회 0 · 수집 실패 [] · 권한 · GitHub 0 · 배달 7).
// first · last = 그날 첫 · 마지막 회차 «HH:MM:SS» · gaps = {count, totalMs}(손으로 적은 값) · over = 덮을 칸.
function dayLine(day, { first, last, gaps, over = {} }) {
  const firstTickAtMs = kst(day, first);
  const lastTickAtMs = kst(day, last);
  return {
    schema: core.DAILY_SCHEMA,
    day,
    windowStartMs: firstTickAtMs - DAY,
    windowEndMs: lastTickAtMs,
    closedAtMs: lastTickAtMs + HOUR,
    firstTickAtMs,
    lastTickAtMs,
    ticks: 50,
    lnConfirmed: 0,
    lnUnchecked: 0,
    collectorFails: [],
    coverageGaps: gaps,
    concurrentTracksMax: 2,
    delivered: 7,
    uncountedExampleIds: [],
    permissionHumanAnswers: 0,
    permissionUndecidable: 0,
    githubHumanActions: 0,
    ...over,
  };
}

// ---- 설계 PM «12-16 ~ 12-19» 합성 표본(값 = 근거 부록 §1 · §3 · §4 를 초 단위로 맞춘 값 · 공백 몫은 손으로 계산) -----------------------------
//   12-16: 첫 00:13:30 · 마지막 20:13:30 · 꼬리 공백 하나(몫 24:00 - 20:13:30 = 3시간 46분 30초 = 13,590,000 ms)
//   12-17: 첫 08:58:30(여는 몫 8시간 58분 30초 = 32,310,000) · 마지막 22:58:31(꼬리 몫 1시간 1분 29초 = 3,689,000) -- 합계 35,999,000 · 공백 2
//   12-18: 첫 07:28:30(여는 몫 7시간 28분 30초 = 26,910,000) · 마지막 21:43:31(꼬리 몫 2시간 16분 29초 = 8,189,000) -- 합계 35,099,000 · 공백 2
const LINE16 = () =>
  dayLine(D16, {
    first: "00:13:30",
    last: "20:13:30",
    gaps: { count: 1, totalMs: 13_590_000 },
  });
const LINE17 = (over = {}) =>
  dayLine(D17, {
    first: "08:58:30",
    last: "22:58:31",
    gaps: { count: 2, totalMs: 35_999_000 },
    over,
  });
const LINE18 = (over = {}) =>
  dayLine(D18, {
    first: "07:28:30",
    last: "21:43:31",
    gaps: { count: 2, totalMs: 35_099_000 },
    over,
  });

const SLEEPS = [
  { startMs: kst(D16, "20:19:49"), endMs: kst(D17, "08:44:25") },
  { startMs: kst(D17, "22:58:52"), endMs: kst(D18, "07:17:13") },
  { startMs: kst(D18, "21:50:28"), endMs: kst(D20, "05:53:52") },
];
const MARKERS = [
  { day: D16, atMs: kst(D16, "19:44:49"), name: "m16" },
  { day: D17, atMs: kst(D17, "20:18:16"), name: "m17" },
  { day: D18, atMs: kst(D18, "20:54:36"), name: "m18" },
];

// 쉼 입력 조립 -- today = 다음 첫 회차 경계({firstTickAtMs, windowStartMs}).
function restInput({
  markers = MARKERS,
  sleeps = SLEEPS,
  unreadable = [],
  today = null,
  fromDay = REST_FROM,
  maxAwakeMinutes = MAX_AWAKE_MIN,
  deliveries = [],
} = {}) {
  return {
    fromDay,
    maxAwakeMinutes,
    evidence: { markers, sleeps, unreadable, deliveries },
    today,
  };
}

const scopeOf = (lines, nowMs, rest, over = {}) =>
  core.computeMachineScope({ lines, nowMs, ...CFG, ...over, rest });

// ---- 하룻밤 합성(R1 ~ R8 · R16 · R17 공통) -- 12-18 한 줄 + 오늘 12-19 08:58:30 첫 회차 -----------------------------------------------------
//   12-18: 첫 00:13:30 · 마지막 20:13:30(여는 간격 없음 · 앞 줄 없음) · 꼬리 공백 하나(몫 13,590,000 ms) -- 다음 첫 회차 12-19 08:58:30 까지 12시간 45분
//   표지 12-18 19:44:49 · 절전 12-18 20:19:49 -> 12-19 08:44:25 · 마지막 회차 -> 절전 6분 19초 · 깸 -> 첫 회차 14분 5초
const NIGHT_NOW = kst(D19, "08:58:30");
const NIGHT_TODAY = {
  firstTickAtMs: NIGHT_NOW,
  windowStartMs: NIGHT_NOW - DAY,
};
const NIGHT_MARKER = { day: D18, atMs: kst(D18, "19:44:49"), name: "n18" };
const NIGHT_SLEEP = {
  startMs: kst(D18, "20:19:49"),
  endMs: kst(D19, "08:44:25"),
};
const nightLine = (over = {}, gaps = { count: 1, totalMs: 13_590_000 }) =>
  dayLine(D18, { first: "00:13:30", last: "20:13:30", gaps, over });
const nightScope = ({
  line = nightLine(),
  markers = [NIGHT_MARKER],
  sleeps = [NIGHT_SLEEP],
  restOver = {},
  cfgOver = {},
} = {}) =>
  scopeOf(
    [line],
    NIGHT_NOW,
    restInput({ markers, sleeps, today: NIGHT_TODAY, ...restOver }),
    cfgOver,
  );
// 쉼이 없을 때(옛 규칙) 그 줄의 끊김 사유 -- 손으로 적은 값(공백 1구간 + 마지막 회차 20:13 < 컷).
const OLD_REASONS = [
  "관측 공백 1구간",
  "마지막 회차가 자정 전에 끊김(마지막 회차 20:13 < 23:15 KST)",
];

// ===========================================================================================================================
// R1 ~ R8 쉼 판정 · 끊김 유지(허용 판정 세 칸 중 «쉼 판정» · «끊김 유지»)
// ===========================================================================================================================

test("R1 세 증거(표지 ∧ 절전 ∧ 공백 가장자리)가 맞물리면 그날 공백 · 마지막 회차 컷이 풀려 일한 날로 센다 -- 옛 규칙은 같은 줄을 끊는다", () => {
  const withRest = nightScope();
  assert.equal(withRest.known, true);
  assert.equal(withRest.days, 1, "일한 날 1");
  assert.equal(withRest.skippedDays, 0);
  assert.equal(withRest.sleptDays, 0);
  assert.equal(withRest.fromDay, D18);
  assert.equal(withRest.toDay, D18);
  assert.equal(withRest.lastBreak.day, D17, "그 앞 줄 없음에서 끊김");
  assert.deepEqual(withRest.lastBreak.reasons, ["줄 없음"]);
  // 같은 줄 · 쉼 입력 없음(옛 규칙) = 끊김 -- 두 사유 모두 그대로.
  const old = scopeOf([nightLine()], NIGHT_NOW, null);
  assert.equal(old.days, 0);
  assert.equal(old.lastBreak.day, D18);
  assert.deepEqual(old.lastBreak.reasons, OLD_REASONS);
  assert.equal(
    Object.hasOwn(old, "rest"),
    false,
    "쉼 입력 없음 = 옛 값 모양(새 칸 0)",
  );
  assert.equal(Object.hasOwn(old, "sleptDays"), false);
});

test("R1 설계 표본 12-16 ~ 12-18 세 밤 -- 세 밤 모두 증거가 맞물리지만 일한 날이 되는 날은 12-18 뿐(12-17 은 수집 실패로 끊김 · 사유에서 공백 · 컷은 풀려 있다)", () => {
  const lines = [
    LINE16(),
    LINE17({ collectorFails: ["GitHub사람손수집기"] }),
    LINE18(),
  ];
  // 오늘(12-20) 05:58:30 첫 회차 -- 창 시작은 24시간 전. 12-19 줄은 없다(통째로 잔 날 · 구멍은 아래 R9).
  const nowMs = kst(D20, "05:58:30");
  const today = { firstTickAtMs: nowMs, windowStartMs: nowMs - DAY };
  // 잔 날 구멍을 일부러 메운 입력(창 시작 = 12-18 마지막 회차) -- 건너뜀 + 12-18 일한 날 + 12-17 끊김.
  const filled = {
    firstTickAtMs: nowMs,
    windowStartMs: kst(D18, "21:43:31"),
    githubKnown: true,
  };
  const scope = scopeOf(lines, nowMs, restInput({ today: filled }));
  assert.equal(scope.days, 1, "12-18 하나");
  assert.equal(scope.sleptDays, 1, "12-19 잔 날");
  assert.equal(
    scope.fromDay,
    D18,
    "달력 기간 첫날 = 12-18(끊김 12-17 다음 날)",
  );
  assert.equal(scope.toDay, D19);
  assert.equal(scope.lastBreak.day, D17);
  assert.deepEqual(
    scope.lastBreak.reasons,
    ["수집 실패(GitHub사람손수집기)"],
    "12-17 은 공백 둘 · 컷이 쉼으로 풀려 수집 실패만 남는다(R17)",
  );
  // 구멍이 실제 24시간 창 값(8시간 14분 59초)이면 잔 날에서 끊긴다(R9).
  const real = scopeOf(lines, nowMs, restInput({ today }));
  assert.equal(real.days, 0);
  assert.equal(real.lastBreak.day, D19);
  assert.deepEqual(real.lastBreak.reasons, [
    "잔 동안 GitHub 창 구멍 8시간 15분",
  ]);
});

test("R2 표지 없음 = 끊김 -- 사유 문면 · 순서가 옛 규칙과 같다(쉼 판정 불가 꼬리표도 붙지 않는다)", () => {
  const scope = nightScope({ markers: [] });
  assert.equal(scope.days, 0);
  assert.equal(scope.lastBreak.day, D18);
  assert.deepEqual(scope.lastBreak.reasons, OLD_REASONS);
});

test("R3 절전 없음 = 끊김 -- 표지가 있어도 PC 가 켜져 있었으면(전원 기록에 절전 0) 공백은 그대로 끊김", () => {
  const scope = nightScope({ sleeps: [] });
  assert.equal(scope.days, 0);
  assert.deepEqual(scope.lastBreak.reasons, OLD_REASONS);
});

test("R4 마지막 회차 → 첫 절전 사이 깨어 있던 토막이 설정 분 값을 넘으면 끊김(25분) · 경계 = 정확히 분 값은 쉼 · 1ms 넘으면 끊김", () => {
  const long = nightScope({
    sleeps: [{ startMs: kst(D18, "20:38:30"), endMs: NIGHT_SLEEP.endMs }],
  });
  assert.equal(long.days, 0, "20:13:30 → 20:38:30 = 25분");
  assert.deepEqual(long.lastBreak.reasons, OLD_REASONS);
  const exact = nightScope({
    sleeps: [{ startMs: kst(D18, "20:33:30"), endMs: NIGHT_SLEEP.endMs }],
  });
  assert.equal(exact.days, 1, "20:13:30 → 20:33:30 = 정확히 20분 = 쉼(≤)");
  const over = nightScope({
    sleeps: [{ startMs: kst(D18, "20:33:30") + 1, endMs: NIGHT_SLEEP.endMs }],
  });
  assert.equal(over.days, 0, "20분 + 1ms = 끊김");
});

test("R5 잠 → 잠깐 깸 → 다시 잠: 깨어 있던 토막 12분 = 쉼 · 30분 = 끊김 (토막마다 견주며 합계로 견주지 않는다)", () => {
  const short = nightScope({
    sleeps: [
      { startMs: kst(D18, "20:19:49"), endMs: kst(D18, "22:00:00") },
      { startMs: kst(D18, "22:12:00"), endMs: NIGHT_SLEEP.endMs },
    ],
  });
  assert.equal(short.days, 1, "깨어 있던 토막 12분");
  const long = nightScope({
    sleeps: [
      { startMs: kst(D18, "20:19:49"), endMs: kst(D18, "22:00:00") },
      { startMs: kst(D18, "22:30:00"), endMs: NIGHT_SLEEP.endMs },
    ],
  });
  assert.equal(long.days, 0, "깨어 있던 토막 30분");
  assert.deepEqual(long.lastBreak.reasons, OLD_REASONS);
});

test("R5 합계가 분 값을 넘어도 토막마다 ≤ 분 값이면 쉼 -- 설계 근거 12-16(6분 19초 + 14분 5초 = 20분 24초 > 20분)이 정상 밤이다", () => {
  const day = dayLine(D16, {
    first: "00:13:30",
    last: "20:13:30",
    gaps: { count: 1, totalMs: 13_590_000 },
  });
  const nowMs = kst(D17, "08:58:30");
  const scope = scopeOf(
    [day],
    nowMs,
    restInput({
      markers: [{ day: D16, atMs: kst(D16, "19:44:49"), name: "m" }],
      sleeps: [{ startMs: kst(D16, "20:19:49"), endMs: kst(D17, "08:44:25") }],
      today: { firstTickAtMs: nowMs, windowStartMs: nowMs - DAY },
    }),
  );
  assert.equal(scope.days, 1, "토막 6분 19초 · 14분 5초 = 각각 ≤ 20분");
});

test("R6 절전이 표지보다 먼저(정리 «전» 절전) = 끊김 -- 표지가 첫 절전 시작 뒤에 끝났으면 쉼 아님 · 표지가 절전 시작과 같은 순간이면 쉼", () => {
  const before = nightScope({
    markers: [{ day: D18, atMs: kst(D18, "20:30:00"), name: "late" }],
  });
  assert.equal(before.days, 0, "표지 20:30 > 절전 20:19:49");
  assert.deepEqual(before.lastBreak.reasons, OLD_REASONS);
  const same = nightScope({
    markers: [{ day: D18, atMs: NIGHT_SLEEP.startMs, name: "same" }],
  });
  assert.equal(same.days, 1, "표지 시각 = 절전 시작 = 쉼(≤)");
});

test("R7 표지가 이른 시각(15:00)이어도 시각 하한은 없다 -- 세 증거가 맞물리면 쉼 · 표지가 마지막 회차의 «다른 날» 이면 쉼 아님(며칠 전 표지로 오늘 잠을 쉼으로 세지 않는다)", () => {
  const early = nightScope({
    markers: [{ day: D18, atMs: kst(D18, "15:00:00"), name: "early" }],
  });
  assert.equal(early.days, 1);
  const stale = nightScope({
    markers: [{ day: D17, atMs: kst(D17, "23:40:00"), name: "yesterday" }],
  });
  assert.equal(stale.days, 0, "전날 밤 표지 = 오늘 정리가 아니다");
  assert.deepEqual(stale.lastBreak.reasons, OLD_REASONS);
});

test("R8 쉼으로 풀리지 않는 낮 중간 공백이 남으면 끊김 -- 남는 구간 1 · 사유에 «쉼 1구간 제외» 가 붙고 마지막 회차 컷 사유는 빠진다", () => {
  // 공백 2구간 = 꼬리(13,590,000) + 낮 중간 2,000,000 ms.
  const scope = nightScope({
    line: nightLine({}, { count: 2, totalMs: 15_590_000 }),
  });
  assert.equal(scope.days, 0);
  assert.equal(scope.lastBreak.day, D18);
  assert.deepEqual(scope.lastBreak.reasons, ["관측 공백 1구간(쉼 1구간 제외)"]);
});

test("R8 남는 ms 가 앞뒤가 안 맞으면(구간 수는 같고 ms 합계가 몫과 다름) 아무것도 풀지 않는다 -- 줄의 공백 값을 못 믿는 쪽 = 끊김 그대로", () => {
  const scope = nightScope({
    line: nightLine({}, { count: 1, totalMs: 13_590_001 }),
  });
  assert.equal(scope.days, 0);
  assert.deepEqual(scope.lastBreak.reasons, OLD_REASONS);
});

// ---- R16 · R17 정리 뒤 사건은 쉼으로 풀리지 않는다 --------------------------------------------------------------------------
test("R16 정리 뒤 확인 1(ㄴ 사건 · 사람 손) = 끊김 그대로 -- 공백 · 컷은 풀려도 확인 사유가 남는다", () => {
  const scope = nightScope({ line: nightLine({ lnConfirmed: 1 }) });
  assert.equal(scope.days, 0);
  assert.deepEqual(scope.lastBreak.reasons, ["확인 1"]);
});

test("R16 권한 사람 답 · GitHub 사람 손 · 미조회도 쉼으로 풀리지 않는다", () => {
  for (const [over, want] of [
    [{ permissionHumanAnswers: 2 }, "권한 확인창 사람 답 2"],
    [{ githubHumanActions: 1 }, "GitHub 사람 손 조작 1"],
    [{ lnUnchecked: 3 }, "미조회 3"],
  ]) {
    const scope = nightScope({ line: nightLine(over) });
    assert.equal(scope.days, 0, want);
    assert.ok(
      scope.lastBreak.reasons.some((r) => r.includes(want)),
      `${want} ∈ ${scope.lastBreak.reasons.join(" | ")}`,
    );
    assert.equal(
      scope.lastBreak.reasons.some((r) => r.startsWith("관측 공백")),
      false,
      "공백 사유는 풀렸다",
    );
  }
});

test("R17 정리 뒤 회차의 수집기 실패 = 끊김 그대로(판정 1920 §4 · 지금은 «아니오») -- 마지막 회차가 잠 직전이어도 실패 사유가 남는다", () => {
  const scope = nightScope({
    line: nightLine({ collectorFails: ["GitHub사람손수집기"] }),
  });
  assert.equal(scope.days, 0);
  assert.deepEqual(scope.lastBreak.reasons, ["수집 실패(GitHub사람손수집기)"]);
  const unknown = nightScope({ line: nightLine({ collectorFails: null }) });
  assert.deepEqual(unknown.lastBreak.reasons, ["수집 실패 UNKNOWN"]);
});

test("배달 ≥ 기준 규칙은 그대로 -- 쉼으로 공백이 풀려도 배달이 기준 미만이면 건너뜀(적은 날) · 값 없음이면 끊김", () => {
  const low = nightScope({ line: nightLine({ delivered: 2 }) });
  assert.equal(low.days, 0);
  assert.equal(low.skippedDays, 1, "적은 날 건너뜀(쉼과 무관)");
  const none = nightScope({ line: nightLine({ delivered: null }) });
  assert.equal(none.days, 0);
  assert.deepEqual(none.lastBreak.reasons, ["배달 값 없음"]);
});

// ---- 마지막 회차 컷 -- 꼬리 간격이 쉼이면 컷 사유가 빠지고 · 아니면 남는다(경계 23:30 · 자정) ------------------------------------------
test("마지막 회차 컷(합성 23:30): 꼬리가 쉼이 아니면 컷 사유가 남고 · 쉼이면 빠진다 -- 23:20 마지막 회차 · 표지 23:10 · 절전 23:25 → 다음 날 08:00", () => {
  const nowMs = kst(D19, "08:20:00");
  const line = dayLine(D18, {
    first: "00:10:00",
    last: "23:20:00",
    // 꼬리 몫 = 24:00 - 23:20 = 40분 = 2,400,000 ms.
    gaps: { count: 1, totalMs: 2_400_000 },
  });
  const rest = restInput({
    markers: [{ day: D18, atMs: kst(D18, "23:10:00"), name: "m" }],
    sleeps: [{ startMs: kst(D18, "23:25:00"), endMs: kst(D19, "08:05:00") }],
    today: { firstTickAtMs: nowMs, windowStartMs: nowMs - DAY },
  });
  const withRest = scopeOf([line], nowMs, rest, { lastTickCutoffKst: "23:30" });
  assert.equal(withRest.days, 1, "토막 5분 · 15분 · 컷 사유 빠짐");
  const noRest = scopeOf([line], nowMs, null, { lastTickCutoffKst: "23:30" });
  assert.equal(noRest.days, 0);
  assert.deepEqual(noRest.lastBreak.reasons, [
    "관측 공백 1구간",
    "마지막 회차가 자정 전에 끊김(마지막 회차 23:20 < 23:30 KST)",
  ]);
});

test("자정을 건너는 정리: 마지막 회차 23:50 · 표지 다음 날 00:03(날짜 다름) · 절전 00:05 → 표지가 «마지막 회차의 날 0시 ~ 첫 절전» 안이면 쉼", () => {
  const verdict = core.judgeRestInterval({
    fromMs: kst(D18, "23:50:00"),
    toMs: kst(D19, "08:00:00"),
    markers: [{ day: D19, atMs: kst(D19, "00:03:00"), name: "m" }],
    sleeps: [{ startMs: kst(D19, "00:05:00"), endMs: kst(D19, "07:50:00") }],
    maxAwakeMs: MAX_AWAKE_MIN * MIN,
  });
  assert.equal(verdict.rest, true);
  assert.equal(verdict.cause, core.REST_CAUSE.REST);
  assert.deepEqual(verdict.awakeSegmentsMs, [15 * MIN, 10 * MIN]);
});

// ===========================================================================================================================
// judgeRestInterval 직접(원인 값) -- 순수 함수
// ===========================================================================================================================
test("judgeRestInterval 원인 값: 쉼 · 절전 없음 · 표지 없음 · 정리 전 절전 · 토막 초과 · 입력 오류", () => {
  const base = {
    fromMs: kst(D18, "20:13:30"),
    toMs: kst(D19, "08:58:30"),
    markers: [NIGHT_MARKER],
    sleeps: [NIGHT_SLEEP],
    maxAwakeMs: MAX_AWAKE_MIN * MIN,
  };
  assert.equal(core.judgeRestInterval(base).cause, core.REST_CAUSE.REST);
  assert.equal(
    core.judgeRestInterval({ ...base, sleeps: [] }).cause,
    core.REST_CAUSE.NO_SLEEP,
  );
  assert.equal(
    core.judgeRestInterval({ ...base, markers: [] }).cause,
    core.REST_CAUSE.NO_MARKER,
  );
  assert.equal(
    core.judgeRestInterval({
      ...base,
      markers: [{ day: D18, atMs: kst(D18, "21:00:00"), name: "m" }],
    }).cause,
    core.REST_CAUSE.SLEEP_BEFORE_MARKER,
  );
  assert.equal(
    core.judgeRestInterval({ ...base, maxAwakeMs: 5 * MIN }).cause,
    core.REST_CAUSE.AWAKE_TOO_LONG,
  );
  for (const bad of [
    { fromMs: NaN },
    { toMs: base.fromMs },
    { maxAwakeMs: 0 },
    { maxAwakeMs: undefined },
  ]) {
    const v = core.judgeRestInterval({ ...base, ...bad });
    assert.equal(v.rest, false);
    assert.equal(v.cause, core.REST_CAUSE.BAD_INPUT);
  }
});

test("judgeRestInterval: 공백 밖 절전은 세지 않고 경계에 걸친 절전은 경계로 자른다", () => {
  const base = {
    fromMs: kst(D18, "20:13:30"),
    toMs: kst(D19, "08:58:30"),
    markers: [NIGHT_MARKER],
    maxAwakeMs: MAX_AWAKE_MIN * MIN,
  };
  // 공백 앞 절전(공백 시작 전에 끝남) -- 안에 든 절전 0 = 절전 없음.
  const outside = core.judgeRestInterval({
    ...base,
    sleeps: [{ startMs: kst(D17, "22:00:00"), endMs: kst(D18, "07:00:00") }],
  });
  assert.equal(outside.cause, core.REST_CAUSE.NO_SLEEP);
  // 공백 시작 전에 시작해 안에서 끝나는 절전(기록 어긋남)은 공백 시작으로 자른다 -- 마지막 회차 → 자른 절전 시작 = 0분 · 깸 → 첫 회차 14분 5초.
  const straddle = core.judgeRestInterval({
    ...base,
    sleeps: [{ startMs: kst(D18, "20:00:00"), endMs: kst(D19, "08:44:25") }],
  });
  assert.equal(straddle.rest, true);
  assert.deepEqual(straddle.awakeSegmentsMs, [0, 14 * MIN + 5 * 1000]);
  // 공백 끝 뒤에 시작하는 절전 · 길이 0 으로 잘리는 절전은 세지 않는다.
  const after = core.judgeRestInterval({
    ...base,
    sleeps: [{ startMs: kst(D19, "09:00:00"), endMs: kst(D19, "10:00:00") }],
  });
  assert.equal(after.cause, core.REST_CAUSE.NO_SLEEP);
});

// ===========================================================================================================================
// R9 하루 통째로 잔 날 -- GitHub 창 구멍 0 일 때만 건너뜀 · 구멍이 있으면 끊김
// ===========================================================================================================================
// 12-16 · 12-17 · 12-18 줄(12-18 마지막 21:43:31) → 12-19 줄 없음 → 12-20 05:58:30 첫 회차. 절전 12-18 21:50:28 → 12-20 05:53:52 · 표지 12-18 20:54:36.
function sleptScope({
  windowStartMs,
  markers = MARKERS,
  sleeps = SLEEPS,
  lines,
}) {
  const nowMs = kst(D20, "05:58:30");
  return scopeOf(
    lines ?? [LINE16(), LINE17(), LINE18()],
    nowMs,
    restInput({
      markers,
      sleeps,
      today: { firstTickAtMs: nowMs, windowStartMs, githubKnown: true },
    }),
  );
}

test("R9 구멍 0 → 건너뜀 -- 12-19(줄 없음 · 하루 통째로 잔 날)는 일한 날에도 끊김에도 더하지 않고 달력 기간에 든다", () => {
  const scope = sleptScope({ windowStartMs: kst(D18, "21:43:31") });
  assert.equal(scope.sleptDays, 1);
  assert.equal(
    scope.days,
    3,
    "12-16 · 12-17 · 12-18 일한 날(쉼으로 공백 · 컷 풀림)",
  );
  assert.equal(scope.skippedDays, 0, "적은 날 건너뜀과 따로 센다");
  assert.equal(scope.fromDay, D16);
  assert.equal(scope.toDay, D19);
  assert.equal(scope.lastBreak.day, D15, "그 앞 줄 없음에서 끊김");
  assert.deepEqual(scope.lastBreak.reasons, ["줄 없음"]);
  assert.equal(
    scope.met,
    false,
    "건너뛴 잔 날은 일한 날에 더하지 않는다(3 + 1 ≠ 4)",
  );
});

test("R9 구멍 8시간 15분(실제 12-18 21:43:31 → 12-19 05:58:30 · 정확히는 8시간 14분 59초) → 끊김 -- 사유에 구멍 값 · 건너뛴 날 0", () => {
  const scope = sleptScope({ windowStartMs: kst(D19, "05:58:30") });
  assert.equal(scope.sleptDays, 0);
  assert.equal(scope.days, 0);
  assert.equal(scope.lastBreak.day, D19);
  assert.deepEqual(scope.lastBreak.reasons, [
    "잔 동안 GitHub 창 구멍 8시간 15분",
  ]);
});

test("R9 구멍 경계: 창 시작 = 마지막 회차 + 1ms 도 구멍(끊김) · 창 시작 = 마지막 회차 = 구멍 0(건너뜀) · 60분 미만 구멍은 «분» 만 적는다", () => {
  const edge = sleptScope({ windowStartMs: kst(D18, "21:43:31") + 1 });
  assert.equal(edge.sleptDays, 0, "1ms 구멍 = 끊김");
  assert.equal(edge.lastBreak.day, D19);
  const small = sleptScope({ windowStartMs: kst(D18, "21:43:31") + 40 * MIN });
  assert.deepEqual(small.lastBreak.reasons, ["잔 동안 GitHub 창 구멍 40분"]);
  const zero = sleptScope({ windowStartMs: kst(D18, "21:43:31") });
  assert.equal(zero.sleptDays, 1);
  const negative = sleptScope({ windowStartMs: kst(D18, "20:00:00") });
  assert.equal(negative.sleptDays, 1, "창이 앞 줄을 이미 덮음(음수) = 구멍 0");
});

test("R9 창 시작을 모르면(구멍을 잴 수 없음) 끊김 -- 모르는 구간을 0 으로 접지 않는다", () => {
  const nowMs = kst(D20, "05:58:30");
  const scope = scopeOf(
    [LINE16(), LINE17(), LINE18()],
    nowMs,
    restInput({ today: { firstTickAtMs: nowMs, windowStartMs: null } }),
  );
  assert.equal(scope.sleptDays, 0);
  assert.deepEqual(scope.lastBreak.reasons, [
    "잔 동안 GitHub 창 구멍 판독 불가",
  ]);
});

test("R9 잔 날은 쉼 증거가 맞물린 공백 안에서만 -- 표지 없음 · 절전 없음 · 오늘 상태 모름 = 옛 규칙(줄 없음 끊김)", () => {
  const full = kst(D18, "21:43:31");
  for (const [name, input] of [
    ["표지 없음", { windowStartMs: full, markers: [] }],
    ["절전 없음", { windowStartMs: full, sleeps: [] }],
  ]) {
    const scope = sleptScope(input);
    assert.equal(scope.sleptDays, 0, name);
    assert.equal(scope.lastBreak.day, D19, name);
    assert.deepEqual(scope.lastBreak.reasons, ["줄 없음"], name);
  }
  const nowMs = kst(D20, "05:58:30");
  const noToday = scopeOf(
    [LINE16(), LINE17(), LINE18()],
    nowMs,
    restInput({ today: null }),
  );
  assert.equal(noToday.sleptDays, 0);
  assert.deepEqual(noToday.lastBreak.reasons, ["줄 없음"]);
});

test("R9 이틀 연속 잔 날(줄 없는 날 둘) -- 구멍 0 이면 둘 다 건너뜀 · 구멍이 있으면 가장 최근(어제)에서 끊김", () => {
  const nowMs = kst("2026-12-21", "05:58:30");
  // 12-16 · 12-17 밤 절전은 그대로 두고 12-18 밤부터 이틀 반 내리 잔다.
  const sleeps = [
    SLEEPS[0],
    SLEEPS[1],
    { startMs: kst(D18, "21:50:28"), endMs: kst("2026-12-21", "05:53:52") },
  ];
  const rest = (windowStartMs) =>
    restInput({
      sleeps,
      today: { firstTickAtMs: nowMs, windowStartMs, githubKnown: true },
    });
  const lines = [LINE16(), LINE17(), LINE18()];
  const open = scopeOf(lines, nowMs, rest(kst(D18, "21:43:31")));
  assert.equal(open.sleptDays, 2, "12-19 · 12-20");
  assert.equal(open.days, 3);
  assert.equal(open.toDay, D20);
  const hole = scopeOf(lines, nowMs, rest(kst(D20, "05:58:30")));
  assert.equal(hole.sleptDays, 0);
  assert.equal(hole.lastBreak.day, D20, "어제부터 거꾸로 첫 날에서 끊김");
});

// ===========================================================================================================================
// R10 시작 날짜 -- 그 앞날은 옛 규칙(되짚어 세기 없음 · 판정 1920 §5)
// ===========================================================================================================================
test("R10 시작 날짜 앞날은 옛 규칙 -- 같은 증거인데 시작 날짜가 그날 다음 날이면 끊김 · 시작 날짜 당일부터는 새 규칙", () => {
  const dayAfter = nightScope({ restOver: { fromDay: D19 } });
  assert.equal(dayAfter.days, 0, "12-18 < 시작 12-19 = 옛 규칙");
  assert.deepEqual(dayAfter.lastBreak.reasons, OLD_REASONS);
  const sameDay = nightScope({ restOver: { fromDay: D18 } });
  assert.equal(sameDay.days, 1, "시작 날짜 당일 = 새 규칙");
  assert.equal(
    nightScope({ restOver: { fromDay: D17 } }).days,
    1,
    "시작 날짜가 더 앞 = 새 규칙",
  );
});

test("R10 시작 날짜 앞날의 줄 없음은 잔 날로 풀리지 않는다 -- 12-19 가 시작 날짜 앞이면 줄 없음 끊김", () => {
  const scope = sleptScope({ windowStartMs: kst(D18, "21:43:31") });
  assert.equal(scope.sleptDays, 1);
  const nowMs = kst(D20, "05:58:30");
  const before = scopeOf(
    [LINE16(), LINE17(), LINE18()],
    nowMs,
    restInput({
      fromDay: D20,
      today: { firstTickAtMs: nowMs, windowStartMs: kst(D18, "21:43:31") },
    }),
  );
  assert.equal(before.sleptDays, 0);
  assert.equal(before.lastBreak.day, D19);
  assert.deepEqual(before.lastBreak.reasons, ["줄 없음"]);
});

// ===========================================================================================================================
// R13 판독 불가 · 증거 부분 부재 -- 쉼 0 + «판독 불가» 토막
// ===========================================================================================================================
test("R13 전원 기록 판독 불가(sleeps = null) = 쉼 0 -- 공백 사유가 남고 «쉼 판정 불가» 토막과 사유가 붙는다 · 표지 판독 불가도 같다", () => {
  const power = nightScope({
    sleeps: null,
    restOver: { unreadable: ["전원 기록 판독 불가(시간 제한)"] },
  });
  assert.equal(power.days, 0);
  assert.equal(power.lastBreak.day, D18);
  assert.deepEqual(power.lastBreak.reasons, [
    "관측 공백 1구간(쉼 판정 불가 전원 기록 판독 불가(시간 제한))",
    "마지막 회차가 자정 전에 끊김(마지막 회차 20:13 < 23:15 KST)",
  ]);
  assert.deepEqual(power.rest.unreadable, ["전원 기록 판독 불가(시간 제한)"]);
  const inbox = nightScope({
    markers: null,
    restOver: { unreadable: ["받는함 읽기 실패(권한)"] },
  });
  assert.equal(inbox.days, 0);
  assert.ok(
    inbox.lastBreak.reasons[0].includes("쉼 판정 불가 받는함 읽기 실패(권한)"),
  );
  // 보고 줄 -- 규칙 켜짐 토막 + 판독 불가 사유가 줄에 실린다.
  const line = core.renderMachineScopeLine(power);
  assert.ok(
    line.includes("쉼 입력 판독 불가: 전원 기록 판독 불가(시간 제한)"),
    line,
  );
});

test("R13 판독 불가가 아닌데 증거가 비어 있을 때(표지 · 절전 목록 [])는 «판정 불가» 꼬리표 없이 옛 사유 그대로", () => {
  const scope = nightScope({ markers: [], sleeps: [] });
  assert.deepEqual(scope.lastBreak.reasons, OLD_REASONS);
});

test("R13 쉼 입력 칸이 일부 모양 오류여도 던지지 않는다 -- evidence 가 없거나 배열이 아니면 판독 불가(쉼 0)", () => {
  const nowMs = NIGHT_NOW;
  for (const rest of [
    { fromDay: REST_FROM, maxAwakeMinutes: MAX_AWAKE_MIN },
    { fromDay: REST_FROM, maxAwakeMinutes: MAX_AWAKE_MIN, evidence: {} },
    {
      fromDay: REST_FROM,
      maxAwakeMinutes: MAX_AWAKE_MIN,
      evidence: { markers: "x", sleeps: 3 },
      today: NIGHT_TODAY,
    },
  ]) {
    const scope = scopeOf([nightLine()], nowMs, rest);
    assert.equal(scope.days, 0);
    assert.equal(scope.known, true);
  }
  // 분 값이 양수가 아니면 판정 입력 오류 = 쉼 0.
  for (const maxAwakeMinutes of [0, -1, NaN, null]) {
    const scope = nightScope({ restOver: { maxAwakeMinutes } });
    assert.equal(scope.days, 0, String(maxAwakeMinutes));
  }
});

// ===========================================================================================================================
// R14 표지 고르기 -- 파일 이름 날짜 = 수정 날짜(KST) · 같은 날 둘 이상이면 전부 남는다(시각 오름차순)
// ===========================================================================================================================
const T = (day, hms) => kst(day, hms);
test("R14 표지 고르기: 이름 날짜 = 수정 날짜만 · 이름 날짜 ≠ 수정 날짜 = 무시 · 같은 날 둘이면 둘 다 남는다 · 키워드 없는 파일 무시", () => {
  const picked = core.pickWrapUpMarkers([
    // 12-18 둘 -- 둘 다 남는다(19:19:03 · 20:54:36)
    {
      name: "2026-12-18-1918-ORCH185-밤 정리 끝.md",
      mtimeMs: T(D18, "19:19:03"),
    },
    {
      name: "2026-12-18-2055-ORCH185-밤 정리 끝(PM 잠금 4걸음 뒤).md",
      mtimeMs: T(D18, "20:54:36"),
    },
    // 12-17 -- 이름 시각 2021 · 수정 20:18 은 «시각» 이 달라도 날짜가 같으면 유효
    {
      name: "2026-12-17-2021-ORCH183-밤 정리 끝-x.md",
      mtimeMs: T(D17, "20:18:16"),
    },
    // 이름 날짜 12-16 · 수정 12-17 = 무시(날짜 어긋남)
    {
      name: "2026-12-16-1944-ORCH181-밤 정리 끝-y.md",
      mtimeMs: T(D17, "00:10:00"),
    },
    // 키워드 없음
    { name: "2026-12-18-2100-ORCH185-통지.md", mtimeMs: T(D18, "21:00:00") },
    // 날짜 꼴 아님 · 존재하지 않는 날짜
    { name: "밤 정리 끝-메모.md", mtimeMs: T(D18, "21:00:00") },
    {
      name: "2026-13-40-0000-ORCH1-밤 정리 끝.md",
      mtimeMs: T(D18, "21:00:00"),
    },
    // 수정 시각 없음
    { name: "2026-12-18-2200-ORCH185-밤 정리 끝-z.md" },
  ]);
  assert.deepEqual(
    picked.map((m) => [m.day, m.atMs]),
    [
      [D17, T(D17, "20:18:16")],
      [D18, T(D18, "19:19:03")],
      [D18, T(D18, "20:54:36")],
    ],
  );
  assert.equal(
    picked[2].name,
    "2026-12-18-2055-ORCH185-밤 정리 끝(PM 잠금 4걸음 뒤).md",
  );
});

test("R14 KST 날짜 경계: 이름 날짜 12-18 · 수정 12-18 23:59:59 = 유효 · 수정 12-19 00:00:00 = 무시 (UTC 로 읽으면 반대로 어긋나는 경계)", () => {
  const picked = core.pickWrapUpMarkers([
    {
      name: "2026-12-18-2359-ORCH1-밤 정리 끝.md",
      mtimeMs: T(D18, "23:59:59"),
    },
    {
      name: "2026-12-18-2400-ORCH1-밤 정리 끝-b.md",
      mtimeMs: T(D19, "00:00:00"),
    },
  ]);
  assert.deepEqual(
    picked.map((m) => m.atMs),
    [T(D18, "23:59:59")],
  );
  assert.deepEqual(core.pickWrapUpMarkers(null), []);
  assert.deepEqual(core.pickWrapUpMarkers([null, 3, {}]), []);
});

// ===========================================================================================================================
// R18 같은 날 표지는 전부 남는다(HYK-255-wrapup-markers-2) -- 그날 밤 표지가 같은 날 새벽 표지(자정 넘긴 정리)를 밀어내지 않는다
//   옛 판(2146d04)은 날마다 «늦은 것 하나» 만 남겨, 밤 정리 표지가 새로 생기면 같은 날 새벽 표지가 빠져 그 새벽 잠이 sleep-before-marker(끊김)로 뒤집혔다.
//   전부 시계 주입(실제 시계 0) · 프로덕션 export(pickWrapUpMarkers · judgeRestInterval · computeMachineScope)를 직접 구동 · 기대값은 손으로 적은 값.
// ===========================================================================================================================
const P22 = "2026-12-22";
const P23 = "2026-12-23";
const P24 = "2026-12-24";
// 받는함 표지 파일 한 개 -- 이름 날짜 · 이름 시각(HHMM) · 수정 시각(HH:MM:SS). 이름 날짜 = 수정 날짜(KST)라야 유효.
const wrapFile = (day, hm, hms, tag = "") => ({
  name: `${day}-${hm}-ORCH189-밤 정리 끝${tag}.md`,
  mtimeMs: kst(day, hms),
});
const WRAP_P22_2058 = wrapFile(P22, "2058", "20:58:00");
const WRAP_P23_0055 = wrapFile(P23, "0055", "00:55:00");
const WRAP_P23_2100 = wrapFile(P23, "2100", "21:00:00");
const MAX_AWAKE_MS = MAX_AWAKE_MIN * MIN;
// 새벽 공백(실측 값) -- 마지막 회차 12-23 01:13:30 · 절전 01:19:35 · 깸 08:28:30 · 다음 회차 08:43:30.
const probeEarly = (entries) =>
  core.judgeRestInterval({
    fromMs: kst(P23, "01:13:30"),
    toMs: kst(P23, "08:43:30"),
    markers: core.pickWrapUpMarkers(entries),
    sleeps: [{ startMs: kst(P23, "01:19:35"), endMs: kst(P23, "08:28:30") }],
    maxAwakeMs: MAX_AWAKE_MS,
  });
// 그날 밤 공백 -- 마지막 회차 12-23 21:13:30 · 절전 21:20:00 · 깸 12-24 08:28:30 · 다음 회차 08:43:30.
const probeNight = (entries) =>
  core.judgeRestInterval({
    fromMs: kst(P23, "21:13:30"),
    toMs: kst(P24, "08:43:30"),
    markers: core.pickWrapUpMarkers(entries),
    sleeps: [{ startMs: kst(P23, "21:20:00"), endMs: kst(P24, "08:28:30") }],
    maxAwakeMs: MAX_AWAKE_MS,
  });
const EARLY_REST = {
  rest: true,
  cause: "rest",
  awakeSegmentsMs: [6 * MIN + 5 * 1000, 15 * MIN],
};
const NIGHT_REST = {
  rest: true,
  cause: "rest",
  awakeSegmentsMs: [6 * MIN + 30 * 1000, 15 * MIN],
};

test("R18 탐침 A(지금): 표지 12-22 20:58 · 12-23 00:55 -- 새벽 공백(12-23 01:13:30 → 08:43:30)은 쉼 (옛 판도 같다)", () => {
  assert.deepEqual(probeEarly([WRAP_P22_2058, WRAP_P23_0055]), EARLY_REST);
});

test("R18 탐침 B(고칠 칸): 12-23 21:00 표지가 하나 더 생겨도 새벽 공백은 쉼 -- 옛 판은 12-23 표지를 21:00 하나만 남겨 sleep-before-marker(끊김)였다", () => {
  const entries = [WRAP_P22_2058, WRAP_P23_0055, WRAP_P23_2100];
  assert.deepEqual(probeEarly(entries), EARLY_REST);
  assert.deepEqual(
    core.pickWrapUpMarkers(entries).map((m) => [m.day, m.atMs]),
    [
      [P22, kst(P22, "20:58:00")],
      [P23, kst(P23, "00:55:00")],
      [P23, kst(P23, "21:00:00")],
    ],
    "12-23 표지 둘이 모두 남는다(시각 오름차순)",
  );
});

test("R18 탐침 C · D: 그날 밤 공백(12-23 21:13:30 → 12-24 08:43:30)은 새 표지가 없어도(C) 있어도(D) 쉼 -- 옛 판도 같다", () => {
  assert.deepEqual(probeNight([WRAP_P22_2058, WRAP_P23_0055]), NIGHT_REST);
  assert.deepEqual(
    probeNight([WRAP_P22_2058, WRAP_P23_0055, WRAP_P23_2100]),
    NIGHT_REST,
  );
});

test("R18 자정 넘긴 정리: 마지막 회차 D 23:50 · 표지 D+1 00:03 · 같은 D+1 21:00 표지 하나 더 · 절전 D+1 00:05 = 쉼 (옛 판 = sleep-before-marker) · 21:00 표지만 있으면 끊김", () => {
  const base = {
    fromMs: kst(D18, "23:50:00"),
    toMs: kst(D19, "08:00:00"),
    sleeps: [{ startMs: kst(D19, "00:05:00"), endMs: kst(D19, "07:50:00") }],
    maxAwakeMs: MAX_AWAKE_MS,
  };
  const both = core.judgeRestInterval({
    ...base,
    markers: core.pickWrapUpMarkers([
      wrapFile(D19, "0003", "00:03:00"),
      wrapFile(D19, "2100", "21:00:00"),
    ]),
  });
  assert.deepEqual(both, {
    rest: true,
    cause: "rest",
    awakeSegmentsMs: [15 * MIN, 10 * MIN],
  });
  const eveningOnly = core.judgeRestInterval({
    ...base,
    markers: core.pickWrapUpMarkers([wrapFile(D19, "2100", "21:00:00")]),
  });
  assert.equal(eveningOnly.rest, false);
  assert.equal(eveningOnly.cause, core.REST_CAUSE.SLEEP_BEFORE_MARKER);
});

test("R18 거짓 쉼 0: 같은 날 표지 둘이 «모두» 첫 절전 뒤 = sleep-before-marker · 전날 표지가 있어도 같은 · 이른 표지가 없으면 늦은 표지들은 뒤 잠을 덮지 못한다", () => {
  const afterBoth = [
    wrapFile(D18, "2030", "20:30:00"),
    wrapFile(D18, "2100", "21:00:00"),
  ];
  const gap = (entries) =>
    core.judgeRestInterval({
      fromMs: kst(D18, "20:13:30"),
      toMs: kst(D19, "08:58:30"),
      markers: core.pickWrapUpMarkers(entries),
      sleeps: [{ startMs: kst(D18, "20:19:49"), endMs: kst(D19, "08:44:25") }],
      maxAwakeMs: MAX_AWAKE_MS,
    });
  for (const entries of [
    afterBoth,
    [wrapFile(D17, "2018", "20:18:16"), ...afterBoth],
  ]) {
    const v = gap(entries);
    assert.equal(v.rest, false);
    assert.equal(v.cause, core.REST_CAUSE.SLEEP_BEFORE_MARKER);
  }
  // 이른 표지 하나만 더해지면(절전 «전») 같은 공백이 쉼 -- 대조.
  assert.equal(
    gap([wrapFile(D18, "1944", "19:44:49"), ...afterBoth]).cause,
    core.REST_CAUSE.REST,
  );
});

test("R18 거짓 쉼 0: 표지 없는 날 = no-marker · 전날 표지만 = no-marker · 이름 날짜 ≠ 수정 날짜 · 키워드 없는 파일은 표지가 아니어서 새 판에서도 끊김", () => {
  const gap = (entries) =>
    core.judgeRestInterval({
      fromMs: kst(D18, "20:13:30"),
      toMs: kst(D19, "08:58:30"),
      markers: core.pickWrapUpMarkers(entries),
      sleeps: [{ startMs: kst(D18, "20:19:49"), endMs: kst(D19, "08:44:25") }],
      maxAwakeMs: MAX_AWAKE_MS,
    });
  const noMarker = core.REST_CAUSE.NO_MARKER;
  assert.equal(gap([]).cause, noMarker, "표지 없음");
  assert.equal(
    gap([wrapFile(D17, "1944", "19:44:49"), wrapFile(D17, "2021", "20:21:00")])
      .cause,
    noMarker,
    "전날 표지만(둘이어도)",
  );
  assert.equal(
    gap([
      // 이름 날짜 12-18 · 수정 12-19 00:10 = 무시
      {
        name: "2026-12-18-1944-ORCH1-밤 정리 끝.md",
        mtimeMs: kst(D19, "00:10:00"),
      },
      // 키워드 없음
      { name: "2026-12-18-1900-ORCH1-통지.md", mtimeMs: kst(D18, "19:00:00") },
    ]).cause,
    noMarker,
    "무효 파일만",
  );
  for (const entries of [[], [wrapFile(D17, "1944", "19:44:49")]]) {
    assert.equal(gap(entries).rest, false);
  }
});

test("R18 고르기: 같은 날 셋 · 순서 뒤섞은 입력 = 전부 · 시각 오름차순 · 같은 시각이면 입력 순서 · 무효 파일(날짜 어긋남 · 키워드 없음 · 수정 시각 없음)은 여전히 빠진다", () => {
  const picked = core.pickWrapUpMarkers([
    wrapFile(D18, "2100", "21:00:00", "-c"),
    wrapFile(D18, "0100", "01:00:00", "-a"),
    wrapFile(D18, "1500", "15:00:00", "-b"),
    // 같은 시각 둘 -- 입력 순서(z 가 먼저)대로
    wrapFile(D19, "0800", "08:00:00", "-z"),
    wrapFile(D19, "0800", "08:00:00", "-y"),
    // 무효: 날짜 어긋남 · 키워드 없음 · 수정 시각 없음 · 날짜 꼴 아님
    {
      name: "2026-12-18-2300-ORCH1-밤 정리 끝-x.md",
      mtimeMs: kst(D19, "00:30:00"),
    },
    { name: "2026-12-18-2200-ORCH1-통지.md", mtimeMs: kst(D18, "22:00:00") },
    { name: "2026-12-18-2200-ORCH1-밤 정리 끝-w.md" },
    { name: "밤 정리 끝-메모.md", mtimeMs: kst(D18, "22:00:00") },
  ]);
  assert.deepEqual(
    picked.map((m) => [m.day, m.atMs, m.name]),
    [
      [D18, kst(D18, "01:00:00"), "2026-12-18-0100-ORCH189-밤 정리 끝-a.md"],
      [D18, kst(D18, "15:00:00"), "2026-12-18-1500-ORCH189-밤 정리 끝-b.md"],
      [D18, kst(D18, "21:00:00"), "2026-12-18-2100-ORCH189-밤 정리 끝-c.md"],
      [D19, kst(D19, "08:00:00"), "2026-12-19-0800-ORCH189-밤 정리 끝-z.md"],
      [D19, kst(D19, "08:00:00"), "2026-12-19-0800-ORCH189-밤 정리 끝-y.md"],
    ],
  );
});

test("R18 계수: 같은 날 새벽 · 밤 표지 둘이면 그 새벽 공백이 풀려 그날을 일한 날로 센다 -- 밤 표지만이면(옛 판의 남김) 끊김", () => {
  // 12-18 줄(마지막 회차 23:50:00 · 꼬리 몫 = 24:00 - 23:50 = 10분 = 600,000 ms) → 12-19 08:00:00 첫 회차.
  const line = dayLine(D18, {
    first: "00:10:00",
    last: "23:50:00",
    gaps: { count: 1, totalMs: 10 * MIN },
  });
  const sleeps = [
    { startMs: kst(D19, "00:05:00"), endMs: kst(D19, "07:50:00") },
  ];
  const nowMs = kst(D19, "21:30:00");
  const today = {
    firstTickAtMs: kst(D19, "08:00:00"),
    windowStartMs: kst(D19, "08:00:00") - DAY,
  };
  const scopeWith = (entries) =>
    scopeOf(
      [line],
      nowMs,
      restInput({
        markers: core.pickWrapUpMarkers(entries),
        sleeps,
        today,
      }),
    );
  const both = scopeWith([
    wrapFile(D19, "0003", "00:03:00"),
    wrapFile(D19, "2100", "21:00:00"),
  ]);
  assert.equal(both.days, 1, "새벽 표지가 새벽 잠을 덮는다 -- 일한 날 1");
  assert.equal(both.lastBreak.day, D17, "그 앞 줄 없음에서 끊김");
  const eveningOnly = scopeWith([wrapFile(D19, "2100", "21:00:00")]);
  assert.equal(eveningOnly.days, 0);
  assert.equal(eveningOnly.lastBreak.day, D18);
  assert.deepEqual(eveningOnly.lastBreak.reasons, ["관측 공백 1구간"]);
});

// ===========================================================================================================================
// R15 전원 기록 XML 해석 · 절전 구간 짝짓기
// ===========================================================================================================================
const xmlEvent = ({ provider, id, time, attrs = "" }) =>
  `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System>` +
  `<Provider Name='${provider}' Guid='{331C3B3A-2005-44C2-AC5E-77220C37D6B4}'/>` +
  `<EventID${attrs}>${id}</EventID><Version>0</Version><Level>4</Level>` +
  `<TimeCreated SystemTime='${time}'/><Channel>System</Channel></System><EventData/></Event>`;
const KP = "Microsoft-Windows-Kernel-Power";
const PT = "Microsoft-Windows-Power-Troubleshooter";

test("R15 wevtutil XML 해석: 절전(Kernel-Power 42) · 깨어남(Power-Troubleshooter 1) 만 · 소수 7자리 · Qualifiers 속성 · 큰따옴표 · 다른 공급자 같은 Id 는 건너뜀", () => {
  const xml = [
    xmlEvent({ provider: KP, id: 42, time: "2026-12-16T11:19:49.1234567Z" }),
    xmlEvent({
      provider: PT,
      id: 1,
      time: "2026-12-17T23:44:25.5Z",
      attrs: " Qualifiers='16384'",
    }),
    // 다른 공급자 · 같은 Id -- 건너뜀(malformed 아님)
    xmlEvent({
      provider: "Microsoft-Windows-Kernel-General",
      id: 1,
      time: "2026-12-16T11:00:00.000Z",
    }),
    // 같은 공급자 · 다른 Id(107 재개) -- 건너뜀
    xmlEvent({ provider: KP, id: 107, time: "2026-12-16T11:19:51.000Z" }),
  ]
    .join("\n")
    .replace(
      "SystemTime='2026-12-16T11:19:49.1234567Z'",
      'SystemTime="2026-12-16T11:19:49.1234567Z"',
    );
  const parsed = core.parseSleepEventsXml(xml);
  assert.equal(parsed.malformed, 0);
  assert.deepEqual(parsed.events, [
    { kind: "sleep", atMs: Date.parse("2026-12-16T11:19:49.123Z") },
    { kind: "wake", atMs: Date.parse("2026-12-17T23:44:25.500Z") },
  ]);
});

test("R15 XML 해석: 모양이 깨진 사건(시각 · Id · 공급자 없음)은 건너뛰되 malformed 로 센다 · 빈 입력 · 사건 없음 = 사건 0", () => {
  const broken = [
    `<Event><System><Provider Name='${KP}'/><EventID>42</EventID></System></Event>`,
    `<Event><System><EventID>42</EventID><TimeCreated SystemTime='2026-12-16T11:19:49.000Z'/></System></Event>`,
    `<Event><System><Provider Name='${KP}'/><EventID>x</EventID><TimeCreated SystemTime='2026-12-16T11:19:49.000Z'/></System></Event>`,
    `<Event><System><Provider Name='${KP}'/><EventID>42</EventID><TimeCreated SystemTime='어제'/></System></Event>`,
  ].join("");
  const parsed = core.parseSleepEventsXml(broken);
  assert.equal(parsed.malformed, 4);
  assert.deepEqual(parsed.events, []);
  assert.deepEqual(core.parseSleepEventsXml(""), { events: [], malformed: 0 });
  assert.deepEqual(core.parseSleepEventsXml(null), {
    events: [],
    malformed: 0,
  });
  assert.deepEqual(core.parseSleepEventsXml("<Events></Events>"), {
    events: [],
    malformed: 0,
  });
});

test("R15 XML 해석: 시각이 뒤섞여 와도 시각 오름차순으로 돌려준다", () => {
  const xml =
    xmlEvent({ provider: PT, id: 1, time: "2026-12-17T01:00:00.000Z" }) +
    xmlEvent({ provider: KP, id: 42, time: "2026-12-16T11:00:00.000Z" });
  assert.deepEqual(
    core.parseSleepEventsXml(xml).events.map((e) => e.kind),
    ["sleep", "wake"],
  );
});

test("R15 절전 구간 짝짓기: 절전 → 깨어남 = 한 구간 · 깨어남 없이 절전이 또 오면 앞 절전은 버림 · 절전 없는 깨어남 · 끝나지 않은 절전도 버림(짝 없음 수)", () => {
  const ev = (kind, atMs) => ({ kind, atMs });
  const paired = core.pairSleepIntervals([
    ev("wake", 10), // 짝 없음(절전 없는 깨어남)
    ev("sleep", 100),
    ev("wake", 200), // [100, 200]
    ev("sleep", 300),
    ev("sleep", 400), // 300 은 끝을 모름 -> 버림(짝 없음) · 새로 400 시작
    ev("wake", 500), // [400, 500]
    ev("sleep", 600), // 끝나지 않음 -> 짝 없음
  ]);
  assert.deepEqual(paired.intervals, [
    { startMs: 100, endMs: 200 },
    { startMs: 400, endMs: 500 },
  ]);
  assert.equal(paired.unpaired, 3);
  // 입력 순서가 뒤섞여도 시각순으로 짝짓는다 · 시각이 없는 사건은 버린다.
  const shuffled = core.pairSleepIntervals([
    ev("wake", 200),
    ev("sleep", 100),
    { kind: "sleep" },
  ]);
  assert.deepEqual(shuffled.intervals, [{ startMs: 100, endMs: 200 }]);
  assert.deepEqual(core.pairSleepIntervals(null), {
    intervals: [],
    unpaired: 0,
  });
  // 길이 0 구간(절전 = 깨어남 같은 순간)은 구간으로 세지 않는다.
  assert.deepEqual(
    core.pairSleepIntervals([ev("sleep", 100), ev("wake", 100)]).intervals,
    [],
  );
});

// ===========================================================================================================================
// 전원 기록 포트(기본 구현) -- 가짜 execFile · 플랫폼 주입(실제 wevtutil 호출 0)
// ===========================================================================================================================
test("전원 기록 포트: Windows 에서는 wevtutil qe System 질의(시각 하한 · /f:xml · 시간 제한 · 큰 출력 상한)를 한 번 부르고 XML 을 돌려준다", () => {
  const calls = [];
  const port = watchRun.createPowerLogPort({
    platform: "win32",
    timeoutMs: 1234,
    execFileFn: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return "<xml/>";
    },
  });
  const since = kst(D18, "00:00:00");
  const out = port({ sinceMs: since });
  assert.deepEqual(out, { ok: true, xml: "<xml/>" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "wevtutil");
  assert.deepEqual(calls[0].args.slice(0, 2), ["qe", "System"]);
  assert.ok(
    calls[0].args.some(
      (a) =>
        a.startsWith("/q:") &&
        a.includes("EventID=42") &&
        a.includes("EventID=1") &&
        a.includes("2026-12-17T15:00:00.000Z"),
    ),
    calls[0].args.join(" "),
  );
  assert.ok(calls[0].args.includes("/f:xml"));
  assert.equal(calls[0].opts.timeout, 1234, "시간 제한 주입");
  assert.equal(calls[0].opts.windowsHide, true);
  assert.ok(calls[0].opts.maxBuffer > 0);
});

test("전원 기록 포트 R13: 던짐(시간 초과 · 없음) · 시작 시각 없음 = {ok:false, reason} 한 줄 -- 던지지 않는다", () => {
  const throwing = watchRun.createPowerLogPort({
    platform: "win32",
    execFileFn: () => {
      throw new Error("spawnSync wevtutil ETIMEDOUT\n  at x");
    },
  });
  const out = throwing({ sinceMs: kst(D18, "00:00:00") });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "spawnSync wevtutil ETIMEDOUT", "첫 줄만");
  let called = 0;
  const noSince = watchRun.createPowerLogPort({
    platform: "win32",
    execFileFn: () => {
      called += 1;
      return "";
    },
  });
  assert.equal(noSince({ sinceMs: NaN }).ok, false);
  assert.equal(called, 0, "시작 시각을 모르면 부르지 않는다");
});

test("전원 기록 포트 리눅스 갈래: Windows 가 아니면 wevtutil 을 부르지 않고 «판독 불가» -- linux · darwin 흉내 (Linux CI 에서도 같은 출력)", () => {
  for (const platform of ["linux", "darwin"]) {
    let called = 0;
    const port = watchRun.createPowerLogPort({
      platform,
      execFileFn: () => {
        called += 1;
        return "<xml/>";
      },
    });
    const out = port({ sinceMs: kst(D18, "00:00:00") });
    assert.equal(called, 0, platform);
    assert.equal(out.ok, false);
    assert.ok(out.reason.includes("Windows 전용"), out.reason);
  }
});

// ===========================================================================================================================
// 수집(collectRestEvidence) -- 받는함 이름 · 수정 시각 · 전원 기록 포트(전부 주입)
// ===========================================================================================================================
const INBOX_FILES = {
  "2026-12-16-1944-ORCH181-밤 정리 끝-a.md": kst(D16, "19:44:49"),
  "2026-12-17-2021-ORCH183-밤 정리 끝-b.md": kst(D17, "20:18:16"),
  "2026-12-18-2055-ORCH185-밤 정리 끝(PM 잠금 4걸음 뒤).md": kst(
    D18,
    "20:54:36",
  ),
  "2026-12-18-1918-ORCH185-밤 정리 끝.md": kst(D18, "19:19:03"),
  "2026-12-18-1000-ORCH185-통지-다른 파일.md": kst(D18, "10:00:00"),
};
const SLEEP_XML = [
  xmlEvent({ provider: KP, id: 42, time: "2026-12-16T11:19:49.000Z" }),
  xmlEvent({ provider: PT, id: 1, time: "2026-12-16T23:44:25.000Z" }),
].join("\n");
function fakeInboxPorts({ files = INBOX_FILES, power } = {}) {
  const calls = { readdir: 0, stat: 0, power: 0, statPaths: [] };
  return {
    calls,
    ports: {
      readdirFn: () => {
        calls.readdir += 1;
        return Object.keys(files);
      },
      statFn: (p) => {
        calls.stat += 1;
        calls.statPaths.push(p);
        return { mtimeMs: files[path.basename(p)] };
      },
      readPowerLogFn:
        power ??
        (() => {
          calls.power += 1;
          return { ok: true, xml: SLEEP_XML };
        }),
    },
  };
}

test("수집: 받는함 «밤 정리 끝» 파일만 stat 하고(다른 파일은 stat 0) 표지 · 절전 구간을 돌려준다 -- 읽기 실패 0", async () => {
  const { ports, calls } = fakeInboxPorts();
  const ev = await watchRun.collectRestEvidence({
    inboxDir: "fixture-inbox",
    sinceMs: kst(D16, "00:00:00"),
    nowMs: kst(D17, "09:00:00"),
    ...ports,
  });
  assert.deepEqual(ev.unreadable, []);
  assert.deepEqual(
    ev.markers.map((m) => [m.day, m.atMs]),
    [
      [D16, kst(D16, "19:44:49")],
      [D17, kst(D17, "20:18:16")],
      [D18, kst(D18, "19:19:03")],
      [D18, kst(D18, "20:54:36")],
    ],
  );
  assert.deepEqual(ev.sleeps, [
    {
      startMs: Date.parse("2026-12-16T11:19:49.000Z"),
      endMs: Date.parse("2026-12-16T23:44:25.000Z"),
    },
  ]);
  assert.equal(calls.stat, 4, "키워드 파일 4개만 stat(통지 파일 stat 0)");
  assert.ok(
    calls.statPaths.every((p) => p.startsWith("fixture-inbox")),
    "받는함 경로는 인자로 받는다(코드에 경로 글자 0)",
  );
});

test("수집 R13: 받는함 경로 없음 · 읽기 실패 · 전원 기록 실패 · 깨진 사건 · 포트 예외 = 해당 증거 null + 사유(조용히 비우지 않는다)", async () => {
  const cases = [
    [
      "받는함 경로 없음",
      { inboxDir: null },
      {},
      (ev) => ev.markers === null && ev.unreadable[0] === "받는함 경로 없음",
    ],
    [
      "받는함 읽기 실패",
      { inboxDir: "fixture-inbox" },
      {
        readdirFn: () => {
          throw new Error("EACCES");
        },
      },
      (ev) =>
        ev.markers === null &&
        ev.unreadable[0] === "받는함 읽기 실패(EACCES)" &&
        ev.sleeps !== null,
    ],
    [
      "전원 기록 실패",
      { inboxDir: "fixture-inbox" },
      { readPowerLogFn: () => ({ ok: false, reason: "시간 제한" }) },
      (ev) =>
        ev.sleeps === null &&
        ev.unreadable[0] === "전원 기록 판독 불가(시간 제한)" &&
        ev.markers !== null,
    ],
    [
      "깨진 사건",
      { inboxDir: "fixture-inbox" },
      {
        readPowerLogFn: () => ({
          ok: true,
          xml: `<Event><System><Provider Name='${KP}'/><EventID>42</EventID></System></Event>`,
        }),
      },
      (ev) =>
        ev.sleeps === null &&
        ev.unreadable[0] === "전원 기록 일부 판독 불가(깨진 사건 1건)",
    ],
    [
      "포트 예외",
      { inboxDir: "fixture-inbox" },
      {
        readPowerLogFn: () => {
          throw new Error("포트 폭발");
        },
      },
      (ev) =>
        ev.sleeps === null &&
        ev.unreadable[0] === "전원 기록 읽기 예외(포트 폭발)",
    ],
  ];
  for (const [name, args, portOver, check] of cases) {
    const { ports } = fakeInboxPorts();
    const ev = await watchRun.collectRestEvidence({
      sinceMs: kst(D16, "00:00:00"),
      nowMs: kst(D17, "09:00:00"),
      ...args,
      ...ports,
      ...portOver,
    });
    assert.ok(check(ev), `${name}: ${JSON.stringify(ev)}`);
  }
});

test("수집: 파일 하나의 stat 실패는 그 파일만 표지에서 빠진다(쉼이 줄어드는 쪽) · 던지지 않는다", async () => {
  const { ports } = fakeInboxPorts();
  const ev = await watchRun.collectRestEvidence({
    inboxDir: "fixture-inbox",
    sinceMs: kst(D16, "00:00:00"),
    nowMs: kst(D17, "09:00:00"),
    ...ports,
    statFn: (p) => {
      if (p.includes("2026-12-17")) throw new Error("ENOENT");
      return { mtimeMs: INBOX_FILES[path.basename(p)] };
    },
  });
  assert.deepEqual(
    ev.markers.map((m) => m.day),
    [D16, D18, D18],
  );
  assert.deepEqual(ev.unreadable, []);
});

// ===========================================================================================================================
// 순수 보조 -- 증거 시작 시각 · 오늘 경계
// ===========================================================================================================================
test("restEvidenceSinceMs: 시작 날짜 앞 마지막 줄의 마지막 회차가 속한 날 0시 · 앞 줄이 없으면 시작 날짜 전날 0시 · 앞 줄이 아닌 줄은 무시", () => {
  const lines = [LINE16(), LINE17(), LINE18()];
  assert.equal(
    core.restEvidenceSinceMs({ lines, fromDay: D18 }),
    kst(D17, "00:00:00"),
    "12-17 줄의 마지막 회차 12-17 22:58:31 -> 12-17 0시",
  );
  assert.equal(
    core.restEvidenceSinceMs({ lines, fromDay: D16 }),
    kst(D15, "00:00:00"),
    "앞 줄 없음 -> 시작 날짜 전날 0시",
  );
  assert.equal(
    core.restEvidenceSinceMs({
      lines: [{ ...LINE16(), schema: "other" }, { day: "x" }, null],
      fromDay: D18,
    }),
    kst(D17, "00:00:00"),
  );
  assert.equal(
    core.restEvidenceSinceMs({ lines: null, fromDay: D18 }),
    kst(D17, "00:00:00"),
  );
});

test("restTodayBoundary: 오늘 첫 회차 전(회차 0) = 지금 · 지금 창 시작 / 첫 회차 있음 = 그 값(창 시작 없으면 첫 회차 - 창) / 오늘 아닌 상태 · 모름 = null", () => {
  const nowMs = kst(D20, "05:58:30");
  const windowMs = DAY;
  assert.deepEqual(
    core.restTodayBoundary({ state: { day: D20, ticks: 0 }, nowMs, windowMs }),
    { firstTickAtMs: nowMs, windowStartMs: nowMs - DAY },
  );
  assert.deepEqual(
    core.restTodayBoundary({
      state: {
        day: D20,
        ticks: 3,
        firstTickAtMs: kst(D20, "05:58:30"),
        firstWindowStartMs: kst(D19, "05:58:30"),
      },
      nowMs: kst(D20, "06:28:30"),
      windowMs,
    }),
    {
      firstTickAtMs: kst(D20, "05:58:30"),
      windowStartMs: kst(D19, "05:58:30"),
    },
  );
  assert.deepEqual(
    core.restTodayBoundary({
      state: { day: D20, ticks: 3, firstTickAtMs: kst(D20, "05:58:30") },
      nowMs: kst(D20, "06:28:30"),
      windowMs,
    }),
    {
      firstTickAtMs: kst(D20, "05:58:30"),
      windowStartMs: kst(D19, "05:58:30"),
    },
  );
  for (const bad of [
    { state: null, nowMs, windowMs },
    { state: { day: D19, ticks: 0 }, nowMs, windowMs },
    { state: { day: D20, ticks: "x" }, nowMs, windowMs },
    { state: { day: D20, ticks: 2 }, nowMs, windowMs },
    { state: { day: D20, ticks: 0 }, nowMs: NaN, windowMs },
    { state: { day: D20, ticks: 0 }, nowMs, windowMs: undefined },
  ]) {
    assert.equal(core.restTodayBoundary(bad), null);
  }
});

// ===========================================================================================================================
// 보고 줄 · 자격 줄 -- 규칙 켜짐 토막은 켜진 줄에만
// ===========================================================================================================================
test("보고 줄: 쉼 규칙이 켜진 줄에만 «잔 날 N일» · «쉼 규칙 켜짐(시작 날짜 · 분 값)» 토막 · 꺼진 줄(쉼 입력 없음)은 그 토막이 0 · 잔 날도 달력 기간에 든다", () => {
  const open = sleptScope({ windowStartMs: kst(D18, "21:43:31") });
  const on = core.renderMachineScopeLine(open);
  assert.ok(
    on.includes("잔 날 1일(하루 통째로 잔 날 · GitHub 창 구멍 0 일 때만"),
    on,
  );
  assert.ok(
    on.includes(
      `밤 정리 뒤 쉼 규칙 켜짐(${REST_FROM}부터 · 받는함 표지 ∧ 전원 기록 절전 ∧ 깨어 있던 토막마다 ≤ ${MAX_AWAKE_MIN}분`,
    ),
    on,
  );
  assert.ok(on.includes("달력 기간 2026-12-16~2026-12-19"), on);
  const off = core.renderMachineScopeLine(
    scopeOf([nightLine()], NIGHT_NOW, null),
  );
  assert.equal(off.includes("잔 날"), false);
  assert.equal(off.includes("쉼 규칙"), false);
  assert.equal(off.includes("쉼 입력"), false);
});

test("자격 줄: 쉼 규칙이 켜진 범위 기준(충족)만 «잔 날» 토막을 싣는다 · 꺼진 범위 기준은 옛 줄 모양", () => {
  const kinds = [
    {
      id: "k1",
      name: "n",
      plain: "p",
      source: "s",
      handling: "partial-scope",
    },
  ];
  const metScope = (rest) => ({
    known: true,
    met: true,
    days: 7,
    skippedDays: 0,
    fromDay: D16,
    toDay: D20,
    observationDays: 7,
    minDeliveredPerDay: 3,
    criterionChangedOn: "2026-11-01",
    lowDayHandling: "skip",
    ...(rest ? { sleptDays: 1, rest: { on: true } } : {}),
  });
  const on = core.renderQualificationLine(
    core.computeQualification({ machineScope: metScope(true), kinds }),
  );
  assert.ok(
    on.includes(" · 잔 날 1일(쉼 규칙 · 달력 기간 2026-12-16~2026-12-20)"),
    on,
  );
  const off = core.renderQualificationLine(
    core.computeQualification({ machineScope: metScope(false), kinds }),
  );
  assert.equal(off.includes("잔 날"), false);
  assert.deepEqual(
    Object.keys(
      core.computeQualification({ machineScope: metScope(false), kinds }),
    ).includes("sleptDays"),
    false,
  );
});

// ===========================================================================================================================
// 설정 v3 · v4 (보고 진입점 · 합성 origin/master) -- R2 · R11 · R12
// ===========================================================================================================================
const CONFIG_PATH = "scripts/supervisor/partial-count-machine-scope.json";
const V3 = "partial-count-machine-scope/v3";
const V4 = "partial-count-machine-scope/v4";
const FAIL404 = { ok: false, status: 404, json: null, linkHeader: null };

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
function buildRepo(config) {
  const dir = tmpDir("nc-rest-night-repo-");
  git(dir, ["init", "-q"]);
  fs.mkdirSync(path.join(dir, "scripts", "supervisor"), { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), "fixture\n", "utf8");
  if (config !== null) {
    fs.writeFileSync(path.join(dir, CONFIG_PATH), config, "utf8");
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "root"]);
  git(dir, [
    "remote",
    "add",
    "origin",
    "https://github.com/example/fixture.git",
  ]);
  git(dir, ["update-ref", "refs/remotes/origin/master", "HEAD"]);
  return dir;
}
const v3Config = (over = {}) =>
  JSON.stringify({ schema_version: V3, ...CFG, ...over });
const v4Config = (over = {}) =>
  JSON.stringify({
    schema_version: V4,
    ...CFG,
    restAfterWrapUp: true,
    restAfterWrapUpFrom: REST_FROM,
    restMaxAwakeMinutes: MAX_AWAKE_MIN,
    ...over,
  });

// 보고서 바이트 비교 칸이 있어 «경로 값» 이 회차마다 달라지면 안 된다 -- 보고 입력 폴더는 시험 파일 하나에 하나(합성 · 배달 영수증만 빈 파일 · 나머지는 없는 파일 경로)다.
// 배달 0건 = 빈 합성 영수증 파일(파일 없음은 «배달 모름» 이라 쉼 판정이 안 된다).
const emptyReceipts = (root) => {
  const file = path.join(root, "none.jsonl");
  fs.writeFileSync(file, "", "utf8");
  return file;
};
let sharedRunRoot = null;
async function runReport(repoDir, nowMs, extra = {}) {
  sharedRunRoot ??= tmpDir("nc-rest-night-run-");
  const root = sharedRunRoot;
  return report.runPartialCountOnce({
    now: nowMs,
    repoRoot: repoDir,
    dispatchReceiptsPath: emptyReceipts(root),
    watchLogPath: path.join(root, "watch.log"),
    extraRepoRoots: [],
    archiveRoot: path.join(root, "archive-missing"),
    fetchJson: async () => FAIL404,
    git: report.createProcessGitPort(repoDir),
    gitWorktreeListExecFn: () => "",
    ...extra,
  });
}
const SCOPE_PREFIX = "기계 계수 범위 기준: ";
const scopeLineOf = (text) =>
  text.split("\n").find((l) => l.startsWith(SCOPE_PREFIX));

// 가짜 쉼 수집 결선 -- 호출 수를 센다.
function countingRestSource({ today = null, evidence } = {}) {
  const calls = [];
  return {
    calls,
    source: {
      today,
      collect: async (args) => {
        calls.push(args);
        return evidence ?? { markers: MARKERS, sleeps: SLEEPS, unreadable: [] };
      },
    },
  };
}
const REAL_NOW = kst(D20, "05:58:30");
const REAL_TODAY_STATE = { day: D20, ticks: 0 };
const DESIGN_LINES = () => [LINE16(), LINE17(), LINE18()];

test("R2 · R11 설정 v3: 쉼 수집 결선이 있어도 호출 0 회 -- 보고 줄이 쉼 입력 없이 돌린 줄과 같고 «잔 날» · «쉼 규칙» 토막 0 · 마지막 끊김 = 줄 없음", async () => {
  const repo = buildRepo(v3Config());
  const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
  const withSource = await runReport(repo, REAL_NOW, {
    machineScopeDailyLines: DESIGN_LINES(),
    machineScopeRest: source,
  });
  const without = await runReport(repo, REAL_NOW, {
    machineScopeDailyLines: DESIGN_LINES(),
  });
  assert.equal(calls.length, 0, "v3 에서 수집 호출 0");
  assert.equal(withSource.reportText, without.reportText, "보고서 바이트 같음");
  const line = scopeLineOf(withSource.reportText);
  assert.ok(
    line.startsWith(`${SCOPE_PREFIX}미충족 — 일한 날 0일 / 기준 7일`),
    line,
  );
  assert.ok(line.includes("마지막 끊김 2026-12-19 줄 없음"), line);
  assert.equal(/잔 날|쉼 규칙|쉼 입력/.test(line), false);
});

test("R2 · R11 설정 v4 끔(restAfterWrapUp = false): v3 와 같은 거동 -- 수집 호출 0 회 · 보고 줄이 v3 줄과 같다", async () => {
  const v3 = await runReport(buildRepo(v3Config()), REAL_NOW, {
    machineScopeDailyLines: DESIGN_LINES(),
  });
  const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
  const off = await runReport(
    buildRepo(v4Config({ restAfterWrapUp: false })),
    REAL_NOW,
    { machineScopeDailyLines: DESIGN_LINES(), machineScopeRest: source },
  );
  assert.equal(calls.length, 0);
  assert.equal(off.reportText, v3.reportText);
});

test("R11 설정 v4 켬: 수집을 1회 부르고(시작 시각 = 시작 날짜 앞 마지막 줄의 날 0시 · 지금 = 인자 시계) 쉼으로 12-19 에서 «GitHub 창 구멍 8시간 15분» 끊김 · 규칙 켜짐 토막이 줄에 실린다", async () => {
  const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
  const out = await runReport(buildRepo(v4Config()), REAL_NOW, {
    machineScopeDailyLines: DESIGN_LINES(),
    machineScopeRest: source,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    sinceMs: kst("2026-12-09", "00:00:00"),
    nowMs: REAL_NOW,
  });
  const line = scopeLineOf(out.reportText);
  assert.ok(
    line.includes("마지막 끊김 2026-12-19 잔 동안 GitHub 창 구멍 8시간 15분"),
    line,
  );
  assert.ok(line.includes("밤 정리 뒤 쉼 규칙 켜짐(2026-12-10부터"), line);
  assert.ok(line.includes("잔 날 0일"), line);
});

test("R11 설정 v4 켬 · 하룻밤: 12-16 · 12-17 두 줄 + 오늘 12-18 첫 회차 -- 쉼으로 두 날 모두 일한 날(달력 기간 12-16~12-17) · v3 는 같은 입력에서 일한 날 0", async () => {
  const nowMs = kst(D18, "07:28:30");
  const lines = [LINE16(), LINE17()];
  const { source } = countingRestSource({ today: { day: D18, ticks: 0 } });
  const v4 = await runReport(buildRepo(v4Config()), nowMs, {
    machineScopeDailyLines: lines,
    machineScopeRest: source,
  });
  const l4 = scopeLineOf(v4.reportText);
  assert.ok(
    l4.startsWith(`${SCOPE_PREFIX}미충족 — 일한 날 2일 / 기준 7일`),
    l4,
  );
  assert.ok(l4.includes("달력 기간 2026-12-16~2026-12-17"), l4);
  assert.ok(l4.includes("마지막 끊김 2026-12-15 줄 없음"), l4);
  const v3 = await runReport(buildRepo(v3Config()), nowMs, {
    machineScopeDailyLines: lines,
  });
  const l3 = scopeLineOf(v3.reportText);
  assert.ok(
    l3.startsWith(`${SCOPE_PREFIX}미충족 — 일한 날 0일 / 기준 7일`),
    l3,
  );
  assert.ok(
    l3.includes(
      "마지막 끊김 2026-12-17 관측 공백 2구간, 마지막 회차가 자정 전에 끊김",
    ),
    l3,
  );
});

test("R11 수집 결선이 없거나 던지거나 증거가 비면(v4 켬) = 판독 불가(쉼 0 · 옛 규칙) -- 보고서는 계속 써지고 줄에 사유가 실린다", async () => {
  const nowMs = kst(D18, "07:28:30");
  const lines = [LINE16(), LINE17()];
  const repo = buildRepo(v4Config());
  const none = await runReport(repo, nowMs, { machineScopeDailyLines: lines });
  assert.ok(
    scopeLineOf(none.reportText).includes(
      "쉼 입력 판독 불가: 쉼 입력 수집 결선 없음",
    ),
  );
  assert.ok(
    scopeLineOf(none.reportText).startsWith(
      `${SCOPE_PREFIX}미충족 — 일한 날 0일`,
    ),
  );
  const thrown = await runReport(repo, nowMs, {
    machineScopeDailyLines: lines,
    machineScopeRest: {
      today: null,
      collect: async () => {
        throw new Error("수집 폭발\n두 번째 줄");
      },
    },
  });
  const tl = scopeLineOf(thrown.reportText);
  assert.ok(
    tl.includes("쉼 입력 판독 불가: 쉼 입력 수집 예외(수집 폭발 두 번째 줄)"),
    tl,
  );
  assert.ok(tl.startsWith(`${SCOPE_PREFIX}미충족 — 일한 날 0일`), tl);
  const empty = await runReport(repo, nowMs, {
    machineScopeDailyLines: lines,
    machineScopeRest: {
      today: { day: D18, ticks: 0 },
      collect: async () => ({}),
    },
  });
  assert.ok(
    scopeLineOf(empty.reportText).startsWith(
      `${SCOPE_PREFIX}미충족 — 일한 날 0일`,
    ),
  );
});

test("R12 v4 모양 오류 = UNKNOWN(설정 읽기 실패) -- 쉼 세 칸 누락 · 타입 오류 · 날짜 오류 · 분 값 0 · 음수 · 소수 · 문자열 · 수집 호출 0 · 충족도 미충족도 아니다", async () => {
  const bad = {
    "restAfterWrapUp 누락": { restAfterWrapUp: undefined },
    "restAfterWrapUp 문자열": { restAfterWrapUp: "true" },
    "restAfterWrapUp 숫자": { restAfterWrapUp: 1 },
    "From 누락": { restAfterWrapUpFrom: undefined },
    "From 날짜 아님": { restAfterWrapUpFrom: "2026-02-30" },
    "From 꼴 오류": { restAfterWrapUpFrom: "12/10" },
    "분 값 누락": { restMaxAwakeMinutes: undefined },
    "분 값 0": { restMaxAwakeMinutes: 0 },
    "분 값 음수": { restMaxAwakeMinutes: -5 },
    "분 값 소수": { restMaxAwakeMinutes: 2.5 },
    "분 값 문자열": { restMaxAwakeMinutes: "20" },
    "v3 칸 오류(관측 일수 0)": { observationDays: 0 },
  };
  for (const [name, over] of Object.entries(bad)) {
    const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
    const out = await runReport(buildRepo(v4Config(over)), REAL_NOW, {
      machineScopeDailyLines: DESIGN_LINES(),
      machineScopeRest: source,
    });
    const line = scopeLineOf(out.reportText);
    assert.match(
      line,
      /UNKNOWN\(설정 읽기 실패: 스키마 불일치\(partial-count-machine-scope\/v4/,
      name,
    );
    assert.equal(/충족|미충족/.test(line), false, name);
    assert.equal(calls.length, 0, `${name}: 수집 호출 0`);
  }
});

test("R12 v3 인데 v4 쉼 칸을 같이 적으면(스키마 이름은 v3) 쉼 칸은 읽지 않는다 = 꺼짐 · v4 이름인데 v3 칸 오류는 v4 사유 문면 · 모르는 스키마는 옛 문면 그대로", async () => {
  const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
  const hybrid = await runReport(
    buildRepo(
      v3Config({
        restAfterWrapUp: true,
        restAfterWrapUpFrom: REST_FROM,
        restMaxAwakeMinutes: MAX_AWAKE_MIN,
      }),
    ),
    REAL_NOW,
    { machineScopeDailyLines: DESIGN_LINES(), machineScopeRest: source },
  );
  assert.equal(calls.length, 0, "v3 이름 = 쉼 꺼짐");
  assert.ok(
    scopeLineOf(hybrid.reportText).includes("마지막 끊김 2026-12-19 줄 없음"),
  );
  const unknownSchema = await runReport(
    buildRepo(v3Config({ schema_version: "other/v9" })),
    REAL_NOW,
    { machineScopeDailyLines: DESIGN_LINES() },
  );
  assert.ok(
    scopeLineOf(unknownSchema.reportText).includes(
      "UNKNOWN(설정 읽기 실패: 스키마 불일치(partial-count-machine-scope/v3 · observationDays",
    ),
    "옛 사유 문면 그대로",
  );
});

// ===========================================================================================================================
// watch-run 결선 -- 보고 단계 옵션 machineScopeRest · 설정 v3 에서 포트 호출 0 · v4 에서 받는함 · 전원 기록 1 회
// ===========================================================================================================================
function writeWatchDir(lines) {
  const dir = tmpDir("nc-rest-night-watch-");
  fs.writeFileSync(
    path.join(dir, "partial-count-daily.jsonl"),
    lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
    "utf8",
  );
  return dir;
}
async function runStep({ configText, nowMs, lines, ports }) {
  const repo = buildRepo(configText);
  const watchDir = writeWatchDir(lines);
  const root = tmpDir("nc-rest-night-step-");
  await watchRun.runPartialCountStep({
    watchDir,
    now: nowMs,
    restPorts: ports,
    options: {
      repoRoot: repo,
      dispatchReceiptsPath: emptyReceipts(root),
      watchLogPath: path.join(root, "watch.log"),
      extraRepoRoots: [],
      archiveRoot: path.join(root, "archive-missing"),
      fetchJson: async () => FAIL404,
      git: report.createProcessGitPort(repo),
      gitWorktreeListExecFn: () => "",
      inboxDir: "fixture-inbox",
    },
  });
  return fs.readFileSync(
    path.join(watchDir, "partial-count-report.md"),
    "utf8",
  );
}

test("결선 R2 · R11: 설정 v3 에서 감시 단계가 받는함 읽기 · stat · 전원 기록 포트를 한 번도 부르지 않는다(가짜 포트 호출 수 = 0) -- 새 수집 0 회", async () => {
  const { ports, calls } = fakeInboxPorts();
  const text = await runStep({
    configText: v3Config(),
    nowMs: kst(D18, "07:28:30"),
    lines: [LINE16(), LINE17()],
    ports,
  });
  assert.deepEqual(
    [calls.readdir, calls.stat, calls.power],
    [0, 0, 0],
    "readdir · stat · 전원 기록 호출 0",
  );
  assert.ok(scopeLineOf(text).includes("일한 날 0일"), scopeLineOf(text));
});

test("결선: 설정 v4 켬 -- 받는함 읽기 1 · 키워드 파일 stat · 전원 기록 포트 1 회를 부르고 쉼으로 12-16 · 12-17 이 일한 날(감시 단계 → 보고 단계 → 계산 종단)", async () => {
  const xml = [
    xmlEvent({ provider: KP, id: 42, time: "2026-12-16T11:19:49.000Z" }), // 12-16 20:19:49 KST
    xmlEvent({ provider: PT, id: 1, time: "2026-12-16T23:44:25.000Z" }), // 12-17 08:44:25 KST
    xmlEvent({ provider: KP, id: 42, time: "2026-12-17T13:58:52.000Z" }), // 12-17 22:58:52 KST
    xmlEvent({ provider: PT, id: 1, time: "2026-12-17T22:17:13.000Z" }), // 12-18 07:17:13 KST
  ].join("\n");
  const { ports, calls } = fakeInboxPorts({
    power: (args) => {
      calls.power += 1;
      calls.powerArgs = args;
      return { ok: true, xml };
    },
  });
  const text = await runStep({
    configText: v4Config(),
    nowMs: kst(D18, "07:28:30"),
    lines: [LINE16(), LINE17()],
    ports,
  });
  assert.equal(calls.readdir, 1);
  assert.equal(calls.power, 1);
  assert.equal(calls.stat, 4, "키워드 파일만");
  assert.equal(calls.powerArgs.nowMs, kst(D18, "07:28:30"), "시계는 인자(now)");
  assert.equal(calls.powerArgs.sinceMs, kst("2026-12-09", "00:00:00"));
  const line = scopeLineOf(text);
  assert.ok(
    line.startsWith(`${SCOPE_PREFIX}미충족 — 일한 날 2일 / 기준 7일`),
    line,
  );
  assert.ok(line.includes("달력 기간 2026-12-16~2026-12-17"), line);
});

test("결선 R13: 설정 v4 켬 · 전원 기록 판독 불가 -- 쉼 0(일한 날 0) · 줄에 판독 불가 사유 · 보고서는 정상으로 써진다", async () => {
  const { ports } = fakeInboxPorts({
    power: () => ({ ok: false, reason: "시간 제한" }),
  });
  const text = await runStep({
    configText: v4Config(),
    nowMs: kst(D18, "07:28:30"),
    lines: [LINE16(), LINE17()],
    ports,
  });
  const line = scopeLineOf(text);
  assert.ok(line.includes("일한 날 0일"), line);
  assert.ok(
    line.includes("쉼 입력 판독 불가: 전원 기록 판독 불가(시간 제한)"),
    line,
  );
  assert.ok(
    line.includes(
      "관측 공백 2구간(쉼 판정 불가 전원 기록 판독 불가(시간 제한))",
    ),
    line,
  );
});

test("결선: 감시 단계 옵션에 machineScopeRest({today, collect}) 가 실리고 옵션 inboxDir 은 그대로 · 기존 옵션 키는 건드리지 않는다", async () => {
  let captured = null;
  const watchDir = writeWatchDir([LINE16()]);
  await watchRun.runPartialCountStep({
    watchDir,
    now: kst(D17, "08:58:30"),
    runPartialCountOnceFn: async (options) => {
      captured = options;
      return { reportText: "x\n" };
    },
    options: { inboxDir: "fixture-inbox", marker: "kept" },
  });
  assert.equal(typeof captured.machineScopeRest.collect, "function");
  assert.equal(captured.machineScopeRest.today.day, D17, "오늘 일별 상태");
  assert.equal(captured.machineScopeRest.today.ticks, 0);
  assert.equal(captured.inboxDir, "fixture-inbox");
  assert.equal(captured.marker, "kept");
  assert.deepEqual(
    captured.machineScopeDailyLines.map((l) => l.day),
    [D16],
  );
});

test("결선: buildMachineScopeRestSource 의 collect 는 게으르다 -- 만들기만 해서는 포트 호출 0 · 부를 때 받는함 경로 · 포트를 쓴다", async () => {
  const { ports, calls } = fakeInboxPorts();
  const source = watchRun.buildMachineScopeRestSource({
    inboxDir: "fixture-inbox",
    today: { day: D18, ticks: 0 },
    ports,
  });
  assert.deepEqual([calls.readdir, calls.stat, calls.power], [0, 0, 0]);
  assert.deepEqual(source.today, { day: D18, ticks: 0 });
  const ev = await source.collect({
    sinceMs: kst(D16, "00:00:00"),
    nowMs: kst(D17, "09:00:00"),
  });
  assert.equal(calls.readdir, 1);
  assert.equal(calls.power, 1);
  assert.equal(ev.markers.length, 4);
});

// ===========================================================================================================================
// 실물 설정 v4(쉼 켜짐 · HYK-255-night-rest-on-2 = 조각 2) · 코드에 문턱 · 컷 · 분 값 · 날짜 글자 없음
// ===========================================================================================================================
test("실물 설정 파일은 v4(쉼 켜짐) -- 쉼 세 칸 = 켜짐 · «YYYY-MM-DD» · 양의 정수 · 같은 파서가 읽어 «쉼 규칙 켜짐(시작 날짜 · 분 값)» 토막을 낸다(UNKNOWN 아님)", async () => {
  const raw = fs.readFileSync(
    new URL("./partial-count-machine-scope.json", import.meta.url),
    "utf8",
  );
  const cfg = JSON.parse(raw);
  assert.equal(cfg.schema_version, V4);
  assert.equal(cfg.restAfterWrapUp, true);
  assert.match(cfg.restAfterWrapUpFrom, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(
    Number.isInteger(cfg.restMaxAwakeMinutes) && cfg.restMaxAwakeMinutes > 0,
    "쉼 토막 상한 = 양의 정수",
  );
  // 실물 본문을 합성 origin/master 에 그대로 심으면 프로덕션 보고 경로의 같은 파서가 읽는다 -- 값은 파일에서 읽은 값과 비교한다.
  const { source, calls } = countingRestSource({ today: REAL_TODAY_STATE });
  const out = await runReport(buildRepo(raw), REAL_NOW, {
    machineScopeDailyLines: DESIGN_LINES(),
    machineScopeRest: source,
  });
  const line = scopeLineOf(out.reportText);
  assert.equal(line.includes("UNKNOWN"), false, line);
  assert.ok(
    line.includes(
      `밤 정리 뒤 쉼 규칙 켜짐(${cfg.restAfterWrapUpFrom}부터 · 받는함 표지 ∧ 전원 기록 절전 ∧ 깨어 있던 토막마다 ≤ ${cfg.restMaxAwakeMinutes}분`,
    ),
    line,
  );
  assert.ok(calls.length <= 1, "수집은 회차당 한 번 이하");
});

test("코드 리터럴 0: 쉼 분 값 · 시작 날짜 · 합성 설정 값이 core · report · watch-run 코드에 글자로 없다(주석 제외) -- 설정에서만 온다", () => {
  const stripped = (file) =>
    fs
      .readFileSync(new URL(`./${file}`, import.meta.url), "utf8")
      .replace(/\/\/.*$/gm, "");
  for (const file of [
    "partial-count-core.mjs",
    "partial-count-report.mjs",
    "watch-run.mjs",
  ]) {
    const src = stripped(file);
    assert.equal(
      /(restMaxAwakeMinutes|maxAwakeMinutes|maxAwakeMs)\s*[:=]\s*\d/.test(src),
      false,
      `${file} 에 분 값 대입 리터럴`,
    );
    assert.equal(
      /restAfterWrapUpFrom\s*[:=]\s*["']\d/.test(src),
      false,
      `${file} 에 시작 날짜 리터럴`,
    );
    for (const value of [REST_FROM, CFG.lastTickCutoffKst]) {
      assert.equal(src.includes(value), false, `${file} 에 «${value}» 리터럴`);
    }
  }
});

test("받는함 경로 · 드라이브 문자 · 역사선 고정 글자 0 -- 새 코드는 받는함 경로를 인자로만 받는다(ⓓ ⑶ · 절대 경로 템플릿 0)", () => {
  const src = fs
    .readFileSync(new URL("./watch-run.mjs", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"));
  const start = src.findIndex((l) => l.includes("REST_POWER_LOG_TIMEOUT_MS ="));
  const end = src.findIndex((l) =>
    l.includes("export function buildMachineScopeRestSource"),
  );
  assert.ok(start > 0 && end > start);
  const block = src.slice(start, end + 12).join("\n");
  assert.equal(/[A-Za-z]:[\\/]/.test(block), false, "드라이브 문자");
  assert.equal(block.includes("\\\\"), false, "역사선 고정 글자");
  assert.equal(block.includes("통역"), false, "받는함 경로 글자");
  assert.equal(block.includes("관제실"), false);
});

// HYK-255-midgap-record-1 (책임자 판정 2026-12-23 1417 §2 · 첫지시문 1418 §7-2 · PM 설계 2026-12-23-255-중간공백쉼 (가) · (바) 조각 1) --
// «중간 공백 구간 기록» 조각. 일별 상태가 하루 «중간» 의 관측 공백(20분 초과 · 여는 간격 · 꼬리 간격 제외)을 [시작, 끝] 으로 쌓고(상한 24),
// 일별 줄은 그 목록이 비어 있지 않을 때만 줄 맨 위 칸 midGaps 로 싣는다. 이 조각은 «기록만» 한다 -- 계수 판정 · 보고서 바이트 무변.
//
// ⛔헛시험 금지: 프로덕션 export(recordDailyTick · rolloverDailyState · parseDailyLines · computeConfirmedZeroStreak · computeMachineScope · computeQualification ·
// 렌더 함수 · runPartialCountOnce)를 직접 구동한다 -- 사본 import 0 · buildClosedDailyLine 은 export 가 아니라 rolloverDailyState 의 closedLine 으로 잰다.
// 기대값은 이 파일 안에 손으로 적은 값(구간 ms · 키 유무 · 끊김 사유 문자열 · 일한 날 수)이다 -- 프로덕션 함수로 기대값을 만들지 않는다.
// ⛔실행 환경 무관: 시각은 전부 «+09:00» 명시 Date.parse · 시계는 전부 주입(실제 시계 0) · 로컬 시각 생성자 · 로컬 접근자 · toLocale* 0 · 실제 저장소 · 관제실 · 네트워크 0.
// 순수 함수라 리눅스 · Node 20 거동이 같다(skip 칸 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import * as core from "./partial-count-core.mjs";
import * as report from "./partial-count-report.mjs";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// KST «YYYY-MM-DD HH:MM[:SS]» -> epoch ms(+09:00 명시).
const kst = (s) => {
  const [d, hm] = s.split(" ");
  return Date.parse(`${d}T${hm.length === 5 ? `${hm}:00` : hm}+09:00`);
};

// 프로덕션 값 만들기를 그대로 쓴다(칸 이름 · 값 꼴이 «만드는 곳» 에서 검증된다).
const TICK = core.buildDailyTickValues({
  externalEvidence: { known: true, confirmedShas: [], unchecked: 0 },
  collectors: [],
  delivered: { known: true, count: 3 },
  uncountedExamples: core.UNCOUNTED_EXAMPLES_V3,
  permissionAnswers: { known: true, humanTotal: 0, undecided: 0 },
});

// 감시 회차와 같은 순서(날 넘김 -> 오늘 회차 기록)로 «메모리에서» 회차들을 돈다 -- 파일 · 실제 관제실 0.
function runTicks(times, startState = null) {
  let state = startState;
  const closed = [];
  for (const nowMs of times) {
    const rolled = core.rolloverDailyState({
      state,
      nowMs,
      closedDays: new Set(closed.map((l) => l.day)),
    });
    if (rolled.closedLine) closed.push(rolled.closedLine);
    state = core.recordDailyTick({
      state: rolled.state,
      nowMs,
      tick: TICK,
      concurrentActive: 1,
    });
  }
  return { state, closed };
}

// from(포함) ~ to(포함) 15분 간격 회차 시각들.
const every15 = (from, to) => {
  const out = [];
  for (let t = from; t <= to; t += 15 * MIN) out.push(t);
  return out;
};

// 마감 줄(옛 판과 같은 칸 목록 · 손으로 적은 값 -- midGaps 가 없을 때). 옛 판 바이트 대조는 시험 밖(결과 파일 두 판 대조 표)이다.
const OLD_LINE_KEYS = [
  "schema",
  "day",
  "windowStartMs",
  "windowEndMs",
  "closedAtMs",
  "firstTickAtMs",
  "lastTickAtMs",
  "ticks",
  "lnConfirmed",
  "permissionHumanAnswers",
  "permissionUndecidable",
  "confirmedExcludedEarlier",
  "windowNote",
  "lnUnchecked",
  "collectorFails",
  "coverageGaps",
  "concurrentTracksMax",
  "delivered",
  "uncountedExampleIds",
  "uncountedVersion",
];

// ===========================================================================================================================
// W1 ~ W7 기록(상태 · 줄)
// ===========================================================================================================================

test("W1 중간 공백 21분 -> 상태와 줄에 1구간 [시작, 끝] · 정확히 20분은 공백이 아니라 목록 0(키 없음)", () => {
  // 00:10 · 00:25 · 00:46(21분 공백) -- 21분 = 20분 초과.
  const gap21 = runTicks([
    kst("2026-12-10 00:10"),
    kst("2026-12-10 00:25"),
    kst("2026-12-10 00:46"),
    kst("2026-12-11 00:05"),
  ]);
  const line = gap21.closed[0];
  assert.equal(line.day, "2026-12-10");
  assert.deepEqual(
    line.midGaps,
    [[1796829900000, 1796831160000]],
    "00:25:00 KST = 1796829900000 · 00:46:00 KST = 1796831160000",
  );
  assert.equal(
    line.coverageGaps.count,
    2,
    "중간 공백 1 + 꼴 꼬리 1(24:00 까지)",
  );
  // 정확히 20분(00:25 -> 00:45) = 공백 아님(초과만 공백) -> 목록 비어 줄에 키 없음.
  const gap20 = runTicks([
    kst("2026-12-10 00:10"),
    kst("2026-12-10 00:25"),
    kst("2026-12-10 00:45"),
  ]);
  assert.deepEqual(gap20.state.midGaps, []);
  assert.equal(gap20.state.gapCount, 0, "정확히 20분은 공백으로 세지 않는다");
  const rolled = core.rolloverDailyState({
    state: gap20.state,
    nowMs: kst("2026-12-11 00:05"),
    closedDays: new Set(),
  });
  assert.equal(Object.hasOwn(rolled.closedLine, "midGaps"), false);
  // 상태 쪽도 경계 한 칸: 20분 1초 = 공백.
  const gap20s1 = runTicks([
    kst("2026-12-10 00:10"),
    kst("2026-12-10 00:30:01"),
  ]);
  assert.deepEqual(gap20s1.state.midGaps, [
    [kst("2026-12-10 00:10"), kst("2026-12-10 00:30:01")],
  ]);
});

test("W1 상태: 중간 공백 둘 -> 회차 순서(오름차순) 그대로 두 구간 · 사이의 15분 회차는 구간을 더하지 않는다", () => {
  const { state } = runTicks([
    kst("2026-12-10 01:00"),
    kst("2026-12-10 01:30"), // 30분 공백 [01:00, 01:30]
    kst("2026-12-10 01:45"), // 15분 -- 공백 아님
    kst("2026-12-10 03:00"), // 75분 공백 [01:45, 03:00]
  ]);
  assert.deepEqual(state.midGaps, [
    [kst("2026-12-10 01:00"), kst("2026-12-10 01:30")],
    [kst("2026-12-10 01:45"), kst("2026-12-10 03:00")],
  ]);
  assert.equal(state.gapCount, 3, "여는 간격(00:00 ~ 01:00) 1 + 중간 2");
});

test("W2 중간 공백 0 인 날 -> 줄에 midGaps 키 없음 · 줄 키 목록(순서 포함)이 손으로 적은 지금 목록과 같다", () => {
  const { closed } = runTicks([
    ...every15(kst("2026-12-10 00:10"), kst("2026-12-10 02:10")),
    kst("2026-12-11 00:05"),
  ]);
  assert.equal(closed.length, 1);
  assert.equal(Object.hasOwn(closed[0], "midGaps"), false);
  assert.deepEqual(Object.keys(closed[0]), OLD_LINE_KEYS);
  // 줄 바이트(JSON 직렬화)에도 글자가 없다.
  assert.equal(JSON.stringify(closed[0]).includes("midGaps"), false);
});

test("W2 빈 목록은 줄에 싣지 않는다(상태에는 빈 배열) -- 중간 공백 있는 날은 coverageGaps 바로 뒤 칸", () => {
  const empty = runTicks([kst("2026-12-10 00:10"), kst("2026-12-10 00:25")]);
  assert.deepEqual(empty.state.midGaps, []);
  const withGap = runTicks([
    kst("2026-12-10 00:10"),
    kst("2026-12-10 00:40"),
    kst("2026-12-11 00:05"),
  ]);
  const keys = Object.keys(withGap.closed[0]);
  assert.equal(
    keys[keys.indexOf("coverageGaps") + 1],
    "midGaps",
    "coverageGaps 바로 뒤",
  );
  assert.deepEqual(
    keys.filter((k) => k !== "midGaps"),
    OLD_LINE_KEYS,
    "midGaps 하나만 더 있고 나머지 칸 · 순서는 지금과 같다",
  );
});

test("W3 여는 간격(날 넘김 · 0시 기준)은 목록 밖 -- 새 날 상태 목록 빈 배열 · gapCount 에는 센다", () => {
  // 12-10 23:50 -> 12-11 00:30(40분 · 자정 걸침): 새 날 몫 30분이 여는 공백.
  const { state, closed } = runTicks([
    kst("2026-12-10 23:50"),
    kst("2026-12-11 00:30"),
  ]);
  assert.equal(closed.length, 1);
  assert.equal(state.day, "2026-12-11");
  assert.deepEqual(state.midGaps, [], "여는 간격은 목록에 넣지 않는다");
  assert.equal(state.gapCount, 1, "그래도 공백 수에는 센다");
  assert.equal(state.gapTotalMs, 30 * MIN);
  // 오늘 첫 회차가 하루 중간에 오는 날(상태 없음 · 00:00 기준 3시간) -- 같은 이유로 목록 밖.
  const first = runTicks([kst("2026-12-11 03:00")]);
  assert.deepEqual(first.state.midGaps, []);
  assert.equal(first.state.gapCount, 1);
  assert.equal(first.state.gapTotalMs, 3 * HOUR);
});

test("W4 꼬리 간격(마감 때 마지막 회차 -> 24:00)은 목록 밖 -- 줄 coverageGaps 에는 센다", () => {
  // 12-10 23:30 -> 12-11 00:10(40분 · 자정 걸침): 전날 꼬리 몫 30분.
  const { closed } = runTicks([
    ...every15(kst("2026-12-10 22:00"), kst("2026-12-10 23:30")),
    kst("2026-12-11 00:10"),
  ]);
  assert.equal(closed.length, 1);
  assert.equal(Object.hasOwn(closed[0], "midGaps"), false, "꼬리만 있는 날");
  assert.deepEqual(closed[0].coverageGaps, {
    count: 2,
    totalMs: 22 * HOUR + 30 * MIN,
  });
});

test("W5 상한 24: 24구간까지는 쌓고 25번째가 오면 그날 목록을 버린다(키 없음) · 그 뒤 그날 회차도 키 없음 · gapCount · gapTotalMs 는 계속 센다", () => {
  const t0 = kst("2026-12-10 00:10");
  const times = Array.from({ length: 26 }, (_, i) => t0 + i * 21 * MIN);
  // 25개 회차 = 24개 간격(21분씩) -- 상한 딱 24.
  const at24 = runTicks(times.slice(0, 25));
  assert.equal(at24.state.midGaps.length, 24);
  assert.deepEqual(at24.state.midGaps[0], [t0, t0 + 21 * MIN]);
  assert.deepEqual(at24.state.midGaps[23], [
    t0 + 23 * 21 * MIN,
    t0 + 24 * 21 * MIN,
  ]);
  // 26번째 회차 = 25번째 구간.
  const at25 = runTicks(times);
  assert.equal(Object.hasOwn(at25.state, "midGaps"), false, "상태에서 키 없음");
  assert.equal(at25.state.gapCount, 25);
  assert.equal(at25.state.gapTotalMs, 25 * 21 * MIN);
  // 그 뒤 그날 회차도 키 없음 그대로(다시 쌓지 않는다).
  const after = runTicks([...times, t0 + 26 * 21 * MIN, t0 + 27 * 21 * MIN]);
  assert.equal(Object.hasOwn(after.state, "midGaps"), false);
  assert.equal(after.state.gapCount, 27);
  // 줄: 키 없음 · coverageGaps.count 25(꼬리 몫 없는 마감).
  const day2 = runTicks([
    ...times,
    kst("2026-12-10 23:59"),
    kst("2026-12-11 00:05"),
  ]);
  const line = day2.closed[0];
  assert.equal(Object.hasOwn(line, "midGaps"), false);
  assert.equal(
    line.coverageGaps.count,
    26,
    "25 중간 + 23:59 직전 간격 1(이 시험의 마지막 점프)",
  );
});

test("W5 정확히 25구간 줄 -- 마감 줄 coverageGaps.count 25 · 키 없음(꼬리 없는 날)", () => {
  const t0 = kst("2026-12-10 00:10");
  const times = Array.from({ length: 26 }, (_, i) => t0 + i * 21 * MIN);
  const last = times[25];
  // 마지막 회차 뒤 15분 간격 회차로 24:00 가까이 채워 꼬리 공백 0 · 중간 공백 25 만 남긴다.
  const fill = every15(last + 15 * MIN, kst("2026-12-10 23:59"));
  const { closed } = runTicks([...times, ...fill, kst("2026-12-11 00:10")]);
  assert.equal(closed[0].coverageGaps.count, 25);
  assert.equal(Object.hasOwn(closed[0], "midGaps"), false);
});

test("W6 옛 상태(midGaps 키 없음 · 회차 > 0)에서 이어진 날 -> 그날 끝까지 키 없음(공백이 생겨도) · 줄에도 없음 · 수는 센다", () => {
  const first = runTicks([kst("2026-12-10 01:00"), kst("2026-12-10 01:15")]);
  const old = { ...first.state };
  delete old.midGaps; // 옛 판이 연 상태 모양(키 없음 · 회차 2)
  const { state, closed } = runTicks(
    [kst("2026-12-10 03:00"), kst("2026-12-10 03:15"), kst("2026-12-11 00:05")],
    old,
  );
  assert.equal(closed.length, 1);
  assert.equal(Object.hasOwn(closed[0], "midGaps"), false);
  assert.equal(
    closed[0].coverageGaps.count,
    3,
    "여는 1 + 중간 1(01:15 -> 03:00) + 꼬리 1",
  );
  assert.equal(
    Object.hasOwn(state, "midGaps"),
    true,
    "새 날(12-11)은 다시 빈 배열로 시작",
  );
  assert.deepEqual(state.midGaps, []);
  // 모양이 배열이 아닌 값(깨진 값)도 «옛 상태» 로 읽는다 -- 그날은 키를 버린다.
  const broken = { ...first.state, midGaps: "bogus" };
  const next = core.recordDailyTick({
    state: broken,
    nowMs: kst("2026-12-10 03:00"),
    tick: TICK,
    concurrentActive: 1,
  });
  assert.equal(Object.hasOwn(next, "midGaps"), false);
  assert.equal(next.gapCount, 2, "수는 센다(여는 1 + 이번 1)");
});

test("W7 coverageGaps 수 · 합계 무변 -- 여는 · 중간 · 꼬리가 섞인 하루 = 손으로 적은 수 · ms", () => {
  // 12-10 22:00 -> 12-11 00:40(자정 걸침 2시간 40분): 12-10 꼬리(2시간) + 12-11 여는(40분).
  // 12-11: 00:40 · 00:55 · 01:16(21분 중간) · 15분 간격으로 23:01 까지.
  // 12-12 02:01 첫 회차(3시간 · 자정 걸침): 12-11 꼬리 = 24:00 - 23:01 = 59분.
  const { closed } = runTicks([
    kst("2026-12-10 22:00"),
    kst("2026-12-11 00:40"),
    kst("2026-12-11 00:55"),
    ...every15(kst("2026-12-11 01:16"), kst("2026-12-11 23:01")),
    kst("2026-12-12 02:01"),
  ]);
  const line = closed.find((l) => l.day === "2026-12-11");
  assert.deepEqual(line.coverageGaps, {
    count: 3,
    totalMs: 40 * MIN + 21 * MIN + 59 * MIN,
  });
  assert.equal(line.coverageGaps.totalMs, 7_200_000);
  assert.deepEqual(line.midGaps, [
    [kst("2026-12-11 00:55"), kst("2026-12-11 01:16")],
  ]);
  // coverageGaps 의 모양(키 두 개)도 무변.
  assert.deepEqual(Object.keys(line.coverageGaps), ["count", "totalMs"]);
});

// ===========================================================================================================================
// W8 읽는 쪽 -- 새 칸을 «모르는 키» 로 지나친다(출력 바이트 같음)
// ===========================================================================================================================

const SCOPE_CFG = {
  observationDays: 7,
  minDeliveredPerDay: 3,
  lastTickCutoffKst: "23:15",
  criterionChangedOn: "2026-11-01",
  lowDayHandling: "skip",
  lowDayHandlingChangedOn: "2026-11-10",
};

// 합성 일별 줄(일한 날 모양). first · last = «HH:MM:SS» · gaps = {count, totalMs} 손값.
function dayLine(day, { first, last, gaps, over = {} }) {
  const firstTickAtMs = kst(`${day} ${first}`);
  const lastTickAtMs = kst(`${day} ${last}`);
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

// 하루 묶음 -- 12-14 ~ 12-19. 12-17 · 12-18 은 중간 공백이 있는 날(합계 = 손값). 12-18 은 꼬리 공백 쉼 증거도 있다.
//   12-14 · 12-15 · 12-16: 공백 0 일한 날 · 12-19 = 공백 0.
//   12-17: 첫 00:10 · 마지막 23:58 · 중간 공백 [10:00, 10:30] 30분 -> 공백 1 · 1_800_000.
//   12-18: 첫 00:10 · 마지막 20:13:30 · 중간 [06:00, 07:00](1시간) + 꼬리(몫 3시간 46분 30초 = 13_590_000) -> 공백 2 · 17_190_000.
//   12-19: 첫 08:58:30 -> 12-18 꼬리 쉼 증거 대상(마지막 20:13:30 -> 다음 첫 08:58:30).
const BASE_DAYS = () => [
  dayLine("2026-12-14", {
    first: "00:10:00",
    last: "23:58:00",
    gaps: { count: 0, totalMs: 0 },
  }),
  dayLine("2026-12-15", {
    first: "00:10:00",
    last: "23:58:00",
    gaps: { count: 0, totalMs: 0 },
  }),
  dayLine("2026-12-16", {
    first: "00:10:00",
    last: "23:58:00",
    gaps: { count: 0, totalMs: 0 },
  }),
  dayLine("2026-12-17", {
    first: "00:10:00",
    last: "23:58:00",
    gaps: { count: 1, totalMs: 1_800_000 },
  }),
  dayLine("2026-12-18", {
    first: "00:10:00",
    last: "20:13:30",
    gaps: { count: 2, totalMs: 17_190_000 },
  }),
  dayLine("2026-12-19", {
    first: "08:58:30",
    last: "23:58:00",
    gaps: { count: 1, totalMs: 32_310_000 },
  }),
];
const MID_17 = [[kst("2026-12-17 10:00"), kst("2026-12-17 10:30")]];
const MID_18 = [[kst("2026-12-18 06:00"), kst("2026-12-18 07:00")]];

const withMidGaps = (lines) =>
  lines.map((l) =>
    l.day === "2026-12-17"
      ? { ...l, midGaps: MID_17 }
      : l.day === "2026-12-18"
        ? { ...l, midGaps: MID_18 }
        : l,
  );
const toText = (lines) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

const NOW8 = kst("2026-12-20 05:58:30");
const REST_INPUT = {
  fromDay: "2026-12-10",
  maxAwakeMinutes: 20,
  evidence: {
    markers: [
      { day: "2026-12-18", atMs: kst("2026-12-18 19:44:49"), name: "m18" },
    ],
    sleeps: [
      {
        startMs: kst("2026-12-18 20:19:49"),
        endMs: kst("2026-12-19 08:44:25"),
      },
    ],
    unreadable: [],
    deliveries: [],
  },
  today: { firstTickAtMs: NOW8, windowStartMs: NOW8 - DAY },
};
const KINDS = [
  {
    id: "k1",
    name: "합성 종류",
    handling: "partial-scope",
    plain: "합성 쉬운 말",
  },
];

test("W8 같은 일별 줄 묶음을 midGaps 있는 판 · 없는 판 둘로(중간 공백을 덮는 절전 없음) -- parseDailyLines(깨진 줄 0) · 연속 확인-0 줄 · 계수 범위 줄(쉼 없는 판 · 있는 판) · 자격 줄이 바이트 같다", () => {
  const plain = BASE_DAYS();
  const rich = withMidGaps(BASE_DAYS());
  assert.notEqual(
    toText(plain),
    toText(rich),
    "두 판 입력은 midGaps 만큼 달라야 한다(헛시험 방지)",
  );
  const parsedPlain = core.parseDailyLines(toText(plain));
  const parsedRich = core.parseDailyLines(toText(rich));
  assert.equal(parsedPlain.malformed, 0);
  assert.equal(parsedRich.malformed, 0);
  assert.equal(parsedRich.lines.length, 6);
  assert.deepEqual(
    parsedRich.lines[3].midGaps,
    MID_17,
    "새 칸은 파서를 그대로 통과한다",
  );

  const outputs = (parsed) => {
    const lines = parsed.lines;
    const streak = core.renderConfirmedZeroStreakLine(
      core.computeConfirmedZeroStreak({ lines, nowMs: NOW8 }),
    );
    const restOff = core.computeMachineScope({
      lines,
      nowMs: NOW8,
      ...SCOPE_CFG,
      rest: null,
    });
    const restOn = core.computeMachineScope({
      lines,
      nowMs: NOW8,
      ...SCOPE_CFG,
      rest: REST_INPUT,
    });
    return {
      streak,
      restOff: JSON.stringify(restOff),
      restOffLine: core.renderMachineScopeLine(restOff),
      restOn: JSON.stringify(restOn),
      restOnLine: core.renderMachineScopeLine(restOn),
      qualOff: core.renderQualificationLine(
        core.computeQualification({ machineScope: restOff, kinds: KINDS }),
      ),
      qualOn: core.renderQualificationLine(
        core.computeQualification({ machineScope: restOn, kinds: KINDS }),
      ),
    };
  };
  const a = outputs(parsedPlain);
  const b = outputs(parsedRich);
  assert.deepEqual(b, a, "새 칸이 있어도 없어도 읽는 쪽 출력 바이트가 같다");
  // 손으로 적은 앵커 -- 두 판이 «같이 틀리지» 않게(12-18 꼬리 쉼 증거 켜진 판은 12-18 이 일한 날로 센다 · 쉼 없는 판은 12-18 에서 끊긴다).
  assert.match(
    a.streak,
    /^연속 확인-0 일수: 0일\(부분 — 마지막 끊김 2026-12-19 /,
  );
  assert.equal(JSON.parse(a.restOff).lastBreak.day, "2026-12-19");
  assert.equal(JSON.parse(a.restOn).sleptDays, 0);
});

test("W8 쉼 증거 있는 판 -- dayGapIntervals 를 지나는 계수 경로: 중간 공백을 덮는 절전이 없으면 끊김 사유가 «관측 공백 N구간» 그대로", () => {
  const rich = withMidGaps(BASE_DAYS());
  const plain = BASE_DAYS();
  // 12-17 한 줄만 · 어제 = 12-17 이 되게 now = 12-18 01:00.
  const now = kst("2026-12-18 01:00");
  const only = (lines) => lines.filter((l) => l.day === "2026-12-17");
  const rest = {
    ...REST_INPUT,
    today: { firstTickAtMs: now, windowStartMs: now - DAY },
  };
  const a = core.computeMachineScope({
    lines: only(plain),
    nowMs: now,
    ...SCOPE_CFG,
    rest,
  });
  const b = core.computeMachineScope({
    lines: only(rich),
    nowMs: now,
    ...SCOPE_CFG,
    rest,
  });
  assert.deepEqual(b, a);
  assert.deepEqual(
    b.lastBreak.reasons,
    ["관측 공백 1구간"],
    "절전 증거가 없는 중간 공백은 끊김 사유 그대로",
  );
  assert.equal(b.days, 0);
});

// 보고 진입점(프로덕션 runPartialCountOnce) -- 합성 git 포트(설정 파일만 돌려준다 · 프로세스 0) · mkdtemp 빈 경로 · 주입 시계.
const cleanups = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(tmpdir(), "nc-midgap-"));
  cleanups.push(d);
  return d;
};
test.after(() => {
  for (const d of cleanups) fs.rmSync(d, { recursive: true, force: true });
});
const SCOPE_V3 = JSON.stringify({
  schema_version: "partial-count-machine-scope/v3",
  ...SCOPE_CFG,
  lowDayHandling: "break",
});
const SCOPE_V4 = JSON.stringify({
  schema_version: "partial-count-machine-scope/v4",
  ...SCOPE_CFG,
  restAfterWrapUp: true,
  restAfterWrapUpFrom: "2026-12-10",
  restMaxAwakeMinutes: 20,
});
const fakeGit = (scopeJson) => ({
  run(args) {
    if (
      args[0] === "cat-file" &&
      args[1] === "blob" &&
      args[2] === `origin/master:${report.DEFAULT_MACHINE_SCOPE_PATH}`
    ) {
      return { code: 0, stdout: scopeJson, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "synthetic: no git" };
  },
});
// 보고서 본문에 경로가 실리므로 네 번의 호출이 같은 합성 뿌리를 쓴다(바이트 비교에서 경로 차이를 뺀다).
let sharedRoot = null;
async function reportText(lines, scopeJson, restSource) {
  sharedRoot ??= tmp();
  const root = sharedRoot;
  // 배달 0건 = 빈 합성 영수증 파일(파일 없음은 «배달 모름» 이라 쉼 판정이 안 된다).
  const receipts = path.join(root, "none.jsonl");
  fs.writeFileSync(receipts, "", "utf8");
  const result = await report.runPartialCountOnce({
    now: NOW8,
    repoRoot: root,
    dispatchReceiptsPath: receipts,
    watchLogPath: path.join(root, "watch.log"),
    extraRepoRoots: [],
    archiveRoot: path.join(root, "archive-missing"),
    fetchJson: async () => ({
      ok: false,
      status: 404,
      json: null,
      linkHeader: null,
    }),
    git: fakeGit(scopeJson),
    gitWorktreeListExecFn: () => "",
    machineScopeDailyLines: lines,
    machineScopeRest: restSource,
  });
  return result.reportText;
}

test("W8 보고 진입점(partial-count-report runPartialCountOnce): midGaps 있는 판 · 없는 판 보고서 바이트가 같다 -- 쉼 꺼짐(v3) · 쉼 켜짐(v4 + 쉼 증거 수집 결선)", async () => {
  const restSource = {
    today: null,
    collect: async () => ({
      markers: REST_INPUT.evidence.markers,
      sleeps: REST_INPUT.evidence.sleeps,
      unreadable: [],
    }),
  };
  const off = await reportText(BASE_DAYS(), SCOPE_V3);
  const offRich = await reportText(withMidGaps(BASE_DAYS()), SCOPE_V3);
  assert.equal(offRich, off);
  assert.match(
    off,
    /기계 계수 범위 기준: 미충족/,
    "기준 줄이 실제로 보고서에 있다(헛시험 방지)",
  );
  const on = await reportText(BASE_DAYS(), SCOPE_V4, restSource);
  const onRich = await reportText(
    withMidGaps(BASE_DAYS()),
    SCOPE_V4,
    restSource,
  );
  assert.equal(onRich, on);
  assert.match(
    on,
    /밤 정리 뒤 쉼 규칙 켜짐/,
    "쉼 켜진 줄 모양이 실제로 보고서에 있다(헛시험 방지)",
  );
  assert.equal(
    on.includes("midGaps"),
    false,
    "보고서에 새 칸 이름이 나오지 않는다",
  );
});

test("W8 export 없음 -- partial-count-rescan · reach-report 는 일별 줄을 읽는 export 가 없다(일별 파일을 읽는 곳 = watch-run 의 runPartialCountStep -> core 순수 함수들)", async () => {
  const rescan = await import("./partial-count-rescan.mjs");
  const reach = await import("./reach-report.mjs");
  const names = [...Object.keys(rescan), ...Object.keys(reach)];
  assert.equal(
    names.filter((n) => /daily|streak|machinescope/i.test(n)).length,
    0,
    `일별 줄을 읽는 export 후보 0 (export 이름: ${names.join(",")})`,
  );
});

// ===========================================================================================================================
// W9 계수 경로 모의 하루(12-23 실측 꼴)
// ===========================================================================================================================

// 12-22 하루 15분 간격(00:13:30 ~ 23:58:30) -> 12-23: 00:13:30 ~ 01:13:30(15분 간격) · 절전(01:19:35 ~ 08:28:30 · 회차 없음) · 08:43:30 부터 23:58:30 까지 15분 간격 -> 12-24 00:13:30 첫 회차.
function simulateDay2223() {
  const day22 = every15(kst("2026-12-22 00:13:30"), kst("2026-12-22 23:58:30"));
  const night = every15(kst("2026-12-23 00:13:30"), kst("2026-12-23 01:13:30"));
  const morning = every15(
    kst("2026-12-23 08:43:30"),
    kst("2026-12-23 23:58:30"),
  );
  const next = kst("2026-12-24 00:13:30");
  return runTicks([...day22, ...night, ...morning, next]);
}

test("W9 계수 경로 모의 하루(회차 -> recordDailyTick -> 날 넘김 -> 줄): 12-23 꼴 = 새벽 중간 공백 1구간이 줄에 남는다", () => {
  const { closed, state } = simulateDay2223();
  assert.deepEqual(
    closed.map((l) => l.day),
    ["2026-12-22", "2026-12-23"],
  );
  const l22 = closed[0];
  const l23 = closed[1];
  assert.equal(
    Object.hasOwn(l22, "midGaps"),
    false,
    "12-22 = 공백 0 인 날 -> 키 없음",
  );
  assert.deepEqual(l22.coverageGaps, { count: 0, totalMs: 0 });
  assert.deepEqual(l23.midGaps, [
    [kst("2026-12-23 01:13:30"), kst("2026-12-23 08:43:30")],
  ]);
  // 손값 대조: 12-23 01:13:30 KST = 2026-12-22T16:13:30Z · 08:43:30 KST = 2026-12-22T23:43:30Z(UTC 표기로 한 번 더).
  assert.deepEqual(l23.midGaps, [
    [Date.parse("2026-12-22T16:13:30Z"), Date.parse("2026-12-22T23:43:30Z")],
  ]);
  assert.deepEqual(
    l23.coverageGaps,
    { count: 1, totalMs: 27_000_000 },
    "7시간 30분 = 27,000,000 ms",
  );
  assert.equal(state.day, "2026-12-24");
});

test("W9 같은 모의 하루를 읽는 계수 경로(computeConfirmedZeroStreak · computeMachineScope · dayGapIntervals 경유): 연속 확인-0 끊김 사유는 키 없는 줄과 같고, 계수 범위(쉼 켜짐)는 새벽 중간 공백을 쉼으로 풀어 «관측 공백» 사유가 빠진다", () => {
  const { closed } = simulateDay2223();
  const l22 = closed[0];
  const l23 = closed[1];
  // 끊김 사유 -- 일별 줄을 읽는 계수 경로(computeConfirmedZeroStreak). 손으로 적은 문자열 · 키 없는 줄과 같다.
  const stripped = { ...l23 };
  delete stripped.midGaps;
  const nowMs = kst("2026-12-24 08:00");
  const withKey = core.computeConfirmedZeroStreak({ lines: [l22, l23], nowMs });
  const withoutKey = core.computeConfirmedZeroStreak({
    lines: [l22, stripped],
    nowMs,
  });
  assert.deepEqual(withKey, withoutKey);
  assert.equal(withKey.lastBreak.day, "2026-12-23");
  assert.equal(
    withKey.lastBreak.reasons.includes("관측 공백 1구간"),
    true,
    "끊김 사유에 «관측 공백 1구간»",
  );
  // 계수 범위 경로(dayGapIntervals 를 지난다 · 쉼 켜짐) -- 새 칸이 있으면 새벽 중간 공백이 쉼, 없으면 옛 규칙 = 끊김.
  const rest = {
    fromDay: "2026-12-10",
    maxAwakeMinutes: 20,
    evidence: {
      markers: [
        { day: "2026-12-23", atMs: kst("2026-12-23 00:55"), name: "m23" },
      ],
      sleeps: [
        {
          startMs: kst("2026-12-23 01:19:35"),
          endMs: kst("2026-12-23 08:28:30"),
        },
      ],
      unreadable: [],
      deliveries: [],
    },
    today: { firstTickAtMs: nowMs, windowStartMs: nowMs - DAY },
  };
  const scopeWith = core.computeMachineScope({
    lines: [l22, l23],
    nowMs,
    ...SCOPE_CFG,
    rest,
  });
  const scopeWithout = core.computeMachineScope({
    lines: [l22, stripped],
    nowMs,
    ...SCOPE_CFG,
    rest,
  });
  // 손값: 표지 00:55 -> 절전 01:19:35 ~ 08:28:30 · 깨어 있던 토막 6분 5초 · 15분 -> «관측 공백» 사유가 빠진다. 이 모의 줄은 GitHub 칸이 없어 12-23 끊김 자체는 남는다.
  assert.equal(scopeWith.lastBreak.day, "2026-12-23");
  assert.deepEqual(scopeWith.lastBreak.reasons, [
    "GitHub 사람 손 조작 칸 없음",
  ]);
  // 새 칸이 없는 줄 = 옛 규칙.
  assert.equal(scopeWithout.lastBreak.day, "2026-12-23");
  assert.deepEqual(scopeWithout.lastBreak.reasons, [
    "관측 공백 1구간",
    "GitHub 사람 손 조작 칸 없음",
  ]);
});

// ===========================================================================================================================
// W10 시간대 무관
// ===========================================================================================================================

test("W10 KST 날짜 경계 칸 -- 자정 걸친 공백은 여는 · 꼬리 몫이지 목록이 아니다 · UTC 로 같은 날이어도 KST 로 다른 날이면 날이 넘어간다(TZ=UTC 1회는 결과 파일의 별도 원문)", () => {
  // 2026-12-10T14:50Z = KST 23:50(12-10) · 2026-12-10T15:10Z = KST 00:10(12-11): UTC 로는 같은 날이다.
  const a = Date.parse("2026-12-10T14:50:00Z");
  const b = Date.parse("2026-12-10T15:10:00Z");
  assert.equal(core.kstDayOf(a), "2026-12-10");
  assert.equal(core.kstDayOf(b), "2026-12-11");
  const { state, closed } = runTicks([a, b]);
  assert.equal(closed.length, 1, "KST 로 날이 넘어가 12-10 줄이 마감된다");
  assert.equal(
    Object.hasOwn(closed[0], "midGaps"),
    false,
    "자정 걸친 20분 공백 = 꼬리 몫 · 목록 아님",
  );
  assert.deepEqual(
    state.midGaps,
    [],
    "새 날 상태 목록은 비어 있다(여는 몫도 목록 아님)",
  );
  // 12-10 줄의 공백은 «그날 첫 회차 23:50 의 여는 간격(00:00 기준 23시간 50분)» 하나뿐 -- 자정 걸친 정확히 20분은 꼬리 공백이 아니다.
  assert.deepEqual(closed[0].coverageGaps, {
    count: 1,
    totalMs: 23 * HOUR + 50 * MIN,
  });
  // 21분이면 두 날 각각에 공백 1(몫 = 날 안에 든 길이) · 목록에는 없다.
  const c = Date.parse("2026-12-10T15:11:00Z");
  const over = runTicks([a, c]);
  assert.deepEqual(
    over.closed[0].coverageGaps,
    { count: 2, totalMs: 24 * HOUR },
    "여는 23시간 50분 + 꼬리 10분",
  );
  assert.equal(Object.hasOwn(over.closed[0], "midGaps"), false);
  assert.equal(
    over.state.gapTotalMs,
    11 * MIN,
    "새 날의 여는 몫 = 00:00 ~ 00:11",
  );
  assert.deepEqual(over.state.midGaps, []);
  assert.equal(over.state.gapCount, 1);
});

// HYK-255-midgap-rest (책임자 판정 2026-12-23 1417 §2 · 2026-12-24 0817 · PM 설계 2026-12-23-255-중간공백쉼 (나) ~ (라) · (바) 조각 2 · S7 ~ S9 = HYK-521-count-small-fix-1) --
// 하루 «중간» 의 관측 공백(자정을 넘겨 정리한 뒤의 새벽 잠)도 여는 · 꼬리 간격과 같은 쉼 판정에 넘긴다. 표지 창은 중간 공백만 전날 0시부터,
// 표지 뒤 배달(그 공백의 마지막 절전 시작까지)이나 20분 넘는 절전(첫 절전 시작까지)이 있으면 그 표지는 «다 씀».
//
// ⛔헛시험 금지: 프로덕션 export(computeMachineScope · judgeRestInterval · renderMachineScopeLine · rolloverDailyState · recordDailyTick · runPartialCountOnce)를 직접 구동한다.
// 기대값은 이 파일 안에 손으로 적은 값이다(프로덕션 함수로 기대값을 만들지 않는다).
// ⛔실행 환경 무관: 시각은 «+09:00» 명시 Date.parse · 시계는 전부 주입 · 로컬 시각 접근자 0 · 실제 저장소 · 관제실 · 받는함 · 전원 기록 · 영수증 · 네트워크 · 자식 프로세스 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import * as core from "./partial-count-core.mjs";
import * as report from "./partial-count-report.mjs";

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

// KST «YYYY-MM-DD HH:MM[:SS[.mmm]]» -> epoch ms.
const kst = (s) => {
  const [d, hm] = s.split(" ");
  return Date.parse(`${d}T${hm.length === 5 ? `${hm}:00` : hm}+09:00`);
};

const CFG = {
  observationDays: 7,
  minDeliveredPerDay: 3,
  lastTickCutoffKst: "23:15",
  criterionChangedOn: "2026-11-01",
  lowDayHandling: "skip",
  lowDayHandlingChangedOn: "2026-11-10",
};

// 합성 일별 줄(일한 날 모양).
function dayLine(
  day,
  { first = "00:13:30", last = "23:58:30", gaps = [0, 0], midGaps } = {},
) {
  const firstTickAtMs = kst(`${day} ${first}`);
  const lastTickAtMs = kst(`${day} ${last}`);
  return {
    schema: core.DAILY_SCHEMA,
    day,
    windowStartMs: firstTickAtMs - DAY,
    windowEndMs: lastTickAtMs,
    closedAtMs: lastTickAtMs + 60 * MIN,
    firstTickAtMs,
    lastTickAtMs,
    ticks: 50,
    lnConfirmed: 0,
    lnUnchecked: 0,
    collectorFails: [],
    coverageGaps: { count: gaps[0], totalMs: gaps[1] },
    ...(midGaps === undefined ? {} : { midGaps }),
    concurrentTracksMax: 2,
    delivered: 7,
    uncountedExampleIds: [],
    permissionHumanAnswers: 0,
    permissionUndecidable: 0,
    githubHumanActions: 0,
  };
}

const marker = (at) => ({ day: at.slice(0, 10), atMs: kst(at), name: at });
const sleep = (from, to) => ({ startMs: kst(from), endMs: kst(to) });

// 어젯밤 실물(2026-12-23 → 12-24) -- 표지 20:32:55 · 중간 공백 02:58:30.248 → 08:13:30.668 · 절전 03:13:25 → 07:53:37.
const EVE_MARKER = marker("2026-12-23 20:32:55");
const NIGHT_SLEEP = sleep("2026-12-24 03:13:25", "2026-12-24 07:53:37");
const NIGHT_MID = [1798048710248, 1798067610668];
const NIGHT_MS = 18_900_420;
// 낮잠 -- 13:00 → 14:00 공백(1시간) · 절전 13:10 → 13:50(깨어 있던 토막 10분 · 10분).
const NAP_MID = [kst("2026-12-24 13:00"), kst("2026-12-24 14:00")];
const NAP_SLEEP = sleep("2026-12-24 13:10", "2026-12-24 13:50");
const NAP_MS = 3_600_000;

const PREV = () => dayLine("2026-12-23");
const nightDay = (over = {}) =>
  dayLine("2026-12-24", {
    gaps: [1, NIGHT_MS],
    midGaps: [NIGHT_MID],
    ...over,
  });
const napDay = () =>
  dayLine("2026-12-24", { gaps: [1, NAP_MS], midGaps: [NAP_MID] });

// 계수 경로 -- 줄 + 증거 → computeMachineScope(dayGapIntervals 를 지난다).
function count({
  lines,
  markers = [EVE_MARKER],
  sleeps = [NIGHT_SLEEP],
  deliveries = [],
  evidence,
  fromDay = "2026-12-23",
  nowMs = kst("2026-12-25 06:00"),
  todayFirstMs = kst("2026-12-25 00:13:30"),
}) {
  return core.computeMachineScope({
    lines,
    nowMs,
    ...CFG,
    rest: {
      fromDay,
      maxAwakeMinutes: 20,
      evidence: evidence ?? { markers, sleeps, deliveries, unreadable: [] },
      today: { firstTickAtMs: todayFirstMs, windowStartMs: nowMs - DAY },
    },
  });
}

// 두 줄(12-23 · 12-24)이 모두 일한 날 = 끊김은 줄 없는 12-22.
function assertWorked(scope) {
  assert.equal(scope.days, 2);
  assert.equal(scope.lastBreak.day, "2026-12-22");
  assert.deepEqual(scope.lastBreak.reasons, ["줄 없음"]);
}
function assertBreak(scope, reasons) {
  assert.equal(scope.days, 0);
  assert.equal(scope.lastBreak.day, "2026-12-24");
  assert.deepEqual(scope.lastBreak.reasons, reasons);
}

// 한 공백을 판정기에 직접(사유 확인용 · 표지 창 시작은 손값).
const judge = ({ gap, markers = [EVE_MARKER], sleeps, deliveries = [] }) =>
  core.judgeRestInterval({
    fromMs: gap[0],
    toMs: gap[1],
    markers,
    sleeps,
    deliveries,
    maxAwakeMs: 20 * MIN,
    markerFromMs: kst("2026-12-23 00:00"),
  });

test("J1 한 줄에 새벽 잠 + 낮잠 + 밤 잠 -> 낮잠 하나만 남아 끊김 «관측 공백 1구간(쉼 2구간 제외)»", () => {
  const line = dayLine("2026-12-24", {
    last: "23:30:00",
    gaps: [3, 18_900_000 + NAP_MS + 1_800_000],
    midGaps: [
      [kst("2026-12-24 02:58:30"), kst("2026-12-24 08:13:30")],
      NAP_MID,
    ],
  });
  const scope = count({
    lines: [PREV(), line],
    markers: [EVE_MARKER, marker("2026-12-24 23:35")],
    sleeps: [
      NIGHT_SLEEP,
      NAP_SLEEP,
      sleep("2026-12-24 23:45", "2026-12-25 06:50"),
    ],
    nowMs: kst("2026-12-25 07:00"),
    todayFirstMs: kst("2026-12-25 07:00"),
  });
  assertBreak(scope, ["관측 공백 1구간(쉼 2구간 제외)"]);
});

test("J2 낮잠 없이 새벽 잠 + 밤 잠 -> 일한 날", () => {
  const line = dayLine("2026-12-24", {
    last: "23:30:00",
    gaps: [2, 18_900_000 + 1_800_000],
    midGaps: [[kst("2026-12-24 02:58:30"), kst("2026-12-24 08:13:30")]],
  });
  const scope = count({
    lines: [PREV(), line],
    markers: [EVE_MARKER, marker("2026-12-24 23:35")],
    sleeps: [NIGHT_SLEEP, sleep("2026-12-24 23:45", "2026-12-25 06:50")],
    nowMs: kst("2026-12-25 07:00"),
    todayFirstMs: kst("2026-12-25 07:00"),
  });
  assertWorked(scope);
});

test("J3 밤 쉼 -> 배달 없는 아침 -> 낮잠: 밤 잠(20분 넘음) 뒤라 표지는 다 씀 = 낮잠은 끊김", () => {
  const line = dayLine("2026-12-24", {
    gaps: [2, NIGHT_MS + NAP_MS],
    midGaps: [NIGHT_MID, NAP_MID],
  });
  assertBreak(
    count({ lines: [PREV(), line], sleeps: [NIGHT_SLEEP, NAP_SLEEP] }),
    ["관측 공백 1구간(쉼 1구간 제외)"],
  );
  assert.equal(
    judge({ gap: NAP_MID, sleeps: [NIGHT_SLEEP, NAP_SLEEP] }).cause,
    "marker-spent",
  );
  // 대조: 밤 잠이 없었다면 같은 낮잠 공백은 같은 표지로 쉼이다(끊김의 까닭이 밤 잠이다).
  assertWorked(count({ lines: [PREV(), napDay()], sleeps: [NAP_SLEEP] }));
});

test("J4 밤샘 -> 아침 배달 -> 낮잠: 배달 뒤라 표지는 다 씀 = 끊김 · 배달이 없으면 쉼", () => {
  const deliveries = [kst("2026-12-24 09:00")];
  assertBreak(
    count({ lines: [PREV(), napDay()], sleeps: [NAP_SLEEP], deliveries }),
    ["관측 공백 1구간"],
  );
  assert.equal(
    judge({ gap: NAP_MID, sleeps: [NAP_SLEEP], deliveries }).cause,
    "marker-spent",
  );
  assertWorked(count({ lines: [PREV(), napDay()], sleeps: [NAP_SLEEP] }));
});

test("J5 전날 저녁 표지 · 표지 직후 15초 절전 -> 새벽 중간 공백은 쉼 · 표지 창은 전날 0시 정각부터(1ms 앞은 밖)", () => {
  const lines = [
    dayLine("2026-12-21"),
    dayLine("2026-12-22", {
      gaps: [1, 18_900_000],
      midGaps: [[kst("2026-12-22 02:58:30"), kst("2026-12-22 08:13:30")]],
    }),
  ];
  const run = (markerAtMs) =>
    count({
      lines,
      markers: [{ day: "2026-12-21", atMs: markerAtMs, name: "m" }],
      sleeps: [
        sleep("2026-12-21 21:24:50", "2026-12-21 21:25:05"),
        sleep("2026-12-22 03:08:18", "2026-12-22 07:59:30"),
      ],
      fromDay: "2026-12-21",
      nowMs: kst("2026-12-23 06:00"),
      todayFirstMs: kst("2026-12-23 00:13:30"),
    });
  for (const at of ["2026-12-21 21:11", "2026-12-21 00:00"]) {
    const scope = run(kst(at));
    assert.equal(scope.days, 2, at);
    assert.equal(scope.lastBreak.day, "2026-12-20", at);
  }
  const outside = run(kst("2026-12-20 23:59:59.999"));
  assert.equal(outside.days, 0);
  assert.equal(outside.lastBreak.day, "2026-12-22");
  assert.deepEqual(outside.lastBreak.reasons, ["관측 공백 1구간"]);
});

test("J6 이틀 전 표지 -> 창 밖 = 끊김(no-marker)", () => {
  const markers = [marker("2026-12-22 20:32:55")];
  assertBreak(count({ lines: [PREV(), nightDay()], markers }), [
    "관측 공백 1구간",
  ]);
  assert.equal(
    judge({ gap: NIGHT_MID, markers, sleeps: [NIGHT_SLEEP] }).cause,
    "no-marker",
  );
});

test("J7 midGaps 키 없는 옛 줄 -> 옛 규칙 그대로의 끊김 사유", () => {
  const line = dayLine("2026-12-24", { gaps: [1, NIGHT_MS] });
  assertBreak(count({ lines: [PREV(), line] }), ["관측 공백 1구간"]);
});

test("J8 구간 목록 검증 실패(25개 · 모양 · 20분 이하 · 첫 회차 앞 · 마지막 회차 뒤 · 공백 수와 어긋남) -> 목록 전체를 버리고 옛 규칙", () => {
  // 대조: 멀쩡한 새벽 구간은 쉼이다 -- 아래 칸들이 끊기는 까닭은 검증뿐이다.
  assertWorked(count({ lines: [PREV(), nightDay()] }));
  const many = Array.from({ length: 24 }, (_, i) => {
    const from = kst("2026-12-24 08:14") + i * 30 * MIN;
    return [from, from + 25 * MIN];
  });
  const cases = [
    [
      "25개",
      [NIGHT_MID, ...many],
      [25, NIGHT_MS + 24 * 25 * MIN],
      "관측 공백 25구간",
    ],
    [
      "원소에 null",
      [NIGHT_MID, [NAP_MID[0], null]],
      [2, NIGHT_MS + NAP_MS],
      "관측 공백 2구간",
    ],
    [
      "원소 길이 3",
      [NIGHT_MID, [...NAP_MID, NAP_MID[1]]],
      [2, NIGHT_MS + NAP_MS],
      "관측 공백 2구간",
    ],
    [
      "정확히 20분",
      [NIGHT_MID, [NAP_MID[0], NAP_MID[0] + 20 * MIN]],
      [2, NIGHT_MS + 20 * MIN],
      "관측 공백 2구간",
    ],
    [
      "첫 회차 앞",
      [[kst("2026-12-24 00:00"), kst("2026-12-24 00:30")], NIGHT_MID],
      [2, NIGHT_MS + 30 * MIN],
      "관측 공백 2구간",
    ],
    [
      "마지막 회차 뒤",
      [NIGHT_MID, [kst("2026-12-24 23:30"), kst("2026-12-25 00:00")]],
      [2, NIGHT_MS + 30 * MIN],
      "관측 공백 2구간",
    ],
    [
      "공백 수보다 구간이 많음",
      [NIGHT_MID, NAP_MID],
      [1, NIGHT_MS + NAP_MS],
      "관측 공백 1구간",
    ],
    ["빈 목록", [], [1, NIGHT_MS], "관측 공백 1구간"],
  ];
  for (const [name, midGaps, gaps, reason] of cases) {
    const scope = count({
      lines: [PREV(), nightDay({ midGaps, gaps })],
    });
    assert.deepEqual(scope.lastBreak.reasons, [reason], name);
    assert.equal(scope.days, 0, name);
  }
});

test("J9 배달 시각 판독 불가(목록 없음 · 유한수 아님) -> 쉼 0 + 판독 불가 토막(«배달 0» 으로 접지 않는다)", () => {
  for (const deliveries of [undefined, null, [Number.NaN]]) {
    const scope = count({
      lines: [PREV(), nightDay()],
      evidence: {
        markers: [EVE_MARKER],
        sleeps: [NIGHT_SLEEP],
        deliveries,
        unreadable: [],
      },
    });
    assertBreak(scope, ["관측 공백 1구간(쉼 판정 불가 배달 시각 판독 불가)"]);
    assert.ok(
      core
        .renderMachineScopeLine(scope)
        .includes("쉼 입력 판독 불가: 배달 시각 판독 불가"),
    );
  }
});

test("J10 중간 공백 둘 다 쉼(낮에 다시 정리한 표지가 있다) -> 일한 날", () => {
  const line = dayLine("2026-12-24", {
    gaps: [2, NIGHT_MS + NAP_MS],
    midGaps: [NIGHT_MID, NAP_MID],
  });
  assertWorked(
    count({
      lines: [PREV(), line],
      markers: [EVE_MARKER, marker("2026-12-24 12:50")],
      sleeps: [NIGHT_SLEEP, NAP_SLEEP],
    }),
  );
});

test("J11 다 씀 경계: 배달 = 표지 시각 -> 안 씀 · = 첫 절전 시각 -> 씀 · 절전 정확히 20분 -> 안 씀 · 1ms 넘으면 씀", () => {
  const markers = [marker("2026-12-24 12:00")];
  const between = (ms) => ({
    startMs: kst("2026-12-24 12:10"),
    endMs: kst("2026-12-24 12:10") + ms,
  });
  const run = (over) =>
    count({
      lines: [PREV(), napDay()],
      markers,
      sleeps: [NAP_SLEEP],
      ...over,
    });
  assertWorked(run({ deliveries: [kst("2026-12-24 12:00")] }));
  assertBreak(run({ deliveries: [kst("2026-12-24 12:00") + 1] }), [
    "관측 공백 1구간",
  ]);
  assertBreak(run({ deliveries: [kst("2026-12-24 13:10")] }), [
    "관측 공백 1구간",
  ]);
  assertWorked(run({ deliveries: [kst("2026-12-24 13:10") + 1] }));
  assertWorked(run({ sleeps: [between(20 * MIN), NAP_SLEEP] }));
  assertBreak(run({ sleeps: [between(20 * MIN + 1), NAP_SLEEP] }), [
    "관측 공백 1구간",
  ]);
});

test("J12 시작 날짜 앞의 날 -> 옛 규칙", () => {
  assertBreak(count({ lines: [PREV(), nightDay()], fromDay: "2026-12-25" }), [
    "관측 공백 1구간",
  ]);
});

test("J13 공백 합계와 구간 ms 가 1ms 라도 어긋나면 풀지 않는다(넘침 · 모자람)", () => {
  for (const totalMs of [NIGHT_MS + 1, NIGHT_MS - 1]) {
    assertBreak(count({ lines: [PREV(), nightDay({ gaps: [1, totalMs] })] }), [
      "관측 공백 1구간",
    ]);
  }
});

test("J14 보고 줄 -- «다 씀» 토막은 «≤ 20분» 뒤에 덧붙고 앞 접두는 그대로 · 쉼 꺼진 줄에는 없다", () => {
  const on = core.renderMachineScopeLine(
    count({ lines: [PREV(), nightDay()] }),
  );
  assert.ok(
    on.includes(
      "밤 정리 뒤 쉼 규칙 켜짐(2026-12-23부터 · 받는함 표지 ∧ 전원 기록 절전 ∧ 깨어 있던 토막마다 ≤ 20분 · 표지 뒤부터 마지막 절전 시작까지의 배달이나, 표지 뒤부터 첫 절전 시작까지 끝난 20분 넘는 절전이 있으면 그 표지는 다 씀 · 정리 뒤 사람 손 · 수집 실패는 그대로 셈)",
    ),
    on,
  );
  const off = core.renderMachineScopeLine(
    core.computeMachineScope({
      lines: [PREV(), nightDay()],
      nowMs: kst("2026-12-25 06:00"),
      ...CFG,
      rest: null,
    }),
  );
  assert.equal(off.includes("다 씀"), false, off);
});

test("J15 표지 창의 «0시» 는 KST 다(TZ 무관) -- UTC 로는 그제인 12-23 00:30 KST 표지는 창 안 · 12-22 23:30 KST 표지는 밖", () => {
  assertWorked(
    count({
      lines: [PREV(), nightDay()],
      markers: [marker("2026-12-23 00:30")],
    }),
  );
  assertBreak(
    count({
      lines: [PREV(), nightDay()],
      markers: [marker("2026-12-22 23:30")],
    }),
    ["관측 공백 1구간"],
  );
});

test("J16 어젯밤 실물(12-23 20:32:55 표지 · 02:58:30 → 08:13:30 공백 · 03:13:25 → 07:53:37 절전 · 배달 0) -> 쉼 = 일한 날 · 깨어 있던 토막 894,752 ms · 1,193,668 ms", () => {
  assertWorked(count({ lines: [PREV(), nightDay()] }));
  const verdict = judge({ gap: NIGHT_MID, sleeps: [NIGHT_SLEEP] });
  assert.equal(verdict.cause, "rest");
  assert.deepEqual(verdict.awakeSegmentsMs, [894_752, 1_193_668]);
});

test("J17 같은 밤에 깬 뒤 첫 회차만 08:28:30 -> 토막 34분 53초 = 끊김(awake-too-long)", () => {
  const gap = [NIGHT_MID[0], kst("2026-12-24 08:28:30")];
  assertBreak(
    count({
      lines: [PREV(), nightDay({ midGaps: [gap], gaps: [1, 19_799_752] })],
    }),
    ["관측 공백 1구간"],
  );
  const verdict = judge({ gap, sleeps: [NIGHT_SLEEP] });
  assert.equal(verdict.cause, "awake-too-long");
  assert.equal(verdict.awakeSegmentsMs[1], 2_093_000);
});

test("J18 상태 파일의 midGaps 원소가 깨져도(null) 날 넘김 마감이 예외 없이 되고 그 줄에는 키가 없다 · 줄에 [null] 이 있어도 옛 규칙", () => {
  const tick = core.buildDailyTickValues({
    externalEvidence: { known: true, confirmedShas: [], unchecked: 0 },
    collectors: [],
    delivered: { known: true, count: 3 },
    uncountedExamples: core.UNCOUNTED_EXAMPLES_V3,
    permissionAnswers: { known: true, humanTotal: 0, undecided: 0 },
  });
  const step = (state, at) => {
    const rolled = core.rolloverDailyState({
      state,
      nowMs: kst(at),
      closedDays: new Set(),
    });
    return {
      closedLine: rolled.closedLine,
      state: core.recordDailyTick({
        state: rolled.state,
        nowMs: kst(at),
        tick,
        concurrentActive: 0,
      }),
    };
  };
  const first = step(null, "2026-12-24 00:13:30").state;
  const second = step(first, "2026-12-24 01:13:30").state;
  const next = step({ ...second, midGaps: [null] }, "2026-12-25 00:13:30");
  assert.equal(next.closedLine.day, "2026-12-24");
  assert.equal(Object.hasOwn(next.closedLine, "midGaps"), false);
  assertBreak(count({ lines: [PREV(), nightDay({ midGaps: [null] })] }), [
    "관측 공백 1구간",
  ]);
});

test("J19 겹치는 두 구간(시계가 거꾸로 간 날) -> 옛 규칙", () => {
  const overlap = [kst("2026-12-24 07:00"), kst("2026-12-24 09:00")];
  assertBreak(
    count({
      lines: [
        PREV(),
        nightDay({
          midGaps: [NIGHT_MID, overlap],
          gaps: [2, NIGHT_MS + 120 * MIN],
        }),
      ],
    }),
    ["관측 공백 2구간"],
  );
});

// ---- HYK-255-midgap-rest-3: «다 씀» 의 배달 조건은 그 공백의 «마지막» 절전 시작까지 본다 -----------------------------------
// 짧은 절전(15초) 뒤 03:05 배달 뒤 긴 잠.
const SHORT_THEN_LONG = [
  sleep("2026-12-24 03:00:00", "2026-12-24 03:00:15"),
  NIGHT_SLEEP,
];
const AFTER_SHORT = kst("2026-12-24 03:05:00");

test("S1 짧은 절전 -> 배달 -> 긴 잠 = 끊김(marker-spent) · 같은 재료에서 배달만 빼면 쉼", () => {
  const deliveries = [AFTER_SHORT];
  assertBreak(
    count({
      lines: [PREV(), nightDay()],
      sleeps: SHORT_THEN_LONG,
      deliveries,
    }),
    ["관측 공백 1구간"],
  );
  assert.equal(
    judge({ gap: NIGHT_MID, sleeps: SHORT_THEN_LONG, deliveries }).cause,
    "marker-spent",
  );
  assertWorked(count({ lines: [PREV(), nightDay()], sleeps: SHORT_THEN_LONG }));
  const quiet = judge({ gap: NIGHT_MID, sleeps: SHORT_THEN_LONG });
  assert.equal(quiet.cause, "rest");
  assert.deepEqual(quiet.awakeSegmentsMs, [89_752, 790_000, 1_193_668]);
});

test("S2 긴 잠 -> 배달 -> 다시 잠(같은 공백) = 끊김(marker-spent) · 배달만 빼면 쉼", () => {
  const sleeps = [
    NIGHT_SLEEP,
    sleep("2026-12-24 08:05:00", "2026-12-24 08:10:00"),
  ];
  const deliveries = [kst("2026-12-24 08:00:00")];
  assertBreak(count({ lines: [PREV(), nightDay()], sleeps, deliveries }), [
    "관측 공백 1구간",
  ]);
  assert.equal(
    judge({ gap: NIGHT_MID, sleeps, deliveries }).cause,
    "marker-spent",
  );
  assertWorked(count({ lines: [PREV(), nightDay()], sleeps }));
  const quiet = judge({ gap: NIGHT_MID, sleeps });
  assert.equal(quiet.cause, "rest");
  assert.deepEqual(quiet.awakeSegmentsMs, [894_752, 683_000, 210_668]);
});

test("S3 어젯밤 실물 + 깬 뒤 첫 회차 전 아침 배달(12-24 08:04:49) -> 쉼 = 일한 날", () => {
  const deliveries = [kst("2026-12-24 08:04:49")];
  assertWorked(count({ lines: [PREV(), nightDay()], deliveries }));
  const verdict = judge({
    gap: NIGHT_MID,
    sleeps: [NIGHT_SLEEP],
    deliveries,
  });
  assert.equal(verdict.cause, "rest");
  assert.deepEqual(verdict.awakeSegmentsMs, [894_752, 1_193_668]);
  // 공백 밖(다음 밤)의 절전은 배달 경계가 아니다 -- 증거 목록에는 지난 밤들이 함께 들어온다.
  assertWorked(
    count({
      lines: [PREV(), nightDay()],
      sleeps: [NIGHT_SLEEP, sleep("2026-12-24 23:59", "2026-12-25 06:50")],
      deliveries,
    }),
  );
});

test("S4 12-16 -> 17 실물(첫 회차 14초 전 배달 08:58:16) -> 꼬리 · 여는 간격 둘 다 쉼", () => {
  const lines = [
    dayLine("2026-12-16", {
      first: "00:13:30.303",
      last: "20:13:30.927",
      gaps: [1, 13_589_073],
    }),
    dayLine("2026-12-17", {
      first: "08:58:30.648",
      gaps: [1, 32_310_648],
    }),
  ];
  const markers = [marker("2026-12-16 19:44:49.710")];
  const sleeps = [sleep("2026-12-16 20:19:49.158", "2026-12-17 08:44:25.592")];
  const run = (deliveries) =>
    count({
      lines,
      markers,
      sleeps,
      deliveries,
      fromDay: "2026-12-16",
      nowMs: kst("2026-12-18 06:00"),
      todayFirstMs: kst("2026-12-18 00:13:30"),
    });
  const morning = [kst("2026-12-17 08:58:16.187")];
  const rested = run(morning);
  assert.equal(rested.days, 2);
  assert.equal(rested.lastBreak.day, "2026-12-15");
  const verdict = core.judgeRestInterval({
    fromMs: kst("2026-12-16 20:13:30.927"),
    toMs: kst("2026-12-17 08:58:30.648"),
    markers,
    sleeps,
    deliveries: morning,
    maxAwakeMs: 20 * MIN,
    markerFromMs: kst("2026-12-16 00:00"),
  });
  assert.equal(verdict.cause, "rest");
  assert.deepEqual(verdict.awakeSegmentsMs, [378_231, 845_056]);
  // 대조: 같은 줄에 «잠들기 전» 배달이 있으면 이 경로는 끊긴다(쉼이 빈 판정이 아니다).
  const before = run([kst("2026-12-16 20:00")]);
  assert.equal(before.days, 0);
  assert.equal(before.lastBreak.day, "2026-12-17");
});

test("S5 경계: 배달 = 마지막 절전 시작 -> 다 씀 · 1ms 뒤 -> 쉼 · 배달 = 표지 시각 -> 안 씀", () => {
  for (const [name, at, cause] of [
    ["마지막 절전 시작", kst("2026-12-24 03:13:25"), "marker-spent"],
    ["마지막 절전 시작 + 1ms", kst("2026-12-24 03:13:25") + 1, "rest"],
    ["표지 시각", EVE_MARKER.atMs, "rest"],
  ]) {
    const deliveries = [at];
    assert.equal(
      judge({ gap: NIGHT_MID, sleeps: SHORT_THEN_LONG, deliveries }).cause,
      cause,
      name,
    );
    const scope = count({
      lines: [PREV(), nightDay()],
      sleeps: SHORT_THEN_LONG,
      deliveries,
    });
    if (cause === "rest") assertWorked(scope);
    else assertBreak(scope, ["관측 공백 1구간"]);
  }
});

test("S6 한 공백의 잠 -> 깸 -> 잠(둘 다 20분 넘음 · 배달 0) -> 쉼", () => {
  const sleeps = [
    sleep("2026-12-24 03:13:25", "2026-12-24 05:00:00"),
    sleep("2026-12-24 05:10:00", "2026-12-24 07:53:37"),
  ];
  assertWorked(count({ lines: [PREV(), nightDay()], sleeps }));
  const verdict = judge({ gap: NIGHT_MID, sleeps });
  assert.equal(verdict.cause, "rest");
  assert.deepEqual(verdict.awakeSegmentsMs, [894_752, 600_000, 1_193_668]);
});

test("S7 절전 셋인 공백: 둘째 절전 뒤 ~ 셋째 절전 앞 배달 -> 상한은 «마지막» 절전 = 끊김 · 배달만 빼면 쉼", () => {
  const sleeps = [
    sleep("2026-12-24 03:00:00", "2026-12-24 03:00:15"),
    sleep("2026-12-24 03:13:25", "2026-12-24 05:00:00"),
    sleep("2026-12-24 05:10:00", "2026-12-24 07:53:37"),
  ];
  const deliveries = [kst("2026-12-24 05:05:00")];
  assertBreak(count({ lines: [PREV(), nightDay()], sleeps, deliveries }), [
    "관측 공백 1구간",
  ]);
  assert.equal(
    judge({ gap: NIGHT_MID, sleeps, deliveries }).cause,
    "marker-spent",
  );
  assertWorked(count({ lines: [PREV(), nightDay()], sleeps }));
});

// 여는 · 꼬리 간격 -- 짧은 절전 00:05 → 배달 00:10 → 긴 잠 00:15(«첫» 절전까지만 보면 배달이 안 보인다).
const shortThenLongAt = (day) => [
  sleep(`${day} 00:05:00`, `${day} 00:05:15`),
  sleep(`${day} 00:15:00`, `${day} 07:55:00`),
];

test("S8 여는 간격: 짧은 절전 -> 배달 -> 긴 잠 = 끊김 · 배달만 빼면 쉼", () => {
  const run = (deliveries) =>
    count({
      lines: [
        PREV(),
        dayLine("2026-12-24", { first: "08:13:30", gaps: [1, 29_610_000] }),
      ],
      sleeps: shortThenLongAt("2026-12-24"),
      deliveries,
    });
  assertBreak(run([kst("2026-12-24 00:10")]), ["관측 공백 1구간"]);
  assertWorked(run([]));
});

test("S9 꼬리 간격: 짧은 절전 -> 배달 -> 긴 잠 = 끊김 · 배달만 빼면 쉼", () => {
  const run = (deliveries) =>
    count({
      lines: [PREV(), dayLine("2026-12-24", { gaps: [1, 90_000] })],
      markers: [marker("2026-12-24 20:32:55")],
      sleeps: shortThenLongAt("2026-12-25"),
      deliveries,
      nowMs: kst("2026-12-25 09:00"),
      todayFirstMs: kst("2026-12-25 08:13:30"),
    });
  assertBreak(run([kst("2026-12-25 00:10")]), ["관측 공백 1구간"]);
  assertWorked(run([]));
});

// ---- 보고 진입점 결선(프로덕션 runPartialCountOnce · 합성 설정 · 합성 배달 영수증 파일) ----------------------------------------
const cleanups = [];
test.after(() => {
  for (const d of cleanups) fs.rmSync(d, { recursive: true, force: true });
});
const SCOPE_V4 = JSON.stringify({
  schema_version: "partial-count-machine-scope/v4",
  ...CFG,
  restAfterWrapUp: true,
  restAfterWrapUpFrom: "2026-12-23",
  restMaxAwakeMinutes: 20,
});
const fakeGit = {
  run(args) {
    return args[0] === "cat-file" &&
      args[2] === `origin/master:${report.DEFAULT_MACHINE_SCOPE_PATH}`
      ? { code: 0, stdout: SCOPE_V4, stderr: "" }
      : { code: 1, stdout: "", stderr: "synthetic: no git" };
  },
};
// receipts = 영수증 파일 내용 · null = 파일을 만들지 않는다.
async function scopeLineFromReport(receipts) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "nc-rest-midgap-"));
  cleanups.push(root);
  const receiptsPath = path.join(root, "dispatch-receipts.jsonl");
  if (receipts !== null) fs.writeFileSync(receiptsPath, receipts, "utf8");
  const result = await report.runPartialCountOnce({
    now: kst("2026-12-25 00:13:30"),
    repoRoot: root,
    dispatchReceiptsPath: receiptsPath,
    watchLogPath: path.join(root, "watch.log"),
    extraRepoRoots: [],
    archiveRoot: path.join(root, "archive-missing"),
    fetchJson: async () => ({
      ok: false,
      status: 404,
      json: null,
      linkHeader: null,
    }),
    git: fakeGit,
    gitWorktreeListExecFn: () => "",
    machineScopeDailyLines: [PREV(), nightDay()],
    machineScopeRest: {
      today: { day: "2026-12-25", ticks: 0 },
      collect: async () => ({
        markers: [EVE_MARKER],
        sleeps: [NIGHT_SLEEP],
        unreadable: [],
      }),
    },
  });
  return result.reportText
    .split("\n")
    .find((l) => l.startsWith("기계 계수 범위 기준: "));
}
const receipt = (at) =>
  `${JSON.stringify({ recorded_at: `${at}+09:00`, harness_task_label: "HYK-0-x" })}\n`;
const WORKED = "기계 계수 범위 기준: 미충족 — 일한 날 2일 / 기준 7일";
const BROKEN = "기계 계수 범위 기준: 미충족 — 일한 날 0일 / 기준 7일";

test("J20 보고 단계 결선: 표지 뒤 ~ 첫 절전 사이 배달이 영수증에 있는 밤 = 끊김(다 씀) · 그 사이에 없는 밤 = 쉼", async () => {
  const quiet = await scopeLineFromReport(
    receipt("2026-12-23T20:00:00") + receipt("2026-12-24T09:00:00"),
  );
  assert.ok(quiet.startsWith(WORKED), quiet);
  const delivered = await scopeLineFromReport(receipt("2026-12-23T23:00:00"));
  assert.ok(delivered.startsWith(BROKEN), delivered);
  assert.ok(
    delivered.includes("마지막 끊김 2026-12-24 관측 공백 1구간 — "),
    delivered,
  );
  assert.equal(delivered.includes("판독 불가"), false, delivered);
  assert.equal(
    judge({
      gap: NIGHT_MID,
      sleeps: [NIGHT_SLEEP],
      deliveries: [kst("2026-12-23 23:00")],
    }).cause,
    "marker-spent",
  );
});

test("J21 보고 단계 결선: 영수증 파일 없음 · 깨진 줄 · 시각 칸 없는 줄 -> 쉼 0 + 판독 불가 토막", async () => {
  for (const [receipts, reason] of [
    [null, "배달 영수증 읽기 실패"],
    ["{broken\n", "배달 영수증 깨진 줄 1건"],
    [
      `${JSON.stringify({ harness_task_label: "x" })}\n`,
      "배달 영수증 깨진 줄 1건",
    ],
  ]) {
    const line = await scopeLineFromReport(receipts);
    assert.ok(line.startsWith(BROKEN), line);
    assert.ok(line.includes(`쉼 입력 판독 불가: ${reason}`), line);
    assert.ok(line.includes(`관측 공백 1구간(쉼 판정 불가 ${reason})`), line);
  }
});

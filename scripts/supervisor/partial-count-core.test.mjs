// HYK-255-partial-counter-1 (coder-task.md §3) -- 부분 계수 보고기 코어
// 계약 시험. ⛔공허 시험 금지: 모든 시험이 프로덕션 export
// (buildPartialCountReport / computeSuspectedStallResumeIntervals /
// computeCoverageGaps / parseKstTimestampMs / formatPartialCountSection)를
// 직접 구동하고, 개수·최종상태가 아니라 계약 «필드 문면»(PARTIAL 배너 ·
// 1-C 판정 자격 · «확인 0건» · 의심 구간 미산입 · UNKNOWN)을 검사한다.
// watch.log 표본은 실제 로그 형식 문자열을 만들어 프로덕션 파서
// (reach-report-core.mjs parseWatchLog)로 통과시킨다 -- 파서를 우회한
// 가짜 entries 배열을 손으로 만들지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseWatchLog } from "./reach-report-core.mjs";
import {
  buildPartialCountReport,
  isMergeNoticeName,
  isMergeNoticeText,
  judgeMergePair,
  MERGE_NOTICE_GRACE_MS,
  computeSuspectedStallResumeIntervals,
  computeCoverageGaps,
  parseKstTimestampMs,
  formatKst,
  renderConfirmedLnCount,
  renderOutboxAuxNote,
  formatPartialCountSection,
  GATE_TYPES,
  ABOLISHED_GATE_TYPES,
  UNCOUNTED_EXAMPLES_V1,
  UNCOUNTED_EXAMPLES_V2,
  UNCOUNTED_EXAMPLES_V3,
  renderRelayLedgerAuxLines,
  renderExternalEvidenceCandidateLine,
  parseExternalEvidenceCandidateLine,
  computeQualification,
  renderQualificationLine,
} from "./partial-count-core.mjs";
import * as core from "./partial-count-core.mjs";

// 실물 watch.log 한 줄과 같은 형식(reach-report.test.mjs의 관례 재사용).
// verdict 인자로 최상위 판정(PROGRESSING/WAITING_HUMAN_GATE)을 바꾼다.
function watchLogLine({
  ts,
  verdict = "PROGRESSING",
  idleVerdict = "NONE",
  idleStatus = "SEAT_IDLE_NOT_APPLICABLE",
}) {
  return (
    `${ts} exit=0 verdict=${verdict} reason=OK ` +
    `seat_status=SEAT_LIVENESS_NOT_APPLICABLE seat_verdict=NONE seat_worst_count=NONE seat_worktrees=1 ` +
    `idle_status=${idleStatus} idle_verdict=${idleVerdict} idle_worst_count=NONE idle_worktrees=1 ` +
    `start_status=DISPATCH_START_NOT_APPLICABLE start_verdict=NONE start_worst_count=NONE start_worktrees=1 ` +
    `unconsumed_status=UNCONSUMED_NOT_APPLICABLE unconsumed_verdict=NONE unconsumed_worst_count=NONE unconsumed_worktrees=1`
  );
}

const T0 = Date.parse("2026-08-14T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function baseInput(overrides = {}) {
  return {
    generatedAtMs: T0 + 24 * HOUR,
    windowStartMs: T0,
    windowEndMs: T0 + 24 * HOUR,
    delivered: { known: true, count: 5 },
    consumed: { known: true, count: 3 },
    missingReceipts: { known: true, count: 2 },
    gate4: {
      known: true,
      candidatesInWindow: 1,
      checked: 1,
      approved: 1,
      notApproved: 0,
      undecidable: 0,
      uncheckedByBudget: 0,
      approvedEvents: [
        { sha: "a".repeat(40), pullNumber: 152, reviewerLogin: "hykim82" },
      ],
    },
    confirmedLnEvents: [],
    suspected: { known: true, closedCount: 3, openCount: 0 },
    collectors: [{ name: "배달영수증", ok: true }],
    lastAliveMs: T0 + 23 * HOUR,
    coverageGaps: { known: true, count: 1, totalMs: 2 * HOUR },
    ...overrides,
  };
}

test("필수 문면 ⓐⓑ: 첫 줄이 정확히 PARTIAL 배너이고 1-C 판정 자격 없음이 명시된다", () => {
  const text = buildPartialCountReport(baseInput());
  const lines = text.split("\n");
  assert.equal(lines[0], "집계 성격: PARTIAL — 전수 아님");
  // HYK-255-p2d-nonecause-1 바뀐 단언(판정 2026-11-16 1804 상신 1): 옛 «머리 — 꼬리» 한 줄 동등 -> 자격 줄 «머리 · 원인 1개 · 꼬리» 자기 토막.
  // 이 입력은 자격 줄 인자가 없는 미결선 호출이라 원인 = 기계 계수 범위 기준 판독 불가(프로덕션 export 와 비교).
  assert.ok(text.includes(renderQualificationLine(computeQualification({}))));
  assert.ok(
    text.includes("1-C 판정 자격: 없음 — 기계 계수 범위 기준 판독 불가 — "),
  );
  assert.ok(text.includes(" — 미계수 범위가 남아 있어 «ㄴ=0» 판정 불가"));
  // 금지 해석 줄(PM 규격 마지막 줄)도 문면 그대로.
  assert.ok(
    text.includes(
      "금지 해석: «확인된 N건»은 «기간 내 총 N회» 또는 «ㄴ=0»을 뜻하지 않음",
    ),
  );
});

test("필수 문면 ⓒ: ㄴ 확인 0이면 «확인 0건»으로만 나오고 bare «0건»으로 나오지 않는다", () => {
  const text = buildPartialCountReport(baseInput());
  assert.ok(text.includes("- 외부 독립 증거로 확인된 사건: 확인 0건"));
  // bare 0(«확인» 없는 0건)이 그 필드에 나오면 «ㄴ=0» 오독을 만든다 --
  // 절대 금지(한용 확정 문면 3).
  assert.ok(!text.includes("외부 독립 증거로 확인된 사건: 0건"));
  // «ㄴ=0»이라는 주장 문면은 금지 해석 줄의 «뜻하지 않음» 인용 외엔 없다.
  for (const line of text.split("\n")) {
    if (line.includes("ㄴ=0")) {
      assert.ok(
        line.includes("판정 불가") || line.includes("뜻하지 않음"),
        `«ㄴ=0»이 부정 문맥 밖에서 나왔다: ${line}`,
      );
    }
  }
});

test("필수 문면 ⓓ: 의심 구간이 있어도 ㄴ 분자에 섞이지 않고 «미산입» 문면이 붙는다", () => {
  const text = buildPartialCountReport(
    baseInput({ suspected: { known: true, closedCount: 3, openCount: 1 } }),
  );
  // 의심 구간 3건이 있는데도 확인 사건은 여전히 «확인 0건»이어야 한다.
  assert.ok(text.includes("- 외부 독립 증거로 확인된 사건: 확인 0건"));
  assert.ok(text.includes("- 무진행-재개 의심 구간: 3건 — ㄴ 분자에 미산입"));
  assert.ok(text.includes("재개 미확인 진행 중 1축 별도"));
  assert.ok(text.includes("- 상한: 알 수 없음"));
});

test("독립 증거 사건이 실제로 있으면 그 개수만 분자에 오른다", () => {
  const text = buildPartialCountReport(
    baseInput({
      confirmedLnEvents: [
        { source: "독립앵커X", ref: "evt-1" },
        { source: "독립앵커X", ref: "evt-2" },
      ],
    }),
  );
  // HYK-255-ln-update-branch-1 (의도된 변경 · 한용 확정 1540): 확인분이 있어도 «확인 N건».
  assert.ok(text.includes("- 외부 독립 증거로 확인된 사건: 확인 2건"));
  assert.equal(renderConfirmedLnCount(0), "확인 0건");
  assert.equal(renderConfirmedLnCount(2), "확인 2건");
});

test("필수 문면 ⓔ: 조회 실패·관측 없음은 0이 아니라 UNKNOWN(사유)로 나온다", () => {
  const text = buildPartialCountReport(
    baseInput({
      delivered: { known: false, reason: "dispatch-receipts 읽기 실패" },
      gate4: { known: false, reason: "병합 후보 조회 실패: no origin" },
      suspected: { known: false, reason: "watch.log 읽기 실패" },
      coverageGaps: { known: false, reason: "watch.log 읽기 실패" },
      lastAliveMs: null,
    }),
  );
  assert.ok(
    text.includes("라운드 분모: 배달 UNKNOWN(dispatch-receipts 읽기 실패)"),
  );
  assert.ok(!text.includes("배달 0 /"), "읽기 실패가 0으로 접혔다");
  assert.ok(
    text.includes(
      "- 외부 독립 앵커로 확인: UNKNOWN(병합 후보 조회 실패: no origin)",
    ),
  );
  assert.ok(
    text.includes(
      "- 무진행-재개 의심 구간: UNKNOWN(watch.log 읽기 실패) — ㄴ 분자에 미산입",
    ),
  );
  assert.ok(text.includes("- 마지막 생존 영수증: UNKNOWN"));
  assert.ok(
    text.includes("- 관측 공백(coverage gap): UNKNOWN(watch.log 읽기 실패)"),
  );
});

test("필수 문면 4·5: ㄱ/ㄴ/보조 칸 분리 · 분모 · 커버리지 1/6 · 미계수 예시 목록이 문면대로 나온다", () => {
  const text = buildPartialCountReport(baseInput());
  assert.ok(text.includes("라운드 분모: 배달 5 / 소비 3 / 영수증 결손 2"));
  // 2R 반려 1 수리 고정: 분모 «바로 다음 줄»에 기준 단위가 명시된다
  // (배달·소비=레코드 · 결손=고유 라벨 -- 인접성까지 \n 연결로 고정).
  assert.ok(
    text.includes(
      "라운드 분모: 배달 5 / 소비 3 / 영수증 결손 2\n(기준 단위: 배달·소비 = 레코드 수 · 영수증 결손 = 영수증 없는 고유 라벨 수 — 단위가 달라 «배달−소비=결손»이 성립하지 않음)",
    ),
  );
  assert.ok(text.includes("ㄱ 설계된 정지:"));
  assert.ok(text.includes("ㄴ 계획 밖 개입:"));
  assert.ok(
    text.includes(
      "- ORCH-writeable 보조 관측: 미계수(이 라운드 결선된 보조 수집기 없음) — 독립 계수에 미산입",
    ),
  );
  // 분모는 북극성 닫힌 목록 배열 길이에서 기계로 온다. HYK-255-ln-github-
  // anchor-1 커밋 2(판정 2026-11-12 19:1x 2ⓑ) -- 게이트 5(패킷 서명)는
  // 2026-09-03 B-11 로 폐지돼 분모 7 -> 6, 커버리지 1/7 -> 1/6.
  assert.equal(GATE_TYPES.length, 6);
  assert.deepEqual(
    GATE_TYPES.map((g) => g.number),
    [1, 2, 3, 4, 6, 7],
  );
  assert.ok(text.includes(`- 독립 앵커 유형 커버리지: 1/${GATE_TYPES.length}`));
  assert.ok(text.includes("- 독립 앵커 유형 커버리지: 1/6\n"));
  assert.ok(text.includes("- 미커버 ㄱ 유형: 1 다음 작업 선택"));
  assert.ok(
    !text.includes("5 패킷 서명 · 6"),
    "폐지된 5 는 미커버 목록에 없다",
  );
  assert.deepEqual(
    ABOLISHED_GATE_TYPES.map((g) => g.number),
    [5],
  );
  assert.ok(
    text.includes(
      "- 폐지된 ㄱ 유형(분모 밖): 5 패킷 서명 — 폐지(2026-09-03 B-11)\n",
    ),
  );
  assert.ok(text.includes("Linear Done은 미커버"));
  // ㄴ은 열린 집합 -- 전수 비율 대신 버전 붙은 예시 목록 개수.
  // HYK-255-outbox-aux-1-r2 -- uncountedExamples 인자를 안 준 호출(이
  // baseInput())은 "미결선"과 같은 뜻이라 기본값 v1(8)이 나온다(변이
  // ⑴ "조건을 항상 v2로" 고정하면 이 단언이 RED).
  assert.equal(UNCOUNTED_EXAMPLES_V1.items.length, 8);
  assert.equal(UNCOUNTED_EXAMPLES_V1.version, "uncounted-examples/v1");
  assert.ok(
    text.includes(
      `- 알려진 미계수 예시: ${UNCOUNTED_EXAMPLES_V1.items.length}개(${UNCOUNTED_EXAMPLES_V1.version})`,
    ),
  );
  assert.ok(
    text.includes("통역 보내는함 문서(ORCH-writeable -- 보조 칸에서도 제외)"),
  );
  assert.ok(text.includes("전체 유형의 분모가 아님"));

  // 호출자가 uncountedExamples: UNCOUNTED_EXAMPLES_V2를 명시하면(=
  // 보내는함 수집기가 결선된 실행) v2(7)로 바뀌고 8번 항목은 빠진다
  // (변이 ⑵ "조건을 항상 v1로" 고정하면 이 단언이 RED).
  const wired = buildPartialCountReport(
    baseInput({ uncountedExamples: UNCOUNTED_EXAMPLES_V2 }),
  );
  assert.ok(
    wired.includes(
      `- 알려진 미계수 예시: ${UNCOUNTED_EXAMPLES_V2.items.length}개(${UNCOUNTED_EXAMPLES_V2.version})`,
    ),
  );
  assert.ok(
    !wired.includes("통역 보내는함 문서(ORCH-writeable -- 보조 칸에서도 제외)"),
  );
  // ㄱ-4 확인 사건에는 결속 근거(PR·승인자)가 붙는다.
  assert.ok(text.includes("PR#152 승인자 hykim82"));
  // 관측 공백은 «정상 측정 기간이 아니다» 경고와 함께(비타협 5) --
  // 공백 0이면 그 경고 문면이 붙지 않는다.
  assert.ok(
    text.includes(
      "- 관측 공백(coverage gap): 1구간 · 합계 2시간 0분 — 이 구간은 정상 측정 기간이 아니다",
    ),
  );
  const noGaps = buildPartialCountReport(
    baseInput({ coverageGaps: { known: true, count: 0, totalMs: 0 } }),
  );
  assert.ok(noGaps.includes("- 관측 공백(coverage gap): 0구간 · 합계 0분\n"));
  assert.ok(
    !noGaps.includes("0구간 · 합계 0분 — 이 구간은 정상 측정 기간이 아니다"),
  );
});

test("computeSuspectedStallResumeIntervals: 재개가 관측된 닫힌 구간만 세고, 열린 구간·설계된 게이트 대기는 제외한다", () => {
  const anomaly = (ts) =>
    watchLogLine({
      ts,
      idleStatus: "SEAT_IDLE_JUDGED",
      idleVerdict: "SUSPECTED_ABANDONED",
    });
  const normal = (ts) => watchLogLine({ ts });
  const iso = (ms) => new Date(ms).toISOString();

  // (1) 닫힌 구간 1개: 무진행 2표본 뒤 정상 표본 = 재개 확인.
  const closedLog = [
    normal(iso(T0)),
    anomaly(iso(T0 + HOUR)),
    anomaly(iso(T0 + 2 * HOUR)),
    normal(iso(T0 + 3 * HOUR)),
  ].join("\n");
  const closed = computeSuspectedStallResumeIntervals({
    entries: parseWatchLog(closedLog).entries,
    windowStartMs: T0,
    windowEndMs: T0 + 24 * HOUR,
  });
  assert.equal(closed.closed.length, 1);
  assert.equal(closed.closed[0].axisKey, "idle");
  assert.equal(closed.closed[0].fromMs, T0 + HOUR);
  assert.equal(closed.closed[0].toMs, T0 + 3 * HOUR);
  assert.equal(closed.open.length, 0);

  // (2) 창 끝까지 무진행 = 재개 미확인 -> closed 0 · open 1.
  const openLog = [normal(iso(T0)), anomaly(iso(T0 + HOUR))].join("\n");
  const open = computeSuspectedStallResumeIntervals({
    entries: parseWatchLog(openLog).entries,
    windowStartMs: T0,
    windowEndMs: T0 + 24 * HOUR,
  });
  assert.equal(open.closed.length, 0);
  assert.equal(open.open.length, 1);

  // (3) 설계된 사람 게이트 대기(WAITING_HUMAN_GATE)는 축 verdict가
  // 나빠도 무진행 표본이 아니다(ㄱ 대기 -- orch-progress-core의 분리
  // 재사용). 구간이 아예 만들어지지 않는다.
  const gatedLog = [
    watchLogLine({
      ts: iso(T0 + HOUR),
      verdict: "WAITING_HUMAN_GATE",
      idleStatus: "SEAT_IDLE_JUDGED",
      idleVerdict: "SUSPECTED_ABANDONED",
    }),
    normal(iso(T0 + 2 * HOUR)),
  ].join("\n");
  const gated = computeSuspectedStallResumeIntervals({
    entries: parseWatchLog(gatedLog).entries,
    windowStartMs: T0,
    windowEndMs: T0 + 24 * HOUR,
  });
  assert.equal(gated.closed.length, 0);
  assert.equal(gated.open.length, 0);

  // (4) 창 밖 표본은 계수되지 않는다.
  const outside = computeSuspectedStallResumeIntervals({
    entries: parseWatchLog(closedLog).entries,
    windowStartMs: T0 + 10 * HOUR,
    windowEndMs: T0 + 24 * HOUR,
  });
  assert.equal(outside.closed.length, 0);
});

test("computeCoverageGaps: 표본 없음 = 창 전체가 공백 1구간 · 촘촘한 표본 = 공백 0 · 구멍은 그대로 나온다", () => {
  const iso = (ms) => new Date(ms).toISOString();
  const windowStartMs = T0;
  const windowEndMs = T0 + 6 * HOUR;

  const none = computeCoverageGaps({ entries: [], windowStartMs, windowEndMs });
  assert.equal(none.gaps.length, 1);
  assert.equal(none.totalMs, 6 * HOUR);

  const denseLog = [];
  for (let ms = T0; ms <= windowEndMs; ms += 15 * 60 * 1000) {
    denseLog.push(watchLogLine({ ts: iso(ms) }));
  }
  const dense = computeCoverageGaps({
    entries: parseWatchLog(denseLog.join("\n")).entries,
    windowStartMs,
    windowEndMs,
  });
  assert.equal(dense.gaps.length, 0);

  // 가운데 2시간 구멍(다른 표본 간격은 임계 45분 미만인 30분).
  const HALF = 30 * 60 * 1000;
  const holeyLog = [
    watchLogLine({ ts: iso(T0) }),
    watchLogLine({ ts: iso(T0 + HALF) }),
    watchLogLine({ ts: iso(T0 + HALF + 2 * HOUR) }),
    watchLogLine({ ts: iso(T0 + 2 * HALF + 2 * HOUR) }),
  ].join("\n");
  const holey = computeCoverageGaps({
    entries: parseWatchLog(holeyLog).entries,
    windowStartMs: T0,
    windowEndMs: T0 + 3 * HALF + 2 * HOUR,
  });
  assert.equal(holey.gaps.length, 1);
  assert.equal(holey.totalMs, 2 * HOUR);
});

test("parseKstTimestampMs/formatKst: KST(UTC+9) 왕복이 맞고 파싱 불가는 null이다", () => {
  const ms = parseKstTimestampMs("2026-08-14 06:04:39 KST");
  assert.equal(ms, Date.UTC(2026, 7, 13, 21, 4, 39));
  assert.equal(formatKst(ms), "2026-08-14 06:04:39 KST");
  // 분 단위(초 없음, task 파일 dropped_at 형식)도 파싱된다.
  assert.equal(
    parseKstTimestampMs("2026-08-14 15:46 KST"),
    Date.UTC(2026, 7, 14, 6, 46, 0),
  );
  assert.equal(parseKstTimestampMs("2026-08-14T06:04:39Z"), null);
  assert.equal(parseKstTimestampMs(null), null);
});

// ---------------------------------------------------------------------------
// HYK-255-outbox-aux-1-r2 -- UNCOUNTED_EXAMPLES_V1(8)/V2(7) 조건부 공존 +
// 보조 관측 렌더링(renderOutboxAuxNote, 순수 함수 -- 수집은 wire의 몫이라
// 여기서는 collectOutboxHeaderCounts 산출물 모양을 손으로 만들어
// 통과시킨다). 어느 판을 쓸지 고르는 것은 wire의 몫(§2 ⓐ) -- 여기는 두
// 상수의 모양 자체만 고정한다.
// ---------------------------------------------------------------------------

test("UNCOUNTED_EXAMPLES_V1(8)/V2(7): V2는 V1에서 «통역 보내는함 문서»만 뺀 판이고, 1번(채팅 전체)은 둘 다 그대로 남는다", () => {
  assert.equal(UNCOUNTED_EXAMPLES_V1.version, "uncounted-examples/v1");
  assert.equal(UNCOUNTED_EXAMPLES_V1.items.length, 8);
  assert.ok(
    UNCOUNTED_EXAMPLES_V1.items.some((item) =>
      item.includes("통역 보내는함 문서"),
    ),
  );
  assert.equal(UNCOUNTED_EXAMPLES_V2.version, "uncounted-examples/v2");
  assert.equal(UNCOUNTED_EXAMPLES_V2.items.length, 7);
  assert.ok(
    UNCOUNTED_EXAMPLES_V2.items.includes(
      "채팅으로 온 판정·교정·지시(기계 기록 0)",
    ),
  );
  assert.ok(
    !UNCOUNTED_EXAMPLES_V2.items.some((item) =>
      item.includes("통역 보내는함 문서"),
    ),
  );
  assert.ok(
    UNCOUNTED_EXAMPLES_V1.items
      .filter((item) => !item.includes("통역 보내는함 문서"))
      .every((item, i) => UNCOUNTED_EXAMPLES_V2.items[i] === item),
  );
});

// HYK-255-relay-aux-1 (PM 설계 §(d)) -- v3(7)는 v2(7)와 개수가 같고,
// "통역 보내는함 문서" 항목은 v2처럼 없고, 1·4·5·6번 문면만 좁혀진다.
test("UNCOUNTED_EXAMPLES_V3(7): 개수는 v2와 같고, 1번은 S1·S2 대조 몫으로 좁혀지고 4·5·6번엔 보조 관측 이동 단서가 붙는다", () => {
  assert.equal(UNCOUNTED_EXAMPLES_V3.version, "uncounted-examples/v3");
  assert.equal(UNCOUNTED_EXAMPLES_V3.items.length, 7);
  assert.ok(
    !UNCOUNTED_EXAMPLES_V3.items.some((item) =>
      item.includes("통역 보내는함 문서"),
    ),
  );
  assert.ok(UNCOUNTED_EXAMPLES_V3.items[0].includes("전달 파일·대조 출처"));
  assert.ok(!UNCOUNTED_EXAMPLES_V2.items[0].includes("전달 파일·대조 출처"));
  for (const idx of [3, 4, 5]) {
    assert.ok(UNCOUNTED_EXAMPLES_V3.items[idx].includes("보조 관측으로 이동"));
    assert.ok(!UNCOUNTED_EXAMPLES_V2.items[idx].includes("보조 관측으로 이동"));
  }
  assert.ok(
    UNCOUNTED_EXAMPLES_V3.items.includes(
      "Linear 상태 전환(독립 앵커 비증명 -- 이 라운드 수집 제외)",
    ),
  );
});

function baseRelayLedgerResult(overrides = {}) {
  return {
    known: true,
    sourceUtteranceCount: 10,
    mergedAwayCount: 1,
    matchedCount: 7,
    candidateCount: 2,
    gate7MissingCount: 1,
    formatErrorCount: 0,
    beforeFormatCount: 0,
    classificationTally: {
      "ㄱ-1": 1,
      "ㄱ-2": 0,
      "ㄱ-3": 0,
      "ㄱ-4": 0,
      "ㄱ-5": 0,
      "ㄱ-6": 0,
      "ㄱ-7": 2,
      ㄴ: 0,
    },
    scannedRelayFiles: 1,
    relayReadFailures: [],
    ...overrides,
  };
}

test("renderRelayLedgerAuxLines: 미결선(null)이면 줄이 0개다(회귀 0)", () => {
  assert.deepEqual(renderRelayLedgerAuxLines(null), []);
  assert.deepEqual(renderRelayLedgerAuxLines(undefined), []);
});

test("renderRelayLedgerAuxLines: known:false(전달 폴더 없음·읍기 실패)는 0으로 접히지 않고 UNKNOWN(사유) 한 줄로 나온다", () => {
  const lines = renderRelayLedgerAuxLines({
    known: false,
    reason: "전달 폴더 읽기 실패: ENOENT",
  });
  assert.equal(lines.length, 1);
  assert.equal(
    lines[0],
    "- ORCH-writeable 보조 관측(전달 파일 대조): UNKNOWN(전달 폴더 읽기 실패: ENOENT) — 독립 계수에 미산입",
  );
});

test("renderRelayLedgerAuxLines: known:true면 대조 수치 줄 + 분류 집계 줄 두 개가 나온다", () => {
  const lines = renderRelayLedgerAuxLines(baseRelayLedgerResult());
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    "- ORCH-writeable 보조 관측(전달 파일 대조): 출처 한용 발화 10건 · " +
      "전달 항목 대응 7건 · 대응 없음(ㄴ 후보) 2건 · 형식 오류 0건 · " +
      "ㄱ-7 기록 누락 1건 · 형식 이전 구간 미계수 0건 — 독립 계수에 미산입",
  );
  assert.equal(
    lines[1],
    "- 전달 항목 분류: ㄱ-1 1 · ㄱ-2 0 · ㄱ-3 0 · ㄱ-4 0 · ㄱ-5(폐지) 0 · ㄱ-6 0 · " +
      "ㄱ-7 2 · ㄴ 0(자기 분류 — 독립 아님)",
  );
});

// HYK-255-relay-aux-2 P2-1(이 라운드 변이⑤의 표적) -- 전달 파일
// "개별" 읽기 실패가 1건이라도 있으면 보조 관측 줄에 "읽기 실패
// N건"이 찍히고, "대응 없음(ㄴ 후보)" 수치가 확정으로 안 보이게
// 괄호 문구가 붙는다(보내는함 보조 칸 readFailures 표기 관례와 같은
// "조용히 접지 않는다" 원칙).
test("renderRelayLedgerAuxLines: 전달 파일 읽기 실패가 있으면 읽기 실패 건수가 찍히고 ㄴ 후보 수치에 불확실 괄호가 붙는다(P2-1)", () => {
  const lines = renderRelayLedgerAuxLines(
    baseRelayLedgerResult({ relayReadFailures: ["전달-잠김.md", "전달-x.md"] }),
  );
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    "- ORCH-writeable 보조 관측(전달 파일 대조): 출처 한용 발화 10건 · " +
      "전달 항목 대응 7건 · 대응 없음(ㄴ 후보) 2건(전달 파일 읽기 실패로 불확실) · " +
      "형식 오류 0건 · ㄱ-7 기록 누락 1건 · 형식 이전 구간 미계수 0건 · " +
      "읽기 실패 2건 — 독립 계수에 미산입",
  );
});

test("buildPartialCountReport: relayLedgerResult를 주면 ㄴ 절 끝에 전달 파일 대조 두 줄이 더 붙고, 안 주면(undefined) 줄이 그대로 0개다", () => {
  const withRelay = buildPartialCountReport(
    baseInput({ relayLedgerResult: baseRelayLedgerResult() }),
  );
  assert.ok(withRelay.includes("전달 파일 대조): 출처 한용 발화 10건"));
  assert.ok(withRelay.includes("- 전달 항목 분류: ㄱ-1 1"));
  const withoutRelay = buildPartialCountReport(baseInput());
  assert.ok(!withoutRelay.includes("전달 파일 대조)"));
});

test("renderOutboxAuxNote: known이면 책임자 경유·한용 확정·분류 불가 세 수가 ORCH-writeable 문면으로 나온다", () => {
  const text = renderOutboxAuxNote({
    known: true,
    responsible: 3,
    hanyongConfirmed: 2,
    unclassified: 1,
    scanned: 6,
    readFailures: 0,
  });
  // HYK-255-relay-aux-1 (product_scope ②) -- 꼬리 "독립 계수에 미산입"은
  // 더 이상 여기서 안 붙는다(buildGaSection:301이 호출자 쪽에서 한 번만
  // 붙인다 -- 중복 꼬리 수리, 아래 "필수 문면 ⓑ" 시험의 주석 참조).
  assert.equal(
    text,
    "보내는함 머리줄: 책임자 경유 3건 · 한용 확정 2건 · 분류 불가 1건 — ORCH-writeable",
  );
});

test("renderOutboxAuxNote: 읽기 실패가 있으면 조용히 사라지지 않고 꼬리에 붙는다", () => {
  const text = renderOutboxAuxNote({
    known: true,
    responsible: 1,
    hanyongConfirmed: 0,
    unclassified: 0,
    scanned: 1,
    readFailures: 2,
  });
  assert.ok(text.endsWith("· 읽기 실패 2건"));
});

test("renderOutboxAuxNote: known:false(미결선·읽기 실패)는 0으로 접히지 않고 UNKNOWN(사유)로 나온다", () => {
  assert.equal(
    renderOutboxAuxNote({
      known: false,
      reason: "미결선(보내는함 경로 미지정)",
    }),
    "UNKNOWN(미결선(보내는함 경로 미지정))",
  );
  assert.equal(renderOutboxAuxNote(null), "UNKNOWN(사유 미상)");
});

// HYK-255-relay-aux-1 (coder-task.md §2 ⓒ⑹ "중복 꼬리 수리 전후 원문")
// -- 수리 전 08:43 보고서에 실제로 찍혔던 중복 문면과, 수리 후 실제로
// 나오는 문면을 나란히 고정한다(근거-부록 E: core:280·:301이 같은
// 말을 두 번 붙인다). 수리 전 문면은 과거 산출물을 손으로 그대로
// 베낀 것(옛 renderOutboxAuxNote가 꼬리를 자체로도 붙였던 결과)이고,
// 이 시험은 그것과 "달라야 한다"만 고정한다 -- 옛 함수를 되살리지
// 않는다.
test("중복 꼬리 수리 전후 원문: 08:43 보고서의 '— 독립 계수에 미산입 — 독립 계수에 미산입' 중복이 더 이상 나오지 않는다", () => {
  const beforeFixText =
    "- ORCH-writeable 보조 관측: 보내는함 머리줄: 책임자 경유 14건 · " +
    "한용 확정 0건 · 분류 불가 0건 — ORCH-writeable · 독립 계수에 미산입 — 독립 계수에 미산입";
  const auxNote = renderOutboxAuxNote({
    known: true,
    responsible: 14,
    hanyongConfirmed: 0,
    unclassified: 0,
    scanned: 14,
    readFailures: 0,
  });
  const text = buildPartialCountReport(baseInput({ auxNote }));
  const afterFixLine = `- ORCH-writeable 보조 관측: ${auxNote} — 독립 계수에 미산입`;
  assert.ok(text.includes(afterFixLine));
  assert.notEqual(afterFixLine, beforeFixText.replace(/^- /, "- "));
  // 수리 후 줄에는 "독립 계수에 미산입"이 정확히 한 번만 나온다(수리
  // 전 문면은 두 번 -- 위 beforeFixText 리터럴이 그 사실의 증거다).
  assert.equal((afterFixLine.match(/독립 계수에 미산입/g) ?? []).length, 1);
  assert.equal((beforeFixText.match(/독립 계수에 미산입/g) ?? []).length, 2);
});

test("필수 문면 ⓑ(보조 칸): buildPartialCountReport가 auxNote를 그대로 ORCH-writeable 보조 관측 줄에 싣고, 1-C 판정 자격 줄은 무변", () => {
  const auxNote = renderOutboxAuxNote({
    known: true,
    responsible: 4,
    hanyongConfirmed: 3,
    unclassified: 0,
    scanned: 7,
    readFailures: 0,
  });
  const text = buildPartialCountReport(baseInput({ auxNote }));
  // buildGaSection 문면은 "- ORCH-writeable 보조 관측: <auxNote> — 독립
  // 계수에 미산입"이다. HYK-255-relay-aux-1(product_scope ② · core:280·
  // :301 수리) 전에는 auxNote 자신도 "독립 계수에 미산입"을 담고 있어
  // 08:43 보고서에 그 말이 두 번 찍혔다("— 독립 계수에 미산입 — 독립
  // 계수에 미산입") -- 지금은 renderOutboxAuxNote가 그 꼬리를 더 이상
  // 붙이지 않아(위 renderOutboxAuxNote 시험 참조) 아래 줄에 꼬리가
  // 정확히 한 번만 나온다.
  assert.ok(
    text.includes(
      `- ORCH-writeable 보조 관측: ${auxNote} — 독립 계수에 미산입`,
    ),
  );
  // HYK-255-p2d-nonecause-1 바뀐 단언: 옛 상수 줄 동등 -> 자격 줄은 보조 칸과 무관하게 «머리 · 원인(판독 불가) · 꼬리»(미결선 기본 경로) -- 보조 칸이 자격 줄을 바꾸지 않는다는 뜻은 무변.
  assert.ok(text.includes(renderQualificationLine(computeQualification({}))));
});

test("formatPartialCountSection: 파일 없음/신선/오래됨/생성시각 불명이 각각 명시적으로 갈린다", () => {
  const nowMs = Date.UTC(2026, 7, 14, 12, 0, 0);
  // (1) 파일 없음 -> UNKNOWN + 생성 방법 한 줄(조용한 생략 금지).
  const missing = formatPartialCountSection({
    fileText: null,
    sourceLabel: "X:/watch/partial-count-report.md",
    nowMs,
  }).join("\n");
  assert.ok(missing.includes("## 부분 계수 보고 (HYK-255)"));
  assert.ok(
    missing.includes(
      "UNKNOWN — 부분 계수 보고 파일 없음(X:/watch/partial-count-report.md)",
    ),
  );
  assert.ok(missing.includes("partial-count-report.mjs"));

  // (2) 신선(1시간 전 생성) -> 내용이 그대로 실린다.
  const fresh = formatPartialCountSection({
    fileText: `집계 성격: PARTIAL — 전수 아님\n생성 시각: ${formatKst(nowMs - HOUR)}\n본문`,
    sourceLabel: "p",
    nowMs,
  }).join("\n");
  assert.ok(fresh.includes("집계 성격: PARTIAL — 전수 아님"));
  assert.ok(fresh.includes("(1시간 0분 전)"));
  assert.ok(!fresh.includes("오래됨"));

  // (3) 오래됨(25시간 전) -> UNKNOWN 취급 경고가 내용 위에 붙는다.
  const stale = formatPartialCountSection({
    fileText: `집계 성격: PARTIAL — 전수 아님\n생성 시각: ${formatKst(nowMs - 25 * HOUR)}\n본문`,
    sourceLabel: "p",
    nowMs,
  }).join("\n");
  assert.ok(stale.includes("⚠️ 오래됨"));
  assert.ok(stale.includes("UNKNOWN 취급"));

  // (4) 생성 시각 줄이 없으면 신선도 판정 불가를 명시한다.
  const noStamp = formatPartialCountSection({
    fileText: "집계 성격: PARTIAL — 전수 아님\n본문",
    sourceLabel: "p",
    nowMs,
  }).join("\n");
  assert.ok(noStamp.includes("생성 시각 UNKNOWN — 신선도 판정 불가"));
});

// ---------------------------------------------------------------------------
// HYK-255-ln-github-anchor-1 (coder-task.md §2 ⓒ) -- ㄴ 절 «외부 독립 증거
// 후보» 새 줄. 프로덕션 export(buildPartialCountReport ·
// renderExternalEvidenceCandidateLine · parseExternalEvidenceCandidateLine)를
// 직접 구동한다.
// ---------------------------------------------------------------------------

const EXT_PREFIX = "- 외부 독립 증거 후보: ";

function lnSectionLines(text) {
  const lines = text.split("\n");
  const start = lines.indexOf("ㄴ 계획 밖 개입:");
  const end = lines.indexOf("관측 건강:");
  return lines.slice(start, end);
}

test("ㄴ 절 새 줄: 확인 N · 미조회 U · ㄴ 분자 반영 -- 문면 그대로, 이 렌더의 분자(confirmedLnEvents)는 별개 입력이라 비어 있으면 «확인 0건» (분자를 채우는 것은 wire)", () => {
  const text = buildPartialCountReport(
    baseInput({
      externalEvidence: { known: true, confirmed: 2, unchecked: 3 },
    }),
  );
  assert.ok(text.includes(`${EXT_PREFIX}확인 2 · 미조회 3 · ㄴ 분자 반영\n`));
  // 커밋 3(의도된 변경 · 교정 1904 ④): 미조회 3 이라 분자 옆 하한 표기 -- 분자는 별개 입력이 비어
  // 있어 0(«확인 0건 이상 · 미조회 3»).
  assert.ok(
    text.includes("- 외부 독립 증거로 확인된 사건: 확인 0건 이상 · 미조회 3\n"),
  );
  assert.ok(!text.includes("외부 독립 증거로 확인된 사건: 확인 2건"));
  assert.ok(lnSectionLines(text).some((l) => l.startsWith(EXT_PREFIX)));
});

test("ㄴ 절 새 줄: 수집 실패(사유) 모양 -- bare 숫자 0 금지", () => {
  const text = buildPartialCountReport(
    baseInput({
      externalEvidence: { known: false, reason: "허용 목록 읽기 실패" },
    }),
  );
  assert.ok(text.includes(`${EXT_PREFIX}수집 실패(허용 목록 읽기 실패)\n`));
  assert.ok(!text.includes(`${EXT_PREFIX}확인 0`));
});

test("ㄴ 절 새 줄: 입력이 없으면(미결선 호출자) 줄이 0개이고, 있으면 정확히 1줄만 늘어난다", () => {
  const without = buildPartialCountReport(baseInput());
  const withLine = buildPartialCountReport(
    baseInput({
      externalEvidence: { known: true, confirmed: 0, unchecked: 0 },
    }),
  );
  assert.ok(!without.includes(EXT_PREFIX));
  assert.equal(
    lnSectionLines(withLine).length - lnSectionLines(without).length,
    1,
  );
  // 새 줄 말고는 보고서 전체가 한 글자도 안 바뀐다.
  assert.equal(
    withLine.replace(`${EXT_PREFIX}확인 0 · 미조회 0 · ㄴ 분자 반영\n`, ""),
    without,
  );
});

test("renderExternalEvidenceCandidateLine / parseExternalEvidenceCandidateLine: 왕복", () => {
  assert.equal(
    renderExternalEvidenceCandidateLine({
      known: true,
      confirmed: 1,
      unchecked: 4,
    }),
    `${EXT_PREFIX}확인 1 · 미조회 4 · ㄴ 분자 반영`,
  );
  assert.equal(renderExternalEvidenceCandidateLine(undefined), null);
  const text = buildPartialCountReport(
    baseInput({
      externalEvidence: { known: true, confirmed: 7, unchecked: 0 },
    }),
  );
  assert.deepEqual(parseExternalEvidenceCandidateLine(text), {
    state: "count",
    confirmed: 7,
    unchecked: 0,
  });
  const failed = buildPartialCountReport(
    baseInput({ externalEvidence: { known: false, reason: "x" } }),
  );
  assert.deepEqual(parseExternalEvidenceCandidateLine(failed), {
    state: "failed",
    reason: "x",
  });
  assert.deepEqual(
    parseExternalEvidenceCandidateLine(buildPartialCountReport(baseInput())),
    {
      state: "absent",
    },
  );
  assert.deepEqual(parseExternalEvidenceCandidateLine(null), {
    state: "absent",
  });
});

// ---------------------------------------------------------------------------
// HYK-255-g-aux-render-1 커밋 3 (D1 검토 P2-3) -- 이 파일의 시험 제목에 낡은
// 분모(7 로 끝나는 커버리지 표기)가 남지 않는다. 제목만의 문제였다(단언은 이미
// 6 이었다) -- 실패 출력에 낡은 숫자가 보이는 것을 막는 자기 점검.
// ---------------------------------------------------------------------------

test("P2-3: 이 파일의 시험 제목 어디에도 낡은 커버리지 분모 표기가 없고, 현행 분모 표기가 제목에 있다", () => {
  const src = readFileSync(new URL(import.meta.url), "utf8");
  const titles = src.split("\n").filter((line) => line.startsWith('test("'));
  assert.ok(titles.length > 20, "제목 줄을 읽었다");
  const staleDenominator = ["1", "7"].join("/");
  const stale = titles.filter((t) =>
    t.includes(`커버리지 ${staleDenominator}`),
  );
  assert.deepEqual(stale, [], "낡은 분모 제목");
  const currentDenominator = ["1", String(GATE_TYPES.length)].join("/");
  assert.ok(
    titles.some((t) => t.includes(`커버리지 ${currentDenominator}`)),
    `제목에 현행 분모 ${currentDenominator} 가 없다`,
  );
});

// ---------------------------------------------------------------------------
// HYK-255-g-aux-render-1 커밋 2 (PM 진단 §(d) D3) -- 렌더 결함 3.
// ---------------------------------------------------------------------------

const ZERO_TALLY = {
  "ㄱ-1": 0,
  "ㄱ-2": 0,
  "ㄱ-3": 0,
  "ㄱ-4": 0,
  "ㄱ-5": 0,
  "ㄱ-6": 0,
  "ㄱ-7": 0,
  ㄴ: 0,
};

test("D3 ⑴ 항목 0개(전달 머리줄 형식 미시작)면 bare «ㄴ 0» 대신 «형식 미시작 — 분류 없음» 이 나온다", () => {
  const lines = renderRelayLedgerAuxLines(
    baseRelayLedgerResult({ classificationTally: ZERO_TALLY }),
  );
  assert.equal(
    lines[1],
    "- 전달 항목 분류: 형식 미시작 — 분류 없음(자기 분류 — 독립 아님)",
  );
  assert.ok(!lines[1].includes("ㄴ 0"), "bare «ㄴ 0» 이 남아 있다");
  const text = buildPartialCountReport(
    baseInput({
      relayLedgerResult: baseRelayLedgerResult({
        classificationTally: ZERO_TALLY,
      }),
    }),
  );
  assert.ok(text.includes("형식 미시작 — 분류 없음"));
  assert.ok(!/ㄴ 0\(자기 분류/.test(text));
});

test("D3 ⑴ 항목이 1개라도 있으면(ㄴ 만 1 이어도) 기존 숫자 표기가 그대로다", () => {
  const onlyLn = renderRelayLedgerAuxLines(
    baseRelayLedgerResult({ classificationTally: { ...ZERO_TALLY, ㄴ: 1 } }),
  );
  assert.ok(onlyLn[1].endsWith("ㄴ 1(자기 분류 — 독립 아님)"));
  assert.ok(!onlyLn[1].includes("형식 미시작"));
  const one = renderRelayLedgerAuxLines(
    baseRelayLedgerResult({
      classificationTally: { ...ZERO_TALLY, "ㄱ-1": 1 },
    }),
  );
  assert.ok(one[1].includes("ㄱ-1 1 ·"));
  assert.ok(one[1].includes("ㄴ 0(자기 분류 — 독립 아님)"));
  assert.ok(!one[1].includes("형식 미시작"));
});

test("D3 ⑶ 전달 항목 분류 줄의 ㄱ-5 는 현행 유형처럼 읽히지 않는다 -- «ㄱ-5(폐지)» 로 표기된다 (1-C 문면: 게이트 5 폐지 · 번호 유지)", () => {
  const lines = renderRelayLedgerAuxLines(baseRelayLedgerResult());
  assert.ok(lines[1].includes("ㄱ-5(폐지) 0"));
  assert.ok(!/ㄱ-5 0/.test(lines[1]));
  // 폐지 번호는 ABOLISHED_GATE_TYPES 에서 기계로 나온다 (번호를 문자열로 박지 않는다).
  for (const g of ABOLISHED_GATE_TYPES) {
    assert.ok(lines[1].includes(`ㄱ-${g.number}(폐지) `));
  }
  // 분모 6 · 게이트 5 폐지 표기는 보고서에서 그대로.
  const text = buildPartialCountReport(baseInput());
  assert.ok(text.includes("- 독립 앵커 유형 커버리지: 1/6\n"));
  assert.ok(
    text.includes(
      "- 폐지된 ㄱ 유형(분모 밖): 5 패킷 서명 — 폐지(2026-09-03 B-11)\n",
    ),
  );
});

function gate4WithUndecidable(overrides = {}) {
  return {
    known: true,
    candidatesInWindow: 3,
    checked: 3,
    approved: 0,
    notApproved: 1,
    undecidable: 2,
    uncheckedByBudget: 0,
    approvedEvents: [],
    ...overrides,
  };
}

test("D3 ⑵ UNDECIDABLE N 에 사유 분포가 붙는다 -- «UNDECIDABLE 2(사유: HTTP_FAILED 1 · RATE_LIMITED 1)»", () => {
  const text = buildPartialCountReport(
    baseInput({
      gate4: gate4WithUndecidable({
        undecidableReasons: { RATE_LIMITED: 1, HTTP_FAILED: 1 },
      }),
    }),
  );
  assert.ok(
    text.includes(
      "UNDECIDABLE 2(사유: HTTP_FAILED 1 · RATE_LIMITED 1) · 미조회(예산) 0건",
    ),
    "사유 분포 칸이 없다",
  );
});

test("D3 ⑵ 사유는 건수 많은 순 · 같으면 이름순이고, 한 가지 사유도 같은 모양이다", () => {
  const many = buildPartialCountReport(
    baseInput({
      gate4: gate4WithUndecidable({
        undecidable: 4,
        undecidableReasons: {
          RATE_LIMITED: 1,
          HTTP_FAILED: 2,
          ALLOWLIST_REF_MISMATCH: 1,
        },
      }),
    }),
  );
  assert.ok(
    many.includes(
      "UNDECIDABLE 4(사유: HTTP_FAILED 2 · ALLOWLIST_REF_MISMATCH 1 · RATE_LIMITED 1)",
    ),
  );
  const one = buildPartialCountReport(
    baseInput({
      gate4: gate4WithUndecidable({
        undecidable: 2,
        undecidableReasons: { ALLOWLIST_REF_MISMATCH: 2 },
      }),
    }),
  );
  assert.ok(one.includes("UNDECIDABLE 2(사유: ALLOWLIST_REF_MISMATCH 2)"));
});

test("D3 ⑵ UNDECIDABLE 0 이면 사유 칸이 없고(기존 문면 그대로) · 사유 정보가 전달되지 않았으면 «사유 미상» 으로 낸다(조용한 생략 금지)", () => {
  const zero = buildPartialCountReport(
    baseInput({
      gate4: gate4WithUndecidable({ undecidable: 0, notApproved: 3 }),
    }),
  );
  assert.ok(zero.includes("UNDECIDABLE 0 · 미조회(예산) 0건"));
  assert.ok(!zero.includes("사유:"));
  const unknown = buildPartialCountReport(
    baseInput({ gate4: gate4WithUndecidable() }),
  );
  assert.ok(unknown.includes("UNDECIDABLE 2(사유 미상) · 미조회(예산) 0건"));
});

test("HYK-521 진단 줄은 한 줄: 실패 상세의 줄바꿈(CR · LF · 둘레 공백)은 공백 하나 · 줄바꿈이 없는 상세는 글자 그대로", () => {
  const fail = (name, detail) => ({ name, ok: false, detail });
  const text = buildPartialCountReport(
    baseInput({
      collectors: [
        fail("가", "fatal: bad\n"),
        fail("나", "fatal: a \r\n\r\n  hint: b\r\n"),
        fail("다", "c\rd\ne"),
        fail("라", "두  칸\t탭 (줄바꿈 없음) "),
        fail("마", undefined),
        { name: "바", ok: true },
      ],
    }),
  );
  const line = text.split("\n").find((l) => l.startsWith("- 수집 성공/실패:"));
  assert.equal(
    line,
    "- 수집 성공/실패: 가 FAIL(fatal: bad ) · 나 FAIL(fatal: a hint: b ) · 다 FAIL(c d e) · 라 FAIL(두  칸\t탭 (줄바꿈 없음) ) · 마 FAIL(사유 미상) · 바 OK",
  );
  assert.equal(text.includes("\r"), false);
});

test("HYK-521 진단 줄: 실패 상세가 글자가 아닌 값(Error · 숫자 · 객체)이어도 던지지 않고 한 줄에 남는다", () => {
  const fail = (name, detail) => ({ name, ok: false, detail });
  const text = buildPartialCountReport(
    baseInput({
      collectors: [
        fail("가", new Error("boom\nnext")),
        fail("나", 7),
        fail("다", { code: 1 }),
        { name: "라", ok: true },
      ],
    }),
  );
  const line = text.split("\n").find((l) => l.startsWith("- 수집 성공/실패:"));
  assert.equal(
    line,
    "- 수집 성공/실패: 가 FAIL(Error: boom next) · 나 FAIL(7) · 다 FAIL([object Object]) · 라 OK",
  );
});

test("HYK-521 하루 안 유지: «모르는계정병합» 만 마지막 회차까지 남고 · 다른 이름은 마지막 회차 값 · 이 이름이 없던 날은 회차 값 그대로", () => {
  const ROW = "모르는계정병합";
  const run = (perTickFails) => {
    let state = null;
    perTickFails.forEach((collectorFails, i) => {
      state = core.recordDailyTick({
        state,
        nowMs: Date.parse(`2026-11-13T12:${10 + i}:00+09:00`),
        tick: { collectorFails },
      });
    });
    return state.collectorFails;
  };
  assert.deepEqual(run([[ROW, "watch.log"], ["독립ㄴ수집기"]]), [
    "독립ㄴ수집기",
    ROW,
  ]);
  assert.deepEqual(run([[ROW], [], [ROW, "watch.log"]]), [ROW, "watch.log"]);
  assert.deepEqual(run([["watch.log"], []]), []);
  assert.deepEqual(run([[], ["watch.log", "독립ㄴ수집기"]]), [
    "watch.log",
    "독립ㄴ수집기",
  ]);
});

test("HYK-521 통지 짝 하루 안 유지: «짝없는책임자병합» 도 마지막 회차까지 남고 · 두 이름은 서로를 지우거나 만들지 않고 · «병합통지읽기» 는 남지 않는다", () => {
  const PAIR = "짝없는책임자병합";
  const ACCOUNT = "모르는계정병합";
  const run = (perTickFails) =>
    perTickFails.reduce(
      (state, collectorFails, i) =>
        core.recordDailyTick({
          state,
          nowMs: Date.parse(`2026-11-13T12:${10 + i}:00+09:00`),
          tick: { collectorFails },
        }),
      null,
    ).collectorFails;
  assert.deepEqual(run([[PAIR], ["watch.log"]]), ["watch.log", PAIR]);
  assert.deepEqual(run([[PAIR], [ACCOUNT]]), [ACCOUNT, PAIR]);
  assert.deepEqual(run([[ACCOUNT], [PAIR]]), [PAIR, ACCOUNT]);
  assert.deepEqual(run([[ACCOUNT, PAIR], []]), [ACCOUNT, PAIR]);
  assert.deepEqual(run([[PAIR], []]), [PAIR]);
  assert.deepEqual(run([[ACCOUNT], []]), [ACCOUNT]);
  assert.deepEqual(run([["병합통지읽기"], []]), []);
});

test("HYK-526 하루 안 유지: «병합통지끝내못읽음» 도 마지막 회차까지 남고 · 세 이름은 서로를 지우거나 만들지 않는다 · 창 끝 두 시간 상수", () => {
  const LAST = "병합통지끝내못읽음";
  const PAIR = "짝없는책임자병합";
  const ACCOUNT = "모르는계정병합";
  const run = (perTickFails) =>
    perTickFails.reduce(
      (state, collectorFails, i) =>
        core.recordDailyTick({
          state,
          nowMs: Date.parse(`2026-11-13T12:${10 + i}:00+09:00`),
          tick: { collectorFails },
        }),
      null,
    ).collectorFails;
  assert.equal(core.UNREAD_DELEGATE_ROW, LAST);
  assert.equal(core.MERGE_NOTICE_LAST_STRETCH_MS, 2 * 60 * 60 * 1000);
  assert.deepEqual(run([[LAST], []]), [LAST]);
  assert.deepEqual(run([[LAST], ["watch.log"]]), ["watch.log", LAST]);
  assert.deepEqual(run([[LAST], [PAIR]]), [PAIR, LAST]);
  assert.deepEqual(run([[PAIR], [LAST]]), [LAST, PAIR]);
  assert.deepEqual(run([[ACCOUNT], [LAST]]), [LAST, ACCOUNT]);
  assert.deepEqual(run([[LAST], [ACCOUNT], [PAIR]]), [PAIR, ACCOUNT, LAST]);
  assert.deepEqual(run([[ACCOUNT, PAIR, LAST], []]), [ACCOUNT, PAIR, LAST]);
  assert.deepEqual(run([[PAIR], []]), [PAIR]);
});

test("HYK-521 통지 짝 ㄱ: 파일 이름 -- «PR N 병합» · «PR #N 병합» · N 앞뒤 숫자 · PR 앞 영문자 · 두 PR 묶음 · .md 아님", () => {
  const hit = [
    "PR 46 병합.md",
    "PR #46 병합.md",
    "2026-11-13-1200 병합 통지-PR 46 병합.md",
    "통지PR 46 병합 끝.md",
    "(PR 46 병합).md",
  ];
  for (const name of hit) assert.equal(isMergeNoticeName(name, 46), true, name);
  const miss = [
    "PR 460 병합.md",
    "PR 4601 병합.md",
    "PR 146 병합.md",
    "PR 046 병합.md",
    "XPR 46 병합.md",
    "PR46 병합.md",
    "PR 46병합.md",
    "PR 46 병합 대기.txt",
    "PR 46.md",
    "46 병합.md",
  ];
  for (const name of miss)
    assert.equal(isMergeNoticeName(name, 46), false, name);
  assert.equal(isMergeNoticeName("PR 460 병합.md", 460), true);
  assert.equal(isMergeNoticeName("PR 4601 병합.md", 460), false);
  assert.equal(isMergeNoticeName("PR 461 · 462 병합.md", 461), false);
  assert.equal(isMergeNoticeName("PR 461 · 462 병합.md", 462), false);
  assert.equal(isMergeNoticeName("PR null 병합.md", null), false);
});

test("HYK-521 통지 짝 ㄴ·ㄷ: 첫 줄 «[책임자» (BOM 은 뗀다) · 병합 커밋 앞 7자 이상 16진수 토막 · 6자 · 40자 · 뒤가 다른 토막 · CRLF", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const notice = (body, first = "[책임자 병합 · 통지]") =>
    `${first}\n\n${body}\n`;
  const yes = [
    notice(`커밋 ${sha.slice(0, 7)}`),
    notice(`커밋 ${sha.slice(0, 8)}를 병합했다`),
    notice(sha),
    notice(`(${sha.slice(0, 12)})`),
    `\uFEFF${notice(sha.slice(0, 7))}`,
    notice(sha.slice(0, 7)).replace(/\n/g, "\r\n"),
    `[책임자] ${sha.slice(0, 7)}`,
    notice(`다른 토막 fffffff 그리고 ${sha.slice(0, 7)}`),
  ];
  for (const text of yes)
    assert.equal(isMergeNoticeText(text, sha), true, text);
  const no = [
    notice(`커밋 ${sha.slice(0, 6)}`),
    notice(`커밋 ${sha.slice(0, 7)}ffff`),
    notice(`커밋 ${sha.slice(0, 39)}f`),
    notice(`커밋 ${sha}8`),
    notice(`커밋 a${sha.slice(0, 7)}`),
    notice(`커밋 ${sha.slice(0, 7)}z`),
    notice(`커밋 z${sha.slice(0, 7)}`),
    notice("커밋 없음"),
    notice(sha, "책임자 병합 통지"),
    notice(sha, " [책임자 병합]"),
    notice(sha, "[병합 대기 · 책임자]"),
    `\n[책임자 병합]\n${sha}`,
    "",
  ];
  for (const text of no)
    assert.equal(isMergeNoticeText(text, sha), false, text);
});

test("HYK-521 통지 짝 답 넷: 짝 있음 -> 기다림(2시간 경계 포함) -> 못 읽음 -> 짝 없음 · PR 번호를 모르면 2시간 뒤 못 읽음", () => {
  assert.equal(MERGE_NOTICE_GRACE_MS, 2 * 60 * 60 * 1000);
  const at = (over) =>
    judgeMergePair({
      paired: false,
      unread: false,
      pullNumber: 7,
      ageMs: MERGE_NOTICE_GRACE_MS + 1,
      ...over,
    });
  assert.equal(at({}), "unpaired");
  assert.equal(at({ ageMs: MERGE_NOTICE_GRACE_MS }), "waiting");
  assert.equal(at({ ageMs: 0, unread: true }), "waiting");
  assert.equal(at({ unread: true }), "unreadable");
  assert.equal(at({ paired: true, unread: true }), "paired");
  assert.equal(at({ paired: true, ageMs: 0 }), "paired");
  assert.equal(at({ pullNumber: null }), "unreadable");
  assert.equal(at({ pullNumber: undefined, ageMs: 0 }), "waiting");
});

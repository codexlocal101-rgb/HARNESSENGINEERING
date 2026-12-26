// HYK-255-partial-counter-1 (coder-task.md) -- «부분 계수 보고기» 순수 코어.
//
// §0 왜 이 모양인가(설계 정본 = D:\문서관리\하네스-관제실\PM\relay\pm.md
// 판정 3 «표기 규격» 코드블록 · 한용 확정 2026-08-14 15:44): 1-C 정직
// 한계 원문이 요구하는 것은 «많이 세는 것»이 아니라 **«거짓 0을 낼 수
// 없는 것»**이다. 그래서 이 코어의 모든 렌더링 규칙은 한 방향으로만
// 기운다 -- 관측 없음·조회 실패·수집기 부재는 절대 0으로 접지 않고
// `UNKNOWN(사유)`/`미계수`로 내며, ㄴ(계획 밖 개입)의 확인 건수가 0이면
// 반드시 «확인 0건»으로 쓰고 «ㄴ=0»이라는 주장(bare 0)은 어떤 경로로도
// 만들지 않는다.
//
// §1 새 감지기 0(PM 권고 그대로): 이 파일은 아무것도 스스로 감지하지
// 않는다. 무진행-재개 의심 구간은 reach-report-core.mjs의 AXES(기존
// 관측기 orch-stall-detect.mjs가 watch.log에 이미 남긴 verdict 문자열의
// 닫힌 분류)를 그대로 재사용해 «닫힌 구간»으로 집계만 하고, 설계된 사람
// 게이트 대기는 orch-progress-core.mjs의 ORCH_PROGRESS_VERDICT.
// WAITING_HUMAN_GATE 상수(재구현 금지)로 제외한다. ⛔이 의심 구간은
// 진단 칸이며 ㄴ 분자에 절대 산입하지 않는다(PM 판정 2 기각: 무진행·
// 재개만으로는 자동 재시도·스케줄러 재기동·네트워크 회복을 배제할 수
// 없다 -- «ㄴ ≥ M»은 셀 수 있는 척이다).
//
// §2 I/O 0(S8 원칙, reach-report-core.mjs와 동일): 파일·네트워크·시계를
// 읽지 않는다. 수집은 wire(partial-count-report.mjs)의 몫이다.
import { AXES, formatDurationKo } from "./reach-report-core.mjs";
import { ORCH_PROGRESS_VERDICT } from "./orch-progress-core.mjs";

// ---------------------------------------------------------------------------
// 닫힌 목록 상수 -- 출처를 벗어난 항목을 코드가 지어내지 않게 한 곳에 둔다.
// ---------------------------------------------------------------------------

// ㄱ 닫힌 여섯 유형(번호 1~4 · 6 · 7). ⛔유일한 출처 = D:\문서관리\
// 하네스-관제실\북극성-좌표.md §1-C «ㄱ. 설계된 정지 -- 닫힌 목록»(2026-08-07
// 한용 확정 · 2026-11-12 19:1x 책임자 판정으로 게이트 5 폐지 반영 -- 원문
// 일곱은 취소선으로 보존). 분모는 이 배열 길이에서만 온다 -- 문자열로
// 숫자를 박지 않는다(목록이 한용 확정으로 바뀌면 분모도 기계로 따라간다).
// 폐지된 5 는 아래 ABOLISHED_GATE_TYPES 에 번호만 남아 표기된다.
export const GATE_TYPES = Object.freeze([
  Object.freeze({ number: 1, name: "다음 작업 선택" }),
  Object.freeze({ number: 2, name: "연속 반려 판정" }),
  Object.freeze({ number: 3, name: "북극성·큰 실행 승인" }),
  Object.freeze({ number: 4, name: "PR 승인·병합 / Linear Done" }),
  Object.freeze({ number: 6, name: "하드스톱" }),
  Object.freeze({ number: 7, name: "상신 답변" }),
]);

// HYK-255-ln-github-anchor-1 커밋 2 -- 폐지된 ㄱ 유형(분모 밖, 표기만).
// 게이트 5 «패킷 서명»은 한용 «B» 확정 2026-09-03 05:55(sign.sh 서명 폐지,
// 정본 = 통역 CLAUDE.md B-11)로 폐지됐고, 북극성-좌표.md §1-C 는
// 2026-11-12 19:1x 에 «다음 여섯뿐 · 게이트 5 취소선 · 번호는 유지»로
// 갱신됐다. 번호는 유지하되 분모(GATE_TYPES)에서만 뺀다.
export const ABOLISHED_GATE_TYPES = Object.freeze([
  Object.freeze({
    number: 5,
    name: "패킷 서명",
    abolishedOn: "2026-09-03",
    basis: "B-11",
  }),
]);

// 이 라운드에 독립 앵커(= ORCH가 만들거나 사람 actor로 가장할 수 없음이
// 증명된 기록, PM 판정 1)가 결선된 ㄱ 유형. GitHub 사람 승인·병합
// (approval-authority-adapter.mjs, 무인증·fail-closed)이 덮는 것은 게이트
// 4의 «PR 승인·병합» 절반뿐이다 -- Linear Done은 독립 앵커가 아니어서
// (ORCH 좌석에 쓰기 표면 노출·비쓰기성 미증명, PM 판정 1 보정) 이
// 라운드는 수집 자체를 하지 않는다.
export const INDEPENDENT_ANCHOR_COVERED_GATE_NUMBERS = Object.freeze([4]);

// «알려진 미계수 예시» 목록 -- PM 판정 3 규칙: ㄴ은 열린 집합이므로
// «X/Y 유형 커버리지» 같은 전수 비율을 만들지 않고, **버전이 붙은** 예시
// 목록의 건수·항목을 그대로 낸다(이 개수는 전체 유형의 분모가 아니다).
// 항목 출처 = 북극성-좌표.md §1-C ㄴ 예시 + 관제실 2026-08-14-HYK255-
// 계수기-리서치.md §2(채팅 개입은 어떤 기계 기록에도 안 남는다는 실측).
//
// HYK-255-outbox-aux-1-r2 (coder-task.md §2 ⓐ) -- v1(8항목)/v2(7항목)
// «조건부» 공존. 1R은 v2를 상수로 고정했었는데, REVIEW-r1 P2-1이 실제
// 예약 감시(OrchStallWatch)에 `--outbox-dir`가 없어 그 실행에서는 8번
// 항목(«통역 보내는함 문서(ORCH-writeable -- 보조 칸에서도 제외)»)의
// 전제가 여전히 참이라고 지적했다 -- 전제가 참인 실행에서 그 항목을
// 빼면 거짓 축소다. 그래서 선택은 ㄴ 분자처럼 **실행마다** 갈린다: wire
// (partial-count-report.mjs)가 보내는함 수집기를 결선했을 때(outboxDir이
// 주어져 collectOutboxHeaderCounts를 실제로 불렀을 때, 성공/실패 무관)
// 만 v2를 쓰고, 미결선 실행은 v1을 그대로 쓴다 -- 이 파일은 I/O 0(§2
// 원칙)이라 "결선 여부"를 스스로 알 수 없고, 어느 쪽을 쓸지는 호출자가
// buildPartialCountReport의 uncountedExamples 인자로 고른다(기본값 =
// v1 -- "인자를 안 준 호출자"는 "미결선"과 같은 뜻이라야 회귀 0).
export const UNCOUNTED_EXAMPLES_V1 = Object.freeze({
  version: "uncounted-examples/v1",
  items: Object.freeze([
    "채팅으로 온 판정·교정·지시(기계 기록 0)",
    "권한 확인창에 답해 주기",
    "미제출 배달을 빈 Enter로 밀어 주기",
    "멈춘 좌석을 사람이 알아채고 깨우기",
    "끝난 배달 기록을 손으로 닫기",
    "로그에만 뜬 경보를 사람이 발견해 알려 주기",
    "Linear 상태 전환(독립 앵커 비증명 -- 이 라운드 수집 제외)",
    "통역 보내는함 문서(ORCH-writeable -- 보조 칸에서도 제외)",
  ]),
});

// v2 -- v1에서 8번(통역 보내는함 문서) 하나만 뺀 판. ⛔1번 «채팅으로 온
// 판정·교정·지시(기계 기록 0)»은 그대로 둔다 -- 이 보조 칸이 세는 것은
// «파일로 남은» 보내는함 문서뿐이고, 채팅으로만 오가고 어떤 파일에도
// 안 남는 판정·교정·지시는 여전히 전부 미계수다(1번이 덮는 범위가
// 8번보다 넓다 -- 보조 관측이 센 것과 여전히 미계수인 것은 겹치지 않는다).
export const UNCOUNTED_EXAMPLES_V2 = Object.freeze({
  version: "uncounted-examples/v2",
  items: Object.freeze(
    UNCOUNTED_EXAMPLES_V1.items.filter(
      (item) => !item.includes("통역 보내는함 문서"),
    ),
  ),
});

// v3 -- HYK-255-relay-aux-1(coder-task.md product_scope ⓑ · PM 설계
// §(d)) -- v2(7)에서 개수는 그대로 두고 문면만 좁힌다. 1번은 "전달
// 파일·S1·S2 대조로도 못 잡는 채팅 지시"로 좁히고(그 대조에 남는 몫은
// collectRelayLedger의 ORCH-writeable 보조 관측으로 이미 옮겨졌으므로),
// 4·5·6번은 "한용이 전달 파일에 남긴 몫은 보조 관측으로 이동했다"는
// 단서를 덧붙인다(설계 §(d): "전달 기록분 = 보조 관측" 단서). ⛔개수를
// 줄였다고 쓸 근거는 없다(설계 §(d) 그대로 7개 유지) -- v2와 마찬가지로
// "통역 보내는함 문서" 항목은 넣지 않는다.
export const UNCOUNTED_EXAMPLES_V3 = Object.freeze({
  version: "uncounted-examples/v3",
  items: Object.freeze([
    "전달 파일·대조 출처(S1·S2) 어디에도 없는 채팅 지시(전달 머리줄·보내는함·받는함에 남은 몫은 보조 관측으로 이동)",
    "권한 확인창에 답해 주기",
    "미제출 배달을 빈 Enter로 밀어 주기",
    "멈춘 좌석을 사람이 알아채고 깨우기 — 전달 기록분은 보조 관측으로 이동",
    "끝난 배달 기록을 손으로 닫기 — 전달 기록분은 보조 관측으로 이동",
    "로그에만 뜬 경보를 사람이 발견해 알려 주기 — 전달 기록분은 보조 관측으로 이동",
    "Linear 상태 전환(독립 앵커 비증명 -- 이 라운드 수집 제외)",
  ]),
});

// 무진행-재개 의심 구간에 쓰는 축 -- reach-report-core.mjs AXES 중 «무진행»
// 성격의 넷만(PM이 재사용을 지정한 orch-stall-detect/dispatch-start-core/
// unconsumed-core 계열의 verdict가 흐르는 축). cap/chain/binding/postcheck/
// escalation은 무진행이 아니라 무결성·전달 축이라 제외한다.
export const STALL_AXIS_KEYS = Object.freeze([
  "seat",
  "idle",
  "start",
  "unconsumed",
]);

const STALL_AXES = Object.freeze(
  AXES.filter((axis) => STALL_AXIS_KEYS.includes(axis.key)),
);

// ---------------------------------------------------------------------------
// 시간 유틸 -- KST(UTC+9 고정) 문자열 <-> epoch ms.
// ---------------------------------------------------------------------------

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function formatKst(ms) {
  const d = new Date(ms + KST_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} KST`
  );
}

// «2026-08-14 06:04:39 KST» / «2026-08-14 15:46 KST»(초 없음) -> epoch ms.
// 소비 영수증 binding.doneAt / task 파일 dropped_at이 이 형식이다
// (relay-handshake.mjs parseKstTimestamp 계열과 동일 문면). 파싱 불가 =
// null(호출자가 «시각 불명»으로 별도 계수 -- 0으로 접지 않는다).
const KST_TS_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))? KST$/;

export function parseKstTimestampMs(raw) {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(KST_TS_RE);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return (
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(s ?? "0"),
    ) - KST_OFFSET_MS
  );
}

// ---------------------------------------------------------------------------
// 무진행-재개 의심 구간 -- watch.log(parseWatchLog 결과)에서 «기존 관측기
// verdict가 무진행이었다가 다시 정상으로 돌아온 닫힌 구간»만 센다.
// ---------------------------------------------------------------------------

function isStallSample(entry, axis) {
  // 설계된 사람 게이트 대기는 무진행이 아니다(ㄱ 대기) -- orch-progress-
  // core.mjs가 이미 분리해 둔 verdict 문자열을 그대로 쓴다(재구현 금지).
  if (entry.verdict === ORCH_PROGRESS_VERDICT.WAITING_HUMAN_GATE) return false;
  const axisEntry = entry.axes ? entry.axes[axis.key] : null;
  if (!axisEntry || !axisEntry.verdict) return false;
  return axis.badVerdicts.includes(axisEntry.verdict);
}

// entries(parseWatchLog의 시간순 배열) + 측정 창 -> {closed, open}.
// closed = 무진행 표본 연속 구간 뒤에 «비무진행 표본»이 실제로 관측된
// 구간(재개 확인). open = 창 끝까지 재개가 관측되지 않은 구간 -- 재개
// 미확인이므로 «무진행-재개»로 세지 않고 별도 표기만 한다.
export function computeSuspectedStallResumeIntervals({
  entries,
  windowStartMs,
  windowEndMs,
}) {
  const list = (Array.isArray(entries) ? entries : []).filter(
    (e) => e.tsMs >= windowStartMs && e.tsMs <= windowEndMs,
  );
  const closed = [];
  const open = [];
  for (const axis of STALL_AXES) {
    let runStartMs = null;
    for (const entry of list) {
      if (isStallSample(entry, axis)) {
        if (runStartMs === null) runStartMs = entry.tsMs;
      } else if (runStartMs !== null) {
        closed.push({
          axisKey: axis.key,
          fromMs: runStartMs,
          toMs: entry.tsMs,
        });
        runStartMs = null;
      }
    }
    if (runStartMs !== null) {
      open.push({ axisKey: axis.key, sinceMs: runStartMs });
    }
  }
  return { closed, open };
}

// ---------------------------------------------------------------------------
// 관측 공백(coverage gap) -- 비타협 5: 관측기 생존이 확인 안 된 기간을
// 정상 측정 기간에 조용히 넣지 않는다. watch.log 표본 사이 간격이
// 임계(기본 45분 = 실측 감시 주기 약 15분의 3배)를 넘는 구간 + 창 경계
// ~ 첫/마지막 표본 사이를 공백으로 센다. 표본이 하나도 없으면 창 전체가
// 공백 1구간이다.
// ---------------------------------------------------------------------------

export const DEFAULT_COVERAGE_GAP_THRESHOLD_MS = 45 * 60 * 1000;

export function computeCoverageGaps({
  entries,
  windowStartMs,
  windowEndMs,
  gapThresholdMs = DEFAULT_COVERAGE_GAP_THRESHOLD_MS,
}) {
  const inWindow = (Array.isArray(entries) ? entries : []).filter(
    (e) => e.tsMs >= windowStartMs && e.tsMs <= windowEndMs,
  );
  const gaps = [];
  const boundaries = [
    windowStartMs,
    ...inWindow.map((e) => e.tsMs),
    windowEndMs,
  ];
  for (let i = 1; i < boundaries.length; i++) {
    const span = boundaries[i] - boundaries[i - 1];
    if (span > gapThresholdMs) {
      gaps.push({ fromMs: boundaries[i - 1], toMs: boundaries[i] });
    }
  }
  const totalMs = gaps.reduce((acc, g) => acc + (g.toMs - g.fromMs), 0);
  return { gaps, totalMs };
}

// ---------------------------------------------------------------------------
// 렌더링 -- PM 판정 3 «표기 규격» 코드블록이 정본. 필드 문면을 임의로
// 줄이지 않는다. 추가된 줄(생성 시각·ㄱ-4 조회 내역·관측 공백)은 각각
// 아침 보고 신선도 판정·미조회의 정직 표기·비타협 5 때문에 필요한
// 것으로, 정본 문면을 대체하지 않고 곁에 더한 것이다.
// ---------------------------------------------------------------------------

// 계수 값 공용 shape: {known:true, count} | {known:false, reason}.
// ⛔비타협 2: known:false를 0으로 렌더링하는 경로는 없다.
function renderCount(value) {
  if (value && value.known === true) return `${value.count}`;
  const reason = value && value.reason ? value.reason : "사유 미상";
  return `UNKNOWN(${reason})`;
}

// ㄴ 확인 건수 렌더링 -- 필수 문면 3(한용 확정): 독립 증거로 확인된 것이
// 없으면 반드시 «확인 0건»으로 쓴다. bare «0건»은 «ㄴ=0»(기간 내 총 0건이 아니라
// «확인된 것 0»)으로 오독되므로 ⛔절대 내지 않는다. HYK-255-ln-update-branch-1 --
// 확인분이 있어도 같은 모양(«확인 N건»)이다(한용 확정 2026-11-13 15:3x: GitHub 웹
// Update branch 클릭 = ㄴ · 그 회차 REST 응답으로 확인된 건수가 분자).
//
// HYK-255-ln-update-branch-1 커밋 3 (책임자 교정 1904 ④) -- 하한 표기. D1 후보 중 이 회차에
// 확인하지 못한 것(미조회: 예산 · rate limit · 조회 실패)이 K ≥ 1 이면 분자 N 은 «이 회차에 확인된
// 것만»이라 실제보다 작을 수 있다 -- 그래서 «확인 N건 이상 · 미조회 K» 로 쓴다(분자가 하한임이
// 그 줄에서 읽힌다 · N = 0 도 «확인 0건 이상»). 미조회 0 이면 표기 0(옛 «확인 N건» 그대로).
//
// HYK-255-p5a-perm-1 -- 셋째 인자 gapPieces(문자열 배열 · 기본 []): 권한 확인창 답 수집기(ㄴ 유형 4)가 «센 값이
// 실제보다 작을 수 있다» 고 알리는 토막(판정 불가 K · 필드 없는 세션 S · 읽기 실패 · 수집 실패). 하나라도 있으면 «이상»
// 표기를 켜고 토막을 «미조회» 뒤에 잇는다. 빈 배열이면 옛 문면 그대로(두 인자 호출자 회귀 0).
export function renderConfirmedLnCount(
  count,
  uncheckedCount = 0,
  gapPieces = [],
) {
  const pieces = [];
  if (Number.isInteger(uncheckedCount) && uncheckedCount > 0) {
    pieces.push(`미조회 ${uncheckedCount}`);
  }
  pieces.push(...(Array.isArray(gapPieces) ? gapPieces : []));
  if (pieces.length > 0) return `확인 ${count}건 이상 · ${pieces.join(" · ")}`;
  return `확인 ${count}건`;
}

// 보내는함(통역) 머리줄 보조 관측 렌더링(HYK-255-outbox-aux-1) -- wire
// (partial-count-report.mjs의 collectOutboxHeaderCounts)의 산출물을
// buildGaSection의 «ORCH-writeable 보조 관측» 줄 문면으로 바꾸는 순수
// 함수(I/O 0, §2 원칙 그대로 -- 수집은 wire의 몫). 호출자가 outboxResult를
// 안 주면(= outboxDir 미지정) buildPartialCountReport의 기본 auxNote
// ("미계수(이 라운드 결선된 보조 수집기 없음)")가 그대로 쓰인다 -- 이
// 함수는 outboxResult가 있을 때만 호출된다.
//
// HYK-255-relay-aux-1 (coder-task.md product_scope ②) -- 꼬리 "독립
// 계수에 미산입"을 여기서 더 붙이지 않는다. buildGaSection(:301)이 이
// 함수의 반환값에 그 꼬리를 "한 번" 붙인다 -- 여기서도 붙이면 08:43
// 보고서에 실제로 찍혔던 "— 독립 계수에 미산입 — 독립 계수에 미산입"
// 중복이 재현된다(근거-부록 E: core:280 · :301이 같은 말을 두 번
// 붙인다). 이 함수는 "ORCH-writeable"까지만 내고, 꼬리는 호출자(:301)의
// 몫으로 남긴다.
export function renderOutboxAuxNote(outboxResult) {
  if (!outboxResult || outboxResult.known !== true) {
    const reason =
      outboxResult && outboxResult.reason ? outboxResult.reason : "사유 미상";
    return `UNKNOWN(${reason})`;
  }
  const failSuffix =
    outboxResult.readFailures > 0
      ? ` · 읽기 실패 ${outboxResult.readFailures}건`
      : "";
  return (
    `보내는함 머리줄: 책임자 경유 ${outboxResult.responsible}건 · ` +
    `한용 확정 ${outboxResult.hanyongConfirmed}건 · ` +
    `분류 불가 ${outboxResult.unclassified}건` +
    ` — ORCH-writeable${failSuffix}`
  );
}

// HYK-255-g-aux-render-1 커밋 1 (PM 진단 §(d) D2) -- ㄱ «보조 관측(독립 아님)»
// 한 줄. wire(partial-count-report.mjs 의 collectGateAuxObservations)의 산출물
// {gate1, gate2, gate6, gate7} 각 칸 = {known:true, count[, readFailures,
// undated]} | {known:false, reason}. ⛔못 읽은 칸은 bare 0 이 아니라 «ㄱ-N 수집
// 실패(사유)» -- 읽을 수 있었던 진짜 0 과 구별된다. ⛔이 값은 «독립 앵커 유형
// 커버리지» 분자 · 분모 어디에도 들어가지 않는다(buildGaSection 의 커버리지
// 줄은 INDEPENDENT_ANCHOR_COVERED_GATE_NUMBERS 와 GATE_TYPES 만 읽는다).
// 입력이 없으면(미결선 호출자) 줄 0개.
function renderGateAuxCell(label, cell) {
  if (!cell || cell.known !== true || !Number.isInteger(cell.count)) {
    const reason = cell && cell.reason ? cell.reason : "사유 미상";
    return `${label} 수집 실패(${reason})`;
  }
  const notes = [];
  if (cell.readFailures > 0) notes.push(`읽기 실패 ${cell.readFailures}건`);
  if (cell.undated > 0) notes.push(`시각 불명 ${cell.undated}건`);
  return `${label} ${cell.count}${notes.length > 0 ? `(${notes.join(" · ")})` : ""}`;
}

export function renderGateAuxObservationLine(gateAux) {
  if (!gateAux) return null;
  return (
    "- 보조 관측(독립 아님): " +
    [
      renderGateAuxCell("ㄱ-1", gateAux.gate1),
      renderGateAuxCell("ㄱ-2", gateAux.gate2),
      renderGateAuxCell("ㄱ-6", gateAux.gate6),
      renderGateAuxCell("ㄱ-7", gateAux.gate7),
    ].join(" · ")
  );
}

// HYK-255-g3-record-1 (전달 #20261123-1740 확정 2 · 판정 #20261123-1905 G1 ⓐ · G4 ⓐ) -- ㄱ-3 «GitHub 기록» 줄. 한용이 전용 기록 가지
// (gate3-record)의 결정 PR 을 Merge 한 사건을 수집기(wire 의 collectGate3Record)가 센 값을 줄로 바꾼다. 기록만 · 차단 0 · 커버리지 분자 · 분모에
// 들어가지 않는다(INDEPENDENT_ANCHOR_COVERED_GATE_NUMBERS 는 이 함수가 읽지 않는다 · buildGaSection 의 커버리지 두 줄 무변).
// 입력 없음(null · undefined = 미결선 호출자) = 줄 0개. 미조회(예산 · rate limit) · 수집 실패는 0 으로 접지 않고 «0 아님» 으로 쓴다.
// 이 함수는 던지지 않고 아무것도 쓰지 않는다(순수 렌더).
const GATE3_RECORD_LABEL = "- ㄱ-3 GitHub 기록";

function renderGate3EventLine(ev) {
  // 병합 시각 «MM-DD HH:MM KST» -- formatKst(KST 고정 · 실행 환경 TZ 무관)의 월일 시분만 쓴다.
  const at = Number.isFinite(ev.mergedAtMs)
    ? `${formatKst(ev.mergedAtMs).slice(5, 16)} KST`
    : "시각 불명";
  return `  · 확인 사건: PR#${ev.pullNumber} #${ev.number} 병합자 ${ev.mergedBy} ${at}`;
}

function renderGate3RelayCrossLine(cross) {
  const label = "  · 전달 ㄱ-3 분류(자기 분류 · 독립 아님)";
  if (!cross || cross.wired !== true)
    return `${label}: 교차 미결선(--relay-glob 없음)`;
  if (cross.known !== true)
    return `${label}: UNKNOWN(${cross.reason ?? "사유 미상"}) — 0 아님`;
  const readFail =
    cross.readFailures > 0
      ? ` · 전달 파일 읽기 실패 ${cross.readFailures}건(0 아님)`
      : "";
  return (
    `${label} ${cross.total}건 중 기록 짝 ${cross.paired} · 짝 없음 ${cross.total - cross.paired}` +
    ` · 전달 없는 기록 ${cross.recordsWithoutRelay}${readFail}`
  );
}

export function renderGate3RecordLines(g) {
  if (!g) return [];
  if (g.known !== true) {
    return g.unchecked === true
      ? [`${GATE3_RECORD_LABEL}: 미조회(${g.reason} · 0 아님)`]
      : [`${GATE3_RECORD_LABEL}: UNKNOWN(${g.reason}) — 0 아님`];
  }
  const invalid =
    g.invalidNotAllowlisted + g.invalidBotOrAuthor + g.invalidShape;
  const u = g.unresolved;
  const unresolvedTotal = u.budget + u.failed + u.rateLimited;
  const unresolved =
    unresolvedTotal > 0
      ? ` · 상세 미확정 ${unresolvedTotal}(예산 ${u.budget} · 조회 실패 ${u.failed} · rate limit ${u.rateLimited}) — 0 아님`
      : "";
  const dup =
    g.duplicates > 0
      ? ` · 같은 번호 중복 병합 ${g.duplicates}(1사건으로만 셈)`
      : "";
  return [
    `${GATE3_RECORD_LABEL}(한용 Merge · 기록만 · 차단 0): 독립 확인 ${g.confirmed}건` +
      ` · 대기(열림) ${g.open} · 무효 ${invalid}(병합자 명단 밖 ${g.invalidNotAllowlisted}` +
      ` · 봇·작성자 병합 ${g.invalidBotOrAuthor} · 모양 위반 ${g.invalidShape})` +
      ` · 닫힘(미병합) ${g.closedUnmerged} · 이번 회차 조회 ${g.calls}${dup}${unresolved}`,
    renderGate3RelayCrossLine(g.relayCross),
    ...g.events.map(renderGate3EventLine),
  ];
}

// HYK-255-g3-record-flag-1 (판정 #20261124-0728) -- ㄱ-3 «GitHub 기록 수집» 켜짐/꺼짐 한 줄. 입력 = {on, reason} -- 감시 회차가 표지(gate3-record.json) 또는 수동 인자 판정 결과를 싣는다
// (매 회차 «켜짐/꺼짐 + 사유 토큰» 한 줄 · 꺼진 채 조용히 지나가지 않게). 입력이 없으면(보고 CLI 를 인자 없이 직접 부른 경우 · 옛 호출자) 줄 0개.
// on 이 정확히 true 일 때만 «켜짐» 이고 그 밖은 «꺼짐». 기록 수 · 커버리지 · 독립 확인 수 어디에도 닿지 않는 순수 렌더(던지지 않고 아무것도 쓰지 않는다).
const GATE3_RECORD_STATUS_LABEL = "- ㄱ-3 GitHub 기록 수집";

export function renderGate3RecordStatusLines(status) {
  if (!status) return [];
  return [
    `${GATE3_RECORD_STATUS_LABEL} ${status.on === true ? "켜짐" : "꺼짐"}(${status.reason})`,
  ];
}

// HYK-255-linear-binding-1 (전달 #20261123-1740 확정 4 · 판정 #20261123-2305) -- ㄱ-4 «Linear Done 결속 확인» 줄. 입력 = {status, result}:
//   status = {on, reason} -- 감시 회차가 표지 판정 결과를 싣는다(매 회차 «켜짐/꺼짐 + 사유 토큰» 한 줄 · 꺼진 채 조용히 지나가지 않게).
//   result = wire 의 collectLinearDoneBinding 결과 {known:true, …counts} | {known:false, reason} -- 켠 회차에만 있다.
// 둘 다 없으면(옛 호출자 · 수동 CLI 인자 없음) 줄 0개. 결속 확인이지 독립 증거가 아니다(문면 고정) -- 커버리지 · 독립 확인 수 · ㄴ 분자에 어떤 값도 더하지 않는다
// (이 함수는 커버리지 상수를 읽지 않는 순수 렌더 · 던지지 않고 아무것도 쓰지 않는다). 모르면(UNKNOWN) 0 으로 접지 않는다.
const LINEAR_BINDING_LABEL = "- ㄱ-4 Linear Done 결속 확인";

function renderLinearBindingResultLine(r) {
  if (r.known !== true)
    return `${LINEAR_BINDING_LABEL}: UNKNOWN(${r.reason ?? "사유 미상"}) — 0 아님`;
  return (
    `${LINEAR_BINDING_LABEL}(결속 확인 · 독립 아님): Done ${r.total}건 중 결속 ${r.bound}` +
    ` · 미결속 ${r.unbound}(승인 아님 ${r.unboundNotApproved} · PR 연결 없음 ${r.unboundNoPr})` +
    ` · 미조회 ${r.unchecked} · 행위자 = 기계 키 주인과 같은 계정 ${r.sameActor}/${r.total}` +
    " — Linear 행위자는 근거가 아니다"
  );
}

export function renderLinearDoneBindingLines(lb) {
  if (!lb) return [];
  const out = [];
  if (lb.status)
    out.push(
      `${LINEAR_BINDING_LABEL} ${lb.status.on === true ? "켜짐" : "꺼짐"}(${lb.status.reason})`,
    );
  if (lb.result) out.push(renderLinearBindingResultLine(lb.result));
  return out;
}

// HYK-255-g-aux-render-1 커밋 2 (D3 ⑵) -- ㄱ-4 «UNDECIDABLE N» 에 사유 분포를
// 붙인다: «UNDECIDABLE 2(사유: HTTP_FAILED 1 · RATE_LIMITED 1)». 사유는 wire 가
// 이미 받은 판정(gate4.undecidableReasons = {사유 코드: 건수})에서 전달한다 --
// 건수 많은 순 · 같으면 이름순. N 이 0 이면 붙이지 않는다(기존 문면 무변). N>0 인데
// 사유가 전달되지 않았으면 «사유 미상» 으로 낸다(조용한 생략 금지).
function renderUndecidableWithReasons(gate4) {
  if (!(gate4.undecidable > 0)) return `UNDECIDABLE ${gate4.undecidable}`;
  const entries = Object.entries(gate4.undecidableReasons ?? {}).sort(
    ([nameA, countA], [nameB, countB]) =>
      countB - countA || nameA.localeCompare(nameB),
  );
  if (entries.length === 0)
    return `UNDECIDABLE ${gate4.undecidable}(사유 미상)`;
  const dist = entries.map(([name, count]) => `${name} ${count}`).join(" · ");
  return `UNDECIDABLE ${gate4.undecidable}(사유: ${dist})`;
}

// HYK-255-c1-approval-cache-1 -- ㄱ-4 판정 캐시를 켠 회차(gate4.cache.active)의 ㄱ-4 줄 앞머리. «캐시 포함 확인 N» 은 이번 회차에 판정을
// 쥔 후보 수(이번 회차 조회 M + 캐시 재사용 R)이고 «이번 회차 조회 M» 은 실제 REST 로 새로 본 건수다 -- 캐시에서 온 값을 새로 본 값처럼
// 적지 않는다(M 과 R 을 따로 적는다). 캐시 없는 회차(gate4.cache 없음)는 옛 문면 그대로다.
function renderGate4HeadCounts(gate4) {
  if (gate4.cache?.active !== true) return `중 조회 ${gate4.checked}건`;
  const confirmed = gate4.checked + gate4.cache.reused;
  return `중 캐시 포함 확인 ${confirmed} · 이번 회차 조회 ${gate4.checked}`;
}

// HYK-255-c1-approval-cache-2 (판정 #20261119-2020 ⑤) -- ㄱ 머리 줄 `외부 독립 앵커로 확인: N건` 의 N 은 캐시를 켠 회차에 «이번 회차 조회 + 캐시 재사용
// APPROVED» 의 합이다. 머리 줄만 보는 독자가 재사용분을 이번 회차 조회로 읽지 않도록 «(캐시 재사용 k건)» 을 붙인다(k = N 중 캐시에서 온 APPROVED).
// 캐시 없는 회차(gate4.cache 없음)는 옛 문면 그대로.
function renderGate4AnchorCacheMark(gate4) {
  return gate4.cache?.active === true
    ? ` (캐시 재사용 ${gate4.cache.reusedApproved}건)`
    : "";
}

function buildGate4CacheLines(gate4) {
  const c = gate4.cache;
  if (c?.active !== true) return [];
  const lines = [];
  if (c.reused > 0) {
    lines.push(
      `  · 캐시 재사용: APPROVED ${c.reusedApproved} · NOT_APPROVED ${c.reusedNotApproved} · UNDECIDABLE ${c.reusedUndecidable}` +
        ` — 이전 회차에 저장된 판정(이번 회차 조회 아님 · 캐시는 독립 앵커가 아니다)`,
    );
  }
  if (c.notes?.length > 0) lines.push(`  · 캐시 상태: ${c.notes.join(" · ")}`);
  return lines;
}

// HYK-521 -- 병합한 계정별 수. 한용 승인 수(위 줄)와 «별개» 이고 더하지 않는다. 위임 칸이 없는 명단(mergeAccounts 없음) = 줄 0개.
function renderGate4MergeAccountLines(gate4) {
  const counts = gate4.mergeAccounts?.counts;
  if (!counts) return [];
  const both = gate4.mergeAccounts.bothPulls.map((n) => `PR#${n}`);
  const bothNote =
    both.length > 0
      ? ` · 한용 승인 + 책임자 병합 ${both.length}건 = 같은 한 사건(${both.join(" · ")})`
      : "";
  return [
    `  · 병합한 계정(명단에 위임 칸 있음 · 한용 승인 수와 별개): 한용 ${counts.approver} · 책임자 ${counts.delegate}` +
      ` · 모르는 계정 ${counts.unknown} · 못 읽음 ${counts.unreadable} · 옛 캐시라 모름 ${counts.oldCache}` +
      ` · 미조회 ${counts.unchecked} · 조회 실패 ${counts.lookupFailed}${bothNote}`,
    ...renderMergeNoticeLines(gate4.mergeAccounts.notices),
  ];
}

// HYK-521 -- 통지 짝 수. 통지 폴더 인자가 없는 실행(notices 없음) = 줄 0개.
function renderMergeNoticeLines(notices) {
  if (!notices) return [];
  const c = notices.counts;
  return [
    `  · 책임자 병합의 통지 짝: 대상 ${c.target} · 짝 있음 ${c.paired} · 기다림 ${c.waiting} · 짝 없음 ${c.unpaired}` +
      ` · 못 읽음 ${c.unreadable} · 통지 폴더는 좌석도 쓸 수 있다 — 독립 증거가 아니다`,
  ];
}

// gateExtras = {gate3Record, gate3RecordStatus, linearBinding} -- 셋 다 «별개 입력»(커버리지 · 확인 수에 더하지 않는다 · 없으면 줄 0개).
function buildGaSection(gate4, auxNote, gateAux, gateExtras = {}) {
  const { gate3Record, gate3RecordStatus, linearBinding } = gateExtras;
  const lines = ["ㄱ 설계된 정지:"];
  if (gate4.known === true) {
    lines.push(
      `- 외부 독립 앵커로 확인: ${gate4.approved}건${renderGate4AnchorCacheMark(gate4)}`,
    );
    lines.push(
      `- ㄱ-4 후보 병합(측정 기간 내 origin/master): ${gate4.candidatesInWindow}건` +
        ` ${renderGate4HeadCounts(gate4)} · APPROVED ${gate4.approved} · NOT_APPROVED ${gate4.notApproved}` +
        ` · ${renderUndecidableWithReasons(gate4)} · 미조회(예산) ${gate4.uncheckedByBudget}건 — 미조회는 미계수다`,
    );
    lines.push(...buildGate4CacheLines(gate4));
    for (const ev of gate4.approvedEvents ?? []) {
      const cacheMark = ev.fromCache === true ? " · 캐시 재사용" : "";
      lines.push(
        `  · 확인 사건: ${ev.sha.slice(0, 7)} PR#${ev.pullNumber} 승인자 ${ev.reviewerLogin} (승인+병합 결속 1사건${cacheMark})`,
      );
    }
    lines.push(...renderGate4MergeAccountLines(gate4));
  } else {
    lines.push(`- 외부 독립 앵커로 확인: UNKNOWN(${gate4.reason})`);
  }
  // HYK-255-g3-record-flag-1 -- ㄱ-3 GitHub 기록 수집 켜짐/꺼짐(+사유 토큰) 한 줄: ㄱ-3 GitHub 기록 줄 «바로 앞» · 감시 회차만(입력이 없으면 줄 0개).
  lines.push(...renderGate3RecordStatusLines(gate3RecordStatus));
  // HYK-255-g3-record-1 -- ㄱ-3 GitHub 기록(별도 줄 · G4 ⓐ): 입력이 없으면 줄 0개 · 커버리지 두 줄은 아래에서 그대로.
  lines.push(...renderGate3RecordLines(gate3Record));
  // HYK-255-linear-binding-1 -- Linear Done 결속 확인(ㄱ-3 줄 뒤 · 보조 관측 앞 · 커버리지 두 줄 무변): 입력이 없으면 줄 0개.
  lines.push(...renderLinearDoneBindingLines(linearBinding));
  lines.push(`- ORCH-writeable 보조 관측: ${auxNote} — 독립 계수에 미산입`);
  const gateAuxLine = renderGateAuxObservationLine(gateAux);
  if (gateAuxLine) lines.push(gateAuxLine);
  const covered = INDEPENDENT_ANCHOR_COVERED_GATE_NUMBERS;
  lines.push(
    `- 독립 앵커 유형 커버리지: ${covered.length}/${GATE_TYPES.length}`,
  );
  const uncovered = GATE_TYPES.filter((g) => !covered.includes(g.number));
  lines.push(
    `- 미커버 ㄱ 유형: ${uncovered.map((g) => `${g.number} ${g.name}`).join(" · ")}` +
      ` (4도 PR 승인·병합만 — Linear Done은 미커버)`,
  );
  for (const g of ABOLISHED_GATE_TYPES) {
    lines.push(
      `- 폐지된 ㄱ 유형(분모 밖): ${g.number} ${g.name} — 폐지(${g.abolishedOn} ${g.basis})`,
    );
  }
  return lines;
}

// 전달 파일(통역 「기록\전달-*.md」) 대조 보조 관측 렌더링(HYK-255-
// relay-aux-1, PM 설계 §(c) 출력 칸 문면) -- wire
// (partial-count-report.mjs의 collectRelayLedger)의 산출물을 ㄴ 절 두
// 줄 문면으로 바꾸는 순수 함수(I/O 0 -- 수집은 wire의 몫). 호출자가
// relayLedgerResult를 안 주면(= --relay-glob 미지정) 줄 자체를 내지
// 않는다(outbox 보조 칸과 동일한 "미결선 = 줄 0개" 관례 -- §2 ⓐ 회귀
// 0). 결선됐지만 known:false(전달 폴더 없음·읽기 실패)면 ⛔0으로 접지
// 않고 UNKNOWN(사유) 한 줄만 낸다(비타협 2).
export function renderRelayLedgerAuxLines(relayLedgerResult) {
  if (!relayLedgerResult) return [];
  if (relayLedgerResult.known !== true) {
    const reason = relayLedgerResult.reason ?? "사유 미상";
    return [
      `- ORCH-writeable 보조 관측(전달 파일 대조): UNKNOWN(${reason}) — 독립 계수에 미산입`,
    ];
  }
  const r = relayLedgerResult;
  // P2-1(이 라운드 변이⑤의 표적) -- 전달 파일 "개별" 읽기 실패는
  // readRelayFiles가 조용히 0으로 접지 않고 relayReadFailures 배열에
  // 담아 올려주는데, 이 줄이 그 값을 안 보이면 다시 조용한 접음이
  // 된다(보내는함 보조 칸 collectOutboxHeaderCounts의 readFailures
  // 표기 관례와 동일, :1339 꼴). 읽기 실패가 1건이라도 있으면 "대응 없음(ㄴ
  // 후보)" 수치를 확정으로 보이지 않게 괄호 문구를 붙인다 -- 형식
  // 머리줄이 든 파일 하나가 실패하면 유효 항목이 적게 보여 K가 과다
  // 또는 과소하게 나올 수 있다(검토 1R P2-1).
  const readFailureCount = Array.isArray(r.relayReadFailures)
    ? r.relayReadFailures.length
    : 0;
  const candidateNote =
    readFailureCount > 0 ? "(전달 파일 읽기 실패로 불확실)" : "";
  const readFailureNote =
    readFailureCount > 0 ? ` · 읽기 실패 ${readFailureCount}건` : "";
  // P2-1(2R) ⓘⓘ(HYK-255-relay-aux-4) -- 짝 없는 `전달 #번호`("없는
  // 번호를 가리킴")는 ㄴ 후보 수치에는 이미 포함되지만, 그 사유 자체가
  // 보이지 않는다는 지적이었다(검토 2R P2-1) -- 0건이 아닐 때만 사유를
  // 덧붙인다(조용한 과시 금지, 다른 보조 칸과 같은 관례).
  const numberMismatchNote =
    typeof r.numberMismatchCandidateCount === "number" &&
    r.numberMismatchCandidateCount > 0
      ? ` · 없는 번호를 가리킴 ${r.numberMismatchCandidateCount}건`
      : "";
  // 게이트 2 판정 A(HYK-255-relay-aux-4) -- 줄 안 토큰도 파일 이름
  // 날짜도 없는 정규식 밖 줄("시각 미정")은 형식 이전에 섞여 들어가되
  // 그 건수도 별도로 보인다(판정 원문 "형식 이전 + 별도 칸").
  const undeterminedNote =
    typeof r.undeterminedCount === "number" && r.undeterminedCount > 0
      ? ` · 시각 미정 ${r.undeterminedCount}건`
      : "";
  const line1 =
    `- ORCH-writeable 보조 관측(전달 파일 대조): 출처 한용 발화 ${r.sourceUtteranceCount}건 · ` +
    `전달 항목 대응 ${r.matchedCount}건 · ` +
    `대응 없음(ㄴ 후보) ${r.candidateCount}건${candidateNote}${numberMismatchNote} · ` +
    `형식 오류 ${r.formatErrorCount}건 · ㄱ-7 기록 누락 ${r.gate7MissingCount}건 · ` +
    `형식 이전 구간 미계수 ${r.beforeFormatCount}건${readFailureNote}${undeterminedNote} — 독립 계수에 미산입`;
  return [line1, renderRelayClassificationLine(r.classificationTally)];
}

// HYK-255-g-aux-render-1 커밋 2 (D3 ⑴ · ⑶) -- 전달 항목 분류 줄.
// ⑴ 유효 항목이 0개(= 전달 머리줄 형식이 아직 시작되지 않음)면 «ㄴ 0» 을 포함한 모든
//   0 이 bare 로 찍혀 «ㄴ=0» 으로 오독될 수 있다 -- 숫자 대신 «형식 미시작 — 분류
//   없음». 항목이 1개라도 있으면 기존 숫자 표기 그대로.
// ⑶ 자기 분류 라벨 ㄱ-5 는 폐지된 게이트(ABOLISHED_GATE_TYPES · 번호 유지)라 «ㄱ-5(폐지)»
//   로 적는다(1-C 문면 정합 -- 분모 6 인 줄 옆에서 현행 유형처럼 읽히지 않게).
const ABOLISHED_TALLY_LABELS = new Set(
  ABOLISHED_GATE_TYPES.map((g) => `ㄱ-${g.number}`),
);

function renderRelayClassificationLine(classificationTally) {
  const entries = Object.entries(classificationTally);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const body =
    total === 0
      ? "형식 미시작 — 분류 없음"
      : entries
          .map(
            ([key, count]) =>
              `${ABOLISHED_TALLY_LABELS.has(key) ? `${key}(폐지)` : key} ${count}`,
          )
          .join(" · ");
  return `- 전달 항목 분류: ${body}(자기 분류 — 독립 아님)`;
}

// HYK-255-ln-github-anchor-1 (판정 2026-11-12 19:1x 1ⓑ) -- ㄴ 독립 수집기
// 1호(GitHub 웹 «Update branch» 병합 커밋 후보)의 ㄴ 절 새 줄. 이 줄의
// 확인 N 은 «후보 중 그 회차 REST 응답으로 서명·작성자가 확인된 건수»다.
// HYK-255-ln-update-branch-1 (한용 확정 2026-11-13 15:3x) -- 분류가 확정됐다:
// Update branch 클릭 = ㄴ. 그래서 이 확인 N 은 위 «외부 독립 증거로 확인된 사건»
// 줄(ㄴ 분자 = confirmedLnEvents 길이)로 들어가고(wire 가 채운다 -- 이 렌더는
// 두 입력을 별개로 받는다), 이 줄은 분자에 «반영된다» 는 문면(옛 «분류 대기»
// 대신)을 박는다. 미조회 · 불일치 · 스테일 직전 값은 분자 밖이다. 입력이 없으면
// (미결선 호출자) 줄 0개. 수집 실패는 bare 숫자 0 이 아니라 «수집 실패(사유)»다.
const EXTERNAL_EVIDENCE_LINE_PREFIX = "- 외부 독립 증거 후보: ";
const EXTERNAL_EVIDENCE_NUMERATOR_NOTE = "ㄴ 분자 반영";

//
// HYK-255-g7-key-stale-1 (커밋 3) -- 스테일 표기. 그 회차에 미조회(예산 · rate limit ·
// 조회 실패)로 확인을 못 한 후보가 있어 «확인 N» 이 직전보다 낮게 나오면 줄 끝에
// 「스테일 표시(확인 아님): 직전 확인 M · 마지막 확인 HH:MM KST」 를 «덧붙인다».
// ⛔앞의 «확인 N · 미조회 U» 는 그 회차 REST 응답으로만 센 값 그대로다 -- 직전 값은
// 표시일 뿐 확인으로 세지 않고(ㄴ 분자에 들어가지 않는다 · 캐시는 승인 권위 아님) 이 줄의
// 파서도 앞의 두 숫자만 읽는다. 입력 externalEvidence.stalePrevious =
// {confirmed, atMs|null, nowMs} (wire 가 감시 상태 파일에서 읽어 넣는다 -- 이 렌더는
// I/O 0). 마지막 확인이 보고서 생성일과 다른 날이면 «MM-DD HH:MM», 시각을 모르면
// «시각 미상» -- 스테일이 오늘 값처럼 읽히지 않게 한다.
function formatStaleLastConfirmed({ atMs, nowMs }) {
  if (!Number.isFinite(atMs)) return "시각 미상";
  const at = formatKst(atMs);
  const hhmm = `${at.slice(11, 16)} KST`;
  const sameDay =
    Number.isFinite(nowMs) && formatKst(nowMs).slice(0, 10) === at.slice(0, 10);
  return sameDay ? hhmm : `${at.slice(5, 10)} ${hhmm}`;
}

function renderExternalEvidenceStaleSuffix(stalePrevious) {
  if (!stalePrevious || !Number.isInteger(stalePrevious.confirmed)) return "";
  if (stalePrevious.confirmed <= 0) return "";
  return (
    ` · 스테일 표시(확인 아님): 직전 확인 ${stalePrevious.confirmed}` +
    ` · 마지막 확인 ${formatStaleLastConfirmed(stalePrevious)}`
  );
}

export function renderExternalEvidenceCandidateLine(externalEvidence) {
  if (!externalEvidence) return null;
  if (externalEvidence.known !== true) {
    const reason = externalEvidence.reason ?? "사유 미상";
    return `${EXTERNAL_EVIDENCE_LINE_PREFIX}수집 실패(${reason})`;
  }
  return (
    `${EXTERNAL_EVIDENCE_LINE_PREFIX}확인 ${externalEvidence.confirmed} · ` +
    `미조회 ${externalEvidence.unchecked} · ${EXTERNAL_EVIDENCE_NUMERATOR_NOTE}` +
    renderExternalEvidenceStaleSuffix(externalEvidence.stalePrevious)
  );
}

// 파서는 옛 문면 «분류 대기» 도 읽는다 -- 새 버전 첫 회차에 reach-report 가 «옛 버전이 쓴
// 보고서 파일» 을 읽어도 직전 N 기억이 «줄 없음» 으로 끊기지 않게 하는 호환(렌더는 새 문면만).
const EXTERNAL_EVIDENCE_COUNT_RE =
  /^- 외부 독립 증거 후보: 확인 (\d+) · 미조회 (\d+) · (?:ㄴ 분자 반영|분류 대기)(?: · 스테일 표시\(확인 아님\): .*)?$/m;
const EXTERNAL_EVIDENCE_FAILED_RE =
  /^- 외부 독립 증거 후보: 수집 실패\((.*)\)$/m;

// 보고서 «텍스트»에서 위 줄을 다시 읽는다 -- reach-report.mjs 가 (수집기를
// 다시 돌리지 않고) 이미 쓰인 partial-count-report.md 를 읽어 N 이 바뀌었는지
// 판정할 때 쓴다. 줄 문면의 정본이 이 파일 한 곳이라 렌더와 파서가 어긋나지
// 않는다. {state: "count"|"failed"|"absent"}.
export function parseExternalEvidenceCandidateLine(reportText) {
  const text = typeof reportText === "string" ? reportText : "";
  const count = text.match(EXTERNAL_EVIDENCE_COUNT_RE);
  if (count) {
    return {
      state: "count",
      confirmed: Number(count[1]),
      unchecked: Number(count[2]),
    };
  }
  const failed = text.match(EXTERNAL_EVIDENCE_FAILED_RE);
  if (failed) return { state: "failed", reason: failed[1] };
  return { state: "absent" };
}

function buildLnSection(
  confirmedLnEvents,
  suspected,
  uncountedExamples,
  relayLedgerResult,
  externalEvidence,
  permissionAnswers,
  githubHumanActions,
) {
  const lines = ["ㄴ 계획 밖 개입:"];
  // HYK-255-p3-gh-1 -- ㄴ 분자 = D1 확인분 + 권한 확인창 사람 답 + GitHub 사람 손 조작(미조회 · 수집 실패 = 더하지 않는다 ·
  // 그 사실은 아래 하한 토막이 알린다).
  const confirmedCount =
    (Array.isArray(confirmedLnEvents) ? confirmedLnEvents.length : 0) +
    permissionHumanTotal(permissionAnswers) +
    githubHumanTotal(githubHumanActions);
  // 하한 표기: 수집이 성공했고(known) 미조회가 있는 회차에만. 입력 없음 · 수집 실패는 표기 0.
  const uncheckedForLowerBound =
    externalEvidence?.known === true ? externalEvidence.unchecked : 0;
  // HYK-255-p5a-perm-1 -- ㄴ 분자 = D1 확인분 + 권한 확인창 사람 답(N+W+U · 통역 포함). 판정 불가 K · 필드 없는 세션 ·
  // 읽기 실패 · 수집 실패는 «이상» 토막으로 하한을 알린다(permissionAnswers 없음 = 미결선 = 옛 문면 그대로).
  lines.push(
    // HYK-255-c1-approval-cache-3 -- 캐시로 조회를 건너뛴 회차는 마지막 토막으로 «캐시로 조회 s건 건너뜀 · 새 변경 요청 미수집»(분자 = 하한) · s = 0 이면 토막 0.
    `- 외부 독립 증거로 확인된 사건: ${renderConfirmedLnCount(confirmedCount, uncheckedForLowerBound, [...permissionGapPieces(permissionAnswers), ...githubGapPieces(githubHumanActions), ...githubCacheSkipGapPieces(githubHumanActions)])}`,
  );
  const externalEvidenceLine =
    renderExternalEvidenceCandidateLine(externalEvidence);
  if (externalEvidenceLine) lines.push(externalEvidenceLine);
  const permissionLine = renderPermissionAnswersLine(permissionAnswers);
  if (permissionLine) lines.push(permissionLine);
  const githubLine = renderGithubHumanActionsLine(githubHumanActions);
  if (githubLine) lines.push(githubLine);
  if (suspected.known === true) {
    const openNote =
      suspected.openCount > 0
        ? ` (재개 미확인 진행 중 ${suspected.openCount}축 별도 — 역시 미산입)`
        : "";
    lines.push(
      `- 무진행-재개 의심 구간: ${suspected.closedCount}건 — ㄴ 분자에 미산입${openNote}`,
    );
  } else {
    lines.push(
      `- 무진행-재개 의심 구간: UNKNOWN(${suspected.reason}) — ㄴ 분자에 미산입`,
    );
  }
  lines.push("- 상한: 알 수 없음");
  lines.push(
    `- 알려진 미계수 예시: ${uncountedExamples.items.length}개(${uncountedExamples.version}) — ` +
      `${uncountedExamples.items.join(" · ")}; 전체 유형의 분모가 아님`,
  );
  lines.push(...renderRelayLedgerAuxLines(relayLedgerResult));
  return lines;
}

function buildHealthSection({ collectors, lastAliveMs, coverageGaps }) {
  const lines = ["관측 건강:"];
  const parts = (collectors ?? []).map((c) => {
    // 성공이라도 부분 실패(파싱 스킵 등) detail은 삼키지 않고 병기한다.
    if (c.ok) return c.detail ? `${c.name} OK(${c.detail})` : `${c.name} OK`;
    // git 오류 글은 줄바꿈으로 끝난다 -- 접지 않으면 뒤 수집기 행이 «- 수집 성공/실패:» 줄 밖으로 밀린다.
    const detail = String(c.detail ?? "사유 미상");
    return `${c.name} FAIL(${detail.replace(/\s*[\r\n]\s*/g, " ")})`;
  });
  lines.push(
    `- 수집 성공/실패: ${parts.length > 0 ? parts.join(" · ") : "UNKNOWN(수집기 목록 없음)"}`,
  );
  lines.push(
    `- 마지막 생존 영수증: ${typeof lastAliveMs === "number" ? formatKst(lastAliveMs) : "UNKNOWN"}`,
  );
  if (coverageGaps.known === true) {
    const warn =
      coverageGaps.count > 0 ? " — 이 구간은 정상 측정 기간이 아니다" : "";
    lines.push(
      `- 관측 공백(coverage gap): ${coverageGaps.count}구간 · 합계 ${formatDurationKo(coverageGaps.totalMs)}${warn}`,
    );
  } else {
    lines.push(`- 관측 공백(coverage gap): UNKNOWN(${coverageGaps.reason})`);
  }
  return lines;
}

// 선언문 범위 절 -> 보고서에 싣는 줄들(비었거나 배열이 아니면 0줄 · 있으면 절 뒤 빈 줄 1개).
const declarationScopeBlock = (lines) =>
  Array.isArray(lines) && lines.length > 0 ? [...lines, ""] : [];

// buildPartialCountReport(input) -> 보고문 텍스트. 첫 줄 = PARTIAL 배너
// (필수 문면 1 -- 이 위에 아무것도 오지 않는다).
export function buildPartialCountReport({
  generatedAtMs,
  windowStartMs,
  windowEndMs,
  delivered,
  consumed,
  missingReceipts,
  gate4,
  auxNote = "미계수(이 라운드 결선된 보조 수집기 없음)",
  // HYK-255-outbox-aux-1-r2 (coder-task.md §2 ⓐ) -- 기본값 = v1(8).
  // "인자를 안 준 호출자"는 auxNote 기본값과 같은 뜻으로 "미결선"이라야
  // 하므로, 미계수 예시 쪽 기본값도 반드시 v1과 짝을 맞춘다(짝이
  // 어긋나면 미결선 실행에서 v2가 섞여 나오는 거짓 축소가 생긴다).
  uncountedExamples = UNCOUNTED_EXAMPLES_V1,
  confirmedLnEvents = [],
  suspected,
  collectors = [],
  lastAliveMs = null,
  coverageGaps,
  // HYK-255-relay-aux-1 (product_scope ②) -- 기본값 = undefined ->
  // renderRelayLedgerAuxLines([]) 그대로 -> 줄 0개(미결선, 회귀 0).
  relayLedgerResult,
  // HYK-255-ln-github-anchor-1 -- 기본값 undefined -> ㄴ 절 새 줄 0개
  // (미결선 호출자 회귀 0). confirmedLnEvents 와 «별개 입력»이다.
  externalEvidence,
  // HYK-255-g-aux-render-1 커밋 1 -- 기본값 undefined -> ㄱ 절 새 줄 0개(미결선
  // 호출자 회귀 0). 독립 앵커 입력(gate4)과 «별개 입력»이다.
  gateAuxObservation,
  // HYK-255-p1-daily-1 -- 기본값 undefined -> 새 줄 0개(미결선 호출자 회귀 0). 값은 watch-run 의 일별
  // 단계가 일별 줄 파일에서 읽어 만든 «연속 확인-0 일수» 한 줄(renderConfirmedZeroStreakLine). 문턱 판정 0.
  confirmedZeroStreakLine,
  // HYK-255-p2a-scope-1 -- 기본값 undefined -> 새 줄 0개(미결선 호출자 회귀 0). 값 = renderMachineScopeLine 결과(설정 파일 값 기준 ·
  // 보고 진입점이 렌더) -- «연속 확인-0 일수» 줄 바로 아래에 싣는다. 문턱 판정 · 통지 · 장 수 0(줄 1개 추가뿐).
  machineScopeLine,
  // HYK-255-p2b-qual-1 -- 기본값 undefined -> «1-C 판정 자격» 줄 = «없음 — 기계 계수 범위 기준 판독 불가(결선이 기준을 안 넘김) — 꼬리»(HYK-255-p2d-nonecause-1 · 옛 상수 줄이 아니다). 값 =
  // renderQualificationLine 결과(부분 있음 · 또는 원인을 가진 «없음» 줄) · qualificationDiagLine = 종류 설정 읽기 실패 사유 한 줄(없으면 undefined = 새 줄 0개).
  qualificationLine,
  qualificationDiagLine,
  // HYK-255-skipday-scope-1 -- 기본값 undefined -> 새 줄 0개(미결선 호출자 · 자격 «없음» 회차 회귀 0). 값 = renderDeclarationScopeLines 결과(자격 «부분 있음» 회차에만 비어 있지 않다) -- 꼬리(금지 해석 줄) 앞에 싣는다.
  declarationScopeLines,
  // HYK-255-p5a-perm-1 -- 기본값 undefined -> ㄴ 절 새 줄 0개 · 분자 합산 0(미결선 호출자 회귀 0). 값 =
  // summarizePermissionRecords 결과 + 수집 부가 칸(wire 의 collectPermissionAnswers) 또는 {known:false, reason}.
  permissionAnswers,
  // HYK-255-p3-gh-1 -- 기본값 undefined -> ㄴ 절 새 줄 0개 · 분자 합산 0(미결선 호출자 회귀 0). 값 = assembleGithubHumanActions 결과(2R:
  // 실시간 목록 3종) + 수집 부가 칸(wire 의 collectGithubHumanActions) · 미조회 {known:false, unchecked:true, reason} · 수집 실패 {known:false, reason}.
  githubHumanActions,
  // HYK-255-g3-record-1 -- 기본값 undefined -> ㄱ 절 새 줄 0개(미결선 호출자 회귀 0). 값 = wire 의 collectGate3Record 결과(독립 확인 · 미조회 · UNKNOWN).
  // 커버리지 상수 · ㄱ-4 확인 수와 «별개 입력» -- 둘 어디에도 더하지 않는다.
  gate3Record,
  // HYK-255-g3-record-flag-1 -- 기본값 undefined -> ㄱ 절 새 줄 0개(보고 CLI 직접 호출 · 옛 호출자 회귀 0). 값 = {on, reason}(감시 회차의 표지/인자 판정) -- 보고 줄만 만든다(차단 0 · 커버리지 · 확인 수 무관).
  gate3RecordStatus,
  // HYK-255-linear-binding-1 -- ㄱ 절 «Linear Done 결속 확인» 입력 {status, result}(기본 undefined = 새 줄 0개 · 커버리지 · 확인 수 · ㄴ 분자에 더하지 않는다).
  linearBinding,
}) {
  const lines = [];
  lines.push("집계 성격: PARTIAL — 전수 아님");
  lines.push(`생성 시각: ${formatKst(generatedAtMs)}`);
  lines.push(
    `측정 기간: ${formatKst(windowStartMs)} ~ ${formatKst(windowEndMs)}`,
  );
  // 첫 줄 = «1-C 판정 자격»(부분 있음 줄 · 없으면 상수 줄) · 이어서 연속 확인-0 · 기계 계수 범위 기준 · 종류 설정 진단(각각 없으면 줄 0개).
  const isLine = (v) => typeof v === "string" && v !== "";
  lines.push(
    // 자격 줄 인자가 없으면(미결선 호출자) 기준을 넘기지 않은 것 = «기계 계수 범위 기준 판독 불가»(원인은 순수 함수가 고른다).
    isLine(qualificationLine)
      ? qualificationLine
      : renderQualificationLine(computeQualification({})),
    ...[
      confirmedZeroStreakLine,
      machineScopeLine,
      qualificationDiagLine,
    ].filter(isLine),
  );
  lines.push("");
  lines.push(
    `라운드 분모: 배달 ${renderCount(delivered)} / 소비 ${renderCount(consumed)} / 영수증 결손 ${renderCount(missingReceipts)}`,
  );
  // HYK-255 2R 검토 반려 1 수리 -- 세 수치의 기준 단위가 서로 다르다
  // (배달·소비 = 영수증 «레코드» 수 · 결손 = 영수증 없는 «고유 라벨» 수).
  // 단위를 숨기면 독자가 «배달−소비=결손» 산식으로 오독한다. ⛔PM 표기
  // 규격의 분모 줄 자체는 그대로 두고 바로 다음 줄에 곁들인다.
  lines.push(
    "(기준 단위: 배달·소비 = 레코드 수 · 영수증 결손 = 영수증 없는 고유 라벨 수 — 단위가 달라 «배달−소비=결손»이 성립하지 않음)",
  );
  lines.push("");
  // HYK-255-g3-record-flag-1 -- 별개 입력 셋을 한 객체로 묶어 넘긴다(eslint max-lines-per-function 예산 -- 값 · 순서 무변).
  const gateExtras = { gate3Record, gate3RecordStatus, linearBinding };
  lines.push(...buildGaSection(gate4, auxNote, gateAuxObservation, gateExtras));
  lines.push("");
  lines.push(
    ...buildLnSection(
      confirmedLnEvents,
      suspected,
      uncountedExamples,
      relayLedgerResult,
      externalEvidence,
      permissionAnswers,
      githubHumanActions,
    ),
  );
  lines.push("");
  lines.push(...buildHealthSection({ collectors, lastAliveMs, coverageGaps }));
  lines.push("");
  lines.push(...declarationScopeBlock(declarationScopeLines));
  lines.push(
    "금지 해석: «확인된 N건»은 «기간 내 총 N회» 또는 «ㄴ=0»을 뜻하지 않음",
  );
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// 아침 보고 편입 -- reach-report.mjs(runReachOnce)가 이 함수를 불러
// morning-report.md 끝에 부분 계수 절을 붙인다(1-B 요건 3: 한 줄 실행과
// 아침 보고 «양쪽» 도달). 파일이 없거나 오래됐으면 조용히 생략하지 않고
// UNKNOWN을 명시한다 -- «로그에만 적히고 사람이 못 보는 것» 금지의
// 역방향(보고가 없는데 있는 척)도 똑같이 금지다.
// ---------------------------------------------------------------------------

export const DEFAULT_PARTIAL_COUNT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const GENERATED_AT_RE = /^생성 시각: (.+ KST)$/m;

export function formatPartialCountSection({
  fileText,
  sourceLabel = "",
  nowMs,
  maxAgeMs = DEFAULT_PARTIAL_COUNT_MAX_AGE_MS,
}) {
  const lines = ["## 부분 계수 보고 (HYK-255)"];
  if (typeof fileText !== "string" || fileText.trim() === "") {
    lines.push(
      `UNKNOWN — 부분 계수 보고 파일 없음(${sourceLabel || "경로 미상"}).`,
    );
    lines.push(
      "생성하려면: node scripts/supervisor/partial-count-report.mjs --report-out <위 경로>",
    );
    return lines;
  }
  const m = fileText.match(GENERATED_AT_RE);
  const generatedMs = m ? parseKstTimestampMs(m[1]) : null;
  if (generatedMs === null) {
    lines.push(
      `⚠️ 생성 시각 UNKNOWN — 신선도 판정 불가(${sourceLabel}). 아래 내용의 시점을 신뢰하지 마라.`,
    );
  } else if (nowMs - generatedMs > maxAgeMs) {
    lines.push(
      `⚠️ 오래됨 — ${formatKst(generatedMs)} 생성(${formatDurationKo(nowMs - generatedMs)} 경과) — UNKNOWN 취급.`,
    );
  } else {
    lines.push(
      `생성 ${formatKst(generatedMs)} (${formatDurationKo(nowMs - generatedMs)} 전)`,
    );
  }
  lines.push("");
  lines.push(fileText.trimEnd());
  return lines;
}

// ---------------------------------------------------------------------------
// HYK-255-p1-daily-1 (판정 2205 ④ · 2305 ②③) -- 일별 마감 줄 · 연속 확인-0 일수.
//
// 이 절은 «적기만» 한다. 며칠 · 몇 트랙 같은 문턱 판정(P2 몫) · 자격 있음/없음 · 위의 «1-C 판정
// 자격» 줄은 만들지도 바꾸지도 않는다. I/O 0(§2 원칙) -- 파일 읽기·쓰기는 watch-run 의 몫이다.
//
//   일별 상태(partial-count-daily-state.json) = 오늘 값 하나, 회차마다 덮어쓴다.
//   일별 줄(partial-count-daily.jsonl)         = 지나간 날 줄만, 덧붙이기 전용 · 한 번 쓴 줄은 고치지 않는다.
//   날 경계 = KST 자정(formatKst 와 같은 UTC+9 고정).
//   관측 공백 = 같은 날 안에서 연속한 두 회차 간격이 20분 초과, 또는 00:00 -> 그날 첫 회차가 20분 초과,
//              또는 그날 마지막 회차 -> 24:00 이 20분 초과(마감 때 판정). 근거(ORCH 실측 wake-receipts
//              최근 14일 1,173 회차): 15분 회차 + 5분 여유를 넘으면 누락.
//   그날 줄의 값 = 미조회 · 수집 실패는 그날 «마지막 회차»의 값 -- 재조회 0 · REST 무증가.
//   ⭐HYK-255-p1fix-2 (판정 0706 · 사건 합집합) 그날 줄의 «확인 값» 은 마지막 회차 값이 아니다 -- 날 사이(23:41 -> 00:20)에
//   일어난 사건이 마지막 회차의 24시간 창 밖이라 어느 줄에도 안 들던 틈을 막는다. 회차마다 그 회차가 «확인한» 사건의
//   식별자(D1 = 커밋 sha · 권한 사람 답 = 세션 + tool_use_id)를 오늘 상태에 모으고(합집합), 마감 때 확인 값 = 그날 처음 본
//   식별자 수 - 앞 일별 줄들이 이미 센 식별자(최근 2일 보관). 줄 창 = 첫 회차의 창 시작 ~ 마지막 회차(값의 창).
//   ⛔캐시는 승인 권위가 아니다 -- 일별 줄 · 식별자 집합은 «그 회차에 이미 센 값의 기록 · 중복 제거 장부»이지 다음 회차
//   확인의 근거가 아니다(다음 회차는 자기 응답으로만 확인한다).
// ---------------------------------------------------------------------------

export const DAILY_SCHEMA = "partial-count-daily/v1";
export const DAILY_STATE_SCHEMA = "partial-count-daily-state/v1";
export const DAILY_COVERAGE_GAP_MS = 20 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function kstDayOf(ms) {
  return formatKst(ms).slice(0, 10);
}

export function kstDayStartMs(day) {
  return parseKstTimestampMs(`${day} 00:00 KST`);
}

function addKstDays(day, n) {
  return kstDayOf(kstDayStartMs(day) + n * DAY_MS);
}

const isCount = (v) => Number.isInteger(v) && v >= 0;

// HYK-255-p1fix-2 -- 앞 일별 줄들이 이미 센 식별자를 보관하는 날 수. 확인 사건은 24시간 창에만 보이므로(창이 23시간 넘게
// 겹친다) 이틀이면 겹침을 덮는다. 오늘 기준 «어제 · 그제» 몫을 남기고 그보다 오래된 날의 식별자는 지운다.
export const DAILY_EVENT_KEEP_DAYS = 2;

const uniqueStrings = (values) => [
  ...new Set(
    (Array.isArray(values) ? values : []).filter(
      (v) => typeof v === "string" && v !== "",
    ),
  ),
];

// HYK-255-p1fix-1 (판정 0206 ④ 가) -- 예시 식별자. 일별 줄의 이 칸은 «알려진 미계수 예시가 몇 개였나» 를 적는다.
// 값 = «V<판본>-<순번>»(예 V3-2). 1-C 설계의 U-id(U1 = 열린 집합 …)와 문자열이 겹치지 않도록 접두를 판본으로 둔다.
// 판본을 못 읽으면 접두 VX(U 와 겹치지 않는 쪽).
function exampleIdPrefix(version) {
  const m = /(?:^|\/)v(\d+)$/i.exec(typeof version === "string" ? version : "");
  return m ? `V${m[1]}` : "VX";
}

function exampleIdsOf(count, version) {
  const prefix = exampleIdPrefix(version);
  return Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`);
}

// 읽는 쪽 -- 새 칸 이름(uncountedExampleIds)이 있으면 그것, 없으면 «옛 칸 이름»(uncountedRanges · U1..) 줄 · 상태 ·
// 회차 값도 읽는다(옛 칸 이름은 개수만 믿고 V 꼴로 옮긴다). 둘 다 없으면 null.
function readUncountedExampleIds(source) {
  if (Array.isArray(source?.uncountedExampleIds)) {
    return source.uncountedExampleIds.map(String);
  }
  if (Array.isArray(source?.uncountedRanges)) {
    return exampleIdsOf(source.uncountedRanges.length, source.uncountedVersion);
  }
  return null;
}

// 그 회차 값 -> 일별 칸 값. 못 센 값은 null(0 으로 접지 않는다) -- 읽는 쪽이 null 을 끊김으로 본다.
export function buildDailyTickValues({
  externalEvidence,
  collectors,
  delivered,
  uncountedExamples,
  // HYK-255-p5a-perm-1 -- 없으면(미결선) 새 두 칸을 «싣지 않는다»(옛 회차 값 모양 그대로).
  permissionAnswers,
  // HYK-255-p3-gh-1 -- 없으면(미결선) 새 칸을 «싣지 않는다»(옛 회차 값 모양 그대로).
  githubHumanActions,
  // HYK-255-p1fix-2 -- 이 회차 보고 창의 시작(일별 줄 창 표기 = 첫 회차의 이 값). 없으면 null.
  windowStartMs,
}) {
  const items = Array.isArray(uncountedExamples?.items)
    ? uncountedExamples.items
    : [];
  return {
    ...pickExternalEvidenceCounts(externalEvidence),
    ...pickPermissionColumns(permissionAnswers),
    ...pickGithubColumns(githubHumanActions),
    confirmedEventIds: pickConfirmedEventIds({
      externalEvidence,
      permissionAnswers,
      githubHumanActions,
    }),
    windowStartMs: Number.isFinite(windowStartMs) ? windowStartMs : null,
    collectorFails: failedCollectorNames(collectors),
    delivered:
      delivered?.known === true && isCount(delivered.count)
        ? delivered.count
        : null,
    uncountedExampleIds: exampleIdsOf(items.length, uncountedExamples?.version),
    uncountedVersion: uncountedExamples?.version ?? null,
  };
}

// 이 회차가 «이미 자기 응답으로 확인한» 사건의 식별자 -- 새 조회 0(그 회차 값이 이미 들고 있는 sha · 세션 답 식별자를
// 옮겨 적을 뿐). 수집 실패 · 미결선은 식별자 없음. D1 = `sha:<커밋 sha>` · 권한 사람 답 = `perm:<세션>|<tool_use_id>`.
function pickConfirmedEventIds({
  externalEvidence,
  permissionAnswers,
  githubHumanActions,
}) {
  const shas =
    externalEvidence?.known === true &&
    Array.isArray(externalEvidence.confirmedShas)
      ? externalEvidence.confirmedShas
      : [];
  const answers =
    permissionAnswers?.known === true &&
    Array.isArray(permissionAnswers.humanEventIds)
      ? permissionAnswers.humanEventIds
      : [];
  // HYK-255-p3-gh-2 -- GitHub 사람 손 = 목록 항목 `id`(접두 gh: + 목록 종류 접두 pr: · ic: · rc: · 변경 요청 cr:). 이 회차가 «실제로 본»
  // 사건만(수집 성공한 목록의 항목) -- 그날의 칸이 수인지 null 인지는 일별 덮음 판정이 따로 정한다.
  const githubIds =
    githubHumanActions?.known === true &&
    Array.isArray(githubHumanActions.humanEventIds)
      ? githubHumanActions.humanEventIds
      : [];
  return uniqueStrings([
    ...shas.map((sha) => `${DAILY_EVENT_PREFIX.D1}${sha}`),
    ...answers,
    ...githubIds.map((id) => `${DAILY_EVENT_PREFIX.GITHUB}${id}`),
  ]);
}

// ㄴ 분자(확인) · 미조회 -- 수집이 known 일 때만 센다. 수집 실패 · 미결선은 null(0 이 아니다).
function pickExternalEvidenceCounts(externalEvidence) {
  const known = externalEvidence?.known === true;
  const shas =
    known && Array.isArray(externalEvidence.confirmedShas)
      ? externalEvidence.confirmedShas
      : null;
  return {
    lnConfirmed: shas ? shas.length : null,
    lnUnchecked:
      known && isCount(externalEvidence.unchecked)
        ? externalEvidence.unchecked
        : null,
  };
}

// FAIL 인 수집기 이름(괄호 뒤 가변 꼬리 제거 · 중복 제거).
function failedCollectorNames(collectors) {
  const names = (Array.isArray(collectors) ? collectors : [])
    .filter((c) => c && c.ok !== true)
    .map((c) => String(c.name ?? "이름 미상").replace(/\(.*$/s, ""));
  return [...new Set(names)];
}

// 단계가 던졌거나 결과에 값이 없는 회차 -- «회차가 돌았다» 는 사실은 남기되 그날을 0 으로 세지 않는다.
export function dailyFailureTick(reason) {
  return {
    lnConfirmed: null,
    lnUnchecked: null,
    confirmedEventIds: [],
    windowStartMs: null,
    collectorFails: [reason],
    delivered: null,
    uncountedExampleIds: [],
    uncountedVersion: null,
  };
}

// 주입·옛 수집기의 결과 모양을 믿지 않는다 -- 모양이 틀리면 «값 없음» 실패 회차로 접는다.
export function normalizeDailyTick(tick) {
  if (!tick || typeof tick !== "object" || Array.isArray(tick)) {
    return dailyFailureTick("일별 회차 값 없음");
  }
  const fails = Array.isArray(tick.collectorFails)
    ? tick.collectorFails.map(String)
    : ["수집 실패 목록 모양 오류"];
  return {
    lnConfirmed: isCount(tick.lnConfirmed) ? tick.lnConfirmed : null,
    lnUnchecked: isCount(tick.lnUnchecked) ? tick.lnUnchecked : null,
    ...normalizePermissionColumns(tick),
    ...normalizeGithubColumn(tick),
    // 식별자 칸이 없는 옛 회차 값 = null(«식별자를 모른다» -- 빈 배열 «확인 사건 없음» 과 다르다).
    confirmedEventIds: Array.isArray(tick.confirmedEventIds)
      ? uniqueStrings(tick.confirmedEventIds)
      : null,
    windowStartMs: Number.isFinite(tick.windowStartMs)
      ? tick.windowStartMs
      : null,
    collectorFails: fails,
    delivered: isCount(tick.delivered) ? tick.delivered : null,
    uncountedExampleIds: readUncountedExampleIds(tick) ?? [],
    uncountedVersion:
      typeof tick.uncountedVersion === "string" ? tick.uncountedVersion : null,
  };
}

function freshDailyState(day) {
  return {
    schema: DAILY_STATE_SCHEMA,
    day,
    firstTickAtMs: null,
    lastTickAtMs: null,
    firstWindowStartMs: null,
    ticks: 0,
    gapCount: 0,
    gapTotalMs: 0,
    // HYK-255-midgap-record-1 -- 그날 «중간» 관측 공백 구간 [시작, 끝] 목록(회차 순서 · 상한 24). 기록은 여기서 · 쉼 판정은 마감 줄을 dayGapIntervals 가 읽는다.
    //   여는 간격(그날 첫 회차) · 꼬리 간격(마감 때)은 넣지 않는다(이웃 줄에서 잰다). 상한을 넘기거나 옛 상태에서 이어진 날은 키를 버린다(= 그날 재료 없음).
    midGaps: [],
    lnConfirmed: null,
    lnUnchecked: null,
    collectorFails: [],
    concurrentTracksMax: null,
    delivered: null,
    uncountedExampleIds: [],
    uncountedVersion: null,
    // HYK-255-p1fix-2 -- 사건 합집합 장부(상태 파일에만 · 일별 줄에는 건수만).
    //   confirmedEventIds = 오늘 회차들이 본 확인 사건 식별자의 합집합
    //   eventIdsPartial   = 오늘 어느 회차의 식별자를 모른다(옛 회차 값 · 옛 상태에서 이어짐) -> 마감은 옛 규칙(마지막 회차 값)
    //   countedEventIds   = {날: [식별자]} 앞 일별 줄들이 이미 센 식별자(최근 DAILY_EVENT_KEEP_DAYS 일)
    confirmedEventIds: [],
    eventIdsPartial: false,
    countedEventIds: {},
  };
}

export function isValidDailyState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  if (state.schema !== DAILY_STATE_SCHEMA) return false;
  if (typeof state.day !== "string" || !DAY_RE.test(state.day)) return false;
  if (!isCount(state.ticks) || !isCount(state.gapCount)) return false;
  if (!Number.isFinite(state.gapTotalMs) || state.gapTotalMs < 0) return false;
  return state.ticks === 0 || hasTickTimes(state);
}

function hasTickTimes(state) {
  return (
    Number.isFinite(state.firstTickAtMs) && Number.isFinite(state.lastTickAtMs)
  );
}

// HYK-255-p1fix-1 (판정 0206 ④ 나) -- 날을 건너는 회차 간격(직전 회차 -> 이번 회차)을 «한 번만» 잰다.
// 20분 초과면 공백이고, 그 간격이 KST 자정을 걸쳤으면 두 날 각각에 공백 1 을 준다 -- 각 날의 몫 = 그 날 안에 든 길이
// (전날 = 마지막 회차 -> 24:00 · 새 날 = 00:00 -> 이번 회차). 양쪽을 따로 20분과 견주지 않는다(23:41 -> 00:20 = 39분 =
// 몫 19 · 20 이라 따로 보면 어느 날도 공백 0 이 되는 거짓 0 방향 결함이었다). 20분 기준 자체는 무변(초과만 공백).
function measureDayCrossingInterval({ prevTickAtMs, nowMs }) {
  const prevDayEndMs = kstDayStartMs(kstDayOf(prevTickAtMs)) + DAY_MS;
  return {
    gap: nowMs - prevTickAtMs > DAILY_COVERAGE_GAP_MS,
    prevDayShareMs: prevDayEndMs - prevTickAtMs,
    nowDayShareMs: nowMs - kstDayStartMs(kstDayOf(nowMs)),
  };
}

// HYK-255-p1fix-2 (판정 0706) -- 날을 마감할 때 «그날 처음 본 확인 사건» 을 가른다. 순수 함수.
//   그날 회차들이 본 식별자 합집합(state.confirmedEventIds) 중 앞 일별 줄들이 이미 센 식별자(state.countedEventIds)를
//   뺀 것 = fresh. 확인 값을 «아는» 종류(그날 마지막 회차의 칸이 수일 때)의 식별자만 센다 -- 마지막 회차가 수집 실패(null)라
//   값 자리가 UNKNOWN 인 종류는 센 줄이 없으니 다음 날에 다시 보여도 센다.
//   식별자를 모르는 날(옛 상태 파일 · 식별자 없는 옛 회차 값이 섞인 날) = complete false -> 옛 규칙(마지막 회차 값 그대로).
function countedIdSet(counted) {
  const ids = new Set();
  for (const list of Object.values(
    counted && typeof counted === "object" && !Array.isArray(counted)
      ? counted
      : {},
  )) {
    for (const id of uniqueStrings(list)) ids.add(id);
  }
  return ids;
}

function knownEventKinds(state) {
  return [
    { prefix: DAILY_EVENT_PREFIX.D1, known: isCount(state.lnConfirmed) },
    {
      prefix: DAILY_EVENT_PREFIX.PERMISSION,
      known:
        Object.hasOwn(state, "permissionHumanAnswers") &&
        isCount(state.permissionHumanAnswers),
    },
    // HYK-255-p3-gh-2 -- 그날 세 목록이 그날을 덮지 못했으면(칸 null) 그날 GitHub 사건은 «센 줄이 없는» 종류 -- 다음 날에 다시
    // 보여도 센다(값을 잃지 않는다).
    {
      prefix: DAILY_EVENT_PREFIX.GITHUB,
      known: isCount(githubStateColumn(state).githubHumanActions),
    },
  ];
}

function settleDailyEvents(state) {
  const complete =
    Array.isArray(state.confirmedEventIds) && state.eventIdsPartial !== true;
  if (!complete) return { complete: false, fresh: [], excluded: 0 };
  const kinds = knownEventKinds(state);
  // GitHub 사건은 그날 범위(줄의 창 표기) 안에 시각이 든 것만 센다 -- 어제에서 이어받은 사건 중 오늘 범위 밖은 오늘 줄이 세지 않는다.
  const inGithubRange = new Set(githubIdsInRange(state));
  const seen = uniqueStrings(state.confirmedEventIds).filter(
    (id) =>
      kinds.some((k) => k.known && id.startsWith(k.prefix)) &&
      (!id.startsWith(DAILY_EVENT_PREFIX.GITHUB) || inGithubRange.has(id)),
  );
  const prior = countedIdSet(state.countedEventIds);
  const fresh = seen.filter((id) => !prior.has(id));
  return { complete: true, fresh, excluded: seen.length - fresh.length };
}

// 줄의 확인 값 두 칸 -- 아는 종류는 «처음 본 사건 수» · 모르는 종류(null)는 null 그대로. 식별자를 모르는 날 = 옛 값 그대로.
function settledConfirmedColumns(state, settled) {
  const permission = normalizePermissionColumns(state);
  // HYK-255-p3-gh-2 -- 새 칸(githubHumanActions): 칸이 있는 상태에서만 · 그날 세 목록이 덮지 못했으면 null(+ 사유 githubHumanActionsGap).
  const github = githubStateColumn(state);
  if (!settled.complete) {
    return { lnConfirmed: state.lnConfirmed, ...permission, ...github };
  }
  const countOf = (prefix) =>
    settled.fresh.filter((id) => id.startsWith(prefix)).length;
  const out = {
    lnConfirmed: isCount(state.lnConfirmed)
      ? countOf(DAILY_EVENT_PREFIX.D1)
      : null,
    ...permission,
  };
  if (Object.hasOwn(permission, "permissionHumanAnswers")) {
    out.permissionHumanAnswers = isCount(permission.permissionHumanAnswers)
      ? countOf(DAILY_EVENT_PREFIX.PERMISSION)
      : null;
  }
  if (Object.hasOwn(github, "githubHumanActions")) {
    out.githubHumanActions = isCount(github.githubHumanActions)
      ? countOf(DAILY_EVENT_PREFIX.GITHUB)
      : null;
    if (out.githubHumanActions === null && GITHUB_GAP_KEY in github) {
      out[GITHUB_GAP_KEY] = github[GITHUB_GAP_KEY];
    }
  }
  return out;
}

// 오늘로 넘어가는 «앞 줄에서 센 식별자» 장부 -- 방금 마감한 날의 fresh 를 더하고 오래된 날을 지운다.
// HYK-519-window-catchup-3 (검토 2R P2-1) -- 보존 하한 = min(오늘 - DAILY_EVENT_KEEP_DAYS 일, 마감한 날의 «꼬리 시작일»). 꼬리 시작일 = 마지막 회차 - 60분(GITHUB_LIST_TAIL_SLACK_MS)이
// 든 날 -- 깬 날이 앞 줄 날보다 3달력일 이상 뒤면 깬 날 범위 시작 R(= 앞 줄 마지막 회차 - 60분)이 2일 보존 하한보다 앞이라, R ~ 앞 줄 마지막 회차 꼬리 사건을 앞 줄이 이미 센 줄로 못 알아보고
// 깬 날 줄이 다시 셌다(수가 커지는 쪽 · 모름 → 틀린 앎). 장부를 그날까지 늘려 두 줄에 두 번 세지 않는다. 평일(오늘 = 마감한 날 + 1)은 꼬리 시작일이 오늘 - 2일 이후라 하한 무변.
function nextCountedEventIds({ state, settled, today }) {
  const keepFrom = countedKeepFrom({ state, today });
  const merged = {
    ...(state?.countedEventIds && typeof state.countedEventIds === "object"
      ? state.countedEventIds
      : {}),
    ...(settled?.complete ? { [state.day]: settled.fresh } : {}),
  };
  const out = {};
  for (const [day, ids] of Object.entries(merged)) {
    if (DAY_RE.test(day) && day >= keepFrom) out[day] = uniqueStrings(ids);
  }
  return out;
}

function countedKeepFrom({ state, today }) {
  const keepFrom = addKstDays(today, -DAILY_EVENT_KEEP_DAYS);
  if (!Number.isFinite(state?.lastTickAtMs)) return keepFrom;
  const tailStartDay = kstDayOf(state.lastTickAtMs - GITHUB_LIST_TAIL_SLACK_MS);
  return tailStartDay < keepFrom ? tailStartDay : keepFrom;
}

// 중간 공백 목록 모양 = 비어 있지 않은 [유한수, 유한수] 배열. 손상된 상태 파일이 줄 마감에서 예외를 내지 않게 한다(시간 검증은 읽는 쪽).
function isMidGapPairList(list) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every(
      (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
    )
  );
}

// 마감 줄 = 그날 상태 + 날을 건넌 회차 간격의 전날 몫. 확인 값 = 그날 처음 본 사건 수(앞 줄에서 센 것 제외) ·
// 나머지(미조회 · 수집 실패 · 동시 배달 최대 · 판정 불가)는 그날 마지막 회차의 값 그대로.
// 창 표기 = 첫 회차의 창 시작 ~ 마지막 회차 -- 값이 센 사건의 창과 같다(1R 의 «직전 줄 창 끝부터» 라벨은 되돌렸다).
function buildClosedDailyLine({ state, closedAtMs, interval, settled }) {
  const tailGap = interval.gap;
  const tailMs = interval.prevDayShareMs;
  return {
    schema: DAILY_SCHEMA,
    day: state.day,
    windowStartMs: Number.isFinite(state.firstWindowStartMs)
      ? state.firstWindowStartMs
      : state.firstTickAtMs - DAY_MS,
    windowEndMs: state.lastTickAtMs,
    closedAtMs,
    firstTickAtMs: state.firstTickAtMs,
    lastTickAtMs: state.lastTickAtMs,
    ticks: state.ticks,
    ...settledConfirmedColumns(state, settled),
    confirmedExcludedEarlier: settled.excluded,
    windowNote: `앞 줄에서 센 사건 ${settled.excluded}건 제외`,
    lnUnchecked: state.lnUnchecked,
    collectorFails: state.collectorFails,
    coverageGaps: {
      count: state.gapCount + (tailGap ? 1 : 0),
      totalMs: state.gapTotalMs + (tailGap ? tailMs : 0),
    },
    // HYK-255-midgap-record-1 -- 중간 공백 구간은 «비어 있지 않은 배열» 일 때만 싣는다(없으면 줄 바이트 = 옛 줄).
    ...(isMidGapPairList(state.midGaps)
      ? { midGaps: state.midGaps.map(([fromMs, toMs]) => [fromMs, toMs]) }
      : {}),
    concurrentTracksMax: state.concurrentTracksMax,
    delivered: state.delivered,
    uncountedExampleIds: readUncountedExampleIds(state) ?? [],
    uncountedVersion: state.uncountedVersion,
  };
}

// 날이 바뀐 첫 회차 -- 전날 상태가 유효하고(회차 ≥ 1) 그 날 줄이 아직 없으면 줄 1개를 돌려준다.
// closedDays = 일별 파일에 이미 있는 날 집합(재실행이 같은 날 줄을 또 쓰지 않게 -- 덧붙이기 전용).
// 상태가 없거나 깨졌으면 줄을 지어내지 않는다(그 날은 줄 없음 = 끊김).
// 직전 회차를 아는 새 날은 간격을 여기서 «한 번» 재어 그 날 몫을 상태에 미리 적는다(openingGapSettled).
// 마감한 날의 «처음 본 사건» 은 새 날 상태의 장부(countedEventIds)로 넘어간다(이 날 줄이 이미 있어도 같은 값을 넘긴다).
export function rolloverDailyState({ state, nowMs, closedDays }) {
  const today = kstDayOf(nowMs);
  const valid = isValidDailyState(state);
  if (valid && state.day === today) return { state, closedLine: null };
  const crossing = valid && state.day < today && state.ticks > 0;
  const interval = crossing
    ? measureDayCrossingInterval({
        prevTickAtMs: state.lastTickAtMs,
        nowMs,
      })
    : null;
  const closable =
    crossing && !(closedDays instanceof Set && closedDays.has(state.day));
  const settled = crossing ? settleDailyEvents(state) : null;
  return {
    state: openDailyState({
      today,
      interval,
      counted: valid ? nextCountedEventIds({ state, settled, today }) : {},
      // HYK-255-p3-gh-2 -- 어제까지의 목록 덮음 구간 · 사건 시각(오늘 범위의 앞을 어제 호출이 덮는다).
      carry: valid ? githubCarryOf(state, today) : {},
    }),
    closedLine: closable
      ? buildClosedDailyLine({
          state,
          closedAtMs: nowMs,
          interval,
          settled,
        })
      : null,
  };
}

function openDailyState({ today, interval, counted, carry = {} }) {
  const opened = {
    ...freshDailyState(today),
    countedEventIds: counted,
    ...carry,
  };
  if (!interval) return opened;
  return {
    ...opened,
    gapCount: interval.gap ? 1 : 0,
    gapTotalMs: interval.gap ? interval.nowDayShareMs : 0,
    openingGapSettled: true,
  };
}

function maxNullable(a, b) {
  if (a === null || a === undefined) return b ?? null;
  if (b === null || b === undefined) return a;
  return Math.max(a, b);
}

// 이 회차가 확인한 사건 식별자를 오늘 합집합에 더한다. 이 회차 값에 식별자 칸이 없거나(옛 회차 값) 오늘 앞 회차를
// 식별자 없이 적은 상태(옛 상태 파일)에서 이어지면 «그날 식별자를 다 모른다»(eventIdsPartial) -- 마감은 옛 규칙으로 간다.
function unionEventIds(base, t) {
  const carriedIds = Array.isArray(base.confirmedEventIds)
    ? base.confirmedEventIds
    : [];
  const unknownBefore =
    base.eventIdsPartial === true ||
    (base.ticks > 0 && !Array.isArray(base.confirmedEventIds));
  return {
    confirmedEventIds: uniqueStrings([
      ...carriedIds,
      ...(t.confirmedEventIds ?? []),
    ]),
    eventIdsPartial: unknownBefore || t.confirmedEventIds === null,
  };
}

// HYK-255-midgap-record-1 -- 오늘 «중간» 공백 구간 목록 칸(순수 함수) -> {midGaps: [...]} | {}(키 없음). 이번 간격이 공백이고 오늘 회차가 이미 있으면(= 여는 간격이 아니다) [직전 회차, 이번 회차] 를 덧붙인다.
//   오늘 회차가 이미 있는데 목록이 배열이 아니면(옛 판에서 이어짐 · 상한을 넘겨 버린 날) 그날 끝까지 {} = 키를 두지 않는다 -- 병합 당일 재료를 지어내지 않는다.
//   25번째 구간이 오면 그날 목록을 버린다({} = 키 없음 = 그날 재료 없음 · gapCount · gapTotalMs 는 호출쪽이 그대로 센다).
const DAILY_MID_GAPS_CAP = 24;
function nextMidGapsColumn({ base, gap, nowMs }) {
  const before = base.ticks > 0 ? base.midGaps : [];
  if (!Array.isArray(before)) return {};
  const midGaps =
    gap && base.ticks > 0 ? [...before, [base.lastTickAtMs, nowMs]] : before;
  return midGaps.length > DAILY_MID_GAPS_CAP ? {} : { midGaps };
}

// HYK-521 -- 병합 진단 행 이름 셋(끊김 사유 · selfcheck 는 앞의 둘만 같은 글자로 읽는다). 이 세 이름만은 그날 앞 회차에
// 있었으면 마지막 회차까지 남긴다(다른 이름은 마지막 회차 값 그대로 · 한 번도 없던 날은 옛 줄과 같다).
export const UNKNOWN_MERGE_ACCOUNT_ROW = "모르는계정병합";
export const UNPAIRED_DELEGATE_ROW = "짝없는책임자병합";
export const UNREAD_DELEGATE_ROW = "병합통지끝내못읽음";
const DAY_STICKY_ROWS = [
  UNKNOWN_MERGE_ACCOUNT_ROW,
  UNPAIRED_DELEGATE_ROW,
  UNREAD_DELEGATE_ROW,
];

const keepMergeAccountFail = (before, now) =>
  DAY_STICKY_ROWS.reduce(
    (names, row) =>
      before?.includes(row) && !names.includes(row) ? [...names, row] : names,
    now,
  );

// HYK-521 -- 위임 계정 병합의 짝(병합 통지 파일). 여기는 순수 판정만 -- 폴더 · 파일 읽기는 wire(partial-count-report.mjs) 몫.
export const MERGE_NOTICE_GRACE_MS = 2 * 60 * 60 * 1000;
// HYK-526 -- 병합 시각이 창 시작에서 이 안(경계 포함)인데도 통지를 못 읽으면 «끝내 못 읽음» 이다(기다림 두 시간과 뜻이 다르다).
export const MERGE_NOTICE_LAST_STRETCH_MS = 2 * 60 * 60 * 1000;
export const MERGE_PAIR = Object.freeze({
  PAIRED: "paired",
  WAITING: "waiting",
  UNPAIRED: "unpaired",
  UNREADABLE: "unreadable",
});

export function isMergeNoticeName(name, pullNumber) {
  return (
    name.endsWith(".md") &&
    [...name.matchAll(/(?<![A-Za-z])PR #?(\d+) 병합/g)].some(
      (m) => m[1] === String(pullNumber),
    )
  );
}

export function isMergeNoticeText(text, sha) {
  const body = String(text).replace(/^\uFEFF/, "");
  const tokens =
    body.match(/(?<![0-9A-Za-z])[0-9a-f]{7,40}(?![0-9A-Za-z])/g) ?? [];
  return body.startsWith("[책임자") && tokens.some((t) => sha.startsWith(t));
}

// 정하는 순서 = 짝 있음 → 기다림(경계 포함) → 못 읽음 → 짝 없음. PR 번호를 모르면 짝을 찾을 수 없어 «못 읽음» 이다.
export function judgeMergePair({ paired, unread, pullNumber, ageMs }) {
  if (paired) return MERGE_PAIR.PAIRED;
  if (ageMs <= MERGE_NOTICE_GRACE_MS) return MERGE_PAIR.WAITING;
  return unread || !Number.isInteger(pullNumber)
    ? MERGE_PAIR.UNREADABLE
    : MERGE_PAIR.UNPAIRED;
}

// 이 회차를 오늘 상태에 적는다 -- 값은 덮어쓰고(마지막 회차 값) 동시 배달은 최대, 공백은 누적.
// 확인 사건 식별자는 «덮어쓰지 않고 합집합»(마감 때 확인 값을 만든다).
// 간격 기준점 = 오늘 첫 회차면 00:00, 아니면 직전 회차. 초과(> 20분)만 공백(정확히 20분은 아님).
export function recordDailyTick({ state, nowMs, tick, concurrentActive }) {
  const today = kstDayOf(nowMs);
  const base =
    isValidDailyState(state) && state.day === today
      ? state
      : freshDailyState(today);
  const prevMs = base.ticks > 0 ? base.lastTickAtMs : kstDayStartMs(today);
  const spanMs = nowMs - prevMs;
  // 날을 건넌 첫 회차의 간격은 rolloverDailyState 가 이미 한 번 쟀다(openingGapSettled) -- 여기서 00:00 기준으로 또 재지 않는다.
  const settled = base.ticks === 0 && base.openingGapSettled === true;
  const gap = !settled && spanMs > DAILY_COVERAGE_GAP_MS;
  const t = normalizeDailyTick(tick);
  // 권한 두 칸은 «마지막 회차 값» 규칙대로 덮어쓴다 -- 이번 회차 값에 칸이 없으면(미결선) 앞 회차 값도 남기지 않는다.
  // 옛 칸 이름 상태(uncountedRanges)는 새 칸 이름으로 덮고 옛 칸은 남기지 않는다.
  const carried = { ...base };
  delete carried.permissionHumanAnswers;
  delete carried.permissionUndecidable;
  delete carried.permissionErrorEnded;
  delete carried.uncountedRanges;
  delete carried.openingGapSettled;
  // GitHub 칸도 «마지막 회차 값» 규칙 -- 이번 회차 값에 칸이 없으면 앞 회차 값(수 · 빈틈 사유)도 남기지 않는다. 덮음 구간 · 사건 시각
  // 장부는 날 단위로 쌓인다(칸 없는 회차는 그냥 더하지 않는다).
  delete carried.githubHumanActions;
  delete carried[GITHUB_GAP_KEY];
  delete carried.githubHumanActionsMissed;
  // HYK-255-midgap-record-1 -- 중간 공백 구간 기록(기록은 여기서 · 판정은 dayGapIntervals 가 읽는다 · 고르는 곳 = nextMidGapsColumn). 앞 칸은 버리고 이번 칸으로 덮는다 -- 목록을 이을 수 없으면 그날 키가 없다.
  delete carried.midGaps;
  const next = {
    ...carried,
    ...nextMidGapsColumn({ base, gap, nowMs }),
    ...normalizePermissionColumns(t),
    ...githubTickState(base, t, nowMs),
    firstTickAtMs: base.ticks > 0 ? base.firstTickAtMs : nowMs,
    lastTickAtMs: nowMs,
    firstWindowStartMs:
      base.ticks > 0 ? (base.firstWindowStartMs ?? null) : t.windowStartMs,
    ...unionEventIds(base, t),
    ticks: base.ticks + 1,
    gapCount: base.gapCount + (gap ? 1 : 0),
    gapTotalMs: base.gapTotalMs + (gap ? spanMs : 0),
    lnConfirmed: t.lnConfirmed,
    lnUnchecked: t.lnUnchecked,
    collectorFails: keepMergeAccountFail(base.collectorFails, t.collectorFails),
    delivered: t.delivered,
    uncountedExampleIds: t.uncountedExampleIds,
    uncountedVersion: t.uncountedVersion,
    concurrentTracksMax: maxNullable(
      base.concurrentTracksMax,
      isCount(concurrentActive) ? concurrentActive : null,
    ),
  };
  return withGithubDailyColumn(next, t);
}

// 일별 파일 텍스트 -> 줄 객체들. 깨진 줄은 건너뛰되 개수를 센다(그 날은 줄 없음으로 끊김).
export function parseDailyLines(text) {
  const lines = [];
  let malformed = 0;
  for (const raw of String(text ?? "").split("\n")) {
    if (raw.trim() === "") continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        lines.push(parsed);
      } else {
        malformed += 1;
      }
    } catch {
      malformed += 1;
    }
  }
  return { lines, malformed };
}

// 그날을 «0 으로 이어진 날» 로 세지 못하게 하는 사유들. 하나라도 있으면 끊김.
// 값 모름(null · 모양 오류)은 0 이 아니라 사유다(UNKNOWN 을 0 으로 접지 않는다 · Q-5 잠정).
function dailyBreakReasons(line) {
  const reasons = [];
  if (line.lnUnchecked !== 0) {
    reasons.push(
      isCount(line.lnUnchecked)
        ? `미조회 ${line.lnUnchecked}`
        : "미조회 UNKNOWN",
    );
  }
  if (line.lnConfirmed !== 0) {
    reasons.push(
      isCount(line.lnConfirmed) ? `확인 ${line.lnConfirmed}` : "확인 UNKNOWN",
    );
  }
  if (!Array.isArray(line.collectorFails)) {
    reasons.push("수집 실패 UNKNOWN");
  } else if (line.collectorFails.length > 0) {
    reasons.push(`수집 실패(${line.collectorFails.join("·")})`);
  }
  const gaps = line.coverageGaps;
  if (!gaps || typeof gaps !== "object" || !isCount(gaps.count)) {
    reasons.push("관측 공백 UNKNOWN");
  } else if (gaps.count > 0) {
    reasons.push(`관측 공백 ${gaps.count}구간`);
  }
  reasons.push(...permissionBreakReasons(line));
  reasons.push(...githubBreakReasons(line));
  return reasons;
}

function groupDailyLinesByDay(lines) {
  const byDay = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    if (!l || l.schema !== DAILY_SCHEMA || !DAY_RE.test(String(l.day))) {
      continue;
    }
    byDay.set(l.day, [...(byDay.get(l.day) ?? []), l]);
  }
  return byDay;
}

// 그날 줄들 -> 끊김 사유(없으면 []). 줄 없는 날 · 같은 날 줄이 둘 = 끊김.
function breakReasonsForDay(entries) {
  if (!entries) return ["줄 없음"];
  if (entries.length > 1) return [`줄 중복 ${entries.length}`];
  return dailyBreakReasons(entries[0]);
}

// 연속 확인-0 일수(읽는 쪽 · 순수 함수 · 문턱 0). 어제부터 거꾸로, 날마다 끊김 사유 0(dailyBreakReasons)인 날만 센다 =
//   미조회 0 ∧ 확인 0 ∧ 수집 실패 [] ∧ 관측 공백 0 ∧ 권한 사유 0(권한 확인창 사람 답 · 권한 판정 불가가 0 이 아니거나 UNKNOWN 이거나 «칸 없음») ∧
//   GitHub 사유 0(GitHub 사람 손이 0 이 아니거나 UNKNOWN 이거나 «칸 없음» · 빈틈 사유 병기).
// 줄 없는 날 · 같은 날 줄이 둘인 날 = 끊김. 칸이 아예 없는 줄(권한 두 칸 · GitHub 칸)도 «센 날» 이 아니라 끊김이다(P2c · 모르는 날을 0 으로 접지 않는다).
// 오늘(미마감)은 세지 않는다(어제부터 시작).
export function computeConfirmedZeroStreak({ lines, nowMs }) {
  const byDay = groupDailyLinesByDay(lines);
  let day = addKstDays(kstDayOf(nowMs), -1);
  let days = 0;
  let uncountedRangeCount = null;
  for (;;) {
    const entries = byDay.get(day);
    const reasons = breakReasonsForDay(entries);
    if (reasons.length > 0) {
      return {
        known: true,
        days,
        lastBreak: { day, reasons },
        uncountedRangeCount,
      };
    }
    if (days === 0) {
      // 읽는 쪽은 옛 칸 이름(uncountedRanges)과 새 칸 이름(uncountedExampleIds) 둘 다 받는다(덧붙이기 전용이라 옛 줄이 남는다).
      const ids = readUncountedExampleIds(entries[0]);
      uncountedRangeCount = ids ? ids.length : null;
    }
    days += 1;
    day = addKstDays(day, -1);
  }
}

// 보고 줄 -- «ㄴ=0 N일» 문면은 쓰지 않는다(표기 규율). 0 일이어도 끊긴 날짜·사유를 적는다.
export function renderConfirmedZeroStreakLine(streak) {
  const prefix = "연속 확인-0 일수: ";
  if (!streak || streak.known !== true) {
    return `${prefix}UNKNOWN(${streak?.reason ?? "사유 미상"})`;
  }
  const range =
    streak.days > 0 && Number.isInteger(streak.uncountedRangeCount)
      ? ` 미계수 범위 ${streak.uncountedRangeCount}개 동반 ·`
      : "";
  const brk = streak.lastBreak;
  return (
    `${prefix}${streak.days}일(부분 —${range} ` +
    `마지막 끊김 ${brk.day} ${brk.reasons.join(", ")})`
  );
}

// ---------------------------------------------------------------------------
// HYK-255-p2a-scope-1 -- 기계 계수 범위 기준(읽는 쪽 · 순수 함수 · 문턱 값은 «인자»). 일별 줄에서 어제부터 거꾸로, 날마다
//   끊김 사유 0(breakReasonsForDay -- 수집 실패 · 미조회 · 확인 · 공백 · 권한 사유 · GitHub 사유 · 줄 없음 · 줄 중복 = 끊김 · 권한 칸 · GitHub 칸이 아예 없는 줄(칸 없음)도 끊김) ∧
// 「일한 날」 인 날만 센다. 연속으로 센 날 수가 observationDays 이상이면 «충족», 아니면 «미충족».
// 끊기면 연속은 그 뒤 날부터 다시 센다(상태 0 -- 거꾸로 세는 계산이 이미 그 뜻). 오늘(미마감)은 세지 않는다.
//
// HYK-255-p2e-workday-2 (한용 확정 + 책임자 판정 #20261117-2026 ③ · #20261117-2104 ② 안 A) -- 「일한 날」 기준(기준 변경일 = 설정 criterionChangedOn):
//   종전 잠정 기준(그날 동시 배달 최대 ≥ minConcurrentTracks)은 폐기했다. 새 기준 =
//   ⓐ 그날 일별 줄의 `delivered`(정수) ≥ minDeliveredPerDay · `delivered` 를 못 읽음(null · 칸 없음 · 정수 아님) = 끊김(사유 «배달 값 없음»).
//      ⚠️ 값의 범위: 일별 줄 `delivered` 는 «달력일 개수» 가 아니라 «그날 마지막 회차 시각에서 거꾸로 24시간 창» 값이다(회차 창 = partial-count-report DEFAULT_WINDOW_HOURS · 일별 줄은 그날
//      마지막 회차 값으로 덮어쓴다 -- recordDailyTick). 그래서 문면은 «배달(24시간 창) n건 · 기준 K건» 으로 값의 범위를 그대로 적는다(「하루 배달」 이라 쓰지 않는다).
//   ⓑ 그날 마지막 회차 시각(`lastTickAtMs` · KST)이 lastTickCutoffKst(설정) 보다 이르면 끊김(사유 «마지막 회차가 자정 전에 끊김») -- 24시간 창이 달력일과 어긋나는 날을 끊긴 날로 센다.
//      `lastTickAtMs` 칸이 없거나 숫자가 아닌 옛 줄 = 이 규칙을 적용하지 않는다(새 칸을 만들지 않는다 · 모르는 시각을 «이른 시각» 으로 읽지 않는다 -- 정직 한계).
//   동시 배달 최대(`concurrentTracksMax`)는 계속 기록하되(쓰는 쪽 무변) 판정에는 쓰지 않는다. 지나간 날도 일별 줄에 이미 적힌 값으로 같은 기준에서 다시 센다(줄 · 원장 수정 0 · 순수 함수).
// ⚠️ 이 기준은 «기계로 센 범위» 의 기준일 뿐이다 -- 기계로 못 세는 개입은 이 줄 밖이고, «1-C 판정 자격» 줄은 이 계산이 직접 바꾸지 않는다(자격 줄 = computeQualification 이 이 결과를 읽어 정한다).
// 관측 일수 · 배달 문턱 · 마지막 회차 컷 · 기준 변경일의 값(7 · 4 · 23:30 · 2026-11-17)은 코드에 없다 -- 설정 파일에서 읽어 인자로 넘어온다(partial-count-report.mjs).
//
// HYK-255-skipday-scope-1 (한용 확정 · 전달 #20261123-1740 확정 1) -- 적은 날 건너뜀. 그날 사유를 «끊김 사유» 와 «적은 날 사유» 둘로 가른다:
//   적은 날 사유 = 배달(24시간 창)이 «정수» 이고 기준 K 미만(0 포함) 하나뿐 · 그 밖(줄 없음 · 줄 중복 · dailyBreakReasons 전부 · 배달 값 없음 · 마지막 회차 컷 미달) = 끊김 사유.
//   순서 = 끊김 사유 ≥ 1 이면 끊김(적은 날 사유도 함께 적는다) -> 아니고 적은 날 사유가 있으면 건너뜀(일한 날에도 끊김에도 더하지 않는다 · 설정 lowDayHandling 이 skip 일 때만)
//   -> 둘 다 없으면 셈(일한 날). 설정 lowDayHandling 이 break 면 적은 날 = 끊김(건너뜀 이전 동작). met = 일한 날 ≥ 관측 일수(건너뛴 날은 합산하지 않는다) ·
//   달력 기간 = 마지막 끊김 다음 날 ~ 어제(건너뛴 날 포함). 건너뜀 연속 상한은 두지 않는다(설계 (나)-6).
//   ⚠️ 건너뜀은 «그날 기계로 센 개입이 0» 임만 뜻한다 -- 기계로 못 세는 개입 부재의 증명도 «배달 기록이 조용히 고장 나 0 이 된 날» 의 구별도 아니다(줄 문면에 그 한계를 싣는다).
// ---------------------------------------------------------------------------

const MACHINE_SCOPE_LINE_PREFIX = "기계 계수 범위 기준: ";

// «HH:MM»(24시간 · 시 00-23 · 분 00-59) -> 그날 0시부터의 분(정수) | null. 설정 파일의 마지막 회차 컷을 읽는 한 곳(report 가 같은 함수로 검증한다).
export function parseKstClockMinutes(text) {
  if (typeof text !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// «YYYY-MM-DD» 이면서 실제 달력에 있는 날 -> true. 설정 파일의 기준 변경일 검증(report 가 같은 함수로 검증한다).
export function isCalendarDay(text) {
  if (typeof text !== "string" || !DAY_RE.test(text)) return false;
  const [y, mo, d] = text.split("-").map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  );
}

// 적은 날 처리 값(설정 lowDayHandling) -- skip = 건너뜀 · break = 끊김(건너뜀 이전 동작). 이 두 낱말만 코드가 안다(기본 날짜 · 판 번호는 설정에서만).
export const LOW_DAY_HANDLING = Object.freeze({ SKIP: "skip", BREAK: "break" });
const LOW_DAY_HANDLING_VALUES = new Set(Object.values(LOW_DAY_HANDLING));
export const isLowDayHandling = (v) => LOW_DAY_HANDLING_VALUES.has(v);

// 그날 줄들 -> 기계 계수 사유 목록 [{text, low}](없으면 []). low = true 가 «적은 날 사유»(배달 정수 < 기준 · 0 포함) 하나뿐이고 나머지는 전부 끊김 사유.
// 줄이 하나일 때만 배달 · 마지막 회차를 본다(줄 없음 · 줄 중복은 그 사유가 이미 끊김).
// 사유 순서 = 기존 사유 -> 배달 -> 마지막 회차. 사유 문면에 « — »(보고 줄 구분자)를 쓰지 않는다.
// HYK-255-night-rest-1 -- 세 번째 인자 restView(없으면 지금과 같다 = 옛 판과 같은 사유 · 같은 순서): 쉼으로 풀린 공백을 뺀 «남는 공백» 사유로 바꾸고,
// 그날 꼬리 간격이 쉼이면 «마지막 회차 컷» 사유도 뺀다(그날은 밤 정리 시각까지만 본다).
function baseBreakReasons(entries, restView) {
  return restView && entries?.length === 1
    ? restAdjustedBreakReasons(entries[0], restView)
    : breakReasonsForDay(entries);
}

function machineScopeDayReasons(entries, criteria, restView = null) {
  const reasons = baseBreakReasons(entries, restView).map((text) => ({
    text,
    low: false,
  }));
  if (!entries || entries.length !== 1) return reasons;
  const { minDeliveredPerDay, lastTickCutoffKst } = criteria;
  const delivered = entries[0].delivered;
  if (!isCount(delivered)) {
    reasons.push({ text: "배달 값 없음", low: false });
  } else if (delivered < minDeliveredPerDay) {
    reasons.push({
      text: `배달(24시간 창) ${delivered}건 < 기준 ${minDeliveredPerDay}건`,
      low: true,
    });
  }
  const lastTickAtMs = entries[0].lastTickAtMs;
  const cutoffMin = parseKstClockMinutes(lastTickCutoffKst);
  if (
    Number.isFinite(lastTickAtMs) &&
    cutoffMin !== null &&
    restView?.tailExplained !== true
  ) {
    const msOfKstDay =
      (((lastTickAtMs + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
    if (msOfKstDay < cutoffMin * 60 * 1000) {
      reasons.push({
        text: `마지막 회차가 자정 전에 끊김(마지막 회차 ${formatKst(lastTickAtMs).slice(11, 16)} < ${lastTickCutoffKst} KST)`,
        low: false,
      });
    }
  }
  return reasons;
}

// 그날 사유 목록 -> "break" | "skip" | "count". 끊김 사유가 하나라도 있으면 끊김(적은 날 사유보다 먼저 본다 -- 건너뛴 날의 개입이 끊김이 되는 길) ·
// 적은 날 사유뿐이면 설정이 skip 일 때만 건너뜀(break 면 끊김) · 사유 0 = 셈.
function classifyMachineScopeDay(reasons, lowDayHandling) {
  if (reasons.some((r) => !r.low)) return "break";
  if (reasons.length === 0) return "count";
  return lowDayHandling === LOW_DAY_HANDLING.SKIP ? "skip" : "break";
}

// ---------------------------------------------------------------------------
// HYK-255-night-rest-1 (한용 «1안» #20261220-1737 · 책임자 판정 2026-12-20 1920 §1~§5) -- «밤 정리 뒤 PC 가 잔 시간 = 쉬는 시간». 순수 함수들(I/O 0 · 시계 인자).
//   쉼 = 세 증거가 «모두» 맞물린 공백 하나(= 마지막 회차 → 다음 첫 회차 사이)뿐이다:
//     ⓐ 받는함 «밤 정리 끝» 표지(파일 이름 날짜 = 수정 날짜 · 같은 날 둘 이상이면 전부 남는다) -- 그 공백의 첫 절전 «전» 에 끝났고, «다 쓰지» 않았을 것
//        (다 씀 = 표지 뒤 ~ 그 공백의 마지막 절전 시작 사이에 배달이 있거나, 표지 뒤 ~ 첫 절전 시작 사이에 20분 넘는 절전이 있었다). 표지 창 = 공백 시작 날 0시부터 · 하루 «중간» 공백만 전날 0시부터.
//     ⓑ 전원 기록의 절전 구간(절전 진입 → 깨어남) -- 하나 이상
//     ⓒ 계수기 공백 가장자리 맞물림 -- 깨어 있던 토막(마지막 회차 → 첫 절전 · 깸 → 다음 절전 · 마지막 깸 → 다음 첫 회차)마다 ≤ 설정 분 값(합계가 아니다)
//   하나라도 없으면 그 공백은 지금처럼 끊김. 쉼은 «공백 사유(관측 공백)» 와 «마지막 회차 컷 사유» 만 푼다 -- 정리 뒤 ㄴ 사건(사람 손) · 수집기 실패 · 배달 값은 그대로 센다(판정 1920 §3 · §4).
//   하루 통째로 잔 날(일별 줄 없는 날이 쉼 공백 안에 든 날) = GitHub 24시간 창 구멍 0 일 때만 건너뜀(일한 날에도 끊김에도 더하지 않음) · 구멍이 있으면 끊김(판정 1920 §2).
//   쉼 입력(rest)이 없으면(설정 v3 · v4 끔) 이 블록은 아무것도 하지 않는다 -- 사유 · 보고 줄이 옛 판과 바이트 같다. 분 값 · 시작 날짜는 설정에서만 온다(코드에 글자 없음).
// ---------------------------------------------------------------------------

// 받는함 «밤 정리 끝» 표지 후보 -- 파일 이름에 이 낱말이 든 것만(이름 꼴이지 문턱이 아니다).
export const WRAP_UP_MARKER_KEYWORD = "밤 정리 끝";
const WRAP_UP_NAME_DAY_RE = /^(\d{4}-\d{2}-\d{2})-/;

// Windows 전원 기록 -- 절전 진입(Kernel-Power 42) · 깨어남(Power-Troubleshooter 1). 깨어남의 정본은 Power-Troubleshooter 1 이다(재개 107 은 기록 시점이 어긋난다).
export const POWER_EVENT = Object.freeze({
  SLEEP: Object.freeze({
    provider: "Microsoft-Windows-Kernel-Power",
    id: 42,
  }),
  WAKE: Object.freeze({
    provider: "Microsoft-Windows-Power-Troubleshooter",
    id: 1,
  }),
});

export const REST_CAUSE = Object.freeze({
  REST: "rest",
  UNREADABLE: "unreadable",
  BAD_INPUT: "bad-input",
  NO_SLEEP: "no-sleep",
  NO_MARKER: "no-marker",
  SLEEP_BEFORE_MARKER: "sleep-before-marker",
  MARKER_SPENT: "marker-spent",
  AWAKE_TOO_LONG: "awake-too-long",
});

function wrapUpMarkerOf(entry) {
  const name = typeof entry?.name === "string" ? entry.name : "";
  const atMs = entry?.mtimeMs;
  const m = WRAP_UP_NAME_DAY_RE.exec(name);
  if (!m || !name.includes(WRAP_UP_MARKER_KEYWORD)) return null;
  if (!Number.isFinite(atMs) || !isCalendarDay(m[1])) return null;
  // 이름 날짜 ≠ 수정 날짜(KST) = 무시(복사 · 이동 · 손질로 시각이 어긋난 파일을 표지로 믿지 않는다 · R14).
  return kstDayOf(atMs) === m[1] ? { day: m[1], atMs, name } : null;
}

// 받는함 파일 목록 [{name, mtimeMs}] -> 표지 [{day, atMs, name}](유효 표지 «전부» · 시각 오름차순 · 같은 시각이면 입력 순서 · 중복 제거 없음). 순수 함수.
// 같은 날 표지를 하나만 남기면 그날 밤 정리 표지가 같은 날 새벽 표지(자정 넘긴 정리)를 밀어내 새벽 잠이 끊김이 된다 -- 전부 남겨 잠마다 제 표지로 판정한다.
export function pickWrapUpMarkers(entries) {
  const markers = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const marker = wrapUpMarkerOf(entry);
    if (marker) markers.push(marker);
  }
  return markers.sort((a, b) => a.atMs - b.atMs);
}

const XML_EVENT_RE = /<Event[\s>][\s\S]*?<\/Event>/g;
const XML_PROVIDER_RE = /<Provider\b[^>]*?\bName\s*=\s*(["'])(.*?)\1/;
const XML_EVENT_ID_RE = /<EventID\b[^>]*>\s*(\d+)\s*<\/EventID>/;
const XML_TIME_RE = /<TimeCreated\b[^>]*?\bSystemTime\s*=\s*(["'])(.*?)\1/;

// wevtutil 의 SystemTime «2026-12-16T11:19:49.1234567Z»(소수 7자리) -> epoch ms. 소수는 3자리로 자른다. 못 읽으면 null.
function parseSystemTimeMs(text) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(
    String(text ?? ""),
  );
  if (!m) return null;
  const ms = Date.parse(`${m[1]}.${(m[2] ?? "").padEnd(3, "0").slice(0, 3)}Z`);
  return Number.isFinite(ms) ? ms : null;
}

function powerEventKind(provider, id) {
  if (provider === POWER_EVENT.SLEEP.provider && id === POWER_EVENT.SLEEP.id) {
    return "sleep";
  }
  if (provider === POWER_EVENT.WAKE.provider && id === POWER_EVENT.WAKE.id) {
    return "wake";
  }
  return null;
}

// wevtutil `/f:xml` 출력 -> {events: [{kind: "sleep"|"wake", atMs}](시각 오름차순), malformed}. 절전 · 깨어남이 아닌 사건은 건너뛴다(셈 0).
// 모양이 깨진 사건(시각 · Id · 공급자를 못 읽음)은 malformed 로 센다 -- 조용히 버리지 않는다. 순수 함수.
export function parseSleepEventsXml(xmlText) {
  const events = [];
  let malformed = 0;
  for (const block of String(xmlText ?? "").match(XML_EVENT_RE) ?? []) {
    const provider = XML_PROVIDER_RE.exec(block)?.[2] ?? null;
    const id = Number(XML_EVENT_ID_RE.exec(block)?.[1]);
    const atMs = parseSystemTimeMs(XML_TIME_RE.exec(block)?.[2]);
    if (provider === null || !Number.isInteger(id) || atMs === null) {
      malformed += 1;
      continue;
    }
    const kind = powerEventKind(provider, id);
    if (kind) events.push({ kind, atMs });
  }
  events.sort((a, b) => a.atMs - b.atMs);
  return { events, malformed };
}

// 절전 · 깨어남 사건 -> 절전 구간 [{startMs, endMs}] + 짝 없는 사건 수. 절전 진입 다음에 «깨어남» 이 와야 한 구간이다.
// 깨어남 없이 절전이 또 오면 앞 절전은 끝을 모르니 버린다(짝 없음) · 절전 없는 깨어남도 버린다 -- 끝을 모르는 잠을 쉼으로 세지 않는다. 순수 함수.
export function pairSleepIntervals(events) {
  const intervals = [];
  let unpaired = 0;
  let openAtMs = null;
  const sorted = [...(Array.isArray(events) ? events : [])]
    .filter((e) => Number.isFinite(e?.atMs))
    .sort((a, b) => a.atMs - b.atMs);
  for (const e of sorted) {
    if (e.kind === "sleep") {
      if (openAtMs !== null) unpaired += 1;
      openAtMs = e.atMs;
    } else if (e.kind === "wake" && openAtMs === null) {
      unpaired += 1;
    } else if (e.kind === "wake") {
      if (e.atMs > openAtMs)
        intervals.push({ startMs: openAtMs, endMs: e.atMs });
      else unpaired += 1;
      openAtMs = null;
    }
  }
  if (openAtMs !== null) unpaired += 1;
  return { intervals, unpaired };
}

// 공백 [fromMs, toMs] 안에 든 절전 구간(경계로 자른다 · 길이 0 은 버린다) 오름차순.
function clipSleepsTo(sleeps, fromMs, toMs) {
  return (Array.isArray(sleeps) ? sleeps : [])
    .filter((s) => Number.isFinite(s?.startMs) && Number.isFinite(s?.endMs))
    .map((s) => ({
      startMs: Math.max(s.startMs, fromMs),
      endMs: Math.min(s.endMs, toMs),
    }))
    .filter((s) => s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}

// 깨어 있던 토막 길이들 -- 마지막 회차 → 첫 절전 · 깸 → 다음 절전 · 마지막 깸 → 다음 첫 회차.
function awakeSegmentsMs(inside, fromMs, toMs) {
  const segments = [];
  let cursor = fromMs;
  for (const s of inside) {
    segments.push(s.startMs - cursor);
    cursor = s.endMs;
  }
  segments.push(toMs - cursor);
  return segments;
}

function restVerdict(rest, cause, extra = {}) {
  return { rest, cause, ...extra };
}

// 표지 «다 씀» -- (표지, 그 공백의 «마지막» 절전 시작] 사이에 배달이 있거나(배달 뒤에 다시 잔 것 · 마지막으로 깬 뒤 배달은 안 센다),
// (표지, «첫» 절전 시작] 사이에 20분 넘는 절전이 이미 있었다(그 표지의 밤은 지나갔다 · 마지막까지 넓히면 잠 → 깸 → 잠인 밤이 끊긴다).
function markerSpent({
  atMs,
  firstSleepStartMs,
  lastSleepStartMs,
  sleeps,
  deliveries,
}) {
  const delivered = deliveries.some((d) => d > atMs && d <= lastSleepStartMs);
  return (
    delivered ||
    (Array.isArray(sleeps) ? sleeps : []).some(
      (s) =>
        s?.endMs > atMs &&
        s.endMs <= firstSleepStartMs &&
        s.endMs - s.startMs > DAILY_COVERAGE_GAP_MS,
    )
  );
}

// 표지 ⓐ -- markerFromMs(표지 창 시작) ~ 첫 절전 시작 사이에 끝났고 «다 쓰지» 않은 표지가 있어야 한다(정리 «전» 절전 = 쉼 아님 · 며칠 전 표지로 오늘 잠을 쉼으로 세지 않는다).
// «다 씀» 의 배달 경계만 그 공백의 마지막 절전 시작이다(markerSpent).
function markerCauseOf({
  markers,
  markerFromMs,
  firstSleepStartMs,
  lastSleepStartMs,
  sleeps,
  deliveries,
}) {
  const inWindow = (Array.isArray(markers) ? markers : []).filter(
    (m) => Number.isFinite(m?.atMs) && m.atMs >= markerFromMs,
  );
  if (inWindow.length === 0) return REST_CAUSE.NO_MARKER;
  const before = inWindow.filter((m) => m.atMs <= firstSleepStartMs);
  if (before.length === 0) return REST_CAUSE.SLEEP_BEFORE_MARKER;
  const fresh = before.some(
    (m) =>
      !markerSpent({
        atMs: m.atMs,
        firstSleepStartMs,
        lastSleepStartMs,
        sleeps,
        deliveries,
      }),
  );
  return fresh ? null : REST_CAUSE.MARKER_SPENT;
}

// 쉼 판정(순수 함수 · 시계 인자) -- 공백 [fromMs(마지막 회차), toMs(다음 첫 회차)] 한 구간이 세 증거로 모두 맞물리면 {rest: true}.
//   markers = pickWrapUpMarkers 결과 · sleeps = pairSleepIntervals 의 intervals · maxAwakeMs = 깨어 있던 토막 한 개의 상한(설정 분 값 -> ms · 코드에 글자 없음).
export function judgeRestInterval({
  fromMs,
  toMs,
  markers,
  sleeps,
  maxAwakeMs,
  // 표지 창 시작(없으면 공백 시작 날 0시). 배달 시각 목록(epoch ms) -- 못 읽은 경우의 «판독 불가» 는 부르는 쪽(judgeRestFor)이 가른다.
  markerFromMs,
  deliveries = [],
}) {
  const valid =
    Number.isFinite(fromMs) &&
    Number.isFinite(toMs) &&
    toMs > fromMs &&
    Number.isFinite(maxAwakeMs) &&
    maxAwakeMs > 0;
  if (!valid) return restVerdict(false, REST_CAUSE.BAD_INPUT);
  const inside = clipSleepsTo(sleeps, fromMs, toMs);
  if (inside.length === 0) return restVerdict(false, REST_CAUSE.NO_SLEEP);
  const markerCause = markerCauseOf({
    markers,
    markerFromMs: markerFromMs ?? kstDayStartMs(kstDayOf(fromMs)),
    firstSleepStartMs: inside[0].startMs,
    lastSleepStartMs: inside[inside.length - 1].startMs,
    sleeps,
    deliveries,
  });
  if (markerCause) return restVerdict(false, markerCause);
  const segments = awakeSegmentsMs(inside, fromMs, toMs);
  const longest = Math.max(...segments);
  return longest > maxAwakeMs
    ? restVerdict(false, REST_CAUSE.AWAKE_TOO_LONG, {
        awakeSegmentsMs: segments,
      })
    : restVerdict(true, REST_CAUSE.REST, { awakeSegmentsMs: segments });
}

// 쉼 증거를 모을 시작 시각(저장소 밖 값 0 · 코드 글자 0) -- 시작 날짜 «앞» 마지막 줄의 마지막 회차가 속한 날 0시(그 줄이 없으면 시작 날짜 전날 0시).
// 시작 날짜 첫날의 여는 간격이 그 줄에서 시작하므로 그 앞 절전 · 표지는 필요 없다. 순수 함수.
export function restEvidenceSinceMs({ lines, fromDay }) {
  const before = (Array.isArray(lines) ? lines : [])
    .filter(
      (l) =>
        l?.schema === DAILY_SCHEMA &&
        DAY_RE.test(String(l.day)) &&
        l.day < fromDay &&
        Number.isFinite(l.lastTickAtMs),
    )
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  const last = before[before.length - 1];
  return last
    ? kstDayStartMs(kstDayOf(last.lastTickAtMs))
    : kstDayStartMs(addKstDays(fromDay, -1));
}

// 오늘 상태 -> 「다음 첫 회차」 경계 {firstTickAtMs, windowStartMs, githubKnown?} | null. 오늘 첫 회차가 이미 기록됐으면 그 값 · 이번 회차가 오늘 첫 회차(회차 0)면 지금과 지금 창 시작.
// 어제 줄(방금 마감)의 꼬리 간격과 잔 날의 GitHub 창 구멍을 잰다. 오늘 상태를 모르면 null(쉼 판정 불가 = 옛 규칙). 순수 함수.
// HYK-519-window-catchup-1 -- ⑴ rangeStartMs = 이번 회차가 따라잡은 그날 범위 시작 R(githubCatchUpPlan · 회차 0 에서만 읽는다 · 없으면 지금 - 창 = 옛 값)
//   ⑵ githubKnown: true = 오늘 GitHub 칸이 «수» (회차 > 0 이고 칸이 수일 때만 싣는다 · 회차 0 · 칸 null · 칸 없음 = 칸을 싣지 않는다 = 모름 -- 옛 모양 그대로).
export function restTodayBoundary({ state, nowMs, windowMs, rangeStartMs }) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(windowMs)) return null;
  if (!state || state.day !== kstDayOf(nowMs) || !isCount(state.ticks)) {
    return null;
  }
  if (state.ticks === 0) {
    return {
      firstTickAtMs: nowMs,
      windowStartMs: Number.isFinite(rangeStartMs)
        ? rangeStartMs
        : nowMs - windowMs,
    };
  }
  if (!Number.isFinite(state.firstTickAtMs)) return null;
  return {
    firstTickAtMs: state.firstTickAtMs,
    windowStartMs: Number.isFinite(state.firstWindowStartMs)
      ? state.firstWindowStartMs
      : state.firstTickAtMs - windowMs,
    ...(isCount(state[GITHUB_DAILY_KEY]) ? { githubKnown: true } : {}),
  };
}

// 계산용 쉼 문맥 -- rest 가 없으면 null(= 옛 판 그대로). 증거를 못 읽었으면(markers · sleeps null) 쉼 0 + 판독 불가 사유.
function buildRestContext(rest, byDay) {
  if (!rest || typeof rest !== "object") return null;
  const ev = rest.evidence ?? {};
  // 배달 시각 = 유한수만 든 배열일 때만 «읽음». 빠진 목록을 «배달 0» 으로 읽지 않는다(거짓 쉼 쪽).
  const deliveries =
    Array.isArray(ev.deliveries) && ev.deliveries.every(Number.isFinite)
      ? ev.deliveries
      : null;
  const unreadable = uniqueStrings(ev.unreadable);
  return {
    fromDay: rest.fromDay,
    maxAwakeMs: Number(rest.maxAwakeMinutes) * 60 * 1000,
    markers: Array.isArray(ev.markers) ? ev.markers : null,
    sleeps: Array.isArray(ev.sleeps) ? ev.sleeps : null,
    deliveries,
    unreadable:
      deliveries === null && unreadable.length === 0
        ? ["배달 시각 판독 불가"]
        : unreadable,
    today: rest.today ?? null,
    byDay,
    days: [...byDay.keys()].sort(),
  };
}

function judgeRestFor(ctx, fromMs, toMs, markerFromMs) {
  if (ctx.markers === null || ctx.sleeps === null || ctx.deliveries === null) {
    return restVerdict(false, REST_CAUSE.UNREADABLE);
  }
  return judgeRestInterval({
    fromMs,
    toMs,
    markers: ctx.markers,
    sleeps: ctx.sleeps,
    maxAwakeMs: ctx.maxAwakeMs,
    markerFromMs,
    deliveries: ctx.deliveries,
  });
}

// 이웃 줄(줄이 하나인 날만 · 줄 중복 날은 «쓸 수 없음» 이지 건너뛰어 더 먼 줄을 쓰지 않는다).
function neighborLineOf(ctx, day, direction) {
  const candidates = ctx.days.filter((d) =>
    direction < 0 ? d < day : d > day,
  );
  if (candidates.length === 0) return { exists: false, line: null };
  const nearest =
    direction < 0 ? candidates[candidates.length - 1] : candidates[0];
  const entries = ctx.byDay.get(nearest);
  return { exists: true, line: entries?.length === 1 ? entries[0] : null };
}

function prevLastTickOf(ctx, day) {
  const { line } = neighborLineOf(ctx, day, -1);
  return Number.isFinite(line?.lastTickAtMs) ? line.lastTickAtMs : null;
}

// 다음 첫 회차 경계 -- 다음 줄이 있으면 그 줄의 첫 회차 · 창 시작 · 없으면 오늘 상태(그날이 어제일 때). 못 쓰면 null.
// HYK-519-window-catchup-1 -- githubKnown = 깬 날의 GitHub 칸이 «수» 인가(줄 = 줄의 칸 · 오늘 = restTodayBoundary 가 싣는 표지). 잔 날 구멍 0 판정의 가드 재료.
function nextBoundaryOf(ctx, day) {
  const { exists, line } = neighborLineOf(ctx, day, 1);
  if (exists) {
    if (!Number.isFinite(line?.firstTickAtMs)) return null;
    return {
      firstTickAtMs: line.firstTickAtMs,
      windowStartMs: Number.isFinite(line.windowStartMs)
        ? line.windowStartMs
        : null,
      githubKnown: isCount(line[GITHUB_DAILY_KEY]),
    };
  }
  const today = ctx.today;
  if (!Number.isFinite(today?.firstTickAtMs)) return null;
  if (kstDayOf(today.firstTickAtMs) <= day) return null;
  return {
    firstTickAtMs: today.firstTickAtMs,
    windowStartMs: Number.isFinite(today.windowStartMs)
      ? today.windowStartMs
      : null,
    githubKnown: today.githubKnown === true,
  };
}

// 줄의 중간 공백 구간(읽기 검증) -> [[시작, 끝]] | [](= 재료 없음 · 옛 규칙 = 끊김 쪽). 하나라도 어긋나면 목록 전체를 버린다 · 던지지 않는다.
// 조건: 1 ~ 24개 · 원소마다 유한수 둘 · 간격 20분 초과 · 그날 첫 회차 이상 마지막 회차 이하 · 오름차순이고 안 겹침 · 줄의 공백 수 · ms 와 맞음.
function readMidGaps(line) {
  const list = line?.midGaps;
  if (!isMidGapPairList(list) || list.length > DAILY_MID_GAPS_CAP) return [];
  let floorMs = line.firstTickAtMs;
  let totalMs = 0;
  if (!Number.isFinite(floorMs) || !Number.isFinite(line.lastTickAtMs)) {
    return [];
  }
  for (const [fromMs, toMs] of list) {
    if (
      fromMs < floorMs ||
      toMs > line.lastTickAtMs ||
      toMs - fromMs <= DAILY_COVERAGE_GAP_MS
    ) {
      return [];
    }
    floorMs = toMs;
    totalMs += toMs - fromMs;
  }
  return remainingGapsConsistent(line.coverageGaps, list, totalMs) ? list : [];
}

// 중간 공백만 표지 창이 «공백 시작 날의 전날 0시» 부터다(자정을 넘겨 정리한 밤 -- 표지가 전날 저녁이다).
function midGapParts(ctx, line) {
  return readMidGaps(line).map(([fromMs, toMs]) => ({
    tail: false,
    ms: toMs - fromMs,
    verdict: judgeRestFor(
      ctx,
      fromMs,
      toMs,
      kstDayStartMs(addKstDays(kstDayOf(fromMs), -1)),
    ),
  }));
}

// 그날 줄의 «공백이 센 간격»(여는 간격 · 중간 공백 · 꼬리 간격) -- 20분 초과 간격만 공백으로 센다(rolloverDailyState 와 같은 기준). 간격마다 {ms: 그날 몫, verdict}.
function dayGapIntervals(ctx, day, line) {
  const dayStartMs = kstDayStartMs(day);
  const parts = [];
  const prevLast = prevLastTickOf(ctx, day);
  if (
    prevLast !== null &&
    Number.isFinite(line.firstTickAtMs) &&
    line.firstTickAtMs - prevLast > DAILY_COVERAGE_GAP_MS
  ) {
    parts.push({
      tail: false,
      ms: line.firstTickAtMs - dayStartMs,
      verdict: judgeRestFor(ctx, prevLast, line.firstTickAtMs),
    });
  }
  parts.push(...midGapParts(ctx, line));
  const next = nextBoundaryOf(ctx, day);
  if (
    next &&
    Number.isFinite(line.lastTickAtMs) &&
    next.firstTickAtMs - line.lastTickAtMs > DAILY_COVERAGE_GAP_MS
  ) {
    parts.push({
      tail: true,
      ms: dayStartMs + DAY_MS - line.lastTickAtMs,
      verdict: judgeRestFor(ctx, line.lastTickAtMs, next.firstTickAtMs),
    });
  }
  return parts;
}

// 그날 줄의 쉼 풀이 -> {explainedCount, explainedMs, tailExplained, notes} | null(손댈 것 없음 · 줄 모양을 못 믿음).
// 쉼으로 푼 간격의 «그날 몫» 을 줄의 공백 합계에서 뺐을 때 남는 값이 앞뒤가 맞아야 한다(남는 구간 0 ⇔ 남는 ms 0) -- 안 맞으면 «아무것도 풀지 않는다»(보수).
function remainingGapsConsistent(gaps, resolved, explainedMs) {
  const remainingCount = gaps.count - resolved.length;
  const remainingMs = gaps.totalMs - explainedMs;
  return (
    remainingCount >= 0 &&
    (remainingCount === 0 ? remainingMs === 0 : remainingMs > 0)
  );
}

function restViewOfLine(ctx, day, line) {
  const gaps = line?.coverageGaps;
  if (!gaps || !isCount(gaps.count) || !Number.isFinite(gaps.totalMs)) {
    return null;
  }
  const parts = dayGapIntervals(ctx, day, line);
  const resolved = parts.filter((p) => p.verdict.rest);
  const explainedMs = resolved.reduce((sum, p) => sum + p.ms, 0);
  const notes = [];
  const usable =
    resolved.length > 0 && remainingGapsConsistent(gaps, resolved, explainedMs);
  if (usable) notes.push(`쉼 ${resolved.length}구간 제외`);
  if (parts.some((p) => p.verdict.cause === REST_CAUSE.UNREADABLE)) {
    notes.push(`쉼 판정 불가 ${ctx.unreadable.join("·")}`.trim());
  }
  return {
    explainedCount: usable ? resolved.length : 0,
    explainedMs: usable ? explainedMs : 0,
    tailExplained: usable && resolved.some((p) => p.tail),
    notes,
  };
}

// 쉼으로 푼 공백을 뺀 끊김 사유(문면 · 순서는 breakReasonsForDay 그대로). 남는 공백 사유 뒤에 «(쉼 N구간 제외)» 를 덧붙인다.
function restAdjustedBreakReasons(line, view) {
  const gaps = line.coverageGaps;
  const remaining = isCount(gaps?.count) ? gaps.count - view.explainedCount : 0;
  const adjusted =
    view.explainedCount > 0
      ? {
          ...line,
          coverageGaps: {
            count: remaining,
            totalMs: gaps.totalMs - view.explainedMs,
          },
        }
      : line;
  const gapText = `관측 공백 ${remaining}구간`;
  const suffix = view.notes.length > 0 ? `(${view.notes.join(" · ")})` : "";
  return breakReasonsForDay([adjusted]).map((text) =>
    text === gapText && suffix !== "" ? `${text}${suffix}` : text,
  );
}

// «시간 분» 문면 -- 8시간 14분 59초 = «8시간 15분»(분 단위 반올림).
function formatHoleDuration(ms) {
  const minutes = Math.round(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}시간 ${minutes % 60}분` : `${minutes}분`;
}

// 줄 없는 날 -> 하루 통째로 잔 날 판정. 쉼 공백 안에 든 날이어야 한다(앞 줄 · 다음 첫 회차 둘 다 있고 그 사이가 세 증거로 맞물림).
// GitHub 창 구멍 = 다음 첫 회차의 창 시작 - 앞 줄의 마지막 회차(창 끝) -- 0 이하(구멍 없음)면 건너뜀 · 양수면 끊김 · 창 시작을 모르면 끊김.
// HYK-519-window-catchup-1 -- 가드: 구멍 0 으로 건너뛰려면 깬 날 GitHub 칸이 «수» 여야 한다(칸을 모르면 창 표기가 앞 회차를 덮었다고 적어도 목록이 실제로 덮었는지 모른다 -- 따라잡기 실패가
// 건너뜀으로 접히지 않는다). 칸을 모르면 기존 문면 «판독 불가» 로 끊는다(새 문면 0). 구멍 > 0 인 날은 칸과 무관하게 옛 문면 그대로.
// 증거가 안 맞으면 null(= 옛 규칙 «줄 없음»).
const holeUnreadable = () => ({
  reasons: [{ text: "잔 동안 GitHub 창 구멍 판독 불가", low: false }],
});
function sleptDayOutcome(ctx, day) {
  const prevLast = prevLastTickOf(ctx, day);
  const next = nextBoundaryOf(ctx, day);
  if (prevLast === null || !next) return null;
  if (!judgeRestFor(ctx, prevLast, next.firstTickAtMs).rest) return null;
  if (!Number.isFinite(next.windowStartMs)) return holeUnreadable();
  const holeMs = next.windowStartMs - prevLast;
  if (holeMs > 0) {
    return {
      reasons: [
        {
          text: `잔 동안 GitHub 창 구멍 ${formatHoleDuration(holeMs)}`,
          low: false,
        },
      ],
    };
  }
  if (next.githubKnown !== true) return holeUnreadable();
  return { reasons: [], slept: true };
}

// 그날 한 칸의 판정 재료 -> {reasons, slept?}. 쉼 문맥이 없거나 시작 날짜 «앞» 날이면 옛 규칙 그대로(되짚어 세기 없음 · 판정 1920 §5).
function scopeDayOutcome({ capped, byDay, day, criteria, ctx }) {
  if (capped) return { reasons: [{ text: "줄 없음", low: false }] };
  const entries = byDay.get(day);
  if (!ctx || day < ctx.fromDay) {
    return { reasons: machineScopeDayReasons(entries, criteria) };
  }
  if (!entries) {
    return (
      sleptDayOutcome(ctx, day) ?? {
        reasons: machineScopeDayReasons(entries, criteria),
      }
    );
  }
  const view =
    entries.length === 1 ? restViewOfLine(ctx, day, entries[0]) : null;
  return { reasons: machineScopeDayReasons(entries, criteria, view) };
}

export function computeMachineScope({
  lines,
  nowMs,
  observationDays,
  minDeliveredPerDay,
  lastTickCutoffKst,
  criterionChangedOn,
  // 기본 = break(건너뜀 이전 동작 · 모르면 보수 쪽). 보고 결선은 설정 값을 넘긴다(설정을 못 읽으면 이 함수까지 오지 않는다 = UNKNOWN).
  lowDayHandling = LOW_DAY_HANDLING.BREAK,
  lowDayHandlingChangedOn = null,
  // HYK-255-night-rest-1 -- 쉼 입력(없으면 null = 옛 판과 같다). {fromDay, maxAwakeMinutes, evidence: {markers, sleeps, deliveries, unreadable}, today}.
  rest = null,
}) {
  const byDay = groupDailyLinesByDay(lines);
  const toDay = addKstDays(kstDayOf(nowMs), -1);
  const criteria = { minDeliveredPerDay, lastTickCutoffKst };
  const ctx = buildRestContext(rest, byDay);
  let day = toDay;
  let days = 0;
  let skippedDays = 0;
  let sleptDays = 0;
  let fromDay = null;
  for (;;) {
    // 안전 상한: 줄 없는 날은 반드시 끊김이라 센 날 + 건너뛴 날이 줄 있는 날 수를 넘을 수 없다 -- 그 불변식이 깨져도 무한 루프가 되지 않는다.
    // (잔 날은 줄이 없는 날이지만 앞 줄이 있어야 서므로 이 상한과 어긋나지 않는다 · 앞 줄이 없어지는 날에서 반드시 끊긴다.)
    const outcome = scopeDayOutcome({
      capped: days + skippedDays > byDay.size,
      byDay,
      day,
      criteria,
      ctx,
    });
    const kind = outcome.slept
      ? "slept"
      : classifyMachineScopeDay(outcome.reasons, lowDayHandling);
    if (kind === "break") {
      return {
        known: true,
        met: days >= observationDays,
        days,
        skippedDays,
        // 달력 기간 = 마지막 끊김 다음 날 ~ 어제(일한 날 · 건너뛴 날 · 잔 날 모두 포함). 센 날 + 건너뛴 날 + 잔 날 0 = 기간 없음.
        fromDay,
        toDay: days + skippedDays + sleptDays > 0 ? toDay : null,
        observationDays,
        minDeliveredPerDay,
        lastTickCutoffKst,
        criterionChangedOn,
        lowDayHandling,
        lowDayHandlingChangedOn,
        lastBreak: { day, reasons: outcome.reasons.map((r) => r.text) },
        ...(ctx
          ? {
              sleptDays,
              rest: {
                on: true,
                fromDay: ctx.fromDay,
                maxAwakeMinutes: rest.maxAwakeMinutes,
                unreadable: ctx.unreadable,
              },
            }
          : {}),
      };
    }
    if (kind === "slept") sleptDays += 1;
    else if (kind === "skip") skippedDays += 1;
    else days += 1;
    fromDay = day;
    day = addKstDays(day, -1);
  }
}

// 건너뜀이 켜진 줄만 건너뛴 날 토막 · 건너뜀 날짜를 싣는다(break 면 건너뜀 이전 줄 모양).
const isSkipOn = (scope) => scope.lowDayHandling === LOW_DAY_HANDLING.SKIP;
// «기계 계수 범위 기준» 줄과 «1-C 판정 자격» 줄이 같이 쓰는 한계 문면 -- 건너뜀 회차 여부와 무관하게 늘 싣는다(모순 칸 미적용 · 판정 #20261123-1825 덧붙임).
const SILENT_ZERO_LIMIT_TEXT =
  "배달 기록이 조용히 고장 나 0 이 된 날은 쉬는 날과 구별되지 않는다";

function renderSkipSegment(scope) {
  return isSkipOn(scope)
    ? ` · 건너뛴 날 ${scope.skippedDays}일(배달 ${scope.minDeliveredPerDay}건 미만 · 끊김 사유 0 · 연속을 더하지도 끊지도 않음)`
    : "";
}

// HYK-255-night-rest-1 -- 쉼 규칙이 «켜진» 줄(scope.rest 가 있을 때만)에만 잔 날 · 규칙 토막을 싣는다. 꺼진 줄(v3 · v4 끔)은 옛 줄 모양 그대로.
function renderRestSegment(scope) {
  if (scope.rest?.on !== true) return "";
  const unreadable =
    scope.rest.unreadable.length > 0
      ? ` · 쉼 입력 판독 불가: ${scope.rest.unreadable.join("·")}`
      : "";
  return (
    ` · 잔 날 ${scope.sleptDays}일(하루 통째로 잔 날 · GitHub 창 구멍 0 일 때만 · 연속을 더하지도 끊지도 않음)` +
    ` · 밤 정리 뒤 쉼 규칙 켜짐(${scope.rest.fromDay}부터 · 받는함 표지 ∧ 전원 기록 절전 ∧ 깨어 있던 토막마다 ≤ ${scope.rest.maxAwakeMinutes}분 · 표지 뒤부터 마지막 절전 시작까지의 배달이나, 표지 뒤부터 첫 절전 시작까지 끝난 ${DAILY_COVERAGE_GAP_MS / 60000}분 넘는 절전이 있으면 그 표지는 다 씀 · 정리 뒤 사람 손 · 수집 실패는 그대로 셈)${unreadable}`
  );
}

function renderScopeTail(scope) {
  const skipNote = isSkipOn(scope) ? " · 건너뛴 날도 기계로 센 범위만" : "";
  const skipChange =
    isSkipOn(scope) && scope.lowDayHandlingChangedOn
      ? ` · 건너뜀 ${scope.lowDayHandlingChangedOn}`
      : "";
  return (
    `기계로 센 범위의 기준일 뿐 · 기계로 못 세는 개입 미포함${skipNote} · ${SILENT_ZERO_LIMIT_TEXT} · ` +
    `기준 변경 ${scope.criterionChangedOn}${skipChange}(지나간 날도 같은 기준으로 다시 셈)`
  );
}

// 보고 줄 -- «기계 계수 범위 기준: 충족|미충족 — 일한 날 N일 / 기준 M일(배달(24시간 창) ≥ K건 · 마지막 회차 ≥ HH:MM KST · 끊김 사유 0) · 건너뛴 날 S일(…) · 달력 기간 <첫날>~<끝날> · 마지막 끊김 … — … · 기준 변경 <날짜> · 건너뜀 <날짜>».
// 모르면(설정 · 일별 줄을 못 읽음) UNKNOWN(사유) -- 충족도 미충족도 아니다. 기준 숫자 · 날짜 범위는 계산이 쓴 값 그대로다.
export function renderMachineScopeLine(scope) {
  if (!scope || scope.known !== true) {
    return `${MACHINE_SCOPE_LINE_PREFIX}UNKNOWN(${scope?.reason ?? "사유 미상"})`;
  }
  const range =
    scope.days + (scope.skippedDays ?? 0) + (scope.sleptDays ?? 0) > 0
      ? `${scope.fromDay}~${scope.toDay}`
      : "없음";
  const brk = scope.lastBreak;
  return (
    `${MACHINE_SCOPE_LINE_PREFIX}${scope.met ? "충족" : "미충족"} — ` +
    `일한 날 ${scope.days}일 / 기준 ${scope.observationDays}일(배달(24시간 창) ≥ ${scope.minDeliveredPerDay}건 · 마지막 회차 ≥ ${scope.lastTickCutoffKst} KST · 끊김 사유 0)` +
    `${renderSkipSegment(scope)}${renderRestSegment(scope)} · 달력 기간 ${range} · 마지막 끊김 ${brk.day} ${brk.reasons.join(", ")} — ` +
    renderScopeTail(scope)
  );
}

// ---------------------------------------------------------------------------
// HYK-255-p2b-qual-1 (판정 2026-11-15 1804 ③ · 2026-11-16 1004) -- «1-C 판정 자격» 줄 계산(순수 함수 · I/O 0). 자격 «부분 있음» ⇔ P2a 기계 계수 범위 기준 «충족» ∧
// 종류 설정(partial-count-uncountable-kinds.json)을 읽어 종류가 1개 이상 있고 모든 종류의 처리 값이 아는 값. 아니면 «없음» -- HYK-255-p2d-nonecause-1(판정 2026-11-16 1804 상신 1)부터
// «없음» 줄은 머리와 꼬리 사이에 «실제 원인 1개» 를 적는다(원인 3종 · 고르는 곳 = 순수 함수 qualificationNoneCause 한 곳 · 렌더는 그 값만 문면으로).
// 종류 이름 · 수 · 처리는 코드에 없다 -- 설정에서 읽은 배열이 인자로 넘어온다(처리 값 세 낱말만 코드가 안다). 처리 방식은 분기가 아니라 값이라
// 뒤집히면 설정과 문면만 바뀐다. ⚠️ 이 줄은 «ㄴ=0» 판정도 1단계 «완료» 선언도 아니다(선언 = P6 · 한용) -- 값 범위 표기이고 «알려진» = 열린 집합(K 는 하한).
// HYK-255-skipday-scope-1 (확정 3 · 1-C Q-4 = 영구 부분 + 선언문에 범위 명시) -- «정의상 제외» 의 잠정 꼬리표를 뗐다(처리 값 = excluded-by-definition · 옛 …-provisional 은 모르는 값).
// 자격 «부분 있음» 회차에만 renderDeclarationScopeLines 가 범위 밖 종류를 설정의 쉬운 말(plain)로 싣는다.
// ---------------------------------------------------------------------------

// «없음» 줄의 머리 · 꼬리(뜻 무변). 옛 상수 줄(머리 — 꼬리) = ONE_C_QUALIFICATION_NONE_LINE -- 새 렌더는 쓰지 않고, 옛 보고서 · 상태 파일 호환(되읽기)과 시험의 «옛 문면» 기준으로만 남긴다.
const ONE_C_QUALIFICATION_NONE_HEAD = "1-C 판정 자격: 없음";
const ONE_C_QUALIFICATION_NONE_TAIL =
  "미계수 범위가 남아 있어 «ㄴ=0» 판정 불가";
export const ONE_C_QUALIFICATION_NONE_LINE = `${ONE_C_QUALIFICATION_NONE_HEAD} — ${ONE_C_QUALIFICATION_NONE_TAIL}`;
const ONE_C_QUALIFICATION_PREFIX = "1-C 판정 자격: ";

// «없음» 원인 3종(값) -- 기존 줄들의 어휘(«기계 계수 범위 기준» · «미충족» · «판독 불가» · «종류 설정 읽기 실패»)를 따른다.
export const QUALIFICATION_NONE_CAUSE = Object.freeze({
  SCOPE_UNMET: "scope-unmet",
  SCOPE_UNREADABLE: "scope-unreadable",
  KINDS_CONFIG: "kinds-config",
});
export const QUALIFICATION_NONE_CAUSE_TEXT = Object.freeze({
  [QUALIFICATION_NONE_CAUSE.SCOPE_UNMET]: "기계 계수 범위 기준 미충족",
  [QUALIFICATION_NONE_CAUSE.SCOPE_UNREADABLE]: "기계 계수 범위 기준 판독 불가",
  [QUALIFICATION_NONE_CAUSE.KINDS_CONFIG]: "못 세는 종류 설정 읽기 실패",
});
const isNoneCause = (v) => Object.hasOwn(QUALIFICATION_NONE_CAUSE_TEXT, v);
export const QUALIFICATION_DIAG_PREFIX = "종류 설정 진단: ";

export const UNCOUNTABLE_HANDLING = Object.freeze({
  PREVENTION_PROOF: "prevention-proof",
  PARTIAL_SCOPE: "partial-scope",
  EXCLUDED_BY_DEFINITION: "excluded-by-definition",
});
const UNCOUNTABLE_HANDLING_VALUES = new Set(
  Object.values(UNCOUNTABLE_HANDLING),
);
export const isUncountableHandling = (v) => UNCOUNTABLE_HANDLING_VALUES.has(v);

const countHandling = (kinds, h) =>
  kinds.filter((k) => k?.handling === h).length;

// «없음» 원인을 고르는 순수 함수 -- 이 한 곳만 «없음 여부 + 원인» 을 정한다(계산 · 렌더 · 보고 결선은 이 값을 받아 쓴다). 원인 없음(null) = «부분 있음».
// 순서 = 기준이 먼저: ① 기준을 모른다(결선이 기준을 안 넘김 · 설정 못 읽음 · 일별 줄 못 읽음 = known 아님) -> 판독 불가 ② 기준 known 인데 충족 아님 -> 미충족
// ③ 기준 충족인데 종류 설정을 못 쓴다(읽기 실패 · 빈 목록 · 모르는 처리 값이 섞여 a + b + c = K 를 못 지킴) -> 종류 설정 읽기 실패.
export function qualificationNoneCause({ machineScope, kinds } = {}) {
  if (machineScope?.known !== true) {
    return QUALIFICATION_NONE_CAUSE.SCOPE_UNREADABLE;
  }
  if (machineScope.met !== true) return QUALIFICATION_NONE_CAUSE.SCOPE_UNMET;
  if (!Array.isArray(kinds) || kinds.length === 0) {
    return QUALIFICATION_NONE_CAUSE.KINDS_CONFIG;
  }
  const known = Object.values(UNCOUNTABLE_HANDLING).reduce(
    (sum, h) => sum + countHandling(kinds, h),
    0,
  );
  return known === kinds.length ? null : QUALIFICATION_NONE_CAUSE.KINDS_CONFIG;
}

// {machineScope: computeMachineScope 결과, kinds: 설정 종류 배열 | null} -> {state:"none", cause} | {state:"partial", …값}.
export function computeQualification({ machineScope, kinds } = {}) {
  const cause = qualificationNoneCause({ machineScope, kinds });
  if (cause !== null) return { state: "none", cause };
  const preventionProof = countHandling(
    kinds,
    UNCOUNTABLE_HANDLING.PREVENTION_PROOF,
  );
  const partialScope = countHandling(kinds, UNCOUNTABLE_HANDLING.PARTIAL_SCOPE);
  const excluded = countHandling(
    kinds,
    UNCOUNTABLE_HANDLING.EXCLUDED_BY_DEFINITION,
  );
  return {
    state: "partial",
    days: machineScope.days,
    skippedDays: machineScope.skippedDays ?? 0,
    fromDay: machineScope.fromDay ?? null,
    toDay: machineScope.toDay ?? null,
    lowDayHandling: machineScope.lowDayHandling ?? LOW_DAY_HANDLING.BREAK,
    observationDays: machineScope.observationDays,
    minDeliveredPerDay: machineScope.minDeliveredPerDay,
    criterionChangedOn: machineScope.criterionChangedOn,
    // HYK-255-night-rest-1 -- 쉼 규칙이 켜진 범위 기준에서만 잔 날 수를 싣는다(꺼진 범위 기준 = 옛 판과 같은 값 모양).
    ...(machineScope.rest?.on === true
      ? { sleptDays: machineScope.sleptDays ?? 0 }
      : {}),
    total: kinds.length,
    preventionProof,
    partialScope,
    excluded,
  };
}

// «없음» = 머리 — 원인 1개 — 꼬리(원인이 없거나 모르는 값이면 판독 불가로 -- 원인 없는 «없음» 렌더 0) · «부분 있음» = 값 범위 표기(긍정 문면 0 · «알려진» 낱말 필수).
// «부분 있음» 은 일한 날 · (건너뜀이 켜졌으면) 건너뛴 날 · 달력 기간을 함께 싣고 범위 밖이 영구 부분임을 적는다. «없음» 줄은 바이트 무변.
export function renderQualificationLine(qualification) {
  if (qualification?.state !== "partial") {
    const cause = isNoneCause(qualification?.cause)
      ? qualification.cause
      : QUALIFICATION_NONE_CAUSE.SCOPE_UNREADABLE;
    return `${ONE_C_QUALIFICATION_NONE_HEAD} — ${QUALIFICATION_NONE_CAUSE_TEXT[cause]} — ${ONE_C_QUALIFICATION_NONE_TAIL}`;
  }
  const q = qualification;
  const skipSegment = isSkipOn(q)
    ? ` · 건너뛴 날 ${q.skippedDays}일 · 달력 기간 ${q.fromDay}~${q.toDay}`
    : "";
  const sleptSegment = Number.isInteger(q.sleptDays)
    ? ` · 잔 날 ${q.sleptDays}일(쉼 규칙 · 달력 기간 ${q.fromDay}~${q.toDay})`
    : "";
  return (
    `${ONE_C_QUALIFICATION_PREFIX}부분 있음 — 기계 계수 범위 기준 충족(일한 날 ${q.days}일 / 기준 ${q.observationDays}일${skipSegment}${sleptSegment} · 배달(24시간 창) ≥ ${q.minDeliveredPerDay}건 · 기준 변경 ${q.criterionChangedOn}) · ` +
    `알려진 못 세는 종류 ${q.total} = 예방 증명 ${q.preventionProof} / 부분 범위 ${q.partialScope} / 정의상 제외 ${q.excluded} · 범위 밖은 영구 부분 · «ㄴ=0» 판정 아님`
  );
}

const plainRow = (k) => `${k.id} ${k.plain}`;

// «선언문 범위 시안» 절(보고서 끝 쪽 · 자격 «부분 있음» 회차에만 -- 그 밖 [] = 0줄). 종류 이름 · 수 · 쉬운 말은 전부 설정(kinds 행)에서 온다 -- 코드는 구조만 안다.
//   범위 밖(영구 부분) = handling 이 부분 범위인 행 · 정의상 개입이 아닌 것 = 정의상 제외 행(쉬운 말 + 한계 줄 plainLimit 바로 아래) · 예방 증명 행은 범위 안으로 들어온 것이라 범위 밖에 없다.
export function renderDeclarationScopeLines({ qualification, kinds } = {}) {
  if (qualification?.state !== "partial" || !Array.isArray(kinds)) return [];
  const rowsOf = (h) => kinds.filter((k) => k?.handling === h);
  const outside = rowsOf(UNCOUNTABLE_HANDLING.PARTIAL_SCOPE);
  const defined = rowsOf(UNCOUNTABLE_HANDLING.EXCLUDED_BY_DEFINITION);
  const proven = rowsOf(UNCOUNTABLE_HANDLING.PREVENTION_PROOF);
  const skipNote = isSkipOn(qualification)
    ? ` · 건너뛴 날 ${qualification.skippedDays}일(일이 적어 세지 않은 날 · 그날도 기계가 센 개입은 0)`
    : "";
  return [
    "선언문 범위 시안(종류 설정 파일에서 읽음 · 이 절을 선언 PR 본문에 그대로 옮긴다):",
    `- 기간: 달력 ${qualification.fromDay}~${qualification.toDay} · 일한 날 ${qualification.days}일${skipNote}`,
    `- 기계로 못 세는 알려진 종류 ${outside.length}개는 이 선언의 범위 밖이다(영구 부분). 목록에 없는 개입도 있을 수 있다(위 ${outside.length}개는 하한):`,
    ...outside.map((k) => `  · ${plainRow(k)}`),
    `- 정의상 개입이 아닌 것:${defined.length === 0 ? " 없음" : ""}`,
    ...defined.flatMap((k) => [`  · ${plainRow(k)}`, `    ${k.plainLimit}`]),
    `- 예방 증명이 선 종류(범위 안으로 들어옴): ${proven.length === 0 ? "없음" : proven.map(plainRow).join(" / ")}`,
  ];
}

const QUALIFICATION_LINE_RE = /^1-C 판정 자격: (부분 있음|없음)(?: — .*)?$/m;
const QUALIFICATION_DIAG_RE = /^종류 설정 진단: /m;

// 보고서 «텍스트» 에서 자격 줄을 다시 읽는다(reach-report 가 수집기를 다시 돌리지 않고 이미 쓰인 보고서를 읽는다) -- 렌더와 파서의 정본이 이 파일 한 곳.
// {state: "partial", line} | {state: "none"} | {state: "unreadable"}(종류 설정 진단 줄이 있는 회차 = 상태 변화 아님) | {state: "absent"}(줄 없음).
export function parseQualificationLine(reportText) {
  const text = typeof reportText === "string" ? reportText : "";
  const m = text.match(QUALIFICATION_LINE_RE);
  if (!m) return { state: "absent" };
  if (QUALIFICATION_DIAG_RE.test(text)) return { state: "unreadable" };
  return m[1] === "부분 있음"
    ? { state: "partial", line: m[0] }
    : { state: "none" };
}

// ---------------------------------------------------------------------------
// HYK-255-p5a-perm-1 (판정 2026-11-14 0105 ④ · P5 설계 (가)(다) P5a 행) -- ㄴ 유형 4 «권한 확인창 답» 분류 · 합산 ·
// 렌더 · 일별 새 칸 2. I/O 0(§2 원칙) -- 세션 jsonl 을 읽는 것은 wire(partial-count-report.mjs
// collectPermissionAnswers)의 몫이고, 이 절은 그 wire 가 «쓰는 칸만» 뽑아 넘긴 레코드를 센다.
//
// ⛔본문 무접촉: 이 절의 입력 레코드에는 대화 본문 칸(메시지 text · content · input · toolUseResult 값)이 없다 --
// {sessionKey, uid, toolUseId, atMs, cwd, rootName, entrypoint, version, hasDecision, decision{decision, source},
// toolName}. 출력(요약 · 렌더 · 일별 칸)도 건수 · 시각 · 도구 이름 · 판정 값 이름뿐이다.
//
// 분류 정본(설계 (가) 표 · 벤더 CLI 2.1.322 내장 설명): source ∈ {config, classifier, hook} = 자동 M ·
// {user_temporary, user_permanent, user_reject, user_abort} = 사람 답 N · {invalid_input,
// permission_updated_input_invalid, server_fallback_tombstone} = 기계 종료 W · 그 밖 모든 것(모르는 source ·
// source 없음 · 문자열 아님 · decision 이 accept/reject/cancelled 밖) = 모르는 값 U. N · W · U 가 ㄴ 분자다
// («애매하면 ㄴ» · 한용 확정 문면). 판정 칸 자체가 없는 tool_result = 판정 불가 K(하한). 판정 칸이 없는 세션 =
// 필드 없는 세션 S(수집 실패 · 그날 끊김).
// ---------------------------------------------------------------------------

// 판정 칸이 처음 생긴 Claude Code CLI 판(설계 §E2 · §E4). 이보다 낮거나 모르는 판의 «판정 없는 tool_result» 는
// K(하한)가 아니라 «측정 불가» 라 세션 단위 수집 실패(S)로 센다.
export const PERMISSION_MIN_VERSION = "2.1.322";

export const PERMISSION_CLASS = Object.freeze({
  AUTO: "M",
  HUMAN: "N",
  MACHINE_END: "W",
  UNKNOWN: "U",
});

const PERMISSION_AUTO_SOURCES = new Set(["config", "classifier", "hook"]);
const PERMISSION_HUMAN_SOURCES = new Set([
  "user_temporary",
  "user_permanent",
  "user_reject",
  "user_abort",
]);
const PERMISSION_MACHINE_END_SOURCES = new Set([
  "invalid_input",
  "permission_updated_input_invalid",
  "server_fallback_tombstone",
]);
const PERMISSION_DECISIONS = new Set(["accept", "reject", "cancelled"]);

// 판정 칸 {decision, source} -> M | N | W | U. 칸 모양이 틀리면 U(분자 쪽 -- 애매하면 ㄴ).
export function classifyPermissionDecision(permissionDecision) {
  const pd = permissionDecision;
  if (!pd || typeof pd !== "object" || Array.isArray(pd)) {
    return PERMISSION_CLASS.UNKNOWN;
  }
  if (typeof pd.source !== "string" || !PERMISSION_DECISIONS.has(pd.decision)) {
    return PERMISSION_CLASS.UNKNOWN;
  }
  if (PERMISSION_AUTO_SOURCES.has(pd.source)) return PERMISSION_CLASS.AUTO;
  if (PERMISSION_HUMAN_SOURCES.has(pd.source)) return PERMISSION_CLASS.HUMAN;
  if (PERMISSION_MACHINE_END_SOURCES.has(pd.source)) {
    return PERMISSION_CLASS.MACHINE_END;
  }
  return PERMISSION_CLASS.UNKNOWN;
}

function parseVersionTuple(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(
    typeof version === "string" ? version : "",
  );
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// «이 판의 CLI 는 tool_result 에 판정 칸을 적는다» -- 모르는 판 · 파싱 불가 판 = false(측정 불가 쪽).
export function isPermissionFieldVersion(version) {
  const have = parseVersionTuple(version);
  const min = parseVersionTuple(PERMISSION_MIN_VERSION);
  if (have === null || min === null) return false;
  for (let i = 0; i < 3; i++) {
    if (have[i] !== min[i]) return have[i] > min[i];
  }
  return true;
}

// ---- 좌석 범위 -- 가르는 열쇠 = 판정 줄의 cwd (폴더 이름은 한글이 «-» 로 뭉개져 못 쓴다 · 설계 §E5) ----

// 세션 뿌리의 «종류» -- 엔진 이름이 아니라 엔진 프로필(scripts/check/engine-profiles.json)의 칸 이름을 따른다:
// HOME = homeDirName 뿌리(대화형 본체 좌석 · ORCH · 통역이 앉는 곳) · TEAM = teamDirName 뿌리(워커 좌석).
// 이 파일에 엔진 이름 문자열을 새로 적지 않는다(engine-name-literal 기준선 · HYK-153).
export const PERMISSION_ROOT_KIND = Object.freeze({
  HOME: "home",
  TEAM: "team",
});

export const PERMISSION_SEAT = Object.freeze({
  ORCH: "ORCH",
  WORKER_HARNESS: "워커H",
  WORKER_OTHER: "워커E",
  WORKER_MAIN: "워커본체",
  INTERPRETER: "통역",
  UNCLASSIFIED: "미분류",
  OUT_OF_LANE: "레인밖",
});

const PERMISSION_LANE_SEATS = Object.freeze([
  PERMISSION_SEAT.ORCH,
  PERMISSION_SEAT.WORKER_HARNESS,
  PERMISSION_SEAT.WORKER_OTHER,
  PERMISSION_SEAT.WORKER_MAIN,
  PERMISSION_SEAT.INTERPRETER,
  PERMISSION_SEAT.UNCLASSIFIED,
]);

// 경로 비교용 정규형 -- 슬래시 통일 · 끝 슬래시 제거 · 소문자. 못 쓰는 값 = null.
export function normalizeSessionPath(p) {
  if (typeof p !== "string") return null;
  const n = p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return n === "" ? null : n;
}

// 부모 폴더(정규형). 통역 폴더 = 이미 있는 --outbox-dir 값의 부모 -- 새 CLI 인자 0 (설계 (다)).
export function parentDirOf(p) {
  const n = normalizeSessionPath(p);
  if (n === null) return null;
  const cut = n.lastIndexOf("/");
  return cut > 0 ? n.slice(0, cut) : null;
}

function isUnderPath(cwd, base) {
  return base !== null && (cwd === base || cwd.startsWith(`${base}/`));
}

// 좌석 경로 뿌리 -- 전부 홈 폴더에서 «파생» 한다(관제실 절대 경로 박기 0 · 설계 (가) 좌석 범위 표).
//   ORCH 자리 = <홈>/Documents/HARNESSENGINEERING (orca-adapter.mjs MAIN_REPO_PATH 와 같은 값 -- 시험이 대조한다)
//   워커 = <홈>/orca/workspaces/... (HARNESSENGINEERING 아래 = 하네스 워커 · 그 밖 = 다른 제품 워커)
//   통역 = outboxDir 의 부모 폴더(호출자가 넘긴 interpreterRoot)
export function deriveSeatRoots({ homeDir, interpreterRoot }) {
  const home = normalizeSessionPath(homeDir);
  return {
    main: home === null ? null : `${home}/documents/harnessengineering`,
    workspaces: home === null ? null : `${home}/orca/workspaces`,
    harnessWorkspaces:
      home === null ? null : `${home}/orca/workspaces/harnessengineering`,
    interpreter: normalizeSessionPath(interpreterRoot),
  };
}

// cwd + 어느 뿌리(.claude / .claude-team)의 세션인가 -> 좌석 종류. cwd 없음 = 미분류(애매하면 ㄴ · 제외 아님).
// 레인 밖은 «.claude 쪽에서 어디에도 안 맞는 cwd» 뿐이다 -- .claude-team 의 안 맞는 cwd 는 미분류(포함).
export function classifySessionSeat({ cwd, rootName, roots }) {
  const c = normalizeSessionPath(cwd);
  if (c === null) return PERMISSION_SEAT.UNCLASSIFIED;
  if (isUnderPath(c, roots.interpreter)) return PERMISSION_SEAT.INTERPRETER;
  if (isUnderPath(c, roots.main)) {
    return rootName === PERMISSION_ROOT_KIND.HOME
      ? PERMISSION_SEAT.ORCH
      : PERMISSION_SEAT.WORKER_MAIN;
  }
  if (isUnderPath(c, roots.harnessWorkspaces)) {
    return PERMISSION_SEAT.WORKER_HARNESS;
  }
  if (isUnderPath(c, roots.workspaces)) return PERMISSION_SEAT.WORKER_OTHER;
  return rootName === PERMISSION_ROOT_KIND.TEAM
    ? PERMISSION_SEAT.UNCLASSIFIED
    : PERMISSION_SEAT.OUT_OF_LANE;
}

// ---- 요약 -- 레코드(쓰는 칸만) -> 건수 --------------------------------------------------

// 값 이름 칸(source · 도구 이름)에 «이름처럼 생긴 것» 만 싣는다 -- 형식 밖 문자열은 그대로 옮기지 않는다(본문 유입 차단).
function safeNameToken(value) {
  if (typeof value !== "string" || value === "") return "(없음)";
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(value) ? value : "(형식 밖)";
}

function newPermissionAccumulator() {
  return {
    human: 0,
    machineEnd: 0,
    unknownValue: 0,
    auto: 0,
    sdkAnswers: 0,
    duplicates: 0,
    undated: 0,
    undatedHuman: 0,
    sessions: new Map(),
    excludedSessions: new Set(),
    excludedHuman: 0,
    bySeat: Object.fromEntries(
      PERMISSION_LANE_SEATS.map((seat) => [seat, { human: 0, auto: 0 }]),
    ),
    byKstDay: {},
    humanEvents: [],
    humanEventIds: new Set(),
  };
}

// HYK-255-p1fix-2 (판정 0706) -- 사람 답 1건의 식별자 = 세션 식별자 + tool_use_id(없으면 줄 uuid · 그것도 없으면 시각).
// 같은 세션의 서로 다른 두 답은 tool_use_id 가 달라 다른 식별자다 · 다른 세션이 같은 tool_use_id 를 써도 세션이 달라 다르다.
// 값은 일별 상태 파일에만 모이고(일별 줄에는 건수만) 보고문에는 렌더하지 않는다.
export const DAILY_EVENT_PREFIX = Object.freeze({
  D1: "sha:",
  PERMISSION: "perm:",
  // HYK-255-p3-gh-1 -- GitHub 사람 손 조작 = 저장소 사건 목록의 사건 `id`.
  GITHUB: "gh:",
});

const firstFilledString = (...values) =>
  values.find((v) => typeof v === "string" && v !== "") ?? null;

function permissionEventId(record) {
  const session = firstFilledString(record.sessionKey) ?? "(세션 미상)";
  const own =
    firstFilledString(record.toolUseId, record.uid) ?? `@${record.atMs}`;
  return `${DAILY_EVENT_PREFIX.PERMISSION}${session}|${own}`;
}

const PERMISSION_HUMAN_FIELD = Object.freeze({
  [PERMISSION_CLASS.HUMAN]: "human",
  [PERMISSION_CLASS.MACHINE_END]: "machineEnd",
  [PERMISSION_CLASS.UNKNOWN]: "unknownValue",
});

// 판정 칸이 있는 레코드 1건을 센다(레인 안).
function addPermissionDecision(acc, record, seat, cls) {
  if (cls === PERMISSION_CLASS.AUTO) {
    acc.auto += 1;
    acc.bySeat[seat].auto += 1;
    return;
  }
  acc[PERMISSION_HUMAN_FIELD[cls]] += 1;
  acc.bySeat[seat].human += 1;
  if (record.entrypoint !== "cli") acc.sdkAnswers += 1;
  const day = kstDayOf(record.atMs);
  acc.byKstDay[day] = (acc.byKstDay[day] ?? 0) + 1;
  acc.humanEventIds.add(permissionEventId(record));
  acc.humanEvents.push({
    atMs: record.atMs,
    seat,
    source: safeNameToken(record.decision?.source),
    toolName: safeNameToken(record.toolName),
  });
}

function addPermissionLaneRecord(acc, record, seat) {
  const key =
    typeof record.sessionKey === "string" ? record.sessionKey : "(세션 미상)";
  const session = acc.sessions.get(key) ?? {
    withDecision: 0,
    noDecisionNew: 0,
    noDecisionOld: 0,
    errorEnded: 0,
  };
  acc.sessions.set(key, session);
  if (record.hasDecision === true) {
    session.withDecision += 1;
    addPermissionDecision(
      acc,
      record,
      seat,
      classifyPermissionDecision(record.decision),
    );
    return;
  }
  if (!isPermissionFieldVersion(record.version)) {
    session.noDecisionOld += 1;
    return;
  }
  // HYK-255-p5a-errsplit-1 (판정 1306 ④ (가)) -- 판정 칸이 없는데 도구 결과의 오류 표시 칸이 «참(true)» 인 것 = 권한창이 뜨기
  // 전에 기계가 끝낸 것으로 보고 K 에서 떼어 따로 센다. 참이 아닌 모든 것(없음 · false · 다른 값)은 K 로 남는다(애매하면 K).
  if (record.isError === true) session.errorEnded += 1;
  else session.noDecisionNew += 1;
}

function addPermissionExcludedRecord(acc, record) {
  acc.excludedSessions.add(
    typeof record.sessionKey === "string" ? record.sessionKey : "(세션 미상)",
  );
  if (
    record.hasDecision === true &&
    classifyPermissionDecision(record.decision) !== PERMISSION_CLASS.AUTO
  ) {
    acc.excludedHuman += 1;
  }
}

// 이어받기(resume)는 앞 대화 줄을 새 파일에 다시 적을 수 있다 -- 줄 uuid + tool_use_id 가 같으면 한 건이다.
function permissionRecordKey(record) {
  if (typeof record.uid !== "string" || record.uid === "") return null;
  return `${record.uid}|${record.toolUseId ?? ""}`;
}

function isDuplicatePermissionRecord(seen, record) {
  const key = permissionRecordKey(record);
  if (key === null) return false;
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}

// 세션 단위 마감 -- 구판 줄(판정 칸 없던 판)이 섞인 세션 · 새 판인데 판정 칸이 한 줄도 없고 «오류 아닌» 판정 없음이 있는
// 세션 = S(수집 실패). 그 밖 세션의 판정 없는 tool_result 는 오류 표시 참 = errorEnded(끊김 아님 · 감사용) · 나머지 = K(하한).
// 새 판 세션의 도구 결과가 «전부» 오류 참이면 판정 0 이어도 S 가 아니다(판정 1306 ④ (나)).
function finalizePermissionSessions(acc) {
  let fieldMissingSessions = 0;
  let undecided = 0;
  let errorEnded = 0;
  for (const s of acc.sessions.values()) {
    if (s.noDecisionOld > 0 || (s.withDecision === 0 && s.noDecisionNew > 0)) {
      fieldMissingSessions += 1;
    } else {
      undecided += s.noDecisionNew;
      errorEnded += s.errorEnded;
    }
  }
  return { fieldMissingSessions, undecided, errorEnded };
}

// 시각 불명 줄 중 «판정 칸이 있고 사람 답 계열(자동이 아닌 것)» -- 날짜를 모르니 일별 칸 · 합계에는 못 넣고 하한 토막으로만
// 센다(판정 1306 ④ (다)). 레인 밖 · 이어받기 중복은 시각이 있는 줄과 같은 규칙으로 뺀다.
// HYK-255-p5a-errsplit-2 (상신 1614 A · 검토 1R P2-1) -- 이 함수는 «시각 있는 줄을 전부 처리한 뒤» 두 번째 패스에서만 부른다:
// 같은 uuid + tool_use_id 의 시각 있는 줄이 이미 장부(seen)에 있으면 시각 불명 사본이 빠지므로 입력 순서와 무관하게 시각 있는 쪽이
// 이긴다. datedKeys = 첫 패스가 끝난 시점의 장부 사본 -- 시각 있는 줄과 겹쳐 빠진 사본만 중복 칸(acc.duplicates)에 센다
// (시각 불명끼리의 중복은 1R 처럼 중복 칸에 세지 않는다).
function addUndatedHumanRecord(acc, seen, datedKeys, record, roots) {
  if (
    record.hasDecision !== true ||
    classifyPermissionDecision(record.decision) === PERMISSION_CLASS.AUTO
  ) {
    return;
  }
  const seat = classifySessionSeat({
    cwd: record.cwd,
    rootName: record.rootName,
    roots,
  });
  if (seat === PERMISSION_SEAT.OUT_OF_LANE) return;
  if (isDuplicatePermissionRecord(seen, record)) {
    if (datedKeys.has(permissionRecordKey(record))) acc.duplicates += 1;
    return;
  }
  acc.undatedHuman += 1;
}

export function summarizePermissionRecords({
  records,
  windowStartMs,
  windowEndMs,
  roots,
}) {
  const acc = newPermissionAccumulator();
  const seen = new Set();
  const undatedRecords = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || !Number.isFinite(record.atMs)) {
      acc.undated += 1;
      if (record) undatedRecords.push(record); // 두 번째 패스로 미룬다(시각 있는 쪽이 이김)
      continue;
    }
    if (record.atMs < windowStartMs || record.atMs > windowEndMs) continue;
    if (isDuplicatePermissionRecord(seen, record)) {
      acc.duplicates += 1;
      continue;
    }
    const seat = classifySessionSeat({
      cwd: record.cwd,
      rootName: record.rootName,
      roots,
    });
    if (seat === PERMISSION_SEAT.OUT_OF_LANE) {
      addPermissionExcludedRecord(acc, record);
    } else {
      addPermissionLaneRecord(acc, record, seat);
    }
  }
  const datedKeys = new Set(seen);
  for (const record of undatedRecords) {
    addUndatedHumanRecord(acc, seen, datedKeys, record, roots);
  }
  const { fieldMissingSessions, undecided, errorEnded } =
    finalizePermissionSessions(acc);
  return {
    known: true,
    sessions: acc.sessions.size,
    human: acc.human,
    machineEnd: acc.machineEnd,
    unknownValue: acc.unknownValue,
    humanTotal: acc.human + acc.machineEnd + acc.unknownValue,
    auto: acc.auto,
    undecided,
    errorEndedNoDecision: errorEnded,
    fieldMissingSessions,
    sdkAnswers: acc.sdkAnswers,
    interpreterAnswers: acc.bySeat[PERMISSION_SEAT.INTERPRETER].human,
    bySeat: acc.bySeat,
    excluded: {
      sessions: acc.excludedSessions.size,
      human: acc.excludedHuman,
    },
    duplicates: acc.duplicates,
    undated: acc.undated,
    undatedHumanAnswers: acc.undatedHuman,
    byKstDay: acc.byKstDay,
    humanEvents: acc.humanEvents.sort((a, b) => a.atMs - b.atMs),
    humanEventIds: [...acc.humanEventIds],
  };
}

// ---- 합산 · 렌더 · 일별 칸 ------------------------------------------------------------

// ㄴ 분자에 더해지는 사람 답(N+W+U · 통역 · SDK 포함). 수집 실패 · 미결선 = 0(더하지 않는다 -- 실패는 gapPieces 가 알린다).
export function permissionHumanTotal(permissionAnswers) {
  return permissionAnswers?.known === true &&
    isCount(permissionAnswers.humanTotal)
    ? permissionAnswers.humanTotal
    : 0;
}

const readCount = (value) => (isCount(value) ? value : 0);

// 센 값이 실제보다 작을 수 있는 사유 토막(= 분자 «이상» 표기를 켜는 것). 미결선 = [].
export function permissionGapPieces(permissionAnswers) {
  if (permissionAnswers === undefined || permissionAnswers === null) return [];
  if (permissionAnswers.known !== true) return ["권한기록 수집 실패"];
  const p = permissionAnswers;
  const pieces = [];
  if (readCount(p.undecided) > 0) pieces.push(`판정 불가 ${p.undecided}`);
  if (readCount(p.fieldMissingSessions) > 0) {
    pieces.push(`권한기록 필드 없는 세션 ${p.fieldMissingSessions}`);
  }
  if (readCount(p.readFailures) > 0) {
    pieces.push(`권한기록 읽기 실패 ${p.readFailures}파일`);
  }
  // 시각 불명 사람 답 = 날짜를 몰라 분자에 못 더한 사람 답이 있다 -> «이상». (오류로 끝난 도구 결과는 끊김이 아니라 토막 아님.)
  if (readCount(p.undatedHumanAnswers) > 0) {
    pieces.push(`시각 불명 사람 답 ${p.undatedHumanAnswers}`);
  }
  return pieces;
}

// 오류로 끝난 도구 결과(판정 없음 · 끊김 아님) 문면 -- 보고 B 줄 · 진단 줄 · (이름 고정 · 판정 1407 ①).
const renderErrorEndedPiece = (n) =>
  `오류로 끝난 도구 결과 ${n}(판정 없음 · 끊김 아님)`;

const PERMISSION_LINE_PREFIX = "- 권한 확인창 사람 답(B · 세션 기록): ";

function seatHumanTotal(bySeat, seats) {
  return seats.reduce((sum, seat) => sum + readCount(bySeat?.[seat]?.human), 0);
}

// ㄴ 절 B 줄 -- «확인 N건[ 이상](통역 · SDK · 판정 불가 · 레인 밖 제외)» + 좌석별 + 자동 건수. 미결선 = null.
// 수집 실패는 bare 0 이 아니라 «수집 실패(사유)».
export function renderPermissionAnswersLine(permissionAnswers) {
  if (permissionAnswers === undefined || permissionAnswers === null) {
    return null;
  }
  const p = permissionAnswers;
  if (p.known !== true) {
    return `${PERMISSION_LINE_PREFIX}수집 실패(${p.reason ?? "사유 미상"}) — ㄴ 확인 건수에 미반영`;
  }
  const lower = permissionGapPieces(p).length > 0 ? " 이상" : "";
  const inner = [
    `통역 ${readCount(p.interpreterAnswers)}`,
    `SDK ${readCount(p.sdkAnswers)}`,
    `판정 불가 ${readCount(p.undecided)}`,
  ];
  if (readCount(p.errorEndedNoDecision) > 0) {
    inner.push(renderErrorEndedPiece(p.errorEndedNoDecision));
  }
  inner.push(
    `레인 밖 제외 ${readCount(p.excluded?.sessions)}(사람 답 ${readCount(p.excluded?.human)})`,
  );
  if (readCount(p.undatedHumanAnswers) > 0) {
    inner.push(`시각 불명 사람 답 ${p.undatedHumanAnswers}`);
  }
  if (readCount(p.fieldMissingSessions) > 0) {
    inner.push(`필드 없는 세션 ${p.fieldMissingSessions}`);
  }
  if (readCount(p.readFailures) > 0) {
    inner.push(`읽기 실패 ${p.readFailures}파일`);
  }
  const workers = seatHumanTotal(p.bySeat, [
    PERMISSION_SEAT.WORKER_HARNESS,
    PERMISSION_SEAT.WORKER_OTHER,
    PERMISSION_SEAT.WORKER_MAIN,
  ]);
  return (
    `${PERMISSION_LINE_PREFIX}확인 ${readCount(p.humanTotal)}건${lower}(${inner.join(" · ")})` +
    ` · ORCH ${seatHumanTotal(p.bySeat, [PERMISSION_SEAT.ORCH])} · 워커 ${workers}` +
    ` · 미분류 ${seatHumanTotal(p.bySeat, [PERMISSION_SEAT.UNCLASSIFIED])} · 자동 ${readCount(p.auto)}` +
    " — ㄴ 확인 건수에 포함 · 세션 기록 한정(다른 엔진 좌석 미포함)"
  );
}

const PERMISSION_EVENT_LIST_MAX = 5;

// «0 이면 안 적는» 보조 칸들(필드 없는 세션 · 읽기 실패 · 줄 파싱 실패 · 시각 불명 · 중복).
function permissionDetailExtraParts(p) {
  const extras = [
    ["errorEndedNoDecision", renderErrorEndedPiece],
    ["fieldMissingSessions", (n) => `필드 없는 세션 ${n}`],
    ["readFailures", (n) => `읽기 실패 ${n}파일`],
    ["parseFailures", (n) => `줄 파싱 실패 ${n}줄`],
    ["undated", (n) => `시각 불명 ${n}줄`],
    ["undatedHumanAnswers", (n) => `시각 불명 사람 답 ${n}`],
    ["duplicates", (n) => `중복 ${n}건 제외`],
  ];
  return extras
    .filter(([key]) => readCount(p[key]) > 0)
    .map(([key, render]) => render(p[key]));
}

// KST 일별 사람 답 + 사람 답 시각 · 도구 이름(최대 5건). 없으면 [].
function permissionDetailEventParts(p) {
  const parts = [];
  const days = Object.entries(p.byKstDay ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (days.length > 0) {
    parts.push(
      `KST 일별 사람 답 ${days.map(([day, n]) => `${day} ${n}`).join(" · ")}`,
    );
  }
  const events = Array.isArray(p.humanEvents) ? p.humanEvents : [];
  if (events.length > 0) {
    const shown = events
      .slice(0, PERMISSION_EVENT_LIST_MAX)
      .map(
        (e) => `${formatKst(e.atMs)} ${e.toolName}(${e.seat} · ${e.source})`,
      );
    const more =
      events.length > PERMISSION_EVENT_LIST_MAX
        ? ` 외 ${events.length - PERMISSION_EVENT_LIST_MAX}건`
        : "";
    parts.push(`사람 답 시각·도구 ${shown.join(" · ")}${more}`);
  }
  return parts;
}

// 관측 건강 «진단 줄» 문면 -- 건수 · KST 일별 · 사람 답 시각 · 도구 이름뿐(본문 0).
export function renderPermissionCollectorDetail(permissionAnswers) {
  const p = permissionAnswers;
  if (p?.known !== true) return p?.reason ?? "사유 미상";
  return [
    `세션 ${readCount(p.sessions)} · 파일 ${readCount(p.filesScanned)}`,
    `사람 답 ${readCount(p.humanTotal)}(사용자 ${readCount(p.human)} · 기계 종료 ${readCount(p.machineEnd)} · 모르는 값 ${readCount(p.unknownValue)})`,
    `자동 ${readCount(p.auto)} · 판정 불가 ${readCount(p.undecided)}`,
    ...permissionDetailExtraParts(p),
    ...permissionDetailEventParts(p),
  ].join(" · ");
}

// 일별 회차 값의 새 칸 2 -- permissionHumanAnswers(N+W+U · 통역 포함) · permissionUndecidable(K).
// 미결선(permissionAnswers 없음) = 칸을 «싣지 않는다»(옛 회차 값 모양). 수집 실패 = null 2개(0 이 아니다).
function pickPermissionColumns(permissionAnswers) {
  if (permissionAnswers === undefined || permissionAnswers === null) return {};
  if (permissionAnswers.known !== true) {
    return {
      permissionHumanAnswers: null,
      permissionUndecidable: null,
      permissionErrorEnded: null,
    };
  }
  const columns = {
    permissionHumanAnswers: isCount(permissionAnswers.humanTotal)
      ? permissionAnswers.humanTotal
      : null,
    permissionUndecidable: isCount(permissionAnswers.undecided)
      ? permissionAnswers.undecided
      : null,
  };
  // HYK-255-p5a-errsplit-1 -- 감사 칸(끊김 사유 아님). 수집 결과에 이 값이 없으면(옛 모양 입력) 싣지 않는다.
  if (Object.hasOwn(permissionAnswers, "errorEndedNoDecision")) {
    columns.permissionErrorEnded = isCount(
      permissionAnswers.errorEndedNoDecision,
    )
      ? permissionAnswers.errorEndedNoDecision
      : null;
  }
  return columns;
}

const PERMISSION_DAILY_KEYS = Object.freeze([
  "permissionHumanAnswers",
  "permissionUndecidable",
]);

// 감사 칸 -- 일별 줄에 싣되 연속 확인-0 일수의 끊김 사유에는 «쓰지 않는다»(permissionBreakReasons 는 PERMISSION_DAILY_KEYS 만 본다).
const PERMISSION_AUDIT_KEYS = Object.freeze(["permissionErrorEnded"]);

// 칸이 «있는» 객체(회차 값 · 상태)에서만 권한 칸을 뽑는다 -- 있되 모양이 틀리면 null(값 모름), 없으면 싣지 않는다.
function normalizePermissionColumns(source) {
  const out = {};
  for (const key of [...PERMISSION_DAILY_KEYS, ...PERMISSION_AUDIT_KEYS]) {
    if (Object.hasOwn(source, key)) {
      out[key] = isCount(source[key]) ? source[key] : null;
    }
  }
  return out;
}

// 연속 확인-0 끊김 사유(읽는 쪽) -- HYK-255-p2c-nofield-1(판정 2026-11-16 1404 ②): 권한 칸이 «아예 없는» 줄 = 그날을 «모른다» = 끊김
// (칸마다 사유 1개 `… 칸 없음`). 모르는 날을 센 날로 넘기지 않는다(옛 규칙 «칸 없는 줄 = 끊김 아님» 은 뒤집혔다).
// 칸이 있는데 값을 모르면(null · 모양 오류) `… UNKNOWN` · 값 > 0 이면 `… N` -- 칸 없음과 값 모름은 다른 사실이라 낱말을 합치지 않는다.
// 감사 칸(PERMISSION_AUDIT_KEYS)은 여기서 보지 않는다.
function permissionBreakReasons(line) {
  const reasons = [];
  const labels = {
    permissionHumanAnswers: "권한 확인창 사람 답",
    permissionUndecidable: "권한 판정 불가",
  };
  for (const key of PERMISSION_DAILY_KEYS) {
    if (!Object.hasOwn(line, key)) {
      reasons.push(`${labels[key]} 칸 없음`);
      continue;
    }
    if (!isCount(line[key])) reasons.push(`${labels[key]} UNKNOWN`);
    else if (line[key] > 0) reasons.push(`${labels[key]} ${line[key]}`);
  }
  return reasons;
}

// ---------------------------------------------------------------------------
// HYK-255-p3-gh-2 (판정 2026-11-14 1407 ④⑤ · P3 2R 원천 교체) -- ㄴ «GitHub 사람 손 조작» 분류 · 합산 · 렌더 · 일별 새 칸 1.
// I/O 0(§2 원칙) -- 저장소 목록을 부르는 것은 wire(partial-count-report.mjs collectGithubHumanActions)의 몫이고, 이 절은
// 그 wire 가 받아 넘긴 목록 항목 배열을 센다. (1R 은 저장소 사건 목록 /events 를 셌다 -- 그 목록은 공개 활동을 수십 시간 늦게 싣는다
// (책임자 실측 2026-11-14: 최신 사건이 지금보다 약 40시간 앞 · 병합 사건 누락)는 것이 드러나 창 안 0건이라는 거짓 0 이 나왔다. 2R 은 그 원천의
// 코드와 시험을 걷어내고 실시간 목록 3종으로 갈아 끼웠다.)
//
// 세는 종류 3 + 1(그 창 안 · 행위자 = 봇 목록에 «없는» 계정 = 사람 · 애매하면 ㄴ):
//   닫힌 PR 목록   -> 미병합 닫기 = merged_at 이 null 이고 closed_at 이 창 안. 목록에 «닫은 행위자» 칸이 없다(user.login = 작성자) ->
//                    봇 판별을 걸 수 없어 전부 사람 손으로 센다(애매하면 ㄴ · 한계 표기).
//   대화 댓글 목록 -> 댓글 = created_at 이 창 안 · user.login 이 봇 목록에 없음. PR · 이슈 구분 없이 둘 다 센다(issue_url 은 칸 확인만).
//   리뷰 줄 댓글 목록 -> 리뷰 줄 댓글 = 같은 규칙(pull_request_url 칸 확인).
//   변경 요청     -> ㄱ-4 가 이미 받은 PR 리뷰 응답의 state = CHANGES_REQUESTED(추가 조회 0). 그 응답이 없으면 «미수집» -- 0 이 아니다.
// 승인 · 병합 = 계획된 개입이라 세지 않는다. 모양이 어긋난 항목(칸 없음)은 0 이 아니라 «판정 불가 K». 못 부른 목록 = null(미조회 · 수집
// 실패 -- 0 이 아니다). 봇 목록은 wire 가 설정 파일에서 읽어 소문자 login 집합으로 넘긴다(이 파일에 이름 리터럴 0).
// 본문(body) 칸은 읽지 않는다.
// ---------------------------------------------------------------------------

const GITHUB_DAILY_KEY = "githubHumanActions";
const GITHUB_GAP_KEY = "githubHumanActionsGap";
export const GITHUB_LIST_KEYS = Object.freeze([
  "closedPrs",
  "issueComments",
  "reviewComments",
]);
// field = 회차 값의 종류 칸 · idPrefix = 사건 식별자 접두(목록 종류 · 일별 합집합이 목록끼리 섞이지 않게) · label = 사람이 읽는 목록 이름 ·
// urlField = 칸 확인만 하는 연결 칸.
const GITHUB_LIST_SPEC = Object.freeze({
  closedPrs: {
    field: "unmergedClose",
    idPrefix: "pr:",
    label: "닫힌 PR",
    cell: "미병합 닫기",
  },
  issueComments: {
    field: "comment",
    idPrefix: "ic:",
    label: "대화 댓글",
    cell: "댓글",
    urlField: "issue_url",
  },
  reviewComments: {
    field: "reviewComment",
    idPrefix: "rc:",
    label: "리뷰 줄 댓글",
    cell: "리뷰 줄 댓글",
    urlField: "pull_request_url",
  },
});
export const GITHUB_LIST_PAGE_SIZE = 100;
export const githubListLabel = (listKey) => GITHUB_LIST_SPEC[listKey].label;
// 일별 덮음 판정의 «끝 여유» -- 목록은 돌아가며 불려서(회차당 최대 2 · 한 목록은 많아야 세 회차에 한 번 빠진다) 그날 마지막 회차 «정각» 까지
// 덮는 날은 없다. 마지막 호출이 마지막 회차 -60분(= 공백 기준 20분 × 3 회차) 안이면 «그날 꼬리» 까지 덮은 것으로 본다. 꼬리에 생긴 사건은 다음 날
// 첫 호출의 24시간 창이 보고, 앞 줄이 세지 않은 사건이라 다음 날 줄이 센다(값을 잃지 않는다).
export const GITHUB_LIST_TAIL_SLACK_MS = 3 * DAILY_COVERAGE_GAP_MS;
const GITHUB_CHANGES_REQUESTED = "changes_requested";
const GITHUB_CR_ID_PREFIX = "cr:";

const isRecord = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function githubItemId(item) {
  const id = item.id;
  if (typeof id === "string" && id !== "") return id;
  return typeof id === "number" && Number.isFinite(id) ? String(id) : null;
}

const githubTimeMs = (value) =>
  typeof value === "string" ? Date.parse(value) : NaN;

const githubLoginOf = (item) =>
  isRecord(item.user) &&
  typeof item.user.login === "string" &&
  item.user.login !== ""
    ? item.user.login
    : null;

// 목록 응답 한 쪽이 창 시작까지 닿는가 -- 100건 미만(더 없음)이거나 정렬 끝 항목의 시각이 창 시작 이전(닫힌 PR = updated_at ·
// 댓글 둘 = created_at -- 둘 다 내림차순 요청). 끝 항목 시각을 못 읽으면 «덮음» 이라 말하지 않는다(미조회로 간다).
export function githubListCoversWindow(listKey, items, windowStartMs) {
  if (!Array.isArray(items)) return false;
  if (items.length < GITHUB_LIST_PAGE_SIZE) return true;
  const last = items[items.length - 1];
  const field = listKey === "closedPrs" ? "updated_at" : "created_at";
  const ms = isRecord(last) ? githubTimeMs(last[field]) : NaN;
  return Number.isFinite(ms) && ms < windowStartMs;
}

// 항목 하나 -> {id, atMs}(센다) | {skip: <tally 칸>}(그 칸에 센다) | {skip: null}(세지 않고 진단 칸도 없음). 창 밖은 판정 불가 판정보다 먼저다.
function judgeClosedPr(item, ctx) {
  if (!isRecord(item) || item.merged_at === undefined) {
    return { skip: "undecidable" };
  }
  if (item.merged_at !== null) {
    return typeof item.merged_at === "string"
      ? { skip: "mergedClosed" }
      : { skip: "undecidable" };
  }
  const atMs = githubTimeMs(item.closed_at);
  if (!Number.isFinite(atMs)) return { skip: "undecidable" };
  if (atMs < ctx.windowStartMs || atMs > ctx.windowEndMs) {
    return { skip: "outOfWindow" };
  }
  const id = githubItemId(item);
  return id === null ? { skip: "undecidable" } : { id, atMs };
}

function judgeComment(item, ctx, urlField) {
  if (!isRecord(item)) return { skip: "undecidable" };
  const atMs = githubTimeMs(item.created_at);
  if (!Number.isFinite(atMs)) return { skip: "undecidable" };
  if (atMs < ctx.windowStartMs || atMs > ctx.windowEndMs) {
    return { skip: "outOfWindow" };
  }
  const id = githubItemId(item);
  const login = githubLoginOf(item);
  const url = item[urlField];
  if (id === null || login === null || typeof url !== "string" || url === "") {
    return { skip: "undecidable" };
  }
  if (ctx.botLogins.has(login.toLowerCase())) return { skip: "botSkipped" };
  return { id, atMs };
}

function judgeGithubListItem(listKey, item, ctx) {
  return listKey === "closedPrs"
    ? judgeClosedPr(item, ctx)
    : judgeComment(item, ctx, GITHUB_LIST_SPEC[listKey].urlField);
}

// 목록 하나의 항목 배열 -> {count, scanned, botSkipped, outOfWindow, duplicates, undecidable, mergedClosed, events:[{id(접두 포함), atMs}]}.
export function summarizeGithubList({
  listKey,
  items,
  botLogins,
  windowStartMs,
  windowEndMs,
}) {
  const spec = GITHUB_LIST_SPEC[listKey];
  const tally = {
    count: 0,
    scanned: 0,
    botSkipped: 0,
    outOfWindow: 0,
    duplicates: 0,
    undecidable: 0,
    mergedClosed: 0,
  };
  const ctx = {
    botLogins: botLogins instanceof Set ? botLogins : new Set(),
    windowStartMs,
    windowEndMs,
  };
  const seen = new Set();
  const events = [];
  for (const item of Array.isArray(items) ? items : []) {
    tally.scanned += 1;
    const verdict = judgeGithubListItem(listKey, item, ctx);
    if (verdict.skip !== undefined) {
      if (verdict.skip !== null) tally[verdict.skip] += 1;
    } else if (seen.has(verdict.id)) {
      tally.duplicates += 1;
    } else {
      seen.add(verdict.id);
      events.push({ id: `${spec.idPrefix}${verdict.id}`, atMs: verdict.atMs });
      tally.count += 1;
    }
  }
  return { ...tally, events };
}

// ㄱ-4 가 이미 받은 PR 리뷰 응답들(추가 조회 0) -> {count, prs, events, fresh, carried}. count = 창 안 · 사람 · state CHANGES_REQUESTED
// (대소문자 무관) · 같은 리뷰 id 중복 1. prs = «이번 회차에» 읽은 PR 수(0 이면 이번 회차 수집은 «미수집» -- 0 건이 아니다). 응답 배열이 아닌 것은
// 건너뛴다.
// HYK-255-c1-approval-cache-2 (판정 #20261119-2020) -- carriedRecords = 이전 회차에 REST 응답으로 «확인» 해 캐시 항목에 적어 둔 양성 사건
// [{id, login, atMs}] (extractChangeRequestRecords 모양). 이번 회차 응답과 «같은 규칙»(창 안 · 사람 · 같은 id 중복 1)으로 세고, 이번 회차에
// 이미 센 id 는 «이번 회차 확인»(fresh)이 가져간다. 센 것만 carried — «없다»는 기록은 입력에 아예 없다(양성만 이월).
export function summarizeChangeRequests({
  reviewLists,
  carriedRecords,
  botLogins,
  windowStartMs,
  windowEndMs,
}) {
  const ctx = {
    bots: botLogins instanceof Set ? botLogins : new Set(),
    windowStartMs,
    windowEndMs,
  };
  const seen = new Set();
  const events = [];
  let prs = 0;
  const take = (hit) => {
    if (hit === null || seen.has(hit.id)) return false;
    seen.add(hit.id);
    events.push({ id: `${GITHUB_CR_ID_PREFIX}${hit.id}`, atMs: hit.atMs });
    return true;
  };
  for (const reviews of Array.isArray(reviewLists) ? reviewLists : []) {
    if (!Array.isArray(reviews)) continue;
    prs += 1;
    for (const review of reviews) take(readChangeRequest(review, ctx));
  }
  const fresh = events.length;
  for (const rec of Array.isArray(carriedRecords) ? carriedRecords : []) {
    take(countedChangeRequest(rec, ctx));
  }
  return {
    count: events.length,
    prs,
    events,
    fresh,
    carried: events.length - fresh,
  };
}

// 리뷰 하나 -> {id, login, atMs}(state CHANGES_REQUESTED · 식별자 · 작성자 · 제출 시각을 읽을 수 있음 -- 창 · 봇 판정 «전») | null.
function readChangeRequestRecord(review) {
  if (!isRecord(review)) return null;
  const state = typeof review.state === "string" ? review.state : "";
  const atMs = githubTimeMs(review.submitted_at);
  const login = githubLoginOf(review);
  const id = githubItemId(review);
  const readable =
    state.toLowerCase() === GITHUB_CHANGES_REQUESTED &&
    Number.isFinite(atMs) &&
    login !== null &&
    id !== null;
  return readable ? { id, login, atMs } : null;
}

// 기록 하나 -> {id, atMs}(센다: 창 안 · 사람) | null. 이번 회차 응답과 캐시 이월 기록이 같은 규칙을 쓴다.
function countedChangeRequest(rec, ctx) {
  if (
    !isRecord(rec) ||
    typeof rec.id !== "string" ||
    rec.id === "" ||
    typeof rec.login !== "string" ||
    rec.login === "" ||
    !Number.isFinite(rec.atMs)
  ) {
    return null;
  }
  const counted =
    rec.atMs >= ctx.windowStartMs &&
    rec.atMs <= ctx.windowEndMs &&
    !ctx.bots.has(rec.login.toLowerCase());
  return counted ? { id: rec.id, atMs: rec.atMs } : null;
}

function readChangeRequest(review, ctx) {
  return countedChangeRequest(readChangeRequestRecord(review), ctx);
}

// 리뷰 응답 배열들 -> 캐시 항목에 적을 양성 사건 기록 [{id, login, atMs}](state CHANGES_REQUESTED 인 것만 · 같은 id 중복 1 · 창 · 봇은
// «세는 때» 판정한다). «변경 요청이 없다» 는 이 함수가 돌려주지 못한다 -- 빈 배열은 «없다는 기록» 이 아니라 «양성 0건» 일 뿐이고
// 캐시는 그것을 항목에 적지 않는다(이월 0).
export function extractChangeRequestRecords(reviewLists) {
  const seen = new Set();
  const out = [];
  for (const reviews of Array.isArray(reviewLists) ? reviewLists : []) {
    if (!Array.isArray(reviews)) continue;
    for (const review of reviews) {
      const rec = readChangeRequestRecord(review);
      if (rec === null || seen.has(rec.id)) continue;
      seen.add(rec.id);
      out.push(rec);
    }
  }
  return out;
}

const GITHUB_SUM_KEYS = [
  "undecidable",
  "botSkipped",
  "outOfWindow",
  "duplicates",
  "scanned",
];

// 덮음 구간 -- 성공한 목록이 판정 불가 0 일 때만 [창 시작, 창 끝] (판정 불가가 있으면 센 값이 하한이라 덮었다고 말하지 않는다).
const githubListSpan = (summary, windowStartMs, windowEndMs) =>
  summary.undecidable > 0
    ? null
    : { startMs: windowStartMs, endMs: windowEndMs };

// 못 부른 목록(미조회 · 수집 실패)의 표기 칸.
const githubSkippedList = (result) => ({
  state: result?.state ?? "unchecked",
  reason: result?.reason ?? "",
});

// 변경 요청 칸들 -- 이번 회차에 읽은 PR 이 있거나 캐시 이월 양성 사건이 있을 때만 «수» · 둘 다 없으면 null(미수집 -- 0 아님 · 없다는 쪽은 이월하지
// 않는다). HYK-255-c1-approval-cache-2 -- Fresh = 이번 회차 확인 m · Carried = 이전 회차 확인 이월 n(캐시) · CacheSkipped = 캐시로 조회를 건너뛴 건수
// (캐시를 켠 회차만 수 · 아니면 null = 옛 문면).
function changeRequestColumns(changeRequests) {
  const cr = changeRequests ?? { count: 0, prs: 0, events: [] };
  const carried = isCount(cr.carried) ? cr.carried : 0;
  const known = cr.prs > 0 || carried > 0;
  return {
    changeRequest: known ? cr.count : null,
    changeRequestPrs: cr.prs,
    changeRequestFresh: isCount(cr.fresh) ? cr.fresh : cr.count,
    changeRequestCarried: carried,
    changeRequestCacheSkipped: isCount(cr.cacheSkipped)
      ? cr.cacheSkipped
      : null,
  };
}

// 목록 결과 3 + 변경 요청 -> 회차 값. listResults[key] = {state:"ok", summary} | {state:"unchecked"|"failed", reason}. 한 목록이라도 ok 여야
// 부른다(전부 못 불렀으면 wire 가 known:false 로 돌려준다). 못 부른 목록의 종류 칸 = null(0 아님) · 덮음 구간(listCover) = 성공 + 판정 불가 0 인
// 목록만 [창 시작, 창 끝] -- 일별 덮음 판정의 재료.
// HYK-519-window-catchup-1 -- listStartMs = 목록별 읽은 시작(githubCatchUpPlan · 없으면 모든 목록 = windowStartMs = 옛 값). 덮음 구간은 그 목록이 실제로 읽은 [시작, 끝] 이다.
export function assembleGithubHumanActions({
  listResults,
  changeRequests,
  windowStartMs,
  windowEndMs,
  listStartMs = null,
}) {
  const g = {
    known: true,
    comment: null,
    reviewComment: null,
    unmergedClose: null,
  };
  const sums = Object.fromEntries(GITHUB_SUM_KEYS.map((k) => [k, 0]));
  const lists = {};
  const listCover = {};
  const events = [];
  const uncheckedLists = [];
  const failedLists = [];
  for (const key of GITHUB_LIST_KEYS) {
    const r = listResults[key];
    if (r?.state === "ok") {
      const { events: listEvents, ...rest } = r.summary;
      g[GITHUB_LIST_SPEC[key].field] = rest.count;
      lists[key] = { state: "ok", ...rest };
      for (const k of GITHUB_SUM_KEYS) sums[k] += rest[k];
      events.push(...listEvents);
      listCover[key] = githubListSpan(
        rest,
        listStartMs?.[key] ?? windowStartMs,
        windowEndMs,
      );
    } else {
      lists[key] = githubSkippedList(r);
      listCover[key] = null;
      (r?.state === "failed" ? failedLists : uncheckedLists).push(key);
    }
  }
  const crColumns = changeRequestColumns(changeRequests);
  events.push(...(changeRequests?.events ?? []));
  const listTotal = GITHUB_LIST_KEYS.reduce(
    (sum, key) => sum + readCount(g[GITHUB_LIST_SPEC[key].field]),
    0,
  );
  return {
    ...g,
    ...crColumns,
    ...sums,
    humanTotal: listTotal + readCount(crColumns.changeRequest),
    humanEventIds: events.map((e) => e.id),
    humanEvents: events,
    lists,
    listCover,
    uncheckedLists,
    failedLists,
  };
}

// ㄴ 분자에 더해지는 사람 손 조작 수. 미조회 · 수집 실패 · 미결선 = 0(더하지 않는다 -- 사실은 gapPieces · 줄이 알린다).
export function githubHumanTotal(githubHumanActions) {
  return githubHumanActions?.known === true &&
    isCount(githubHumanActions.humanTotal)
    ? githubHumanActions.humanTotal
    : 0;
}

// 센 값이 실제보다 작을 수 있는 사유 토막(= 분자 «이상» 표기를 켜는 것). 미결선 = [].
//   수집 전체가 미조회 · 실패 = 한 토막 · 일부 목록만 못 부름 = «목록 N개 미조회» / «목록 N개 수집 실패» · 판정 불가 K · 아무것도 못 부른 목록이
//   없어도 변경 요청은 ㄱ-4 가 읽은 PR 한정이라 «일부 PR 한정» 토막이 남는다(분자가 정확한 수라고 말하지 않는다).
export function githubGapPieces(githubHumanActions) {
  const g = githubHumanActions;
  if (g === undefined || g === null) return [];
  if (g.known !== true) {
    return [
      g.unchecked === true
        ? "GitHub 사람 손 미조회"
        : "GitHub 사람 손 수집 실패",
    ];
  }
  const pieces = [];
  const unchecked = Array.isArray(g.uncheckedLists)
    ? g.uncheckedLists.length
    : 0;
  const failed = Array.isArray(g.failedLists) ? g.failedLists.length : 0;
  if (unchecked > 0) pieces.push(`GitHub 사람 손 목록 ${unchecked}개 미조회`);
  if (failed > 0) pieces.push(`GitHub 사람 손 목록 ${failed}개 수집 실패`);
  if (readCount(g.undecidable) > 0) {
    pieces.push(`GitHub 판정 불가 ${g.undecidable}`);
  }
  if (pieces.length === 0) pieces.push("GitHub 변경 요청 일부 PR 한정");
  return pieces;
}

// HYK-255-c1-approval-cache-3 (판정 #20261120-0148 · 검토 2R P2-1) -- ㄴ 머리 줄 하한 토막: 캐시로 조회를 건너뛴 건수 s ≥ 1 인 회차에만 «캐시로 조회 s건
// 건너뜀 · 새 변경 요청 미수집» 을 머리 줄 끝에 붙인다(분자 = 하한 -- 건너뛴 PR 에 나중에 생긴 변경 요청은 못 읽는다). s = 0 · 캐시를 안 켠 회차 · 사람 손
// 수집이 안 된 회차(known 아님)는 빈 배열 = 머리 줄 바이트 무변. 문면은 아래 «GitHub 사람 손» 줄의 표지(githubChangeRequestCell)와 같다.
export function githubCacheSkipGapPieces(githubHumanActions) {
  const g = githubHumanActions;
  if (g?.known !== true) return [];
  const skipped = g.changeRequestCacheSkipped;
  return isCount(skipped) && skipped > 0
    ? [`캐시로 조회 ${skipped}건 건너뜀 · 새 변경 요청 미수집`]
    : [];
}

const GITHUB_LINE_PREFIX = "- GitHub 사람 손 ";

// 종류 칸 하나의 표기 -- 센 목록 = 수 · 못 부른 목록 = «미조회(사유)» · «수집 실패(사유)»(0 아님).
function githubListCell(g, key) {
  const spec = GITHUB_LIST_SPEC[key];
  const list = g.lists?.[key];
  if (!isRecord(list) || list.state === "ok") {
    return String(readCount(g[spec.field]));
  }
  const kind = list.state === "failed" ? "수집 실패" : "미조회";
  return `${kind}(${list.reason || "사유 미상"})`;
}

// 변경 요청 표기 -- ㄱ-4 가 읽은 PR 이 있으면 «수(ㄱ-4 가 읽은 PR n건 한정)» · 없으면 «미수집(ㄱ-4 리뷰 응답 없음)» (0 아님).
// HYK-255-c1-approval-cache-2 -- ㄱ-4 판정 캐시를 켠 회차(changeRequestCacheSkipped 가 수)는 «이번 회차 확인 m건 · 이전 회차 확인 이월 n건(캐시)»
// 를 따로 적고, 캐시로 조회를 건너뛴 건이 있으면 «캐시로 조회 s건 건너뜀 · 새 변경 요청 미수집» 을 붙인다(건너뛴 조회의 새 변경 요청은 모른다 --
// 없다고 적지도, 이월하지도 않는다). 캐시를 안 켠 회차 · 이월도 건너뜀도 없는 회차는 옛 문면 그대로.
function githubChangeRequestCell(g) {
  const cacheOn = isCount(g.changeRequestCacheSkipped);
  const skipTail =
    cacheOn && g.changeRequestCacheSkipped > 0
      ? ` · 캐시로 조회 ${g.changeRequestCacheSkipped}건 건너뜀 · 새 변경 요청 미수집`
      : "";
  if (!isCount(g.changeRequest)) {
    return `미수집(ㄱ-4 리뷰 응답 없음${skipTail})`;
  }
  // 이월도 건너뜀도 없는 회차(캐시를 켰어도 이번 회차 응답만으로 센 값)는 옛 문면 그대로 -- 새 표기는 «캐시가 값에 닿은» 회차에만 붙는다.
  if (
    !cacheOn ||
    (skipTail === "" && readCount(g.changeRequestCarried) === 0)
  ) {
    return `${g.changeRequest}(ㄱ-4 가 읽은 PR ${readCount(g.changeRequestPrs)}건 한정)`;
  }
  return (
    `${g.changeRequest}(이번 회차 확인 ${readCount(g.changeRequestFresh)}건 · 이전 회차 확인 이월 ${readCount(g.changeRequestCarried)}건(캐시) · ` +
    `ㄱ-4 가 읽은 PR ${readCount(g.changeRequestPrs)}건 한정${skipTail})`
  );
}

// ㄴ 절 줄 -- «GitHub 사람 손 N건 이상(댓글 a · 리뷰 줄 댓글 b · 변경 요청 c · 미병합 닫기 d · 판정 불가 K)». 미결선 = null.
// 미조회 · 수집 실패는 bare 0 이 아니라 «미조회(사유)» · «수집 실패(사유)» -- 둘 다 «0 아님». 성공 회차도 «이상»: 변경 요청이 ㄱ-4 가
// 읽은 PR 한정이고 목록이 회차마다 돌아가며 불려 못 부른 목록이 있으므로 센 값은 하한이다.
export function renderGithubHumanActionsLine(githubHumanActions) {
  const g = githubHumanActions;
  if (g === undefined || g === null) return null;
  if (g.known !== true) {
    const kind = g.unchecked === true ? "미조회" : "수집 실패";
    return `${GITHUB_LINE_PREFIX}${kind}(${g.reason ?? "사유 미상"}) — ㄴ 확인 건수에 미반영 · 0 아님`;
  }
  return (
    `${GITHUB_LINE_PREFIX}${readCount(g.humanTotal)}건 이상(` +
    `댓글 ${githubListCell(g, "issueComments")} · 리뷰 줄 댓글 ${githubListCell(g, "reviewComments")} · ` +
    `변경 요청 ${githubChangeRequestCell(g)} · 미병합 닫기 ${githubListCell(g, "closedPrs")} · ` +
    `판정 불가 ${readCount(g.undecidable)})` +
    " — ㄴ 확인 건수에 포함 · 실시간 저장소 목록 3종(닫힌 PR · 대화 댓글 · 리뷰 줄 댓글)을 회차마다 돌아가며 회차 예산 안에서 조회 · " +
    "못 부른 목록 = 미조회(0 아님) · 닫은 행위자 칸 없음 -> 미병합 닫기는 전부 사람 손으로 셈 · 대화 댓글은 PR · 이슈 구분 없이 셈 · " +
    "변경 요청은 ㄱ-4 가 읽은 PR 한정(일별 칸에는 본 것만) · 승인 · 병합 · 웹 화면 행위 미포함"
  );
}

// 일별 회차 값의 새 칸 -- githubHumanActions(이 회차 사람 손 조작 수 | null · 칸의 «있음» 이 곧 결선 표지) + 목록별 덮음 구간(githubListCover) +
// 사건 시각 장부(githubItemAtMs). 미결선 = 칸을 «싣지 않는다». 미조회 · 수집 실패 = null · 덮음 없음(0 이 아니다). 일별 칸이 수인지는
// «그날 세 목록이 덮었는가» 가 정한다(recordDailyTick · 이 회차 값은 재료일 뿐).
function pickGithubColumns(githubHumanActions) {
  const g = githubHumanActions;
  if (g === undefined || g === null) return {};
  const known = g.known === true && isCount(g.humanTotal);
  return {
    [GITHUB_DAILY_KEY]: known ? g.humanTotal : null,
    githubListCover: known
      ? normalizeGithubCover(g.listCover)
      : normalizeGithubCover(null),
    githubItemAtMs: known ? githubItemMapOf(g.humanEvents) : {},
  };
}

// 덮음 구간 모양 -- {목록: {startMs, endMs} | null} 세 목록 모두. 모양이 틀린 칸 = null(덮음 없음).
function normalizeGithubCover(cover) {
  return Object.fromEntries(
    GITHUB_LIST_KEYS.map((key) => {
      const span = isRecord(cover) ? cover[key] : null;
      return [
        key,
        isRecord(span) &&
        Number.isFinite(span.startMs) &&
        Number.isFinite(span.endMs)
          ? { startMs: span.startMs, endMs: span.endMs }
          : null,
      ];
    }),
  );
}

// [{id, atMs}] -> {id: atMs}. 모양이 틀린 항목은 버린다(시각을 모르는 사건은 일별 범위에 안 든다).
function githubItemMapOf(events) {
  const out = {};
  for (const e of Array.isArray(events) ? events : []) {
    if (isRecord(e) && typeof e.id === "string" && Number.isFinite(e.atMs)) {
      out[e.id] = e.atMs;
    }
  }
  return out;
}

function normalizeGithubItemMap(map) {
  if (!isRecord(map)) return {};
  return Object.fromEntries(
    Object.entries(map).filter(([, ms]) => Number.isFinite(ms)),
  );
}

// 칸이 «있는» 객체(회차 값)에서만 새 칸을 뽑는다 -- 있되 모양이 틀리면 null(값 모름), 없으면 싣지 않는다.
function normalizeGithubColumn(source) {
  if (!Object.hasOwn(source, GITHUB_DAILY_KEY)) return {};
  return {
    [GITHUB_DAILY_KEY]: isCount(source[GITHUB_DAILY_KEY])
      ? source[GITHUB_DAILY_KEY]
      : null,
    githubListCover: normalizeGithubCover(source.githubListCover),
    githubItemAtMs: normalizeGithubItemMap(source.githubItemAtMs),
  };
}

// 상태의 새 칸 -- 칸이 있으면(recordDailyTick 이 그날 세 목록 덮음으로 판정해 적은 수 | null) 그대로 · null 이면 사유를 함께 싣는다.
// 칸 없는 상태 = {}.
function githubStateColumn(state) {
  if (!Object.hasOwn(state, GITHUB_DAILY_KEY)) return {};
  const column = {
    [GITHUB_DAILY_KEY]: isCount(state[GITHUB_DAILY_KEY])
      ? state[GITHUB_DAILY_KEY]
      : null,
  };
  if (
    column[GITHUB_DAILY_KEY] === null &&
    typeof state[GITHUB_GAP_KEY] === "string"
  ) {
    column[GITHUB_GAP_KEY] = state[GITHUB_GAP_KEY];
  }
  return column;
}

// 날짜 범위 -- 값이 세는 범위 = 줄의 창 표기(첫 회차의 창 시작 ~ 마지막 회차). 첫 회차 창 시작을 모르면 24시간 전으로 본다(마감 줄과 같은 대체).
function githubDayRange(state) {
  return {
    startMs: Number.isFinite(state.firstWindowStartMs)
      ? state.firstWindowStartMs
      : state.firstTickAtMs - DAY_MS,
    endMs: state.lastTickAtMs,
  };
}

// 구간 목록 합치기 -- 겹치거나 맞닿으면 하나로. [[s, e]] 오름차순.
function mergeGithubSpans(spans) {
  const sorted = spans
    .map(([s, e]) => [s, e])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// HYK-519-window-catchup-1 (책임자 판정 2026-12-21 1317 §3 · PM 설계 (나) 추천 «목록별 따라잡기») -- 24시간 넘게 잔 뒤 깬 첫 회차가 목록을 «마지막으로 덮인 끝» 부터 읽는다.
//   앞 날 일별 줄의 마지막 회차(lastLineTickAtMs)가 지금 - 창 보다 «앞» 이면(공백 > 창) 그날 범위 시작 R = 앞 줄 마지막 회차 - 꼬리 여유(60분 = 앞 줄이 덮었다고 본 꼬리)다.
//   목록 k 의 시작 = min(지금 - 창, R 을 품은 합친 덮음 구간의 끝 | 없으면 R). 마지막 끝은 상태 파일이 아니라 «일별 줄» 에서 읽는다 -- 이틀 넘게 잠들면 상태의 구간이 이어받기에서 지워져 R 로 떨어진다.
//   ⛔평일 무변: 공백 ≤ 창 이면 따라잡지 않는다 -- {rangeStartMs: 지금 - 창, listStartMs: null} = 옛 판 값 그대로(회차 > 0 은 상태 창 표기가 «첫 회차 - 창» 이면 같다).
//   덮지 못한 구간(한 쪽 100건 꽉 참 · 조회 실패 · 앞 줄 없음 · 깬 회차 0)은 이 함수가 아니라 수집 · 일별 덮음 판정이 끊김으로 둔다 -- 새 수집 0 · 호출 수 무변 · 2쪽 0.
// ---------------------------------------------------------------------------

// 목록 k 가 R 을 끊김 없이 덮은 끝 -- 합친 구간 중 R 을 품은 구간의 끝(없으면 R).
function githubCoveredUntil(spans, atMs) {
  const valid = (Array.isArray(spans) ? spans : []).filter(
    (s) => Array.isArray(s) && Number.isFinite(s[0]) && Number.isFinite(s[1]),
  );
  const holding = mergeGithubSpans(valid).find(
    ([s, e]) => s <= atMs && atMs <= e,
  );
  return holding ? holding[1] : atMs;
}

// 따라잡는 그날 범위 시작 R | null(따라잡지 않는다). 회차 0 = 앞 줄 마지막 회차와의 공백이 창보다 길 때만 · 회차 > 0 = 첫 회차가 따라잡았을 때(상태 창 표기가 첫 회차 - 창 보다 앞)만.
function githubCatchUpRangeStart({ state, lastLineTickAtMs, nowMs, windowMs }) {
  if (state.ticks === 0) {
    return Number.isFinite(lastLineTickAtMs) &&
      nowMs - lastLineTickAtMs > windowMs
      ? lastLineTickAtMs - GITHUB_LIST_TAIL_SLACK_MS
      : null;
  }
  return Number.isFinite(state.firstWindowStartMs) &&
    state.firstWindowStartMs < state.firstTickAtMs - windowMs
    ? state.firstWindowStartMs
    : null;
}

// 오늘 상태 · 앞 날 줄 마지막 회차 · 지금 · 창 -> {rangeStartMs, listStartMs: {목록: ms} | null}. 순수 함수 · 시계 인자.
export function githubCatchUpPlan({
  state,
  lastLineTickAtMs,
  nowMs,
  windowMs,
}) {
  const plain = { rangeStartMs: nowMs - windowMs, listStartMs: null };
  if (!Number.isFinite(nowMs) || !(windowMs > 0)) return plain;
  if (!isValidDailyState(state) || state.day !== kstDayOf(nowMs)) return plain;
  const rangeStartMs = githubCatchUpRangeStart({
    state,
    lastLineTickAtMs,
    nowMs,
    windowMs,
  });
  if (rangeStartMs === null) return plain;
  return {
    rangeStartMs,
    listStartMs: Object.fromEntries(
      GITHUB_LIST_KEYS.map((key) => [
        key,
        Math.min(
          nowMs - windowMs,
          githubCoveredUntil(state.githubListCover?.[key], rangeStartMs),
        ),
      ]),
    ),
  };
}

// 오늘 앞 날 일별 줄들의 마지막 회차 중 가장 늦은 값(오늘 줄 · 마지막 회차 없는 줄 · 다른 스키마는 무시) | null. 순수 함수.
export function lastDailyLineTickAtMs({ lines, nowMs }) {
  if (!Array.isArray(lines) || !Number.isFinite(nowMs)) return null;
  const today = kstDayOf(nowMs);
  let last = null;
  for (const l of lines) {
    if (
      l?.schema === DAILY_SCHEMA &&
      DAY_RE.test(String(l.day)) &&
      l.day < today &&
      Number.isFinite(l.lastTickAtMs) &&
      (last === null || l.lastTickAtMs > last)
    ) {
      last = l.lastTickAtMs;
    }
  }
  return last;
}

// 그날 범위를 «덮지 못한» 목록 -- 세 목록 «모두» 에서 성공 호출들의 24시간 창 합집합이 [그날 첫 회차 창 시작, 마지막 회차 - 꼬리 여유] 를
// 빈틈없이 덮어야 한다. 하나라도 빈틈이면 그 목록 이름이 나온다.
function githubCoverageGaps(state) {
  const { startMs, endMs } = githubDayRange(state);
  return GITHUB_LIST_KEYS.filter(
    (key) =>
      !(state.githubListCover?.[key] ?? []).some(
        ([s, e]) => s <= startMs && e >= endMs - GITHUB_LIST_TAIL_SLACK_MS,
      ),
  );
}

// 그날 범위 안에 시각이 든 GitHub 사건 식별자(접두 gh: 포함) -- 값이 센 범위 = 줄의 창 표기와 같다.
function githubIdsInRange(state) {
  const { startMs, endMs } = githubDayRange(state);
  const at = state.githubItemAtMs ?? {};
  const prefix = DAILY_EVENT_PREFIX.GITHUB;
  return uniqueStrings(state.confirmedEventIds ?? []).filter((id) => {
    if (!id.startsWith(prefix)) return false;
    const ms = at[id.slice(prefix.length)];
    return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
  });
}

// 그날의 칸 값 -> {value: 수 | null, gap: 사유 | undefined}. 빈틈 = null + «목록 X 덮지 못함».
function githubDailyColumn(state) {
  const gaps = githubCoverageGaps(state);
  if (gaps.length > 0) {
    return {
      value: null,
      gap: gaps
        .map((key) => `목록 ${GITHUB_LIST_SPEC[key].label} 덮지 못함`)
        .join(" · "),
    };
  }
  return { value: githubIdsInRange(state).length, gap: undefined };
}

// 이 회차의 덮음 구간 · 사건 시각을 오늘 상태에 더한다(덮음 구간 = 지난 3일보다 오래된 것은 버린다 · 사건 시각 = min(지금 - 3일, 그날 범위 시작) 앞은 버린다). 칸 없는 회차 값 = 변화 없음.
function mergeGithubTick(base, t, nowMs) {
  const keep = nowMs - 3 * DAY_MS;
  const cover = {};
  for (const key of GITHUB_LIST_KEYS) {
    const spans = [...(base.githubListCover?.[key] ?? [])];
    const span = t.githubListCover?.[key];
    if (span) spans.push([span.startMs, span.endMs]);
    cover[key] = mergeGithubSpans(spans).filter(([, e]) => e >= keep);
  }
  // HYK-519-window-catchup-2 (검토 1R P1) -- 사건 시각 보존 하한 = min(지금 - 3일, 그날 범위 시작). 약 3일 닿는 잠(금 밤 → 월)에서 깬 날 범위 시작 R 은
  // 지금 - 3일 보다 앞일 수 있다 -- 그때 범위 «안» 사건의 시각을 3일 뒤에 지우면 «덮었다 + 사건 0» 으로 마감된다(githubIdsInRange 는 시각 모르는 식별자를
  // 범위 밖으로 친다). 범위 안 사건 시각은 그날 마감까지 지킨다. 평일(창 표기 = 첫 회차 - 24시간)은 범위 시작이 지금 - 3일 보다 늦어 하한 무변.
  const dayStartMs = githubDayRange({
    firstWindowStartMs:
      base.ticks > 0 ? base.firstWindowStartMs : t.windowStartMs,
    firstTickAtMs: base.ticks > 0 ? base.firstTickAtMs : nowMs,
  }).startMs;
  const itemKeep = Math.min(keep, dayStartMs);
  const items = {};
  for (const [id, ms] of Object.entries({
    ...(base.githubItemAtMs ?? {}),
    ...(t.githubItemAtMs ?? {}),
  })) {
    if (ms >= itemKeep) items[id] = ms;
  }
  return { githubListCover: cover, githubItemAtMs: items };
}

// 회차 값에 GitHub 칸이 있을 때만 -- 이 회차의 덮음 구간 · 사건 시각을 오늘 상태에 더한다. 없으면 {}.
const githubTickState = (base, t, nowMs) =>
  Object.hasOwn(t, GITHUB_DAILY_KEY) ? mergeGithubTick(base, t, nowMs) : {};

// HYK-255-p3-gh-2 -- GitHub 칸 = «그날 세 목록이 그날 범위를 덮었는가» 가 정한다(수 | null + 사유). 회차 값에 칸이 있을 때만.
function withGithubDailyColumn(next, t) {
  if (!Object.hasOwn(t, GITHUB_DAILY_KEY)) return next;
  const column = githubDailyColumn(next);
  const out = { ...next, [GITHUB_DAILY_KEY]: column.value };
  if (column.gap !== undefined) out[GITHUB_GAP_KEY] = column.gap;
  return out;
}

// 날이 바뀔 때 이어받는 것 -- 어제까지의 덮음 구간 · 사건 시각 · 그 사건 식별자. 오늘 첫 회차의 창은 어제 00:00 까지 거슬러 가므로 어제의
// 호출이 덮은 구간이 오늘 범위의 앞을 덮는다. 어제 줄이 세지 못한 사건(앞 줄 장부에 없는 것)은 오늘 줄이 센다. 이어받을 것이 없으면 {}.
function githubCarryOf(state, today) {
  const keep = kstDayStartMs(today) - 2 * DAY_MS;
  const cover = {};
  let any = false;
  for (const key of GITHUB_LIST_KEYS) {
    cover[key] = (state.githubListCover?.[key] ?? []).filter(
      ([, e]) => e >= keep,
    );
    any = any || cover[key].length > 0;
  }
  const items = Object.fromEntries(
    Object.entries(state.githubItemAtMs ?? {}).filter(([, ms]) => ms >= keep),
  );
  if (!any && Object.keys(items).length === 0) return {};
  return {
    githubListCover: cover,
    githubItemAtMs: items,
    confirmedEventIds: Object.keys(items).map(
      (id) => `${DAILY_EVENT_PREFIX.GITHUB}${id}`,
    ),
  };
}

// 연속 확인-0 끊김 사유(읽는 쪽) -- HYK-255-p2c-nofield-1(판정 2026-11-16 1404 ②): GitHub 칸이 «아예 없는» 줄 = 그날을 «모른다» = 끊김
// (사유 1개 `… 칸 없음` · 옛 규칙 «칸 없는 줄 = 끊김 아님» 은 뒤집혔다). 칸이 있는데 값을 모르면(null · 모양 오류) 0 이 아니라
// `… UNKNOWN` 사유(빈틈 사유가 있으면 병기) -- 칸 없음과 값 모름은 다른 사실이라 낱말을 합치지 않는다.
function githubBreakReasons(line) {
  const label = "GitHub 사람 손 조작";
  if (!Object.hasOwn(line, GITHUB_DAILY_KEY)) return [`${label} 칸 없음`];
  if (!isCount(line[GITHUB_DAILY_KEY])) {
    const gap =
      typeof line[GITHUB_GAP_KEY] === "string"
        ? `(${line[GITHUB_GAP_KEY]})`
        : "";
    return [`${label} UNKNOWN${gap}`];
  }
  return line[GITHUB_DAILY_KEY] > 0
    ? [`${label} ${line[GITHUB_DAILY_KEY]}`]
    : [];
}

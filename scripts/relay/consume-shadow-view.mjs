// HYK-528-shadow-view-1 -- 검토 라벨 하나의 두 그림자 값(`ledger_source` · 진위)을 한 줄과
// 종료 값으로 답한다. 읽기 전용이고 아무것도 막지 않는다.
//
//   node scripts/relay/consume-shadow-view.mjs <검토 라벨> [--ledger <절대경로>]
//
// 읽는 파일 = <원장>.caller-shadow.jsonl · <원장>.auth-shadow.jsonl 둘뿐(원장은 안 읽는다).
// 종료 값: 0 맞음 · 1 어긋남 · 2 값 없음 · 3 못 읽음 · 4 사용법.
// 0 = 이 라벨의 줄이 모두 REVIEW · 호출자 줄이 모두 trusted 이고 같은 시각의 AUTHENTIC 진위
// 줄이 있고 · 마지막 진위 줄이 AUTHENTIC · 다른 진위 판정은 조회 실패뿐.
// 본문 라벨(`label_check`): different 가 한 줄이라도 있으면 1. 위에서 0 이 될 때만 더 본다 --
// AUTHENTIC 줄에 그 값이 없거나 모르는 값이면 3 · 마지막 AUTHENTIC 줄이 unreadable 이면 3.
// unavailable(옛 줄)은 그대로 0.
//
// 한계: 두 파일은 같은 계정이 손으로 쓸 수 있다 · 검토의 verdict 와 커밋은 보지 않는다 ·
// 라벨 글자까지 깨진 줄은 «무관한 깨진 줄» 로 센다.
// 종료 0 은 «맞음» 한 줄과 함께 볼 때만 맞음이다(모듈로 들이거나 `node --check` 로 부르면
// 아무 말 없이 0 이다). 호출자 줄이 없는 AUTHENTIC 줄이 뒤에 있어도 0 이다.

import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUTH_SHADOW_LABEL_CHECK,
  AUTH_SHADOW_LEDGER_SUFFIX,
  AUTH_SHADOW_VERDICT,
  CALLER_SHADOW_LEDGER_SUFFIX,
} from "../check/relay-handshake.mjs";
import { CONTROL_ROOM_ROOT } from "../check/pm-guard.mjs";

export const DEFAULT_LEDGER_PATH = `${CONTROL_ROOM_ROOT}/dispatch-receipts.jsonl`;

export const ANSWER = Object.freeze({
  OK: "맞음",
  MISMATCH: "어긋남",
  ABSENT: "값 없음",
  UNREADABLE: "못 읽음",
  USAGE: "사용법",
});
export const EXIT_CODE = Object.freeze({
  [ANSWER.OK]: 0,
  [ANSWER.MISMATCH]: 1,
  [ANSWER.ABSENT]: 2,
  [ANSWER.UNREADABLE]: 3,
  [ANSWER.USAGE]: 4,
});

const TOOL_NAME = "consume-shadow-view";
const USAGE = `node scripts/relay/${TOOL_NAME}.mjs <검토 라벨> [--ledger <절대경로>]`;
const LEDGER_FLAG = "--ledger";
const REVIEW_ROLE = "REVIEW";
const TRUSTED_SOURCE = "trusted";
const KST_OFFSET_MS = 9 * 3_600_000;
const UTC_STAMP_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const PLAIN_VALUE_RE = /^[\p{L}\p{N}_.:-]+$/u;
const HIDDEN_CHARS_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

// ---- 명령 해석(순수) -------------------------------------------------------------

const badArgs = (reason) => ({ ok: false, reason });

function labelProblem(current, arg) {
  if (current !== undefined) return "라벨이 둘 이상이다";
  if (arg === "") return "라벨이 빈 글자다";
  return /\s/.test(arg) ? "라벨에 공백이 있다" : null;
}

function ledgerProblem(current, value, isAbsoluteFn) {
  if (current !== undefined) return "--ledger 를 두 번 줬다";
  if (value === undefined) return "--ledger 의 값이 없다";
  return isAbsoluteFn(value) ? null : "--ledger 의 값은 절대 경로여야 한다";
}

export function parseViewArgs(argv, isAbsoluteFn = isAbsolute) {
  let label;
  let ledger;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === LEDGER_FLAG) {
      i += 1;
      const problem = ledgerProblem(ledger, argv[i], isAbsoluteFn);
      if (problem) return badArgs(problem);
      ledger = argv[i];
    } else if (arg.startsWith("--")) {
      return badArgs("모르는 인자");
    } else {
      const problem = labelProblem(label, arg);
      if (problem) return badArgs(problem);
      label = arg;
    }
  }
  if (label === undefined) return badArgs("라벨이 없다");
  return { ok: true, label, ledger };
}

// ---- 판정(순수: 라벨 + 두 파일의 글 -> 답) ------------------------------------------

function parseLine(line) {
  try {
    const row = JSON.parse(line);
    return row !== null && typeof row === "object" && !Array.isArray(row)
      ? row
      : null;
  } catch {
    return null;
  }
}

function parseShadowText(text, label) {
  const found = { rows: [], brokenWithLabel: 0, brokenOther: 0 };
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const row = parseLine(line);
    if (row !== null && typeof row.label === "string") {
      if (row.label === label) found.rows.push(row);
    } else if (line.includes(label)) {
      found.brokenWithLabel += 1;
    } else {
      found.brokenOther += 1;
    }
  }
  return found;
}

const isAuthentic = (row) => row.verdict === AUTH_SHADOW_VERDICT.AUTHENTIC;
const isLookupFailed = (row) =>
  row.verdict === AUTH_SHADOW_VERDICT.LOOKUP_FAILED;
const labelCheckOf = (row) => row.evidence?.label_check;

// `본문 라벨=` 칸의 글자. 값이 없거나 모르는 값이면 `-`.
const LABEL_CHECK_TEXT = new Map([
  [AUTH_SHADOW_LABEL_CHECK.SAME, "같음"],
  [AUTH_SHADOW_LABEL_CHECK.DIFFERENT, "다름"],
  [AUTH_SHADOW_LABEL_CHECK.UNREADABLE, "못 읽음"],
  [AUTH_SHADOW_LABEL_CHECK.UNAVAILABLE, "안 잼(옛 줄)"],
]);

// 있는 줄의 값이 틀렸는가(줄 수와 무관).
function findWrongRow(callerRows, authRows) {
  const checks = [
    [
      [...callerRows, ...authRows],
      (row) => row.role !== REVIEW_ROLE,
      "검토가 아닌 역할의 줄이 있다",
    ],
    [
      callerRows,
      (row) => row.ledger_source !== TRUSTED_SOURCE,
      "ledger_source 가 trusted 가 아닌 호출자 줄이 있다",
    ],
    [
      authRows,
      (row) => !isAuthentic(row) && !isLookupFailed(row),
      "AUTHENTIC 도 조회 실패도 아닌 진위 줄이 있다",
    ],
    [
      authRows,
      (row) => labelCheckOf(row) === AUTH_SHADOW_LABEL_CHECK.DIFFERENT,
      "본문 라벨이 다른 진위 줄이 있다",
    ],
  ];
  for (const [rows, isWrong, reason] of checks) {
    const row = rows.find(isWrong);
    if (row) return { row, reason };
  }
  return null;
}

// 두 파일에 줄이 다 있을 때만: 마지막 진위 · 호출자 줄의 시각 짝.
function findUnprovenRow(callerRows, authRows) {
  const last = authRows.at(-1);
  if (!isAuthentic(last)) {
    return { row: last, reason: "마지막 진위 줄이 AUTHENTIC 이 아니다" };
  }
  const unpaired = callerRows.find(
    (caller) =>
      typeof caller.ts !== "string" ||
      !authRows.some((auth) => isAuthentic(auth) && auth.ts === caller.ts),
  );
  return unpaired
    ? {
        row: unpaired,
        reason: "호출자 줄과 같은 시각의 AUTHENTIC 진위 줄이 없다",
      }
    : null;
}

// 어긋남이 없는 두 파일에서 마지막으로: 본문 라벨 값을 AUTHENTIC 줄에서 읽을 수 있는가.
function findUnreadLabelRow(authRows) {
  const authentic = authRows.filter(isAuthentic);
  const odd = authentic.find((row) => !LABEL_CHECK_TEXT.has(labelCheckOf(row)));
  if (odd) {
    return {
      row: odd,
      reason: "본문 라벨 값이 없거나 모르는 값인 AUTHENTIC 줄이 있다",
    };
  }
  const last = authentic.at(-1);
  return labelCheckOf(last) === AUTH_SHADOW_LABEL_CHECK.UNREADABLE
    ? { row: last, reason: "본문 라벨을 못 읽었다" }
    : null;
}

// 어긋난 줄이 있으면 그 줄, 없으면 마지막 호출자 줄과 그 짝. 나쁜 진위 줄이 있으면 같은
// 시각의 AUTHENTIC 보다 그 줄을 보인다(나쁜 진위 값을 가리지 않는다).
function shownRows(callerRows, authRows, wrong) {
  const caller = callerRows.includes(wrong) ? wrong : callerRows.at(-1);
  const sameTime = authRows.filter((row) => row.ts === caller?.ts);
  const auth = authRows.includes(wrong)
    ? wrong
    : (findWrongRow([], authRows)?.row ??
      sameTime.find(isAuthentic) ??
      sameTime[0] ??
      authRows.at(-1));
  return { caller, auth, focus: wrong ?? caller ?? auth };
}

// 한 줄에 보일 값.
function shownValues(callerRows, authRows, wrong) {
  const { caller, auth, focus } = shownRows(callerRows, authRows, wrong);
  return {
    ledgerSource: caller?.ledger_source,
    verdict: auth?.verdict,
    role: focus?.role,
    dispatchId: auth?.dispatch_id,
    entry: caller?.caller?.entry,
    ts: focus?.ts,
    labelCheck: LABEL_CHECK_TEXT.get(auth?.evidence?.label_check),
  };
}

const unreadable = (label, reason, counts) => ({
  answer: ANSWER.UNREADABLE,
  label,
  reason,
  counts,
});

function judgeRows(label, callerRows, authRows, counts) {
  const answer = (name, reason, row) => ({
    answer: name,
    label,
    reason,
    counts,
    shown: shownValues(callerRows, authRows, row),
  });
  const wrong = findWrongRow(callerRows, authRows);
  if (wrong) return answer(ANSWER.MISMATCH, wrong.reason, wrong.row);
  if (callerRows.length === 0 || authRows.length === 0) {
    return answer(ANSWER.ABSENT, "이 라벨의 줄이 한쪽 또는 양쪽에 없다");
  }
  const unproven = findUnprovenRow(callerRows, authRows);
  if (unproven) return answer(ANSWER.MISMATCH, unproven.reason, unproven.row);
  const unread = findUnreadLabelRow(authRows);
  if (unread) return answer(ANSWER.UNREADABLE, unread.reason, unread.row);
  return answer(ANSWER.OK);
}

export function judgeConsumeShadow({ label, callerText, authText }) {
  if (typeof callerText !== "string" || typeof authText !== "string") {
    return unreadable(label, "두 파일의 글이 다 있지 않다");
  }
  const caller = parseShadowText(callerText, label);
  const auth = parseShadowText(authText, label);
  const counts = {
    callerLines: caller.rows.length,
    authLines: auth.rows.length,
    priorLookupFailures: auth.rows.slice(0, -1).filter(isLookupFailed).length,
    brokenOther: caller.brokenOther + auth.brokenOther,
  };
  if (caller.brokenWithLabel + auth.brokenWithLabel > 0) {
    return unreadable(label, "이 라벨 글자가 든 깨진 줄이 있다", counts);
  }
  if ([...caller.rows, ...auth.rows].some((row) => row.shadow_version !== 1)) {
    return unreadable(label, "shadow_version 이 1 이 아닌 줄이 있다", counts);
  }
  return judgeRows(label, caller.rows, auth.rows, counts);
}

// ---- 출력 한 줄(순수) ------------------------------------------------------------

const escapeUnits = (chars) =>
  Array.from(
    { length: chars.length },
    (_, i) => `\\u${chars.charCodeAt(i).toString(16).padStart(4, "0")}`,
  ).join("");

// 낱말 꼴이 아닌 값(공백 · 줄바꿈 · 제어 글자 · 구분점)은 JSON 글자로 보인다.
function showValue(value) {
  if (value === undefined || value === null) return "-";
  if (typeof value === "string" && PLAIN_VALUE_RE.test(value)) return value;
  return JSON.stringify(value).replace(HIDDEN_CHARS_RE, escapeUnits);
}

function kstText(ts) {
  if (typeof ts !== "string" || !UTC_STAMP_RE.test(ts)) return showValue(ts);
  const shifted = new Date(Date.parse(ts) + KST_OFFSET_MS);
  if (Number.isNaN(shifted.getTime())) return showValue(ts);
  return `${shifted.toISOString().slice(0, 19).replace("T", " ")} KST`;
}

export function formatViewLine({ answer, label, reason, counts, shown }) {
  if (answer === ANSWER.USAGE) {
    return `${TOOL_NAME}: ${answer} · 까닭=${reason} · ${USAGE}`;
  }
  const values = shown ?? {};
  const lines = counts ?? {};
  const parts = [
    `${TOOL_NAME}: ${answer}`,
    `라벨=${showValue(label)}`,
    `ledger_source=${showValue(values.ledgerSource)}`,
    `진위=${showValue(values.verdict)}`,
    `역할=${showValue(values.role)}`,
    `dispatch_id=${showValue(values.dispatchId)}`,
    `caller.entry=${showValue(values.entry)}`,
    `시각=${kstText(values.ts)}`,
    `호출자 줄=${showValue(lines.callerLines)}`,
    `진위 줄=${showValue(lines.authLines)}`,
    `앞선 조회 실패=${showValue(lines.priorLookupFailures)}`,
    `무관한 깨진 줄=${showValue(lines.brokenOther)}`,
    `본문 라벨=${values.labelCheck ?? "-"}`,
    answer === ANSWER.OK
      ? "approved 여부와 커밋은 영수증에서 따로 본다"
      : `까닭=${reason}`,
  ];
  return parts.join(" · ");
}

// ---- CLI(읽기만) -----------------------------------------------------------------

export function runConsumeShadowView(argv, deps = {}) {
  const readFileFn = deps.readFileFn ?? readFileSync;
  const isAbsoluteFn = deps.isAbsoluteFn ?? isAbsolute;
  const args = parseViewArgs(argv, isAbsoluteFn);
  if (!args.ok) return { answer: ANSWER.USAGE, reason: args.reason };
  const { label } = args;
  const ledger = args.ledger ?? DEFAULT_LEDGER_PATH;
  // 드라이브 글자가 상대 경로로 읽히는 OS 에서 지금 폴더 밑의 파일을 읽지 않는다.
  if (!isAbsoluteFn(ledger)) {
    return unreadable(label, "기본 원장 경로가 이 OS 에서 절대 경로가 아니다");
  }
  const texts = {};
  for (const [key, suffix, name] of [
    ["callerText", CALLER_SHADOW_LEDGER_SUFFIX, "호출자"],
    ["authText", AUTH_SHADOW_LEDGER_SUFFIX, "진위"],
  ]) {
    try {
      texts[key] = readFileFn(`${ledger}${suffix}`, "utf8");
    } catch (err) {
      return unreadable(
        label,
        `${name} 파일을 못 읽었다(${showValue(err?.code)})`,
      );
    }
  }
  return judgeConsumeShadow({ label, ...texts });
}

// -> { line, exitCode }. 예상 못 한 예외도 한 줄과 «못 읽음» 으로 끝낸다.
export function viewOutcome(argv, deps) {
  try {
    const result = runConsumeShadowView(argv, deps);
    return {
      line: formatViewLine(result),
      exitCode: EXIT_CODE[result.answer],
    };
  } catch {
    const result = unreadable(undefined, "예상 못 한 예외");
    return {
      line: formatViewLine(result),
      exitCode: EXIT_CODE[result.answer],
    };
  }
}

// `.native` 는 Windows 에서 대소문자까지 맞춘다 -- 직접 실행을 못 알아보면 아무 말 없이
// 종료 0(= 맞음과 같은 값)이 되므로 두 쪽을 같은 방법으로 푼다.
function isDirectRun() {
  try {
    const self = realpathSync.native(fileURLToPath(import.meta.url));
    return (
      Boolean(process.argv[1]) && realpathSync.native(process.argv[1]) === self
    );
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const { line, exitCode } = viewOutcome(process.argv.slice(2));
  process.stdout.write(`${line}\n`);
  process.exitCode = exitCode;
}

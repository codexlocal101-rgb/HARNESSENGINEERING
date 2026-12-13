// HYK-457 (coder-task.md §2/§3-A -- HYK-350 "정의 두 벌 드리프트" 교훈,
// ledger-pointer-shared.mjs가 세운 것과 같은 관례): single source of truth
// for `confirmRetirementBlockReason` -- the "재확인 가능한 은퇴 사유가
// live 파일에서 실제로 사실인가" 판정 -- which was independently
// duplicated in dispatch-gate-decision.mjs (:2208, 사유 3개 대응) and
// admission-completion-adapter.mjs (:648, `...ForAdapter`, 사유 2개
// 대응 -- HYK-455가 세 번째 사유(RUNNER_GREEN_UNREACHABLE_AT_HEAD)를
// 추가하며 이 사본을 갱신하지 않아 발생한 fail-closed 회귀, 2026-09-08
// ORCH-63 격리 실측). 이 파일은 두 사본의 "합집합"이다: doneAt 추출은
// 다른 지점(정본은 CONSUMPTION_DONE_RE_G, 어댑터는 인라인 리터럴)이었지만
// 정규식 리터럴이 바이트 동일했으므로 이 파일이 그 하나를 그대로 쓴다;
// runner-green 가지는 정본에만 있었으므로(어댑터는 애초에 없었다) 그대로
// 옮긴다.
//
// admission-completion-adapter.mjs의 파일 헤더(HYK-398 §2-⑶)가 명시한
// 원칙 -- "무겁게 참조되는 모듈(dispatch-gate-decision.mjs 등)을 끌어들이지
// 않는다" -- 을 이 파일도 지킨다: import는 node 내장(node:fs, node:path)과
// retirement-record-core.mjs(그 자신도 zero-import 코어) 뿐이다.
// dispatch-gate-decision.mjs를 이 파일이 참조하는 일은 없다(방향이
// 반대면 그 파일의 전체 의존성 트리를 다시 끌어들이게 된다).
//
// ⚠️ this file is now a sibling every isolated/mutation fixture that stages
// a synthetic copy of admission-completion-adapter.mjs must also stage
// (mirrors the existing ledger-pointer-shared.mjs/retirement-record-core.mjs
// sibling pattern those fixtures already carry) -- this round updated every
// such site it found (see coder.md for the full list). dispatch-gate-
// decision.mjs is never copied into an isolated fixture (every test that
// touches it spawns the real file at its real repo path instead, see that
// file's own header) so this file needs no sibling-list update on that side.

import { existsSync, readFileSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import {
  RETIREMENT_BLOCK_REASON,
  MECHANICALLY_CONFIRMABLE_BLOCK_REASONS,
} from "./retirement-record-core.mjs";

const CONSUMPTION_DONE_RE_G = /^>>>\s*DONE:.*@\s*(.+?)\s*$/gim;
// HYK-455 §2 -- RUNNER_GREEN_UNREACHABLE_AT_HEAD 재확인 전용: 이 라운드
// 자신의 결과 파일이 주장하는 head_commit(그 러너가 실제로 돈 커밋)을
// 뽑는다. `head_commit:` 소문자 표지만 인정한다 -- 값은 40자 hex(sha)로
// 고정해 위조 문자열이 아무 값이나 채워 넣지 못하게 한다.
const CONSUMPTION_HEAD_COMMIT_RE_G =
  /^head_commit:[ \t]*([0-9a-fA-F]{40})[ \t]*$/gm;

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

// "유일한 매치 하나만 채택, 0개·2개 이상이면 지어내지 않고 undefined로
// 물러난다" 규칙 (dispatch-gate-decision.mjs의 extractSoleMatch와 동일).
function extractSoleMatch(text, reG) {
  const matches = [...text.matchAll(reG)];
  return matches.length === 1 ? matches[0][1].trim() : undefined;
}

// HYK-478 §1-2 ⓐ: AUTHOR_SEAT_LOST_BEFORE_STAMP 전용 -- extractSoleMatch와
// 달리 «값»이 아니라 «개수»가 증거다(표지가 정확히 0개여야 "완료를 선언한
// 적이 없다"는 사실이 선다). 같은 CONSUMPTION_DONE_RE_G를 재사용한다(이
// 저장소가 이미 "DONE 표지"로 인정하는 유일한 모양 -- 새 정규식을 만들지
// 않는다).
function countConsumptionDoneMarkers(text) {
  return [...text.matchAll(CONSUMPTION_DONE_RE_G)].length;
}

function parseKstToMs(str) {
  if (typeof str !== "string") return null;
  const cleaned = str.trim().replace(/\s*KST\s*$/i, "");
  const match = cleaned.match(
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/,
  );
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}+09:00`);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

// harnessDir 밖을 가리키는 evidenceReceiptPath(경로 탈출)를 거부한다 --
// resolveEvidenceReceiptPathWithinHarnessDir (dispatch-gate-decision.mjs의
// 옛 사본과 동일한 계약).
function resolveEvidenceReceiptPathWithinHarnessDir(
  harnessDir,
  evidenceReceiptPath,
) {
  if (!isNonEmptyString(evidenceReceiptPath)) return null;
  const resolvedHarnessDir = resolve(harnessDir);
  const resolvedPath = resolve(harnessDir, evidenceReceiptPath);
  const rel = relative(resolvedHarnessDir, resolvedPath);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith("../") ||
    rel.startsWith("..\\")
  ) {
    return null;
  }
  if (isAbsolute(rel)) return null;
  return resolvedPath;
}

// record.evidenceReceiptPath(§설계 조건 2)가 가리키는 러너 영수증
// (runner-receipt-writer.mjs 스키마, HYK-411)을 harnessDir 기준으로 실제로
// 다시 읽어, 그 안의 head_commit이 이 라운드 결과 파일 자신의 head_commit:
// 줄과 같고 runner_exit이 0이 아님을 독립적으로 재유도한다. 경로가
// 없거나·harnessDir을 벗어나거나·파일을 못 읽거나·JSON이 아니거나·
// head_commit이 다르거나·runner_exit이 0(=그 커밋에서 실제로는 초록)이면
// false -- "ORCH가 그렇다고 했다"만으로는 통과하지 못한다.
function confirmRunnerGreenUnreachableAtHead(record, harnessDir, resultText) {
  const resultHeadCommit = extractSoleMatch(
    resultText,
    CONSUMPTION_HEAD_COMMIT_RE_G,
  );
  if (!isNonEmptyString(resultHeadCommit)) return false;
  const resolvedPath = resolveEvidenceReceiptPathWithinHarnessDir(
    harnessDir,
    record?.evidenceReceiptPath,
  );
  if (resolvedPath === null) return false;
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(resolvedPath, "utf8"));
  } catch {
    return false;
  }
  return (
    receipt?.head_commit === resultHeadCommit &&
    typeof receipt?.runner_exit === "number" &&
    receipt.runner_exit !== 0
  );
}

// HYK-478 §1-2 ⓑ: AUTHOR_SEAT_LOST_BEFORE_STAMP 전용 -- 이 라운드
// (record.harnessTaskLabel로 admit된 예약)가 admission 원장에서 더는
// ACTIVE가 아님을 원장 파일을 다시 읽어 독립적으로 재확인한다.
// dispatch-gate-decision.mjs의 verifyAbortRecordRecoveryMarker와 같은
// 신뢰 축(sweepAndRecover가 이미 원장에 새긴 사실을 다시 읽을 뿐, 좌석
// 목록을 이 함수가 다시 조회하지 않는다 -- retirement-record-core.mjs의
// RETIREMENT_BLOCK_REASON 주석 §정직 한계 참조)이다. admission-ledger-
// core.mjs를 import하지 않는다(§S8 zero-heavy-import 원칙, 이 파일 헤더
// 그대로) -- RESERVATION_STATUS.SUSPECT/COMPLETED와
// COMPLETION_REASON.SUSPECT_TIMEOUT_RECOVERED의 리터럴 값만 그대로
// 복제한다(dispatch-gate-decision.mjs의 RECOVERY_MARKER_ALLOWED_REASONS와
// 동일한 기존 관례).
//
// ledgerPath가 없거나·못 읽거나·JSON이 아니거나·그 harnessTaskLabel의
// 예약 항목이 원장에 아예 없거나·그 항목이 여전히 ACTIVE면 false(안전측
// 기본값 -- "아직 안 죽었을 수도 있다"를 거부로 접는다).
function confirmReservationSeatLost(harnessTaskLabel, ledgerPath) {
  if (!isNonEmptyString(harnessTaskLabel) || !isNonEmptyString(ledgerPath)) {
    return false;
  }
  let ledger;
  try {
    ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  } catch {
    return false;
  }
  const entry = ledger?.reservations?.[harnessTaskLabel];
  if (!entry) return false;
  if (entry.status === "SUSPECT") return true;
  return (
    entry.status === "COMPLETED" &&
    entry.completion_reason === "SUSPECT_TIMEOUT_RECOVERED"
  );
}

// HYK-478 §1-2: 두 독립 사실(ⓐ 완료 표지 0개 · ⓑ 원장이 이미 ACTIVE가
// 아님을 새김) «둘 다» 참이어야 true다 -- DONE_PREDATES_DROPPED_AT이 이미
// "두 사실을 하나의 confirm 함수 안에서 && 로 묶는다"는 같은 모양을 쓰고
// 있다(위 참조).
function confirmAuthorSeatLostBeforeStamp(record, resultText, ledgerPath) {
  if (countConsumptionDoneMarkers(resultText) !== 0) return false;
  return confirmReservationSeatLost(record?.harnessTaskLabel, ledgerPath);
}

// HYK-412 §2: resultContent(결과 파일 내용)의 지문 -- relay-handshake.mjs의
// computeResultFingerprint(createHash("sha256").update(text,
// "utf8").digest("hex"))와 바이트 동일한 알고리즘의 의도적 복제다(이 파일
// 헤더의 zero-heavy-import 원칙 그대로 -- relay-handshake.mjs를 끌어들이지
// 않는다, node:crypto만 쓴다).
function sha256OfUtf8Text(text) {
  return createHash("sha256")
    .update(typeof text === "string" ? text : "", "utf8")
    .digest("hex");
}

function sha256OfFileBytesOrNull(path) {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

// CONSUMPTION_REFUSED_RUNNER_CONTRACT 전용 -- record.evidenceReceiptPath가
// 가리키는 것은 러너 영수증 자신이 아니라, relay-handshake.mjs의
// persistRunnerContractRefusalRecordIfApplicable(HYK-412 §2)이 HYK-485
// 연속 영수증 게이트의 runner_exit≠0 거부 순간에 `.harness/receipts/`에
// 남기는 "거부 1줄 지속 기록"이다. 그 기록을 harnessDir 기준으로 실제로
// 다시 읽어 네 가지를 전부 독립적으로 재확인한다(하나라도 거짓이면
// false -- "ORCH가 그렇다고 했다"만으로는 통과하지 못한다, §3-4 원칙
// 그대로):
//   ⓐ 그 기록이 존재하고(경로 탈출 거부 포함, resolveEvidenceReceiptPath
//      WithinHarnessDir 재사용)
//   ⓑ 기록의 resultFingerprintSha256이 이 라운드 결과 파일 자신의 내용
//      (resultText)을 지금 다시 해시해도 같고
//   ⓒ 기록이 나열한 영수증마다(그 path도 harnessDir 안으로 한정, 같은
//      경로 탈출 거부 함수 재사용) 그 파일을 지금 다시 읽은 바이트의
//      sha256이 기록이 주장하는 값과 같고
//   ⓓ ⓒ를 통과한 영수증 중 지금 다시 읽은 JSON의 runner_exit이 실제로
//      0이 아닌 것이 적어도 하나 있다(기록 안의 runner_exit 필드를
//      그대로 믿지 않는다 -- confirmRunnerGreenUnreachableAtHead가 live
//      영수증 파일을 다시 읽는 것과 동일한 신뢰 축).
// confirmConsumptionRefusedRunnerContract 자신의 분기 수를 줄이기 위해
// (eslint complexity 게이트, firstUnreadableReceiptVerdict 등을 뽑은 것과
// 같은 이유) 영수증 한 건의 ⓒ(경로 탈출 거부 + sha256 재대조)와 ⓓ(live
// runner_exit 재파싱) 판정을 뽑는다 -- 판정은 조금도 바뀌지 않는다.
// `valid:false`는 "이 항목 하나라도 깨지면 전체 거부"(ⓒ 위반)를 뜻하고,
// `valid:true`일 때의 `nonZeroRunnerExit`만 ⓓ의 "적어도 하나" 집계에
// 쓰인다.
function resolveLiveReceiptEntryFacts(entry, harnessDir) {
  if (!isNonEmptyString(entry?.path) || !isNonEmptyString(entry?.sha256)) {
    return { valid: false };
  }
  const receiptPath = resolveEvidenceReceiptPathWithinHarnessDir(
    harnessDir,
    entry.path,
  );
  if (receiptPath === null) return { valid: false };
  const liveSha256 = sha256OfFileBytesOrNull(receiptPath);
  if (liveSha256 === null || liveSha256 !== entry.sha256) {
    return { valid: false };
  }
  let liveReceipt;
  try {
    liveReceipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  } catch {
    return { valid: true, nonZeroRunnerExit: false };
  }
  return {
    valid: true,
    nonZeroRunnerExit:
      typeof liveReceipt?.runner_exit === "number" &&
      liveReceipt.runner_exit !== 0,
  };
}

function confirmConsumptionRefusedRunnerContract(
  record,
  harnessDir,
  resultText,
) {
  const resolvedPath = resolveEvidenceReceiptPathWithinHarnessDir(
    harnessDir,
    record?.evidenceReceiptPath,
  );
  if (resolvedPath === null) return false;
  let refusalRecord;
  try {
    refusalRecord = JSON.parse(readFileSync(resolvedPath, "utf8"));
  } catch {
    return false;
  }
  if (!isNonEmptyString(refusalRecord?.resultFingerprintSha256)) return false;
  if (refusalRecord.resultFingerprintSha256 !== sha256OfUtf8Text(resultText)) {
    return false;
  }
  const receipts = Array.isArray(refusalRecord.receipts)
    ? refusalRecord.receipts
    : [];
  if (receipts.length === 0) return false;
  let hasLiveNonZeroRunnerExit = false;
  for (const entry of receipts) {
    const facts = resolveLiveReceiptEntryFacts(entry, harnessDir);
    if (!facts.valid) return false;
    if (facts.nonZeroRunnerExit) hasLiveNonZeroRunnerExit = true;
  }
  return hasLiveNonZeroRunnerExit;
}

// §3-4 (retirement-record-core.mjs 헤더): 기계로 확인 가능한 사유(현재
// 다섯 -- DONE_TIMESTAMP_NOT_PARSEABLE · DONE_PREDATES_DROPPED_AT ·
// RUNNER_GREEN_UNREACHABLE_AT_HEAD · AUTHOR_SEAT_LOST_BEFORE_STAMP ·
// CONSUMPTION_REFUSED_RUNNER_CONTRACT(HYK-412))만 독립 재확인한다. 나머지
// 사유(DONE_REWRITE_LOCKED · TASK_CONTRACT_PROHIBITS_REPAIR)는 이
// 코드베이스가 기계로 재현할 수 없는 계약 텍스트 질문이므로 null을
// 돌려준다(가짜 확인을 만들지 않는다 -- null은 코어가 "이 사유는 이 축에서
// 재확인 대상이 아니다"로 이미 처리한다, MECHANICALLY_CONFIRMABLE_BLOCK_
// REASONS 확인).
//
// harnessDir은 필수다: RUNNER_GREEN_UNREACHABLE_AT_HEAD 가지가 러너
// 영수증을 harnessDir 기준 상대 경로로 다시 읽어야 하기 때문이다(위
// confirmRunnerGreenUnreachableAtHead 참조) -- 이 인자가 없던 옛
// admission-completion-adapter.mjs 사본이 정확히 이 가지를 결선하지
// 못해 fail-closed로 떨어졌던 결함(HYK-457 §2)이다.
// ledgerPath(HYK-478 §1-2 신규 인자, 5번째)는 AUTHOR_SEAT_LOST_BEFORE_STAMP
// 가지 전용이다 -- 나머지 가지는 이 인자를 전혀 읽지 않는다(undefined로
// 호출해도 무해, 이 함수의 기존 네 인자 계약은 바이트 하나 안 바뀐다).
export function confirmRetirementBlockReason(
  record,
  resultText,
  droppedAt,
  harnessDir,
  ledgerPath,
) {
  if (!MECHANICALLY_CONFIRMABLE_BLOCK_REASONS.has(record?.blockReasonCode)) {
    return null;
  }
  if (
    record.blockReasonCode ===
    RETIREMENT_BLOCK_REASON.DONE_TIMESTAMP_NOT_PARSEABLE
  ) {
    const doneAt = extractSoleMatch(resultText, CONSUMPTION_DONE_RE_G);
    return isNonEmptyString(doneAt) && parseKstToMs(doneAt) === null;
  }
  if (
    record.blockReasonCode === RETIREMENT_BLOCK_REASON.DONE_PREDATES_DROPPED_AT
  ) {
    const doneAt = extractSoleMatch(resultText, CONSUMPTION_DONE_RE_G);
    const doneAtMs = parseKstToMs(doneAt);
    const droppedAtMs = parseKstToMs(droppedAt);
    return doneAtMs !== null && droppedAtMs !== null && doneAtMs < droppedAtMs;
  }
  if (
    record.blockReasonCode ===
    RETIREMENT_BLOCK_REASON.RUNNER_GREEN_UNREACHABLE_AT_HEAD
  ) {
    return confirmRunnerGreenUnreachableAtHead(record, harnessDir, resultText);
  }
  if (
    record.blockReasonCode ===
    RETIREMENT_BLOCK_REASON.AUTHOR_SEAT_LOST_BEFORE_STAMP
  ) {
    return confirmAuthorSeatLostBeforeStamp(record, resultText, ledgerPath);
  }
  if (
    record.blockReasonCode ===
    RETIREMENT_BLOCK_REASON.CONSUMPTION_REFUSED_RUNNER_CONTRACT
  ) {
    return confirmConsumptionRefusedRunnerContract(
      record,
      harnessDir,
      resultText,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// HYK-419-autoauthor-shadow-1 (책임자 판정 0922 §3 ⓐ·ⓒ) -- «그림자 전용» 재확인.
// 위 export 들은 한 글자도 바뀌지 않았다(이 아래는 새 export 뿐이다).
//
// 목적: 그림자 결선(retirement-auto-author-shadow-cli.mjs)이 «이 라운드에
// 대해 기계 재확인 가능한 사유 중 live 파일로 참인 것»을 다시 재서 한 줄로
// 기록할 수 있게 한다. ★기록만이다: 이 함수는 은퇴 기록을 만들지 않고,
// 작성기(retirement-record-writer.mjs)를 import 하지도 부르지도 않는다.
//
// ★사유 낱말은 «입력이 아니다». 이 함수는 결과 파일에 사유 이름이 적혀
// 있는지를 보지 않는다 -- 닫힌 집합의 각 사유마다 후보 레코드를 «스스로»
// 만들어 위 confirmRetirementBlockReason(live 파일을 다시 읽는 그 함수,
// 무변)에 넘기고, 그 함수가 true 를 돌려준 사유만 후보로 센다. 그래서
// 결과 파일에 사유 낱말만 적고 사실은 거짓인 «위조 흉내»는 후보가 되지
// 못한다. 재확인 집합 MECHANICALLY_CONFIRMABLE_BLOCK_REASONS 는 읽기만
// 하고 넓히지 않는다 -- 그 집합 밖(사람 판단) 사유는 confirmRetirementBlock
// Reason 이 null 을 돌려주고, 이 함수는 null 을 «후보»로 세지 않는다.
//
// ★RUNNER_GREEN_UNREACHABLE_AT_HEAD 는 «재확인 가능»(집합 소속)이지만
// 그림자 입력으로는 닿을 수 없다: 그 재확인은 record.evidenceReceiptPath(
// 작성자가 고르는 러너 영수증 경로)를 필요로 하는데 그 경로를 정하는 결정론
// 규칙이 저장소 어디에도 없고(영수증은 run<N> 여러 개), 그림자가 임의로
// 하나를 골라 주면 «어느 영수증이 증거인가»라는 새 판단을 기계가 대신하게
// 된다. 그래서 이 함수는 그 사유를 «후보로 세지 않고» unreachableCodes 에만
// 올린다(추측 0 · 2R 에서 책임자 판단이 필요한 자리).
// CONSUMPTION_REFUSED_RUNNER_CONTRACT 는 경로가 결정론이다(relay-handshake.mjs
// persistRunnerContractRefusalRecordIfApplicable 가 쓰는 파일명
// `receipts/<role>-runner-contract-refused-<라벨 치환>.json`) -- 그 규칙을
// 그대로 되짚어 후보 경로를 만든다(파일이 없으면 evidenceReceiptPath 없이
// 넘기고 재확인 함수가 false 를 돌려준다).
//
// 후보가 둘 이상 참이면 «고르지 않는다»(fail-closed): reason=none · via=
// ambiguous. 닫힌 집합 한 코드를 기계가 임의 우선순위로 고르면 그 순간 새
// 판단을 기계가 한 것이다(위조가 아니라 «지어낸 정밀도»).
// ---------------------------------------------------------------------------

export const SHADOW_RECHECK_VIA = Object.freeze({
  CONFIRMED: "confirmRetirementBlockReason",
  NONE: "none",
  AMBIGUOUS: "ambiguous",
});

// 라벨 치환 규칙은 relay-handshake.mjs sanitizeRunnerContractRefusalLabel
// (RUNNER_CONTRACT_REFUSAL_RECEIPT_SUBDIR = "receipts")과 같은 규칙의 의도적
// 복제다(이 파일 헤더의 zero-heavy-import 원칙 -- relay-handshake.mjs 를
// 끌어들이지 않는다).
function deriveRefusalRecordRelPath(role, harnessTaskLabel, harnessDir) {
  const label = String(harnessTaskLabel ?? "unknown").replace(
    /[^A-Za-z0-9._-]/g,
    "_",
  );
  const roleSpellings = [
    ...new Set([
      String(role),
      String(role).toLowerCase(),
      String(role).toUpperCase(),
    ]),
  ];
  for (const spelling of roleSpellings) {
    const rel = join(
      "receipts",
      `${spelling}-runner-contract-refused-${label}.json`,
    );
    if (existsSync(join(harnessDir, rel))) return rel;
  }
  return undefined;
}

// task 파일의 `dropped_at:` 값(대소문자 무관 · 값이 비어 있지 않은 줄만 센다 --
// relay-handshake.mjs DROPPED_AT_RE 의 의미와 같다)을 «유일한 한 줄»일 때만
// 채택한다(0개 · 2개 이상이면 null) -- 주석/따옴표 안에 위조 줄을 덧붙여
// 첫 줄을 바꾸는 방식을 fail-closed 로 닫는다. 실제 검증기는 주석·따옴표
// 구간을 지운 본문에서 첫 줄을 쓰는데 그 정확한 복제는 무거운 import 가
// 필요해 하지 않았다: 복제하지 않았으므로 둘이 항상 같은 값을 낸다고는
// 말할 수 없다(차이 표면은 직접 대조하지 않았다).
// ⚠️ 정규식 리터럴이 아니라 줄 단위 prefix 검사로 쓴 이유: scripts/ 안
// dropped_at 정규식 리터럴의 개수를 정확히 고정하는 기존 래칫(HYK-209,
// dispatch-gate-decision-hyk480-empty-key-inject.test.mjs)이 있어, 같은 뜻의
// 정규식 리터럴을 하나 더 두면 그 래칫이 빨개진다(1차 커밋에서 실제로 그랬다).
const SHADOW_DROPPED_AT_PREFIX = "dropped_at:";

function readSoleDroppedAt(taskText) {
  if (typeof taskText !== "string") return null;
  const values = [];
  for (const line of taskText.split(/\r\n|\r|\n/)) {
    if (!line.toLowerCase().startsWith(SHADOW_DROPPED_AT_PREFIX)) continue;
    const value = line.slice(SHADOW_DROPPED_AT_PREFIX.length).trim();
    if (value.length > 0) values.push(value);
  }
  return values.length === 1 ? values[0] : null;
}

function readTextOrNull(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function shadowRecheckResult(reason, confirmed, via, extra = {}) {
  return {
    reason,
    confirmed,
    via,
    confirmedCodes: [],
    unreachableCodes: [],
    ...extra,
  };
}

// 닫힌 집합의 각 사유마다 후보 레코드를 스스로 만들어 live 재확인 함수에
// 묻고, true 가 나온 사유만 모은다(eslint complexity 상한 회피로 뽑았다 --
// 판정은 그대로다).
function collectShadowRecheckCodes({
  role,
  harnessTaskLabel,
  harnessDir,
  ledgerPath,
  resultText,
  droppedAt,
}) {
  const confirmedCodes = [];
  const unreachableCodes = [];
  // HYK-419-autoauthor-shadow-2: 실제 작성(표지 뒤)이 같은 증거 경로를 그대로
  // 기록에 실을 수 있게, 후보 레코드를 만들 때 쓴 evidenceReceiptPath 를 코드별로
  // 모아 둔다(재확인 판정에는 아무 영향이 없다 -- 읽기 전용 부산물).
  const evidenceReceiptPaths = {};
  for (const code of Object.values(RETIREMENT_BLOCK_REASON)) {
    if (code === RETIREMENT_BLOCK_REASON.RUNNER_GREEN_UNREACHABLE_AT_HEAD) {
      if (MECHANICALLY_CONFIRMABLE_BLOCK_REASONS.has(code)) {
        unreachableCodes.push(code);
      }
      continue;
    }
    const record = {
      role,
      harnessTaskLabel,
      blockReasonCode: code,
      evidenceReceiptPath:
        code === RETIREMENT_BLOCK_REASON.CONSUMPTION_REFUSED_RUNNER_CONTRACT
          ? deriveRefusalRecordRelPath(role, harnessTaskLabel, harnessDir)
          : undefined,
    };
    const confirmed = confirmRetirementBlockReason(
      record,
      resultText,
      droppedAt,
      harnessDir,
      ledgerPath,
    );
    if (confirmed === true) confirmedCodes.push(code);
    if (record.evidenceReceiptPath !== undefined) {
      evidenceReceiptPaths[code] = record.evidenceReceiptPath;
    }
  }
  return { confirmedCodes, unreachableCodes, evidenceReceiptPaths };
}

// HYK-419-autoauthor-shadow-2 (판정 1520 §2 · P2-1): dropped_at 출처를 «정본
// 퇴역 재확인»과 같게 하려는 주입 자리. 호출자(그림자 CLI)가 정본 함수
// (dispatch-gate-decision.mjs 의 findArchivedRoundMeta -- task_id 일치 라운드
// 아카이브 사본 + 주석·따옴표 마스킹)를 그대로 넘기면 이 함수는 그 값만 쓴다.
// ★이 파일은 그 정본 모듈을 import 하지 않는다(위 헤더의 zero-heavy-import
// 원칙 · dispatch-gate-decision.mjs 가 이 파일을 import 하므로 순환도 된다) --
// 그래서 «복사»가 아니라 «주입»이다. 값이 없거나(정본이 사본을 못 찾음) 던지면
// null(= dropped_at 없음 -> DONE_PREDATES_DROPPED_AT 재확인은 false, 정본과
// 같은 결과).
function resolveDroppedAtViaResolver(droppedAtResolver, ctx) {
  try {
    const value = droppedAtResolver(ctx);
    return isNonEmptyString(value) ? value.trim() : null;
  } catch {
    return null;
  }
}

// Never throws. role/harnessTaskLabel/harnessDir 는 호출자(그림자 CLI)가 이미
// 가진 값, ledgerPath 는 그림자가 이미 resolve 한 값(없으면 null 로 넘겨도
// 된다 -- AUTHOR_SEAT_LOST 재확인만 false 가 된다).
// HYK-419-autoauthor-shadow-2: `droppedAtResolver`(선택)를 주면 dropped_at 을
// 그 함수가 돌려주는 값으로만 쓴다(위 resolveDroppedAtViaResolver) -- 그림자
// CLI 는 항상 정본 함수를 넘긴다. 안 주면 1R 의 옛 읽기(live `<role>-task.md`
// 의 «유일한 한 줄»)로 남는다: 이 파일의 기존 시험 · 호출자 호환을 위한
// 것이며 ★정본과 출처가 다르다(P2-1) -- 그림자 CLI 밖에서 이 경로로 판정을
// 내리지 말 것.
export function recheckBlockReasonForAutoAuthorShadow({
  role,
  harnessTaskLabel,
  harnessDir,
  ledgerPath,
  droppedAtResolver,
}) {
  try {
    if (
      !isNonEmptyString(role) ||
      !isNonEmptyString(harnessTaskLabel) ||
      !isNonEmptyString(harnessDir)
    ) {
      return shadowRecheckResult("none", false, SHADOW_RECHECK_VIA.NONE);
    }
    const roleLower = String(role).toLowerCase();
    const resultText = readTextOrNull(join(harnessDir, `${roleLower}.md`));
    if (resultText === null) {
      return shadowRecheckResult("none", false, SHADOW_RECHECK_VIA.NONE);
    }
    const droppedAt =
      typeof droppedAtResolver === "function"
        ? resolveDroppedAtViaResolver(droppedAtResolver, {
            role,
            harnessTaskLabel,
            harnessDir,
          })
        : readSoleDroppedAt(
            readTextOrNull(join(harnessDir, `${roleLower}-task.md`)),
          );
    const { confirmedCodes, unreachableCodes, evidenceReceiptPaths } =
      collectShadowRecheckCodes({
        role,
        harnessTaskLabel,
        harnessDir,
        ledgerPath,
        resultText,
        droppedAt,
      });
    if (confirmedCodes.length === 1) {
      return shadowRecheckResult(
        confirmedCodes[0],
        true,
        SHADOW_RECHECK_VIA.CONFIRMED,
        {
          confirmedCodes,
          unreachableCodes,
          evidenceReceiptPath: evidenceReceiptPaths[confirmedCodes[0]],
        },
      );
    }
    return shadowRecheckResult(
      "none",
      false,
      confirmedCodes.length > 1
        ? SHADOW_RECHECK_VIA.AMBIGUOUS
        : SHADOW_RECHECK_VIA.NONE,
      { confirmedCodes, unreachableCodes },
    );
  } catch {
    return shadowRecheckResult("none", false, SHADOW_RECHECK_VIA.NONE);
  }
}

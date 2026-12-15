// HYK-419-refused-door-shadow-1 (책임자 판정 2026-12-15 0320 §1 ⓐ · PM 설계 1R
// §Q-B B1 · §Q-C C1 · §다 S2) -- «R형 문»(refused-type door) 순수 판정 코어.
//
// ★왜 만드는가: 은퇴 기록 자동 작성의 기존 문(hyk412-never-consumed-retire-
// core.mjs, 이하 N형)은 «한 번도 소비 안 된 라운드» 위에 지어졌는데, 실제 사고
// (HYK-271 · 398 반납 «후보 0»)는 «기계가 소비를 거부한 라운드»(STALE ·
// 러너 계약 -- 이하 R형)였다. 이 파일은 R형 라운드에 대해 «은퇴 기록을 써도
// 되는가»를 판정만 한다.
//
// ★그림자다: 이 파일의 출력(`OPEN_R` 또는 닫힘 코드)을 읽어 무언가를 쓰거나
// 반납하는 코드는 이 저장소에 없다(그건 S3 몫). 호출자 둘(배달 게이트 줄 ·
// 그림자 CLI 꼬리)은 이 값을 «화면 줄에 적을 뿐» 어떤 결정에도 쓰지 않는다.
//
// ★순수다: 입출력 0 · 시계 0 · 환경 0. import 는 같은 폴더의 영 의존
// retirement-record-core.mjs(사유 낱말 상수) 하나뿐이다. 디스크에서 사실을
// 모으는 일(결과 아카이브 목록 · live 지문 · 공용 재확인 결과)은 호출자의
// 몫이고, 이 파일은 모인 사실만 판정한다.
//
// ★시간 축 없음(PM B1): R형은 «이미 끝났고 영원히 소비 못 받는» 라운드다 --
// STALE 는 라벨 결속·재작성 감지를 다 통과한 뒤에만 나오는 영구 사실이고 러너
// 계약 거부도 영수증 사실이다. 24h 임계(N형 전용 · retirement-auto-author-
// facts.mjs)는 이 파일에 없고, 이 파일은 그 값을 읽지도 넘기지도 않는다.
//
// ★사유는 «낱말»이 아니라 «재확인»이다: 입력 `confirmedReasonCodes` 는 공용
// 재확인 함수(retirement-block-reason-shared.mjs 의
// recheckBlockReasonForAutoAuthorShadow -- live 파일을 다시 읽어 참인 사유만
// 모은 목록)의 결과이지 결과 파일에 적힌 사유 낱말이 아니다. 이 파일은 그
// 목록이 «정확히 1개»이고 그 1개가 거부 상태가 가리키는 사유와 같을 때만
// 통과시킨다(0개 · 2개 이상 · 다른 사유 = 각각 서로 다른 닫힘 코드).
//
// ★위조 변형마다 서로 다른 닫힘 코드(조용히 합치지 않는다):
//   틀린 사유         -> REASON_MISMATCH
//   사유 모호(둘 다 참) -> REASON_AMBIGUOUS
//   사유 재확인 불가    -> REASON_UNCONFIRMED
//   틀린 지문         -> FINGERPRINT_MISMATCH
//   다른 라운드 증거    -> ARCHIVE_ECHO_MISMATCH
//   결과 아카이브 없음   -> ARCHIVE_MISSING
//   아카이브 사본 둘 이상 -> ARCHIVE_AMBIGUOUS
//   봉투 결속 어긋남    -> ENVELOPE_BINDING_INVALID
//   R형 아님          -> NOT_REFUSED_TYPE (판정 대상 아님 -- 호출자는 줄을 내지 않는다)
//   이름표 없음        -> LABEL_MISSING
//   사실 모양 깨짐      -> FACTS_MALFORMED
//
// ⚠️정직 한계: 작성기와 소비자가 같은 공용 재확인 함수를 쓰므로 그 함수의 «공통
// 버그»는 이 판정으로 잡히지 않는다. 이 판정이 지키는 것은 ⑴ 입력이 서술이 아닌
// 파일 사실뿐이라는 점 ⑵ 지문 · task_id 에코 · 사유 «정확히 1개» 세 대조가
// 서로 독립이라는 점이다.
import { RETIREMENT_BLOCK_REASON } from "./retirement-record-core.mjs";

// 거부 상태 낱말은 relay-handshake.mjs 의 RETIREMENT_SIDE_EFFECT_STATES 와 같은
// 값이다(그 파일을 import 하지 않는다 -- 이 파일은 순수 코어다).
export const REFUSED_STATE = Object.freeze({
  STALE: "STALE_DONE_PREDATES_DROP",
  RUNNER_CONTRACT: "CONSUMPTION_REFUSED_RUNNER_CONTRACT",
});

// 거부 상태 -> 그 상태가 «가리키는» 사유(닫힌 대응표 · 한 상태에 사유 하나).
export const REFUSED_STATE_EXPECTED_REASON = Object.freeze({
  [REFUSED_STATE.STALE]: RETIREMENT_BLOCK_REASON.DONE_PREDATES_DROPPED_AT,
  [REFUSED_STATE.RUNNER_CONTRACT]:
    RETIREMENT_BLOCK_REASON.CONSUMPTION_REFUSED_RUNNER_CONTRACT,
});

export const REFUSED_DOOR_CODE = Object.freeze({
  OPEN_R: "OPEN_R",
  NOT_REFUSED_TYPE: "NOT_REFUSED_TYPE",
  LABEL_MISSING: "LABEL_MISSING",
  FACTS_MALFORMED: "FACTS_MALFORMED",
  ARCHIVE_MISSING: "ARCHIVE_MISSING",
  ARCHIVE_ECHO_MISMATCH: "ARCHIVE_ECHO_MISMATCH",
  ARCHIVE_AMBIGUOUS: "ARCHIVE_AMBIGUOUS",
  FINGERPRINT_MISMATCH: "FINGERPRINT_MISMATCH",
  ENVELOPE_BINDING_INVALID: "ENVELOPE_BINDING_INVALID",
  REASON_UNCONFIRMED: "REASON_UNCONFIRMED",
  REASON_AMBIGUOUS: "REASON_AMBIGUOUS",
  REASON_MISMATCH: "REASON_MISMATCH",
});

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function verdict(code, extra = {}) {
  return { code, open: code === REFUSED_DOOR_CODE.OPEN_R, ...extra };
}

// 결과 아카이브 사본 후보 중 «이 라운드의 것»(task_id 에코가 이름표와 같은 것)
// 만 고른다 -- 다른 라운드의 사본은 증거가 아니다. 0개/1개/2개 이상을 닫힘
// 코드로 갈라 돌려준다(통과면 code 없이 archive 한 건).
function selectArchiveForLabel(archives, harnessTaskLabel) {
  if (archives.length === 0) {
    return { code: REFUSED_DOOR_CODE.ARCHIVE_MISSING };
  }
  const echoed = archives.filter(
    (archive) => archive?.taskIdEcho === harnessTaskLabel,
  );
  if (echoed.length === 0) {
    return { code: REFUSED_DOOR_CODE.ARCHIVE_ECHO_MISMATCH };
  }
  if (echoed.length > 1) {
    return { code: REFUSED_DOOR_CODE.ARCHIVE_AMBIGUOUS };
  }
  return { archive: echoed[0] };
}

// 지문 대조 -- 사본의 지문과 live 결과 파일의 지문이 «둘 다 비어 있지 않고»
// 같아야 한다(둘 다 undefined 인 우연한 일치를 통과시키지 않는다).
function checkArchiveEvidence(archive, liveFingerprint) {
  if (
    !isNonEmptyString(archive.fingerprint) ||
    !isNonEmptyString(liveFingerprint) ||
    archive.fingerprint !== liveFingerprint
  ) {
    return REFUSED_DOOR_CODE.FINGERPRINT_MISMATCH;
  }
  // 봉투 결속은 소비자(어댑터)와 같은 의미: false 만 거부, null/undefined(옛
  // 헤더 없는 사본)는 통과 -- 소비자보다 느슨하지도 엄하지도 않게 맞춘다.
  if (archive.envelopeBindingValid === false) {
    return REFUSED_DOOR_CODE.ENVELOPE_BINDING_INVALID;
  }
  return null;
}

// 사유 «정확히 1개 참». 0개 · 2개 이상 · 다른 사유를 각각 다른 코드로 닫는다.
function checkReason(confirmedReasonCodes, refusalState) {
  if (confirmedReasonCodes.length === 0) {
    return REFUSED_DOOR_CODE.REASON_UNCONFIRMED;
  }
  if (confirmedReasonCodes.length > 1) {
    return REFUSED_DOOR_CODE.REASON_AMBIGUOUS;
  }
  if (confirmedReasonCodes[0] !== REFUSED_STATE_EXPECTED_REASON[refusalState]) {
    return REFUSED_DOOR_CODE.REASON_MISMATCH;
  }
  return null;
}

// facts:
//   refusalState          거부 상태 낱말(REFUSED_STATE 값) -- 아니면 R형이 아니다
//   harnessTaskLabel      이 라운드의 이름표(live 결과 파일이 선언한 task_id)
//   liveFingerprint       live 결과 파일의 지문
//   archives              [{path, taskIdEcho, fingerprint, envelopeBindingValid}]
//                         -- 보관함 `rounds/<role>-r<N>.md` 전부(거르지 않은 목록)
//   confirmedReasonCodes  공용 재확인이 «참»이라 한 사유 낱말 목록
// 던지지 않는다. 사실 모양이 깨졌으면 FACTS_MALFORMED.
export function judgeRefusedDoor(facts) {
  if (facts === null || typeof facts !== "object") {
    return verdict(REFUSED_DOOR_CODE.FACTS_MALFORMED);
  }
  const { refusalState, harnessTaskLabel, liveFingerprint } = facts;
  const refusedStates = Object.values(REFUSED_STATE);
  if (!refusedStates.includes(refusalState)) {
    return verdict(REFUSED_DOOR_CODE.NOT_REFUSED_TYPE);
  }
  if (!isNonEmptyString(harnessTaskLabel)) {
    return verdict(REFUSED_DOOR_CODE.LABEL_MISSING, { refusalState });
  }
  if (
    !Array.isArray(facts.archives) ||
    !Array.isArray(facts.confirmedReasonCodes)
  ) {
    return verdict(REFUSED_DOOR_CODE.FACTS_MALFORMED, { refusalState });
  }
  const selected = selectArchiveForLabel(facts.archives, harnessTaskLabel);
  if (selected.code) return verdict(selected.code, { refusalState });
  const evidenceCode = checkArchiveEvidence(selected.archive, liveFingerprint);
  if (evidenceCode) return verdict(evidenceCode, { refusalState });
  const reasonCode = checkReason(facts.confirmedReasonCodes, refusalState);
  if (reasonCode) return verdict(reasonCode, { refusalState });
  return verdict(REFUSED_DOOR_CODE.OPEN_R, {
    refusalState,
    reason: facts.confirmedReasonCodes[0],
    archivePath: selected.archive.path,
  });
}

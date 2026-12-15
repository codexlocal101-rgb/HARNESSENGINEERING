// HYK-419-gate-author-1 (S3 · 책임자 판정 2026-12-15 1320 질문 셋 모두 «추천대로»;
// PM 설계 1R §다 S3 · §바-1 · §바-2) -- «다음 배달 게이트가 은퇴 기록을 한 번 쓴다».
//
// ★무엇인가: 소비를 기계가 거부한 라운드(R형 -- STALE · 러너 계약)가 은퇴 기록 없이
// 자리(admission 예약)를 막고 있을 때, 다음 배달 게이트(dispatch-gate-decision.mjs)가
// 그 라운드의 은퇴 기록을 «한 번» 쓸 수 있게 하는 «작성 판단 + 한 번만 쓰기» 모듈이다.
// 기록을 받아 라운드를 허용하고 자리를 반납하는 일은 «기존 소비자»(게이트 은퇴 축 ·
// admission-completion-adapter)가 하며, 이 파일은 그 소비자의 판정 줄을 한 줄도 건드리지
// 않는다(이 파일이 하는 일은 파일 1개를 쓰는 것뿐이다).
//
// ★표지(retire-author-write.flag)가 없으면 이 모듈은 «아무것도 하지 않는다»: 첫 줄에서
// 표지를 확인하고(없음 · 확인이 던짐 = 꺼짐) 곧바로 `{attempted:false}` 로 돌아간다 --
// 디스크 읽기 · 판정 함수 호출 · 쓰기 0. 게이트의 결정 · 종료 코드 · 화면 · 원장 · 파일 목록은
// 이 모듈이 없던 판과 바이트가 같다(시험 `retirement-gate-author.test.mjs` §A 칸).
//
// ★쓰는 조건(전부 참일 때만 · 하나라도 아니면 닫힘 낱말을 돌려주고 쓰지 않는다):
//   1. 표지가 켜져 있다.
//   2. 호출 지점이 «다음 배달 게이트»(DELIVERY_GATE)다 -- 소비 거부 길(relay-handshake)은
//      이 모듈을 부르지 않으며, 다른 지점 낱말로 불려도 거부한다(CALL_SITE_REFUSED).
//   3. 게이트 시점(결과 아카이브 보관 «뒤»)의 R형 문이 열렸다(judgeRefusedDoor = OPEN_R).
//   4. 사유 재확인이 «정확히 1개 참»이고 그 사유가 R형 문이 가리킨 사유와 같다.
//   5. 후속 이름표(= 게이트가 지금 배달하려는 task 의 task_id)가 있고 이 라운드의 이름표와
//      «다르다»(같으면 «같은 라운드를 다시 보내는 것»이라 은퇴 선언이 되지 않는다).
//   6. 이 라운드의 이름표를 가진 은퇴 기록이 아직 없다(한 번만 쓰기).
// 쓰기는 «배타적 생성»(flag "wx")이라 동시에 두 호출이 같은 파일 이름을 노려도 하나만
// 만들어지고 다른 하나는 WRITE_FAILED 로 접힌다(덮어쓰기 0).
//
// ★쓰기 실패는 배달을 막지 않는다: 이 모듈의 반환은 «낱말 하나»이고 던지지 않는다
// (작성기 예외 · 쓰기 거부 · 경로 없음 · 판정 함수 예외 모두 ERROR / WRITE_FAILED 로 접힘).
//
// ★successorLabel 대조는 «기록만»이다: `compareSuccessorLabels` 는 순수 함수이고, 게이트가
// 그 결과를 그림자 줄 한 줄에 적을 뿐 결정에는 쓰지 않는다(Q3).
//
// ⚠️정직 한계 (설계 §바-1 «헛시험 정직» 그대로):
//   - 작성기(여기)와 소비자(게이트 은퇴 축 · 어댑터)는 «같은 공용 재확인 함수»
//     (retirement-block-reason-shared.mjs)를 쓴다 -- 그 함수의 공통 버그는 이 모듈의
//     시험으로 잡히지 않는다. 지키는 것은 ⑴ 입력이 서술이 아닌 파일 사실뿐 ⑵ 작성(게이트
//     프로세스)과 대조(재독 · 별 프로세스 어댑터)의 시점·프로세스 분리 ⑶ 시험이 작성기가
//     아닌 «실제 소비자»로 거부를 증명한다는 점이다.
//   - `rounds/` 위조(워크트리 쓰기 권한자) · 이미 반납된 예약은 되돌리지 못한다(설계 §바-2).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// 표지 기본 경로의 «관제실 루트» 는 글자로 적지 않고 pm-guard.mjs 의 CONTROL_ROOM_ROOT
// (설치기가 대상마다 한 줄을 바꿔 쓰는 상수)에서 파생한다 -- 그림자 CLI
// (retirement-auto-author-shadow-cli.mjs)와 같은 출처다. 그 CLI 를 import 하지 않는 까닭:
// 그 CLI 는 이 게이트를 import 하므로 순환이 되고, 무거운 형제 여럿(facts · core ·
// ledger-pointer-shared …)이 게이트 정적 import 에 딸려 온다. 표지 해석의 «값 동치»는
// 시험이 CLI 의 `resolveRetireAuthorWriteFlagPath` 와 직접 대조해 고정한다.
import { CONTROL_ROOM_ROOT } from "./pm-guard.mjs";
import { writeRetirementRecord } from "./retirement-record-writer.mjs";

// 표지 환경변수 이름 · 기본 경로는 그림자 CLI 와 같은 값이다(시험이 동치를 대조한다).
export const GATE_AUTHOR_FLAG_ENV = "RETIRE_AUTHOR_WRITE_FLAG_PATH";
export const GATE_AUTHOR_FLAG_DEFAULT_PATH = `${CONTROL_ROOM_ROOT}/retire-author-write.flag`;

// 이 모듈이 쓴 기록임을 나타내는 evidence.source -- 게이트가 «자기 기록»일 때만 반납 호출을
// 걸 수 있게 한다(사람이 쓴 기록에는 반납 호출을 걸지 않는다).
export const GATE_AUTHOR_RECORD_SOURCE = "retirement-gate-author";

export const GATE_AUTHOR_CALL_SITE = Object.freeze({
  DELIVERY_GATE: "DELIVERY_GATE",
});

// 닫힌 결과 낱말(자유 글 복사 0 -- 화면 줄에는 이 낱말만 실린다).
export const GATE_AUTHOR_OUTCOME = Object.freeze({
  CALL_SITE_REFUSED: "CALL_SITE_REFUSED",
  DOOR_CLOSED: "DOOR_CLOSED",
  REASON_NOT_EXACTLY_ONE: "REASON_NOT_EXACTLY_ONE",
  REASON_DISAGREES_WITH_DOOR: "REASON_DISAGREES_WITH_DOOR",
  SUCCESSOR_MISSING: "SUCCESSOR_MISSING",
  SUCCESSOR_NOT_DISTINCT: "SUCCESSOR_NOT_DISTINCT",
  ALREADY_RECORDED: "ALREADY_RECORDED",
  WROTE: "WROTE",
  WRITE_FAILED: "WRITE_FAILED",
  ERROR: "ERROR",
});

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function toPosixPath(p) {
  return String(p).replace(/\\/g, "/");
}

// 그림자 CLI 의 resolveRetireAuthorWriteFlagPath 와 같은 규칙(env 가 비어 있지 않으면 env,
// 아니면 관제실 아래 기본 경로).
// ⚠️길이만 본다(공백만 있는 값도 «설정된 값») -- 그림자 CLI 의 isNonEmptyString 과 같은 의미다.
export function resolveGateAuthorFlagPath(env = process.env) {
  const fromEnv = env?.[GATE_AUTHOR_FLAG_ENV];
  return typeof fromEnv === "string" && fromEnv.length > 0
    ? fromEnv
    : GATE_AUTHOR_FLAG_DEFAULT_PATH;
}

// 표지 «존재» 검사 -- 확인하다 던지면(권한 · 경로 형식) «없음» 으로 접는다(꺼짐이 안전측).
export function isGateAuthorFlagOn(env = process.env, existsFn = existsSync) {
  try {
    return existsFn(resolveGateAuthorFlagPath(env)) === true;
  } catch {
    return false;
  }
}

// Q3 -- 기록의 후속 이름표와 지금 배달하려는 라벨의 대조(순수). 결정에는 쓰이지 않는다.
//   MATCH     둘 다 있고 같다
//   MISMATCH  둘 다 있고 다르다
//   NONE      어느 한쪽이라도 없다(빈 값 · 비문자열)
export function compareSuccessorLabels(recordSuccessorLabel, deliveringLabel) {
  if (
    !isNonEmptyString(recordSuccessorLabel) ||
    !isNonEmptyString(deliveringLabel)
  ) {
    return "NONE";
  }
  return recordSuccessorLabel === deliveringLabel ? "MATCH" : "MISMATCH";
}

// 한 번만 쓰기 가드 -- 이 라운드(role + 이름표)를 가리키는 은퇴 기록이 이미 있으면 true.
// 게이트가 은퇴 기록을 읽는 방식과 같다(파일 이름 규칙 · 손상 파일은 건너뜀).
function hasRecordForRound({ harnessDir, role, harnessTaskLabel, readdirFn }) {
  const retirementsDir = join(harnessDir, "retirements");
  let names;
  try {
    names = readdirFn(retirementsDir);
  } catch {
    return false;
  }
  const roleUpper = String(role).toUpperCase();
  const pattern = new RegExp(`^${roleUpper}-retire-r\\d+\\.json$`, "i");
  for (const name of names) {
    if (!pattern.test(name)) continue;
    try {
      const record = JSON.parse(
        readFileSync(join(retirementsDir, name), "utf8"),
      );
      if (
        record?.role === roleUpper &&
        record?.harnessTaskLabel === harnessTaskLabel
      ) {
        return true;
      }
    } catch {
      // 손상/미완성 쓰기 -- 게이트와 같이 건너뛴다.
    }
  }
  return false;
}

// 배타적 생성(flag "wx") -- 작성기(retirement-record-writer.mjs)의 writeFileFn 자리에 꽂는다.
// 같은 이름의 파일이 이미 있으면 던지고, 작성기가 그것을 {ok:false} 로 접는다(덮어쓰기 0).
function writeExclusive(path, data, encoding) {
  writeFileSync(path, data, { encoding, flag: "wx" });
}

function closed(outcome, extra = {}) {
  return { attempted: true, outcome, ...extra };
}

// R형 문이 «열리지 않았으면» 닫힘 결과, 열렸으면 null.
function doorClosedResult(judged) {
  if (judged?.open === true) return null;
  return closed(GATE_AUTHOR_OUTCOME.DOOR_CLOSED, {
    door: String(judged?.code ?? "UNKNOWN"),
  });
}

// 사유 재확인이 «정확히 1개 참» 이 아니거나 그 1개가 문이 가리킨 사유와 다르면 닫힘 결과.
function reasonClosedResult(judged, recheck) {
  if (
    recheck?.confirmed !== true ||
    !Array.isArray(recheck.confirmedCodes) ||
    recheck.confirmedCodes.length !== 1
  ) {
    return closed(GATE_AUTHOR_OUTCOME.REASON_NOT_EXACTLY_ONE);
  }
  if (recheck.confirmedCodes[0] !== judged.reason) {
    return closed(GATE_AUTHOR_OUTCOME.REASON_DISAGREES_WITH_DOOR);
  }
  return null;
}

// 후속 이름표가 없거나 이 라운드의 이름표와 같으면 닫힘 결과.
function successorClosedResult(successorLabel, harnessTaskLabel) {
  if (!isNonEmptyString(successorLabel)) {
    return closed(GATE_AUTHOR_OUTCOME.SUCCESSOR_MISSING);
  }
  if (successorLabel === harnessTaskLabel) {
    return closed(GATE_AUTHOR_OUTCOME.SUCCESSOR_NOT_DISTINCT);
  }
  return null;
}

// 문 · 사유 · 후속 이름표 세 확인을 순서대로. 닫히면 {closed}, 전부 통과하면 사실 묶음.
// 판정 함수는 «표지가 켜진 뒤»에만 호출된다(꺼짐에서는 호출조차 되지 않는다).
function evaluateAuthorChecks(input) {
  const judged = input.judgeRefusedDoorFn();
  const doorClosed = doorClosedResult(judged);
  if (doorClosed) return { closed: doorClosed };
  const recheck = input.recheckFn();
  const reasonClosed = reasonClosedResult(judged, recheck);
  if (reasonClosed) return { closed: reasonClosed };
  const successorLabel = input.successorFn();
  const successorClosed = successorClosedResult(
    successorLabel,
    input.harnessTaskLabel,
  );
  if (successorClosed) return { closed: successorClosed };
  return { judged, recheck, successorLabel };
}

// 작성기에 넘기는 기록 내용(손으로 적은 기대값을 시험이 고정한다).
function buildRecordParams(input, { judged, recheck, successorLabel }) {
  return {
    role: String(input.role).toUpperCase(),
    harnessDir: input.harnessDir,
    harnessTaskLabel: input.harnessTaskLabel,
    archivePath: toPosixPath(judged.archivePath),
    archiveFingerprintClaimed: input.liveFingerprint,
    blockReasonCode: recheck.reason,
    successorLabel,
    recordedAt: input.now(),
    evidence: {
      source: GATE_AUTHOR_RECORD_SOURCE,
      callSite: input.callSite,
      refusedDoor: judged.code,
      refusalState: judged.refusalState,
      recheckVia: recheck.via,
    },
    evidenceReceiptPath:
      recheck.evidenceReceiptPath === undefined
        ? undefined
        : toPosixPath(recheck.evidenceReceiptPath),
    writeFileFn: writeExclusive,
  };
}

function recordRelPathOf(writeOutcome) {
  return toPosixPath(
    join("retirements", String(writeOutcome.path).split(/[\\/]/).pop()),
  );
}

function runAuthor(input) {
  if (!isGateAuthorFlagOn(input.env, input.flagExistsFn)) {
    return { attempted: false };
  }
  if (input.callSite !== GATE_AUTHOR_CALL_SITE.DELIVERY_GATE) {
    return closed(GATE_AUTHOR_OUTCOME.CALL_SITE_REFUSED);
  }
  const checks = evaluateAuthorChecks(input);
  if (checks.closed) return checks.closed;
  if (
    hasRecordForRound({
      harnessDir: input.harnessDir,
      role: input.role,
      harnessTaskLabel: input.harnessTaskLabel,
      readdirFn: input.readdirFn,
    })
  ) {
    return closed(GATE_AUTHOR_OUTCOME.ALREADY_RECORDED);
  }
  const written = input.writeRecordFn(buildRecordParams(input, checks));
  if (written?.ok !== true) return closed(GATE_AUTHOR_OUTCOME.WRITE_FAILED);
  return closed(GATE_AUTHOR_OUTCOME.WROTE, {
    recordRelPath: recordRelPathOf(written),
  });
}

// 진입점. 항상 «객체 하나»를 돌려주고 던지지 않는다.
//   { attempted:false }                                  표지 꺼짐 -- 아무것도 하지 않았다
//   { attempted:true, outcome, door?, recordRelPath? }   표지 켜짐 -- outcome 은 위 닫힌 낱말
// 입력:
//   env · callSite · role · harnessDir · harnessTaskLabel · liveFingerprint
//   judgeRefusedDoorFn()   게이트 시점 R형 문 판정(디스크 사실 -> judgeRefusedDoor 결과)
//   recheckFn()            공용 사유 재확인(recheckBlockReasonForAutoAuthorShadow 결과)
//   successorFn()          지금 배달하려는 task 의 이름표(없으면 null)
//   (시험 주입) flagExistsFn · now · readdirFn · writeRecordFn
export function authorRetirementRecordAtGate(input) {
  try {
    return runAuthor({
      env: process.env,
      flagExistsFn: existsSync,
      now: () => new Date().toISOString(),
      readdirFn: readdirSync,
      writeRecordFn: writeRetirementRecord,
      ...input,
    });
  } catch {
    return closed(GATE_AUTHOR_OUTCOME.ERROR);
  }
}

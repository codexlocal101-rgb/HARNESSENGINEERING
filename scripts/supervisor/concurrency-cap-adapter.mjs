// HYK-193 1R (coder-task.md §2, §3) -- 동시 실행 전역 상한 값 어댑터.
//
// 배경: 서명 패킷 `PKT-20260807-SUPERVISOR-CONCURRENCY-ADDENDUM-V1` S-5 --
// "상한은 고정 숫자가 아니라 한용이 정한 현재 값이며, supervisor는 그
// 값을 읽어서 쓴다(스스로 정하지 않는다). 상한을 코드에 상수로 박아
// 두면 이 게이트는 미충족(값의 출처가 한용이어야 한다)". concurrency-
// core.mjs는 «I/O 0»을 비타협으로 선언한 코어이므로(그 파일 머리 참조),
// 값을 읽는 일은 코어 밖인 이 파일이 한다 -- ★새로 발명하지 않고
// `approver-allowlist.json` + `approval-authority-adapter.mjs`의 선례를
// 그대로 따른다: schema_version이 있는 작은 커밋 JSON + throw로 판정을
// 대신하지 않는 fail-closed 어댑터.
//
// 이 어댑터가 정하지 않는 것:
// - 값이 무엇이어야 하는가(한용 몫, coder-task.md §2 -- 이 어댑터는
//   숫자를 고르지 않고 파일에 적힌 값을 그대로 옮길 뿐이다).
// - 값 파일 변경 승인 절차 자체를 강제하지 않는다 -- 그 강제는 브랜치
//   보호(PR + 사람 승인)이며 이 파일 밖의 일이다(approver-allowlist와
//   같은 방식, coder-task.md §2).
//
// 정직 한계(S11):
// - live=false -- 이 어댑터를 부르는 상시 실행기는 아직 없다(호출자
//   없음, coder-task.md §8-3). 도입 시 호출자는 이 어댑터의 성공
//   반환값(`cap`)을 concurrency-core.mjs의 `judgeConcurrency` 인자
//   `globalCap`에 그대로 주입해야 한다 -- 이 어댑터 자신은
//   judgeConcurrency를 호출하지 않는다(결선은 이 조각의 범위 밖).
// - `origin/master` 판본이 아니라 **호출자가 넘긴 경로의 작업 트리
//   내용**을 읽는다(approval-authority-adapter.readApproverAllowlist와
//   달리 git blob을 거치지 않는다) -- 이 값 파일은 GitHub 승인 판정에
//   쓰이는 것이 아니라 로컬 프로세스가 읽는 설정이므로, 판본 고정
//   요구가 없다(그 요구가 필요해지면 다음 사이클 몫).
//
// 비타협(coder-task.md §3):
// - throw로 판정을 대신하지 않는다 -- 모든 경로가 실패 객체를
//   반환한다(approval-authority-adapter.mjs 선례 그대로).
// - fail-closed -- 파일 부재·읽기 실패·JSON 파싱 실패·스키마
//   불일치(`schema_version` 불일치 포함)·`global_hard_cap`이 음이 아닌
//   정수가 아님, 전부 실패 객체다. ⛔어떤 경로도 숫자 기본값으로
//   폴백하지 않는다 -- 그 폴백이 곧 되살아난 코드 상수다(한용 14:47
//   확정, coder-task.md §2).

import { readFileSync, statSync } from "node:fs";
// HYK-474 조각 B 6R: 「아래」 판정의 위치 + 신원은 공용 모듈이 한다(이 파일에 자체 층 없음).
import { resolveWriteTarget } from "../check/path-identity.mjs";

export const CONCURRENCY_CAP_REASON = Object.freeze({
  INVALID_ARGUMENTS: "INVALID_ARGUMENTS",
  FILE_UNREADABLE: "FILE_UNREADABLE",
  MALFORMED_JSON: "MALFORMED_JSON",
  SCHEMA_MISMATCH: "SCHEMA_MISMATCH",
});

export const CONCURRENCY_CAP_SCHEMA_VERSION = "concurrency-cap/v1";

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isNonNegativeInteger(v) {
  return (
    typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0
  );
}
function isNonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

// isWellFormedCapSchema -- schema_version이 정확히 이 값이 아니면(누락·
// 타입 불일치·다른 버전 문자열 전부) 스키마 불일치다. approval-
// authority-adapter.mjs의 재작업 2R P1-3과 같은 원칙: schema_version
// 필드 자체도 스키마 검사 대상이다.
function isWellFormedCapSchema(parsed) {
  return (
    isPlainObject(parsed) &&
    parsed.schema_version === CONCURRENCY_CAP_SCHEMA_VERSION &&
    isNonNegativeInteger(parsed.global_hard_cap)
  );
}

// readConcurrencyCap({capPath, readFn}) ->
//   {ok:true, cap, capPath} | {ok:false, reason, detail}
//
// readFn은 시험 주입용(기본 fs.readFileSync) -- 이 함수 자신은 그 인자로
// 받은 함수(또는 fs.readFileSync) 외의 I/O 표면을 열지 않는다.
export function readConcurrencyCap(args) {
  if (!isPlainObject(args)) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS,
      detail: "readConcurrencyCap arguments missing/invalid",
    };
  }
  const { capPath, readFn } = args;
  if (!isNonEmptyString(capPath)) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS,
      detail: "capPath missing/invalid",
    };
  }
  const read = readFn === undefined ? readFileSync : readFn;
  if (typeof read !== "function") {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS,
      detail: "readFn must be a function when provided",
    };
  }

  let raw;
  try {
    raw = read(capPath, "utf8");
  } catch (err) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.FILE_UNREADABLE,
      detail: err && err.message ? err.message : String(err),
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.MALFORMED_JSON,
      detail: err && err.message ? err.message : String(err),
    };
  }

  if (!isWellFormedCapSchema(parsed)) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.SCHEMA_MISMATCH,
      detail:
        "schema mismatch (schema_version must equal " +
        JSON.stringify(CONCURRENCY_CAP_SCHEMA_VERSION) +
        ", global_hard_cap must be a non-negative integer)",
    };
  }

  return { ok: true, cap: parsed.global_hard_cap, capPath };
}

// ===========================================================================
// HYK-474 조각 A (책임자 판정 2222 §2) -- 상한 «덮어쓰기» 판정(순수 함수).
//
// 설계: 덮어쓰기는 저장소 밖 관제실 파일 1개(`concurrency-cap-override.json`)
// 에 두고, 이 어댑터는 그 파일 «내용»을 받아 지금 적용할 상한을 판정만
// 한다(I/O 0 -- 파일 읽기·존재 확인은 호출자가 주입: `overrideText` ·
// `refExists`). 저장소가 한용 병합으로 고정하는 앵커는 `concurrency-cap.json`
// 의 두 키뿐이다: `override_ceiling`(상한의 상한) · `override_max_hours`
// (만료 상한). 이 판정은 거기서 한 걸음도 더 넓히지 않는다.
//
// 규칙(전부 «하나라도 어기면 저장소 값 + 사유 상태»):
// - 기록 필수: reason · reason_ref · written_at · expires_at ·
//   written_by.role · extension_count 하나라도 비면 UNRECORDED.
// - «올리는»(값 > 저장소 값) 덮어쓰기는 reason_ref 가 `보내는함`(책임자
//   판정) 폴더 아래여야 한다. «내리는» 것은 reason_ref 가 실존하기만 하면
//   된다(ORCH 단독). 위반은 UNRECORDED.
// - reason_ref 는 올림 · 내림 모두 «실존하는 일반 파일»이어야 하고(폴더 · 없는
//   경로 = UNRECORDED), 경로에 `.` · `..` · 빈 칸이 하나라도 있으면 정규화하지
//   않고 거부한다(fail-closed · 검토 1R P1).
// - 상한의 상한 초과는 «깎아 쓰지 않는다»(clamp 0) -- 파일 전체를 무시하고
//   ABOVE_CEILING. 깎아 쓰면 기록되지 않은 값이 조용히 적용되기 때문이다.
// - 만료(지금 >= expires_at)는 EXPIRED. 창(expires - written)이 0 이하이거나
//   override_max_hours 를 넘으면 WINDOW_INVALID. written_at 이 지금보다 5분
//   넘게 미래면 FUTURE_DATED.
// - 저장소 정책 키가 없거나 형식이 틀리면 POLICY_UNSET(코드 기본값 0 · S-5).
// - 깨진 JSON · 스키마 불일치 · 값 형식 오류는 MALFORMED -- ⛔throw 하지
//   않고 저장소 값으로 돌아간다(배달을 막지 않는다. 막는 것은 저장소 값을
//   못 읽을 때의 기존 fail-closed 뿐).
//
// 정직 한계: 덮어쓰기 파일 · reason_ref 가 가리키는 문서 · 받는함 통지는
// 전부 ORCH 가 쓸 수 있다 -- 위조 방지가 아니다. 이 판정이 ORCH 가 손댈 수
// 없는 앵커는 저장소 두 키뿐이며, 최악은 «상한의 상한 이하 값을
// max_hours 동안, 다시 쓰면 무한 연장»이다. 연장마다 sha 가 바뀌어 새
// 통지가 남는다는 것이 «보이게 하는» 수단의 전부다.
// ===========================================================================

export const CAP_OVERRIDE_SCHEMA_VERSION = "concurrency-cap-override/v1";

export const CAP_OVERRIDE_STATUS = Object.freeze({
  APPLIED: "APPLIED",
  ABSENT: "ABSENT",
  EXPIRED: "EXPIRED",
  UNRECORDED: "UNRECORDED",
  ABOVE_CEILING: "ABOVE_CEILING",
  MALFORMED: "MALFORMED",
  POLICY_UNSET: "POLICY_UNSET",
  WINDOW_INVALID: "WINDOW_INVALID",
  FUTURE_DATED: "FUTURE_DATED",
  // HYK-474 조각 B -- «근거 뿌리» 인자가 있는 호출(strict)에서만 나오는 사유.
  ROOT_UNSET: "ROOT_UNSET",
  ROLE_NOT_ORCH: "ROLE_NOT_ORCH",
  REF_UNSAFE_PATH: "REF_UNSAFE_PATH",
  REF_OUTSIDE_ROOT: "REF_OUTSIDE_ROOT",
});

// time-authority.mjs MAX_FUTURE_SKEW_MS 와 같은 값(5분). 새 import 를 만들지
// 않기 위해 값만 옮겼다 -- ⚠️두 값이 어긋나도 시험이 잡지 못한다(시험은
// time-authority.mjs 를 읽지 않고 이 파일의 5분 경계만 고정한다 · 검토 1R P2-4).
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;
const KST_OFFSET = "+09:00";
const KST_STAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) KST$/;
const OUTBOX_SEGMENT = "보내는함";
const REASON_MAX_CHARS = 200;

// "YYYY-MM-DD HH:MM:SS KST" -> epoch ms | null (+09:00 으로 명시 파싱 -- TZ 무관)
function parseKstStamp(value) {
  if (typeof value !== "string") return null;
  const m = KST_STAMP.exec(value);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}${KST_OFFSET}`);
  if (Number.isNaN(ms)) return null;
  // V8 은 2026-02-31 같은 «없는 날»을 다음 달로 굴려 받아 준다 -- KST 로 다시
  // 써 본 값이 글자 그대로 같을 때만 실재하는 시각이다.
  const kstRoundTrip = new Date(ms + 9 * MS_PER_HOUR).toISOString();
  return kstRoundTrip.slice(0, 19) === `${m[1]}T${m[2]}` ? ms : null;
}

function toEpochMs(now) {
  if (typeof now === "number" && Number.isFinite(now)) return now;
  if (now instanceof Date) return now.getTime();
  if (typeof now === "string") {
    const ms = Date.parse(now);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

// «올리는» 덮어쓰기의 근거 경로가 `보내는함` 폴더 «아래»인가 -- 마지막 칸
// (파일 이름)은 세지 않는다(파일 이름에 낱말만 넣어서는 통과 못 한다).
function isUnderOutbox(refPath) {
  const segments = refPath.replace(/\\/g, "/").split("/");
  return segments.slice(0, -1).includes(OUTBOX_SEGMENT);
}

// reason_ref 경로에 빈 칸 · `.` · `..` (점과 공백뿐인 칸 포함) 이 하나라도 있는가.
// 정규화하지 않고 «거부»한다(fail-closed) -- `..` 는 OS 가 글자 단위로 먼저 접어서
// 글자로는 보내는함인데 실제 위치는 받는함인 경로를 만들 수 있다. 절대 경로의
// 앞머리(드라이브 `D:\` · 루트 `/` · UNC `\\`)는 빈 칸으로 세지 않는다.
const ROOT_PREFIX = /^(?:[A-Za-z]:[\\/]|[\\/]{1,2})/;
const DEGENERATE_SEGMENT = /^[. ]*$/;
function hasNonCanonicalSegment(refPath) {
  const rest = refPath.replace(ROOT_PREFIX, "");
  return rest.split(/[\\/]/).some((seg) => DEGENERATE_SEGMENT.test(seg));
}

function isRecordedString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

// readCapPolicy({capPath, readFn}) -> readConcurrencyCap 와 같은 실패 객체 |
//   {ok:true, cap, capPath, ceiling, maxHours}
//
// 파일을 «한 번만» 읽는다(값과 정책 키가 같은 읽기에서 나온다). 기존
// readConcurrencyCap 은 그대로 부르고, 그 안으로 가는 readFn 만 감싼다.
export function readCapPolicy(args) {
  let rawSeen;
  let callArgs = args;
  if (
    isPlainObject(args) &&
    (args.readFn === undefined || typeof args.readFn === "function")
  ) {
    const inner = args.readFn === undefined ? readFileSync : args.readFn;
    callArgs = {
      ...args,
      readFn: (p, enc) => {
        rawSeen = inner(p, enc);
        return rawSeen;
      },
    };
  }
  const base = readConcurrencyCap(callArgs);
  if (!base.ok) return base;
  const parsed = JSON.parse(rawSeen);
  const ceiling = isNonNegativeInteger(parsed.override_ceiling)
    ? parsed.override_ceiling
    : null;
  const hours = parsed.override_max_hours;
  const maxHours =
    typeof hours === "number" && Number.isFinite(hours) && hours > 0
      ? hours
      : null;
  return { ...base, ceiling, maxHours };
}

function blankView(repo) {
  return {
    applied: repo.cap,
    source: "repo",
    repo: repo.cap,
    ceiling: isNonNegativeInteger(repo.ceiling) ? repo.ceiling : null,
    maxHours:
      typeof repo.maxHours === "number" &&
      Number.isFinite(repo.maxHours) &&
      repo.maxHours > 0
        ? repo.maxHours
        : null,
    status: CAP_OVERRIDE_STATUS.ABSENT,
    detail: "",
    overrideValue: null,
    expires: null,
    extensionCount: null,
    reason: null,
    reasonRef: null,
  };
}

function verdict(status, detail) {
  return { status, detail };
}

// 문서에서 «보여 줄 수 있는» 값만 view 에 옮긴다(거절된 파일이라도 연장
// 횟수 · 만료 · 근거가 사람 눈에 남도록).
function captureView(view, doc) {
  if (isNonNegativeInteger(doc.global_hard_cap)) {
    view.overrideValue = doc.global_hard_cap;
  }
  if (isNonNegativeInteger(doc.extension_count)) {
    view.extensionCount = doc.extension_count;
  }
  if (parseKstStamp(doc.expires_at) !== null) view.expires = doc.expires_at;
  if (isRecordedString(doc.reason)) {
    view.reason = doc.reason
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, REASON_MAX_CHARS);
  }
  if (isRecordedString(doc.reason_ref)) view.reasonRef = doc.reason_ref;
}

function checkShape(doc) {
  if (doc.schema_version !== CAP_OVERRIDE_SCHEMA_VERSION) {
    return verdict(
      CAP_OVERRIDE_STATUS.MALFORMED,
      `schema_version must equal ${JSON.stringify(CAP_OVERRIDE_SCHEMA_VERSION)}`,
    );
  }
  if (!isNonNegativeInteger(doc.global_hard_cap)) {
    return verdict(
      CAP_OVERRIDE_STATUS.MALFORMED,
      "global_hard_cap must be a non-negative integer",
    );
  }
  return null;
}

function checkRecorded(doc) {
  const missing = ["reason", "reason_ref", "written_at", "expires_at"].filter(
    (k) => !isRecordedString(doc[k]),
  );
  if (
    !isPlainObject(doc.written_by) ||
    !isRecordedString(doc.written_by.role)
  ) {
    missing.push("written_by.role");
  }
  if (!isNonNegativeInteger(doc.extension_count)) {
    missing.push("extension_count");
  }
  if (missing.length === 0) return null;
  return verdict(
    CAP_OVERRIDE_STATUS.UNRECORDED,
    `required record field(s) missing/empty: ${missing.join(", ")}`,
  );
}

function checkWindow(doc, repo, nowMs) {
  const written = parseKstStamp(doc.written_at);
  const expires = parseKstStamp(doc.expires_at);
  if (written === null || expires === null) {
    return verdict(
      CAP_OVERRIDE_STATUS.MALFORMED,
      'written_at / expires_at must look like "YYYY-MM-DD HH:MM:SS KST"',
    );
  }
  const windowMs = expires - written;
  if (windowMs <= 0 || windowMs > repo.maxHours * MS_PER_HOUR) {
    return verdict(
      CAP_OVERRIDE_STATUS.WINDOW_INVALID,
      `expires_at - written_at must be > 0 and <= override_max_hours (${repo.maxHours}h)`,
    );
  }
  if (written - nowMs > MAX_FUTURE_SKEW_MS) {
    return verdict(
      CAP_OVERRIDE_STATUS.FUTURE_DATED,
      "written_at is more than 5 minutes in the future",
    );
  }
  return null;
}

function refIsPresent(refExists, refPath) {
  try {
    return typeof refExists === "function" && refExists(refPath) === true;
  } catch {
    return false;
  }
}

function checkReason(doc, repo, refExists) {
  // 올림 · 내림 · 같은 값 모두 같은 규칙(검토 1R P1): 모양 거부 -> 실존 일반 파일.
  if (hasNonCanonicalSegment(doc.reason_ref)) {
    return verdict(
      CAP_OVERRIDE_STATUS.UNRECORDED,
      "reason_ref path has an empty, '.' or '..' segment (not normalised, rejected)",
    );
  }
  if (!refIsPresent(refExists, doc.reason_ref)) {
    return verdict(
      CAP_OVERRIDE_STATUS.UNRECORDED,
      "reason_ref does not point at an existing file",
    );
  }
  if (doc.global_hard_cap > repo.cap && !isUnderOutbox(doc.reason_ref)) {
    return verdict(
      CAP_OVERRIDE_STATUS.UNRECORDED,
      `raising the cap requires reason_ref under a ${OUTBOX_SEGMENT} folder (owner ruling)`,
    );
  }
  return null;
}

// ===========================================================================
// HYK-474 조각 B (책임자 판정 0220 §2 · 0620 §3-1 · 1247 §3 · 1320 §2) -- 근거 뿌리.
//
// `resolveEffectiveCap` 에 `evidenceRoot` 인자가 «주어지면»(문자열 또는 null =
// strict) 위 조각 A 판정이 전부 통과한 «APPLIED 후보» 에 한해 아래를 더 건다:
//   1. written_by.role 이 정확히 "ORCH" 인가(대소문자 · 앞뒤 공백 무시 안 함 --
//      덮어쓰기 파일은 ORCH 도구가 정확히 이 낱말로 쓰므로 느슨하게 받을 이유가
//      없다 · fail-closed).
//   2. reason_ref 에 `\\?\` `\\.\` `\??\` 접두 · 명명 파이프 · 드라이브 문자 말고
//      `:`(대체 스트림) · NUL 이 있으면 거부(뿌리 인자와 무관 -- 내림에도 건다).
//   3. 뿌리 인자가 null 이면 «올림 · 내림 · 같은 값 모두» 무조건 무시(ROOT_UNSET ·
//      판정 1822 §3-2) -- 뿌리 없이 덮어쓰기가 통하는 길 0(관계없는 파일 하나로 최대
//      12시간 전면 정지가 되는 길을 남기지 않는다 · 브레이크는 배달기 경로 세 플래그로
//      늘 쓸 수 있다). role(1) · 접두(2) 검사는 뿌리와 무관하게 그 앞에서 그대로 건다.
//      뿌리가 있으면: «올림»(값 > 저장소 값)은 reason_ref 가 `<뿌리>/보내는함/` 아래의
//      «실재 파일»이어야 하고, «내림 · 같은 값»은 `<뿌리>/보내는함/` 또는
//      `<뿌리>/받는함/` 아래여야 한다.
//
// «아래」 판정 (HYK-474 조각 B 6R · 판정 1820 §2 · 2020 §1) -- 이 파일은 신원 층을
// «따로 들고 있지 않는다». 공용 모듈 `../check/path-identity.mjs` 의 `resolveWriteTarget`
// 이 «위치(realpath) + 파일 신원(ino 0 이면 못 얻음)» 을 판정하고, 이 파일은 그 답을
// 읽기만 한다:
//   ⑴ ★좁히는 한 줄(7R · 판정 0020 §2-1): reason_ref 와 뿌리가 «이 플랫폼의 절대 경로 꼴»
//      (Windows = 드라이브 문자 꼴 · 그 밖 = `/` 꼴)이 아니면 파일시스템을 보기 «전에» 거부.
//   ⑵ 뿌리와 reason_ref 를 둘 다 공용 모듈에 넘긴다 -- 후보 «전부» kind = local 이고
//      뿌리 안(inside)이어야 한다. 신원을 못 얻음(ino 0 · 조상 stat 오류 · 시간 초과 ·
//      throw · 원격 · 비정규 이름) = 거부(사유 줄에 이유).
//   ⑵' ★한 번 푼 경로 공유(7R · 판정 0020 §2-2): «근거가 실존 일반 파일 · 뿌리가 폴더» 확인은
//      원 문자열이 아니라 위 ⑵ 에서 모듈이 돌려준 후보의 «실제 경로(canonical)» 에 대해 한다
//      (후보 «전부»). 6R 은 이 확인을 원 문자열(작업 폴더 기준)로, 위치 판정을 모듈(뿌리 기준)로
//      «따로» 풀어 상대 경로에서 옛 판이 거부한 입력을 받았다(6R 검토 1R P1-1).
//   ⑶ ★정확 접두 한 줄(판정 2020 §1): 모듈이 돌려준 근거의 canonical 이 뿌리의 canonical
//      + 구분자(win32 `\` · 그 밖 `/`)로 «대소문자 그대로» 시작해야 한다. 모듈의 inside 는
//      소문자로 접어 비교하므로(쓰기 훅 «막을 목록» 에는 안전한 쪽) «받아 줄 목록» 인 이
//      판정에서는 접으면 같아 보이는 다른 폴더(켈빈 기호 쌍둥이 따위)를 뿌리 안으로 받아
//      버린다 -- 이 한 줄이 그 길을 닫는다(좁히기만 한다).
//   ⑷ 뿌리 바로 아래 첫 마디가 허용 폴더 이름(올림 = `보내는함` · 내림 = `보내는함` 또는
//      `받는함`)과 «글자 그대로» 같고 그 아래에 파일이 있어야 한다.
// 공용 모듈은 이 라운드에서 한 줄도 바꾸지 않았다.
//
// 정직 한계: 하드 링크는 못 가린다(같은 파일 신원이 뿌리 안과 밖 두 곳에 이름을 가질
// 수 있고 이 검사는 «열린 경로의 위치»를 본다 · 판정 0620 §3-1). ORCH 는 `보내는함`
// 에도 쓸 수 있다 -- 위조 방지가 아니다(role 도 ORCH 가 적는 글자다). 공용 모듈의 두 번째
// 소비자라서 모듈 API 가 바뀌면(HYK-512 강제 조각) 이 파일 시험도 움직인다.
// ===========================================================================
const INBOX_SEGMENT = "받는함";
const REQUIRED_ROLE = "ORCH";
// 공용 모듈 판정 «한 번»(뿌리 1 + 근거 1 각각)에 주는 시간 예산(ms). 실측: 통역 보내는함
// 936 + 받는함 3906 실파일의 판정 최대 1.31 ms(5R §2) -- 그 약 1500 배. 모듈 기본값(200 ms ·
// 쓰기 훅의 짧은 예산)보다 크게 둔 까닭: 이 호출은 어드미션 CLI 한 번에 한 번이고, 느린 공유
// 폴더에서 근거가 «시간 초과로 거부» 되면 올림이 조용히 무시된다(브레이크는 늘 쓸 수 있다).
export const EVIDENCE_BUDGET_MS = 2000;

// `\\?\` · `\\.\`(명명 파이프 `\\.\pipe\x` 포함) · `\??\` · 슬래시 짝.
const DEVICE_PREFIX = /^(?:[\\/]{2}[?.][\\/]|[\\/]\?\?[\\/])/;

// reason_ref 문자열 «모양» 거부(파일시스템을 보지 않는다).
export function isUnsafeRefPath(refPath) {
  if (typeof refPath !== "string" || refPath.length === 0) return true;
  if (refPath.includes("\0")) return true;
  if (DEVICE_PREFIX.test(refPath)) return true;
  // 드라이브 문자 `X:` 하나만 `:` 를 가질 수 있다 -- 그 밖의 `:` 는 대체 스트림
  // (`file.md:stream` · `dir::$INDEX_ALLOCATION`) 또는 폴더 스트림 모양이다.
  return refPath.replace(/^[A-Za-z]:/, "").includes(":");
}

// 공용 모듈이 «지금 판정을 못 내렸다» 고 말하는 후보 한 개의 사유 줄(원격 · 신원 못 얻음
// (ino 0 · 조상 stat 오류) · 비정규 이름). kind 가 local 이면 null.
function unusableCandidate(c) {
  if (c.kind === "local") return null;
  return `${c.kind}${c.reason ? `: ${c.reason}` : ""}`;
}

const outsideFailure = (detail) => ({
  ok: false,
  status: CAP_OVERRIDE_STATUS.REF_OUTSIDE_ROOT,
  detail,
});

const NOT_ABSOLUTE_DETAIL =
  "reason_ref and evidence root must both be absolute paths (drive-letter form on Windows, '/' form elsewhere)";
const NON_CANONICAL_DETAIL =
  "reason_ref path has an empty, '.' or '..' segment (not normalised, rejected)";

// 좁히는 한 줄의 판정(판정 0020 §2-1): «이 플랫폼의 절대 경로 꼴» 인가. ABSOLUTE_PATH_SHAPE
// (아래 선언)를 쓰되, 그것이 받는 `\\`(UNC · 장치 접두)와 한 칸 `/` 는 Windows 에서 드라이브 문자가
// 없는 꼴이다 -- 공용 모듈은 로컬 관리 공유(`\\localhost\C$\…`)를 이름으로 드라이브에 묶고
// `/c/…` · `/mnt/c/…` 를 `C:` 로 읽으므로, 이 꼴을 받으면 «옛 판이 거부한 입력을 새 판이 받는» 길이
// 된다(입력 꼴 표 〔직접〕). 그래서 Windows 는 드라이브 문자 꼴만 · 그 밖은 `/` 꼴만 받는다.
function isAbsoluteForHost(p, platform) {
  if (typeof p !== "string" || !ABSOLUTE_PATH_SHAPE.test(p)) return false;
  return platform === "win32" ? !"\\/".includes(p[0]) : p[0] === "/";
}

const bothAbsolute = (refPath, root, platform) =>
  isAbsoluteForHost(refPath, platform) && isAbsoluteForHost(root, platform);

// 입력 꼴 판정(파일시스템을 보지 않는다) -> 사유 줄 | null. 두 줄 모두 «좁히기만» 한다.
//   첫 줄(판정 0020 §2-1): 근거와 뿌리가 절대 경로 꼴이 아니면 거부.
//   둘째 줄: 근거에 빈 칸 · `.` · `..` 마디(끝 구분자 포함)가 있으면 거부. 공용 모듈은 이 마디를
//   «글자로» 접어 풀지만(`a/ghost/../b` · `file.md/`) 리눅스 커널은 «실제로» 풀어 ENOTDIR · ENOENT
//   로 거부한다 -- 이 줄이 없으면 리눅스에서 옛 판이 거부한 입력을 새 판이 받는다. Windows 는 두 판
//   모두 글자로 접어 같다(입력 꼴 표). 운영 경로는 checkReason 이 같은 규칙을 이미 건다.
function inputProblem(refPath, root, platform) {
  if (!bothAbsolute(refPath, root, platform)) return NOT_ABSOLUTE_DETAIL;
  if (hasNonCanonicalSegment(refPath)) return NON_CANONICAL_DETAIL;
  return null;
}

// ⑵ stat: «모듈이 돌려준 실제 경로(canonical)» 에 대해 근거는 일반 파일 · 뿌리는 폴더인가
// (후보 «전부»). 원 문자열은 stat 하지 않는다 -- 한 번 푼 경로를 위치 판정과 같이 쓴다(판정 0020
// §2-2). 문제가 있으면 사유 줄, 없으면 null.
function statProblem(refCs, rootCs, statFn) {
  try {
    for (const c of refCs) {
      if (!statFn(c.canonical, { bigint: true }).isFile()) {
        return "reason_ref is not a regular file";
      }
    }
    for (const c of rootCs) {
      if (!statFn(c.canonical, { bigint: true }).isDirectory()) {
        return "evidence root is not a folder";
      }
    }
  } catch (err) {
    return `reason_ref / evidence root could not be resolved (${err && err.code ? err.code : "error"})`;
  }
  return null;
}

// ⑵ 공용 모듈 판정(뿌리 · 근거 각각 한 번) -> {rootCs, refCs} | {detail}
function judgeWithModule(refPath, root, io) {
  const opts = { root, budgetMs: EVIDENCE_BUDGET_MS };
  for (const key of ["statFn", "realpathFn", "platform", "clock"]) {
    if (io[key] !== undefined) opts[key] = io[key];
  }
  // 시험 주입 통로 1개(8R · 판정 0520 §8-6): 공용 모듈이 «후보 0개» 를 돌려주는 경우는 실제 입력으로는
  // 닿지 않아 주입으로만 만든다. 운영 호출자는 io 를 넘기지 않는다(그러면 공용 모듈 그대로).
  const resolve = io.resolveFn ?? resolveWriteTarget;
  try {
    return {
      rootCs: resolve(root, opts).candidates,
      refCs: resolve(refPath, opts).candidates,
    };
  } catch (err) {
    return {
      detail:
        err && err.message === "over budget"
          ? `path judgement ran over its time budget (${EVIDENCE_BUDGET_MS} ms)`
          : "path judgement failed",
    };
  }
}

// 후보 «전부» 가 local 이어야 한다(아니면 사유 줄 · 있으면 undefined). 후보가 «0개» 이면 사유 줄
// `no candidate`: 빈 목록 위의 «전부 …» 검사는 모두 공허하게 참이라 이 줄이 없으면 근거가 받아진다
// (statProblem · underRootExactly · rootIsItself 모두). 오늘의 모듈은 비어 있지 않은 입력이면 원 글자를
// 늘 후보로 넣고(candidateTexts) 빈 입력은 위 좁히는 한 줄이 먼저 막아 실제 입력으로는 닿지 않는다 --
// 7R 은 그래서 이 줄을 «죽은 층» 이라 뺐고, 8R 이 되살렸다(판정 0520 §8-6 · 7R 검토 P2-1: 공용 모듈
// API 가 바뀔 때의 fail-open 방지 · 6R 판의 그 줄 그대로).
function identityProblem(cs) {
  return cs.length === 0
    ? "no candidate"
    : cs.map(unusableCandidate).find((s) => s !== null);
}

// ⑶ ⑷ 정확 접두 + 첫 마디. canonical 은 모듈이 돌려준 «실제 경로» 다.
function underRootExactly(rootCs, refCs, folders, sep) {
  const folderSet = new Set(folders);
  for (const r of rootCs) {
    const rootBase = r.canonical.replace(/[\\/]+$/, "");
    const rootCellCount = rootBase.split(sep).length;
    const exact = `${rootBase}${sep}`;
    for (const c of refCs) {
      // ★정확 접두 한 줄(판정 2020 §1): 근거 canonical 이 뿌리 canonical + 구분자로 «대소문자
      // 그대로» 시작해야 한다(모듈의 inside 는 접어서 비교한다).
      if (!c.canonical.startsWith(exact)) return false;
      // 뿌리 바로 아래 첫 마디 = 허용 폴더 이름(글자 그대로) · 그 아래에 파일 이름이 더 있다
      // (마디 수로 자른다 -- 위 접두 한 줄과 «독립» 이라 그 한 줄만 지우면 그 한 줄만 빠진다).
      const rest = c.canonical.split(sep).slice(rootCellCount);
      if (rest.length < 2 || !folderSet.has(rest[0])) return false;
    }
  }
  return true;
}

// verifyRefUnderRoot(refPath, root, folders, io?) -> {ok:true} | {ok:false, status, detail}
// io(시험 주입 · 운영 호출자는 안 넘긴다): {statFn, realpathFn, platform, clock, resolveFn} -- 앞 넷은
// 공용 모듈에 그대로 전달된다(같은 이름 · 같은 뜻) · resolveFn 은 공용 모듈 `resolveWriteTarget` 자리에
// 끼우는 시험용 판정기(없으면 공용 모듈).
export function verifyRefUnderRoot(refPath, root, folders, io = {}) {
  const platform = io.platform ?? process.platform;
  // ★좁히는 줄(판정 0020 §2-1) -- 파일시스템을 보기 «전에» 입력 꼴로 거부한다(아래 inputProblem).
  const badInput = inputProblem(refPath, root, platform);
  if (badInput !== null) return outsideFailure(badInput);
  const judged = judgeWithModule(refPath, root, io);
  if (judged.detail !== undefined) return outsideFailure(judged.detail);
  const { rootCs, refCs } = judged;
  const rootBad = identityProblem(rootCs);
  if (rootBad !== undefined) {
    return outsideFailure(
      `evidence root has no usable file identity (${rootBad})`,
    );
  }
  const refBad = identityProblem(refCs);
  if (refBad !== undefined) {
    return outsideFailure(`reason_ref has no usable file identity (${refBad})`);
  }
  // ★한 번 푼 경로 공유(판정 0020 §2-2): 일반 파일 · 폴더 확인도 위에서 모듈이 돌려준 실제 경로로.
  const problem = statProblem(refCs, rootCs, io.statFn ?? statSync);
  if (problem !== null) return outsideFailure(problem);
  const sep = platform === "win32" ? "\\" : "/";
  // 뿌리는 모듈이 «뿌리 자신»(inside · relative 빈 문자열)으로 풀어야 한다. 근거 쪽 «안에 있는가» 는
  // 모듈의 접은 inside 를 읽지 않는다 -- 정확 접두(underRootExactly)가 그보다 «더 좁은» 판정이라
  // inside 를 같이 읽어도 결과가 달라지는 입력이 없다(그 읽기를 지운 변이가 칸 전부 초록이었다 ·
  // 죽은 층이라 뺐다).
  const rootIsItself = rootCs.every((c) => c.relative === "");
  if (rootIsItself && underRootExactly(rootCs, refCs, folders, sep)) {
    return { ok: true };
  }
  return outsideFailure(
    `reason_ref is not a real file under the evidence root's ${folders.join(" / ")} folder (links and case are resolved first)`,
  );
}

function checkEvidence(doc, repo, evidenceRoot) {
  const role = isPlainObject(doc.written_by) ? doc.written_by.role : undefined;
  if (role !== REQUIRED_ROLE) {
    return verdict(
      CAP_OVERRIDE_STATUS.ROLE_NOT_ORCH,
      `written_by.role must be exactly ${JSON.stringify(REQUIRED_ROLE)}`,
    );
  }
  if (isUnsafeRefPath(doc.reason_ref)) {
    return verdict(
      CAP_OVERRIDE_STATUS.REF_UNSAFE_PATH,
      "reason_ref has a device/pipe prefix, an alternate-stream ':' or a NUL (rejected)",
    );
  }
  const raising = doc.global_hard_cap > repo.cap;
  if (evidenceRoot === null) {
    // 판정 1822 §3-2: 뿌리 인자가 없으면 «내림도» 무시한다(올림과 같은 코드) -- 관계없는
    // 파일 하나로 최대 override_max_hours 의 전면 정지가 되는 길을 남기지 않는다.
    // 브레이크는 배달기 경로(세 플래그)로 늘 쓸 수 있다. role · 접두 검사는 위에서 그대로.
    return verdict(
      CAP_OVERRIDE_STATUS.ROOT_UNSET,
      raising
        ? "raising the cap needs an evidence root argument (none given -- ignored)"
        : "lowering the cap (or keeping it) also needs an evidence root argument (none given -- ignored)",
    );
  }
  const folders = raising ? [OUTBOX_SEGMENT] : [OUTBOX_SEGMENT, INBOX_SEGMENT];
  const checked = verifyRefUnderRoot(doc.reason_ref, evidenceRoot, folders);
  return checked.ok ? null : verdict(checked.status, checked.detail);
}

function checkTimeAndCeiling(doc, ceiling, nowMs) {
  if (nowMs >= parseKstStamp(doc.expires_at)) {
    return verdict(CAP_OVERRIDE_STATUS.EXPIRED, "expires_at has passed");
  }
  if (doc.global_hard_cap > ceiling) {
    return verdict(
      CAP_OVERRIDE_STATUS.ABOVE_CEILING,
      `global_hard_cap ${doc.global_hard_cap} exceeds override_ceiling ${ceiling} (ignored, not clamped)`,
    );
  }
  return null;
}

function parseOverrideDoc(overrideText) {
  try {
    const doc = JSON.parse(overrideText);
    if (!isPlainObject(doc)) {
      return { ok: false, detail: "override file top level must be an object" };
    }
    return { ok: true, doc };
  } catch (err) {
    return {
      ok: false,
      detail: err && err.message ? err.message : String(err),
    };
  }
}

// evidenceRoot: undefined = 조각 A 거동 그대로(순수 함수 옛 거동) · null | 문자열 =
// 조각 B strict(운영 호출자는 전부 이쪽 -- 두 CLI 가 항상 null 또는 값을 넘긴다).
function judgeOverrideDoc(doc, repo, nowMs, refExists, evidenceRoot) {
  return (
    checkShape(doc) ??
    checkRecorded(doc) ??
    checkWindow(doc, repo, nowMs) ??
    checkReason(doc, repo, refExists) ??
    checkTimeAndCeiling(doc, repo.ceiling, nowMs) ??
    (evidenceRoot === undefined
      ? null
      : checkEvidence(doc, repo, evidenceRoot)) ??
    verdict(CAP_OVERRIDE_STATUS.APPLIED, "")
  );
}

// 뿌리 인자 값 정리: undefined 만 «인자 없음(옛 거동)». 빈 문자열 · 문자열 아닌 값은
// null(= strict · 뿌리 없음)로 접는다 -- 잘못 넘긴 값이 옛 거동으로 빠지지 않게.
function normaliseEvidenceRoot(v) {
  if (v === undefined) return undefined;
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

// resolveEffectiveCap({repo:{cap, ceiling, maxHours}, overrideText, now,
//   refExists}) -> {ok:false, reason, detail} |
//   {ok:true, applied, source:"override"|"repo", repo, ceiling, maxHours,
//    status, detail, overrideValue, expires, extensionCount, reason,
//    reasonRef}
//
// overrideText: 덮어쓰기 파일 내용(문자열) · 파일이 없으면 null/undefined.
// now: 고정 시각 주입(ISO 문자열 · Date · epoch ms) -- 이 함수는 시계를 읽지
// 않는다. refExists: reason_ref 실존 판정 함수(주입).
// evidenceRoot(HYK-474 조각 B): undefined = 조각 A 거동 그대로 · null 또는 문자열 =
// strict(위 «근거 뿌리» 절). 운영 호출자(admission-cli · concurrency-cap-check)는
// 항상 null 또는 값을 넘긴다 -- 뿌리 없이 이 함수를 직접 부르는 운영 경로 0.
export function resolveEffectiveCap(args) {
  if (
    !isPlainObject(args) ||
    !isPlainObject(args.repo) ||
    !isNonNegativeInteger(args.repo.cap)
  ) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS,
      detail:
        "resolveEffectiveCap needs {repo:{cap}, overrideText, now, refExists}",
    };
  }
  const { repo, overrideText, now, refExists } = args;
  const nowMs = toEpochMs(now);
  if (nowMs === null) {
    return {
      ok: false,
      reason: CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS,
      detail: "now must be an ISO string, Date or epoch ms",
    };
  }
  const view = blankView(repo);
  if (overrideText === undefined || overrideText === null) {
    return { ok: true, ...view };
  }
  if (view.ceiling === null || view.maxHours === null) {
    view.status = CAP_OVERRIDE_STATUS.POLICY_UNSET;
    view.detail =
      "repo concurrency-cap.json lacks a valid override_ceiling / override_max_hours";
    return { ok: true, ...view };
  }
  const parsed = parseOverrideDoc(overrideText);
  if (!parsed.ok) {
    view.status = CAP_OVERRIDE_STATUS.MALFORMED;
    view.detail = parsed.detail;
    return { ok: true, ...view };
  }
  captureView(view, parsed.doc);
  const policy = {
    cap: view.repo,
    ceiling: view.ceiling,
    maxHours: view.maxHours,
  };
  const judged = judgeOverrideDoc(
    parsed.doc,
    policy,
    nowMs,
    refExists,
    normaliseEvidenceRoot(args.evidenceRoot),
  );
  view.status = judged.status;
  view.detail = judged.detail;
  if (judged.status === CAP_OVERRIDE_STATUS.APPLIED) {
    view.applied = parsed.doc.global_hard_cap;
    view.source = "override";
  }
  return { ok: true, ...view };
}

// 덮어쓰기 파일 «내용» 읽기(호출자용 얇은 껍데기 -- 판정은 위 순수 함수가
// 한다). 파일이 없으면 null(ABSENT) · 그 밖의 읽기 실패는 빈 문자열(= 판정에서
// MALFORMED 로 저장소 값으로 돌아간다 -- 못 읽는 파일이 «없는 파일»처럼
// 조용히 보이지 않게 한다).
export function readOverrideFile(overridePath, readFn) {
  try {
    return (readFn ?? readFileSync)(overridePath, "utf8");
  } catch (err) {
    return err && err.code === "ENOENT" ? null : "";
  }
}

// reason_ref 는 «절대 경로의 실존 일반 파일»이어야 한다(상대 경로는 실행 위치에
// 따라 답이 달라지므로 받지 않는다 · 폴더는 파일이 아니다 -- 검토 1R P1). 드라이브
// 문자 · 루트 · UNC 모양만 본다. `.`/`..`/빈 칸 거부는 판정 쪽(hasNonCanonicalSegment)
// 이 한다.
const ABSOLUTE_PATH_SHAPE = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/;
export function defaultRefExists(refPath) {
  if (typeof refPath !== "string" || !ABSOLUTE_PATH_SHAPE.test(refPath)) {
    return false;
  }
  try {
    return statSync(refPath).isFile();
  } catch {
    return false;
  }
}

// formatCapSourceLine(resolved, sha8) -> 한 줄(admission-cli 가 플래그가 있을
// 때만 먼저 찍는다). sha8 = 덮어쓰기 파일 내용 sha256 앞 8자(파일 없음 = null).
export function formatCapSourceLine(resolved, sha8) {
  const r = resolved;
  return (
    `CAP_SOURCE source=${r.source} applied=${r.applied} repo=${r.repo}` +
    ` ceiling=${r.ceiling ?? "unset"} override=${r.status}` +
    ` expires=${r.expires ?? "-"} ext=${r.extensionCount ?? "-"}` +
    ` sha=${sha8 ?? "-"}`
  );
}

// 받는함 통지 한 줄 + 감시 jsonl 한 줄이 같은 기록에서 나온다.
export function buildCapOverrideRecord(resolved, { at, sha8 }) {
  return {
    at,
    sha: sha8,
    status: resolved.status,
    source: resolved.source,
    applied: resolved.applied,
    repo: resolved.repo,
    ceiling: resolved.ceiling,
    value: resolved.overrideValue,
    ext: resolved.extensionCount,
    expires: resolved.expires,
    reason: resolved.reason,
    reason_ref: resolved.reasonRef,
  };
}

export function formatCapOverrideNotice(record) {
  return (
    `- [${record.at}] CAP_OVERRIDE ${record.status} source=${record.source}` +
    ` applied=${record.applied} repo=${record.repo} value=${record.value ?? "-"}` +
    ` ceiling=${record.ceiling ?? "unset"} expires=${record.expires ?? "-"}` +
    ` ext=${record.ext ?? "-"} sha=${record.sha ?? "-"}` +
    ` reason=${JSON.stringify(record.reason ?? "-")}` +
    ` reason_ref=${record.reason_ref ?? "-"}\n`
  );
}

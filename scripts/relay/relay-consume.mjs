// HYK-390-auth-shadow-2 (판정 2026-11-17 17:05 ④ · 21:04 ③): relay 쪽 «소비
// 입구». ORCH 가 라운드를 소비할 때 옛
//   node scripts/check/relay-handshake.mjs <역할> <harnessDir>
// 대신 부르는 새 명령
//   node scripts/relay/relay-consume.mjs <역할> <harnessDir>
//
// 하는 일은 딱 둘이다.
//   ⑴ 실 Orca 조회(createDispatchAuthLookup)를 영수증 «진위 그림자»의 기본
//      조회로 결선한다(configureAuthShadowDefaults). 그러면 소비가 남기는 그림자
//      기록이 «결선 안 됨(lookup_not_wired)»이 아니라 실제 Orca 판정(진짜 ·
//      위조 의심 · 조회 실패)이 된다.
//   ⑵ 그 다음 옛 CLI 가 부르는 «같은» 함수(runRelayHandshakeCli)를 부른다 --
//      같은 인자 해석 · 같은 표준 출력/오류 · 같은 종료 코드. CLI 본문을 복사하지
//      않는다(relay-handshake.mjs 가 export 한 함수를 그대로 부른다).
//
// 왜 이 파일이 scripts/relay 에 있나: scripts/check/* 는 scripts/relay/* 를
// import 할 수 없다(eslint 경계 -- eslint.config.mjs 의 no-restricted-imports).
// 방향은 relay -> check 만 허용되므로 결선은 relay 쪽 이 파일이 한다. 경계
// 규칙은 손대지 않았고 동적 import 로 피하지도 않는다.
//
// ⛔그림자는 «기록 전용»이다(차단 0). 조회가 실패 · 시한 초과 · 비동기여도 소비
// 결과(ok · 사유 · 종료 코드)는 옛 명령과 같다. 이 파일은 `orca` 를 직접 실행하지
// 않는다 -- 실행은 어댑터의 createOrcaExecFn 한 곳뿐(G9).
//
// 조회 대기 상한 = 값 하나: relay-handshake.mjs 의 AUTH_SHADOW_DEFAULT_TIMEOUT_MS
// (10초). 실 조회의 spawn 시한에도 같은 값을 건다(어댑터의 별도 기본값을 쓰지
// 않는다). 판정의 시한은 이 값 그대로이고, 조회가 두 번이 되는 때의 동기 대기
// 자체는 이보다 길 수 있다(spawn 마다 시한이 따로 걸린다).
//
// HYK-390-auth-enforce-1 (판정 #20261201-0540a 2): 이 입구는 «진위 차단 표지»의 읽기
// I/O 도 맡는다(⑶). 표지 `receipt-auth-enforce.json` 은 소비가 받은 배달 원장과 같은
// 폴더에 있고, 이 입구가 «판정 함수» 하나(파일 읽기 포함)를 코어에 결선한다 -- 코어는
// 파일을 읽지 않고 판정 결과({on, reason})만 받는다. 표지가 없으면(기본) 꺼짐이고
// 소비는 병합 전과 같다(그림자 기록만) + 소비마다 «진위 차단 켜짐/꺼짐(사유)» 한 줄이
// 찍힌다. 표지가 정확히 켜지면 CODER · REVIEW 소비에서 위조 줄 · 조회 실패 · 포인터
// 불일치 · 포인터 부재가 거부된다(코어 쪽 갈래). ⛔이 입구는 표지를 만들거나 지우지
// 않는다(켜기 = 한용 명시 예 뒤).
//
// HYK-390-auth-enforce-2 (책임자 판정 0842 §5 A · 상신 0840 가): ★표지 신뢰 뿌리 = 이 입구를
// 부르는 쪽(ORCH)이 명시 인자로 넘긴 «신뢰 배달 원장 경로» 하나다.
//   node scripts/relay/relay-consume.mjs <역할> <harnessDir> --trusted-dispatch-ledger <절대경로>
// 표지 자리 = 그 경로의 폴더 «만» · 진위 판정의 기준 원장 = 그 경로. 워커가 쓸 수 있는
// 포인터 파일은 «대조 대상» 일 뿐 -- 값이 신뢰 경로와 다르면 포인터 불일치 · 없으면 포인터
// 부재(HYK-392)로 켜졌을 때 거부된다. 인자가 없으면 꺼짐 + «꺼짐(NO_TRUSTED_PATH)» 한 줄
// (조용히 지나가지 않는다 · 이때 포인터 폴더의 표지는 켜져 있어도 읽지 않는다).
// HYK-528: «관제실 자리» 의 표지가 켜져 있으면 진위 차단이 안 걸린 소비(인자 없음 · 그
// 원장 폴더의 표지가 켜짐 아님 · 옛 CLI · watch-result)는 코어(relay-handshake.mjs
// «진위 차단 입구 관문»)가 DONE 판정을 RECEIPT_AUTH_ENTRY_NOT_ENFORCED 로 거부한다. 임시
// 폴더 라운드는 예외(관제실 자리를 환경 값으로 주지 않을 때). 이 입구에 그 판정 코드는 없다.
// 인자 방식을 고른 근거 한 줄: 환경 값은 자식 프로세스로 조용히 상속되고 `DISPATCH_RECEIPT_PATH`
// 는 HYK-387 2R 에서 격리 시험 오염 때문에 원장 경로 fallback 에서 뺀 전례가 있다 -- 인자는
// 그 소비 명령줄에만 보이고 상속되지 않는다.
// ⛔등호형(`--x=path`) · 값 빠짐 · 상대 경로 · 알 수 없는 인자 · 중복 인자는 «조용히 무시하지
// 않고» 사용법 오류로 끝낸다(소비 0 · 종료 코드 1 -- 관제실 relay-watch 가 등호형 인자를
// 조용히 무시해 세 번 사고 난 전례).
//
// HYK-528: 영수증 진위 그림자 줄에는 Orca 본문 첫 낱말과 라운드 라벨의 대조 값
// (`label_check` = same · different · unreadable)이 남고, 기록만 한다. ⑶ 은 따로 된 설정
// `receipt-label-enforce.json`(같은 신뢰 원장 폴더 · 같은 켜짐 조건 · 기본 없음 = 꺼짐)의
// 판정도 결선한다. 코어는 위 표지와 이 설정이 «둘 다» 켜졌을 때만 different 를
// DISPATCH_TASK_LABEL_MISMATCH 로 거부한다. ⛔이 입구는 이 설정 파일을 만들거나 지우지
// 않는다(켜기 = 한용 명시 예 뒤).
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  AUTH_SHADOW_DEFAULT_TIMEOUT_MS,
  RECEIPT_LABEL_ENFORCE_FLAG_FILENAME,
  configureAuthShadowDefaults,
  configureReceiptAuthEnforceDefaults,
  configureRejectStreakStoppedKeyDefaults,
  judgeReceiptAuthEnforceFlag,
  runRelayHandshakeCli,
} from "../check/relay-handshake.mjs";
// HYK-515: 표지 기본 경로의 «관제실 루트» 는 글자로 적지 않고 pm-guard.mjs 의
// CONTROL_ROOM_ROOT(설치기가 대상마다 한 줄을 바꿔 쓰는 상수)에서만 파생한다
// (retirement-gate-author.mjs 와 같은 출처).
import { CONTROL_ROOM_ROOT } from "../check/pm-guard.mjs";
import {
  createDispatchAuthLookup,
  createOrcaExecFn,
} from "./adapters/orca-adapter.mjs";

// 실 조회를 그림자 기본값으로 결선한다. 반환 = 이전 기본값(시험이 되돌리는 용).
// `spawnSyncFn` 은 시험이 실 orca 없이 어댑터 경로를 구동하는 주입 자리다 --
// 운영 호출은 인자 없이 부른다(어댑터의 실 spawnSync).
export function wireAuthShadowLookup({ spawnSyncFn } = {}) {
  const execFn = createOrcaExecFn({
    spawnSyncFn,
    timeoutMs: AUTH_SHADOW_DEFAULT_TIMEOUT_MS,
  });
  return configureAuthShadowDefaults({
    orcaDispatchLookup: createDispatchAuthLookup({ execFn }),
  });
}

// 진위 차단 표지 판정을 코어에 결선한다. 반환 = 이전 기본값(시험이 되돌리는 용).
// `existsFn` · `readFn` 은 시험(합성 폴더)의 주입 자리다 -- 운영 호출은 실 fs 를 쓴다.
// `trustedLedgerPath` = 호출자가 명시 인자로 넘긴 «신뢰 배달 원장 경로»(표지 자리 · 기준
// 원장의 «유일한» 출처). 없으면 코어가 꺼짐 + NO_TRUSTED_PATH 한 줄을 낸다. 대체 폴더 ·
// 포인터에서 유도하는 주입 자리는 없다(HYK-390-auth-enforce-2 에서 `fallbackDir` 삭제).
export function wireReceiptAuthEnforce({
  existsFn = existsSync,
  readFn = readFileSync,
  trustedLedgerPath,
} = {}) {
  const judge = (path, flagFilename) =>
    judgeReceiptAuthEnforceFlag({
      trustedLedgerPath: path,
      existsFn,
      readFn,
      flagFilename,
    });
  return configureReceiptAuthEnforceDefaults({
    trustedLedgerPath,
    judgeFlag: (path) => judge(path),
    judgeLabelFlag: (path) => judge(path, RECEIPT_LABEL_ENFORCE_FLAG_FILENAME),
  });
}

// HYK-515 (책임자 판정 2026-12-20 1422 7-1 · 표지 뒤 기본 꺼짐): 관제실 표지
// `reject-streak-stopped-key.flag` 가 «있을 때만» 정지 종결(BLOCKED · NEEDS_INPUT) 검토
// 반려가 결과 파일 지문을 원장에 남기고 «본문이 다른 둘째 정지 반려» 를 +1 로 센다.
// 표지 내용은 읽지 않는다(있으면 켬 · 없으면 꺼짐). 표지 자리 = env 가 비어 있지 않으면
// env(시험 주입 전용 · 런처 · CI · 설치 틀 어디에도 결선하지 않는다), 아니면 관제실 루트
// 아래 기본 경로. ⛔이 입구는 표지를 만들거나 지우지 않는다(켜기 = 한용 명시 예 뒤).
export const STOPPED_KEY_FLAG_ENV = "REJECT_STREAK_STOPPED_KEY_FLAG_PATH";
export const STOPPED_KEY_FLAG_DEFAULT_PATH = `${CONTROL_ROOM_ROOT}/reject-streak-stopped-key.flag`;

export function resolveStoppedKeyFlagPath(env = process.env) {
  const fromEnv = env?.[STOPPED_KEY_FLAG_ENV];
  return typeof fromEnv === "string" && fromEnv.length > 0
    ? fromEnv
    : STOPPED_KEY_FLAG_DEFAULT_PATH;
}

// 표지 «존재» 검사 -- 확인하다 던지면(권한 · 경로 형식) «없음» 으로 접는다(꺼짐이 안전측).
export function isStoppedKeyFlagOn(env = process.env, existsFn = existsSync) {
  try {
    return existsFn(resolveStoppedKeyFlagPath(env)) === true;
  } catch {
    return false;
  }
}

// 표지 판정을 코어에 결선한다. 반환 = 이전 기본값(시험이 되돌리는 용).
export function wireRejectStreakStoppedKey({ env, existsFn } = {}) {
  return configureRejectStreakStoppedKeyDefaults({
    on: isStoppedKeyFlagOn(env, existsFn),
  });
}

export const TRUSTED_LEDGER_FLAG = "--trusted-dispatch-ledger";
const CONSUME_USAGE = `usage: node scripts/relay/relay-consume.mjs <role> <harnessDir> [${TRUSTED_LEDGER_FLAG} <absolute-ledger-path>]`;

// 명시 인자 해석. 반환 = {ok:true, trustedLedgerPath?} | {ok:false, reason}. 던지지 않는다.
// 자리: 역할 · harnessDir «뒤» 에만(옛 CLI 가 argv[2] · argv[3] 을 그대로 읽는다 -- 옛 CLI 본문
// 무변). 인자가 하나도 없으면 옛 CLI 의 사용법 오류에 맡긴다(통과).
export function parseRelayConsumeArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0) return { ok: true };
  const [role, harnessDir, ...rest] = args;
  if (role.startsWith("--") || (harnessDir ?? "").startsWith("--")) {
    return {
      ok: false,
      reason: `인자 자리 오류 -- '${TRUSTED_LEDGER_FLAG}' 는 <role> <harnessDir> 뒤에만 온다`,
    };
  }
  if (rest.length === 0) return { ok: true };
  if (rest[0] !== TRUSTED_LEDGER_FLAG) {
    return { ok: false, reason: `알 수 없는 인자 '${rest[0]}'` };
  }
  if (rest.length === 1 || rest[1].length === 0 || rest[1].startsWith("--")) {
    return { ok: false, reason: `${TRUSTED_LEDGER_FLAG} 의 값이 빠졌다` };
  }
  if (rest.length > 2) {
    return { ok: false, reason: `알 수 없는 인자 또는 중복 인자 '${rest[2]}'` };
  }
  if (!isAbsolute(rest[1])) {
    return {
      ok: false,
      reason: `${TRUSTED_LEDGER_FLAG} 의 값은 절대 경로여야 한다('${rest[1]}')`,
    };
  }
  return { ok: true, trustedLedgerPath: rest[1] };
}

// 결선 + 옛 CLI 와 같은 소비. 끝에서 옛 CLI 가 종료한다. 인자 오류는 소비 «전에» 끝낸다.
export function runRelayConsume(argv = process.argv) {
  const parsed = parseRelayConsumeArgs(argv);
  if (!parsed.ok) {
    console.error(
      `${CONSUME_USAGE}\nrelay-consume: ${parsed.reason} -- 소비 0(사용법 오류)`,
    );
    process.exitCode = 1;
    return;
  }
  wireAuthShadowLookup();
  wireReceiptAuthEnforce({ trustedLedgerPath: parsed.trustedLedgerPath });
  wireRejectStreakStoppedKey();
  runRelayHandshakeCli();
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/relay/relay-consume.mjs");
if (invokedDirectly) {
  runRelayConsume();
}

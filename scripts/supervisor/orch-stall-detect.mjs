// HYK-185 B/C/gap#61 (coder-task.md §5-C, §5-B) -- ORCH 무진행 판정의
// "부를 수 있는" 외부 진입점. `node scripts/supervisor/orch-stall-detect.mjs
// [--pledges <path>] [--now <iso>] [--threshold-s <n>] [--json]
// [--repo-root <path>]`(`--repo-root`는 생략 시 실제 저장소, 시험 전용
// 격리 오버라이드는 아래 참조).
//
// 하는 일 = (선택) 약속 파일을 읽고 + 저장소 흔적에서 약속을 유도하고 ->
// 둘을 합쳐 -> 저장소 파일 시스템 + git으로 관측을 모으고 ->
// orch-progress-core.mjs(judgeOrchProgress)에 넘겨 판정하고 -> 사람이
// 읽을 한 줄 + `--json`이면 기계용 객체를 낸다. 종료 코드로 판정을
// 알린다(아래 EXIT_CODE_BY_VERDICT).
//
// gap#61 결선(coder-task.md §5-B, ★이 사이클의 실질 성과): `--pledges`는
// 이제 **생략 가능**하다 -- 생략하면 선언된 약속 없이 유도된 약속만으로
// 판정한다(선언 파일이 아예 없어도 저장소 흔적만으로 판정이 나온다).
// `--pledges`를 줬는데 그 경로를 읽을 수 없으면(존재하지 않음·JSON
// 파싱 실패 등) 여전히 오류(UNDECIDABLE)다 -- "안 줬다"와 "줬는데
// 못 읽었다"를 구별한다.
//
// 유도 + 선언 병합 규칙(coder-task.md §5-B "선언이 유도를 조용히 덮어써
// 상태를 바꾸지 못하게 하라"): `pledgeId`가 같은 선언된 약속과 유도된
// 약속이 있으면 **유도된 쪽이 이긴다**(derivePledges가 만드는 pledgeId는
// `derived:` 접두어를 쓰므로 통상 충돌하지 않지만, ORCH가 실수로/의도적으로
// 같은 id의 약속을 선언해도 유도된 판정을 조용히 지우지 못하도록 이
// 방향으로 고정한다). pledgeId가 문자열이 아닌 항목은 dedup 없이 그대로
// 통과시켜 orch-progress-core.mjs의 구조 검사(PLEDGE_INVALID)에 맡긴다.
//
// S11 필수 5가지 (coder-task.md §5-D, 문구 그대로):
// 1. **증명하지 않는다**: "진행"을 산출물의 존재·시각으로 근사한다.
//    생각만 하고 산출물이 없는 정당한 구간은 무진행과 구별되지 않을 수
//    있다.
// 2. **약속을 기록하지 않으면 검사 대상이 아니다** -- gap#61로 이
//    의존이 줄었지만 사라지지는 않았다. 저장소에 흔적을 남기는 형태
//    (드롭된 태스크 파일 · 결과 미도착 대기 · 원격에 없는 로컬 커밋)는
//    이제 ORCH가 적지 않아도 pledge-derive-core.mjs가 유도한다. 그러나
//    **흔적을 전혀 남기지 않는 선언**("이제 X를 하겠다"만 말하고
//    산출물·커밋 어느 것도 없음)은 여전히 유도할 근거가 없다 --
//    HYK-185 §6 실제 정지 4건 중 유도 가능은 **3건**이다(★재작업 1R --
//    `.harness/coder.md` §4건 유도 가능성 판정표 참조, "전부 덮인다"고
//    말하지 않는다).
// 3. **감시자 자신이 멈추면 아무도 감시하지 않는다**(감시자의 감시자
//    문제) -- 이 조각의 범위 밖이다.
// 4. ★**아직 아무도 이 진입점을 주기적으로 부르지 않는다** -- 부를 수
//    있는 것과 불리고 있는 것은 다르다. 주기 실행 결선(OS 스케줄러 등록,
//    supervisor v2 결선 등)은 별도 승인 대상이며 이번 사이클에 없다. 이
//    파일을 import하거나 실행하는 코드는 이 파일 자신의 `.test.mjs`
//    외에 저장소에 없다(실측: grep).
// 5. ★★(HYK-185 seat-wire로 갱신, coder-task.md §2-1) 이 파일 **자신은**
//    `orca`를 spawn하지 않는다(G9 정적 검사, `node
//    scripts/check/orca-cli-boundary.mjs`가 강제) -- 명령 문자열도 이
//    파일이 조립하지 않는다. 단 **좌석 무응답(liveness) 관측만은**
//    `orca`를 **간접적으로** 부른다 -- ★HYK-408-seat-decide 2R(검토
//    P2 수리, 이 문단은 여전히 화면 관측을 1차 경로처럼 적고 있었다):
//    **1차**는 `scripts/relay/adapters/orca-adapter.mjs`의
//    `resolveDeliveredSeat`(dispatch 기록의 assignee_pane_key를
//    `${tabId}:${leafId}` 구조로 대조하는 읽기 전용 3단 -- task-list/
//    dispatch-show/terminal-list, dispatch·send·close·stop·worktree
//    호출 0)다. **화면 preview 분류(`collectSeatLivenessObservation`,
//    terminal list/show만)는 장부 조회 자체가 인프라 사유로 실패했을
//    때만** 물러나 쓰는 **보조** 경로다(장부가 답은 했는데 그 답이
//    "못 찾음"인 경우는 화면으로 물러나지 않는다 -- 아래
//    `resolveObservationWithDeliveredSeatFallback`/
//    `LEDGER_QUERY_INFRA_FAILURE_REASONS` 참조). 무진행(pledge/
//    observation) 축은 여전히 화면 문자열·컨텍스트 %를 판정 근거로
//    쓰지 않는다(변경 없음).
//    ⚠️**이 축이 여전히 못 보는 것(정직 한계, 검토 P2 요구)**: 장부
//    (dispatch-show)와 화면(terminal list)이 **둘 다 같은 시점에 같은
//    거짓말을 하는 경우**는 여전히 못 잡는다 -- 예를 들어 어떤 좌석이
//    이 배달과 무관한데도 우연히(또는 조작으로) 정확히 같은
//    `${tabId}:${leafId}`를 갖게 됐다면, pane key 구조 대조는 통과한다
//    (Orca가 pane key를 재사용하지 않는다는 벤더 보증에 기댄다 --
//    orca-adapter.mjs 자신의 "벤더 형식 의존" 주석 참조). 또한 이
//    상관은 "이 좌석이 그 배달의 것이 맞는가"만 답하지, "그 좌석이
//    실제로 일하고 있는가"는 여전히 `judgeSeatLiveness`(lastOutputAt
//    임계)의 몫이다 -- 신원 오판과 무응답 오판은 서로 다른 실패
//    표면이고, 이 조각은 전자만 다룬다.
//
// 부작용 0(coder-task.md §5-C, HYK-185 seat-wire §2-1로 갱신): 저장소
// 상태는 아무것도 고치지 않고 아무 데도 보내지 않는다 -- 읽기 전용(약속
// 파일 읽기 + `git rev-parse`/`git merge-base --is-ancestor`만 실행, 둘
// 다 로컬 조회이며 상태를 바꾸지 않는다 + 좌석 무응답 관측의 `terminal
// list`/`terminal show`도 읽기 전용 조회다). Claude 훅·네트워크(`git
// fetch` 포함) 호출은 여전히 0.
//
// ---- HYK-185 seat-wire (coder-task.md §1) -- 좌석 무응답 판정 결선 ----
// 예약 감시(`watch-run.mjs`)가 이 파일을 부르는 경로에서
// `seat-liveness-core.mjs`(gap#76, 판정만 있고 부르는 곳이 0이던 코어)의
// `judgeSeatLiveness`가 실제로 호출되게 한다. 대상 = 이 저장소
// (`--repo-root`) 자신의 워크트리에 붙은 좌석 -- 이번 배달이 아직 끝나지
// 않은("활성 배달", HYK-201부터 결과 파일 존재가 아니라 그 배달의 실제
// 완료 여부를 본다)이 있을 때만 판정한다(§2-2 아래 `selectActiveDispatch`).
//
// ★관측 수집 실패를 "무응답"으로 접지 않는다(§2-2 비타협, gap#61에서
// 검토자가 잡아낸 형태와 동일 -- 수집 실패가 빈 값으로 접혀 조용히 통과로
// 새는 것을 반복하지 않는다): `collectSeatLivenessObservation`이
// `ok:false`(조회 자체 실패)면 `SEAT_LIVENESS_COLLECTION_FAILED`로
// 표면화하고 `judgeSeatLiveness`를 아예 부르지 않는다 -- `seatCount:0`
// (좌석이 그냥 없음, 정상)과는 반환 형태부터 다르다(아래
// `judgeSeatLivenessForRepo`의 4상태 `SEAT_LIVENESS_WIRE_STATUS` 참조).
//
// v1은 로그만 남긴다(§2-3) -- 이 조각은 `watch-run.mjs`의 로그 한 줄에
// 실릴 필드만 만들 뿐, `orch-progress`의 `EXIT_CODE_BY_VERDICT`(종료
// 코드)에는 관여하지 않는다(종료 코드가 다른 자동 조치의 트리거가 되는
// 것을 피하기 위해 의도적으로 분리 -- 알림 0 비타협).
//
// Node 20 호환(coder-task.md §2-11) -- ESM 표준 API만 사용.
import {
  readFileSync,
  existsSync,
  statSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
// ★HYK-448 2R: 소비 영수증의 `resultFingerprint` 와 «지금» 결과 파일의
// 지문을 대조하려면 같은 해시가 필요하다 -- consumption-receipt-writer.mjs
// 의 computeResultFingerprint 와 **같은 알고리즘·같은 입력**(결과 파일
// 내용의 utf8 SHA-256 hex)이어야 하며, 다르면 정상 라운드마다 지문이
// 갈려 «상시 과발화»가 된다(2R 실측으로 일치 확인, coder.md §3-3).
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import {
  judgeOrchProgress,
  ARTIFACT_KIND,
  ORCH_PROGRESS_VERDICT,
} from "./orch-progress-core.mjs";
import { derivePledges, PLEDGE_SOURCE } from "./pledge-derive-core.mjs";
import {
  judgeSeatLiveness,
  SEAT_LIVENESS_VERDICT,
} from "./seat-liveness-core.mjs";
import { judgeSeatIdle, SEAT_IDLE_VERDICT } from "./seat-idle-core.mjs";
// HYK-506-reason-expiry-1: 좌석 유휴 축의 «열린 사유» 판정이 HYK-395 사유 형식
// (kind · recheckBy · 종류별 상한)을 따르도록 같은 판정 함수와 같은 설정 읽기를
// 그대로 쓴다(규칙 재구현 0).
import { classifyReason, REASON_BUCKET } from "./idle-overstop-core.mjs";
import {
  loadIdleOverstopConfig,
  defaultIdleOverstopConfigPath,
} from "./idle-overstop-wire.mjs";
import {
  judgeDispatchStart,
  DISPATCH_START_VERDICT,
} from "./dispatch-start-core.mjs";
// HYK-464-watch-collection-1 ⓒ: dispatch-start-size-*.mjs의 판정 의미는
// 한 글자도 바꾸지 않는다(product_scope 비타협) -- 여기서는 그 코어/
// 어댑터를 그대로 호출만 한다(재사용, 재구현 0). 이 축(화면 lastOutputAt)
// 이 NOT_STARTED로 떨어져도 세션 기록 폴더 총 바이트가 최근에 늘었으면
// (GREW_RECENTLY) "진짜 미착수"가 아니라고 판정을 뒤집는 근거로 쓴다
// (아래 combineDispatchStartWithSizeEvidence 참조).
import { collectTotalSessionBytes } from "./dispatch-start-size-adapter.mjs";
import {
  judgeDispatchStartBySize,
  DISPATCH_START_SIZE_VERDICT,
  DISPATCH_START_SIZE_REASON,
} from "./dispatch-start-size-core.mjs";
import {
  judgeUnconsumed,
  UNCONSUMED_VERDICT,
  UNCONSUMED_SIGNAL_KIND,
  // ★HYK-448 3R: 심각도를 «판정 이름»이 아니라 «사유»로 가르기 위해 필요하다
  // (unconsumedSeverityOf 참조 -- UNDECIDABLE 전체를 올리면 형태 B 가 부활한다).
  UNCONSUMED_REASON,
} from "./unconsumed-core.mjs";
import { judgeHeaderTimeProjection } from "./header-time-projection-core.mjs";
import {
  collectSeatLivenessObservation,
  collectSeatObservationsForWorktree,
  createOrcaExecFn,
  CONTROL_ROOM_PATH,
  MAIN_REPO_PATH,
  SEAT_LIVENESS_OBSERVATION_REASON,
  resolveDeliveredSeat,
  DELIVERED_SEAT_REASON,
  fetchSeatLivenessShow,
  buildTerminalListCommand,
  parseTerminalList,
  buildNonBlockingCheckCommand,
  isOrphanSeat,
} from "../relay/adapters/orca-adapter.mjs";
import { normalizeAbsolute } from "../check/path-normalize.mjs";
// HYK-302/355 §2-A: single-source (previously duplicated here and in
// admission-completion-adapter.mjs) -- see ledger-pointer-shared.mjs's own
// header. This file's own isolated-fixture copies rewrite relative imports
// to absolute file:// paths back into the real repo (see coder.md), so this
// new import needs no fixture sibling-list update, unlike the other two.
import { PERSISTENT_LEDGER_POINTER_FILENAME } from "../check/ledger-pointer-shared.mjs";
// HYK-173-push-wire (coder-task.md §5-C) -- 판단층(escalation-state.mjs)을
// 이 축이 "실제로" 부른다. ⛔이 import는 판정 로직을 재구현하지 않는다는
// 증거 그 자체다 -- reduceCoordinatorState/shouldWakeHuman은 여기서
// 실호출되고, shouldNotify(dedupe)는 이 파일이 아니라 watch-run.mjs가
// 부른다(이 파일은 §2-3 비타협에 따라 "부작용 0(읽기 전용)"을 유지해야
// 하는데, dedupe는 상태 파일 쓰기가 필요한 부작용이라 이 파일에 두면 그
// 계약이 깨진다 -- watch-run.mjs는 이미 I/O 러너로 선언돼 있어 그 쪽이
// 자연스러운 자리다).
import {
  reduceCoordinatorState,
  shouldWakeHuman,
  COORD_STATE,
} from "../relay/escalation-state.mjs";

// 정지 의심과 판정 불가를 같은 코드로 접지 않는다(coder-task.md §5-C
// 비타협). WAITING_HUMAN_GATE는 "정지 의심"이 아니라 정당한 대기이므로
// 별도 코드를 준다.
export const EXIT_CODE_BY_VERDICT = Object.freeze({
  [ORCH_PROGRESS_VERDICT.PROGRESSING]: 0,
  [ORCH_PROGRESS_VERDICT.WAITING_HUMAN_GATE]: 1,
  [ORCH_PROGRESS_VERDICT.STALLED]: 2,
  [ORCH_PROGRESS_VERDICT.UNDECIDABLE]: 3,
});

// HYK-209 깊이 방어: `\s*` → `[ \t]*` (개행을 넘어 다음 줄을 읽지 않는다).
// 줄 끝 `$` 는 m 플래그에서 `\r` 앞에서도 맞으므로 CRLF 파일도 그대로 된다.
const DROPPED_AT_RE =
  /^dropped_at:[ \t]*(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) KST[ \t]*$/im;
const TASK_ID_RE = /^task_id:\s*(\S.*?)\s*$/im;
// HYK-185-startcheck-wire 2R(coder-task.md §R2, REVIEW P1 반려 수리) --
// 완료의 정본은 결과 파일의 **존재**가 아니라 그 안의 칼럼-0 `>>> DONE:`
// 줄이다(relay-handshake.mjs의 DONE_RE와 동일 관례를 이 파일 규모에 맞게
// 재사용 -- scripts/check/**는 무접촉 범위라 그 파일을 import하지 않고
// 같은 칼럼-0 패턴만 이 파일 안에서 독립적으로 재현한다). REVIEW가 실물
// 릴레이로 잡은 것: REVIEW 좌석은 시작 직후 결과 파일에 표지 3줄
// (dispatch_verified 등)을 먼저 쓰고 본문·DONE 줄은 나중에 쓴다 -- 그
// 순간의 "결과 파일 존재"만 보면 아직 진행 중인 배달을 이미 끝난 것으로
// 오판해 dispatch-start 축이 구조적으로 항상 NOT_APPLICABLE이 된다.
const RESULT_DONE_RE = /^>>>\s*DONE:/im;

export function parseArgs(argv) {
  const parsed = {
    pledgesPath: null,
    nowIso: null,
    thresholdSeconds: undefined,
    json: false,
    repoRoot: null,
    // ★HYK-452 «억제» 층 -- 감시기 자신의 «발신 기억» 파일. ⛔주지 않으면
    // 억제는 아예 돌지 않는다(기존 호출자 회귀 0).
    unconsumedNoticeStatePath: null,
    // ★HYK-510 2R 조각 a(판정 2322 §3-1) -- 좌석 시작 관측 저장소 경로 주입(인자 1개).
    // ⛔주지 않으면 null = 지금과 똑같이 관제실 고정 경로(DEFAULT_DISPATCH_START_STORE_PATH).
    dispatchStartStorePath: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pledges") parsed.pledgesPath = argv[++i] ?? null;
    else if (a === "--now") parsed.nowIso = argv[++i] ?? null;
    else if (a === "--threshold-s") parsed.thresholdSeconds = Number(argv[++i]);
    else if (a === "--json") parsed.json = true;
    // `--repo-root` -- 생략 시 실제 저장소(`git rev-parse --show-toplevel`)를
    // 그대로 쓴다(운영 시 기본 경로). 시험이 mkdtemp 합성 저장소를 가리켜
    // gap#61 증거 수집(.harness 스캔·git 조회)을 실제 워크트리에서
    // 격리하는 용도(coder-task.md §9 비타협 #5 "시험은 mkdtemp 안에서만").
    else if (a === "--repo-root") parsed.repoRoot = argv[++i] ?? null;
    else if (a === "--unconsumed-notice-state")
      parsed.unconsumedNoticeStatePath = argv[++i] ?? null;
  }
  parsed.dispatchStartStorePath = parseDispatchStartStoreArg(argv);
  return parsed;
}

// ★HYK-510 2R 조각 a(판정 2322 §3-1): `--dispatch-start-store <경로>` -- 마지막 것이 이긴다
// (parseArgs 다른 인자와 같은 규칙). 인자가 없으면 null(옛 동작). 인자는 있는데 값이 없으면 ""
// -- 실제 관제실 경로로 조용히 떨어지지 않고 저장소 쓰기 실패(STORE_FAILED)로 겉에 드러나게
// (fail-closed). parseArgs 의 eslint complexity 상한(12) 때문에 루프 밖 별도 함수로 뗐다.
function parseDispatchStartStoreArg(argv) {
  const at = argv.lastIndexOf("--dispatch-start-store");
  if (at < 0) return null;
  return argv[at + 1] ?? "";
}

// ★HYK-452 -- 발신 기억 읽기/쓰기. ⛔읽기 실패·형식 오류는 «억제 없음»
// (null)으로 떨어진다: 손상된 기억이 침묵을 만들 수 없다(fail-open).
export function readUnconsumedNoticeState(statePath, readFn) {
  if (typeof statePath !== "string" || statePath.length === 0) return null;
  try {
    const raw = (readFn ?? ((p) => readFileSync(p, "utf8")))(statePath);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.noticed) ? parsed.noticed : null;
  } catch {
    return null;
  }
}

// 쓰기 실패는 삼킨다 -- 감지 자체(이 프로세스의 계약)를 깨지 않는다.
// ⛔실패의 방향이 안전하다: 기억이 안 써지면 다음 실행은 «억제 없음»이
// 되어 **다시 발화**한다(침묵이 아니라 소음 쪽으로 샌다).
export function writeUnconsumedNoticeState(statePath, noticed, writeFn) {
  if (typeof statePath !== "string" || statePath.length === 0) return false;
  try {
    (writeFn ?? ((p, text) => writeFileSync(p, text, "utf8")))(
      statePath,
      JSON.stringify({ noticed: Array.isArray(noticed) ? noticed : [] }),
    );
    return true;
  } catch {
    return false;
  }
}

function resolveRepoPath(repoRoot, relOrAbsPath) {
  return path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.join(repoRoot, relOrAbsPath);
}

// FILE_EXISTS_AFTER / RESULT_FILE_APPEARS_AFTER 공용 -- 둘 다 "경로의
// 존재 + mtime" 관측 형태가 같다(§신규 어휘 선언 참조, orch-progress-
// core.mjs).
function collectFileMtime(repoRoot, relPath) {
  try {
    const full = resolveRepoPath(repoRoot, relPath);
    if (!existsSync(full))
      return { collected: true, exists: false, mtimeMs: null };
    const st = statSync(full);
    return { collected: true, exists: true, mtimeMs: st.mtimeMs };
  } catch {
    return { collected: false };
  }
}

// HYK-185-startcheck-wire 2R(coder-task.md §R2) -- 결과 파일이 "이번
// 배달"을 실제로 끝냈는지 읽는다. ★칼럼-0 `>>> DONE:` 줄 존재만으로는
// 부족하다 -- 이 워크트리 자신에서 실측한 조건: CODER가 재작업 라운드
// 도중이면 결과 파일에는 **이전 라운드의 DONE 줄이 이미 남아 있다**
// (같은 파일을 이어 쓰는 관례, coder-task.md §5). 그 낡은 DONE 줄만
// 보고 "끝났다"고 판정하면 지금 라운드가 진행 중인데도 다시
// NOT_APPLICABLE로 새어버린다(§R2가 닫으려는 바로 그 결함의 변종).
// 그래서 결과 파일 자신의 `task_id:` 표지가 **이번 배달의 taskId와
// 같을 때만** DONE 줄을 이번 배달의 완료로 인정한다.
// 파일이 없으면(아직 결과 자체가 없음) `null`(해당 없음 -- resultFile.
// exists === false 조건이 이미 이 경우를 잡는다). 읽기 자체가 실패하면
// (권한 등) **완료로 단정하지 않는다**(fail-closed -- §2-5 비타협과
// 동일 원칙) -- `false`로 안전하게 처리한다(놓치는 것보다 과대검출이 낫다).
function collectResultFileCompletion(repoRoot, resultRelPath, taskId) {
  try {
    const full = resolveRepoPath(repoRoot, resultRelPath);
    if (!existsSync(full)) return null;
    const text = readFileSync(full, "utf8");
    const resultTaskIdMatch = text.match(TASK_ID_RE);
    const resultTaskId = resultTaskIdMatch ? resultTaskIdMatch[1] : null;
    const sameTaskId =
      typeof taskId === "string" &&
      taskId.length > 0 &&
      resultTaskId === taskId;
    return sameTaskId && RESULT_DONE_RE.test(text);
  } catch {
    return false;
  }
}

// `.harness/*-task.md` 헤더의 `dropped_at`(coder-task.md §2-6 실재 필드).
// 헤더가 없거나 형식이 어긋나면 이 값은 신뢰할 수 없으므로 수집 자체를
// 실패로 접는다(collected:false -- fail-closed, 코어가 다시 UNDECIDABLE로
// 닫는다).
function collectTaskFileDropped(repoRoot, relPath) {
  try {
    const full = resolveRepoPath(repoRoot, relPath);
    if (!existsSync(full)) {
      return { collected: true, taskFileExists: false, droppedAtMs: null };
    }
    const text = readFileSync(full, "utf8");
    const m = text.match(DROPPED_AT_RE);
    if (!m) return { collected: false };
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00`;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return { collected: false };
    return { collected: true, taskFileExists: true, droppedAtMs: t };
  } catch {
    return { collected: false };
  }
}

// `git merge-base --is-ancestor <sha> <ref>` -- 로컬 git 객체만 본다
// (`git fetch` 없음). exit 0 = 포함, exit 1 = 명확히 미포함, 그 외
// (알 수 없는 revision 등)는 신뢰할 수 없으므로 수집 실패로 접는다.
function collectRemoteContains(repoRoot, commitSha, remoteRef) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", commitSha, remoteRef], {
      cwd: repoRoot,
      stdio: "ignore",
    });
    return { collected: true, contains: true };
  } catch (err) {
    if (typeof err.status === "number" && err.status === 1) {
      return { collected: true, contains: false };
    }
    return { collected: false };
  }
}

// HYK-185-residue-rule-2(coder-task.md §R P1-1, §2-2-ㄴ) -- "짝 어긋남":
// 태스크 파일의 `task_id`와, 같은 디렉터리의 대응 결과 파일(`<role>-task.md`
// -> `<role>.md` 명명 관례)이 echo하는 `task_id`가 서로 다르면 잔재
// 신호다. **판단 불가는 항상 false(신호 없음)로 접는다** -- 관례를 벗어난
// 파일명·결과 파일 부재·어느 한쪽 task_id 헤더 결손은 이 축이 "모른다"는
// 뜻이며, 잔재를 지어내지 않는다(나이 축은 이 함수와 무관하게 derive
// 코어에서 별도로 여전히 작동한다). ★2R부터 이 값은 **증거(evidence)**로
// pledge-derive-core.mjs에 넘어간다 -- 1R에서는 관측(observation) 층에
// 잘못 놓아 판정 코어(orch-progress-core.mjs)가 사람 게이트 의미론을
// 우회하는 문제가 있었다(REVIEW P1-1 반려, coder-task.md §R 참조).
function computeTaskIdMismatch(repoRoot, taskFileRelPath, taskFileTaskId) {
  if (!taskFileTaskId) return false;
  const resultRelPath = taskFileRelPath.replace(/-task\.md$/, ".md");
  if (resultRelPath === taskFileRelPath) return false; // 명명 관례 밖 -- 판단 불가.
  try {
    const resultFull = resolveRepoPath(repoRoot, resultRelPath);
    if (!existsSync(resultFull)) return false;
    const resultText = readFileSync(resultFull, "utf8");
    const resultIdMatch = resultText.match(TASK_ID_RE);
    if (!resultIdMatch) return false;
    return taskFileTaskId !== resultIdMatch[1];
  } catch {
    return false;
  }
}

// gap#61(coder-task.md §5-B, §6 실측) -- pledge-derive-core.mjs가 소비할
// evidence를 저장소 파일 시스템 + git에서 모은다. 이 함수 자신은
// derivePledges와 달리 I/O를 한다(진입점의 몫, coder-task.md §5-B 그대로
// -- 코어는 순수 함수로 남고 수집은 여기서만).
//
// 실측 표(coder-task.md §6-1) -- 이 표에 없는 필드는 evidence에 넣지
// 않는다:
// - 드롭된 태스크 파일: `.harness/*-task.md` 각각의 `task_id`·
//   `dropped_at` 헤더(collectTaskFileDropped와 동일 정규식 재사용) +
//   대응 결과 파일(`<role>-task.md` -> `<role>.md`, 같은 디렉터리)의
//   **경로**·존재/mtime(★재작업 1R -- 경로는 결과가 아직 없을 때
//   `RESULT_FILE_APPEARS_AFTER` 약속의 `expectedArtifact.path`로 쓰인다)
//   **· taskIdMismatch**(★HYK-185-residue-rule-2 신규 -- 결과 파일이 있을
//   때만 의미가 있다, 위 `computeTaskIdMismatch` 참조).
// - 로컬 커밋 vs 원격: 현재 브랜치의 HEAD 커밋 vs 그 브랜치의 upstream(
//   `@{u}`) -- upstream이 설정돼 있지 않으면(아직 한 번도 push할 원격을
//   추적한 적 없는 브랜치) 이 계열은 수집 대상이 없다(결손이 아니라
//   "이 저장소 상태에서는 애초에 해당 없음").
// ★재작업 2R(coder-task.md §11 P1) -- "정상적으로 없음"과 "확인 못 함"을
// 구별해 `{items, failed}`로 반환한다(REVIEW가 재현한 fail-open: 이전엔
// 둘 다 `catch -> []`로 접혀 진입점이 "약속 없음"으로 오판했다).
// `ENOENT`(`.harness`가 아직 없음)는 정상(§11 ㄱ의 연장 -- harness를 아직
// 한 번도 안 쓴 저장소), 그 밖(`ENOTDIR`·`EACCES` 등 실제 읽기 실패)만
// `failed:true`(§11 ㄴ).
// HYK-185 seat-scan: opts.readdirFn 주입 가능(시험 전용) -- 기본은 실
// readdirSync. §3-c-③ "개별 워크트리 .harness 읽기 실패"를 결정적으로
// 재현하려면 실제 OS 권한 오류를 흉내내기 어려우므로, 이 지점 하나에
// 주입 지점을 둔다(다른 호출자, collectPledgeDerivationEvidence는 opts
// 없이 불러 기존 동작을 그대로 유지한다).
// 드롭된 태스크 파일 하나로부터 evidence item을 만든다(collectDroppedTaskFileEvidence
// 에서 분리 -- max-lines-per-function/complexity 상한 준수, HYK-185-startcheck-wire
// 2R이 resultFileDone 필드를 추가하며 분기 수가 늘어난 것뿐 로직은 그대로다).
// dropped_at 헤더가 없으면(드롭됨 흔적 자체가 없음) `null`을 돌려 호출부가
// 건너뛰게 한다.
// HYK-185-unconsumed-2 §R2 P1-1 -- `droppedAtMs`(위)는 여전히 헤더에서만
// 온다(다른 세 축이 이미 이 필드를 "배달 시각"으로 신뢰해 시험까지
// 고정돼 있으므로, 그 의미를 이 라운드에서 바꾸면 회귀가 난다). 이
// 함수는 그 옆에 **`taskFileMtimeMs`**(그 task 파일 자신의 실제 fs
// mtime)도 함께 모은다.
// ★HYK-185-unconsumed-3 §R3-1 갱신: 소비("unconsumed") 판정은 이제 이
// 함수가 만드는 `droppedAtMs`를 **전혀 보지 않는다** -- 소비 판정은
// 별도의 `collectUnconsumedCandidates`(아래, 헤더 유무와 무관하게 모든
// `*-task.md`를 본다)가 전담한다. 이 함수(및 `droppedAtMs`)는 이제
// ①seat-liveness/seat-idle/dispatch-start 세 축의 "배달 시각" ②
// header-time-projection-core.mjs를 쓰는 `scanHeaderTimeProjection`(아래,
// 헤더-실물 어긋남 탐지 -- 소비와 무관한 별개 신호)만을 위해 남아 있다.
// ---- HYK-464-watch-collection-1 ⓑ (coder-task.md §2 ⓑ) -- 배달 영수증
// 없는 task 파일을 "활성 배달" 후보에서 뺀다, 조용히 말고 보이게 ----
//
// 배경(실측, 2026-10-19): 하네스 본체 `.harness/coder-task.md`·
// `review-task.md`는 2026-08-10에 드롭된 뒤 결과 파일이 끝내 안 생긴
// 채 두 달 묵었다 -- `dispatch-receipts.jsonl`(전역, 관제실 소유)에
// 그 role+라벨(HYK-220-ledger-path-2/-review-3) 조합이 **단 한 번도**
// 없다(orca로 실제 배달된 적이 없다는 뜻 -- 그 2R/3R은 orca 배달 메커니즘
// 자체가 생기기 전에 사람이 직접 드롭한 레거시 표본이다). 그런데
// `isDispatchStillActive`는 `resultFile.exists === false`만 보므로 이
// 파일들을 영원히 "활성 배달"로 고른다 -- `selectActiveDispatch`가 이
// 항목을 고르면 `judgeSeatLivenessForRepo` 등이 그 라벨로 좌석을
// 찾으려다 못 찾아 `*_COLLECTION_FAILED`를 낸다(last-run.json 실물,
// 2026-10-14부터 123시간 연속 관측).
//
// 수리: role+taskId로 `dispatch-receipts.jsonl`을 조회해 "이 배달이 실제로
// 있었는가"를 추가로 본다 -- ⛔새 조회 로직을 발명하지 않는다: 이 파일이
// 이미 가진 `hasDispatchReceiptForRound`/`resolveDispatchReceiptPathForUnconsumed`
// (unconsumed 축의 정본, 아래 §340 근방)를 그대로 재사용한다. "정상적으로
// 없음"(NOT_FOUND, 제외해도 됨)과 "조회 자체가 실패함"(UNRESOLVED, 판정
// 불가 -- 예: 전역 영수증 경로를 못 구함·그 파일을 못 읽음)을 반드시
// 구별한다(§11 ㄱ/ㄴ과 동일 원칙) -- 후자를 "없음"으로 섞으면 영수증
// 경로가 아직 설치 안 된 환경에서 **진짜 활성 배달까지** 전부 제외되는
// 반대쪽 사고가 난다(ⓓ⑶ 요구). `hasDispatchReceiptForRound` 자신은 읽기
// 실패를 `false`로 삼키므로(그 함수의 계약, 아래 §2223 근방), 그 구별을
// 위해 읽기 가능성을 먼저 한 번 따로 확인한다(파싱 로직은 재구현하지
// 않고 그 함수에 그대로 맡긴다 -- 아래 두 번째 읽기는 순수 I/O 재확인일
// 뿐, 스캔 로직을 복제하지 않는다).
export const DELIVERY_RECEIPT_CHECK = Object.freeze({
  FOUND: "DELIVERY_RECEIPT_FOUND",
  NOT_FOUND: "DELIVERY_RECEIPT_NOT_FOUND",
  NOT_APPLICABLE: "DELIVERY_RECEIPT_NOT_APPLICABLE", // taskId/role을 못 뽑음 -- 이 수리의 범위 밖(기존 동작 그대로).
  UNRESOLVED: "DELIVERY_RECEIPT_UNRESOLVED", // 조회 자체가 실패 -- 판정 불가.
});

// 파일명 접두(`coder-task.md` -> `CODER`)로 role을 derive한다 -- 이
// 디렉터리의 관례(역할당 파일 하나, buildDroppedTaskFileItem의
// `resultName` 유도와 동일 관례)를 그대로 재사용했을 뿐 새 규칙이 아니다.
function roleFromTaskFileName(name) {
  const m = /^([A-Za-z0-9_]+)-task\.md$/.exec(name);
  return m ? m[1].toUpperCase() : null;
}

// ★HYK-464-watch-collection-1 ⓑ P-fix(실측, hyk359-ambient-env-regression.
// test.mjs 전건 스윕이 직접 발견): 이 호출부는 unconsumed 축과 달리
// collectDroppedTaskFileEvidence를 공유하는 **세 축 전부**(seat-liveness/
// seat-idle/dispatch-start)의 자리다 -- `resolveDispatchReceiptPathForUnconsumed`
// 의 env 계층(`DISPATCH_RECEIPT_PATH`)까지 그대로 재사용하면, 그 env가
// "떠도는" 환경(그 스윕이 바로 이 떠도는 상태를 흉내낸다) 하나로 세 축의
// 격리가 전부 깨진다(실측 CI-canonical 54건 적색, dispatch-start-wire.
// test.mjs 등 이 조각이 손대지 않은 기존 시험 파일까지 포함). env 계층은
// 애초에 `dispatch-worker.ps1`이 그 배달 프로세스 안에서만 잠깐 채우는
// 값이고(resolveDispatchReceiptPathForUnconsumed 헤더 §2546 근방), 이
// 세 축을 도는 장기 실행 `watch-run.mjs` 프로세스 환경에는 생산에서도
// 애초에 그 값이 없다 -- 그래서 이 계층을 건너뛰어도 생산 동작은 그대로
// 다(영속 포인터 파일로 이미 똑같이 해결됨, 실측 확인). ⛔새 조회 로직
// 발명이 아니다 -- 같은 파일의 영속 포인터 단계
// (resolvePersistentDispatchReceiptPathForUnconsumed)를 그대로 재사용하고,
// opts 오버라이드만 그 앞에 둔다(env 계층만 뺀다).
function resolveDispatchReceiptPathForDroppedTaskFiles(repoRoot, opts) {
  if (isNonEmptyReceiptString(opts.dispatchReceiptPath)) {
    return opts.dispatchReceiptPath;
  }
  return resolvePersistentDispatchReceiptPathForUnconsumed(repoRoot, opts);
}

function checkDeliveryReceiptCoverage(repoRoot, name, taskId, opts) {
  if (!isNonEmptyReceiptString(taskId)) {
    return { status: DELIVERY_RECEIPT_CHECK.NOT_APPLICABLE };
  }
  const role = roleFromTaskFileName(name);
  if (!role) return { status: DELIVERY_RECEIPT_CHECK.NOT_APPLICABLE };
  const receiptPath = resolveDispatchReceiptPathForDroppedTaskFiles(
    repoRoot,
    opts,
  );
  if (!isNonEmptyReceiptString(receiptPath)) {
    // ★영수증 «경로 자체»가 안 구해지는 것(env도·opts도·영속 포인터
    // 파일도 없음)은 "이 환경에 영수증 메커니즘이 아직 설치/설정 안 됨"
    // 이다 -- unconsumed 축이 같은 resolveDispatchReceiptPathForUnconsumed
    // 에서 이미 이 값을 "판정 불가"가 아니라 "이 신호를 못 켠다"로 접는
    // 것과 같은 원칙(위 그 축 헤더 §2561 근방). 이 상태는 거의 모든 시험
    // fixture·파이프라인 설정 전 워크트리의 정상 상태이므로 UNRESOLVED
    // (수집 실패)로 접으면 제외 수리 자체가 "영수증 경로가 없는 모든
    // 환경에서 전부 판정 불가"라는 새 사고를 만든다(ⓓ⑶가 막으려는 바로
    // 그 반대쪽 사고) -- 기존 동작 그대로 NOT_APPLICABLE(제외 안 함).
    // 경로가 «있는데» 그 파일을 못 읽는 경우만 아래에서 진짜 UNRESOLVED다.
    return { status: DELIVERY_RECEIPT_CHECK.NOT_APPLICABLE, role };
  }
  const readFileFn =
    typeof opts.dispatchReceiptReadFn === "function"
      ? opts.dispatchReceiptReadFn
      : readFileSync;
  let content;
  try {
    content = readFileFn(receiptPath, "utf8");
  } catch {
    return { status: DELIVERY_RECEIPT_CHECK.UNRESOLVED, role };
  }
  // ★HYK-464-watch-collection-1 3R P2-2(검토 1R §2 ⓑ⑷ TOCTOU 수리): 위에서
  // 이미 읽은 content를 그대로 hasDispatchReceiptForRound에 넘긴다(한 번만
  // 읽음) -- 고치기 전에는 이 함수가 "읽을 수 있는지" 확인하려고 한 번
  // 읽고, hasDispatchReceiptForRound가 자기 낙하값(readFileSync)으로 다시
  // 한 번 읽었다. 그 두 읽기 사이에(예: 배달기가 같은 순간 append 중인
  // Windows 파일 잠금) 두 번째 읽기만 실패하면 `false`로 삼켜져 진짜
  // 배달이 그 회차에 "제외"로 보이는 좁은 창이 있었다 -- 재구현 없이
  // 같은 함수에 이미 읽은 내용을 주입해 닫는다.
  const found = hasDispatchReceiptForRound(role, taskId, receiptPath, {
    ...opts,
    dispatchReceiptReadFn: () => content,
  });
  return {
    status: found
      ? DELIVERY_RECEIPT_CHECK.FOUND
      : DELIVERY_RECEIPT_CHECK.NOT_FOUND,
    role,
  };
}

function buildDroppedTaskFileItem(repoRoot, harnessDir, name, text, opts) {
  const droppedMatch = text.match(DROPPED_AT_RE);
  if (!droppedMatch) return null;
  const relPath = `.harness/${name}`;
  const iso = `${droppedMatch[1]}-${droppedMatch[2]}-${droppedMatch[3]}T${droppedMatch[4]}:${droppedMatch[5]}:00+09:00`;
  const droppedAtMs = Date.parse(iso);
  const taskIdMatch = text.match(TASK_ID_RE);
  const resultName = name.replace(/-task\.md$/, ".md");
  const resultPath = `.harness/${resultName}`;
  const resultFile = collectFileMtime(repoRoot, resultPath);
  const selfFile = collectFileMtime(repoRoot, relPath);
  const taskId = taskIdMatch ? taskIdMatch[1] : null;
  const resultFileExists =
    resultFile.collected === true ? resultFile.exists : false;
  return {
    path: relPath,
    taskId,
    droppedAtMs: Number.isNaN(droppedAtMs) ? null : droppedAtMs,
    // 이 task 파일 "자신"의 실제 fs mtime(헤더가 아니라 실물) --
    // `scanHeaderTimeProjection`(아래)이 이 값을 헤더값과 대조한다. 읽기
    // 자체가 실패했거나 파일이 이미 없어졌으면 null(대조 불가 ->
    // judgeHeaderTimeProjection이 UNDECIDABLE로 닫는다).
    taskFileMtimeMs:
      selfFile.collected === true && selfFile.exists === true
        ? selfFile.mtimeMs
        : null,
    resultFile:
      resultFile.collected === true
        ? {
            path: resultPath,
            exists: resultFile.exists,
            mtimeMs: resultFile.mtimeMs,
          }
        : { path: resultPath, exists: false, mtimeMs: null },
    // HYK-185-startcheck-wire 2R: 결과 파일이 없으면 "완료 여부" 자체가
    // 해당 없음(null) -- 있을 때만 실제로 그 안에 DONE 줄이 있는지 읽는다.
    // HYK-201부터 seat-liveness/seat-idle 두 축도 이 필드를 읽는다
    // (selectActiveDispatch/isDispatchStillActive 참조, 아래 함수 헤더
    // 주석) -- 세 축이 같은 "활성 배달" 정의를 공유한다.
    resultFileDone: resultFileExists
      ? collectResultFileCompletion(repoRoot, resultPath, taskId)
      : null,
    taskIdMismatch: computeTaskIdMismatch(repoRoot, relPath, taskId),
    // HYK-464-watch-collection-1 ⓑ: 위 헤더 블록 참조 -- `isDispatchStillActive`
    // 가 이 값으로 "영수증 없는 묵은 task 파일"을 제외한다. `items`에는
    // 그대로 남으므로(제외해도 통째로 사라지지 않는다) 호출부가 "제외된
    // 항목·사유"를 그대로 읽을 수 있다(조용한 제외 금지).
    deliveryReceipt: checkDeliveryReceiptCoverage(repoRoot, name, taskId, opts),
  };
}

export function collectDroppedTaskFileEvidence(repoRoot, opts = {}) {
  const readdirFn =
    typeof opts.readdirFn === "function" ? opts.readdirFn : readdirSync;
  const harnessDir = path.join(repoRoot, ".harness");
  let names;
  try {
    names = readdirFn(harnessDir).filter((n) => n.endsWith("-task.md"));
  } catch (err) {
    if (err && err.code === "ENOENT") return { items: [], failed: false };
    return { items: [], failed: true };
  }
  // ★HYK-185-unconsumed-2 §R2 P1-2(REVIEW 반려 수리) -- 개별 파일
  // readFileSync 실패(예: 이름은 `*-task.md`인데 실제로는 디렉터리라
  // EISDIR)를 예전에는 `continue`로 조용히 건너뛰었다. 그러면 근거가
  // "빈 목록 + failed:false"가 되어 호출부(judge*ForWorktree 전부)가
  // "정상, 판정 대상 없음"으로 오판한다(§2-3 "판정 불가를 정상으로 접지
  // 마라"와 정면 충돌). 디렉터리 열거 실패(위 catch)와 동일하게
  // `failed:true`로 즉시 표면화한다 -- 이 함수를 부르는 네 축
  // (seat-liveness/seat-idle/dispatch-start/unconsumed) 전부가 이미
  // `evidence.failed`를 `*_HARNESS_READ_FAILED`로 옮겨 적으므로, 이
  // 한 지점을 고치면 네 축 모두에서 일관되게 수리된다.
  const items = [];
  for (const name of names) {
    let text;
    try {
      text = readFileSync(path.join(harnessDir, name), "utf8");
    } catch {
      return { items: [], failed: true };
    }
    const item = buildDroppedTaskFileItem(
      repoRoot,
      harnessDir,
      name,
      text,
      opts,
    );
    if (!item) continue;
    // HYK-464-watch-collection-1 ⓑ: 영수증 조회 자체가 실패했으면(경로를
    // 못 구함·전역 영수증 파일을 못 읽음) "제외"가 아니라 이 함수의 다른
    // 모든 읽기 실패와 동일하게 즉시 `failed:true`로 닫는다 -- "정상적으로
    // 없음"과 "확인 못 함"을 섞지 않는다(위 헤더 블록 참조).
    if (item.deliveryReceipt.status === DELIVERY_RECEIPT_CHECK.UNRESOLVED) {
      return { items: [], failed: true };
    }
    items.push(item);
  }
  // HYK-464-watch-collection-1 ⓑ: 뺀 항목을 보이는 값으로 남긴다(조용한
  // 제외 금지) -- `items`에는 그대로 남아 있으므로(아래는 그 요약일 뿐)
  // 호출부가 전체 목록에서 다시 걸러낼 수도 있다.
  const excludedUndeliveredTaskFiles = items
    .filter(
      (it) => it.deliveryReceipt.status === DELIVERY_RECEIPT_CHECK.NOT_FOUND,
    )
    .map((it) => ({
      path: it.path,
      taskId: it.taskId,
      role: it.deliveryReceipt.role,
    }));
  return { items, failed: false, excludedUndeliveredTaskFiles };
}

// git 호출 하나 -- stdout만 캡처하고 stderr는 항상 삼킨다(★재작업 2R
// P2: "no upstream configured" 같은 정상 제어흐름의 실패가 stderr로
// 새어나가 주기 실행 시 소음이 되는 것을 막는다. 실패 자체는 여전히
// throw로 알려지므로 -- 삼키는 것은 소음뿐, 판정에 필요한 실패 신호는
// 그대로 살아있다).
function gitQuiet(repoRoot, args) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// ★재작업 2R(coder-task.md §11 P1) -- `{items, failed}`로 "정상"과
// "확인 못 함"을 구별한다.
// - 현재 브랜치 자체를 못 구한다(저장소가 아님 등) -> `failed:true`(§11 ㄹ).
// - upstream이 없다 -> 정상(§11 ㄷ, 이 브랜치는 애초에 발행 약속 대상이
//   아니다) -- P2로 이 실패의 stderr는 삼켰지만 실패 자체(catch)는
//   여전히 여기서 판정에 쓰인다(정상으로 접히는 것이지 안 보이는 게
//   아니다).
// - 그 밖(커밋 조회 등에서 예기치 못한 git 실패) -> 안전하게 `failed:true`.
function collectLocalVsRemoteEvidence(repoRoot) {
  let branch;
  try {
    branch = gitQuiet(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    return { items: [], failed: true };
  }
  let upstream;
  try {
    upstream = gitQuiet(repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      `${branch}@{u}`,
    ]);
  } catch {
    return { items: [], failed: false }; // upstream 미설정 -- 해당 없음(결손 아님).
  }
  try {
    const commitSha = gitQuiet(repoRoot, ["rev-parse", "HEAD"]);
    const commitTimeRaw = gitQuiet(repoRoot, [
      "show",
      "-s",
      "--format=%cI",
      "HEAD",
    ]);
    const commitTimeMs = Date.parse(commitTimeRaw);
    const containsEntry = collectRemoteContains(repoRoot, commitSha, upstream);
    return {
      items: [
        {
          commitSha,
          commitTimeMs: Number.isNaN(commitTimeMs) ? null : commitTimeMs,
          remoteRef: upstream,
          contains:
            containsEntry.collected === true ? containsEntry.contains : null,
        },
      ],
      failed: false,
    };
  } catch {
    return { items: [], failed: true };
  }
}

// 진입점이 derivePledges에 넘길 evidence 전체를 모은다(gap#61 실질
// 결선). ★재작업 2R(§11 P1) -- 두 계열 각각의 `failed` 신호를
// `evidence.collectionFailures`에 모아 derivePledges에 넘긴다.
// `derivePledges`는 이 배열이 비어있지 않으면 `ok:false`로 닫고,
// 진입점은 그것을 `UNDECIDABLE`로 표면화한다(아래 `runOrchStallDetect`
// 참조) -- "확인 못 함"이 조용히 "약속 없음"(`PROGRESSING`)으로 새지
// 않는다.
export function collectPledgeDerivationEvidence(repoRoot) {
  const droppedTaskFiles = collectDroppedTaskFileEvidence(repoRoot);
  const localVsRemote = collectLocalVsRemoteEvidence(repoRoot);
  const collectionFailures = [];
  if (droppedTaskFiles.failed) collectionFailures.push("droppedTaskFiles");
  if (localVsRemote.failed) collectionFailures.push("localVsRemote");
  return {
    droppedTaskFiles: droppedTaskFiles.items,
    localVsRemote: localVsRemote.items,
    collectionFailures,
  };
}

// pledge 하나의 expectedArtifact.kind에 맞는 관측 하나를 모은다. 형태가
// 이상한 pledge(예: expectedArtifact 결손)는 여기서 관측을 만들지 않는다
// -- 코어가 어차피 구조 전제조건에서 그 pledge를 PLEDGE_INVALID로 닫는다.
export function collectObservationForPledge(repoRoot, pledge) {
  const ea =
    pledge && typeof pledge === "object" ? pledge.expectedArtifact : null;
  if (!ea || typeof ea !== "object") return null;
  if (ea.kind === ARTIFACT_KIND.FILE_EXISTS_AFTER) {
    return collectFileMtime(repoRoot, ea.path);
  }
  if (ea.kind === ARTIFACT_KIND.RESULT_FILE_APPEARS_AFTER) {
    return collectFileMtime(repoRoot, ea.path);
  }
  if (ea.kind === ARTIFACT_KIND.TASK_FILE_DROPPED_AFTER) {
    return collectTaskFileDropped(repoRoot, ea.path);
  }
  if (ea.kind === ARTIFACT_KIND.REMOTE_REF_CONTAINS_COMMIT) {
    return collectRemoteContains(repoRoot, ea.commitSha, ea.remoteRef);
  }
  return null;
}

export function collectObservation(repoRoot, pledges) {
  const observation = {};
  const list = Array.isArray(pledges) ? pledges : [];
  for (const pledge of list) {
    if (!pledge || typeof pledge.pledgeId !== "string") continue;
    const entry = collectObservationForPledge(repoRoot, pledge);
    if (entry) observation[pledge.pledgeId] = entry;
  }
  return observation;
}

function resolveRepoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return process.cwd();
  }
}

function readPledges(pledgesPath) {
  try {
    const doc = JSON.parse(readFileSync(pledgesPath, "utf8"));
    if (Array.isArray(doc)) return { ok: true, pledges: doc };
    if (Array.isArray(doc?.pledges)) return { ok: true, pledges: doc.pledges };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function printResult(result, asJson) {
  if (asJson) {
    console.log(JSON.stringify(result));
    return;
  }
  console.log(`${result.verdict} (${result.reasonCode})`);
}

// gap#61 병합(coder-task.md §5-B) -- pledgeId가 같으면 유도된 약속이
// 선언된 약속을 이긴다(헤더 주석 "유도 + 선언 병합 규칙" 참조).
// pledgeId가 문자열이 아닌 항목은 dedup 없이 그대로 통과시킨다.
function mergeDeclaredAndDerivedPledges(declared, derived) {
  const byId = new Map();
  const passthrough = [];
  for (const p of declared) {
    if (p && typeof p.pledgeId === "string" && p.pledgeId) {
      byId.set(p.pledgeId, {
        ...p,
        source: p.source ?? PLEDGE_SOURCE.DECLARED,
      });
    } else {
      passthrough.push(p);
    }
  }
  for (const p of derived) {
    if (p && typeof p.pledgeId === "string" && p.pledgeId) {
      byId.set(p.pledgeId, p); // 유도가 항상 이긴다(충돌 시).
    } else {
      passthrough.push(p);
    }
  }
  return [...byId.values(), ...passthrough];
}

// ---- HYK-185 seat-wire: 좌석 무응답 판정 결선 ----
export const SEAT_LIVENESS_WIRE_STATUS = Object.freeze({
  // 이 저장소에 아직 결과 파일이 없는 "활성 배달"이 없다 -- 판정 대상
  // 자체가 없다(정상, 판정 불가 아님).
  NOT_APPLICABLE: "SEAT_LIVENESS_NOT_APPLICABLE",
  // 관측 조회는 성공했지만 이 워크트리에 붙은 좌석이 0개다(정상).
  NO_SEAT: "SEAT_LIVENESS_NO_SEAT",
  // 관측을 모아 judgeSeatLiveness를 실제로 불렀고 verdict가 나왔다.
  JUDGED: "SEAT_LIVENESS_JUDGED",
  // ★관측 수집 자체가 실패했다 -- "무응답"으로 접지 않고 여기서 멈춘다
  // (§2-2 비타협, gap#61 재발 방지와 동일 원칙).
  COLLECTION_FAILED: "SEAT_LIVENESS_COLLECTION_FAILED",
  // HYK-464-followup-1 축B: 배달 기록은 있다(장부가 답했다) -- 그런데 그
  // 기록이 가리키는 배달 자신이 이미 퇴역했다(orca-adapter.mjs의
  // resolveDeliveredSeat이 dispatch-show status로 확인, dispatchRetired).
  // 이 워크트리의 로컬 task 파일은 아직 DONE 표지가 없어 "활성"으로
  // 보이지만(§로컬 판단), orca 원장은 이미 이 배달을 끝난 것으로 안다 --
  // 좌석이 안 보이는 게 정상이므로 COLLECTION_FAILED(측정 불가)가 아니라
  // 여기서 따로 접는다. NOT_APPLICABLE(로컬에 애초에 활성 배달이 없음)과
  // 원인이 다르므로 같은 값으로 접지 않는다(§2-1-1 "구별되는 이름").
  DISPATCH_RETIRED: "SEAT_LIVENESS_DISPATCH_RETIRED",
  // HYK-464-followup-2 축B P2-B-1 (REVIEW-r1.md §2-2): 배달 기록은 있고
  // 그 status가 `failed`/`circuit_broken`이다(orca-adapter.mjs
  // FAILED_DISPATCH_STATUSES) -- `completed`(정상 종료)와 달리 배달
  // 자체가 깨진 것이다. 같은 DISPATCH_RETIRED로 접으면 "라운드가 멈췄고
  // 아무도 모른다"는 사고가 무음이 된다 -- §2-1-1 원칙 그대로 구별되는
  // 값으로 낸다.
  DISPATCH_FAILED: "SEAT_LIVENESS_DISPATCH_FAILED",
});

// HYK-201(coder-task.md §1-§2) -- "활성 배달"의 정본 판정. 예전에는
// seat-liveness/seat-idle 두 축(`selectActiveDispatch`)과 dispatch-start
// 축(`selectActiveDispatchForStart`)이 서로 다른 조건을 썼다: 전자는
// `resultFile.exists === false`(결과 파일이 아직 없음)만 보고, 후자는
// PR #113(HYK-185-startcheck-wire 2R)에서 이미 고친 실물 기준
// (`resultFileDone`, collectResultFileCompletion 참조)을 썼다. 그 결함의
// 자백은 이 파일에 이미 남아 있었다: REVIEW 좌석은 시작 직후 결과 파일에
// 표지 3줄부터 먼저 쓰고 본문·`>>> DONE:` 줄은 나중에 쓴다 --
// `resultFile.exists === true`만으로 "끝났다"고 보면 그 표지-먼저-쓰기
// 구간에서 활성 배달을 놓친다. 게다가 결과 파일은 **이전 라운드**의
// DONE 줄을 그대로 지닌 채 다음 라운드가 이어 쓰는 관례라(coder-task.md
// §5), DONE 줄 존재만 봐도 부족하다 -- `resultFileDone`은 그 결과 파일
// 자신의 `task_id:` 표지가 **이번 배달의 taskId와 일치할 때만** true다.
// HYK-201: 이 하나의 함수(공유 판정, ⓐ)로 두 계열의 호출자를 모두
// 수렴시킨다 -- seatLiveness/seatIdle/dispatch-start 세 축이 전용 선택자를
// 하나씩 두면(ⓑ) 같은 결함이 세 벌로 늘어날 위험이 있고, 세 축은 애초에
// "이 배달이 아직 끝나지 않았는가"라는 같은 질문을 던진다(§2 근거 상세는
// coder.md 참조).
// HYK-464-watch-collection-1 ⓑ: 배달 영수증이 "정상적으로 없다"고 확인된
// (DELIVERY_RECEIPT_CHECK.NOT_FOUND) task 파일은 활성 배달 후보에서 뺀다
// (위 checkDeliveryReceiptCoverage/buildDroppedTaskFileItem 헤더 참조).
// `item.deliveryReceipt`가 아예 없는 입력(이 조각 이전부터 있던 시험들이
// 리터럴로 만든 item -- buildDroppedTaskFileItem을 거치지 않음)은 조회를
// 안 한 것과 동형으로 다뤄 기존 동작을 그대로 유지한다(회귀 0).
function isDispatchStillActive(item) {
  if (
    !item ||
    typeof item.droppedAtMs !== "number" ||
    !Number.isFinite(item.droppedAtMs) ||
    !item.resultFile
  ) {
    return false;
  }
  if (
    item.deliveryReceipt &&
    item.deliveryReceipt.status === DELIVERY_RECEIPT_CHECK.NOT_FOUND
  ) {
    return false;
  }
  if (item.resultFile.exists === false) return true;
  // 결과 파일은 있다 -- "이번 배달"의 DONE 줄이 있어야만 진짜로 끝난
  // 것이다(resultFileDone은 task_id 일치까지 확인된 값, 위 주석 참조).
  return item.resultFileDone !== true;
}

// droppedTaskFiles(collectPledgeDerivationEvidence가 이미 모은 배열,
// collectDroppedTaskFileEvidence 참조)에서 "아직 끝나지 않은"(위
// isDispatchStillActive) 항목 중 가장 최근에 드롭된 것 하나를 고른다.
// 여러 role의 task 파일이 동시에 있어도(coder-task.md -> review-task.md
// 순서 등) 이 저장소에는 실제로는 하나의 좌석만 붙어 있으므로, 가장
// 최근 활성 배달 하나만 판정 대상으로 삼는다. 없으면 null(NOT_APPLICABLE).
// seat-liveness(judgeSeatLivenessForRepo)/seat-idle(judgeSeatIdleForRepo)
// 두 축이 공유한다 -- "두 축이 같은 좌석을 두 번 세지 않는다"는 설계
// (:925 주석)가 이 하나의 정의를 공유해야 성립한다.
export function selectActiveDispatch(droppedTaskFiles) {
  const active = (Array.isArray(droppedTaskFiles) ? droppedTaskFiles : [])
    .filter(isDispatchStillActive)
    .sort((a, b) => b.droppedAtMs - a.droppedAtMs);
  return active.length > 0 ? active[0] : null;
}

// dispatch-start 축(judgeDispatchStartForRepo)이 쓰는 이름 -- HYK-201부터
// `selectActiveDispatch`(위)와 판정 로직이 완전히 같다(isDispatchStillActive
// 공유). 이름을 분리해 둔 이유는 호출부 각각이 "이 축은 dispatch-start
// 전용 선택자를 쓴다"는 의도를 코드로 드러내기 위함일 뿐, 판정 자체는
// 하나다(회귀 0 -- 세 축 모두 이번 배달의 실제 완료 여부를 본다).
export function selectActiveDispatchForStart(droppedTaskFiles) {
  return selectActiveDispatch(droppedTaskFiles);
}

// ---- HYK-408-seat-decide (coder-task.md §1-§2): 1차 판별을 화면에서
// 장부로 옮긴다 ----
// ★배경(실측, coder-task.md §1): seatLiveness/dispatchStart 두 축이 공유한
// 화면 후보 나열(collectSeatLivenessObservation -> resolveSeatLivenessCandidate)
// 은 워크트리마다 기본으로 따라붙는 빈 pwsh 탭 때문에 raw 후보가 거의
// 항상 2개(에이전트 좌석 + 그 빈 탭)이고, 2개 이상이면
// classifySeatPreview로 preview 문자열을 마커 대조해 구분한다 -- 그런데
// 그 preview 한 장이 마침 스피너 재그림 프레임(예: "Working..."이
// 그려지는 도중의 부분 문자열)이면 마커가 하나도 안 보여 UNKNOWN으로
// 떨어지고, 그 결과 AMBIGUOUS -> 축 전체 COLLECTION_FAILED다(2026-08-30
// 실측 84%). 재시도(같은 화면을 다시 조회)는 HYK-404가 이미 기각한 것과
// 같은 "타이밍 회피" 계열이라 쓰지 않는다.
//
// ★해법: 배달 기록(assignee_pane_key, `orca orchestration dispatch-show`)
// 은 preview 내용이 아니라 `${tabId}:${leafId}` 구조 비교라 재그림
// 프레임에 흔들리지 않는다 -- resolveDeliveredSeat(orca-adapter.mjs,
// HYK-185-seat-corr에서 이미 pane key 대조 3단으로 실측 검증됨)를 이제
// **1차**로 쓴다: harnessLabel이 있으면 화면을 먼저 보지 않고 장부부터
// 대조하고, 장부가 그 좌석을 확정하면 그 결과만 쓴다(화면
// classifySeatPreview는 아예 호출되지 않는다 -- "장부가 이미 답을 아는데
// 화면으로 짐작하지 않는다", §2(1) 요구 그대로).
//
// ★HYK-408-seat-decide 2R (검토 P1 수리 -- coder-task.md §1/§2⑴): 1R은
// 이 갈림을 "NO_CANDIDATE_TASK만 닫고 그 밖의 실패는 전부 화면으로
// 물러난다"로 짰다 -- 그런데 "그 밖의 실패"에는 NO_LIVE_SEAT_MATCH(stale
// pane key -- 그 좌석이 지금 살아있는 후보 목록에 없음, 실제 후보의 pane
// key와 불일치도 여기로 접힌다)·AMBIGUOUS_LIVE_SEAT_MATCH·
// AMBIGUOUS_CANDIDATE_TASK처럼 "장부가 실제로 답했는데 그 답이 '이
// 배달과 상관 안 됨'"인 경우까지 섞여 있었다 -- 그것들도 화면으로
// 물러나 버려서, 단일 [CODER seat] 후보가 살아있는 상태에서 stale/불일치
// pane key가 JUDGED로 새는 fail-open이었다(검토 P1 원문).
//
// ★가르는 기준(§2⑴ 그대로): "장부가 답했는가"다.
//   ⓐ 장부가 «질문에는 답했지만 그 답이 못 찾음»(상관 실패 전부 -- 기록
//     자체가 없음/후보가 모호함/살아있는 좌석과 대조가 안 됨/그 대조가
//     모호함) ⇒ 화면으로 물러나지 않는다. fail-closed.
//   ⓑ 장부 «조회 자체»가 실패(task-list/dispatch-show/terminal-list 쿼리
//     오류, 응답 파손 등 인프라 실패 -- 질문 자체가 배달되지 못했다)
//     ⇒ 화면 후보 나열(collectSeatLivenessObservation)로 물러난다(1R
//     설계 유지, §2(2) "화면 축은 보조로 남긴다").
//
// ⛔"NO_LIVE_SEAT_MATCH 하나만 더 나열해 막는" 식으로 고치지 않는다(§2⑴
// 비타협) -- 그러면 다음에 또 다른 상관 실패 사유가 하나 늘 때마다 같은
// 구멍이 재발한다. 대신 ⓑ(인프라 조회 실패)만 명시 허용목록으로 골라내고,
// ★그 목록에 없는 실패는 전부(지금 알려진 것이든 앞으로 새로 생기는
// 것이든) 기본값이 닫힘(ⓐ)이 되게 한다 -- "열거 누락이 곧 fail-open"이라는
// 지적을 코드 구조로 없앤다.
const LEDGER_QUERY_INFRA_FAILURE_REASONS = new Set([
  // task-list/dispatch-show/terminal-list 쿼리 자체가 throw했거나
  // ok!==true였다 -- 장부에 질문을 전달하지도 못했다.
  DELIVERED_SEAT_REASON.TASK_LIST_QUERY_FAILED,
  DELIVERED_SEAT_REASON.DISPATCH_SHOW_QUERY_FAILED,
  // dispatch-show는 응답했지만 그 응답 자체가 파손/형식불일치라 읽을 수
  // 없었다 -- "장부가 답했다"고 볼 근거가 없다(응답 파손도 인프라 실패,
  // coder-task.md §2⑴ⓑ 예시 "쿼리 오류·응답 파손 등"에 명시).
  DELIVERED_SEAT_REASON.DISPATCH_SHOW_INVALID,
  // 이 워크트리의 살아있는 좌석 목록(terminal list) 조회 자체가 실패했다
  // -- 대조할 후보 목록 자체를 못 얻었다.
  DELIVERED_SEAT_REASON.LIVE_SEAT_LIST_QUERY_FAILED,
]);

// 위 두 갈림 중 ⓐ(닫힘)로 떨어질 때, 감사(audit)에서 "기록 자체가 없다"
// (NO_CANDIDATE_TASK)와 "기록은 있는데 상관이 안 된다"(그 밖의 전부)를
// 구별할 수 있어야 한다(§2⑴ "사유 코드는 구별되게" 비타협) -- 같은 값
// 하나로 접지 않는다. 정밀한 orca-adapter.mjs reasonCode(NO_LIVE_SEAT_MATCH
// 등, stale과 불일치 둘 다 이 하나의 값으로 관측된다 -- 그 아래 레이어가
// "그 좌석이 원래 없었다"와 "다른 좌석이 그 자리를 차지했다"를 구조적으로
// 구분할 근거가 없기 때문이다)는 correlation.reasonCode에 그대로 실려
// 감사 기록에서 여전히 보인다 -- 이 함수는 그 위에 "부재 vs 그 밖의 상관
// 실패"라는 두 갈래 요약만 얹는다.
// HYK-413-seat-binding-2 (2R 수리, 검토 P2-1 원문): 예전엔 이 함수가
// NO_CANDIDATE_TASK 하나만 걸러내고 "그 밖은 전부" DELIVERY_RECORD_NO_MATCH
// 로 접었다 -- 그런데 orca-adapter.mjs가 이제 ⓐ(원장이 직접 답했는데
// 없음, NO_CANDIDATE_TASK)와 ⓑ(원장 조회가 인프라로 실패해 spec 폴백까지
// 갔는데 spec도 못 찾음, SPEC_FALLBACK_NO_CANDIDATE_TASK)를 서로 다른
// 코드로 낸다 -- 이 함수가 그 둘을 각각 자기 사유로 골라내지 않으면
// "어댑터에서만 갈라 놓고 상위에서 다시 하나로 접힌다"(검토 P2-1이
// 지적한 바로 그 결함)가 재발한다. ⓒ(NO_LIVE_SEAT_MATCH/
// AMBIGUOUS_LIVE_SEAT_MATCH 등 -- 좌석 죽음·회전·모호)와 그 밖의 상관
// 실패는 여전히 DELIVERY_RECORD_NO_MATCH 하나로 묶는다(§2⑴ 요구는 "최소
// 세 갈래"이지 전수 분리가 아니다 -- 이 묶음 안의 개별 reasonCode는
// correlation.reasonCode에 그대로 실려 이미 보존된다, 아래 주석 참조).
function observationReasonForClosedCorrelation(reasonCode) {
  if (reasonCode === DELIVERED_SEAT_REASON.NO_CANDIDATE_TASK) {
    return SEAT_LIVENESS_OBSERVATION_REASON.NO_DELIVERY_RECORD;
  }
  if (reasonCode === DELIVERED_SEAT_REASON.SPEC_FALLBACK_NO_CANDIDATE_TASK) {
    return SEAT_LIVENESS_OBSERVATION_REASON.SPEC_FALLBACK_NO_MATCH;
  }
  return SEAT_LIVENESS_OBSERVATION_REASON.DELIVERY_RECORD_NO_MATCH;
}

// harnessLabel 자체가 없으면(활성 배달에 라벨이 없어 장부를 조회할 근거가
// 없음) 예전 그대로 화면 전용이다(correlation: null) -- 이건 위 ⓐ/ⓑ
// 갈림 밖이다: 장부에 물어볼 질문 자체를 만들 수 없었을 뿐, 장부가
// 답했거나 조회가 실패한 것이 아니다.
// HYK-413-seat-binding-1: harnessDir(=<worktreePath>/.harness)를 넘기면
// resolveDeliveredSeat의 ①단이 배달 영수증 원장(dispatch-receipts.jsonl,
// <harnessDir>/dispatch-receipt-path.txt 포인터로 찾는다)을 1차로 쓴다 --
// 포인터 파일이 없으면(구성 안 됨) 자동으로 옛 spec 매칭 경로로 물러나므로
// (resolveDeliveredSeat 자신의 헤더 참조) 이 호출 자체는 회귀 위험이 없다.
function resolveObservationWithDeliveredSeatFallback({
  worktreePath,
  harnessLabel,
  now,
  execFn,
}) {
  const hasLabel = typeof harnessLabel === "string" && harnessLabel.length > 0;
  if (!hasLabel) {
    return {
      observed: collectSeatLivenessObservation(
        { worktreePath, now },
        { execFn },
      ),
      correlation: null,
    };
  }
  const resolved = resolveDeliveredSeat(
    {
      harnessLabel,
      worktreePath,
      harnessDir: path.join(worktreePath, ".harness"),
    },
    { execFn },
  );
  if (resolved.ok) {
    const show = fetchSeatLivenessShow(resolved.handle, now, { execFn });
    return {
      observed: show,
      correlation: {
        attempted: true,
        ok: true,
        handle: resolved.handle,
        runtimeTaskId: resolved.runtimeTaskId,
        // HYK-207-multiseat 2R 계승: resolveDeliveredSeat가 성공(ok:true)
        // 해도 다른(무관한) live 좌석 후보 하나 이상의 terminal-show
        // 조회가 실패했을 수 있다 -- 그 사실을 여기서도 조용히 버리지
        // 않고 그대로 얹는다(orca-adapter.mjs의 partialFailures, 단일
        // 출처 그대로 전달).
        partialFailures: resolved.partialFailures,
      },
    };
  }
  const correlation = {
    attempted: true,
    ok: false,
    reasonCode: resolved.reasonCode,
    reason: resolved.reason,
  };
  if (LEDGER_QUERY_INFRA_FAILURE_REASONS.has(resolved.reasonCode)) {
    // ⓑ: 장부 조회 자체가 인프라 사유로 실패했다 -- 화면으로 물러난다.
    return {
      observed: collectSeatLivenessObservation(
        { worktreePath, now },
        { execFn },
      ),
      correlation,
    };
  }
  // ⓐ(기본값): 위 허용목록에 없는 모든 상관 실패 -- 장부가 실제로
  // 답했는데(또는 답할 수 있었는데 우리 쪽 입력이 잘못됐는데) 이 배달과
  // 상관이 성립하지 않았다는 뜻이다. 화면으로 물러나지 않는다.
  //
  // HYK-464-followup-1 축B: 그 상관 실패 중에서도 resolved.dispatchRetired
  // (orca-adapter.mjs resolveLiveSeatByPaneKey가 dispatch-show status로
  // 확인한 값)가 true면 -- 좌석이 안 보이는 게 이 배달이 퇴역했기 때문인
  // 정상 상태다. `retired` 플래그를 얹어 호출부가 COLLECTION_FAILED
  // (측정 불가)와 구별해 처리할 수 있게 한다.
  // HYK-464-followup-2 축B P2-B-1: resolved.dispatchFailed(같은 층이
  // failed/circuit_broken일 때 얹는 값)도 나란히 실어, retired(정상 종료)와
  // failed(깨진 종료)를 호출부가 구별할 수 있게 한다.
  return {
    observed: {
      ok: false,
      retired: resolved.dispatchRetired === true,
      failed: resolved.dispatchFailed === true,
      observationReason: observationReasonForClosedCorrelation(
        resolved.reasonCode,
      ),
      reason: resolved.reason,
    },
    correlation,
  };
}

// 어댑터의 관측(collectSeatLivenessObservation)을 모아
// seat-liveness-core.mjs의 judgeSeatLiveness를 실제로 부른다(HYK-185
// seat-wire의 실질 결선). opts.execFn을 넘기지 않으면 orca-adapter.mjs의
// createOrcaExecFn()(실 spawn)이 기본값이다 -- 예약 감시가 이 함수를
// 거쳐 부르면 실제로 `orca terminal list`/`terminal show`가 나간다.
export function judgeSeatLivenessForRepo(
  { repoRoot, droppedTaskFiles, now },
  opts = {},
) {
  const active = selectActiveDispatch(droppedTaskFiles);
  if (!active) {
    return { status: SEAT_LIVENESS_WIRE_STATUS.NOT_APPLICABLE };
  }
  const dispatch = {
    dispatchId: active.path,
    dispatchedAtMs: active.droppedAtMs,
  };
  const execFn =
    typeof opts.execFn === "function" ? opts.execFn : createOrcaExecFn();
  const { observed, correlation } = resolveObservationWithDeliveredSeatFallback(
    {
      worktreePath: repoRoot,
      harnessLabel: active.taskId,
      now,
      execFn,
    },
  );
  if (!observed.ok) {
    // HYK-464-followup-1 축B ⓐ: "측정 불가"가 아니라 "해당 없음"(이
    // 배달은 이미 퇴역했다 -- 좌석 부재가 정상)일 때는 다른 값으로 접는다.
    if (observed.retired === true) {
      return {
        status: SEAT_LIVENESS_WIRE_STATUS.DISPATCH_RETIRED,
        observationReason: observed.observationReason,
        reason: observed.reason,
        dispatch,
        ...(correlation ? { correlation } : {}),
      };
    }
    // HYK-464-followup-2 축B P2-B-1: failed/circuit_broken은 retired와
    // 달리 "정상 종료"가 아니다 -- 별도 값으로 표면화해 badStatuses
    // (reach-report-core.mjs)를 통해 사람에게 닿게 한다.
    if (observed.failed === true) {
      return {
        status: SEAT_LIVENESS_WIRE_STATUS.DISPATCH_FAILED,
        observationReason: observed.observationReason,
        reason: observed.reason,
        dispatch,
        ...(correlation ? { correlation } : {}),
      };
    }
    return {
      status: SEAT_LIVENESS_WIRE_STATUS.COLLECTION_FAILED,
      observationReason: observed.observationReason,
      reason: observed.reason,
      dispatch,
      ...(correlation ? { correlation } : {}),
    };
  }
  if (observed.seatCount === 0) {
    return { status: SEAT_LIVENESS_WIRE_STATUS.NO_SEAT, dispatch };
  }
  const judged = judgeSeatLiveness({
    dispatch,
    observation: observed.observation,
    now,
  });
  return {
    status: SEAT_LIVENESS_WIRE_STATUS.JUDGED,
    verdict: judged.verdict,
    reasonCode: judged.reasonCode,
    details: judged.details,
    dispatch,
    ...(correlation ? { correlation } : {}),
  };
}

// ---- HYK-185 seat-scan (coder-task.md §1-§2) -- 워크트리 열거 ----
// gap#77의 구조적 한계: 위 judgeSeatLivenessForRepo는 주어진 --repo-root
// 하나의 `.harness`만 본다. 그런데 워커 태스크는 메인이 아니라 「워크트리」에
// 떨어지므로(coder-task.md §1 실측: 메인 `.harness`의 `*-task.md` 0개),
// 이 결선은 구조적으로 계속 NOT_APPLICABLE만 낸다. 이 블록은 그 저장소에
// 등록된 워크트리 전부를 열거해 각각 판정한다.
//
// ★스캔 범위 선언(§2-4 요구, 문서에도 동일하게 적는다):
// - 스캔 대상 = `git worktree list --porcelain`이 돌려주는 것뿐이다
//   -- 이 저장소(git이 아는 저장소 하나)에 **등록된** 워크트리 전부(메인
//   포함).
// - 스캔 대상이 아닌 것 = ①`git worktree add`로 등록된 적이 없는 폴더
//   (예: 단순 clone) ②다른 저장소의 워크트리 ③`git worktree remove`
//   없이 디스크에서만 지워졌지만 좌석(터미널)만 살아있는 경우(git이
//   "prunable"로만 표시하고 여전히 목록에 올릴 수도, 이미 빠졌을 수도
//   있다 -- 이 결선은 git의 판단을 그대로 신뢰하고 별도 검증을 하지
//   않는다) ④이 함수를 호출하는 프로세스가 애초에 다른 `--repo-root`를
//   준 경우 그 값 밖의 모든 저장소.
export const SEAT_LIVENESS_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "SEAT_LIVENESS_SCAN_WORKTREE_LIST_FAILED",
  HARNESS_READ_FAILED: "SEAT_LIVENESS_SCAN_HARNESS_READ_FAILED",
});

function parseWorktreeListPorcelain(stdout) {
  const paths = [];
  for (const line of String(stdout).split(/\r?\n/)) {
    const m = line.match(/^worktree\s+(.+)$/);
    if (m) paths.push(m[1].trim());
  }
  return paths;
}

function defaultGitWorktreeListExec(repoRoot) {
  return execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

// opts.gitWorktreeListExecFn 주입 가능(시험 전용, 열거 실패를 결정적으로
// 재현) -- 기본은 실 `git worktree list --porcelain`(진입점이 이미 쓰는
// execFileSync("git", ...) 층 재사용, §2-1 근거).
export function collectGitWorktrees(repoRoot, opts = {}) {
  const exec =
    typeof opts.gitWorktreeListExecFn === "function"
      ? opts.gitWorktreeListExecFn
      : defaultGitWorktreeListExec;
  try {
    return { ok: true, worktrees: parseWorktreeListPorcelain(exec(repoRoot)) };
  } catch (err) {
    return {
      ok: false,
      reason: SEAT_LIVENESS_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: err && err.message ? err.message : String(err),
    };
  }
}

// "가장 나쁜 상태"를 고르는 순위(§2-2) -- 숫자가 클수록 나쁘다. 수집
// 실패(②③)는 "무응답"보다는 낮지만 정상(①④)보다는 항상 높다 -- 판정
// 불가를 조용함으로 접지 않는다(§2-3 비타협)는 원칙을 순위에도 그대로
// 반영한다.
export const SEAT_LIVENESS_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // ① NOT_APPLICABLE/NO_SEAT ④ JUDGED+RESPONSIVE
  UNDECIDABLE: 1, // JUDGED이지만 verdict가 UNDECIDABLE(관측 형식 문제 등)
  COLLECTION_FAILURE: 2, // ② 워크트리 열거 실패 ③ .harness 읽기 실패 · 좌석 조회 실패
  SUSPECTED_UNRESPONSIVE: 3, // 가장 나쁨 -- 무응답 의심
});

// HYK-421 1R (결함 2 -- 요약 대표값, coder-task.md §1/§2 요구2): 위
// SEAT_LIVENESS_SCAN_SEVERITY는 그대로 둔다(⛔"가장 나쁜 것을 고른다"는
// 기존 계약을 깨지 않는다) -- 대신 "실제로 판정까지 간(JUDGED) 워크트리가
// 몇 개고 그중 가장 나쁜 verdict가 뭔지"를 별도로 계산해 반환값에
// 얹는다. worstSeverity가 NORMAL(0)로 묶이면(①NOT_APPLICABLE/②NO_SEAT와
// ④JUDGED+RESPONSIVE가 동률) `worstEntries[0]`(목록 순서상 첫 항목)이
// 대표로 뽑히므로, "대상 없음"과 "정상"이 우연한 목록 순서로 뒤바뀌어
// 보일 수 있다(51회차 실사고, coder-task.md §1). 이 필드는 그 동률과
// 무관하게 "이 스캔이 실제로 하나 이상의 활성 배달을 판정했는가"를
// 직접 답한다.
const JUDGED_VERDICT_SEVERITY = Object.freeze({
  [SEAT_LIVENESS_VERDICT.RESPONSIVE]: 0,
  [SEAT_LIVENESS_VERDICT.UNDECIDABLE]: 1,
  [SEAT_LIVENESS_VERDICT.SUSPECTED_UNRESPONSIVE]: 2,
});

// JUDGED 상태인 워크트리만 걸러 그 verdict 중 가장 나쁜 것을 고른다.
// JUDGED가 하나도 없으면 { judgedCount: 0, verdict: null }(무대상).
function summarizeLiveDispatchVerdict(worktrees) {
  let judgedCount = 0;
  let worst = null;
  for (const w of worktrees) {
    if (w.status !== SEAT_LIVENESS_WIRE_STATUS.JUDGED) continue;
    judgedCount += 1;
    if (
      worst === null ||
      JUDGED_VERDICT_SEVERITY[w.verdict] > JUDGED_VERDICT_SEVERITY[worst]
    ) {
      worst = w.verdict;
    }
  }
  return { judgedCount, verdict: worst };
}

function severityOf(entry) {
  if (
    entry.status === SEAT_LIVENESS_SCAN_FAILURE.WORKTREE_LIST_FAILED ||
    entry.status === SEAT_LIVENESS_SCAN_FAILURE.HARNESS_READ_FAILED ||
    entry.status === SEAT_LIVENESS_WIRE_STATUS.COLLECTION_FAILED
  ) {
    return SEAT_LIVENESS_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === SEAT_LIVENESS_WIRE_STATUS.JUDGED) {
    if (entry.verdict === SEAT_LIVENESS_VERDICT.SUSPECTED_UNRESPONSIVE) {
      return SEAT_LIVENESS_SCAN_SEVERITY.SUSPECTED_UNRESPONSIVE;
    }
    if (entry.verdict === SEAT_LIVENESS_VERDICT.UNDECIDABLE) {
      return SEAT_LIVENESS_SCAN_SEVERITY.UNDECIDABLE;
    }
  }
  return SEAT_LIVENESS_SCAN_SEVERITY.NORMAL;
}

// 워크트리 하나를 판정한다 -- ★수집 실패(.harness 읽기 실패)를 "조용함"
// (NOT_APPLICABLE)으로 접지 않고 별도 상태로 표면화한다(§2-3 확장).
function judgeSeatLivenessForWorktree(worktreePath, now, opts) {
  // HYK-464-watch-collection-1 ⓑ: 전체 opts를 넘긴다(readdirFn만은 여전히
  // `harnessReaddirFn`으로 이름을 바꿔 덮어쓴다 -- 바로 아래 `readdirFn:`
  // 가 스프레드 뒤에 오므로 옮긴 순서가 이긴다. collectGitWorktrees 쪽
  // `opts.readdirFn`과 이름이 겹쳐 그 축과 섞이는 것을 막던 기존 관례는
  // 그대로 유지하면서, 영수증 조회 옵트(dispatchReceiptPath 등)도 시험이
  // 주입할 수 있게 연다 -- 생산 경로는 이 필드들이 전부 비어 있으므로
  // env/영속 포인터 낙하값 그대로 동작한다(회귀 0).
  const evidence = collectDroppedTaskFileEvidence(worktreePath, {
    ...opts,
    readdirFn: opts.harnessReaddirFn,
  });
  if (evidence.failed) {
    return {
      worktreePath,
      status: SEAT_LIVENESS_SCAN_FAILURE.HARNESS_READ_FAILED,
    };
  }
  const judged = judgeSeatLivenessForRepo(
    { repoRoot: worktreePath, droppedTaskFiles: evidence.items, now },
    opts,
  );
  return {
    worktreePath,
    ...judged,
    excludedUndeliveredTaskFiles: evidence.excludedUndeliveredTaskFiles,
  };
}

// judgeSeatLivenessAcrossWorktrees({repoRoot, now}, opts) -- HYK-185
// seat-scan 결선 그 자체(§1-§2). `repoRoot`가 속한 저장소에 등록된
// 워크트리 전부를 열거하고(collectGitWorktrees) 각각 개별 판정한 뒤
// (judgeSeatLivenessForWorktree), 가장 나쁜 항목을 대표값으로 상위에
// 싣고(seat_status/seat_verdict 하위호환) 전체 목록·건수도 함께 낸다
// (§2-2 "여러 건을 각각 판정하고 전부 표면화"). 여러 워크트리가 동시에
// 같은 최악 등급이어도(예: 두 좌석이 동시에 무응답 의심) worstCount로
// 건수를 알 수 있다 -- 대표 status/verdict 하나만으로는 이 정보가
// 사라지므로 로그 줄(watch-run.mjs)이 worstCount도 함께 싣는다.
export function judgeSeatLivenessAcrossWorktrees({ repoRoot, now }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: list.reason,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeSeatLivenessForWorktree(wt, now, opts),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, severityOf(w)),
    SEAT_LIVENESS_SCAN_SEVERITY.NORMAL,
  );
  const worstEntries = worktrees.filter((w) => severityOf(w) === worstSeverity);
  const worst = worstEntries[0] ?? null;
  const liveDispatch = summarizeLiveDispatchVerdict(worktrees);
  return {
    status: worst ? worst.status : SEAT_LIVENESS_WIRE_STATUS.NOT_APPLICABLE,
    verdict: worst ? worst.verdict : undefined,
    reasonCode: worst ? worst.reasonCode : undefined,
    details: worst ? worst.details : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    // HYK-265-observe-split-1 (coder-task.md §3-1 항2): judgeSeatLivenessForRepo
    // 가 COLLECTION_FAILED일 때 이미 만드는 observationReason/reason을
    // 여기서도 잃지 않고 위로 올린다 -- watch-run.mjs가 이 필드를 로그
    // 줄까지 옮겨야 사람이 "왜" 수집이 실패했는지 볼 수 있다(§2 실측).
    observationReason: worst ? worst.observationReason : undefined,
    reason: worst ? worst.reason : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
    // HYK-421 1R (결함 2): "가장 나쁜 것" 대표값(status/verdict, 위)과는
    // 독립적으로 "실제로 활성 배달을 판정한 건수·그중 최악 verdict"를
    // 함께 낸다 -- worst-wins 계약은 그대로 두고 요약이 더 많이 말하게
    // 하는 방향(coder-task.md §2 요구2 "등급표를 흔들지 마라").
    liveDispatchJudgedCount: liveDispatch.judgedCount,
    liveDispatchVerdict: liveDispatch.verdict,
  };
}

// ---- HYK-185-seat-idle-1 (coder-task.md §2) -- «배달이 없는데 오래
// 남아 있는 좌석»(유휴 방치) 판정 결선 ----
//
// seat-liveness 축(위)은 «활성 배달이 있는» 좌석의 무응답을 본다. 이
// 축은 정반대 -- «활성 배달이 없는» 좌석이 오래 방치됐는지를 본다(§2-3
// (b) "두 축이 같은 좌석을 두 번 세지 않음"). selectActiveDispatch가
// non-null(활성 배달 있음)이면 이 축은 NOT_APPLICABLE이다 -- 그건
// seat-liveness 축의 몫이다.
//
// ★관측 수집은 seat-liveness 축과 동일한 어댑터 함수
// (`collectSeatLivenessObservation`)를 그대로 재사용한다(§2-1-2 비타협
// "새 orca 호출을 추가하지 마라") -- 이 함수는 활성 배달 여부와 무관하게
// "이 워크트리에 붙은 좌석의 lastOutputAt"만 묻는다. 두 축이 동시에
// execFn을 부르는 일은 없다: 활성 배달이 있으면 seat-liveness 축만
// 호출하고(이 축은 NOT_APPLICABLE로 즉시 반환, execFn 호출 0), 활성
// 배달이 없으면 이 축만 호출한다(seat-liveness 축이 이미 NOT_APPLICABLE
// 로 execFn 호출 0인 것과 대칭).
export const SEAT_IDLE_WIRE_STATUS = Object.freeze({
  // 활성 배달이 있다 -- 이 좌석은 seat-liveness 축의 대상이지 이 축의
  // 대상이 아니다(정상, 판정 불가 아님).
  NOT_APPLICABLE: "SEAT_IDLE_NOT_APPLICABLE",
  // 관측 조회는 성공했지만 이 워크트리에 붙은 좌석이 0개다(정상).
  NO_SEAT: "SEAT_IDLE_NO_SEAT",
  // 관측을 모아 judgeSeatIdle을 실제로 불렀고 verdict가 나왔다.
  JUDGED: "SEAT_IDLE_JUDGED",
  // ★관측 수집 자체가 실패했다 -- "정상 방치 없음"으로 접지 않고 여기서
  // 멈춘다(§2-3 (a) 비타협, seat-liveness 축의 COLLECTION_FAILED와 동일
  // 원칙).
  COLLECTION_FAILED: "SEAT_IDLE_COLLECTION_FAILED",
});

// HYK-185-seat-multi (coder-task.md §2 «안 1» step2, 방치 축): 워크트리에
// 좌석이 둘 이상이면 «고르지 않고» 좌석마다 독립적으로 판정한 뒤 가장
// 나쁜 것을 대표로 삼는다 -- judgeSeatIdleAcrossWorktrees(아래)가 이미
// 쓰는 "worst wins" 원칙을 워크트리 내부 좌석 수준에도 그대로 적용한다.
// 좌석 하나의 관측(`terminal show`) 실패는 그 좌석 하나만
// SEAT_COLLECTION_FAILED로 접고 나머지 좌석의 판정을 막지 않는다 --
// 예전(resolveSeatLivenessCandidate 공유)처럼 좌석 하나의 사정이 축
// 전체를 눈멀게 하지 않는다(gap#83/coder-task.md §1이 고치려는 결함).
const SEAT_IDLE_PER_SEAT_SEVERITY = Object.freeze({
  IDLE_OK: 0,
  UNDECIDABLE: 1,
  SEAT_COLLECTION_FAILED: 2,
  SUSPECTED_ABANDONED: 3,
});

function severityOfSeatIdleEntry(entry) {
  if (!entry.ok) return SEAT_IDLE_PER_SEAT_SEVERITY.SEAT_COLLECTION_FAILED;
  if (entry.verdict === SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED) {
    return SEAT_IDLE_PER_SEAT_SEVERITY.SUSPECTED_ABANDONED;
  }
  if (entry.verdict === SEAT_IDLE_VERDICT.UNDECIDABLE) {
    return SEAT_IDLE_PER_SEAT_SEVERITY.UNDECIDABLE;
  }
  return SEAT_IDLE_PER_SEAT_SEVERITY.IDLE_OK;
}

// seats: collectSeatObservationsForWorktree(orca-adapter.mjs)가 돌려주는
// [{handle, ok, observation?, observationReason?, reason?}] 배열(seatCount
// >= 1일 때만 호출된다). 각 좌석을 독립적으로 judgeSeatIdle에 넣고, 가장
// 나쁜 항목의 상태를 이 워크트리의 대표 판정으로 삼는다 -- `seats`
// (개별 좌석 판정 전부)도 함께 실어 대표값 하나만으로는 사라지는 정보를
// 보존한다(judgeSeatIdleAcrossWorktrees의 worktrees 배열과 동일 원칙).
function judgeSeatIdleAcrossSeats(seats, now, stopReasonId) {
  const perSeat = seats.map((s) => {
    if (!s.ok) {
      return {
        handle: s.handle,
        ok: false,
        observationReason: s.observationReason,
        reason: s.reason,
      };
    }
    const judged = judgeSeatIdle({
      observation: s.observation,
      now,
      stopReasonId,
    });
    return {
      handle: s.handle,
      ok: true,
      verdict: judged.verdict,
      reasonCode: judged.reasonCode,
      details: judged.details,
    };
  });
  const worstSeverity = perSeat.reduce(
    (acc, e) => Math.max(acc, severityOfSeatIdleEntry(e)),
    SEAT_IDLE_PER_SEAT_SEVERITY.IDLE_OK,
  );
  const worst = perSeat.find(
    (e) => severityOfSeatIdleEntry(e) === worstSeverity,
  );
  if (!worst.ok) {
    return {
      status: SEAT_IDLE_WIRE_STATUS.COLLECTION_FAILED,
      observationReason: worst.observationReason,
      reason: worst.reason,
      seats: perSeat,
    };
  }
  return {
    status: SEAT_IDLE_WIRE_STATUS.JUDGED,
    verdict: worst.verdict,
    reasonCode: worst.reasonCode,
    details: worst.details,
    seats: perSeat,
  };
}

// judgeSeatIdleForRepo({repoRoot, droppedTaskFiles, now}, opts) -- 단일
// 저장소(워크트리) 하나에 대해 이 축을 판정한다. seat-liveness 축의
// judgeSeatLivenessForRepo와 대칭 구조이나 활성 배달 유무 분기가
// 반대다.
export function judgeSeatIdleForRepo(
  { repoRoot, droppedTaskFiles, now, stopReasonId },
  opts = {},
) {
  const active = selectActiveDispatch(droppedTaskFiles);
  if (active) {
    return { status: SEAT_IDLE_WIRE_STATUS.NOT_APPLICABLE };
  }
  const execFn =
    typeof opts.execFn === "function" ? opts.execFn : createOrcaExecFn();
  const observed = collectSeatObservationsForWorktree(
    { worktreePath: repoRoot, now },
    { execFn },
  );
  if (!observed.ok) {
    return {
      status: SEAT_IDLE_WIRE_STATUS.COLLECTION_FAILED,
      observationReason: observed.observationReason,
      reason: observed.reason,
    };
  }
  if (observed.seatCount === 0) {
    return { status: SEAT_IDLE_WIRE_STATUS.NO_SEAT };
  }
  return judgeSeatIdleAcrossSeats(observed.seats, now, stopReasonId);
}

// HYK-185-seat-idle-1 §2-1-2 "gap#78 이 만든 워크트리 열거 결과를
// 재사용하라" -- 새 워크트리 열거 로직을 만들지 않고, gap#78이 이미
// export한 `collectGitWorktrees`/`collectDroppedTaskFileEvidence`를 그대로
// 다시 호출한다(둘 다 이미 존재하던 함수, 재구현 0). seat-liveness 축의
// 스캔 루프(judgeSeatLivenessAcrossWorktrees)는 이 조각이 손대지 않는다
// (§2-3 (e) 회귀 0 -- 기존 축은 이 함수가 존재하기 전과 동일한 코드
// 경로로 그대로 실행된다).
export const SEAT_IDLE_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "SEAT_IDLE_SCAN_WORKTREE_LIST_FAILED",
  HARNESS_READ_FAILED: "SEAT_IDLE_SCAN_HARNESS_READ_FAILED",
  // HYK-464-idle-stop-reason-1 (coder-task.md §2ⓓ): 정지 사유 파일이
  // "있는데" 읽기·파싱·형식이 실패했을 때만 쓴다 -- 파일 부재는 이
  // 값이 아니라 SEAT_IDLE_STOP_REASONS_STATUS.ABSENT로 접힌다(조용한
  // 낙하 금지는 "있는데 망가짐"에만 적용, §2ⓓ 원문).
  STOP_REASONS_READ_FAILED: "SEAT_IDLE_SCAN_STOP_REASONS_READ_FAILED",
});

// HYK-464-idle-stop-reason-1 (coder-task.md §2ⓑ/ⓓ): 정지 사유 파일
// 자체의 상태(워크트리별 판정과는 독립) -- 세 상태 모두 "조용한 낙하
// 금지"(§2ⓓ)가 구별해야 하는 사례다: 파일이 없는 것(ABSENT, 정상·안전)
// 과 있는데 망가진 것(READ_FAILED, 경보 유지 + 실패 코드 표면화)을 같은
// 값으로 접으면 안 된다.
export const SEAT_IDLE_STOP_REASONS_STATUS = Object.freeze({
  ABSENT: "SEAT_IDLE_STOP_REASONS_ABSENT",
  PRESENT: "SEAT_IDLE_STOP_REASONS_PRESENT",
  READ_FAILED: SEAT_IDLE_SCAN_FAILURE.STOP_REASONS_READ_FAILED,
});

// HYK-464-idle-stop-reason-1-r2 (coder-task.md §2ⓐ, 1R 검토 P2-3): 위치
// = 감시가 이미 받는 watchDir의 "부모" -- 1R의 생산 상수
// (DEFAULT_STOP_REASONS_PATH, CONTROL_ROOM_PATH 직속)는 이 저장소의
// 기존 시험·mkdtemp watchDir로 도는 수동 실행까지 생산 관제실
// stop-reasons.json에 묶어버렸다(1R 검토 §11 P2-3) -- 제거한다. 이
// 프로세스는 watchDir 자체를 CLI 인자로 받지 않는다(⛔새 인자 추가 금지,
// §2ⓐ 원문 "예약 작업 인자 무변") -- 대신 이미 받는
// --unconsumed-notice-state 경로(watch-run.mjs의 runDetector가 watchDir
// 안에 두는 파일, path.join(watchDir, "unconsumed-notice-state.json"))의
// 부모가 watchDir 자신이다(resolveStopReasonsPathFromCli, 아래 -- 기존
// 결선 재사용, 새 인자 0). 생산에서는 watchDir가 늘
// `${CONTROL_ROOM_PATH}/watch`이므로(schedule-plan-core.mjs 기본값) 유도된
// 위치는 1R과 바이트 동일(`${CONTROL_ROOM_PATH}/stop-reasons.json`). 그
// 인자 없이 도는 호출 경로(감지기 단독 실행 등)에서는 watchDir를 알 길이
// 없으므로 null -- loadOpenStopReasonsForScan(아래)이 이를 "사유
// 0"(ABSENT)으로 접는다(경보를 끄는 방향이 아니다, §2ⓐ 원문). 시험은
// opts.stopReasonsPath로 여전히 직접 오버라이드한다(이 유도보다 우선,
// loadDispatchStartStore의 dispatchStartExistsFn/dispatchStartReadFn과
// 동일한 "opts 주입, CLI 인자 아님" 관례 -- 바뀌지 않음).
function resolveStopReasonsPathFromCli(cli) {
  if (
    typeof cli.unconsumedNoticeStatePath !== "string" ||
    cli.unconsumedNoticeStatePath.length === 0
  ) {
    return null;
  }
  const watchDir = path.dirname(cli.unconsumedNoticeStatePath);
  return path.join(path.dirname(watchDir), "stop-reasons.json");
}

// runOrchStallDetect에서 분리(eslint max-lines-per-function 상한 준수,
// isValidStopReasonEntry와 동일 이유) -- opts.stopReasonsPath가 이미
// 명시로 왔으면(시험이 이 진입점까지 통째로 호출하면서 오버라이드) 그
// 값이 이긴다. CLI 유도(resolveStopReasonsPathFromCli)는 "안 줬을 때"만의
// 기본값이다.
function resolveSeatAxesOpts(opts, cli) {
  const withStopReasons =
    opts.stopReasonsPath !== undefined
      ? opts
      : { ...opts, stopReasonsPath: resolveStopReasonsPathFromCli(cli) };
  return resolveDispatchStartStoreOpts(withStopReasons, cli);
}

// ★HYK-510 2R 조각 a: `--dispatch-start-store <경로>` 가 있으면 opts.dispatchStartStorePath 로
// 싣는다(함수 수준 주입 자리 persistAndJudgeDispatchStart 는 이미 있다). opts 로 이미 온 값이
// 이기고(시험이 이 진입점을 통째로 부르며 오버라이드), 인자가 없으면(null) opts 를 그대로 돌려
// 준다 -- 인자 없는 호출의 저장소 경로는 지금과 바이트로 같다(관제실 고정 경로).
function resolveDispatchStartStoreOpts(opts, cli) {
  if (opts.dispatchStartStorePath !== undefined) return opts;
  if (typeof cli.dispatchStartStorePath !== "string") return opts;
  return { ...opts, dispatchStartStorePath: cli.dispatchStartStorePath };
}

// 정지 사유 한 건의 최소 형식(coder-task.md §2ⓑ 원문): id(string) ·
// openedAt(ISO string) · closedAt?(ISO string|null) · worktrees(string[]
// 또는 "*") · note(string, 선택). 하나라도 형식을 벗어나면 파일 전체를
// "있는데 형식 실패"로 닫는다(§2ⓓ -- 부분 유효 항목만 골라 쓰지 않는다,
// 부분 성공이 "일부 워크트리만 조용히 보호받지 못하는" 더 나쁜 침묵을
// 만들 수 있어서다).
// isValidStopReasonEntry에서 분리(eslint complexity 상한 12 준수 --
// seat-idle-core.mjs의 resolveClockSkewToleranceMs와 동일 이유/패턴,
// 판정 로직·값은 그대로 셋으로 나눴을 뿐이다).
function isValidIsoTimestamp(v) {
  return typeof v === "string" && Number.isFinite(Date.parse(v));
}
function isValidStopReasonClosedAt(closedAt) {
  if (closedAt === undefined || closedAt === null) return true;
  return isValidIsoTimestamp(closedAt);
}
function isValidStopReasonWorktrees(worktrees) {
  if (worktrees === "*") return true;
  if (!Array.isArray(worktrees)) return false;
  return worktrees.every((w) => typeof w === "string" && w.length > 0);
}

function isValidStopReasonEntry(r) {
  if (!isPlainObjectLocal(r)) return false;
  if (typeof r.id !== "string" || r.id.length === 0) return false;
  if (!isValidIsoTimestamp(r.openedAt)) return false;
  if (!isValidStopReasonClosedAt(r.closedAt)) return false;
  if (!isValidStopReasonWorktrees(r.worktrees)) return false;
  if (r.note !== undefined && typeof r.note !== "string") return false;
  return true;
}

// opts.stopReasonsExistsFn/stopReasonsReadFn 주입 가능(시험 전용) --
// loadDispatchStartStore(위)와 동일 관례, 기본은 실 fs. 파일 부재는
// "사유 0"(안전한 기존 동작)으로, 읽기/파싱/형식 실패는 명시적
// ok:false로 구별한다(§2ⓓ).
function loadStopReasonsFile(stopReasonsPath, opts) {
  const existsFn =
    typeof opts.stopReasonsExistsFn === "function"
      ? opts.stopReasonsExistsFn
      : existsSync;
  const readFn =
    typeof opts.stopReasonsReadFn === "function"
      ? opts.stopReasonsReadFn
      : (p) => readFileSync(p, "utf8");
  try {
    if (!existsFn(stopReasonsPath)) {
      return { ok: true, present: false, reasons: [] };
    }
    const parsed = JSON.parse(readFn(stopReasonsPath));
    if (!isPlainObjectLocal(parsed) || !Array.isArray(parsed.reasons)) {
      return {
        ok: false,
        reason: "stop-reasons file: corrupt (not {reasons:[...]})",
      };
    }
    if (!parsed.reasons.every(isValidStopReasonEntry)) {
      return {
        ok: false,
        reason: "stop-reasons file: malformed reason entry",
      };
    }
    return { ok: true, present: true, reasons: parsed.reasons };
  } catch (err) {
    return {
      ok: false,
      reason: `stop-reasons file: read/parse failed (${err && err.message ? err.message : String(err)})`,
    };
  }
}

// 옛 규칙(HYK-464) = openedAt <= now 이고 closedAt 없음/미래(coder-task.md §2ⓑ
// 원문). isValidStopReasonEntry가 이미 openedAt/closedAt의 파싱 가능성을
// 보장했으므로 여기서는 재검증하지 않는다. HYK-506 이후에는 종류별 상한(caps)을
// 못 읽었을 때만 이 규칙으로 돈다(= 지금 동작 · 로그에 사유 토큰 1개).
function isReasonOpenByClosedAt(reason, now) {
  if (Date.parse(reason.openedAt) > now) return false;
  if (reason.closedAt === undefined || reason.closedAt === null) return true;
  return Date.parse(reason.closedAt) > now;
}

// HYK-506-reason-expiry-1: caps(종류별 기한 상한, ms)가 있으면 HYK-395 의
// classifyReason 판정을 «그대로» 따른다 -- VALID 만 열림(EXPIRED · LEGACY ·
// BAD_KIND · BAD_TIME · SCOPE_OTHER · CAP_EXCEEDED · CLOSED · NOT_YET_OPEN 은
// 열림 아님). caps 가 null 이면(설정을 못 읽음) 옛 규칙.
function isReasonOpen(reason, now, caps) {
  if (caps === null || caps === undefined) {
    return isReasonOpenByClosedAt(reason, now);
  }
  return classifyReason(reason, now, caps) === REASON_BUCKET.VALID;
}

// HYK-395 결선(idle-overstop-wire.mjs)이 읽는 «같은 설정»에서 caps 를 얻는다.
// 못 읽으면 {caps:null, token} -- 조용히 바꾸지 않도록 호출부가 토큰을 결과에 싣는다.
// opts.idleOverstopConfigPath / opts.idleOverstopReadFn 은 시험 주입 전용(없으면
// 저장소 안 기본 설정 파일 · 실 fs). 이 판정에 새 CLI 인자는 없다.
function resolveStopReasonCaps(opts) {
  const configPath =
    typeof opts.idleOverstopConfigPath === "string" &&
    opts.idleOverstopConfigPath.length > 0
      ? opts.idleOverstopConfigPath
      : defaultIdleOverstopConfigPath();
  const loaded = loadIdleOverstopConfig({
    configPath,
    ...(typeof opts.idleOverstopReadFn === "function"
      ? { readFn: opts.idleOverstopReadFn }
      : {}),
  });
  if (!loaded.ok) return { caps: null, token: loaded.token };
  return { caps: loaded.config.recheckCapMs, token: null };
}

// 매핑 = 경로 정규화(대소문자·구분자) 뒤 일치 또는 "*"(coder-task.md
// §2ⓑ 원문) -- normalizeAbsolute(이 파일이 이미 쓰는, path-normalize.mjs)
// 로 구분자를 posix로 통일하고 소문자로 비교한다.
function findOpenStopReasonId(openReasons, worktreePath) {
  const target = normalizeAbsolute(worktreePath).toLowerCase();
  for (const r of openReasons) {
    if (r.worktrees === "*") return r.id;
    const hit = r.worktrees.some(
      (w) => normalizeAbsolute(w).toLowerCase() === target,
    );
    if (hit) return r.id;
  }
  return null;
}

export const SEAT_IDLE_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // NOT_APPLICABLE/NO_SEAT/JUDGED+IDLE_OK.
  UNDECIDABLE: 1, // JUDGED이지만 verdict가 UNDECIDABLE.
  COLLECTION_FAILURE: 2, // 워크트리 열거 실패 · .harness 읽기 실패 · 좌석 조회 실패.
  SUSPECTED_ABANDONED: 3, // 가장 나쁨.
});

function idleSeverityOf(entry) {
  if (
    entry.status === SEAT_IDLE_SCAN_FAILURE.WORKTREE_LIST_FAILED ||
    entry.status === SEAT_IDLE_SCAN_FAILURE.HARNESS_READ_FAILED ||
    entry.status === SEAT_IDLE_WIRE_STATUS.COLLECTION_FAILED
  ) {
    return SEAT_IDLE_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === SEAT_IDLE_WIRE_STATUS.JUDGED) {
    if (entry.verdict === SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED) {
      return SEAT_IDLE_SCAN_SEVERITY.SUSPECTED_ABANDONED;
    }
    if (entry.verdict === SEAT_IDLE_VERDICT.UNDECIDABLE) {
      return SEAT_IDLE_SCAN_SEVERITY.UNDECIDABLE;
    }
  }
  return SEAT_IDLE_SCAN_SEVERITY.NORMAL;
}

function judgeSeatIdleForWorktree(worktreePath, now, opts, openReasons) {
  // HYK-464-watch-collection-1 ⓑ: judgeSeatLivenessForWorktree와 동일 이유
  // (위 그 함수 헤더 참조) -- 전체 opts를 넘기고 readdirFn만 이름을 바꿔
  // 덮어쓴다.
  const evidence = collectDroppedTaskFileEvidence(worktreePath, {
    ...opts,
    readdirFn: opts.harnessReaddirFn,
  });
  if (evidence.failed) {
    return {
      worktreePath,
      status: SEAT_IDLE_SCAN_FAILURE.HARNESS_READ_FAILED,
    };
  }
  // HYK-464-idle-stop-reason-1 (coder-task.md §2ⓒ): 이 워크트리를 덮는
  // 열린 사유 하나(있으면 그 id)를 찾아 judgeSeatIdleForRepo에 넘긴다 --
  // openReasons가 비어 있으면(사유 파일 부재/읽기 실패 둘 다 포함) 항상
  // null이라 기존 판정과 바이트 동일.
  const stopReasonId = findOpenStopReasonId(openReasons, worktreePath);
  const judged = judgeSeatIdleForRepo(
    {
      repoRoot: worktreePath,
      droppedTaskFiles: evidence.items,
      now,
      stopReasonId,
    },
    opts,
  );
  return {
    worktreePath,
    ...judged,
    excludedUndeliveredTaskFiles: evidence.excludedUndeliveredTaskFiles,
  };
}

// judgeSeatIdleAcrossWorktrees({repoRoot, now}, opts) -- seat-liveness
// 축의 judgeSeatLivenessAcrossWorktrees와 대칭(워크트리 전부 열거 후
// 각각 개별 판정, 가장 나쁜 항목을 대표값으로 상위에 싣고 전체 목록·
// 건수도 함께 낸다).
// judgeSeatIdleAcrossWorktrees에서 분리(eslint complexity 상한 12 준수 --
// isValidStopReasonEntry와 동일 이유). 값·판정 로직은 그대로다.
function resolveIdleWorstWorktreePaths(worstSeverity, worstEntries) {
  if (worstSeverity === SEAT_IDLE_SCAN_SEVERITY.NORMAL) return [];
  return worstEntries
    .map((w) => w.worktreePath)
    .filter((p) => typeof p === "string" && p.length > 0);
}

function resolveIdleParkedFields(worktrees) {
  const parkedEntries = worktrees.filter(
    (w) => w.verdict === SEAT_IDLE_VERDICT.PARKED_WITH_REASON,
  );
  return {
    parkedCount: parkedEntries.length,
    parkedWorktreePaths: parkedEntries.map((w) => w.worktreePath),
    parkedReasonIds: parkedEntries.map(
      (w) => (w.details && w.details.openStopReasonId) || null,
    ),
  };
}

function resolveIdleStopReasonsStatus(stopReasonsResult) {
  if (!stopReasonsResult.ok) return SEAT_IDLE_STOP_REASONS_STATUS.READ_FAILED;
  return stopReasonsResult.present
    ? SEAT_IDLE_STOP_REASONS_STATUS.PRESENT
    : SEAT_IDLE_STOP_REASONS_STATUS.ABSENT;
}

// judgeSeatIdleAcrossWorktrees에서 분리(eslint complexity 상한 12 준수) --
// 정지 사유 파일은 스캔 전체에서 한 번만 읽는다(워크트리마다 다시 읽지
// 않는다). 경로는 opts.stopReasonsPath로만 온다(1R의 생산 상수는
// 제거됐다, 위 resolveStopReasonsPathFromCli 헤더 참조 -- runOrchStallDetect
// 가 그 함수로 유도한 값을 여기 opts에 실어 보낸다, 새 CLI 인자 0).
// opts.stopReasonsPath가 없으면(watchDir를 모르는 호출 경로, 또는 직접
// judgeSeatIdleAcrossWorktrees를 부르면서 안 준 시험) existsFn조차
// 부르지 않고 즉시 "사유 0"(ABSENT)으로 접는다 -- loadStopReasonsFile의
// "파일 부재 = 사유 0" 경로와 바이트 동일한 결과를 조회 0회로 낸다(§2ⓐ
// 원문 "경보를 끄지 않음"과 동일 안전 방향, 생산 파일에 무엇이 있어도
// 이 경로는 그것을 조회하지 않으므로 영향받지 않는다). ⓓ: 파일이
// 없거나(ok:true,present:false) 읽기/파싱/형식이 실패했으면(ok:false)
// openReasons는 둘 다 빈 배열 -- "그 회차는 어떤 워크트리도 사유 있는
// 존치로 빼지 않는다"(§2ⓓ 원문)를 실패 쪽도 안전 쪽과 같은 코드 경로로
// 만족시킨다. 구별은 호출부의 resolveIdleStopReasonsStatus가
// stopReasonsResult로 맡는다.
function loadOpenStopReasonsForScan(opts, now) {
  const stopReasonsPath = opts.stopReasonsPath;
  if (typeof stopReasonsPath !== "string" || stopReasonsPath.length === 0) {
    return {
      stopReasonsResult: { ok: true, present: false, reasons: [] },
      openReasons: [],
    };
  }
  const stopReasonsResult = loadStopReasonsFile(stopReasonsPath, opts);
  // HYK-506-reason-expiry-1: 사유가 «있을 때만» 설정(caps)을 읽는다 -- 사유 0 회차는
  // 설정 파일을 건드리지 않고 로그 줄도 그대로다.
  const needCaps = stopReasonsResult.ok && stopReasonsResult.reasons.length > 0;
  const capsResult = needCaps
    ? resolveStopReasonCaps(opts)
    : { caps: null, token: null };
  const openReasons = stopReasonsResult.ok
    ? stopReasonsResult.reasons.filter((r) =>
        isReasonOpen(r, now, capsResult.caps),
      )
    : [];
  return { stopReasonsResult, openReasons, capsToken: capsResult.token };
}

// 정지 사유 파일 상세(로그 줄 idle_stop_reasons_detail 로 간다): 파일을 못 읽었으면
// 그 이유(HYK-464) · 읽었지만 caps 설정을 못 읽어 옛 규칙으로 돌았으면 사유 토큰 1개
// (HYK-506 -- 조용히 바꾸지 않는다) · 그 밖은 null.
function resolveIdleStopReasonsDetail(stopReasonsResult, capsToken) {
  if (!stopReasonsResult.ok) return stopReasonsResult.reason;
  return capsToken === null ? null : `REASON_CAPS_UNREADABLE:${capsToken}`;
}

export function judgeSeatIdleAcrossWorktrees({ repoRoot, now }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: SEAT_IDLE_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const { stopReasonsResult, openReasons, capsToken } =
    loadOpenStopReasonsForScan(opts, now);
  const worktrees = list.worktrees.map((wt) =>
    judgeSeatIdleForWorktree(wt, now, opts, openReasons),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, idleSeverityOf(w)),
    SEAT_IDLE_SCAN_SEVERITY.NORMAL,
  );
  const worstEntries = worktrees.filter(
    (w) => idleSeverityOf(w) === worstSeverity,
  );
  const worst = worstEntries[0] ?? null;
  // HYK-464-idle-stop-reason-1 ⓔ: worst 등급 워크트리 경로 전부(unconsumed
  // 축의 worstWorktreePaths, judgeUnconsumedAcrossWorktrees 참조, 와 동일
  // "전부 담고 로그 단계에서만 상한" 원칙). ★정상 회차(worstSeverity가
  // NORMAL)에는 채우지 않는다 -- idleSeverityOf는 PARKED_WITH_REASON도
  // IDLE_OK/NOT_APPLICABLE/NO_SEAT와 같은 NORMAL 자리로 접으므로(별도
  // 분기를 추가하지 않았다, judgeSeatIdle의 "새 입력 없으면 무변"과 같은
  // 최소 변경 원칙), "정상"의 "worst"를 이름 붙이는 건 의미가 없고
  // watch-run.mjs 쪽 로그 세그먼트도 조용해야 한다(§2-3 비타협 "정상
  // 상태의 로그 줄을 조용히 유지").
  const worstWorktreePaths = resolveIdleWorstWorktreePaths(
    worstSeverity,
    worstEntries,
  );
  // ⓒ: "사유 있는 존치"로 갈린 워크트리 수·경로·사유 id -- worst에서는
  // 빠지지만(위 worstWorktreePaths가 PARKED_WITH_REASON을 worst로 세지
  // 않음) 이 목록에서는 지우지 않는다(§2ⓒ "목록·줄에서 지우지 않는다").
  const parkedFields = resolveIdleParkedFields(worktrees);
  const stopReasonsStatus = resolveIdleStopReasonsStatus(stopReasonsResult);
  return {
    status: worst ? worst.status : SEAT_IDLE_WIRE_STATUS.NOT_APPLICABLE,
    verdict: worst ? worst.verdict : undefined,
    reasonCode: worst ? worst.reasonCode : undefined,
    details: worst ? worst.details : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    // HYK-265-observe-split-1 (coder-task.md §3-1 항2): seat 축과 동일 이유
    // -- judgeSeatIdleForRepo/judgeSeatIdleAcrossSeats의 COLLECTION_FAILED
    // observationReason/reason을 잃지 않고 위로 올린다.
    observationReason: worst ? worst.observationReason : undefined,
    reason: worst ? worst.reason : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
    worstWorktreePaths,
    ...parkedFields,
    stopReasonsStatus,
    stopReasonsDetail: resolveIdleStopReasonsDetail(
      stopReasonsResult,
      capsToken,
    ),
  };
}

// HYK-185-seat-idle-1: 두 좌석 축(무응답/유휴 방치)을 함께 계산한다 --
// runOrchStallDetect에서 분리(max-lines-per-function, 복잡도 분산). 둘 다
// v1은 로그만(§2-3 (c)) -- exitCode에 관여하지 않는다.
// HYK-185-startcheck-wire: dispatchStart 축(«배달 후 시작됐는가»)도 같은
// 함수에서 함께 계산한다(runOrchStallDetect의 max-lines-per-function 상한
// 준수를 위해 여기로 옮긴 것뿐 -- 세 축 모두 v1은 로그만, exitCode에는
// 관여하지 않는다).
function computeSeatAxes(repoRoot, now, opts) {
  const seatLiveness = judgeSeatLivenessAcrossWorktrees(
    { repoRoot, now },
    opts,
  );
  const seatIdle = judgeSeatIdleAcrossWorktrees({ repoRoot, now }, opts);
  const dispatchStart = judgeDispatchStartAcrossWorktrees(
    { repoRoot, now },
    opts,
  );
  return { seatLiveness, seatIdle, dispatchStart };
}

// ---- HYK-185-startcheck-wire (coder-task.md §1-§2) -- «배달 직후
// 시작됐는가»(dispatch-start-core.mjs, judgeDispatchStart) 판정 결선 ----
//
// 배경(coder-task.md §1): 이 코어는 이미 있었다(gap#74) -- 그런데 ORCH 실측
// 으로 이걸 import하는 프로덕션 파일이 0개였다(자기 시험 1건뿐). 이 블록이
// 그 결선이다. ★코어(judgeDispatchStart) 자체는 한 글자도 바꾸지 않는다
// (coder-task.md §2 비타협 #2) -- 여기서 하는 일은 오직 코어가 요구하는
// 입력(`dispatch`·`observations[]`·`now`)을 모아 넣는 것뿐이다.
//
// 필드 이름은 기존 두 축(`seat_*`/`idle_*`)과 구별되도록 `start_*`를 쓴다
// (watch-run.mjs buildLogLine 참조, coder-task.md §2-1 "구별되는 필드
// 이름" 비타협).
//
// ★새 orca 호출 0(coder-task.md §2-3): 관측은 seatLiveness 축과 똑같은
// `collectSeatLivenessObservation`(terminal list/show만)을 그대로 재사용
// 한다 -- 이 축을 위한 새 `terminal`/`orchestration` 호출은 추가하지
// 않는다.
//
// ★구조적 필요악(코어 자신의 헤더 주석, dispatch-start-core.mjs 참조):
// judgeDispatchStart는 "서로 다른 두 관측 사이의 lastOutputAt 전진"만
// 본다 -- 배달 직후 붙여넣기 메아리 한 번(관측 1건)만으로는 판정이
// 성립하지 않는다(코어 자신이 UNDECIDABLE로 닫는다). 예약 감시는 15분
// 주기로 반복 호출되므로(gap#61 실측), 매 실행마다 관측 1건을 저장소
// **밖**의 고정 위치(`DEFAULT_DISPATCH_START_STORE_PATH`, 관제실 --
// 어느 git 저장소에도 속하지 않는다, §3-f "저장소 오염 0"과 충돌 없음)에
// 누적해 다음 실행이 두 번째 점으로 쓸 수 있게 한다. 이 파일의 다른 모든
// 함수는 여전히 읽기 전용이다 -- 이 축만의 예외이며, 그 이유를 이 주석에
// 명시적으로 남긴다(조용한 계약 위반 방지).
//
// ★수집 실패를 조용함으로 접지 않는다(coder-task.md §2-5, gap#61/#75/#77
// 3사이클 연속 핵심과 동일 원칙): store 읽기/쓰기 실패는 `STORE_FAILED`로
// 표면화하고, 그 실행에서는 judgeDispatchStart를 아예 부르지 않는다 --
// 이번 한 번의 관측만으로 지어낸 판정을 내지 않는다.
export const DISPATCH_START_WIRE_STATUS = Object.freeze({
  // 이 워크트리에 아직 결과 파일이 없는 "활성 배달"이 없다 -- 판정 대상
  // 자체가 없다(정상, 판정 불가 아님).
  NOT_APPLICABLE: "DISPATCH_START_NOT_APPLICABLE",
  // 관측 조회는 성공했지만 이 워크트리에 붙은 좌석이 0개다(정상).
  NO_SEAT: "DISPATCH_START_NO_SEAT",
  // 관측을 모아 judgeDispatchStart를 실제로 불렀고 verdict가 나왔다.
  JUDGED: "DISPATCH_START_JUDGED",
  // 좌석 관측 수집 자체가 실패했다 -- "시작 안 됨"으로 접지 않는다.
  COLLECTION_FAILED: "DISPATCH_START_COLLECTION_FAILED",
  // 관측 히스토리 store 읽기/쓰기가 실패했다 -- 이번 실행의 관측 1건만
  // 으로는 진행 여부를 판정할 근거가 없으므로 판정을 아예 보류한다.
  STORE_FAILED: "DISPATCH_START_STORE_FAILED",
  // HYK-464-followup-1 축B: seat-liveness 축의 DISPATCH_RETIRED와 동일
  // 원인·동일 원칙(resolveObservationWithDeliveredSeatFallback을 두 축이
  // 공유한다) -- 배달 기록은 있지만 그 배달 자신이 이미 퇴역했다.
  DISPATCH_RETIRED: "DISPATCH_START_DISPATCH_RETIRED",
  // HYK-464-followup-2 축B P2-B-1: seat-liveness 축의 DISPATCH_FAILED와
  // 동일 원인·동일 원칙 -- failed/circuit_broken은 completed와 달리
  // 배달 자체가 깨진 것이다.
  DISPATCH_FAILED: "DISPATCH_START_DISPATCH_FAILED",
});

export const DISPATCH_START_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "DISPATCH_START_SCAN_WORKTREE_LIST_FAILED",
  HARNESS_READ_FAILED: "DISPATCH_START_SCAN_HARNESS_READ_FAILED",
});

// 하네스-관제실은 어느 워크트리의 git 저장소도 아니다(orca-adapter.mjs
// CONTROL_ROOM_PATH 재사용) -- 이 경로에 쓰는 것은 §3-f "저장소 오염 0"과
// 무관하다.
export const DEFAULT_DISPATCH_START_STORE_PATH = `${CONTROL_ROOM_PATH}/watch/dispatch-start-observations.json`;
// 워크트리당 관측을 무한정 쌓지 않는다 -- 판정에 필요한 것은 "전진했는가"
// 뿐이므로 최근 몇 개만 있으면 충분하다(오래된 표본을 굳이 지키지 않는다).
export const MAX_STORED_DISPATCH_START_OBSERVATIONS = 5;

// opts.dispatchStartExistsFn/dispatchStartReadFn 주입 가능(시험 전용,
// 실 관제실 경로를 건드리지 않고 검증) -- 기본은 실 fs. 파일 부재는 손상이
// 아니라 "첫 실행"이므로 빈 store로 정상 취급한다(observer-store.mjs
// loadStore와 동일 원칙, 재구현이 아니라 같은 관례를 이 파일 규모에 맞게
// 재사용).
function loadDispatchStartStore(storePath, opts) {
  const existsFn =
    typeof opts.dispatchStartExistsFn === "function"
      ? opts.dispatchStartExistsFn
      : existsSync;
  const readFn =
    typeof opts.dispatchStartReadFn === "function"
      ? opts.dispatchStartReadFn
      : (p) => readFileSync(p, "utf8");
  try {
    if (!existsFn(storePath)) return { ok: true, store: {} };
    const parsed = JSON.parse(readFn(storePath));
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return {
        ok: false,
        reason: "dispatch-start store: corrupt (not a plain object)",
      };
    }
    return { ok: true, store: parsed };
  } catch (err) {
    return {
      ok: false,
      reason: `dispatch-start store: read/parse failed (${err && err.message ? err.message : String(err)})`,
    };
  }
}

// opts.dispatchStartMkdirFn/dispatchStartWriteFn 주입 가능(시험 전용).
function saveDispatchStartStore(storePath, store, opts) {
  const mkdirFn =
    typeof opts.dispatchStartMkdirFn === "function"
      ? opts.dispatchStartMkdirFn
      : (p) => mkdirSync(p, { recursive: true });
  const writeFn =
    typeof opts.dispatchStartWriteFn === "function"
      ? opts.dispatchStartWriteFn
      : (p, text) => writeFileSync(p, text, "utf8");
  try {
    mkdirFn(path.dirname(storePath));
    writeFn(storePath, JSON.stringify(store));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: `dispatch-start store: write failed (${err && err.message ? err.message : String(err)})`,
    };
  }
}

// 같은 배달(dispatchId 동일)이면 저장된 관측 뒤에 이번 관측을 이어붙이고,
// 배달이 바뀌었으면(새 태스크가 드롭됨) 히스토리를 새로 시작한다 -- 지난
// 배달의 관측이 이번 배달의 "전진" 판정에 섞이지 않게 한다.
//
// ★HYK-464-watch-start-axis-1 ⓐ(판정 §1 ⑴/§2 ⓐ, P2-1): 수리 전에는
// 길이가 MAX_STORED_DISPATCH_START_OBSERVATIONS를 넘으면 그냥 "가장 최근
// N개"만 남겼다 -- 그러면 "배달 뒤 첫 관측"(기준점, totalBytes가 실제로
// 늘기 시작한 그 시점)이 창 밖으로 밀려날 수 있다. judgeDispatchStartBySize
// (dispatch-start-size-core.mjs computeLastGrowthAtMs/computeSustainedAtMs)
// 는 둘 다 "정렬된 관측열의 첫 항목"을 성장의 기준선(runningMax 시작값)
// 으로 쓴다 -- 기준점이 빠지면 창에 남은 나머지가 전부 같은(이미 자란)
// 값이라 "그 뒤로 전혀 안 늘었다"로 보여, STALLED_AFTER_START(시작은
// 했다가 멈춤)가 NOT_STARTED/NO_GROWTH_PAST_TIMEOUT(애초에 시작도 못 함)
// 과 같은 사유로 재배달 후보에 오른다 -- 사람 조치가 다른 두 상태(§2
// 항4, dispatch-start-size-core.mjs:45-48)가 창이 잘리는 순간 구별
// 불가능해진다(coder-task.md §1 1b_shown, "관측 창이 잘려도 '착수 뒤
// 정지' 판정이 진짜 미착수로 되돌아가지 않아야" 요구).
//
// 수리: 자를 때 맨 앞(= 이번 배달의 첫 관측, 기준점)은 항상 보존하고,
// 나머지 자리(N-1개)만 "가장 최근 것"으로 채운다. 창이 아직 다 안 찼으면
// (길이 <= N) 기존과 완전히 동일(byte-identical, 자르기 자체가 안 일어남).
//
// ★HYK-464-watch-start-axis-1 r2 P2-2(REVIEW-r1.md §2 ⓑ 반려 수리):
// 보존할 기준점은 "창의 첫 항목"(combined[0])이 아니라 "바이트가 처음
// 관측된 항목"(typeof totalBytes === "number"인 첫 항목)이어야 한다 --
// 배달 뒤 첫 회차가 관측 불가(totalBytes 없음)로 떨어지면, combined[0]을
// 그대로 보존하는 옛 방식은 "크기 증거가 전혀 없는 빈 항목"을 지키는
// 셈이라(size 판정은 `typeof o.totalBytes === "number"`로 거른 열만
// 보므로 그 빈 항목은 애초에 안 걸러진다) 진짜 기준점(그 다음 회차의
// 실측 바이트)이 창 밖으로 밀려난다. 바이트가 한 번도 관측되지 않은
// 좌석(반대 방향)은 `baselineIndex === -1`이라 combined[0]을 그대로
// 쓰므로 기존 판정과 같다(회귀 0).
function nextObservationsForDispatch(prevEntry, dispatch, observation) {
  const sameDispatch =
    prevEntry && prevEntry.dispatchId === dispatch.dispatchId;
  const prevObservations =
    sameDispatch && Array.isArray(prevEntry.observations)
      ? prevEntry.observations
      : [];
  const combined = [...prevObservations, observation];
  if (combined.length <= MAX_STORED_DISPATCH_START_OBSERVATIONS) {
    return combined;
  }
  const recentSlotCount = MAX_STORED_DISPATCH_START_OBSERVATIONS - 1;
  const recentStartIndex = combined.length - recentSlotCount;
  const recent = combined.slice(recentStartIndex);
  const baselineIndex = combined.findIndex(
    (o) => typeof o.totalBytes === "number",
  );
  // 바이트가 한 번도 관측되지 않았거나(baselineIndex === -1), 바이트를
  // 가진 첫 항목이 이미 "최근" 구간 안에 있으면(연속 관측 불가가
  // recentSlotCount보다 길게 이어진 극단 사례 -- 별도 슬롯이 필요
  // 없다·중복 방지) combined[0]을 그대로 쓴다(기존 동작).
  if (baselineIndex === -1 || baselineIndex >= recentStartIndex) {
    return [combined[0], ...recent];
  }
  return [combined[baselineIndex], ...recent];
}

// ---- HYK-464-watch-collection-1 ⓒ (coder-task.md §2 ⓒ) -- 착수 축이
// 화면(lastOutputAt)만이 아니라 배달기(dispatch-start-confirm-cli.mjs)와
// 같은 근거(작업자 기록 폴더 총 바이트 성장, GREW_RECENTLY)도 받는다 ----
//
// 배경(실측, 2026-10-19 13:43): 이 축은 `orca terminal show`의 lastOutputAt
// 전진만 본다 -- 그런데 그 화면 자신이 76초 넘게 안 갱신되는 구간이 이미
// 실측됐다(dispatch-start-size-core.mjs 자신의 헤더 주석, "화면은 몇 초
// 지연이 아니라 무한정 지연될 수 있다"). 배달 직후 "착수" 확인 CLI
// (dispatch-start-confirm-cli.mjs)는 처음부터 화면을 아예 안 보고 세션
// 로그 총 바이트 성장만 쓴다 -- 그런데 그 코어(dispatch-start-size-core.mjs/
// dispatch-start-size-adapter.mjs)를 이 주기 감시 축은 단 한 번도 안
// import했다(실측: grep). 그래서 화면이 멈춘 순간 이 축은 실제로 일하는
// 좌석을 NOT_STARTED로 오판한다.
//
// 수리: 그 코어/어댑터를 **그대로 호출**(판정 의미 변경 0, product_scope
// 비타협)해 세션 로그 성장 증거를 추가로 모으고, 화면 판정이 NOT_STARTED
// 일 때만(그 밖은 손대지 않는다) size 판정이 STARTED/GREW_RECENTLY면
// 뒤집는다. 뒤집은 결과의 reasonCode는 화면 쪽 값을 재사용하지 않고 새
// 값을 쓴다(§2-1-1 "구별되는 이름" -- 화면 근거 그대로의 NOT_STARTED와
// 이 재정의 경로가 같은 값으로 접히면 "왜 STARTED인지"를 잃는다).
// 반대 방향(ⓓ): 화면도 멈추고 기록 폴더도 안 늘었으면 size 판정이
// STARTED가 아니므로 그대로 NOT_STARTED로 남는다. 기록 폴더 조회
// 자체가 실패하면(`sizeCollected.ok !== true`) 이번 회차 관측에
// `totalBytes`를 안 싣고, size 판정도 그 회차를 못 보므로 "착수"로
// 새지 않는다(§2 ⓒ "조회 실패는 착수로 접지 말 것").
export const DISPATCH_START_OVERRIDE_REASON = Object.freeze({
  SESSION_SIZE_GREW_RECENTLY:
    "DISPATCH_START_OVERRIDDEN_SESSION_SIZE_GREW_RECENTLY",
  // ★신규(3R, 판정 §1 ⑷/상신 수용 P2-1) -- 화면은 멈췄고(NOT_STARTED)
  // 최근 성장도 없지만, 배달 이후 누적 바이트는 한 번 이상 늘었다가
  // 멈췄다(size-core 자신의 STALLED_AFTER_START, dispatch-start-size-
  // core.mjs:49 "시작은 했다" 전제). 이 좌석을 진짜 미착수(바이트 0,
  // NO_GROWTH_PAST_TIMEOUT)와 같은 사유 코드로 재배달 후보에 올리면
  // "시작했다가 멈춘 좌석"(사람 조치=좌석 확인)과 "시작도 못한 좌석"
  // (사람 조치=재배달)이 구별되지 않는다 -- 값을 공유하지 않는다
  // (§2-1-1 "구별되는 이름" 비타협).
  SESSION_SIZE_STARTED_THEN_STALLED:
    "DISPATCH_START_OVERRIDDEN_SESSION_SIZE_STARTED_THEN_STALLED",
});

// ★HYK-464-watch-collection-1 3R P1-1(검토 1R §2 ⓒ 실측): 배달기
// (관제실 dispatch-worker.ps1 `$confirmClaudeHome`/`--claude-home`, 그 값은
// 런처 orca-worker-seat.ps1의 `$env:CLAUDE_CONFIG_DIR` 줄을 읽어 덮어쓰고
// 없으면 `C:\Users\Administrator\.claude-team`로 낙하한다)가 워커 좌석의
// 세션 기록을 실제로 쓰는 집은 `os.homedir()/.claude`가 아니라
// `os.homedir()/.claude-team`다 -- 실측(좌석 2곳): `.claude` 아래는 0바이트
// (`projects` 폴더조차 없음), `.claude-team` 아래에 3,691,627B /
// 4,161,914B(이 좌석 자신의 CLAUDE_CONFIG_DIR도 동일값, §0 자리 확인
// 참조). 기본 경로가 `.claude`를 보는 한, 화면이 멈춘 순간 이 축은 실제로
// 일하는 좌석을 영원히 NOT_STARTED로 오판한다(수리 자체는 무의미해짐) --
// 1450 13:43 실표본이 그 증거(검토 §2 ⓒ 종단 재현: 같은 878,488B 성장을
// `.claude-team`에 두면 수리 뒤에도 NOT_STARTED).
// `os.homedir()`는 opts.osHomedirFn으로만 바꿀 수 있게 열어 둔다(실 환경
// 값은 그대로, 시험만 주입 -- claudeHomeDir 전체 주입과 별개로 "기본
// 경로 자체"를 시험이 지나가게 하는 유일한 통로).
//
// ★HYK-464-watch-start-axis-1 r2(판정 2026-10-22 15:45 §1, REVIEW-r1.md
// §2 ⓒ P1 반려 수리) -- ⓑ codex 좌석 분기(resolveSeatEngineHint·
// `ORCA_CODEX_HOME` 읽기·`dispatch.role` 결선)를 전부 걷어낸다. 반려
// 근거(읽기만, 한 글자도 안 바꿈): REVIEW 배달의 실 운용 다수 형태는
// REVIEW=claude(실측 `seat-launch-registry.jsonl` 집계, 이 저장소
// 워크트리만 REVIEW/claude 76 · REVIEW/codex 1)인데, 역할 낙하값만으로
// "REVIEW=codex"로 단정한 이 분기가 claude로 뜬 REVIEW 좌석의 크기
// 증거를 잃게 해 STARTED를 NOT_STARTED(SUSPECTED_NOT_STARTED)로
// 오판시켰다(#323이 고친 "화면 멈춤=거짓 NOT_STARTED"의 재발). 배달기
// (`dispatch-worker.ps1`) 자신도 이 "역할 낙하값" 규칙을 이미 폐기하고
// 좌석 실측(`seat-engine-detect.mjs`)으로 바꿨다 -- 감시 쪽만 옛 규칙을
// 새로 들여왔던 것. codex 쪽 실측 엔진 출처 연동은 범위 밖으로 미룬다
// (별도 조각 464-후속-2, 책임자 판정 2026-10-22 15:45).

// resolveClaudeHomeDir(opts) -- r2: codex 분기 제거, adf352d와
// byte-identical(이름도 안 바꿈: 호출부가 이미 opts.claudeHomeDir로 이
// 함수 전체를 우회할 수 있다는 계약을 그대로 지킨다).
function resolveClaudeHomeDir(opts) {
  if (typeof opts.claudeHomeDir === "string" && opts.claudeHomeDir) {
    return opts.claudeHomeDir;
  }
  const homedirFn =
    typeof opts.osHomedirFn === "function" ? opts.osHomedirFn : os.homedir;
  return path.join(homedirFn(), ".claude-team");
}

// collectTotalSessionBytes 자신의 계약(dispatch-start-size-adapter.mjs
// 헤더)은 `readdirFn`에 기본값을 안 둔다 -- 여기서만 실 readdirSync를
// 낙하값으로 채운다(그 코어의 판정 로직은 한 글자도 안 바꾼다). 읽기가
// 예기치 못하게 throw해도(이 코어는 보통 throw 대신 `{ok:false}`를
// 돌려주지만, 방어적으로) "착수"로 새지 않도록 여기서 삼켜 `ok:false`로
// 접는다.
function collectSessionSizeObservation(repoRoot, opts) {
  const collectFn =
    typeof opts.collectSessionSizeFn === "function"
      ? opts.collectSessionSizeFn
      : (args) =>
          collectTotalSessionBytes(args, {
            readdirFn: opts.sessionSizeReaddirFn ?? readdirSync,
            statFn: opts.sessionSizeStatFn,
            lstatFn: opts.sessionSizeLstatFn,
            realpathFn: opts.sessionSizeRealpathFn,
          });
  let collected;
  try {
    collected = collectFn({
      repoRoot,
      claudeHomeDir: resolveClaudeHomeDir(opts),
    });
  } catch (err) {
    return {
      ok: false,
      reasonCode: "DISPATCH_START_SIZE_COLLECT_THREW",
      detail: err && err.message ? err.message : String(err),
    };
  }
  // ★HYK-464-watch-collection-1 3R P1-1(판정 §1 ⑴ "observationUnavailable을
  // '성장 없음'으로 접지 않음"): collectTotalSessionBytes가 claudeHomeDir
  // 아래 projects 폴더 자체를 못 찾으면(아직 세션이 없거나 집을 잘못
  // 짚음) `ok:true, totalBytes:0, observationUnavailable:true`를 돌려준다
  // (dispatch-start-size-adapter.mjs 헤더 참조). 이걸 그대로
  // `{totalBytes:0}`로 관측 히스토리에 쌓으면, size-core(judgeFromGrowthHistory)
  // 는 이를 "실제로 관측했는데 0에서 안 늘었다"로 접어
  // NO_GROWTH_PAST_TIMEOUT/NOT_STARTED를 확정한다 -- "관측 자체가
  // 안 됐다"와 "봤는데 안 늘었다"를 섞는 사고(검토 1R §2 ⓔ⑷가 지적한
  // 반대쪽 구멍). 이번 회차는 애초에 "조회 실패"와 같은 자리
  // (ok:false)로 접어 totalBytes를 저장하지 않는다 -- 이러면
  // combineDispatchStartWithSizeEvidence는 사이즈 증거가 없는 회차로
  // 보고 화면 판정(screenJudged)을 그대로 쓴다(코드 줄: persistAndJudge
  // DispatchStart의 `sizeCollected.ok === true ? {totalBytes:...} : {}`,
  // 아래). 즉 observationUnavailable 회차는 화면 쪽 reasonCode를 덮어쓰지
  // 않는다 -- "성장 없음이 확정됐다"가 아니라 "이번 회차는 못 봤다"로
  // 남는다.
  if (
    collected &&
    collected.ok === true &&
    collected.observationUnavailable === true
  ) {
    return {
      ok: false,
      reasonCode: "DISPATCH_START_SIZE_OBSERVATION_UNAVAILABLE",
      observationUnavailable: true,
    };
  }
  return collected;
}

// 화면(judgeDispatchStart) 판정이 NOT_STARTED일 때만 size 증거로 뒤집는다
// -- 그 밖(STARTED/UNDECIDABLE)은 한 글자도 손대지 않는다(위 헤더 참조).
function combineDispatchStartWithSizeEvidence(screenJudged, sizeJudged) {
  if (screenJudged.verdict !== DISPATCH_START_VERDICT.NOT_STARTED) {
    return screenJudged;
  }
  if (!sizeJudged || sizeJudged.ok !== true) {
    return screenJudged;
  }
  if (
    sizeJudged.verdict === DISPATCH_START_SIZE_VERDICT.STARTED &&
    sizeJudged.reasonCode === DISPATCH_START_SIZE_REASON.GREW_RECENTLY
  ) {
    return {
      ok: true,
      verdict: DISPATCH_START_VERDICT.STARTED,
      reasonCode: DISPATCH_START_OVERRIDE_REASON.SESSION_SIZE_GREW_RECENTLY,
      details: {
        screenReasonCode: screenJudged.reasonCode,
        sizeDetails: sizeJudged.details,
      },
    };
  }
  // ★HYK-464-watch-collection-1 3R P2-1(판정 §1 ⑷ 상신 수용): 화면은
  // NOT_STARTED, 최근 성장도 없지만(GREW_RECENTLY 아님) 배달 이후 누적
  // 바이트는 양수로 늘었다가 멈췄다(size-core의 STALLED_AFTER_START --
  // "시작은 했다" 전제, 위 헤더 참조). 진짜 미착수(바이트 0 그대로,
  // size-core가 NOT_STARTED/NO_GROWTH_PAST_TIMEOUT을 내거나 관측 자체가
  // 없음)는 이 분기를 타지 않고 그대로 아래 return screenJudged로 빠져
  // NOT_STARTED로 남는다(반대 방향 불변). verdict는 STARTED를 재사용한다
  // (severity: dispatchStartSeverityOf는 verdict===NOT_STARTED일 때만
  // SUSPECTED_NOT_STARTED 최악 등급을 매기므로, 이 분기로 STARTED가 되면
  // "재배달이 필요한 좌석" 취급에서 빠진다 -- 판정 결과 자체는 그대로
  // "미착수 아님"이고, reasonCode만 GREW_RECENTLY와 구별된다).
  if (sizeJudged.verdict === DISPATCH_START_SIZE_VERDICT.STALLED_AFTER_START) {
    return {
      ok: true,
      verdict: DISPATCH_START_VERDICT.STARTED,
      reasonCode:
        DISPATCH_START_OVERRIDE_REASON.SESSION_SIZE_STARTED_THEN_STALLED,
      details: {
        screenReasonCode: screenJudged.reasonCode,
        sizeDetails: sizeJudged.details,
      },
    };
  }
  return screenJudged;
}

// judgeDispatchStartForRepo({repoRoot, droppedTaskFiles, now}, opts) --
// judgeSeatLivenessForRepo/judgeSeatIdleForRepo와 같은 형태(이미 수집된
// droppedTaskFiles를 받는다, 이 함수 자신은 .harness를 읽지 않는다) -- 이
// 축 하나(단일 워크트리)에 대해 dispatch-start-core.mjs의 judgeDispatchStart
// 를 실제로 부른다.
// store 적재 -> 관측 이어붙이기 -> store 저장 -> judgeDispatchStart 호출까지
// (§3-e max-lines-per-function 상한 준수를 위해 judgeDispatchStartForRepo에서
// 분리 -- 로직은 그대로, 자리만 옮겼다). correlation은 부가 정보로 그대로
// 실어 나른다(있을 때만).
// HYK-464-watch-collection-1 ⓒ: 같은 store에 `totalBytes`도 함께 쌓고(위
// 헤더 참조), screen 판정과 size 판정을 합친 값을 돌려준다.
function persistAndJudgeDispatchStart(
  { repoRoot, dispatch, observation, readAt, now, correlation },
  opts,
) {
  const storePath =
    opts.dispatchStartStorePath ?? DEFAULT_DISPATCH_START_STORE_PATH;
  const loaded = loadDispatchStartStore(storePath, opts);
  if (!loaded.ok) {
    return {
      status: DISPATCH_START_WIRE_STATUS.STORE_FAILED,
      reason: loaded.reason,
      dispatch,
    };
  }
  const sizeCollected = collectSessionSizeObservation(repoRoot, opts);
  const currentObservation = {
    observedAtMs: now,
    lastOutputAt: observation.lastOutputAt,
    ...readAt,
    ...(sizeCollected.ok === true
      ? { totalBytes: sizeCollected.totalBytes }
      : {}),
  };
  const nextObservations = nextObservationsForDispatch(
    loaded.store[repoRoot],
    dispatch,
    currentObservation,
  );
  const saved = saveDispatchStartStore(
    storePath,
    {
      ...loaded.store,
      [repoRoot]: {
        dispatchId: dispatch.dispatchId,
        observations: nextObservations,
      },
    },
    opts,
  );
  if (!saved.ok) {
    return {
      status: DISPATCH_START_WIRE_STATUS.STORE_FAILED,
      reason: saved.reason,
      dispatch,
    };
  }
  const screenJudged = judgeDispatchStart({
    dispatch,
    observations: nextObservations,
    now,
  });
  const sizeJudged = judgeDispatchStartBySize({
    observations: nextObservations
      .filter((o) => typeof o.totalBytes === "number")
      .map((o) => ({ observedAtMs: o.observedAtMs, totalBytes: o.totalBytes })),
    dispatchedAtMs: dispatch.dispatchedAtMs,
    now,
    timeoutMs: opts.sessionSizeTimeoutMs,
    stallThresholdMs: opts.sessionSizeStallThresholdMs,
    sustainedGrowthBytes: opts.sessionSizeSustainedGrowthBytes,
    stallGraceMultiplier: opts.sessionSizeStallGraceMultiplier,
  });
  const judged = combineDispatchStartWithSizeEvidence(screenJudged, sizeJudged);
  return {
    status: DISPATCH_START_WIRE_STATUS.JUDGED,
    verdict: judged.verdict,
    reasonCode: judged.reasonCode,
    details: judged.details,
    dispatch,
    // ★HYK-464-watch-start-axis-1 ⓒ(판정 §1 ⑷/§2 ⓒ, P3-2): sizeCollected가
    // 이번 회차 관측 불가로 떨어지면(ok!==true) 그 사유 코드를 여기서
    // 버리지 않고 결과에 함께 싣는다 -- 지금까지는 currentObservation에
    // totalBytes를 안 싣는 자리로만 쓰이고 사라졌다(판정 반환값에만
    // 남고 watch.log/last-run.json 산출물에는 한 글자도 안 남았다, 위
    // collectSessionSizeObservation 헤더 "observationUnavailable 회차는
    // 화면 쪽 reasonCode를 덮어쓰지 않는다" 참조 -- 그 설명대로 "덮어쓰지
    // 않을 뿐"이지 "표면화된다"는 뜻이 아니었다). 정상 회차(sizeCollected.
    // ok===true)는 이 필드가 없다(undefined) -- watch-run.mjs 쪽 수집기가
    // "없으면 0건"으로 접으므로 정상 회차에 산출물 소음이 늘지 않는다.
    ...(sizeCollected.ok !== true
      ? { sizeObservationReasonCode: sizeCollected.reasonCode ?? null }
      : {}),
    ...(correlation ? { correlation } : {}),
  };
}

// Orca 답을 받은 직후에 부른다. 흐른 시간 함수가 없으면 칸을 만들지 않는다.
function readAtField(now, opts) {
  if (typeof opts.tickElapsedMsFn !== "function") return {};
  return { readAtMs: now + Math.ceil(opts.tickElapsedMsFn()) };
}

export function judgeDispatchStartForRepo(
  { repoRoot, droppedTaskFiles, now },
  opts = {},
) {
  // HYK-201부터 selectActiveDispatchForStart는 selectActiveDispatch의
  // 별칭이다(위 함수 헤더 주석 참조) -- 세 축 모두 같은 "활성 배달"
  // 정의를 쓴다.
  const active = selectActiveDispatchForStart(droppedTaskFiles);
  if (!active) {
    return { status: DISPATCH_START_WIRE_STATUS.NOT_APPLICABLE };
  }
  const dispatch = {
    dispatchId: active.path,
    dispatchedAtMs: active.droppedAtMs,
  };
  const execFn =
    typeof opts.execFn === "function" ? opts.execFn : createOrcaExecFn();
  const { observed, correlation } = resolveObservationWithDeliveredSeatFallback(
    {
      worktreePath: repoRoot,
      harnessLabel: active.taskId,
      now,
      execFn,
    },
  );
  if (!observed.ok) {
    // HYK-464-followup-1 축B ⓐ: judgeSeatLivenessForRepo와 대칭(같은
    // resolveObservationWithDeliveredSeatFallback을 공유하므로 같은
    // retired 플래그가 붙는다).
    if (observed.retired === true) {
      return {
        status: DISPATCH_START_WIRE_STATUS.DISPATCH_RETIRED,
        observationReason: observed.observationReason,
        reason: observed.reason,
        dispatch,
        ...(correlation ? { correlation } : {}),
      };
    }
    // HYK-464-followup-2 축B P2-B-1: judgeSeatLivenessForRepo와 대칭
    // (같은 failed 플래그를 공유한다).
    if (observed.failed === true) {
      return {
        status: DISPATCH_START_WIRE_STATUS.DISPATCH_FAILED,
        observationReason: observed.observationReason,
        reason: observed.reason,
        dispatch,
        ...(correlation ? { correlation } : {}),
      };
    }
    return {
      status: DISPATCH_START_WIRE_STATUS.COLLECTION_FAILED,
      observationReason: observed.observationReason,
      reason: observed.reason,
      dispatch,
      ...(correlation ? { correlation } : {}),
    };
  }
  if (observed.seatCount === 0) {
    return { status: DISPATCH_START_WIRE_STATUS.NO_SEAT, dispatch };
  }
  const readAt = readAtField(now, opts);
  const { observation } = observed;
  return persistAndJudgeDispatchStart(
    { repoRoot, dispatch, observation, readAt, now, correlation },
    opts,
  );
}

// 워크트리 하나를 판정한다(judgeSeatLivenessForWorktree/
// judgeSeatIdleForWorktree와 대칭 구조) -- .harness 읽기 실패는 여기서
// 별도 상태로 표면화하고, judgeDispatchStartForRepo는 그 뒤(읽기가 이미
// 성공한 뒤)만 부른다.
function judgeDispatchStartForWorktree(worktreePath, now, opts) {
  // HYK-464-watch-collection-1 ⓑ: judgeSeatLivenessForWorktree와 동일 이유
  // (위 그 함수 헤더 참조) -- 전체 opts를 넘기고 readdirFn만 이름을 바꿔
  // 덮어쓴다.
  const evidence = collectDroppedTaskFileEvidence(worktreePath, {
    ...opts,
    readdirFn: opts.harnessReaddirFn,
  });
  if (evidence.failed) {
    return {
      worktreePath,
      status: DISPATCH_START_SCAN_FAILURE.HARNESS_READ_FAILED,
    };
  }
  const judged = judgeDispatchStartForRepo(
    { repoRoot: worktreePath, droppedTaskFiles: evidence.items, now },
    opts,
  );
  return {
    worktreePath,
    ...judged,
    excludedUndeliveredTaskFiles: evidence.excludedUndeliveredTaskFiles,
  };
}

export const DISPATCH_START_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // NOT_APPLICABLE/NO_SEAT/JUDGED+STARTED/JUDGED+UNDECIDABLE 미만 대기.
  UNDECIDABLE: 1, // JUDGED이지만 verdict가 UNDECIDABLE.
  COLLECTION_FAILURE: 2, // 워크트리 열거·harness 읽기·좌석 조회·store I/O 실패.
  SUSPECTED_NOT_STARTED: 3, // 가장 나쁨.
});

function dispatchStartSeverityOf(entry) {
  if (
    entry.status === DISPATCH_START_SCAN_FAILURE.WORKTREE_LIST_FAILED ||
    entry.status === DISPATCH_START_SCAN_FAILURE.HARNESS_READ_FAILED ||
    entry.status === DISPATCH_START_WIRE_STATUS.COLLECTION_FAILED ||
    entry.status === DISPATCH_START_WIRE_STATUS.STORE_FAILED
  ) {
    return DISPATCH_START_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === DISPATCH_START_WIRE_STATUS.JUDGED) {
    if (entry.verdict === DISPATCH_START_VERDICT.NOT_STARTED) {
      return DISPATCH_START_SCAN_SEVERITY.SUSPECTED_NOT_STARTED;
    }
    if (entry.verdict === DISPATCH_START_VERDICT.UNDECIDABLE) {
      return DISPATCH_START_SCAN_SEVERITY.UNDECIDABLE;
    }
  }
  return DISPATCH_START_SCAN_SEVERITY.NORMAL;
}

// judgeDispatchStartAcrossWorktrees({repoRoot, now}, opts) -- seat-liveness/
// seat-idle 축과 대칭(워크트리 전부 열거 후 각각 개별 판정, 가장 나쁜
// 항목을 대표값으로 상위에 싣고 전체 목록·건수도 함께 낸다). 새 워크트리
// 열거 로직을 만들지 않고 gap#78의 `collectGitWorktrees`를 그대로
// 재사용한다(coder-task.md §2-1-2).
export function judgeDispatchStartAcrossWorktrees(
  { repoRoot, now },
  opts = {},
) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: DISPATCH_START_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeDispatchStartForWorktree(wt, now, opts),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, dispatchStartSeverityOf(w)),
    DISPATCH_START_SCAN_SEVERITY.NORMAL,
  );
  const worstEntries = worktrees.filter(
    (w) => dispatchStartSeverityOf(w) === worstSeverity,
  );
  const worst = worstEntries[0] ?? null;
  return {
    status: worst ? worst.status : DISPATCH_START_WIRE_STATUS.NOT_APPLICABLE,
    verdict: worst ? worst.verdict : undefined,
    reasonCode: worst ? worst.reasonCode : undefined,
    details: worst ? worst.details : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    // HYK-265-observe-split-1 (coder-task.md §3-1 항2): seat/idle 축과 동일
    // 이유 -- judgeDispatchStartForRepo의 COLLECTION_FAILED
    // observationReason/reason을 잃지 않고 위로 올린다.
    observationReason: worst ? worst.observationReason : undefined,
    reason: worst ? worst.reason : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
  };
}

// ---- HYK-185-unconsumed-1 (coder-task.md §1-§2) -- «워커 결과가 갱신됐는데
// 총괄이 소비하지 않았다» 판정 결선 ----
//
// unconsumed-core.mjs(judgeUnconsumed)는 순수 판정만 한다 -- 이 블록은
// 그 코어가 요구하는 입력(`resultFile.updatedAtMs`·`signals[]`·`now`)을
// 저장소 파일 시스템 + git에서 모은다. ★새 orca 호출 0 -- 이 축은 seat-
// liveness/seat-idle/dispatch-start 세 축과 달리 좌석(터미널) 관측을 전혀
// 쓰지 않는다(coder-task.md §2 요구 그대로: 입력은 «결과 파일 갱신 시각·
// 그 뒤 소비 흔적·지금 시각» 뿐, 좌석 응답과 무관).
//
// 대상 선정: 이 워크트리에 이미 존재하는 결과 파일(`resultFile.exists ===
// true`) 중 mtime이 가장 최근인 것 하나를 판정 대상으로 삼는다(여러 role의
// 결과 파일이 동시에 있어도 "가장 최근에 나온 산출물이 소비됐는가"만
// 본다 -- 오래된 결과 파일은 이미 다음 라운드로 넘어갔을 것이므로 이
// 축의 관심사가 아니다).
export const UNCONSUMED_WIRE_STATUS = Object.freeze({
  // 이 워크트리에 아직 존재하는 결과 파일이 하나도 없다 -- 판정 대상
  // 자체가 없다(정상, 판정 불가 아님).
  NOT_APPLICABLE: "UNCONSUMED_NOT_APPLICABLE",
  // 대상 결과 파일을 찾았고 judgeUnconsumed를 실제로 불렀고 verdict가
  // 나왔다.
  JUDGED: "UNCONSUMED_JUDGED",
  // ★최신 커밋 시각 조회(git log)가 실패했다 -- "소비 없음"으로 접지
  // 않고 여기서 멈춘다(§2-3 (a)/(§5-A) 비타협, 다른 세 축의
  // COLLECTION_FAILED와 동일 원칙 -- 관측 실패를 사실로 단정하지 않는다).
  COLLECTION_FAILED: "UNCONSUMED_COLLECTION_FAILED",
  // ★HYK-185-unconsumed-3 §R3-1(A) -- task 파일이 있는데(이름은 안다)
  // 그 실제 fs mtime을 못 구했다(stat 실패 등). 헤더가 판정에서 완전히
  // 빠진 지금은 이것이 그 파일에 대해 유일하게 가진 근거이므로, 조용히
  // 버리지 않고(=신호 0건으로 새지 않고) 판정 전체를 여기서 닫는다.
  TASK_FILE_MTIME_UNAVAILABLE: "UNCONSUMED_TASK_FILE_MTIME_UNAVAILABLE",
});

export const UNCONSUMED_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "UNCONSUMED_SCAN_WORKTREE_LIST_FAILED",
  HARNESS_READ_FAILED: "UNCONSUMED_SCAN_HARNESS_READ_FAILED",
});

// taskFileCandidates(collectUnconsumedCandidates가 이미 모은 배열)에서
// "이미 존재하는" 결과 파일 중 mtime이 가장 최근인 항목 하나를 고른다.
// 없으면 null(NOT_APPLICABLE).
export function selectMostRecentConsumableResult(taskFileCandidates) {
  const candidates = (
    Array.isArray(taskFileCandidates) ? taskFileCandidates : []
  )
    .filter(
      (item) =>
        item &&
        item.resultFile &&
        item.resultFile.exists === true &&
        typeof item.resultFile.mtimeMs === "number" &&
        Number.isFinite(item.resultFile.mtimeMs),
    )
    .sort((a, b) => b.resultFile.mtimeMs - a.resultFile.mtimeMs);
  return candidates.length > 0 ? candidates[0] : null;
}

// `git log -1 --format=%cI HEAD` -- 로컬 git 객체만 본다(`git fetch` 없음,
// collectRemoteContains와 동일 원칙). opts.commitTimeExecFn 주입 가능
// (시험 전용, collectGitWorktrees의 gitWorktreeListExecFn과 동일 형태) --
// 기본은 실 git 호출.
function defaultCommitTimeExec(repoRoot) {
  return execFileSync("git", ["log", "-1", "--format=%cI", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function collectLatestCommitTimeMs(repoRoot, opts = {}) {
  const exec =
    typeof opts.commitTimeExecFn === "function"
      ? opts.commitTimeExecFn
      : defaultCommitTimeExec;
  try {
    const stdout = exec(repoRoot).trim();
    const t = Date.parse(stdout);
    if (Number.isNaN(t)) return { ok: false };
    return { ok: true, commitTimeMs: t };
  } catch {
    return { ok: false };
  }
}

// ---- HYK-185-unconsumed-3 §R3-1(A) -- 소비 판정 전용 task 파일 후보
// 수집(헤더 완전 배제) ----
//
// 기존 `collectDroppedTaskFileEvidence`(다른 세 축·아래 §R3-1(B)
// `scanHeaderTimeProjection`이 여전히 쓴다)는 `dropped_at` 헤더가 없는
// task 파일을 통째로 건너뛴다 -- 그 세 축은 헤더를 "배달 시각"으로
// 신뢰해야 하므로 옳은 동작이고, 이번 라운드에서 손대지 않는다(회귀 0).
// 그런데 소비 판정은 이제 헤더를 전혀 보지 않으므로(§R3-1(A) 비타협),
// 헤더가 없다는 이유로 후보 자체가 사라지면 안 된다(REVIEW 3R P1-4) --
// 그래서 이 축 전용으로 **헤더 유무와 무관하게** `.harness/*-task.md`
// 이름 전부와 그 실제 fs mtime만 모으는 별도의 가벼운 수집을 둔다(파일
// 내용을 읽을 필요가 없다 -- 헤더를 안 보므로 `readFileSync` 자체가
// 없다, 파일 이름과 `statSync`만).
// ★HYK-185-unconsumed-4 §R4-1/§R4-2(REVIEW 반려 수리) -- task 파일과
// 결과 파일 양쪽에 **같은** 신뢰성 검사를 적용하는 공용 헬퍼. R3에서는
// 이 검사가 task 파일 쪽에만 붙어 있었다(자체 발견 반례) -- 결과 파일은
// `collectFileMtime`에 그대로 맡겨, 결과 파일이 디렉터리일 때(REVIEW
// 4R D2 반례: `.harness/coder.md`를 디렉터리로) 그 디렉터리 mtime을
// 진짜 결과로 착각해 확정적 `SUSPECTED_UNCONSUMED`를 냈다(한용 명시
// "없는 사고를 확정적으로 고발하는 방향은 그대로 두지 마라").
//
// 네 상태를 구별한다(§R4-2 "관측 실패 ≠ 파일 없음"도 여기서 함께
// 잡는다 -- 예전에는 `collectFileMtime`의 `{collected:false}`(stat 자체
// 실패)와 `{collected:true, exists:false}`(정말 없음)이 둘 다
// `{exists:false, mtimeMs:null}`로 뭉개져 구별되지 않았다):
// - 파일이 없다 -> `{collected:true, exists:false}`(정상 -- 아직 그
//   결과가 없을 뿐, 판정 불가 아니다).
// - `existsSync`는 통과했는데 `statSync`가 던졌다(권한 등) ->
//   `{collected:false}`(신뢰 불가 -- "없다"로 뭉개지 않는다).
// - 있고 stat도 됐지만 디렉터리다 -> `{collected:true, exists:true,
//   isDirectory:true}`(신뢰 불가 -- mtime을 읽지 않는다).
// - 있고 stat도 됐고 일반 파일이다 -> `{collected:true, exists:true,
//   isDirectory:false, mtimeMs}`.
//
// ★정직 기재(§R4-2, 한용 명시 "재현했으면 고정, 못 했으면 그 사실을
// 적어라"): "existsSync는 통과, statSync만 던진다"는 상태를 실제 OS
// 메커니즘(예약 장치 이름·긴 경로)으로 이 Windows 환경에서 시도했으나
// **재현하지 못했다**(`.harness/coder.md` §R4-2에 시도 내역을 그대로
// 적었다). 그래서 opts.existsFn/opts.statFn을 주입 가능하게 열어
// 이 코드 경로 자체는 결정적으로 시험한다(실 OS 결함 재현이 아니라
// 코드 경로 시험이라는 것을 시험 이름에도 명시한다) -- 수리는 재현
// 여부와 무관하게 적용했다(한용 명시 "재현 없이도 할 수 있다면 해도
// 된다").
function statForUnconsumed(repoRoot, relPath, opts = {}) {
  const existsFn =
    typeof opts.existsFn === "function" ? opts.existsFn : existsSync;
  const statFn = typeof opts.statFn === "function" ? opts.statFn : statSync;
  const full = resolveRepoPath(repoRoot, relPath);
  if (!existsFn(full)) return { collected: true, exists: false };
  let st;
  try {
    st = statFn(full);
  } catch {
    return { collected: false };
  }
  if (st.isDirectory()) {
    return { collected: true, exists: true, isDirectory: true };
  }
  return {
    collected: true,
    exists: true,
    isDirectory: false,
    mtimeMs: st.mtimeMs,
  };
}

function buildUnconsumedCandidateItem(repoRoot, name, opts = {}) {
  const relPath = `.harness/${name}`;
  const selfInfo = statForUnconsumed(repoRoot, relPath, opts);
  if (!selfInfo.collected) return null; // stat 실패 -- 신뢰 불가(§R4-2).
  if (!selfInfo.exists) return null; // readdir엔 있었는데 방금 사라짐(레이스) -- 신뢰 불가.
  if (selfInfo.isDirectory) return null; // 디렉터리 위장(기존 자체 발견 반례, 회귀 0).
  const resultName = name.replace(/-task\.md$/, ".md");
  const resultPath = `.harness/${resultName}`;
  const resultInfo = statForUnconsumed(repoRoot, resultPath, opts);
  if (!resultInfo.collected) return null; // §R4-2: stat 실패를 "없음"으로 뭉개지 않는다.
  if (resultInfo.exists && resultInfo.isDirectory) return null; // §R4-1: 결과 파일 디렉터리 위장.
  return {
    path: relPath,
    taskFileMtimeMs: selfInfo.mtimeMs,
    resultFile: resultInfo.exists
      ? { path: resultPath, exists: true, mtimeMs: resultInfo.mtimeMs }
      : { path: resultPath, exists: false, mtimeMs: null },
  };
}

// opts.readdirFn 주입 가능(시험 전용, collectDroppedTaskFileEvidence와
// 동일 형태) -- 기본은 실 readdirSync. 개별 항목의 신뢰성 실패(§R3-1(A)
// 비타협 "조용히 버리지 마라", §R4-1/§R4-2로 결과 파일까지 확장)는
// P1-2와 동일 원칙으로 즉시 `{items: [], failed: true}`로 닫는다 --
// 부분 목록으로 새지 않는다.
export function collectUnconsumedCandidates(repoRoot, opts = {}) {
  const readdirFn =
    typeof opts.readdirFn === "function" ? opts.readdirFn : readdirSync;
  const harnessDir = path.join(repoRoot, ".harness");
  let names;
  try {
    names = readdirFn(harnessDir).filter((n) => n.endsWith("-task.md"));
  } catch (err) {
    if (err && err.code === "ENOENT") return { items: [], failed: false };
    return { items: [], failed: true };
  }
  const items = [];
  for (const name of names) {
    const item = buildUnconsumedCandidateItem(repoRoot, name, opts);
    if (!item) return { items: [], failed: true };
    items.push(item);
  }
  return { items, failed: false };
}

// HYK-340-vanished-unresolved (coder-task.md §3) -- 세 번째 소비 흔적의
// 수집부(호출자, 코어는 kind만 안다).
//
// ⛔★HYK-340 2R P1-1(검토 1R 반려, 신뢰 경계 교정) -- 1R은 ⓐ(워크트리 안의
// 소비 영수증 mtime)만으로 신호를 만들었다. 근거는 "이 축은 게이트가
// 아니라 감시기라 위조의 대가는 사람이 한 번 더 확인하는 것"이었다.
// **검토자가 그 전제를 반박했고, 그 반박이 옳다**: 위조는 오탐(false
// positive)이 아니라 경보 억제(false negative)를 만든다 -- 워커가 워크트리
// 안에 같은 이름의 새 파일을 만들면 진짜 미소비 결과가 CONSUMED가 되어
// SUSPECTED_UNCONSUMED에 영영 오르지 않는다(재현됨, `unconsumed-receipt-
// signal-forgery.test.mjs` 참조).
// ★1R의 사실 오류(ORCH 확인, coder-task.md §1): 1R은 ⓑ(admission 원장
// 대조)가 "예약이 어느 결과 파일에 대응하는가"라는 새 결속을 발명해야
// 한다고 적었다 -- **틀렸다.** 그 결속은 이미 있다: **원장의 예약 id는
// 라운드 라벨(=결과 파일이 `task_id:`로 에코하는 바로 그 문자열)과 같은
// 문자열**이다(dispatch-gate-decision.mjs의 verifyAbortRecordRecoveryMarker/
// isReservationActiveForRound가 이미 이 관례로 원장을 조회한다).
// 그래서 이제 워크트리 안 영수증(ⓐ)은 "후보"일 뿐이고, 워커가 못 쓰는
// 두 자리로 **독립 대조**해야만 실제 신호가 된다(verifyReceiptConsumption
// Evidence, 아래):
//   (a) 배달 영수증(dispatch-receipts.jsonl, 관제실 소유) -- 이 role+
//       라운드 라벨로 실제 배달된 적이 있는가. admission-completion-
//       adapter.mjs의 (export 안 된) `hasDispatchReceiptForRound`와 동일
//       계약을 최소 재현한다(⛔새 조회 로직 발명 금지 -- 그 파일 자신의
//       헤더가 이미 "무겁게 참조되는 모듈을 끌어들이지 않기 위해 작은
//       것들은 복제한다"고 밝힌 것과 동일 이유로 이 파일도 복제한다).
//   (b) admission 원장(관제실 소유, `admission-ledger.json`) -- 그 예약이
//       `COMPLETED`인가. dispatch-gate-decision.mjs의 (export 안 된)
//       `verifyAbortRecordRecoveryMarker`/`isReservationActiveForRound`와
//       동일한 "원장을 읽기만 한다" 계약을 최소 재현한다.
// 둘 중 하나라도 확인 못 하면(경로 미설정·파일 없음·JSON 파싱 실패·
// role/라벨 불일치·예약이 COMPLETED가 아님) **신호를 만들지 않는다**
// (fail-closed, §3 요구3 "못 읽으면 CONSUMED로 접지 마라") -- 별도
// UNDECIDABLE 상태로 승격하지 않고 "이 신호가 그냥 없다"로 접는다: 이
// 축은 이미 신호 0건일 때 임계 전엔 UNDECIDABLE, 임계를 넘으면
// SUSPECTED_UNCONSUMED로 떨어지는 unconsumed-core.mjs의 기존 3상태를
// 그대로 쓰므로, 새 상태를 만들지 않고도 그 요구를 만족한다.
//
// eslint complexity 상한(12) 준수를 위해 collectReceiptEvidenceForRole의
// 몸통을 세 조각으로 쪼갠다(consumption-receipt-core.mjs가 이미 쓴 선례
// 그대로 -- "판정을 합치거나 줄여서"가 아니라 "각 단계를 작은 순수/단일
// 책임 함수로 분리해서" 낮춘다, 그 파일 275-283행 주석 참조). 로직·값은
// 원문과 동일하다.
function resolveReceiptScanFns(opts) {
  return {
    readdirFn:
      typeof opts.receiptsReaddirFn === "function"
        ? opts.receiptsReaddirFn
        : readdirSync,
    statFn: typeof opts.statFn === "function" ? opts.statFn : statSync,
    existsFn: typeof opts.existsFn === "function" ? opts.existsFn : existsSync,
  };
}

// consumption-receipt-writer.mjs의 nextReceiptFileName과 동일한 대소문자
// 무관 패턴("i" 플래그, 그 파일 60-72행 주석과 동일 근거 -- Windows가
// 대소문자를 구별하지 않아 role 표기가 갈리면 실제로 같은 파일을 가리킬
// 수 있다). role 자체를 정규식 특수문자로부터 이스케이프한다(그 파일의
// escapeForRegex와 동일한 최소 재현 -- export 안 된 모듈-지역 함수라
// import할 수 없다).
function receiptFileNamePattern(role) {
  const escapedRole = String(role).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escapedRole}-receipt-r\\d+\\.json$`, "i");
}

// names(이미 readdir된 목록) 중 role 패턴에 맞는 파일들만 stat해 가장
// 최신 mtime을 고른다. stat 실패는 {ok:false}로 전체를 닫는다(§4-2와
// 동일 원칙 -- "영수증 없음"으로 뭉개지 않는다).
function latestReceiptMtimeMs(
  names,
  { receiptsDir, pattern, statFn, existsFn },
) {
  let latestMtimeMs = null;
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(receiptsDir, name);
    if (!existsFn(full)) continue; // readdir엔 있었는데 방금 사라짐(레이스).
    let st;
    try {
      st = statFn(full);
    } catch {
      return { ok: false }; // stat 실패를 "영수증 없음"으로 뭉개지 않는다.
    }
    if (st.isDirectory()) continue; // 위장 방어(defensive, 실제로는 안 생김).
    if (typeof st.mtimeMs === "number" && Number.isFinite(st.mtimeMs)) {
      if (latestMtimeMs === null || st.mtimeMs > latestMtimeMs) {
        latestMtimeMs = st.mtimeMs;
      }
    }
  }
  return { ok: true, latestMtimeMs };
}

function collectReceiptEvidenceForRole(repoRoot, role, opts = {}) {
  const { readdirFn, statFn, existsFn } = resolveReceiptScanFns(opts);
  const receiptsDir = path.join(repoRoot, ".harness", "receipts");
  let names;
  try {
    names = readdirFn(receiptsDir);
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, latestMtimeMs: null };
    return { ok: false };
  }
  return latestReceiptMtimeMs(names, {
    receiptsDir,
    pattern: receiptFileNamePattern(role),
    statFn,
    existsFn,
  });
}

// ---- HYK-340-vanished-unresolved 2R P1-1 -- 워크트리 밖 독립 대조 ----

function isNonEmptyReceiptString(v) {
  return typeof v === "string" && v.length > 0;
}

const TASK_ID_ECHO_RE_G = /^task_id:\s*(\S+)/gim;

// relay-handshake.mjs의 resolveResultTaskId/admission-completion-
// adapter.mjs의 resolveEchoedTaskId와 동일한 "정확히 하나의 줄머리
// task_id: 값만 인정" 계약(HYK-183 anti-forgery)의 최소 재현 -- export
// 안 된 모듈-지역 함수라 import할 수 없다. 결과 파일이 스스로 주장하는
// 라운드 라벨을 이 함수 하나로 뽑는다 -- 워커가 이 값 자체를 지어낼 수
// 있다는 것은 남지만(§0 신뢰 경계), 그 값으로 실제 배달·원장을 대조하는
// 아래 두 함수가 위조를 막는다(지어낸 라벨은 실재 기록과 안 맞는다).
function resolveEchoedRoundLabel(resultAbsolutePath, opts) {
  const readFileFn =
    typeof opts.resultContentReadFn === "function"
      ? opts.resultContentReadFn
      : readFileSync;
  let content;
  try {
    content = readFileFn(resultAbsolutePath, "utf8");
  } catch {
    return null;
  }
  const matches = [...content.matchAll(TASK_ID_ECHO_RE_G)];
  if (matches.length !== 1) return null;
  return matches[0][1];
}

// HYK-340-vanished-unresolved 3R P1-1 (검토 2R 반려, 라벨 결속 우회 재현
// 수리): resolveEchoedRoundLabel(위)은 «결과 파일이 스스로 주장하는»
// 라벨만 뽑는다 -- 워커가 관제실의 «과거에 실제로 COMPLETED였던» 라벨을
// 그대로 결과 파일에 복사해 넣으면, 그 라벨로는 dispatch 영수증도
// 원장도 전부 진짜로 일치해 검증을 통과했다(검토자 probe: taskLabel=
// HYK-341-current-round인데 echoedResultLabel=HYK-341-previous-completed
// 로 CONSUMED). 이 함수는 «지금 이 라운드가 실제로 요구하는» 라벨을
// 독립적으로 뽑는다 -- 결과 파일이 아니라 **그 워크트리의 현재
// `.harness/<role>-task.md`**(buildUnconsumedCandidateItem과 동일 relPath
// 관례)에서, resolveEchoedRoundLabel과 동일한 "정확히 하나" 계약으로.
// verifyReceiptConsumptionEvidence가 이 값과 echo 값이 같은지 대조한다
// (§1 요구, fail-closed -- 둘 중 하나라도 못 뽑으면 애초에 대조가 안
// 되므로 신호를 만들지 않는다).
function resolveRequiredRoundLabel(repoRoot, role, opts) {
  const taskFilePath = path.join(repoRoot, ".harness", `${role}-task.md`);
  const readFileFn =
    typeof opts.taskFileContentReadFn === "function"
      ? opts.taskFileContentReadFn
      : readFileSync;
  let content;
  try {
    content = readFileFn(taskFilePath, "utf8");
  } catch {
    return null;
  }
  const matches = [...content.matchAll(TASK_ID_ECHO_RE_G)];
  if (matches.length !== 1) return null;
  return matches[0][1];
}

// admission-completion-adapter.mjs의 (export 안 된) hasDispatchReceiptForRound
// 와 동일 계약의 최소 재현: role 대소문자 무관, harness_task_label 정확히
// 일치, 손상된 줄은 건너뜀, append-only 로그에서 하나라도 일치하면 true.
function hasDispatchReceiptForRound(role, roundLabel, receiptPath, opts) {
  if (
    !isNonEmptyReceiptString(receiptPath) ||
    !isNonEmptyReceiptString(roundLabel)
  ) {
    return false;
  }
  const readFileFn =
    typeof opts.dispatchReceiptReadFn === "function"
      ? opts.dispatchReceiptReadFn
      : readFileSync;
  let raw;
  try {
    raw = readFileFn(receiptPath, "utf8");
  } catch {
    return false;
  }
  let found = false;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec;
    try {
      rec = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (
      typeof rec.role === "string" &&
      rec.role.toUpperCase() === String(role).toUpperCase() &&
      rec.harness_task_label === roundLabel
    ) {
      found = true;
    }
  }
  return found;
}

// dispatch-gate-decision.mjs의 (export 안 된) verifyAbortRecordRecoveryMarker/
// isReservationActiveForRound와 동일한 "원장을 읽기만 한다" 계약의 최소
// 재현 -- 예약 id = 라운드 라벨 그대로(1R의 사실 오류 정정, 위 헤더
// 참조). 원장을 못 읽거나 그 예약이 없거나 상태가 정확히 COMPLETED가
// 아니면 false(안전측 기본값).
function isReservationCompletedForRound(ledgerPath, roundLabel, opts) {
  if (
    !isNonEmptyReceiptString(ledgerPath) ||
    !isNonEmptyReceiptString(roundLabel)
  ) {
    return false;
  }
  const readFileFn =
    typeof opts.ledgerReadFn === "function" ? opts.ledgerReadFn : readFileSync;
  let ledger;
  try {
    ledger = JSON.parse(readFileFn(ledgerPath, "utf8"));
  } catch {
    return false;
  }
  return ledger?.reservations?.[roundLabel]?.status === "COMPLETED";
}

// ★HYK-448 (coder-task.md §1-2): 이 축의 판정 근거를 «영수증 파일이 있는가»
// 라는 대리 지표에서 «원장이 이 라운드를 닫았는가»로 옮기기 위해, 원장
// 항목에서 종결 사실 셋을 읽는다 -- `status`·`completed_at`·
// `completion_reason`(admission-ledger-core.mjs completeReservation이 닫을
// 때 적는 바로 그 세 필드다).
//
// ⛔위 isReservationCompletedForRound와 «다른 함수»로 두는 이유: 그쪽은
// 「영수증 신호를 세워도 되는가」를 묻는 boolean 게이트고(4중 검증의 한
// 갈래), 이쪽은 「언제 닫혔는가」라는 값을 가져온다. 한 함수로 합치면
// boolean 게이트 쪽 계약이 바뀌어 그 4중 검증의 의미가 흔들린다.
//
// ★반환 계약(fail-closed): 못 읽거나·항목이 없거나·COMPLETED가 아니거나·
// `completed_at`이 시각으로 파싱되지 않으면 ⇒ `null`(= 「모른다」).
// 코어는 「모른다」를 **침묵이 아니라 종전대로 발화**로 번역한다(코어 헤더
// 참조) -- 원장을 못 읽었다는 이유로 진짜 미소비를 잃지 않기 위해서다.
function readRoundClosureFromLedger(ledgerPath, roundLabel, opts) {
  if (
    !isNonEmptyReceiptString(ledgerPath) ||
    !isNonEmptyReceiptString(roundLabel)
  ) {
    return null;
  }
  const readFileFn =
    typeof opts.ledgerReadFn === "function" ? opts.ledgerReadFn : readFileSync;
  let ledger;
  try {
    ledger = JSON.parse(readFileFn(ledgerPath, "utf8"));
  } catch {
    return null;
  }
  const entry = ledger?.reservations?.[roundLabel];
  if (!entry || entry.status !== "COMPLETED") return null;
  const closedAtMs = Date.parse(entry.completed_at);
  if (!Number.isFinite(closedAtMs)) return null;
  return {
    closed: true,
    closedAtMs,
    completionReason:
      typeof entry.completion_reason === "string"
        ? entry.completion_reason
        : null,
  };
}

// ★HYK-448 2R: «종결 후 수정»을 시계 비교 없이 판정하기 위한 두 관측.
//
// ⓐ 소비 영수증(`.harness/receipts/<role>-receipt-r<N>.json`)의
//    `binding.resultFingerprint` -- 소비 시점 결과 파일의 SHA-256.
// ⓑ «지금» 결과 파일의 SHA-256.
// 둘이 다르면 시계를 한 번도 비교하지 않고 «바뀌었다»를 말할 수 있다.
//
// ⛔둘 중 하나라도 못 구하면 `null` 을 넘긴다 -- 코어는 그것을 «축 없음»
// 으로 보고 시계 축으로 넘어갈 뿐 침묵하지 않는다(코어 헤더 «발화 전용»).
// ⚠️★중단 종결 라운드는 소비 영수증을 애초에 남기지 않으므로(형태 A) 이
// 축이 «구조적으로 없다» -- 그 경우도 여기서 자연히 `null` 이 된다.
// 가장 최신 영수증 파일 하나의 경로(없으면 null). 위 latestReceiptMtimeMs 와
// 같은 스캔 규약이지만 «무엇을 돌려주는가»가 다르다(시각 vs 경로) -- 그쪽
// 반환 계약을 건드리면 그것을 쓰는 신호 경로까지 흔들리므로 따로 둔다.
function statMtimeMsOrNull(fullPath, statFn) {
  let st;
  try {
    st = statFn(fullPath);
  } catch {
    return null;
  }
  if (st.isDirectory()) return null;
  return typeof st.mtimeMs === "number" && Number.isFinite(st.mtimeMs)
    ? st.mtimeMs
    : null;
}

// 주어진 폴더에서 패턴에 맞는 «가장 최신» 파일 하나의 경로(없으면 null).
// ★HYK-448 3R: 영수증·중단기록 두 출처가 같은 스캔 규약을 쓰므로
// 한 군데로 모은다(둘을 따로 두면 같은 루프가 두 번 생기고 복잡도 상한에도 걸렸다).
function newestMatchingFilePath(dirPath, pattern, opts) {
  const { readdirFn, statFn, existsFn } = resolveReceiptScanFns(opts);
  let names;
  try {
    names = readdirFn(dirPath);
  } catch {
    return null;
  }
  let newest = null;
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(dirPath, name);
    if (!existsFn(full)) continue;
    const mtimeMs = statMtimeMsOrNull(full, statFn);
    if (mtimeMs === null) continue;
    if (!newest || mtimeMs > newest.mtimeMs) newest = { path: full, mtimeMs };
  }
  return newest ? newest.path : null;
}

function latestReceiptFingerprint(repoRoot, role, opts) {
  if (!isNonEmptyReceiptString(role)) return null;
  const receiptPath = newestMatchingFilePath(
    path.join(repoRoot, ".harness", "receipts"),
    receiptFileNamePattern(role),
    opts,
  );
  if (!receiptPath) return null;
  const readFileFn =
    typeof opts.receiptContentReadFn === "function"
      ? opts.receiptContentReadFn
      : readFileSync;
  let parsed;
  try {
    parsed = JSON.parse(readFileFn(receiptPath, "utf8"));
  } catch {
    return null;
  }
  const fp = parsed?.binding?.resultFingerprint;
  // ★ORCH 가 자인한 실수 형태(추출이 빈 값)를 출처에서 잘라낸다.
  return isNonEmptyReceiptString(fp) ? fp : null;
}

function currentResultFingerprint(resultAbsolutePath, opts) {
  const readFileFn =
    typeof opts.resultContentReadFn === "function"
      ? opts.resultContentReadFn
      : readFileSync;
  let content;
  try {
    content = readFileFn(resultAbsolutePath, "utf8");
  } catch {
    return null;
  }
  if (typeof content !== "string") return null;
  return createHash("sha256").update(content, "utf8").digest("hex");
}

// ★HYK-448 3R (§1-3 ⑴): «종결 시점 지문»의 **두 번째 출처** -- 중단 기록.
//
// 2R 까지 두 라운드가 공유한 전제는 *«중단 종결은 소비 영수증을 남기지 않으니
// 지문 축이 부재»* 였는데, ORCH 실측이 그것을 뒤집었다: 중단 종결 경로
// (relay-handshake.mjs 의 runBlockedTerminationSideEffectsIfApplicable)는
// `aborts/<ROLE>-abort-r<N>.json` 에 ★`leftoverFingerprint` 를 남긴다 --
// 그 값은 종결 시점 결과 파일의 SHA-256 이고(computeResultFingerprint,
// 소비 영수증의 resultFingerprint 와 **같은 함수·같은 입력**), 그래서 소비
// 영수증과 완전히 같은 자격으로 이 축에 쓸 수 있다.
//
// ⇒ 이것이 형태 A 의 침묵 근거를 «순서를 몰라서» 에서 ★«증거로 안 바뀐 걸
//   알아서» 로 바꾼다. 그 위에서만 UNDECIDABLE 승격(아래 severity)이 안전하다.
//
// ⛔읽기 전용이다 -- 이 축은 중단 기록을 **절대 쓰지 않는다.**
function latestAbortFingerprint(repoRoot, role, opts) {
  if (!isNonEmptyReceiptString(role)) return null;
  // abort-record-writer.mjs 의 nextAbortFileName 관례(대소문자 무관).
  const pattern = new RegExp(
    `^${String(role).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-abort-r\\d+\\.json$`,
    "i",
  );
  const abortPath = newestMatchingFilePath(
    path.join(repoRoot, ".harness", "aborts"),
    pattern,
    opts,
  );
  if (!abortPath) return null;
  const readFileFn =
    typeof opts.abortContentReadFn === "function"
      ? opts.abortContentReadFn
      : readFileSync;
  let parsed;
  try {
    parsed = JSON.parse(readFileFn(abortPath, "utf8"));
  } catch {
    return null;
  }
  // ⛔빈 값은 «없음»으로 접는다 -- 빈 값끼리 «일치»해서 침묵이 되는 사고를
  // 원천 차단한다(ORCH 가 자기 프로브에서 실제로 겪은 실수 형태).
  const fp = parsed?.leftoverFingerprint;
  return isNonEmptyReceiptString(fp) ? fp : null;
}

// ★HYK-448 2R/3R: 코어에 넘길 지문 쌍. 둘 다 «못 구하면 null» 이고,
// 코어는 그것을 «축 없음» 으로 본다.
// ★3R: 「종결 시점 지문」의 출처가 둘이다 -- 소비 영수증(정상 종결)과
// 중단 기록(중단 종결). 소비 영수증을 먼저 보고, 없으면 중단 기록을 본다
// (한 라운드가 둘 다 남기는 경우는 없다: 정상 종결은 영수증만, 중단 종결은
// 중단 기록만 남긴다 -- relay-handshake.mjs 의 두 갈래가 배타적이다).
function collectResultFingerprints(repoRoot, role, resultAbsolutePath, opts) {
  return {
    consumed:
      latestReceiptFingerprint(repoRoot, role, opts) ??
      latestAbortFingerprint(repoRoot, role, opts),
    current: currentResultFingerprint(resultAbsolutePath, opts),
  };
}

// ★HYK-448: 코어에 넘길 «종결 축» 관측 셋을 한자리에서 만든다 -- 코어는
// 여전히 파일도 git도 원장도 읽지 않는다(그 파일의 비타협 «관측은 호출자가
// 준다»). 셋 다 «모르면 null/생략»이고, 코어는 그것을 침묵이 아니라 종전
// 동작(또는 판정 불가)으로 번역한다.
// judgeUnconsumedForRepo 의 eslint max-lines-per-function(80) 을 지키려고
// 뽑아낸 것이기도 하다 -- 판정 규칙은 한 글자도 여기 있지 않다.
function buildClosureObservations({
  repoRoot,
  targetRole,
  resultFileInfo,
  opts,
}) {
  const resultAbsolutePath = path.join(repoRoot, resultFileInfo.path);
  const terminalMarkerCount = countTerminalMarkers(resultAbsolutePath, opts);
  // 원장에서 종결 상태를 읽으려면 이 결과 파일이 어느 라운드인지 알아야
  // 한다. 라벨 뽑는 계약은 영수증 축이 이미 쓰는 것을 그대로 재사용한다
  // (resolveEchoedRoundLabel -- «정확히 하나의 줄머리 task_id:»).
  const roundLabel = resolveEchoedRoundLabel(resultAbsolutePath, opts);
  return {
    resultFile:
      terminalMarkerCount === null
        ? { updatedAtMs: resultFileInfo.mtimeMs }
        : { updatedAtMs: resultFileInfo.mtimeMs, terminalMarkerCount },
    roundClosure: readRoundClosureFromLedger(
      resolveAdmissionLedgerPathForUnconsumed(repoRoot, opts),
      roundLabel,
      opts,
    ),
    // ★2R: 시계를 쓰지 않는 «종결 후 수정» 축의 관측 쌍.
    fingerprints: collectResultFingerprints(
      repoRoot,
      targetRole,
      resultAbsolutePath,
      opts,
    ),
  };
}

// ★HYK-448 (coder-task.md §1-3 형태 B): 결과 파일의 «종료 표지» 개수.
// 0이면 그 라운드는 아직 끝나지 않았다는 뜻이다 -- 판별기가 지금까지 이
// 사실을 아예 안 봤기 때문에, 진행 중인 라운드가 임계를 넘기면 그대로
// 미소비로 발화했다(ORCH-60 실측 형태 B).
//
// 세는 대상은 relay-handshake.mjs의 엄격 채택 표지와 같은 «칼럼 0 · 화살표
// 셋 · 콜론» 모양 셋이다(완료 1종 + 정지 2종). ⛔여기서는 «형식이 올바른
// 표지»를 세는 것이 목적이 아니라 «라운드가 끝났다고 주장하는 흔적이 하나라도
// 있는가»만 보므로, 사유 유무 같은 세부 형식은 묻지 않는다 -- 그 판정은
// 소비 게이트(relay-handshake.mjs)의 몫이고 이 축이 흉내 내면 두 곳이
// 어긋난다.
// 반환: 개수(0 이상) 또는 못 읽었으면 `null`(= 「모른다」, 종전 동작 유지).
const TERMINAL_MARKER_RE_G = /^>>>[ \t]*(DONE|BLOCKED|NEEDS_INPUT)\b/gim;

function countTerminalMarkers(resultAbsolutePath, opts) {
  const readFileFn =
    typeof opts.resultContentReadFn === "function"
      ? opts.resultContentReadFn
      : readFileSync;
  let content;
  try {
    content = readFileFn(resultAbsolutePath, "utf8");
  } catch {
    return null;
  }
  return [...content.matchAll(TERMINAL_MARKER_RE_G)].length;
}

// HYK-356 (기전 확정: ORCH 실측 2026-08-25 헛울림 2건 -- .harness/coder-
// task.md §0/§1): 경로 계약 자체는 아래 HYK-347 주석 그대로다(인자 ->
// env(`DISPATCH_RECEIPT_PATH`) -> 없으면 null, fail-closed). ★그런데
// ADMISSION_LEDGER_PATH(§ resolveAdmissionLedgerPathForUnconsumed)에는
// 이미 셋째 자리 -- 설치기가 남기는 영속 포인터 파일
// (`admission-ledger-path.json`) -- 가 있어 실 운용(env 미설정)에서도
// 원장을 찾는데, DISPATCH_RECEIPT_PATH에는 그 셋째 자리가 아예 없었다
// (env를 매 배달마다 한 번 `dispatch-worker.ps1`가 그 프로세스 안에서만
// 잠깐 채우고, 이 축을 도는 장기 실행 감시 루프(watch-run.mjs)의
// 프로세스 환경에는 그 값이 없다 -- ★합성 재현으로 직접 확인함, 아래
// 재현 스크립트 참조). 그래서 영수증이 결과 파일보다 실제로 새것이어도
// (진짜 소비 흔적) 이 축의 fail-closed 설계상 신호가 영구히 안 서
// SUSPECTED_UNCONSUMED로 계속 새는 것이 실제 헛울림의 기전이었다(정확히
// ⓒ 셋째 가능성, ⓐ role 역산/ⓑ repoRoot는 재현 결과 정상이었다). 이제
// ADMISSION_LEDGER_PATH와 대칭으로 `dispatch-receipt-path.json` 영속
// 포인터(installDispatchReceiptPointer, templates/harness-init/
// install.mjs)를 셋째 자리로 추가한다 -- ★생산 활성화(실 관제실에 이
// 포인터 파일이 실제로 생기는 것)는 그 설치기의 수동 재실행이 필요하다
// (admission-ledger-path.json과 동일한 한계, installAdmissionLedgerPointer
// 헤더 참조) -- 이 저장소 쪽 코드 변경만으로는 아직 production 값이
// 바뀌지 않는다(정직 한계).
function resolveDispatchReceiptPathForUnconsumed(repoRoot, opts) {
  if (isNonEmptyReceiptString(opts.dispatchReceiptPath)) {
    return opts.dispatchReceiptPath;
  }
  const env = opts.env ?? process.env;
  if (isNonEmptyReceiptString(env.DISPATCH_RECEIPT_PATH)) {
    return env.DISPATCH_RECEIPT_PATH;
  }
  return resolvePersistentDispatchReceiptPathForUnconsumed(repoRoot, opts);
}

// HYK-356: admission-ledger-path.json과 동일 설치기 관례(install.mjs의
// installAdmissionLedgerPointer 옆에 installDispatchReceiptPointer로
// 나란히 설치된다) -- 필드명만 다르다(`receiptPath`).
const PERSISTENT_DISPATCH_RECEIPT_POINTER_FILENAME =
  "dispatch-receipt-path.json";

// admission-completion-adapter.mjs의 (export 안 된) resolvePersistentLedger
// Paths와 동일 계약의 최소 재현 -- 그 함수는 mainRepoRoot()를
// process.cwd()에서 유도하지만(그 파일 자신은 호출자가 어느 워크트리인지
// 모른다), 이 축은 repoRoot를 이미 인자로 받으므로 그 경로를 기준으로
// 직접 공통 git 디렉터리를 구한다(process.cwd()가 이 워크트리와 다를 수
// 있는 상황을 원천적으로 피한다 -- 더 정확하다, 새 로직 발명이 아니라
// 같은 계약을 더 정확한 입력으로 재현한 것).
//
// HYK-356: admission-ledger-path.json 전용이던 몸통을 그대로 뽑아
// 일반화했다(파일명·JSON 필드명·exists/read 주입 함수만 인자로 받음) --
// dispatch-receipt-path.json도 "설치기가 남기는 영속 포인터 파일에서
// 필드 하나를 읽는다"는 같은 모양이라 새 로직을 발명하지 않고 이
// 하나로 두 자리(원장·영수증)를 함께 커버한다. 로직·반환값은 원문과
// 완전히 동일 -- 이름과 인자만 넓혔다.
function resolvePersistentPointerField(
  repoRoot,
  { pointerFilename, field, gitCommonDirExecFn, existsFn, readFileFn },
) {
  const resolvedGitCommonDirExecFn =
    typeof gitCommonDirExecFn === "function"
      ? gitCommonDirExecFn
      : (cwd) =>
          execFileSync("git", ["rev-parse", "--git-common-dir"], {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          });
  let commonDir;
  try {
    commonDir = resolvedGitCommonDirExecFn(repoRoot).trim();
  } catch {
    return null;
  }
  const absCommonDir = /^([A-Za-z]:[\\/]|\/)/.test(commonDir)
    ? commonDir
    : path.join(repoRoot, commonDir);
  const mainRoot = absCommonDir.replace(/[\\/]\.git$/, "");
  const pointerPath = path.join(mainRoot, ".harness", pointerFilename);
  const resolvedExistsFn =
    typeof existsFn === "function" ? existsFn : existsSync;
  if (!resolvedExistsFn(pointerPath)) return null;
  const resolvedReadFileFn =
    typeof readFileFn === "function" ? readFileFn : readFileSync;
  try {
    const parsed = JSON.parse(resolvedReadFileFn(pointerPath, "utf8"));
    return typeof parsed[field] === "string" && parsed[field]
      ? parsed[field]
      : null;
  } catch {
    return null;
  }
}

function resolvePersistentLedgerPathForUnconsumed(repoRoot, opts) {
  return resolvePersistentPointerField(repoRoot, {
    pointerFilename: PERSISTENT_LEDGER_POINTER_FILENAME,
    field: "ledgerPath",
    gitCommonDirExecFn: opts.gitCommonDirExecFn,
    existsFn: opts.ledgerPointerExistsFn,
    readFileFn: opts.ledgerPointerReadFn,
  });
}

// HYK-356: admission-ledger-path.json 짝 -- 같은 포인터 관례로
// dispatch-receipt-path.json의 `receiptPath` 필드를 읽는다. 주입 함수
// 이름은 ledger 쪽과 구별되게 `receiptPointer*`를 쓴다(§2-1-1류 "구별되는
// 이름" 관례 재사용) -- gitCommonDirExecFn만은 같은 git 조회이므로 opts의
// 같은 자리를 공유한다(호출자가 한 번만 주입해도 두 자리 모두 결정적으로
// 재현된다).
function resolvePersistentDispatchReceiptPathForUnconsumed(repoRoot, opts) {
  return resolvePersistentPointerField(repoRoot, {
    pointerFilename: PERSISTENT_DISPATCH_RECEIPT_POINTER_FILENAME,
    field: "receiptPath",
    gitCommonDirExecFn: opts.gitCommonDirExecFn,
    existsFn: opts.receiptPointerExistsFn,
    readFileFn: opts.receiptPointerReadFn,
  });
}

function resolveAdmissionLedgerPathForUnconsumed(repoRoot, opts) {
  if (isNonEmptyReceiptString(opts.admissionLedgerPath)) {
    return opts.admissionLedgerPath;
  }
  const env = opts.env ?? process.env;
  if (isNonEmptyReceiptString(env.ADMISSION_LEDGER_PATH)) {
    return env.ADMISSION_LEDGER_PATH;
  }
  return resolvePersistentLedgerPathForUnconsumed(repoRoot, opts);
}

// 이 축이 실제로 CONSUMPTION_RECEIPT_AFTER 신호를 만들어도 되는지 결정하는
// 단 하나의 함수 -- 워크트리 안 영수증(후보)이 있을 때만 호출된다
// (judgeUnconsumedForRepo 참조). 넷 다 확인돼야 true: ⑴ 결과 파일이
// 정확히 하나의 라운드 라벨을 에코 ⑵(3R P1-1 신설) 그 라벨이 «지금 이
// 라운드가 실제로 요구하는» 라벨(현재 task 파일 에코)과 정확히 같음 --
// 과거에 실제로 COMPLETED였던 다른 라벨을 그대로 복사해 넣는 우회를
// 막는다(§0 검토자 probe) ⑶ 그 role+라벨로 실제 배달된 기록이 dispatch-
// receipts.jsonl에 있음 ⑷ admission 원장이 그 예약을 COMPLETED로 앎.
// 하나라도 아니면 false(fail-closed).
function verifyReceiptConsumptionEvidence({
  repoRoot,
  role,
  resultAbsolutePath,
  opts,
}) {
  const roundLabel = resolveEchoedRoundLabel(resultAbsolutePath, opts);
  if (!roundLabel) return false;
  const requiredLabel = resolveRequiredRoundLabel(repoRoot, role, opts);
  if (!requiredLabel || requiredLabel !== roundLabel) return false;
  const receiptPath = resolveDispatchReceiptPathForUnconsumed(repoRoot, opts);
  if (!hasDispatchReceiptForRound(role, roundLabel, receiptPath, opts)) {
    return false;
  }
  const ledgerPath = resolveAdmissionLedgerPathForUnconsumed(repoRoot, opts);
  return isReservationCompletedForRound(ledgerPath, roundLabel, opts);
}

// unconsumed-core.mjs가 인정하는 세 신호를 저장소 흔적에서 만든다(코어
// 헤더 주석 "«소비 흔적»의 정의" 참조). ★대상 자신의 task 파일뿐 아니라
// 이 워크트리의 taskFileCandidates 전부를 본다 -- 오늘 실측 13:44 계열
// 표본은 coder.md(대상)가 아니라 review-task.md(다음 role)가 다음 라운드를
// 드롭한 형태였다.
//
// ★HYK-185-unconsumed-3 §R3-1(A): `TASK_FILE_DROPPED_AFTER` 신호는 이제
// `item.taskFileMtimeMs`(그 task 파일의 실제 mtime) **하나로만** 정해진다
// -- 헤더(`droppedAtMs`)는 이 함수가 아예 읽지 않는다(애초에
// `collectUnconsumedCandidates`가 만드는 항목에는 그 필드가 없다).
// `taskFileMtimeMs`를 못 구한 항목(수집 단계에서 이미 실패로 닫혔어야
// 하지만, 방어적으로 이 함수도 형식을 재확인한다)은 조용히 건너뛰지
// 않고 `{ok:false}`로 함수 전체를 닫는다.
//
// HYK-340-vanished-unresolved (coder-task.md §3): `receiptInfo`가 셋째
// 인자로 온다 -- `collectReceiptEvidenceForRole`의 결과, 대상(target)
// 역할의 영수증 중 가장 최신 mtime. `null`이면(영수증 없음) 신호를 만들지
// 않는다(§5 요구2 "증거가 없는 진짜 미소비는 여전히 SUSPECTED_UNCONSUMED"
// -- 회귀 0).
// eslint complexity 상한(12) 준수를 위해 taskFileCandidates 루프를 뽑는다
// (HYK-340-vanished-unresolved, resolveReceiptScanFns와 동일 사유). 반환:
// 성공 시 {ok:true, signals}, 실패(mtime 형식 위반) 시
// {ok:false, unavailablePath}(원문과 동일).
function taskFileDroppedSignals(taskFileCandidates, targetMtimeMs) {
  const signals = [];
  for (const item of Array.isArray(taskFileCandidates)
    ? taskFileCandidates
    : []) {
    if (!item) continue;
    if (
      typeof item.taskFileMtimeMs !== "number" ||
      !Number.isFinite(item.taskFileMtimeMs)
    ) {
      return { ok: false, unavailablePath: item.path };
    }
    if (item.taskFileMtimeMs > targetMtimeMs) {
      signals.push({
        kind: UNCONSUMED_SIGNAL_KIND.TASK_FILE_DROPPED_AFTER,
        atMs: item.taskFileMtimeMs,
      });
    }
  }
  return { ok: true, signals };
}

// commitInfo/receiptInfo는 모양이 같다({ok, <필드> > targetMtimeMs면
// 신호}) -- 두 신호 각각을 단일 항목 배열(또는 빈 배열)로 통일해 만들면
// buildUnconsumedSignals 몸통이 분기 없이 이어붙이기만 하면 된다.
function commitAfterSignal(commitInfo, targetMtimeMs) {
  if (
    commitInfo.ok &&
    typeof commitInfo.commitTimeMs === "number" &&
    commitInfo.commitTimeMs > targetMtimeMs
  ) {
    return [
      {
        kind: UNCONSUMED_SIGNAL_KIND.NEW_COMMIT_AFTER,
        atMs: commitInfo.commitTimeMs,
      },
    ];
  }
  return [];
}

function receiptAfterSignal(receiptInfo, targetMtimeMs) {
  if (
    receiptInfo &&
    receiptInfo.ok &&
    typeof receiptInfo.latestMtimeMs === "number" &&
    receiptInfo.latestMtimeMs > targetMtimeMs
  ) {
    return [
      {
        kind: UNCONSUMED_SIGNAL_KIND.CONSUMPTION_RECEIPT_AFTER,
        atMs: receiptInfo.latestMtimeMs,
      },
    ];
  }
  return [];
}

function buildUnconsumedSignals(
  taskFileCandidates,
  targetMtimeMs,
  commitInfo,
  receiptInfo,
) {
  const taskSignals = taskFileDroppedSignals(taskFileCandidates, targetMtimeMs);
  if (!taskSignals.ok) return taskSignals;
  return {
    ok: true,
    signals: [
      ...taskSignals.signals,
      ...commitAfterSignal(commitInfo, targetMtimeMs),
      ...receiptAfterSignal(receiptInfo, targetMtimeMs),
    ],
  };
}

// judgeUnconsumedForRepo({repoRoot, taskFileCandidates, now}, opts) -- 단일
// 저장소(워크트리) 하나에 대해 이 축을 판정한다(다른 세 축의
// judge*ForRepo와 대칭 구조 -- 이미 수집된 taskFileCandidates를 받고, 이
// 함수 자신은 .harness를 읽지 않는다).
// HYK-340-vanished-unresolved 2R P1-1: collectReceiptEvidenceForRole은
// 여전히 "워크트리 안 후보"만 낸다(mtime 스캔, 위조 가능) -- 그 후보가
// 있을 때만(latestMtimeMs !== null) verifyReceiptConsumptionEvidence로
// 독립 대조하고, 대조를 통과하지 못하면 신호를 만들지 않는다(빈 후보로
// 되접는다, fail-closed). 후보 자체가 없으면(latestMtimeMs === null,
// 흔한 경우) 대조 자체를 생략한다 -- 없는 것을 있다고 검증하지 않는다.
function resolveVerifiedReceiptInfo({
  repoRoot,
  targetRole,
  resultFileInfo,
  receiptInfo,
  opts,
}) {
  const noSignal = { ok: true, latestMtimeMs: null };
  if (!targetRole || receiptInfo.latestMtimeMs === null) return noSignal;
  const resultAbsolutePath = path.join(repoRoot, resultFileInfo.path);
  const verified = verifyReceiptConsumptionEvidence({
    repoRoot,
    role: targetRole,
    resultAbsolutePath,
    opts,
  });
  return verified ? receiptInfo : noSignal;
}

export function judgeUnconsumedForRepo(
  { repoRoot, taskFileCandidates, now },
  opts = {},
) {
  const target = selectMostRecentConsumableResult(taskFileCandidates);
  if (!target) {
    return { status: UNCONSUMED_WIRE_STATUS.NOT_APPLICABLE };
  }
  const resultFileInfo = {
    path: target.resultFile.path,
    mtimeMs: target.resultFile.mtimeMs,
  };
  const commitInfo = collectLatestCommitTimeMs(repoRoot, opts);
  if (!commitInfo.ok) {
    return {
      status: UNCONSUMED_WIRE_STATUS.COLLECTION_FAILED,
      reason: "unconsumed: git log failed",
      resultFile: resultFileInfo,
    };
  }
  // HYK-340-vanished-unresolved (coder-task.md §3): target 자신의 role을
  // (`.harness/<role>-task.md` 관례, buildUnconsumedCandidateItem이 이미
  // 이 관례로 relPath를 만든다) 대상 경로에서 역산해 그 역할의 영수증만
  // 본다 -- 다른 역할의 영수증이 우연히 새것이라고 이 역할의 소비 흔적으로
  // 오인하지 않는다.
  const targetRoleMatch = /^\.harness\/(.+)-task\.md$/.exec(target.path);
  const targetRole = targetRoleMatch ? targetRoleMatch[1] : null;
  const receiptInfo = targetRole
    ? collectReceiptEvidenceForRole(repoRoot, targetRole, opts)
    : { ok: true, latestMtimeMs: null };
  if (!receiptInfo.ok) {
    return {
      status: UNCONSUMED_WIRE_STATUS.COLLECTION_FAILED,
      reason: "unconsumed: receipts read failed",
      resultFile: resultFileInfo,
    };
  }
  const verifiedReceiptInfo = resolveVerifiedReceiptInfo({
    repoRoot,
    targetRole,
    resultFileInfo,
    receiptInfo,
    opts,
  });
  const signalsResult = buildUnconsumedSignals(
    taskFileCandidates,
    resultFileInfo.mtimeMs,
    commitInfo,
    verifiedReceiptInfo,
  );
  if (!signalsResult.ok) {
    return {
      status: UNCONSUMED_WIRE_STATUS.TASK_FILE_MTIME_UNAVAILABLE,
      reason: `unconsumed: could not determine the real mtime of a task file (${signalsResult.unavailablePath})`,
      resultFile: resultFileInfo,
    };
  }
  const judged = judgeUnconsumed({
    ...buildClosureObservations({
      repoRoot,
      targetRole,
      resultFileInfo,
      opts,
    }),
    signals: signalsResult.signals,
    now,
  });
  return {
    status: UNCONSUMED_WIRE_STATUS.JUDGED,
    verdict: judged.verdict,
    reasonCode: judged.reasonCode,
    details: judged.details,
    resultFile: resultFileInfo,
  };
}

function judgeUnconsumedForWorktree(worktreePath, now, opts) {
  // ★HYK-185-unconsumed-4 §R4-2: existsFn/statFn도 함께 넘긴다 -- 안
  // 그러면 시험이 주입한 stat 결함이 이 축의 실제 결선 경로까지 닿지
  // 않는다(readdirFn만 넘기던 R3 코드가 이 자리에 있었다).
  const evidence = collectUnconsumedCandidates(worktreePath, {
    readdirFn: opts.harnessReaddirFn,
    existsFn: opts.existsFn,
    statFn: opts.statFn,
  });
  if (evidence.failed) {
    return {
      worktreePath,
      status: UNCONSUMED_SCAN_FAILURE.HARNESS_READ_FAILED,
    };
  }
  const judged = judgeUnconsumedForRepo(
    { repoRoot: worktreePath, taskFileCandidates: evidence.items, now },
    opts,
  );
  return { worktreePath, ...judged };
}

export const UNCONSUMED_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // NOT_APPLICABLE/JUDGED+CONSUMED/JUDGED+UNDECIDABLE 미만 대기.
  UNDECIDABLE: 1, // JUDGED이지만 verdict가 UNDECIDABLE.
  COLLECTION_FAILURE: 2, // 워크트리 열거·harness 읽기·git log 실패.
  SUSPECTED_UNCONSUMED: 3,
  // ★HYK-448 3R (검토 2R P1 해소): «순서를 증명할 수 없는 종결»은 이제
  // 사람에게 도달해야 한다. ⛔단 «UNDECIDABLE 이라는 판정 전체»를 올리는
  // 것이 아니다 -- 그 판정은 ROUND_NOT_FINISHED(형태 B)·NO_SIGNAL_TOO_EARLY
  // (아직 이른 정상 상태)·인자 형식 위반까지 **열 가지 넘는 사유**가 함께
  // 쓰는 값이라, 통째로 올리면 형태 B 와 «아직 이른 라운드»가 매 주기
  // 발화한다(= HYK-448 이 없애려던 것의 부활). 그래서 ★사유 하나
  // (CLOSURE_ORDER_UNPROVABLE)만 콕 집어 올린다 -- 아래 unconsumedSeverityOf.
  CLOSURE_ORDER_UNPROVABLE: 5,
  // ★HYK-448: 「원장이 닫은 라운드의 결과 파일이 그 뒤에 바뀌었다」.
  // ⛔SUSPECTED_UNCONSUMED «위»에 두는 것은 임의 선택이 아니다: 이 축의
  // 대표값(worst)은 하나뿐인데, 만성적으로 하나씩 떠 있는 미소비 의심이
  // 대표 자리를 차지하면 이 드문 사실이 그 뒤에 가려진다 -- 그것이 바로 이
  // 이슈가 고치려는 «늑대소년» 실패의 다른 얼굴이다. 또한 성격도 다르다:
  // 미소비는 «ORCH 가 멈췄나»(가용성)이고, 이쪽은 «이미 확정된 기록이
  // 흔들렸다»(정합성)라서 조치가 더 급하다.
  MODIFIED_AFTER_CLOSURE: 4,
});

// 이 축이 «사람을 깨울 등급»으로 보는 심각도들 -- 아래 worstWorktreePaths가
// 이름을 채우는 기준이기도 하다(둘이 어긋나면 발화는 하는데 어느 워크트리인지
// 안 실리는 구멍이 생긴다).
const UNCONSUMED_FIRING_SEVERITIES = new Set([
  UNCONSUMED_SCAN_SEVERITY.SUSPECTED_UNCONSUMED,
  UNCONSUMED_SCAN_SEVERITY.MODIFIED_AFTER_CLOSURE,
  // ★HYK-448 3R: 검토 2R P1 의 해소 지점. «순서를 증명할 수 없는
  // 종결» 이 이제 사람에게 도달한다. ⛔이것이 안전한 것은 오직
  // 상위 «지문 일치 -> 침묵» 갈래가 먼저 들어왔기 때문이다(순서 핵심).
  UNCONSUMED_SCAN_SEVERITY.CLOSURE_ORDER_UNPROVABLE,
]);

function unconsumedSeverityOf(entry) {
  if (
    entry.status === UNCONSUMED_SCAN_FAILURE.WORKTREE_LIST_FAILED ||
    entry.status === UNCONSUMED_SCAN_FAILURE.HARNESS_READ_FAILED ||
    entry.status === UNCONSUMED_WIRE_STATUS.COLLECTION_FAILED ||
    entry.status === UNCONSUMED_WIRE_STATUS.TASK_FILE_MTIME_UNAVAILABLE
  ) {
    return UNCONSUMED_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === UNCONSUMED_WIRE_STATUS.JUDGED) {
    if (entry.verdict === UNCONSUMED_VERDICT.MODIFIED_AFTER_CLOSURE) {
      return UNCONSUMED_SCAN_SEVERITY.MODIFIED_AFTER_CLOSURE;
    }
    if (entry.verdict === UNCONSUMED_VERDICT.SUSPECTED_UNCONSUMED) {
      return UNCONSUMED_SCAN_SEVERITY.SUSPECTED_UNCONSUMED;
    }
    if (entry.verdict === UNCONSUMED_VERDICT.UNDECIDABLE) {
      // ★HYK-448 3R: «UNDECIDABLE» 은 열 가지 넘는 사유가 함꿠 쓰는 값이라
      // 판정 이름만 보고 올리면 형태 B(ROUND_NOT_FINISHED)와 «아직 이른
      // 라운드»(NO_SIGNAL_TOO_EARLY)까지 매 주기 발화한다. ★그래서
      // «순서 미증명» 사유 하나만 발화 등급으로 올린다.
      return entry.reasonCode === UNCONSUMED_REASON.CLOSURE_ORDER_UNPROVABLE
        ? UNCONSUMED_SCAN_SEVERITY.CLOSURE_ORDER_UNPROVABLE
        : UNCONSUMED_SCAN_SEVERITY.UNDECIDABLE;
    }
  }
  return UNCONSUMED_SCAN_SEVERITY.NORMAL;
}

// ═══════════════════════════════════════════════════════════════════════
// ★HYK-452 -- «억제» 층. HYK-448 은 «무엇이 이상인가»(판별)를 고쳤고, 이
// 절은 «이미 사람에게 도달한 그 이상을 다시 깨울 것인가»(억제)만 다룬다.
//
// ⛔실측 문제(등재문): 09-06 23:11 «종결 후 결과 파일 수정»을 각성이
// 정확히 잡았고(진짜 양성) ORCH 가 전부 처리했는데, `mtime`(23:11)이
// 영수증(23:08)보다 «영구히» 새것이라 04:14·05:33 … 약 80분 주기로
// 같은 건이 영원히 다시 발화했다. 판정은 옳다 -- 그 파일은 정말로 종결
// 뒤에 바뀌었고 그 사실은 사라지지 않는다. 틀린 것은 «매번 다시 깨우는
// 것»이다.
//
// ★★§0.1 정합 논증 -- «ORCH 자기 신고를 근거로 삼지 마라»와 어떻게
// 양립하는가(unconsumed-core.mjs 헤더 원칙):
//   ⑴ 그 원칙이 금지하는 것은 **판정의 근거**로 «심판받는 쪽»의 자기
//      진술을 쓰는 것이다("소비했다"고 ORCH 가 스스로 적은 기록으로
//      CONSUMED 를 내는 것). ★이 절은 **판정을 한 글자도 바꾸지
//      않는다** -- verdict/reasonCode/details 는 그대로 나가고,
//      `worktrees` 전체 목록에도 그대로 남는다. 바뀌는 것은 오직
//      «대표값(worst)으로 올려 사람을 깨우는가»뿐이다.
//   ⑵ 억제의 근거는 자기 신고가 아니라 ★**감시기 자신의 발신 기억**
//      이다: "이 «관측»을 나는 이미 내보냈다". 그 기억의 열쇠는 전부
//      **관측값**(워크트리 경로·결과 파일 경로·mtime·verdict·reasonCode
//      ·종결 시각·내용 지문)이며 ⛔**누구의 주장도 들어가지 않는다.**
//      "처리됐다"는 주장을 믿는 것이 아니라 "같은 것을 또 말하지
//      않는다"일 뿐이다.
//   ⑶ 그래서 위조 이득이 없다: 열쇠의 어느 성분이든 달라지면 즉시 새
//      사건으로 발화한다. 위조로 «침묵»을 사려면 결과 파일을 종결
//      시점 상태로 되돌려야 하는데, 그건 이 축이 잡으려던 훼손 자체를
//      원상복구하는 것이다.
//   ⑷ 기억이 없거나·못 읽거나·형식이 깨지면 ★**아무것도 억제하지
//      않는다**(fail-open to noise). unconsumed-core.mjs 헤더의
//      «모르면 침묵이 아니라 종전대로 발화»를 그대로 따른다.
//
// ⚠️★**무엇을 못 보게 되는가**(억제는 본질적으로 탐지를 줄인다):
//   사람이 첫 발화를 보고 **아무것도 하지 않아도 다시 알리지 않는다.**
//   재알림(reminder)이 필요하면 그건 이 축이 아니라 별도 «미결 추적»의
//   몫이다 -- 이 조각은 그것을 만들지 않았다. 다만 사실 자체는 지워지지
//   않는다: `worktrees[]` 의 그 항목은 verdict 를 그대로 달고 있고,
//   억제된 건수·경로는 `suppressedCount`/`suppressedWorktreePaths` 로
//   같은 출력에 실린다(= «기록은 남기고 깨우지만 않는다»).
//
// ⛔선택지 ⓑ(재발화하되 «N회째·최초 M시각»을 문면에 싣기)를 고르지
//   않은 이유: 그건 **소음의 크기를 그대로 두고 이름표만 붙인다.** 이
//   실패의 해악은 «사람이 구별을 못 해서»가 아니라 «80분마다 깨워서
//   각성 자체가 무시되기 시작하는 것»(늑대소년)이다. 이름표는 깨우는
//   횟수를 하나도 줄이지 않는다. ⇒ ⓐ 를 고르되, ⓑ 의 값싼 이점은
//   버리지 않는다: 억제된 것도 «몇 건이 조용히 서 있는지»가 위 두
//   필드로 남는다.
// ═══════════════════════════════════════════════════════════════════════

// 관측 지문 -- ⛔전부 «관측된 값»이고 누구의 자기 신고도 들어가지 않는다.
// 하나라도 달라지면 다른 열쇠가 되어 즉시 새 사건으로 발화한다.
// 판정 불가(형태가 어긋남)면 null -- 열쇠가 없으면 억제 대상이 아니다
// (= 발화한다, fail-open).
const noticeText = (v) => (typeof v === "string" ? v : "");
const noticeNum = (v) => (typeof v === "number" ? String(v) : "");
const noticeObj = (v) => (v && typeof v === "object" ? v : {});

export function unconsumedNoticeKeyOf(entry) {
  const worktreePath = noticeText(noticeObj(entry).worktreePath);
  if (worktreePath.length === 0) return null;
  const details = noticeObj(noticeObj(entry).details);
  const resultFile = noticeObj(noticeObj(entry).resultFile);
  return [
    worktreePath,
    noticeText(resultFile.path),
    noticeNum(resultFile.mtimeMs),
    noticeText(entry.verdict),
    noticeText(entry.reasonCode),
    noticeNum(details.closedAtMs),
    noticeText(details.currentFingerprint),
  ].join("|");
}

// 감시기 자신의 «발신 기억»을 정규화한다. ⛔배열이 아니거나 원소가
// 문자열이 아니면 그 원소를 버린다 -- 손상된 기억으로 «침묵»을 만들지
// 않는다(위 ⑷).
function normalizeNoticeMemory(previouslyNoticed) {
  if (!Array.isArray(previouslyNoticed)) return null;
  return new Set(
    previouslyNoticed.filter((k) => typeof k === "string" && k.length > 0),
  );
}

// decideUnconsumedFiring({entries, previouslyNoticed}) -- 순수 함수.
// entries = «깨울 등급»으로 판정된 항목들(호출자가 걸러 준다).
// previouslyNoticed = 지난 실행에서 내보낸 열쇠 목록(없으면 null/undefined).
// ⇒ {firing, suppressed, nextNoticed}
//   firing     = 이번에 사람에게 도달해야 하는 항목(새것 또는 달라진 것)
//   suppressed = 열쇠가 같아 이미 도달한 항목(기록은 남고 깨우지 않는다)
//   nextNoticed= 다음 실행에 넘길 기억 = ★«지금 서 있는» 발화 등급 항목의
//                열쇠 전부. 사라졌다가 다시 나타난 사실은 그 사이에 기억이
//                지워지므로 **다시 발화한다**(무한 침묵이 생기지 않는다).
export function decideUnconsumedFiring({ entries, previouslyNoticed }) {
  const list = Array.isArray(entries) ? entries : [];
  const memory = normalizeNoticeMemory(previouslyNoticed);
  const firing = [];
  const suppressed = [];
  const nextNoticed = [];
  for (const entry of list) {
    const key = unconsumedNoticeKeyOf(entry);
    if (key !== null) nextNoticed.push(key);
    // 기억이 없으면(=억제 꺼짐) 무엇도 억제하지 않는다.
    if (memory !== null && key !== null && memory.has(key)) {
      suppressed.push(entry);
      continue;
    }
    firing.push(entry);
  }
  return { firing, suppressed, nextNoticed };
}

// selectFiringWorst({worktrees, previouslyNoticed}) -- ★HYK-452 결선 지점.
// 판정된 워크트리 목록에서 «이번에 사람을 깨울 대표값»을 고른다.
// ⛔억제된 항목의 verdict 는 손대지 않는다 -- «대표로 올려 깨우는
// 자리»에서만 NORMAL 로 본다(그 항목은 worktrees[] 에 원래 판정 그대로
// 남아 있고, 억제 사실은 suppressedCount/suppressedWorktreePaths 로 같은
// 출력에 실린다). previouslyNoticed 를 주지 않는 호출자는 이 라운드 전과
// **바이트 단위로 같은 결과**를 받는다(억제 0).
export function selectFiringWorst({ worktrees, previouslyNoticed }) {
  const list = Array.isArray(worktrees) ? worktrees : [];
  const { suppressed, nextNoticed } = decideUnconsumedFiring({
    entries: list.filter((w) =>
      UNCONSUMED_FIRING_SEVERITIES.has(unconsumedSeverityOf(w)),
    ),
    previouslyNoticed,
  });
  const suppressedSet = new Set(suppressed);
  const firingSeverityOf = (w) =>
    suppressedSet.has(w)
      ? UNCONSUMED_SCAN_SEVERITY.NORMAL
      : unconsumedSeverityOf(w);
  const worstSeverity = list.reduce(
    (acc, w) => Math.max(acc, firingSeverityOf(w)),
    UNCONSUMED_SCAN_SEVERITY.NORMAL,
  );
  return {
    worstSeverity,
    worstEntries: list.filter((w) => firingSeverityOf(w) === worstSeverity),
    suppressed,
    nextNoticed,
  };
}

// judgeUnconsumedAcrossWorktrees({repoRoot, now}, opts) -- 다른 세 축과
// 대칭(워크트리 전부 열거 후 각각 개별 판정, 가장 나쁜 항목을 대표값으로
// 상위에 싣고 전체 목록·건수도 함께 낸다). 새 워크트리 열거 로직을 만들지
// 않고 gap#78의 `collectGitWorktrees`를 그대로 재사용한다.
export function judgeUnconsumedAcrossWorktrees({ repoRoot, now }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: UNCONSUMED_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeUnconsumedForWorktree(wt, now, opts),
  );
  const { worstSeverity, worstEntries, suppressed, nextNoticed } =
    selectFiringWorst({
      worktrees,
      previouslyNoticed: opts.previouslyNoticedUnconsumed,
    });
  const worst = worstEntries[0] ?? null;
  // HYK-328-receipt-name-1 (coder-task.md §3) -- worstCount가 1보다 클 수
  // 있는데(오늘 실측: 2) `worktreePath`(위)는 그 중 첫 번째 하나만 담아
  // "어느 워크트리들이 전부 미소비 의심인지"를 사람이 정황으로 추측해야
  // 했다. worstEntries는 이미 이 함수 안에서 계산돼 있으므로(신규 발명이
  // 아니다) 그 전부의 워크트리 경로를 별도 필드로 얹는다. suspected 등급이
  // 아닐 때(NORMAL/UNDECIDABLE/COLLECTION_FAILURE)는 빈 배열 -- "미소비
  // 의심 워크트리 이름"이라는 이 필드의 의미상 그 등급에서 채울 이름이
  // 없다(watch-run.mjs 쪽 시험 요구사항 "CONSUMED일 때도 필드는 존재하되
  // 값은 비어 있다"와 합치).
  // ★HYK-448: 기준을 «SUSPECTED 일 때만»에서 «깨울 등급이면»으로 넓힌다 --
  // 새 축도 발화 등급이므로, 안 넓히면 발화는 하는데 어느 워크트리인지가
  // 빈 배열로 나가는 구멍이 생긴다(위 UNCONSUMED_FIRING_SEVERITIES 참조).
  const worstWorktreePaths = UNCONSUMED_FIRING_SEVERITIES.has(worstSeverity)
    ? worstEntries
        .map((w) => w.worktreePath)
        .filter((p) => typeof p === "string" && p.length > 0)
    : [];
  return {
    status: worst ? worst.status : UNCONSUMED_WIRE_STATUS.NOT_APPLICABLE,
    verdict: worst ? worst.verdict : undefined,
    reasonCode: worst ? worst.reasonCode : undefined,
    details: worst ? worst.details : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    // HYK-265-observe-split-1 (coder-task.md §3-1 항2): 이 축은
    // observationReason이 없고(judgeUnconsumedForRepo 참조) reason(자유
    // 텍스트, 예: "unconsumed: git log failed")만 만든다 -- 있는 그대로
    // 위로 올린다.
    reason: worst ? worst.reason : undefined,
    // HYK-328-receipt-name-1: worst 등급 워크트리 "전부"의 경로(위 주석
    // 참조) -- worktreePath(첫 번째만)와 달리 worstCount 전부를 담는다.
    worstWorktreePaths,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
    // ★HYK-452: «깨우지 않았다»는 것을 «없었다»로 만들지 않기 위한 기록.
    // 억제가 꺼져 있으면(기억 미제공) 둘 다 0/빈 배열이다.
    suppressedCount: suppressed.length,
    suppressedWorktreePaths: suppressed
      .map((w) => w.worktreePath)
      .filter((p) => typeof p === "string" && p.length > 0),
    // 다음 실행에 넘길 발신 기억(호출자가 저장한다 -- 이 함수는 쓰지 않는다).
    noticeFingerprints: nextNoticed,
  };
}

// ---- HYK-185-unconsumed-3 §R3-1(B) -- 헤더-실물 시각 어긋남(위조/오기)
// 탐지, 소비 판정과 완전히 분리 ----
//
// ⛔이 함수는 `judgeUnconsumedForRepo`/`buildUnconsumedSignals`/
// `judgeUnconsumedAcrossWorktrees` 어디에서도 호출되지 않는다 -- 소비
// 판정에 어떤 경로로도 기여하지 않는다(한용 명시). 헤더가 있는 task
// 파일만 대조 대상이 될 수 있으므로(헤더가 없으면 대조할 것이 없다,
// gap 등재 참조) 헤더를 여전히 담는 `collectDroppedTaskFileEvidence`를
// 그대로 재사용한다 -- 이 재사용은 다른 세 축의 동작을 하나도 바꾸지
// 않는다(그 함수 자신은 이 라운드에 손대지 않았다).
export function scanHeaderTimeProjection(repoRoot, opts = {}) {
  const evidence = collectDroppedTaskFileEvidence(repoRoot, {
    readdirFn: opts.harnessReaddirFn,
  });
  if (evidence.failed) {
    return { ok: false, reason: "HARNESS_READ_FAILED", items: [] };
  }
  const items = evidence.items
    .filter(
      (item) =>
        item &&
        typeof item.droppedAtMs === "number" &&
        Number.isFinite(item.droppedAtMs),
    )
    .map((item) => {
      const judged = judgeHeaderTimeProjection({
        headerFloorMs: item.droppedAtMs,
        taskFileMtimeMs: item.taskFileMtimeMs,
      });
      return { path: item.path, ...judged };
    });
  return { ok: true, items };
}

// ---- HYK-173-push-wire (coder-task.md §5) -- «워커 escalation 인박스
// 구독» 축 ----
//
// §6 사각을 정직하게 박아라(coder-task.md §6, 문구 그대로 코드 헤더에):
//
// 이 축이 잡는 것은 **워커가 살아서 통제된 중단 신호를 보낸 경우뿐**이다.
// ⓐ배달 레코드 미생성(`injected=true`인데 `dispatch-show`가
// `dispatch:null`) ⓑ침묵 정지·crash·kill ⓒrate-limit는 이 축의 관측
// 밖이며(`PUSH_UNOBSERVABLE`), ⓐ는 배달 사후검증(별건), ⓑⓒ는
// pull(HYK-171) 몫이다. 이 조각 병합으로 HYK-173의 요구(«어떤 사유로든
// 멈추면 반드시 전달»)가 충족됐다고 주장하지 않는다.
//
// 그리고(PM 축 7-3·S5): 감시 통지는 «아직 아무도 안 봤다»가 아니라
// «아직 안 봤을 수 있다»다 -- ORCH 세션이 일반 check로 소비하면 감시의
// peek에서 사라지고, peek은 처리 여부를 모른다.
//
// push 채널은 **어댑터 B(Orca) 전용 보강**이다. 어댑터·엔진 무관 기저는
// **결과 파일 표지**(BLOCKED/NEEDS_INPUT, `watch-result.mjs`)이며
// **어댑터 A에서 이 축은 존재하지 않는다.** 이 축의 존재로 «무인 정지
// 전달이 완결됐다»고 주장하지 않는다.
//
// ---- §5-B: handle을 박지 마라 ----
// coordinatorHandle을 설정 파일·환경변수에 저장하지 않는다. 매 실행
// `terminal list`를 조회해 "이 저장소의 메인 워크트리(MAIN_REPO_PATH,
// ORCH 자신이 앉는 자리)"라는 안정 키에서 handle을 새로 해석하고, 그
// 해석 자체가 "지금 이 순간의 살아 있는 좌석 목록"과의 대조다(목록에
// 없으면 애초에 후보가 안 나온다 -- 후보 0개/2개+는 실패로 표면화하지,
// "조용한 count:0"으로 새지 않는다, S3 비타협).
export const ESCALATION_WIRE_STATUS = Object.freeze({
  OK: "ESCALATION_OK",
  COLLECTION_FAILED: "ESCALATION_COLLECTION_FAILED",
});

function canonicalizeWorktreePath(rawPath) {
  const normalized = normalizeAbsolute(rawPath).toLowerCase();
  return /^[a-z]:\/$/.test(normalized)
    ? normalized
    : normalized.replace(/\/+$/, "");
}

// 안정 키 = MAIN_REPO_PATH(ORCH 자신의 워크트리, 코드 상수 -- 저장 상태
// 아님). 후보 0개/2개+는 거부(resolveSeatHandle A-1과 동일 원칙 재사용,
// 자동 선택 금지).
function resolveCoordinatorHandle(opts) {
  const execFn =
    typeof opts.execFn === "function" ? opts.execFn : createOrcaExecFn();
  let response;
  try {
    response = execFn(buildTerminalListCommand());
  } catch (err) {
    return {
      ok: false,
      reason: `orch-stall-detect: coordinator handle resolve -- terminal list query threw (${err && err.message ? err.message : String(err)})`,
    };
  }
  const list = parseTerminalList(response);
  if (!list) {
    return {
      ok: false,
      reason:
        "orch-stall-detect: coordinator handle resolve -- terminal list response missing/invalid result.terminals",
    };
  }
  const target = canonicalizeWorktreePath(MAIN_REPO_PATH);
  const candidates = list.filter(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      typeof entry.handle === "string" &&
      entry.handle.length > 0 &&
      !isOrphanSeat({ worktreePath: entry.worktreePath }) &&
      canonicalizeWorktreePath(entry.worktreePath) === target,
  );
  if (candidates.length !== 1) {
    return {
      ok: false,
      reason: `orch-stall-detect: coordinator handle resolve -- expected exactly 1 seat at MAIN_REPO_PATH, found ${candidates.length} (S3 비타협: 낡은 handle을 '조용한 0건'으로 통과시키지 않는다)`,
    };
  }
  return { ok: true, handle: candidates[0].handle };
}

// §5-A: collectCompletionSignals(orca-adapter.mjs)의 advisory-only 실패
// 삼킴 계약(ok:true/signals:[]/note)을 재사용하지 않는다 -- argv 조립
// (buildNonBlockingCheckCommand)만 재사용하고, 실패는 이 함수 자신이
// ok:false로 표면화한다.
function peekEscalationMessages(handle, opts) {
  const execFn =
    typeof opts.execFn === "function" ? opts.execFn : createOrcaExecFn();
  let response;
  try {
    response = execFn(buildNonBlockingCheckCommand(handle));
  } catch (err) {
    return {
      ok: false,
      reason: `orch-stall-detect: escalation peek threw (${err && err.message ? err.message : String(err)})`,
    };
  }
  if (!response || typeof response !== "object" || response.ok !== true) {
    return {
      ok: false,
      reason: "orch-stall-detect: escalation peek did not return ok:true",
    };
  }
  const messages = Array.isArray(response.result?.messages)
    ? response.result.messages
    : null;
  if (!messages) {
    return {
      ok: false,
      reason:
        "orch-stall-detect: escalation peek response missing/invalid result.messages",
    };
  }
  return { ok: true, messages };
}

// S1 실측 payload shape: JSON 문자열 {"taskId":…,"dispatchId":…}. 파싱
// 불가/필드 결손은 그 메시지를 스코프에 못 묶는다는 뜻이라 조용히
// 건너뛴다(이 조각의 정직 한계 -- payload가 계약을 어기면 그 메시지
// 하나는 관측 밖이 된다, fabricate하지 않는다).
function parseEscalationScope(message) {
  if (!message || typeof message.payload !== "string") return null;
  let parsed;
  try {
    parsed = JSON.parse(message.payload);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof parsed.taskId !== "string" ||
    typeof parsed.dispatchId !== "string"
  ) {
    return null;
  }
  return { taskId: parsed.taskId, dispatchId: parsed.dispatchId };
}

function scopeGroupKey(scope) {
  return `${scope.taskId} ${scope.dispatchId}`;
}

// S1 실측 안정 식별자 -- sequence(단조 증가)를 우선하고 없으면 id를
// 쓴다. dedupe(§5-D, watch-run.mjs가 shouldNotify로 실호출)의 재료가
// 되는 값이라 여기서 확정해 축 결과에 실어 보낸다.
function pickTransitionId(messages) {
  let best = null;
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    if (typeof m.sequence === "number") {
      if (
        !best ||
        (typeof best.sequence === "number" && m.sequence > best.sequence)
      ) {
        best = m;
      }
    } else if (!best) {
      best = m;
    }
  }
  if (!best) return null;
  if (typeof best.sequence === "number") return String(best.sequence);
  if (typeof best.id === "string") return best.id;
  return null;
}

// §5-C 승격 기준 1~4(coder-task.md 문구 그대로) 이 함수 하나에 전부
// 반영: reduceCoordinatorState -> shouldWakeHuman을 "실제로" 부른다.
// ★4항: 이 감시기는 reason 문자열을 해석해 자동 분류하지 않는다 --
// escalation 메시지가 요구하는 사람 게이트가 정확히 무엇인지는 이 축이
// 판단할 수 없으므로(자기 신고 계열 금지), 모든 scoped escalation을
// «분류 불가 → 게이트7(상신 답변)로 승격»(3항)으로 취급해
// isHumanGateNeedsInput을 무조건 true로 준다 -- 이는 "미분류는 전부
// wake로 접는다"(4항, 과소통지보다 과대통지)를 코드로 고정한 것이다.
function judgeScopeGroup(scope, messages, now) {
  const reduced = reduceCoordinatorState({
    scope,
    events: {
      orchestrationMessages: messages.map((m) => ({
        type: "escalation",
        taskId: scope.taskId,
        dispatchId: scope.dispatchId,
        ...(m && typeof m === "object" ? m : {}),
      })),
    },
  });
  const isHumanGateNeedsInput = true;
  const wakeHuman = shouldWakeHuman(reduced.state, isHumanGateNeedsInput);
  const latest = messages[messages.length - 1];
  return {
    scope,
    state: reduced.state,
    dedupeKey: reduced.dedupeKey,
    transitionId: pickTransitionId(messages),
    wakeHuman,
    // 관측 시각(watch-run.mjs 회차의 now) -- 순수 참고용, 판정에는 쓰지
    // 않는다(reduceCoordinatorState 입력에 넣지 않음: 그 함수의 events
    // 계약에 시각 필드가 없다).
    observedAtMs: typeof now === "number" ? now : null,
    sampleSubject:
      latest && typeof latest.subject === "string" ? latest.subject : null,
    sampleBody: latest && typeof latest.body === "string" ? latest.body : null,
  };
}

// 우선순위: HUMAN_WAKE_STATES(SUPERVISOR_FAULT/INCONSISTENT/SILENT_STALL)
// > NEEDS_INPUT. 이 축이 실제로 만들어내는 wake 상태는 이 조합뿐이다
// (아래 judgeEscalationForRepo 참조 -- 수집 실패 경로는 항상
// SUPERVISOR_FAULT, 살아있는 escalation 메시지는 항상 NEEDS_INPUT).
const STATE_PRIORITY = [
  COORD_STATE.SUPERVISOR_FAULT,
  COORD_STATE.INCONSISTENT,
  COORD_STATE.SILENT_STALL,
  COORD_STATE.NEEDS_INPUT,
];

function pickWorstState(wakeScopes) {
  for (const s of STATE_PRIORITY) {
    if (wakeScopes.some((w) => w.state === s)) return s;
  }
  return wakeScopes.length > 0 ? wakeScopes[0].state : null;
}

// judgeEscalationForRepo({repoRoot, now}, opts) -- 이 저장소의 coordinator
// (ORCH 자신) 인박스를 peek해 escalation 메시지를 스코프(taskId/
// dispatchId)별로 묶고, 각 스코프를 escalation-state.mjs의 판단층에
// 넘겨 wake 여부를 얻는다. 반환 shape은 기존 4축과 같은 4필드 관례
// (status/verdict/worstCount/totalWorktrees)를 따르되, worstCount는
// "가장 나쁜 등급의 워크트리 수"가 아니라 "wake-worthy한 스코프 수"다
// (이 축에는 워크트리 스캔 개념이 없다 -- 인박스는 저장소당 1개뿐이고
// 워커별로 여러 개가 아니다. §5 판단: 필드 이름은 axisLogSegment의
// 기존 관례[prefix_worktrees]를 그대로 재사용하되 의미는 "관측된 스코프
// 수"로 재정의한다 -- cap 축이 이미 같은 형태의 선례다,
// reach-report-core.mjs AXES 주석 참조).
// ★repoRoot를 받지 않는다(호출부 시그니처는 다른 4축과 맞추려고
// {repoRoot, now}를 그대로 넘기지만, 이 축은 쓰지 않는다) -- coordinator
// 정체성은 저장소 경로가 아니라 MAIN_REPO_PATH(ORCH 자신이 앉는 고정
// 자리) 하나로 정해지므로 --repo-root가 무엇이든 같은 인박스를 본다
// (인박스는 저장소당이 아니라 ORCH 세션당 1개).
export function judgeEscalationForRepo({ now } = {}, opts = {}) {
  const handleResult = resolveCoordinatorHandle(opts);
  if (!handleResult.ok) {
    const failState = reduceCoordinatorState({
      scope: {},
      events: { supervisorFault: true },
    });
    return {
      status: ESCALATION_WIRE_STATUS.COLLECTION_FAILED,
      verdict: failState.state,
      reason: handleResult.reason,
      worstCount: 0,
      totalWorktrees: 0,
      scopes: [],
    };
  }
  const peeked = peekEscalationMessages(handleResult.handle, opts);
  if (!peeked.ok) {
    const failState = reduceCoordinatorState({
      scope: {},
      events: { supervisorFault: true },
    });
    return {
      status: ESCALATION_WIRE_STATUS.COLLECTION_FAILED,
      verdict: failState.state,
      reason: peeked.reason,
      worstCount: 0,
      totalWorktrees: 0,
      scopes: [],
    };
  }
  const escalationMsgs = peeked.messages.filter(
    (m) => m && typeof m === "object" && m.type === "escalation",
  );
  const groups = new Map();
  for (const m of escalationMsgs) {
    const scope = parseEscalationScope(m);
    if (!scope) continue;
    const key = scopeGroupKey(scope);
    if (!groups.has(key)) groups.set(key, { scope, messages: [] });
    groups.get(key).messages.push(m);
  }
  const scopes = Array.from(groups.values()).map(({ scope, messages }) =>
    judgeScopeGroup(scope, messages, now),
  );
  const wakeScopes = scopes.filter((s) => s.wakeHuman);
  return {
    status: ESCALATION_WIRE_STATUS.OK,
    verdict: wakeScopes.length > 0 ? pickWorstState(wakeScopes) : null,
    worstCount: wakeScopes.length,
    totalWorktrees: scopes.length,
    scopes,
  };
}

// ---- HYK-212-postcheck-1 (coder-task.md §2 설계 -- ⓐ+ⓑ 결합) --
// «배달 직후 재조회 사후검증»의 감시 시점 결선 ----
//
// 실제 재조회(dispatch-show)는 배달 시점(orca-adapter.mjs
// deliverToClaudeSeat, runDispatchPostcheck)에서 이미 끝나 있다 -- 그
// 시점에만 "이 배달에 쓰인 orca task id"와 "injected:true 자기신고"가
// 함께 있기 때문이다(watch 시점 .harness/*-task.md에는 harness 라벨만
// 있고 orca task id가 없어 재구성 불가). 이 축은 그래서 orca를 **다시
// 부르지 않는다**(이 파일 자신의 §2-3 부작용 0/G9 계약과 합치) --
// 배달이 워크트리에 남긴 영수증(`.harness/dispatch-postcheck.json`)을
// 읽기만 한다.
//
// 영수증이 RECORD_MISSING을 담고 있다는 것은 배달 시점에 이미 재조회로
// 확인된 사실이다(자기신고가 아니라 dispatch-show 재조회 결과) --
// 이 축은 그 사실을 조용히 UNDECIDABLE로 접지 않고 그대로 표면화해
// AXES(reach-report-core.mjs)에 태운다(§2 요구: 탐지는 배달 시점에서,
// 사람 도달은 이미 있는 AXES 등록형 파이프라인 재사용).
export const DISPATCH_POSTCHECK_WIRE_STATUS = Object.freeze({
  NOT_APPLICABLE: "NOT_APPLICABLE",
  JUDGED: "JUDGED",
  // 배달 시점 재조회 자체가 실패(execFn threw/NOT_OK/FIELDS_INCOMPLETE) --
  // §3-3: 이 상태는 절대 RECORD_MISSING(verdict)으로 접지 않는다.
  QUERY_FAILED: "DISPATCH_POSTCHECK_QUERY_FAILED",
});

export const DISPATCH_POSTCHECK_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "DISPATCH_POSTCHECK_SCAN_WORKTREE_LIST_FAILED",
  RECEIPT_READ_FAILED: "DISPATCH_POSTCHECK_SCAN_RECEIPT_READ_FAILED",
});

function isPlainObjectLocal(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// 영수증 파일이 없는 것(ENOENT)은 정상이다(claude 엔진이 injected:true를
// 자기신고한 배달이 아직 없었다는 뜻) -- 그 외 읽기/파싱 실패는
// RECEIPT_READ_FAILED로 표면화한다(§2-3 "판정 불가를 조용함으로 접지
// 않는다"와 같은 원칙, collectDroppedTaskFileEvidence와 대칭).
function readDispatchPostcheckReceipt(worktreePath, opts) {
  const readFn =
    typeof opts.postcheckReadFn === "function"
      ? opts.postcheckReadFn
      : readFileSync;
  const receiptPath = path.join(
    worktreePath,
    ".harness",
    "dispatch-postcheck.json",
  );
  let text;
  try {
    text = readFn(receiptPath, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { present: false, failed: false };
    }
    return { present: false, failed: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { present: false, failed: true };
  }
  if (!isPlainObjectLocal(parsed) || typeof parsed.status !== "string") {
    return { present: false, failed: true };
  }
  return { present: true, failed: false, receipt: parsed };
}

function judgeDispatchPostcheckForWorktree(worktreePath, opts) {
  const evidence = readDispatchPostcheckReceipt(worktreePath, opts);
  if (evidence.failed) {
    return {
      worktreePath,
      status: DISPATCH_POSTCHECK_SCAN_FAILURE.RECEIPT_READ_FAILED,
    };
  }
  if (!evidence.present) {
    return {
      worktreePath,
      status: DISPATCH_POSTCHECK_WIRE_STATUS.NOT_APPLICABLE,
    };
  }
  const r = evidence.receipt;
  const runtimeTaskId =
    typeof r.runtimeTaskId === "string" ? r.runtimeTaskId : null;
  const harnessTaskId =
    typeof r.harnessTaskId === "string" ? r.harnessTaskId : null;
  const reasonCode = typeof r.reasonCode === "string" ? r.reasonCode : null;
  if (r.status === "QUERY_FAILED") {
    return {
      worktreePath,
      status: DISPATCH_POSTCHECK_WIRE_STATUS.QUERY_FAILED,
      reasonCode,
      runtimeTaskId,
      harnessTaskId,
    };
  }
  return {
    worktreePath,
    status: DISPATCH_POSTCHECK_WIRE_STATUS.JUDGED,
    verdict: typeof r.verdict === "string" ? r.verdict : null,
    reasonCode,
    runtimeTaskId,
    harnessTaskId,
  };
}

export const DISPATCH_POSTCHECK_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // NOT_APPLICABLE / JUDGED+CONFIRMED
  QUERY_FAILURE: 1, // JUDGED이지만 영수증 자체가 QUERY_FAILED(배달 시점 재조회 실패)
  COLLECTION_FAILURE: 2, // 워크트리 열거 실패 / 영수증 파일 손상
  RECORD_MISSING: 3, // 가장 나쁨 -- 확인된 경보
});

function dispatchPostcheckSeverityOf(entry) {
  if (
    entry.status === DISPATCH_POSTCHECK_SCAN_FAILURE.WORKTREE_LIST_FAILED ||
    entry.status === DISPATCH_POSTCHECK_SCAN_FAILURE.RECEIPT_READ_FAILED
  ) {
    return DISPATCH_POSTCHECK_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === DISPATCH_POSTCHECK_WIRE_STATUS.QUERY_FAILED) {
    return DISPATCH_POSTCHECK_SCAN_SEVERITY.QUERY_FAILURE;
  }
  if (
    entry.status === DISPATCH_POSTCHECK_WIRE_STATUS.JUDGED &&
    entry.verdict === "RECORD_MISSING"
  ) {
    return DISPATCH_POSTCHECK_SCAN_SEVERITY.RECORD_MISSING;
  }
  return DISPATCH_POSTCHECK_SCAN_SEVERITY.NORMAL;
}

// judgeDispatchPostcheckAcrossWorktrees({repoRoot}, opts) -- seat-liveness/
// dispatch-start 두 축과 대칭 구조(워크트리 전부 열거 -> 각각 개별 판정
// -> 가장 나쁜 항목을 대표값으로 상위에 싣는다), 단 이 축은 좌석 관측이
// 아니라 배달이 이미 남긴 영수증 파일만 읽으므로 opts.execFn을 쓰지
// 않는다(orca 재호출 0).
export function judgeDispatchPostcheckAcrossWorktrees({ repoRoot }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: DISPATCH_POSTCHECK_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeDispatchPostcheckForWorktree(wt, opts),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, dispatchPostcheckSeverityOf(w)),
    DISPATCH_POSTCHECK_SCAN_SEVERITY.NORMAL,
  );
  const worstEntries = worktrees.filter(
    (w) => dispatchPostcheckSeverityOf(w) === worstSeverity,
  );
  const worst = worstEntries[0] ?? null;
  return {
    status: worst
      ? worst.status
      : DISPATCH_POSTCHECK_WIRE_STATUS.NOT_APPLICABLE,
    verdict: worst ? worst.verdict : undefined,
    reasonCode: worst ? worst.reasonCode : undefined,
    runtimeTaskId: worst ? worst.runtimeTaskId : undefined,
    harnessTaskId: worst ? worst.harnessTaskId : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
  };
}

// ---- HYK-239-chain-wire-2 (coder-task.md §1) -- «원장 해시체인 위조
// 탐지» 축의 감시 시점 결선(push 도달 경로) ----
//
// 검토 1R 반려: 1R이 만든 배달 차단(dispatch-gate-decision.mjs)은 사람이
// 다음 CODER 배달을 시도할 때만 발동한다 -- 사람이 아무 명령도 치지
// 않아도 위조를 알게 되는 경로가 아니었다. 이 축은 HYK-212-postcheck-1
// (바로 위 블록)과 완전히 같은 형태로 그 경로를 만든다: 감시 사이클이
// 매 tick마다 이 축을 "무조건" 재조회하므로, 배달이 한 건도 없어도
// 위조가 있으면 다음 tick에 표면화된다.
//
// ★scripts/check/**는 이 저장소의 무접촉 범위다(바로 위 §2 §1-3 주석과
// 동일 원칙 -- collectResultFileCompletion 헤더가 이미 "scripts/check/**
// 는 무접촉 범위라 그 파일을 import하지 않는다"고 선언한 그 경계). 그래서
// 이 축은 scripts/check/reject-streak-chain.mjs나 reject-streak.mjs의
// 함수를 import하지 않는다 -- 대신 dispatch-gate-decision.mjs가 이미
// reject-streak.mjs의 gate/diagnostic-gate CLI를 다루는 것과 동일한
// 방식으로, 각 워크트리 "자기 자신의" reject-streak-chain.mjs CLI를
// `verify-all` 서브커맨드로 스폰한다(정본 판정 로직 재구현 0 -- 이미
// 검토가 load-bearing으로 확인한 checkAppendOnlyAll을 그대로 호출).
// 워크트리마다 자기 자신의 스크립트를 부르는 이유: 워크트리가 서로 다른
// 브랜치일 수 있어(dispatch-gate-decision.mjs의 REJECT_STREAK_PATH가
// import.meta.url 기준으로 "자기 워크트리"를 쓰는 것과 동일 이유), 그
// 워크트리에 실제로 체크아웃된 버전의 판정 로직으로 그 워크트리 자신의
// 원장을 재는 것이 옳다.
export const CHAIN_WIRE_STATUS = Object.freeze({
  JUDGED: "JUDGED",
  // reject-streak-chain.mjs verify-all 자신이 UNJUDGABLE(원장/사이드카
  // 판독 불가)로 fail-open했거나, 스폰/파싱 자체가 실패한 경우. §1-5
  // 요구대로 "판정 불가"를 "정상"(CLEAN)으로도 "위조"(TAMPER_DETECTED)로도
  // 접지 않는다 -- 별도 상태.
  QUERY_FAILED: "CHAIN_QUERY_FAILED",
});

export const CHAIN_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "CHAIN_SCAN_WORKTREE_LIST_FAILED",
});

export const CHAIN_VERDICT = Object.freeze({
  CLEAN: "CLEAN",
  TAMPER_DETECTED: "TAMPER_DETECTED",
});

// runChainVerifyAll에서 분리(§6 eslint max-complexity 상한 준수) --
// execFileSync가 던지는 에러 객체를 이 함수의 결과 shape로 옮겨 적을
// 뿐, 판정 로직은 없다.
function chainVerifyErrorToResult(err) {
  const status = err && err.status !== undefined ? err.status : null;
  const stdout = err && err.stdout ? String(err.stdout) : "";
  const stderrText = err && err.stderr ? String(err.stderr) : "";
  const fallbackText = String(err?.message ?? err ?? "");
  return {
    exitCode: status,
    stdout,
    stderr: stderrText || fallbackText,
  };
}

function runChainVerifyAll(worktreePath, opts) {
  const execFn =
    typeof opts.chainExecFn === "function" ? opts.chainExecFn : execFileSync;
  const scriptPath = path.join(
    worktreePath,
    "scripts",
    "check",
    "reject-streak-chain.mjs",
  );
  const ledgerPath = path.join(worktreePath, ".harness", "reject-streak.json");
  const chainPath = path.join(
    worktreePath,
    ".harness",
    "reject-streak-chain.json",
  );
  try {
    const stdout = execFn(
      "node",
      [scriptPath, "verify-all", "--ledger", ledgerPath, "--chain", chainPath],
      { encoding: "utf8" },
    );
    return { exitCode: 0, stdout: String(stdout ?? "") };
  } catch (err) {
    return chainVerifyErrorToResult(err);
  }
}

// verify-all의 exit 2 stdout은 `  BLOCK <issueId> -- <reason>` 줄을
// 최소 1개 담는다(reject-streak-chain.mjs 자신의 CLI 포맷, 이 파일이
// 재구현하지 않고 그대로 파싱만 한다).
const CHAIN_BLOCK_LINE_RE = /^\s*BLOCK\s+(\S+)\s+--\s+(.*)$/m;

function extractTamperDetail(stdout) {
  const m = CHAIN_BLOCK_LINE_RE.exec(stdout ?? "");
  return m
    ? { issueId: m[1], reason: m[2].trim() }
    : { issueId: null, reason: null };
}

function firstLine(text) {
  const t = String(text ?? "").trim();
  const nl = t.indexOf("\n");
  return nl === -1 ? t : t.slice(0, nl);
}

function judgeChainIntegrityForWorktree(worktreePath, opts) {
  const r = runChainVerifyAll(worktreePath, opts);
  if (r.exitCode === 2) {
    const { issueId, reason } = extractTamperDetail(r.stdout);
    return {
      worktreePath,
      status: CHAIN_WIRE_STATUS.JUDGED,
      verdict: CHAIN_VERDICT.TAMPER_DETECTED,
      issueId,
      reason,
    };
  }
  if (r.exitCode === 0) {
    if (r.stdout.includes("UNJUDGABLE")) {
      return {
        worktreePath,
        status: CHAIN_WIRE_STATUS.QUERY_FAILED,
        reason: firstLine(r.stdout),
      };
    }
    return {
      worktreePath,
      status: CHAIN_WIRE_STATUS.JUDGED,
      verdict: CHAIN_VERDICT.CLEAN,
    };
  }
  return {
    worktreePath,
    status: CHAIN_WIRE_STATUS.QUERY_FAILED,
    reason: firstLine(r.stderr || r.stdout || `exit=${String(r.exitCode)}`),
  };
}

export const CHAIN_SCAN_SEVERITY = Object.freeze({
  NORMAL: 0, // JUDGED+CLEAN
  QUERY_FAILURE: 1, // 판정 불가(원장/사이드카 판독 실패, 스폰 실패)
  COLLECTION_FAILURE: 2, // 워크트리 열거 실패
  TAMPER_DETECTED: 3, // 가장 나쁨 -- 위조 확인
});

function chainSeverityOf(entry) {
  if (entry.status === CHAIN_SCAN_FAILURE.WORKTREE_LIST_FAILED) {
    return CHAIN_SCAN_SEVERITY.COLLECTION_FAILURE;
  }
  if (entry.status === CHAIN_WIRE_STATUS.QUERY_FAILED) {
    return CHAIN_SCAN_SEVERITY.QUERY_FAILURE;
  }
  if (
    entry.status === CHAIN_WIRE_STATUS.JUDGED &&
    entry.verdict === CHAIN_VERDICT.TAMPER_DETECTED
  ) {
    return CHAIN_SCAN_SEVERITY.TAMPER_DETECTED;
  }
  return CHAIN_SCAN_SEVERITY.NORMAL;
}

// judgeChainIntegrityAcrossWorktrees({repoRoot}, opts) -- postcheck 축과
// 대칭 구조(워크트리 전부 열거 -> 각각 개별 판정 -> 가장 나쁜 항목을
// 대표값으로 상위에 싣는다). postcheck와 달리 이 축은 배달이 남긴
// 영수증이 아니라 매번 원장 자체를 재검증한다 -- 배달이 0건이어도
// 다음 tick에 위조가 드러난다(§1 요건 "push 경로").
export function judgeChainIntegrityAcrossWorktrees({ repoRoot }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: CHAIN_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeChainIntegrityForWorktree(wt, opts),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, chainSeverityOf(w)),
    CHAIN_SCAN_SEVERITY.NORMAL,
  );
  const worstEntries = worktrees.filter(
    (w) => chainSeverityOf(w) === worstSeverity,
  );
  const worst = worstEntries[0] ?? null;
  return {
    status: worst ? worst.status : CHAIN_WIRE_STATUS.JUDGED,
    verdict: worst ? worst.verdict : CHAIN_VERDICT.CLEAN,
    issueId: worst ? worst.issueId : undefined,
    reason: worst ? worst.reason : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
  };
}

// HYK-240 요건3 (push 경로): 승인<->코드지문 결속(scripts/check/
// review-approval-binding.mjs, commit-msg 훅이 이미 실시간으로 막는 것)이
// "커밋 시도가 있었을 때만" 사람에게 도달한다는 한계를 push 경로로 닫는다.
// chain 축(HYK-239)과 동일 구조 -- 각 워크트리 "자기 자신의"
// review-approval-binding.mjs를 스폰한다(함수 import 0, 그 워크트리에
// 실제 체크아웃된 버전으로 그 워크트리 자신의 review.md/작업트리를 잰다).
// 커밋을 아직 시도하지 않은 채 조용히 방치된 "승인 후 변경"도 다음 tick에
// 드러난다(커밋 게이트는 커밋을 "시도"해야만 발동하므로 그 사이의 침묵을
// 이 축이 메운다).
export const BINDING_WIRE_STATUS = Object.freeze({
  JUDGED: "JUDGED",
  // review-approval-binding.mjs --explain 스폰/파싱 자체가 실패했거나,
  // 그 도구가 "판정 불가"를 낸 경우. §1-5와 동일하게 "정상"으로도
  // "위조"로도 접지 않는다.
  QUERY_FAILED: "BINDING_QUERY_FAILED",
});

export const BINDING_SCAN_FAILURE = Object.freeze({
  WORKTREE_LIST_FAILED: "BINDING_SCAN_WORKTREE_LIST_FAILED",
});

export const BINDING_VERDICT = Object.freeze({
  // review.md가 아예 없거나(검토 전/무관 워크트리), 지문이 있고 일치하는
  // 경우. ⛔정직 한계: "결속 없음"(review.md는 있는데 binding-fingerprint
  // 줄이 없는 구버전 승인)도 이 축에서는 CLEAN으로 접는다 -- 이 필드가
  // 아직 없던 기존 review.md 전부를 이 축이 "열린 이상"으로 잡으면 이
  // 기능이 배포되는 순간 저장소 전체가 오경보로 뒤덮인다. 그 상태의
  // 유일한 정본 강제는 커밋 게이트 자신(fail-closed, review-gate.mjs)이다
  // -- 이 축은 "승인됐는데 그 뒤 코드가 바뀐" 조용한 사고만 잡는다.
  CLEAN: "CLEAN",
  MISMATCH: "MISMATCH",
});

const BINDING_JUDGEMENT_LINE_RE = /^3\)\s*판정:\s*(\S+)/m;

// runBindingExplain에서 분리(§6 eslint complexity 상한 준수 --
// chainVerifyErrorToResult와 동일 이유/모양).
function bindingExplainErrorToResult(err) {
  const status = err && err.status !== undefined ? err.status : null;
  const stdout = err && err.stdout ? String(err.stdout) : "";
  const stderrText = err && err.stderr ? String(err.stderr) : "";
  const fallbackText = String(err?.message ?? err ?? "");
  return { exitCode: status, stdout, stderr: stderrText || fallbackText };
}

function runBindingExplain(worktreePath, opts) {
  const execFn =
    typeof opts.bindingExecFn === "function"
      ? opts.bindingExecFn
      : execFileSync;
  const scriptPath = path.join(
    worktreePath,
    "scripts",
    "check",
    "review-approval-binding.mjs",
  );
  try {
    const stdout = execFn(
      "node",
      [scriptPath, "--explain", "--cwd", worktreePath],
      {
        encoding: "utf8",
      },
    );
    return { exitCode: 0, stdout: String(stdout ?? "") };
  } catch (err) {
    return bindingExplainErrorToResult(err);
  }
}

// review.md가 없는 워크트리는 조회조차 하지 않는다 -- 검토가 시작되지
// 않은/무관한 워크트리를 매 tick마다 스폰해 잡음을 만들 이유가 없다(§0
// 실측: 이 저장소의 정상 상태는 대부분의 워크트리가 review.md 없이 존재).
function judgeApprovalBindingForWorktree(worktreePath, opts) {
  const reviewPath = path.join(worktreePath, ".harness", "review.md");
  if (!existsSync(reviewPath)) {
    return {
      worktreePath,
      status: BINDING_WIRE_STATUS.JUDGED,
      verdict: BINDING_VERDICT.CLEAN,
    };
  }
  const r = runBindingExplain(worktreePath, opts);
  if (r.exitCode !== 0) {
    return {
      worktreePath,
      status: BINDING_WIRE_STATUS.QUERY_FAILED,
      reason: firstLine(r.stderr || r.stdout || `exit=${String(r.exitCode)}`),
    };
  }
  const judgementLine =
    r.stdout.split("\n").find((l) => l.startsWith("3)")) ?? "";
  const m = BINDING_JUDGEMENT_LINE_RE.exec(r.stdout);
  if (!m) {
    return {
      worktreePath,
      status: BINDING_WIRE_STATUS.QUERY_FAILED,
      reason: `--explain output did not match the expected format: ${firstLine(r.stdout)}`,
    };
  }
  // "판정 불가" contains a space, so the \S+ capture above only grabs
  // "판정" for it -- check the full line text instead of the capture group
  // for that one case.
  if (judgementLine.includes("판정 불가")) {
    return {
      worktreePath,
      status: BINDING_WIRE_STATUS.QUERY_FAILED,
      reason: firstLine(judgementLine),
    };
  }
  if (m[1] === "불일치") {
    return {
      worktreePath,
      status: BINDING_WIRE_STATUS.JUDGED,
      verdict: BINDING_VERDICT.MISMATCH,
      reason: firstLine(judgementLine),
    };
  }
  // "일치" or "결속 없음" -- see BINDING_VERDICT.CLEAN's honesty-limit note.
  return {
    worktreePath,
    status: BINDING_WIRE_STATUS.JUDGED,
    verdict: BINDING_VERDICT.CLEAN,
  };
}

function bindingSeverityOf(entry) {
  if (entry.status === BINDING_SCAN_FAILURE.WORKTREE_LIST_FAILED) return 2;
  if (entry.status === BINDING_WIRE_STATUS.QUERY_FAILED) return 1;
  if (
    entry.status === BINDING_WIRE_STATUS.JUDGED &&
    entry.verdict === BINDING_VERDICT.MISMATCH
  ) {
    return 3;
  }
  return 0;
}

export function judgeApprovalBindingAcrossWorktrees({ repoRoot }, opts = {}) {
  const list = collectGitWorktrees(repoRoot, opts);
  if (!list.ok) {
    return {
      status: BINDING_SCAN_FAILURE.WORKTREE_LIST_FAILED,
      detail: list.detail,
      worktrees: [],
      totalWorktrees: 0,
      worstCount: 1,
    };
  }
  const worktrees = list.worktrees.map((wt) =>
    judgeApprovalBindingForWorktree(wt, opts),
  );
  const worstSeverity = worktrees.reduce(
    (acc, w) => Math.max(acc, bindingSeverityOf(w)),
    0,
  );
  const worstEntries = worktrees.filter(
    (w) => bindingSeverityOf(w) === worstSeverity,
  );
  const worst = worstEntries[0] ?? null;
  return {
    status: worst ? worst.status : BINDING_WIRE_STATUS.JUDGED,
    verdict: worst ? worst.verdict : BINDING_VERDICT.CLEAN,
    reason: worst ? worst.reason : undefined,
    worktreePath: worst ? worst.worktreePath : undefined,
    worktrees,
    totalWorktrees: worktrees.length,
    worstCount: worstEntries.length,
  };
}

// runOrchStallDetect(argv) -> {result, exitCode} -- CLI 몸통을 순수 함수에
// 가깝게 뽑아 시험이 process.exit 없이 호출할 수 있게 한다. I/O(파일
// 읽기·git 실행)는 그대로 하되, 프로세스 종료·stdout 출력은 하지 않는다.
//
// gap#61(coder-task.md §5-B): `--pledges` 생략 시 선언된 약속은 빈
// 배열(정당한 상태, 오류 아님) -- 유도된 약속만으로도 판정이 나온다.
// `--pledges`를 줬는데 못 읽으면 여전히 오류(구별, 헤더 주석 참조).
// runOrchStallDetect에서 분리(max-lines-per-function 상한 준수). `ok:false`
// 는 `--pledges`를 줬는데 못 읽은 경우뿐이다(gap#61 -- "생략"과 "줬는데
// 못 읽음"을 구별, 헤더 주석 참조).
function resolveDeclaredPledges(cli) {
  if (!cli.pledgesPath) return { ok: true, pledges: [] };
  const loaded = readPledges(cli.pledgesPath);
  if (!loaded.ok) {
    return {
      ok: false,
      failure: {
        result: {
          ok: false,
          verdict: ORCH_PROGRESS_VERDICT.UNDECIDABLE,
          reasonCode: "PLEDGES_FILE_UNREADABLE",
          details: null,
        },
        exitCode: 3,
      },
    };
  }
  return { ok: true, pledges: loaded.pledges };
}

// ★HYK-452: 발신 기억을 «판정 전»에 읽어 넘기고, «판정 후»에 갱신한다.
// ⛔경로를 안 주면 previouslyNoticedUnconsumed 자체를 넘기지 않는다 --
// 억제 0, 즉 이 라운드 전과 같은 동작이다.
function judgeUnconsumedWithMemory({ repoRoot, now, cli, opts }) {
  const noticeStatePath = cli.unconsumedNoticeStatePath;
  if (!noticeStatePath) {
    return judgeUnconsumedAcrossWorktrees({ repoRoot, now }, opts);
  }
  const unconsumed = judgeUnconsumedAcrossWorktrees(
    { repoRoot, now },
    {
      ...opts,
      previouslyNoticedUnconsumed: readUnconsumedNoticeState(
        noticeStatePath,
        opts.noticeStateReadFn,
      ),
    },
  );
  writeUnconsumedNoticeState(
    noticeStatePath,
    unconsumed.noticeFingerprints,
    opts.noticeStateWriteFn,
  );
  return unconsumed;
}

// 되돌아가지 않는 시계로 잰다(`--now`를 준 회차와 어긋나지 않게 벽시계는 안 읽는다).
function createTickElapsedMsFn() {
  const startNs = process.hrtime.bigint();
  return () => Number(process.hrtime.bigint() - startNs) / 1e6;
}

export function runOrchStallDetect(argv, opts = {}) {
  const cli = parseArgs(argv);
  const declaredResult = resolveDeclaredPledges(cli);
  if (!declaredResult.ok) return { ...declaredResult.failure, cli };
  const declaredPledges = declaredResult.pledges;
  const repoRoot = cli.repoRoot ?? resolveRepoRoot();
  const now = cli.nowIso ? Date.parse(cli.nowIso) : Date.now();
  const tickElapsedMsFn = createTickElapsedMsFn();
  if (Number.isNaN(now)) {
    return {
      result: {
        ok: false,
        verdict: ORCH_PROGRESS_VERDICT.UNDECIDABLE,
        reasonCode: "NOW_ARG_UNPARSEABLE",
        details: null,
      },
      exitCode: 3,
      cli,
    };
  }
  const evidence = collectPledgeDerivationEvidence(repoRoot);
  const derivation = derivePledges({ evidence, now });
  // ★재작업 2R(coder-task.md §11 P1) -- 수집 실패(derivation.ok===false)는
  // 여기서 즉시 UNDECIDABLE로 표면화한다. 병합·관측·judgeOrchProgress로
  // 넘어가면 실패가 "약속 0개"로 흡수돼 PROGRESSING으로 새기 때문에,
  // 그 파이프라인에 들어가기 전에 끊는다.
  if (!derivation.ok) {
    return {
      result: {
        ok: false,
        verdict: ORCH_PROGRESS_VERDICT.UNDECIDABLE,
        reasonCode: derivation.reasonCode,
        details: null,
        pledgeSources: {},
        derivationNotes: derivation.notes,
      },
      exitCode: EXIT_CODE_BY_VERDICT[ORCH_PROGRESS_VERDICT.UNDECIDABLE],
      cli,
    };
  }
  const pledges = mergeDeclaredAndDerivedPledges(
    declaredPledges,
    derivation.pledges,
  );
  const observation = collectObservation(repoRoot, pledges);
  const result = judgeOrchProgress({
    pledges,
    observation,
    now,
    thresholdSeconds: cli.thresholdSeconds,
  });
  // HYK-185 seat-scan/HYK-185-seat-idle-1/HYK-185-startcheck-wire: 좌석
  // 무응답·유휴 방치·«배달 후 시작됐는가» 판정을 이 저장소의 워크트리
  // 전부에 걸쳐 부른다(computeSeatAxes 참조). HYK-464-idle-stop-reason-1-r2
  // (coder-task.md §2ⓐ): resolveSeatAxesOpts(위)가 정지 사유 경로를
  // watchDir에서 유도해 싣는다.
  const { seatLiveness, seatIdle, dispatchStart } = computeSeatAxes(
    repoRoot,
    now,
    { tickElapsedMsFn, ...resolveSeatAxesOpts(opts, cli) },
  );
  // HYK-185-unconsumed-1: «워커 결과가 갱신됐는데 소비되지 않았다» 판정도
  // 같은 워크트리 전부에 걸쳐 부른다. ★이 축은 좌석 관측이 아니라 파일/
  // git 관측만 쓰므로 computeSeatAxes(좌석 축 전용) 밖에 별도로 둔다.
  const unconsumed = judgeUnconsumedWithMemory({ repoRoot, now, cli, opts });
  // HYK-173-push-wire: escalation 축도 같은 진입점에서 실호출된다(§5-E --
  // 이 파일이 축의 조립 자리, watch-run.mjs는 옮겨 적기만 한다).
  const escalation = judgeEscalationForRepo({ repoRoot, now }, opts);
  // HYK-212-postcheck-1: «배달 직후 재조회 사후검증» 축도 같은 진입점에서
  // 조립된다 -- orca 재호출 0(영수증 파일만 읽는다), §2-3 부작용 0 계약
  // 유지.
  const postcheck = judgeDispatchPostcheckAcrossWorktrees({ repoRoot }, opts);
  // HYK-239-chain-wire-2: 원장 해시체인 위조 탐지 축도 같은 진입점에서
  // 조립된다(push 경로, §1). 언제나 맨 끝에 붙는다(§1 설계 제약 3 --
  // 기존 축의 필드·순서·값 불변).
  const chain = judgeChainIntegrityAcrossWorktrees({ repoRoot }, opts);
  // HYK-240 요건3: 승인<->코드지문 결속 위반 축도 같은 진입점에서
  // 조립된다(push 경로, coder-task.md §3 요건3). chain과 마찬가지로 언제나
  // 맨 끝에 붙는다(§1 설계 제약 3 -- 기존 축의 필드·순서·값 불변).
  const binding = judgeApprovalBindingAcrossWorktrees({ repoRoot }, opts);
  return {
    result: {
      ...result,
      pledgeSources: Object.fromEntries(
        pledges
          .filter((p) => p && typeof p.pledgeId === "string")
          .map((p) => [p.pledgeId, p.source ?? PLEDGE_SOURCE.DECLARED]),
      ),
      derivationNotes: derivation.notes,
      seatLiveness,
      seatIdle,
      dispatchStart,
      unconsumed,
      escalation,
      postcheck,
      chain,
      binding,
    },
    exitCode: EXIT_CODE_BY_VERDICT[result.verdict] ?? 3,
    cli,
  };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/supervisor/orch-stall-detect.mjs");
if (invokedDirectly) {
  const { result, exitCode, cli } = runOrchStallDetect(process.argv.slice(2));
  printResult(result, cli.json);
  process.exit(exitCode);
}

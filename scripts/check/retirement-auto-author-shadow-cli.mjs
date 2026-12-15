// HYK-419-wire-1 (coder-task.md §2⑵) -- retire-author-shadow의 CLI 진입점.
//
// ★왜 CLI로 분리했는가 (relay-handshake.mjs에 직접 정적 import하지 않은
// 이유): 이 파일이 처음 이 관측을 relay-handshake.mjs 안에 assembleAuto
// AuthorFacts/evaluateAutoAuthorAuthorization의 **정적 import**로 심었을
// 때, 이 저장소의 격리 픽스처 시험 24개(admission-completion-spawn.test.mjs
// 등 -- relay-handshake.mjs를 "정확히 알려진 형제 파일 목록"(time-authority/
// reject-streak/envelope-archive)만 복사해 격리 디렉터리에서 서브프로세스로
// 돌리는 시험들)가 전부 MODULE_NOT_FOUND로 깨졌다(실측: npm test 5819개 중
// 60개 실패). abort-record-writer.mjs/admission-completion-adapter.mjs가
// 이미 정확히 같은 이유로 "정적 import 대신 서브프로세스 스폰"을 쓰고
// 있었다(spawnAbortRecordWriter의 자기 주석: "a 5th static import ... would
// break module resolution for every one of those tests at LOAD time; a spawn
// only fails at CALL time, absorbed by the try/catch") -- 이 라운드는 그
// 선례를 그대로 따른다: relay-handshake.mjs는 이 파일을 정적 import하지
// 않고, `node retirement-auto-author-shadow-cli.mjs <role> <taskId>
// [harnessDir] [doneAt]`로 스폰만 한다. 이 CLI 파일 자신이 격리 픽스처에
// 없으면 스폰이 실패하고(child_process 에러), 부모(relay-handshake.mjs)의
// 자체 try/catch가 그 실패를 흡수한다 -- 이 파일이 있든 없든 소비 자체는
// 절대 막히지 않는다(coder-task.md §2⑷ 차단 0).
//
// ★계약: 이 CLI는 무엇을 하든 표준출력에 정확히 한 줄
// (`retire-author-shadow: ...`)을 찍고 **항상 exit 0**으로 끝난다 -- 판정
// 불가/조립 불가/예상 밖 예외 어느 것도 이 CLI 자신의 종료코드에 반영되지
// 않는다(부모가 exit code를 읽지 않고 stdout만 그대로 console.log하기
// 때문에, exit 0이 아니면 부모의 execFileSync가 예외를 던져 그 stdout 자체를
// 잃는다 -- 이 CLI는 그 경로를 만들지 않는다).
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { assembleAutoAuthorFacts } from "./retirement-auto-author-facts.mjs";
import {
  evaluateAutoAuthorAuthorization,
  AUTO_AUTHOR_STATE,
} from "./retirement-auto-author-core.mjs";
import { PERSISTENT_LEDGER_POINTER_FILENAME } from "./ledger-pointer-shared.mjs";
import { recheckBlockReasonForAutoAuthorShadow } from "./retirement-block-reason-shared.mjs";
// HYK-419-autoauthor-shadow-2: 이 CLI 는 relay-handshake.mjs 의 격리 픽스처 밖
// (실제 저장소에서 «스폰»될 때만 로드된다)이라 아래 세 import 가 그 24개 격리
// 시험의 정적 import 그래프를 건드리지 않는다. ⓒ dropped_at 정본 함수 · C 결속의
// 정본 task_id 해석기 · ⓓ 표지 뒤 작성기.
// HYK-419-refused-door-shadow-1: 같은 정본 모듈에서 R형 문 판정(디스크 사실 ->
// 순수 코어)도 «그대로» 가져온다 -- 게이트 그림자 줄과 이 CLI 꼬리가 같은 함수를
// 쓰므로 두 번 구현하지 않는다.
import {
  __probeFindArchivedRoundMeta,
  __probeJudgeRefusedDoorFromDisk,
} from "./dispatch-gate-decision.mjs";
import { resolveHeaderTaskId } from "./header-task-id-shared.mjs";
import { writeRetirementRecord } from "./retirement-record-writer.mjs";
// HYK-419-autoauthor-shadow-4: 표지 기본 경로의 «관제실 루트» 는 글자로 적지
// 않고 pm-guard.mjs 의 CONTROL_ROOM_ROOT(설치기가 대상마다 한 줄을 바꿔 쓰는
// 상수 · install.mjs substitutePmGuardControlRoom)에서 파생한다. pm-guard.mjs
// 는 설치 복사 목록이 아니라 설치기의 별도 치환 경로(installPmGuard)로 깔리는
// 형제다(install-copylist-closure.test.mjs EXEMPT_FROM_CLOSURE).
import { CONTROL_ROOM_ROOT } from "./pm-guard.mjs";

// HYK-412 1R -- 이 CLI는 relay-handshake.mjs가 `env`를 명시로 넘기지 않고
// 스폰하는데(부모 환경을 상속), 그 환경변수(ADMISSION_LEDGER_PATH/
// DISPATCH_RECEIPT_PATH)를 세팅하는 주체가 실제 배달 경로 어디에도 없어
// 매번 undefined -> LEDGER_UNREADABLE로 죽었다(실측 5건, coder-task.md
// §1). 아래 두 resolve* 함수는 admission-completion-adapter.mjs의
// resolvePersistentLedgerPaths()(포인터 파일 `.harness/admission-ledger-
// path.json`, mainRepoRoot 기준)와 relay-handshake.mjs 자신의
// resolveDispatchLedgerPath()(포인터 파일 `<harnessDir>/dispatch-receipt-
// path.txt`)와 **같은 개념**이다 -- coder-task.md §2⑵ "이미 있는 관용구를
// 재사용하라, 새 방식을 발명하지 마라"에 따라 새로 지어내지 않았다.
// ★2R 문면 정정(coder-task.md §2⑶, 2R 검토 P1-1이 지적한 실사고): 1R은
// 여기서 mainRepoRoot가 "모든 워크트리에서 같은 파일로 수렴한다"고
// 적었었는데, 그 문장은 1R이 실제로 검증한 것보다 넓었다(bare 저장소
// 기반 워크트리에서는 수렴하지 않았다, 아래 §HYK-412 2R P1-1 참조 --
// 지금은 2R 수리로 그 배치도 수렴하지만, 이 CLI가 "지원한다"고 말할 수
// 있는 배치는 여전히 **직접 격리 픽스처로 실측한 것만**이다: 일반 링크드
// 워크트리 · bare 저장소 기반 링크드 워크트리 · 메인 저장소 자신(비-
// 워크트리, `.git`이 디렉터리인 경우). retirement-auto-author-shadow-
// cli.test.mjs가 이 세 모양 + 다른 CWD 축을 직접 구동해 고정한다 -- 그
// 밖의 모양(예: git이 내부 포맷을 바꾸거나, `.git` 파일이 예상 밖 형식일
// 때)은 지원 선언 밖이며, 그때는 §정직 한계에 적은 대로 안전측
// (LEDGER_PATH_UNRESOLVABLE)으로 접힌다. relay-handshake.mjs를
// 정적 import하지 않고 로직만 재현한 이유는 이 파일 자신의 헤더(위)가
// 이미 밝힌 것과 같다: 이 CLI가 relay-handshake.mjs의 전체 import
// 그래프(reject-streak/envelope-archive/time-authority 등)에 묶이면,
// admission-completion-spawn.test.mjs 등이 고정한 "정확히 이 4개 형제
// 파일만" 격리 픽스처 모양이 이 파일을 통해 다시 깨질 위험이 생긴다
// (admission-completion-adapter.mjs가 mainRepoRoot()/repoRoot()를
// import 대신 복제한 것과 동일한 이유, 그 파일 자신의 주석 참조).
//
// ⚠️ mainRepoRoot는 여기서 **git 서브프로세스를 스폰하지 않는다**(1차
// 구현은 admission-completion-adapter.mjs와 똑같이 `execSync("git ...",
// {cwd: harnessDir})`를 그대로 재현했으나, 그 1차 구현이 실측으로 드러낸
// 새 회귀가 있었다: 이 CLI는 매 소비마다 스폰되고(부모 relay-handshake.mjs
// 자신도 이미 이 CLI를 스폰한다, 3단 프로세스), harnessDir을 cwd로 git을
// 또 스폰하면 Windows에서 그 디렉터리가 곧이어 rmSync되는 시험 20개가
// EPERM(디렉터리 사용 중)으로 무더기 실패했다 -- npm test 재실행 실측,
// 1R 자신의 1차 커밋에서 발견. git 서브프로세스가 필요한 진짜 이유는
// "링크드 워크트리의 .git이 디렉터리가 아니라 상위 저장소를 가리키는
// 포인터 파일"이라는 사실 하나뿐이고, 그 사실은 git 바이너리 없이
// 파일시스템만으로도 그대로 읽을 수 있다(git 자신의 온디스크 규약 --
// `.git`가 파일이면 그 내용이 정확히 `gitdir: <메인>/.git/worktrees/
// <이름>`이다, 이 워크트리 자신의 `.git` 파일로 직접 확인). 아래는 그
// 파싱을 재현한 것 -- "git-common-dir을 구한다"는 목적은 그대로이고
// (같은 관용구, 다른 실행 수단), 서브프로세스 스폰 0이라 위 회귀 자체가
// 구조적으로 없다.
//
// HYK-412 2R P1-1(검토 반려, coder-task.md §1): bare 저장소 기반 링크드
// 워크트리에서 `.git` 파일은 `gitdir: <bare>/worktrees/<이름>`을
// 가리킨다(일반 저장소의 `<메인>/.git/worktrees/<이름>`과 달리 `.git`
// 세그먼트가 없다 -- bare 저장소 디렉터리 자신이 곧 git 디렉터리이기
// 때문). 1R의 fs 구현은 `/worktrees/<이름>` 접미어를 제거한 뒤 **무조건
// `dirname()`을 한 번 더** 적용했는데, 이건 "메인 저장소는 항상
// `<루트>/.git/worktrees/<이름>` 모양이다"를 암묵적으로 가정한 것이고
// bare에서는 거짓이다(그 경우 접미어 제거 결과가 이미 저장소 루트
// 자신이다, 한 단계 더 올라가면 그 부모로 새 버린다).
//
// ★§1⑴-b 실측 판정(coder-task.md가 요구): 이 버그는 "서브프로세스를
// 버리고 fs 파싱으로 바꾼 결정" 자체의 결과가 **아니다** -- 직접 확인:
// admission-completion-adapter.mjs가 실제로 쓰는 git-서브프로세스 버전
// (`git rev-parse --git-common-dir`의 결과 문자열에 정규식
// `/[\\/]\.git$/`으로 "끝이 정확히 '/.git'이면만" 조건부로 그 접미어를
// 벗기는 방식)을 이 워크트리에서 직접 재현해 같은 bare 픽스처에 돌려
//봤더니 **처음부터 정확한 bare 루트를 그대로 돌려줬다**(bare 디렉터리
// 경로는 보통 "*.git"으로 끝나긴 해도 그 앞에 경로 구분자가 오는 위치가
// 아니라 정규식이 매치하지 않는다 -- 실측: `.../bare-repo.git`이 그대로
// 나옴, 벗겨지지 않음). 즉 원래 관용구는 "무조건 한 단계 위로"가 아니라
// "정확히 '/.git'로 끝날 때만 벗긴다"는 **조건부** 로직이었는데, 1R의 fs
// 포팅 과정에서 그 조건을 놓치고 무조건 `dirname()`으로 옮겨 적은 것이
// 이번 회귀의 실제 원인이다(내 포팅 실수, EPERM 회피 결정과는 무관).
//
// 수리: 조건부 스트립을 되살리되, dispatch-gate-decision.mjs의
// resolveRepoRoot가 이미 정확한 신호로 쓰는 "이 디렉터리가 bare
// 저장소인가"를 **그 파일과 같은 개념**(`--is-bare-repository`가 내부적
// 으로 읽는 신호, git의 config 파일 `core.bare`)으로 판별한다 -- 정규식
// 접미어 매칭(admission-completion-adapter.mjs 버전)보다 더 정확하다
// (bare 저장소 디렉터리 이름이 우연히 정확히 ".git"으로 끝나는 극단
// 사례까지 올바르게 구별한다, §정직 한계 참조). 여기서도 서브프로세스는
// 스폰하지 않는다 -- `config` 파일 자체를 읽어 `bare = true` 줄이
// 있는지만 본다(git이 `--is-bare-repository`를 판정할 때 참조하는 바로
// 그 값).
function isNonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

function findGitEntry(startDir) {
  let dir = startDir;
  for (;;) {
    const gitPath = join(dir, ".git");
    if (existsSync(gitPath)) return gitPath;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const WORKTREE_GITDIR_SUFFIX_RE = /[\\/]worktrees[\\/][^\\/]+[\\/]?$/;
const BARE_CONFIG_RE = /^[ \t]*bare[ \t]*=[ \t]*true[ \t]*$/im;

// gitDir이 bare 저장소 자신인지 -- git이 `core.bare`를 판정하는 것과 같은
// 신호(그 디렉터리의 `config` 파일)를 서브프로세스 없이 직접 읽는다.
// 확인 불가(파일 없음/못 읽음)면 null("모른다") -- 호출자는 이를 "아니다"
// 취급해 기존 non-bare 경로(무조건 dirname 한 단계)로 안전하게 접는다
// (1R이 이미 하던 동작과 동일, 새 실패 모드를 얹지 않는다).
function isBareGitDirectory(gitDir) {
  try {
    const configText = readFileSync(join(gitDir, "config"), "utf8");
    return BARE_CONFIG_RE.test(configText);
  } catch {
    return null;
  }
}

function mainRepoRoot(startDir) {
  if (!isNonEmptyString(startDir)) return startDir;
  const gitPath = findGitEntry(startDir);
  if (!gitPath) return startDir;
  let stat;
  try {
    stat = statSync(gitPath);
  } catch {
    return startDir;
  }
  if (stat.isDirectory()) {
    // 메인 저장소 자신 -- .git이 디렉터리다, 그 부모가 곧 루트.
    return dirname(gitPath);
  }
  // 링크드 워크트리 -- .git은 "gitdir: <메인>/.git/worktrees/<이름>"
  // (일반) 또는 "gitdir: <bare>/worktrees/<이름>"(bare) 한 줄짜리 파일
  // 이다(git 자신의 온디스크 규약).
  try {
    const raw = readFileSync(gitPath, "utf8").trim();
    const m = raw.match(/^gitdir:\s*(.+)$/);
    if (!m) return startDir;
    const worktreeGitDir = m[1].trim();
    if (!WORKTREE_GITDIR_SUFFIX_RE.test(worktreeGitDir)) return startDir;
    const mainGitDir = worktreeGitDir.replace(WORKTREE_GITDIR_SUFFIX_RE, "");
    // bare면 mainGitDir 자신이 이미 저장소 루트(포인터 파일이 그 아래
    // .harness/에 있다) -- 한 단계 더 올라가면 안 된다. non-bare(또는
    // 판별 불가)면 기존 그대로 그 부모가 루트(mainGitDir은 "<루트>/.git").
    return isBareGitDirectory(mainGitDir) ? mainGitDir : dirname(mainGitDir);
  } catch {
    return startDir;
  }
}

// admission-completion-adapter.mjs의 resolvePersistentLedgerPaths()와
// 같은 계약: 포인터 파일 부재/파싱 실패/빈 값은 전부 null(호출자가 "경로를
// 못 찾음"으로 접는다), 새 실패 모드를 얹지 않는다.
function resolvePersistentLedgerPath(harnessDir) {
  const pointerPath = join(
    mainRepoRoot(harnessDir),
    ".harness",
    PERSISTENT_LEDGER_POINTER_FILENAME,
  );
  if (!existsSync(pointerPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pointerPath, "utf8"));
    return isNonEmptyString(parsed.ledgerPath) ? parsed.ledgerPath : null;
  } catch {
    return null;
  }
}

// relay-handshake.mjs의 DISPATCH_RECEIPT_POINTER_FILENAME과 같은 이름/같은
// 위치(harnessDir 바로 아래) -- 배달기가 이미 그 라운드의 harnessDir에
// 적어 두는 파일이므로 mainRepoRoot 조회조차 필요 없다.
const DISPATCH_RECEIPT_POINTER_FILENAME = "dispatch-receipt-path.txt";

function resolvePersistentReceiptPath(harnessDir) {
  if (!isNonEmptyString(harnessDir)) return null;
  try {
    const raw = readFileSync(
      join(harnessDir, DISPATCH_RECEIPT_POINTER_FILENAME),
      "utf8",
    ).trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function resolveLedgerPathForShadow(harnessDir) {
  if (isNonEmptyString(process.env.ADMISSION_LEDGER_PATH)) {
    return process.env.ADMISSION_LEDGER_PATH;
  }
  return resolvePersistentLedgerPath(harnessDir);
}

function resolveReceiptPathForShadow(harnessDir) {
  if (isNonEmptyString(process.env.DISPATCH_RECEIPT_PATH)) {
    return process.env.DISPATCH_RECEIPT_PATH;
  }
  return resolvePersistentReceiptPath(harnessDir);
}

// coder-task.md §2⑶ -- "경로를 못 찾음"(env도 없고 포인터 파일도 없어 확인
// 자체를 못 함)과 "원장이 진짜 없음/손상"(경로는 확보했으나 그 경로의
// 파일을 못 읽음)을 같은 사유 코드로 뭉뚱그리지 않는다. facts.mjs 자신은
// 여전히 "경로 하드코딩/추측 0" 계약을 지킨다(호출자가 넘긴 값만 읽는다,
// 이 파일이 바뀌지 않는다) -- 구별은 여기, 호출자 쪽에서 "그 경로가 애초에
// resolve됐었는가"를 알고 있을 때만 라벨을 바꿔 붙인다.
function relabelUnresolvedPathReason(code, { ledgerPath, receiptPath }) {
  if (code === "LEDGER_UNREADABLE" && !isNonEmptyString(ledgerPath)) {
    return "LEDGER_PATH_UNRESOLVABLE";
  }
  if (code === "RECEIPT_UNREADABLE" && !isNonEmptyString(receiptPath)) {
    return "RECEIPT_PATH_UNRESOLVABLE";
  }
  return code;
}

// HYK-419-autoauthor-shadow-1 (책임자 판정 0922 §3 ⓐ·ⓒ) -- «결선 한 자리».
// 그림자 판정이 AUTHORIZED_DRAFT(= hyk412 문이 열린 라운드)일 때만, 기계
// 재확인 가능한 사유를 live 파일로 «다시» 재서 줄 «끝»에 덧붙인다. 코어
// 초안(blockReasonCode = null)과 HUMAN_REQUIRED_FIELDS 는 그대로고, 이
// 함수는 작성기를 부르지 않는다 -- 기록만이다(실제 작성은 다음 라운드의
// 표지 뒤). 재확인이 예외를 던져도 «JUDGED 줄 앞부분»을 건드리지 않도록
// 이 덧붙임만 자체 try/catch 로 싼다.
//
// HYK-419-autoauthor-shadow-2 (판정 1520 §2 · 1822 §4 · 0520 §4) -- 이 판이 더한 것:
//   ⓒ dropped_at 출처 = 정본 재확인과 «같은 함수»(resolveCanonicalDroppedAt)
//   ⓒ(C) live 결과 파일이 «이 라벨의 것»일 때만 재확인(liveResultBelongsToLabel)
//   ⓑ 관측 지점 꼬리표(`--at=` · 줄 «끝»에 `at= gate= successor=` 덧붙임 -- 지점이
//      있을 때만, 기존 DONE 길 줄은 바이트 무변)
//   ⓓ 표지 파일이 «있을 때만» 은퇴 기록 작성(tryWriteRetirementRecord, 기본 꺼짐)

// ⓒ -- 정본 퇴역 재확인(dispatch-gate-decision.mjs evaluateRetirementDecision)이
// 받는 droppedAt 은 같은 파일의 findArchivedRoundMeta(harnessDir, role, label)
// -- task_id 가 일치하는 라운드 아카이브 사본(rounds/<role>-task-r<N>.md)에서
// 주석·따옴표 가림(droppedAtScanText) 뒤 첫 매치 -- 의 .droppedAt 이다
// (게이트의 1차 조회와 같은 호출 모양: 네 번째 인자 resolvedDispatchId 없이).
// 그 함수를 «복사하지 않고» 그대로 부른다(dispatch-gate-decision.mjs 는 이
// 시험용 이름(__probe...)으로만 내보내고 있어 그 export 를 쓴다 -- 게이트 파일은
// 한 글자도 바꾸지 않았다).
function resolveCanonicalDroppedAt({ role, harnessTaskLabel, harnessDir }) {
  return __probeFindArchivedRoundMeta(harnessDir, role, harnessTaskLabel)
    ?.droppedAt;
}

// ⓒ(C) -- 1R 검토 «보조(C)»: 재확인은 live `<role>.md` 가 이 라벨의 것인지 보지
// 않았다. 정본 task_id 해석기(header-task-id-shared.mjs -- 게이트가 쓰는 그
// 함수)로 live 결과 파일의 «선언된 task_id»를 읽는다.
//   · 정확히 하나 선언 + 라벨과 같음        -> true
//   · 정확히 하나 선언 + 다른 라벨          -> false (다른 라운드의 파일)
//   · 둘 이상 선언(무엇이 맞는지 못 고름)  -> false (fail-closed)
//   · 선언 0개(task_id 줄 자체가 없음)      -> true
//     ★정직 한계: 선언이 없는 파일은 «다른 라운드 것»이라고 반증되지 않으므로
//     막지 않는다. 소비 길(relay-handshake)은 결과 파일의 task_id 에코를 이미
//     요구하므로 실운용 호출에서는 이 경우에 닿지 않는다 -- 단독 CLI 호출에서만
//     통과한다. («0개도 false» 로 엄격히 바꾸면 헤더 없는 결과 텍스트를 쓰는
//     1R 의 열린 문 칸 10개가 빨개진다 -- 다음 라운드에서 책임자가 고를 자리.)
//   · 못 읽음 -> false
function liveResultBelongsToLabel({ role, taskId, harnessDir }) {
  try {
    const text = readFileSync(
      join(harnessDir, `${String(role).toLowerCase()}.md`),
      "utf8",
    );
    const resolved = resolveHeaderTaskId(text);
    if (resolved.ok === true) return resolved.id === taskId;
    return resolved.count === 0;
  } catch {
    return false;
  }
}

// 재확인 한 번 -- «넣기 직전 live 파일에서 다시 잰» 결과 객체. 줄 덧붙임과
// 작성(tryWriteRetirementRecord)이 같은 한 번의 결과를 쓴다(둘 사이에 다른
// 재확인이 끼지 않는다).
function evaluateWouldAuthor({ role, taskId, harnessDir, ledgerPath }) {
  try {
    if (!liveResultBelongsToLabel({ role, taskId, harnessDir })) {
      return {
        reason: "none",
        confirmed: false,
        via: "resultLabelMismatch",
      };
    }
    return recheckBlockReasonForAutoAuthorShadow({
      role,
      harnessTaskLabel: taskId,
      harnessDir,
      ledgerPath,
      droppedAtResolver: resolveCanonicalDroppedAt,
    });
  } catch {
    return { reason: "none", confirmed: false, via: "error" };
  }
}

function formatWouldAuthorSuffix(recheck) {
  return ` would-author reason=${recheck.reason} confirmed=${recheck.confirmed} via=${recheck.via}`;
}

// ⓓ -- 표지(= 파일 1개의 «존재»). 경로는 인자로 주입 가능하고, 안 주면 env,
// 그것도 없으면 관제실 아래 기본 경로다. ⛔이 파일을 만드는 코드는 이 저장소에
// 없다(기본 꺼짐) -- 켜기는 책임자 «예» 뒤에 사람이 한다.
export const RETIRE_AUTHOR_WRITE_FLAG_ENV = "RETIRE_AUTHOR_WRITE_FLAG_PATH";
export const RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH = `${CONTROL_ROOM_ROOT}/retire-author-write.flag`;

export function resolveRetireAuthorWriteFlagPath(env = process.env) {
  const fromEnv = env?.[RETIRE_AUTHOR_WRITE_FLAG_ENV];
  return isNonEmptyString(fromEnv)
    ? fromEnv
    : RETIRE_AUTHOR_WRITE_FLAG_DEFAULT_PATH;
}

// 표지 «존재» 검사 -- 확인하다 던지면(권한 · 경로 형식) «없음» 으로 접는다
// (기본 꺼짐 쪽이 안전측).
function isWriteFlagOn(flagExistsFn, writeFlagPath) {
  try {
    return flagExistsFn(writeFlagPath) === true;
  } catch {
    return false;
  }
}

function toPosixPath(p) {
  return String(p).replace(/\\/g, "/");
}

function oneLine(text) {
  return String(text ?? "")
    .replace(/\r\n|\r|\n/g, " ")
    .trim();
}

// ⓓ -- 작성기를 부르는 «단 한 자리». 순서가 계약이다: ① 표지 파일이 있는가
// (없으면 아무것도 안 한다 -- 작성기는 import 만 되어 있고 호출 0) ② 문이
// 열렸는가(AUTHORIZED_DRAFT) ③ 방금 live 파일로 다시 잰 재확인이 참인가.
// 셋 중 하나라도 아니면 null(= 줄 · 파일 모두 표지 없음과 같다).
function tryWriteRetirementRecord({
  role,
  taskId,
  harnessDir,
  verdict,
  recheck,
  writeFlagPath,
  flagExistsFn,
  writeRecordFn,
}) {
  if (!isWriteFlagOn(flagExistsFn, writeFlagPath)) return null;
  if (verdict.state !== AUTO_AUTHOR_STATE.AUTHORIZED_DRAFT) return null;
  if (recheck.confirmed !== true) return null;
  const draft = verdict.draftRecord;
  const outcome = writeRecordFn({
    role: String(role).toUpperCase(),
    harnessDir,
    harnessTaskLabel: taskId,
    archivePath: toPosixPath(draft.archivePath),
    archiveFingerprintClaimed: draft.archiveFingerprintClaimed,
    blockReasonCode: recheck.reason,
    successorLabel: draft.successorLabel,
    recordedAt: draft.recordedAt,
    evidence: {
      source: "retirement-auto-author-shadow-cli",
      gateState: draft.evidence.gateState,
      recheckVia: recheck.via,
    },
    evidenceReceiptPath:
      recheck.evidenceReceiptPath === undefined
        ? undefined
        : toPosixPath(recheck.evidenceReceiptPath),
  });
  if (outcome?.ok === true) {
    return ` wrote=${toPosixPath(relative(harnessDir, outcome.path))}`;
  }
  return ` write=FAILED(${oneLine(outcome?.reason)})`;
}

// ⓑ -- 관측 지점이 있을 때만 붙는 지점 꼬리(줄 «끝» · S1 기록 파서가 끝에 고정해
// 읽는다 -- R형 문 꼬리 rdoor 는 이 꼬리 «앞»): 어느 소비 순간인가 · 문이
// 왜 닫혔나(gate=) · 후속 이름표를 이 순간에 알았나(successor=). 지점이
// 없으면(기존 DONE 길) 빈 문자열이라 이 판 이전과 바이트가 같다.
function buildPointSuffix({ observationPoint, gate, successorGiven }) {
  if (!observationPoint) return "";
  const successor = successorGiven ? "given" : "none(unknown-at-consume)";
  return ` at=${observationPoint} gate=${gate} successor=${successor}`;
}

const OBSERVATION_POINT_RE = /^[A-Z][A-Z_]{0,39}$/;

// 문이 «열린» 라운드(AUTHORIZED_DRAFT)의 줄 -- 앞부분(judgedLine)은 이 판
// 이전과 바이트가 같고, 그 뒤에 재확인 꼬리 · (표지 뒤에만) 작성 꼬리가 붙는다.
function buildOpenDoorLine({
  role,
  taskId,
  harnessDir,
  ledgerPath,
  verdict,
  judgedLine,
  writeFlagPath,
  flagExistsFn,
  writeRecordFn,
}) {
  const recheck = evaluateWouldAuthor({ role, taskId, harnessDir, ledgerPath });
  const writeSuffix = tryWriteRetirementRecord({
    role,
    taskId,
    harnessDir,
    verdict,
    recheck,
    writeFlagPath,
    flagExistsFn,
    writeRecordFn,
  });
  return `${judgedLine}${formatWouldAuthorSuffix(recheck)}${writeSuffix ?? ""}`;
}

// HYK-419-refused-door-shadow-1 -- «R형 입력» = 관측 지점이 정확히 REFUSED 인
// 호출(소비 거부 길에서 부른 호출). 이때만 R형 문 판정 꼬리 ` rdoor=<코드>` 를
// 더한다 -- 다른 지점 · 지점 없음(기존 DONE 길)의 줄은 이 판 이전과 바이트가
// 같다. 꼬리는 «적을 뿐»이다: 기록 작성 · 반납 호출 0 (S3 몫), 판정이 던지면
// `rdoor=OBSERVATION_ERROR` 로 정직하게 적고 줄 앞부분은 그대로다.
// HYK-419-refused-door-shadow-2 (S1+S2 합본 검토 1R P1-2): 꼬리 자리는 지점 꼬리
// (` at=… gate=… successor=…`) «앞»이다 -- S1 기록 파서는 지점 꼬리를 줄 «끝»에
// 고정해 읽으므로 rdoor 가 맨 끝에 오면 gate · successor 가 null 로 읽힌다.
// (지점 꼬리가 없는 OBSERVATION_ERROR 줄만 rdoor 가 그 줄의 끝에 온다 -- 앞이
// 곧 끝이다.)
const REFUSED_OBSERVATION_POINT = "REFUSED";

function buildRefusedDoorTail({
  role,
  taskId,
  harnessDir,
  refusedDoorJudgeFn,
}) {
  try {
    const resultText = readFileSync(
      join(harnessDir, `${String(role).toLowerCase()}.md`),
      "utf8",
    );
    const judged = refusedDoorJudgeFn({
      role,
      harnessDir,
      resultText,
      harnessTaskLabel: taskId,
      admissionLedgerPath: resolveLedgerPathForShadow(harnessDir),
    });
    return ` rdoor=${judged.code}`;
  } catch {
    return " rdoor=OBSERVATION_ERROR";
  }
}

export function buildShadowLine({
  refusedDoorJudgeFn = __probeJudgeRefusedDoorFromDisk,
  ...params
}) {
  const { head, pointSuffix } = buildBaseShadowParts(params);
  if (params.observationPoint !== REFUSED_OBSERVATION_POINT) {
    return `${head}${pointSuffix}`;
  }
  return `${head}${buildRefusedDoorTail({
    role: params.role,
    taskId: params.taskId,
    harnessDir: params.harnessDir,
    refusedDoorJudgeFn,
  })}${pointSuffix}`;
}

// 줄을 «앞부분(head)» 과 «지점 꼬리(pointSuffix)» 두 조각으로 돌려준다 -- R형
// 문 꼬리를 그 사이에 끼우려는 것 외에는 이 판 이전 buildBaseShadowLine 과 같다.
function buildBaseShadowParts({
  role,
  taskId,
  harnessDir,
  doneAt,
  successorLabel,
  observationPoint,
  writeFlagPath = resolveRetireAuthorWriteFlagPath(),
  flagExistsFn = existsSync,
  writeRecordFn = writeRetirementRecord,
}) {
  const point = OBSERVATION_POINT_RE.test(observationPoint ?? "")
    ? observationPoint
    : undefined;
  const successorGiven = isNonEmptyString(successorLabel);
  try {
    const ledgerPath = resolveLedgerPathForShadow(harnessDir);
    const receiptPath = resolveReceiptPathForShadow(harnessDir);
    const assembled = assembleAutoAuthorFacts({
      role,
      harnessTaskLabel: taskId,
      harnessDir,
      ledgerPath,
      receiptPath,
      recordedAt: doneAt,
      successorLabelForRecord: successorLabel ?? null,
    });
    if (!assembled.ok) {
      const reason = relabelUnresolvedPathReason(assembled.code, {
        ledgerPath,
        receiptPath,
      });
      const failedLine = `retire-author-shadow: ASSEMBLE_FAILED reason=${reason} label=${taskId} (shadow -- 아무것도 차단하지 않음)`;
      return {
        head: failedLine,
        pointSuffix: buildPointSuffix({
          observationPoint: point,
          gate: "n/a",
          successorGiven,
        }),
      };
    }
    const verdict = evaluateAutoAuthorAuthorization(assembled.facts);
    const judgedLine = `retire-author-shadow: JUDGED reason=${verdict.state} label=${taskId} (shadow -- 아무것도 차단하지 않음)`;
    const gate =
      verdict.state === AUTO_AUTHOR_STATE.GATE_CLOSED
        ? verdict.gateState
        : "OPEN";
    const head =
      verdict.state === AUTO_AUTHOR_STATE.AUTHORIZED_DRAFT
        ? buildOpenDoorLine({
            role,
            taskId,
            harnessDir,
            ledgerPath,
            verdict,
            judgedLine,
            writeFlagPath,
            flagExistsFn,
            writeRecordFn,
          })
        : judgedLine;
    return {
      head,
      pointSuffix: buildPointSuffix({
        observationPoint: point,
        gate,
        successorGiven,
      }),
    };
  } catch (err) {
    return {
      head: `retire-author-shadow: OBSERVATION_ERROR reason=${err.message} label=${taskId} (shadow -- 아무것도 차단하지 않음)`,
      pointSuffix: "",
    };
  }
}

// `--at=<지점>` 한 개를 위치 인자 어디에 놓여도 떼어 낸다(없으면 인자 해석이
// 이 판 이전과 완전히 같다).
function parseCliArgv(argv) {
  let observationPoint;
  const positional = [];
  for (const arg of argv) {
    const m = /^--at=(.*)$/.exec(arg);
    if (m) observationPoint = m[1];
    else positional.push(arg);
  }
  const [role, taskId, harnessDir, doneAt, successorLabel] = positional;
  return { role, taskId, harnessDir, doneAt, successorLabel, observationPoint };
}

if (
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/retirement-auto-author-shadow-cli.mjs")
) {
  console.log(buildShadowLine(parseCliArgv(process.argv.slice(2))));
  process.exit(0);
}

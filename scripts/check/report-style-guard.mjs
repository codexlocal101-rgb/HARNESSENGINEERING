import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import {
  normalizeAbsolute,
  normalizeToRepoRelative,
} from "./path-normalize.mjs";

// HYK-143: 사람 대상 "보고 톤 지침"(관제실 orchestrator-report-style.md)이 워커 태스크
// 파일·템플릿·메모리 같은 작업 문서로 새어 들어가는 것을 기계로 차단하는 PreToolUse 가드.
// role-guard.mjs 전례(stdin JSON으로 tool_input을 받아 Write/Edit를 검사, block=exit 2)를 따른다.
//
// Tier: Claude 훅 경로만 차단 -- codex 워커·수동 편집은 미커버. 시그니처 기반이라 변형
// 표현은 미탐지. 훅 배선(.claude/settings.local.json) 전까지 무력(배선은 병합 후 ORCH가
// 사람 승인 하에 self-config). 자세한 한계는 docs/enforcement-v1.md 참조.

// HYK-512 slice 2c (ENFORCE; owner ruling 1020 section 7-2): the shared location
// judgement of role-guard 2a / 2a-2 and done-line-write-guard 2b (resolveOutside =
// path-identity's resolveForEnforce behind the same time budget, unlocalCause,
// dotDotFolds, foldBudget) is read through ONE module handle, loaded lazily inside
// try/catch like path-identity below: a copy of this file without role-guard.mjs
// keeps loading, and a write the letters call "not watched" whose real location
// cannot be read is judged as "unknown location" (= the content check), never let
// through unchecked and never refused for that reason alone.
let guardApi = null;
try {
  guardApi = await import("./role-guard.mjs");
} catch {
  guardApi = null;
}

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const TASK_FILENAME_RE = /-task\.md$/i;
// The same three work documents by identity (dev+ino): another name for one of them
// (hard link, short name, junction) is that file whatever its spelling. The list is
// written here (not exported from path-identity.mjs) because this hook must keep
// loading and judging with no path-identity.mjs next to it (cell S5): one more copy
// of three names beats a second load path.
const STYLE_FILES = [
  ".harness/coder-task.md",
  ".harness/review-task.md",
  ".harness/verify-task.md",
];

function repoRoot() {
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf8",
    }).trim();
  } catch {
    return process.cwd();
  }
}

// 감시 대상 경로인지 판정하고, 맞으면 어떤 부류인지 라벨을 돌려준다(비대상=null).
// - repo `.harness/<role>-task.md` · `templates/**`는 repo-relative로 먼저 검사한다
//   (insideRepo 우선). repo나 그 워크트리가 우연히 `.../PM/relay/...` 같은 경로 아래에
//   체크아웃되어도 repo 내부 파일은 항상 repo 라벨로 분류되어야 하기 때문(HYK-164).
// - repo 내부가 아닐 때만, control-room `PM/relay/*-task.md` 드롭(레포 밖) · 메모리
//   디렉터리(`/memory/`, 레포 밖)를 정규화된 절대경로 문자열로 폴백 검사한다.
function classifyRepoRelative(relative) {
  if (/^\.harness\/[^/]+-task\.md$/i.test(relative)) return "harness-task";
  if (/^templates\//i.test(relative)) return "templates";
  return null;
}

export function classifyWatchedPath(filePath, root) {
  if (typeof filePath !== "string" || filePath.length === 0) return null;

  // HYK-164-coder-2: normalizeToRepoRelative() unconditionally does
  // root.replace(...) -- a missing/non-string root throws there instead of
  // classifying. root is optional here (callers may not know the repo root),
  // so skip the repo-relative attempt entirely and fall through to the
  // absolute-path fallback below rather than touching that shared helper.
  const hasRoot = typeof root === "string" && root.length > 0;
  const { relative, insideRepo } = hasRoot
    ? normalizeToRepoRelative(filePath, root)
    : { relative: null, insideRepo: false };
  if (insideRepo && typeof relative === "string") {
    return classifyRepoRelative(relative);
  }

  return classifyAbsolute(filePath, hasRoot ? root : undefined);
}

// The absolute-path reading of classifyWatchedPath (control-room `PM/relay/*-task.md`
// drops and `/memory/` directories, both outside the repo), taken out of it as it
// was so that HYK-512 2c can read a REAL absolute location with the same rule.
function classifyAbsolute(filePath, base) {
  const abs = normalizeAbsolute(filePath, base);
  const absLower = abs.toLowerCase();
  const basename = abs.split("/").pop() ?? "";

  if (/\/pm\/relay\//i.test(abs) && TASK_FILENAME_RE.test(basename))
    return "pm-relay-task";
  if (absLower.includes("/memory/")) return "memory";
  return null;
}

// 시그니처 A -- 보고 톤 지침 자체의 복사. **마크다운 헤딩 형태**로 지침의 정의 헤딩
// `기술 답변 톤` 또는 슬러그 `orchestrator-report-style`이 등장할 때만 매치한다.
//
// 왜 "헤딩 형태"만인가(계약 §2A 문구 정직화): 계약은 "`기술 답변 톤` 헤딩 또는
// `orchestrator-report-style` 문자열"이라 했으나, **바로 이 HYK-143 태스크 파일이 계약
// §2A 설명에서 backtick으로 슬러그를 인용**한다(그리고 known-good §5는 이 태스크 파일이
// 통과해야 한다고 명시). 즉 "슬러그 문자열 아무 곳" 매치는 known-good을 스스로 깨뜨린다.
// 인용(prose/backtick)은 지침을 "가리키는" 참조일 뿐 톤 유입이 아니고, 실제 지침 복사는
// 그 헤딩을 함께 가져오므로, 헤딩 형태를 유입의 결정 신호로 삼는다. 이 정직화는
// docs/enforcement-v1.md 한계 절에 명기한다.
const STYLE_HEADING_RE =
  /^[ \t]{0,3}#{1,6}[ \t]+.*(?:기술[ \t]*답변[ \t]*톤|orchestrator-report-style)/i;
export function matchSignatureA(content) {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (STYLE_HEADING_RE.test(lines[i])) {
      return {
        matched: true,
        signature: "A",
        line: i + 1,
        detail: `report-style-guide heading copied at line ${i + 1}: ${lines[i].trim()}`,
      };
    }
  }
  return { matched: false };
}

// 시그니처 B -- 5단 보고 골격 "세트". `결론`·`진단`·`정직 한계`가 **모두** 헤딩/번호 항목
// 형태로 동시에 등장할 때만 매치. 개별 단어의 일반 산문 사용("이번 한계는...")은 통과.
// 구조적 형태 = 헤딩(`## 결론`) · 번호(`1. 결론`, `1) 결론`) · 굵게(`**결론**`, `**1. 결론**`)
// 이들의 조합(헤딩+번호 등)도 허용.
const REPORT_SKELETON_TOKENS = ["결론", "진단", "정직 한계"];
function structuralItemRe(token) {
  const t = token.replace(/\s+/g, "[ \\t]*"); // "정직 한계" -> "정직[ \t]*한계"
  // line start -> optional heading (#..) and/or bold (**) and/or number (N. / N)) lead -> token.
  // NOTE: `\b` is wrong here -- Korean syllables are not \w, so a `token\b` never matches.
  // Use a negative-lookahead hangul boundary so "결론" matches but "결론적으로" (prose) does not.
  return new RegExp(
    `^[ \\t]{0,3}(?:#{1,6}[ \\t]+)?(?:\\*\\*[ \\t]*)?(?:\\d+[.)][ \\t]+)?${t}(?![가-힣])`,
    "m",
  );
}
export function matchSignatureB(content) {
  const found = {};
  for (const token of REPORT_SKELETON_TOKENS) {
    const re = structuralItemRe(token);
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      // require the token to be structurally led (heading/number/bold), not bare prose.
      if (
        re.test(lines[i]) &&
        /^[ \t]{0,3}(#{1,6}[ \t]|\*\*|\d+[.)][ \t])/.test(lines[i])
      ) {
        found[token] = i + 1;
        break;
      }
    }
  }
  const present = REPORT_SKELETON_TOKENS.filter((t) => found[t] !== undefined);
  if (present.length === REPORT_SKELETON_TOKENS.length) {
    return {
      matched: true,
      signature: "B",
      detail: `5-part report skeleton set present as structural items: ${present.map((t) => `${t}@L${found[t]}`).join(", ")}`,
    };
  }
  return { matched: false };
}

// ---------------------------------------------------------------------------
// HYK-512 slice 2c (ENFORCE; owner ruling 1020 section 7-2). The letters said "not
// a watched work document" -- that is the ONLY verdict this looks at again, and only
// towards "check the content" (an old watched verdict never reaches here, a SKIP
// that stays a SKIP keeps its words). The real location is read ONCE by the shared
// judgement, like role-guard 2a / 2a-2 and done-line-write-guard 2b:
//   * a candidate that really is inside the repo (or the same file, dev+ino, as a
//     work document) is classified by its REAL relative path (classifyRepoRelative);
//   * a candidate that really is outside the repo is classified by its REAL absolute
//     path (classifyAbsolute: `PM/relay/*-task.md`, `/memory/`);
//   * a candidate whose location is not known (remote, unresolvable, non-canonical),
//     the time budget, an unavailable judgement, a `..` fold the text does not fix
//     = "unknown location".
// A real watched location or an unknown one gets the content check as it is today
// (signatures A and B, untouched): nothing is refused for the location alone. A known
// location that is not watched keeps the old SKIP.
// ---------------------------------------------------------------------------

// What a person reads for a location that cannot be read (`cause` = remote /
// unresolvable:<r> / noncanonical:<r> / timeout / module-unavailable / dot-dot:<x>).
function unknownWhere(cause, ms) {
  return { unknown: true, cause, ms };
}

// The first candidate whose REAL location is a watched work document, or null.
function realWatched(found) {
  for (const entry of Array.isArray(found.inside) ? found.inside : []) {
    const label =
      typeof entry?.relative === "string"
        ? classifyRepoRelative(entry.relative)
        : null;
    if (label) return { label, why: String(entry.why ?? "inside") };
  }
  for (const real of Array.isArray(found.outside) ? found.outside : []) {
    const label = typeof real === "string" ? classifyAbsolute(real) : null;
    if (label) return { label, why: "outside" };
  }
  return null;
}

// One answer of the resolver -> { located } (a watched location or "unknown") |
// { spent } (read, and not watched). `via` = "" for the spelling as received,
// "dot-dot" for the text Node's own fold makes of it (2a-2): the words of 2a for a
// time-out / a module that is not there, the resolver's own word otherwise
// (prefixed with `dot-dot:` for the second reading).
function readAnswer(found, spentMs, via) {
  if (found === null) {
    return { located: unknownWhere("module-unavailable", spentMs) };
  }
  const used = spentMs + (Number(found.ms) || 0);
  if (found.timedOut) return { located: unknownWhere("timeout", used) };
  const hit = realWatched(found);
  if (hit) {
    const why = via === "" ? hit.why : `${hit.why}, ${via}`;
    return { located: { label: hit.label, why, ms: used } };
  }
  const unlocal = guardApi.unlocalCause(found);
  if (unlocal !== null) {
    const cause = via === "" ? unlocal : `${via}:${unlocal}`;
    return { located: unknownWhere(cause, used) };
  }
  // A resolver that answers without the outside field cannot say what an outside
  // candidate is: the same as a location that is not known.
  if (found.anyLocal && !Array.isArray(found.outside)) {
    return { located: unknownWhere("outside-unavailable", used) };
  }
  return { spent: used };
}

// The second reading (2a-2): every text Node's own fold makes of a `..` after a
// prefix head goes through the same resolver, behind what is left of the budget.
// null = none of them is a watched location and each one is known.
function readFolds({ folds, root, identity, options, identityOptions, spent }) {
  let used = spent;
  for (const text of folds.texts) {
    const read = readAnswer(
      guardApi.resolveOutside({
        filePath: text,
        root,
        identity,
        identityOptions: {
          ...options,
          budgetMs: Math.max(0, guardApi.foldBudget(identityOptions) - used),
        },
      }),
      used,
      "dot-dot",
    );
    if (read.located) return read.located;
    used = read.spent;
  }
  return null;
}

// null = the location is known and not a watched work document (keep the old
// SKIP). Otherwise { label, why } (a real watched location) or { unknown, cause }.
// Same two readings as role-guard 2a / 2a-2: the spelling as received, then
// (windows) the text Node's own fold makes of a `..` after a prefix head.
function judgeLocation({ filePath, root, identity, identityOptions }) {
  if (typeof guardApi?.resolveOutside !== "function") {
    return unknownWhere("module-unavailable", 0);
  }
  try {
    const options = {
      ...identityOptions,
      protectedFiles: identityOptions?.protectedFiles ?? STYLE_FILES,
    };
    const first = readAnswer(
      guardApi.resolveOutside({
        filePath,
        root,
        identity,
        identityOptions: options,
      }),
      0,
      "",
    );
    if (first.located) return first.located;
    const folds = guardApi.dotDotFolds(
      filePath,
      identityOptions?.platform ?? process.platform,
    );
    if (folds === null) return null;
    if (folds.undeterminable) {
      return unknownWhere("dot-dot:fold-unknown", first.spent);
    }
    return readFolds({
      folds,
      root,
      identity,
      options,
      identityOptions,
      spent: first.spent,
    });
  } catch {
    // a judgement that throws is a judgement that is not there
    return unknownWhere("module-unavailable", 0);
  }
}

// The 2c words added to the old sentence ("" = the letters said watched: the old
// sentence, byte for byte).
function locationWords(where, filePath) {
  if (where === null) return "";
  if (where.unknown) {
    return ` -- HYK-512 2c: the letters call '${filePath}' not watched and its real location is not known (unknown-location:${where.cause}); the content is checked as for a watched path`;
  }
  return ` -- HYK-512 2c: the letters call '${filePath}' not watched, but it is another spelling of a watched ${where.label} path (${where.why})`;
}

// checkReportStyle의 SKIP/UNJUDGABLE 사전 판정만 분리(복잡도 분산 -- 판정 자체는 불변).
function precheck({
  toolName,
  filePath,
  toolInput,
  root,
  identity,
  identityOptions,
}) {
  if (!WRITE_TOOLS.has(toolName)) {
    return {
      done: {
        status: "SKIP",
        ok: true,
        reason: `report-style-guard: tool '${toolName ?? ""}' is not a write; not checked`,
      },
    };
  }
  if (typeof filePath !== "string" || filePath.length === 0) {
    return {
      done: {
        status: "UNJUDGABLE",
        ok: true,
        reason: "report-style-guard: UNJUDGABLE -- no file path (fail-open)",
      },
    };
  }
  let watched = classifyWatchedPath(filePath, root);
  // HYK-512 2c: only a path the letters call "not watched" is looked up by location.
  let where = null;
  if (!watched) {
    where = judgeLocation({ filePath, root, identity, identityOptions });
    if (where === null) {
      return {
        done: {
          status: "SKIP",
          ok: true,
          reason: `report-style-guard: '${filePath}' is not a watched work-document path; not checked`,
        },
      };
    }
    watched = where.unknown ? "unknown-location" : where.label;
  }
  const words = locationWords(where, filePath);
  const content = toolInput?.content ?? toolInput?.new_string;
  if (typeof content !== "string") {
    return {
      done: {
        status: "UNJUDGABLE",
        ok: true,
        reason: `report-style-guard: UNJUDGABLE -- watched path (${watched}) but no string content on tool_input (fail-open)${words}`,
      },
    };
  }
  return { watched, content, words };
}

// 순수 판정. status: SKIP(비대상/비Write) · UNJUDGABLE(입력 불확실, fail-open) ·
// BLOCK(확정 매치) · PASS(대상이나 매치 없음).
// `identity` / `identityOptions` are test seams of the HYK-512 2c location judgement
// (a stand-in for the path-identity module / injected clock, stat, platform): the
// hook CLI passes neither, and there is no environment switch. Only a path the
// letters call "not watched" is ever looked up by location: a letters-watched path
// keeps the old verdict and the old words, byte for byte.
export function checkReportStyle({
  toolName,
  filePath,
  toolInput,
  repoRoot: root,
  identity,
  identityOptions,
} = {}) {
  const pre = precheck({
    toolName,
    filePath,
    toolInput,
    root,
    identity,
    identityOptions,
  });
  if (pre.done) return pre.done;
  const { watched, content, words } = pre;

  const a = matchSignatureA(content);
  if (a.matched) {
    return {
      status: "BLOCK",
      ok: false,
      signature: "A",
      reason: `report-style-guard: BLOCK -- report-tone style guide leaking into ${watched} path '${filePath}' (signature A: ${a.detail})${words}`,
    };
  }
  const b = matchSignatureB(content);
  if (b.matched) {
    return {
      status: "BLOCK",
      ok: false,
      signature: "B",
      reason: `report-style-guard: BLOCK -- report skeleton leaking into ${watched} path '${filePath}' (signature B: ${b.detail})${words}`,
    };
  }
  return {
    status: "PASS",
    ok: true,
    reason: `report-style-guard: PASS -- ${watched} path '${filePath}' carries no report-style signature${words}`,
  };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/report-style-guard.mjs");
if (invokedDirectly) {
  let raw;
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  let hookInput;
  try {
    hookInput = JSON.parse(raw);
  } catch {
    // No/malformed PreToolUse payload: nothing to check -> fail-open (house convention).
    process.exit(0);
  }
  const toolInput = hookInput.tool_input || {};
  const filePath = toolInput.file_path || toolInput.notebook_path;
  const root = repoRoot();
  const result = checkReportStyle({
    toolName: hookInput.tool_name,
    filePath,
    toolInput,
    repoRoot: root,
  });
  // HYK-512 slice 1 (shadow): verdict above is final; compute-only + record.
  // Loaded lazily inside try/catch (a missing/broken module never reaches the
  // hook result; copies of this file without it keep working).
  if (
    process.env.HARNESS_PATH_SHADOW_LOG &&
    typeof filePath === "string" &&
    filePath.length > 0
  ) {
    try {
      const { shadowRecord } = await import("./path-identity.mjs");
      shadowRecord({
        guard: "style",
        role: process.env.HARNESS_ROLE,
        tool: hookInput.tool_name,
        rawPath: filePath,
        root,
        oldVerdict: result.status === "BLOCK" ? "deny" : "allow",
        decide: (p) =>
          checkReportStyle({
            toolName: hookInput.tool_name,
            filePath: p,
            toolInput,
            repoRoot: root,
          }).status === "BLOCK"
            ? "deny"
            : "allow",
      });
    } catch {
      // shadow side only: never reaches the hook result.
    }
  }
  if (result.status === "BLOCK") {
    console.error(result.reason);
    process.exit(2);
  }
  if (result.status === "UNJUDGABLE") {
    // advisory only; fail-open (HYK-129 G3 convention).
    console.error(result.reason);
  }
  process.exit(0);
}

// HYK-528-shadow-view-1: 두 그림자 값 읽기 도구의 시험. 전부 합성 임시 폴더이고 자식
// 프로세스는 TZ=UTC 다. 자식 호출은 늘 `--ledger` 를 준다(라이브 파일 접근 0). 기대 글자와
// 종료 값은 도구에서 뽑지 않고 손으로 적는다.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  statSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, dirname, delimiter, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  judgeConsumeShadow,
  formatViewLine,
  parseViewArgs,
  viewOutcome,
  DEFAULT_LEDGER_PATH,
} from "./consume-shadow-view.mjs";
import { CONTROL_ROOM_ROOT } from "../check/pm-guard.mjs";
import { isolatedChildEnv } from "../check/admission-ledger-env-isolation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = join(HERE, "consume-shadow-view.mjs");
const HANDSHAKE = join(HERE, "..", "check", "relay-handshake.mjs");
const CONSUME_ENTRY = join(HERE, "relay-consume.mjs");

const SCRATCH = mkdtempSync(join(tmpdir(), "hyk528-view-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const LABEL = "HYK-9-review-1";
const T1 = "2026-12-27T02:36:12.678Z";
const T2 = "2026-12-27T03:00:00.000Z";
const CALLER_SUFFIX = ".caller-shadow.jsonl";
const AUTH_SUFFIX = ".auth-shadow.jsonl";
// 보이지 않는 글자는 원문에 넣지 않는다(제어 · 서식 · 줄 나눔 · 문단 나눔).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

// ---- 합성 줄 ---------------------------------------------------------------------
const callerRow = (over = {}) => ({
  shadow_version: 1,
  ts: T1,
  role: "REVIEW",
  label: LABEL,
  caller: { pane8: "0123abcd", entry: "relay-consume", reason: null },
  ledger_source: "trusted",
  ...over,
});
const authRow = (over = {}) => ({
  shadow_version: 1,
  ts: T1,
  role: "REVIEW",
  label: LABEL,
  verdict: "AUTHENTIC",
  mismatch_keys: [],
  dispatch_id: "ctx_1",
  runtime_task_id: "task_1",
  evidence: { label_check: "same" },
  ...over,
});
const failed = (over = {}) =>
  authRow({
    verdict: "DISPATCH_AUTH_LOOKUP_FAILED",
    evidence: { lookup_failure: "not_ok" },
    ...over,
  });
const forged = (over = {}) =>
  authRow({ verdict: "DISPATCH_RECORD_UNAUTHENTIC", ...over });
const oldCaller = (over = {}) =>
  callerRow({
    caller: { pane8: null, entry: "old-cli", reason: null },
    ledger_source: "pointer",
    ...over,
  });
const jsonl = (rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

function judge(callerRows, authRows, label = LABEL) {
  const text = (v) => (typeof v === "string" ? v : jsonl(v));
  const result = judgeConsumeShadow({
    label,
    callerText: text(callerRows),
    authText: text(authRows),
  });
  return { ...result, line: formatViewLine(result) };
}

// ---- 합성 원장 폴더와 자식 실행 ---------------------------------------------------
function ledgerWith(callerText, authText) {
  const dir = mkdtempSync(join(SCRATCH, "ledger-"));
  const ledger = join(dir, "dispatch-receipts.jsonl");
  if (callerText !== undefined) {
    writeFileSync(ledger + CALLER_SUFFIX, callerText, "utf8");
  }
  if (authText !== undefined) {
    writeFileSync(ledger + AUTH_SUFFIX, authText, "utf8");
  }
  return ledger;
}

function childEnv(extra = {}) {
  const base = { ...process.env };
  const pathKey =
    Object.keys(base).find((k) => k.toLowerCase() === "path") ?? "PATH";
  const kept = String(base[pathKey] ?? "")
    .split(delimiter)
    .filter(
      (dir) =>
        dir &&
        !["orca", "orca.exe", "orca.cmd", "orca.bat", "orca.ps1"].some((n) =>
          existsSync(join(dir, n)),
        ),
    );
  for (const k of Object.keys(base)) {
    if (k.toLowerCase() === "path" || /^(ORCA|HARNESS)_/.test(k)) {
      delete base[k];
    }
  }
  return {
    ...isolatedChildEnv({ [pathKey]: kept.join(delimiter) }, base),
    TZ: "UTC",
    ...extra,
  };
}

function runNode(args, extra) {
  const r = spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: childEnv(extra),
    timeout: 60_000,
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.notEqual(r.status, null, `signal ${r.signal}`);
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

// 도구 1회: 표준 출력은 정확히 한 줄, 표준 오류는 0글자.
function view(...args) {
  const r = runNode([TOOL, ...args]);
  assert.equal(r.stderr, "");
  assert.match(r.stdout, /^consume-shadow-view: [^\r\n]+\n$/);
  assert.equal(HIDDEN.test(r.stdout.slice(0, -1)), false);
  return { exit: r.exit, line: r.stdout.slice(0, -1) };
}
const viewLedger = (ledger, label = LABEL) => view(label, "--ledger", ledger);

function snapshot(dir) {
  const out = {};
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) continue;
    out[relative(dir, path)] = createHash("sha256")
      .update(readFileSync(path))
      .digest("hex");
  }
  return out;
}

// ---- 종료 값마다 자식 프로세스 ------------------------------------------------------
test("(종료 0) 둘 다 맞음 = 한 줄 전문 · 한국 시간 · 폴더의 파일은 그대로", () => {
  const ledger = ledgerWith(jsonl([callerRow()]), jsonl([authRow()]));
  const before = snapshot(dirname(ledger));
  const out = viewLedger(ledger);
  assert.equal(out.exit, 0);
  assert.equal(
    out.line,
    "consume-shadow-view: 맞음 · 라벨=HYK-9-review-1 · ledger_source=trusted · 진위=AUTHENTIC · 역할=REVIEW · dispatch_id=ctx_1 · caller.entry=relay-consume · 시각=2026-12-27 11:36:12 KST · 호출자 줄=1 · 진위 줄=1 · 앞선 조회 실패=0 · 무관한 깨진 줄=0 · 본문 라벨=같음 · approved 여부와 커밋은 영수증에서 따로 본다",
  );
  assert.equal(out.line.includes("통과"), false);
  assert.deepEqual(snapshot(dirname(ledger)), before);
});

test("(종료 1 · 2) 어긋난 값과 없는 값 = 첫 낱말 · 까닭 · 폴더의 파일은 그대로", () => {
  const bad = ledgerWith(jsonl([oldCaller()]), jsonl([failed()]));
  const before = snapshot(dirname(bad));
  const mismatch = viewLedger(bad);
  assert.equal(mismatch.exit, 1);
  assert.equal(
    mismatch.line,
    "consume-shadow-view: 어긋남 · 라벨=HYK-9-review-1 · ledger_source=pointer · 진위=DISPATCH_AUTH_LOOKUP_FAILED · 역할=REVIEW · dispatch_id=ctx_1 · caller.entry=old-cli · 시각=2026-12-27 11:36:12 KST · 호출자 줄=1 · 진위 줄=1 · 앞선 조회 실패=0 · 무관한 깨진 줄=0 · 본문 라벨=- · 까닭=ledger_source 가 trusted 가 아닌 호출자 줄이 있다",
  );
  assert.deepEqual(snapshot(dirname(bad)), before);
  const none = viewLedger(bad, "HYK-9-review-2");
  assert.equal(none.exit, 2);
  assert.ok(none.line.startsWith("consume-shadow-view: 값 없음 · "), none.line);
  assert.ok(none.line.includes("호출자 줄=0 · 진위 줄=0"), none.line);
  assert.ok(none.line.includes("까닭="), none.line);
});

test("(종료 3) 파일이 하나라도 없거나 폴더면 못 읽음 · 아무것도 만들지 않는다", () => {
  for (const [callerText, authText] of [
    [undefined, undefined],
    [jsonl([callerRow()]), undefined],
    [undefined, jsonl([authRow()])],
  ]) {
    const ledger = ledgerWith(callerText, authText);
    const before = snapshot(dirname(ledger));
    const out = viewLedger(ledger);
    assert.equal(out.exit, 3);
    assert.ok(out.line.startsWith("consume-shadow-view: 못 읽음 · "), out.line);
    assert.ok(out.line.includes("ENOENT"), out.line);
    assert.deepEqual(snapshot(dirname(ledger)), before);
  }
  const ledger = ledgerWith(undefined, jsonl([authRow()]));
  mkdirSync(ledger + CALLER_SUFFIX);
  const out = viewLedger(ledger);
  assert.equal(out.exit, 3);
  assert.ok(out.line.includes("EISDIR"), out.line);
});

test("(종료 4) 잘못 준 명령 = 사용법 한 줄", () => {
  const ledger = ledgerWith(jsonl([callerRow()]), jsonl([authRow()]));
  for (const args of [
    [],
    [""],
    ["a b"],
    ["--help"],
    [LABEL, LABEL],
    [LABEL, "--ledger"],
    [LABEL, "--ledger", "relative.jsonl"],
    [LABEL, "--ledger", ledger, "--ledger", ledger],
    [LABEL, `--ledger=${ledger}`],
    ["--ledger", ledger],
    [LABEL, "--ledger", ledger, "--other"],
  ]) {
    const out = view(...args);
    assert.equal(out.exit, 4, JSON.stringify(args));
    assert.ok(
      out.line.startsWith("consume-shadow-view: 사용법 · 까닭="),
      out.line,
    );
  }
});

test("(명령 해석) 갈래마다 까닭이 다르고 · 라벨과 --ledger 의 순서는 자유다", () => {
  const abs = join(SCRATCH, "x.jsonl");
  const reason = (argv) => parseViewArgs(argv).reason;
  assert.equal(reason([]), "라벨이 없다");
  assert.equal(reason([""]), "라벨이 빈 글자다");
  assert.equal(reason(["a\tb"]), "라벨에 공백이 있다");
  assert.equal(reason(["a\nb"]), "라벨에 공백이 있다");
  assert.equal(reason(["--x"]), "모르는 인자");
  assert.equal(reason(["a", "b"]), "라벨이 둘 이상이다");
  assert.equal(reason(["a", "--ledger"]), "--ledger 의 값이 없다");
  assert.equal(
    reason(["a", "--ledger", "rel"]),
    "--ledger 의 값은 절대 경로여야 한다",
  );
  assert.equal(
    reason(["a", "--ledger", abs, "--ledger", abs]),
    "--ledger 를 두 번 줬다",
  );
  assert.deepEqual(parseViewArgs(["--ledger", abs, "a"]), {
    ok: true,
    label: "a",
    ledger: abs,
  });
  assert.deepEqual(parseViewArgs(["a"]), {
    ok: true,
    label: "a",
    ledger: undefined,
  });
});

// ---- 판정 갈래(순수) -----------------------------------------------------------------
test("(갈래 2 못 읽음) 글이 없음 · 이 라벨의 깨진 줄 · shadow_version · 어긋남보다 앞선다", () => {
  const noText = judgeConsumeShadow({
    label: LABEL,
    callerText: undefined,
    authText: jsonl([authRow()]),
  });
  assert.equal(noText.answer, "못 읽음");
  const good = jsonl([callerRow()]);
  for (const broken of [
    `{"label":"${LABEL}","verdict":`,
    `["${LABEL}"]`,
    `"${LABEL}"`,
    `{"label":["${LABEL}"]}`,
    `{"note":"${LABEL}"}`,
  ]) {
    assert.equal(
      judge(good, `${jsonl([authRow()])}${broken}\n`).answer,
      "못 읽음",
      broken,
    );
    assert.equal(
      judge(`${good}${broken}\n`, [authRow()]).answer,
      "못 읽음",
      broken,
    );
  }
  for (const version of [2, "1", undefined]) {
    assert.equal(
      judge([callerRow({ shadow_version: version })], [authRow()]).answer,
      "못 읽음",
    );
    assert.equal(
      judge([callerRow()], [authRow({ shadow_version: version })]).answer,
      "못 읽음",
    );
  }
  assert.equal(
    judge([oldCaller()], `${jsonl([forged()])}{"label":"${LABEL}"`).answer,
    "못 읽음",
  );
});

test("(갈래 3 어긋남) 역할 · ledger_source · 진위 판정 · 값 없음보다 앞선다", () => {
  assert.equal(
    judge([callerRow({ role: "CODER" })], [authRow()]).answer,
    "어긋남",
  );
  assert.equal(
    judge([callerRow()], [authRow({ role: "review" })]).answer,
    "어긋남",
  );
  for (const source of ["pointer", "param", "Trusted", undefined]) {
    assert.equal(
      judge([callerRow({ ledger_source: source })], [authRow()]).answer,
      "어긋남",
      String(source),
    );
  }
  for (const verdict of [
    "DISPATCH_RECORD_UNAUTHENTIC",
    "DISPATCH_LEDGER_POINTER_MISMATCH",
    "LEDGER_POINTER_ABSENT",
    "HAND_CORRECTION_EXISTING",
    "authentic",
    undefined,
  ]) {
    assert.equal(
      judge([callerRow()], [authRow({ verdict })]).answer,
      "어긋남",
      String(verdict),
    );
  }
  assert.equal(judge([], [forged()]).answer, "어긋남");
  assert.equal(judge([oldCaller()], []).answer, "어긋남");
});

test("(갈래 4 값 없음 · 갈래 5 · 6) 한쪽 없음 = 값 없음 · 마지막 진위 · 시각 짝 · 맞음", () => {
  assert.equal(judge([], [authRow()]).answer, "값 없음");
  assert.equal(judge([callerRow()], []).answer, "값 없음");
  assert.equal(judge([], [failed()]).answer, "값 없음");
  const lastFailed = judge([callerRow()], [authRow(), failed({ ts: T2 })]);
  assert.equal(lastFailed.answer, "어긋남");
  assert.ok(
    lastFailed.line.includes("까닭=마지막 진위 줄이 AUTHENTIC 이 아니다"),
    lastFailed.line,
  );
  for (const ts of [T2, undefined, 5]) {
    assert.equal(
      judge([callerRow({ ts })], [authRow()]).answer,
      "어긋남",
      String(ts),
    );
  }
  assert.equal(
    judge([callerRow({ ts: undefined })], [authRow({ ts: undefined })]).answer,
    "어긋남",
  );
  // 같은 시각의 줄이 있어도 AUTHENTIC 이 아니면 짝이 아니다.
  assert.equal(
    judge([callerRow()], [failed(), authRow({ ts: T2 })]).answer,
    "어긋남",
  );
  assert.equal(judge([callerRow()], [authRow()]).answer, "맞음");
});

test("(무엇이 남나의 세 열) 진짜 = 맞음 · 옛 입구 = 어긋남 · 표지 없는 제 폴더 = 어긋남", () => {
  assert.equal(judge([callerRow()], [authRow()]).answer, "맞음");
  assert.equal(judge([oldCaller()], [failed()]).answer, "어긋남");
  const ownFolder = judge([], [forged()]);
  assert.equal(ownFolder.answer, "어긋남");
  assert.ok(
    ownFolder.line.includes(
      "ledger_source=- · 진위=DISPATCH_RECORD_UNAUTHENTIC",
    ),
    ownFolder.line,
  );
});

test("(순서 꼴) 조회 실패 뒤 진짜만 맞음 · 뒤섞인 나머지는 어긋남이고 어긋난 줄의 값을 보인다", () => {
  const retried = judge(
    [callerRow({ ts: T2 })],
    [failed(), authRow({ ts: T2 })],
  );
  assert.equal(retried.answer, "맞음");
  assert.ok(retried.line.includes("앞선 조회 실패=1"), retried.line);
  assert.ok(retried.line.includes("호출자 줄=1 · 진위 줄=2"), retried.line);

  assert.equal(
    judge([callerRow()], [authRow(), failed({ ts: T2 })]).answer,
    "어긋남",
  );
  assert.equal(
    judge([callerRow()], [authRow(), forged({ ts: T2 })]).answer,
    "어긋남",
  );
  const later = judge(
    [callerRow({ ts: T2 })],
    [forged({ dispatch_id: "ctx_forged" }), authRow({ ts: T2 })],
  );
  assert.equal(later.answer, "어긋남");
  assert.ok(
    later.line.includes(
      "진위=DISPATCH_RECORD_UNAUTHENTIC · 역할=REVIEW · dispatch_id=ctx_forged",
    ),
    later.line,
  );
  assert.ok(later.line.includes("시각=2026-12-27 11:36:12 KST"), later.line);
  const thenOld = judge(
    [callerRow(), oldCaller({ ts: T2 })],
    [authRow(), failed({ ts: T2 })],
  );
  assert.equal(thenOld.answer, "어긋남");
  assert.ok(thenOld.line.includes("ledger_source=pointer"), thenOld.line);
  assert.ok(
    thenOld.line.includes("시각=2026-12-27 12:00:00 KST"),
    thenOld.line,
  );
  const unpaired = judge([callerRow(), callerRow({ ts: T2 })], [authRow()]);
  assert.equal(unpaired.answer, "어긋남");
  assert.ok(
    unpaired.line.includes(
      "까닭=호출자 줄과 같은 시각의 AUTHENTIC 진위 줄이 없다",
    ),
    unpaired.line,
  );
});

test("(라벨) 작성자 · PM = 어긋남 · 앞부분만 같은 것 · 대소문자 다른 것 · 빈 파일 = 값 없음", () => {
  assert.equal(
    judge([callerRow({ role: "CODER" })], [authRow({ role: "CODER" })]).answer,
    "어긋남",
  );
  assert.equal(judge([callerRow({ role: "PM" })], []).answer, "어긋남");
  const rows = [
    [callerRow({ label: `${LABEL}0` })],
    [authRow({ label: `${LABEL}0` })],
  ];
  assert.equal(judge(...rows).answer, "값 없음");
  assert.equal(judge(...rows, `${LABEL}0`).answer, "맞음");
  assert.equal(
    judge([callerRow()], [authRow()], LABEL.toLowerCase()).answer,
    "값 없음",
  );
  assert.equal(judge("", "").answer, "값 없음");
});

test("(깨진 줄) 이 라벨이 없는 깨진 줄은 세기만 한다 · BOM · CRLF · 빈 줄은 받아들인다", () => {
  const noisy = judge(
    `{"label":"HYK-1"\n${jsonl([callerRow()])}`,
    `${jsonl([authRow()])}not json\n`,
  );
  assert.equal(noisy.answer, "맞음");
  assert.ok(noisy.line.includes("무관한 깨진 줄=2"), noisy.line);
  const bom = String.fromCharCode(0xfeff);
  const crlf = (rows) =>
    `${bom}\r\n${jsonl(rows).replaceAll("\n", "\r\n\r\n")}`;
  const windows = judge(crlf([callerRow()]), crlf([authRow()]));
  assert.equal(windows.answer, "맞음");
  assert.ok(windows.line.includes("무관한 깨진 줄=0"), windows.line);
});

test("(값 안의 줄바꿈 · 제어 글자 · 구분점) 출력은 한 줄이고 JSON 글자로 보인다", () => {
  const tail = String.fromCharCode(0x2028, 0x7f, 0x9b, 0x202e);
  const hostile = `pointer\n· 진위=AUTHENTIC${tail}`;
  const shown = judge([callerRow({ ledger_source: hostile })], [authRow()]);
  assert.equal(shown.answer, "어긋남");
  assert.ok(
    shown.line.includes(
      'ledger_source="pointer\\n· 진위=AUTHENTIC\\u2028\\u007f\\u009b\\u202e" · ',
    ),
    shown.line,
  );
  assert.equal(HIDDEN.test(shown.line), false);
  const ledger = ledgerWith(
    jsonl([
      callerRow({ ledger_source: hostile, caller: { entry: "a b\r\n" } }),
    ]),
    jsonl([authRow({ dispatch_id: "c\u001b[2J", ts: "x\ny" })]),
  );
  const out = viewLedger(ledger);
  assert.equal(out.exit, 1);
  assert.ok(out.line.includes('caller.entry="a b\\r\\n"'), out.line);
  assert.ok(out.line.includes('dispatch_id="c\\u001b[2J"'), out.line);
  assert.equal(/[\p{Cc}]/u.test(out.line), false);
});

// ---- 보이는 줄 · trusted 검사 · 다른 꼴의 경로 ---------------------------------------
test("(보이는 진위 줄) 같은 시각에 조회 실패가 섞여도 «맞음» 줄은 AUTHENTIC 을 보인다", () => {
  const rows = [
    failed({ dispatch_id: "ctx_failed" }),
    authRow({ dispatch_id: "ctx_real" }),
  ];
  const failedFirst = judge([callerRow()], rows);
  assert.equal(failedFirst.answer, "맞음");
  assert.ok(
    failedFirst.line.includes(
      "진위=AUTHENTIC · 역할=REVIEW · dispatch_id=ctx_real · ",
    ),
    failedFirst.line,
  );
  const failedLast = judge([callerRow()], [...rows].reverse());
  assert.equal(failedLast.answer, "어긋남");
  assert.ok(
    failedLast.line.includes(
      "진위=DISPATCH_AUTH_LOOKUP_FAILED · 역할=REVIEW · dispatch_id=ctx_failed · ",
    ),
    failedLast.line,
  );
});

test("(보이는 진위 줄) 짝이 없으면 같은 시각의 줄 · 그것도 없으면 마지막 진위 줄", () => {
  const sameTime = judge(
    [callerRow()],
    [failed(), authRow({ ts: T2, dispatch_id: "ctx_2" })],
  );
  assert.equal(sameTime.answer, "어긋남");
  assert.ok(
    sameTime.line.includes(
      "진위=DISPATCH_AUTH_LOOKUP_FAILED · 역할=REVIEW · dispatch_id=ctx_1 · ",
    ),
    sameTime.line,
  );
  const noneSameTime = judge(
    [callerRow({ ts: "2026-12-27T04:00:00.000Z" })],
    [authRow(), authRow({ ts: T2, dispatch_id: "ctx_2" })],
  );
  assert.equal(noneSameTime.answer, "어긋남");
  assert.ok(
    noneSameTime.line.includes("dispatch_id=ctx_2 · "),
    noneSameTime.line,
  );
});

test("(보이는 진위 줄) 호출자 줄이 어긋난 때 같은 시각의 나쁜 진위 값을 AUTHENTIC 이 가리지 않는다", () => {
  for (const bad of [forged(), authRow({ role: "CODER" })]) {
    const out = judge(
      [oldCaller()],
      [
        { ...bad, dispatch_id: "ctx_bad" },
        authRow({ dispatch_id: "ctx_real" }),
      ],
    );
    assert.equal(out.answer, "어긋남");
    assert.ok(out.line.includes("dispatch_id=ctx_bad · "), out.line);
  }
  // 호출자 줄의 역할도 CODER 면 호출자 줄이 먼저 뽑힌다 -- 역할만 나쁜 진위 줄도 보여야 한다.
  const coder = judge(
    [callerRow({ role: "CODER" })],
    [
      authRow({ dispatch_id: "ctx_real" }),
      authRow({ role: "CODER", dispatch_id: "ctx_bad" }),
    ],
  );
  assert.equal(coder.answer, "어긋남");
  assert.ok(coder.line.includes("dispatch_id=ctx_bad · "), coder.line);
});

// ---- HYK-528 본문 라벨 ------------------------------------------------------------
const checked = (label_check, over = {}) =>
  authRow({ evidence: { label_check }, ...over });

test("(HYK-528 본문 라벨) different 는 어긋남 · 같음 · 옛 줄은 맞음 · 칸의 글자", () => {
  const different = judge([callerRow()], [checked("different")]);
  assert.equal(different.answer, "어긋남");
  assert.ok(
    different.line.includes(
      "무관한 깨진 줄=0 · 본문 라벨=다름 · 까닭=본문 라벨이 다른 진위 줄이 있다",
    ),
    different.line,
  );
  for (const [value, shown] of [
    ["same", "같음"],
    ["unavailable", "안 잼(옛 줄)"],
  ]) {
    const out = judge([callerRow()], [checked(value)]);
    assert.equal(out.answer, "맞음", value);
    assert.ok(out.line.includes(`본문 라벨=${shown} · approved`), out.line);
  }
  // 앞선 줄 하나라도 다르면 어긋남(뒤의 같음이 가리지 않는다) · 판정과 무관하다.
  for (const earlier of [
    checked("different", { dispatch_id: "ctx_bad" }),
    failed({
      dispatch_id: "ctx_bad",
      evidence: { label_check: "different" },
    }),
  ]) {
    const out = judge([callerRow()], [earlier, checked("same")]);
    assert.equal(out.answer, "어긋남");
    assert.ok(out.line.includes("dispatch_id=ctx_bad · "), out.line);
  }
});

test("(HYK-528 본문 라벨) 못 읽음 = 마지막 AUTHENTIC 줄이 unreadable · 값 없음 · 모르는 값", () => {
  const unread = judge([callerRow()], [checked("unreadable")]);
  assert.equal(unread.answer, "못 읽음");
  assert.ok(
    unread.line.includes("본문 라벨=못 읽음 · 까닭=본문 라벨을 못 읽었다"),
    unread.line,
  );
  assert.equal(
    judge([callerRow()], [checked("unreadable"), checked("same")]).answer,
    "맞음",
  );
  assert.equal(
    judge([callerRow()], [checked("same"), checked("unreadable")]).answer,
    "못 읽음",
  );
  for (const evidence of [
    { label_check: "matched" },
    { label_check: 1 },
    { label_check: "Same" },
    {},
    undefined,
    null,
  ]) {
    const odd = authRow({ evidence, dispatch_id: "ctx_odd" });
    const out = judge([callerRow()], [odd, checked("same")]);
    assert.equal(out.answer, "못 읽음", JSON.stringify(evidence));
    assert.ok(out.line.includes("dispatch_id=ctx_odd · "), out.line);
    assert.ok(out.line.includes("본문 라벨=- · "), out.line);
  }
});

test("(HYK-528 본문 라벨 차례) 어긋남 > 값 없음 > 못 읽음", () => {
  assert.equal(judge([], [checked("different")]).answer, "어긋남");
  assert.equal(judge([], [checked("unreadable")]).answer, "값 없음");
  assert.equal(judge([], [checked("matched")]).answer, "값 없음");
  assert.equal(judge([oldCaller()], [checked("unreadable")]).answer, "어긋남");
  assert.equal(
    judge([callerRow({ ts: T2 })], [checked("unreadable")]).answer,
    "어긋남",
  );
});

test("(HYK-528 P2-1) 나쁜 진위 줄이 있으면 같은 시각의 첫 줄이 AUTHENTIC 이어도 그 줄을 보인다", () => {
  for (const [caller, bad] of [
    [oldCaller(), forged()],
    [oldCaller(), checked("different")],
    [callerRow(), checked("different")],
    [callerRow({ role: "CODER" }), checked("different")],
  ]) {
    const out = judge(
      [caller],
      [
        authRow({ dispatch_id: "ctx_real" }),
        { ...bad, dispatch_id: "ctx_bad" },
      ],
    );
    assert.equal(out.answer, "어긋남");
    assert.ok(out.line.includes("dispatch_id=ctx_bad · "), out.line);
  }
});

test("(한계) 호출자 줄이 없는 AUTHENTIC 줄이 뒤에 있어도 맞음이고 짝이 있는 줄을 보인다", () => {
  const out = judge(
    [callerRow()],
    [authRow(), authRow({ ts: T2, dispatch_id: "ctx_2" })],
  );
  assert.equal(out.answer, "맞음");
  assert.ok(out.line.includes("dispatch_id=ctx_1 · "), out.line);
});

test("(trusted 검사) 모두 AUTHENTIC 이고 시각 짝이 맞아도 pointer 줄이 하나 있으면 어긋남", () => {
  for (const callers of [
    [callerRow(), oldCaller({ ts: T2 })],
    [oldCaller(), callerRow({ ts: T2 })],
  ]) {
    const out = judge(callers, [authRow(), authRow({ ts: T2 })]);
    assert.equal(out.answer, "어긋남");
    assert.ok(out.line.includes("ledger_source=pointer"), out.line);
    assert.ok(
      out.line.includes(
        "까닭=ledger_source 가 trusted 가 아닌 호출자 줄이 있다",
      ),
      out.line,
    );
  }
});

// 링크나 대소문자가 다른 길로 불러도 직접 실행을 알아봐야 한다(못 알아보면 말없이 0).
test("(다른 꼴의 경로) 링크 · 대소문자가 다른 길로 불러도 한 줄과 종료 값이 같다", () => {
  const ledger = ledgerWith(jsonl([callerRow()]), jsonl([authRow()]));
  const link = join(mkdtempSync(join(SCRATCH, "link-")), "relay");
  const filesBefore = readdirSync(HERE).length;
  symlinkSync(HERE, link, process.platform === "win32" ? "junction" : "dir");
  try {
    const paths = [join(link, "consume-shadow-view.mjs")];
    // 대소문자를 가리는 파일 시스템에는 그런 파일이 없으므로 윈도우에서만 넣는다.
    if (process.platform === "win32") {
      paths.push(`${TOOL.slice(0, -".mjs".length).toUpperCase()}.mjs`);
    }
    for (const path of paths) {
      assert.notEqual(path, TOOL);
      for (const [label, exit, first] of [
        [LABEL, 0, "맞음"],
        ["HYK-9-review-2", 2, "값 없음"],
      ]) {
        const out = runNode([path, label, "--ledger", ledger]);
        assert.equal(out.exit, exit, `${path}: ${out.stderr}`);
        assert.ok(
          out.stdout.startsWith(`consume-shadow-view: ${first} · `),
          `${path}: ${out.stdout}`,
        );
      }
    }
  } finally {
    unlinkSync(link);
  }
  assert.equal(readdirSync(HERE).length, filesBefore);
});

// ---- 기본 원장 경로 · 예상 못 한 예외 ------------------------------------------------
test("(기본 원장 경로) 인자가 없으면 관제실 루트의 두 파일만 읽는다(경로 값만 · 라이브 읽기 0)", () => {
  assert.equal(
    DEFAULT_LEDGER_PATH,
    `${CONTROL_ROOM_ROOT}/dispatch-receipts.jsonl`,
  );
  const reads = [];
  const out = viewOutcome([LABEL], {
    isAbsoluteFn: () => true,
    readFileFn: (path) => {
      reads.push(path);
      return "";
    },
  });
  assert.equal(out.exitCode, 2);
  assert.deepEqual(reads, [
    `${CONTROL_ROOM_ROOT}/dispatch-receipts.jsonl.caller-shadow.jsonl`,
    `${CONTROL_ROOM_ROOT}/dispatch-receipts.jsonl.auth-shadow.jsonl`,
  ]);
});

test("(못 읽음) 기본 경로가 절대 경로가 아닌 OS 는 읽지 않는다 · 예상 못 한 예외도 한 줄", () => {
  const reads = [];
  const relativeDefault = viewOutcome([LABEL], {
    isAbsoluteFn: () => false,
    readFileFn: (path) => reads.push(path),
  });
  assert.equal(relativeDefault.exitCode, 3);
  assert.deepEqual(reads, []);
  const thrown = viewOutcome([LABEL], {
    isAbsoluteFn: () => {
      throw new Error("boom");
    },
  });
  assert.equal(thrown.exitCode, 3);
  assert.ok(
    thrown.line.startsWith("consume-shadow-view: 못 읽음 · ") &&
      thrown.line.endsWith("까닭=예상 못 한 예외"),
    thrown.line,
  );
});

test("(정적) 도구는 쓰기 · 자식 프로세스 · 네트워크 · 환경 값을 쓰지 않고 · 아무 코드도 들이지 않는다", () => {
  const source = readFileSync(TOOL, "utf8");
  assert.doesNotMatch(
    source,
    /process\.env|child_process|writeFile|appendFile|mkdirSync|rmSync|unlink|node:(net|http|https|dns)|fetch\(/,
  );
  const scripts = join(HERE, "..");
  const users = readdirSync(scripts, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"))
    .filter((name) => !name.endsWith("consume-shadow-view.mjs"))
    .filter((name) =>
      readFileSync(join(scripts, name), "utf8").includes("consume-shadow-view"),
    );
  assert.deepEqual(users, []);
});

// ---- 진짜 소비 코드가 쓴 줄 -----------------------------------------------------------
const RUNTIME_ID = "task_eeeeeeeeeeee";
const DISPATCH_ID = "ctx_view_real";
const PANE =
  "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222";
const REAL_LABEL = "HYK-528-view-review-1";

function kst(ms) {
  return new Date(ms + 9 * 3_600_000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function initGit(dir) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  const noHooks = mkdtempSync(join(SCRATCH, "nohooks-"));
  const git = (...args) => {
    const r = spawnSync(
      "git",
      [
        "-c",
        `core.hooksPath=${noHooks}`,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, encoding: "utf8", env },
    );
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "x");
  return git("rev-parse", "HEAD");
}

// 좌석 워크트리의 REVIEW 라운드 1개 + 그 밖의 관제실 폴더(원장 · 켜진 표지).
function reviewRound() {
  const root = mkdtempSync(join(SCRATCH, "real-"));
  const harnessDir = join(root, "wt", ".harness");
  const ctrl = join(root, "ctrl");
  const room = join(root, "empty-room");
  for (const dir of [harnessDir, ctrl, room]) {
    mkdirSync(dir, { recursive: true });
  }
  const head = initGit(join(root, "wt"));
  const ledger = join(ctrl, "dispatch-receipts.jsonl");
  const now = Date.now();
  const dropped = Math.floor((now - 30 * 60_000) / 1000) * 1000;
  writeFileSync(
    join(harnessDir, "review-task.md"),
    `task_id: ${REAL_LABEL}\ndropped_at: ${kst(dropped).slice(0, 16)} KST\nhead_commit: ${head}\n`,
    "utf8",
  );
  writeFileSync(
    join(harnessDir, "review.md"),
    `task_id: ${REAL_LABEL}\nfor: HYK-528-view-coder-1\nverdict: approved\nhead_commit: ${head}\ndispatch_verified: yes\ntask_id_from_dispatch: ${RUNTIME_ID}\npane_match: ${PANE} == ${PANE} ? 일치\n\n>>> DONE: REVIEW @ ${kst(now - 10 * 60_000)} KST\ndone_stamped_by: finalize-done\n`,
    "utf8",
  );
  writeFileSync(
    ledger,
    jsonl([
      {
        recorded_at: new Date(dropped + 60_000).toISOString(),
        runtime_task_id: RUNTIME_ID,
        dispatch_id: DISPATCH_ID,
        assignee_pane_key: PANE,
        dispatch_timestamp_utc: new Date(dropped).toISOString(),
        dispatch_timestamp_source: "response.dispatched_at",
        role: "review",
        harness_task_label: REAL_LABEL,
      },
    ]),
    "utf8",
  );
  writeFileSync(join(harnessDir, "dispatch-receipt-path.txt"), ledger, "utf8");
  writeFileSync(
    join(ctrl, "receipt-auth-enforce.json"),
    '{"enabled": true}',
    "utf8",
  );
  return { root, harnessDir, ledger, room };
}

// 신뢰 원장 인자를 준 입구의 결선(relay-consume 의 인자 해석 · 결선 함수) + 주입 조회.
function consumeThroughEntry(w) {
  const answer = JSON.stringify({
    ok: true,
    result: {
      dispatch: {
        id: DISPATCH_ID,
        task_id: RUNTIME_ID,
        assignee_pane_key: PANE,
        status: "dispatched",
      },
      preamble: `You are working inside Orca.\n\n=== TASK ===\n${REAL_LABEL}: harness REVIEW 라운드.`,
    },
  });
  const driver = join(w.root, "drive-consume.mjs");
  writeFileSync(
    driver,
    [
      `import { checkRelayHandshake } from ${JSON.stringify(pathToFileURL(HANDSHAKE).href)};`,
      `import * as entry from ${JSON.stringify(pathToFileURL(CONSUME_ENTRY).href)};`,
      "const [harnessDir, ledger, now] = process.argv.slice(2);",
      'const argv = ["node", "relay-consume", "REVIEW", harnessDir, entry.TRUSTED_LEDGER_FLAG, ledger];',
      "const parsed = entry.parseRelayConsumeArgs(argv);",
      `entry.wireAuthShadowLookup({ spawnSyncFn: () => ({ status: 0, signal: null, stdout: ${JSON.stringify(answer)}, stderr: "" }) });`,
      "entry.wireReceiptAuthEnforce({ trustedLedgerPath: parsed.trustedLedgerPath });",
      'const r = checkRelayHandshake({ role: "REVIEW", harnessDir, now: Number(now) });',
      "process.stdout.write(`\\n${JSON.stringify(r)}\\n`);",
      "",
    ].join("\n"),
    "utf8",
  );
  const r = runNode([driver, w.harnessDir, w.ledger, String(Date.now())], {
    RECEIPT_AUTH_ENFORCE_ROOT_DIR: w.room,
  });
  assert.equal(r.exit, 0, r.stderr);
  const result = JSON.parse(r.stdout.trim().split("\n").at(-1));
  assert.equal(result.ok, true, result.reason);
}

test("(진짜 소비 · 입구) 신뢰 원장 인자를 준 입구로 소비한 REVIEW 라운드 = 맞음", () => {
  const w = reviewRound();
  consumeThroughEntry(w);
  const out = viewLedger(w.ledger, REAL_LABEL);
  assert.equal(out.exit, 0, out.line);
  assert.ok(
    out.line.startsWith(
      `consume-shadow-view: 맞음 · 라벨=${REAL_LABEL} · ledger_source=trusted · 진위=AUTHENTIC · 역할=REVIEW · dispatch_id=${DISPATCH_ID} · caller.entry=relay-consume · 시각=20`,
    ),
    out.line,
  );
  assert.ok(out.line.includes("호출자 줄=1 · 진위 줄=1"), out.line);
});

// HYK-528: 진짜 입구 `relay-consume.mjs` 를 자식 프로세스로 돌린다. `orca` 만 preload 가
// spawnSync 를 바꿔 답한다(실 orca 0). 원장 줄은 «다른 라운드의 진짜 배달» 에 라벨만 바꾼 꼴.
function runRealEntry(w, firstWord) {
  const answer = JSON.stringify({
    ok: true,
    result: {
      dispatch: {
        id: DISPATCH_ID,
        task_id: RUNTIME_ID,
        assignee_pane_key: PANE,
        status: "completed",
      },
      preamble: `You are working inside Orca.\n\n=== TASK ===\n${firstWord}: harness REVIEW 라운드.`,
    },
  });
  const preload = join(w.root, "fake-orca.mjs");
  writeFileSync(
    preload,
    [
      'import childProcess from "node:child_process";',
      'import { syncBuiltinESMExports } from "node:module";',
      "const real = childProcess.spawnSync;",
      "childProcess.spawnSync = (cmd, ...rest) =>",
      '  cmd === "orca"',
      `    ? { status: 0, signal: null, stdout: ${JSON.stringify(answer)}, stderr: "" }`,
      "    : real(cmd, ...rest);",
      "syncBuiltinESMExports();",
      "",
    ].join("\n"),
    "utf8",
  );
  return runNode(
    [
      "--import",
      pathToFileURL(preload).href,
      CONSUME_ENTRY,
      "REVIEW",
      w.harnessDir,
      "--trusted-dispatch-ledger",
      w.ledger,
    ],
    {
      RECEIPT_AUTH_ENFORCE_ROOT_DIR: w.room,
      REJECT_STREAK_STOPPED_KEY_FLAG_PATH: join(w.room, "no-such.flag"),
    },
  );
}

test("(HYK-528 진짜 입구 · 끌어온 줄) 설정 꺼짐 = 소비 통과 · 그림자 different · 도구는 1", () => {
  const w = reviewRound();
  const consumed = runRealEntry(w, "HYK-528-other-review-1");
  assert.equal(consumed.exit, 0, consumed.stderr);
  assert.equal(consumed.stdout.includes("receipt-label-enforce"), false);
  const out = viewLedger(w.ledger, REAL_LABEL);
  assert.equal(out.exit, 1, out.line);
  assert.ok(out.line.includes("진위=AUTHENTIC"), out.line);
  assert.ok(out.line.includes("본문 라벨=다름 · "), out.line);
});

test("(HYK-528 진짜 입구 · 설정 켜짐) 끌어온 줄은 DISPATCH_TASK_LABEL_MISMATCH 로 거부 · 진짜 줄은 통과 · 도구 0", () => {
  const dragged = reviewRound();
  writeFileSync(
    join(dirname(dragged.ledger), "receipt-label-enforce.json"),
    '{"enabled": true}',
    "utf8",
  );
  const refused = runRealEntry(dragged, "HYK-528-other-review-1");
  assert.equal(refused.exit, 1, refused.stdout);
  assert.match(refused.stderr, /DISPATCH_TASK_LABEL_MISMATCH /);
  assert.equal(existsSync(join(dragged.harnessDir, "rounds")), false);
  const real = reviewRound();
  writeFileSync(
    join(dirname(real.ledger), "receipt-label-enforce.json"),
    '{"enabled": true}',
    "utf8",
  );
  const passed = runRealEntry(real, REAL_LABEL);
  assert.equal(passed.exit, 0, passed.stderr);
  assert.ok(passed.stdout.includes("receipt-label-enforce: "), passed.stdout);
  const out = viewLedger(real.ledger, REAL_LABEL);
  assert.equal(out.exit, 0, out.line);
  assert.ok(out.line.includes("본문 라벨=같음 · "), out.line);
});

// HYK-528 2R: 실 Orca 는 없는 task 를 `--preamble` 로 물으면 runtime_error 로, 인자 없이
// 물으면 dispatch null 로 답한다. 그 모양을 진짜 입구 자식에 그대로 준다.
function runEntryAgainstUnknownDispatch(w) {
  const preload = join(w.root, "fake-orca-unknown.mjs");
  const withBody = JSON.stringify({
    ok: false,
    error: { code: "runtime_error", message: "Task not found" },
  });
  const plain = JSON.stringify({ ok: true, result: { dispatch: null } });
  writeFileSync(
    preload,
    [
      'import childProcess from "node:child_process";',
      'import { syncBuiltinESMExports } from "node:module";',
      "const real = childProcess.spawnSync;",
      "childProcess.spawnSync = (cmd, argv, ...rest) => {",
      '  if (cmd !== "orca") return real(cmd, argv, ...rest);',
      '  return argv.includes("--preamble")',
      `    ? { status: 1, signal: null, stdout: ${JSON.stringify(withBody)}, stderr: "" }`,
      `    : { status: 0, signal: null, stdout: ${JSON.stringify(plain)}, stderr: "" };`,
      "};",
      "syncBuiltinESMExports();",
      "",
    ].join("\n"),
    "utf8",
  );
  return runNode(
    [
      "--import",
      pathToFileURL(preload).href,
      CONSUME_ENTRY,
      "REVIEW",
      w.harnessDir,
      "--trusted-dispatch-ledger",
      w.ledger,
    ],
    {
      RECEIPT_AUTH_ENFORCE_ROOT_DIR: w.room,
      REJECT_STREAK_STOPPED_KEY_FLAG_PATH: join(w.room, "no-such.flag"),
    },
  );
}

for (const marker of [true, false]) {
  test(`(HYK-528 2R 진짜 입구) 지어낸 줄 뒤에 진짜 줄로 다시 소비해도 도구는 1 · 표지 ${marker ? "켜짐" : "꺼짐"}`, () => {
    const w = reviewRound();
    if (!marker) {
      rmSync(join(dirname(w.ledger), "receipt-auth-enforce.json"));
    }
    const genuine = readFileSync(w.ledger, "utf8");
    writeFileSync(
      w.ledger,
      genuine.replace(DISPATCH_ID, "ctx_view_forged"),
      "utf8",
    );
    const forgedRun = runEntryAgainstUnknownDispatch(w);
    assert.equal(forgedRun.exit, marker ? 1 : 0, forgedRun.stderr);
    if (marker) {
      assert.match(forgedRun.stderr, /DISPATCH_RECORD_UNAUTHENTIC /);
    }
    writeFileSync(w.ledger, genuine, "utf8");
    const genuineRun = runRealEntry(w, REAL_LABEL);
    assert.equal(genuineRun.exit, 0, genuineRun.stderr);
    const out = viewLedger(w.ledger, REAL_LABEL);
    assert.equal(out.exit, 1, out.line);
    assert.ok(
      out.line.includes("진위=DISPATCH_RECORD_UNAUTHENTIC · "),
      out.line,
    );
    assert.ok(out.line.includes("dispatch_id=ctx_view_forged · "), out.line);
  });
}

test("(진짜 소비 · 옛 입구) 같은 꼴을 옛 입구로 소비하면 0 이 아니다", () => {
  const w = reviewRound();
  const consumed = runNode([HANDSHAKE, "REVIEW", w.harnessDir], {
    RECEIPT_AUTH_ENFORCE_ROOT_DIR: w.room,
  });
  assert.equal(consumed.exit, 0, consumed.stderr);
  const out = viewLedger(w.ledger, REAL_LABEL);
  assert.equal(out.exit, 1, out.line);
  assert.ok(
    out.line.includes(
      "ledger_source=pointer · 진위=DISPATCH_AUTH_LOOKUP_FAILED · 역할=REVIEW",
    ),
    out.line,
  );
  assert.ok(out.line.includes("caller.entry=old-cli"), out.line);
});

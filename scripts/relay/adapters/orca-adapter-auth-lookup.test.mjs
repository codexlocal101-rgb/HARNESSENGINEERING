// HYK-390 + HYK-392: 어댑터의 Orca «진위 조회» (createDispatchAuthLookup) 와
// createOrcaExecFn 의 시한 옵션. 전부 주입 stub -- 실 `orca` 실행 0.
// 마지막 시험은 어댑터 조회를 relay-handshake 소비 경로(그림자)에 결선해 «어댑터를
// 통한 조회 → 그림자 기록 → 소비 무변»을 프로덕션 진입점으로 이어 본다.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createDispatchAuthLookup,
  createOrcaExecFn,
  DISPATCH_AUTH_LOOKUP_TIMEOUT_MS,
} from "./orca-adapter.mjs";
import {
  checkRelayHandshake,
  configureAuthShadowDefaults,
} from "../../check/relay-handshake.mjs";

const SCRATCH = mkdtempSync(join(tmpdir(), "hyk390-adapter-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const showResponse = (dispatch) => ({ ok: true, result: { dispatch } });
const DISPATCH = {
  id: "ctx_1",
  task_id: "task_aaaaaaaaaaaa",
  assignee_pane_key: "p1:p2",
  status: "dispatched",
  assignee_handle: "term_secret_handle",
};

test("조회는 dispatch-show --task <id> --json 한 번만 부른다(읽기 전용 argv)", () => {
  const calls = [];
  const lookup = createDispatchAuthLookup({
    execFn: (argv) => {
      calls.push(argv);
      return showResponse(DISPATCH);
    },
  });
  const out = lookup({ runtimeTaskId: "task_aaaaaaaaaaaa" });
  assert.deepEqual(calls, [
    [
      "orchestration",
      "dispatch-show",
      "--task",
      "task_aaaaaaaaaaaa",
      "--preamble",
      "--json",
    ],
  ]);
  assert.equal(out.ok, true);
  assert.equal(out.found, true);
  assert.deepEqual(Object.keys(out.dispatch).sort(), [
    "assignee_pane_key",
    "id",
    "status",
    "task_id",
  ]);
  assert.equal(
    JSON.stringify(out).includes("term_secret_handle"),
    false,
    "handle 은 싣지 않는다",
  );
});

test("result.dispatch === null 은 «Orca 에 없다»(found:false) · 응답 불량은 «모른다»(ok:false)", () => {
  const nullOne = createDispatchAuthLookup({
    execFn: () => showResponse(null),
  });
  assert.deepEqual(nullOne({ runtimeTaskId: "task_x" }), {
    ok: true,
    found: false,
  });
  for (const bad of [
    { ok: false, reason: "x" },
    "garbage",
    null,
    { ok: true, result: {} },
    { ok: true, result: { dispatch: "str" } },
  ]) {
    const out = createDispatchAuthLookup({ execFn: () => bad })({
      runtimeTaskId: "task_x",
    });
    assert.equal(out.ok, false, `불량 응답 ${JSON.stringify(bad)} 는 ok:false`);
    assert.equal(out.found, undefined);
  }
  assert.equal(
    createDispatchAuthLookup({ execFn: () => showResponse(DISPATCH) })({}).ok,
    false,
  );
});

test("조회 중 던져진 예외는 ok:false · ETIMEDOUT 은 timedOut:true", () => {
  const boom = createDispatchAuthLookup({
    execFn: () => {
      throw new Error("spawn orca ENOENT");
    },
  })({ runtimeTaskId: "task_x" });
  assert.equal(boom.ok, false);
  assert.equal(boom.timedOut, undefined);
  const slow = createDispatchAuthLookup({
    execFn: () => {
      const e = new Error("ETIMEDOUT");
      e.code = "ETIMEDOUT";
      throw e;
    },
  })({ runtimeTaskId: "task_x" });
  assert.equal(slow.ok, false);
  assert.equal(slow.timedOut, true);
});

test("createOrcaExecFn: 시한을 주면 spawnSync 시한 옵션이 실리고 ETIMEDOUT 은 던져진다 · 안 주면 옛 옵션 모양 그대로", () => {
  const seen = [];
  const timeoutErr = Object.assign(new Error("spawnSync orca ETIMEDOUT"), {
    code: "ETIMEDOUT",
  });
  const withTimeout = createOrcaExecFn({
    timeoutMs: 1234,
    spawnSyncFn: (cmd, argv, opts) => {
      seen.push({ cmd, argv, opts });
      return { error: timeoutErr, signal: "SIGTERM", status: null, stdout: "" };
    },
  });
  assert.throws(() => withTimeout(["orchestration", "dispatch-show"]), {
    code: "ETIMEDOUT",
  });
  assert.deepEqual(seen[0].opts, {
    shell: false,
    encoding: "utf8",
    timeout: 1234,
  });
  const legacy = [];
  const noTimeout = createOrcaExecFn({
    spawnSyncFn: (cmd, argv, opts) => {
      legacy.push(opts);
      return { status: 0, stdout: JSON.stringify({ ok: true }) };
    },
  });
  assert.deepEqual(noTimeout(["x"]), { ok: true });
  assert.deepEqual(legacy[0], { shell: false, encoding: "utf8" });
  assert.equal(DISPATCH_AUTH_LOOKUP_TIMEOUT_MS, 10_000);
});

// HYK-528: 답의 `preamble` 에서 «첫 낱말 하나» 만 `taskFirstWord` 로 싣는다.
const BASE_OUT = {
  ok: true,
  found: true,
  dispatch: {
    id: "ctx_1",
    task_id: "task_aaaaaaaaaaaa",
    assignee_pane_key: "p1:p2",
    status: "dispatched",
  },
};
const lookupWithPreamble = (preamble) =>
  createDispatchAuthLookup({
    execFn: () => ({ ok: true, result: { dispatch: DISPATCH, preamble } }),
  })({ runtimeTaskId: "task_aaaaaaaaaaaa" });
const taskText = (body) => `머리말\n\n=== TASK ===\n${body}`;
const LONG = "a".repeat(200);

for (const [name, preamble, word] of [
  ["라벨 뒤 쌍점", taskText("HYK-1-a: harness CODER"), "HYK-1-a"],
  ["쌍점 없음", taskText("HYK-1-a harness"), "HYK-1-a"],
  ["쌍점 둘이면 하나만 뗀다", taskText("HYK-1-a:: x"), "HYK-1-a:"],
  ["앞의 빈 줄과 공백", taskText("\n\n  HYK-1-a: x"), "HYK-1-a"],
  ["CRLF", taskText("HYK-1-a: x").replaceAll("\n", "\r\n"), "HYK-1-a"],
  ["200자", taskText(`${LONG} x`), LONG],
  ["200자 + 쌍점", taskText(`${LONG}: x`), LONG],
]) {
  test(`(HYK-528 첫 낱말-${name}) taskFirstWord 를 싣는다`, () => {
    assert.deepEqual(lookupWithPreamble(preamble), {
      ...BASE_OUT,
      taskFirstWord: word,
    });
  });
}

for (const [name, preamble] of [
  ["preamble 없음", undefined],
  ["preamble 이 null", null],
  ["글자 아님(숫자)", 5],
  ["글자 아님(배열)", ["=== TASK ===", "HYK-1-a"]],
  ["표지 줄 0", "go HYK-1-a"],
  ["표지 줄 둘", taskText("HYK-1-a: x\n=== TASK ===\nHYK-1-b")],
  ["표지가 줄의 일부뿐", "x === TASK === HYK-1-a"],
  ["낱말 없음", taskText("  \n \n")],
  ["쌍점뿐", taskText(": HYK-1-a")],
  ["201자", taskText(`${LONG}a`)],
]) {
  test(`(HYK-528 첫 낱말-${name}) 칸을 싣지 않는다(= 모른다)`, () => {
    assert.deepEqual(lookupWithPreamble(preamble), BASE_OUT);
  });
}

test("(HYK-528 토큰 고정) 반환값에도 사유 글에도 본문 · preamble · dcap_ 토큰이 실리지 않는다", () => {
  const secret = "dcap_SYNTHETIC_token_0123456789";
  const preamble = `run with --dispatch-capability ${secret}\n=== TASK ===\nHYK-1-a: SECRET-BODY ${secret}`;
  const leaked = (out) =>
    /dcap_|SECRET-BODY|=== TASK ===|dispatch-capability/.test(
      JSON.stringify(out),
    );
  const ok = lookupWithPreamble(preamble);
  assert.equal(ok.taskFirstWord, "HYK-1-a");
  assert.equal(leaked(ok), false);
  // 답이 깨진 꼴(JSON 아님): 실 execFn 의 파싱 오류 글은 답 토막을 담지만 조회는 버린다.
  const broken = createDispatchAuthLookup({
    execFn: createOrcaExecFn({
      spawnSyncFn: () => ({ status: 0, stdout: `${secret} SECRET-BODY {` }),
    }),
  })({ runtimeTaskId: "task_x" });
  assert.equal(broken.ok, false);
  assert.equal(leaked(broken), false);
  const notOk = createDispatchAuthLookup({
    execFn: () => ({ ok: false, result: { preamble } }),
  })({ runtimeTaskId: "task_x" });
  assert.equal(notOk.ok, false);
  assert.equal(leaked(notOk), false);
});

// 합성 라운드 + 위조 영수증 1줄(Orca 에 없는 dispatch)을 mkdtemp 아래에 만든다.
function makeForgedWorld() {
  const root = mkdtempSync(join(SCRATCH, "e2e-"));
  const harnessDir = join(root, "wt", ".harness");
  const ctrl = join(root, "ctrl");
  mkdirSync(harnessDir, { recursive: true });
  mkdirSync(ctrl, { recursive: true });
  const NOW = Date.now();
  const kst = (ms, sec) => {
    const d = new Date(ms + 9 * 3600 * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${sec ? `:${p(d.getUTCSeconds())}` : ""} KST`;
  };
  const dropped = Math.floor((NOW - 30 * 60 * 1000) / 1000) * 1000;
  const done = Math.floor((NOW - 10 * 60 * 1000) / 1000) * 1000;
  const PANE =
    "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222";
  writeFileSync(
    join(harnessDir, "coder-task.md"),
    `task_id: HYK-390-E\ndropped_at: ${kst(dropped)}\n`,
  );
  writeFileSync(
    join(harnessDir, "coder.md"),
    `task_id: HYK-390-E\ndispatch_verified: yes\ntask_id_from_dispatch: task_forged00000\npane_match: ${PANE} == ${PANE} ? 일치\n\n>>> DONE: CODER @ ${kst(done, true)}\ndone_stamped_by: finalize-done\n`,
  );
  const ledgerPath = join(ctrl, "receipts.jsonl");
  writeFileSync(
    ledgerPath,
    JSON.stringify({
      recorded_at: new Date(dropped + 60_000).toISOString(),
      runtime_task_id: "task_forged00000",
      dispatch_id: "forged-never-dispatched",
      assignee_pane_key: PANE,
      role: "coder",
      harness_task_label: "HYK-390-E",
    }) + "\n",
  );
  return { harnessDir, ledgerPath, NOW };
}

test("어댑터 조회를 소비 그림자에 결선: 위조 줄 = UNAUTHENTIC 기록 · 소비 ok:true 무변 · 조회 예외 = LOOKUP_FAILED", () => {
  const { harnessDir, ledgerPath, NOW } = makeForgedWorld();
  const consume = () =>
    checkRelayHandshake({
      role: "coder",
      harnessDir,
      now: NOW,
      dispatchLedgerPath: ledgerPath,
    });

  const execCalls = [];
  const prev = configureAuthShadowDefaults({
    orcaDispatchLookup: createDispatchAuthLookup({
      execFn: (argv) => {
        execCalls.push(argv);
        return showResponse(null); // Orca 에 그 배달은 없다
      },
    }),
  });
  try {
    const res = consume();
    assert.deepEqual(res, {
      ok: true,
      reason: "relay handshake ok for HYK-390-E",
    });
    configureAuthShadowDefaults({
      orcaDispatchLookup: createDispatchAuthLookup({
        execFn: () => {
          throw new Error("orca runtime down");
        },
      }),
    });
    assert.deepEqual(consume(), res, "조회가 죽어도 소비 결과 무변");
  } finally {
    configureAuthShadowDefaults(prev);
  }
  assert.deepEqual(execCalls, [
    [
      "orchestration",
      "dispatch-show",
      "--task",
      "task_forged00000",
      "--preamble",
      "--json",
    ],
  ]);
  const rows = readFileSync(`${ledgerPath}.auth-shadow.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    rows.map((r) => r.verdict),
    ["DISPATCH_RECORD_UNAUTHENTIC", "DISPATCH_AUTH_LOOKUP_FAILED"],
  );
});

// HYK-528 2R · 3R: 살아 있는 Orca 가 거절한 세 코드에만 `--preamble` 없이 한 번 더 묻는다.
// 가짜 Orca 는 받은 인자에 따라 2026-12-28 에 잰 답 모양으로 답한다.
const ASK_ID = "task_aaaaaaaaaaaa";
const WITH_BODY = [
  "orchestration",
  "dispatch-show",
  "--task",
  ASK_ID,
  "--preamble",
  "--json",
];
const PLAIN = ["orchestration", "dispatch-show", "--task", ASK_ID, "--json"];
const refusal = (code, message = "refused") => ({
  ok: false,
  error: { code, message },
});
const TASK_NOT_FOUND = refusal("runtime_error", `Task not found: ${ASK_ID}`);
const UNKNOWN_FLAG = refusal(
  "invalid_argument",
  "Unknown flag --preamble for command: orchestration dispatch-show",
);
function askTwice(first, second) {
  const calls = [];
  const out = createDispatchAuthLookup({
    execFn: (argv) => {
      calls.push(argv);
      const answer = argv.includes("--preamble") ? first : second;
      return typeof answer === "function" ? answer() : answer;
    },
  })({ runtimeTaskId: ASK_ID });
  return { out, calls };
}
const throwing =
  (code, text = code) =>
  () => {
    throw Object.assign(new Error(text), { code });
  };

test("(HYK-528 2R) 인자를 모르는 Orca: 옛 명령으로 한 번 더 묻고 found:true · 둘째 답의 preamble 은 읽지 않는다", () => {
  const { out, calls } = askTwice(UNKNOWN_FLAG, {
    ok: true,
    result: { dispatch: DISPATCH, preamble: taskText("HYK-1-a: x") },
  });
  assert.deepEqual(calls, [WITH_BODY, PLAIN]);
  assert.deepEqual(out, BASE_OUT);
});

test("(HYK-528 2R) 없는 task: --preamble 은 runtime_error · 옛 명령의 null = found:false", () => {
  const { out, calls } = askTwice(TASK_NOT_FOUND, showResponse(null));
  assert.deepEqual(calls, [WITH_BODY, PLAIN]);
  assert.deepEqual(out, { ok: true, found: false });
});

// 셋째 코드의 답은 일으켜 보지 못했다 -- 설치된 명령줄의 «코드를 읽은 모양»(로컬 오류 봉투).
const NO_SENDER_TERMINAL = {
  id: "local",
  ...refusal(
    "no_active_sender_terminal",
    "Could not determine the sender terminal for this orchestration command.",
  ),
  _meta: { runtimeId: null },
};

test("(HYK-528 3R) 부르는 쪽 창을 못 찾는 Orca: 옛 명령으로 한 번 더 묻고 found:true · 첫 낱말 칸 없음", () => {
  const { out, calls } = askTwice(NO_SENDER_TERMINAL, showResponse(DISPATCH));
  assert.deepEqual(calls, [WITH_BODY, PLAIN]);
  assert.deepEqual(out, BASE_OUT);
});

test("(HYK-528 3R) runtime_error 가 «없는 배달» 이 아닌 까닭이어도 인자 없는 답을 따른다: found:true · 첫 낱말 칸 없음", () => {
  const { out, calls } = askTwice(
    refusal("runtime_error", "synthetic unnamed failure"),
    showResponse(DISPATCH),
  );
  assert.deepEqual(calls, [WITH_BODY, PLAIN]);
  assert.deepEqual(out, BASE_OUT);
});

test("(HYK-528 2R) 실 execFn: 종료 1 + JSON 거절도 코드를 읽어 다시 묻는다", () => {
  const argvs = [];
  const out = createDispatchAuthLookup({
    execFn: createOrcaExecFn({
      spawnSyncFn: (cmd, argv) => {
        argvs.push(argv);
        const answer = argv.includes("--preamble")
          ? TASK_NOT_FOUND
          : showResponse(null);
        return {
          status: answer.ok ? 0 : 1,
          signal: null,
          stdout: JSON.stringify(answer),
        };
      },
    }),
  })({ runtimeTaskId: ASK_ID });
  assert.deepEqual(argvs, [WITH_BODY, PLAIN]);
  assert.deepEqual(out, { ok: true, found: false });
});

for (const [name, first] of [
  ["runtime_unavailable", refusal("runtime_unavailable")],
  ["remote_runtime_unavailable", refusal("remote_runtime_unavailable")],
  ["runtime_timeout", refusal("runtime_timeout")],
  ["error 없음", { ok: false }],
  ["코드 없음", { ok: false, error: { message: "Task not found: x" } }],
  ["코드가 숫자", refusal(5)],
  ["코드가 배열", refusal(["runtime_error"])],
  ["모르는 코드", refusal("some_new_code")],
  ["대문자 코드", refusal("RUNTIME_ERROR")],
  ["error 가 글자", { ok: false, error: "runtime_error" }],
  ["답이 null", null],
  ["답이 글자", "runtime_error"],
  ["ENOENT 던짐", throwing("ENOENT")],
  ["ETIMEDOUT 던짐", throwing("ETIMEDOUT")],
  ["invalid_argument 라는 코드의 던짐", throwing("invalid_argument")],
  [
    "ok:true 인데 dispatch 없음",
    { ok: true, result: {}, error: { code: "runtime_error" } },
  ],
  ["ok:true 인데 dispatch 가 글자", { ok: true, result: { dispatch: "x" } }],
]) {
  test(`(HYK-528 2R 한 번만-${name}) 다시 묻지 않고 ok:false`, () => {
    const { out, calls } = askTwice(first, showResponse(DISPATCH));
    assert.deepEqual(calls, [WITH_BODY]);
    assert.equal(out.ok, false);
    assert.equal(out.found, undefined);
  });
}

test("(HYK-528 2R 한 번만-JSON 아님) 실 execFn 의 파싱 실패는 다시 묻지 않는다", () => {
  let spawned = 0;
  const out = createDispatchAuthLookup({
    execFn: createOrcaExecFn({
      spawnSyncFn: () => {
        spawned += 1;
        return { status: 1, signal: null, stdout: "runtime_error {" };
      },
    }),
  })({ runtimeTaskId: ASK_ID });
  assert.equal(spawned, 1);
  assert.equal(out.ok, false);
});

for (const [name, second, timedOut] of [
  ["또 거절(같은 코드)", TASK_NOT_FOUND, undefined],
  ["인자 없는 것도 거절", UNKNOWN_FLAG, undefined],
  ["죽은 Orca", refusal("runtime_unavailable"), undefined],
  ["깨진 모양", { ok: true, result: {} }, undefined],
  ["ENOENT 던짐", throwing("ENOENT"), undefined],
  ["시한", throwing("ETIMEDOUT"), true],
]) {
  test(`(HYK-528 2R 둘째 실패-${name}) 정확히 두 번 · ok:false`, () => {
    const { out, calls } = askTwice(UNKNOWN_FLAG, second);
    assert.deepEqual(calls, [WITH_BODY, PLAIN]);
    assert.equal(out.ok, false);
    assert.equal(out.found, undefined);
    assert.equal(out.timedOut, timedOut);
  });
}

test("(HYK-528 2R 토큰 고정) 거절 글에 든 합성 토큰 · 본문은 반환값에 없다", () => {
  const secret = "dcap_SYNTHETIC_refusal_token";
  const leaking = (code) => refusal(code, `SECRET-BODY ${secret}`);
  for (const [first, second] of [
    [leaking("runtime_error"), showResponse(null)],
    [leaking("runtime_error"), leaking("runtime_error")],
    [leaking("invalid_argument"), showResponse(DISPATCH)],
    [leaking("runtime_unavailable"), showResponse(DISPATCH)],
  ]) {
    const { out } = askTwice(first, second);
    assert.equal(/dcap_|SECRET-BODY/.test(JSON.stringify(out)), false);
  }
});

for (const [name, preamble] of [
  ["표지가 줄의 일부이고 낱말은 다음 줄", "x === TASK === y\nHYK-1-a: z"],
  ["표지 줄 뒤 공백", "=== TASK === \nHYK-1-a: x"],
  ["표지 줄 앞 공백", " === TASK ===\nHYK-1-a: x"],
]) {
  test(`(HYK-528 첫 낱말-${name}) 칸을 싣지 않는다`, () => {
    assert.deepEqual(lookupWithPreamble(preamble), BASE_OUT);
  });
}

test("(HYK-528 첫 낱말-전각 쌍점) 떼지 않는다", () => {
  assert.deepEqual(lookupWithPreamble(taskText("HYK-1-a： x")), {
    ...BASE_OUT,
    taskFirstWord: "HYK-1-a：",
  });
});

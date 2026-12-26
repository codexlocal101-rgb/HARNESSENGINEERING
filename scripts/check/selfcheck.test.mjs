import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  buildManifestById,
  loadSettingsByLocation,
  buildLimitations,
  buildReceipts,
  runSelfcheck,
} from "./selfcheck.mjs";
import * as selfcheck from "./selfcheck.mjs";
import * as core from "../supervisor/partial-count-core.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

function withFixtureDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "selfcheck-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("(1) buildManifestById: indexes manifest.checks by id", () => {
  const manifest = {
    checks: [
      { id: "a", x: 1 },
      { id: "b", x: 2 },
    ],
  };
  assert.deepEqual(buildManifestById(manifest), {
    a: { id: "a", x: 1 },
    b: { id: "b", x: 2 },
  });
});

test("(2) loadSettingsByLocation: resolves REPO placeholder and reads the real file", () => {
  withFixtureDir((dir) => {
    const claudeDir = join(dir, ".claude");
    mkdirSync(claudeDir);
    writeFileSync(
      join(claudeDir, "settings.local.json"),
      JSON.stringify({ hooks: { Stop: [] } }),
      "utf8",
    );
    const manifest = {
      checks: [
        {
          id: "x",
          install_targets: [
            {
              location: "repo-settings",
              kind: "claude-settings",
              path: "REPO/.claude/settings.local.json",
              hook_event: "Stop",
            },
          ],
        },
      ],
    };
    const settings = loadSettingsByLocation(manifest, {
      REPO: dir,
      CONTROL_ROOM: "/nowhere",
      USER_HOME: "/nowhere",
    });
    assert.deepEqual(settings["repo-settings"], { hooks: { Stop: [] } });
  });
});

test("(3) loadSettingsByLocation: missing file at resolved path -> key simply absent, no throw", () => {
  const manifest = {
    checks: [
      {
        id: "x",
        install_targets: [
          {
            location: "repo-settings",
            kind: "claude-settings",
            path: "REPO/.claude/settings.local.json",
            hook_event: "Stop",
          },
        ],
      },
    ],
  };
  const settings = loadSettingsByLocation(manifest, {
    REPO: "/definitely/does/not/exist",
    CONTROL_ROOM: "/x",
    USER_HOME: "/x",
  });
  assert.equal("repo-settings" in settings, false);
});

test("(4) buildLimitations: includes structural notes plus one line per UNJUDGABLE entry and failed smoke case", () => {
  const limitations = buildLimitations({
    inventoryResults: [
      { id: "role-guard", status: "ALIVE", evidence: [] },
      { id: "pm-guard", status: "UNJUDGABLE", evidence: ["no canary receipt"] },
    ],
    smokeCases: [{ id: "clear-safe-check", variant: "bad", pass: false }],
  });
  assert.ok(limitations.some((l) => l.includes("canary")));
  assert.ok(limitations.some((l) => l.includes("UNJUDGABLE: pm-guard")));
  assert.ok(
    limitations.some((l) => l.includes("스모크 실패: clear-safe-check:bad")),
  );
});

test("(5) buildReceipts: notes manifest hash, smoke zero-diff result, and canary dir presence/absence", () => {
  const withoutCanary = buildReceipts({
    manifestPath: "/x/manifest.json",
    manifestText: "{}",
    smokeZeroDiff: true,
    canaryDir: undefined,
  });
  assert.ok(withoutCanary.some((r) => r.includes("sha256=")));
  assert.ok(withoutCanary.some((r) => r.includes("diff-0=true")));
  assert.ok(withoutCanary.some((r) => r.includes("제공되지 않음")));

  const withCanary = buildReceipts({
    manifestPath: "/x/manifest.json",
    manifestText: "{}",
    smokeZeroDiff: true,
    canaryDir: "/tmp/canary",
  });
  assert.ok(withCanary.some((r) => r.includes("/tmp/canary")));
});

test("(6) runSelfcheck: end-to-end against the real repo manifest -- produces a summary, smoke results, and report text with no throw", () => {
  const manifestPath = join(
    REPO_ROOT,
    "scripts",
    "check",
    "enforcement-inventory.json",
  );
  const result = runSelfcheck({
    repoRoot: REPO_ROOT,
    manifestPath,
    taskId: "test-run",
    now: Date.parse("2026-07-13T15:00:00+09:00"),
  });
  assert.equal(typeof result.summary.ALIVE, "number");
  assert.ok(
    result.inventoryResults.length >= 14,
    "expected all 14 manifest entries to be judged",
  );
  assert.equal(result.smokeCases.length, 14);
  assert.equal(result.smokeZeroDiff, true);
  assert.match(result.text, /## 요약/);
  assert.match(result.text, /## 인벤토리/);
  assert.match(result.text, /## 스모크/);
  assert.match(result.text, /## 드리프트/);
  assert.match(result.text, /## 한계·판정불가/);
  assert.match(result.text, /## 영수증/);
});

// review-1 rejected fix: this repo's actual pre-commit/CI-coverage state is
// live, ambient, and can legitimately change out from under this test (e.g.
// a human installing the pre-commit hook mid-cycle, as happened between
// coder-1 and this round) -- asserting one specific status literal here
// means the test breaks the moment the drift it names gets fixed, which is
// a test design defect, not a real regression. This asserts only what must
// always be true regardless of live state: a real judgment happened (one of
// the 5 fixed values, non-empty evidence), never a crash or a placeholder.
// Any assertion that pins a *specific* current-environment status belongs in
// a synthetic fixture (see selfcheck-inventory.test.mjs), not here.
const VALID_STATUSES = [
  "ALIVE",
  "SILENT_BROKEN",
  "DRIFT",
  "UNJUDGABLE",
  "NOT_INSTALLED",
];

// HYK-521 D14 -- «모르는 계정 병합» 행. 관제실은 합성 임시 폴더 · 시계 주입.
const MERGE_NOW = Date.parse("2026-12-24T12:00:00+09:00");
const MERGE_ROW_ID = "unknown-merge-account";
const okRow =
  "모르는계정병합 OK(모르는 계정 0 · 못 읽음 0 · 병합 커밋 아닌 master 커밋 0)";
const failRow =
  "모르는계정병합 FAIL(모르는 계정 병합 PR#1 login=bot-fixture-a)";
const reportText = ({
  row = okRow,
  generated = "2026-12-24 11:50:00 KST",
} = {}) =>
  `집계 성격: PARTIAL — 전수 아님\n생성 시각: ${generated}\n\n관측 건강:\n- 수집 성공/실패: watch.log OK · ${row}\n`;
const dayLine = (day, collectorFails = []) =>
  JSON.stringify({ schema: "partial-count-daily/v1", day, collectorFails });

const stateText = (extra = {}) =>
  JSON.stringify({
    schema: "partial-count-daily-state/v1",
    day: "2026-12-24",
    firstTickAtMs: MERGE_NOW - 60_000,
    lastTickAtMs: MERGE_NOW - 60_000,
    ticks: 1,
    gapCount: 0,
    gapTotalMs: 0,
    collectorFails: [],
    ...extra,
  });

function writeControlRoom(
  dir,
  {
    report = reportText(),
    daily = [dayLine("2026-12-23")],
    state = stateText(),
  },
) {
  mkdirSync(join(dir, "watch"));
  if (state !== null)
    writeFileSync(
      join(dir, "watch", "partial-count-daily-state.json"),
      state,
      "utf8",
    );
  if (report !== null)
    writeFileSync(
      join(dir, "watch", "partial-count-report.md"),
      report,
      "utf8",
    );
  if (daily !== null)
    writeFileSync(
      join(dir, "watch", "partial-count-daily.jsonl"),
      `${daily.join("\n")}\n`,
      "utf8",
    );
}

function judgeRow(spec) {
  return withFixtureDir((dir) => {
    writeControlRoom(dir, spec);
    return selfcheck.judgeUnknownMergeAccount({
      controlRoomPath: dir,
      now: MERGE_NOW,
    });
  });
}

test("HYK-521 D14: 보고서 OK · 최근 7일 줄에 이름 없음 -> ALIVE(2시간 경계 포함)", () => {
  assert.equal(judgeRow({}).status, "ALIVE");
  assert.equal(
    judgeRow({ report: reportText({ generated: "2026-12-24 10:00:00 KST" }) })
      .status,
    "ALIVE",
  );
  assert.equal(
    judgeRow({ daily: [dayLine("2026-12-16", ["모르는계정병합"])] }).status,
    "ALIVE",
  );
  assert.equal(
    judgeRow({ daily: [dayLine("2026-12-23", ["watch.log"])] }).status,
    "ALIVE",
  );
});

test("HYK-521 D14: 보고서 FAIL · 최근 7일 줄에 이름 -> DRIFT(날짜 · 까닭) · 낡아도 · 보고서가 없어도 빨강이 이긴다", () => {
  const byReport = judgeRow({ report: reportText({ row: failRow }) });
  assert.equal(byReport.status, "DRIFT");
  assert.match(
    byReport.evidence.join(" "),
    /2026-12-24 11:50:00 KST.*PR#1 login=bot-fixture-a/,
  );
  const byDaily = judgeRow({
    daily: [dayLine("2026-12-17", ["모르는계정병합"])],
  });
  assert.equal(byDaily.status, "DRIFT");
  assert.match(byDaily.evidence.join(" "), /2026-12-17/);
  assert.equal(
    judgeRow({
      report: reportText({
        row: failRow,
        generated: "2026-12-24 01:00:00 KST",
      }),
    }).status,
    "DRIFT",
  );
  assert.equal(
    judgeRow({
      report: null,
      daily: [dayLine("2026-12-23", ["모르는계정병합"])],
    }).status,
    "DRIFT",
  );
});

test("HYK-521 D14: 보고서 없음 · 행 없음 · 낡음 · 생성 시각 없음 · 일별 못 읽음 · 깨진 줄 -> UNJUDGABLE", () => {
  for (const [label, spec] of [
    ["보고서 없음", { report: null }],
    ["행 없음", { report: reportText({ row: "GitHub승인수집기 OK" }) }],
    ["낡음", { report: reportText({ generated: "2026-12-24 09:59:00 KST" }) }],
    ["생성 시각 없음", { report: "- 수집 성공/실패: 모르는계정병합 OK\n" }],
    ["일별 없음", { daily: null }],
    ["깨진 줄", { daily: ["{broken"] }],
  ]) {
    const row = judgeRow(spec);
    assert.equal(row.status, "UNJUDGABLE", label);
    assert.ok(row.evidence.length > 0, label);
  }
});

const assertUnjudgable = (spec, evidence, label) => {
  const row = judgeRow(spec);
  assert.equal(row.status, "UNJUDGABLE", label);
  assert.match(row.evidence.join(" "), evidence, label);
};
const rawDayLine = (fields) =>
  JSON.stringify({ schema: "partial-count-daily/v1", ...fields });

test("HYK-521 S1: 최근 7일 줄의 collectorFails 가 배열이 아니면 판정 못 함(날짜를 적는다)", () => {
  for (const [label, fields] of [
    ["칸 없음", {}],
    ["문자열(내용이 그 이름)", { collectorFails: "모르는계정병합" }],
    ["null", { collectorFails: null }],
    ["객체", { collectorFails: { name: "모르는계정병합" } }],
  ]) {
    assertUnjudgable(
      { daily: [rawDayLine({ day: "2026-12-23", ...fields })] },
      /2026-12-23/,
      label,
    );
  }
});

test("HYK-521 S2: day 가 날짜 글자가 아닌 줄은 판정 못 함 · 7일보다 앞선 줄의 모양 오류는 보지 않는다", () => {
  for (const [label, fields] of [
    ["day 없음", { collectorFails: [] }],
    ["day 가 수", { day: 20261223, collectorFails: [] }],
    ["day 모양 틀림", { day: "12-23", collectorFails: [] }],
  ]) {
    assertUnjudgable({ daily: [rawDayLine(fields)] }, /day/, label);
  }
  assert.equal(
    judgeRow({
      daily: [rawDayLine({ day: "2026-12-16", collectorFails: "x" })],
    }).status,
    "ALIVE",
  );
  assertUnjudgable(
    { daily: [rawDayLine({ day: "2026-12-17", collectorFails: "x" })] },
    /2026-12-17/,
    "7일 경계",
  );
});

test("HYK-521 S3: 보고서 생성 시각이 5분 넘게 미래면 판정 못 함(정확히 5분은 받는다)", () => {
  const at = (generated) => ({ report: reportText({ generated }) });
  assert.equal(judgeRow(at("2026-12-24 12:05:00 KST")).status, "ALIVE");
  for (const [label, generated] of [
    ["5분 1초", "2026-12-24 12:05:01 KST"],
    ["3일 뒤", "2026-12-27 12:00:00 KST"],
    ["13월 45일", "2026-13-45 11:50:00 KST"],
  ]) {
    assertUnjudgable(at(generated), /미래/, label);
  }
});

test("HYK-521 S4: 오늘 상태에 이름이 있으면 DRIFT(보고서 OK · 일별 줄에 이름 0)", () => {
  const withName = judgeRow({
    state: stateText({ collectorFails: ["모르는계정병합"] }),
  });
  assert.equal(withName.status, "DRIFT");
  assert.match(withName.evidence.join(" "), /2026-12-24.*모르는계정병합/);
  const onDay = (day) =>
    judgeRow({
      state: stateText({ day, collectorFails: ["모르는계정병합"] }),
    }).status;
  assert.equal(onDay("2026-12-17"), "DRIFT");
  assert.equal(onDay("2026-12-16"), "ALIVE");
  assert.equal(
    judgeRow({
      state: stateText({
        ticks: 0,
        firstTickAtMs: null,
        lastTickAtMs: null,
      }),
    }).status,
    "ALIVE",
  );
});

test("HYK-521 S4b: 오늘 상태를 못 읽거나 모양이 틀리면 판정 못 함", () => {
  for (const [label, state] of [
    ["파일 없음", null],
    ["깨진 JSON", "{broken"],
    ["모양 틀림", stateText({ schema: "other/v1" })],
    ["칸 없음", stateText({ collectorFails: undefined })],
    ["칸이 문자열", stateText({ collectorFails: "모르는계정병합" })],
  ]) {
    assertUnjudgable({ state }, /오늘 상태/, label);
  }
});

test("HYK-521 S5: 빨강이 이긴다 -- 모양이 틀린 줄이 있어도 보고서 FAIL 은 DRIFT", () => {
  assert.equal(
    judgeRow({
      report: reportText({ row: failRow }),
      daily: [rawDayLine({ day: "2026-12-23" })],
      state: "{broken",
    }).status,
    "DRIFT",
  );
});

test("HYK-521 S6: 작성기 recordDailyTick 이 만든 상태 글자 그대로 -- 이름 있으면 DRIFT · 없으면 ALIVE", () => {
  const written = (collectorFails) =>
    JSON.stringify(
      core.recordDailyTick({
        state: null,
        nowMs: MERGE_NOW - 60_000,
        tick: { collectorFails },
      }),
    );
  assert.equal(
    judgeRow({ state: written(["모르는계정병합"]) }).status,
    "DRIFT",
  );
  assert.equal(judgeRow({ state: written([]) }).status, "ALIVE");
});

test("HYK-521 S7: 보고서에 «병합기록읽기 FAIL» 만 있으면 판정 못 함(«모르는계정병합» 행이 없음)", () => {
  assertUnjudgable(
    {
      report: reportText({
        row: "병합기록읽기 FAIL(못 읽었다(이번 회차에 본 것 없음) · master 첫 줄기 읽기 실패: boom)",
      }),
    },
    /행이 없음/,
    "읽기 실패 행만",
  );
});

test("HYK-521 S8: ALIVE 증거 줄에 읽은 최근 7일 줄 수와 오늘 상태의 날짜 -- 0줄이어도 ALIVE", () => {
  const evidenceOf = (daily) => {
    const row = judgeRow({ daily });
    assert.equal(row.status, "ALIVE");
    return row.evidence.join(" ");
  };
  assert.match(
    evidenceOf([
      dayLine("2026-12-16"),
      dayLine("2026-12-22"),
      dayLine("2026-12-23"),
    ]),
    /최근 7일 일별 줄 2개.*오늘 상태 2026-12-24/,
  );
  assert.match(evidenceOf([]), /최근 7일 일별 줄 0개/);
});

test("HYK-521 S9: 실패 목록 안에 글자가 아닌 값 -> 판정 못 함(일별 · 상태 각각) · 같은 목록에 이름이 글자로 있으면 빨강 · 정상 글자 목록은 ALIVE", () => {
  const NAME = "모르는계정병합";
  const sources = [
    [
      "일별",
      (list) => ({ daily: [dayLine("2026-12-23", list)] }),
      /일별 2026-12-23 끊김 사유 칸에 글자가 아닌 값/,
    ],
    [
      "상태",
      (list) => ({ state: stateText({ collectorFails: list }) }),
      /오늘 상태의 끊김 사유 칸에 글자가 아닌 값/,
    ],
  ];
  for (const [where, spec, evidence] of sources) {
    for (const list of [[null], [7], [{}], [[NAME]], ["watch.log", null]]) {
      const label = `${where} ${JSON.stringify(list)}`;
      assertUnjudgable(spec(list), evidence, label);
    }
    assert.equal(judgeRow(spec([NAME, null])).status, "DRIFT", where);
    assert.equal(judgeRow(spec([null, NAME])).status, "DRIFT", where);
    assert.equal(judgeRow(spec(["watch.log", "x"])).status, "ALIVE", where);
    assert.equal(judgeRow(spec([])).status, "ALIVE", where);
  }
  // 일별은 지금의 배열 검사와 같은 범위 -- 최근 7일 줄만 본다.
  assert.equal(
    judgeRow({ daily: [dayLine("2026-12-16", [null])] }).status,
    "ALIVE",
  );
  assertUnjudgable(
    { daily: [dayLine("2026-12-17", [null])] },
    /2026-12-17/,
    "7일 경계",
  );
});

test("HYK-521 S10: day 모양이 틀린 줄이어도 끊김 사유에 이름이 있으면 DRIFT(모양 검사가 빨강을 줄이지 않는다)", () => {
  for (const day of [20261223, "2026-12-23T09:00"]) {
    const row = judgeRow({ daily: [dayLine(day, ["모르는계정병합"])] });
    assert.equal(row.status, "DRIFT", String(day));
    assert.match(row.evidence.join(" "), /모르는계정병합/, String(day));
  }
});

test("HYK-521 D14: runSelfcheck 가 그 행을 인벤토리 · 요약 · 보고 본문에 싣는다(합성 저장소 · 합성 관제실)", () => {
  withFixtureDir((dir) => {
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    const manifestPath = join(dir, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ checks: [] }), "utf8");
    writeControlRoom(dir, { report: reportText({ row: failRow }) });
    const result = runSelfcheck({
      repoRoot: dir,
      manifestPath,
      controlRoomPath: dir,
      userHome: dir,
      now: MERGE_NOW,
    });
    assert.deepEqual(
      result.inventoryResults.map((r) => [r.id, r.status]),
      [
        [MERGE_ROW_ID, "DRIFT"],
        ["unpaired-delegate-merge", "UNJUDGABLE"],
      ],
    );
    assert.equal(result.summary.DRIFT, 1);
    assert.match(result.text, /DRIFT 1/);
    assert.match(result.text, /\| unknown-merge-account \| DRIFT \|/);
  });
});

const PAIR_NAME = "짝없는책임자병합";
const judgePair = (spec) =>
  withFixtureDir((dir) => {
    writeControlRoom(dir, spec);
    return selfcheck.judgeUnpairedDelegateMerge({
      controlRoomPath: dir,
      now: MERGE_NOW,
    });
  });
const pairReport = (row) => ({ report: reportText({ row }) });

test("HYK-521 통지 짝 S1: 새 행은 새 이름만 읽는다 -- OK -> ALIVE · FAIL(보고서 · 일별 · 오늘 상태) -> DRIFT · 행 없음과 «병합통지읽기» 만 -> 판정 못 함", () => {
  const ok = judgePair(pairReport(`${PAIR_NAME} OK`));
  assert.equal(ok.id, "unpaired-delegate-merge");
  assert.equal(ok.status, "ALIVE");
  for (const [label, spec] of [
    ["보고서", pairReport(`${PAIR_NAME} FAIL(PR#1 01234567)`)],
    [
      "일별",
      {
        ...pairReport(`${PAIR_NAME} OK`),
        daily: [dayLine("2026-12-23", [PAIR_NAME])],
      },
    ],
    [
      "오늘 상태",
      {
        ...pairReport(`${PAIR_NAME} OK`),
        state: stateText({ collectorFails: [PAIR_NAME] }),
      },
    ],
  ]) {
    const row = judgePair(spec);
    assert.equal(row.status, "DRIFT", label);
    assert.match(row.evidence.join(" "), /짝없는책임자병합/, label);
  }
  for (const row of [okRow, "병합통지읽기 FAIL(PR#1 01234567)", failRow]) {
    const judged = judgePair(pairReport(row));
    assert.equal(judged.status, "UNJUDGABLE", row);
    assert.match(judged.evidence.join(" "), /«짝없는책임자병합» 행이 없음/);
  }
});

test("HYK-521 통지 짝 S2: 앞 행은 새 이름에 움직이지 않는다 · 두 행의 ALIVE 근거 글은 같다", () => {
  const rows = `${okRow} · ${PAIR_NAME} FAIL(PR#1 01234567)`;
  const spec = {
    report: reportText({ row: rows }),
    daily: [dayLine("2026-12-23", [PAIR_NAME])],
    state: stateText({ collectorFails: [PAIR_NAME] }),
  };
  assert.equal(judgeRow(spec).status, "ALIVE");
  assert.equal(judgePair(spec).status, "DRIFT");
  const both = { report: reportText({ row: `${okRow} · ${PAIR_NAME} OK` }) };
  assert.deepEqual(judgePair(both).evidence, judgeRow(both).evidence);
});

test("HYK-521 통지 짝 S3: runSelfcheck 가 두 행을 모두 인벤토리 · 요약 · 보고 본문에 싣는다", () => {
  withFixtureDir((dir) => {
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    const manifestPath = join(dir, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ checks: [] }), "utf8");
    writeControlRoom(
      dir,
      pairReport(`${okRow} · ${PAIR_NAME} FAIL(PR#1 01234567)`),
    );
    const result = runSelfcheck({
      repoRoot: dir,
      manifestPath,
      controlRoomPath: dir,
      userHome: dir,
      now: MERGE_NOW,
    });
    assert.deepEqual(
      result.inventoryResults.map((r) => [r.id, r.status]),
      [
        [MERGE_ROW_ID, "ALIVE"],
        ["unpaired-delegate-merge", "DRIFT"],
      ],
    );
    assert.equal(result.summary.DRIFT, 1);
    assert.match(result.text, /\| unpaired-delegate-merge \| DRIFT \|/);
  });
});

const inventoryLine = (text, id) =>
  text.split("\n").find((l) => l.startsWith(`| ${id} |`)) ?? "";

test("HYK-526 통지 짝 S4: 보고 본문의 `unpaired-delegate-merge` 행 설명은 앞 행 것이 아니라 제 것이다", () => {
  withFixtureDir((dir) => {
    mkdirSync(join(dir, "scripts", "check"), { recursive: true });
    const manifestPath = join(dir, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ checks: [] }), "utf8");
    writeControlRoom(dir, pairReport(`${okRow} · ${PAIR_NAME} OK`));
    const { text } = runSelfcheck({
      repoRoot: dir,
      manifestPath,
      controlRoomPath: dir,
      userHome: dir,
      now: MERGE_NOW,
    });
    const line = inventoryLine(text, "unpaired-delegate-merge");
    assert.match(line, /\| 통지 짝 없는 책임자 병합 0 · /);
    assert.doesNotMatch(line, /모르는 계정 병합 0/);
    assert.match(inventoryLine(text, MERGE_ROW_ID), /\| 모르는 계정 병합 0 · /);
  });
});

test("HYK-526 통지 짝 S5: 새 행은 «병합통지끝내못읽음» 을 읽지 않는다 -- 그 회차 보고서로는 판정 못 함 · 뒤 회차 OK 면 그날 상태에 이름이 있어도 ALIVE", () => {
  const LAST_NAME = "병합통지끝내못읽음";
  const red = judgePair(pairReport(`${LAST_NAME} FAIL(PR#1 01234567)`));
  assert.equal(red.status, "UNJUDGABLE");
  assert.match(red.evidence.join(" "), /«짝없는책임자병합» 행이 없음/);
  const after = judgePair({
    ...pairReport(`${PAIR_NAME} OK`),
    daily: [dayLine("2026-12-23", [LAST_NAME])],
    state: stateText({ collectorFails: [LAST_NAME] }),
  });
  assert.equal(after.status, "ALIVE");
});

test("(7) runSelfcheck: every manifest entry (including the ones with known-at-authoring-time drift) resolves to one of the 5 fixed statuses with non-empty evidence -- never asserts which one, since live repo state can legitimately change", () => {
  const manifestPath = join(
    REPO_ROOT,
    "scripts",
    "check",
    "enforcement-inventory.json",
  );
  const result = runSelfcheck({
    repoRoot: REPO_ROOT,
    manifestPath,
    taskId: "test-run",
  });
  for (const r of result.inventoryResults) {
    assert.ok(
      VALID_STATUSES.includes(r.status),
      `${r.id}: unexpected status '${r.status}'`,
    );
    assert.ok(r.evidence.length > 0, `${r.id}: judged with no evidence at all`);
  }
  const preCommit = result.inventoryResults.find(
    (r) => r.id === "pre-commit-gitleaks",
  );
  const ci = result.inventoryResults.find((r) => r.id === "ci-enforce");
  assert.ok(preCommit, "pre-commit-gitleaks entry must be present in results");
  assert.ok(ci, "ci-enforce entry must be present in results");
});

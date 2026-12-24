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

function writeControlRoom(
  dir,
  { report = reportText(), daily = [dayLine("2026-12-23")] },
) {
  mkdirSync(join(dir, "watch"));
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
      [[MERGE_ROW_ID, "DRIFT"]],
    );
    assert.equal(result.summary.DRIFT, 1);
    assert.match(result.text, /DRIFT 1/);
    assert.match(result.text, /\| unknown-merge-account \| DRIFT \|/);
  });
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

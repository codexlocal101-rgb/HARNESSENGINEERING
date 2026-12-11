// HYK-193 1R (coder-task.md §4 요건1) -- concurrency-cap-check.mjs 계약
// 시험. 이 스크립트는 "사람이 한 줄로 값 파일 경로와 현재 값을 확인하는
// 명령"이다 -- §4 요건2가 요구하는 두 가지를 직접 확인한다: (1) 어느
// 파일에서·어떤 값을 읽었는지가 보이는가, (2) 빈 출력이 아닌가(성공·
// 실패 어느 쪽에서도).
//
// 이 계약이 보장하지 않는 것:
// - 이 값이 실제로 어떤 실행 중인 supervisor에 쓰이고 있는지는
//   증명하지 않는다(live=false, coder-task.md §8-3 참조).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatConcurrencyCapCheck,
  DEFAULT_CAP_PATH,
  EXIT_CODE,
} from "./concurrency-cap-check.mjs";
import { CONCURRENCY_CAP_SCHEMA_VERSION } from "./concurrency-cap-adapter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function withTempCapFile(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "nc-concurrency-cap-check-"));
  const filePath = join(dir, "concurrency-cap.json");
  try {
    if (content !== undefined) writeFileSync(filePath, content, "utf8");
    return fn(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// §4 요건2 -- 성공 경로: 파일 경로 + 값 둘 다 보인다, 출력은 비어있지 않다.
// ---------------------------------------------------------------------------
test("formatConcurrencyCapCheck: success -> output names the file path and the value, non-empty, exitCode OK", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const { output, exitCode } = formatConcurrencyCapCheck({ capPath });
      assert.equal(exitCode, EXIT_CODE.OK);
      assert.ok(output.length > 0, "output must not be empty");
      assert.ok(
        output.includes(capPath),
        "output must name the file path that was read",
      );
      assert.ok(
        output.includes("2"),
        "output must show the value that was read",
      );
    },
  );
});

test("formatConcurrencyCapCheck reacts to the file's actual content (S-5 behavioral proof, adapter->CLI layer)", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const before = formatConcurrencyCapCheck({ capPath });
      assert.ok(before.output.includes("global_hard_cap=2"));

      writeFileSync(
        capPath,
        JSON.stringify({
          schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
          global_hard_cap: 9,
        }),
        "utf8",
      );
      const after = formatConcurrencyCapCheck({ capPath });
      assert.ok(
        after.output.includes("global_hard_cap=9"),
        "the printed value must follow the file's new content",
      );
    },
  );
});

// ---------------------------------------------------------------------------
// §4 요건2 -- 실패 경로: "안 돈 것"과 "값이 없는 것"을 구별할 수 있게
// 빈 출력이 아니라 사유가 찍힌다.
// ---------------------------------------------------------------------------
test("formatConcurrencyCapCheck: missing file -> non-empty FAILED output naming the reason, exitCode FAILED", () => {
  withTempCapFile(undefined, (capPath) => {
    const { output, exitCode } = formatConcurrencyCapCheck({ capPath });
    assert.equal(exitCode, EXIT_CODE.FAILED);
    assert.ok(output.length > 0, "output must not be empty on failure either");
    assert.ok(output.includes("FAILED"));
    assert.ok(output.includes(capPath));
    assert.ok(output.includes("FILE_UNREADABLE"));
  });
});

test("formatConcurrencyCapCheck: malformed JSON -> non-empty FAILED output, exitCode FAILED", () => {
  withTempCapFile("{ not json", (capPath) => {
    const { output, exitCode } = formatConcurrencyCapCheck({ capPath });
    assert.equal(exitCode, EXIT_CODE.FAILED);
    assert.ok(output.length > 0);
    assert.ok(output.includes("MALFORMED_JSON"));
  });
});

test("formatConcurrencyCapCheck: schema mismatch -> non-empty FAILED output, exitCode FAILED", () => {
  withTempCapFile(JSON.stringify({ schema_version: "other/v1" }), (capPath) => {
    const { output, exitCode } = formatConcurrencyCapCheck({ capPath });
    assert.equal(exitCode, EXIT_CODE.FAILED);
    assert.ok(output.includes("SCHEMA_MISMATCH"));
  });
});

// ---------------------------------------------------------------------------
// 기본 경로 -- 인자를 안 주면 실제 커밋된 값 파일을 가리킨다(§4 요건1의
// "한 줄"이 실제로 이 저장소의 값 파일을 본다는 확인).
// ---------------------------------------------------------------------------
test("DEFAULT_CAP_PATH points at the committed scripts/supervisor/concurrency-cap.json next to this script", () => {
  assert.equal(DEFAULT_CAP_PATH, join(__dirname, "concurrency-cap.json"));
});

test("formatConcurrencyCapCheck with no args reads the real committed value file -> non-empty, ok output", () => {
  const { output, exitCode } = formatConcurrencyCapCheck();
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.ok(output.length > 0);
  assert.ok(output.includes(DEFAULT_CAP_PATH));
});

// ---------------------------------------------------------------------------
// §4 요건1 -- 실제로 사람이 칠 수 있는 CLI 한 줄이 동작하고 빈 출력이
// 아니다(자식 프로세스로 실제 실행, injected 경로가 아니라 정문 경로).
// ---------------------------------------------------------------------------
test("CLI: `node concurrency-cap-check.mjs` prints a non-empty single line and exits 0", () => {
  const scriptPath = join(__dirname, "concurrency-cap-check.mjs");
  const stdout = execFileSync(process.execPath, [scriptPath], {
    encoding: "utf8",
  });
  const trimmed = stdout.trim();
  assert.ok(trimmed.length > 0, "CLI output must not be empty");
  assert.ok(trimmed.startsWith("concurrency-cap-check: file="));
  assert.ok(trimmed.includes("global_hard_cap="));
});

// ===========================================================================
// HYK-474 조각 A (판정 2222 §2) -- `--override-path` 읽기 명령.
//
// 기대 줄은 전부 이 시험 안의 리터럴이다. 어댑터 칸(concurrency-cap-adapter.
// test.mjs)이 판정 표를 1:1 로 보고, 여기는 «사람이 한 줄로 읽는 출력»과
// «플래그가 없으면 예전과 바이트가 같다»를 본다. 정직 한계: 이 명령은 읽기
// 전용이다 -- 배달기가 실제로 이 판정을 쓰는지(조각 B)는 증명하지 않는다.
// ===========================================================================
const POLICY_CAP_BODY = {
  schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
  global_hard_cap: 2,
  override_ceiling: 3,
  override_max_hours: 12,
};
const FIXED_NOW = "2026-12-10T14:00:00.000Z"; // = 2026-12-10 23:00:00 KST

function kstStamp(ms) {
  return new Date(ms + 9 * 3600 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ")
    .concat(" KST");
}

// 합성 관제실: <dir>/통역/보내는함/ruling.md(실제 파일) + cap 값 파일.
function withSyntheticRoom(capBody, fn) {
  const dir = mkdtempSync(join(tmpdir(), "nc-cap-override-check-"));
  try {
    const outbox = join(dir, "통역", "보내는함");
    mkdirSync(outbox, { recursive: true });
    const ref = join(outbox, "ruling.md");
    writeFileSync(ref, "판정\n", "utf8");
    const capPath = join(dir, "concurrency-cap.json");
    writeFileSync(capPath, JSON.stringify(capBody), "utf8");
    return fn({ dir, ref, capPath, overridePath: join(dir, "override.json") });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function overrideBody(ref, patch = {}) {
  return JSON.stringify({
    schema_version: "concurrency-cap-override/v1",
    global_hard_cap: 3,
    reason: "병렬 레인 하나 더",
    reason_ref: ref,
    written_at: "2026-12-10 22:00:00 KST",
    expires_at: "2026-12-11 04:00:00 KST",
    written_by: { role: "ORCH", label: "ORCH-158", seat: "pane:key" },
    extension_count: 2,
    ...patch,
  });
}

test("HYK-474 check: WITHOUT --override-path the output is the old line, byte for byte (exact equality)", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ capPath }) => {
    const r = formatConcurrencyCapCheck({ capPath });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2`,
    );
  });
});

test("HYK-474 check: valid override -> one line with ceiling · override=APPLIED · applied=3 · expires · ext=2 · reason_ref", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ dir, ref, capPath, overridePath }) => {
    writeFileSync(overridePath, overrideBody(ref), "utf8");
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      overrideRoot: join(dir, "통역"),
      now: FIXED_NOW,
    });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=APPLIED applied=3 expires=2026-12-11 04:00:00 KST ext=2 reason_ref=${ref}`,
    );
  });
});

test("HYK-474 check: override file missing -> override=ABSENT applied=2 (repo value), exit 0", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ capPath, overridePath }) => {
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      now: FIXED_NOW,
    });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=ABSENT applied=2 expires=- ext=- reason_ref=-`,
    );
  });
});

const REJECTED_FIXTURES = [
  ["EXPIRED", { now: "2026-12-10T19:00:00.000Z" }, {}, "applied=2"],
  ["ABOVE_CEILING", {}, { global_hard_cap: 4 }, "applied=2"],
  ["UNRECORDED", {}, { reason: "" }, "applied=2"],
  [
    "WINDOW_INVALID",
    {},
    { expires_at: "2026-12-11 10:00:01 KST" },
    "applied=2",
  ],
];
for (const [status, callPatch, bodyPatch, applied] of REJECTED_FIXTURES) {
  test(`HYK-474 check: ${status} -> override=${status} ${applied} (repo value) with a detail= reason, exit 0 (denominator: ${REJECTED_FIXTURES.length})`, () => {
    withSyntheticRoom(POLICY_CAP_BODY, ({ ref, capPath, overridePath }) => {
      writeFileSync(overridePath, overrideBody(ref, bodyPatch), "utf8");
      const r = formatConcurrencyCapCheck({
        capPath,
        overridePath,
        now: FIXED_NOW,
        ...callPatch,
      });
      assert.equal(r.exitCode, EXIT_CODE.OK);
      assert.ok(r.output.includes(` override=${status} ${applied} `), r.output);
      assert.ok(r.output.includes(" detail="), r.output);
    });
  });
}

test("HYK-474 check: malformed override JSON -> override=MALFORMED applied=2, exit 0, no throw", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ capPath, overridePath }) => {
    writeFileSync(overridePath, "{ not json", "utf8");
    let r;
    assert.doesNotThrow(() => {
      r = formatConcurrencyCapCheck({ capPath, overridePath, now: FIXED_NOW });
    });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.ok(r.output.includes(" override=MALFORMED applied=2 "), r.output);
  });
});

test("HYK-474 check: repo cap file without the two policy keys -> ceiling=unset override=POLICY_UNSET applied=2", () => {
  const bare = {
    schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
    global_hard_cap: 2,
  };
  withSyntheticRoom(bare, ({ ref, capPath, overridePath }) => {
    writeFileSync(overridePath, overrideBody(ref), "utf8");
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      now: FIXED_NOW,
    });
    assert.ok(
      r.output.includes(" ceiling=unset override=POLICY_UNSET applied=2 "),
      r.output,
    );
  });
});

test("HYK-474 check: repo cap file unreadable + --override-path -> the same FAILED line as without the flag, exit FAILED", () => {
  withTempCapFile(undefined, (capPath) => {
    const plain = formatConcurrencyCapCheck({ capPath });
    const flagged = formatConcurrencyCapCheck({
      capPath,
      overridePath: join(tmpdir(), "no-such-override.json"),
      now: FIXED_NOW,
    });
    assert.equal(flagged.exitCode, EXIT_CODE.FAILED);
    assert.equal(flagged.output, plain.output);
  });
});

test("HYK-474 check: the REAL committed value file shows ceiling=3 with --override-path (owner ruling 2222 value)", () => {
  const r = formatConcurrencyCapCheck({
    overridePath: join(tmpdir(), "no-such-override.json"),
    now: FIXED_NOW,
  });
  assert.equal(r.exitCode, EXIT_CODE.OK);
  assert.ok(r.output.includes(" ceiling=3 override=ABSENT "), r.output);
});

test("HYK-474 check CLI: `--override-path <synthetic>` run as a child process prints the override line and exits 0 (child clock = real clock; fixture times planted from the real clock)", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ dir, ref, overridePath }) => {
    const nowMs = Date.now();
    writeFileSync(
      overridePath,
      overrideBody(ref, {
        written_at: kstStamp(nowMs - 3600 * 1000),
        expires_at: kstStamp(nowMs + 5 * 3600 * 1000),
      }),
      "utf8",
    );
    const scriptPath = join(__dirname, "concurrency-cap-check.mjs");
    const stdout = execFileSync(
      process.execPath,
      [
        scriptPath,
        "--override-path",
        overridePath,
        "--override-root",
        join(dir, "통역"),
      ],
      { encoding: "utf8" },
    );
    const line = stdout.trim();
    assert.ok(line.startsWith("concurrency-cap-check: file="), line);
    assert.ok(line.includes(" ceiling=3 override=APPLIED applied=3 "), line);
    assert.ok(
      line.includes(` expires=${kstStamp(nowMs + 5 * 3600 * 1000)} ext=2 `),
      line,
    );
    assert.ok(line.endsWith(` reason_ref=${ref}`), line);
  });
});

test("HYK-474 check CLI: without any flag the child process prints the old one-line shape (no override= text)", () => {
  const scriptPath = join(__dirname, "concurrency-cap-check.mjs");
  const stdout = execFileSync(process.execPath, [scriptPath], {
    encoding: "utf8",
  });
  const line = stdout.trim();
  assert.ok(line.startsWith("concurrency-cap-check: file="), line);
  assert.ok(!line.includes("override="), line);
  assert.ok(!line.includes("ceiling="), line);
});

// ===========================================================================
// HYK-474 조각 B (판정 0220 §2 · 1320 §2) -- `--override-root`(함수 인자 overrideRoot).
// 뿌리 인자가 없으면 올림은 무시(ROOT_UNSET) · 뿌리 밖 근거 · role ≠ ORCH 도 무시 ·
// 내림은 뿌리 없이도 조각 A 규칙으로 먹는다. 위 «올림이 먹는» 두 칸(함수 · 자식
// 프로세스)이 뿌리 인자를 입력으로 받는 쪽이다. 기대 줄은 전부 이 시험의 리터럴.
// 정직 한계: 배달기가 이 인자를 넘기는지는 이 시험 밖(조각 D) · 하드 링크는 못 가린다.
// ===========================================================================
test("HYK-474 B check: a valid raise WITHOUT overrideRoot is ignored -> override=ROOT_UNSET applied=2 (repo value) with the detail, exit 0", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ ref, capPath, overridePath }) => {
    writeFileSync(overridePath, overrideBody(ref), "utf8");
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      now: FIXED_NOW,
    });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=ROOT_UNSET applied=2 expires=2026-12-11 04:00:00 KST ext=2 reason_ref=${ref} detail=raising the cap needs an evidence root argument (none given -- ignored)`,
    );
  });
});

test("HYK-474 B check: a root that does not contain the reason_ref (sibling folder) -> override=REF_OUTSIDE_ROOT applied=2", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ dir, ref, capPath, overridePath }) => {
    const otherRoot = join(dir, "다른통역");
    mkdirSync(join(otherRoot, "보내는함"), { recursive: true });
    writeFileSync(overridePath, overrideBody(ref), "utf8");
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      overrideRoot: otherRoot,
      now: FIXED_NOW,
    });
    assert.equal(r.exitCode, EXIT_CODE.OK);
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=REF_OUTSIDE_ROOT applied=2 expires=2026-12-11 04:00:00 KST ext=2 reason_ref=${ref} detail=reason_ref is not a real file under the evidence root's 보내는함 folder (links and case are resolved first)`,
    );
  });
});

test("HYK-474 B check: written_by.role = ' ORCH' (leading space) with a valid root -> override=ROLE_NOT_ORCH applied=2", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ dir, ref, capPath, overridePath }) => {
    writeFileSync(
      overridePath,
      overrideBody(ref, {
        written_by: { role: " ORCH", label: "ORCH-158", seat: "pane:key" },
      }),
      "utf8",
    );
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      overrideRoot: join(dir, "통역"),
      now: FIXED_NOW,
    });
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=ROLE_NOT_ORCH applied=2 expires=2026-12-11 04:00:00 KST ext=2 reason_ref=${ref} detail=written_by.role must be exactly "ORCH"`,
    );
  });
});

test("HYK-474 B check: a LOWERING (value 1) WITHOUT overrideRoot still applies -> override=APPLIED applied=1", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ ref, capPath, overridePath }) => {
    writeFileSync(
      overridePath,
      overrideBody(ref, { global_hard_cap: 1 }),
      "utf8",
    );
    const r = formatConcurrencyCapCheck({
      capPath,
      overridePath,
      now: FIXED_NOW,
    });
    assert.equal(
      r.output,
      `concurrency-cap-check: file=${capPath} global_hard_cap=2 ceiling=3 override=APPLIED applied=1 expires=2026-12-11 04:00:00 KST ext=2 reason_ref=${ref}`,
    );
  });
});

test("HYK-474 B check CLI: `--override-path` WITHOUT `--override-root` as a child process prints override=ROOT_UNSET applied=2 and exits 0", () => {
  withSyntheticRoom(POLICY_CAP_BODY, ({ ref, overridePath }) => {
    const nowMs = Date.now();
    writeFileSync(
      overridePath,
      overrideBody(ref, {
        written_at: kstStamp(nowMs - 3600 * 1000),
        expires_at: kstStamp(nowMs + 5 * 3600 * 1000),
      }),
      "utf8",
    );
    const scriptPath = join(__dirname, "concurrency-cap-check.mjs");
    const stdout = execFileSync(
      process.execPath,
      [scriptPath, "--override-path", overridePath],
      { encoding: "utf8" },
    );
    const line = stdout.trim();
    assert.ok(line.includes(" ceiling=3 override=ROOT_UNSET applied=2 "), line);
    assert.ok(!line.includes("override=APPLIED"), line);
  });
});

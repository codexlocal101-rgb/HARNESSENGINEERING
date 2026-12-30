// HYK-298-abort-record-1 §2-1 -- 중단 기록 생산자 시험.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { nextAbortFileName, writeAbortRecord } from "./abort-record-writer.mjs";
import { checkAbortRecord, ABORT_RECORD_STATE } from "./abort-record-core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WRITER_PATH = join(HERE, "abort-record-writer.mjs");

function withFixtureDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "abort-record-writer-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("nextAbortFileName: no existing files -> r1", () => {
  assert.equal(nextAbortFileName("review", []), "review-abort-r1.json");
});

test("nextAbortFileName: existing r1/r2 -> next is r3", () => {
  assert.equal(
    nextAbortFileName("review", [
      "review-abort-r1.json",
      "review-abort-r2.json",
    ]),
    "review-abort-r3.json",
  );
});

test("nextAbortFileName: case-insensitive count (HYK-269-style collision defense)", () => {
  assert.equal(
    nextAbortFileName("review", ["REVIEW-abort-r1.json"]),
    "review-abort-r2.json",
  );
});

test("writeAbortRecord: writes JSON that checkAbortRecord's own facts contract accepts as VERIFIED once independently corroborated", () => {
  withFixtureDir((dir) => {
    const outcome = writeAbortRecord({
      role: "REVIEW",
      harnessDir: dir,
      harnessTaskLabel: "HYK-1-dead",
      dispatchId: "ctx_1",
      droppedAt: "2026-08-18 00:00:00 KST",
      leftoverFingerprint: "fp-dead-1",
      leftoverPath: "review.md",
      recordedAt: "2026-08-18 01:00:00 KST",
      evidence: "test",
    });
    assert.equal(outcome.ok, true, outcome.reason);
    const written = JSON.parse(
      readFileSync(join(dir, "aborts", "REVIEW-abort-r1.json"), "utf8"),
    );
    assert.equal(written.role, "REVIEW");
    assert.equal(written.harnessTaskLabel, "HYK-1-dead");
    assert.equal(written.leftoverFingerprint, "fp-dead-1");

    const verdict = checkAbortRecord({
      role: "REVIEW",
      liveFingerprint: "fp-dead-1",
      candidates: [
        {
          record: written,
          dispatchIdVerified: true,
          recoveryMarkerVerified: true,
        },
      ],
    });
    assert.equal(verdict.state, ABORT_RECORD_STATE.VERIFIED);
  });
});

test("writeAbortRecord: role missing -> ok:false, no file written", () => {
  withFixtureDir((dir) => {
    const outcome = writeAbortRecord({ harnessDir: dir });
    assert.equal(outcome.ok, false);
    assert.throws(() => readdirSync(join(dir, "aborts")));
  });
});

test("writeAbortRecord: refuses case-insensitive filename collision (Windows-safe, mirrors consumption-receipt-writer.mjs)", () => {
  withFixtureDir((dir) => {
    mkdirSync(join(dir, "aborts"), { recursive: true });
    writeFileSync(join(dir, "aborts", "review-abort-r1.json"), "{}", "utf8");
    // 강제로 다음 후보 이름이 대문자 충돌을 일으키도록 nextAbortFileName의
    // 카운팅을 우회하는 대신, 실제 흐름 그대로 두 번째 기록을 쓰면 정상
    // 번호가 매겨진다는 것을 확인(회귀 없음) + 대소문자 충돌 자체는
    // writeConsumptionReceipt와 동일한 findCaseInsensitiveCollisionLocal
    // 헬퍼가 막는다(그 헬퍼의 존재 자체를 이 파일에서 다시 증명하지
    // 않는다 -- consumption-receipt-writer.test.mjs가 이미 그 로직의
    // 원본을 검증했다. 여기서는 새 이름이 case-insensitive하게 이미
    // 있는 이름과 겹치는지만 대조).
    const outcome = writeAbortRecord({
      role: "review",
      harnessDir: dir,
      harnessTaskLabel: "HYK-2",
      dispatchId: "ctx_2",
      leftoverFingerprint: "fp-2",
    });
    assert.equal(outcome.ok, true);
    assert.deepEqual(readdirSync(join(dir, "aborts")).sort(), [
      "review-abort-r1.json",
      "review-abort-r2.json",
    ]);
  });
});

test("CLI: writes the record and exits 0", () => {
  withFixtureDir((dir) => {
    const payload = JSON.stringify({
      role: "CODER",
      harnessTaskLabel: "HYK-3-dead",
      dispatchId: "ctx_3",
      droppedAt: "2026-08-18 00:00:00 KST",
      leftoverFingerprint: "fp-3",
      leftoverPath: "coder.md",
      recordedAt: "2026-08-18 01:00:00 KST",
      evidence: "cli test",
    });
    const out = execFileSync("node", [WRITER_PATH, dir, payload], {
      encoding: "utf8",
    });
    assert.match(out, /abort-record-writer:/);
    const written = JSON.parse(
      readFileSync(join(dir, "aborts", "CODER-abort-r1.json"), "utf8"),
    );
    assert.equal(written.harnessTaskLabel, "HYK-3-dead");
  });
});

test("CLI: missing args -> usage message, exit 1", () => {
  assert.throws(() =>
    execFileSync("node", [WRITER_PATH], { encoding: "utf8" }),
  );
});

// ---------------------------------------------------------------------------
// HYK-529 -- 같은 중단 기록은 두 번 쓰지 않는다 · 하나라도 다르면 쓴다.
// ---------------------------------------------------------------------------

const RECORD = Object.freeze({
  role: "CODER",
  harnessTaskLabel: "HYK-529",
  dispatchId: "ctx_a",
  droppedAt: "2026-12-01 07:00 KST",
  leftoverFingerprint: "fp-a",
});

function put(dir, overrides = {}) {
  return writeAbortRecord({ ...RECORD, harnessDir: dir, ...overrides });
}

function abortNames(dir) {
  return readdirSync(join(dir, "aborts")).sort();
}

test("HYK-529: the same record twice (recordedAt, evidence and leftoverPath differ) -> one file, ok:true with the existing path, not a byte changed", () => {
  withFixtureDir((dir) => {
    const first = put(dir, {
      recordedAt: "a",
      evidence: { n: 1 },
      leftoverPath: "one",
    });
    const bytes = readFileSync(first.path);
    const second = put(dir, {
      recordedAt: "b",
      evidence: { n: 2 },
      leftoverPath: "two",
    });
    assert.equal(second.ok, true);
    assert.equal(second.path, first.path);
    assert.match(
      second.reason,
      /이미 있어 새로 쓰지 않음 -> .*CODER-abort-r1\.json$/,
    );
    assert.deepEqual(abortNames(dir), ["CODER-abort-r1.json"]);
    assert.deepEqual(readFileSync(first.path), bytes);
  });
});

test("HYK-529: changing exactly one of the five compared fields -> a new record", () => {
  for (const field of Object.keys(RECORD)) {
    withFixtureDir((dir) => {
      put(dir);
      // role 은 파일 이름에도 쓰이므로 대소문자만 바꾼다 -- 게이트는 대문자 role 만 읽는다.
      const changed =
        field === "role" ? RECORD.role.toLowerCase() : `${RECORD[field]}x`;
      const second = put(dir, { [field]: changed });
      assert.equal(second.ok, true, second.reason);
      assert.equal(abortNames(dir).length, 2, field);
    });
  }
});

test("HYK-529: dispatchId absent on both sides is the same record; present on one side only is a different one", () => {
  const cases = [
    [undefined, undefined, 1],
    [undefined, "ctx_a", 2],
    ["ctx_a", undefined, 2],
  ];
  for (const [first, second, expected] of cases) {
    withFixtureDir((dir) => {
      put(dir, { dispatchId: first });
      put(dir, { dispatchId: second });
      assert.equal(abortNames(dir).length, expected, `${first}/${second}`);
    });
  }
});

test("HYK-529: an empty or missing field never counts as the same record, even when both sides match", () => {
  const cases = [
    ...["harnessTaskLabel", "droppedAt", "leftoverFingerprint"].flatMap(
      (field) => [
        [field, ""],
        [field, undefined],
      ],
    ),
    ["dispatchId", ""],
    ["dispatchId", null],
  ];
  for (const [field, value] of cases) {
    withFixtureDir((dir) => {
      put(dir, { [field]: value });
      put(dir, { [field]: value });
      assert.equal(abortNames(dir).length, 2, `${field}=${value}`);
    });
  }
});

test("HYK-529: broken or unreadable record files are not counted as the same record and do not make the writer throw", () => {
  withFixtureDir((dir) => {
    const aborts = join(dir, "aborts");
    mkdirSync(aborts);
    writeFileSync(join(aborts, "CODER-abort-r1.json"), "{not json", "utf8");
    writeFileSync(join(aborts, "CODER-abort-r2.json"), "null", "utf8");
    mkdirSync(join(aborts, "CODER-abort-r3.json")); // 읽으면 던진다
    const first = put(dir);
    assert.equal(first.ok, true, first.reason);
    assert.match(first.path, /CODER-abort-r4\.json$/);
    const second = put(dir);
    assert.equal(second.path, first.path);
    assert.equal(abortNames(dir).length, 4);
  });
});

test("HYK-529: a folder that already holds two identical records gets no third one", () => {
  withFixtureDir((dir) => {
    const first = put(dir);
    const second = join(dir, "aborts", "CODER-abort-r2.json");
    writeFileSync(second, readFileSync(first.path));
    const third = put(dir);
    assert.equal(third.ok, true);
    assert.ok([first.path, second].includes(third.path), third.path);
    assert.equal(abortNames(dir).length, 2);
  });
});

test("HYK-529: an identical body under another role's name or another file pattern is not counted", () => {
  withFixtureDir((dir) => {
    const first = put(dir);
    const body = readFileSync(first.path);
    rmSync(first.path);
    for (const name of ["REVIEW-abort-r1.json", "CODER-abort-r1.json.bak"]) {
      writeFileSync(join(dir, "aborts", name), body);
    }
    put(dir);
    assert.ok(abortNames(dir).includes("CODER-abort-r1.json"));
  });
});

test("HYK-529 CLI: the second identical call exits 0 and says it did not write again", () => {
  withFixtureDir((dir) => {
    const run = (recordedAt) =>
      execFileSync(
        "node",
        [WRITER_PATH, dir, JSON.stringify({ ...RECORD, recordedAt })],
        { encoding: "utf8" },
      );
    run("a");
    assert.match(run("b"), /이미 있어 새로 쓰지 않음/);
    assert.deepEqual(abortNames(dir), ["CODER-abort-r1.json"]);
  });
});

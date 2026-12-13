// HYK-477-ambient-sweep-report-1: drives reportAmbientSweep (scripts/check/
// ambient-sweep-report.mjs) directly against synthetic markers written into
// an mkdtemp dir -- never the real enforce.yml marker path, never a real
// sweep run. One success case plus the five distinct failure reasons the
// production entry point itself distinguishes, each asserted on both rc and
// the annotation line's first word (`::notice` / `::error`). One CLI
// invocation (spawnSync) checks rc propagation through the process exit
// code, not just the exported function's return value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { reportAmbientSweep } from "./ambient-sweep-report.mjs";

const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);
// The FULL runtime name of one cell the REAL registry
// (scripts/check/ci-legit-skips.json, entry control-room-dispatch-worker)
// registers by its `name` -- the observer matches names EXACTLY (HYK-368
// exact-match slice), so a synthetic log holding exactly this cell is "all
// registered" for the observer's verdict. Hand-written literal (the whole test
// name of seat-proof-wrapper-shape.test.mjs), not read from the registry.
const REGISTERED_CELL =
  "실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip";

function withMarkerDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "ambient-sweep-report-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeMarker(dir, name, fields) {
  const markerPath = join(dir, name);
  writeFileSync(markerPath, JSON.stringify(fields), "utf8");
  return markerPath;
}

test('ambient-sweep-report 성공: 마커 있음 + 형식 맞음 + files>=1 + full_ambient_sweep=="1" + head 일치 -> rc 0, ::notice', () => {
  withMarkerDir((dir) => {
    const markerPath = writeMarker(dir, "marker.json", {
      files: 288,
      duration_ms: 12345,
      head: HEAD,
      node: "v20.18.0",
      full_ambient_sweep: "1",
    });
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 0);
    assert.match(line, /^::notice /);
    assert.match(line, /ran 288 files in 12\.3 s/);
  });
});

test("ambient-sweep-report 실패(마커 없음): rc 1, ::error", () => {
  withMarkerDir((dir) => {
    const markerPath = join(dir, "does-not-exist.json");
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 1);
    assert.match(line, /^::error /);
  });
});

test("ambient-sweep-report 실패(깨진 JSON): rc 1, ::error", () => {
  withMarkerDir((dir) => {
    const markerPath = join(dir, "broken.json");
    writeFileSync(markerPath, "{ not valid json", "utf8");
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 1);
    assert.match(line, /^::error /);
  });
});

test("ambient-sweep-report 실패(files 0): rc 1, ::error", () => {
  withMarkerDir((dir) => {
    const markerPath = writeMarker(dir, "zero-files.json", {
      files: 0,
      duration_ms: 1,
      head: HEAD,
      node: "v20.18.0",
      full_ambient_sweep: "1",
    });
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 1);
    assert.match(line, /^::error /);
  });
});

test('ambient-sweep-report 실패(env 값 다름): full_ambient_sweep !== "1" -> rc 1, ::error', () => {
  withMarkerDir((dir) => {
    const markerPath = writeMarker(dir, "env-mismatch.json", {
      files: 288,
      duration_ms: 1,
      head: HEAD,
      node: "v20.18.0",
      full_ambient_sweep: "0",
    });
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 1);
    assert.match(line, /^::error /);
  });
});

test("ambient-sweep-report 실패(head 불일치): rc 1, ::error", () => {
  withMarkerDir((dir) => {
    const markerPath = writeMarker(dir, "stale-head.json", {
      files: 288,
      duration_ms: 1,
      head: OTHER_HEAD,
      node: "v20.18.0",
      full_ambient_sweep: "1",
    });
    const { rc, line } = reportAmbientSweep({ markerPath, head: HEAD });
    assert.equal(rc, 1);
    assert.match(line, /^::error /);
  });
});

test("ambient-sweep-report CLI: 합성 마커 1회를 spawnSync로 구동하면 exit code가 rc를 그대로 전파한다", () => {
  withMarkerDir((dir) => {
    const actualHead = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const markerPath = writeMarker(dir, "cli-marker.json", {
      files: 1,
      duration_ms: 1,
      head: actualHead,
      node: process.version,
      full_ambient_sweep: "1",
    });
    const scriptPath = fileURLToPath(
      new URL("./ambient-sweep-report.mjs", import.meta.url),
    );
    // HYK-368-skip-red-2-1: the skip observer now decides this step's exit
    // code too, so the log dir is a SYNTHETIC all-registered one (never the
    // real `.harness` of whatever checkout runs this test).
    const logDir = writeSkipLog(dir, REGISTERED_CELL);
    const res = spawnSync(process.execPath, [scriptPath, markerPath, logDir], {
      encoding: "utf8",
    });
    assert.equal(
      res.status,
      0,
      `CLI exited ${res.status} -- stderr: ${res.stderr}`,
    );
    assert.match(res.stdout, /^::notice /);
  });
});

// ---------------------------------------------------------------------------
// HYK-368-ci-skip-observe-1 + HYK-368-skip-red-2-1 (wiring + gate): the skip
// observer is called from this script's CLI block AFTER the original report
// line. These cells pin that (1) the original line's bytes are exactly what
// they were before, (2) the observer's annotations follow it, (3) since slice 2
// the step's exit code is red when the sweep verdict is red OR the observer
// says red (a NOT-registered skip, an unreadable log dir, a missing or broken
// observer module) and 0 only when both are green. Expected values are
// hand-written literals; the logs are synthetic mkdtemp files.
// ---------------------------------------------------------------------------
const SCRIPT_PATH = fileURLToPath(
  new URL("./ambient-sweep-report.mjs", import.meta.url),
);

function currentHead() {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

function writeSkipLog(dir, name) {
  const logDir = join(dir, "logs");
  mkdirSync(logDir);
  writeFileSync(
    join(logDir, "full-runner-1.log"),
    [
      `\uFE63 ${name} (0.5ms) # SKIP`,
      "\u2139 tests 1",
      "\u2139 skipped 1",
      "",
    ].join("\n"),
    "utf8",
  );
  return logDir;
}

function greenMarker(dir) {
  return writeMarker(dir, "m.json", {
    files: 1,
    duration_ms: 1,
    head: currentHead(),
    node: "v20.0.0",
    full_ambient_sweep: "1",
  });
}

test("HYK-368 결선: 성공 보고 + 등록 안 skip 만이면 보고 줄은 바이트 그대로 첫 줄이고, 그 뒤에 관측 notice 가 오며, exit code 는 0 (둘 다 초록)", () => {
  withMarkerDir((dir) => {
    const head = currentHead();
    const markerPath = greenMarker(dir);
    const logDir = writeSkipLog(dir, REGISTERED_CELL);
    const res = spawnSync(process.execPath, [SCRIPT_PATH, markerPath, logDir], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.equal(
      lines[0],
      `::notice title=ambient-sweep::ran 1 files in 0.0 s (HARNESS_FULL_AMBIENT_SWEEP=1 · head ${head.slice(0, 7)} · node v20.0.0)`,
    );
    assert.ok(
      lines.includes(
        `::notice title=ci-skip-observe registered::registered skipped cells (1):%0A[control-room-dispatch-worker] ${REGISTERED_CELL}`,
      ),
      `observer notice missing: ${res.stdout}`,
    );
    assert.equal(
      res.stdout.split("\n").filter((l) => l.startsWith("::error")).length,
      0,
    );
  });
});

test("HYK-368 결선(slice 2): 성공 보고 + 등록 밖 skip 이면 보고 줄은 그대로 첫 줄이고 ::error 가 그 뒤에 오며 exit code 는 1 (관측기가 빨강이면 이 단계가 빨강)", () => {
  withMarkerDir((dir) => {
    const head = currentHead();
    const markerPath = greenMarker(dir);
    const logDir = writeSkipLog(dir, "wiring unregistered cell");
    const res = spawnSync(process.execPath, [SCRIPT_PATH, markerPath, logDir], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.equal(
      lines[0],
      `::notice title=ambient-sweep::ran 1 files in 0.0 s (HARNESS_FULL_AMBIENT_SWEEP=1 · head ${head.slice(0, 7)} · node v20.0.0)`,
    );
    const red = lines.find((l) =>
      l.startsWith("::error title=ci-skip-observe unregistered::"),
    );
    assert.ok(red, `observer ::error missing: ${res.stdout}`);
    const body = red
      .slice("::error title=ci-skip-observe unregistered::".length)
      .split("%0A");
    assert.equal(body[1], "wiring unregistered cell");
    assert.ok(body[0].includes("scripts/check/ci-legit-skips.json"));
    assert.ok(body[0].includes("`entries` array"));
  });
});

test("HYK-368 결선: 실패 보고(마커 없음)도 줄 바이트와 exit code 1 이 그대로이고, 관측 annotation 은 그 뒤에 붙는다 (둘 다 빨강 -> 1)", () => {
  withMarkerDir((dir) => {
    const markerPath = join(dir, "missing-marker.json");
    const logDir = writeSkipLog(dir, "wiring cell on a red report");
    const res = spawnSync(process.execPath, [SCRIPT_PATH, markerPath, logDir], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.equal(
      lines[0],
      `::error title=ambient-sweep::marker not found at ${markerPath} -- the full ambient sweep did not run (or did not reach its own last assertion) in the npm test step above`,
    );
    assert.ok(
      lines.some(
        (l) =>
          l.startsWith("::error title=ci-skip-observe unregistered::") &&
          l.includes("%0Awiring cell on a red report%0A"),
      ),
    );
  });
});

test("HYK-368 결선(slice 2): 스윕 빨강 + 관측기 초록이면 exit code 1 — 관측기 초록이 스윕 판정을 가리지 않는다", () => {
  withMarkerDir((dir) => {
    const markerPath = join(dir, "missing-marker.json");
    const logDir = writeSkipLog(dir, REGISTERED_CELL);
    const res = spawnSync(process.execPath, [SCRIPT_PATH, markerPath, logDir], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.match(
      lines[0],
      /^::error title=ambient-sweep::marker not found at /,
    );
    // the observer part is green: no ci-skip-observe ::error at all
    assert.ok(
      !lines.some((l) => l.startsWith("::error title=ci-skip-observe")),
    );
  });
});

test("HYK-368 결선(slice 2): 로그 디렉터리가 없으면 exit code 1 이고 '관측 불가' ::error 가 보고 줄 바로 뒤에 온다 (닫히는 쪽)", () => {
  withMarkerDir((dir) => {
    const markerPath = greenMarker(dir);
    const res = spawnSync(
      process.execPath,
      [SCRIPT_PATH, markerPath, join(dir, "no-logs")],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.match(lines[0], /^::notice title=ambient-sweep::ran 1 files /);
    assert.match(
      lines[1],
      /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- runner log directory .*no-logs is missing or unreadable -- red on purpose: /,
    );
  });
});

test("HYK-368 결선(slice 2): 관측기 모듈이 아예 없으면(복사본만 단독) 보고 줄은 그대로, exit code 는 1 — ::error 1건 (옛 «UNAVAILABLE notice + 종료 0» 길을 닫음)", () => {
  withMarkerDir((dir) => {
    const markerPath = greenMarker(dir);
    const lonely = join(dir, "scripts", "check");
    mkdirSync(lonely, { recursive: true });
    const copy = join(lonely, "ambient-sweep-report.mjs");
    copyFileSync(SCRIPT_PATH, copy);
    const res = spawnSync(process.execPath, [copy, markerPath], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.match(lines[0], /^::notice title=ambient-sweep::ran 1 files /);
    assert.match(
      lines[1],
      /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- observer failed to load or run \(Error\) -- red on purpose: /,
    );
  });
});

test("HYK-368 결선(slice 2): 관측기 모듈이 있으나 import 에서 깨지면(문법 오류) exit code 1 + ::error 1건 — 미포착 crash 가 아니라 annotation", () => {
  withMarkerDir((dir) => {
    const markerPath = greenMarker(dir);
    const lonely = join(dir, "scripts", "check");
    mkdirSync(lonely, { recursive: true });
    const copy = join(lonely, "ambient-sweep-report.mjs");
    copyFileSync(SCRIPT_PATH, copy);
    writeFileSync(
      join(lonely, "ci-skip-observe.mjs"),
      "export function observeSkips( {\n",
      "utf8",
    );
    const res = spawnSync(process.execPath, [copy, markerPath], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1, `stderr: ${res.stderr}`);
    const lines = res.stdout.split("\n");
    assert.match(lines[0], /^::notice title=ambient-sweep::ran 1 files /);
    assert.match(
      lines[1],
      /^::error title=ci-skip-observe::OBSERVATION UNAVAILABLE -- observer failed to load or run \(SyntaxError\) -- red on purpose: /,
    );
  });
});

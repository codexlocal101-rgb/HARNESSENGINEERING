// HYK-512 slice 1 (shadow) -- path-shadow-report.mjs cells (synthetic jsonl only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  formatReport,
  reportFromFile,
  summarize,
} from "./path-shadow-report.mjs";

const REPORT_PATH = fileURLToPath(
  new URL("./path-shadow-report.mjs", import.meta.url),
);

const L = (o) => `${JSON.stringify(o)}\n`;
const div = (over) => ({
  ts: "2026-12-12 19:00:00 KST",
  guard: "role",
  role: "CODER",
  tool: "Write",
  shape: "dev?",
  old: "allow",
  new: "deny",
  new_reason: "member:.harness/review.md",
  ms: 1.5,
  path: "\\\\?\\C:\\r\\.harness\\review.md",
  ...over,
});

test("empty log: zero counts, window dashes", () => {
  assert.equal(
    formatReport(summarize("")),
    "path-shadow: window=-..- calls=na same=na lines=0 diverged=0 timeout=0 exception=0 new_deny=0 new_allow=0 guard=role:0/pm:0/done:0/style:0 remote=0 unresolved=0 max_ms=0 broken=0",
  );
});

const MIXED =
  L(div({})) +
  L(
    div({
      ts: "2026-12-12 19:05:00 KST",
      guard: "pm",
      role: "PM",
      old: "deny",
      new: "allow",
      new_reason: "outside",
      ms: 9,
    }),
  ) +
  L(
    div({
      ts: "2026-12-13 08:00:00 KST",
      new_reason: "remote:unc-remote",
      old: "allow",
      new: "deny",
      shape: "unc-remote",
      path: "\\\\h\\s\\x",
    }),
  ) +
  L(
    div({
      ts: "2026-12-13 08:01:00 KST",
      new_reason: "unresolvable:EACCES",
      guard: "style",
    }),
  ) +
  L({
    ts: "2026-12-13 09:00:00 KST",
    guard: "done",
    role: "CODER",
    tool: "Write",
    shape: "plain",
    old: "allow",
    timeout: true,
    ms: 250.5,
    path: "C:\\x",
  }) +
  L({
    ts: "2026-12-13 09:01:00 KST",
    guard: "role",
    role: "",
    tool: "Write",
    shape: "?",
    old: "allow",
    exception: "boom",
    path: "C:\\y",
  }) +
  "{this is not json\n" +
  "\n";

test("divergences, timeout, exception and a broken line are counted exactly", () => {
  const s = summarize(MIXED);
  assert.equal(s.lines, 6);
  assert.equal(s.broken, 1);
  assert.equal(s.diverged, 4);
  assert.equal(s.timeout, 1);
  assert.equal(s.exception, 1);
  assert.equal(s.newDeny, 3);
  assert.equal(s.newAllow, 1);
  assert.deepEqual(s.guard, { role: 3, pm: 1, done: 1, style: 1 });
  assert.equal(s.remote, 1);
  assert.equal(s.unresolved, 1);
  assert.equal(s.maxMs, 250.5);
  assert.equal(s.first, "2026-12-12 19:00:00 KST");
  assert.equal(s.last, "2026-12-13 09:01:00 KST");
});

test("the report text: one summary line + one line per divergence/timeout/exception", () => {
  const out = formatReport(summarize(MIXED)).split("\n");
  assert.equal(
    out[0],
    "path-shadow: window=2026-12-12 19:00:00 KST..2026-12-13 09:01:00 KST calls=na same=na lines=6 diverged=4 timeout=1 exception=1 new_deny=3 new_allow=1 guard=role:3/pm:1/done:1/style:1 remote=1 unresolved=1 max_ms=250.5 broken=1",
  );
  assert.equal(out.length, 1 + 6);
  assert.equal(
    out[1],
    "  DIVERGED 2026-12-12 19:00:00 KST role CODER old=allow new=deny reason=member:.harness/review.md path=\\\\?\\C:\\r\\.harness\\review.md",
  );
  assert.ok(
    out.some((l) =>
      l.startsWith(
        "  TIMEOUT 2026-12-13 09:00:00 KST done CODER ms=250.5 shape=plain path=C:\\x",
      ),
    ),
  );
  assert.ok(
    out.some((l) =>
      l.startsWith(
        "  EXCEPTION 2026-12-13 09:01:00 KST role  error=boom path=C:\\y",
      ),
    ),
  );
});

test("warn is not a deny: allow->warn is a divergence but neither new_deny nor new_allow; warn->allow is new_allow", () => {
  const up = summarize(L(div({ old: "allow", new: "warn" })));
  assert.equal(up.diverged, 1);
  assert.equal(up.newDeny, 0);
  assert.equal(up.newAllow, 0);
  const down = summarize(L(div({ old: "warn", new: "allow" })));
  assert.equal(down.newDeny, 0);
  assert.equal(down.newAllow, 1);
  const toDeny = summarize(L(div({ old: "warn", new: "deny" })));
  assert.equal(toDeny.newDeny, 1);
});

test("a line that is JSON but not a record is broken, not counted", () => {
  const s = summarize('[1,2]\n"x"\n{"guard":"role"}\n');
  assert.equal(s.lines, 0);
  assert.equal(s.broken, 3);
});

test("missing file or missing path gives one explanatory line, never throws", () => {
  assert.match(
    reportFromFile(join(tmpdir(), "hyk512-no-such-log.jsonl")),
    /^path-shadow: cannot read log '.*' \(ENOENT\)$/,
  );
  assert.match(reportFromFile(undefined), /^path-shadow: no log path/);
  assert.match(reportFromFile(""), /^path-shadow: no log path/);
});

test("CLI: exit code 0 with a log, with a missing log, and with no argument (synthetic file only)", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hyk512-rep-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "shadow.jsonl");
  writeFileSync(log, L(div({})), "utf8");
  const env = { ...process.env };
  delete env.HARNESS_PATH_SHADOW_LOG;
  const ok = spawnSync(process.execPath, [REPORT_PATH, "--log", log], {
    encoding: "utf8",
    env,
  });
  assert.equal(ok.status, 0);
  assert.match(
    ok.stdout,
    /^path-shadow: window=2026-12-12 19:00:00 KST\.\.2026-12-12 19:00:00 KST calls=na same=na lines=1 diverged=1 /,
  );
  assert.match(
    ok.stdout,
    /\n {2}DIVERGED 2026-12-12 19:00:00 KST role CODER old=allow new=deny /,
  );
  const missing = spawnSync(
    process.execPath,
    [REPORT_PATH, "--log", join(dir, "nope.jsonl")],
    { encoding: "utf8", env },
  );
  assert.equal(missing.status, 0);
  assert.match(missing.stdout, /cannot read log/);
  const none = spawnSync(process.execPath, [REPORT_PATH], {
    encoding: "utf8",
    env,
  });
  assert.equal(none.status, 0);
  assert.match(none.stdout, /no log path/);
});

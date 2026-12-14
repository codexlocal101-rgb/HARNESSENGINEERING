// HYK-474 조각 B (coder-task.md §2 ⓔ) -- 통합 시험: docs/control-room-patches/
// HYK-474-cap-override-b.md 가 control-room-patch-apply.mjs 를 거쳐 커밋된 «적용 후»
// 고정 사본을 바이트 그대로 재현하는가, 그리고 거꾸로 돌리면 «적용 전»(= 라이브 배달기와
// CR 을 뺀 바이트가 같은 12-07 사본)이 되는가. HYK-472 collect 시험과 같은 꼴.
//
// 새 자식 프로세스 0 · 새 임시 폴더 0 · 시계 읽기 0(고정 사본과 문서 문자열만 읽는다).
//
// ⚠️정직 한계: 이 시험은 저장소에 커밋된 사본만 읽는다. 관제실 라이브 파일은 열지
// 않는다 -- 라이브가 나중에 바뀌면 이 시험은 알 도리가 없고 초록으로 남는다(라이브 sha
// 대조는 문서 머리에 값으로 적었고, 적용 직전 ORCH 가 다시 잰다). PowerShell 5.1 에서의
// 동작은 이 시험이 보지 못한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  parsePatchDocument,
  applyControlRoomPatch,
  applyPatchUnits,
} from "./control-room-patch-apply.mjs";
import { runContractCheck, REASON } from "./dispatch-arg-contract-core.mjs";
import { extractAllFunctionBodies } from "./seat-proof-wrapper-shape.mjs";

// 좌석 증명 래퍼 지문 정본(scripts/check/seat-proof-wrapper-canonical.json 의 sha256 · 손으로 적은 값).
const WRAPPER_FINGERPRINT =
  "64e900c56547bc5540177e030edc20b689d25583913e1e678687507b7c46f76e";

const DOC_PATH = fileURLToPath(
  new URL(
    "../../docs/control-room-patches/HYK-474-cap-override-b.md",
    import.meta.url,
  ),
);
const BEFORE_PATH = fileURLToPath(
  new URL(
    "./fixtures/control-room-dispatch-worker-2026-12-07-hyk507-hold-applied.ps1.txt",
    import.meta.url,
  ),
);
const APPLIED_PATH = fileURLToPath(
  new URL(
    "./fixtures/control-room-dispatch-worker-2026-12-11-hyk474b-cap-override-applied.ps1.txt",
    import.meta.url,
  ),
);
const S3_PATH = fileURLToPath(
  new URL(
    "./fixtures/control-room-dispatch-worker-2026-12-09-hyk402-s3-enforce-applied.ps1.txt",
    import.meta.url,
  ),
);
// 라이브 배달기(2026-12-11 읽기 전용)의 CR 을 뺀 sha256 = 이 before 사본의 sha256.
const BEFORE_SHA256 =
  "68e9726ef5190a180f408210695806442ca17e8992604f97d0774969b1b654fa";
const APPLIED_SHA256 =
  "d580e179ed088e4f59a5e01f6bb3da9950dfe5f7be130c22517797ddd6b0ccce";

const ADMIT_ANCHOR =
  "$admissionOut = & node $admissionCliPath admit --ledger $admissionLedgerPath --lock $admissionLockPath --reservation-id $label --cap-path $capPath --role $Role --seat-key $paneKey 2>&1";
const ADMIT_PATCHED =
  "$admissionOut = & node $admissionCliPath admit --ledger $admissionLedgerPath --lock $admissionLockPath --reservation-id $label --cap-path $capPath --cap-override-path $capOverridePath --inbox-dir $JudgeInboxDir --cap-override-root $capOverrideRoot --role $Role --seat-key $paneKey 2>&1";

function sha256Of(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
function occurrences(text, needle) {
  return text.split(needle).length - 1;
}

test("self-check: the before copy is still the sha256 of the live deliverer (CR stripped) this patch was cut against", () => {
  assert.equal(sha256Of(BEFORE_PATH), BEFORE_SHA256);
});

test("self-check: the applied copy is still the byte-identical value this test was written against", () => {
  assert.equal(sha256Of(APPLIED_PATH), APPLIED_SHA256);
});

test("HYK-474-cap-override-b.md declares exactly 2 control-room-patch-unit blocks: both replace, ids pinned", () => {
  const parsed = parsePatchDocument(readFileSync(DOC_PATH, "utf8"));
  assert.equal(parsed.ok, true, parsed.reason);
  assert.deepEqual(
    parsed.units.map((u) => [u.id, u.mode]),
    [
      ["hyk474b-cap-override-vars", "replace"],
      ["hyk474b-admit-flags", "replace"],
    ],
  );
});

test("★applying the document to the before copy reproduces the applied copy BYTE-FOR-BYTE", () => {
  const outcome = applyControlRoomPatch(
    readFileSync(DOC_PATH, "utf8"),
    readFileSync(BEFORE_PATH, "utf8"),
  );
  assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
  assert.equal(outcome.result, readFileSync(APPLIED_PATH, "utf8"));
});

test("★REVERSE round trip: swapping every unit's anchor and content and applying to the applied copy reproduces the before copy BYTE-FOR-BYTE", () => {
  const parsed = parsePatchDocument(readFileSync(DOC_PATH, "utf8"));
  assert.equal(parsed.ok, true, parsed.reason);
  const reversed = parsed.units.map((u) => ({
    id: u.id,
    mode: "replace",
    anchor: u.content,
    content: u.anchor,
  }));
  const outcome = applyPatchUnits(reversed, readFileSync(APPLIED_PATH, "utf8"));
  assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
  assert.equal(outcome.result, readFileSync(BEFORE_PATH, "utf8"));
});

test("★the change is exactly the two intended edits: before -> applied differs by 5 inserted lines + the admit line (no other line moves)", () => {
  const before = readFileSync(BEFORE_PATH, "utf8").split("\n");
  const applied = readFileSync(APPLIED_PATH, "utf8").split("\n");
  assert.equal(applied.length - before.length, 5);
  const admitIdx = applied.indexOf(ADMIT_PATCHED);
  assert.notEqual(admitIdx, -1);
  const rest = applied.filter(
    (l, i) =>
      i !== admitIdx &&
      !l.startsWith("# HYK-474 조각 B(판정 0220 §2)") &&
      !l.startsWith("# 없다). 근거 뿌리") &&
      !l.startsWith("# 인정된다. 판정 · 기록") &&
      !l.startsWith("$capOverridePath = ") &&
      !l.startsWith("$capOverrideRoot = "),
  );
  const beforeRest = before.filter((l) => l !== ADMIT_ANCHOR);
  const restNoAdmit = rest.filter((l) => l !== ADMIT_PATCHED);
  assert.deepEqual(restNoAdmit, beforeRest);
});

test("the admit call carries all three new flags in the SAME invocation, in front of --role, and the old flags are all still there", () => {
  const applied = readFileSync(APPLIED_PATH, "utf8");
  assert.equal(occurrences(applied, ADMIT_PATCHED), 1);
  assert.equal(occurrences(applied, ADMIT_ANCHOR), 0);
  for (const old of [
    "--ledger $admissionLedgerPath",
    "--lock $admissionLockPath",
    "--reservation-id $label",
    "--cap-path $capPath",
    "--role $Role",
    "--seat-key $paneKey",
  ]) {
    assert.equal(ADMIT_PATCHED.includes(old), true, old);
  }
});

test("variables are defined AFTER $JudgeInboxDir and $capPath, BEFORE the admit call; the override file is a fixed script-folder path and the root is the inbox's parent (no new absolute path)", () => {
  const lines = readFileSync(APPLIED_PATH, "utf8").split("\n");
  const at = (prefix) => lines.findIndex((l) => l.startsWith(prefix));
  const inbox = at("$JudgeInboxDir = ");
  const capPath = at("$capPath = Get-JudgeCli");
  const overridePath = at("$capOverridePath = ");
  const root = at("$capOverrideRoot = ");
  const admit = lines.indexOf(ADMIT_PATCHED);
  assert.ok(inbox >= 0 && inbox < root, "inbox dir defined before the root");
  assert.ok(capPath < overridePath && overridePath < root && root < admit);
  assert.equal(
    lines[overridePath],
    '$capOverridePath = Join-Path $PSScriptRoot "concurrency-cap-override.json"',
  );
  assert.equal(
    lines[root],
    "$capOverrideRoot = Split-Path -Parent $JudgeInboxDir",
  );
  // 새 절대경로를 박지 않는다 -- 이 두 줄에는 드라이브 문자가 없다.
  assert.equal(
    /[A-Za-z]:\\/.test(`${lines[overridePath]}${lines[root]}`),
    false,
  );
});

test("★the same two anchors apply to the 12-09 S3-enforce copy too (independent of the HYK-402 S3 patch): both edits land, the S3 block stays", () => {
  const s3 = readFileSync(S3_PATH, "utf8");
  const outcome = applyControlRoomPatch(readFileSync(DOC_PATH, "utf8"), s3);
  assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
  assert.equal(occurrences(outcome.result, ADMIT_PATCHED), 1);
  assert.equal(occurrences(s3, "SEAT_ROLE_BIND_REFUSED"), 1);
  assert.equal(occurrences(outcome.result, "SEAT_ROLE_BIND_REFUSED"), 1);
  assert.equal(outcome.result.split("\n").length - s3.split("\n").length, 5);
});

test("★wrapper fingerprint: the applied copy keeps the pinned seat-proof wrapper fingerprint 64e900c5 (both edits sit OUTSIDE the wrapper function body) -- the canonical-sync list holds this copy as a reference, so THIS cell is the pin", () => {
  for (const path of [BEFORE_PATH, APPLIED_PATH]) {
    const bodies = extractAllFunctionBodies(readFileSync(path, "utf8"));
    const live = bodies[bodies.length - 1];
    assert.notEqual(live, null);
    assert.equal(
      createHash("sha256").update(live, "utf8").digest("hex"),
      WRAPPER_FINGERPRINT,
    );
  }
});

test("★arg contract: the applied copy passes ALL contracts (admission-cli-admit PASS with the three new flags recognised); the before copy passes the same way", () => {
  for (const [name, path] of [
    ["applied", APPLIED_PATH],
    ["before", BEFORE_PATH],
  ]) {
    const result = runContractCheck(readFileSync(path, "utf8"));
    const byId = Object.fromEntries(result.findings.map((f) => [f.id, f]));
    assert.equal(byId["admission-cli-admit"].reasonCode, REASON.PASS, name);
    // 12-07 사본 이후 «여섯 계약 전부 호출 지점이 있고» 이 패치가 그것을 바꾸지 않는다.
    assert.equal(result.findings.length, 6, name);
  }
});

test("★되돌림 변이: mangling one character of an anchor flips the document RED (ANCHOR_NOT_FOUND) -- proves the byte test is not vacuous", () => {
  const docText = readFileSync(DOC_PATH, "utf8");
  const needle = "@@ANCHOR@@\n$capPath = Get-JudgeCli";
  const idx = docText.indexOf(needle);
  assert.notEqual(idx, -1);
  const mutated =
    docText.slice(0, idx) +
    "@@ANCHOR@@\n$capPaht = Get-JudgeCli" +
    docText.slice(idx + needle.length);
  const outcome = applyControlRoomPatch(
    mutated,
    readFileSync(BEFORE_PATH, "utf8"),
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reasonCode, "ANCHOR_NOT_FOUND");
});

test("★되돌림 변이 (값): dropping --cap-override-root from the document's admit line changes the applied output away from the committed copy -- the root flag is pinned, not decorative", () => {
  const docText = readFileSync(DOC_PATH, "utf8");
  const needle = " --cap-override-root $capOverrideRoot --role $Role";
  assert.equal(occurrences(docText, needle), 1);
  const mutated = docText.replace(needle, " --role $Role");
  const outcome = applyControlRoomPatch(
    mutated,
    readFileSync(BEFORE_PATH, "utf8"),
  );
  assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
  assert.notEqual(outcome.result, readFileSync(APPLIED_PATH, "utf8"));
});

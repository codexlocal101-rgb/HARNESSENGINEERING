import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  loadEngineProfiles,
  getKnownEngines,
  assertKnownEngine,
  getEngineByRole,
  getRoleProfile,
  getEngineDeliveryMode,
  getEngineAttr,
  matchEngineByPreviewMarkers,
  describePreviewMarkerPatterns,
  getBannerMarkerPattern,
  getEngineModelFamilyPatterns,
  getEngineAgentMarkerWords,
  ENGINE_PROFILE_LOAD_REASON,
  DEFAULT_ENGINE_PROFILES_PATH,
} from "./engine-profile.mjs";

function withTempConfig(content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engine-profile-test-"));
  const file = path.join(dir, "engine-profiles.json");
  if (content !== null) fs.writeFileSync(file, content, "utf8");
  try {
    return fn(file, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// HYK-153-engine-profile-2 (coder-task.md §2 P2-3): a minimal but
// *complete* engine block -- every key validateEngines now requires
// present (homeDirName/modelFamilyPatterns/agentMarkerWords), so synthetic
// configs below that aren't testing one of those specific keys don't have
// to repeat all four lines inline. `overrides` replaces individual keys
// (including with intentionally-missing via `undefined` deletion below).
function fullEngineBlock(deliveryMode, overrides = {}) {
  const base = {
    deliveryMode,
    homeDirName: null,
    modelFamilyPatterns: {},
    agentMarkerWords: [],
    // HYK-153-adapter-registry-1 (piece D): adapterModule joined the
    // required-key family this round -- defaulted here so every existing
    // test that builds a synthetic engine block to probe a DIFFERENT key
    // keeps loading fine unless it explicitly overrides this one.
    adapterModule: "scripts/relay/adapters/orca-relay-adapter.mjs",
    ...overrides,
  };
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) delete base[k];
  }
  return base;
}

// Same idea for the top-level bannerMarkerPatterns object this round made
// required (P2-3).
function fullBannerMarkerPatterns(overrides = {}) {
  const base = {
    orcaAdapterAgentMarker: "x",
    seatCensusAgentBanner: "y",
    ...overrides,
  };
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) delete base[k];
  }
  return base;
}

// ---- real config (production export, production file -- not a copy) ----

test("loadEngineProfiles: the real repo config loads and validates", () => {
  const profiles = loadEngineProfiles();
  assert.ok(profiles.engines.claude);
  assert.ok(profiles.engines.codex);
  assert.ok(profiles.roles.CODER);
  assert.ok(profiles.roles.REVIEW);
  assert.ok(profiles.roles.VERIFY);
});

test("DEFAULT_ENGINE_PROFILES_PATH points at scripts/check/engine-profiles.json", () => {
  assert.equal(
    path.basename(DEFAULT_ENGINE_PROFILES_PATH),
    "engine-profiles.json",
  );
  assert.ok(fs.existsSync(DEFAULT_ENGINE_PROFILES_PATH));
});

test("getKnownEngines: real config exposes exactly claude and codex", () => {
  assert.deepEqual(getKnownEngines().sort(), ["claude", "codex"]);
});

test("getEngineByRole: CODER/REVIEW/VERIFY all resolve to claude -- matches live seat-launch-registry, not the stale REVIEW=codex literal this round fixes", () => {
  const byRole = getEngineByRole();
  assert.equal(byRole.CODER, "claude");
  assert.equal(byRole.REVIEW, "claude");
  assert.equal(byRole.VERIFY, "claude");
  assert.ok(Object.isFrozen(byRole));
});

test("getRoleProfile: CODER/REVIEW carry distinct models (sonnet vs opus family), same effort", () => {
  const coder = getRoleProfile("CODER");
  const review = getRoleProfile("REVIEW");
  assert.equal(coder.engine, "claude");
  assert.match(coder.model, /sonnet/i);
  assert.equal(coder.effort, "high");
  assert.equal(review.engine, "claude");
  assert.match(review.model, /opus/i);
  assert.equal(review.effort, "high");
});

test("getRoleProfile: a role absent from config.roles (e.g. ORCH) is null, not a guessed default", () => {
  assert.equal(getRoleProfile("ORCH"), null);
});

test("getEngineDeliveryMode: claude=inject, codex=no-inject, unknown engine=null (no throw, D11 no-side-effect contract)", () => {
  assert.equal(getEngineDeliveryMode("claude"), "inject");
  assert.equal(getEngineDeliveryMode("codex"), "no-inject");
  assert.equal(getEngineDeliveryMode("made-up-engine"), null);
});

test("assertKnownEngine: throws (does not guess) for an engine absent from config -- HYK-472 contract carried into the config layer", () => {
  assert.equal(assertKnownEngine("claude"), "claude");
  assert.throws(() => assertKnownEngine("made-up-engine"), /unknown engine/);
  assert.throws(() => assertKnownEngine(""), /unknown engine/);
  assert.throws(() => assertKnownEngine(null), /unknown engine/);
});

test("matchEngineByPreviewMarkers: unambiguous claude/codex banners resolve, blank/contaminated text does not", () => {
  assert.equal(
    matchEngineByPreviewMarkers(
      "Opus 5 · claude-opus-5\nbypass permissions on",
    ),
    "claude",
  );
  assert.equal(matchEngineByPreviewMarkers("model: gpt-5.6-terra"), "codex");
  assert.equal(matchEngineByPreviewMarkers(""), null);
  assert.equal(
    matchEngineByPreviewMarkers("PS C:\\Users\\Administrator>"),
    null,
  );
  assert.equal(
    matchEngineByPreviewMarkers(
      "Opus 5 bypass permissions\nmodel: gpt-5.6-terra",
    ),
    null,
    "both markers present -> ambiguous, refuse rather than guess",
  );
});

test("describePreviewMarkerPatterns: returns the exact pattern source per engine (for human-readable refusal messages)", () => {
  const patterns = describePreviewMarkerPatterns();
  assert.equal(patterns.claude, "Sonnet|Opus|Fable|bypass permissions");
  assert.equal(patterns.codex, "gpt-5\\.6");
});

test("getBannerMarkerPattern: orcaAdapterAgentMarker matches the byte-identical production AGENT_MARKER_RE source this round moved into config", () => {
  assert.equal(
    getBannerMarkerPattern("orcaAdapterAgentMarker"),
    "gpt-5\\.6|Sonnet|Opus|\\[CODER seat\\]|\\[REVIEW seat\\]|bypass permissions|MCP startup|weekly \\d",
  );
});

test("getBannerMarkerPattern: seatCensusAgentBanner matches the byte-identical production AGENT_BANNER_MARKERS source this round moved into config", () => {
  assert.equal(
    getBannerMarkerPattern("seatCensusAgentBanner"),
    "gpt-5\\.6|Sonnet|Opus|Fable|\\[CODER\\]|\\[REVIEW\\]|bypass permissions|MCP startup|weekly \\d",
  );
});

test("getBannerMarkerPattern: unknown name is null, not a crash", () => {
  assert.equal(getBannerMarkerPattern("does-not-exist"), null);
});

test("getEngineModelFamilyPatterns / getEngineAgentMarkerWords: claude carries the family markers that used to be hardcoded in seat-candidate-adapter.mjs / engine-split-rounds.mjs", () => {
  assert.deepEqual(getEngineModelFamilyPatterns("claude"), {
    sonnet: "sonnet",
    opus: "opus",
  });
  assert.deepEqual(getEngineAgentMarkerWords("claude"), [
    "Sonnet",
    "Opus",
    "Haiku",
  ]);
  assert.deepEqual(getEngineAgentMarkerWords("codex"), ["gpt-5.6", "codex"]);
});

test("getEngineAttr: homeDirName/teamDirName/cliHomeFlag are claude-only, null for codex (no silent cross-engine default)", () => {
  assert.equal(getEngineAttr("claude", "homeDirName"), ".claude");
  assert.equal(getEngineAttr("claude", "teamDirName"), ".claude-team");
  assert.equal(getEngineAttr("claude", "cliHomeFlag"), "--claude-home");
  assert.equal(getEngineAttr("codex", "homeDirName"), null);
  assert.equal(getEngineAttr("made-up-engine", "homeDirName"), null);
});

// ---- honesty contract: missing/broken config file, mkdtemp synthetic
// configs driving the real exported loadEngineProfiles (coder-task.md §2
// ⓒ "설정 파일이 없거나 깨졌을 때의 동작 -- 조용한 기본값 금지") ----

test("loadEngineProfiles: a missing config file throws CONFIG_FILE_UNREADABLE, not a silent default", () => {
  withTempConfig(null, (file) => {
    let caught = null;
    try {
      loadEngineProfiles(file);
    } catch (err) {
      caught = err;
    }
    assert.ok(
      caught,
      "expected loadEngineProfiles to throw for a missing file",
    );
    assert.equal(
      caught.reason,
      ENGINE_PROFILE_LOAD_REASON.CONFIG_FILE_UNREADABLE,
    );
  });
});

test("loadEngineProfiles: malformed JSON throws CONFIG_FILE_INVALID_JSON", () => {
  withTempConfig("{ not valid json", (file) => {
    let caught = null;
    try {
      loadEngineProfiles(file);
    } catch (err) {
      caught = err;
    }
    assert.ok(caught);
    assert.equal(
      caught.reason,
      ENGINE_PROFILE_LOAD_REASON.CONFIG_FILE_INVALID_JSON,
    );
  });
});

test("loadEngineProfiles: a well-formed JSON that is not an object throws CONFIG_SCHEMA_INVALID", () => {
  withTempConfig("[1,2,3]", (file) => {
    assert.throws(
      () => loadEngineProfiles(file),
      (err) => err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
    );
  });
});

test("loadEngineProfiles: missing engines/roles keys each throw CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      roles: { CODER: { engine: "x", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  withTempConfig(
    JSON.stringify({ engines: { x: { deliveryMode: "inject" } } }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: a role naming an engine absent from config.engines is CONFIG_SCHEMA_INVALID (no silent cross-reference guess)", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "codex", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: a well-formed synthetic config of the same shape as production loads cleanly end to end", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject"),
        codex: fullEngineBlock("no-inject"),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: {
        CODER: { engine: "claude", model: "m-sonnet", effort: "high" },
      },
    }),
    (file) => {
      const profiles = loadEngineProfiles(file);
      assert.deepEqual(getKnownEngines(profiles).sort(), ["claude", "codex"]);
      assert.deepEqual(getEngineByRole(profiles), { CODER: "claude" });
      assert.equal(getEngineDeliveryMode("codex", profiles), "no-inject");
    },
  );
});

// ---- P2-2/P2-3 honesty contract: deliveryMode closed set + required
// consumed keys (coder-task.md §2 "조용한 기본값 -> 사유 있는 실패") ----

test("loadEngineProfiles: deliveryMode outside the closed {inject, no-inject} set is CONFIG_SCHEMA_INVALID, not silently truthy", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("sideways-inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: a missing homeDirName KEY (not just a falsy value) is CONFIG_SCHEMA_INVALID -- codex's real null value still loads fine", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { homeDirName: undefined }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject", { homeDirName: null }) },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

test("loadEngineProfiles: modelFamilyPatterns must be an object, agentMarkerWords must be an array -- missing either is CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { modelFamilyPatterns: undefined }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { agentMarkerWords: undefined }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: a missing bannerMarkerPatterns object, or one missing a required key, is CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns({
        seatCensusAgentBanner: undefined,
      }),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

// ---- P2-7: PM added to config.roles (live = claude, Opus-family model,
// high -- 관제실 seat-launch-registry.jsonl 최근 PM 행 실측, 2026-11-10) ----

test("getRoleProfile: PM resolves to claude/opus-family/high (added this round, matches live seat-launch-registry)", () => {
  const pm = getRoleProfile("PM");
  assert.ok(pm, "expected config.roles.PM to exist");
  assert.equal(pm.engine, "claude");
  assert.match(pm.model, /opus/i);
  assert.equal(pm.effort, "high");
});

// HYK-153-model-5-6-1: the four worker-seat roles carry the 5.6 model ids,
// and the family did not move (CODER/VERIFY = sonnet, REVIEW/PM = opus).
// Expected values are literals on purpose -- this is the one cell that pins
// the real registry's model strings (the family cells above only match a
// regex). No clock, no env, no fs beyond the repo registry loader.
test("getRoleProfile: registry roles are 5.6 and keep their family (CODER/VERIFY sonnet, REVIEW/PM opus)", () => {
  const expected = {
    CODER: "claude-sonnet-5-6",
    REVIEW: "claude-opus-5-6",
    VERIFY: "claude-sonnet-5-6",
    PM: "claude-opus-5-6",
  };
  for (const [role, model] of Object.entries(expected)) {
    const profile = getRoleProfile(role);
    assert.ok(profile, `expected config.roles.${role} to exist`);
    assert.equal(profile.model, model, `${role} model`);
    assert.equal(profile.engine, "claude", `${role} engine`);
    assert.equal(profile.effort, "high", `${role} effort`);
  }
});

test("getEngineByRole: adding PM does not change CODER/REVIEW/VERIFY's resolved engine (live role resolution unchanged apart from PM)", () => {
  const byRole = getEngineByRole();
  assert.equal(byRole.CODER, "claude");
  assert.equal(byRole.REVIEW, "claude");
  assert.equal(byRole.VERIFY, "claude");
  assert.equal(byRole.PM, "claude");
});

// ---- HYK-153-engine-profile-4 (coder-task.md §2 product_scope ⓘ): close
// the whole "empty config value" family in the one schema-validation place
// -- empty string / blank-only string / empty array element, for every key
// production code actually consumes. Missing-key presence rules above
// (homeDirName/modelFamilyPatterns/agentMarkerWords/bannerMarkerPatterns)
// are unchanged; these tests are about a key being PRESENT but carrying an
// empty or whitespace-only value, which used to load cleanly and only bite
// a consumer later (e.g. seat-candidate-adapter.mjs's
// `CLAUDE_AGENT_MARKERS.some((m) => text.includes(m))` -- an empty-string
// marker makes `text.includes("")` true for every text, so
// agentMarkerWords: [""] silently turned "any seat output" into "this is
// an agent", confirmed by direct probe against this exact config shape
// before this round's fix).

test("loadEngineProfiles: agentMarkerWords containing an empty-string or whitespace-only element is CONFIG_SCHEMA_INVALID -- text.includes('') matches everything, so this must not load silently", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { agentMarkerWords: ["Sonnet", ""] }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /agentMarkerWords\[1\] must be a non-empty string/.test(err.message),
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { agentMarkerWords: ["   "] }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: an empty agentMarkerWords array ([]) still loads fine -- zero markers is safe (text.includes never called), unlike a zero-length element", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { agentMarkerWords: [] }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

test("loadEngineProfiles: a modelFamilyPatterns value that is an empty string or whitespace-only is CONFIG_SCHEMA_INVALID, centrally -- not only when engine-split-rounds.mjs's own consumer-side guard happens to run (B3 review-4 P2-A, converged into this one schema place per coder-task.md §2 product_scope ⓘ)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          modelFamilyPatterns: { sonnet: "sonnet", opus: "" },
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /modelFamilyPatterns\.opus must be a non-empty string/.test(
            err.message,
          ),
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          modelFamilyPatterns: { sonnet: "  " },
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: an empty modelFamilyPatterns object ({}) still loads fine -- codex's real config carries this today, and no consumer presupposes a non-empty object (only presupposes non-empty VALUES for whichever keys are present)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { modelFamilyPatterns: {} }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

test("loadEngineProfiles: homeDirName present but an empty string or whitespace-only is CONFIG_SCHEMA_INVALID -- distinct from the deliberate null codex uses for 'no home dir'", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject", { homeDirName: "" }) },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /homeDirName must be null or a non-empty string/.test(err.message),
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject", { homeDirName: "  " }) },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  // null is still the correct, required way to say "no home dir" (codex).
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject", { homeDirName: null }) },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

test("loadEngineProfiles: previewMarkerPattern, when present, must be a non-empty/non-blank string -- an empty value would silently and permanently never match (matchEngineByPreviewMarkers already guards isNonEmptyString at the call site, but a present-and-empty value should be a reasoned load-time refusal, not a quietly-unreachable engine)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { previewMarkerPattern: "" }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /previewMarkerPattern must be a non-empty string/.test(err.message),
      );
    },
  );
  // absent entirely is still fine -- this key is optional (an engine may
  // legitimately not participate in preview-marker detection).
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

// ---- HYK-153-adapter-registry-1 (piece D): adapterModule schema family ----
// (coder-task.md §2 product_scope ⓘⓘⓘ "적재 층" -- shape-only, no fs check)

test("loadEngineProfiles: a missing adapterModule KEY is CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", { adapterModule: undefined }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /adapterModule is required/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: adapterModule present but empty/whitespace-only is CONFIG_SCHEMA_INVALID -- unlike homeDirName, adapterModule has no 'deliberately none' null escape", () => {
  for (const blank of ["", "   "]) {
    withTempConfig(
      JSON.stringify({
        engines: {
          claude: fullEngineBlock("inject", { adapterModule: blank }),
        },
        bannerMarkerPatterns: fullBannerMarkerPatterns(),
        roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
      }),
      (file) => {
        assert.throws(
          () => loadEngineProfiles(file),
          (err) =>
            err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
            /adapterModule must be a non-empty string/.test(err.message),
        );
      },
    );
  }
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject", { adapterModule: null }) },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      // null is NOT a valid escape for adapterModule (unlike homeDirName) --
      // it still fails the non-blank-string check above.
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: adapterModule containing '..' is CONFIG_SCHEMA_INVALID (naming-pattern violation)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          adapterModule: "scripts/relay/adapters/../orca-adapter.mjs",
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /adapterModule must match/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: an absolute-path adapterModule is CONFIG_SCHEMA_INVALID (naming-pattern violation)", () => {
  for (const abs of [
    "/scripts/relay/adapters/orca-relay-adapter.mjs",
    "C:/scripts/relay/adapters/orca-relay-adapter.mjs",
  ]) {
    withTempConfig(
      JSON.stringify({
        engines: {
          claude: fullEngineBlock("inject", { adapterModule: abs }),
        },
        bannerMarkerPatterns: fullBannerMarkerPatterns(),
        roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
      }),
      (file) => {
        assert.throws(
          () => loadEngineProfiles(file),
          (err) =>
            err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
            /adapterModule must match/.test(err.message),
        );
      },
    );
  }
});

test("loadEngineProfiles: a backslash-separated adapterModule is CONFIG_SCHEMA_INVALID (naming-pattern violation)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          adapterModule: "scripts\\relay\\adapters\\orca-relay-adapter.mjs",
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /adapterModule must match/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: an adapterModule in a subfolder under scripts/relay/adapters/ is CONFIG_SCHEMA_INVALID (naming-pattern violation -- no subfolder allowed)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          adapterModule: "scripts/relay/adapters/nested/orca-relay-adapter.mjs",
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /adapterModule must match/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: an adapterModule whose filename does not end in '-relay-adapter.mjs' is CONFIG_SCHEMA_INVALID (naming-pattern violation)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          adapterModule: "scripts/relay/adapters/orca-adapter.mjs",
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /adapterModule must match/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: a well-formed adapterModule (matches the naming pattern) loads fine -- shape-only check, no filesystem existence check (installed-target shape has no scripts/relay/adapters/ at all, see install-net-closure.test.mjs)", () => {
  withTempConfig(
    JSON.stringify({
      engines: {
        claude: fullEngineBlock("inject", {
          adapterModule:
            "scripts/relay/adapters/does-not-exist-relay-adapter.mjs",
        }),
      },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

test("getEngineAttr: adapterModule round-trips through getEngineAttr like any other engine attribute", () => {
  const profiles = loadEngineProfiles();
  assert.equal(
    getEngineAttr("claude", "adapterModule", profiles),
    "scripts/relay/adapters/orca-relay-adapter.mjs",
  );
  assert.equal(
    getEngineAttr("codex", "adapterModule", profiles),
    "scripts/relay/adapters/orca-relay-adapter.mjs",
  );
});

test("loadEngineProfiles: bannerMarkerPatterns required values that are whitespace-only are CONFIG_SCHEMA_INVALID, not just a length check (closes the gap next to B2's isNonEmptyString)", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns({
        orcaAdapterAgentMarker: "   ",
      }),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

test("loadEngineProfiles: roles.<role>.model/effort that are whitespace-only are CONFIG_SCHEMA_INVALID, not just empty-length (closes the same gap for role fields)", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "   ", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "   " } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID,
      );
    },
  );
});

// ---- P2-2 (coder-task.md §2 product_scope ⓘⓘ): HARNESS_ENGINE_PROFILES_PATH
// self-report -- the loaded result object always carries the path actually
// used, so a caller reading a non-default (injected) config has one place
// to see that fact without re-deriving it from the env var itself.

test("loadEngineProfiles: the returned object carries configPathUsed -- the exact path argument it loaded (default or injected)", () => {
  assert.equal(
    loadEngineProfiles().configPathUsed,
    DEFAULT_ENGINE_PROFILES_PATH,
  );
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.equal(loadEngineProfiles(file).configPathUsed, file);
    },
  );
});

// ---- C-1 (HYK-153-fake-engine-1, coder-task.md §2 product_scope, piece C
// 설계 §(e)): a blank-string OBJECT KEY in "engines"/"roles" -- a 5th,
// distinct category from every per-field blank-VALUE check above (B4 left
// this one out on purpose, CODER-r6.md:44). ----

test("loadEngineProfiles: engines[''] (a blank-string engine key) is CONFIG_SCHEMA_INVALID -- distinct from any per-field blank value", () => {
  withTempConfig(
    JSON.stringify({
      engines: { "": fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /"engines" has a blank\/whitespace-only key/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: engines['   '] (whitespace-only engine key) is CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      engines: { "   ": fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "   ", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /"engines" has a blank\/whitespace-only key/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: roles[''] (a blank-string role key) is CONFIG_SCHEMA_INVALID", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { "": { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.throws(
        () => loadEngineProfiles(file),
        (err) =>
          err.reason === ENGINE_PROFILE_LOAD_REASON.CONFIG_SCHEMA_INVALID &&
          /"roles" has a blank\/whitespace-only key/.test(err.message),
      );
    },
  );
});

test("loadEngineProfiles: a non-blank engines/roles key with the SAME engine name still loads fine -- the blank-key check above has no false positive on ordinary keys", () => {
  withTempConfig(
    JSON.stringify({
      engines: { claude: fullEngineBlock("inject") },
      bannerMarkerPatterns: fullBannerMarkerPatterns(),
      roles: { CODER: { engine: "claude", model: "m", effort: "high" } },
    }),
    (file) => {
      assert.doesNotThrow(() => loadEngineProfiles(file));
    },
  );
});

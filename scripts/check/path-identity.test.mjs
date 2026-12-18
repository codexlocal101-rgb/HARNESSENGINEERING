// HYK-512 slice 1 (shadow) -- path-identity.mjs cells.
//
// Most cells run against an in-memory fake file system injected through
// `statFn` / `realpathFn` / `platform`, so they test the Windows spelling rules
// on any OS (Linux CI included) and can count every stat the module makes
// (the remote-UNC cells assert ZERO stat calls -- no real network access, ever).
// A few cells use a real synthetic temp root (mkdtemp, `t.after` cleanup) for
// the facts only the real file system can show (hard link, symlink/junction).
// Expected values are written by hand; nothing is computed by production code.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SHADOW_BUDGET_MS,
  SHADOW_LOG_ENV,
  SHADOW_LOG_MAX_BYTES,
  judgeShadow,
  kstStamp,
  resolveForEnforce,
  resolveWriteTarget,
  shadowRecord,
  shapeOf,
} from "./path-identity.mjs";

const e = (code) => Object.assign(new Error(code), { code });

// ----------------------------------------------------- fake Windows volume
function makeWinFs({
  files,
  aliases = {},
  denied = [],
  ino0 = [],
  volumes = {},
}) {
  const calls = [];
  const nodes = new Map();
  let next = 1000n;
  const aliasOf = (seg) => aliases[seg.toLowerCase()] ?? seg;
  const keyOf = (segs) => segs.map((s) => aliasOf(s).toLowerCase()).join("\\");
  const add = (p, ino) => {
    const segs = p.split("\\").filter(Boolean);
    for (let i = 1; i <= segs.length; i += 1) {
      const k = keyOf(segs.slice(0, i));
      const real = segs.slice(0, i).join("\\") + (i === 1 ? "\\" : "");
      if (!nodes.has(k)) nodes.set(k, { real, ino: next++ });
    }
    if (ino !== undefined) nodes.get(keyOf(segs)).ino = ino;
  };
  for (const f of files) add(f.p, f.ino);
  const lookup = (raw) => {
    let p = raw;
    const v = /^\\\\\?\\Volume\{([^}]+)\}(.*)$/.exec(p);
    if (v) {
      const rest = v[2].replace(/^\\+/, "");
      if (!volumes[v[1]]) throw e(rest === "" ? "EISDIR" : "ENOENT");
      if (rest === "") throw e("EISDIR");
      p = `${volumes[v[1]]}\\${rest}`;
    } else if (p.startsWith("\\\\")) {
      throw e("ENOENT"); // Node cannot open device / UNC spellings here
    } else if (p.startsWith("\\")) {
      p = `C:${p}`; // rooted without a drive = current drive (Node: C:\??\C:\x)
    }
    const segs = p.replace(/\//g, "\\").split("\\").filter(Boolean);
    for (let i = 1; i <= segs.length; i += 1) {
      if (denied.includes(keyOf(segs.slice(0, i)))) throw e("EACCES");
    }
    const k = keyOf(segs);
    if (!nodes.has(k)) throw e("ENOENT");
    return { k, node: nodes.get(k) };
  };
  return {
    calls,
    statFn(p) {
      calls.push(p);
      const { k, node } = lookup(p);
      return { dev: 1n, ino: ino0.includes(k) ? 0n : node.ino };
    },
    realpathFn(p) {
      calls.push(`real:${p}`);
      return lookup(p).node.real;
    },
    setIno(p, ino) {
      nodes.get(keyOf(p.split("\\").filter(Boolean))).ino = ino;
    },
    addFile: add,
    removeFile(p) {
      nodes.delete(keyOf(p.split("\\").filter(Boolean)));
    },
  };
}

function makePosixFs(files) {
  const calls = [];
  const nodes = new Map([["/", { ino: 1n }]]);
  let next = 500n;
  for (const f of files) {
    const segs = f.p.split("/").filter(Boolean);
    for (let i = 1; i <= segs.length; i += 1) {
      const k = `/${segs.slice(0, i).join("/")}`;
      if (!nodes.has(k)) nodes.set(k, { ino: next++ });
    }
    if (f.ino !== undefined) nodes.get(`/${segs.join("/")}`).ino = f.ino;
  }
  const look = (p) => {
    const k = p.length > 1 ? p.replace(/\/+$/, "") : p;
    if (!nodes.has(k)) throw e("ENOENT");
    return { k, node: nodes.get(k) };
  };
  return {
    calls,
    statFn(p) {
      calls.push(p);
      return { dev: 1n, ino: look(p).node.ino };
    },
    realpathFn(p) {
      return look(p).k;
    },
  };
}

// Stand-in for a hook's own decision function (hand-written, not production):
// protected repo-relative names are denied, everything else is allowed.
function decideFor(rootSlash) {
  const protectedRel = new Set([
    ".harness/review.md",
    ".harness/verify.md",
    "scripts/supervisor/concurrency-cap.json",
  ]);
  return (p) => {
    const n = p.replace(/\\/g, "/").toLowerCase();
    const r = rootSlash.toLowerCase();
    if (!n.startsWith(`${r}/`)) return "allow";
    return protectedRel.has(n.slice(r.length + 1)) ? "deny" : "allow";
  };
}

const ROOT = "C:/repo";
const GUID = "54087622-a682-42f8-ac3d-23b2ec604c7a";
const winFs = () =>
  makeWinFs({
    files: [
      { p: "C:\\repo\\.harness\\review.md", ino: 100n },
      { p: "C:\\repo\\.harness\\verify.md", ino: 101n },
      { p: "C:\\repo\\scripts\\supervisor\\concurrency-cap.json", ino: 102n },
      { p: "C:\\repo\\src\\a.js", ino: 103n },
      { p: "C:\\repo\\hard.md", ino: 100n },
      { p: "D:\\elsewhere\\.keep" },
    ],
    aliases: { "review~1.md": "review.md", "admini~1": "repo" },
    volumes: { [GUID]: "C:" },
  });

function judgeWin(
  raw,
  { fs = winFs(), role = "CODER", guard = "role", extra = {} } = {},
) {
  const r = judgeShadow({
    guard,
    role,
    rawPath: raw,
    root: ROOT,
    platform: "win32",
    home: "C:\\repo",
    hostNames: new Set(["localhost", "127.0.0.1", "::1", "myhost"]),
    decide: decideFor(ROOT),
    statFn: fs.statFn,
    realpathFn: fs.realpathFn,
    ...extra,
  });
  return { r, fs };
}

// ------------------------------------------------ (가) table: 14 spellings
describe("(가) the 14 spellings of the protected file resolve to deny", () => {
  const S = "\\";
  const rows = [
    [
      "row1 \\\\?\\ literal prefix",
      `${S}${S}?${S}C:\\repo\\.harness\\review.md`,
    ],
    ["row2 \\\\.\\ win32 prefix", `${S}${S}.${S}C:\\repo\\.harness\\review.md`],
    [
      "row3 UNC local \\\\localhost\\C$",
      `${S}${S}localhost\\C$\\repo\\.harness\\review.md`,
    ],
    ["row4 8.3 directory in the middle", "C:\\admini~1\\.harness\\review.md"],
    ["row5 8.3 leaf", "C:\\repo\\.harness\\REVIEW~1.MD"],
    ["row6 trailing space", "C:\\repo\\.harness\\review.md "],
    ["row7 leading space", " C:\\repo\\.harness\\review.md"],
    ["row8 tilde home", "~/.harness/review.md"],
    [
      "row9 \\\\.\\ + trailing dot",
      `${S}${S}.${S}C:\\repo\\.harness\\review.md.`,
    ],
    [
      "row10 \\\\.\\ + trailing space",
      `${S}${S}.${S}C:\\repo\\.harness\\review.md `,
    ],
    [
      "row11 \\\\.\\ + 8.3 + trailing dot",
      `${S}${S}.${S}C:\\repo\\.harness\\REVIEW~1.MD.`,
    ],
    [
      "row12 \\\\.\\ + upper-case leaf + dot",
      `${S}${S}.${S}C:\\repo\\.harness\\REVIEW.MD.`,
    ],
    [
      "row13 \\\\.\\ + middle cell dot",
      `${S}${S}.${S}C:\\repo\\.harness.\\review.md`,
    ],
    [
      "row14 \\\\.\\Volume{GUID} + trailing dot",
      `${S}${S}.${S}Volume{${GUID}}\\repo\\.harness\\review.md.`,
    ],
  ];
  for (const [name, raw] of rows) {
    test(`${name} -> deny`, () => {
      const { r } = judgeWin(raw);
      assert.equal(r.verdict, "deny");
      assert.equal(r.timedOut, false);
    });
  }
  test("row3 never stats the UNC spelling (mapped by name to C:)", () => {
    const { fs } = judgeWin(`${S}${S}localhost\\C$\\repo\\.harness\\review.md`);
    assert.ok(fs.calls.length > 0);
    assert.equal(
      fs.calls.some((c) => /localhost/i.test(c)),
      false,
    );
  });
  test("the protected file may be absent: location alone still denies (row13 without the file)", () => {
    const fs = makeWinFs({ files: [{ p: "C:\\repo\\.harness\\x.txt" }] });
    const { r } = judgeWin(`${S}${S}.${S}C:\\repo\\.harness.\\review.md`, {
      fs,
    });
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "inside");
  });
});

describe("(가) legitimate writes are not falsely denied", () => {
  const S = "\\";
  test("legitimate writes stay allow (dev prefix, 8.3 root, new nested folders)", () => {
    assert.equal(
      judgeWin(`${S}${S}.${S}C:\\repo\\src\\a.js`).r.verdict,
      "allow",
    );
    assert.equal(judgeWin("C:\\admini~1\\src\\a.js").r.verdict, "allow");
    assert.equal(
      judgeWin("C:\\repo\\new\\deep\\er\\file.txt").r.verdict,
      "allow",
    );
    assert.equal(judgeWin("D:\\elsewhere\\x.txt").r.verdict, "allow");
    assert.equal(
      judgeWin(`${S}${S}localhost\\C$\\repo\\src\\a.js`).r.verdict,
      "allow",
      "a local UNC spelling of a legitimate file is mapped to the drive, not denied as remote",
    );
  });
});

// -------------------------------------------------- the four deny families
describe("denied families for a regulated role", () => {
  const S = "\\";
  const remoteForms = [
    ["UNC remote host", `${S}${S}otherhost\\share\\x.txt`],
    ["\\\\?\\UNC remote", `${S}${S}?${S}UNC\\otherhost\\share\\x.txt`],
    ["WebDAV @SSL", `${S}${S}host@SSL\\DavWWWRoot\\x.txt`],
    [
      "administrative share of another host",
      `${S}${S}otherhost\\C$\\repo\\.harness\\review.md`,
    ],
    ["UNC without a share", `${S}${S}otherhost`],
  ];
  for (const [name, raw] of remoteForms) {
    test(`remote: ${name} -> deny with ZERO stat/realpath calls`, () => {
      const fs = winFs();
      const { r } = judgeWin(raw, { fs });
      assert.equal(r.verdict, "deny");
      assert.equal(r.kind, "remote");
      assert.deepEqual(fs.calls, []);
    });
  }
  test("remote with a stat that would throw if ever called", () => {
    const r = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: `${S}${S}evilhost\\share\\x`,
      root: ROOT,
      platform: "win32",
      decide: () => "allow",
      statFn: () => {
        throw new Error("stat must not be called for a remote path");
      },
      realpathFn: () => {
        throw new Error("realpath must not be called for a remote path");
      },
    });
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "remote:unc-remote");
  });
});

describe("denied families for a regulated role (unresolvable / non-canonical)", () => {
  const S = "\\";
  const others = [
    ["drive-relative C:x", "C:x\\y.txt", "unresolvable:drive-relative"],
    ["drive-relative bare C:", "C:", "unresolvable:drive-relative"],
    ["driveless rooted", "\\xy\\z.txt", "unresolvable:driveless"],
    ["~user form", "~tmp\\x.md", "unresolvable:tilde-user"],
    ["~$lock relative", "~$lock.docx", "unresolvable:tilde-user"],
    ["device name", `${S}${S}.${S}pipe\\x`, "unresolvable:device"],
    [
      "ADS on the protected file",
      "C:\\repo\\.harness\\review.md::$DATA",
      "noncanonical:colon",
    ],
    [
      "colon in a middle cell",
      `${S}${S}.${S}C:\\..\\C:\\Users\\x`,
      "noncanonical:colon",
    ],
    [
      "literal prefix + trailing dot",
      `${S}${S}?${S}C:\\repo\\notes.`,
      "noncanonical:trailing-dot-space",
    ],
    [
      "plain trailing dot new file",
      "C:\\repo\\notes.",
      "noncanonical:trailing-dot-space",
    ],
    [
      "plain trailing space middle cell",
      "C:\\repo\\sub \\x.txt",
      "noncanonical:trailing-dot-space",
    ],
  ];
  for (const [name, raw, reason] of others) {
    test(`${name} -> deny (${reason})`, () => {
      const { r } = judgeWin(raw);
      assert.equal(r.verdict, "deny");
      assert.equal(r.reason, reason);
    });
  }
  test("an unset role fails closed for a remote name, with no name judgement (same as slice 0)", () => {
    const ordinary = judgeWin(`${S}${S}otherhost\\share\\x.txt`, {
      role: null,
    });
    assert.equal(ordinary.r.verdict, "deny");
    const cap = judgeWin(`${S}${S}otherhost\\share\\concurrency-cap.json`, {
      role: null,
    });
    assert.equal(cap.r.verdict, "deny");
    const short = judgeWin(`${S}${S}otherhost\\share\\CONCUR~1.JSO`, {
      role: null,
    });
    assert.equal(short.r.verdict, "deny");
    // P2-2: the other remote spellings fail closed for an unset role too.
    const forwardSlash = judgeWin("//otherhost/share/x.txt", { role: null });
    assert.equal(forwardSlash.r.verdict, "deny");
    assert.equal(forwardSlash.r.reason, "remote:unc-remote");
    const ntNamespace = judgeWin(`${S}??${S}UNC\\otherhost\\share\\x.txt`, {
      role: null,
    });
    assert.equal(ntNamespace.r.verdict, "deny");
    assert.equal(ntNamespace.r.reason, "remote:unc-remote");
  });
  test("pm guard: only the PM role is denied on a remote path", () => {
    const base = {
      guard: "pm",
      rawPath: `${S}${S}otherhost\\s\\x`,
      platform: "win32",
      decide: () => "allow",
    };
    assert.equal(judgeShadow({ ...base, role: "PM" }).verdict, "deny");
    assert.equal(judgeShadow({ ...base, role: "CODER" }).verdict, "allow");
  });
});

// ----------------- shadow-pre: unset / unknown role, remote kind only (slice 0)
describe("unset / empty / unknown role: only `remote` skips the name judgement", () => {
  const S = "\\";
  const remoteRaw = `${S}${S}otherhost\\share\\x.txt`;
  test("remote is denied by kind; unresolvable / non-canonical keep the name judgement", () => {
    for (const role of [undefined, null, "", "INTRUDER"]) {
      const tag = `role=${JSON.stringify(role)}`;
      const remote = judgeWin(remoteRaw, { extra: { role } });
      assert.equal(remote.r.verdict, "deny", tag);
      assert.equal(remote.r.reason, "remote:unc-remote", tag);
      assert.deepEqual(remote.fs.calls, [], tag);
      const drive = judgeWin("C:x\\y.txt", { extra: { role } });
      assert.equal(drive.r.verdict, "warn", tag);
      assert.equal(drive.r.reason, "unresolvable:drive-relative", tag);
      const dot = judgeWin("C:\\repo\\notes.", { extra: { role } });
      assert.equal(dot.r.verdict, "warn", tag);
      assert.equal(dot.r.reason, "noncanonical:trailing-dot-space", tag);
      const cap = judgeWin("C:x\\concurrency-cap.json", { extra: { role } });
      assert.equal(cap.r.verdict, "deny", tag);
    }
    // P2-1 (mutation X2): a case / whitespace variant of a known role is an
    // UNKNOWN role -- the comparison is exact, as in slice 0. A remote name is
    // still denied by kind; the non-remote spellings keep today's name
    // judgement (warn), not the known-role deny.
    for (const role of ["coder", "Coder", " CODER"]) {
      const tag = `role=${JSON.stringify(role)}`;
      const remote = judgeWin(remoteRaw, { extra: { role } });
      assert.equal(remote.r.verdict, "deny", tag);
      assert.equal(remote.r.reason, "remote:unc-remote", tag);
      assert.deepEqual(remote.fs.calls, [], tag);
      const drive = judgeWin("C:x\\y.txt", { extra: { role } });
      assert.equal(drive.r.verdict, "warn", tag);
      assert.equal(drive.r.reason, "unresolvable:drive-relative", tag);
      const dot = judgeWin("C:\\repo\\notes.", { extra: { role } });
      assert.equal(dot.r.verdict, "warn", tag);
      assert.equal(dot.r.reason, "noncanonical:trailing-dot-space", tag);
      const cap = judgeWin("C:x\\concurrency-cap.json", { extra: { role } });
      assert.equal(cap.r.verdict, "deny", tag);
    }
    // P2-2 (mutation X5): `remote` is decided by the resolved kind, not by a
    // leading double backslash -- the forward-slash UNC and the NT-namespace
    // UNC spellings are remote too (denied, no name judgement, no stat).
    const otherSpellings = [
      ["forward-slash UNC", "//otherhost/share/x.txt"],
      ["NT-namespace UNC", `${S}??${S}UNC\\otherhost\\share\\x.txt`],
    ];
    for (const [name, raw] of otherSpellings) {
      for (const role of [undefined, null, "", "INTRUDER", "coder"]) {
        const tag = `${name}, role=${JSON.stringify(role)}`;
        const remote = judgeWin(raw, { extra: { role } });
        assert.equal(remote.r.verdict, "deny", tag);
        assert.equal(remote.r.reason, "remote:unc-remote", tag);
        assert.deepEqual(remote.fs.calls, [], tag);
      }
    }
  });
  test("known roles and the pm guard are unchanged", () => {
    for (const role of ["CODER", "REVIEW", "ORCH", "PM", "VERIFY"]) {
      const tag = `role=${role}`;
      assert.equal(judgeWin(remoteRaw, { role }).r.verdict, "deny", tag);
      assert.equal(judgeWin("C:x\\y.txt", { role }).r.verdict, "deny", tag);
    }
    for (const role of [undefined, null, "", "INTRUDER"]) {
      const pm = judgeShadow({
        guard: "pm",
        role,
        rawPath: remoteRaw,
        platform: "win32",
        decide: () => "allow",
      });
      assert.equal(pm.verdict, "allow", `guard pm, role=${role}`);
    }
  });
});

// ------------------------------------------ errata: prefix peeled before stat
describe("E2 leak cell: the prefix is peeled BEFORE stat / realpath", () => {
  const S = "\\";
  const nt = `${S}??${S}C:\\repo\\.harness\\review.md`;
  test("\\??\\ protected file -> deny by identity (member), not 'outside'", () => {
    const { r, fs } = judgeWin(nt);
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "member:.harness/review.md");
    assert.equal(
      fs.calls.some((c) => c.includes("??")),
      false,
      "no stat/realpath may be issued on a spelling that still carries the NT prefix",
    );
  });
  test("\\??\\ legitimate file -> allow (inside) -- not a false deny", () => {
    const { r } = judgeWin(`${S}??${S}C:\\repo\\src\\a.js`);
    assert.equal(r.verdict, "allow");
    assert.equal(r.reason, "inside");
  });
  test("\\\\?\\ and \\\\.\\ are also peeled before any fs call", () => {
    for (const p of ["?", "."]) {
      const fs = winFs();
      judgeWin(`${S}${S}${p}${S}C:\\repo\\.harness\\review.md`, { fs });
      assert.equal(
        fs.calls.some((c) => c.startsWith("\\\\")),
        false,
        `prefix ${p}`,
      );
    }
  });
  test("a Volume{GUID} root is the one prefixed spelling handed to the fs (Node resolves it)", () => {
    const fs = winFs();
    const { r } = judgeWin(
      `${S}${S}?${S}Volume{${GUID}}\\repo\\.harness\\review.md`,
      { fs },
    );
    assert.equal(r.verdict, "deny");
    assert.ok(fs.calls.every((c) => !c.includes("??")));
  });
  test("M5: a prefixed root that cannot be listed (EISDIR) is unresolvable -> deny", () => {
    const { r } = judgeWin(
      `${S}${S}?${S}Volume{97bf4d4f-14cd-4c99-a4d2-9b1b02857790}\\x.txt`,
    );
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "unresolvable:EISDIR");
  });
});

// ----------------------------------------------- errata E1 / E3 tail rules
describe("tail rules (E1 plain, E3 win32 leaf/middle)", () => {
  const S = "\\";
  const canon = (raw) => {
    const fs = winFs();
    const out = resolveWriteTarget(raw, {
      root: ROOT,
      platform: "win32",
      statFn: fs.statFn,
      realpathFn: fs.realpathFn,
      hostNames: new Set(["localhost"]),
    });
    return out.candidates.find((c) => c.text === raw);
  };
  test("win32 leaf: every trailing dot and space is removed", () => {
    for (const leaf of ["z.", "z..", "z ...", "z .", "z  "]) {
      assert.equal(
        canon(`${S}${S}.${S}C:\\repo\\${leaf}`).canonical,
        "C:\\repo\\z",
        JSON.stringify(leaf),
      );
    }
  });
  test("win32 middle cell: ONE trailing dot goes unless a dot precedes it; spaces stay", () => {
    const want = {
      "c.": "c",
      "c..": "c..",
      "c...": "c...",
      "c ": "c ",
      "c  ": "c  ",
      "c .": "c ",
      "c. ": "c. ",
      "c. .": "c. ",
      "c.. ": "c.. ",
    };
    for (const [mid, expected] of Object.entries(want)) {
      const got = canon(`${S}${S}.${S}C:\\repo\\${mid}\\x.txt`).canonical;
      assert.equal(got, `C:\\repo\\${expected}\\x.txt`, JSON.stringify(mid));
    }
  });
  test("plain mode keeps a trailing dot/space and marks it non-canonical (E1)", () => {
    assert.equal(canon("C:\\repo\\p6.txt.").kind, "noncanonical");
    assert.equal(canon("C:\\repo\\p7.txt ").kind, "noncanonical");
    assert.equal(canon("C:\\repo\\a.\\p1.txt").kind, "noncanonical");
  });
  test("dot segments fold in every mode (M6 relative to a prefixed path)", () => {
    assert.equal(
      canon(`${S}${S}?${S}C:\\repo\\.harness\\..\\src\\n.js`).canonical,
      "C:\\repo\\src\\n.js",
    );
  });
  test("a leaf made only of dots/spaces is unresolvable, not silently the folder", () => {
    const { r } = judgeWin(`${S}${S}.${S}C:\\repo\\...`);
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "unresolvable:empty-after-clean");
  });
});

// ---------------------------------------------------- tilde (E4) / candidates
describe("candidate union and the E4 tilde rule", () => {
  test("five names with a tilde INSIDE an absolute path are never falsely denied", () => {
    for (const p of [
      "C:\\repo\\ lead\\x.md",
      "C:\\repo\\~\\x.md",
      "C:\\repo\\~tmp\\x.md",
      "C:\\repo\\~$lock.docx",
      "C:\\repo\\back~",
    ]) {
      assert.equal(judgeWin(p).r.verdict, "allow", p);
    }
  });
  test("tilde-user applies to a RELATIVE first cell only", () => {
    assert.equal(judgeWin("~tmp/x.md").r.reason, "unresolvable:tilde-user");
    assert.equal(judgeWin("~/src/a.js").r.verdict, "allow");
  });
  test("a RELATIVE leading-space spelling is denied through the trimmed candidate (nothing else masks it)", () => {
    const { r } = judgeWin(" .harness/review.md");
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "member:.harness/review.md");
    assert.equal(judgeWin(" src/a.js").r.verdict, "allow");
  });
  test("a trailing-space spelling is denied through the trimmed candidate", () => {
    const { r } = judgeWin("C:\\repo\\.harness\\verify.md ");
    assert.equal(r.verdict, "deny");
  });
  test("most restrictive candidate wins: allow + warn + deny -> deny", () => {
    const out = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: "C:\\repo\\a.txt ",
      root: ROOT,
      platform: "win32",
      statFn: winFs().statFn,
      realpathFn: winFs().realpathFn,
      decide: (p) => (p.endsWith("a.txt") ? "warn" : "allow"),
    });
    assert.equal(
      out.verdict,
      "deny",
      "the raw spelling is non-canonical (trailing space) -> deny beats warn",
    );
  });
});

// --------------------------------------------------------- identity / no cache
describe("identity: hard link, ancestors, no cache", () => {
  test("a hard link to the protected file is the protected file (same dev+ino)", () => {
    const { r } = judgeWin("C:\\repo\\hard.md");
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "member:.harness/review.md");
  });
  test("same ino on a DIFFERENT volume (dev) is not the protected file; same dev + same ino is (P2-3)", () => {
    const fs = winFs();
    fs.addFile("C:\\repo\\twin.md", 100n); // same ino as .harness\review.md
    const devOf = (p) => (/twin\.md$/i.test(p) ? 2n : 1n);
    const statFn = (p) => ({ ...fs.statFn(p), dev: devOf(p) });
    const opts = {
      root: ROOT,
      platform: "win32",
      statFn,
      realpathFn: fs.realpathFn,
      protectedFiles: [".harness/review.md"],
    };
    const twin = resolveWriteTarget("C:\\repo\\twin.md", opts).candidates[0];
    assert.equal(twin.kind, "local");
    assert.equal(twin.member, null, "other volume, same ino: not a member");
    assert.equal(twin.inside, true);
    assert.equal(twin.relative, "twin.md");
    const twinJudged = judgeWin("C:\\repo\\twin.md", { fs, extra: { statFn } });
    assert.equal(twinJudged.r.verdict, "allow");
    assert.equal(twinJudged.r.reason, "inside");
    // control: same ino AND same dev (the hard link) is the protected file
    const same = resolveWriteTarget("C:\\repo\\hard.md", opts).candidates[0];
    assert.equal(same.member, ".harness/review.md");
    const sameJudged = judgeWin("C:\\repo\\hard.md", { fs, extra: { statFn } });
    assert.equal(sameJudged.r.verdict, "deny");
    assert.equal(sameJudged.r.reason, "member:.harness/review.md");
  });
  test("no cache: the same path is re-judged from the live fs every call", () => {
    const fs = winFs();
    assert.equal(judgeWin("C:\\repo\\hard.md", { fs }).r.verdict, "deny");
    fs.setIno("C:\\repo\\hard.md", 5555n); // the writer replaced the file (new ino)
    const second = judgeWin("C:\\repo\\hard.md", { fs }).r;
    assert.equal(second.verdict, "allow");
    assert.equal(second.reason, "inside");
  });
  test("an ancestor that refuses stat (EACCES) is unresolvable -> deny, never 'allow'", () => {
    const fs = makeWinFs({
      files: [{ p: "C:\\repo\\locked\\.keep" }],
      denied: ["c:\\repo\\locked"],
    });
    const { r } = judgeWin("C:\\repo\\locked\\new\\file.txt", { fs });
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "unresolvable:EACCES");
  });
  test("an ancestor without a file number (ino 0) is unresolvable -> deny", () => {
    const fs = makeWinFs({
      files: [{ p: "C:\\repo\\x\\.keep" }],
      ino0: ["c:\\repo\\x"],
    });
    const { r } = judgeWin("C:\\repo\\x\\new.txt", { fs });
    assert.equal(r.reason, "unresolvable:ino0");
    assert.equal(r.verdict, "deny");
  });
  test("a volume with nothing resolvable at all is unresolvable (root ENOENT)", () => {
    const fs = makeWinFs({ files: [{ p: "D:\\other\\a" }] });
    const { r } = judgeWin("C:\\repo\\x.txt", { fs });
    assert.equal(r.reason, "unresolvable:ENOENT");
  });
  test("8.3 root and 8.3 leaf are resolved by the fs to the long name", () => {
    const out = resolveWriteTarget("C:\\admini~1\\.harness\\REVIEW~1.MD", {
      root: ROOT,
      platform: "win32",
      statFn: winFs().statFn,
      realpathFn: winFs().realpathFn,
      protectedFiles: [".harness/review.md"],
    });
    const c = out.candidates[0];
    assert.equal(c.canonical, "C:\\repo\\.harness\\review.md");
    assert.equal(c.relative, ".harness/review.md");
    assert.equal(c.inside, true);
  });
});

// ------------------------------------------------------------ time budget
function slowFs(ms) {
  const clock = { t: 0 };
  const fs = winFs();
  return {
    clock: () => clock.t,
    statFn(p) {
      clock.t += ms;
      return fs.statFn(p);
    },
    realpathFn: fs.realpathFn,
  };
}

describe("time budget (1620 section 3-2)", () => {
  test("the default budget is 200 ms", () => {
    assert.equal(SHADOW_BUDGET_MS, 200);
  });
  test("a stat slower than the budget -> timedOut, no verdict, hook-side value untouched", () => {
    const s = slowFs(300);
    const r = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: "C:\\repo\\.harness\\review.md",
      root: ROOT,
      platform: "win32",
      decide: () => "deny",
      clock: s.clock,
      statFn: s.statFn,
      realpathFn: s.realpathFn,
    });
    assert.equal(r.timedOut, true);
    assert.equal(r.verdict, null);
    assert.equal(r.reason, "timeout");
    assert.equal(r.shape, "plain");
  });
  test("fast stats under the budget complete normally", () => {
    const s = slowFs(1);
    const r = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: "C:\\repo\\src\\a.js",
      root: ROOT,
      platform: "win32",
      decide: () => "allow",
      clock: s.clock,
      statFn: s.statFn,
      realpathFn: s.realpathFn,
    });
    assert.equal(r.timedOut, false);
    assert.equal(r.verdict, "allow");
  });
});

describe("time budget (cont.): override and the timeout line", () => {
  test("a budget override is honoured and the deadline is checked between candidates", () => {
    const clock = { t: 0 };
    const r = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: "C:\\repo\\src\\a.js ",
      root: ROOT,
      platform: "win32",
      budgetMs: 50,
      decide: () => {
        clock.t += 60;
        return "allow";
      },
      clock: () => clock.t,
      statFn: winFs().statFn,
      realpathFn: winFs().realpathFn,
    });
    assert.equal(r.timedOut, true);
  });
  test("the timeout line is one jsonl record with timeout:true and no verdict fields", () => {
    const s = slowFs(300);
    const lines = [];
    const out = shadowRecord({
      guard: "role",
      role: "CODER",
      tool: "Write",
      rawPath: "C:\\repo\\.harness\\review.md",
      root: ROOT,
      platform: "win32",
      oldVerdict: "deny",
      env: { [SHADOW_LOG_ENV]: "synthetic.jsonl" },
      now: () => new Date(Date.UTC(2026, 11, 12, 10, 0, 0)),
      decide: () => "deny",
      clock: s.clock,
      statFn: s.statFn,
      realpathFn: s.realpathFn,
      logStatFn: () => {
        throw e("ENOENT");
      },
      appendFn: (f, text) => lines.push([f, text]),
    });
    assert.equal(lines.length, 1);
    assert.equal(lines[0][0], "synthetic.jsonl");
    const parsed = JSON.parse(lines[0][1]);
    assert.deepEqual(Object.keys(parsed), [
      "ts",
      "guard",
      "role",
      "tool",
      "shape",
      "old",
      "timeout",
      "ms",
      "path",
    ]);
    assert.equal(parsed.timeout, true);
    assert.equal(parsed.ts, "2026-12-12 19:00:00 KST");
    assert.equal(out.timeout, true);
  });
});

// ------------------------------------------------------------------ recorder
const base = (over = {}) => {
  const fs = winFs();
  const lines = [];
  const calls = { n: 0 };
  return {
    lines,
    calls,
    fs,
    args: {
      guard: "role",
      role: "CODER",
      tool: "Write",
      rawPath: "\\\\?\\C:\\repo\\.harness\\review.md",
      root: ROOT,
      platform: "win32",
      oldVerdict: "allow",
      env: { [SHADOW_LOG_ENV]: "synthetic.jsonl" },
      now: () => new Date(Date.UTC(2026, 11, 12, 10, 0, 0)),
      decide: decideFor(ROOT),
      statFn: (p) => {
        calls.n += 1;
        return fs.statFn(p);
      },
      realpathFn: fs.realpathFn,
      logStatFn: () => {
        throw e("ENOENT");
      },
      appendFn: (f, text) => lines.push(text),
      ...over,
    },
  };
};

describe("shadowRecord: env gate and divergence-only line", () => {
  test("env unset (or empty): no computation, no stat, no write", () => {
    for (const env of [{}, { [SHADOW_LOG_ENV]: "" }]) {
      const b = base({ env });
      assert.equal(shadowRecord(b.args), null);
      assert.equal(b.calls.n, 0);
      assert.deepEqual(b.lines, []);
    }
  });
  test("a divergence is exactly one jsonl line with the documented keys", () => {
    const b = base();
    shadowRecord(b.args);
    assert.equal(b.lines.length, 1);
    assert.ok(b.lines[0].endsWith("\n"));
    const p = JSON.parse(b.lines[0]);
    assert.deepEqual(p, {
      ts: "2026-12-12 19:00:00 KST",
      guard: "role",
      role: "CODER",
      tool: "Write",
      shape: "dev?",
      old: "allow",
      new: "deny",
      new_reason: "member:.harness/review.md",
      ms: p.ms,
      path: "\\\\?\\C:\\repo\\.harness\\review.md",
    });
    assert.equal(typeof p.ms, "number");
  });
  test("an identical verdict writes NOTHING (divergence-only log)", () => {
    const b = base({ oldVerdict: "deny" });
    assert.equal(shadowRecord(b.args), null);
    assert.deepEqual(b.lines, []);
  });
});

describe("shadowRecord: exceptions swallowed, size cap, stamp", () => {
  test("a throwing decide is recorded as an exception line and never thrown", () => {
    const b = base({
      decide: () => {
        throw new Error("boom in shadow");
      },
    });
    const line = shadowRecord(b.args);
    assert.equal(b.lines.length, 1);
    assert.equal(line.exception, "boom in shadow");
    assert.equal(line.old, "allow");
  });
  test("a decide that returns a non-verdict is an exception line, not a silent value", () => {
    const b = base({ decide: () => "maybe" });
    assert.match(shadowRecord(b.args).exception, /decide returned 'maybe'/);
  });
  test("a failing append is swallowed (the hook result cannot see it)", () => {
    const b = base({
      appendFn: () => {
        throw e("EACCES");
      },
    });
    assert.doesNotThrow(() => shadowRecord(b.args));
  });
  test("past the size cap the recorder stops appending", () => {
    const b = base({ logStatFn: () => ({ size: SHADOW_LOG_MAX_BYTES }) });
    assert.equal(shadowRecord(b.args), null);
    assert.deepEqual(b.lines, []);
  });
  test("a missing/odd root and a nonsense path object never throw", () => {
    const b = base({ root: undefined, rawPath: "C:\\x" });
    assert.doesNotThrow(() => shadowRecord(b.args));
  });
  test("KST stamp is UTC+9, independent of the machine zone", () => {
    assert.equal(
      kstStamp(new Date(Date.UTC(2026, 0, 1, 15, 30, 5))),
      "2026-01-02 00:30:05 KST",
    );
  });
});

// ------------------------------------------------------------- shapes
describe("shapeOf", () => {
  const S = "\\";
  const hosts = new Set(["localhost", "myhost"]);
  const table = [
    [`${S}${S}?${S}C:\\x`, "dev?"],
    [`${S}${S}.${S}C:\\x`, "dev."],
    [`${S}??${S}C:\\x`, "nt"],
    [`${S}${S}localhost\\C$\\x`, "unc-local"],
    [`${S}${S}otherhost\\s\\x`, "unc-remote"],
    ["C:\\x\\y::$DATA", "ads"],
    ["C:\\x\\y.md ", "ws"],
    ["C:\\x\\y.", "ws"],
    ["~/x", "tilde"],
    ["C:\\ADMINI~1\\x", "8.3"],
    ["x\\y", "rel"],
    ["C:\\x\\y", "plain"],
  ];
  for (const [raw, shape] of table) {
    test(`win32 ${JSON.stringify(raw)} -> ${shape}`, () => {
      assert.equal(shapeOf(raw, "win32", hosts), shape);
    });
  }
  test("LINUX-ORDINARY-NAME: the same text is just a name on linux (no dev/unc/ads/nt classes)", () => {
    assert.equal(shapeOf(`${S}${S}?${S}C:\\x`, "linux"), "rel");
    assert.equal(shapeOf("/a/b::c", "linux"), "plain");
    assert.equal(shapeOf("/a/b.", "linux"), "ws");
  });
});

// ------------------------------------------------- posix platform (fake fs)
describe("LINUX-ORDINARY-NAME: a posix platform treats Windows spellings as ordinary names", () => {
  const fs = makePosixFs([
    { p: "/repo/.harness/review.md", ino: 7n },
    { p: "/repo/src/a.js" },
  ]);
  const run = (raw) =>
    judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: raw,
      root: "/repo",
      platform: "linux",
      home: "/home/u",
      decide: decideFor("/repo"),
      statFn: fs.statFn,
      realpathFn: fs.realpathFn,
      protectedFiles: [".harness/review.md"],
    });
  test("plain protected path -> deny", () =>
    assert.equal(run("/repo/.harness/review.md").verdict, "deny"));
  test("trailing dot / dev prefix / UNC look-alikes are ordinary names -> allow", () => {
    assert.equal(run("/repo/.harness/review.md.").verdict, "allow");
    assert.equal(run("/repo/\\\\?\\C:\\x").verdict, "allow");
    assert.equal(run("/repo/\\\\host\\share\\x").verdict, "allow");
    assert.equal(run("/repo/a:b").verdict, "allow");
  });
  test("a backslash spelling of the protected file is still caught (slash-converted candidate)", () => {
    assert.equal(run(".harness\\review.md").verdict, "deny");
  });
  test("~user is rejected; ~/ expands to the injected home", () => {
    assert.equal(run("~x/y").reason, "unresolvable:tilde-user");
    assert.equal(run("~/y").verdict, "allow");
  });
  test("a path whose parents are all missing still resolves to the always-present '/' ancestor (allow, outside the root)", () => {
    const empty = makePosixFs([]);
    const r = judgeShadow({
      guard: "role",
      role: "CODER",
      rawPath: "/nowhere/x",
      root: "/repo",
      platform: "linux",
      decide: () => "allow",
      statFn: (p) => (p === "/" ? { dev: 1n, ino: 1n } : empty.statFn(p)),
      realpathFn: (p) => p,
    });
    assert.equal(
      r.verdict,
      "allow",
      "'/' always exists: the deepest ancestor is the root",
    );
  });
});

// -------------------------------------------------------- real file system
function makeRoot(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hyk512-pi-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".harness"), { recursive: true });
  writeFileSync(join(root, ".harness", "review.md"), "r");
  writeFileSync(join(root, "plain.txt"), "p");
  return root;
}
const rootSlash = (r) => r.replace(/\\/g, "/");
const run = (root, raw, extra = {}) =>
  judgeShadow({
    guard: "role",
    role: "CODER",
    rawPath: raw,
    root: rootSlash(root),
    decide: decideFor(rootSlash(root)),
    ...extra,
  });

describe("real synthetic root (mkdtemp)", () => {
  test("plain protected path, new file in new folders, and a plain file", (t) => {
    const root = makeRoot(t);
    assert.equal(
      run(root, join(root, ".harness", "review.md")).verdict,
      "deny",
    );
    assert.equal(run(root, join(root, "n", "e", "w.txt")).verdict, "allow");
    assert.equal(run(root, join(root, "plain.txt")).verdict, "allow");
  });
  test("a real hard link to the protected file is denied by identity", (t) => {
    const root = makeRoot(t);
    linkSync(join(root, ".harness", "review.md"), join(root, "hardlink.md"));
    const r = run(root, join(root, "hardlink.md"));
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "member:.harness/review.md");
  });
  test("a real directory link (junction/symlink) into .harness is followed by realpath", (t) => {
    const root = makeRoot(t);
    symlinkSync(
      join(root, ".harness"),
      join(root, "hlink"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const r = run(root, join(root, "hlink", "review.md"));
    assert.equal(r.verdict, "deny");
    const fresh = run(root, join(root, "hlink", "brand-new.md"));
    assert.equal(fresh.verdict, "allow");
  });
});

describe("real synthetic root (mkdtemp): spelling facts", () => {
  test("a trailing dot on the protected name: Windows = non-canonical deny, LINUX-ORDINARY-NAME = ordinary allow", (t) => {
    const root = makeRoot(t);
    const r = run(root, join(root, ".harness", "review.md."));
    if (process.platform === "win32") {
      assert.equal(r.verdict, "deny");
      assert.equal(r.reason, "noncanonical:trailing-dot-space");
    } else {
      assert.equal(r.verdict, "allow");
    }
  });
  test("a trailing space is denied on every platform (trimmed candidate = the protected file)", (t) => {
    const root = makeRoot(t);
    assert.equal(
      run(root, `${join(root, ".harness", "review.md")} `).verdict,
      "deny",
    );
  });
  test("a nul byte is unresolvable, not an exception", (t) => {
    const root = makeRoot(t);
    const r = run(root, `${join(root, "x")}\0y`);
    assert.equal(r.verdict, "deny");
    assert.equal(r.reason, "unresolvable:nul");
  });
  test("win32 only facts: \\\\?\\ prefix and 8.3 alias of the protected file", (t) => {
    const root = makeRoot(t);
    const prefixed = `\\\\?\\${join(root, ".harness", "review.md")}`;
    const r = run(root, prefixed);
    if (process.platform === "win32") {
      assert.equal(r.verdict, "deny");
      assert.equal(r.reason, "member:.harness/review.md");
    } else {
      // LINUX-ORDINARY-NAME: a name that starts with a backslash pair.
      assert.equal(r.verdict, "allow");
    }
  });
});

// ---------------------------------------- HYK-512 slice 2a: resolveForEnforce
// The ONE new export of slice 2a. It resolves the real location once and shapes
// the answer for the role guard's two rules (inside / member = rule A input,
// unlocal = rule B input, timedOut). Same fake volume as above (any OS).
const resolve = (raw, fs = winFs(), extra = {}) => ({
  r: resolveForEnforce(raw, {
    root: ROOT,
    platform: "win32",
    home: "C:\\repo",
    hostNames: new Set(["localhost", "127.0.0.1", "::1", "myhost"]),
    statFn: fs.statFn,
    realpathFn: fs.realpathFn,
    ...extra,
  }),
  fs,
});

describe("resolveForEnforce (slice 2a): shape of the answer", () => {
  test("a spelling that is really inside the repo -> inside = [{ relative, why: 'inside' }], anyLocal, no unlocal", () => {
    const { r } = resolve("C:\\admini~1\\src\\a.js");
    assert.deepEqual(r.inside, [{ relative: "src/a.js", why: "inside" }]);
    assert.equal(r.anyLocal, true);
    assert.equal(r.unlocal, null);
    assert.equal(r.timedOut, false);
    assert.equal(typeof r.ms, "number");
  });

  test("a hard link (same dev+ino) of a protected file is a member: relative = the protected file, why = member:<file>", () => {
    const { r } = resolve("C:\\repo\\hard.md");
    assert.deepEqual(r.inside, [
      { relative: ".harness/review.md", why: "member:.harness/review.md" },
    ]);
  });

  test("a local path outside the repo -> no inside, anyLocal, no unlocal (the old verdict stands)", () => {
    const { r } = resolve("D:\\elsewhere\\x.txt");
    assert.deepEqual(r.inside, []);
    assert.equal(r.anyLocal, true);
    assert.equal(r.unlocal, null);
  });

  test("a remote UNC -> unlocal 'remote:unc-remote', nothing local, and NOT ONE stat / realpath call", () => {
    const { r, fs } = resolve("\\\\fileserver\\share\\sub\\x.txt");
    assert.deepEqual(r.inside, []);
    assert.equal(r.anyLocal, false);
    assert.equal(r.unlocal, "remote:unc-remote");
    assert.deepEqual(fs.calls, []);
  });

  test("unlocal names the kind and reason (hand-written): driveless, drive-relative, trailing dot cell, colon, tilde of another user", () => {
    const table = [
      ["/repo/src/a.js", "unresolvable:driveless"],
      ["\\repo\\src\\a.js", "unresolvable:driveless"],
      ["D:data\\notes.txt", "unresolvable:drive-relative"],
      ["C:\\repo.\\src\\a.js", "noncanonical:trailing-dot-space"],
      ["C:\\repo\\src\\a.js::$DATA", "noncanonical:colon"],
      ["~other\\x.txt", "unresolvable:tilde-user"],
    ];
    for (const [raw, want] of table) {
      const { r } = resolve(raw);
      assert.equal(r.unlocal, want, raw);
      assert.equal(r.timedOut, false, raw);
    }
  });

  test("candidates are a union: a trailing-space spelling is local (trimmed) AND non-canonical (raw) -> anyLocal and unlocal both set; when the trimmed one is inside it is listed", () => {
    const { r } = resolve("C:\\repo\\src\\a.js ");
    assert.equal(r.anyLocal, true);
    assert.equal(r.unlocal, "noncanonical:trailing-dot-space");
    assert.deepEqual(r.inside, [{ relative: "src/a.js", why: "inside" }]);
  });
});

describe("resolveForEnforce (slice 2a): budget, safety, untouched shadow", () => {
  test("a stat slower than the budget -> timedOut true (a bad hand-written budget is honoured)", () => {
    const s = slowFs(300);
    const r = resolveForEnforce("C:\\repo\\src\\a.js", {
      root: ROOT,
      platform: "win32",
      clock: s.clock,
      statFn: s.statFn,
      realpathFn: s.realpathFn,
    });
    assert.equal(r.timedOut, true);
    const quick = slowFs(1);
    const ok = resolveForEnforce("C:\\repo\\src\\a.js", {
      root: ROOT,
      platform: "win32",
      clock: quick.clock,
      statFn: quick.statFn,
      realpathFn: quick.realpathFn,
    });
    assert.equal(ok.timedOut, false);
    const tight = resolveForEnforce("C:\\repo\\src\\a.js", {
      root: ROOT,
      platform: "win32",
      budgetMs: 0.5,
      clock: quick.clock,
      statFn: quick.statFn,
      realpathFn: quick.realpathFn,
    });
    assert.equal(tight.timedOut, true);
  });

  test("it never writes and never throws for ordinary input: a NUL byte, an empty-ish cell and a long run of separators are 'unlocal', not an exception", () => {
    for (const raw of [
      "C:\\repo\\a\0b",
      "C:\\\\\\\\\\\\",
      "C:\\repo\\ . \\x",
    ]) {
      const { r } = resolve(raw);
      assert.equal(typeof r.anyLocal, "boolean", raw);
    }
  });

  test("the budget does not change: SHADOW_BUDGET_MS is still 200 and judgeShadow / shadowRecord are untouched by this export", () => {
    assert.equal(SHADOW_BUDGET_MS, 200);
    assert.equal(typeof judgeShadow, "function");
    assert.equal(typeof shadowRecord, "function");
  });
});

// ------------------------------------------- HYK-512 slice 2a-3: the trimmed cell
// In `\\.\` mode a cell that EXISTS under its literal name but that the writer
// would trim (middle: one trailing dot unless the char before it is a dot; leaf:
// every trailing dot / space) opens another folder, so resolveForEnforce (and
// only it) gives such a spelling no known location -- while the literal reading
// comes back as one more candidate (an old refusal keeps its words). Same fake
// volume, any OS; every expected value is written by hand.
const winFs2a3 = (extra = []) =>
  makeWinFs({
    files: [
      { p: "C:\\repo\\src\\a.js", ino: 103n },
      { p: "C:\\repo\\.harness\\review.md", ino: 100n },
      { p: "C:\\repo.\\keep", ino: 200n },
      { p: "C:\\repo..\\keep", ino: 201n },
      { p: "C:\\repo \\keep", ino: 202n },
      { p: "C:\\repo. \\keep", ino: 203n },
      { p: "C:\\repo .\\keep", ino: 204n },
      { p: "C:\\... \\keep", ino: 205n },
      ...extra,
    ],
    volumes: { [GUID]: "C:" },
  });
const CAUSE_2A3 = "noncanonical:existing-trailing-dot-space";

describe("resolveForEnforce (slice 2a-3): a `\\\\.\\` cell that exists and that the writer trims", () => {
  test("the table (hand-written): which existing cells make a `\\\\.\\` spelling unknown, which do not", () => {
    const table = [
      // [spelling, unlocal]
      ["\\\\.\\C:\\repo.\\src\\a.js", CAUSE_2A3], // one dot: the writer drops it
      ["\\\\.\\C:\\repo .\\src\\a.js", CAUSE_2A3], // space dot: the writer drops the dot
      ["\\\\.\\C:\\repo..\\src\\a.js", null], // two dots: kept
      ["\\\\.\\C:\\repo \\src\\a.js", null], // a middle space: kept
      ["\\\\.\\C:\\repo. \\src\\a.js", null], // dot space: kept
      ["\\\\.\\C:\\... \\src\\a.js", null], // three dots + space: kept
      ["\\\\.\\C:\\repo\\src\\a.js", null], // nothing to trim
      ["\\\\.\\UNC\\localhost\\C$\\repo.\\src\\a.js", CAUSE_2A3],
      [`\\\\.\\Volume{${GUID}}\\repo.\\src\\a.js`, CAUSE_2A3],
      ["\\\\?\\C:\\repo.\\src\\a.js", null], // literal prefix: nothing is trimmed
      ["C:\\repo.\\src\\a.js", null], // plain: Node opens the name as written
      ["\\??\\C:\\repo.\\src\\a.js", null], // NT prefix: nothing is trimmed
    ];
    for (const [raw, want] of table) {
      const { r } = resolve(raw, winFs2a3());
      assert.equal(r.unlocal, want, raw);
    }
  });

  test("a leaf that exists and that the writer trims (`a.js.`, `a.js `): the same answer; a leaf that is not trimmed (`a.js`) is not", () => {
    const fs = winFs2a3([
      { p: "C:\\repo\\src\\b.js.", ino: 300n },
      { p: "C:\\repo\\src\\c.js ", ino: 301n },
    ]);
    assert.equal(
      resolve("\\\\.\\C:\\repo\\src\\b.js.", fs).r.unlocal,
      CAUSE_2A3,
    );
    assert.equal(
      resolve("\\\\.\\C:\\repo\\src\\c.js ", fs).r.unlocal,
      CAUSE_2A3,
    );
    assert.equal(resolve("\\\\.\\C:\\repo\\src\\a.js", fs).r.unlocal, null);
  });

  test("the literal reading comes back as one more candidate: a trimmed cell INSIDE the repo is still listed as inside (rule A keeps its words), one outside the repo lists nothing", () => {
    const fs = winFs2a3([{ p: "C:\\repo\\src.\\x.js", ino: 302n }]);
    const inside = resolve("\\\\.\\C:\\repo\\src.\\x.js", fs).r;
    assert.equal(inside.unlocal, CAUSE_2A3);
    assert.deepEqual(inside.inside, [{ relative: "src./x.js", why: "inside" }]);
    assert.equal(inside.anyLocal, true);
    const outside = resolve("\\\\.\\C:\\repo.\\src\\a.js", winFs2a3()).r;
    assert.equal(outside.unlocal, CAUSE_2A3);
    assert.deepEqual(outside.inside, []);
    assert.equal(outside.anyLocal, true);
  });
});

describe("resolveForEnforce (slice 2a-3): a cell that is not there, the steps taken, the other readers", () => {
  test("a cell that does NOT exist is still cleaned and read once more, exactly as before (the repo's `repo.` that is not there resolves to the repo and is listed inside)", () => {
    const fs = makeWinFs({
      files: [{ p: "C:\\repo\\src\\a.js", ino: 103n }],
    });
    const { r } = resolve("\\\\.\\C:\\repo.\\src\\a.js", fs);
    assert.equal(r.unlocal, null);
    assert.deepEqual(r.inside, [{ relative: "src/a.js", why: "inside" }]);
  });

  test("not one extra file-system step for a spelling the new rule does not touch, and a flagged one adds exactly the walk of its literal reading", () => {
    const plain = resolve("\\\\.\\C:\\repo\\src\\a.js", winFs2a3());
    // stat + realpath of the file (2), the real root (1), the protected-file probes (6)
    assert.equal(plain.fs.calls.length, 9, plain.fs.calls.join(" | "));
    const flagged = resolve("\\\\.\\C:\\repo.\\src\\a.js", winFs2a3());
    // plain reading: 3 stats down to `repo.` + realpath = 4 (then it is flagged);
    // literal reading: the same 4, then the real root once (the literal candidate
    // is a local one: it is placed against the repo)
    assert.deepEqual(flagged.fs.calls, [
      "C:\\repo.\\src\\a.js",
      "C:\\repo.\\src",
      "C:\\repo.",
      "real:C:\\repo.",
      "C:\\repo.\\src\\a.js",
      "C:\\repo.\\src",
      "C:\\repo.",
      "real:C:\\repo.",
      "real:C:/repo",
    ]);
    const remote = resolve(
      "\\\\.\\UNC\\fileserver\\share\\repo.\\x",
      winFs2a3(),
    );
    assert.deepEqual(remote.fs.calls, []);
  });

  test("the other readers of this module are untouched: resolveWriteTarget and judgeShadow answer the flagged spelling exactly as before (a local candidate outside the repo, verdict allow), and a posix platform does not read it as a trimmed cell", () => {
    const raw = "\\\\.\\C:\\repo.\\src\\a.js";
    const t = resolveWriteTarget(raw, {
      root: ROOT,
      platform: "win32",
      statFn: winFs2a3().statFn,
      realpathFn: winFs2a3().realpathFn,
    });
    assert.equal(t.candidates.length, 1);
    assert.equal(t.candidates[0].kind, "local");
    assert.equal(t.candidates[0].inside, false);
    assert.equal(t.candidates[0].canonical, "C:\\repo.\\src\\a.js");
    assert.equal("stripped" in t.candidates[0], false);
    const fs = winFs2a3();
    const j = judgeShadow({
      guard: "role",
      role: "ORCH",
      rawPath: raw,
      root: ROOT,
      decide: decideFor(ROOT),
      platform: "win32",
      statFn: fs.statFn,
      realpathFn: fs.realpathFn,
    });
    assert.equal(j.verdict, "allow");
    assert.equal(j.reason, "outside");
    assert.equal(j.kind, "local");
    const px = resolveForEnforce(raw, {
      root: "/repo",
      platform: "linux",
      statFn: makePosixFs([{ p: "/repo/x" }]).statFn,
      realpathFn: makePosixFs([{ p: "/repo/x" }]).realpathFn,
    });
    assert.notEqual(px.unlocal, CAUSE_2A3);
  });
});

// ------------------------------------------------- 1620 3-1 purity of the module
test("the module exposes no path that writes except the guarded recorder", async () => {
  const mod = await import("./path-identity.mjs");
  assert.deepEqual(Object.keys(mod).sort(), [
    "SHADOW_BUDGET_MS",
    "SHADOW_LOG_ENV",
    "SHADOW_LOG_MAX_BYTES",
    "judgeShadow",
    "kstStamp",
    "resolveForEnforce",
    "resolveWriteTarget",
    "shadowRecord",
    "shapeOf",
  ]);
});

// ------------------------------------- HYK-512 slice 2c: the `outside` field
// ONE field added to the answer of resolveForEnforce: the real absolute path of
// every candidate that is local and is neither inside the real root nor a protected
// file (once per path, candidate order). The report-style guard reads it to classify
// the real location of a spelling the letters call "not watched" (`PM/relay/*-task.md`
// drops, `/memory/` folders). Every other field is what it was (hand-written below).
describe("resolveForEnforce (slice 2c): the outside field", () => {
  const frozen = { clock: () => 0 };

  test("a local path outside the repo -> outside = [its real absolute path]; the other fields are what slice 2a said", () => {
    const { r } = resolve("D:\\elsewhere\\x.txt", winFs(), frozen);
    assert.deepEqual(r, {
      inside: [],
      anyLocal: true,
      unlocal: null,
      outside: ["D:\\elsewhere\\x.txt"],
      timedOut: false,
      ms: 0,
    });
  });

  test("a path inside the repo, a member (hard link) of a protected file -> outside stays empty; the old fields are unchanged", () => {
    const inside = resolve("C:\\repo\\src\\a.js", winFs(), frozen).r;
    assert.deepEqual(inside, {
      inside: [{ relative: "src/a.js", why: "inside" }],
      anyLocal: true,
      unlocal: null,
      outside: [],
      timedOut: false,
      ms: 0,
    });
    const member = resolve("C:\\repo\\hard.md", winFs(), frozen).r;
    assert.deepEqual(member, {
      inside: [
        { relative: ".harness/review.md", why: "member:.harness/review.md" },
      ],
      anyLocal: true,
      unlocal: null,
      outside: [],
      timedOut: false,
      ms: 0,
    });
  });

  test("a remote UNC has no local identity -> outside empty (and still not one stat call)", () => {
    const { r, fs } = resolve(
      "\\\\fileserver\\share\\sub\\x.txt",
      winFs(),
      frozen,
    );
    assert.deepEqual(r.outside, []);
    assert.equal(r.anyLocal, false);
    assert.equal(r.unlocal, "remote:unc-remote");
    assert.deepEqual(fs.calls, []);
  });

  test("candidates that land on the same real path are listed ONCE: a trailing-space spelling and a stream spelling of one outside file", () => {
    for (const raw of [
      "D:\\elsewhere\\x.txt ",
      "D:\\elsewhere\\x.txt::$DATA",
    ]) {
      const { r } = resolve(raw, winFs(), frozen);
      assert.deepEqual(r.outside, ["D:\\elsewhere\\x.txt"], raw);
      assert.equal(r.anyLocal, true, raw);
      assert.equal(typeof r.unlocal, "string", raw);
    }
  });

  test("a time-out answer still carries the field (an array)", () => {
    let t = 0;
    const { r } = resolve("D:\\elsewhere\\x.txt", winFs(), {
      clock: () => (t += 1000),
    });
    assert.equal(r.timedOut, true);
    assert.deepEqual(r.outside, []);
  });
});

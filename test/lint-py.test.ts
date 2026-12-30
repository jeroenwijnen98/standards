import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = join(import.meta.dirname, "..");
const EXTEND = 'extend = "node_modules/@jeroenwijnen98/standards/ruff/base.toml"\n';

/** A repo with these files and this package under node_modules. */
function repo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "lint-py-"));
  execFileSync("git", ["init", "--quiet"], { cwd: dir });
  mkdirSync(join(dir, "node_modules/@jeroenwijnen98"), { recursive: true });
  symlinkSync(root, join(dir, "node_modules/@jeroenwijnen98/standards"));
  for (const [path, text] of Object.entries({ ".gitignore": "node_modules\n", ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

function lintPy(dir: string) {
  const run = spawnSync(process.execPath, [join(root, "dist/lint-py.js")], { cwd: dir, encoding: "utf8" });
  return { status: run.status, hits: run.stderr.trim().split("\n").filter(Boolean) };
}

/** Each hit's `path:line:column: CODE`. */
const places = (hits: string[]) => hits.map((hit) => hit.split(" ").slice(0, 2).join(" ")).sort();

const comment = (columns: number) => `# ${"x ".repeat(columns).slice(0, columns - 3)}x\n`;
const VIOLATIONS = {
  "a.py": `import os, sys\n\nif __name__ in ("a",):\n    pass\n${comment(81)}`,
  "legacy/old.py": "import os\n",
  "dist/built.py": "import os\n",
  "fine.py": `import os\n\nprint(os.name)\n${comment(80)}`,
};
const BASE_HITS = ["a.py:1:1: E401", "a.py:1:12: F401", "a.py:1:8: F401", "a.py:3:4: FURB171", "a.py:5:81: W505"];

// The configs whose hits are asserted, and compared with native Ruff's.
const CONFIGS = [
  { name: "the base alone", toml: EXTEND, expected: [...BASE_HITS, "legacy/old.py:1:8: F401"] },
  {
    name: "settings that override the base or add to it",
    toml: `${EXTEND}line-length = 70\nextend-exclude = ["legacy"]\n[lint]\nextend-select = ["E501"]\nignore = ["E4"]\n[lint.pycodestyle]\nmax-doc-length = 88\n`,
    expected: ["a.py:1:12: F401", "a.py:1:8: F401", "a.py:3:4: FURB171", "a.py:5:71: E501", "fine.py:4:71: E501"],
  },
  {
    name: "a select, which replaces the base's",
    toml: `${EXTEND}[lint]\nselect = ["E401"]\n`,
    expected: ["a.py:1:1: E401"],
  },
  {
    name: "an ignore of F, which leaves FURB alone",
    toml: `${EXTEND}exclude = ["legacy/old.py", "dist", "node_modules"]\n[lint]\nignore = ["F"]\n`,
    expected: ["a.py:1:1: E401", "a.py:3:4: FURB171", "a.py:5:81: W505"],
  },
];

const hasRuff = spawnSync("ruff", ["--version"]).status === 0;

for (const { name, toml, expected } of CONFIGS) {
  test(`lint-py follows extend with ${name}`, () => {
    const { status, hits } = lintPy(repo({ ...VIOLATIONS, "ruff.toml": toml }));
    assert.deepEqual(places(hits), [...expected].sort());
    assert.equal(status, 1);
  });

  test(`native ruff agrees on ${name}`, { skip: !hasRuff && "no ruff installed" }, () => {
    const dir = repo({ ...VIOLATIONS, "ruff.toml": toml });
    const { stdout } = spawnSync("ruff", ["check", "--no-cache", "--output-format", "concise"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.deepEqual(places(stdout.split("\n").filter((line) => /^\S+:\d+:\d+: /.test(line))), [...expected].sort());
  });
}

test("a hit is path:line:column: CODE message, in files not yet committed and names not ASCII", () => {
  const dir = repo({ "ruff.toml": EXTEND, "café.py": "import os\n" });
  assert.deepEqual(lintPy(dir), { status: 1, hits: ["café.py:1:8: F401 `os` imported but unused"] });
});

test("a repo without hits passes", () => {
  assert.deepEqual(lintPy(repo({ "ruff.toml": EXTEND, "fine.py": VIOLATIONS["fine.py"] })), { status: 0, hits: [] });
});

test("a # or bracket inside a string is part of it", () => {
  const dir = repo({ "ruff.toml": `builtins = ["a#[", "shared"] # why\n`, "a.py": "print(shared)\n" });
  assert.deepEqual(lintPy(dir), { status: 0, hits: [] });
});

for (const [name, toml, message] of [
  ["a literal string", "[lint]\nselect = ['F']\n", /ruff\.toml: the value of "lint\.select" is not plain JSON/],
  ["an inline table", "lint = { select = ['F'] }\n", /ruff\.toml: /],
  ["a dotted key", 'lint.select = ["F"]\n', /ruff\.toml: cannot read "lint\.select/],
  ["an array of tables", "[[lint]]\n", /ruff\.toml: cannot read/],
  ["an array that never closes", '[lint]\nselect = ["F",\n', /never closes/],
  ["a key set twice", "line-length = 80\nline-length = 90\n", /"line-length" is set twice/],
  // The WebAssembly build ignores both of these without a word.
  ["a misspelt setting", '[lint]\nselct = ["F"]\n', /does not support the setting "lint\.selct"/],
  ["a setting that depends on the path", '[lint.per-file-ignores]\nx = ["F"]\n', /"lint\.per-file-ignores\.x"/],
  ["a glob to exclude", 'extend-exclude = ["old_*"]\n', /exclude "old_\*" is not a plain name or path/],
  ["a base that is not there", 'extend = "nope.toml"\n', /nope\.toml: ENOENT/],
  ["a config that extends itself", 'extend = "ruff.toml"\n', /extends itself/],
] as const) {
  test(`${name} stops the lint`, () => {
    const { status, hits } = lintPy(repo({ "ruff.toml": toml, "a.py": "x = 1\n" }));
    assert.equal(status, 2);
    assert.match(hits.join("\n"), message);
  });
}

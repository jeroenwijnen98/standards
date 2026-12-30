// Node refuses to strip types from files under node_modules, so what repos load
// from here ships as JavaScript: dist/anti-slop/ is oxlint/anti-slop/ and
// dist/lint-py.js is ruff/lint-py.ts, with the types stripped and relative
// imports renamed from .ts to .js. The output is committed; `npm test` fails
// when it is out of date. An argument builds somewhere else instead, which is
// how the test checks it.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const target = process.argv[2] ?? join(root, "dist");

rmSync(target, { recursive: true, force: true });

function build(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  if (from.endsWith(".d.ts")) return;
  if (!from.endsWith(".ts")) {
    writeFileSync(to, readFileSync(from));
    return;
  }
  const code = stripTypeScriptTypes(readFileSync(from, "utf8"), { mode: "strip" })
    .replace(/(from\s+["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2");
  writeFileSync(to.replace(/\.ts$/, ".js"), code);
}

const antiSlop = join(root, "oxlint/anti-slop");
for (const entry of readdirSync(antiSlop, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const from = join(entry.parentPath, entry.name);
  build(from, join(target, "anti-slop", relative(antiSlop, from)));
}
build(join(root, "ruff/lint-py.ts"), join(target, "lint-py.js"));

#!/usr/bin/env node
// Lints every Python file git knows about in the current directory, new ones
// not yet committed included, with the rules in its ruff.toml.
//
// It runs Ruff's WebAssembly build from npm rather than a `ruff` binary, so the
// check needs nothing `npm ci` does not install: not on a Mac, not in CI, and
// not in the Sandcastle image, where the agent cannot install anything.
//
// That build takes one options object and one source text. What native Ruff
// does around it happens here: reading the TOML, following `extend`, and
// leaving out the excluded files.
//
// Usage: lint-py
// Prints `path:line:column: CODE message` per hit and exits 1 if there is one,
// or 2 when it cannot lint, such as on a ruff.toml it cannot read.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ruff from "@astral-sh/ruff-wasm-nodejs";

                                                 
                 
                               
 

/**
 * The settings lint-py handles the way native Ruff does. Any other one stops
 * the lint: the WebAssembly build ignores a key it does not know under
 * `[lint]`, and one that depends on a file's path, so a misspelt or unsupported
 * setting would do nothing without a word.
 */
const KNOWN = new Set([
  "extend",
  "exclude",
  "extend-exclude",
  "line-length",
  "target-version",
  "preview",
  "builtins",
  "lint.preview",
  "lint.select",
  "lint.extend-select",
  "lint.ignore",
  "lint.dummy-variable-rgx",
  "lint.pycodestyle.max-line-length",
  "lint.pycodestyle.max-doc-length",
  "lint.pycodestyle.ignore-overlong-task-comments",
]);

/** What native Ruff leaves out unless `exclude` is set. */
const DEFAULT_EXCLUDE = [
  ".bzr", ".direnv", ".eggs", ".git", ".git-rewrite", ".hg", ".ipynb_checkpoints", ".mypy_cache",
  ".nox", ".pants.d", ".pyenv", ".pytest_cache", ".pytype", ".ruff_cache", ".svn", ".tox", ".venv",
  ".vscode", "__pypackages__", "_build", "buck-out", "dist", "node_modules", "site-packages", "venv",
];

const isTable = (value                           )                 =>
  typeof value === "object" && !Array.isArray(value);

/**
 * A Ruff config as nested tables. Only the TOML those files use is understood:
 * `[a.b]` tables, and `key = value` where the value is also JSON, arrays across
 * lines included. Anything else stops the lint rather than being skipped, so a
 * setting is never silently dropped.
 */
function readToml(source        )        {
  const options        = {};
  let table = options;
  let prefix = "";
  let pending = "";
  for (const raw of source.split("\n")) {
    // A `#` inside a string starts no comment.
    pending += raw.replace(/("(?:[^"\\]|\\.)*")|#.*$/g, (_, string         ) => string ?? "").trim();
    if (pending === "") continue;
    // An array still open on this line goes on to the next.
    const bare = pending.replace(/"(?:[^"\\]|\\.)*"/g, "");
    if (bare.split("[").length > bare.split("]").length) continue;
    const statement = pending;
    pending = "";

    const header = /^\[([\w-]+(?:\.[\w-]+)*)\]$/.exec(statement);
    if (header) {
      table = options;
      prefix = `${header[1]}.`;
      for (const key of header[1].split(".")) {
        const inner = table[key] ?? {};
        if (!isTable(inner)) throw new Error(`"${key}" is both a value and a table`);
        table[key] = inner;
        table = inner;
      }
      continue;
    }
    const pair = /^([\w-]+)\s*=\s*(.+)$/.exec(statement);
    if (!pair) throw new Error(`cannot read "${statement}"`);
    const name = prefix + pair[1];
    if (!KNOWN.has(name)) throw new Error(`lint-py does not support the setting "${name}"`);
    if (Object.hasOwn(table, pair[1])) throw new Error(`"${name}" is set twice`);
    table[pair[1]] = readValue(name, pair[2]);
  }
  if (pending !== "") throw new Error(`cannot read "${pending}": it never closes`);
  return options;
}

function readValue(name        , text        )        {
  let value                      ;
  try {
    // TOML allows a trailing comma in an array; JSON does not.
    value = JSON.parse(text.replace(/,\s*\]$/, "]"));
  } catch {
    throw new Error(`the value of "${name}" is not plain JSON`);
  }
  // JSON, but not TOML.
  if (value === null || isTable(value)) throw new Error(`cannot read the value of "${name}"`);
  return value;
}

/** The config at `path`, merged over the one it extends. */
function readConfig(path        , extendedBy           = [])        {
  if (extendedBy.includes(path)) throw new Error(`${relative("", path)}: extends itself`);
  let own       ;
  try {
    own = readToml(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${relative("", path)}: ${error instanceof Error ? error.message : error}`);
  }
  const { extend, ...settings } = own;
  if (extend === undefined) return settings;
  // Native Ruff expands these; here they would name some other file.
  if (typeof extend !== "string" || /^~|\$/.test(extend)) {
    throw new Error(`${relative("", path)}: "extend" is not a plain path`);
  }
  return merge(readConfig(resolve(dirname(path), extend), [...extendedBy, path]), settings);
}

/** `own` over `base`, by the rules native Ruff merges an `extend` with. */
function merge(base       , own       )        {
  const merged = overlay(base, own);
  const excluded = [...list(base, "extend-exclude"), ...list(own, "extend-exclude")];
  if (excluded.length > 0) merged["extend-exclude"] = excluded;
  if (isTable(base.lint) && isTable(own.lint)) {
    merged.lint = { ...overlay(base.lint, own.lint), ...mergeRules(base.lint, own.lint) };
  }
  return merged;
}

function overlay(base       , own       )        {
  const merged = { ...base };
  for (const [key, value] of Object.entries(own)) {
    const under = merged[key];
    merged[key] = isTable(under) && isTable(value) ? overlay(under, value) : value;
  }
  return merged;
}

/**
 * A `select` starts over, dropping the base's `extend-select` and `ignore` too.
 * Without one, `extend-select` and `ignore` change the base's selection. The
 * base's selectors they cover are removed, because within one config the more
 * specific selector wins: a base's `E401` would survive an `ignore` of `E4`.
 */
function mergeRules(base       , own       )        {
  const added = list(own, "extend-select");
  const ignored = list(own, "ignore");
  if (own.select !== undefined) return { "extend-select": added, ignore: ignored };
  const without = (rules          , gone          ) =>
    rules.filter((rule) => !gone.some((selector) => covers(selector, rule)));
  return {
    ...(base.select === undefined ? {} : { select: without(list(base, "select"), ignored) }),
    "extend-select": [...without(list(base, "extend-select"), ignored), ...added],
    ignore: [...without(list(base, "ignore"), added), ...ignored],
  };
}

/** Whether `selector` takes in all of `rule`: `E4` does `E401`, `F` not `FURB171`. */
function covers(selector        , rule        )          {
  const letters = (code        ) => code.replace(/\d+$/, "");
  return selector === "ALL" || (letters(selector) === letters(rule) && rule.startsWith(selector));
}

function list(table       , key        )           {
  const value = table[key] ?? [];
  if (!Array.isArray(value)) throw new Error(`ruff.toml: "${key}" is not an array`);
  return value.map((item) => {
    if (typeof item !== "string") throw new Error(`ruff.toml: "${key}" holds more than strings`);
    return item;
  });
}

/**
 * Whether the config leaves `file` out: an entry names a file or folder
 * anywhere, or gives its path from the root.
 */
function excluder(options       )                            {
  const excluded = [
    ...(options.exclude === undefined ? DEFAULT_EXCLUDE : list(options, "exclude")),
    ...list(options, "extend-exclude"),
  ];
  for (const entry of excluded) {
    if (/[*?[\]{}!\\]|^\.{0,2}\/|\/$/.test(entry)) {
      throw new Error(`ruff.toml: exclude "${entry}" is not a plain name or path, all lint-py reads`);
    }
  }
  const names = new Set(excluded);
  return (file) => {
    const parts = file.split("/");
    return parts.some((part, i) => names.has(part) || names.has(parts.slice(0, i + 1).join("/")));
  };
}

function main()         {
  const { exclude, "extend-exclude": extendExclude, ...options } = readConfig(resolve("ruff.toml"));
  const isExcluded = excluder({
    ...(exclude === undefined ? {} : { exclude }),
    ...(extendExclude === undefined ? {} : { "extend-exclude": extendExclude }),
  });
  // -z, or git quotes a name that is not ASCII.
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", "--", "*.py"],
    { encoding: "utf8", maxBuffer: Infinity },
  )
    .split("\0")
    // Deleted but not yet staged: listed, yet nothing left to read.
    .filter((file) => file !== "" && !isExcluded(file) && existsSync(file));

  const workspace = new ruff.Workspace(options, ruff.PositionEncoding.Utf32);
  const hits = files.flatMap((file) => {
    const found                    = workspace.check(readFileSync(file, "utf8"));
    return found
      .map(({ start_location: at, code, message }) => ({ row: at.row, column: at.column, code, message }))
      .sort((a, b) => a.row - b.row || a.column - b.column)
      .map(({ row, column, code, message }) => `${file}:${row}:${column}: ${code} ${message}`);
  });
  if (hits.length === 0) return 0;
  console.error(hits.join("\n"));
  return 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`lint-py: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 2;
}

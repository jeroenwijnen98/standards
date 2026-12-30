#!/usr/bin/env node
// Merges origin/main into a main that conflicts with it, with an agent. Run it
// from the repo root, on a clean main with origin/main fetched; it pushes
// nothing. Exit 0: main contains origin/main. Exit 1: main is as it was, and
// the last line on stderr says why.
//
// Productivity Hub's push_main runs this from its own node_modules, so a repo
// on an older version of the standards has it too.

import { loadConfig } from "./compose.js";
import { mergeOriginMain } from "./index.js";

try {
  const repo = process.cwd();
  await mergeOriginMain(repo, await loadConfig(repo));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

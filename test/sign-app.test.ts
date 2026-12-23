import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const signApp = join(import.meta.dirname, "../sign-app/sign-app");

// Signing itself needs a real keychain, so only the refusals run here. HOME is
// a throwaway: a check that lets one through must not touch the user's.
test("sign-app refuses a call without an app bundle, before making an identity", () => {
  const home = mkdtempSync(join(tmpdir(), "sign-app-"));
  const run = (...args: string[]) =>
    spawnSync(signApp, args, { encoding: "utf8", env: { ...process.env, HOME: home } });

  assert.equal(run().status, 2);
  const missing = run(join(home, "Nope.app"));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no app bundle/);
});

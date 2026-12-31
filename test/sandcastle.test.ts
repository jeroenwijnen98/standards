import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { composePrompt, loadConfig, parseProject, renderDockerfile, withDefaults } from "../sandcastle/compose.js";
import { commitsAhead, mergeBackFailure, mergeThroughBranch } from "../sandcastle/git.js";

const root = join(import.meta.dirname, "..");
const cli = join(root, "sandcastle/cli.js");

// A copy of the fixture repo, so sync can write into it.
function fixture() {
  const repo = mkdtempSync(join(tmpdir(), "standards-sandcastle-"));
  cpSync(join(root, "test/fixtures/sandcastle"), repo, { recursive: true });
  return repo;
}

const setup = (repo: string, ...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { cwd: repo, encoding: "utf8" });

test("sync writes the generated files, and check passes until one drifts", () => {
  const repo = fixture();
  assert.equal(setup(repo, "check").status, 1, "check before sync");
  assert.equal(setup(repo, "sync").status, 0);
  assert.equal(setup(repo, "check").status, 0);

  writeFileSync(join(repo, ".sandcastle/Dockerfile"), "FROM scratch\n");
  const stale = setup(repo, "check");
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /Dockerfile/);
});

test("sync makes .sandcastle/ an ES module scope, whatever the repo's package.json says", () => {
  // tsx loads a .ts file under a package.json without "type": "module" as
  // CommonJS, and main.mts then imports { default: config }.
  const repo = fixture();
  assert.equal(setup(repo, "sync").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, ".sandcastle/package.json"), "utf8")), { type: "module" });

  writeFileSync(join(repo, ".sandcastle/package.json"), "{}\n");
  const stale = setup(repo, "check");
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /package\.json/);
});

test("a config that arrives as { default } names the CommonJS load, not a missing field", () => {
  assert.throws(
    () => withDefaults({ default: { image: { node: "26" }, install: [] } } as never),
    /loaded as CommonJS/,
  );
});

test("the Dockerfile builds on Python with Node copied in when image.python is set", async () => {
  const dockerfile = renderDockerfile(await loadConfig(fixture()));
  assert.match(dockerfile, /^FROM node:26-bookworm-slim AS node$/m);
  assert.match(dockerfile, /^FROM python:3\.12-bookworm$/m);
  assert.match(dockerfile, /^  sqlite3 \\$/m);
  assert.match(dockerfile, /^ARG PLAYWRIGHT_VERSION=1\.63\.0$/m);
  assert.ok(dockerfile.indexOf("ENV FIXTURE=1") > dockerfile.indexOf("claude.ai/install.sh"));
});

test("the prompts carry the project's sections, check rules and reinstall step", async () => {
  const repo = fixture();
  const config = await loadConfig(repo);
  const project = parseProject(readFileSync(join(repo, ".sandcastle/project.md"), "utf8"));

  const implement = composePrompt("implement", config, project);
  assert.match(implement, /Never call the live API\./);
  assert.match(implement, /`npm test` must pass\./);
  assert.match(implement, /never start a test run while another/);
  assert.match(implement, /titled `Flaky: <test name>`/);
  assert.doesNotMatch(implement, /<!--/);

  const review = composePrompt("review", config, project);
  assert.match(review, /^ {3}- Does every API call go through/m);
  assert.match(review, /npx flake-check \{\{TARGET_BRANCH\}\}/);
  const merge = composePrompt("merge", config, project);
  assert.match(merge, /touched `requirements.txt`, run `pip install --user -r requirements.txt`/);
  assert.match(merge, /touched `package-lock.json`, run `npm ci/);
  const mergeMain = composePrompt("merge-main", config, project);
  assert.match(mergeMain, /`npm test` must pass\./);
  assert.match(mergeMain, /touched `package-lock.json`, run `npm ci/);
  assert.doesNotMatch(mergeMain, /<!--/);
});

test("project.md must have Checks and no unknown section", () => {
  assert.throws(() => parseProject("## Context\n\nx\n"), /Checks section is required/);
  assert.throws(() => parseProject("## Checks\n\nx\n\n## Contxt\n\ny\n"), /unknown section "## Contxt"/);
});

test("commitsAhead counts a branch's commits the current branch lacks by patch, 0 without the branch", () => {
  const repo = mkdtempSync(join(tmpdir(), "standards-ahead-"));
  const git = (...args: string[]) => {
    const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
  };
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  git("checkout", "-q", "-b", "sandcastle/issue-1");
  git("commit", "-q", "--allow-empty", "-m", "work");
  git("commit", "-q", "--allow-empty", "-m", "refine");
  git("checkout", "-q", "main");

  assert.equal(commitsAhead(repo, "sandcastle/issue-1"), 2);
  assert.equal(commitsAhead(repo, "sandcastle/issue-2"), 0);

  git("checkout", "-q", "-b", "sandcastle/issue-3");
  writeFileSync(join(repo, "a"), "a\n");
  git("add", "a");
  git("commit", "-q", "-m", "picked");
  git("checkout", "-q", "main");
  git("cherry-pick", "sandcastle/issue-3");
  assert.equal(commitsAhead(repo, "sandcastle/issue-3"), 0);
});

// main and `theirs` conflict on file `a`; the agent works in a worktree of
// `branch`, as Sandcastle gives it one.
function diverged() {
  const repo = mkdtempSync(join(tmpdir(), "standards-merge-"));
  const git = (...args: string[]) => gitIn(repo, ...args);
  const write = (content: string, message: string) => {
    writeFileSync(join(repo, "a"), content);
    git("add", "a");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  write("base\n", "base");
  git("checkout", "-q", "-b", "theirs");
  write("theirs\n", "theirs");
  git("checkout", "-q", "main");
  write("ours\n", "ours");
  const branch = "sandcastle/merge-main-1";
  const worktree = join(repo, ".git/agent");
  return {
    repo,
    git,
    branch,
    worktree,
    startAgent: () => {
      git("worktree", "add", "-q", "-b", branch, worktree);
      // git merge wants an identity before it starts, even for a conflict.
      const args = ["-c", "user.name=t", "-c", "user.email=t@t", "merge", "theirs"];
      const out = spawnSync("git", args, { cwd: worktree, encoding: "utf8" });
      assert.equal(out.status, 1, out.stderr);
    },
  };
}

function gitIn(cwd: string, ...args: string[]) {
  const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
}

test("mergeThroughBranch moves main to a finished merge and drops the branch", async () => {
  const { repo, git, branch, worktree, startAgent } = diverged();
  await mergeThroughBranch(repo, branch, git("rev-parse", "theirs"), async () => {
    startAgent();
    writeFileSync(join(worktree, "a"), "both\n");
    gitIn(worktree, "commit", "-qam", "merge");
    git("worktree", "remove", worktree);
  });
  assert.equal(readFileSync(join(repo, "a"), "utf8"), "both\n");
  git("merge-base", "--is-ancestor", "theirs", "main");
  assert.equal(git("branch", "--list", "sandcastle/*"), "");
});

test("mergeThroughBranch leaves main alone when the merge is unfinished, missing or failed", async () => {
  const { repo, git, branch, startAgent } = diverged();
  const before = git("rev-parse", "main");
  const theirs = git("rev-parse", "theirs");
  const merges = {
    unfinished: async () => startAgent(),
    missing: async () => void git("branch", branch),
    failed: async () => {
      startAgent();
      throw new Error("limit");
    },
  };
  for (const [name, merge] of Object.entries(merges)) {
    await assert.rejects(mergeThroughBranch(repo, branch, theirs, merge), undefined, name);
    assert.equal(git("rev-parse", "main"), before, name);
    assert.equal(git("status", "--porcelain"), "", name);
    assert.equal(git("branch", "--list", "sandcastle/*"), "", name);
    assert.equal(git("worktree", "list").split("\n").length, 1, name);
  }
});

test("the merge prompt closes no issue and keeps a merge in progress in place", async () => {
  const repo = fixture();
  const project = parseProject(readFileSync(join(repo, ".sandcastle/project.md"), "utf8"));
  const merge = composePrompt("merge", await loadConfig(repo), project);
  assert.doesNotMatch(merge, /gh issue close/);
  assert.match(merge, /\{\{ISSUES\}\}/);
  assert.match(merge, /MERGE_HEAD.*\n?.*never run `git stash`, `git checkout`, `git switch` or `git reset`/);
});

// Sandcastle's errors, as Effect's runPromise rejects with them.
function sandcastleError(tag: string, message = "Merge failed.") {
  return Object.assign(new Error(message), { name: `(FiberFailure) ${tag}` });
}

test("a failed merge-back is one line with the kept branch and git's reason, and no merge left behind", async () => {
  const kept = "sandcastle/merger/20261016-001013-7eb1cb";
  const failures = {
    conflict: { setup: () => {}, cause: /CONFLICT \(content\): Merge conflict in a$/ },
    // The host's own uncommitted change, which must survive.
    dirty: {
      setup: (repo: string) => writeFileSync(join(repo, "a"), "mine\n"),
      cause: /error: Your local changes .* would be overwritten by merge: a$/,
    },
    bare: {
      setup: (repo: string) => gitIn(repo, "config", "core.bare", "true"),
      cause: /fatal: this operation must be run in a work tree$/,
    },
  };
  for (const [name, { setup: prepare, cause }] of Object.entries(failures)) {
    const { repo, git } = diverged();
    const before = git("rev-parse", "main");
    git("branch", "sandcastle/merger/20261001-000000-aaaaaa", "theirs");
    const line = await mergeBackFailure(repo, async () => {
      git("branch", kept, "theirs");
      prepare(repo);
      spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "merge", kept], { cwd: repo });
      throw sandcastleError("SyncError");
    });
    assert.ok(line?.startsWith(`MergeBackError: ${kept} kept, not merged: `), `${name}: ${line}`);
    assert.match(line, cause, name);
    assert.doesNotMatch(line, /\n/, name);
    git("config", "core.bare", "false");
    assert.equal(git("rev-parse", "main"), before, name);
    assert.equal(git("rev-parse", kept), git("rev-parse", "theirs"), name);
    assert.notEqual(spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: repo }).status, 0, name);
    assert.equal(readFileSync(join(repo, "a"), "utf8"), name === "dirty" ? "mine\n" : "ours\n", name);
  }
});

test("mergeBackFailure gives Sandcastle's message when git finds no obstacle, and throws other errors on", async () => {
  const { repo, git } = diverged();
  const kept = "sandcastle/merger/1";
  const line = await mergeBackFailure(repo, async () => {
    git("branch", kept, "main");
    throw sandcastleError("MergeToHostTimeoutError", "Merge timed out\nafter 30000ms");
  });
  assert.equal(line, `MergeBackError: ${kept} kept, not merged: Merge timed out after 30000ms`);

  assert.equal(await mergeBackFailure(repo, async () => {}), undefined);
  const agentError = sandcastleError("AgentError");
  await assert.rejects(mergeBackFailure(repo, () => Promise.reject(agentError)), agentError);
});

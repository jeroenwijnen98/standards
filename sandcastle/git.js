import { execFileSync, spawnSync } from "node:child_process";

/**
 * git's trimmed stdout; throws when it fails.
 * @param {string} repo
 * @param {...string} args
 */
export function git(repo, ...args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

/**
 * The worktree `branch` is checked out in, if any.
 * @param {string} repo
 * @param {string} branch
 */
function worktreeOf(repo, branch) {
  for (const entry of git(repo, "worktree", "list", "--porcelain").split("\n\n")) {
    const lines = entry.split("\n");
    if (lines.includes(`branch refs/heads/${branch}`)) return lines[0].slice("worktree ".length);
  }
  return undefined;
}

/**
 * Deletes `branch` and the worktree it is checked out in, uncommitted changes
 * included; nothing when it does not exist.
 * @param {string} repo
 * @param {string} branch
 */
function dropBranch(repo, branch) {
  const ref = `refs/heads/${branch}`;
  if (spawnSync("git", ["show-ref", "--verify", "--quiet", ref], { cwd: repo }).status !== 0) return;
  const worktree = worktreeOf(repo, branch);
  if (worktree) git(repo, "worktree", "remove", "--force", worktree);
  git(repo, "branch", "--quiet", "-D", branch);
}

/**
 * Has `merge` merge `commit` on `branch`, a new branch off the checked-out one,
 * and fast-forwards the checked-out one to it once that branch holds `commit`
 * with nothing left uncommitted. Throws otherwise. `branch` is gone either way.
 * @param {string} repo
 * @param {string} branch
 * @param {string} commit
 * @param {() => Promise<void>} merge
 */
export async function mergeThroughBranch(repo, branch, commit, merge) {
  dropBranch(repo, branch);
  try {
    await merge();
    const ref = `refs/heads/${branch}`;
    if (spawnSync("git", ["merge-base", "--is-ancestor", commit, ref], { cwd: repo }).status !== 0) {
      throw new Error(`${branch} does not hold ${commit}`);
    }
    // Sandcastle keeps the worktree only when it has uncommitted changes.
    if (worktreeOf(repo, branch)) throw new Error(`${branch} has uncommitted changes`);
    git(repo, "merge", "--quiet", "--ff-only", branch);
  } finally {
    dropBranch(repo, branch);
  }
}

/**
 * Commits on `branch` that the host's current branch lacks, by patch rather
 * than ancestry (a cherry-picked commit is not counted), merges left out; 0
 * when the branch does not exist.
 * @param {string} repo
 * @param {string} branch
 */
export function commitsAhead(repo, branch) {
  const range = `HEAD...refs/heads/${branch}`;
  const args = ["rev-list", "--count", "--no-merges", "--cherry-pick", "--right-only", range];
  const out = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  return out.status === 0 ? Number(out.stdout.trim()) : 0;
}

const MERGER = "sandcastle/merger/";

/** @param {string} repo */
function mergerBranches(repo) {
  return git(repo, "for-each-ref", "--format=%(refname:short)", `refs/heads/${MERGER}`).split("\n").filter(Boolean);
}

/**
 * Ends the merge of `branch` that is in progress, if any; one of another
 * commit is not ours to end.
 * @param {string} repo
 * @param {string} branch
 */
function abortMergeOf(repo, branch) {
  const out = spawnSync("git", ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: repo, encoding: "utf8" });
  if (out.status === 0 && out.stdout.trim() === git(repo, "rev-parse", `refs/heads/${branch}`)) {
    spawnSync("git", ["merge", "--abort"], { cwd: repo });
  }
}

/**
 * What git says when `branch` is merged into the checked-out one, on one line;
 * undefined when it merges cleanly. Leaves no merge behind. Sandcastle's own
 * error only says that the merge failed.
 * @param {string} repo
 * @param {string} branch
 */
function mergeObstacle(repo, branch) {
  // A conflict in Sandcastle's own attempt leaves that merge in progress.
  abortMergeOf(repo, branch);
  // git merge wants an identity before it starts; this one never commits, so
  // a host without one would otherwise report that instead of the obstacle.
  const identity = ["-c", "user.name=sandcastle", "-c", "user.email=sandcastle@localhost"];
  const out = spawnSync("git", [...identity, "merge", "--no-commit", "--no-ff", branch], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  abortMergeOf(repo, branch);
  if (out.status === 0) return undefined;
  // git lists the files an error is about on tab-indented lines below it.
  const lines = `${out.stdout}\n${out.stderr}`.split("\n").filter((line) => /^(fatal:|error:|CONFLICT|\t)/.test(line));
  return lines.map((line) => line.trim()).join(" ") || undefined;
}

/**
 * Runs the merger, whose branch Sandcastle merges into the checked-out one at
 * the end. When that merge fails: one line naming the branch it kept and why.
 * Any other error is thrown on.
 * @param {string} repo
 * @param {() => Promise<unknown>} runMerger
 * @returns {Promise<string | undefined>}
 */
export async function mergeBackFailure(repo, runMerger) {
  const before = mergerBranches(repo);
  try {
    await runMerger();
    return undefined;
  } catch (error) {
    // Effect puts "(FiberFailure) " before the name.
    if (!(error instanceof Error) || !/\b(SyncError|MergeToHostTimeoutError)$/.test(error.name)) throw error;
    // By listing: the suffix in Sandcastle's log is not the kept branch's.
    const kept = mergerBranches(repo).filter((branch) => !before.includes(branch));
    const cause = (kept.length > 0 && mergeObstacle(repo, kept[0])) || error.message.replace(/\s+/g, " ").trim();
    return `MergeBackError: ${kept.join(", ") || `no ${MERGER}* branch`} kept, not merged: ${cause}`;
  }
}

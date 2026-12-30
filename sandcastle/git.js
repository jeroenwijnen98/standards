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

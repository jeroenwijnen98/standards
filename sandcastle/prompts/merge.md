# TASK

Merge the following branches into the current branch:

{{BRANCHES}}

For each branch:

1. Run `git merge <branch> --no-edit`
2. If there are merge conflicts, resolve them intelligently by reading both sides and choosing the correct resolution
<!-- shared: reinstall -->
4. Then run the full checks under FEEDBACK LOOPS once.
5. If a check fails, fix the issues before proceeding to the next branch

Resolve a conflict in place. While a merge is in progress (`git rev-parse -q --verify MERGE_HEAD`
prints a commit), never run `git stash`, `git checkout`, `git switch` or `git reset`: they can drop
`MERGE_HEAD`, and the merge then becomes an ordinary commit without the branch as its parent.
Edit the conflicted files, `git add` them, then `git commit --no-edit`.

Each `git merge` makes its own merge commit (after resolving a conflict, `git commit --no-edit`
makes it), so once the last branch is merged there is nothing left to commit.

# FEEDBACK LOOPS

<!-- project: Checks -->

<!-- shared: check rules -->

# ISSUES

What the branches solve; read one with `gh issue view <ID>` when a conflict leaves the intent open.
Leave them open: they are closed once the merge is pushed.

{{ISSUES}}

# DONE

Once you've merged everything you can, output <promise>COMPLETE</promise>.

# TASK

`main` and `origin/main` have diverged and conflict. You are on a branch at the tip of local
`main`, which holds what the nightly agents merged. Merge `origin/main` ({{SHA}}) into it, so
it can be pushed. `origin/main` holds what landed meanwhile, mostly the maintainer's own work.

1. Read what each side did before touching a conflict: `git log -p HEAD..{{SHA}}` for theirs,
   `git log HEAD --not {{SHA}}` for ours. The commits name their issues: read those with
   `gh issue view <ID>` where the diff leaves the intent open.
2. Run `git merge {{SHA}} --no-edit` and resolve every conflict so that both sides' intent
   survives. A decision `origin/main` makes (a renamed term, a dropped column, reworded text)
   also applies to the code only our side has: carry it through there.
<!-- shared: reinstall -->
4. Look for conflicts git does not see: a name one side renamed and the other still uses, two
   migrations with the same number, a test of behaviour the other side removed.
5. Run the full checks under FEEDBACK LOOPS and fix what fails, then commit the merge with
   `git commit --no-edit`. Fixes found after that are commits of their own.

# FEEDBACK LOOPS

<!-- project: Checks -->

<!-- shared: check rules -->

# DONE

This branch is pushed to `main` as you leave it. Output <promise>COMPLETE</promise> once
`git merge-base --is-ancestor {{SHA}} HEAD` succeeds, `git status` is clean and the checks pass.

When the two sides decide the same thing differently, and neither the commits nor the issues say
which decision stands, the choice is the maintainer's: name the files and both decisions in your
final message, then output <promise>BLOCKED</promise>.

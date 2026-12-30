---
name: merge
description: >-
  Lands the current sercher-extensions changes on main in the local checkout at
  ~/personal/sercher-extensions: commit, rebase onto local/main, run the
  targeted specs, then fast-forward push. Use whenever the user asks to merge or
  land the changes, in any wording ("merge", "commit and merge", "merge to
  main", "land it"). Not for review, preparation, passing checks or skill
  installation.
metadata:
  delta-action: land
---

# Merge sercher-extensions changes to main

Invoking this skill (via Merge Change, `/merge`, or an explicit request to merge or land) is the request and the permission to commit and push. Do not stop to ask whether the user wants to merge, and never reply that you are waiting for an explicit merge request. Stop only for the genuine blockers below.

## Destination

- Target: branch `main` of the non-bare checkout at `/Users/gggiii/personal/sercher-extensions`, reached through the worktree's `local` remote (`git config remote.local.url`).
- `remote.local.receivepack` is `git -c receive.denyCurrentBranch=updateInstead receive-pack`, so a push updates that checkout's working tree too. Confirm with `git config --get remote.local.receivepack` and stop if it is missing.
- That checkout is symlinked into sercher as `extensions/sercher-extensions`, so landing changes what the user's running sercher loads.
- Never push to `origin` (GitHub). Never force-push.
- History is linear: no merge commits, land by fast-forward only.

## 1. Preflight

1. `git -C /Users/gggiii/personal/sercher-extensions status --porcelain` must be empty. If not, stop and list the files: `updateInstead` would refuse or the user's edits there are at risk. Do not stash or clean them.
2. In the worktree, run `git status --porcelain` and `git log --oneline local/main..HEAD` (after step 3's fetch) to see what is being landed. If there is nothing to land, report that and stop.
3. Never touch ignored data: `.env` (written per worktree by `.agents/prepare`), `node_modules` and anything else in `.gitignore`. Don't stage anything ignored.

## 2. Commit uncommitted work

If the worktree has uncommitted changes that belong to the change being landed:

- Stage only those files (`git add <paths>`). If unrelated or unexpected changes are present and the scope is unclear, stop and ask which belong.
- Commit with a single `-m` (no editor): one short imperative line, no body, no bullet points.
- No `Co-Authored-By` or any Claude attribution line.

## 3. Rebase onto main

```sh
git fetch local
git rebase local/main
```

Conflicts: resolve automatically when the intended result is clear, keeping the unrelated work from both sides, then `git add` and `GIT_EDITOR=true git rebase --continue`. If intent is ambiguous, or a resolution would drop or reshape behaviour, run `git rebase --abort`, report the conflicting files and what's ambiguous, and stop: the changes have not merged.

`vendor-types.ts` is a hard copy of sercher's `src/extensions/extension.types.ts`. Never hand-merge it: take the side that matches sercher's current `main`, or regenerate it with `pnpm vendor-types <path to vendor-types.ts>` in `/Users/gggiii/personal/sercher`.

## 4. Verify

This repo has no test runner, typecheck or lint of its own. Specs run with sercher's vitest, rooted at the worktree:

```sh
pnpm -C /Users/gggiii/personal/sercher exec vitest run --globals --root "$PWD" --dir "$PWD" <spec files>
```

- Spec files are the `*.spec.ts` files in the folders of the changed extensions (`git diff --name-only local/main...HEAD`, under `<name>/`), given relative to the worktree. Include specs that were themselves changed. If a change touches `vendor-types.ts`, run every spec. If no relevant spec exists, say so.
- Never start sercher, `scripts/dev`, docker compose, a browser or Playwright. Flag UI changes for the user to check themselves.
- There is no CI in this repo; these specs are the required checks. All must pass on the exact commit being pushed. A failing, skipped or unrunnable check means do not push: report that the changes have not merged and why. Fix a failure only when it is clearly caused by the change and the fix is obvious; then commit it (same style) and rerun the checks.

## 5. Push

```sh
git push local HEAD:main
```

If it is rejected as non-fast-forward (main moved), go back to step 3 and rerun step 4 before pushing again. If rejected because the checkout is dirty, stop and report.

## 6. Confirm

- `git -C /Users/gggiii/personal/sercher-extensions rev-parse main` equals `git rev-parse HEAD`.
- `git -C /Users/gggiii/personal/sercher-extensions status --porcelain` is empty.
- Report the landed commit(s) (`git log --oneline` of what was pushed) and the checks that ran.

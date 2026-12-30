---
name: merge
description: >-
  Lands the current sercher-extensions changes on main in the main local
  checkout: commit, rebase onto local/main, run the format, lint, type and
  targeted spec checks, then fast-forward push. Use only when the user asks to
  merge or land the changes, in any wording ("merge", "commit and merge",
  "merge to main", "land it"). Not for review, preparation, passing checks or
  skill installation.
metadata:
  delta-action: land
---

# Merge sercher-extensions changes to main

Invoking this skill (via Merge Change, `/merge`, or an explicit request to merge or land) is the request and the permission to commit and push to the local checkout. Do not stop to ask whether the user wants to merge, and never reply that you are waiting for an explicit merge request. Stop only for the genuine blockers below.

## Destination

- Target: branch `main` of the main checkout, the non-bare repository the worktree's `local` remote points to. Its folder is the parent of the `.git` folder in `git config --get remote.local.url`. `<main-checkout>` below stands for that folder.
- If there is no `local` remote, stop and ask where to land. Don't fall back to another remote.
- `git config --get remote.local.receivepack` must contain `receive.denyCurrentBranch=updateInstead`, so a push updates that checkout's working tree too. Stop if it doesn't.
- Never push to `origin` (GitHub). Never force-push.
- History is linear: no merge commits, land by fast-forward only.

## 1. Preflight

1. `git -C <main-checkout> branch --show-current` must be `main`, and `git -C <main-checkout> status --porcelain` must be empty. If not, stop and report what you found: the push would be refused or put the user's edits at risk. Do not stash or clean them.
2. In the worktree, run `git fetch local`, `git status --porcelain` and `git log --oneline local/main..HEAD` to see what is being landed. If there is nothing to land, report that and stop.
3. Never touch or stage anything in `.gitignore`, such as `.env` and `docker-compose.override.yml`.

## 2. Commit uncommitted work

If the worktree has uncommitted changes that belong to the change being landed:

- Stage only those files (`git add <paths>`). If unrelated or unexpected changes are present and the scope is unclear, stop and ask which belong.
- Commit with a single `-m` (no editor): one short imperative line, no body, no bullet points.
- No `Co-Authored-By` or any AI attribution line.

## 3. Rebase onto main

```sh
git fetch local
git rebase local/main
```

Conflicts: resolve automatically when the intended result is clear, keeping the unrelated work from both sides, then `git add` and `GIT_EDITOR=true git rebase --continue`. If intent is ambiguous, or a resolution would drop or reshape behaviour, run `git rebase --abort`, report the conflicting files and what's ambiguous, and stop: the changes have not merged.

`vendor-types.ts` is a hard copy from sercher. Never hand-merge it: take the side that matches sercher's current `main`, or regenerate it as the comment at the top of the file describes. If no sercher checkout is available to compare with, stop and ask.

## 4. Verify

Run on the rebased HEAD (scripts from `package.json`, the same checks as `.github/workflows/checks.yml`):

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm vitest run <spec files>
```

- If dependencies are missing or `pnpm-lock.yaml` changed, run `pnpm install --frozen-lockfile` first.
- Spec files are the `*.spec.ts` files in the folders of the changed extensions (`git diff --name-only local/main...HEAD`). For a change in `shared/`, also include the specs of the extensions that import it. If no relevant spec exists, skip vitest and say so.
- Never run the whole suite (`pnpm test`); CI runs it once `main` is pushed to GitHub. Never start sercher, `scripts/dev`, `scripts/screenshots`, docker compose, a browser or Playwright. Flag UI changes for the user to check themselves.
- These local checks are the required checks. All must pass on the exact commit being pushed. A failing or unrunnable check means do not push: report that the changes have not merged and why. Fix a failure only when it is clearly caused by the change and the fix is obvious; then commit it (same style) and rerun all checks.

## 5. Push

```sh
git push local HEAD:main
```

If it is rejected as non-fast-forward (main moved), go back to step 3 and rerun step 4 before pushing again. If rejected because the checkout is dirty, stop and report.

## 6. Confirm

- `git -C <main-checkout> rev-parse main` equals `git rev-parse HEAD`.
- `git -C <main-checkout> status --porcelain` is empty.
- Report the landed commits (`git log --oneline` of what was pushed), the checks that ran, and that nothing was pushed to GitHub.

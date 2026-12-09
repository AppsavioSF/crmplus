# Backup of the state before the UI redesign

Taken 3 Dec 2026, before any redesign change. `Testing` was already level with `origin/Testing`, so nothing was pending to push or pull.

On 7 Dec 2026 the backup branches and tags were deleted from GitHub and from the local copy, so GitHub keeps only `main` and `Testing`. The offline files below are now the only backup of that state.

| What | Value |
|---|---|
| Testing at backup | `ad2b4a8` (an older commit that is still part of `Testing`) |
| main at backup | `01b71b6` (still the tip of `main`; Testing was 7 commits ahead of main) |
| Offline bundle | `C:\crmplus-backups\crmplus-pre-redesign.bundle` (all branches and tags as of 3 Dec; verified) |
| Source zip | `C:\crmplus-backups\crmplus-Testing-ad2b4a8.zip` (committed files at `ad2b4a8`; no `node_modules`, `dist` or untracked `.env` files) |
| Database | Not touched by the redesign (front end only). A database backup is taken by you in the Supabase dashboard. |

Deleted on 7 Dec 2026 (no commit was lost; each pointed at a commit that `main` or `Testing` already contains):
- branches `backup/pre-redesign-testing` (`ad2b4a8`) and `backup/pre-redesign-main` (`01b71b6`)
- tags `backup/pre-redesign-2026-12-03` (`ad2b4a8`) and `backup/pre-redesign-main-2026-12-03` (`01b71b6`)

## Roll back
- To the exact state before the redesign: the commits are still on GitHub, so `git switch -c restore ad2b4a8` (Testing as it was) or `git switch -c restore 01b71b6` (main as it is today).
- One phase of the redesign: revert its merge commit on `Testing`.
- Live site: Vercel > Deployments > promote the earlier deployment (instant rollback).
- From the bundle (works with no network): `git clone C:\crmplus-backups\crmplus-pre-redesign.bundle crmplus-restored`.

## Where the redesign work is
The redesign is merged into `Testing` (merge commit `f493a0f`, 7 Dec 2026) together with the commission invoice QA fixes (migration `20261207100000`, run on the live database). The local branches `redesign/ui` and `mdm-master-data` were deleted on 7 Dec 2026 because every commit on them is in `Testing`. `main` is not touched until you say so.

Also offline: `C:\crmplus-backups\testing-6d72336.bundle` is `origin/Testing` as it was just before this merge (`6d72336`, without the redesign or the QA fixes). To go back: `git clone C:\crmplus-backups\testing-6d72336.bundle`, or revert the merge commit `f493a0f` on `Testing`.

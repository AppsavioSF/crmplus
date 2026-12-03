# Backup of the current state before the UI redesign

Taken 3 Dec 2026, before any redesign change. `Testing` was already level with `origin/Testing`, so nothing was pending to push or pull.

| What | Value |
|---|---|
| Testing at backup | `ad2b4a8` |
| main at backup | `01b71b6` (Testing is 7 commits ahead of main) |
| Tags (on origin) | `backup/pre-redesign-2026-12-03` (Testing), `backup/pre-redesign-main-2026-12-03` (main) |
| Branches (on origin) | `backup/pre-redesign-testing`, `backup/pre-redesign-main` |
| Offline bundle | `C:\crmplus-backups\crmplus-pre-redesign.bundle` (all branches and tags; verified) |
| Source zip | `C:\crmplus-backups\crmplus-Testing-ad2b4a8.zip` (committed files at `ad2b4a8`; no `node_modules`, `dist` or untracked `.env` files) |
| Database | Not touched by the redesign (front end only). A database backup is taken by you in the Supabase dashboard. |

## Roll back
- Whole redesign: `git switch -c restore backup/pre-redesign-2026-12-03`, or reset `Testing` to the tag.
- One phase: revert its merge commit on `Testing`.
- Live site: Vercel > Deployments > promote the earlier deployment (instant rollback).
- From the bundle: `git clone C:\crmplus-backups\crmplus-pre-redesign.bundle crmplus-restored`.

Redesign work happens on `redesign/ui` and is merged into `Testing` at the end of each phase. `main` is not touched until you say so.

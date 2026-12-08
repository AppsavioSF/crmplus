# Transport Invoice <-> Transport Freight Invoice (Tasks)

One freight task per Transport Invoice, in the `tasks` table. Replaces the two unconnected freight lists found in the 2 Dec re-check (`monday-task-folder-analysis/recheck-2026-12-02.md`, section 4.1).

## What changed
| Before | After |
|---|---|
| The Transport Invoice screen made a "<invoice> - Transport Task" row in a monday-shaped copy (`board_items`, board 5027269319) that no Tasks screen reads. | It makes a real task (`freight_bill_check`) in `tasks`, linked to the invoice. The old copy is no longer written (kept as archive). |
| The Tasks board "Transport Freight Invoice" only showed tasks made from a dispatch's transporter invoice number. | It shows both kinds. Its "Transport Invoice" column shows the invoice name. |
| A dispatch and an invoice with the same bill number would each have raised a task. | One task. Whichever comes second links to the first. |
| Invoice edits never reached a task. | While the task is open (not Done, Cancelled, or Check = Cleared) it follows the invoice's name and Total Amount. |

### Rules
- **Link:** `tasks.transport_invoice_item_id` = the Transport Invoice's id (`board_items.item_id`, for example `app-18`), unique, so one task per invoice. The invoice's "link to Kaarthika Transport Freight Invoice" cell is set to `task-<task uuid>` with the task title.
- **Task content:** title "<invoice> - Transport Task", bill no. = invoice name, Check = Outstanding, amount = the invoice's Total Amount, due date = today + the freight type's default days (5).
- **Buyer:** the invoice's Buyer/to (or the trip's buyer) is matched to `buyer_master` by **exact normalized name** (case, spaces and punctuation ignored). One match: buyer set, Person = the buyer's Messenger (the existing rule). No match, or the buyer has no active Messenger: no buyer / no Person, `details.needs_assignment = true`, a task event, and a "Needs assignment" chip on the Freight board until a Person is set.
- **Idempotent:** the dedupe key `tinv:<invoice id>` and the unique index make a repeat call return the same task. An advisory lock stops two people racing.
- **Both workflows:** a freight task with the same normalized bill number (typed, or raised from a dispatch) is linked to the invoice instead of creating a new one; a dispatch whose transporter invoice no. matches an existing freight task links its dispatch and order to that task instead of creating another.
- **Sync:** only open tasks. Title follows the invoice name unless someone retitled it; bill no. follows unless edited; amount follows the invoice's Total Amount only while it still equals the amount last taken from the invoice (a hand-edited amount is never overwritten). Each sync is logged on the task.
- **History kept:** no task, event or notification is deleted or rewritten. The existing task `TASK-2026-0021` ("TI - 029") is linked in place.
- **Fallback:** if the database function is missing (migration not run), the page falls back to the old list and says so, so saving an invoice never fails because of it.
- **Permissions:** the function needs `order.manage` or `task.manage` (the same people who can raise an invoice). It switches the task guard's "system" mode on for the one insert/update (`app.system_task`), because the guard otherwise lets only task managers set an assignee or amount; this also lets the dispatch path raise its freight task for office staff.

## Files
| File | Change |
|---|---|
| `supabase/migrations/20261202100000_freight_task_from_transport_invoice.sql` | new: column + unique index; helpers; `task_guard` patch; `freight_task_for_invoice`; sync trigger on `board_items`; `dispatch_tasks` duplicate guard; backfill and report |
| `src/lib/boards.ts` | `createInvoiceTask` calls the function; falls back to the old list when it is missing; returns a message |
| `src/pages/TransportInvoices.tsx` | passes the Total Amount and the buyer name; shows the message |
| `src/pages/tasks/TaskQueue.tsx` | "Transport Invoice" column shows the invoice; "Needs assignment" chip |
| `src/pages/tasks/TaskDetail.tsx` | the invoice in the detail grid |
| `supabase/tests/local-harness/freight-invoice.mjs` | 40 checks |
| `supabase/migrations/20261202110000_freight_dispatch_match_invoice_name.sql` | dispatch guard also matches the invoice name |
| `src/pages/tasks/ChequeForm.tsx` | a cheque's Person is the buyer's Messenger first |

## Follow-up migration
`supabase/migrations/20261202110000_freight_dispatch_match_invoice_name.sql` (run after the first one, same way): the dispatch duplicate guard also matches a task's Transport Invoice name, not only its Transport Bill No. Only `dispatch_tasks()` changes. Do not re-run `20261202100000` afterwards without running this one again, because the first file defines the older version of that function.

## Migration (you run it; nothing here was run on the live database)
1. **Back up** (Supabase dashboard > Database > Backups, or `pg_dump`).
2. Copy the script to the clipboard (PowerShell, from `C:\crmplus\crmplus`):
   ```powershell
   Get-Content -Raw -Encoding UTF8 supabase\migrations\20261202100000_freight_task_from_transport_invoice.sql | Set-Clipboard
   ```
3. Supabase > SQL Editor > New query > paste > Run. It is one transaction (`begin` ... `commit`), re-runnable, and deletes nothing. **The last result shown is the migration report.**
   Or with psql (use the project's direct connection string):
   ```powershell
   psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase\migrations\20261202100000_freight_task_from_transport_invoice.sql
   ```
4. Expected report on today's data (read-only forecast on 2 Dec): `task_created` x 6 (TI-023 to TI-028, one per app-made row), `linked_existing_task` x 1 (TASK-2026-0021 to TI - 029), `summary_archived` 20, `archived_unmatched` x 2 (monday rows `2638055910` "New Invoice - Transport Task" and `2640654612` "New item": empty link, stay archived), and `needs_assignment` x 6: **none of the 7 invoices has a Buyer/to**, so all six new tasks will have no buyer or Person until someone assigns them.
5. Verify:
   ```sql
   select count(*) as linked_tasks from public.tasks where transport_invoice_item_id is not null;                      -- 7
   select count(*) as freight_tasks from public.tasks where task_type = 'freight_bill_check';                          -- 7
   select proname from pg_proc where proname in ('freight_task_for_invoice','freight_sync_from_invoice','freight_make_task'); -- 3 rows
   select position('app.system_task' in pg_get_functiondef('public.task_guard()'::regprocedure)) > 0 as guard_patched;   -- true
   ```
6. Deploy the app after the migration (the app works before it too, through the fallback).

### Roll back (if ever needed)
The migration only adds. To undo: `drop trigger trg_freight_sync_from_invoice on public.board_items; drop function public.freight_task_for_invoice(text,text,numeric,text), public.freight_sync_from_invoice(), public.freight_make_task(text,text,numeric,text), public.freight_link_invoice_cell(text,uuid,text);` and re-create `dispatch_tasks()` from `20261117170000` / the version in `20261125...`; the new column can stay. Tasks created by the backfill are ordinary tasks (cancel them in Tasks if unwanted).

## Test it
1. Tasks > Transport Freight Invoice: the six new tasks show the invoice (TI - 023 ...), each with a "Needs assignment" chip; TASK-2026-0021 shows TI - 029.
2. Transport Invoice > New entry: save an invoice. The message says a freight task was created; the task appears in Tasks with the amount; the invoice's "link to ... Freight Invoice" cell shows it. Save again with the same name: no second task.
3. Assign a Person on a flagged task: the chip disappears.
4. Dispatch and Billing: add a transporter invoice no. equal to an invoice that has a task: no second task.

## Limitations
- The Transport Invoice form has no Buyer/to field and today's invoices have none, so name matching rarely finds a buyer; new tasks are flagged and assigned by hand. (A later improvement: take the buyer from the invoice's Sales Confirmation.)
- The invoice's Total Amount is worked out in the browser and not stored on the invoice, so the task gets the amount at creation; the sync follows a stored Total Amount only if one is saved later.
- Invoices live in `board_items` (no foreign keys): the link is a stored id, so deleting an invoice row leaves its task (the task keeps working on its own).
- The 22 monday-imported freight rows and the 6 app-made rows stay in the old list as archive; the 6 are not deleted.
- Not run against the live database or a Supabase branch; tested on PGlite with stand-in tables.

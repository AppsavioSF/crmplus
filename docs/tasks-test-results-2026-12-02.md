# Tasks test run, 2 Dec 2026

The steps of `tasks-test-workflow.md`, run by Claude on a **local copy** of the database (Docker, all migrations through `20261202100000` applied) and the app on `localhost:5199`. Nothing was run against the live database or the live site. Test users: an admin, an Accounts person (task.manage), a field user (task.work only), two Messengers; buyers TEST Buyer A (Messenger One), B (Messenger Two), C (no Messenger).

**How steps were run:** screens and buttons were driven in the browser (forms, Actions menus, drawers, uploads); notifications, task rows and timing rules were checked in the database; the time-based rules were run with the guide's Appendix A helper.

## Result
**58 steps and flows run: 52 passed as written, 4 passed with a wording or description difference (2.4, 3.5, 5.3, 5.6; the guide is corrected), 1 did not match the guide (5.1, finding F1), 1 partly worked (6.8, finding F2).** The Transport Invoice page entry (6.1 in the browser) was not run; see "Not covered".

| Board | Steps | Result |
|---|---|---|
| 1 Monthly Visit | 1.1 to 1.12 | all pass |
| 2 Mill Invoice Delivery | 2.1 to 2.8 | all pass (2.1 saved by SQL, see limits; 2.4 wording differs) |
| 3 Commission Invoice Delivery | 3.1 to 3.5 | all pass (3.5 note wording differs) |
| 4 Payment Collection | 4.1 to 4.7 | all pass |
| 5 Cheque Collection | 5.1 to 5.7 | pass, with **finding F1** (Person) and a corrected group description |
| 6 Transport Freight Invoice | 6.1 to 6.8 | pass through the function and the Tasks board; 6.8 **partly** (finding F2); 6.1 not run through the Transport Invoice page |
| 7 Sample Delivery | 7.1 to 7.4 | all pass |
| 8 End-to-end | 4 flows | mill invoice, commission to cash and freight pass; visit to cash passes up to the payment tasks (see note) |
| 9 Permissions | 9.1 to 9.3 and 2.7 | all pass |

## Findings (both fixed on 2 Dec, see the end of this file)
**F1. A cheque made in the form gets Person = the collector, not the buyer's Messenger.** `ChequeForm.tsx` sets `assigned_to` to the collector (the person signed in, or "Collected by"), so the database rule that fills Person from the buyer's Messenger never applies. monday (A-27/A-28) fills Person from the Messenger. Seen: TEST-CHQ-1 for TEST Buyer A got Person = Local Admin. Impact: the Messenger is not told about the cheque. Suggested fix: in `ChequeForm.tsx` leave `assigned_to` empty when a buyer is chosen (or use the buyer's Messenger first).

**F2. The dispatch duplicate guard misses a freight task whose Transport Bill No. was edited.** The guard compares a dispatch's transporter invoice no. with the task's `bill_no`. The task made from Transport Invoice `TEST TI - 901` starts with bill no. = the invoice name; after someone edits the bill no. (step 6.5, `BILL-901`), a dispatch with `test ti-901` made a **new** task. A dispatch with `bill-901` matched and linked correctly. Suggested fix (new migration): also match the task's `transport_invoice` name in `dispatch_tasks()`, as the invoice function already does.

**Notes (not defects)**
- Visit escalation payment tasks are made with Amount 0 (the visit has no amount), so Balance shows "-" until someone enters the amount; the guide's flow "visit to cash" needs that step. monday also has no amount there.
- The Mill board's drawer says **Mark stuck / Back to working on it**; the row Actions menu says Block / Unblock. Guide corrected.
- A new task notifies its Person ("New task: ...") and a Person is told about each payment collected; monday has the second only.
- A payment bigger than the balance is accepted (Balance 0, Completed); zero or negative is refused.

## Differences in the guide (corrected)
2.4 button wording; 3.5 the mirrored payment note is "Recorded on commission invoice N"; 5.1 Person; 5.3 and 5.6 groups (a collected, deposited or bounced cheque sits in **In Progress**; only **Cleared** moves to **Collected**); 6.8 the match is on the Transport Bill No.

## Not covered, and why
- **Transport Invoice page "+ New entry"** (6.1 in the browser): needs the monday-style board data (trips, business units) that the local copy does not have. The same function the page calls was run as the signed-in admin and on the Tasks board.
- **2.1 in the dispatch dialog:** the local test item has no Sales Confirmation, so the entry was saved with the same SQL the dialog runs.
- **GPS (1.4, 1.5, 9.3):** the test browser has no GPS; a fixed location was supplied to the page.
- **The bell itself:** notifications were checked in the database (right recipient, text, once). The local realtime service was not running, so live bell updates were not seen.
- **Phone "Field view", e-mail/WhatsApp, the Rules and Messages panels** (hidden in the menu).
- **Real data:** nothing was run against production data.

## Environment
Docker local Supabase `crm-local` (ports 45321/45322), `vite` on 5199 with the local keys. Test data uses the prefix TEST and is only in the local copy.

## Fixes after the run
- **F1 fixed** in `src/pages/tasks/ChequeForm.tsx`: someone who manages tasks and picks a buyer leaves Person empty, so the database fills in the buyer's Messenger; the collector is the fallback (no buyer, or a buyer without an active Messenger). A field user still creates the task for themselves (the database only allows that). Checked in the browser on the local copy: TEST-CHQ-2 (TEST Buyer A) got Person = Messenger One; TEST-CHQ-3 (TEST Buyer C, no Messenger) got the collector.
- **F2 fixed** by migration `20261202110000_freight_dispatch_match_invoice_name.sql` (run it after `20261202100000`): `dispatch_tasks()` also compares a dispatch's transporter invoice no. with the task's Transport Invoice name. Checked on the local copy: a dispatch with `test  TI-901` raised no new task (4 stayed 4); a new bill no. still raised its own. The freight harness has 2 new checks (40 pass).

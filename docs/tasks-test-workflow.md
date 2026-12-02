# Tasks: test workflow, board by board

A simple script anyone can follow to test the seven Tasks boards the way they work on monday. Each board has numbered steps: **Do** this, you should **See** that, tick **OK**. Where monday has an automation, its name (A-1, A-2, ...) is shown so you can compare with `monday-task-folder-analysis/05-automation-inventory.md`.

Time needed: about 60 minutes for all seven boards. Test on the **Testing** site with records named **TEST ...** so they are easy to find and clean up.

---

## 0. Before you start

**Accounts**
| Who | Used for |
|---|---|
| Admin (or a user with `task.manage`) | every step unless it says "as a field user" |
| Field user (a user with `task.work` only, optional) | the "field user" steps |

**Test data to prepare once**
1. Two buyers in Master data > Buyers & Suppliers: **TEST Buyer A** with a **Messenger** (an active user) and **TEST Buyer B** with a *different* Messenger. Also **TEST Buyer C** with **no** Messenger.
2. One supplier (mill): **TEST Mill**.
3. An order item in Dispatch and Billing for TEST Buyer A (for the Mill and Commission steps).
4. An Accounts person: any active user. Set them in the Accounts field of each task you create.

**Where things are**
- Left menu > **Tasks** group: Monthly Visit, Mill Invoice Delivery, Commission Invoice Delivery, Transport Freight Invoice, Sample Delivery, Payment Collection, Cheque Collection.
- **New** button (top right of each board) makes a record. Each row has an **Actions** menu (Open, Start, Complete, Block, Reassign, Cancel; some boards add Mark delivered, Mark cleared, Approve feedback...).
- Opening a record shows tabs: **Details, Proof & GPS, Payments** (payment boards), **Cheque**, **Messages, Timeline**.
- Notifications appear under the **bell** (top right), signed in as the person being notified.

**Time-based automations** (A-2, A-3, A-4 to A-9, A-11, A-20) fire at fixed times (17:45, 18:00, 18:15, 18:30, 20:30, 22:15, 22:45 IST) and after fixed days. You do not have to wait: use the helper in **Appendix A** to move a TEST record back in time and run the rules once. Everything else (Person from the Messenger, proof upload, payments, cheque photo, freight outstanding) is immediate.

**Clean up** when you finish: cancel each TEST record from its Actions menu (or see Appendix B).

---

## 1. Monthly Visit (monday: visit log, reminders, escalation to Payment Collection)

| # | Do | See | OK |
|---|---|---|---|
| 1.1 | Monthly Visit > **New task**. Name `TEST visit 1`, Buyer **TEST Buyer A**, Accounts = any user. Save. | The row appears. **Person** is filled with Buyer A's Messenger (A-21). **Created Date** is today (A-1). Visited/Not Visited = **Not Visited**, Pending Payment = **No**. Buyer Messenger column shows the Messenger. | |
| 1.2 | Open the row, change Buyer to **TEST Buyer B**, save. | Person changes to Buyer B's Messenger (A-22). | |
| 1.3 | Change Buyer to **TEST Buyer C** (no Messenger). | Person is not overwritten by a blank; the visit still saves. | |
| 1.4 | Open > **Proof & GPS** > **Check in** (allow location). | GPS Check-In shows a location link; Check-In Time is set. | |
| 1.5 | Press **Check out**. | Check-Out Time is set, after the check-in time. | |
| 1.6 | Details tab: write a **Meeting Summary**, set **Visited Date** to today and Visited/Not Visited = **Visited**. Save. | Values saved and shown on the board. | |
| 1.7 | **A-2 not visited.** Make `TEST visit 2` (Not Visited). Run Appendix A, example 1 (17:46 today). | Bell of Person **and** Accounts: *"You have not visited yet."* once. Running it again adds nothing. | |
| 1.8 | **A-3 visited, 30 days.** On a Visited visit, backdate the Visited Date 30 days (Appendix A, example 2) and run the rules at 10:05. | Bell: *"you have visited and not collect the payment."* (Pending Payment need not be Yes.) | |
| 1.9 | **A-4 to A-6.** On a Visited visit set **Pending Payment = Yes**, backdate the Visited Date 30, then 45, then 60 days, running the rules at 18:05 / 22:20 / 22:50. | Each step: bell *"... visited and not collected the payment after N days"* (Person + Accounts) and a new **Payment Collection** task named `Monthly Visit - TEST visit ...` linked to the visit. Three steps = three payment tasks. | |
| 1.10 | **A-7 to A-9.** On a Not Visited visit with Pending Payment = Yes, backdate **Created Date** (Appendix A, example 3) by 30 / 45 / 60 days; run at 18:20 / 22:20 / 22:50. | Bell *"you have not visited and not collected the payment after N days"* and a Payment Collection task per step. | |
| 1.11 | Set a visit's status to **Completed** with Pending Payment = Yes and run the rules. | No reminder and no Payment Collection task (Completed is excluded). | |
| 1.12 | Open a visit that created a payment task. | The column **link to Payment Collection** lists the payment task numbers; opening the payment shows the visit as its Connected Board. | |

## 2. Mill Invoice Delivery (monday: carry the mill invoice to the buyer, upload proof)

| # | Do | See | OK |
|---|---|---|---|
| 2.1 | Dispatch and Billing: open the TEST item, **Partially Dispatch** with an **Invoice No.** (`TEST-MI-1`) and date. | A **Mill Invoice Delivery** task `Deliver mill invoice TEST-MI-1 (ORD-...)` appears. Invoice Number/Date are filled (read-only), Person = Buyer A's Messenger (A-23). | |
| 2.2 | Edit the dispatch entry and save without changing the invoice number. | No second task. | |
| 2.3 | Mill board > **New task** (manual): Name `TEST mill 1`, Buyer A, Accounts, Invoice Amount `5000`, Delivery Mode **Hand**. | Saved. Status shows monday's words: **Working on it / Stuck / Done**. | |
| 2.4 | In the task window press **Mark stuck**, then **Back to working on it** (in the row Actions menu: **Block**, then **Unblock**). | Status shows **Stuck**, then **Working on it** again. | |
| 2.5 | **A-10 proof.** Open `TEST mill 1` > Proof & GPS > **Upload file** (any image or PDF). | **Invoice Status** becomes **Delivered**. The Accounts person gets the bell *"Hey <name>, Mill Invoice is delivered"*. **Status stays Working on it** (as on monday). | |
| 2.6 | On another new Mill task use Actions > **Mark delivered**. | Invoice Status = Delivered without a file. | |
| 2.7 | As a **field user**, try **Complete** on a Mill task with no proof. | Refused: *"Upload the proof before completing this task."* (CRM+ is stricter than monday.) | |
| 2.8 | Check that a delivered task is not reported as overdue. | No "Overdue" notification for it. | |

## 3. Commission Invoice Delivery (monday: hand over the commission invoice, acknowledgement, chase payment)

| # | Do | See | OK |
|---|---|---|---|
| 3.1 | CRM > **Commission Invoices** > New commission invoice for the TEST buyer (with a billable line) > Generate. | A task `Deliver commission invoice N - <party>` appears under **Commission Invoice Delivery**: Commission Invoice No., Invoice Date and Commission Amount filled, Person = the buyer's Messenger (or you), Accounts = the invoice's creator. | |
| 3.2 | Cancel that commission invoice (Actions > Cancel invoice, reason). | Its delivery task is **Cancelled**. | |
| 3.3 | On a live delivery task set **Acknowledgement Received = Yes** and upload a photo. | Saved; the task is marked delivered/Done by the photo (CRM+ extra rule). | |
| 3.4 | **A-11.** On a delivery task tick **Pending Payment Status**, backdate Created Date 0 days and run Appendix A at 18:35. | Bell *"Payment is pending for this record."* (Person + Accounts) and a **Payment Collection** task `Commission Invoice - <task title>` linked to it. | |
| 3.5 | On the commission invoice, **Record payment** for part of the amount. | The payment shows on the invoice. If the follow-up Payment Collection task exists, the same amount appears on it (note "Recorded on commission invoice N"). Paying the rest on the follow-up task completes it and the invoice shows Payment Pending 0. (If the follow-up is made after the payment, the amount arrives as "Already collected on commission invoice N".) | |

## 4. Payment Collection (monday: money to collect, ageing, notify on collection)

| # | Do | See | OK |
|---|---|---|---|
| 4.1 | **New payment**: Name `TEST pay 1`, Buyer A, Amount `1000`, Accounts, Invoice Number `TEST-1`. | Saved. **Start Date** = today (A-13). Payment Status **Outstanding**, Balance **1,000**, Amount Collected 0. | |
| 4.2 | Open > **Payments** tab > **Add payment** `400`, mode **Cash**. | Amount Collected **400**, Balance **600**. Bell for Person and Accounts (not for you): *"Amount collected is 400"* (A-14). | |
| 4.3 | Add a second payment `600`, mode **Online**. | Balance 0, Payment Status **Completed**, **End Date** = today (A-15), Days Aging shows the days open. | |
| 4.4 | Try to type a number straight into Amount Collected (edit form or database). | Not possible / refused: *"Record a payment instead of editing the amount collected."* | |
| 4.5 | On a payment task add a **subitem**, change its status, delete it (asks to confirm). | Works. Subitems are only on Payment Collection and Cheque Collection. | |
| 4.6 | **Connected Boards**: in the form pick a Monthly Visit as the source. | The payment shows the visit; the visit's "link to Payment Collection" shows the payment (both ways). | |
| 4.7 | Try to add a payment of `0` or a negative amount. | Refused: *"Enter an amount more than zero."* (A payment bigger than the balance is accepted; the balance then shows 0 and the status Completed.) | |

## 5. Cheque Collection (monday: collect, deposit, clear; photo marks it collected)

| # | Do | See | OK |
|---|---|---|---|
| 5.1 | **New cheque**: Buyer A, Cheque Number `TEST-CHQ-1`, Bank, Cheque Date, Amount `2500`, Accounts. | Row in group **To Collect** (status Pending). **Known difference from monday:** Person is the collector (the person signed in), not Buyer A's Messenger (see test results F1). | |
| 5.2 | Try a collection date in the future. | Refused. | |
| 5.3 | **A-17.** Upload the cheque **photo** (Proof & GPS). | Status **Collected**; the row moves from **To Collect** to **In Progress** (collected, deposited and bounced cheques are In Progress); Accounts get the bell *"Your Check for <name> is Collected"*. | |
| 5.4 | Actions > **Mark deposited** and press the button with the bank, slip number and date empty. | Not accepted: the three fields are required (the database also refuses: *"Enter the bank and the slip number for a deposited cheque."*). CRM+ is stricter than monday here. | |
| 5.5 | Deposit with bank + slip number. | Status **Deposited**. | |
| 5.6 | Actions > **Mark cleared**. | Status **Cleared**, cleared date set; the row moves to group **Collected**. | |
| 5.7 | Add a subitem to a cheque. | Works. | |

## 6. Transport Freight Invoice (monday: check each transporter bill)

| # | Do | See | OK |
|---|---|---|---|
| 6.1 | **Transport Invoice** page > **+ New entry**: pick a trip, Type, Rate, Bag Weight; Save. | Message *"Freight task TASK-... created."* The invoice's "link to ... Freight Invoice" shows the task. | |
| 6.2 | Tasks > **Transport Freight Invoice**. | The task `<invoice> - Transport Task` is there, **Transport Invoice** column shows the invoice, Check = Outstanding. A **Needs assignment** chip shows if no buyer was matched. | |
| 6.3 | Save a Transport Invoice with the same name again (or press save twice). | No second task. | |
| 6.4 | Open the flagged task, **Reassign** to a Person. | The chip disappears. | |
| 6.5 | Fill **Transport Bill No.**, **Transport Amount**, **Load Reference**, upload **Delivery Proof**, set **Status** Yes/No. | Saved on the board. | |
| 6.6 | **A-18.** On a task that has a Person and Accounts, set **Check = Cleared**, then back to **Outstanding**. | When it changes to Outstanding, bell for Person and Accounts: *"Hey <name>, The payment for <task> is Outstanding"*, once. | |
| 6.7 | Actions > **Mark cleared**. | Check = Cleared. | |
| 6.8 | Dispatch and Billing: add a dispatch entry whose **transporter invoice no.** equals the task's **Transport Bill No.** (case and spaces ignored). | No second freight task; the existing task now also links the dispatch and order. A different bill number makes its own task. **Known limitation:** if someone changed the task's Transport Bill No., a dispatch with the invoice name makes a new task (test results F2). | |

## 7. Sample Delivery (monday: samples from mills, feedback after 7 days)

| # | Do | See | OK |
|---|---|---|---|
| 7.1 | **New task**: Name `TEST sample 1`, Buyer A, Supplier TEST Mill, Sample Quality/Type/Lot, **Delivery Date** today, Accounts. | Saved. Person = Buyer A's Messenger (A-29). **Feedback Due Date** = Delivery Date + 7 days. Feedback Status **Pending**. | |
| 7.2 | **A-20.** Backdate the Delivery Date 7 days and run Appendix A at 20:35. | Bell for Person and Accounts: *"The sample TEST sample 1 feedback is due."* once. | |
| 7.3 | Make a second sample, Actions > **Approve feedback**, backdate and run again. | No reminder for the approved sample. | |
| 7.4 | Approve a sample and look for a lead. | Nothing is created (monday's "Approved creates a Qualified lead" points at a deleted board and cannot work there either). | |

---

## 8. End-to-end flows (do these last)

| Flow | Steps | See |
|---|---|---|
| **Mill invoice** | Dispatch with Invoice No. > Mill task > upload proof | Mill task made, then Delivered, Accounts told |
| **Commission invoice to cash** | Commission invoice > delivery task > tick Pending Payment > run 18:30 rule > record payments | Delivery task, then Payment Collection task, then Completed with End Date |
| **Visit to cash** | Visit (Pending = Yes) > escalation steps 30/45/60 > payment tasks > record payments | Three payment tasks; paying them completes each |
| **Freight** | Transport Invoice > freight task > assign > Outstanding > Cleared | One task, bell once, Cleared |

## 9. Permissions (as a **field user**)
| # | Do | See |
|---|---|---|
| 9.1 | Open Tasks | Only boards/tasks assigned to you; the Rules and Messages views are not shown |
| 9.2 | Try to **Reassign**, change an amount or Cancel | Not offered / refused: "Your account can update the status, notes and details of a task, not its assignment or amounts" |
| 9.3 | Start, add notes, check in, upload proof on your own task | Allowed |

---

## Appendix A: move a TEST record in time, then run the rules (run in the Supabase SQL editor)
The rules read the dates stored on the task. Each example changes **only records whose title starts with TEST** and then runs the rules once as if it were the given time (IST). The rule run looks at every task, so do this when no real task is waiting on the same date.

```sql
-- Example 1: A-2 "not visited" (fires on the Created Date at 17:45)
select public.run_task_rules((((now() at time zone 'Asia/Kolkata')::date)::text || ' 17:46+05:30')::timestamptz);

-- Example 2: A-3 and A-4 to A-6 (a Visited visit): move the Visited Date back N days (use 30, 45, 60), then run at 18:05
update public.tasks set details = details || jsonb_build_object('visited_on', ((now() at time zone 'Asia/Kolkata')::date - 30)::text)
 where task_type = 'monthly_visit' and title like 'TEST%';
select public.run_task_rules((((now() at time zone 'Asia/Kolkata')::date)::text || ' 18:05+05:30')::timestamptz);

-- Example 3: A-7 to A-9, A-11, A-20 (Created Date / start date based): move the Created Date back N days, then run
update public.tasks set start_date = (now() at time zone 'Asia/Kolkata')::date - 30
 where task_type = 'monthly_visit' and title like 'TEST%';            -- visits (use 30, 45, 60)
update public.tasks set start_date = (now() at time zone 'Asia/Kolkata')::date
 where task_type = 'commission_invoice_delivery' and title like 'TEST%';  -- A-11: Created Date itself, run at 18:35
update public.tasks set details = details || jsonb_build_object('delivery_date', ((now() at time zone 'Asia/Kolkata')::date - 7)::text)
 where task_type = 'sample_delivery' and title like 'TEST%';          -- A-20: run at 20:35
select public.run_task_rules((((now() at time zone 'Asia/Kolkata')::date)::text || ' 22:50+05:30')::timestamptz);
```
Run times that match the rules: A-2 17:45 | A-3 10:00 | A-4 18:00 | A-7 18:15 | A-5/A-8 22:15 | A-6/A-9 22:45 | A-11 18:30 | A-20 20:30. A rule fires only once per record and date, so repeat tests need a fresh TEST record (or another backdate).

## Appendix B: clean up
Preferred: Actions > **Cancel task** on each TEST record, and cancel the TEST commission invoice. To remove the TEST tasks completely (owner only, after a backup):
```sql
delete from public.tasks where title like 'TEST%';
```

## Appendix C: result sheet
| Board | Steps passed | Steps failed (number + what you saw) | Tester / date |
|---|---|---|---|
| 1 Monthly Visit | | | |
| 2 Mill Invoice Delivery | | | |
| 3 Commission Invoice Delivery | | | |
| 4 Payment Collection | | | |
| 5 Cheque Collection | | | |
| 6 Transport Freight Invoice | | | |
| 7 Sample Delivery | | | |
| 8 End-to-end | | | |
| 9 Permissions | | | |

When a step fails, write the step number, what you did, what you expected and what you saw, and attach a screenshot.

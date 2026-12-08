# The landing dashboard

Built from `docs/dashboard-plan.md` (accepted 2 Dec 2026): custom 3D-style SVG icons, an in-house SVG chart kit, count-up and draw-in animation, one permission-aware database function.

## What the user sees
`/` is now the dashboard for every signed-in user (menu: Dashboards > Overview). The old Pipeline placeholder board (`Home.tsx`) was removed on 2 Dec 2026.

- **Header:** greeting by India-time hour, the dates covered, "updated hh:mm", a period switch (7 days, 30 days, 90 days, This month), Refresh, and an **Animations** on/off tick (remembered in the browser; also off when the system asks for reduced motion).
- **Needs your attention:** overdue tasks, cheques to deposit, collection overdue, commission bills to raise, dispatches past their date, deals waiting over 7 days for a confirmation, lead follow-ups overdue. Each opens the list behind it; "All clear" when none.
- **Number cards** (each opens its list): Revenue (commission invoiced, cancelled excluded) with 6-month trend and change versus the previous period; Outstanding collection; Receipts; Dispatched; Open deals / leads; Open tasks; Cheques to deposit; Commission bills to raise.
- **Graphs:** revenue by month (area), collection aging (bars), dispatched per day and receipts per day for 14 days (bars), enquiry-to-cash funnel for the period, tasks by board and status (stacked bars with a ring), highest outstanding buyers.
- **Lists:** My work (your open tasks, soonest first) and recent activity on tasks.
- **By permission:** a block shows only if the person may see its data; a field user (task.work only) sees tasks only. A person with no permissions sees a short "nothing to show yet" note.
- **Motion:** numbers count up and charts draw in when a card first scrolls into view; icons tilt on hover and float slowly; everything stops with the toggle or the system setting.

## Files
| File | What |
|---|---|
| `supabase/migrations/20261203100000_home_dashboard.sql` | `home_dashboard(p_from, p_to)` (read-only, permission-gated) and a one-line fix to `sales_followup_dashboard` so its revenue tile leaves out cancelled invoices (the same figure as the new dashboard) |
| `src/pages/Dashboard.tsx`, `src/styles/dashboard.css` | the page and its styles (lazy-loaded: about 11 KB gzipped) |
| `src/components/dash/Icon3D.tsx` | 12 icons: revenue, collection, dispatch, billing, leads, deals, confirm, tasks, cheque, visit, alert, people; 7 tones |
| `src/components/dash/charts.tsx` | Sparkline, AreaChart, BarChart, StackedBars, HBars, Donut, Funnel (text alternative and keyboard tooltips on each) |
| `src/components/dash/hooks.ts` | animation toggle, in-view detection, count-up |
| `src/lib/dash.ts`, `src/lib/dashFallback.ts` | types, ₹ formats (lakh / crore), period maths, and the fallback |
| `src/App.tsx`, `src/components/AppShell.tsx` | `/` route and the Overview menu entry (the Pipeline route, menu entry, page and its two types are gone) |
| `supabase/tests/local-harness/home-dashboard.mjs` | 38 checks |

## Before the migration is run
The page still works: it falls back to the figures the older dashboards return and the task counts (no graphs, no period switch) and says why.

## Migration (you run it; not run on the live database)
1. Back up the database.
2. Put the script on the clipboard (PowerShell, from `C:\crmplus\crmplus`):
   ```powershell
   Get-Content -Raw -Encoding UTF8 supabase\migrations\20261203100000_home_dashboard.sql | Set-Clipboard
   ```
3. Supabase > SQL Editor > paste > Run. One transaction, safe to re-run, writes no data; it creates `home_dashboard` and replaces `sales_followup_dashboard` with the same function plus one condition.
4. Check:
   ```sql
   select to_regprocedure('public.home_dashboard(date,date)') is not null as function_exists,
          position('cancelled' in pg_get_functiondef('public.sales_followup_dashboard()'::regprocedure)) > 0 as sales_tile_fixed;
   ```
   Both `true`. Then reload the app: the banner is gone and the graphs show.

## Tests run (2 Dec 2026)
- `node home-dashboard.mjs`: 38 checks: signed-out refused; no-permission user gets no blocks; field user gets only their own tasks; office staff get collection, dispatch and all tasks but not revenue; revenue leaves out cancelled invoices and uses net where there is one; previous-period and 7-day maths; aging buckets, top buyers, receipts, cheques; dispatch pending / overdue / by day; commission bills; leads, deals, confirmations; funnel; tasks (open, overdue, due today, mine, recent); period validation; anonymous callers have no execute.
- Browser on a local copy of the database: admin (all blocks), field user (tasks only), the fallback with the function removed, light and dark themes, phone width (single column, no sideways scroll), the period switch (7 days), the animation toggle (animations stop, choice remembered).
- The other suites still pass (freight 40, commission 121, Tasks); `tsc` and `vite build` pass.

## Limits
- Not run on the live database or site; the migration is for you to run.
- With little data the graphs are sparse (empty ones say "Nothing recorded in this period").
- Dispatch quantities add different units together (as the older dashboards do).
- Returns are not netted (kept as monday). Revenue is commission invoiced, not sales value.
- The local realtime service was not running, so live bell updates were not seen (unrelated to the dashboard).
- Not yet built from the plan: sales target vs actual, margin, expenses (no data source), a per-user layout, and a realtime refresh (a refresh button and a refresh when the tab comes back, at most once a minute, are there).

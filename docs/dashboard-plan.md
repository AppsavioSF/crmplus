# Plan: the CRM+ landing dashboard (3D icons, animation, number graphs)

Status: accepted 2 Dec 2026 and built (first version): see docs/dashboard.md.

## 1. Goal
The first screen after sign-in is a dashboard where each person sees what needs doing and how the business is doing: the numbers that matter, trends as graphs, and a way into the screen behind every number. Polished look: 3D-style icons, smooth animation, graphs for the numbers.

## 2. Where we start
| Today | Detail |
|---|---|
| Landing page `/` | `Home.tsx`, the "Pipeline" board. It is a placeholder: stage columns with a note that the deal tables are "the next build step". |
| Menu "Dashboards > Overview" | points at `/` and needs `deal.read`. |
| Existing dashboards | Sales follow-up, Billing & dispatch, Collection, Staff performance (plus Collection/Office activity). They show **snapshot tiles** from RPCs (`sales_followup_dashboard`, `billing_dispatch_dashboard`, `collection_dashboard`, `staff_performance`); the RPCs already return only the parts the user may see. |
| Charts / animation / icons | no chart library, no animation library; icons are flat inline SVG paths in `AppShell.tsx`; light and dark themes exist (`--brand`, `--surface`, `--ink` tokens); a global `prefers-reduced-motion` rule exists. |
| Data volume | small (22 leads, 4 deals, 15 orders, 7 commission invoices, 28 tasks), so charts will look sparse until real use. |
| Missing for graphs | the three RPCs give totals, not **time series** (revenue by month, dispatch and receipts by day, funnel counts, tasks by board). |

## 3. The page (desktop; one column on a phone)
```
┌ Good morning, <name>        Today · 7 days · 30 days · This month        ⟳ updated 10:42 ┐
│ ┌ Needs your attention ─────────────────────────────────────────────────────────────┐ │
│ │ [3D bell] 6 overdue tasks   [3D doc] 3 confirmations pending   [3D cheque] 2 to deposit │ │
│ └───────────────────────────────────────────────────────────────────────────────────┘ │
│ ┌KPI──────┐ ┌KPI──────┐ ┌KPI──────┐ ┌KPI──────┐   each: 3D icon, count-up number,      │
│ │Revenue  │ │Outstand.│ │Dispatch │ │Open     │   change vs last period, mini trend,   │
│ │₹4.2 L ▲ │ │₹18 L    │ │pending  │ │deals 12 │   click = the list behind it           │
│ └─────────┘ └─────────┘ └─────────┘ └─────────┘                                         │
│ ┌ Revenue, last 6 months (area) ─────────┐ ┌ Collection aging (stacked bars) ────────┐ │
│ ┌ Dispatch vs receipts, 14 days (bars) ──┐ ┌ Sales funnel: lead→deal→SC→dispatch→bill→paid ┐
│ ┌ Tasks by board and status (bars) ──────┐ ┌ Today's work: my tasks due / overdue ───┐ │
│ ┌ Recent activity (timeline) ────────────┐ ┌ Top buyers by outstanding ──────────────┐ │
└──────────────────────────────────────────────────────────────────────────────────────┘
```
**Role-aware.** Each block shows only if the user holds the permission behind its data (the same rule the existing RPCs use). A field user (task.work only) gets a "My day" layout: my tasks today, overdue, check-in shortcut, my notifications. Admin and management see everything.

### Cards and numbers (definitions)
| Card | Number | Source | Click goes to |
|---|---|---|---|
| Revenue | commission invoiced this period (cancelled excluded), vs previous period, 6-month trend | `commission_invoices` | Commission Invoices |
| Outstanding collection | ₹ outstanding, of which overdue; aging buckets | existing `collection_dashboard` logic | Collection dashboard |
| Receipts | received today / this period; 14-day bars | `order_payments` | Collection activity |
| Cheques to deposit | count, ₹, oldest days | `task_cheques` | Cheque Collection |
| Pending dispatch | items and balance qty; overdue | existing billing/sales RPC logic | Dispatch and Billing |
| Pending commission bills | count, ₹ | `pending_commission_bills()` | Pending commission bills |
| Leads and deals | new, pending follow-up, open deals by stage | `leads`, `deals` | Leads / Deals |
| Confirmations | pending, older than 7 days | `sales_confirmations` | Sales Confirmation |
| Tasks | open, overdue, due today; by board | `tasks` | Tasks board |
| Funnel | counts at each step in the period | leads, deals, SCs, order_dispatches, commission_invoices, payments | each list |

## 4. Look and feel
### 4.1 3D icons (decision needed)
| Option | What it is | Weight | Verdict |
|---|---|---|---|
| **A. Custom 3D-style SVG icon set** (recommended) | about 12 icons drawn as layered SVG: gradient body, highlight, inner shadow, soft drop shadow; colours from the theme tokens so light and dark both look right; a small CSS tilt on hover | 1-2 KB each, no dependency, crisp at any size | best fit; we can make them in-house |
| B. Pre-rendered 3D images (PNG/WebP) | a purchased or generated 3D set | 150-300 KB for 12 icons x 2 themes; fixed colours | richest look, but licensing/asset work and weaker dark mode |
| C. Real-time 3D (three.js / WebGL) | rotating models | +600 KB, battery cost, accessibility issues | not recommended for a work screen |

Icon set: Revenue (coin stack), Collection (wallet with rupee), Dispatch (truck), Billing (invoice), Leads (funnel), Deals (handshake), Confirmations (checked document), Tasks (checklist), Cheques (cheque leaf), Visits (map pin), Alerts (bell), People (staff).

### 4.2 Animation
- **Count-up numbers** on first view (about 0.8 s, ease-out, Indian grouping, ₹ lakh / crore short form on small cards).
- **Charts draw in**: lines trace, bars grow, donut sweeps; tooltips follow the pointer or keyboard focus.
- **Cards enter in a stagger** (small fade and rise); a skeleton shimmer while loading; a brief pulse when a number changes after a refresh.
- **Icons**: a slow idle float and a hover tilt; nothing loops fast.
- **Rules:** only transform and opacity (smooth on low-end PCs), animations start when a card scrolls into view, everything respects `prefers-reduced-motion` (already global) and a small "Animations: on/off" toggle in the dashboard header.

### 4.3 Graphs
A small in-house SVG chart kit (no library): `Sparkline`, `AreaChart` / `LineChart`, `BarChart` (grouped and stacked), `Donut` / `Gauge`, `Funnel`. Reasons: the app has no chart dependency and its main bundle already warns about size; the dashboard needs about six chart types; theme colours and dark mode come for free. Each chart has an accessible title, a keyboard-reachable tooltip and a "show as table" fallback. Alternative if you prefer a library: Recharts (about +110 KB gzipped) with the same look applied through our tokens.

## 5. Data layer
- **One new function** `home_dashboard(p_from date, p_to date)` returning JSON blocks, each included only if the user may see it (same permission checks as today's RPCs). Dates use India time.
- Blocks: `attention`, `kpis`, `revenue_by_month` (6), `dispatch_by_day` (14), `receipts_by_day` (14), `aging`, `funnel`, `tasks_by_board`, `my_tasks`, `top_outstanding_buyers`, `recent_activity`.
- Reuse the logic of the existing RPCs (move shared pieces into helper functions) so the dashboard number and the old dashboard number cannot differ. Returns are **not** netted (kept as monday); cancelled and old per-order commission invoices follow the Commission Invoices rules.
- One round trip per load; the page caches for 60 s and refreshes on focus and on a manual refresh. A realtime push is optional later.
- Indexes checked on `commission_invoices(invoice_date)`, `order_payments(paid_on)`, `order_dispatches(dispatch_date)`, `tasks(status, due_date)`.
- No faked numbers: empty data shows an empty state ("No commission invoiced yet"), as `Home.tsx` already promises.

## 6. Routing and menu
- `/` becomes the Dashboard for every signed-in user (menu entry "Overview", no `deal.read` needed; blocks gate themselves).
- The old Pipeline placeholder was moved to `/pipeline` first and then removed altogether (2 Dec 2026): the Deals board covers the deal stages.
- The four older dashboards stay as drill-downs ("See details"); post-login redirect goes to `/`.

## 7. Phases (about 10-12 working days; a first useful version in 5-6)
| Phase | Work | Days |
|---|---|---|
| 0 | Decisions (icons, charts, KPI list); wireframes in light and dark; icon set designed | 1-2 |
| 1 | Chart kit and animation helpers (count-up, in-view, stagger, skeleton), with a small gallery page | 2 |
| 2 | `home_dashboard` function, helper refactor, SQL tests (permission gating, totals equal the source lists, IST boundaries) | 2 |
| 3 | Page: header and period switch, attention strip, KPI cards, charts, lists, role layouts, drill-down links, route and menu change | 3 |
| 4 | Polish: dark mode, mobile layout, accessibility, performance budget, reduced-motion, empty and error states | 1-2 |
| 5 | Test pass (browser, both themes, three roles), docs | 1 |

**First version (days 1-6):** attention strip, 6 KPI cards with 3D icons and count-up, revenue trend, aging and tasks charts, role gating, new landing route.

## 8. Quality bars
- Dashboard code is lazy-loaded and under about 60 KB gzipped; first paint with skeletons in under 1.5 s on the office PC; one RPC call.
- Colour contrast AA in both themes; every chart has a text alternative and a table view; live updates announced politely (`aria-live`).
- Works at phone width (single column, "My day" first) and with 0 data.
- Tests: SQL harness for the function; browser pass on the local copy (three roles, both themes, reduced motion on); screenshots saved for review.

## 9. Risks and open points
- **Little data today**, so charts look sparse; use empty states, and an optional local demo-data script (never in production).
- **3D icons** are the biggest look-and-feel choice (section 4.1).
- Some wanted numbers have no source yet (for example sales target vs actual, margin). They can be added once the data exists.
- The older dashboards will overlap with the new cards; they stay as detail pages so nothing is lost.

## 10. Decisions needed
1. **3D icons:** A (custom 3D-style SVG, recommended), B (image set) or C (real 3D, not advised)?
2. **Charts:** in-house SVG kit (recommended) or Recharts?
3. **Who is the main audience** of the landing page: owner/management, office staff, or field staff? (Sets which blocks come first; the plan serves all three by role.)
4. **KPI list:** keep the ten above, or add/remove any (for example sales target, expenses)?

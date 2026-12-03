# Design system: Salt and pepper (redesign phases 1 to 8)

Palette chosen by you: white `#FFFFFF`, light grey `#D4D4D4`, mid grey `#B3B3B3`, pepper `#2B2B2B`. Review page: `/design` (signed in; reads no data).
Theme: account menu > Theme (Light / Dark / System) and Row density (Comfortable / Compact), both kept in the browser.

## How the palette is used
| Token | Light | Dark | Use |
|---|---|---|---|
| `--surface` / `--ground` | `#FFFFFF` / `#F5F5F5` | `#222222` / `#1A1A1A` | cards, page |
| `--surface-3`, `--border-strong` | `#EDEDED`, `#D4D4D4` | `#333333`, `#4A4A4A` | hover, tracks, rules (D4D4D4 is the light grey) |
| `--border-input` | `#B3B3B3` | `#5C5C5C` | input borders (B3B3B3 is the mid grey) |
| `--ink` / `--brand` | `#2B2B2B` (pepper) | `#F5F5F5` | text, primary buttons, active menu, links |
| `--ink-2`, `--ink-3` | `#555555`, `#6B6B6B` | `#D4D4D4`, `#A3A3A3` | secondary text, hints |
| `--good --warn --crit --info` | muted green, amber, red, blue | lighter versions | meaning only: status pills, warnings, charts, the "attention" strip |

Two greys (`#F5F5F5`, `#EDEDED`) and the muted state colours are additions to your four, needed for large surfaces and for status meaning. Dark mode is the same idea inverted (pepper-and-white swap roles).

**Contrast (WCAG AA, 4.5:1 for text):** checked for ink, ink-2, ink-3 on ground, surface and surface-3, the primary button, and good / warn / crit / info on surface and on their tint, in both themes. All pass (lowest 4.50). Exception: input borders (`#B3B3B3` on white, about 2.1:1) follow your palette; the focus ring and text carry the state, and this is below the 3:1 guideline for component outlines. Say if you want a darker input border.

## Where things live
| File | What |
|---|---|
| `src/styles/tokens.css` | all colour, type, space, radius, shadow and motion tokens (light, dark, no-script fallback) |
| `src/theme/ThemeProvider.tsx` | theme and density choice, Light/Dark/System and Comfortable/Compact switches |
| `index.html` | inline script applying theme and density before first paint |
| `src/index.css` | component and page styles (second slate palette, `--primary-bg`, `--tone-*` blocks removed) |
| `src/styles/shell.css` | app frame: sidebar, icon rail, phone menu, bottom bar, top bar, breadcrumb, command palette, skip link |
| `src/styles/ui.css`, `src/ui/*` | the component layer: Button, Badge, StatusLabel, Card, PageHeader, EmptyState, Skeleton, Stat, Segmented, ErrorBoundary, `useFocusTrap`, `useTableA11y` |
| `src/components/CommandPalette.tsx` | Ctrl+K search |
| `src/lib/pdfTheme.ts` | printed-document colours |

## What was done, by phase
| Phase | Done |
|---|---|
| P1 Foundations | tokens, self-hosted Inter (no Google Fonts), theme provider and switch, restyled buttons, fields, tables, chips, alerts, status pills (soft tint plus dot), uppercase micro-labels removed, `/design` page |
| P2 Shell | menu regrouped by job (Home, Sales, Operations, Work, Finance, Reports, Master data, Administration; Transport Invoice and Transporter Type Details moved out of Administration; "My tasks" added); collapsible icon rail; phone menu and bottom bar; breadcrumb; Ctrl+K palette (screens, deals, SCs, leads, dispatch orders, commission invoices, buyers, suppliers); sign-in side panel in pepper |
| P3 Dashboard | 3D icons recoloured to graphite and silver, with muted green / amber / red only where colour means something; charts use the token palette |
| P4 Data screens | one heading rhythm, Master data and Tasks screens aligned with the rest, density toggle, ErrorBoundary around every screen, `src/ui` layer |
| P5 Forms and access | "Creation Form" titles became "New buyer or supplier", "New business unit", "New commission invoice"; Drawer focus trap and focus restore; `scope="col"` on all column headings; skip link; form grids no longer overflow on phones |
| P6 Phone and field | bottom bar, overlay menu, larger touch targets on touch screens, "My tasks" layout fixed, forms fit 375 px |
| P7 Documents | `pdfTheme.ts`; the Brokerage Bill uses it (heading band `#D4D4D4`, watermark `#B3B3B3`, text pepper). Other letters and bills unchanged (see PDF-DESIGN.md) |
| P8 Quality | unused `SubTabs` and `RankedBars` removed; tsc and build pass; checked in the browser in both themes at desktop and phone width |

## Not done (honest list)
- Baseline screenshots and automated visual or accessibility tests (Playwright / axe were not added; that was an open decision).
- Every screen moved onto `src/ui` components: legacy class names are restyled in place instead; the new components are used by the shell, theme switch and `/design`.
- Sticky table headers, bulk-action bar, saved views and "essential columns" presets.
- A screen-by-screen rewrite of the Sales Confirmation, Quotation and Freight Invoice letters (needs your layout sign-off; see PDF-DESIGN.md).
- A few semantic colours inside old status components (`.sp-*`, some alert tints) still use their own muted hex values.

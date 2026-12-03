# Design system: calm teal and slate (Phase 1)

Review page: `/design` (signed-in users; reads no data). Theme: account menu > Theme > Light / Dark / System (kept in the browser under `cd-theme`).

## Where things live
| File | What |
|---|---|
| `src/styles/tokens.css` | the only place colours, type scale, space, radius, shadows and motion are defined (light, dark, and a no-script fallback) |
| `src/theme/ThemeProvider.tsx` | theme choice, `data-theme` on `<html>`, the Light/Dark/System switch |
| `index.html` | inline script that sets `data-theme` before the first paint (no flash); Google Fonts links removed |
| `src/main.tsx` | loads Inter (`@fontsource-variable/inter`, self-hosted), tokens, styles, wraps the app in `ThemeProvider` |
| `src/index.css` | component and page styles; the second slate palette (`.md-page`, `.tk-page`), `--primary-bg` blocks and the `--tone-*` block were removed (now in tokens) |
| `src/styles/design.css`, `src/pages/Design.tsx` | theme switch styles and the style-tile page |

## What changed on screen
- One teal and slate palette everywhere (Master data and Tasks pages no longer use a separate palette); dark theme is a real choice, not only the operating system setting.
- Inter replaces Archivo, Public Sans and IBM Plex; numbers use tabular figures.
- Uppercase micro-labels (form labels, table headings, menu headings, phase labels) are now sentence case at 12 to 12.5 px.
- Status labels are soft tinted pills with a dot instead of solid colour blocks; chips and alerts use soft borders.
- Primary buttons are teal (hover darker); inputs get a soft teal focus ring.
- No change to data, permissions, fields or database.

## Contrast (WCAG AA, 4.5:1 for text)
Checked for ink, ink-2, ink-3 on ground, surface and surface-3; brand and brand-ink; good, warn, crit, info on both surface and their tint, in light and dark. All pass (lowest 4.50).
Status pills mix the status colour 68% with the ink colour for the text, which keeps the text darker (light) or lighter (dark) than the dot.

## Left for later phases
Screens still use legacy class names (`.btn`, `.chip`, `.field`, `.status-pill`) restyled in place; the `src/ui/` component layer, navigation, command palette, dashboard icon recolour (Icon3D tones are fixed colours), the PDF/letter look and screen-by-screen layouts follow in P2 to P7.

# Chart Expand Modal Design

**Date:** 2026-07-12

## Overview

Add an expand button to each of the 4 chart cards in `src/public/index.html`. Clicking it opens a mostly-full-screen modal with two tabs for that chart:

- **Chart** — the same horizontal bar chart, but large enough that *every* category label renders (the small in-page charts drop labels when Chart.js can't fit them).
- **Table** — a sortable-by-time breakdown showing more dimensions than the chart can: label, time played, share %, and character count.

All work is contained in `src/public/index.html`. No new dependencies, no server or API changes.

## Motivation

The in-page charts are small, so Chart.js auto-skips category-axis ticks that don't fit — e.g. many race names are never shown. A large modal gives the vertical room (plus `autoSkip: false`) to show them all, and the table tab surfaces the underlying numbers.

## Refactor: shared chart descriptors

Today each `renderXChart()` builds its Chart.js instance inline from its own `byX` reduction, and those reductions sum `time_played` only. Refactor so each chart's data is computed once into a shared descriptor and consumed by both the small chart and the modal.

**Descriptor shape:**

```
{
  id: 'race',                 // matches the canvas/chart identity
  title: 'Time by Race',      // shown in the modal header
  entries: [                  // sorted by seconds descending
    { label, seconds, color, count },
    ...
  ]
}
```

- Each `byX` reduction changes from accumulating a number to accumulating `{ time, count }` so `count` (number of characters in that group) is available. `count` feeds the table's "# Characters" column.
- `color` is resolved per entry the same way it is today (`CLASS_COLORS`, `RACE_COLORS`, `FACTION_COLORS`, server `#ffd100`, unknown `#888`).
- The four `renderXChart()` functions each build their descriptor, render the small chart from it (unchanged appearance), and store it in a lookup keyed by `id` (e.g. `chartDescriptors[id] = descriptor`) so the modal can read current data on demand.

The small charts keep their existing look and `chartOpts()`; only their data source moves to `descriptor.entries` (`labels = entries.map(e => e.label)`, `data = entries.map(e => e.seconds / 3600)`, `backgroundColor = entries.map(e => e.color)`).

## Trigger: expand button

Each `.chart-card` header gets a `⤢` expand button, right-aligned next to the `<h2>`. Applied to all four cards for consistency (Faction has only two bars, but a missing icon on one card reads worse than a not-very-useful one).

- The header becomes a flex row (title left, button right).
- Button carries the chart `id` (e.g. `data-chart="race"`); a click handler opens the modal for that id.
- Button is a real `<button>` with an `aria-label` (e.g. "Expand Time by Race chart") for keyboard/AT access.

## Modal

A **new, larger modal**, separate from the existing character-detail modal (which is capped at 480px). It reuses the existing modal mechanics: shared backdrop behavior (Escape to close, backdrop click to close, focus restore to the triggering button via the existing `_modalTrigger` pattern).

- Dialog: ~`90vw × 90vh`, `max-width` ~1100px, dark card styling consistent with the rest of the page.
- Header row: chart title, the two tab buttons (Chart / Table), and a close `×`.
- Body: a scrollable region that shows the active tab's content.

Opening the modal reads `chartDescriptors[id]` and renders both tabs' content, showing the Chart tab by default.

### Tabs

Two `<button>` tabs, "Chart" and "Table". Switching tabs toggles which panel is visible. Chart is the default active tab on open. Tabs are keyboard-accessible buttons.

### Chart tab

The same horizontal bar chart as the small version, but sized to be fully legible:

- A dedicated modal canvas (its own Chart.js instance, destroyed/recreated on open and on live refresh).
- `maintainAspectRatio: false`, with the canvas container height set to `entries.length * ~28px` (plus padding) so each bar has a fixed, readable height. If that exceeds the modal body, the body scrolls vertically.
- `scales.y.ticks.autoSkip = false` so every category label renders.
- Otherwise reuses the existing `chartOpts()` styling (colors, `x` ticks in hours, tooltip showing `fmt(seconds)`). Values remain on hover — no inline value labels, no extra plugin.

### Table tab

A table built from `descriptor.entries` (already sorted by time descending), styled with the existing table CSS. Columns:

| Column | Source | Format |
|---|---|---|
| Label | `entry.label` | color swatch dot (`entry.color`) + text |
| Time Played | `entry.seconds` | `fmt(seconds)` |
| Share | `entry.seconds / totalSeconds` | percentage, 1 decimal |
| # Characters | `entry.count` | integer |

`totalSeconds` is the sum of `entries[].seconds` for that chart. The swatch reuses the existing `.class-dot` style.

Columns are click-to-sort, mirroring the main character table: clicking a header sorts by that column and toggles direction on repeat clicks (numeric columns default to descending, Name to ascending), with a `▲`/`▼` indicator. Share sorts identically to Time Played (it is time ÷ total). The sort resets to Time Played descending each time the modal opens, so the table initially matches the chart order; a live refresh preserves the current sort.

## Live refresh

Charts live-update over the websocket via `refresh()`. Since there's no shared reactive store, `refresh()` will, after rebuilding the descriptors, re-render the currently open modal (if any) from the updated descriptor for its id — recreating the modal chart and rebuilding the table so an open modal stays in sync with an import that lands while it's open.

## Out of scope

- Inline value labels on bars (considered; dropped to avoid a custom plugin / extra dependency).
- Filtering/search controls inside the modal table (the table is sortable but not filterable).
- Any change to the in-page charts' appearance or the existing character-detail modal.

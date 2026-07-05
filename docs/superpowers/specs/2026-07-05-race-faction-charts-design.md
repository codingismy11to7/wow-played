# Race & Faction Charts Design

**Date:** 2026-07-05

## Overview

Add "Time by Race" and "Time by Faction" horizontal bar charts to the existing charts section in `src/public/index.html`, giving a 2×2 chart grid alongside the existing "Time by Class" and "Time by Server" charts.

## Data

Character records already contain `race` (string, e.g. `"Human"`, `"Orc"`) and `faction` (string, e.g. `"Alliance"`, `"Horde"`). No backend changes needed.

## New Constants

Add a `RACE_COLORS` map in the script block, keyed by race name string, with a hand-picked set of visually distinct colors suitable for the dark background. Unknown races fall back to `#888`.

## New Chart Functions

**`renderRaceChart()`** — mirrors `renderClassChart()`:
- Group `all` by `c.race`, sum `time_played`
- Sort descending by time
- Bar colors from `RACE_COLORS[race] ?? '#888'`
- Reuses the existing `chartOpts()` config

**`renderFactionChart()`** — mirrors `renderServerChart()`:
- Group `all` by `c.faction`, sum `time_played`
- Sort descending by time
- Bar colors: `Alliance → #4db3ff`, `Horde → #e8544a`, unknown → `#888`
- Reuses the existing `chartOpts()` config

Both functions called inside `refresh()` alongside the existing chart renders. Both manage their own chart instance variable (like `classChart`, `serverChart`) to destroy/recreate on refresh.

## Layout

Add two new `<div class="chart-card">` elements in the `.charts` div after the existing two. The existing `grid-template-columns: 1fr 1fr` CSS naturally produces a 2×2 grid with four cards.

## Race Color Palette

A fixed mapping covering all current WoW retail and classic races. Values chosen to be distinct and readable on `#0a0a1a` background. Any race not in the map renders as `#888`.

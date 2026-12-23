# Workbench UI Standards & Guardrails

This document defines the canonical design-token system, shared component contracts, and table/chart selection policy across `packages/workbench-kit` and all plugins under `plugins/*`.

## 1. Single Canonical `ui.shadcn.com` Semantic Token System

`packages/workbench-kit/src/theme.css` is the **only** source of truth for official `ui.shadcn.com` semantic tokens across light and dark modes:

- Surfaces & text: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`
- Interactive & accents: `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`
- Borders, inputs & focus: `--border`, `--input`, `--ring`, `--radius`, `--shadow-card`
- Sidebar tokens: `--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring`
- Chart palette: `--chart-1`, `--chart-2`, `--chart-3`, `--chart-4`, `--chart-5`

### Card Elevation & Border Rule

- Every card surface uses `border-border` (`1px solid var(--border)`) with subtle card elevation (`var(--shadow-card)` / `var(--sw-shadow-sm)`), rounded to `var(--radius)`.
- Hard-coded hex colors are forbidden outside token/theme definition files (enforced by `scripts/guard-fast.mjs`).

### Legacy `--cs-*` Token Ratchet

- **Zero-tolerance directories**: `packages/workbench-kit`, `plugins/workbench-shell`, `plugins/hub`, `plugins/insights`, and `plugins/planning` must contain **zero** `--cs-*` custom properties.
- **Ratchet for remaining plugins**: `scripts/cs-token-baseline.json` pins the per-file ceiling for existing legacy `--cs-*` hits. New files may not introduce `--cs-*`, and existing files may only decrease (never increase) their count until retired to zero.

## 2. Shared Layout & List Primitives

Business workbenches reuse shared primitives from `@soundworkbench/workbench-kit` (re-exported by `@soundworkbench/plugin-workbench-shell`) instead of building bespoke headers or toolbars:

- `WorkbenchPageHeader`: Standard page title, optional `eyebrow`, `badge`, `description`, and right-aligned `actions`. One header per page.
- `WorkbenchDataTableToolbar`: Standard left-aligned search `Input` + `filters` slot, right-aligned `actions` slot, and optional bottom `summary` + `pagination` bar styled with official shadcn semantic tokens.
- `WorkbenchDataTable`: Default TanStack Table wrapper with built-in search, faceted filters, column visibility, sorting, and pagination.

## 3. Table & Chart Selection Redlines

| Scenario | Required Library / Primitive | Notes |
| --- | --- | --- |
| Standard lists, approval queues, directories, lightweight filtered tables | **TanStack Table** (`WorkbenchDataTable` + `WorkbenchDataTableToolbar`) | Default choice for all business pages. |
| Complex grids requiring pinned/frozen columns, inline cell editing, tree/grouping, or high-volume virtualized rows (e.g. BOM matrices, scheduling grids) | **AG Grid Community** (`WorkbenchGrid`) | MIT Community edition only; `ag-grid-enterprise` is strictly forbidden. |
| Simple trend, bar, area, or share charts | **Official shadcn Charts** (styled with `--chart-1`..`--chart-5`) | Lightweight, theme-consistent, dark-mode safe. |
| Complex analytical visualizations (multi-axis, scatter, heatmaps, composite analytics) | **AG Charts Community** (`WorkbenchChart`) | MIT Community edition only; `ag-charts-enterprise` is strictly forbidden. |

### Table Cell Typography（表格单元格排版铁律）

Everything in a row shares the 14px body type of the table. Cells differ in alignment, figures and colour only.

| Content | Use | Rule |
| --- | --- | --- |
| Codes, part numbers, models, revisions | `CellCode` | Inherits size, family, weight and colour. Never smaller, monospaced or muted. Tabular figures, passed as a string so that leading zeros stay. One line with an ellipsis and the full text in `title`. |
| Names, descriptions | `CellText` | Wraps between words. `truncate` keeps it on one line with the full text in `title`. |
| Quantities, amounts | `align="right"` on the column | Applies to the heading and the cells alike. Units keep the body size. |
| Missing values | `CellEmpty` | A muted `—` at body size. A measured `0` is a value and is shown as `0`. |
| Statuses | `StatusPill` | The only pill in a cell. Do not write an 11px pill of your own, or override the size or padding of `StatusPill`. |

- Table cells never break inside a word. `overflow-wrap: anywhere` and `word-break: break-all` split `MC78M08` in two, so do not add them to a cell.
- `CellCode` and `CellText truncate` end at `--sw-cell-max-width` (16rem) or at the edge of a narrower column. Set the property on the column that needs another width.
- `title` appears on hover only. Records with long codes also need a detail view that shows them in full.

```tsx
{ key: 'model', label: '型号', render: item => item.model ? <CellCode>{item.model}</CellCode> : <CellEmpty /> }
{ key: 'stock', label: '库存', align: 'right', render: item => item.stock ?? <CellEmpty /> }
```

### Static Guard Enforcement

`scripts/guard-fast.mjs` enforces:
1. `--cs-*` zero-tolerance zones and per-file ratchet against `scripts/cs-token-baseline.json`.
2. Prohibition of enterprise/non-MIT grid or chart imports (`ag-grid-enterprise`, `ag-charts-enterprise`).
3. Presence of this policy file and its core table/chart selection and cell typography terms.
4. No hard-coded hex colors, no native `<select>`, no submenu icons, no duplicate page headers, and no legacy sidebars in business plugins.
5. No hand-written 11px pills in table cells (`ui-standards/table-micro-pill`): a text tag inside `td`, `TableCell` or the `cell`/`render` of a `columns` definition whose inline style sets the size, padding, radius and background. `tableMicroPill` in `scripts/ui-guard-baseline.json` lists each remaining style by file. New files and new or edited styles fail. An entry higher than the actual count prints a notice and does not block the plugin cleanup. The maintainer of `scripts/` then lowers it, and `STRICT_GUARD_BASELINE=1` makes the guard reject such entries.

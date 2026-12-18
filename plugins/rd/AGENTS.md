# RD Plugin Table Geometry & UI Guardrails

- **Table headers (`th`)**: All tables under `.sw-rd-root` inherit `white-space: nowrap` from `src/client/styles/select.css` (with `.ipd-matrix th` as the sole intentional multi-line matrix exception). Do not override headers back to vertical wrapping on ledger tables.
- **No `<th scope="row">` in `<tbody>`**: Always render row label cells inside `<tbody>` with `<td>` so header styling, nowrap rules, and alignment stay consistent. Enforced by `scripts/check-ui-drift.mjs`.
- **Cell alignment & sync**:
  - Numeric columns (`序号`, `工时`, `通过率`, `单机用量`, `文件数`, `库存`, `金额`) must align both header (`th`) and cell (`td`) to the right using `.rd-align-right` (or `data-align="right"` in `DataTable`) with `tabular-nums`.
  - Stage matrix columns (`立项`–`发布MP` in `ProjectsListPanel`) must center-align headers, `StatusPill`, and empty `—` indicators on the same axis via `.rd-align-center`.
  - Left-aligned link buttons (`[data-slot="button"][data-variant="link"]`) and quiet transparent status pills (`span.sw-status-pill[data-tone="quiet"]:not(.rd-review)`) must keep `padding-inline: 0` and left alignment.
  - First ghost buttons in left-aligned cells use `margin-inline-start: -.75rem` compensation so text aligns with the column left edge.
- **Row height density & wrapping**:
  - Short discrete cells (dates, codes, owners, status pills, actions) must use `.rd-col-nowrap` and `.rd-cell-inline`.
  - Long text cells (report names, titles, descriptions, specs, audit diffs, mitigation plans) must use `.rd-cell-clamp-2` with full text in `title` and detail drawers.
- **File size formatting**: Always format byte counts with the single shared `formatFileSize(bytes)` helper in `src/client/ui/formatFileSize.ts` (e.g. `9.0 MB`). Raw byte string concatenation (`+ ' B'`, `${size} B`) is forbidden and enforced by `scripts/check-ui-drift.mjs`.
- **Action button clipping**: Flex/grid containers holding toolbars and primary action buttons (such as `InsightsView` and `insightActionsStyles.ts`) must set `minWidth: 0` on containers and `whiteSpace: 'nowrap'; flexShrink: 0` on action buttons.

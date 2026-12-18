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
- **Single-value columns & no slash headers**: Primary ledgers (`tasks`, `issues`, `risks`, `requirements`, `reviews`, `certs`, `avl-qual`) and P1 views must render one value per column with zero `/` slash-stacked headers. Enforced by `no-slash-table-header` in `scripts/check-ui-drift.mjs` (0 allowed in P0/P1/`adminConfig.ts`, exact per-file ratchet on P2 subpages).
- **No raw internal sync codes or unlinked sentinels**: Never render raw `MEEGLE-UNLINKED`, `UNLINKED_PROJECT`, `MEEGLE-*`, `taskCode`/`issueCode`/`riskCode`/`reqCode`, or `飞书同步` badges in primary ledger tables. Use `formatProjectDisplayName()`, `isUnlinkedProjectId()`, `isInternalSyncCode()`, and `formatMimeLabel()` from `src/client/ui/formatFileSize.ts`, and place sync metadata inside detail/edit drawers (`data-drawer-sync-meta`). Enforced by `no-raw-meegle-unlinked`, `no-raw-mime-render`, and `no-internal-sync-code-in-ledger` in `scripts/check-ui-drift.mjs`.
- **Admin config layout migration**: When splitting or adding columns in `src/shared/adminConfig.ts`, register legacy splits in `LEGACY_COLUMN_SPLITS` and run `reconcileLayout()` on DB read, rollback snapshot restore, and client personal layout read so existing saved layouts never 422.
- **Action button clipping**: Flex/grid containers holding toolbars and primary action buttons (such as `InsightsView` and `insightActionsStyles.ts`) must set `minWidth: 0` on containers and `whiteSpace: 'nowrap'; flexShrink: 0` on action buttons.

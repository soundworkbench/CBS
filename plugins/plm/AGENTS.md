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

## 性能与路由预加载硬约束

- **禁止强制刷新预加载（`perf/no-force-prefetch`）**：`src/client/api/prefetch.ts` 与 `src/client/api/routeCache.ts` 中的预加载/预热函数严禁传入 `{ force: true }`，必须走非强制 SWR 预热（命中新鲜缓存即 0 请求）。由 `scripts/check-ui-drift.mjs` 强制卡 CI。
- **路由预加载清单全覆盖（`perf/route-manifest-parity`）**：`RD_SHELL_DOMAIN.menus` 中所有研发叶子路由必须在 `src/client/api/prefetch.ts` 的 `PREFETCH_ROUTE_MANIFEST` 登记 `preloadChunks` 与 `warmApis`，且默认首屏嵌套 `deferPanel`（如 `PlmView`、`EngPrototypesView`、`AdminPage`、`ProjectDetail`）须并行预加载，消除二次 Suspense 瀑布。
- **禁止 GET 列表接口同步外部 HTTP（`perf/no-live-http-in-get`）**：`src/server/` 列表与只读 `GET` handler 严禁同步调用 `fetch(` 请求外部 URL；外部拉取仅允许在显式 `POST`/定时同步任务中执行（或附带 `/* perf-allow-live-http */` 审计注释白名单）。
- **角色隔离 SWR 与零冷启动清空**：高频页面统一接入 `getCached` + `swrFetch`（key 严格绑定 `viewerKey + sortedRoles + roleRevision`，`auth:signOut`/token 变化/401/403 同步清空，写操作后精确失效）；`AccessControlContext` 初始即从 DB 校验后的 `viewer.roles` 水合基础能力，后台静默复验 `accessProfileMe` 角色未变时严禁清空 `swrEntries`。
- **服务端角色查询单请求记忆化（fail-closed）**：`queryCanonicalDbRoles(db, userId, ctx)` 仅在单次 HTTP 请求作用域（`ctx.state`）内记忆化已核验的 DB 角色结果（同一请求内多次校验最多查库 1 次），严禁跨请求进程级 TTL 缓存；每次新请求均实时回查 DB 权威角色以保证外部/原生撤权 0 ms 生效，DB 查询异常或访客结果保持严格 fail-closed 绝不写入记忆化。
- **零新增分块红线**：新增路由预加载与 SWR 辅助函数直接归并至既有 `src/client/api/prefetch.ts` / `src/client/api/routeCache.ts`，保持 `first <= 360,000 B`、`max <= 393,216 B`、公开 `.tgz` 总成员 `<= 160`。

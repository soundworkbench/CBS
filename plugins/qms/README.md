# SoundWorkbench QMS Workbench (`@soundworkbench/plugin-qms`)

NocoBase 2.2.57 原生质量工作台插件（Phase 1 基础骨架）。

## 已交付范围（Phase 1）

- **共享外壳契约**：`src/shared/shell-domain.ts` 导出 `QMS_WORKBENCH_REGISTRATION`（`id: 'qms'`、`layoutMode: 'inset'`、`group: 'core-process'`、`basePath: '/qms'`、线性图标 `'shield-check'`），包含一二级导航、`overview` 个人设置入口（`/qms/overview`「系统蓝图」，全员登录只读可见）、脱敏 `searchAdapter`（带 `AbortSignal` 超时控制）与短缓存 `pendingCountAdapter`。
- **服务端 Fail-Closed 鉴权与不可变审计**：
  - 6 角色体系（`qms_admin`、`qms_qa_mgr`、`qms_qe`、`qms_sqe`、`qms_doc_ctrl`、`qms_viewer`），单次请求内基于 `ctx.state` 实时查库鉴权，匿名 401、无权 403，不信任客户端角色头。
  - `qms_audit_logs` 原生集合与幂等 PostgreSQL DDL（全部索引/约束/触发器命名 `<= 55` 字节），配置 `BEFORE UPDATE OR DELETE` 不可变触发器、服务层防改锁，并收口普通角色原生 REST 返回 403。
  - `/api/qmsWorkbench:systemBlueprint` 受控蓝图接口（匿名 401，已登录返回中性开源版质量工作台系统蓝图 HTML，预留私有覆写注入点）与 `/api/qmsWorkbench:access` 权限能力接口。
- **前端基础容器与按需懒加载**：
  - 全部重页面按需拆分为独立 chunk，通过 `deferPanel` 懒加载，保证首屏 `dist/client/index.js <= 350 KB`。
  - 100% 使用 `@soundworkbench/workbench-kit` 与 shadcn 语义 Token，提供 `SystemBlueprintPage`（`iframe` 严守无 `allow-same-origin`）及 `/qms/dashboard`、`/qms/ncr`、`/qms/capa`、`/qms/scar`、`/qms/training` 规范骨架页（明确标注 Phase 2 待建业务流，零模拟假数据）。

## 后续 `plugins/workbench-shell` 最小挂接清单

Phase 1 不越界修改 `plugins/workbench-shell`。后续需要由外壳正式挂载质量工作台时，最小变更清单如下：

1. `plugins/workbench-shell/src/shared/catalog.ts`：在 `workbenchScope` 路由前缀正则中补充 `qms`（`/^\/(my|hub|rd|platform|planning|insights|qms)(?:[/?#]|$)/`）。
2. `plugins/workbench-shell/src/client/domain-icons.tsx`：为 `qms` 域注册 `shield-check` 域图标映射。
3. `org/default/organization.json`（及私有装配器配置）：按需在 `shell.domains` 与 `shell.groups` 中补充 `qms` 顺序与标签。
4. `apps/workbench-web`（若需独立 Web 入口路由）：注册 `/qms/*` 懒加载路由到 `@soundworkbench/plugin-qms`。

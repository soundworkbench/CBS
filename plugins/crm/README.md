# 销售工作台

NocoBase 2.2.57 插件。五个业务入口提供规划说明，业务叶节点均处于 planned / L0。共享蓝图由宿主在 `/blueprint/crm` 展示。全局搜索只接收域内地址，因此使用 `/crm/blueprint` 中转。

## 访问范围

启用时补齐九个宿主角色，不分配成员，不覆盖已有角色。宿主管理员可见工作台入口。读取业务权限另需有效的销售角色、宿主成员、飞书身份绑定、启用的个人范围和唯一的部门映射。范围与规则由受信任的组织配置流程提供。

`crm_user_scope_ext.org_path` 经全角归一和分隔符规范化后，与地域一起精确匹配 `crm_org_norm_rules.pattern` 和 `region`。多地路径可映射至同一 `dept_id`。产品线使用非空的具体代码数组，不接受通配符。四张内部表均不开放通用资源接口。

## 工作伙伴写跟进

统一工具目录登记 `crm_resolve_context`、`crm_prepare_followup_draft` 与 `crm_commit_or_undo_followup`，去掉 `crm_` 前缀的短名同样可调用。签名桥 `GET /api/plugin/work-partner/v1/tools` 返回 `{tools}`，`POST /api/plugin/work-partner/v1/tools/call` 返回 `{tool,result}`，失败返回 `{error:{code}}`。两个入口共用一套服务，权限取自 `platform/rbac_policies` 的 `deal.read`、`deal.write`、`deal.mcp_read`、`deal.mcp_write`，无需新增策略项。

桥接只读环境变量 `CBS_WP_CRM_HMAC_SECRET`（64 字符，按文本使用）、`CBS_WP_CRM_HMAC_CLIENT_ID` 与 `CBS_WP_CRM_HMAC_MAX_SKEW_SECONDS`（默认 300），缺少必需项时返回 503。重试同一请求时，请保持 `X-Request-Id` 或参数 `idempotency_key` 不变，否则会生成新的草稿。

草稿二十四小时内有效，确认后写入客户时间轴，本人可在三十分钟内撤回。文字提到的新建商机、阶段、金额与签约主体只随跟进留痕，不会修改商机。附件转存尚未接通，带附件的请求返回 503。

## 权限接口

`GET /api/crmWorkbench:access` 返回有效角色和只读状态。销售管理员可用 `previewUserId` 预览目标成员的权限，透视不允许写入。共享工具 `crm_my_access` 只返回调用者自己的有效角色。

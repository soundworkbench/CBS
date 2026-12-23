# @soundworkbench/plugin-plm

SoundWorkbench 研发工作台（IPD + PLM）原生 NocoBase `2.2.57` 插件。

- **包名**：`@soundworkbench/plugin-plm`
- **插件版本** 2.2.80
- **前端路由** `/plm`、`/plm/*`。旧路径 `/rd/*` 与 `/rd-workbench/*` 自动跳转到对应的 `/plm/*`，保留子路径、查询参数与锚点。
- **接口资源** `plmWorkbench`。旧资源名 `rdWorkbench` 作为兼容别名在上线后至少保留 7 天（不早于 2026-12-31 移除），与主资源共用同一组处理器和授权。调用方须在移除前切换。
- **保留标识** 工作台注册 ID `rd`、`rd_*` 物理表与角色名、`RD_*` 环境变量、`rd.plm.*` 事件名均与存量数据或外部配置绑定，不随包名变更。
- **嵌入式区块** RdWorkbenchBlock、RdRoadmapBlock、RdFlowBlock、RdPlmBlock、RdPlanningBlock
- 使用工作区根锁安装依赖。运行 npm run build --workspace=plugins/plm 和 npm test --workspace=plugins/plm。通过全部主仓护栏和独立审核前禁止分发。
- 规划项目链接可通过组织配置 endpoints.planningBaseUrl 注入 HTTPS 地址。中性配置使用示例域名。
- 3D 使用宿主提供的可选运行时。三个 STEP 示例是按脚本生成的盒体，可用 node scripts/fixtures.mjs 核验。安装包不含原生加载器和 WASM。

## 1. 18 张原生 NocoBase 数据表（运维人员 ACL 与 MCP 授权清单）

所有 18 张数据表均通过 `defineCollection` 注册，携带完整的 `interface` 与 `uiSchema.title` 元数据，可直接在 NocoBase 原生表格、看板、工作流与官方 MCP Server 中读取和操作：

| 集合名（Collection） | 中文名称 | 唯一键 / 关键索引 | 说明 |
| --- | --- | --- | --- |
| `rd_projects` | 研发项目（IPD） | `work_item_id` (unique) | IPD 研发项目与路线图基线（区分 `data_source: seed \| live`） |
| `rd_workflow_nodes` | IPD 开发流程节点 | `(project_work_item_id, node_key)` (unique) | L2/L3 开发流程节点、评审关口、交付件状态 |
| `rd_refresh_requests` | 单项目流程刷新队列 | `request_id` (unique) | 60s 防抖单项目刷新请求队列（供宿主机 20s 轮询器消费） |
| `rd_plm_parts` | PLM 物料主数据 | `sap_code` (unique), `product_type`, `data_source`, `has_bom` | 支持 30,000+ SAP S/4HANA 物料主数据（`FERT/HALB/HAWA/ROH`）、复用等级、生命周期、AVL 与版本历史 |
| `rd_plm_bom_headers` | PLM SAP BOM 抬头清单 | `bom_key` (unique), `material`, `plant`, `product_type` | SAP S/4HANA 多工厂/多用途 BOM 抬头（生产/工程 BOM） |
| `rd_plm_bom_rows` | PLM 多级 EBOM 明细行 | `(product_id, seq)`, `sap_code`, `bom_key`, `parent_material`, `child_material` | 预置红线 EBOM 与 SAP 30,000+ 级联 BOM 边（支持递归展开与 Where-Used 反查） |
| `rd_plm_ecns` | PLM 工程变更单（ECN） | `ecn_no` (unique), `status` | ECN 会签状态机、四部门 CCB 会签、SoD 职责分离、生效批次/工单核验闭环 |
| `rd_plm_cad_files` | PLM CAD 受控图档库 | `(sap_code, file_name)` (unique) | 原生 CAD/ECAD 图档与 `FOR UPDATE` + `locked_by_user_id` 检出锁 |
| `rd_plm_sap_jobs` | PLM SAP 同步与预检任务 | `job_no` (unique) | SAP ERP 抛转前 4/5 项校验预检（Dry-Run）、批量同步回执与入队记录 |
| `rd_plm_bom_baselines` | PLM EBOM 冻结基线 | `baseline_no` (unique), `material` | EVT/DVT/PVT/MP 阶段冻结 BOM 不可变快照与任意双版本红线 Diff |
| `rd_plm_part_requests` | PLM 新料查重与预编码申请 | `request_no` (unique), `status` | 全库 物料查重、SoundWorkbench `FERT/HALB/HAWA/ROH` 预编码申请与 SoD 审批建档 |
| `rd_plm_ecrs` | PLM 工程变更申请（ECR） | `ecr_no` (unique), `status` | 变更前影响评估（自动 Where-Used + 安规证书影响标志 + 改模/呆滞预估）与一键转 ECN |
| `rd_plm_files` | PLM 受控电子图档仓 | `file_id` (unique), `(sap_code, lifecycle)`, `doc_master_id`, `is_latest` | 真实受控文件电子仓：支持文档主对象不可变版本链（新增 `doc_master_id` / `major_rev` / `minor_iter` / `is_latest` / `superseded_by_file_id` / `ecn_no` 六个向后兼容增量字段）、发布物理只读锁（`0444`）、读取期 SHA-256 完整性核验、15MB 直传 + 200MB 分片流式上传 |
| `rd_plm_release_packages` | PLM 供应商外发受控包 | `pkg_no` (unique), `status` | 严格禁止未发布文件外发（422）、受控水印、有效期/次数限制、下载审计与人工撤销 |
| `rd_plm_quality_issues` | PLM DVT 质量问题与 CAPA | `issue_no` (unique), `(material, status)` | EVT/DVT/PVT/量产缺陷、8D 根因与 CAPA 整改闭环、一键转 ECR |
| `rd_plm_compliance_certs` | PLM 合规认证与安规证书库 | `cert_no` (unique), `(material, expires_at)` | 防爆 Ex / CE / FCC / 计量 / EMC / RoHS 证书管理、安规关键件标志与 90 天临期预警 |
| `rd_plm_requirements` | PLM 需求追踪 RTM 与二供 AVL | `req_no` (unique), `(record_type, material)` | 需求追踪矩阵（RTM）验证通过率与二供 AVL 资格验证（批准后原子写入 `rd_plm_parts.avl_json`） |
| `rd_plm_file_markups` | PLM 3D 图档评审批注 | `markup_no` (unique), `file_id`, `sap_code` | 浏览器原生 3D 看图三维锚点批注、视角复现、已解决核验及一键转 DVT 质量缺陷 |

> **给运维人员的 ACL 建议（全部 18 张表）**：
> - `rd_meegle_sync` 角色授予 `rd_projects`、`rd_workflow_nodes`、`rd_refresh_requests` 以及 SAP 只读同步目标表 `rd_plm_parts`、`rd_plm_bom_headers`、`rd_plm_bom_rows`、`rd_plm_sap_jobs` 的读写权限；
> - `rd_builder` 角色授予全部 18 张 `rd_*` 表的读写权限（但不允许直接调用 `syncMeegle` / `syncSapPlm`）。
> - 插件在 `install()` / `afterEnable()` 时自动幂等创建 15 条高频索引（含 `idx_rd_plm_file_markups_file`、`idx_rd_plm_file_markups_sap`）并执行幂等初始化种子：仅当对应集合计数为 `0` 时导入示范数据，**绝不覆盖已有实时 Meegle / SAP 或业务数据**。

---

## 2. 服务端接口清单（`/api/plmWorkbench:*`）

| Action 端点 | 方法 | 鉴权策略 | 说明 |
| --- | --- | --- | --- |
| `/api/plmWorkbench:snapshot` | GET | `loggedIn` | 从 `rd_projects` + `rd_workflow_nodes` 聚合完整 `RdSnapshotPayload` |
| `/api/plmWorkbench:planningBundle` | GET | `loggedIn` | 服务端直连规划中心 MCP（10 分钟单飞缓存 + JSON/SSE 解析 + 缺省 fallback），支持 `?refresh=1` |
| `/api/plmWorkbench:requestRefresh` | POST | `loggedIn` | 提交单项目刷新请求（60s 防抖），写入 `rd_refresh_requests` |
| `/api/plmWorkbench:refreshStatus` | GET | `loggedIn` | 查询单项目最新刷新任务状态（`?workItemId=...`） |
| `/api/plmWorkbench:syncMeegle` | POST | 角色 `rd_meegle_sync` / `root` 或 Bearer `RD_SYNC_TOKEN` | 严格零 PII 扫描（拦截邮箱/手机/`ou_`/`user_key`，返回 `422`）+ 至少 1 个项目校验 + 事务原子 Upsert（`data_source: live`） |
| `/api/plmWorkbench:syncSapPlm` | POST | 同上 | SAP S/4HANA Cloud 只读批量同步（`parts_batch` / `bom_headers_batch` / `bom_items_batch` / `finalize`，每批上限 2,000 条，`scanZeroPiiStrict` 严格零 PII，详见 [docs/sap-plm-sync-contract.md](./docs/sap-plm-sync-contract.md)） |
| `/api/plmWorkbench:syncRefreshQueue` | GET | 同上 | 宿主机 20s 轮询器领取 `pending` 刷新任务并置为 `running` |
| `/api/plmWorkbench:syncRefreshComplete` | POST | 同上 | 回传单项目刷新结果（`done`/`failed`），成功时自动更新项目流程节点 |
| `/api/plmWorkbench:plmOverview` | GET | `loggedIn` | PLM 概览（含实时 SAP 物料/BOM 计数）、BOM 摘要、CAD 覆盖与四系统边界状态 |
| `/api/plmWorkbench:plmParts` | GET | `loggedIn` | 物料主数据真 SQL 分页检索（`q`/`productType`/`productGroup`/`dataSource`/`tool`/`lifecycle`/`reuse`/`hasBom`/`lockedOnly`/`category`/`page`/`pageSize`）及实时分面统计 |
| `/api/plmWorkbench:plmPartDetail` | GET | `loggedIn` | 物料详情 + 多级 Where-Used 反查（`?sap=...&maxDepth=5`） |
| `/api/plmWorkbench:plmCreatePart` | POST | `loggedIn` | 新建物料主数据及关联受控图档 |
| `/api/plmWorkbench:plmUpdatePart` | POST | `loggedIn` | 更新物料属性并自动追加版本履历 |
| `/api/plmWorkbench:plmWhereUsed` | GET | `loggedIn` | 多级递归 Where-Used 反向追溯（`?sap=...&maxDepth=5`，返回直属/上级 SAP 父件 `sapParents`、顶层成品 `topLevelProducts`、关联样机 BOM 与 ECN） |
| `/api/plmWorkbench:plmBomSearch` | GET | `loggedIn` | 跨预置样机 EBOM 与全部 SAP BOM 抬头分页检索（`q`/`plant`/`productType`/`dataSource`/`page`/`pageSize`） |
| `/api/plmWorkbench:plmBom` | GET | `loggedIn` | 获取预置样机 EBOM 或任意 SAP 料号多级递归展开 EBOM（`?productId=...&plant=...&bomKey=...&maxDepth=6`，循环安全） |
| `/api/plmWorkbench:plmBomDiff` | GET | `loggedIn` | 获取产品多级 EBOM 与红线差异统计（已禁用 NocoBase `dataWrapping` 破坏性改写） |
| `/api/plmWorkbench:plmEcns` | GET | `loggedIn` | ECN 工程变更单列表筛选 |
| `/api/plmWorkbench:plmCreateEcn` | POST | `loggedIn` | 发起 ECN（自动计算 Where-Used 影响范围并联动受影响物料状态） |
| `/api/plmWorkbench:plmTransitionEcn` | POST | `loggedIn` | ECN 状态流转（`submit` / `approve` / `reject` / `push_sap`） |
| `/api/plmWorkbench:plmCadLock` | POST | `loggedIn` | CAD 图档检入/检出（`sequelize.transaction` + `FOR UPDATE` 行锁 + `currentUser.id` 强归属校验，同名异人返回 `409`） |
| `/api/plmWorkbench:plmSapSync` | GET / POST | `loggedIn` | GET 获取抛转队列；POST 执行 `dry_run` 预检或 `queue` 入队（不通过校验返回 `422`） |
| `/api/plmWorkbench:plmPartSimilar` | GET | `loggedIn` | 全库物料模糊查重相似度检索（`?q=&productType=&limit=`） |
| `/api/plmWorkbench:plmPartRequests` | GET | `loggedIn` | 新料预编码申请列表 |
| `/api/plmWorkbench:plmPartRequestCreate` | POST | `loggedIn` | 强制全库查重并生成SoundWorkbench预编码（`FERT/HALB/HAWA/ROH`）进入待审核 |
| `/api/plmWorkbench:plmPartRequestReview` | POST | `loggedIn` | 审批/驳回新料申请（SoD 职责分离校验，批准后自动建档 WIP 物料） |
| `/api/plmWorkbench:plmBaselines` | GET | `loggedIn` | 查询已冻结的 BOM 基线清单 |
| `/api/plmWorkbench:plmBaselineFreeze` | POST | `loggedIn` | 展开当前预置或任意 SAP 多级 BOM 并冻结为不可变 EVT/DVT/PVT/MP 基线 |
| `/api/plmWorkbench:plmBaselineDiff` | GET | `loggedIn` | 任意双基线（或基线 vs `current`）红线差异对比（新增/删除/用量变更/升版） |
| `/api/plmWorkbench:plmEcrs` | GET | `loggedIn` | ECR 工程变更申请列表 |
| `/api/plmWorkbench:plmEcrCreate` | POST | `loggedIn` | 发起 ECR（自动运行多级 Where-Used 与安规关键件证书校验） |
| `/api/plmWorkbench:plmEcrTransition` | POST | `loggedIn` | ECR 状态流转（`submit`/`approve`/`reject`/`convert_to_ecn` 一键转正式 ECN） |
| `/api/plmWorkbench:plmEcnSignoff` | POST | `loggedIn` | 记录 ECN 四部门（研发/结构/硬件/品质采购）CCB 会签意见 |
| `/api/plmWorkbench:plmEcnVerifyClose` | POST | `loggedIn` | 记录已生效 ECN 的切换批次/工单号并正式核验闭环 |
| `/api/plmWorkbench:plmVaultFiles` | GET | `loggedIn` | 受控电子图档仓文件列表检索（支持 `sapCode`/`fileCategory`/`lifecycle`/`docMasterId`/`latestOnly`/`q`） |
| `/api/plmWorkbench:plmVaultHistory` | GET | `loggedIn` | 查询文档主对象（`?docMasterId=...`）的有序不可变版本链（`A.1 → A.2 → A.3 → B.1`）与替代履历 |
| `/api/plmWorkbench:plmVaultUpload` | POST | `loggedIn` | Base64 直传受控文件（上限 15MB、白名单扩展名、防路径穿越、SHA-256；支持 `docMasterId` 自动递增小版或 ECN 核验升大版） |
| `/api/plmWorkbench:plmVaultUploadInit` | POST | `loggedIn` | 初始化大文件分片流式上传会话（支持最大 200MB CAD 装配体，隔离临时目录 `vaultRoot/.chunks/<uploadId>/`，自动清理超过 24h 的过期分片） |
| `/api/plmWorkbench:plmVaultUploadChunk` | POST | `loggedIn` | 上传单个分片（严格 UUID 校验防路径穿越、单分片解码上限 4MB、发起人归属 `403` 校验、临时文件原子重命名落盘） |
| `/api/plmWorkbench:plmVaultUploadComplete` | POST | `loggedIn` | 校验分片完整并顺序流式合并落盘（低内存边流式合并边计算 SHA-256）、事务入库不可变版本链并清理分片目录 |
| `/api/plmWorkbench:plmVaultDownload` | GET | `loggedIn` | 受控图档鉴权下载/安全沙箱内联预览（`?fileId=&inline=1`，每次读取磁盘强制复算 SHA-256 核验防篡改，强制 `CSP: sandbox` + `nosniff`） |
| `/api/plmWorkbench:plmVaultRelease` | POST | `loggedIn` | 电子仓图档发布（`WIP → 已发布`，事务 `FOR UPDATE` + SoD + 自动替代同 `doc_master_id` 旧发布版 + 物理 `chmod 0444` 只读锁）或作废 |
| `/api/plmWorkbench:plmReleasePkgs` | GET | `loggedIn` | 供应商外发受控包列表 |
| `/api/plmWorkbench:plmReleasePkgCreate` | POST | `loggedIn` | 创建带水印的供应商外发受控包（严禁含未发布文件，违规返回 `422`） |
| `/api/plmWorkbench:plmReleasePkgDownload` | GET / POST | `loggedIn` | 外发受控包下载授权清单（校验有效期/次数上限/包内文件仍为已发布、原子计数与审计日志） |
| `/api/plmWorkbench:plmReleasePkgFileDownload` | GET | `loggedIn` | 下载外发受控包内单文件（`?pkgNo=...&fileId=...`）：复核有效期/次数/未作废（作废拦截 `422`）+ 读盘 SHA-256 核验 + 对 PDF 使用 `pdf-lib` 服务端动态加盖全页对角线像素水印（`X-PLM-Watermarked: true`）并原子记录下载审计 |
| `/api/plmWorkbench:plmReleasePkgRevoke` | POST | `loggedIn` | 人工撤销外发受控包 |
| `/api/plmWorkbench:plmQualityIssues` | GET | `loggedIn` | DVT/PVT/量产质量问题与 CAPA 列表 |
| `/api/plmWorkbench:plmQualityCreate` | POST | `loggedIn` | 新建质量问题与 8D 根因/CAPA 记录 |
| `/api/plmWorkbench:plmQualityUpdate` | POST | `loggedIn` | 更新质量问题进度与闭环信息 |
| `/api/plmWorkbench:plmQualityToEcr` | POST | `loggedIn` | 质量问题一键转 ECR 并自动回写关联单号 |
| `/api/plmWorkbench:plmCerts` | GET | `loggedIn` | 合规认证证书列表（自动计算剩余天数与 90 天临期预警） |
| `/api/plmWorkbench:plmCertCreate` | POST | `loggedIn` | 新增合规认证/安规证书记录 |
| `/api/plmWorkbench:plmCertUpdate` | POST | `loggedIn` | 更新合规认证证书与续证有效期 |
| `/api/plmWorkbench:plmRequirements` | GET | `loggedIn` | 需求追踪矩阵（RTM）与二供 AVL 验证列表（含通过率统计） |
| `/api/plmWorkbench:plmRequirementCreate` | POST | `loggedIn` | 新增 RTM 需求或二供 AVL 验证记录 |
| `/api/plmWorkbench:plmRequirementUpdate` | POST | `loggedIn` | 更新 RTM 验证结果或二供状态 |
| `/api/plmWorkbench:plmAvlQualApprove` | POST | `loggedIn` | 批准二供验证并原子写入 `rd_plm_parts.avl_json` |
| `/api/plmWorkbench:trReadiness` | GET | `loggedIn` | TR/DCP 五项齐套实时核验（BOM 基线/在途 ECN/图档锁/严重缺陷/合规认证） |
| `/api/plmWorkbench:plmCadBridgeExport` | GET | `loggedIn` | 导出 OrCAD CIS / Altium DbLib CSV（防公式注入）或 SolidWorks 自定义属性 JSON |
| `/api/plmWorkbench:plmCadBomImport` | POST | `loggedIn` | 导入 CAD BOM（rows 或 CSV）自动对账 SAP 全库料号并计算 EBOM 差异 |
| `/api/plmWorkbench:plmSyncHealth` | GET | `loggedIn` | Meegle / SAP 物料 / SAP BOM / 规划中心 / 电子仓同步鲜度与健康度 |
| `/api/plmWorkbench:plmFileMarkups` | GET | `loggedIn` | 查询受控 3D 图档的三维评审批注清单（`?fileId=...&sapCode=...&status=...`） |
| `/api/plmWorkbench:plmFileMarkupCreate` | POST | `loggedIn` | 创建 3D 批注（Zod 校验，自动生成 `MKP-YYYY-NNN`，记录锚点与相机视角） |
| `/api/plmWorkbench:plmFileMarkupUpdate` | POST | `loggedIn` | 更新 3D 批注状态（`open` / `resolved`）或修订分类/标题/评审意见 |
| `/api/plmWorkbench:plmFileMarkupToIssue` | POST | `loggedIn` | 原子事务将 3D 批注一键转为 DVT 质量缺陷（回写 `linked_issue_no`，重复转单返回 `409`） |
| `/api/plmWorkbench:plmFileMarkupDelete` | POST | `loggedIn` | 删除 3D 批注（仅创建人或 `root`/`admin` 管理员角色可执行，越权返回 `403`） |
| `/api/plmWorkbench:hubSummary` | GET | Bearer `RD_HUB_SUMMARY_TOKEN` 或 `loggedIn` | 经营工作台严格零 PII 汇总指标（`scanZeroPiiStrict` 强校验） |

---

## 3. 服务端环境变量

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `PLANNING_MCP_BASE_URL` | 否 | `https://plan.example.com` | 规划中心地址（服务端请求 `${BASE}/api/data/mcp`） |
| `PLANNING_MCP_TOKEN` | 推荐 | 无（回退内置快照） | 规划中心 MCP Bearer Token（仅服务端读取，绝不下发前端） |
| `RD_SYNC_TOKEN` | 推荐 | 无 | 宿主机 Meegle 同步器与刷新队列轮询器 Bearer 凭证（可与 `rd_meegle_sync` 角色二选一） |
| `MEEGLE_WRITEBACK_ENABLED` | 否 | 关闭 | 仅在值为 `true`、管理员已开启回写、空间和三种类型均有效时，允许入队和领取 |
| `RD_MEEGLE_WRITEBACK_SPACE_KEY` | 回写必填 | 无 | 唯一允许的目标空间。空间和类型键限 1–128 位英文字母、数字、下划线或连字符，修改后须重新初始化插件以刷新数据库校验 |
| `RD_MEEGLE_WRITEBACK_PROJECT_TYPE_KEY` | 回写必填 | 无 | 项目类型键，三种类型键须互不相同 |
| `RD_MEEGLE_WRITEBACK_TASK_TYPE_KEY` | 回写必填 | 无 | 任务类型键 |
| `RD_MEEGLE_WRITEBACK_SUBTASK_TYPE_KEY` | 回写必填 | 无 | 子任务类型键 |
| `RD_HUB_SUMMARY_TOKEN` | 推荐 | 无 | 经营工作台拉取 `/api/plmWorkbench:hubSummary` 的零 PII 聚合凭证 |
| `RD_APP_BASE_URL` | 否 | `https://workbench.example.com/rd-workbench` | `hubSummary.linkUrl` 返回地址 |
| `RD_PLM_VAULT_DIR` | 否 | `storage/uploads/swb-plm-vault` | 受控电子图档仓落盘目录（自动创建目录，防路径穿越隔离） |
| `RD_PILOT_ALLOW_SELF_APPROVE` | 否 | `true`（试点默认允许填写原因特批） | 设为 `false` 时关闭职责分离（SoD）试点自审特批通道 |
| `RD_ACCESS_MODE` | 否 | `pilot` | 当 `NODE_ENV=production` 且 `RD_ACCESS_MODE=all_company` 时，SoD 职责分离始终严格返回 `403` 无任何绕过 |

---

### Meegle 回写契约 `2026-12-path-a-v2`

宿主机按 `meegleWritebackStatus.contractVersion` 核对版本。首次领取和发送前复核均返回配置的 `type_key`（与 `meegle_type_key` 一致）。`changed_fields_json`、`before_json` 和 `after_json` 使用目标字段键。只将 `after_json` 作为写入字段。数据库审计、回读指纹保留本地字段和优先级值，回读时由宿主机将选项键还原为 P 级。

- 项目发送名称 `name` 和周会看板中实际变更的四项白名单字段。回写生效期间，上游明确提供的阶段、状态、计划上市日、PVT 日期和角色代码以回读为准。
- 任务发送 `name`、`priority` 和 `schedule`。修改任一端时发送完整的 `{ start_time, end_time }`，日期使用 `YYYY-MM-DD`，空值为 `null`。
- 子任务发送 `name`、`priority` 和单日期 `planned_end`。仅 `create_subtask` 返回 `relation_key` 和数值 `relation_type: 1`。宿主机创建后用返回的 ID 与 `parent_external_id` 调关系接口绑定，完成后才确认成功。已创建但绑定结果不明时按 `UNKNOWN_RESULT` 处理，避免重复创建。

#### 项目清单 → 周会看板

通过 `ipdProjectUpdate` 提交项目编号、`expectedLockVersion` 和局部 `weekly` 对象。文本最多 4000 字，传 `null` 清空，省略保留原值。原生项目仅本地保存。飞书项目沿用逐字段回读保护。周会写回默认关闭，只有全局双开关和 `RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED=true` 同时开启时才入队。领取和发送前的二次确认均需声明 `supportsWeekly: true`，旧版 v2 工作者仍可处理普通项目名称更新。

| 项目字段 | weekly 属性 | 飞书 field_key |
| --- | --- | --- |
| 本周完成情况 | completed | field_90147d |
| 下周计划 | nextPlan | field_e73934 |
| 风险及进展 | risks | field_ec94b9 |
| 是否需要周会 | required（布尔值） | field_9385be |

全量 `projects[]` 和增量 `projectPatch` 均可提供 `fields: [{field_key, field_value}]` 或直接以表中键传值。同名字段按键区分，重复键拒收。同步和项目更新均接受布尔值、数字 1 / 0、“是” / “否”或选项 ID `2xwb13xrj`（是）/ `fk956l6s0`（否）。入站按采集时间排除旧周会数据。

本地编辑和收到周会字段时，在同一事务内按北京时间周一和项目编号更新 `rd_project_weekly_snapshots`。同周重复数据不产生新行，跨周保留历史。通过 `ipdWeeklyHistory` 按 `projectId` 读取最近 52 条记录。

以下环境变量均以 `RD_MEEGLE_WRITEBACK_` 开头。键的字符和长度限制同空间键。每类的字段键须互异且不能占用 `name`，各级选项键在同类内须互异。

| 变量后缀 | 未配置时的行为 |
| --- | --- |
| `TASK_PRIORITY_FIELD_KEY`、`SUBTASK_PRIORITY_FIELD_KEY` | 使用 `priority` |
| `TASK_SCHEDULE_FIELD_KEY`、`SUBTASK_PLANNED_END_FIELD_KEY` | 分别使用 `schedule`、`planned_end` |
| `TASK_PRIORITY_P0_KEY` 至 `TASK_PRIORITY_P3_KEY` | 使用对应的 P0 至 P3 |
| `SUBTASK_PRIORITY_P0_KEY` 至 `SUBTASK_PRIORITY_P2_KEY` | 使用对应的 P0 至 P2 |
| `SUBTASK_RELATION_KEY` | 只在本地创建子任务 |

升级前先停止领取并完成在途确认。启动时旧队列中超出白名单或排期不完整的未完成记录转入死信，标记为 `LEGACY_FIELDS`，保留原始差异供核对。变更映射前先处理完待发记录，避免按新配置发送旧变更。

### 第二批回写契约 `2026-12-path-a-v3`

状态接口的 `contractVersion` 固定为 `2026-12-path-a-v2`。省略版本或声明 v2 的领取和发送前复核只处理 01、04、12。配置有效的第二批实体时，状态接口另返回 `itemContractVersion`。领取第二批及使用领取凭据复核时均须在请求体传入 `"contractVersion": "2026-12-path-a-v3"`。两批独立领取，确认格式不变。

在原有空间、三种类型和双开关基础上，部署端按需配置下列类型键。变量均以 `RD_MEEGLE_WRITEBACK_` 开头。未配置、无效或冲突的新类型不参与回写，第一批继续工作。变更后重新初始化插件。

第二批还须同时配置以下隔离名单。各项以英文逗号分隔，区分大小写，精确匹配。空值、空项、通配符或无效项会关闭整批回写。名单不控制 v2 和独立客诉通道。

| 变量后缀 | 作用 |
| --- | --- |
| `V3_ENTITY_TYPES` | 必填，可选 `requirement`、`risk`、`timesheet`、`issue`、`defect`、`complaint` |
| `V3_PROJECT_IDS` | 必填，仅允许已绑定的 Meegle live 项目 ID |
| `V3_EXTERNAL_ITEM_IDS` | 可选，设置后只允许指定外部工作项，禁止新建。省略时在上述项目和类型内放行 |

单条灰度时只填一个项目 ID 和一个外部工作项 ID。02 使用 `V3_ENTITY_TYPES=requirement` 和 `REQUIREMENT_FIELDS=priority`，03 使用 `V3_ENTITY_TYPES=risk` 和 `RISK_FIELDS=title,risk_level,mitigation_plan`。其余类型保持关闭。入队、领取、租约过期处理和发送前复核均校验名单。收窄名单不会消费范围外的存量任务，重新放开前须核对积压记录。

同步风险的本地编辑持续受保护。只有已验证且有非空变更的字段参与回写。本地改挂项目的风险暂停回写。明确回读到与已推送值相同的字段时，仅在本地值也相同时解除该字段保护，保留其他本地编辑。

| 类型键后缀 | 来源 | 可核实的本地列范围 |
| --- | --- | --- |
| `TIMESHEET_TYPE_KEY` | 05 工时 | entry_date, hours, work_type, category, summary, project_id |
| `ISSUE_TYPE_KEY` | 10 问题 | title, priority（P0–P2）, severity, repro_steps |
| `DEFECT_TYPE_KEY` | 06 软研缺陷 | title, priority（P0–P3）, severity, repro_steps |
| `COMPLAINT_TYPE_KEY` | 11 客诉 | priority（P0–P2） |
| `REQUIREMENT_TYPE_KEY` | 02 需求 | title, priority, description |
| `RISK_TYPE_KEY` | 03 风险 | title, risk_level, mitigation_plan |

标题固定发送为 `name`。复现步骤默认发送为 `description`，其他列默认使用列名。除标题外，可用类型前缀、列名大写及 `_FIELD_KEY` 指定实际键，如 `RD_MEEGLE_WRITEBACK_RISK_RISK_LEVEL_FIELD_KEY`。宿主机负责枚举值和项目关联的转换。流程状态只从上游回读。根因、人员、部门、补贴及删除均不出站。

每种类型默认关闭。须在对应的 `_FIELDS` 中明确列出已核实的本地列，缺失、空白或包含未知列时整类关闭。例如 `ISSUE_UPDATE_ENABLED=false` 停用问题回写，`ISSUE_FIELDS=title,priority` 只允许标题和优先级，`ISSUE_PRIORITY_OPTIONS=P0,P1` 只允许这两个目标值。配置不能扩展表中范围。

所有第二批原生新建默认只写本地。02 和 11 不支持远端新建。其余类型仅在部署端已验证远端必填字段、枚举双向映射、可靠回读及 v3 宿主机后，才可显式设置对应的 `_CREATE_VERIFIED=true`，且须启用该类型所有字段。新建确认须回传 `externalId`，结果不明时报告 `UNKNOWN_RESULT`，禁止重复创建。

回读接口沿用驼峰字段。宿主机应省略未实际读到的字段，不能用默认值填充。省略字段、空文本和客诉合成标题均不核销。工时项须携带 `externalItemType` 为 `05` 及 `externalWorkItemId`，只更新已绑定的工时，保留本地填报人和在途工时。

列表和更新结果通过 `writebackFields` 和 `writebackOptions` 返回已开放的列和允许的目标值。v3 成功确认须有本次领取的发送前复核记录。终止失败后，下一次回读可恢复失败字段，后续本地修改仍受保护。

02 需求回读时，省略项目或父级会保留原值，显式传入 `null` 或空字符串会清空对应关联。跨项目移动时解除旧的父级关系。遇到在途创建、待核销的项目冲突或父级未到达时，按流返回 `deferredExternalWorkItemIds`。读取方应保留这些 ID 并在后续批次补读。

### 客户投诉与 8D 同步

统一问题池保留原编号、状态流转与版本。历史记录缺少责任人 ID 时由管理员在详情中绑定，禁止按同名匹配。飞书项目客诉在 8D 中只读。仅当第二批回写已开放 11 的优先级时，成员可从统一问题池修改该优先级。客户信息只接受代称，请勿传入客户真名、联系人、邮箱、电话或外部用户标识。

所有接口为宿主登录后的 `POST /api/plmWorkbench:<action>`，返回 `data`。宿主机负责外部鉴权、表键路由、字段映射、定时调用与发送。插件不保存多维表凭据。同步、规则和扫描限经数据库核验的管理员使用。

- `complaintGet` 接收 `{id}`，返回 issue、fields、customFields、ownerUserId、collaborators 与 canEdit。成员用 `complaintSave` 登记，提交 fields、customFields、collaborators 和可选 ownerUserId（默认本人）。修改仅限责任人或管理员，另传 id、lockVersion。成员 ID 使用宿主数字字符串。协同不自动授予修改权。
- fields 为 22 项完整字符串快照，未填的可选项传空串。通用信息为 productLine、projectId、productCode、customerAlias、reportedOn、dueOn、severity、status。D1 到 D8 为 team、title、reproSteps、batch、quantity、serialNumber、containment、rootCause、escapeCause、correctiveAction、implementation、validation、prevention、closure。日期采用 YYYY-MM-DD，等级 S0 至 S3，登记状态 open。customFields 为扩展键到文本的映射。三条产品线共用 productModel（产品型号）、faultCategory（故障分类），其他自定义键原样保留。
  - 电声（兼容旧值「电声异响」）使用 transducerType、testStation、excitation、testFrequency、distortion、abnormalSound。
  - 声像噪声使用 arrayModel、frequencyBand、measurementDistance、noiseSource。
  - 数采传感使用 sensorModel、channelCount、samplingRate、inputRange。
- 客诉页签与 `ipdIssuesList` 的 `sourceType=customer_complaint` 默认仅显示多维表同步和网页登记记录。productLine 可传单值或以英文逗号分隔多值。旧项目只读记录仍可通过统一问题池或显式指定 sourceSystem=meegle 查询。
- 宿主将多维表「跟进人」中已确认的企业内部员工按原顺序映射为 `complaintInbound` 顶层的 `followUpNames`，例如 `["示例甲","示例乙"]`。仅传纯中文姓名，最多 21 人，不传人员对象、联系方式、外部标识、部门或岗位。空数组、null 或缺省均表示待分配。存量记录需用更高 revision 补传姓名。列表和详情的 issue.followUpNames 首位为责任人，其余为协同人员。该字段只读，不参与授权、提醒路由或写回。工作台成员 ID 仍按原规则独立校验。详情中的客户代称已脱敏，原样提交会保留原值。
- `complaintInbound` 在登记快照上必传 ownerUserId、tableKey、recordId、revision（单条严格递增正整数），可在顶层传入本地编号 complaint_code（即 issue.issueCode）。历史已关闭记录允许省略 rootCause，网页端高危投诉关闭仍须填写根因。暂时关闭可传 fields.status 为「暂时关闭」，入库时标为 closed 并在 customFields.sourceStatus 保留原状态。已按表和记录联合键绑定的投诉只覆盖未被本地修改的字段，扩展键单独比较。存在未过期写回租约时返回冲突，租约过期后入站同步会清理过期租约，后续出队按最新外部版本（baseRevision）重建快照。
- 联合键未命中时，若编号匹配未绑定的本地投诉，或同产品线有未确认的新建快照（已知表键时还须同表），返回 `{"deferred":true}`，不新增记录。租约过期后仍保留新建快照。宿主须保留该记录的重读位置，完成 `complaintConfirm` 后在下一轮重读。
- `complaintDequeue` 接收 `{limit}`（默认 10，上限 50）。仅当宿主环境 RD_COMPLAINT_WRITEBACK_ENABLED 为 true 且规则 writeback 为 true 才可出队和确认。两者默认关闭。宿主按 items 的 operation 执行 create 或 update。新建按 productLine 路由并用 idempotencyKey 去重，更新核对 baseRevision 后仅应用 changed 列出的键（custom. 前缀为扩展字段）。禁止物理删除。租约五分钟，失败后以相同幂等键和快照重新领取，先核对外部结果，避免重复创建。
- `complaintConfirm` 由同一调用身份提交 id、claimId、tableKey、recordId 和写入后的 revision。成功后仅清除已确认且未再次变化的本地标记。协同人员恢复至最近入站或写回确认的成员集合时，自动清除该字段的本地编辑标记。业务写入、出队、确认和审计同事务提交，审计表禁止修改、删除或清空。
- `complaintRule` 接收空对象。`complaintConfigure` 提交读取的 version、enabled、dryRun、hour（北京时间 0 到 23，固定在所选小时的第 30 分钟，默认 09:30）与 writeback。默认禁用且仅干跑。`complaintScan` 默认干跑，返回脱敏客户代称、责任人与协同 ID、等级及单条详情 href。仅开启规则、关闭规则干跑并显式传入 `{"dryRun":false}` 时，北京时间周一至周五到点后首次扫描返回可发送的卡片。周末返回 skippedWeekend 为 true 和空卡片，不占用发送日期。干跑不限时间。扫描仅包含多维表同步和网页登记的未关闭投诉，排除暂时关闭。宿主只发送响应中 dryRun 为 false 的 cards，并负责持久化与投递重试。

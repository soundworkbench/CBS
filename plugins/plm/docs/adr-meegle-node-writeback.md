# 飞书存量项目的流程节点受控写回

Refs #173

## 决策

项目详情抽屉通过 `ipdNodeUpdate` 写入。服务端使用当前激活角色与宿主数据库成员关系的交集验证写权限，检查项目与节点的绑定、来源及版本。该入口只接收排期、状态、进展备注和请求定位字段。阶段评审仍须通过原有审批，讨论、交付件、裁剪和流程模板权限保持不变。

本地事务保存节点、版本、字段保护标记和只追加审计。节点出站要求全局环境开关、数据库开关和独立开关 `RD_MEEGLE_WRITEBACK_NODE_ENABLED` 同时开启。独立开关默认关闭，仅接受字面值 `true`。可用 `RD_MEEGLE_WRITEBACK_NODE_PROJECT_IDS` 将范围限定到逗号分隔的项目外部 ID，按完整 ID 匹配。未设置时允许全部合格项目，配置为空时不放行。开关关闭或项目不在范围内时只保留本地修改，重新开启不会补发停用期间的编辑。空间键由宿主配置提供，服务端按批准空间的 SHA-256 摘要核验，未匹配时禁止节点出站。

## 宿主机交接

沿用现有领取、发送前复核、回执三步。v2 工作者在领取和发送前复核时都必须声明 `supportsNode: true`，服务端两次均复核开关和项目范围。宿主机需识别 `entity_type=node` 与 `operation=update_node`。使用 `space_key`、项目类型 `type_key`、项目 `work_item_id` 和节点 `node_id` 定位。仅发送 `after_json` 中出现的字段。宿主机持有外部凭据并负责外部接口的格式转换。启用前需对照宿主适配器确认以下映射。

| 本地列 | 领取载荷 | 同步输入 |
| --- | --- | --- |
| planned_start、planned_end | schedule.start_time、schedule.end_time，YYYY-MM-DD 或 null，成对提供 | es、ef |
| status | status 取 not_started、doing、finished，is_completed 由 finished 推导 | s |
| note | remark，最多 500 字，空串表示清空 | note，缺省表示未观测 |

成功回执记录待核销的本地字段值。全量和单项目同步按项目与节点键就地合并。只有外部观测值与已发送值一致才核销该字段，若本地已有新值则保留编辑保护。入站同步不产生出站事件。

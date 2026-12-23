# 工程变更会签目录

Refs #214

宿主机只读拉取上游目录，在本地完成脱敏，使用现有同步权限向 `POST /api/plmWorkbench:syncOrgDirectory` 提交增量批次。插件启动时在 PostgreSQL 幂等创建 `rd_org_directory_members`。目录表不开放通用 REST 读写。

```json
{
  "items": [
    {
      "memberKey": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "displayName": "周检验",
      "departmentName": "品控部",
      "active": true,
      "linkedUserId": null
    }
  ]
}
```

- 每批 1 至 1000 条，按成员键更新。宿主机对稳定源标识做 HMAC-SHA256，发送小写十六进制摘要。换部门或改名时保持成员键不变。禁止上传原始标识、联系方式、证件、完整人员对象及其他字段。
- 姓名限 2 至 24 个汉字。部门名称最多 80 个字符，允许中英文、少量数字和常用分隔符。离职请显式发送 `active: false`，批次未覆盖的成员保持原状。
- `linkedUserId` 是站内账号 ID 字符串，必须与当前昵称匹配且仅能绑定一个成员。未提供或传空值会清除显式关联。同步方需为已确认的关联持续传值。
- 成功响应包括 `changed` 和 `unchanged`。完全重放不会产生重复记录或审计。重复键、非法字段或关联冲突会拒绝整批。并发修改引起的 409 需要核对最新数据。审计只记录操作人和变更数量，与目录变更同事务提交。

已登录的工作台用户通过 `GET /api/plmWorkbench:plmEmployeeDirectory?q=品控&limit=50` 按姓名或部门搜索。响应包含 `total` 和 `items`，每项仅含 `memberKey`、`name`、`departmentName`、`userId`。默认返回前 20 条，最多 200 条。目录和站内昵称均唯一时可自动匹配，重名须由宿主机确认关联。未匹配目录的站内账号仍可单独选择。

创建与草稿提交通过 `reviewNodes` 传递 `assigneeMemberKey`、`assigneeName` 和可空的 `assigneeUserId`。服务端复核当前身份，拒绝仅凭姓名提交。无账号节点可进入会签并展示进度。已提交的无账号节点需等宿主机同步明确关联后才能由对应账号签批。申请人不得自行签批。

# 工程数据合规报告入站契约

宿主机读取上游报告并调用 `POST /api/plmWorkbench:plmComplianceSync`，沿用 `syncSapPlm` 的同步鉴权。插件只写本地报告和审计日志，不访问上游或下载附件。只传已脱敏的业务字段、稳定标识和不含凭据的 HTTPS 链接。

## 请求示例

```json
{
  "sourceSystem": "sample",
  "externalTableId": "reports",
  "items": [
    {
      "externalRecordId": "wire-1",
      "reportName": "线材限制物质检测",
      "certType": "RoHS",
      "reportSubtype": "十项",
      "objectCategory": "线材",
      "supplierOrClient": "样例委托方",
      "sourceChannel": "委托检测",
      "issuedAt": "2030-01-01",
      "expiresAt": "2031-01-01",
      "externalUrl": "https://example.org/reports/wire-1",
      "attachments": [{"name": "检测.pdf", "size": 512, "mimeType": "application/pdf"}]
    },
    {
      "externalRecordId": "product-2",
      "reportName": "成品符合性声明",
      "certType": "厂商声明",
      "objectCategory": "成品",
      "expiresAt": null
    }
  ]
}
```

每批对应一个来源系统和一张表，最多 500 条。三项来源标识分别最多 128 字符，批内记录标识不可重复。每条必填记录标识、报告名称、主分类和对象类别（成品、物料、线材）。RoHS 和 REACH 的具体检测项写入 `reportSubtype`。可选字段还包括 `material`、`certNo`、`productName` 和 `authority`。每个附件必填名称，可选字节数、媒体类型和 `url`，每条最多 30 个附件。

日期按北京时间的自然日比较，格式为 YYYY-MM-DD。到期日当天仍有效，剩余 0 至 90 天预警。无到期日的厂商声明默认为长期有效，其他长期声明须显式传 `longTerm: true`，同时省略到期日或填 null。签发日可省略。

## 重放与清理

每条按来源系统、表标识、记录标识整体替换，省略可选字段会清空旧值。外部证书编号保存在 `external_cert_no`，列表统一返回 `certNo`。人工登记与批量导入继续使用唯一的 `cert_no`，同号记录互不覆盖。

每次请求清理该来源表中已过期的记录，含本次明确传入过期日期的旧记录。分页缺席的有效报告保留。宿主机在有效集为空时也应发送 `items: []` 触发清理。无效批次整批拒绝，写入和审计在同一事务内完成。

响应的 `data` 包含 `ok`、`syncedAt`、新增数 `inserted`、覆盖数 `updated`、清理数 `removed` 和本批过期条数 `expired`。通过 `plmCerts` 查询，长期有效报告的 `expiresAt` 为空字符串，`daysRemaining` 为 null。

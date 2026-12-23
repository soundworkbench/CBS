# SAP S/4HANA Cloud 只读同步契约（`POST /api/plmWorkbench:syncSapPlm`）

本文档面向宿主机 SAP 同步脚本与运维工程师，定义从公司 **SAP S/4HANA Cloud**（OData V2 `API_PRODUCT_SRV` + `API_BILL_OF_MATERIAL_SRV;v=0002`）向 NocoBase 插件 `@soundworkbench/plugin-plm`（PostgreSQL 原生集合）单向只读同步 **物料主数据** 与 **BOM 抬头 / BOM 明细行** 的标准接口契约。

---

## 1. 鉴权与安全硬约束

- **端点**：`POST https://workbench.example.com/api/plmWorkbench:syncSapPlm`
- **鉴权方式（二选一，严格同 `syncMeegle`）**：
  1. `Authorization: Bearer <RD_SYNC_TOKEN>`（服务端采用 SHA-256 + `timingSafeEqual` 恒定时间校验）；
  2. NocoBase API Key / JWT 对应数据库 `rolesUsers` 中真实拥有 `rd_meegle_sync` 或 `root` 角色（**严禁信任未验证的 `X-Role` 请求头，且拒绝 `rd_builder` 等普通角色，未授权一律返回 `403 SYNC_FORBIDDEN`**）。
- **严格零 PII 守卫（`scanZeroPiiStrict`）**：
  - 每个批次请求在入库前都会执行全递归零 PII 扫描；
  - **禁止出现任何个人身份字段名或格式**：邮箱（`*@*.*`）、中国/国际手机号、飞书 `ou_`/`on_` ID、Meegle `user_key`，以及 `owner`/`creator_name`/`user_name`/`email`/`phone` 等键名；
  - 一旦命中立即拒绝整个批次，返回 **`HTTP 422 PII_DETECTED`**，绝不落库。
- **单向只读 & 本地 PLM 富化保护**：
  - `parts_batch` 仅更新 SAP 主数据字段（`name`, `product_type`, `product_group`, `base_unit`, `plants_json`, `sap_changed_at`, `data_source='sap_live'`, `sap_sync_status='已同步'`, `lifecycle='已发布'`）；
  - 若 `sap_code` 在 `rd_plm_parts` 已存在，**自动保留**本地 PLM 富化字段（`rev`, `tool`, `category`, `reuse_grade`, `lock_status`, `avl_json`, `used_in_json`, `history_json`）；
  - `bom_items_batch` 仅替换 `data_source='sap_live'` 的明细行，**绝不影响**预置样机红线 EBOM（`DemoDevice-X1` / `DemoArray-A1` / `DEMODAQ_GO`，`data_source='seed'`）。

---

## 2. 推荐批次大小与同步顺序

- **服务端单批硬上限**：`2,000` 条/请求（超出返回 `400 INVALID_SAP_SYNC_BATCH`）。
- **生产推荐批次大小**：**`1,000` 条/请求**（PG 内部按 250 行/语句分块单事务 `ON CONFLICT` Upsert，每批耗时 < 60ms）。
- **标准 4 步执行顺序（使用同一个 `syncRunId`，如 `sap-20261209-001`）**：
  1. `mode: "parts_batch"` — 分批推送全量/增量物料主数据；
  2. `mode: "bom_headers_batch"` — 分批推送 BOM 抬头，自动置位匹配物料的 `has_bom = true`；
  3. `mode: "bom_items_batch"` — 分批推送 BOM 明细行，建议按 `bomKey` 边界切批；
  4. `mode: "finalize"` — 刷新全表 `rd_plm_parts.has_bom` 标记与 `rd_plm_bom_headers.item_count`，写入零 PII 同步回执到 `rd_plm_sap_jobs` 并返回实库统计。

> **大 BOM 跨批拆分提示**：若单个 `bomKey` 明细行数超过 1,000 行需要拆成多个 `bom_items_batch` 请求，请在第 1 批传入 `"replaceBomKeys": ["<bomKey>"]`（先清空旧行再写入），第 2 批及后续批次传入 `"replaceBomKeys": []`（仅追加不重复清空）。

---

## 3. SAP S/4HANA Cloud OData V2 字段映射表

### 3.1 物料主数据（`API_PRODUCT_SRV` -> `parts_batch`）

| SAP OData 实体 / 字段 | `parts_batch` JSON 字段 | 数据库列（`rd_plm_parts`） | 说明 |
| --- | --- | --- | --- |
| `A_Product.Product` | `sapCode` *(必填)* | `sap_code` (unique) | 去除前导零策略由拉取端保持与 BOM 一致 |
| `A_ProductDescription.ProductDescription` (`Language='ZH'` 优先，回退 `'EN'`) | `name` *(必填)* | `name` | 物料短文本描述 |
| `A_Product.ProductType` | `productType` | `product_type` | 如 `FERT` / `HALB` / `ROH` / `HAWA` |
| `A_Product.ProductGroup` | `productGroup` | `product_group` | SAP 物料组编码 |
| `A_Product.BaseUnit` | `baseUnit` | `base_unit` / `unit` | 基本计量单位（如 `EA`、`PCS`、`PC`、`M`） |
| `A_ProductPlant.Plant`（按 `Product` 聚合去重数组） | `plants` | `plants_json` (jsonb) | 如 `["1000", "2000"]` |
| `A_Product.LastChangeDateTime` / `LastChangeDate` | `sapChangedAt` | `sap_changed_at` | ISO-8601 字符串，如 `2026-12-08T09:15:00Z` |
| `A_Product.SizeOrDimensionText` / 规格扩展文本 | `spec` *(可选)* | `spec` | 非空时更新；空字符串时保留本地既有 `spec` |

> **不要同步的字段**：`CreatedByUser`、`LastChangedByUser` 等 SAP 用户名/人员字段请勿写入请求体，避免触发零 PII 守卫或引入人员信息。

### 3.2 BOM 抬头（`API_BILL_OF_MATERIAL_SRV;v=0002` -> `bom_headers_batch`）

| SAP OData 实体 / 字段 | `bom_headers_batch` JSON 字段 | 数据库列（`rd_plm_bom_headers`） | 说明 |
| --- | --- | --- | --- |
| `${Material}::${Plant}::${BillOfMaterialVariantUsage}::${BillOfMaterialVariant}` | `bomKey` *(必填)* | `bom_key` (unique) | 复合唯一键，推荐格式 `物料::工厂::用途::可选号` |
| `MaterialBOM.Material` | `material` *(必填)* | `material` | 父件 SAP 料号 |
| `A_ProductDescription.ProductDescription`（可选，缺省自动从 `rd_plm_parts` 回填） | `materialName` | `material_name` | 父件名称 |
| `A_Product.ProductType`（可选，缺省自动从 `rd_plm_parts` 回填） | `productType` | `product_type` | 父件类型（如 `FERT`/`HALB`） |
| `MaterialBOM.Plant` | `plant` *(必填)* | `plant` | 工厂代码（如 `1000`） |
| `MaterialBOM.BillOfMaterialVariantUsage` | `bomUsage` *(必填)* | `bom_usage` | BOM 用途（如 `1` 生产、`2` 工程） |
| `MaterialBOM.BillOfMaterialVariant`（或 `BillOfMaterial`） | `bomNo` *(必填)* | `bom_no` | BOM 可选号/编号（如 `01`） |
| `MaterialBOM.BOMVersionStatus` / `BillOfMaterialStatus` | `bomVersionStatus` | `bom_version_status` | 如 `01` / `Active` |
| `MaterialBOM.BOMHeaderBaseUnit` | `baseUnit` | `base_unit` | 抬头基本单位 |
| `MaterialBOM.BOMHeaderQuantityInBaseUnit` | `baseQty` | `base_qty` | 抬头基准数量（默认 `1`） |
| 统计 `MaterialBOMItem` 行数 | `itemCount` | `item_count` | `finalize` 时也会以实库行数为准自动校准 |

### 3.3 BOM 明细行（`API_BILL_OF_MATERIAL_SRV;v=0002` -> `bom_items_batch`）

| SAP OData 实体 / 字段 | `bom_items_batch` JSON 字段 | 数据库列（`rd_plm_bom_rows`） | 说明 |
| --- | --- | --- | --- |
| 对应抬头的 `bomKey` | `bomKey` *(必填)* | `bom_key` | 关联 `rd_plm_bom_headers.bom_key` |
| `MaterialBOM.Material` | `parentMaterial` *(必填)* | `parent_material` / `product_id` | 直接父件料号 |
| `MaterialBOMItem.BillOfMaterialComponent` | `childMaterial` *(必填)* | `child_material` / `sap_code` | 子件料号 |
| `MaterialBOMItem.BillOfMaterialItemNumber` | `itemNo` | `item_no` | SAP 行项目号（如 `0010`、`0020`） |
| 行序号（整数 `0..N`） | `seq` *(必填)* | `seq` | 控制单级展开排序 |
| `MaterialBOMItem.BillOfMaterialItemQuantity` | `qty` *(必填)* | `qty` | 子件用量（数值） |
| `MaterialBOMItem.BillOfMaterialItemUnit` | `unit` | `unit` | 子件计量单位（默认 `EA`） |
| `MaterialBOM.Plant` | `plant` | `plant` | 工厂代码 |
| `MaterialBOMItem.BOMItemDescription` / 位号文本 | `note` *(可选)* | `note` | 装配备注 / 位号 |

---

## 4. 完整请求体 Schema 与 `curl` 示例（给运维人员）

环境变量准备：
```bash
export NB_BASE="https://workbench.example.com"
export RD_SYNC_TOKEN="<宿主机同步凭证>"
export RUN_ID="sap-$(date +%Y%m%d-%H%M%S)"
```

### 4.1 推送物料批次（`parts_batch`）

```bash
curl -sS -X POST "${NB_BASE}/api/plmWorkbench:syncSapPlm" \
  -H "Authorization: Bearer ${RD_SYNC_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"mode\": \"parts_batch\",
    \"syncRunId\": \"${RUN_ID}\",
    \"items\": [
      {
        \"sapCode\": \"101-8500-001\",
        \"name\": \"DemoArray-A1 声像派整机（防爆版）\",
        \"productType\": \"FERT\",
        \"productGroup\": \"FG-ACOUSTIC\",
        \"baseUnit\": \"EA\",
        \"plants\": [\"1000\", \"2000\"],
        \"sapChangedAt\": \"2026-12-08T10:00:00Z\",
        \"spec\": \"128 通道工业声学成像仪\"
      },
      {
        \"sapCode\": \"201-8500-010\",
        \"name\": \"128 通道 MEMS 麦克风阵列模组\",
        \"productType\": \"HALB\",
        \"productGroup\": \"SF-ARRAY\",
        \"baseUnit\": \"EA\",
        \"plants\": [\"1000\"],
        \"sapChangedAt\": \"2026-12-08T09:30:00Z\"
      },
      {
        \"sapCode\": \"301-MEMS-064\",
        \"name\": \"高信噪比数字硅麦 SMD\",
        \"productType\": \"ROH\",
        \"productGroup\": \"RM-SENSOR\",
        \"baseUnit\": \"PCS\",
        \"plants\": [\"1000\"]
      }
    ]
  }"
```

响应示例（已禁用 NocoBase `dataWrapping` 破坏性改写，统一 `{ "data": ... }`）：
```json
{
  "data": {
    "ok": true,
    "mode": "parts_batch",
    "syncRunId": "sap-20261209-090000",
    "upserted": 3,
    "syncedAt": "2026-12-09T09:00:01.123Z"
  }
}
```

### 4.2 推送 BOM 抬头批次（`bom_headers_batch`）

```bash
curl -sS -X POST "${NB_BASE}/api/plmWorkbench:syncSapPlm" \
  -H "Authorization: Bearer ${RD_SYNC_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"mode\": \"bom_headers_batch\",
    \"syncRunId\": \"${RUN_ID}\",
    \"items\": [
      {
        \"bomKey\": \"101-8500-001::1000::1::01\",
        \"material\": \"101-8500-001\",
        \"materialName\": \"DemoArray-A1 声像派整机（防爆版）\",
        \"productType\": \"FERT\",
        \"plant\": \"1000\",
        \"bomUsage\": \"1\",
        \"bomNo\": \"01\",
        \"bomVersionStatus\": \"Active\",
        \"baseUnit\": \"EA\",
        \"baseQty\": 1,
        \"itemCount\": 1
      },
      {
        \"bomKey\": \"201-8500-010::1000::1::01\",
        \"material\": \"201-8500-010\",
        \"materialName\": \"128 通道 MEMS 麦克风阵列模组\",
        \"productType\": \"HALB\",
        \"plant\": \"1000\",
        \"bomUsage\": \"1\",
        \"bomNo\": \"01\",
        \"bomVersionStatus\": \"Active\",
        \"baseUnit\": \"EA\",
        \"baseQty\": 1,
        \"itemCount\": 1
      }
    ]
  }"
```

### 4.3 推送 BOM 明细批次（`bom_items_batch`）

```bash
curl -sS -X POST "${NB_BASE}/api/plmWorkbench:syncSapPlm" \
  -H "Authorization: Bearer ${RD_SYNC_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"mode\": \"bom_items_batch\",
    \"syncRunId\": \"${RUN_ID}\",
    \"replaceBomKeys\": [
      \"101-8500-001::1000::1::01\",
      \"201-8500-010::1000::1::01\"
    ],
    \"items\": [
      {
        \"bomKey\": \"101-8500-001::1000::1::01\",
        \"parentMaterial\": \"101-8500-001\",
        \"childMaterial\": \"201-8500-010\",
        \"itemNo\": \"0010\",
        \"seq\": 10,
        \"qty\": 1,
        \"unit\": \"EA\",
        \"plant\": \"1000\",
        \"note\": \"主阵列模组\"
      },
      {
        \"bomKey\": \"201-8500-010::1000::1::01\",
        \"parentMaterial\": \"201-8500-010\",
        \"childMaterial\": \"301-MEMS-064\",
        \"itemNo\": \"0010\",
        \"seq\": 10,
        \"qty\": 128,
        \"unit\": \"PCS\",
        \"plant\": \"1000\",
        \"note\": \"U1-U128\"
      }
    ]
  }"
```

### 4.4 完成收尾与全库统计刷新（`finalize`）

```bash
curl -sS -X POST "${NB_BASE}/api/plmWorkbench:syncSapPlm" \
  -H "Authorization: Bearer ${RD_SYNC_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"mode\": \"finalize\",
    \"syncRunId\": \"${RUN_ID}\",
    \"counts\": {
      \"parts\": 32000,
      \"bomHeaders\": 500,
      \"bomItems\": 8000
    }
  }"
```

响应示例：
```json
{
  "data": {
    "ok": true,
    "mode": "finalize",
    "syncRunId": "sap-20261209-090000",
    "stats": {
      "totalParts": 32016,
      "sapLiveParts": 32000,
      "totalBomHeaders": 500,
      "totalBomItems": 8000
    },
    "syncedAt": "2026-12-09T09:00:12.456Z"
  }
}
```

---

## 5. 查询验证命令（同步后自检）

```bash
# 1. 分页查询 SAP 成品物料 + 分面计数
curl -sS "${NB_BASE}/api/plmWorkbench:plmParts?productType=FERT&hasBom=1&page=1&pageSize=20" \
  -H "Authorization: Bearer <USER_JWT>"

# 2. 在 BOM 抬头中模糊检索
curl -sS "${NB_BASE}/api/plmWorkbench:plmBomSearch?q=8500&plant=1000&page=1&pageSize=20" \
  -H "Authorization: Bearer <USER_JWT>"

# 3. 展开任意 SAP 料号多级递归 EBOM（默认 6 层，最多 8 层 / 2000 行，循环安全）
curl -sS "${NB_BASE}/api/plmWorkbench:plmBom?productId=101-8500-001&plant=1000&maxDepth=6" \
  -H "Authorization: Bearer <USER_JWT>"

# 4. 多级 Where-Used 反向追溯（返回直属父件与顶层 FERT 成品）
curl -sS "${NB_BASE}/api/plmWorkbench:plmWhereUsed?sap=301-MEMS-064&maxDepth=5" \
  -H "Authorization: Bearer <USER_JWT>"
```

---

## 6. 错误码一览

| HTTP 状态码 | 错误码 | 触发原因 |
| --- | --- | --- |
| `400` | `INVALID_SAP_SYNC_BATCH` | Zod 校验失败（缺少必填字段、单批超过 `2000` 条、无效 `mode`） |
| `403` | `SYNC_FORBIDDEN` | 未提供有效 `RD_SYNC_TOKEN` 且当前用户无 `rd_meegle_sync` / `root` 角色 |
| `422` | `PII_DETECTED` | 批次载荷命中邮箱、手机号、飞书 ID、Meegle `user_key` 或禁止的人员字段名 |
| `500` | `RD_WORKBENCH_INTERNAL_ERROR` | 数据库连接或事务异常（单批事务自动回滚） |

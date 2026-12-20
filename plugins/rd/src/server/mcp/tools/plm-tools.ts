import { z } from 'zod/v4';
import { PLM_BOM_READ_ROLES } from '../../../shared/access-control/roles';
import {
  DOC_RMA_PILOT_READ_ROLES, DOC_RMA_PILOT_WRITE_ROLES, RMA_ROOT_CAUSE_CATEGORIES, RMA_SEVERITIES,
} from '../../../shared/doc-rma-pilot/types';
import { parseVaultFileNote } from '../../../shared/plm/vault';
import { getCbbShelf } from '../../cbb-shelf-service';
import { listPilotBatches } from '../../doc-rma-pilot/pilot-batch-service';
import { upsertRmaFeedback } from '../../doc-rma-pilot/rma-pilot-service';
import { getBom, searchBoms } from '../../plm/bom-service';
import { listComplianceCerts, listRequirements } from '../../plm/compliance-service';
import { listEcns } from '../../plm/ecn-service';
import { createEcr, listEcrs } from '../../plm/ecr-service';
import { listParts } from '../../plm/parts-service';
import { listVaultFiles } from '../../plm/vault-version-service';
import { WRITE_INVALIDATION_NAMESPACES } from '../../read-cache';
import { id, pageOf, paging, readTool, text, writeTool } from './domain-tool';

const search = { q: text.optional(), ...paging };

export const plmTools = [
  readTool({
    name: 'plm_parts_search', description: '按关键词、物料类型或分组检索器件。', targetEntity: 'rd_plm_parts',
  }, z.strictObject({
    ...search, productType: text.optional(), productGroup: text.optional(), hasBom: z.boolean().optional(),
  }), async (db, args) => {
    const { items, total, page, pageSize } = await listParts(db, args);
    return { total, page, pageSize, items: items.map(({ sap, name, rev, category, spec, unit, lifecycle, productType, hasBom }) =>
      ({ sap, name, rev, category, spec, unit, lifecycle, productType, hasBom })) };
  }),

  readTool({
    name: 'plm_ebom_query', description: '检索工程 BOM，指定 productId 或 bomKey 时展开明细。',
    targetEntity: 'rd_plm_bom_headers', allowedRoles: PLM_BOM_READ_ROLES,
  }, z.strictObject({
    ...search, productId: text.optional(), plant: text.optional(), bomKey: text.optional(), maxDepth: id.max(10).optional(),
  }), async (db, { productId, bomKey, plant, maxDepth, ...filter }) =>
    productId || bomKey ? getBom(db, productId ?? '', { bomKey, plant, maxDepth }) : searchBoms(db, { ...filter, plant })),

  readTool({
    name: 'plm_vault_files_list', description: '列出可见图档的编号、名称、版本和生命周期。',
    targetEntity: 'rd_plm_files',
  }, z.strictObject({
    ...search, sapCode: text.optional(), latestOnly: z.boolean().optional(), lifecycle: text.optional(),
  }), async (db, args, auth) => {
    const { items, page, pageSize } = await listVaultFiles(db, args, auth.roles);
    // Never include privileged rows, raw notes, paths or counts of excluded files.
    const visible = items.filter(file => ![file, file.metadata, file.note].some(note =>
      parseVaultFileNote(note, file.fileName).confidentiality === 'secret'));
    return { page, pageSize, items: visible.map(({ fileId, sapCode, fileName, fileCategory, version, lifecycle, isLatest }) =>
      ({ fileId, sapCode, fileName, fileCategory, version, lifecycle, isLatest })) };
  }),

  readTool({
    name: 'plm_changes_list', description: '查询工程变更申请及变更通知。', targetEntity: 'rd_plm_ecrs',
  }, z.strictObject({ ...search, status: text.optional() }), async (db, { page, pageSize, q, status }) => {
    const [ecrs, ecns] = await Promise.all([listEcrs(db, { q, status, page, pageSize }), listEcns(db, { q })]);
    return {
      ecrs: { total: ecrs.total, items: ecrs.items.map(({ ecrNo, title, status, reasonType, targetMaterials, createdAt }) =>
        ({ ecrNo, title, status, reasonType, targetMaterials, createdAt })) },
      ecns: pageOf(ecns.items.filter(row => !status || row.status === status)
        .map(({ id, title, status }) => ({ id, title, status })), page, pageSize),
    };
  }),

  readTool({
    name: 'plm_prototypes_list', description: '查询可见项目的样机试制批次及良率。',
    targetEntity: 'rd_pilot_batches', allowedRoles: DOC_RMA_PILOT_READ_ROLES,
  }, z.strictObject({ ...search, projectId: id.optional(), sapCode: text.optional() }),
  async (db, { page, pageSize, q, projectId, sapCode }) => {
    const { rows } = await listPilotBatches(db, { q, project_id: projectId, product_sap_code: sapCode });
    return pageOf(rows, page, pageSize);
  }),

  readTool({
    name: 'plm_certs_avl_list', description: '查询合规证书及二供 AVL 验证记录。',
    targetEntity: 'rd_plm_compliance_certs',
  }, z.strictObject({ ...search, material: text.optional(), status: text.optional() }),
  async (db, { page, pageSize, ...filter }) => {
    const [certs, avl] = await Promise.all([
      listComplianceCerts(db, filter), listRequirements(db, { ...filter, recordType: 'avl_qual' }),
    ]);
    return { certs: pageOf(certs.items, page, pageSize), avl: pageOf(avl.items, page, pageSize) };
  }),

  readTool({
    name: 'plm_reuse_list', description: '按料号或名称查询平台复用模块。', targetEntity: 'rd_plm_parts',
  }, z.strictObject(search), async (db, { page, pageSize, q }) => {
    const { items } = await getCbbShelf(db, { planningBundle: null });
    return pageOf(items.filter(item => !q || [item.sapCode, item.name].join(' ').toLowerCase().includes(q.toLowerCase())),
      page, pageSize);
  }),

  writeTool({
    name: 'plm_ecr_draft_create', description: '新建工程变更申请草稿，不提交审批。',
    targetEntity: 'rd_plm_ecrs', invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.plmEcrCreate,
  }, z.strictObject({
    title: text.min(2), targetMaterials: z.array(text.max(80)).min(1).max(50),
    reasonType: z.enum(['降本', '品质整改', '供应替代', '客户定制', '工艺优化']).optional(),
    beforeChangeDesc: z.string().max(4000).optional(), afterChangePlan: z.string().max(4000).optional(),
    involvesCertification: z.boolean().optional(), status: z.literal('draft').optional(),
    submitImmediately: z.literal(false).optional(),
  }), async (db, { status, ...input }, auth, tx) => {
    const data = await createEcr(db, { ...input, submitImmediately: false },
      { userId: auth.userId, name: auth.displayName }, Date.now(), tx);
    return { data, targetId: data.ecrNo };
  }),

  writeTool({
    name: 'plm_pilot_rma_log', description: '登记一条新的试制或售后故障反馈。',
    targetEntity: 'rd_rma_feedbacks', allowedRoles: DOC_RMA_PILOT_WRITE_ROLES,
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.rmaFeedbackUpsert,
  }, z.strictObject({
    product_sap_code: text.min(2).max(80), product_model: text.min(2).max(120), batch_code: text.max(80).optional(),
    failure_symptom: z.string().trim().min(4).max(4000), root_cause_category: z.enum(RMA_ROOT_CAUSE_CATEGORIES),
    severity: z.enum(RMA_SEVERITIES),
  }), async (db, input, auth, tx) => {
    // The RMA service opens its own managed transaction. Join the MCP audit transaction.
    const sequelize = new Proxy(db.sequelize, {
      get: (obj, key) => key === 'transaction' ? (run: (transaction: unknown) => unknown) => run(tx) : Reflect.get(obj, key),
    });
    const joined = new Proxy(db, { get: (obj, key) => key === 'sequelize' ? sequelize : Reflect.get(obj, key) });
    const data = await upsertRmaFeedback(joined, input, {
      userId: auth.userId, numericUserId: auth.numericUserId, name: auth.displayName, roles: auth.roles,
    });
    return { data, targetId: String(data.id) };
  }),
];

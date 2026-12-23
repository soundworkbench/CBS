import { productModels, modelDocument } from './product-model';
import { mapVaultFileRow } from './vault-common';
import { vaultVisibility } from './vault-access';
import { readPartFacets, invalidatePartFacets } from './parts-facet-cache';
import { approvedSearch, projectPage, statusClause } from '../part-catalog/projection';
import type { Database } from '@nocobase/database';
import {
  NON_CLEANSABLE_PRODUCT_TYPES,
  type PlmAvlSupplier,
  type PlmCadFile,
  type PlmCleansingSummary,
  type PlmCreatePartInput,
  type PlmPart,
  type PlmPartDetailResponse,
  type PlmPartShape,
  type PlmPartsFacets,
  type PlmPartsFilter,
  type PlmPartsListResponse,
  type PlmProductTypeFacet,
  type PlmRevisionEntry,
  type PlmUpdatePartPatch,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  assertActiveEcnForMaterial,
  CreatePartInputSchema,
  formatProductTypeFacets,
  loadPartsBySapCodes,
  mapCadRow,
  mapPartRow,
  parseJsonArray,
  PlmServiceError,
  toPlain,
  UpdatePartPatchSchema,
} from './common';
import { getWhereUsed, type GetWhereUsedOptions } from './bom-where-used-service';

// ==================== Scalable Paginated Parts Search ====================

const NON_CLEANSABLE_SET = new Set<string>(NON_CLEANSABLE_PRODUCT_TYPES);

async function loadGlobalFacets(db: Database): Promise<PlmPartsFacets> {
  const [types, headers, specStats] = await Promise.all([
    runPgSelect<{ code: string; count: number; sap_live_parts: number; seed_parts: number }>(
      db,
      `SELECT COALESCE(NULLIF(UPPER(TRIM(product_type)), ''), 'OTHER') AS code,
         COUNT(1)::int AS count,
         COUNT(*) FILTER (WHERE data_source = 'sap_live')::int AS sap_live_parts,
         COUNT(*) FILTER (WHERE data_source IS DISTINCT FROM 'sap_live')::int AS seed_parts
       FROM rd_plm_parts GROUP BY 1`,
    ),
    runPgSelect<{ total: number }>(db, 'SELECT COUNT(*)::int AS total FROM rd_plm_bom_headers'),
    runPgSelect<{
      approved: number;
      external_draft: number;
      pending_review: number;
      conflict: number;
    }>(
      db,
      `SELECT
         COUNT(DISTINCT p.sap_code) FILTER (
           WHERE s.cleansing_status = 'approved'
             AND NOT EXISTS (
               SELECT 1 FROM rd_plm_part_specs d
               WHERE d.sap_code = p.sap_code
                 AND d.superseded_at IS NULL
                 AND d.cleansing_status IN ('pending_review', 'external_draft', 'conflict')
             )
         )::int AS approved,
         COUNT(DISTINCT p.sap_code) FILTER (WHERE s.cleansing_status = 'external_draft')::int AS external_draft,
         COUNT(DISTINCT p.sap_code) FILTER (WHERE s.cleansing_status = 'pending_review')::int AS pending_review,
         COUNT(DISTINCT p.sap_code) FILTER (WHERE s.cleansing_status = 'conflict')::int AS conflict
       FROM rd_plm_parts p
       JOIN rd_plm_part_specs s ON s.sap_code = p.sap_code AND s.superseded_at IS NULL
       WHERE UPPER(COALESCE(p.product_type, '')) <> ALL($1::text[])`,
      [[...NON_CLEANSABLE_PRODUCT_TYPES]],
    ).catch(() => []),
  ]);

  let cleansableTotal = 0;
  let excludedTotal = 0;
  for (const row of types) {
    const cnt = Number(row.count);
    if (NON_CLEANSABLE_SET.has(row.code)) excludedTotal += cnt;
    else cleansableTotal += cnt;
  }
  const st = specStats[0];
  const approved = Number(st?.approved ?? 0);
  const externalDraft = Number(st?.external_draft ?? 0);
  const pendingReview = Number(st?.pending_review ?? 0);
  const conflict = Number(st?.conflict ?? 0);
  const cleansingSummary: PlmCleansingSummary = {
    cleansableTotal,
    excludedTotal,
    approved,
    externalDraft,
    pendingReview,
    conflict,
    pending: Math.max(0, cleansableTotal - approved - externalDraft - pendingReview - conflict),
  };

  return {
    productTypes: formatProductTypeFacets(types),
    sapLiveParts: types.reduce((sum, row) => sum + Number(row.sap_live_parts), 0),
    seedParts: types.reduce((sum, row) => sum + Number(row.seed_parts), 0),
    totalBomHeaders: Number(headers[0]?.total ?? 0),
    cleansingSummary,
  };
}

export async function listParts(
  db: Database,
  filter: PlmPartsFilter = {},
): Promise<PlmPartsListResponse> {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(filter.page) || 1)));
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(filter.pageSize) || 50)));
  const offset = (page - 1) * pageSize;

  const q = (filter.q ?? '').trim();
  const productType = (filter.productType ?? '').trim().toUpperCase();
  const types = productType && productType !== 'ALL' ? productType.split(',') : [];
  const excludeProductType = (filter.excludeProductTypes ?? '').trim().toUpperCase();
  const excludeTypes = excludeProductType
    ? excludeProductType.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const statuses = filter.cleansingStatus ? filter.cleansingStatus.split(',') : [];
  if (
    types.length > 100 ||
    types.some(type => !type || type.length > 80) ||
    excludeTypes.length > 100 ||
    excludeTypes.some(type => !type || type.length > 80) ||
    statuses.length > 6
  ) {
    throw new PlmServiceError('INVALID_INPUT', 400, '物料筛选条件无效');
  }
  const statusClauses = statuses.map(statusClause);
  const productGroup = (filter.productGroup ?? '').trim();
  const dataSource = filter.dataSource && filter.dataSource !== 'all' ? filter.dataSource : undefined;
  const tool = (filter.tool ?? '').trim();
  const lifecycle = filter.lifecycle;
  const reuse = filter.reuse;
  const category = (filter.category ?? '').trim();
  const lockedOnly = Boolean(filter.lockedOnly);
  const hasBom = typeof filter.hasBom === 'boolean' ? filter.hasBom : undefined;

  if (isPostgresDb(db)) {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (statusClauses.length) clauses.push('(' + statusClauses.join(' OR ') + ')');
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      clauses.push(
        `(sap_code ILIKE $${idx} OR name ILIKE $${idx} OR COALESCE(spec, '') ILIKE $${idx} OR ${approvedSearch}$${idx}) OR COALESCE(category, '') ILIKE $${idx} OR COALESCE(product_group, '') ILIKE $${idx})`,
      );
    }
    if (types.length) {
      params.push(types);
      clauses.push(`UPPER(COALESCE(product_type, '')) = ANY($${params.length}::text[])`);
    }
    if (excludeTypes.length) {
      params.push(excludeTypes);
      clauses.push(`UPPER(COALESCE(product_type, '')) <> ALL($${params.length}::text[])`);
    }
    if (productGroup) {
      params.push(productGroup);
      clauses.push(`product_group = $${params.length}`);
    }
    if (dataSource === 'sap_live') {
      clauses.push(`data_source = 'sap_live'`);
    } else if (dataSource === 'seed') {
      clauses.push(`COALESCE(data_source, 'seed') <> 'sap_live'`);
    }
    if (tool && tool !== 'ALL') {
      if (tool === 'STD') {
        clauses.push(`COALESCE(reuse_grade, '专用件') <> '专用件'`);
      } else {
        params.push(tool);
        clauses.push(`tool = $${params.length}`);
      }
    }
    if (lifecycle) {
      params.push(lifecycle);
      clauses.push(`lifecycle = $${params.length}`);
    }
    if (reuse) {
      if (reuse === 'STD') {
        clauses.push(`COALESCE(reuse_grade, '专用件') <> '专用件'`);
      } else {
        params.push(reuse);
        clauses.push(`reuse_grade = $${params.length}`);
      }
    }
    if (category) {
      params.push(category);
      clauses.push(`category = $${params.length}`);
    }
    if (hasBom !== undefined) {
      params.push(hasBom);
      clauses.push(`COALESCE(has_bom, false) = $${params.length}`);
    }
    if (lockedOnly) {
      clauses.push(
        `EXISTS (SELECT 1 FROM rd_plm_cad_files f WHERE f.sap_code = rd_plm_parts.sap_code AND f.lock_state = 'checked_out')`,
      );
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderBySql = statuses.length > 0
      ? `ORDER BY EXISTS (SELECT 1 FROM rd_plm_part_specs s WHERE s.sap_code = rd_plm_parts.sap_code AND s.superseded_at IS NULL AND s.cleansing_status <> 'pending') DESC, COALESCE(has_bom, false) DESC, sap_code ASC`
      : `ORDER BY COALESCE(has_bom, false) DESC, sap_code ASC`;
    const pageParams = [...params, pageSize, offset];

    const [countRows, pageRows, facets] = await Promise.all([
      whereSql ? runPgSelect<{ total: number }>(
        db, `SELECT COUNT(*)::int AS total FROM rd_plm_parts ${whereSql}`, params,
      ) : [],
      runPgSelect(
        db,
        `SELECT sap_code, name, rev, tool, category, reuse_grade, lifecycle, lock_status,
           sap_sync_status, shape, owner_name, spec, unit, product_type, product_group,
           base_unit, plants_json, sap_changed_at, data_source, has_bom, avl_json,
           used_in_json, history_json, "updatedAt"
         FROM rd_plm_parts ${whereSql}
         ${orderBySql}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        pageParams,
      ),
      readPartFacets(db, () => loadGlobalFacets(db)),
    ]);

    const pageSaps = pageRows.map((r) => String(r.sap_code));
    const filesBySap = new Map<string, PlmCadFile[]>();
    if (pageSaps.length > 0) {
      const cadRows = await runPgSelect(
        db,
        `SELECT * FROM rd_plm_cad_files WHERE sap_code = ANY($1::text[]) ORDER BY id ASC`,
        [pageSaps],
      );
      for (const c of cadRows) {
        const sap = String(c.sap_code);
        const arr = filesBySap.get(sap) ?? [];
        arr.push(mapCadRow(c));
        filesBySap.set(sap, arr);
      }
    }

    const total = whereSql ? Number(countRows[0]?.total ?? 0) : facets.sapLiveParts + facets.seedParts;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = pageRows.map((r) => mapPartRow(r, filesBySap.get(String(r.sap_code)) ?? []));

    await projectPage(db, items);
    return {
      total,
      page,
      pageSize,
      totalPages,
      items,
      facets,
      sourceStatus: 'postgres',
    };
  }

  // Mock / non-PG DB path
  const [partRowsRaw, cadRowsRaw, totalBomHeaders] = await Promise.all([
    db.getCollection('rd_plm_parts')!.model.findAll({ raw: true, order: [['id', 'ASC']] }),
    db.getCollection('rd_plm_cad_files')!.model.findAll({ raw: true, order: [['id', 'ASC']] }),
    db.getCollection('rd_plm_bom_headers')?.model.count() ?? Promise.resolve(0),
  ]);

  const filesBySap = new Map<string, PlmCadFile[]>();
  for (const r of cadRowsRaw) {
    const plain = toPlain(r);
    const sap = String(plain.sap_code);
    const arr = filesBySap.get(sap) ?? [];
    arr.push(mapCadRow(plain));
    filesBySap.set(sap, arr);
  }

  const allParts = partRowsRaw.map((r) => {
    const plain = toPlain(r);
    return mapPartRow(plain, filesBySap.get(String(plain.sap_code)) ?? []);
  });

  // Compute global facets
  const typeCounts = new Map<string, number>();
  let sapLiveParts = 0;
  let seedParts = 0;
  for (const p of allParts) {
    const code = (p.productType ?? '').trim().toUpperCase() || 'OTHER';
    typeCounts.set(code, (typeCounts.get(code) ?? 0) + 1);
    if (p.dataSource === 'sap_live') sapLiveParts++;
    else seedParts++;
  }
  const productTypes: PlmProductTypeFacet[] = formatProductTypeFacets(
    Array.from(typeCounts.entries()).map(([code, count]) => ({ code, count })),
  );

  const qLower = q.toLowerCase();
  const filtered = allParts.filter((part) => {
    if (types.length && !types.includes((part.productType ?? '').toUpperCase())) return false;
    if (excludeTypes.length && excludeTypes.includes((part.productType ?? '').toUpperCase())) return false;
    if (productGroup && (part.productGroup ?? '') !== productGroup) return false;
    if (dataSource && part.dataSource !== dataSource) return false;
    if (tool && tool !== 'ALL') {
      if (tool === 'STD') {
        if (part.reuse === '专用件') return false;
      } else if (part.tool !== tool) {
        return false;
      }
    }
    if (lifecycle && part.lifecycle !== lifecycle) return false;
    if (reuse) {
      if (reuse === 'STD') {
        if (part.reuse === '专用件') return false;
      } else if (part.reuse !== reuse) {
        return false;
      }
    }
    if (category && part.category !== category) return false;
    if (hasBom !== undefined && Boolean(part.hasBom) !== hasBom) return false;
    if (lockedOnly && !part.files.some((f) => f.lockState === 'checked_out')) return false;
    if (statuses.length && !statuses.includes('pending')) return false;
    if (qLower) {
      const hit =
        part.sap.toLowerCase().includes(qLower) ||
        part.name.toLowerCase().includes(qLower) ||
        part.spec.toLowerCase().includes(qLower) ||
        part.category.toLowerCase().includes(qLower) ||
        (part.productGroup ?? '').toLowerCase().includes(qLower) ||
        part.files.some((f) => f.fileName.toLowerCase().includes(qLower));
      if (!hit) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (Boolean(a.hasBom) !== Boolean(b.hasBom)) return a.hasBom ? -1 : 1;
    return a.sap.localeCompare(b.sap);
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = filtered.slice(offset, offset + pageSize);

  return {
    total,
    page,
    pageSize,
    totalPages,
    items,
    facets: {
      productTypes,
      sapLiveParts,
      seedParts,
      totalBomHeaders: Number(totalBomHeaders),
    },
    sourceStatus: 'postgres',
  };
}


export async function getPartDetail(
  db: Database,
  sap: string,
  options: GetWhereUsedOptions & { roles?: readonly string[] } = {},
): Promise<PlmPartDetailResponse> {
  const cleanSap = sap.trim();
  const [partsMap, whereUsed] = await Promise.all([
    loadPartsBySapCodes(db, [cleanSap]),
    getWhereUsed(db, cleanSap, options),
  ]);
  const part = partsMap.get(cleanSap);
  if (!part) {
    throw new PlmServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
  }
  if (isPostgresDb(db)) {
    await projectPage(db, [part]);
    const models = productModels(part.name, part.productType);
    if (models.length) {
      const visibility = vaultVisibility(options.roles ?? []);
      const files = await runPgSelect(db, `SELECT f.file_id,f.sap_code,f.file_name,f.file_category,f.version,
        f.mime_type,f.lifecycle,f.is_latest,f.uploaded_at,f.size_bytes,f.note
        FROM rd_plm_files f WHERE upper(f.sap_code)=ANY($1::text[]) AND ${modelDocument}
        AND ${visibility.predicate || 'TRUE'}
        ORDER BY f.file_id LIMIT 80`, [models]);
      part.modelFiles = files.filter(visibility.accepts).map(({ note, ...file }) => mapVaultFileRow(file));
    }
  }
  return { part, whereUsed };
}

// ==================== Part Mutations ====================

export async function createPart(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmPart> {
  const parsed = CreatePartInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_PART_INPUT', 400, '物料主数据字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data as PlmCreatePartInput;
  const nowIso = new Date(nowMs).toISOString();
  const today = nowIso.slice(0, 10);
  const rev = data.rev ?? 'A.1';

  const part = await db.sequelize.transaction(async (transaction: unknown) => {
    const txOpts = { transaction };
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const cadModel = db.getCollection('rd_plm_cad_files')!.model;

    const existing = await partModel.findOne({ where: { sap_code: data.sap }, ...txOpts });
    if (existing) {
      throw new PlmServiceError('PART_ALREADY_EXISTS', 409, `SAP 料号已存在：${data.sap}`);
    }

    const shape: PlmPartShape =
      data.shape ?? (data.tool === 'Cadence' || data.tool === 'Altium' ? 'pcb' : 'enclosure');
    const history: PlmRevisionEntry[] = [
      { rev, date: today, summary: '初始建档入库', actor: actor.name },
    ];
    const unit = data.unit ?? '件';

    const createdPart = await partModel.create(
      {
        sap_code: data.sap,
        name: data.name,
        rev,
        tool: data.tool,
        category: data.category,
        reuse_grade: data.reuse,
        lifecycle: data.lifecycle ?? 'WIP',
        lock_status: '已受控',
        sap_sync_status: '未同步',
        shape,
        owner_name: actor.name,
        spec: data.spec,
        unit,
        base_unit: unit,
        product_type: data.category === '整机' ? 'FERT' : 'HALB',
        product_group: data.category,
        plants_json: [],
        sap_changed_at: null,
        data_source: 'seed',
        has_bom: false,
        avl_json: data.avl ?? [],
        used_in_json: data.usedIn ?? [],
        history_json: history,
      },
      txOpts,
    );

    const files: PlmCadFile[] = [];
    for (const f of data.files ?? []) {
      const createdFile = await cadModel.create(
        {
          sap_code: data.sap,
          file_name: f.fileName,
          file_type: f.fileType,
          category: f.category ?? 'native',
          tool: data.tool,
          version: f.rev ?? rev,
          lock_state: 'controlled',
          locked_by: null,
          locked_by_user_id: null,
          locked_at: null,
          note: null,
        },
        txOpts,
      );
      files.push(mapCadRow(toPlain(createdFile)));
    }

    return mapPartRow(toPlain(createdPart), files);
  });
  invalidatePartFacets(db);
  return part;
}

export async function updatePart(
  db: Database,
  sap: string,
  patch: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmPart> {
  const parsed = UpdatePartPatchSchema.safeParse(patch);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_PART_PATCH', 400, '物料更新字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data as PlmUpdatePartPatch;
  const cleanSap = sap.trim();
  const today = new Date(nowMs).toISOString().slice(0, 10);

  const part = await db.sequelize.transaction(async (transaction: unknown) => {
    const txOpts = { transaction };
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const cadModel = db.getCollection('rd_plm_cad_files')!.model;

    const existingRaw = await partModel.findOne({ where: { sap_code: cleanSap }, ...txOpts });
    if (!existingRaw) {
      throw new PlmServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
    }
    const existing = toPlain(existingRaw);

    // P2-B / P1-1 Lifecycle Write Guard: ANY critical field change (including lifecycle demotion off 「已发布」)
    // requires an ACTIVE ECN (评审中 / 待推 SAP) whose changes list explicitly covers this sap_code!
    const existingAvl = parseJsonArray<PlmAvlSupplier>(existing.avl_json);
    const modifiesCriticalFields =
      (data.lifecycle !== undefined && data.lifecycle !== String(existing.lifecycle ?? '')) ||
      (data.rev !== undefined && data.rev !== String(existing.rev ?? '')) ||
      (data.spec !== undefined && data.spec !== String(existing.spec ?? '')) ||
      (data.name !== undefined && data.name !== String(existing.name ?? '')) ||
      (data.unit !== undefined && data.unit !== String(existing.unit ?? '')) ||
      (data.avl !== undefined && JSON.stringify(data.avl) !== JSON.stringify(existingAvl));

    if (existing.lifecycle === '已发布' && modifiesCriticalFields) {
      await assertActiveEcnForMaterial(db, cleanSap, data.ecnNo, transaction);
    }

    const nextRev = data.rev ?? String(existing.rev);
    const history: PlmRevisionEntry[] = parseJsonArray<PlmRevisionEntry>(existing.history_json);
    if ((data.rev && data.rev !== existing.rev) || data.revisionNote || data.ecnNo) {
      history.push({
        rev: nextRev,
        date: today,
        summary: data.revisionNote ?? `版本更新 ${existing.rev} → ${nextRev}`,
        actor: actor.name,
        ...(data.ecnNo ? { ecnId: data.ecnNo.trim() } : {}),
      });
    }

    const updatedFields = {
      name: data.name ?? existing.name,
      rev: nextRev,
      tool: data.tool ?? existing.tool,
      category: data.category ?? existing.category,
      reuse_grade: data.reuse ?? existing.reuse_grade,
      lifecycle: data.lifecycle ?? existing.lifecycle,
      sap_sync_status: data.sapSyncStatus ?? existing.sap_sync_status,
      shape: data.shape ?? existing.shape,
      spec: data.spec ?? existing.spec,
      unit: data.unit ?? existing.unit,
      avl_json: data.avl ?? existing.avl_json,
      used_in_json: data.usedIn ?? existing.used_in_json,
      history_json: history,
    };

    await partModel.update(updatedFields, { where: { sap_code: cleanSap }, ...txOpts });
    const cadRows = await cadModel.findAll({ where: { sap_code: cleanSap }, ...txOpts });
    return mapPartRow(
      { ...existing, ...updatedFields },
      cadRows.map((r) => mapCadRow(toPlain(r))),
    );
  });
  invalidatePartFacets(db);
  return part;
}

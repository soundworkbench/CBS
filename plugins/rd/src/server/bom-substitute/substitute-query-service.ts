import type { Database } from '@nocobase/database';
import type {
  BomRowBadgeMode,
  BomRowSubstituteSummary,
  BomSubstituteRecord,
  BomSubstitutesListFilter,
  BomSubstitutesListResponse,
  ExGuardLockRecord,
} from '../../shared/bom-substitute/index';
import { BomSubstituteServiceError } from './errors';
import {
  evaluateExGuardFromPrefetch,
  findBomAncestorsMap,
  hasExComplianceSignal,
  isActiveExComplianceCert,
  prefetchExGuardBundle,
} from './ex-guard-evaluator';
import {
  mapExGuardLockRecord,
  mapSubstituteRecord,
  normalizeOptionalString,
  toPlain,
} from './schemas';

function computeBadgeMode(
  exLocked: boolean,
  localCount: number,
  globalCount: number,
): BomRowBadgeMode {
  if (exLocked) return 'ex_locked';
  if (localCount > 0 && globalCount > 0) return 'local_and_global';
  if (localCount > 0) return 'local_only';
  if (globalCount > 0) return 'global_only';
  return 'none';
}

async function fetchDirectBomRowsForParent(
  db: Database,
  parentSapCode: string,
): Promise<Array<{ sap_code: string; bom_row_id: number | null }>> {
  const bomCol = db.getCollection('rd_plm_bom_rows');
  if (!bomCol?.model) return [];

  // P1-1: Strictly indexed lookups by `parent_material` and `product_id` (NEVER full-table scan)
  const [byParentMat, byProductId] = await Promise.all([
    bomCol.model.findAll({ where: { parent_material: parentSapCode } }),
    bomCol.model.findAll({ where: { product_id: parentSapCode } }),
  ]);

  const seenRowKey = new Set<string>();
  const rows: Array<{ sap_code: string; bom_row_id: number | null }> = [];
  for (const raw of [...byParentMat, ...byProductId]) {
    const plain = toPlain(raw);
    const code = normalizeOptionalString(plain.child_material ?? plain.sap_code, 80);
    if (!code || code === parentSapCode) continue;
    const rowId = Number(plain.id);
    const normalizedRowId = Number.isFinite(rowId) ? rowId : null;
    const key = `${normalizedRowId ?? 'x'}::${code}`;
    if (seenRowKey.has(key)) continue;
    seenRowKey.add(key);
    rows.push({ sap_code: code, bom_row_id: normalizedRowId });
  }
  return rows;
}

export async function listBomSubstitutes(
  db: Database,
  filter: BomSubstitutesListFilter = {},
): Promise<BomSubstitutesListResponse> {
  const col = db.getCollection('rd_plm_bom_substitutes');
  if (!col?.model) {
    throw new BomSubstituteServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_bom_substitutes 尚未注册',
    );
  }

  const parentSapCode = normalizeOptionalString(filter.parent_sap_code, 80);
  const primaryFilter = normalizeOptionalString(filter.primary_sap_code, 80);
  const bomRowFilter =
    typeof filter.bom_row_id === 'number' && Number.isInteger(filter.bom_row_id)
      ? filter.bom_row_id
      : undefined;

  const [allSubRaw, parentBomRows] = await Promise.all([
    col.model.findAll({ where: primaryFilter ? { primary_sap_code: primaryFilter } : {} }),
    parentSapCode ? fetchDirectBomRowsForParent(db, parentSapCode) : Promise.resolve([]),
  ]);
  const allRows = allSubRaw.map(mapSubstituteRecord);
  const parentBomPartSet = new Set(parentBomRows.map((r) => r.sap_code));

  const matchesStatusAndPrimary = (row: BomSubstituteRecord): boolean => {
    if (filter.status) {
      if (row.status !== filter.status) return false;
    } else if (!filter.include_retired && row.status === 'retired') {
      return false;
    }
    if (primaryFilter && row.primary_sap_code !== primaryFilter) return false;
    return true;
  };

  let localItems: BomSubstituteRecord[] = [];
  let globalCandidates: BomSubstituteRecord[] = [];

  if (parentSapCode) {
    if (!filter.scope || filter.scope === 'local_row') {
      localItems = allRows.filter(
        (row) =>
          row.scope === 'local_row' &&
          row.parent_sap_code === parentSapCode &&
          (bomRowFilter === undefined || row.bom_row_id === bomRowFilter) &&
          matchesStatusAndPrimary(row),
      );
    }

    // P0-2: Only consider global substitutes whose primary part belongs to this parent's BOM/local/explicit filter
    const applicableParentParts = new Set<string>(parentBomPartSet);
    for (const loc of localItems) applicableParentParts.add(loc.primary_sap_code);
    if (primaryFilter) applicableParentParts.add(primaryFilter);

    if ((!filter.scope || filter.scope === 'global_part') && applicableParentParts.size > 0) {
      globalCandidates = allRows.filter(
        (row) =>
          row.scope === 'global_part' &&
          matchesStatusAndPrimary(row) &&
          applicableParentParts.has(row.primary_sap_code),
      );
    }
  } else {
    localItems = allRows.filter(
      (row) =>
        row.scope === 'local_row' &&
        (!filter.scope || filter.scope === 'local_row') &&
        (bomRowFilter === undefined || row.bom_row_id === bomRowFilter) &&
        matchesStatusAndPrimary(row),
    );
    globalCandidates = allRows.filter(
      (row) =>
        row.scope === 'global_part' &&
        (!filter.scope || filter.scope === 'global_part') &&
        matchesStatusAndPrimary(row),
    );
  }

  // Resolve upward ancestors in a single batched BFS (P0-1 + P1-1)
  const parentAncestorsMap = parentSapCode
    ? await findBomAncestorsMap(db, [parentSapCode])
    : new Map<string, string[]>();
  const parentAncestors = parentSapCode ? (parentAncestorsMap.get(parentSapCode) ?? []) : [];
  const effectiveParentChain = parentSapCode ? [parentSapCode, ...parentAncestors] : [];
  const effectiveParentSet = new Set(effectiveParentChain);

  // Collect locked Ex guards applicable to this query
  let exGuards: ExGuardLockRecord[] = [];
  const locksCol = db.getCollection('rd_plm_ex_guard_locks');
  if (locksCol?.model) {
    const rawLocks = (
      await locksCol.model.findAll({
        where: primaryFilter
          ? { part_sap_code: primaryFilter, status: 'locked' }
          : { status: 'locked' },
      })
    ).map(mapExGuardLockRecord);
    exGuards = rawLocks.filter((lock) => {
      if (parentSapCode) {
        return lock.parent_sap_code === null || effectiveParentSet.has(lock.parent_sap_code);
      }
      return true;
    });
  }

  // Collect all summary primary part keys
  const summaryKeys = new Set<string>();
  for (const r of parentBomRows) summaryKeys.add(r.sap_code);
  for (const s of localItems) summaryKeys.add(s.primary_sap_code);
  for (const s of globalCandidates) summaryKeys.add(s.primary_sap_code);
  for (const g of exGuards) {
    if (!parentSapCode || g.parent_sap_code !== null || parentBomPartSet.has(g.part_sap_code)) {
      summaryKeys.add(g.part_sap_code);
    }
  }
  if (primaryFilter) summaryKeys.add(primaryFilter);

  const summaryKeyList = Array.from(summaryKeys).sort();
  const ancestorsBySap = parentSapCode
    ? parentAncestorsMap
    : await findBomAncestorsMap(db, summaryKeyList);
  const allDiscoveredAncestors = Array.from(ancestorsBySap.values()).flat();

  const ecrNos = globalCandidates
    .map((g) => g.approval_ecr_no)
    .filter((v): v is string => Boolean(v));

  // Single batched prefetch eliminating N+1 queries (P1-1)
  const bundle = await prefetchExGuardBundle(db, {
    partCodes: [...summaryKeyList, ...effectiveParentChain, ...allDiscoveredAncestors],
    lockPartCodes: summaryKeyList,
    ecrNos,
    ancestorsBySap,
  });

  // P0-2: Read-side isolation — filter out any pre-existing global_part substitute blocked by Ex-guard for this parent!
  let isolatedGlobalCount = 0;
  let globalItems: BomSubstituteRecord[] = [];
  if (parentSapCode) {
    for (const candidate of globalCandidates) {
      const exCheck = evaluateExGuardFromPrefetch(
        {
          scope: 'local_row',
          parentSapCode,
          primarySapCode: candidate.primary_sap_code,
          substituteSapCode: candidate.substitute_sap_code,
          approvalEcrNo: candidate.approval_ecr_no,
        },
        bundle,
      );
      if (exCheck.blocked) {
        isolatedGlobalCount += 1;
      } else {
        globalItems.push(candidate);
      }
    }
  } else {
    globalItems = globalCandidates;
  }

  const sortSub = (a: BomSubstituteRecord, b: BomSubstituteRecord) =>
    a.priority - b.priority || a.id - b.id;
  localItems.sort(sortSub);
  globalItems.sort(sortSub);
  const items = [...localItems, ...globalItems];

  // Evaluate parent Ex-protection across direct parent + upward Ex ancestors from prefetched bundle
  let parentExProtected = false;
  const parentExSignals: string[] = [];
  if (parentSapCode) {
    for (const ancCode of effectiveParentChain) {
      const sig = hasExComplianceSignal(bundle.partsBySap.get(ancCode));
      if (sig.matched) {
        parentExProtected = true;
        for (const s of sig.signals) {
          parentExSignals.push(ancCode === parentSapCode ? s : `上游(${ancCode}):${s}`);
        }
      }
      const activeExCerts = (bundle.activeCertsByMaterial.get(ancCode) ?? []).filter(
        isActiveExComplianceCert,
      );
      for (const cert of activeExCerts) {
        parentExProtected = true;
        const label = `防爆证书:${String(cert.cert_no ?? cert.cert_type ?? 'Ex')}`;
        parentExSignals.push(ancCode === parentSapCode ? label : `上游(${ancCode}):${label}`);
      }
    }
  }

  // Build per-primary-part badge summary entirely in memory (ZERO N+1 queries!)
  const rowSummaries: BomRowSubstituteSummary[] = summaryKeyList.map((primaryCode) => {
    const localCount = localItems.filter(
      (s) => s.primary_sap_code === primaryCode && s.status === 'active',
    ).length;
    const globalCount = globalItems.filter(
      (s) => s.primary_sap_code === primaryCode && s.status === 'active',
    ).length;
    const bomRowMatch = parentBomRows.find((r) => r.sap_code === primaryCode);
    const localRowMatch = localItems.find(
      (s) => s.primary_sap_code === primaryCode && s.bom_row_id !== null,
    );
    const exEval = evaluateExGuardFromPrefetch(
      {
        scope: parentSapCode ? 'local_row' : 'global_part',
        parentSapCode,
        primarySapCode: primaryCode,
      },
      bundle,
    );
    const exLocked = exEval.triggered;
    return {
      primary_sap_code: primaryCode,
      bom_row_id: bomRowMatch?.bom_row_id ?? localRowMatch?.bom_row_id ?? null,
      local_count: localCount,
      global_count: globalCount,
      ex_guard_locked: exLocked,
      ex_guard_type: exEval.guard_type,
      ex_guard_cert_no: exEval.cert_no,
      ex_guard_reason: exEval.reason,
      allow_substitute_with_ecr: exEval.allow_substitute_with_ecr,
      badge_mode: computeBadgeMode(exLocked, localCount, globalCount),
    };
  });

  return {
    parent_sap_code: parentSapCode,
    parent_ex_protected: parentExProtected,
    parent_ex_signals: parentExSignals,
    isolated_global_count: isolatedGlobalCount,
    total: items.length,
    items,
    local_items: localItems,
    global_items: globalItems,
    ex_guards: exGuards,
    row_summaries: rowSummaries,
  };
}

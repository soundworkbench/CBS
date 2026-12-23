import type {
  AiPrereviewDiagnosticFlag,
  AiPrereviewDimensionKey,
  AiPrereviewFinding,
} from '../../shared/ai-prereview/index';
import type { TableQueryOutcome } from './db-query';

/**
 * Extracts material / product codes from JSON arrays containing either plain strings
 * or structured ECR affected-product objects (`{ material, sourceSap, product_code, ... }`).
 */
export function extractMaterialCodes(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : [raw.trim()];
    } catch {
      list = [raw.trim()];
    }
  }

  const out = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      out.add(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      for (const field of ['material', 'sourceSap', 'product_code', 'sap_code', 'code']) {
        const v = obj[field];
        if (typeof v === 'string' && v.trim()) out.add(v.trim());
      }
    }
  }
  return Array.from(out);
}

export function makeTableDiagnosticFinding(
  dimension: AiPrereviewDimensionKey,
  tableName: string,
  outcome: TableQueryOutcome,
  isCore: boolean,
): AiPrereviewFinding {
  if (outcome.state === 'error') {
    return {
      findingId: `err_${tableName}`,
      dimension,
      title: `${tableName} 查询暂不可用`,
      severity: isCore ? 'critical' : 'warning',
      status: 'unavailable',
      isVeto: false,
      evidenceStatus: 'unavailable',
      sourceTable: tableName,
      sourceId: 'QUERY_ERROR',
      sourceRecordId: null,
      diagnosticFlag: 'QUERY_ERROR',
      evidenceSummary: `数据表 ${tableName} 查询异常，暂不可核验（未假报通过）。`,
      ownerRole: 'PMO评审员',
      recommendedAction: `排查数据表 ${tableName} 数据库连接与权限后复跑预审`,
      deductionPoints: isCore ? 15 : 5,
    };
  }

  const flag: AiPrereviewDiagnosticFlag =
    outcome.state === 'missing_table'
      ? 'TABLE_MISSING'
      : outcome.state === 'unregistered'
        ? 'TABLE_UNREGISTERED'
        : 'TABLE_EMPTY';

  const summary =
    flag === 'TABLE_MISSING'
      ? `数据表 ${tableName} 物理表尚未创建，如实标注缺表状态，未假报通过。`
      : flag === 'TABLE_UNREGISTERED'
        ? `数据表 ${tableName} 尚未在集合元数据中注册，如实标注未注册状态，未假报通过。`
        : `数据表 ${tableName} 全表当前为 0 条记录，如实标注空表状态，未假报通过。`;

  return {
    findingId: `empty_${tableName}`,
    dimension,
    title: `${tableName} 暂无实库记录`,
    severity: isCore ? 'warning' : 'info',
    status: 'empty_table',
    isVeto: false,
    evidenceStatus: 'empty_table',
    sourceTable: tableName,
    sourceId: flag,
    sourceRecordId: null,
    diagnosticFlag: flag,
    evidenceSummary: summary,
    ownerRole: isCore ? 'PMO评审员' : 'PLM管理员',
    recommendedAction: isCore
      ? `请在 ${tableName} 中初始化并补齐本项目阶段核验数据`
      : undefined,
    deductionPoints: isCore ? 15 : 0,
  };
}

export function makeTruncationFinding(
  dimension: AiPrereviewDimensionKey,
  tableName: string,
): AiPrereviewFinding {
  return {
    findingId: `truncated_${tableName}`,
    dimension,
    title: `${tableName} 关联证据触发查询上限截断`,
    severity: 'critical',
    status: 'fail',
    isVeto: false,
    evidenceStatus: 'partial',
    sourceTable: tableName,
    sourceId: 'EVIDENCE_TRUNCATED',
    sourceRecordId: null,
    diagnosticFlag: 'EVIDENCE_TRUNCATED',
    evidenceSummary: `数据表 ${tableName} 关联记录数超过单次核验上限，存在未检全证据（EVIDENCE_TRUNCATED），禁止放行绿灯。`,
    ownerRole: 'PMO评审员',
    recommendedAction: `请收窄或归档清理 ${tableName} 关联记录并全量复核后再执行预审`,
    deductionPoints: 20,
  };
}

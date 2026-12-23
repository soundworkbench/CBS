import type {
  EcnImpactRiskLevel,
  ImpactedAssemblyNode,
  ImpactedComplianceCertRef,
  ImpactedExGuardLockRef,
  ImpactedProjectRef,
  RecommendedReviewDeptItem,
  ReviewDepartment,
} from '../../shared/ecn-impact/index';
import { normalizeOptionalString, toPlain } from './errors';

export const MAX_DISCOVERED_NODES = 300;
export const MAX_PATH_EXPANSIONS = 2500;
const MODEL_TOKEN_RE = /\b(?:DEMO|MODEL|EX)[A-Z0-9-]{2,18}\b/gi;

export interface UpwardBomEdge {
  parent: string;
  child: string;
  qty: number;
  unit: string;
  dataSource: string;
  productName: string | null;
  feishuProjId: string | null;
}

export interface AncestorAccumulator {
  sapCode: string;
  minDepth: number;
  maxDepth: number;
  perUnitQty: number;
  unit: string;
  dataSources: Set<string>;
  samplePath: string[];
  fallbackName: string | null;
}

function roundQty(val: number): number {
  return Math.round(val * 10000) / 10000;
}

export function extractEdgeFromBomRow(plain: Record<string, unknown>): UpwardBomEdge[] {
  const childMat = normalizeOptionalString(plain.child_material, 80);
  const sapCode = normalizeOptionalString(plain.sap_code, 80);
  const parentMat = normalizeOptionalString(plain.parent_material, 80);
  const productId = normalizeOptionalString(plain.product_id, 80);
  const dataSource = normalizeOptionalString(plain.data_source, 32) ?? 'seed';
  const productName = normalizeOptionalString(plain.product_name, 160);
  const feishuProjId = normalizeOptionalString(plain.feishu_proj_id, 80);
  const rawQty = Number(plain.qty ?? 1);
  const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
  const unit = normalizeOptionalString(plain.unit, 24) ?? '件';

  const child = childMat ?? sapCode;
  const parent = parentMat ?? productId;
  if (!child || !parent || child === parent) return [];

  return [{ parent, child, qty, unit, dataSource, productName, feishuProjId }];
}

export function traverseUpwardWithCycleGuard(
  rootSapCode: string,
  edgesByChild: Map<string, UpwardBomEdge[]>,
  maxDepth: number,
  options: { maxDiscoveredNodes?: number; maxPathExpansions?: number } = {},
): {
  accumulators: Map<string, AncestorAccumulator>;
  reachedDepth: number;
  cycleDetected: boolean;
  cyclesSkipped: number;
  truncated: boolean;
  truncationReasons: string[];
} {
  const maxNodes = options.maxDiscoveredNodes ?? MAX_DISCOVERED_NODES;
  const maxExpansions = options.maxPathExpansions ?? MAX_PATH_EXPANSIONS;
  const accumulators = new Map<string, AncestorAccumulator>();
  const truncationReasons = new Set<string>();
  let reachedDepth = 0;
  let cycleDetected = false;
  let cyclesSkipped = 0;
  let expansions = 0;

  interface StackFrame {
    node: string;
    depth: number;
    cumQty: number;
    path: string[];
    pathSet: Set<string>;
  }

  const queue: StackFrame[] = [
    {
      node: rootSapCode,
      depth: 0,
      cumQty: 1,
      path: [rootSapCode],
      pathSet: new Set([rootSapCode]),
    },
  ];

  while (queue.length > 0) {
    if (expansions >= maxExpansions) {
      truncationReasons.add('path_expansion_cap');
      break;
    }
    const frame = queue.shift()!;
    const edges = edgesByChild.get(frame.node) ?? [];
    if (frame.depth >= maxDepth) {
      if (edges.some((e) => !frame.pathSet.has(e.parent))) {
        truncationReasons.add('depth_limit_reached');
      }
      continue;
    }

    for (const edge of edges) {
      if (expansions >= maxExpansions) {
        truncationReasons.add('path_expansion_cap');
        break;
      }
      if (frame.pathSet.has(edge.parent)) {
        cycleDetected = true;
        cyclesSkipped += 1;
        continue;
      }

      expansions += 1;
      const nextDepth = frame.depth + 1;
      if (nextDepth > reachedDepth) reachedDepth = nextDepth;
      const nextQty = frame.cumQty * edge.qty;
      const nextPath = [...frame.path, edge.parent];

      const existing = accumulators.get(edge.parent);
      if (existing) {
        existing.minDepth = Math.min(existing.minDepth, nextDepth);
        existing.maxDepth = Math.max(existing.maxDepth, nextDepth);
        existing.perUnitQty = roundQty(existing.perUnitQty + nextQty);
        existing.dataSources.add(edge.dataSource);
        if (!existing.fallbackName && edge.productName) {
          existing.fallbackName = edge.productName;
        }
      } else if (accumulators.size < maxNodes) {
        accumulators.set(edge.parent, {
          sapCode: edge.parent,
          minDepth: nextDepth,
          maxDepth: nextDepth,
          perUnitQty: roundQty(nextQty),
          unit: edge.unit,
          dataSources: new Set([edge.dataSource]),
          samplePath: nextPath,
          fallbackName: edge.productName,
        });
      } else {
        truncationReasons.add('node_cap_reached');
        continue;
      }

      const nextPathSet = new Set(frame.pathSet);
      nextPathSet.add(edge.parent);
      queue.push({
        node: edge.parent,
        depth: nextDepth,
        cumQty: nextQty,
        path: nextPath,
        pathSet: nextPathSet,
      });
    }
  }

  return {
    accumulators,
    reachedDepth,
    cycleDetected,
    cyclesSkipped,
    truncated: truncationReasons.size > 0,
    truncationReasons: Array.from(truncationReasons),
  };
}

/**
 * Classifies finished goods strictly by trusted SAP product type (`FERT`)
 * Arbitrary parentless sub-assemblies
 * are NOT promoted to finished goods.
 */
export function isFinishedProductNode(
  sapCode: string,
  productType: string | null,
): boolean {
  const upperType = (productType ?? '').trim().toUpperCase();
  return upperType === 'FERT';
}

function extractModelTokens(texts: readonly string[]): string[] {
  const tokens = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    const matches = text.match(MODEL_TOKEN_RE);
    if (matches) {
      for (const m of matches) {
        const clean = m.trim().toUpperCase();
        if (clean.length >= 4) tokens.add(clean);
      }
    }
  }
  return Array.from(tokens);
}

export function matchImpactedProjects(
  rawProjects: unknown[],
  feishuProjIds: Set<string>,
  finishedProducts: readonly ImpactedAssemblyNode[],
  allAssemblies: readonly ImpactedAssemblyNode[],
): ImpactedProjectRef[] {
  const finishedCodes = finishedProducts.map((p) => p.sap_code);
  const modelTokens = extractModelTokens([
    ...finishedProducts.map((p) => p.name),
    ...allAssemblies.map((a) => a.name),
  ]);

  const matched: ImpactedProjectRef[] = [];
  for (const raw of rawProjects) {
    const row = toPlain(raw);
    if (Boolean(row.is_test)) continue;
    const status = normalizeOptionalString(row.status, 32);
    if (status && status.toLowerCase() === 'done') continue;

    const workItemId = normalizeOptionalString(row.work_item_id, 80) ?? '';
    const name = normalizeOptionalString(row.name, 200) ?? '';
    const lineName = normalizeOptionalString(row.line_name, 120);
    const haystack = `${name} ${lineName ?? ''}`.toUpperCase();
    const matchedBy: string[] = [];

    if (workItemId && feishuProjIds.has(workItemId)) {
      matchedBy.push(`关联项目ID:${workItemId}`);
    }
    for (const code of finishedCodes) {
      if (code.length >= 6 && haystack.includes(code.toUpperCase())) {
        matchedBy.push(`整机料号:${code}`);
      }
    }
    for (const token of modelTokens) {
      if (haystack.includes(token)) {
        matchedBy.push(`产品型号:${token}`);
      }
    }

    if (matchedBy.length > 0) {
      const idNum = Number(row.id);
      matched.push({
        id: Number.isFinite(idNum) && idNum > 0 ? idNum : null,
        work_item_id: workItemId,
        name,
        line_name: lineName,
        stage: normalizeOptionalString(row.stage, 40),
        status,
        is_key_project: Boolean(row.is_key_project),
        planned_release_date: normalizeOptionalString(row.planned_release_date, 40),
        matched_by: Array.from(new Set(matchedBy)),
      });
    }
  }

  return matched.sort((a, b) => {
    if (a.is_key_project !== b.is_key_project) return a.is_key_project ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function computeRiskAndReviewDepts(params: {
  partPlain: Record<string, unknown> | null;
  finishedProducts: readonly ImpactedAssemblyNode[];
  assemblies: readonly ImpactedAssemblyNode[];
  projects: readonly ImpactedProjectRef[];
  certs: readonly ImpactedComplianceCertRef[];
  exLocks: readonly ImpactedExGuardLockRef[];
  reachedDepth: number;
  hasExImpact: boolean;
}): {
  riskScore: number;
  riskLevel: EcnImpactRiskLevel;
  reviewDepts: RecommendedReviewDeptItem[];
} {
  let score = 0;
  score += Math.min(30, params.finishedProducts.length * 10);
  score += Math.min(12, params.reachedDepth * 3);
  score += Math.min(20, params.projects.length * 8);
  if (params.projects.some((p) => p.is_key_project)) score += 6;

  const activeCerts = params.certs.filter((c) => c.status !== 'expired');
  const activeExCerts = activeCerts.filter((c) => c.is_ex_cert || c.safety_critical);
  if (activeCerts.length > 0) score += 10;
  if (activeExCerts.length > 0) score += 30;
  if (params.exLocks.length > 0) score += 30;
  else if (params.hasExImpact) score += 20;

  const riskScore = Math.min(100, score);
  const riskLevel: EcnImpactRiskLevel =
    riskScore >= 75 ? 'critical' : riskScore >= 50 ? 'high' : riskScore >= 25 ? 'medium' : 'low';

  const deptMap = new Map<ReviewDepartment, string[]>();
  const addDept = (dept: ReviewDepartment, reason: string) => {
    const list = deptMap.get(dept);
    if (list) {
      if (!list.includes(reason)) list.push(reason);
    } else {
      deptMap.set(dept, [reason]);
    }
  };

  const partText = `${String(params.partPlain?.tool ?? '')} ${String(
    params.partPlain?.category ?? '',
  )} ${String(params.partPlain?.name ?? '')}`.toLowerCase();

  const isMechanical = /solidworks|\bug\b|结构|外壳|压铸|机加|钣金|塑胶|密封|支架/.test(partText);
  const isElectronic =
    /cadence|altium|pcba|电阻|电容|芯片|器件|板卡|传感器|电源|ic\b|mcu/.test(partText);

  if (isElectronic || !isMechanical) {
    addDept('硬件', '器件/电路物料变更需硬件确认电气特性与兼容性');
  }
  if (isMechanical) {
    addDept('结构', '结构/外观件变更需确认装配干涉与防护等级');
  }
  if (params.hasExImpact || activeCerts.length > 0 || params.exLocks.length > 0) {
    const reasons: string[] = [];
    if (params.exLocks.length > 0) reasons.push(`命中 ${params.exLocks.length} 条防爆/安规禁替锁`);
    if (activeExCerts.length > 0) reasons.push(`波及 ${activeExCerts.length} 张防爆/安规关键证书`);
    else if (activeCerts.length > 0) reasons.push(`波及 ${activeCerts.length} 张合规认证证书`);
    else reasons.push('受影响物料/整机含防爆合规标识');
    addDept('安规防爆', reasons.join('，'));
  }
  if (params.finishedProducts.length > 0 || params.assemblies.length >= 2) {
    addDept(
      '供应链',
      `波及 ${params.finishedProducts.length} 款整机 / ${params.assemblies.length} 个上级组件，需评审库存与在途订单处置`,
    );
  }

  const order: ReviewDepartment[] = ['硬件', '结构', '安规防爆', '供应链'];
  const reviewDepts: RecommendedReviewDeptItem[] = order
    .filter((dept) => deptMap.has(dept))
    .map((dept) => ({
      dept,
      mandatory: true,
      reasons: deptMap.get(dept)!,
    }));

  return { riskScore, riskLevel, reviewDepts };
}

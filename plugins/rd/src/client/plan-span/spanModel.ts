import {
  CANONICAL_SPAN_LINES,
  CANONICAL_SPAN_LINE_CODES,
  SPAN_QUADRANTS,
  type CanonicalSpanLineCode,
  type CanonicalSpanLineMeta,
  type ComputeSpanPointsInput,
  type ComputeSpanPointsResult,
  type SpanBubbleSizeBasis,
  type SpanBusinessCaseInput,
  type SpanLineFinancialInput,
  type SpanLineInput,
  type SpanPendingItem,
  type SpanPlottedPoint,
  type SpanProductInput,
  type SpanQuadrantId,
  type SpanScoreDimension,
  type SpanScoreEntry,
} from './types';

export const SPAN_MIN_SCORE = 0;
export const SPAN_MAX_SCORE = 100;
export const SPAN_AXIS_MIDPOINT = 50;
export const SPAN_MIN_BUBBLE_RADIUS = 13;
export const SPAN_MAX_BUBBLE_RADIUS = 30;
export const SPAN_DEFAULT_BUBBLE_RADIUS = 18;

const CANONICAL_LINE_BY_CODE = new Map<CanonicalSpanLineCode, CanonicalSpanLineMeta>(
  CANONICAL_SPAN_LINES.map((meta) => [meta.code, meta]),
);

const ALIAS_TO_CANONICAL_LINE = new Map<string, CanonicalSpanLineCode>();
for (const meta of CANONICAL_SPAN_LINES) {
  for (const alias of meta.aliases) {
    ALIAS_TO_CANONICAL_LINE.set(alias.toUpperCase(), meta.code);
  }
}

/**
 * Normalizes any product line code, prefix, or Chinese display name into one of
 * the 5 canonical SPAN product line codes (`L1`..`L5`), or returns `null` when
 * unrecognized.
 */
export function normalizeCanonicalLineCode(
  raw: string | null | undefined,
): CanonicalSpanLineCode | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();

  const direct = ALIAS_TO_CANONICAL_LINE.get(upper);
  if (direct) return direct;

  // Match structured prefixes like "L1/EL 电声", "EL-200", "L2_IM", "LINE-NO-01"
  const tokenMatch = upper.match(/^(?:LINE[-_]|PL[-_])?(L[1-5]|EL|IM|NO|DA|SE)(?:[\/_\-\s]|$)/);
  if (tokenMatch?.[1]) {
    const mapped = ALIAS_TO_CANONICAL_LINE.get(tokenMatch[1]);
    if (mapped) return mapped;
  }

  // Substring match against canonical Chinese short names
  for (const meta of CANONICAL_SPAN_LINES) {
    if (trimmed.includes(meta.shortName)) return meta.code;
  }

  return null;
}

export function getCanonicalLineMeta(
  code: CanonicalSpanLineCode | '__unassigned__',
): { label: string; colorVar: string } {
  if (code === '__unassigned__') {
    return { label: '未归属产品线', colorVar: 'var(--muted-foreground)' };
  }
  const meta = CANONICAL_LINE_BY_CODE.get(code);
  return meta
    ? { label: meta.label, colorVar: meta.colorVar }
    : { label: code, colorVar: 'var(--muted-foreground)' };
}

/**
 * Checks whether a raw SPAN axis score is a real, valid finite number in [0, 100].
 * NULL / undefined / NaN / out-of-range values MUST NOT be coerced to fake defaults.
 */
export function isValidSpanScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= SPAN_MIN_SCORE &&
    value <= SPAN_MAX_SCORE
  );
}

/**
 * Parses a valid finite score or returns null without inventing defaults.
 */
export function toValidSpanScore(value: number | null | undefined): number | null {
  return isValidSpanScore(value) ? Math.round(value * 10) / 10 : null;
}

/**
 * Classifies a valid (X = competitivePosition, Y = marketAttractiveness) coordinate
 * into one of the 4 standard IPD SPAN quadrants.
 *
 * - Top-Right (X >= 50, Y >= 50): `grow_invest`    -> 增长/投资（明星）
 * - Top-Left  (X <  50, Y >= 50): `acquire_skills` -> 技能获取（机会）
 * - Bottom-Right (X >= 50, Y < 50): `harvest_cash` -> 收获/现金牛
 * - Bottom-Left  (X <  50, Y < 50): `avoid_exit`   -> 避免/退出
 */
export function classifySpanQuadrant(
  competitivePosition: number,
  marketAttractiveness: number,
): SpanQuadrantId {
  const highComp = competitivePosition >= SPAN_AXIS_MIDPOINT;
  const highAttr = marketAttractiveness >= SPAN_AXIS_MIDPOINT;
  if (highComp && highAttr) return 'grow_invest';
  if (!highComp && highAttr) return 'acquire_skills';
  if (highComp && !highAttr) return 'harvest_cash';
  return 'avoid_exit';
}

/**
 * Computes area-proportional bubble radius in px within [SPAN_MIN_BUBBLE_RADIUS, SPAN_MAX_BUBBLE_RADIUS].
 */
export function computeBubbleRadius(value: number, minVal: number, maxVal: number): number {
  if (!Number.isFinite(value) || value <= 0) return SPAN_MIN_BUBBLE_RADIUS;
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
    return SPAN_DEFAULT_BUBBLE_RADIUS;
  }
  const safeMin = Math.max(0, minVal);
  const ratio = Math.max(0, Math.min(1, (value - safeMin) / (maxVal - safeMin)));
  const scaled = Math.sqrt(ratio);
  const r = SPAN_MIN_BUBBLE_RADIUS + scaled * (SPAN_MAX_BUBBLE_RADIUS - SPAN_MIN_BUBBLE_RADIUS);
  return Math.round(r * 10) / 10;
}

const REVENUE_METRIC_KEYS = [
  'net_revenue_k',
  'direct_revenue_k',
  'revenue_k',
  'actual_revenue_k',
  '净营收',
  '营收',
  '销售收入',
  'revenue',
];

function extractRealLineRevenueK(snapshot: SpanLineFinancialInput): number | null {
  if (!snapshot?.metrics || typeof snapshot.metrics !== 'object') return null;
  for (const preferred of REVENUE_METRIC_KEYS) {
    for (const [key, val] of Object.entries(snapshot.metrics)) {
      if (
        typeof val === 'number' &&
        Number.isFinite(val) &&
        val >= 0 &&
        key.toLowerCase().includes(preferred.toLowerCase())
      ) {
        return val;
      }
    }
  }
  return null;
}

function toFiniteNonNegative(val: number | null | undefined): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : null;
}

function resolveProductLineCode(p: SpanProductInput): CanonicalSpanLineCode | '__unassigned__' {
  return (
    normalizeCanonicalLineCode(p.planning_line_code) ??
    normalizeCanonicalLineCode(p.parent_line_name) ??
    '__unassigned__'
  );
}

function resolveBusinessCaseLineCode(bc: SpanBusinessCaseInput): CanonicalSpanLineCode | '__unassigned__' {
  return normalizeCanonicalLineCode(bc.product_line) ?? '__unassigned__';
}

interface RawCandidate {
  id: string;
  targetType: 'line' | 'product';
  targetKey: string;
  label: string;
  sublabel: string;
  lineCode: CanonicalSpanLineCode | '__unassigned__';
  marketAttractiveness: number | null;
  competitivePosition: number | null;
  formalProductCount: number;
  candidateProductCount: number;
  totalProductCount: number;
  linkedProjectCount: number;
  businessCaseCount: number;
  revenueK: number | null;
  plannedInvestmentK: number | null;
  productKey: string | null;
  note: string | null;
  updatedAt: string | null;
}

function makeEmptyQuadrantCounts(): Record<SpanQuadrantId, number> {
  return {
    grow_invest: 0,
    acquire_skills: 0,
    harvest_cash: 0,
    avoid_exit: 0,
  };
}

function makeEmptyLineCounts(): Record<CanonicalSpanLineCode, number> {
  return { L1: 0, L2: 0, L3: 0, L4: 0, L5: 0 };
}

function buildScoreLookup(spanScores: readonly SpanScoreEntry[] | undefined): {
  lineScores: Map<CanonicalSpanLineCode, SpanScoreEntry>;
  productScores: Map<string, SpanScoreEntry>;
} {
  const lineScores = new Map<CanonicalSpanLineCode, SpanScoreEntry>();
  const productScores = new Map<string, SpanScoreEntry>();
  if (!spanScores) return { lineScores, productScores };

  for (const entry of spanScores) {
    if (entry.targetType === 'line') {
      const canonical = normalizeCanonicalLineCode(entry.targetKey);
      if (canonical) lineScores.set(canonical, entry);
    } else if (entry.targetType === 'product') {
      const key = entry.targetKey.trim();
      if (key) productScores.set(key, entry);
    }
  }
  return { lineScores, productScores };
}

function buildLineCandidates(
  products: readonly SpanProductInput[],
  productLines: readonly SpanLineInput[],
  businessCases: readonly SpanBusinessCaseInput[],
  lineFinancials: readonly SpanLineFinancialInput[],
  lineScores: Map<CanonicalSpanLineCode, SpanScoreEntry>,
  financialsRestricted: boolean,
): RawCandidate[] {
  const lineInputByCode = new Map<CanonicalSpanLineCode, SpanLineInput>();
  for (const line of productLines) {
    const code =
      normalizeCanonicalLineCode(line.lineCode) ?? normalizeCanonicalLineCode(line.displayName);
    if (code && !lineInputByCode.has(code)) {
      lineInputByCode.set(code, line);
    }
  }

  const revenueByCode = new Map<CanonicalSpanLineCode, number>();
  if (!financialsRestricted) {
    for (const lf of lineFinancials) {
      if (lf.isCombinedGroup) continue;
      const code =
        normalizeCanonicalLineCode(lf.lineCode) ?? normalizeCanonicalLineCode(lf.lineName);
      if (!code) continue;
      const rev = extractRealLineRevenueK(lf);
      if (rev !== null) {
        revenueByCode.set(code, (revenueByCode.get(code) ?? 0) + rev);
      }
    }
    for (const [code, line] of lineInputByCode.entries()) {
      const rev = toFiniteNonNegative(line.revenue_k);
      if (rev !== null && !revenueByCode.has(code)) {
        revenueByCode.set(code, rev);
      }
    }
  }

  const formalByCode = new Map<CanonicalSpanLineCode, number>();
  const candByCode = new Map<CanonicalSpanLineCode, number>();
  const projByCode = new Map<CanonicalSpanLineCode, number>();
  const sampleProductKeyByCode = new Map<CanonicalSpanLineCode, string>();

  for (const p of products) {
    const code = resolveProductLineCode(p);
    if (code === '__unassigned__') continue;
    if (p.lifecycle_kind === 'formal') {
      formalByCode.set(code, (formalByCode.get(code) ?? 0) + 1);
    } else {
      candByCode.set(code, (candByCode.get(code) ?? 0) + 1);
    }
    projByCode.set(code, (projByCode.get(code) ?? 0) + Math.max(0, p.linked_project_count ?? 0));
    if (!sampleProductKeyByCode.has(code)) {
      sampleProductKeyByCode.set(code, p.id !== null ? String(p.id) : p.product_code);
    }
    if (!financialsRestricted) {
      const pRev = toFiniteNonNegative(p.revenue_k);
      if (pRev !== null && !lineFinancials.length) {
        revenueByCode.set(code, (revenueByCode.get(code) ?? 0) + pRev);
      }
    }
  }

  const bcCountByCode = new Map<CanonicalSpanLineCode, number>();
  const invByCode = new Map<CanonicalSpanLineCode, number>();
  for (const bc of businessCases) {
    const code = resolveBusinessCaseLineCode(bc);
    if (code === '__unassigned__') continue;
    bcCountByCode.set(code, (bcCountByCode.get(code) ?? 0) + 1);
    if (!financialsRestricted) {
      const inv = (bc.rd_capex_k ?? 0) + (bc.rd_opex_k ?? 0);
      if (Number.isFinite(inv) && inv >= 0) {
        invByCode.set(code, (invByCode.get(code) ?? 0) + inv);
      }
    }
  }

  return CANONICAL_SPAN_LINE_CODES.map((code) => {
    const meta = CANONICAL_LINE_BY_CODE.get(code)!;
    const lineInput = lineInputByCode.get(code);
    const explicitScore = lineScores.get(code);

    const marketAttractiveness = toValidSpanScore(
      explicitScore ? explicitScore.marketAttractiveness : lineInput?.market_attractiveness,
    );
    const competitivePosition = toValidSpanScore(
      explicitScore ? explicitScore.competitivePosition : lineInput?.competitive_position,
    );

    const formalCount = formalByCode.get(code) ?? 0;
    const candidateCount = candByCode.get(code) ?? 0;
    const linkedProjects = projByCode.get(code) ?? 0;
    const bcCount = bcCountByCode.get(code) ?? 0;

    return {
      id: `line:${code}`,
      targetType: 'line',
      targetKey: code,
      label: meta.label,
      sublabel: lineInput?.displayName && lineInput.displayName !== meta.label
        ? `${code}/${meta.shortCode} · ${lineInput.displayName}`
        : `${code}/${meta.shortCode} 产品线`,
      lineCode: code,
      marketAttractiveness,
      competitivePosition,
      formalProductCount: formalCount,
      candidateProductCount: candidateCount,
      totalProductCount: formalCount + candidateCount,
      linkedProjectCount: linkedProjects,
      businessCaseCount: bcCount,
      revenueK: financialsRestricted ? null : (revenueByCode.get(code) ?? null),
      plannedInvestmentK: financialsRestricted ? null : (invByCode.get(code) ?? null),
      productKey: sampleProductKeyByCode.get(code) ?? null,
      note: explicitScore?.note ?? null,
      updatedAt: explicitScore?.updatedAt ?? null,
    };
  });
}

function buildProductCandidates(
  products: readonly SpanProductInput[],
  businessCases: readonly SpanBusinessCaseInput[],
  productScores: Map<string, SpanScoreEntry>,
  financialsRestricted: boolean,
): RawCandidate[] {
  const candidates: RawCandidate[] = [];
  const matchedBcIds = new Set<string>();

  for (const p of products) {
    const lineCode = resolveProductLineCode(p);
    const productKey = p.id !== null ? String(p.id) : p.product_code;
    const score =
      productScores.get(p.product_code) ??
      (p.id !== null ? productScores.get(String(p.id)) : undefined);

    const relatedCases = businessCases.filter((bc) => {
      if (p.id !== null && bc.product_id === p.id) return true;
      if (bc.project_code && bc.project_code === p.product_code) return true;
      return false;
    });
    for (const bc of relatedCases) {
      matchedBcIds.add(bc.id != null ? `id:${bc.id}` : `code:${bc.project_code}`);
    }

    let plannedInvestmentK: number | null = null;
    if (!financialsRestricted) {
      if (toFiniteNonNegative(p.planned_investment_k) !== null) {
        plannedInvestmentK = p.planned_investment_k!;
      } else if (relatedCases.length > 0) {
        plannedInvestmentK = relatedCases.reduce(
          (sum, bc) => sum + Math.max(0, (bc.rd_capex_k ?? 0) + (bc.rd_opex_k ?? 0)),
          0,
        );
      }
    }

    const revenueK = financialsRestricted ? null : toFiniteNonNegative(p.revenue_k);

    const marketAttractiveness = toValidSpanScore(
      score ? score.marketAttractiveness : p.market_attractiveness,
    );
    const competitivePosition = toValidSpanScore(
      score ? score.competitivePosition : p.competitive_position,
    );

    candidates.push({
      id: `product:${p.product_code}`,
      targetType: 'product',
      targetKey: p.product_code,
      label: p.display_name,
      sublabel: p.product_code,
      lineCode,
      marketAttractiveness,
      competitivePosition,
      formalProductCount: p.lifecycle_kind === 'formal' ? 1 : 0,
      candidateProductCount: p.lifecycle_kind === 'formal' ? 0 : 1,
      totalProductCount: 1,
      linkedProjectCount: Math.max(0, p.linked_project_count ?? 0),
      businessCaseCount: relatedCases.length,
      revenueK,
      plannedInvestmentK,
      productKey,
      note: score?.note ?? null,
      updatedAt: score?.updatedAt ?? null,
    });
  }

  // Include standalone business cases not tied to a catalog product
  for (const bc of businessCases) {
    const bcKey = bc.id != null ? `id:${bc.id}` : `code:${bc.project_code}`;
    if (matchedBcIds.has(bcKey)) continue;
    const score = productScores.get(bc.project_code);
    const lineCode = resolveBusinessCaseLineCode(bc);
    const inv = (bc.rd_capex_k ?? 0) + (bc.rd_opex_k ?? 0);

    candidates.push({
      id: `bc:${bc.project_code}`,
      targetType: 'product',
      targetKey: bc.project_code,
      label: bc.title || bc.project_code,
      sublabel: `${bc.project_code} · 商业论证`,
      lineCode,
      marketAttractiveness: toValidSpanScore(
        score ? score.marketAttractiveness : bc.market_attractiveness,
      ),
      competitivePosition: toValidSpanScore(
        score ? score.competitivePosition : bc.competitive_position,
      ),
      formalProductCount: 0,
      candidateProductCount: 1,
      totalProductCount: 1,
      linkedProjectCount: 1,
      businessCaseCount: 1,
      revenueK: financialsRestricted ? null : toFiniteNonNegative(bc.revenue_k),
      plannedInvestmentK:
        financialsRestricted ? null : Number.isFinite(inv) && inv >= 0 ? inv : null,
      productKey: null,
      note: score?.note ?? null,
      updatedAt: score?.updatedAt ?? null,
    });
  }

  return candidates;
}

/**
 * Pure helper computing plotted SPAN bubbles and honest pending items.
 *
 * Guarantees:
 * 1. ZERO fake numbers: any item missing a valid finite [0..100] score on either
 *    axis is NEVER plotted and is placed into `pending` with `missingDimensions`.
 * 2. Strict financial isolation: when `financialsRestricted` is true, `revenueK`
 *    and `plannedInvestmentK` are always `null` and bubble sizing uses governed
 *    product/project counts only.
 * 3. Deterministic canonical 5-line filtering (`L1`..`L5`).
 */
export function computeSpanPoints(input: ComputeSpanPointsInput): ComputeSpanPointsResult {
  const {
    viewMode,
    products = [],
    productLines = [],
    businessCases = [],
    lineFinancials = [],
    spanScores = [],
    selectedLines = [],
    financialsRestricted = false,
  } = input;

  const { lineScores, productScores } = buildScoreLookup(spanScores);
  const allCandidates =
    viewMode === 'line'
      ? buildLineCandidates(
          products,
          productLines,
          businessCases,
          lineFinancials,
          lineScores,
          financialsRestricted,
        )
      : buildProductCandidates(products, businessCases, productScores, financialsRestricted);

  const lineCounts = makeEmptyLineCounts();
  for (const item of allCandidates) {
    if (item.lineCode !== '__unassigned__') {
      lineCounts[item.lineCode] += 1;
    }
  }

  const normalizedSelected = new Set(
    selectedLines
      .map((s) => normalizeCanonicalLineCode(s) ?? s)
      .filter((s): s is string => Boolean(s)),
  );

  const filteredCandidates =
    normalizedSelected.size > 0
      ? allCandidates.filter((item) => normalizedSelected.has(item.lineCode))
      : allCandidates;

  const readyRaw: RawCandidate[] = [];
  const pending: SpanPendingItem[] = [];

  for (const item of filteredCandidates) {
    const missing: SpanScoreDimension[] = [];
    if (item.marketAttractiveness === null) missing.push('marketAttractiveness');
    if (item.competitivePosition === null) missing.push('competitivePosition');

    if (missing.length > 0) {
      const lineMeta = getCanonicalLineMeta(item.lineCode);
      pending.push({
        id: item.id,
        targetType: item.targetType,
        targetKey: item.targetKey,
        label: item.label,
        sublabel: item.sublabel,
        lineCode: item.lineCode,
        lineLabel: lineMeta.label,
        colorVar: lineMeta.colorVar,
        marketAttractiveness: item.marketAttractiveness,
        competitivePosition: item.competitivePosition,
        missingDimensions: missing,
        formalProductCount: item.formalProductCount,
        candidateProductCount: item.candidateProductCount,
        totalProductCount: item.totalProductCount,
        linkedProjectCount: item.linkedProjectCount,
        businessCaseCount: item.businessCaseCount,
        revenueK: item.revenueK,
        plannedInvestmentK: item.plannedInvestmentK,
        productKey: item.productKey,
      });
    } else {
      readyRaw.push(item);
    }
  }

  // Decide real bubble size basis: revenue only when authorized AND real positive revenue exists.
  const hasRealRevenue =
    !financialsRestricted &&
    readyRaw.some((item) => item.revenueK !== null && item.revenueK > 0);
  const sizeBasis: SpanBubbleSizeBasis = hasRealRevenue ? 'revenue_k' : 'governed_count';

  const rawMetricFor = (item: RawCandidate): number => {
    if (sizeBasis === 'revenue_k') {
      return item.revenueK !== null && item.revenueK > 0 ? item.revenueK : 0;
    }
    const governed =
      item.targetType === 'line'
        ? item.totalProductCount + item.linkedProjectCount
        : Math.max(1, item.linkedProjectCount + item.businessCaseCount);
    return Math.max(1, governed);
  };

  const positiveValues = readyRaw.map(rawMetricFor).filter((v) => v > 0);
  const minMetric = positiveValues.length > 0 ? Math.min(...positiveValues) : 0;
  const maxMetric = positiveValues.length > 0 ? Math.max(...positiveValues) : 0;

  const quadrantCounts = makeEmptyQuadrantCounts();
  const plotted: SpanPlottedPoint[] = readyRaw.map((item) => {
    const x = item.competitivePosition!;
    const y = item.marketAttractiveness!;
    const quadrant = classifySpanQuadrant(x, y);
    const qMeta = SPAN_QUADRANTS[quadrant];
    const lineMeta = getCanonicalLineMeta(item.lineCode);
    const metricVal = rawMetricFor(item);
    quadrantCounts[quadrant] += 1;

    return {
      id: item.id,
      targetType: item.targetType,
      targetKey: item.targetKey,
      label: item.label,
      sublabel: item.sublabel,
      lineCode: item.lineCode,
      lineLabel: lineMeta.label,
      colorVar: lineMeta.colorVar,
      marketAttractiveness: y,
      competitivePosition: x,
      quadrant,
      quadrantLabel: qMeta.label,
      recommendation: qMeta.recommendation,
      radiusPx: computeBubbleRadius(metricVal, minMetric, maxMetric),
      sizeMetricValue: metricVal,
      sizeMetricBasis: sizeBasis,
      formalProductCount: item.formalProductCount,
      candidateProductCount: item.candidateProductCount,
      totalProductCount: item.totalProductCount,
      linkedProjectCount: item.linkedProjectCount,
      businessCaseCount: item.businessCaseCount,
      revenueK: item.revenueK,
      plannedInvestmentK: item.plannedInvestmentK,
      productKey: item.productKey,
      note: item.note,
      updatedAt: item.updatedAt,
    };
  });

  // Sort plotted bubbles largest-first so smaller bubbles stay on top and clickable in SVG
  plotted.sort((a, b) => b.radiusPx - a.radiusPx || a.label.localeCompare(b.label, 'zh-CN'));

  return {
    plotted,
    pending,
    quadrantCounts,
    lineCounts,
    sizeBasis,
    totalEvaluated: plotted.length,
    totalPending: pending.length,
  };
}

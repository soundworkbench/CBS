import {
  AI_PREREVIEW_RUN_MODE_LABELS,
  AI_PREREVIEW_STAGE_LABELS, isReviewNodeKey,
  AI_PREREVIEW_VERDICT_LABELS,
  type AiPrereviewDiagnosticFlag,
  type AiPrereviewDimensionSummary,
  type AiPrereviewEvidenceStatus,
  type AiPrereviewFinding,
  type AiPrereviewRunMode,
  type AiPrereviewStageCode,
  type AiPrereviewVerdict,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { redactFreeTextPii } from './errors';

const FORMULA_TRIGGER_RE = /^[\s\u0000-\u001f]*[=+\-@\t\r]/;
const SEVERITY_RANK: Record<AiPrereviewFinding['severity'], number> = {
  veto: 0,
  critical: 1,
  warning: 2,
  info: 3,
};

const VERDICT_BADGE: Record<AiPrereviewVerdict, string> = {
  pending: '🟡 待补核验',
  failed: '🔴 评审不通过',
  ready: '🟢 绿灯 · 准予上会 (READY)',
  conditional_pass: '🟡 黄灯 · 有条件推进 (CONDITIONAL_PASS)',
  veto_blocked: '🔴 红灯 · 一票否决阻断 (VETO_BLOCKED)',
};

const VETO_STATUS_TEXT: Record<AiPrereviewVetoItem['verdict'], string> = {
  na: '不适用（按通过计）',
  pass: '✅ 通过',
  fail: '❌ 未通过（否决阻断）',
  conditional_pass: '⚠️ 有条件通过（否决未闭环）',
  pending: '⏳ 待核验（否决未闭环）',
  not_seeded: '🚫 缺失核验记录',
  not_retained: '— 历史未留存快照',
};

const EVIDENCE_STATUS_TEXT: Record<AiPrereviewEvidenceStatus, string> = {
  verified: '实库已核验',
  partial: '部分库表已核验',
  empty_table: '空表/缺表（未假报通过）',
  no_match: '目标项目无匹配记录',
  unlinked_project: '未关联产品料号（未假报通过）',
  unavailable: '库表查询暂不可用',
  not_retained: '历史未留存快照',
};

/**
 * Formats provenance separating real DB row IDs (`table#id`) from diagnostic states
 * (`table [诊断:FLAG]`) so diagnostic flags are never misrepresented as DB primary keys.
 */
export function formatProvenanceLabel(
  sourceTable: string,
  sourceRecordId: string | null | undefined,
  diagnosticFlag: AiPrereviewDiagnosticFlag | null | undefined,
  fallbackSourceId?: string,
): string {
  if (sourceRecordId && sourceRecordId.trim()) {
    return `${sourceTable}#${sourceRecordId.trim()}`;
  }
  if (diagnosticFlag) {
    return `${sourceTable} [诊断:${diagnosticFlag}]`;
  }
  if (fallbackSourceId && fallbackSourceId.trim()) {
    return `${sourceTable} [诊断:${fallbackSourceId.trim()}]`;
  }
  return `${sourceTable} [诊断:NO_RECORD]`;
}

export function sanitizeFormulaCell(raw: string | null | undefined): string {
  const str = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!str) return '';
  if (FORMULA_TRIGGER_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function escapeMarkdownInline(raw: string | null | undefined): string {
  const redacted = redactFreeTextPii(raw);
  const formulaSafe = sanitizeFormulaCell(redacted);
  const htmlSafe = formulaSafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return htmlSafe
    .replace(/([\\`*_[\]()#|~])/g, '\\$1')
    .replace(/\n+/g, ' ')
    .trim();
}

export const LEGACY_FREETEXT_OMITTED_PLACEHOLDER =
  '[历史快照未留存结构化字段，原自由文本已按脱敏规范省略]';

/**
 * Legacy stored `brief_markdown` (rows created before `snapshot_json` existed) MUST NEVER
 * echo raw unverified free text (which could contain historical PII/names); returns the
 * controlled placeholder strictly.
 */
export function sanitizeLegacyBriefMarkdown(_raw?: string | null): string {
  return LEGACY_FREETEXT_OMITTED_PLACEHOLDER;
}

function escapeMdCell(raw: string | null | undefined): string {
  return escapeMarkdownInline(raw) || '—';
}

function escapeCsvCell(raw: string | null | undefined): string {
  const safe = sanitizeFormulaCell(redactFreeTextPii(raw)).replace(/\n+/g, ' ').trim();
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildFormulaSafeBriefCsv(
  dimensions: readonly AiPrereviewDimensionSummary[],
  vetoItems: readonly AiPrereviewVetoItem[],
  findings: readonly AiPrereviewFinding[],
): string {
  const rows: string[] = [];
  rows.push(
    ['记录类别', '阶段或维度', '标题', '结论状态', '责任角色', '真实溯源', '证据摘要']
      .map(escapeCsvCell)
      .join(','),
  );

  for (const dim of dimensions) {
    rows.push(
      [
        '维度核验',
        dim.label,
        dim.sourceTables.join(' / '),
        EVIDENCE_STATUS_TEXT[dim.evidenceStatus],
        'PMO评审员',
        dim.sourceTables.join('+'),
        dim.summary,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  for (const veto of vetoItems) {
    const prov = formatProvenanceLabel(
      veto.sourceTable,
      veto.sourceRecordId,
      veto.diagnosticFlag,
      veto.sourceId,
    );
    rows.push(
      [
        '一票否决',
        veto.stage,
        veto.title,
        VETO_STATUS_TEXT[veto.verdict],
        veto.checkedByRole ?? 'PDT经理',
        prov,
        veto.evidenceSummary,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  for (const f of findings) {
    const prov = formatProvenanceLabel(
      f.sourceTable,
      f.sourceRecordId,
      f.diagnosticFlag,
      f.sourceId,
    );
    rows.push(
      [
        f.dimension === 'prereview_checklists' ? '清单要素' : '风险发现',
        f.dimension,
        f.title,
        `${f.severity}/${f.status}`,
        f.ownerRole ?? 'PDT经理',
        prov,
        f.evidenceSummary,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return rows.join('\n');
}

export function buildFormulaSafeBriefText(markdown: string): string {
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      if (!line) return line;
      if (/^(#{1,6}\s|\|\s|>\s)/.test(line)) return line;
      if (/^[\s]*[=+\-@\t\r]/.test(line)) {
        if (/^-\s+[^=+\-@]/.test(line)) return line;
        return `'${line}`;
      }
      return line;
    })
    .join('\n');
}

export interface ExecutiveBriefInput {
  projectCode: string;
  projectName: string;
  stageCode: AiPrereviewStageCode;
  runMode: AiPrereviewRunMode;
  overallVerdict: AiPrereviewVerdict;
  readinessScore: number;
  vetoFailCount: number;
  mandatoryMissingCount: number;
  actorName: string;
  createdAtIso: string;
  dimensions: AiPrereviewDimensionSummary[];
  vetoItems: AiPrereviewVetoItem[];
  findings: AiPrereviewFinding[];
}

export function extractTopRisks(
  findings: readonly AiPrereviewFinding[],
  limit = 8,
): AiPrereviewFinding[] {
  return findings
    .filter((f) => f.status !== 'pass' && f.status !== 'na')
    .slice()
    .sort((a, b) => {
      const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (rankDiff !== 0) return rankDiff;
      return (b.deductionPoints ?? 0) - (a.deductionPoints ?? 0);
    })
    .slice(0, limit);
}

export function deriveRecommendedActions(
  overallVerdict: AiPrereviewVerdict,
  topRisks: readonly AiPrereviewFinding[],
  dimensions: readonly AiPrereviewDimensionSummary[],
): string[] {
  const actions: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (text: string) => {
    const clean = redactFreeTextPii(text).trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    actions.push(clean);
  };

  for (const risk of topRisks) {
    if (risk.recommendedAction) {
      const owner = risk.ownerRole ? `【责任角色：${risk.ownerRole}】` : '';
      const prov = formatProvenanceLabel(
        risk.sourceTable,
        risk.sourceRecordId,
        risk.diagnosticFlag,
        risk.sourceId,
      );
      pushUnique(`${owner}${risk.recommendedAction}（溯源：${prov}）`);
    }
  }

  for (const dim of dimensions) {
    if (
      dim.evidenceStatus === 'empty_table' ||
      dim.evidenceStatus === 'unlinked_project' ||
      dim.evidenceStatus === 'unavailable'
    ) {
      pushUnique(
        `【数据补录】${dim.label}（${dim.sourceTables.join(' / ')}）当前证据状态为「${EVIDENCE_STATUS_TEXT[dim.evidenceStatus]}」，请在正式评审前补齐真实台账与关联编码后再复跑预审。`,
      );
    }
  }

  if (actions.length === 0) {
    if (overallVerdict === 'ready') {
      pushUnique('所有实库核验项均已达标，建议由 PMO 排期发起正式阶段决策评审会议并留存归档。');
    } else {
      pushUnique('请由 PDT经理 组织各领域责任角色逐项闭环待核验条目后重新执行实时预审。');
    }
  }

  return actions.slice(0, 10);
}

export function generateExecutiveBrief(input: ExecutiveBriefInput): {
  briefMarkdown: string;
  briefSafeText: string;
  briefCsv: string;
  topRisks: AiPrereviewFinding[];
  recommendedActions: string[];
} {
  const topRisks = extractTopRisks(input.findings, 8);
  const recommendedActions = deriveRecommendedActions(
    input.overallVerdict,
    topRisks,
    input.dimensions,
  );
  const stageTitle = AI_PREREVIEW_STAGE_LABELS[input.stageCode] ?? input.stageCode;
  const formal = isReviewNodeKey(input.stageCode);
  const verdictLabel = AI_PREREVIEW_VERDICT_LABELS[input.overallVerdict];
  const modeLabel = AI_PREREVIEW_RUN_MODE_LABELS[input.runMode];

  const lines: string[] = [];
  lines.push(
    `# 一页纸阶段评审高管简报 · ${escapeMdCell(input.projectName)}（${escapeMdCell(input.projectCode)}）`,
  );
  lines.push('');
  lines.push(
    `> **评审判定**：${formal ? verdictLabel : VERDICT_BADGE[input.overallVerdict]} ｜ **就绪评分**：**${input.readinessScore} / 100** ｜ **一票否决未通过**：${input.vetoFailCount} 项` +
      (formal ? '' : ` ｜ **必交件缺失/阻断**：${input.mandatoryMissingCount} 项`),
  );
  lines.push('');
  lines.push(`- **目标关口**：${escapeMdCell(stageTitle)}（${input.stageCode}）`);
  lines.push(`- **审计模式**：${escapeMdCell(modeLabel)}`);
  lines.push(
    `- **发起角色**：${escapeMdCell(input.actorName)} ｜ **核验结论**：${verdictLabel} ｜ **生成时间**：${escapeMdCell(input.createdAtIso)}`,
  );
  lines.push('');

  lines.push(formal ? '## 一、节点评审清单汇总' : '## 一、6 大现网真实库表核验总览');
  lines.push('');
  lines.push('| 核验维度 | 真实数据源表 | 证据状态 | 已检/通过/阻断/预警 | 实查摘要 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const dim of input.dimensions) {
    lines.push(
      `| ${escapeMdCell(dim.label)} | ${escapeMdCell(dim.sourceTables.join(', '))} | ${EVIDENCE_STATUS_TEXT[dim.evidenceStatus]} | ${dim.totalChecked} / ${dim.passedCount} / ${dim.failedCount} / ${dim.warningCount} | ${escapeMdCell(dim.summary)} |`,
    );
  }
  lines.push('');

  if (formal) {
    lines.push('## 二、节点评审要素', '', '| 类型 | 要素 | 核验结果 | 溯源 |', '| --- | --- | --- | --- |');
    for (const item of input.findings) {
      const prov = formatProvenanceLabel(item.sourceTable, item.sourceRecordId, item.diagnosticFlag, item.sourceId);
      lines.push(`| ${item.isVeto ? '否决项' : '审查项'} | ${escapeMdCell(item.title)} | ${escapeMdCell(item.evidenceSummary)} | ${escapeMdCell(prov)} |`);
    }
  } else {
    lines.push('## 二、PMO 一票否决护栏核验清单');
    lines.push('');
    lines.push('| 要素键 | 所属阶段 | 一票否决条款 | 核验状态 | 本关口适用 | 真实溯源 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const veto of input.vetoItems) {
      const prov = formatProvenanceLabel(
        veto.sourceTable,
        veto.sourceRecordId,
        veto.diagnosticFlag,
        veto.sourceId,
      );
      lines.push(
        `| ${escapeMdCell(veto.itemKey)} | ${escapeMdCell(veto.stage)} | ${escapeMdCell(veto.title)} | ${VETO_STATUS_TEXT[veto.verdict]} | ${veto.applicableToStage ? '是' : '非本关口'} | ${escapeMdCell(prov)} |`,
      );
    }
    lines.push('');
  }

  lines.push('## 三、Top 风险清单与责任角色（零幻觉溯源）');
  lines.push('');
  if (topRisks.length === 0) {
    lines.push('- 本次实库扫描未发现阻塞级或预警级风险项。');
  } else {
    lines.push('| 级别 | 风险标题 | 责任角色 | 真实库表溯源 | 实查证据摘要 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const risk of topRisks) {
      const sevText =
        risk.severity === 'veto'
          ? '一票否决'
          : risk.severity === 'critical'
            ? '严重阻断'
            : risk.severity === 'warning'
              ? '预警关注'
              : '信息提示';
      const prov = formatProvenanceLabel(
        risk.sourceTable,
        risk.sourceRecordId,
        risk.diagnosticFlag,
        risk.sourceId,
      );
      lines.push(
        `| ${sevText} | ${escapeMdCell(risk.title)} | ${escapeMdCell(risk.ownerRole ?? 'PDT经理')} | ${escapeMdCell(prov)} | ${escapeMdCell(risk.evidenceSummary)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 四、建议动作清单');
  lines.push('');
  recommendedActions.forEach((action, idx) => {
    lines.push(`${idx + 1}. ${escapeMarkdownInline(action)}`);
  });
  lines.push('');

  const briefMarkdown = lines.join('\n');
  const briefSafeText = buildFormulaSafeBriefText(briefMarkdown);
  const briefCsv = buildFormulaSafeBriefCsv(input.dimensions, input.vetoItems, input.findings);

  return {
    briefMarkdown,
    briefSafeText,
    briefCsv,
    topRisks,
    recommendedActions,
  };
}

import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import {
  REVIEW_NODE_OPTIONS, AI_PREREVIEW_STAGE_LABELS, isReviewNodeKey, reviewNodeFor,
  type AiPrereviewProjectOption,
  type AiPrereviewStageCode,
} from '../../shared/ai-prereview/index';
import { currentReviewText } from '../../shared/ipd/reviewRenames';
import { AiPrereviewPanel } from '../ai-prereview/index';

export interface ResolveAiPrereviewStageInput {
  nodeKey?: string | null;
  nodeCode?: string | null;
  rawNodeName?: string | null;
  nodeTitle?: string | null;
  nodeStage?: string | null;
}

export interface AiPrereviewStageResolution {
  stageCode: AiPrereviewStageCode | null;
  requiresManualSelection: boolean;
  reason?: string;
}

const NATIVE_NODE_KEY_STAGE_MAP: Readonly<Record<string, AiPrereviewStageCode>> = {
  gate_cdcp: 'CDCP',
  gate_tr1: 'TR1',
  gate_tr2: 'TR2',
  gate_pdcp: 'PDCP',
  gate_tr3: 'TR3',
  gate_tr4: 'TR4',
  gate_tr4a: 'TR4A',
  gate_tr5: 'TR5',
  gate_tr6: 'GA',
  gate_ga: 'GA',
};

const STAGE_REVIEW_CODES: Readonly<Record<string, AiPrereviewStageCode>> = {
  '1.13': 'node_1_13', '2.17': 'node_2_17', '3.22': 'node_3_22', '4.17': 'node_4_17', '6.15': 'node_6_15',
};

function hasExactToken(text: string, token: string): boolean {
  return new RegExp(`(?:^|[^A-Z0-9])${token}(?![A-Z0-9])`, 'i').test(text);
}

/**
 * Exact, fail-closed AI Pre-Review stage resolver using real node identifiers
 * (`nodeKey`, `nodeCode`, `rawNodeName`) before simplified display titles.
 * Never silently guesses an incorrect stage for unsupported gates (e.g. `TR5A`, `DCP0`, `Charter`).
 */
export function resolveAiPrereviewStageCode(
  input: ResolveAiPrereviewStageInput,
): AiPrereviewStageResolution {
  const key = (input.nodeKey ?? '').trim().toLowerCase();
  if (isReviewNodeKey(key)) return { stageCode: key, requiresManualSelection: false };
  const code = (input.nodeCode ?? '').trim().toUpperCase();
  const rawName = (input.rawNodeName ?? '').trim();
  const title = (input.nodeTitle ?? '').trim();
  const stage = (input.nodeStage ?? '').trim();

  const primaryText = `${code} ${rawName}`.trim();
  const fullText = `${code} ${rawName} ${title}`.trim();

  // 1. Explicitly unsupported special gates: NEVER silently map TR5A -> TR5 or DCP0 -> TR5
  if (key === 'gate_tr5a' || hasExactToken(fullText, 'TR5A')) {
    return {
      stageCode: null,
      requiresManualSelection: true,
      reason: '节点「TR5A / PVT 小批试产」不在预审固定枚举内，请手动选择目标预审阶段后发起预审',
    };
  }
  if (key === 'gate_charter' || hasExactToken(fullText, 'DCP0') || hasExactToken(fullText, 'CHARTER')) {
    return {
      stageCode: null,
      requiresManualSelection: true,
      reason: '当前节点为立项/任务书评审（DCP0），请手动选择目标预审阶段后再发起预审',
    };
  }

  // 2. Exact native IPD nodeKey mapping (aligned 1:1 with server STAGE_MAPPING)
  if (key && Object.prototype.hasOwnProperty.call(NATIVE_NODE_KEY_STAGE_MAP, key)) {
    return { stageCode: NATIVE_NODE_KEY_STAGE_MAP[key]!, requiresManualSelection: false };
  }

  // The five stage reviews by number or name, including the names they had before the rename.
  // Without this, 验证立项（研发决策评审） would match the 研发 rule below.
  const reviewName = /^(?:(1\.13|2\.17|3\.22|4\.17|6\.15)\s*)?(.*)$/.exec(currentReviewText(primaryText));
  if (reviewName?.[1] && STAGE_REVIEW_CODES[reviewName[1]]) {
    return { stageCode: STAGE_REVIEW_CODES[reviewName[1]]!, requiresManualSelection: false };
  }
  if (reviewName?.[2] === '验证评审') return { stageCode: 'node_4_17', requiresManualSelection: false };

  // 3. Release / GA / DCP3 / TR6·GA MUST win over TR6 so TR6·GA and DCP3 发布 never misroute
  if (
    hasExactToken(fullText, 'GA') ||
    hasExactToken(fullText, 'DCP3') ||
    hasExactToken(fullText, 'ADCP') ||
    /发布评审|MP\s*发布|量产发布/i.test(primaryText) ||
    ((title === '发布' || rawName === '发布') && (!code || hasExactToken(code, 'DCP3') || stage === '发布'))
  ) {
    return { stageCode: 'GA', requiresManualSelection: false };
  }

  // 4. PDCP / DCP2 / TR3·DCP2: distinguish commercial PDCP (研发评审) from pure technical TR3 (详细设计)
  if (hasExactToken(fullText, 'PDCP') || hasExactToken(fullText, 'DCP2')) {
    const isPureDetailedDesign =
      hasExactToken(fullText, 'TR3') &&
      /详细设计|详设/i.test(rawName) &&
      !/研发评审|研发决策/i.test(rawName);
    return {
      stageCode: isPureDetailedDesign ? 'TR3' : 'PDCP',
      requiresManualSelection: false,
    };
  }
  if (/研发评审|研发决策评审|计划决策评审|计划评审/i.test(primaryText)) {
    return { stageCode: 'PDCP', requiresManualSelection: false };
  }

  // 5. CDCP / DCP1 / TR1·DCP1
  if (
    hasExactToken(fullText, 'CDCP') ||
    hasExactToken(fullText, 'DCP1') ||
    /市场评审|市场需求评审|概念决策评审|概念评审/i.test(primaryText)
  ) {
    return { stageCode: 'CDCP', requiresManualSelection: false };
  }

  // 6. Exact TR tokens with strict alphanumeric boundaries (TR4 cannot eat TR4A, TR5 cannot eat TR5A)
  if (hasExactToken(fullText, 'TR4A')) return { stageCode: 'TR4A', requiresManualSelection: false };
  if (hasExactToken(fullText, 'TR6')) return { stageCode: 'TR6', requiresManualSelection: false };
  if (hasExactToken(fullText, 'TR5')) return { stageCode: 'TR5', requiresManualSelection: false };
  if (hasExactToken(fullText, 'TR4')) {
    const labelText = `${rawName} ${title}`.trim();
    if (/详细设计|详设/i.test(labelText) && !/\bEVT\b|原型机/i.test(labelText)) {
      return {
        stageCode: null,
        requiresManualSelection: true,
        reason:
          '当前飞书节点旧编码为 TR4，但节点名称为「详设方案评审」（与后端 TR3 详细设计 / TR4 EVT 模板口径存在冲突），请手动选择 TR3（详细设计）或 TR4（EVT）后再发起预审',
      };
    }
    return { stageCode: 'TR4', requiresManualSelection: false };
  }
  if (hasExactToken(fullText, 'TR3')) return { stageCode: 'TR3', requiresManualSelection: false };
  if (hasExactToken(fullText, 'TR2') || /总设计方案评审/i.test(primaryText)) {
    return { stageCode: 'TR2', requiresManualSelection: false };
  }
  if (hasExactToken(fullText, 'TR1')) return { stageCode: 'TR1', requiresManualSelection: false };

  // 7. Explicit Chinese technical stage phrases when code is omitted
  if (/详细设计方案评审|详设方案评审/i.test(primaryText)) {
    return { stageCode: 'TR3', requiresManualSelection: false };
  }
  if (/EVT\s*(?:原型机|样机|验证)?评审/i.test(primaryText)) {
    return { stageCode: 'TR4', requiresManualSelection: false };
  }
  if (/DVT\s*(?:试产|评审|研发交付)/i.test(primaryText)) {
    return { stageCode: 'TR5', requiresManualSelection: false };
  }
  if (/PVT\s*(?:试产|评审)/i.test(primaryText)) {
    return { stageCode: 'TR6', requiresManualSelection: false };
  }

  // 8. Unrecognized or non-standard gate: require explicit user selection (NEVER silently guess TR5)
  return {
    stageCode: null,
    requiresManualSelection: true,
    reason: '当前节点暂未匹配固定预审阶段，请手动选择目标预审阶段后再发起 AI 预评审',
  };
}

export function inferAiPrereviewStageCode(
  code?: string | null,
  title?: string | null,
  stage?: string | null,
  nodeKey?: string | null,
  rawNodeName?: string | null,
): AiPrereviewStageCode | null {
  return resolveAiPrereviewStageCode({
    nodeKey,
    nodeCode: code,
    rawNodeName,
    nodeTitle: title,
    nodeStage: stage,
  }).stageCode;
}

export interface FlowNodeAiPrereviewBoxProps {
  projectCode: string;
  readOnly?: boolean;
  projectName?: string;
  nodeKey?: string | null;
  nodeCode?: string | null;
  rawNodeName?: string | null;
  nodeTitle?: string | null;
  nodeStage?: string | null;
  apiClient?: APIClientLike | null;
  defaultExpanded?: boolean;
  onToast?: (msg: string) => void;
}

export function FlowNodeAiPrereviewBox({
  projectCode,
  readOnly,
  projectName,
  nodeKey,
  nodeCode,
  rawNodeName,
  nodeTitle,
  nodeStage,
  apiClient,
  defaultExpanded = false,
  onToast,
}: FlowNodeAiPrereviewBoxProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const resolution = useMemo(
    () =>
      resolveAiPrereviewStageCode({
        nodeKey,
        nodeCode,
        rawNodeName,
        nodeTitle,
        nodeStage,
      }),
    [nodeKey, nodeCode, rawNodeName, nodeTitle, nodeStage],
  );
  const [manualStage, setManualStage] = useState<AiPrereviewStageCode | ''>('');

  useEffect(() => {
    setManualStage('');
  }, [projectCode, nodeKey, nodeCode, rawNodeName, nodeTitle]);

  const effectiveStageCode: AiPrereviewStageCode | null =
    resolution.stageCode ?? (manualStage || null);

  const projectOptions = useMemo<AiPrereviewProjectOption[]>(
    () =>
      projectCode
        ? [
            {
              id: null,
              project_code: projectCode,
              name: projectName || projectCode,
              stage: nodeStage ?? undefined,
            },
          ]
        : [],
    [projectCode, projectName, nodeStage],
  );

  return (
    <div
      className="cs-node-row"
      data-flow-node-ai-prereview="true"
      data-ai-prereview-stage={effectiveStageCode ?? 'manual_required'}
      style={{ marginTop: 12 }}
    >
      <div
        className="cs-node-head"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Sparkles size={14} style={{ color: 'var(--cs-brand)' }} aria-hidden="true" />
          <span className="cs-node-name">
            {effectiveStageCode
              ? `AI 评审预审（${AI_PREREVIEW_STAGE_LABELS[reviewNodeFor(effectiveStageCode)]}）`
              : 'AI 评审预审（需手动选择目标阶段）'}
          </span>
        </div>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          data-open-node-ai-prereview="true"
          style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              收起预审 <ChevronUp size={13} style={{ marginLeft: 4 }} />
            </>
          ) : (
            <>
              一键 AI 预评审 <ChevronDown size={13} style={{ marginLeft: 4 }} />
            </>
          )}
        </button>
      </div>

      {!expanded ? (
        <div className="cs-node-meta" style={{ marginTop: 4 }}>
          {resolution.requiresManualSelection
            ? resolution.reason
            : `针对当前项目（${projectCode}）的评审清单核验否决项及常规审查项，并生成一页纸高管简报。`}
        </div>
      ) : (
        <div style={{ marginTop: 10 }} data-node-ai-prereview-panel="true">
          {resolution.requiresManualSelection && (
            <div
              data-ai-prereview-manual-prompt="true"
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--cs-warning-bg)',
                border: '1px solid var(--border)',
                marginBottom: 10,
                fontSize: 12,
                color: 'var(--cs-warning-fg)',
              }}
            >
              <div style={{ marginBottom: 8 }}>{resolution.reason}</div>
              <label
                style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--foreground)', fontWeight: 500 }}
              >
                <span>目标预审阶段：</span>
                <RdSelect
                  aria-label="手动选择目标预审阶段"
                  data-ai-prereview-manual-select="true"
                  value={manualStage}
                  onValueChange={(nextValue) => setManualStage(nextValue as AiPrereviewStageCode | '')}
                  style={{
                    padding: '4px 8px',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    background: 'var(--card)',
                    fontSize: 12,
                  }}
                  options={[
                    { value: '', label: '-- 请选择目标预审阶段 --' },
                    ...REVIEW_NODE_OPTIONS,
                  ]}
                />
              </label>
            </div>
          )}

          {effectiveStageCode ? (
            <AiPrereviewPanel
              key={`${projectCode}:${effectiveStageCode}`}
              apiClient={apiClient}
              lockedProjectId={projectCode}
              readOnly={readOnly}
              initialStageCode={effectiveStageCode}
              projects={projectOptions}
              onToast={onToast}
            />
          ) : (
            <div className="cs-node-meta" data-ai-prereview-awaiting-stage="true">
              请先在上方下拉框中明确选择目标预审阶段，再执行预审。
            </div>
          )}
        </div>
      )}
    </div>
  );
}

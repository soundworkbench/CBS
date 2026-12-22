import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import {
  DRAWING_DIFF_KIND_LABELS,
  DRAWING_DIFF_KINDS,
  type DrawingCandidateFile,
  type DrawingDiffKind,
  type DrawingDiffSummaryPayload,
} from '../../shared/drawing-diff/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './styles';

export interface WorkbenchTopBarProps {
  drawingKind: DrawingDiffKind;
  candidates: DrawingCandidateFile[];
  candidateQuery: string;
  candidatePage: number;
  candidateTotal: number;
  candidateHasMore: boolean;
  baseFileId: number | '';
  compareFileId: number | '';
  summary: DrawingDiffSummaryPayload | null;
  markupCount: number;
  busy: boolean;
  canRunCompare?: boolean;
  errorMsg: string | null;
  noticeMsg: string | null;
  onChangeKind: (kind: DrawingDiffKind) => void;
  onChangeBaseFile: (id: number | '') => void;
  onChangeCompareFile: (id: number | '') => void;
  onChangeQuery: (q: string) => void;
  onSearch: () => void;
  onPageChange: (nextPage: number) => void;
  onRunCompare: () => void;
}

export const WorkbenchTopBar: React.FC<WorkbenchTopBarProps> = ({
  drawingKind,
  candidates,
  candidateQuery,
  candidatePage,
  candidateTotal,
  candidateHasMore,
  baseFileId,
  compareFileId,
  summary,
  markupCount,
  busy,
  canRunCompare,
  errorMsg,
  noticeMsg,
  onChangeKind,
  onChangeBaseFile,
  onChangeCompareFile,
  onChangeQuery,
  onSearch,
  onPageChange,
  onRunCompare,
}) => (
  <div style={CARD_STYLE}>
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: TEXT_PRIMARY }}>
          2D 工程图与 ECAD 两版叠加审图工作台
        </h2>
        <p style={{ margin: '2px 0 0', fontSize: 12, color: TEXT_MUTED }}>
          支持 PDF / DXF / 原理图 / PCB 红蓝叠加、卷帘比对、网表位号差异核验及锚点批注闭环
        </p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <input
          type="text"
          aria-label="搜索候选图档"
          data-testid="candidate-search-input"
          placeholder="搜索文件名 / 料号 / 图号…"
          value={candidateQuery}
          onChange={(e) => onChangeQuery(e.target.value)}
          style={{ ...INPUT_STYLE, width: 190, maxWidth: '100%' }}
        />
        <button
          type="button"
          data-testid="candidate-search-btn"
          style={BTN_SECONDARY_STYLE}
          disabled={busy}
          onClick={onSearch}
        >
          查询图档
        </button>
        <button
          type="button"
          data-testid="candidate-prev-page"
          style={BTN_SECONDARY_STYLE}
          disabled={busy || candidatePage <= 1}
          onClick={() => onPageChange(Math.max(1, candidatePage - 1))}
        >
          上一页
        </button>
        <span data-testid="candidate-page-indicator" style={{ fontSize: 12, color: TEXT_SECONDARY }}>
          第 {candidatePage} 页（{candidateTotal} 条）
        </span>
        <button
          type="button"
          data-testid="candidate-next-page"
          style={BTN_SECONDARY_STYLE}
          disabled={busy || !candidateHasMore}
          onClick={() => onPageChange(candidatePage + 1)}
        >
          下一页
        </button>
        <button
          type="button"
          data-testid="run-drawing-diff-btn"
          style={BTN_PRIMARY_STYLE}
          disabled={
            busy ||
            (canRunCompare !== undefined
              ? !canRunCompare
              : typeof baseFileId !== 'number' || typeof compareFileId !== 'number')
          }
          onClick={onRunCompare}
        >
          {busy ? '比对分析中…' : '开始两版比对'}
        </button>
      </div>
    </div>

    <div
      data-testid="workbench-selectors-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
        gap: 10,
      }}
    >
      <div>
        <label style={LABEL_STYLE} htmlFor="drawing-kind-select">
          图纸类型
        </label>
        <RdSelect
          id="drawing-kind-select"
          data-testid="drawing-kind-select"
          style={INPUT_STYLE}
          value={drawingKind}
          onValueChange={(nextValue) => onChangeKind(nextValue as DrawingDiffKind)}
          options={DRAWING_DIFF_KINDS.map((k) => ({ value: k, label: DRAWING_DIFF_KIND_LABELS[k] }))}
        />
      </div>

      <div>
        <label style={LABEL_STYLE} htmlFor="base-file-select">
          基准版图档（红）
        </label>
        <RdSelect
          id="base-file-select"
          data-testid="base-file-select"
          style={INPUT_STYLE}
          value={baseFileId}
          onValueChange={(nextValue) => onChangeBaseFile(nextValue ? Number(nextValue) : '')}
          options={[
            { value: '', label: '请选择基准版图档…' },
            ...candidates.map((c) => ({
              value: c.id,
              label: `${c.file_name} · ${c.version} ${c.sap_code ? ` (${c.sap_code})` : ''} ${!c.accessible ? ' [会签锁定]' : ''}`,
              disabled: !c.accessible,
            })),
          ]}
        />
      </div>

      <div>
        <label style={LABEL_STYLE} htmlFor="compare-file-select">
          新版图档（蓝）
        </label>
        <RdSelect
          id="compare-file-select"
          data-testid="compare-file-select"
          style={INPUT_STYLE}
          value={compareFileId}
          onValueChange={(nextValue) => onChangeCompareFile(nextValue ? Number(nextValue) : '')}
          options={[
            { value: '', label: '请选择新版图档…' },
            ...candidates.map((c) => ({
              value: c.id,
              label: `${c.file_name} · ${c.version} ${c.sap_code ? ` (${c.sap_code})` : ''} ${!c.accessible ? ' [会签锁定]' : ''}`,
              disabled: !c.accessible,
            })),
          ]}
        />
      </div>
    </div>

    {summary && (
      <div
        data-testid="diff-summary-strip"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          padding: '8px 12px',
          borderRadius: 8,
          border: BORDER_SUBTLE,
          backgroundColor: SURFACE_MUTED,
          fontSize: 12,
          color: TEXT_SECONDARY,
        }}
      >
        <span>
          版本演进：
          <strong style={{ color: TEXT_PRIMARY }}>{summary.version_chain.version_progression}</strong>
        </span>
        <span>
          分析来源：
          <strong style={{ color: TEXT_PRIMARY }}>
            {summary.analysis_source === 'metadata_only'
              ? '仅元信息'
              : summary.analysis_source === 'vault_file'
                ? '受控电子仓实档'
                : '在线文本/网表'}
          </strong>
        </span>
        {summary.ecad && (
          <>
            <span>新增器件：{summary.ecad.added_count}</span>
            <span>删除器件：{summary.ecad.removed_count}</span>
            <span>值变更：{summary.ecad.value_changed_count}</span>
            <span>封装变更：{summary.ecad.footprint_changed_count}</span>
            <span>网络变更：{summary.ecad.net_changed_count}</span>
            {summary.ecad.placement_data_present && (
              <span>坐标变更：{summary.ecad.placement_changed_count}</span>
            )}
          </>
        )}
        {summary.dxf && (
          <>
            <span>DXF 新增实体：{summary.dxf.added_entity_count}</span>
            <span>DXF 删除实体：{summary.dxf.removed_entity_count}</span>
            <span>图层数：{summary.dxf.compare_layer_count}</span>
          </>
        )}
        <span>批注总数：{markupCount}</span>
      </div>
    )}

    {errorMsg && (
      <div
        role="alert"
        data-testid="drawing-diff-error"
        style={{
          padding: '8px 12px',
          borderRadius: 8,
          border: '1px solid var(--border)',
          backgroundColor: 'var(--cs-danger-bg)',
          color: 'var(--cs-danger-fg)',
          fontSize: 12,
        }}
      >
        {errorMsg}
      </div>
    )}
    {noticeMsg && (
      <div
        data-testid="drawing-diff-notice"
        style={{
          padding: '8px 12px',
          borderRadius: 8,
          border: '1px solid var(--border)',
          backgroundColor: 'var(--cs-success-bg)',
          color: 'var(--cs-success-fg)',
          fontSize: 12,
        }}
      >
        {noticeMsg}
      </div>
    )}
  </div>
);

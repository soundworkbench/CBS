import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  DFMEA_STATUS_LABELS,
  DFMEA_STATUSES,
  DFMEA_SUBSYSTEM_LABELS,
  DFMEA_SUBSYSTEMS,
  type DfmeaCreateInput,
  type DfmeaItemRecord,
  type DfmeaListFilter,
  type DfmeaProjectOption,
  type DfmeaStatus,
  type DfmeaSubsystem,
  type DfmeaUpdateInput,
} from '../../shared/dfmea-lab/index';
import { DfmeaCreateForm } from './DfmeaCreateForm';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  DFMEA_STATUS_DOT_COLOR,
  getRiskDotColor,
  INPUT_STYLE,
  LABEL_STYLE,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './dfmeaLabStyles';

export interface DfmeaSectionProps {
  rows: DfmeaItemRecord[];
  projectOptions?: DfmeaProjectOption[];
  loading: boolean;
  filter: DfmeaListFilter;
  onFilterChange: (patch: Partial<DfmeaListFilter>) => void;
  onCreate: (input: DfmeaCreateInput) => Promise<void>;
  onUpdate: (input: DfmeaUpdateInput) => Promise<void>;
  onConvertToTask: (item: DfmeaItemRecord, projectId: number | string) => Promise<void>;
}

interface InlineClosureDraft {
  post_s: string;
  post_o: string;
  post_d: string;
  status: DfmeaStatus;
  recommended_action: string;
}

export const DfmeaSection: React.FC<DfmeaSectionProps> = ({
  rows,
  projectOptions = [],
  loading,
  filter,
  onFilterChange,
  onCreate,
  onUpdate,
  onConvertToTask,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [closureDraft, setClosureDraft] = useState<InlineClosureDraft | null>(null);
  const [convertingId, setConvertingId] = useState<number | null>(null);
  const [projectPromptId, setProjectPromptId] = useState<number | null>(null);
  const [selectedConvertProject, setSelectedConvertProject] = useState('');

  const projectById = new Map(projectOptions.map((p) => [p.id, p]));

  const handleCreate = async (input: DfmeaCreateInput) => {
    setSubmitting(true);
    try {
      await onCreate(input);
      setShowCreate(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openClosureEditor = (item: DfmeaItemRecord) => {
    setEditingId(item.id);
    setClosureDraft({
      post_s: item.post_s !== null ? String(item.post_s) : String(item.severity_s),
      post_o: item.post_o !== null ? String(item.post_o) : '2',
      post_d: item.post_d !== null ? String(item.post_d) : '2',
      status: item.status === 'open' ? 'mitigated' : item.status,
      recommended_action: item.recommended_action,
    });
  };

  const handleSaveClosure = async (item: DfmeaItemRecord) => {
    if (!closureDraft) return;
    setSubmitting(true);
    try {
      const hasPost =
        closureDraft.post_s.trim() !== '' &&
        closureDraft.post_o.trim() !== '' &&
        closureDraft.post_d.trim() !== '';
      await onUpdate({
        id: item.id,
        expected_lock_version: item.lock_version,
        recommended_action: closureDraft.recommended_action.trim(),
        post_s: hasPost ? Number.parseInt(closureDraft.post_s, 10) : null,
        post_o: hasPost ? Number.parseInt(closureDraft.post_o, 10) : null,
        post_d: hasPost ? Number.parseInt(closureDraft.post_d, 10) : null,
        status: closureDraft.status,
      });
      setEditingId(null);
      setClosureDraft(null);
    } finally {
      setSubmitting(false);
    }
  };

  const executeConvert = async (item: DfmeaItemRecord, projectRef: number | string) => {
    setConvertingId(item.id);
    try {
      await onConvertToTask(item, projectRef);
      setProjectPromptId(null);
      setSelectedConvertProject('');
    } finally {
      setConvertingId(null);
    }
  };

  const handleConvertClick = async (item: DfmeaItemRecord) => {
    if (item.project_id !== null) {
      await executeConvert(item, item.project_id);
      return;
    }
    setProjectPromptId(item.id);
    setSelectedConvertProject(projectOptions[0] ? String(projectOptions[0].id) : '');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          ...CARD_STYLE,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 14px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <input
            aria-label="搜索 DFMEA"
            placeholder="搜索编号 / 产品料号 / 失效模式 / 措施..."
            value={filter.q ?? ''}
            onChange={(e) => onFilterChange({ q: e.target.value, page: 1 })}
            style={{ ...INPUT_STYLE, width: 230 }}
          />
          <RdSelect
            aria-label="子系统筛选"
            value={filter.subsystem ?? 'ALL'}
            onValueChange={(nextValue) => onFilterChange({ subsystem: nextValue as DfmeaSubsystem | 'ALL', page: 1 })}
            style={{ ...INPUT_STYLE, width: 132 }}
            options={[
              { value: 'ALL', label: '全部子系统' },
              ...DFMEA_SUBSYSTEMS.map((s) => ({ value: s, label: DFMEA_SUBSYSTEM_LABELS[s] })),
            ]}
          />
          <RdSelect
            aria-label="闭环状态筛选"
            value={filter.status ?? 'ALL'}
            onValueChange={(nextValue) => onFilterChange({ status: nextValue as DfmeaStatus | 'ALL', page: 1 })}
            style={{ ...INPUT_STYLE, width: 132 }}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...DFMEA_STATUSES.map((st) => ({ value: st, label: DFMEA_STATUS_LABELS[st] })),
            ]}
          />
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: TEXT_PRIMARY,
              cursor: 'pointer',
              padding: '4px 8px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: filter.high_risk_only ? 'var(--cs-danger-bg)' : SURFACE_BASE,
            }}
          >
            <Checkbox
              checked={Boolean(filter.high_risk_only)}
              onCheckedChange={(next) => onFilterChange({ high_risk_only: next === true, page: 1 })}
            />
            <StatusDot color="var(--cs-danger-fg)" />
            <span>仅看高危 (RPN≥100 或 S≥9)</span>
          </label>
        </div>

        <button
          type="button"
          style={BTN_PRIMARY_STYLE}
          onClick={() => setShowCreate((prev) => !prev)}
        >
          {showCreate ? '收起表单' : '+ 新增 DFMEA 条目'}
        </button>
      </div>

      {showCreate && (
        <DfmeaCreateForm
          projectOptions={projectOptions}
          submitting={submitting}
          onSubmit={handleCreate}
          onCancel={() => setShowCreate(false)}
        />
      )}

      <div style={{ ...CARD_STYLE, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ backgroundColor: SURFACE_MUTED, borderBottom: BORDER_SUBTLE, textAlign: 'left' }}>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>编号 / 产品 / 项目</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>子系统</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>失效模式与起因</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>初始 RPN (S×O×D)</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>预防措施与残余 RPN</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY }}>状态 / 责任角色</th>
              <th style={{ padding: '9px 10px', color: TEXT_SECONDARY, textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: TEXT_MUTED }}>
                  正在加载 DFMEA 风险库...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: TEXT_MUTED }}>
                  暂无匹配的 DFMEA 风险条目
                </td>
              </tr>
            ) : (
              rows.map((item) => {
                const isEditing = editingId === item.id && closureDraft !== null;
                const isPickingProject = projectPromptId === item.id;
                const riskColor = getRiskDotColor(item.rpn_initial, item.severity_s);
                const projMeta = item.project_id !== null ? projectById.get(item.project_id) : undefined;
                return (
                  <React.Fragment key={item.id}>
                    <tr style={{ borderBottom: BORDER_SUBTLE }} data-testid={`dfmea-row-${item.id}`}>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: TEXT_PRIMARY }}>
                          <StatusDot
                            color={riskColor}
                            title={item.is_high_risk ? '高危警报 (RPN≥100 或 S≥9)' : '常规风险'}
                            testId={`dfmea-risk-dot-${item.id}`}
                          />
                          <span>{item.dfmea_code}</span>
                        </div>
                        <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 2 }}>
                          {item.product_sap_code}
                        </div>
                        <div style={{ fontSize: 11, color: TEXT_SECONDARY, marginTop: 2 }}>
                          {item.project_id !== null
                            ? `项目：${projMeta ? projMeta.name : `#${item.project_id}`}`
                            : '未绑定研发项目'}
                        </div>
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', color: TEXT_SECONDARY }}>
                        {DFMEA_SUBSYSTEM_LABELS[item.subsystem] ?? item.subsystem}
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', maxWidth: 260 }}>
                        <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{item.failure_mode}</div>
                        <div style={{ fontSize: 11, color: TEXT_SECONDARY, marginTop: 2 }}>
                          后果：{item.failure_effect}
                        </div>
                        <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 2 }}>
                          起因：{item.failure_cause}
                        </div>
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 13,
                            color: item.is_high_risk ? 'var(--cs-danger-fg)' : TEXT_PRIMARY,
                          }}
                        >
                          RPN {item.rpn_initial}
                        </div>
                        <div style={{ fontSize: 11, color: TEXT_MUTED }}>
                          S={item.severity_s} · O={item.occurrence_o} · D={item.detection_d}
                        </div>
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', maxWidth: 240 }}>
                        <div style={{ color: TEXT_PRIMARY }}>
                          {item.recommended_action || <span style={{ color: TEXT_MUTED }}>未填写措施</span>}
                        </div>
                        {item.rpn_residual !== null && (
                          <div style={{ fontSize: 11, color: 'var(--cs-success-fg)', fontWeight: 600, marginTop: 3 }}>
                            残余 RPN {item.rpn_residual}（{item.post_s}×{item.post_o}×{item.post_d}）
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <StatusDot color={DFMEA_STATUS_DOT_COLOR[item.status]} />
                          <span>{DFMEA_STATUS_LABELS[item.status]}</span>
                        </div>
                        <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 2 }}>
                          {item.owner_name}
                        </div>
                        {item.linked_task_id !== null && (
                          <div
                            data-testid={`dfmea-linked-task-${item.id}`}
                            style={{ fontSize: 11, color: 'var(--cs-info-fg)', fontWeight: 600, marginTop: 2 }}
                          >
                            已关联任务 #{item.linked_task_id}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '9px 10px', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            style={BTN_SECONDARY_STYLE}
                            onClick={() =>
                              isEditing
                                ? (setEditingId(null), setClosureDraft(null))
                                : openClosureEditor(item)
                            }
                          >
                            {isEditing ? '关闭编辑' : '措施闭环'}
                          </button>
                          <button
                            type="button"
                            disabled={
                              item.linked_task_id !== null ||
                              !item.recommended_action.trim() ||
                              convertingId === item.id
                            }
                            style={{
                              ...BTN_SECONDARY_STYLE,
                              opacity:
                                item.linked_task_id !== null || !item.recommended_action.trim()
                                  ? 0.55
                                  : 1,
                            }}
                            onClick={() => handleConvertClick(item)}
                          >
                            {item.linked_task_id !== null
                              ? `任务 #${item.linked_task_id}`
                              : convertingId === item.id
                                ? '派发中...'
                                : '转研发任务'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isPickingProject && (
                      <tr style={{ backgroundColor: SURFACE_MUTED, borderBottom: BORDER_SUBTLE }}>
                        <td colSpan={7} style={{ padding: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
                              转 WBS 任务前请选择真实研发项目：
                            </span>
                            {projectOptions.length > 0 ? (
                              <RdSelect
                                aria-label="转任务目标项目"
                                value={selectedConvertProject}
                                onValueChange={(nextValue) => setSelectedConvertProject(nextValue)}
                                style={{ ...INPUT_STYLE, width: 260 }}
                                options={[
                                  { value: '', label: '请选择研发项目' },
                                  ...projectOptions.map((p) => ({ value: String(p.id), label: `${p.name} (${p.work_item_id})` })),
                                ]}
                              />
                            ) : (
                              <input
                                aria-label="转任务目标项目"
                                placeholder="输入真实研发项目 ID 或 work_item_id"
                                value={selectedConvertProject}
                                onChange={(e) => setSelectedConvertProject(e.target.value)}
                                style={{ ...INPUT_STYLE, width: 240 }}
                              />
                            )}
                            <button
                              type="button"
                              disabled={!selectedConvertProject.trim() || convertingId === item.id}
                              style={BTN_PRIMARY_STYLE}
                              onClick={() => {
                                const raw = selectedConvertProject.trim();
                                const ref = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : raw;
                                void executeConvert(item, ref);
                              }}
                            >
                              确认派发至项目 WBS
                            </button>
                            <button
                              type="button"
                              style={BTN_SECONDARY_STYLE}
                              onClick={() => setProjectPromptId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                    {isEditing && closureDraft && (
                      <tr style={{ backgroundColor: SURFACE_MUTED, borderBottom: BORDER_SUBTLE }}>
                        <td colSpan={7} style={{ padding: 12 }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1.2fr auto', gap: 8, alignItems: 'end' }}>
                            <div>
                              <label style={LABEL_STYLE}>预防/整改措施</label>
                              <input
                                aria-label="行内措施内容"
                                value={closureDraft.recommended_action}
                                onChange={(e) =>
                                  setClosureDraft({ ...closureDraft, recommended_action: e.target.value })
                                }
                                style={INPUT_STYLE}
                              />
                            </div>
                            <div>
                              <label style={LABEL_STYLE}>措施后 S</label>
                              <input
                                type="number"
                                min={1}
                                max={10}
                                aria-label="措施后 S"
                                value={closureDraft.post_s}
                                onChange={(e) =>
                                  setClosureDraft({ ...closureDraft, post_s: e.target.value })
                                }
                                style={INPUT_STYLE}
                              />
                            </div>
                            <div>
                              <label style={LABEL_STYLE}>措施后 O</label>
                              <input
                                type="number"
                                min={1}
                                max={10}
                                aria-label="措施后 O"
                                value={closureDraft.post_o}
                                onChange={(e) =>
                                  setClosureDraft({ ...closureDraft, post_o: e.target.value })
                                }
                                style={INPUT_STYLE}
                              />
                            </div>
                            <div>
                              <label style={LABEL_STYLE}>措施后 D</label>
                              <input
                                type="number"
                                min={1}
                                max={10}
                                aria-label="措施后 D"
                                value={closureDraft.post_d}
                                onChange={(e) =>
                                  setClosureDraft({ ...closureDraft, post_d: e.target.value })
                                }
                                style={INPUT_STYLE}
                              />
                            </div>
                            <div>
                              <label style={LABEL_STYLE}>闭环状态</label>
                              <RdSelect
                                aria-label="行内闭环状态"
                                value={closureDraft.status}
                                onValueChange={(nextValue) => setClosureDraft({
                                    ...closureDraft,
                                    status: nextValue as DfmeaStatus,
                                  })}
                                style={INPUT_STYLE}
                                options={DFMEA_STATUSES.map((st) => ({ value: st, label: DFMEA_STATUS_LABELS[st] }))}
                              />
                            </div>
                            <button
                              type="button"
                              disabled={submitting}
                              style={BTN_PRIMARY_STYLE}
                              onClick={() => handleSaveClosure(item)}
                            >
                              保存闭环
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

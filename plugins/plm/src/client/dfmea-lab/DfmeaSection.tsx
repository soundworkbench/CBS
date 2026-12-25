import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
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
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  DFMEA_STATUS_DOT_COLOR,
  getRiskDotColor,
  INPUT_STYLE,
  LABEL_STYLE,
  StatusDot,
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

const LIST_ONLY_MODES = ['list'] as const;
const getDfmeaRowId = (item: DfmeaItemRecord) => String(item.id);

interface DfmeaCellCtx {
  projectById: Map<number, DfmeaProjectOption>;
  editingId: number | null;
  hasClosureDraft: boolean;
  convertingId: number | null;
  onToggleEdit: (item: DfmeaItemRecord, isEditing: boolean) => void;
  onConvert: (item: DfmeaItemRecord) => void;
}

const DfmeaCellContext = createContext<DfmeaCellCtx | null>(null);

function DfmeaCodeCell({ item }: { item: DfmeaItemRecord }) {
  const ctx = useContext(DfmeaCellContext);
  const riskColor = getRiskDotColor(item.rpn_initial, item.severity_s);
  const projMeta = item.project_id !== null ? ctx?.projectById.get(item.project_id) : undefined;
  return (
    <div
      ref={(el) => {
        const row = el?.closest<HTMLElement>('[role="row"][row-id]');
        if (row) row.dataset.testid = `dfmea-row-${item.id}`;
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: TEXT_PRIMARY }}>
        <StatusDot
          color={riskColor}
          title={item.is_high_risk ? '高危警报 (RPN≥100 或 S≥9)' : '常规风险'}
          testId={`dfmea-risk-dot-${item.id}`}
        />
        <span>{item.dfmea_code}</span>
      </div>
      <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{item.product_sap_code}</div>
      <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
        {item.project_id !== null
          ? `项目：${projMeta ? projMeta.name : `#${item.project_id}`}`
          : '未绑定研发项目'}
      </div>
    </div>
  );
}

function DfmeaActionsCell({ item }: { item: DfmeaItemRecord }) {
  const ctx = useContext(DfmeaCellContext);
  if (!ctx) return null;
  const isEditing = ctx.editingId === item.id && ctx.hasClosureDraft;
  const disabledConvert =
    item.linked_task_id !== null || !item.recommended_action.trim() || ctx.convertingId === item.id;
  return (
    <div style={{ display: 'inline-flex', gap: 6, whiteSpace: 'nowrap' }}>
      <button type="button" style={BTN_SECONDARY_STYLE} onClick={() => ctx.onToggleEdit(item, isEditing)}>
        {isEditing ? '关闭编辑' : '措施闭环'}
      </button>
      <button
        type="button"
        disabled={disabledConvert}
        style={{ ...BTN_SECONDARY_STYLE, opacity: item.linked_task_id !== null || !item.recommended_action.trim() ? 0.55 : 1 }}
        onClick={() => ctx.onConvert(item)}
      >
        {item.linked_task_id !== null
          ? `任务 #${item.linked_task_id}`
          : ctx.convertingId === item.id
            ? '派发中...'
            : '转研发任务'}
      </button>
    </div>
  );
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

  const pickingItem = useMemo(
    () => (projectPromptId === null ? null : rows.find((r) => r.id === projectPromptId) ?? null),
    [projectPromptId, rows],
  );
  const editingItem = useMemo(
    () => (editingId === null || closureDraft === null ? null : rows.find((r) => r.id === editingId) ?? null),
    [closureDraft, editingId, rows],
  );

  const cellCtx: DfmeaCellCtx = {
    projectById,
    editingId,
    hasClosureDraft: closureDraft !== null,
    convertingId,
    onToggleEdit: (item, isEditing) => {
      if (isEditing) {
        setEditingId(null);
        setClosureDraft(null);
      } else {
        openClosureEditor(item);
      }
    },
    onConvert: (item) => {
      void handleConvertClick(item);
    },
  };

  const collectionFilters = useMemo<readonly CollectionFilterDef<DfmeaItemRecord>[]>(
    () => [
      {
        key: 'subsystem',
        label: '子系统',
        pinned: true,
        options: DFMEA_SUBSYSTEMS.map((s) => ({ value: s, label: DFMEA_SUBSYSTEM_LABELS[s] })),
      },
      {
        key: 'status',
        label: '闭环状态',
        pinned: true,
        options: DFMEA_STATUSES.map((st) => ({ value: st, label: DFMEA_STATUS_LABELS[st] })),
      },
      {
        key: 'risk',
        label: '风险等级',
        pinned: true,
        options: [{ value: 'high', label: '仅看高危 (RPN≥100 或 S≥9)' }],
      },
    ],
    [],
  );

  const collectionFilterValues = useMemo<CollectionFilterValues>(
    () => ({
      ...(filter.subsystem && filter.subsystem !== 'ALL' ? { subsystem: [filter.subsystem] } : {}),
      ...(filter.status && filter.status !== 'ALL' ? { status: [filter.status] } : {}),
      ...(filter.high_risk_only ? { risk: ['high'] } : {}),
    }),
    [filter.high_risk_only, filter.status, filter.subsystem],
  );

  const handleCollectionFiltersChange = useCallback(
    (next: CollectionFilterValues) => {
      const subs = next.subsystem ?? [];
      const statuses = next.status ?? [];
      const highRiskOnly = (next.risk ?? []).includes('high');
      onFilterChange({
        subsystem: (subs[subs.length - 1] ?? 'ALL') as DfmeaSubsystem | 'ALL',
        status: (statuses[statuses.length - 1] ?? 'ALL') as DfmeaStatus | 'ALL',
        high_risk_only: highRiskOnly,
        page: 1,
      });
    },
    [onFilterChange],
  );

  const handleClearAllFilters = useCallback(() => {
    onFilterChange({ q: '', subsystem: 'ALL', status: 'ALL', high_risk_only: false, page: 1 });
  }, [onFilterChange]);

  const columns = useMemo<readonly CollectionColumnOption<DfmeaItemRecord>[]>(() => [
    {
      key: 'dfmea_code',
      label: '编号 / 产品 / 项目',
      primary: true,
      pinned: 'left',
      minWidth: 180,
      filter: 'text',
      filterValueGetter: (item) => `${item.dfmea_code} ${item.product_sap_code}`,
      render: (item) => <DfmeaCodeCell item={item} />,
    },
    {
      key: 'subsystem',
      label: '子系统',
      width: 112,
      minWidth: 96,
      filter: 'text',
      filterValueGetter: (item) => DFMEA_SUBSYSTEM_LABELS[item.subsystem] ?? item.subsystem,
      render: (item) => (
        <span style={{ color: TEXT_SECONDARY }}>
          {DFMEA_SUBSYSTEM_LABELS[item.subsystem] ?? item.subsystem}
        </span>
      ),
    },
    {
      key: 'failure_mode',
      label: '失效模式与起因',
      minWidth: 220,
      filter: 'text',
      filterValueGetter: (item) => `${item.failure_mode} ${item.failure_effect} ${item.failure_cause}`,
      render: (item) => (
        <div style={{ maxWidth: 260 }}>
          <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{item.failure_mode}</div>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>后果：{item.failure_effect}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>起因：{item.failure_cause}</div>
        </div>
      ),
    },
    {
      key: 'rpn_initial',
      label: '初始 RPN (S×O×D)',
      width: 148,
      minWidth: 132,
      filter: 'number',
      filterValueGetter: (item) => item.rpn_initial,
      render: (item) => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: item.is_high_risk ? 'var(--cs-danger-fg)' : TEXT_PRIMARY }}>
            RPN {item.rpn_initial}
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>
            S={item.severity_s} · O={item.occurrence_o} · D={item.detection_d}
          </div>
        </div>
      ),
    },
    {
      key: 'recommended_action',
      label: '预防措施与残余 RPN',
      minWidth: 200,
      filter: 'text',
      filterValueGetter: (item) => item.recommended_action || '',
      render: (item) => (
        <div style={{ maxWidth: 240 }}>
          <div style={{ color: TEXT_PRIMARY }}>
            {item.recommended_action || <span style={{ color: TEXT_MUTED }}>未填写措施</span>}
          </div>
          {item.rpn_residual !== null && (
            <div style={{ fontSize: 12, color: 'var(--cs-success-fg)', fontWeight: 600, marginTop: 3 }}>
              残余 RPN {item.rpn_residual}（{item.post_s}×{item.post_o}×{item.post_d}）
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      label: '状态 / 责任角色',
      width: 140,
      minWidth: 124,
      filter: 'text',
      filterValueGetter: (item) => `${DFMEA_STATUS_LABELS[item.status]} ${item.owner_name}`,
      render: (item) => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <StatusDot color={DFMEA_STATUS_DOT_COLOR[item.status]} />
            <span>{DFMEA_STATUS_LABELS[item.status]}</span>
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{item.owner_name}</div>
          {item.linked_task_id !== null && (
            <div
              data-testid={`dfmea-linked-task-${item.id}`}
              style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600, marginTop: 2 }}
            >
              已关联任务 #{item.linked_task_id}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      width: 196,
      minWidth: 176,
      render: (item) => <DfmeaActionsCell item={item} />,
    },
  ], []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {showCreate && (
        <DfmeaCreateForm
          projectOptions={projectOptions}
          submitting={submitting}
          onSubmit={handleCreate}
          onCancel={() => setShowCreate(false)}
        />
      )}

      <DfmeaCellContext.Provider value={cellCtx}>
        <CollectionView<DfmeaItemRecord>
          label="DFMEA 失效模式表"
          manual
          items={rows}
          getItemId={getDfmeaRowId}
          totalCount={rows.length}
          activeId={editingId !== null ? String(editingId) : projectPromptId !== null ? String(projectPromptId) : undefined}
          columns={columns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: 'DFMEA失效模式表.csv' }}
          searchable
          searchPlaceholder="搜索编号 / 产品料号 / 失效模式 / 措施..."
          search={filter.q ?? ''}
          onSearchChange={(q) => onFilterChange({ q, page: 1 })}
          filters={collectionFilters}
          filterValues={collectionFilterValues}
          onFilterValuesChange={handleCollectionFiltersChange}
          onClearAllFilters={handleClearAllFilters}
          actions={
            <button type="button" style={BTN_PRIMARY_STYLE} onClick={() => setShowCreate((prev) => !prev)}>
              {showCreate ? '收起表单' : '+ 新增 DFMEA 条目'}
            </button>
          }
          loading={loading && rows.length === 0}
          loadingMessage="正在加载 DFMEA 条目..."
          emptyTitle="暂无匹配的 DFMEA 风险条目"
        />
      </DfmeaCellContext.Provider>

      {pickingItem && (
        <div style={{ ...CARD_STYLE, backgroundColor: SURFACE_MUTED, padding: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
              {pickingItem.dfmea_code} · 转 WBS 任务前请选择真实研发项目：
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
              disabled={!selectedConvertProject.trim() || convertingId === pickingItem.id}
              style={BTN_PRIMARY_STYLE}
              onClick={() => {
                const raw = selectedConvertProject.trim();
                const ref = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : raw;
                void executeConvert(pickingItem, ref);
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
        </div>
      )}

      {editingItem && closureDraft && (
        <div style={{ ...CARD_STYLE, backgroundColor: SURFACE_MUTED, padding: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>{editingItem.dfmea_code} · 措施闭环编辑</div>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1.2fr auto', gap: 8, alignItems: 'end' }}>
            <div>
              <label style={LABEL_STYLE}>预防/整改措施</label>
              <input aria-label="行内措施内容" value={closureDraft.recommended_action} onChange={(e) => setClosureDraft({ ...closureDraft, recommended_action: e.target.value })} style={INPUT_STYLE} />
            </div>
            <div>
              <label style={LABEL_STYLE}>措施后 S</label>
              <input type="number" min={1} max={10} aria-label="措施后 S" value={closureDraft.post_s} onChange={(e) => setClosureDraft({ ...closureDraft, post_s: e.target.value })} style={INPUT_STYLE} />
            </div>
            <div>
              <label style={LABEL_STYLE}>措施后 O</label>
              <input type="number" min={1} max={10} aria-label="措施后 O" value={closureDraft.post_o} onChange={(e) => setClosureDraft({ ...closureDraft, post_o: e.target.value })} style={INPUT_STYLE} />
            </div>
            <div>
              <label style={LABEL_STYLE}>措施后 D</label>
              <input type="number" min={1} max={10} aria-label="措施后 D" value={closureDraft.post_d} onChange={(e) => setClosureDraft({ ...closureDraft, post_d: e.target.value })} style={INPUT_STYLE} />
            </div>
            <div>
              <label style={LABEL_STYLE}>闭环状态</label>
              <RdSelect aria-label="行内闭环状态" value={closureDraft.status} onValueChange={(nextValue) => setClosureDraft({ ...closureDraft, status: nextValue as DfmeaStatus })} style={INPUT_STYLE} options={DFMEA_STATUSES.map((st) => ({ value: st, label: DFMEA_STATUS_LABELS[st] }))} />
            </div>
            <button type="button" disabled={submitting} style={BTN_PRIMARY_STYLE} onClick={() => handleSaveClosure(editingItem)}>保存闭环</button>
          </div>
        </div>
      )}
    </div>
  );
};

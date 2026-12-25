import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import {
  EX_GUARD_STATUS_LABELS,
  EX_GUARD_TYPE_LABELS,
  SUBSTITUTE_AUDIT_ACTION_LABELS,
  SUBSTITUTE_STATUS_LABELS,
  type BomSubstituteRecord,
  type BomSubstitutesListResponse,
  type ExGuardLockRecord,
  type SubstituteAuditRecord,
} from '../../shared/bom-substitute/index';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { ExGuardLockBadge, SubstituteScopeBadge } from './BomSubstituteBadges';
import { BOM_SUB_TOKENS, MONO_CODE_STYLE, SMALL_BTN_STYLE } from './styles';

const LIST_ONLY_MODES = ['list'] as const;
const GRID_HEIGHT = 'max(360px, calc(100vh - 380px))';

const getSubRowId = (item: BomSubstituteRecord) => String(item.id);
const getLockRowId = (lock: ExGuardLockRecord) => String(lock.id);
const getAuditRowId = (audit: SubstituteAuditRecord) => String(audit.id);

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  return iso.length >= 10 ? iso.slice(0, 10) : iso;
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 19);
}

export interface SubstitutesTableProps {
  subData: BomSubstitutesListResponse | null;
  onToggleStatus: (row: BomSubstituteRecord) => void;
  onRemove: (row: BomSubstituteRecord) => void;
}

export const SubstitutesTable: React.FC<SubstitutesTableProps> = ({
  subData,
  onToggleStatus,
  onRemove,
}) => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const handlersRef = useRef({ onToggleStatus, onRemove });
  handlersRef.current = { onToggleStatus, onRemove };

  const items = useMemo(() => subData?.items ?? [], [subData]);
  const summaryByPrimary = useMemo(
    () => new Map((subData?.row_summaries ?? []).map((s) => [s.primary_sap_code, s])),
    [subData],
  );
  const summaryMapRef = useRef(summaryByPrimary);
  summaryMapRef.current = summaryByPrimary;

  const columns = useMemo<readonly CollectionColumnOption<BomSubstituteRecord>[]>(
    () => [
      {
        key: 'scope',
        label: '替代作用域',
        width: 176,
        minWidth: 144,
        filter: true,
        filterValueGetter: (item) => (item.scope === 'local_row' ? '局部替代' : '全局替代'),
        render: (item) => {
          const rowSummary = summaryMapRef.current.get(item.primary_sap_code);
          return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <SubstituteScopeBadge scope={item.scope} />
              {rowSummary?.ex_guard_locked ? (
                <ExGuardLockBadge compact reason={rowSummary.ex_guard_reason} />
              ) : null}
            </div>
          );
        },
      },
      {
        key: 'parent_sap_code',
        label: '整机/父件',
        width: 148,
        minWidth: 120,
        filter: true,
        filterValueGetter: (item) => item.parent_sap_code ?? '全库通用',
        render: (item) => <span style={MONO_CODE_STYLE}>{item.parent_sap_code ?? '全库通用'}</span>,
      },
      {
        key: 'primary_sap_code',
        label: '主料号',
        primary: true,
        width: 140,
        minWidth: 120,
        filter: true,
        render: (item) => (
          <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{item.primary_sap_code}</span>
        ),
      },
      {
        key: 'substitute_sap_code',
        label: '替代料号',
        width: 140,
        minWidth: 120,
        filter: true,
        render: (item) => <span style={MONO_CODE_STYLE}>{item.substitute_sap_code}</span>,
      },
      {
        key: 'priority',
        label: '优先级 / 比例',
        align: 'right',
        width: 124,
        minWidth: 104,
        render: (item) => (
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            P{item.priority} · ×{item.qty_ratio}
          </span>
        ),
      },
      {
        key: 'effective_window',
        label: '有效期 / ECR 特批',
        minWidth: 180,
        filter: true,
        filterValueGetter: (item) =>
          `${formatDateShort(item.effective_from)} ~ ${formatDateShort(item.effective_to)} ${item.approval_ecr_no ?? ''}`,
        render: (item) => (
          <div style={{ fontSize: 12, lineHeight: 1.4 }}>
            <div style={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatDateShort(item.effective_from)} ~ {formatDateShort(item.effective_to)}
            </div>
            {item.approval_ecr_no ? (
              <div style={{ color: BOM_SUB_TOKENS.brand, fontWeight: 500, marginTop: 2 }}>
                ECR: {item.approval_ecr_no}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 96,
        minWidth: 84,
        filter: true,
        filterValueGetter: (item) => SUBSTITUTE_STATUS_LABELS[item.status],
        render: (item) => (
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontSize: 12,
              background:
                item.status === 'active'
                  ? BOM_SUB_TOKENS.successBg
                  : BOM_SUB_TOKENS.surfaceActive,
              color:
                item.status === 'active'
                  ? BOM_SUB_TOKENS.success
                  : BOM_SUB_TOKENS.textSecondary,
              border: `1px solid ${item.status === 'active' ? BOM_SUB_TOKENS.successBorder : BOM_SUB_TOKENS.border}`,
            }}
          >
            {SUBSTITUTE_STATUS_LABELS[item.status]}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 148,
        minWidth: 136,
        render: (item) => (
          <div style={{ display: 'inline-flex', gap: 6 }}>
            <button
              type="button"
              onClick={() => handlersRef.current.onToggleStatus(item)}
              style={SMALL_BTN_STYLE}
            >
              {item.status === 'active' ? '暂停' : '启用'}
            </button>
            <button
              type="button"
              onClick={() => handlersRef.current.onRemove(item)}
              style={{ ...SMALL_BTN_STYLE, color: BOM_SUB_TOKENS.exRed }}
              aria-label={`移除替代料 ${item.substitute_sap_code}`}
            >
              <Trash2 size={12} />
              <span>移除</span>
            </button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <CollectionView<BomSubstituteRecord>
      label="替代料清单"
      manual
      items={items}
      getItemId={getSubRowId}
      totalCount={items.length}
      columns={columns}
      modes={LIST_ONLY_MODES}
      defaultDisplayMode="list"
      tableEngine="grid"
      density="compact"
      searchable={false}
      gridHeight={GRID_HEIGHT}
      emptyTitle="暂无符合条件的 BOM 替代料关系"
    />
  );
};

export interface ExGuardLocksTableProps {
  locks: ExGuardLockRecord[];
  onEditLock: (lock: ExGuardLockRecord) => void;
}

export const ExGuardLocksTable: React.FC<ExGuardLocksTableProps> = ({ locks, onEditLock }) => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const onEditLockRef = useRef(onEditLock);
  onEditLockRef.current = onEditLock;

  const items = useMemo(() => locks, [locks]);

  const columns = useMemo<readonly CollectionColumnOption<ExGuardLockRecord>[]>(
    () => [
      {
        key: 'part_sap_code',
        label: '受控关键件',
        primary: true,
        width: 144,
        minWidth: 120,
        filter: true,
        render: (lock) => (
          <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{lock.part_sap_code}</span>
        ),
      },
      {
        key: 'parent_sap_code',
        label: '适用整机范围',
        width: 156,
        minWidth: 128,
        filter: true,
        filterValueGetter: (lock) => lock.parent_sap_code ?? '全机型通用锁定',
        render: (lock) => (
          <span style={MONO_CODE_STYLE}>{lock.parent_sap_code ?? '全机型通用锁定'}</span>
        ),
      },
      {
        key: 'guard_type',
        label: '禁替保护类型',
        minWidth: 168,
        filter: true,
        filterValueGetter: (lock) => EX_GUARD_TYPE_LABELS[lock.guard_type],
        render: (lock) =>
          lock.status === 'locked' ? (
            <ExGuardLockBadge guardType={lock.guard_type} certNo={null} reason={lock.reason} />
          ) : (
            <span>{EX_GUARD_TYPE_LABELS[lock.guard_type]}</span>
          ),
      },
      {
        key: 'cert_no',
        label: '防爆/安规证书号',
        width: 160,
        minWidth: 130,
        filter: true,
        filterValueGetter: (lock) => lock.cert_no ?? '',
        render: (lock) => <span style={MONO_CODE_STYLE}>{lock.cert_no ?? '—'}</span>,
      },
      {
        key: 'allow_substitute_with_ecr',
        label: 'ECR 特批策略',
        minWidth: 180,
        filter: true,
        filterValueGetter: (lock) =>
          lock.allow_substitute_with_ecr ? '允许凭已批 ECR 特批' : '绝对禁替（禁止 ECR 覆盖）',
        render: (lock) => (
          <span style={{ fontSize: 12 }}>
            {lock.allow_substitute_with_ecr
              ? '允许凭已批 ECR 特批'
              : '绝对禁替（禁止 ECR 覆盖）'}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 96,
        minWidth: 84,
        filter: true,
        filterValueGetter: (lock) => EX_GUARD_STATUS_LABELS[lock.status],
        render: (lock) => (
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontSize: 12,
              background:
                lock.status === 'locked'
                  ? BOM_SUB_TOKENS.exRedBg
                  : BOM_SUB_TOKENS.surfaceActive,
              color:
                lock.status === 'locked'
                  ? BOM_SUB_TOKENS.exRed
                  : BOM_SUB_TOKENS.textSecondary,
              border: `1px solid ${lock.status === 'locked' ? BOM_SUB_TOKENS.exRedBorder : BOM_SUB_TOKENS.border}`,
            }}
          >
            {EX_GUARD_STATUS_LABELS[lock.status]}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 124,
        minWidth: 112,
        render: (lock) => (
          <button
            type="button"
            onClick={() => onEditLockRef.current(lock)}
            style={SMALL_BTN_STYLE}
          >
            <ShieldCheck size={12} />
            <span>调整/解锁</span>
          </button>
        ),
      },
    ],
    [],
  );

  return (
    <CollectionView<ExGuardLockRecord>
      label="防爆禁替锁定清单"
      manual
      items={items}
      getItemId={getLockRowId}
      totalCount={items.length}
      columns={columns}
      modes={LIST_ONLY_MODES}
      defaultDisplayMode="list"
      tableEngine="grid"
      density="compact"
      searchable={false}
      gridHeight={GRID_HEIGHT}
      emptyTitle="暂无防爆/安规禁替锁配置"
    />
  );
};

export interface SubstituteAuditsTableProps {
  audits: SubstituteAuditRecord[];
}

export const SubstituteAuditsTable: React.FC<SubstituteAuditsTableProps> = ({ audits }) => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const items = useMemo(() => audits, [audits]);

  const columns = useMemo<readonly CollectionColumnOption<SubstituteAuditRecord>[]>(
    () => [
      {
        key: 'created_at',
        label: '时间',
        width: 164,
        minWidth: 148,
        render: (audit) => (
          <span style={{ ...MONO_CODE_STYLE, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {formatDateTime(audit.created_at)}
          </span>
        ),
      },
      {
        key: 'action',
        label: '操作动作',
        width: 140,
        minWidth: 120,
        filter: true,
        filterValueGetter: (audit) => SUBSTITUTE_AUDIT_ACTION_LABELS[audit.action],
        render: (audit) => <span>{SUBSTITUTE_AUDIT_ACTION_LABELS[audit.action]}</span>,
      },
      {
        key: 'result',
        label: '结果',
        width: 96,
        minWidth: 84,
        filter: true,
        filterValueGetter: (audit) => (audit.result === 'blocked' ? '已拦截' : '已放行'),
        render: (audit) => (
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              background:
                audit.result === 'blocked'
                  ? BOM_SUB_TOKENS.exRedBg
                  : BOM_SUB_TOKENS.successBg,
              color:
                audit.result === 'blocked'
                  ? BOM_SUB_TOKENS.exRed
                  : BOM_SUB_TOKENS.success,
              border: `1px solid ${audit.result === 'blocked' ? BOM_SUB_TOKENS.exRedBorder : BOM_SUB_TOKENS.successBorder}`,
            }}
          >
            {audit.result === 'blocked' ? '已拦截' : '已放行'}
          </span>
        ),
      },
      {
        key: 'parts',
        label: '整机 / 主料 → 替代料',
        minWidth: 220,
        filter: true,
        filterValueGetter: (audit) =>
          `${audit.parent_sap_code ?? '全库'} / ${audit.primary_sap_code}${audit.substitute_sap_code ? ` → ${audit.substitute_sap_code}` : ''}`,
        render: (audit) => (
          <span style={MONO_CODE_STYLE}>
            <span>{audit.parent_sap_code ?? '全库'}</span>
            <span> / </span>
            <span>{audit.primary_sap_code}</span>
            {audit.substitute_sap_code ? <span> → {audit.substitute_sap_code}</span> : null}
          </span>
        ),
      },
      {
        key: 'block_reason',
        label: '拦截原因 / 说明',
        minWidth: 240,
        filter: true,
        filterValueGetter: (audit) => audit.block_reason ?? '',
        render: (audit) => <span style={{ fontSize: 12 }}>{audit.block_reason ?? '—'}</span>,
      },
      {
        key: 'actor_name',
        label: '操作人',
        width: 116,
        minWidth: 96,
        filter: true,
        render: (audit) => (
          <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{audit.actor_name}</span>
        ),
      },
    ],
    [],
  );

  return (
    <CollectionView<SubstituteAuditRecord>
      label="替代审计日志"
      manual
      items={items}
      getItemId={getAuditRowId}
      totalCount={items.length}
      columns={columns}
      modes={LIST_ONLY_MODES}
      defaultDisplayMode="list"
      tableEngine="grid"
      density="compact"
      searchable={false}
      gridHeight={GRID_HEIGHT}
      emptyTitle="暂无替代操作与防爆拦截审计记录"
    />
  );
};

import React from 'react';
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
import { ExGuardLockBadge, SubstituteScopeBadge } from './BomSubstituteBadges';
import { BOM_SUB_TOKENS, MONO_CODE_STYLE, SMALL_BTN_STYLE, TD_STYLE, TH_STYLE } from './styles';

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
}) => (
  <div style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th style={TH_STYLE}>替代作用域</th>
          <th style={TH_STYLE}>整机/父件</th>
          <th style={TH_STYLE}>主料号</th>
          <th style={TH_STYLE}>替代料号</th>
          <th style={TH_STYLE}>优先级 / 比例</th>
          <th style={TH_STYLE}>有效期 / ECR 特批</th>
          <th style={TH_STYLE}>状态</th>
          <th style={TH_STYLE}>操作</th>
        </tr>
      </thead>
      <tbody>
        {!subData || subData.items.length === 0 ? (
          <tr>
            <td
              colSpan={8}
              style={{
                ...TD_STYLE,
                textAlign: 'center',
                padding: 28,
                color: BOM_SUB_TOKENS.textSecondary,
              }}
            >
              暂无符合条件的 BOM 替代料关系
            </td>
          </tr>
        ) : (
          subData.items.map((item) => {
            const rowSummary = subData.row_summaries.find(
              (s) => s.primary_sap_code === item.primary_sap_code,
            );
            return (
              <tr key={item.id}>
                <td style={TD_STYLE}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <SubstituteScopeBadge scope={item.scope} />
                    {rowSummary?.ex_guard_locked ? (
                      <ExGuardLockBadge compact reason={rowSummary.ex_guard_reason} />
                    ) : null}
                  </div>
                </td>
                <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>
                  {item.parent_sap_code ?? '全库通用'}
                </td>
                <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE, fontWeight: 600 }}>
                  {item.primary_sap_code}
                </td>
                <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>{item.substitute_sap_code}</td>
                <td style={TD_STYLE}>
                  P{item.priority} · ×{item.qty_ratio}
                </td>
                <td style={{ ...TD_STYLE, fontSize: 12 }}>
                  <div>
                    {formatDateShort(item.effective_from)} ~ {formatDateShort(item.effective_to)}
                  </div>
                  {item.approval_ecr_no ? (
                    <div style={{ color: BOM_SUB_TOKENS.brand, fontWeight: 500, marginTop: 2 }}>
                      ECR: {item.approval_ecr_no}
                    </div>
                  ) : null}
                </td>
                <td style={TD_STYLE}>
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
                </td>
                <td style={TD_STYLE}>
                  <div style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => onToggleStatus(item)}
                      style={SMALL_BTN_STYLE}
                    >
                      {item.status === 'active' ? '暂停' : '启用'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(item)}
                      style={{ ...SMALL_BTN_STYLE, color: BOM_SUB_TOKENS.exRed }}
                      aria-label={`移除替代料 ${item.substitute_sap_code}`}
                    >
                      <Trash2 size={12} />
                      <span>移除</span>
                    </button>
                  </div>
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  </div>
);

export interface ExGuardLocksTableProps {
  locks: ExGuardLockRecord[];
  onEditLock: (lock: ExGuardLockRecord) => void;
}

export const ExGuardLocksTable: React.FC<ExGuardLocksTableProps> = ({ locks, onEditLock }) => (
  <div style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th style={TH_STYLE}>受控关键件</th>
          <th style={TH_STYLE}>适用整机范围</th>
          <th style={TH_STYLE}>禁替保护类型</th>
          <th style={TH_STYLE}>防爆/安规证书号</th>
          <th style={TH_STYLE}>ECR 特批策略</th>
          <th style={TH_STYLE}>状态</th>
          <th style={TH_STYLE}>操作</th>
        </tr>
      </thead>
      <tbody>
        {locks.length === 0 ? (
          <tr>
            <td
              colSpan={7}
              style={{
                ...TD_STYLE,
                textAlign: 'center',
                padding: 28,
                color: BOM_SUB_TOKENS.textSecondary,
              }}
            >
              暂无防爆/安规禁替锁配置
            </td>
          </tr>
        ) : (
          locks.map((lock) => (
            <tr key={lock.id}>
              <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE, fontWeight: 600 }}>
                {lock.part_sap_code}
              </td>
              <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>
                {lock.parent_sap_code ?? '全机型通用锁定'}
              </td>
              <td style={TD_STYLE}>
                {lock.status === 'locked' ? (
                  <ExGuardLockBadge
                    guardType={lock.guard_type}
                    certNo={null}
                    reason={lock.reason}
                  />
                ) : (
                  <span>{EX_GUARD_TYPE_LABELS[lock.guard_type]}</span>
                )}
              </td>
              <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>{lock.cert_no ?? '—'}</td>
              <td style={{ ...TD_STYLE, fontSize: 12 }}>
                {lock.allow_substitute_with_ecr
                  ? '允许凭已批 ECR 特批'
                  : '绝对禁替（禁止 ECR 覆盖）'}
              </td>
              <td style={TD_STYLE}>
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
              </td>
              <td style={TD_STYLE}>
                <button
                  type="button"
                  onClick={() => onEditLock(lock)}
                  style={SMALL_BTN_STYLE}
                >
                  <ShieldCheck size={12} />
                  <span>调整/解锁</span>
                </button>
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
);

export interface SubstituteAuditsTableProps {
  audits: SubstituteAuditRecord[];
}

export const SubstituteAuditsTable: React.FC<SubstituteAuditsTableProps> = ({ audits }) => (
  <div style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th style={TH_STYLE}>时间</th>
          <th style={TH_STYLE}>操作动作</th>
          <th style={TH_STYLE}>结果</th>
          <th style={TH_STYLE}>整机 / 主料 → 替代料</th>
          <th style={TH_STYLE}>拦截原因 / 说明</th>
          <th style={TH_STYLE}>操作人</th>
        </tr>
      </thead>
      <tbody>
        {audits.length === 0 ? (
          <tr>
            <td
              colSpan={6}
              style={{
                ...TD_STYLE,
                textAlign: 'center',
                padding: 28,
                color: BOM_SUB_TOKENS.textSecondary,
              }}
            >
              暂无替代操作与防爆拦截审计记录
            </td>
          </tr>
        ) : (
          audits.map((audit) => (
            <tr key={audit.id}>
              <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE, whiteSpace: 'nowrap' }}>
                {formatDateTime(audit.created_at)}
              </td>
              <td style={TD_STYLE}>{SUBSTITUTE_AUDIT_ACTION_LABELS[audit.action]}</td>
              <td style={TD_STYLE}>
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
              </td>
              <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>
                <span>{audit.parent_sap_code ?? '全库'}</span>
                <span> / </span>
                <span>{audit.primary_sap_code}</span>
                {audit.substitute_sap_code ? <span> → {audit.substitute_sap_code}</span> : null}
              </td>
              <td style={{ ...TD_STYLE, fontSize: 12, maxWidth: 320 }}>
                {audit.block_reason ?? '—'}
              </td>
              <td style={{ ...TD_STYLE, fontSize: 12, whiteSpace: 'nowrap' }}>
                {audit.actor_name}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
);

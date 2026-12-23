import React from 'react';
import { Lock, Settings } from 'lucide-react';
import {
  EX_GUARD_TYPE_LABELS,
  SUBSTITUTE_SCOPE_LABELS,
  type BomRowSubstituteSummary,
  type ExGuardType,
  type SubstituteScope,
} from '../../shared/bom-substitute/index';
import { BOM_SUB_TOKENS } from './styles';

const BASE_PILL_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '2px 8px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 500,
  lineHeight: 1.4,
  whiteSpace: 'nowrap',
};

export interface SubstituteScopeBadgeProps {
  scope: SubstituteScope;
  count?: number;
}

export const SubstituteScopeBadge: React.FC<SubstituteScopeBadgeProps> = ({ scope, count }) => {
  const isLocal = scope === 'local_row';
  const style: React.CSSProperties = isLocal
    ? {
        ...BASE_PILL_STYLE,
        color: BOM_SUB_TOKENS.localBlue,
        background: BOM_SUB_TOKENS.localBlueBg,
        border: `1px solid ${BOM_SUB_TOKENS.localBlueBorder}`,
      }
    : {
        ...BASE_PILL_STYLE,
        color: BOM_SUB_TOKENS.globalSlate,
        background: BOM_SUB_TOKENS.globalSlateBg,
        border: `1px solid ${BOM_SUB_TOKENS.globalSlateBorder}`,
      };

  return (
    <span
      data-testid={isLocal ? 'badge-local-substitute' : 'badge-global-substitute'}
      style={style}
      title={isLocal ? 'BOM 行级局部替代（仅生效于当前整机/组件）' : '全库全局替代（适用于全部非防爆机型）'}
    >
      <Settings size={12} strokeWidth={2.2} />
      <span>{SUBSTITUTE_SCOPE_LABELS[scope]}</span>
      {typeof count === 'number' && count > 0 ? <span>({count})</span> : null}
    </span>
  );
};

export interface ExGuardLockBadgeProps {
  guardType?: ExGuardType | null;
  certNo?: string | null;
  reason?: string | null;
  compact?: boolean;
}

export const ExGuardLockBadge: React.FC<ExGuardLockBadgeProps> = ({
  guardType,
  certNo,
  reason,
  compact = false,
}) => {
  const label = compact
    ? '防爆禁替'
    : guardType
      ? `防爆禁替 · ${EX_GUARD_TYPE_LABELS[guardType]}`
      : '防爆禁替';

  return (
    <span
      data-testid="badge-ex-guard-lock"
      title={reason ?? (certNo ? `证书号: ${certNo}` : '受控防爆/安规关键件禁替保护')}
      style={{
        ...BASE_PILL_STYLE,
        color: BOM_SUB_TOKENS.exRed,
        background: BOM_SUB_TOKENS.exRedBg,
        border: `1px solid ${BOM_SUB_TOKENS.exRedBorder}`,
      }}
    >
      <Lock size={12} strokeWidth={2.2} />
      <span>{label}</span>
      {!compact && certNo ? <span style={{ opacity: 0.85 }}>({certNo})</span> : null}
    </span>
  );
};

export interface BomSubstituteBadgeStripProps {
  summary: BomRowSubstituteSummary;
}

/**
 * Single-line Windchill-inspired badge strip for BOM rows:
 * - Blue gear: BOM row-level local substitute
 * - Gray gear: Global part substitute
 * - Red lock: Ex-proof / safety-critical substitution guard
 */
export const BomSubstituteBadgeStrip: React.FC<BomSubstituteBadgeStripProps> = ({ summary }) => {
  return (
    <span
      data-testid={`bom-row-badges-${summary.primary_sap_code}`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
    >
      {summary.ex_guard_locked ? (
        <ExGuardLockBadge
          guardType={summary.ex_guard_type}
          certNo={summary.ex_guard_cert_no}
          reason={summary.ex_guard_reason}
          compact
        />
      ) : null}
      {summary.local_count > 0 ? (
        <SubstituteScopeBadge scope="local_row" count={summary.local_count} />
      ) : null}
      {summary.global_count > 0 ? (
        <SubstituteScopeBadge scope="global_part" count={summary.global_count} />
      ) : null}
      {!summary.ex_guard_locked && summary.local_count === 0 && summary.global_count === 0 ? (
        <span style={{ fontSize: 12, color: BOM_SUB_TOKENS.textSecondary }}>无替代配置</span>
      ) : null}
    </span>
  );
};

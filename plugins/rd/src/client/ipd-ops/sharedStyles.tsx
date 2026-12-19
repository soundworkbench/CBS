import { Button, ConfirmDangerDialog, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { controlMetrics, tableHeader } from '../ui/WorkbenchDensity';
import { Overlay } from '../ui/Overlay';
import React from 'react';
import { Trash2, X } from 'lucide-react';

/**
 * SoundWorkbench neutral design tokens for IPD Ops views.
 * Strictly enforces uniform 1px neutral borders, 6px semantic status dots,
 * and theme brand accent ONLY on active states & primary action buttons.
 */
export const IPD_OPS_TOKENS = {
  brand: 'var(--primary)',
  brandHover: 'var(--primary)',
  borderSubtle: 'var(--border)',
  surface: 'var(--card)',
  surfaceMuted: 'var(--muted)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--muted-foreground)',
  danger: 'var(--destructive)',
  warning: 'var(--chart-5)',
  success: 'var(--chart-2)',
  info: 'var(--primary)',
  neutral: 'var(--muted-foreground)',
} as const;

export const NEUTRAL_BORDER = `1px solid ${IPD_OPS_TOKENS.borderSubtle}`;

export const CONTAINER_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  color: IPD_OPS_TOKENS.textPrimary,
  fontSize: 13,
  lineHeight: 1.5,
};

export const CARD_STYLE: React.CSSProperties = {
  background: IPD_OPS_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 'var(--radius)',
  boxShadow: 'var(--shadow-card)',
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 34,
  padding: '0 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: IPD_OPS_TOKENS.surface,
  color: IPD_OPS_TOKENS.textPrimary,
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: IPD_OPS_TOKENS.surface,
  color: IPD_OPS_TOKENS.textPrimary,
  fontSize: 13,
  lineHeight: 1.5,
  resize: 'vertical',
  boxSizing: 'border-box',
};

export const PRIMARY_BTN_STYLE: React.CSSProperties = {
  ...controlMetrics,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,

  padding: '0 14px',
  border: `1px solid ${IPD_OPS_TOKENS.brand}`,

  background: IPD_OPS_TOKENS.brand,
  color: 'var(--primary-foreground)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const SECONDARY_BTN_STYLE: React.CSSProperties = {
  ...controlMetrics,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,

  padding: '0 12px',
  border: NEUTRAL_BORDER,

  background: IPD_OPS_TOKENS.surface,
  color: IPD_OPS_TOKENS.textPrimary,
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const TH_STYLE: React.CSSProperties = {
  ...tableHeader,






  borderBottom: NEUTRAL_BORDER,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: NEUTRAL_BORDER,
  verticalAlign: 'middle',
};

export type SemanticTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';

const TONE_DOT_COLOR: Record<SemanticTone, string> = {
  danger: IPD_OPS_TOKENS.danger,
  warning: IPD_OPS_TOKENS.warning,
  success: IPD_OPS_TOKENS.success,
  info: IPD_OPS_TOKENS.info,
  neutral: IPD_OPS_TOKENS.neutral,
};

export function SemanticPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: SemanticTone;
}) {
  const variant = { success: 'ok', danger: 'danger', info: 'info', warning: 'warn', neutral: 'quiet' } as const;
  return <StatusPill tone={variant[tone]}>{label}</StatusPill>;
}

export function StatMetric({
  label,
  value,
}: {
  label: string;
  value: string | number;
  tone?: SemanticTone;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '10px 14px',
        ...CARD_STYLE,
        minWidth: 112,
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12,
          color: IPD_OPS_TOKENS.textSecondary,
        }}
      >
        {label}
      </span>
      <strong
        style={{
          fontSize: 18,
          fontWeight: 600,
          fontVariantNumeric: 'tabular-nums',
          color: IPD_OPS_TOKENS.textPrimary,
        }}
      >
        {value}
      </strong>
    </div>
  );
}

export function DeleteRecordButton({ kind, title, busy, onDelete }: {
  kind: '任务' | '风险' | '问题';
  title: string;
  busy: boolean;
  onDelete: () => void | Promise<void>;
}) {
  const [open, setOpen] = React.useState(false);
  const compact = kind === '风险';
  return <>
    <Button type="button" size={compact ? 'sm' : 'default'} variant={compact ? 'ghost' : 'outline'}
      disabled={busy} onClick={() => setOpen(true)}>
      {compact ? <><Trash2 size={14} aria-hidden /> 删除</> : '删除' + kind}
    </Button>
    <ConfirmDangerDialog open={open} onOpenChange={setOpen} loading={busy}
      title={'确认删除' + kind + '「' + title + '」？'}
      impactSummary={'删除后，列表将隐藏这 1 条' + kind + '。'}
      onConfirm={onDelete} />
  </>;
}

export function RightDrawer({
  open,
  title,
  subtitle,
  drawerKey,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  drawerKey: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <Overlay
      onRequestClose={onClose} protectChanges drawer dismissOnBackdrop
      aria-label={title}
      data-ipd-ops-drawer={drawerKey}
      style={{
        position: 'fixed',
        inset: 0,

        display: 'flex',
        justifyContent: 'flex-end',
        background: 'rgba(15, 23, 42, 0.28)',
      }}
    >
      <div
        style={{
          width: 'min(480px, 94vw)',
          height: '100%',
          background: IPD_OPS_TOKENS.surface,
          border: NEUTRAL_BORDER,
          boxShadow: '-8px 0 28px rgba(15, 23, 42, 0.08)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '16px 20px',
            borderBottom: NEUTRAL_BORDER,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: IPD_OPS_TOKENS.textPrimary }}>
              {title}
            </div>
            {subtitle ? (
              <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary, marginTop: 2 }}>
                {subtitle}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="关闭抽屉"
            onClick={dismissOverlayFromButton}
            style={{
              ...SECONDARY_BTN_STYLE,
              width: 32,
              height: 32,
              padding: 0,
            }}
          >
            <X size={15} />
          </button>
        </div>
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {children}
        </div>
      </div>
    </Overlay>
  );
}

import { Button, ConfirmDangerDialog, DetailDrawer, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { controlMetrics, tableHeader } from '../ui/WorkbenchDensity';
import React from 'react';
import { Trash2 } from 'lucide-react';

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

function drawerControlValue(element: Element): string {
  if (element.hasAttribute('data-rd-select-trigger')) return element.getAttribute('data-value') ?? '';
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox' || element.type === 'radio') return String(element.checked);
    return element.value;
  }
  if (element instanceof HTMLSelectElement) {
    return JSON.stringify(Array.from(element.selectedOptions, (option) => option.value));
  }
  if (element instanceof HTMLTextAreaElement) return element.value;
  return element.textContent ?? '';
}

function RightDrawerBridge({
  drawerKey,
  subtitle,
  onDirtyChange,
}: {
  drawerKey: string;
  subtitle?: string;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const markerRef = React.useRef<HTMLSpanElement | null>(null);

  React.useLayoutEffect(() => {
    const drawerEl = markerRef.current?.closest<HTMLElement>('[data-slot="detail-drawer"]');
    if (!drawerEl) return;
    drawerEl.setAttribute('data-ipd-ops-drawer', drawerKey);
    const initialValues = new WeakMap<Element, string>();
    const changedInputs = new Set<Element>();
    let changedUnknown = false;
    const selector = 'input, textarea, select, [data-rd-select-trigger], [contenteditable="true"]';
    const snapshot = () => {
      for (const input of drawerEl.querySelectorAll(selector)) {
        if (input.closest('[role="dialog"]') === drawerEl) {
          initialValues.set(input, drawerControlValue(input));
        }
      }
    };
    snapshot();
    onDirtyChange(false);
    const rememberControl = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      if (target.matches(selector) && !initialValues.has(target)) {
        initialValues.set(target, drawerControlValue(target));
      }
    };
    const markChanged = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[role="dialog"]') !== drawerEl) return;
      let source: Element = event.target;
      if (source instanceof HTMLSelectElement && source.getAttribute('aria-hidden') === 'true') {
        if (!event.bubbles) return;
        source = source.closest('.sw-select')?.querySelector('[data-rd-select-trigger]') ?? source;
      }
      const baseline = initialValues.get(source);
      if (baseline === undefined) changedUnknown = true;
      else if (baseline === drawerControlValue(source)) changedInputs.delete(source);
      else changedInputs.add(source);
      onDirtyChange(changedUnknown || changedInputs.size > 0);
    };
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target instanceof Element ? event.target : drawerEl.ownerDocument.activeElement;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      const expandedCombobox = target.closest('[role="combobox"][aria-expanded="true"]:not([data-state="open"])');
      if (expandedCombobox && drawerEl.contains(expandedCombobox)) {
        event.preventDefault();
      }
    };
    const win = drawerEl.ownerDocument.defaultView;
    win?.addEventListener('keydown', handleEscapeCapture, true);
    drawerEl.addEventListener('focusin', rememberControl, true);
    drawerEl.addEventListener('input', markChanged, true);
    drawerEl.addEventListener('change', markChanged, true);
    return () => {
      win?.removeEventListener('keydown', handleEscapeCapture, true);
      drawerEl.removeEventListener('focusin', rememberControl, true);
      drawerEl.removeEventListener('input', markChanged, true);
      drawerEl.removeEventListener('change', markChanged, true);
      onDirtyChange(false);
    };
  }, [drawerKey, subtitle, onDirtyChange]);

  return <span ref={markerRef} hidden aria-hidden="true" />;
}

export function RightDrawer({
  open,
  title,
  subtitle,
  drawerKey,
  headerAction,
  onExpandDetail,
  expandDetailLabel = '完整详情',
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  drawerKey: string;
  headerAction?: React.ReactNode;
  onExpandDetail?: () => void;
  expandDetailLabel?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [dirty, setDirty] = React.useState(false);

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      description={subtitle}
      onOpenFullDetail={onExpandDetail}
      fullDetailLabel={expandDetailLabel}
      headerExtra={headerAction}
      closeLabel="关闭抽屉"
      dirty={dirty}
    >
      {children}
      {open ? <RightDrawerBridge drawerKey={drawerKey} subtitle={subtitle} onDirtyChange={setDirty} /> : null}
    </DetailDrawer>
  );
}

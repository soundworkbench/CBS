/**
 * Scoped design tokens, reusable style objects, and accessible dialog stack/focus hook
 * for Native IPD Engine UI components.
 * Enforces SoundWorkbench 2.0 neutral surface tokens:
 *   - Uniform 1px solid var(--cs-border-subtle) borders on all cards/panels
 *   - Theme-aware background surfaces
 *   - Crisp 6px semantic status dots
 *   - Zero colored left accent stripes
 */

import { useEffect, type CSSProperties, type RefObject } from 'react';
import { OVERLAY_LAYER, useOverlay } from '../ui/overlayStack';

export const IPD_TOKENS = {
  brand: 'var(--cs-brand)',
  brandSoft: 'var(--cs-selected)',
  surface: 'var(--cs-surface)',
  surfaceSubtle: 'var(--cs-subtle)',
  border: 'var(--cs-border-subtle)',
  borderStrong: 'var(--cs-border)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-text)',
  textMuted: 'var(--cs-muted)',
  okDot: 'var(--cs-success-fg)',
  warnDot: 'var(--cs-warning-fg)',
  errDot: 'var(--cs-danger-fg)',
  neutralDot: 'var(--cs-muted)',
  okText: 'var(--cs-success-fg)',
  warnText: 'var(--cs-warning-fg)',
  errText: 'var(--cs-danger-fg)',
  radius: '4px',
} as const;

// ==================== Scoped Focus-Visible & Hover CSS ====================

const IPD_STYLE_TAG_ID = 'cry-ipd-engine-scoped-css';
const IPD_SCOPED_CSS = `
.cry-ipd-root button:focus-visible,
.cry-ipd-root input:focus-visible,
.cry-ipd-root select:focus-visible {
  outline: 2px solid var(--cs-brand);
  outline-offset: 1px;
}
.cry-ipd-root .cry-ipd-btn-secondary:hover:not(:disabled) {
  background-color: var(--cs-subtle);
  border-color: var(--cs-border);
}
.cry-ipd-root .cry-ipd-btn-primary:hover:not(:disabled) {
  filter: brightness(1.08);
}
`;

export function injectIpdScopedStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(IPD_STYLE_TAG_ID)) return;
  const style = document.createElement('style');
  style.id = IPD_STYLE_TAG_ID;
  style.textContent = IPD_SCOPED_CSS;
  document.head.appendChild(style);
}

export function useIpdDialogLayer(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  canClose?: () => boolean,
  protectChanges = false,
): void {
  useEffect(() => { injectIpdScopedStyles(); }, []);
  useOverlay(open, dialogRef, { requestClose: onClose, canClose, protectChanges });
}

// ==================== Shared Surface & Control Styles ====================

export const cardSurfaceStyle: CSSProperties = {
  backgroundColor: 'var(--cs-surface)',
  border: '1px solid var(--cs-border-subtle)',
  borderRadius: '4px',
};

export const subtleCardStyle: CSSProperties = {
  backgroundColor: 'var(--cs-subtle)',
  border: '1px solid var(--cs-border-subtle)',
  borderRadius: '4px',
};

export const sectionCardStyle: CSSProperties = {
  ...cardSurfaceStyle,
  padding: '10px 12px',
};

export const sectionHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  marginBottom: '8px',
};

export const sectionTitleStyle: CSSProperties = {
  fontSize: '12.5px',
  fontWeight: 600,
  color: IPD_TOKENS.textPrimary,
};

export const modalBackdropStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(18, 18, 28, 0.24)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: OVERLAY_LAYER,
  padding: '16px',
};

export const modalDialogStyle: CSSProperties = {
  ...cardSurfaceStyle,
  width: '680px',
  maxWidth: '94vw',
  maxHeight: '88vh',
  borderRadius: '6px',
  boxShadow: '0 8px 24px rgba(18, 18, 36, 0.12)',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
};

export const drawerBackdropStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(18, 18, 28, 0.14)',
  zIndex: OVERLAY_LAYER,
  display: 'flex',
  justifyContent: 'flex-end',
};

export const drawerPanelStyle: CSSProperties = {
  ...cardSurfaceStyle,
  borderRadius: 0,
  width: '512px',
  maxWidth: '94vw',
  height: '100%',
  boxShadow: '-12px 0 32px rgba(18, 18, 36, 0.10)',
  display: 'flex',
  flexDirection: 'column',
};

export const panelHeaderStyle: CSSProperties = {
  padding: '12px 16px',
  borderBottom: `1px solid ${IPD_TOKENS.border}`,
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: '12px',
};

export const panelBodyScrollStyle: CSSProperties = {
  flex: 1,
  overflowY: 'auto',
  padding: '12px 16px 20px',
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
};

export const footerBarStyle: CSSProperties = {
  padding: '12px 20px',
  borderTop: `1px solid ${IPD_TOKENS.border}`,
  backgroundColor: IPD_TOKENS.surfaceSubtle,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
};

export const twoColGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '9px 12px',
};

export const fieldGroupStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
};

export const fieldLabelStyle: CSSProperties = {
  fontSize: '11.5px',
  color: IPD_TOKENS.textMuted,
};

export const fieldControlStyle: CSSProperties = {
  height: '30px',
  width: '100%',
  padding: '0 8px',
  border: '1px solid var(--cs-border-subtle)',
  borderRadius: '4px',
  backgroundColor: 'var(--cs-surface)',
  fontSize: '12.5px',
  color: IPD_TOKENS.textPrimary,
  boxSizing: 'border-box',
};

export const primaryButtonStyle: CSSProperties = {
  height: '30px',
  padding: '0 12px',
  borderRadius: '4px',
  border: '1px solid var(--cs-brand)',
  backgroundColor: 'var(--cs-brand)',
  color: 'var(--cs-on-brand)',
  fontSize: '12.5px',
  fontWeight: 500,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  cursor: 'pointer',
};

export const secondaryButtonStyle: CSSProperties = {
  height: '30px',
  padding: '0 12px',
  borderRadius: '4px',
  border: '1px solid var(--cs-border-subtle)',
  backgroundColor: 'var(--cs-surface)',
  color: IPD_TOKENS.textPrimary,
  fontSize: '12.5px',
  fontWeight: 500,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  cursor: 'pointer',
};

export const compactButtonStyle: CSSProperties = {
  ...secondaryButtonStyle,
  height: '26px',
  padding: '0 9px',
  fontSize: '12px',
};

export const iconCloseButtonStyle: CSSProperties = {
  ...secondaryButtonStyle,
  width: '28px',
  height: '28px',
  padding: 0,
  border: 'none',
};

export const mutedPillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '5px',
  padding: '1px 7px',
  borderRadius: '3px',
  fontSize: '11px',
  fontWeight: 500,
  lineHeight: '18px',
  border: '1px solid var(--cs-border-subtle)',
  backgroundColor: 'var(--cs-surface)',
  color: IPD_TOKENS.textSecondary,
  whiteSpace: 'nowrap',
};

export const alertRowStyle: CSSProperties = {
  ...cardSurfaceStyle,
  padding: '8px 12px',
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '12px',
};

export function selectableCardStyle(selected: boolean): CSSProperties {
  return {
    ...cardSurfaceStyle,
    padding: '10px 12px',
    textAlign: 'left',
    cursor: 'pointer',
    borderColor: selected ? IPD_TOKENS.brand : IPD_TOKENS.border,
    boxShadow: selected ? 'inset 0 0 0 1px var(--cs-brand)' : 'none',
  };
}

export function statusDotStyle(color: string): CSSProperties {
  return {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: color,
    display: 'inline-block',
    flexShrink: 0,
  };
}

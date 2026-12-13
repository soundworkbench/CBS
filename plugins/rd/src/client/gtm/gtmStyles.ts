import { controlMetrics } from '../ui/WorkbenchDensity';
import type { CSSProperties } from 'react';

const brand = 'var(--cs-brand)';
const border = 'var(--cs-border-subtle)';
const surface = 'var(--cs-surface)';
const subtle = 'var(--cs-subtle)';
const text = 'var(--cs-text-heading)';
const muted = 'var(--cs-muted)';

const tones = {
  neutral: { color: muted, background: subtle, borderColor: border },
  accent: { color: brand, background: 'var(--cs-selected)', borderColor: 'var(--cs-border)' },
  success: { color: 'var(--cs-success-fg)', background: 'var(--cs-success-bg)', borderColor: 'var(--cs-border)' },
  warning: { color: 'var(--cs-warning-fg)', background: 'var(--cs-warning-bg)', borderColor: 'var(--cs-border)' },
  danger: { color: 'var(--cs-danger-fg)', background: 'var(--cs-danger-bg)', borderColor: 'var(--cs-border)' },
} as const;

export type GtmTone = keyof typeof tones;

const row = { display: 'flex', alignItems: 'center', gap: 8 } satisfies CSSProperties;
const wrap = { ...row, flexWrap: 'wrap' } satisfies CSSProperties;
const split = { ...wrap, justifyContent: 'space-between' } satisfies CSSProperties;
const stack = { display: 'flex', flexDirection: 'column', gap: 16 } satisfies CSSProperties;
const card = {
  minWidth: 0,
  padding: 16,
  border: `1px solid ${border}`,
  borderRadius: 12,
  background: surface,
  overflowWrap: 'anywhere',
} satisfies CSSProperties;
const metric = { ...card, padding: 12, borderRadius: 8, background: subtle } satisfies CSSProperties;
const control = {
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  padding: '6px 10px',
  border: `1px solid ${border}`,
  borderRadius: 7,
  background: surface,
  color: text,
  fontSize: 12,
  fontFamily: 'inherit',
} satisfies CSSProperties;
const small = { fontSize: 11, color: muted } satisfies CSSProperties;
const caption = { margin: 0, fontSize: 12, color: muted } satisfies CSSProperties;
const heading = { margin: 0, fontSize: 16, color: text, fontWeight: 650 } satisfies CSSProperties;
const number = { fontSize: 20, fontWeight: 700, color: brand, fontVariantNumeric: 'tabular-nums' } satisfies CSSProperties;
const icon = { width: 14, height: 14, flexShrink: 0 } satisfies CSSProperties;
const track = { height: 6, borderRadius: 8, background: border, overflow: 'hidden' } satisfies CSSProperties;

export function gtmGrid(minWidth: number): CSSProperties {
  return {
    display: 'grid',
    gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minWidth}px), 1fr))`,
    gap: 12,
  };
}

export function gtmButton(tone: GtmTone | 'primary' = 'neutral', disabled = false): CSSProperties {
  const palette = tone === 'primary'
    ? { color: 'var(--cs-on-brand)', background: brand, borderColor: brand }
    : tone === 'neutral' ? { color: text, background: surface, borderColor: border } : tones[tone];
  return {
    ...controlMetrics,
    ...row,
    ...palette,
    display: 'inline-flex',
    justifyContent: 'center',

    padding: '5px 10px',
    borderWidth: 1,
    borderStyle: 'solid',

    fontFamily: 'inherit',
    fontSize: 12,
    fontWeight: 600,
    opacity: disabled ? 0.55 : 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
  };
}

export function gtmChip(tone: GtmTone = 'neutral'): CSSProperties {
  return {
    ...row,
    ...tones[tone],
    display: 'inline-flex',
    gap: 4,
    padding: '2px 7px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: 6,
    fontSize: 11,
    fontWeight: 600,
  };
}

export function gtmNotice(tone: GtmTone): CSSProperties {
  return {
    ...row,
    ...tones[tone],
    padding: '8px 12px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: 8,
    fontSize: 12,
  };
}

export const gtmStyles = {
  root: { ...stack, color: text, fontSize: 13, lineHeight: 1.5 },
  stack,
  card,
  metric,
  row,
  wrap,
  split,
  topSplit: { ...split, alignItems: 'flex-start' },
  end: { display: 'flex', justifyContent: 'flex-end' },
  inline: { ...row, display: 'inline-flex', gap: 5 },
  inlineMuted: { ...row, display: 'inline-flex', gap: 5, color: muted },
  filterRow: { ...wrap, marginTop: 12 },
  tabBar: { ...wrap, marginTop: 16, paddingTop: 12, borderTop: `1px solid ${border}` },
  footer: { ...split, ...small, marginTop: 12, paddingTop: 10, borderTop: `1px solid ${border}` },
  control,
  search: { ...control, width: 224 },
  flexibleInput: { ...control, flex: 1 },
  textarea: { ...control, width: '100%', resize: 'vertical' },
  form: { ...metric, ...stack, gap: 12, marginTop: 16 },
  compact: { ...stack, gap: 5 },
  details: { ...stack, gap: 8, marginTop: 12 },
  fields: gtmGrid(150),
  commands: { ...wrap, ...caption },
  pageTitle: { ...heading, fontSize: 20 },
  panelTitle: { ...row, ...heading },
  itemTitle: { ...heading, fontSize: 14, marginTop: 6 },
  caption,
  small,
  smallSplit: { ...split, ...small },
  sectionLabel: { ...small, fontWeight: 700, letterSpacing: '0.025em', textTransform: 'uppercase' },
  fieldLabel: { ...small, fontWeight: 600 },
  terms: { ...caption, fontWeight: 600 },
  number,
  metricLabel: { ...caption, fontWeight: 600, marginTop: 4 },
  metricNumber: { ...number, marginTop: 4 },
  metricRow: { ...row, alignItems: 'baseline', marginTop: 4 },
  value: { ...caption, color: text, marginTop: 4 },
  brandText: { color: brand, fontWeight: 600 },
  dangerText: { ...small, color: tones.danger.color },
  successText: { ...small, color: tones.success.color },
  hint: { ...small, marginTop: 2 },
  summaryText: {
    ...caption, margin: '8px 0 0', display: '-webkit-box', WebkitLineClamp: 3,
    WebkitBoxOrient: 'vertical', overflow: 'hidden',
  },
  empty: { ...card, ...caption, padding: 32, textAlign: 'center' },
  icon,
  accentIcon: { ...icon, color: brand },
  successIcon: { ...icon, color: tones.success.color },
  dangerIcon: { ...icon, color: tones.danger.color },
  panelIcon: { ...icon, width: 16, height: 16, color: brand },
  alertIcon: { ...icon, width: 16, height: 16 },
  meta: { ...wrap, ...small, marginTop: 10 },
  pill: gtmChip(),
  code: { ...gtmChip(), fontFamily: 'ui-monospace, monospace' },
  roleChoice: { ...gtmChip(), background: surface, cursor: 'pointer' },
  track,
  thinTrack: { ...track, height: 4 },
  readinessTrack: { ...track, marginTop: 4 },
  fill: { height: '100%', borderRadius: 8, background: brand },
  baselineFill: { height: '100%', borderRadius: 8, background: 'var(--cs-muted)' },
  dot: { width: 8, height: 8, flexShrink: 0, borderRadius: '50%', background: brand },
  baselineDot: { width: 8, height: 8, flexShrink: 0, borderRadius: '50%', background: 'var(--cs-muted)' },
  scoreRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.5fr) 96px', alignItems: 'center', gap: 8, fontSize: 12 },
  score: { ...small, textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  truncate: { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' },
  flexItem: { minWidth: 0, flex: 1 },
  blockList: { ...stack, ...caption, gap: 4, margin: '6px 0 0', padding: 0, listStyle: 'none' },
  autoMargin: { marginInlineStart: 'auto' },
} satisfies Record<string, CSSProperties>;

import React from 'react';
import type {
  DrawingPackageStatus,
  SignoffDecision,
} from '../../shared/drawing-pkg/index.js';

export const BORDER_SUBTLE = '1px solid var(--border)';

export const STATUS_DOT_COLOR: Record<DrawingPackageStatus, string> = {
  draft: 'var(--muted-foreground)',
  in_signoff: 'var(--cs-warning-fg)',
  approved: 'var(--primary)',
  released: 'var(--cs-success-fg)',
  superseded: 'var(--muted-foreground)',
};

export const SIGNOFF_DOT_COLOR: Record<SignoffDecision, string> = {
  pending: 'var(--cs-warning-fg)',
  approved: 'var(--cs-success-fg)',
  rejected: 'var(--cs-danger-fg)',
};

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function StatusDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      data-status-dot="true"
      style={{
        display: 'inline-block',
        width: 6,
        height: 6,
        borderRadius: '50%',
        backgroundColor: color,
        flexShrink: 0,
      }}
    />
  );
}

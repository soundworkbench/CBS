import React from 'react';
import { ViewTabs } from '../ui/page';

export type ProductVersion = 'baseline' | 'owner' | 'changes';
export const changeLabels = { added: '新增', changed: '修改', removed: '移除' };

type VersionInfo = {
  version: ProductVersion; comparison: string;
  counts: { added: number; changed: number; removed: number; stale?: number };
};

export const versionOptions = (comparison: string) => [
  { value: 'baseline', label: '基线' },
  { value: 'owner', label: '负责人版本' },
  { value: 'changes', label: comparison },
] as const;

export function VersionSummary({ version, counts, comparison }: VersionInfo) {
  const total = counts.added + counts.changed + counts.removed;
  if (version === 'baseline') return total > 0 ?
    <p className="plan-version-notice">负责人已有自己的版本，共 {total} 处改动，切到「负责人版本」或「{comparison}」查看。</p> : null;
  return <p className="plan-muted">新增 {counts.added} · 修改 {counts.changed} · 移除 {counts.removed}
    {!!counts.stale && ' · 失效 ' + counts.stale}</p>;
}

export function VersionSwitcher({ version, onChange, counts, comparison, children }: React.PropsWithChildren<
  VersionInfo & { onChange(value: ProductVersion): void }
>) {
  return <ViewTabs label="版本" options={versionOptions(comparison)} value={version} onChange={onChange}>
    <VersionSummary version={version} counts={counts} comparison={comparison} />
    {children}
  </ViewTabs>;
}

export function Chevron({ open }: { open: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={open ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'} />
  </svg>;
}

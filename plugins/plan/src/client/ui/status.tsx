import React from 'react';
import { StatusPill, type StatusPillProps } from '@soundworkbench/workbench-kit';

const tones = new Map<string, StatusPillProps['tone']>([
  ['未掌握', 'danger'], ['需迭代', 'warn'], ['已成熟', 'ok'], ['规划方向', 'info'],
  ['待评价', 'quiet'], ['草稿', 'quiet'], ['已锁定发布', 'ok'], ['评审中', 'warn'],
  ['已确认', 'ok'], ['已填待确认', 'warn'], ['已预填', 'info'], ['已有数据', 'info'],
  ['预填', 'info'], ['通过', 'ok'], ['未通过', 'danger'], ['在售', 'ok'], ['规划', 'info'], ['规划中', 'info'],
]);

export function PlanningStatus({ value }: { value?: string | null }) {
  const label = value?.trim() || '—';
  const tone = tones.get(label) ?? (/^[—–-]$/.test(label) ? 'quiet' : label.startsWith('待') ? 'warn' : 'neutral');
  return <StatusPill tone={tone}>{label}</StatusPill>;
}

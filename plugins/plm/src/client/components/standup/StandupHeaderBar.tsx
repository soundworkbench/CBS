import React, { useEffect, useState } from 'react';
import { Button, Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { LayoutGrid, ListChecks, Maximize2, Plus, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { RdSelect } from '../../ui/RdSelect';
import type {
  StandupBoardData,
  StandupKpiFilter,
  StandupLayout,
  StandupMode,
} from './standupTypes';

export interface StandupHeaderBarProps {
  board: StandupBoardData;
  loading?: boolean;
  currentLineLabel: string;
  notice: string;
  projection: boolean;
  mode: StandupMode;
  layout: StandupLayout;
  kpiFilter: StandupKpiFilter;
  selectedPerson: string | null;
  batchBusy: boolean;
  totalItemCount: number;
  blockedHighCount: number;
  recent24hCount: number;
  focusedCount: number;
  collapsedCount: number;
  onChangeLine: (nextLine: string) => void;
  onRefresh: () => void;
  onToggleProjection: () => void;
  onOpenScope: () => void;
  onOpenQuickTask: () => void;
  onChangeKpiFilter: (next: StandupKpiFilter) => void;
  onChangeMode: (next: StandupMode) => void;
  onChangeLayout: (next: StandupLayout) => void;
  onBatchAction: (action: 'clean_closed_must_talk' | 'reset_today_passed') => void;
  onSelectPerson: (ownerName: string | null) => void;
  onSaveFocus: (items: string[], expectedLineCode?: string) => Promise<boolean>;
}

export function StandupHeaderBar({
  board,
  loading = false,
  currentLineLabel,
  notice,
  projection,
  mode,
  layout,
  kpiFilter,
  selectedPerson,
  batchBusy,
  totalItemCount,
  blockedHighCount,
  recent24hCount,
  focusedCount,
  collapsedCount,
  onChangeLine,
  onRefresh,
  onToggleProjection,
  onOpenScope,
  onOpenQuickTask,
  onChangeKpiFilter,
  onChangeMode,
  onChangeLayout,
  onBatchAction,
  onSelectPerson,
  onSaveFocus,
}: StandupHeaderBarProps) {
  const [editingFocus, setEditingFocus] = useState(false);
  const [editingLineCode, setEditingLineCode] = useState<string | null>(null);
  const [focusDraft, setFocusDraft] = useState<string[]>(['', '', '']);
  const [focusBusy, setFocusBusy] = useState(false);

  useEffect(() => {
    setEditingFocus(false);
    setEditingLineCode(null);
    setFocusDraft(['', '', '']);
  }, [board.lineCode]);

  function openFocusEditor() {
    if (loading) return;
    const items = board.settings.focusItems ?? [];
    setFocusDraft([items[0] ?? '', items[1] ?? '', items[2] ?? '']);
    setEditingLineCode(board.lineCode);
    setEditingFocus(true);
  }

  async function submitFocus() {
    if (focusBusy || loading || !editingLineCode || editingLineCode !== board.lineCode) return;
    setFocusBusy(true);
    try {
      const cleaned = focusDraft.map(s => s.trim()).filter(Boolean).slice(0, 3);
      const ok = await onSaveFocus(cleaned, editingLineCode);
      if (ok) {
        setEditingFocus(false);
        setEditingLineCode(null);
      }
    } finally {
      setFocusBusy(false);
    }
  }

  const kpiCards: Array<{ key: StandupKpiFilter; label: string; value: number; sub: string }> = [
    { key: 'pending', label: '早会待过', value: board.kpis.pending, sub: '需今日同步' },
    { key: 'passed', label: '今日已过', value: board.kpis.passed, sub: '次日零点重置' },
    { key: 'must_talk', label: '今日必聊', value: board.kpis.mustTalk, sub: '星标置顶' },
    { key: 'blocked_high', label: '阻塞高优', value: blockedHighCount, sub: '阻塞/逾期/高优' },
    { key: 'recent_24h', label: '近24h更新', value: recent24hCount, sub: `日期 ${board.today}` },
    { key: 'focused', label: '聚焦项目', value: focusedCount, sub: `已折叠 ${collapsedCount}` },
  ];

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <RdSelect
            aria-label="切换产品线"
            value={board.lineCode}
            onValueChange={next => {
              setEditingFocus(false);
              setEditingLineCode(null);
              setFocusDraft(['', '', '']);
              onChangeLine(next);
            }}
            options={board.productLines.map(l => ({
              value: l.code,
              label: `${l.label} (${l.projectCount})`,
            }))}
          />
          <Button type="button" size="sm" variant="ghost" onClick={onRefresh}>
            <RefreshCw size={14} aria-hidden="true" />
            刷新
          </Button>
          {notice && <StatusPill tone="ok">{notice}</StatusPill>}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Button
            type="button"
            size="sm"
            variant={projection ? 'default' : 'secondary'}
            onClick={onToggleProjection}
          >
            {projection ? <X size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
            {projection ? '退出投屏' : '投屏模式'}
          </Button>
          {board.capabilities.canManageStandup && (
            <Button type="button" size="sm" variant="secondary" onClick={onOpenScope}>
              <SlidersHorizontal size={14} aria-hidden="true" />
              纳管项目
            </Button>
          )}
          {board.capabilities.canWrite && (
            <Button type="button" size="sm" onClick={onOpenQuickTask}>
              <Plus size={14} aria-hidden="true" />
              记行动项
            </Button>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(136px, 1fr))', gap: 8 }}>
        {kpiCards.map(kpi => {
          const active = kpiFilter === kpi.key;
          return (
            <button
              key={kpi.key}
              type="button"
              data-standup-kpi={kpi.key}
              aria-pressed={active}
              onClick={() => onChangeKpiFilter(active ? 'all' : kpi.key)}
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 6,
                border: active ? '1px solid var(--primary)' : '1px solid var(--border)',
                background: active ? 'var(--muted)' : 'var(--card)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.label}</span>
              <strong style={{ fontSize: 20, fontVariantNumeric: 'tabular-nums', color: 'var(--foreground)' }}>
                {kpi.value}
              </strong>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.sub}</span>
            </button>
          );
        })}
      </div>

      <section
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 8,
          padding: '10px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
        data-standup-focus-card="true"
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>本周重点（{currentLineLabel}）</strong>
            <StatusPill tone="neutral">{board.settings.weekStart} 当周</StatusPill>
          </div>
          {board.capabilities.canManageStandup && !editingFocus && (
            <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={openFocusEditor}>
              编辑重点
            </Button>
          )}
        </div>

        {editingFocus ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {focusDraft.map((val, idx) => (
              <Input
                key={idx}
                aria-label={`本周重点 ${idx + 1}`}
                disabled={focusBusy || loading}
                maxLength={80}
                value={val}
                onChange={e => setFocusDraft(prev => prev.map((item, i) => i === idx ? e.target.value : item))}
                placeholder={`第 ${idx + 1} 条本周重点（最多 80 字）`}
              />
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={focusBusy}
                onClick={() => {
                  setEditingFocus(false);
                  setEditingLineCode(null);
                }}
              >
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={focusBusy || loading || editingLineCode !== board.lineCode}
                onClick={() => void submitFocus()}
              >
                {focusBusy ? '保存中…' : '保存重点'}
              </Button>
            </div>
          </div>
        ) : board.settings.focusItems.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 13 }}>
            {board.settings.focusItems.map((text, idx) => (
              <span key={idx} style={{ color: 'var(--foreground)' }}>
                {idx + 1}. {text}
              </span>
            ))}
          </div>
        ) : (
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>暂未设置本产线本周重点（可设置 1–3 条）</span>
        )}
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {([
            ['focus', '早会聚焦'],
            ['all', '全部明细'],
            ['must_talk', '只看必聊'],
          ] as const).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={mode === value ? 'default' : 'secondary'}
              aria-pressed={mode === value}
              onClick={() => onChangeMode(value)}
            >
              {label}
            </Button>
          ))}
          {kpiFilter !== 'all' && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChangeKpiFilter('all')}>
              清除指标筛选
            </Button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {board.capabilities.canWrite && (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={batchBusy}
                onClick={() => onBatchAction('clean_closed_must_talk')}
              >
                清理已关闭必聊
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={batchBusy}
                onClick={() => onBatchAction('reset_today_passed')}
              >
                重置今日已过
              </Button>
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant={layout === 'single' ? 'default' : 'secondary'}
            onClick={() => onChangeLayout('single')}
          >
            <ListChecks size={14} aria-hidden="true" />
            单栏全宽
          </Button>
          <Button
            type="button"
            size="sm"
            variant={layout === 'double' ? 'default' : 'secondary'}
            onClick={() => onChangeLayout('double')}
          >
            <LayoutGrid size={14} aria-hidden="true" />
            双栏紧凑
          </Button>
        </div>
      </div>

      {board.people.length > 0 && (
        <div
          style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}
          data-standup-people-bar="true"
          aria-label="按人点名"
        >
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)', marginRight: 4 }}>按人点名:</span>
          <StatusPill
            tone={selectedPerson === null ? 'brand' : 'neutral'}
            aria-pressed={selectedPerson === null}
            onClick={() => onSelectPerson(null)}
          >
            全部 ({totalItemCount})
          </StatusPill>
          {board.people.map(person => {
            const active = selectedPerson === person.ownerName;
            return (
              <StatusPill
                key={person.ownerName}
                tone={active ? 'brand' : person.overdue > 0 ? 'danger' : person.pending > 0 ? 'warn' : 'neutral'}
                aria-pressed={active}
                onClick={() => onSelectPerson(active ? null : person.ownerName)}
              >
                {person.ownerName} · 待过 {person.pending}
              </StatusPill>
            );
          })}
        </div>
      )}
    </>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Check, Star } from 'lucide-react';
import { injectScopedStyle } from '../../styles/injectStyles';
import {
  STANDUP_HEALTH_META,
  STANDUP_KIND_LABELS,
  sortStandupItems,
  standupItemKey,
  statusLabelForItem,
  statusToneForItem,
  type StandupItem,
  type StandupMode,
  type StandupProjectCardData,
} from './standupTypes';

const STANDUP_STYLE_ID = 'swb-rd-standup-styles';
const STANDUP_RESPONSIVE_CSS = `
.swb-standup-board {
  container-type: inline-size;
  container-name: standup-board;
  min-width: 0;
}
.swb-standup-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.swb-standup-grid--double {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@container standup-board (max-width: 760px) {
  .swb-standup-grid--double {
    grid-template-columns: minmax(0, 1fr);
  }
}
.swb-standup-card {
  container-type: inline-size;
  container-name: standup-card;
  min-width: 0;
}
.swb-standup-list-head,
.swb-standup-row {
  display: grid;
  grid-template-columns: 32px 32px 58px minmax(0, 1fr) 92px 76px 86px;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
}
.swb-standup-list-head {
  padding-top: 6px;
  padding-bottom: 6px;
  font-size: 12px;
  color: var(--muted-foreground);
  background: var(--background);
}
.swb-standup-row {
  font-size: 13px;
}
.swb-standup-row:last-child {
  border-bottom: none;
}
.swb-standup-cell-kind,
.swb-standup-cell-title,
.swb-standup-cell-status,
.swb-standup-cell-owner,
.swb-standup-cell-due {
  min-width: 0;
}
@container standup-card (max-width: 660px) {
  .swb-standup-list-head {
    display: none;
  }
  .swb-standup-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 8px;
    row-gap: 6px;
    padding: 10px 12px;
  }
  .swb-standup-cell-passed {
    order: 1;
    flex: 0 0 auto;
  }
  .swb-standup-cell-star {
    order: 2;
    flex: 0 0 auto;
  }
  .swb-standup-cell-title {
    order: 3;
    flex: 1 1 calc(100% - 72px);
    min-width: 0;
  }
  .swb-standup-cell-kind {
    order: 4;
    flex: 0 0 auto;
    margin-left: 64px;
  }
  .swb-standup-cell-status {
    order: 5;
    flex: 0 0 auto;
  }
  .swb-standup-cell-owner {
    order: 6;
    flex: 0 1 auto;
    max-width: 120px;
  }
  .swb-standup-cell-due {
    order: 7;
    flex: 0 0 auto;
    margin-left: auto;
  }
}
@container standup-card (max-width: 420px) {
  .swb-standup-cell-kind {
    margin-left: 0;
  }
}
`;

export function ensureStandupStyles(): void {
  injectScopedStyle(STANDUP_STYLE_ID, STANDUP_RESPONSIVE_CSS);
}

export interface StandupProjectCardProps {
  project: StandupProjectCardData;
  visibleItems: StandupItem[];
  mode: StandupMode;
  canWrite: boolean;
  selectedPerson: string | null;
  busyKeys: ReadonlySet<string>;
  onSelectPerson: (ownerName: string | null) => void;
  onTogglePassed: (item: StandupItem) => void;
  onToggleMustTalk: (item: StandupItem) => void;
  onOpenItem: (item: StandupItem) => void;
  onOpenProject?: (projectId: string) => void;
}

const CARD_STYLE: React.CSSProperties = {
  background: 'var(--card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
};

const HEADER_STYLE: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '10px 14px',
  borderBottom: '1px solid var(--border)',
  background: 'var(--muted)',
};

const STAGE_BAR_STYLE: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 6,
  padding: '8px 14px',
  borderBottom: '1px solid var(--border)',
  fontSize: 12,
};

function stageTone(status: string): 'ok' | 'info' | 'danger' | 'neutral' {
  if (status === 'finished' || status === 'done') return 'ok';
  if (status === 'blocked') return 'danger';
  if (status === 'in_progress' || status === 'active') return 'info';
  return 'neutral';
}

export function StandupProjectCard({
  project,
  visibleItems,
  mode,
  canWrite,
  selectedPerson,
  busyKeys,
  onSelectPerson,
  onTogglePassed,
  onToggleMustTalk,
  onOpenItem,
  onOpenProject,
}: StandupProjectCardProps) {
  useEffect(() => {
    ensureStandupStyles();
  }, []);
  const [showAllInCard, setShowAllInCard] = useState(false);
  const healthMeta = STANDUP_HEALTH_META[project.health];
  const passedCount = project.items.filter(i => i.passedToday).length;
  const totalCount = project.items.length;

  const owners = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of project.items) {
      map.set(item.ownerName, (map.get(item.ownerName) ?? 0) + 1);
    }
    return [...map.entries()].slice(0, 6);
  }, [project.items]);

  const sortedItems = useMemo(() => {
    const base = showAllInCard ? project.items : visibleItems;
    return sortStandupItems(base);
  }, [project.items, visibleItems, showAllInCard]);

  return (
    <section
      className="swb-standup-card"
      style={CARD_STYLE}
      data-standup-project={project.projectId}
      aria-label={project.projectName}
    >
      <div style={HEADER_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, minWidth: 0 }}>
          {onOpenProject ? (
            <button
              type="button"
              onClick={() => onOpenProject(project.projectId)}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                fontWeight: 600,
                fontSize: 'var(--sw-text-card-title)',
                color: 'var(--foreground)',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              {project.projectName}
            </button>
          ) : (
            <strong style={{ fontSize: 'var(--sw-text-card-title)', color: 'var(--foreground)' }}>{project.projectName}</strong>
          )}
          <span data-standup-health={project.health}>
            <StatusPill tone={healthMeta.tone}>{healthMeta.label}</StatusPill>
          </span>
          {project.managedStatus === 'pinned' && (
            <StatusPill tone="brand">手动置顶</StatusPill>
          )}
          {project.planCompletionRate != null && (
            <StatusPill tone="neutral">计划完成 {Math.round(project.planCompletionRate)}%</StatusPill>
          )}
          {project.focusReasons.slice(0, 3).map(reason => (
            <StatusPill key={reason} tone="warn">{reason}</StatusPill>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
            已过 {passedCount}/{totalCount}
          </span>
          {mode !== 'all' && project.items.length > visibleItems.length && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowAllInCard(prev => !prev)}
            >
              {showAllInCard ? '收起全量' : `看全量 (${project.items.length})`}
            </Button>
          )}
        </div>
      </div>

      <div style={STAGE_BAR_STYLE} data-standup-stage-bar="true">
        <span style={{ color: 'var(--muted-foreground)', fontWeight: 500, marginRight: 4 }}>
          同步自 IPD 流程
        </span>
        {project.stages.length > 0 ? (
          project.stages.map(stage => (
            <span key={stage.key} data-standup-stage={stage.key}>
              <StatusPill tone={stageTone(stage.status)}>
                {stage.stage} {stage.done}/{stage.total}
              </StatusPill>
            </span>
          ))
        ) : (
          <span style={{ color: 'var(--muted-foreground)' }}>暂无阶段节点</span>
        )}
        {owners.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--muted-foreground)' }}>对接人:</span>
            {owners.map(([ownerName, count]) => {
              const active = selectedPerson === ownerName;
              return (
                <StatusPill
                  key={ownerName}
                  tone={active ? 'brand' : 'neutral'}
                  aria-pressed={active}
                  onClick={() => onSelectPerson(active ? null : ownerName)}
                >
                  {ownerName} ({count})
                </StatusPill>
              );
            })}
          </div>
        )}
      </div>

      {sortedItems.length > 0 ? (
        <div role="list" aria-label={`${project.projectName} 事项列表`}>
          <div className="swb-standup-list-head" aria-hidden="true">
            <span>已过</span>
            <span>必聊</span>
            <span>类型</span>
            <span>事项名称</span>
            <span>状态</span>
            <span>责任人</span>
            <span>截止日</span>
          </div>
          {sortedItems.map(item => {
            const key = standupItemKey(item);
            const busy = busyKeys.has(key);
            return (
              <div
                key={key}
                role="listitem"
                className="swb-standup-row"
                data-standup-item={key}
                data-passed={item.passedToday ? 'true' : 'false'}
                data-must-talk={item.isMustTalk ? 'true' : 'false'}
                style={{
                  opacity: item.passedToday ? 0.58 : 1,
                  background: item.isMustTalk && !item.passedToday ? 'var(--muted)' : 'transparent',
                }}
              >
                <button
                  type="button"
                  className="swb-standup-cell-passed"
                  aria-label={item.passedToday ? `取消已过：${item.title}` : `标记已过：${item.title}`}
                  aria-pressed={item.passedToday}
                  disabled={!canWrite || busy}
                  onClick={() => onTogglePassed(item)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 4,
                    border: '1px solid var(--border)',
                    background: item.passedToday ? 'var(--primary)' : 'var(--background)',
                    color: item.passedToday ? 'var(--primary-foreground)' : 'var(--muted-foreground)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: canWrite ? 'pointer' : 'not-allowed',
                  }}
                >
                  {item.passedToday && <Check size={14} aria-hidden="true" />}
                </button>

                <button
                  type="button"
                  className="swb-standup-cell-star"
                  aria-label={item.isMustTalk ? `取消必聊：${item.title}` : `标为必聊：${item.title}`}
                  aria-pressed={item.isMustTalk}
                  disabled={!canWrite || busy}
                  onClick={() => onToggleMustTalk(item)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 4,
                    border: '1px solid var(--border)',
                    background: 'var(--background)',
                    color: item.isMustTalk ? 'var(--primary)' : 'var(--muted-foreground)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: canWrite ? 'pointer' : 'not-allowed',
                  }}
                >
                  <Star size={14} fill={item.isMustTalk ? 'currentColor' : 'none'} aria-hidden="true" />
                </button>

                <div className="swb-standup-cell-kind">
                  <StatusPill tone="neutral">{STANDUP_KIND_LABELS[item.entityType]}</StatusPill>
                </div>

                <button
                  type="button"
                  className="swb-standup-cell-title"
                  onClick={() => onOpenItem(item)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--foreground)',
                    textDecoration: item.passedToday ? 'line-through' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 6,
                    minWidth: 0,
                  }}
                >
                  <span style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{item.title}</span>
                  {item.focusReasons.map(reason => (
                    <StatusPill key={reason} tone={reason === '必聊' ? 'brand' : reason === '逾期' || reason === '阻塞' ? 'danger' : 'warn'}>
                      {reason}
                    </StatusPill>
                  ))}
                </button>

                <div className="swb-standup-cell-status">
                  <StatusPill tone={statusToneForItem(item)}>
                    {statusLabelForItem(item.entityType, item.status)}
                  </StatusPill>
                </div>

                <span
                  className="swb-standup-cell-owner"
                  style={{ color: 'var(--foreground)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {item.ownerName}
                </span>

                <span
                  className="swb-standup-cell-due"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    fontSize: 12,
                    color: item.overdue ? 'var(--destructive)' : 'var(--muted-foreground)',
                  }}
                >
                  {item.dueDate || '未排期'}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ padding: '12px 14px', fontSize: 13, color: 'var(--muted-foreground)' }}>
          当前筛选下暂无待过事项
        </div>
      )}
    </section>
  );
}

import React, { useState } from 'react';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight, Star } from 'lucide-react';
import {
  STANDUP_KIND_LABELS,
  standupItemKey,
  type StandupItem,
  type StandupKind,
  type StandupProjectCardData,
} from './standupTypes';

export interface StandupCollapsedBarProps {
  projects: StandupProjectCardData[];
  canWrite: boolean;
  busyKeys: ReadonlySet<string>;
  onToggleMustTalk: (item: StandupItem) => void;
  onOpenItem: (item: StandupItem) => void;
}

const KINDS: readonly StandupKind[] = ['issue', 'requirement', 'risk', 'task', 'review'];

export function StandupCollapsedProjectsBar({
  projects,
  canWrite,
  busyKeys,
  onToggleMustTalk,
  onOpenItem,
}: StandupCollapsedBarProps) {
  const [expanded, setExpanded] = useState(false);
  if (!projects.length) return null;

  return (
    <section
      style={{
        background: 'var(--card)',
        border: '1px solid var(--border)',
        borderRadius: 8,
        overflow: 'hidden',
      }}
      data-standup-collapsed-bar="true"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(prev => !prev)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 14px',
          background: 'var(--muted)',
          border: 'none',
          cursor: 'pointer',
          color: 'var(--foreground)',
          fontSize: 13,
          fontWeight: 500,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
          无异常项目已折叠（{projects.length} 个）
        </span>
        <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
          {expanded ? '收起明细' : '点击展开看分类明细，点星标可上浮进聚焦区'}
        </span>
      </button>

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}>
          {projects.map(project => {
            const counts = KINDS.map(kind => ({
              kind,
              label: STANDUP_KIND_LABELS[kind],
              count: project.items.filter(i => i.entityType === kind).length,
            }));
            return (
              <div
                key={project.projectId}
                data-collapsed-project={project.projectId}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>{project.projectName}</strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {counts.map(c => (
                      <StatusPill key={c.kind} tone="neutral">
                        {c.label} {c.count}
                      </StatusPill>
                    ))}
                  </div>
                </div>
                {project.items.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {project.items.map(item => {
                      const key = standupItemKey(item);
                      const busy = busyKeys.has(key);
                      return (
                        <div
                          key={key}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '28px 58px minmax(0, 1fr) 86px',
                            alignItems: 'center',
                            gap: 8,
                            padding: '4px 0',
                            fontSize: 12,
                          }}
                        >
                          <button
                            type="button"
                            aria-label={`上浮必聊：${item.title}`}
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
                            <Star size={13} fill={item.isMustTalk ? 'currentColor' : 'none'} aria-hidden="true" />
                          </button>
                          <StatusPill tone="neutral">{STANDUP_KIND_LABELS[item.entityType]}</StatusPill>
                          <button
                            type="button"
                            onClick={() => onOpenItem(item)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              textAlign: 'left',
                              color: 'var(--foreground)',
                              cursor: 'pointer',
                              minWidth: 0,
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {item.title}
                          </button>
                          <span style={{ color: 'var(--muted-foreground)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.ownerName}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>当前无未关闭事项</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

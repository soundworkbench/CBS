import React, { useState } from 'react';
import type { RdProject } from '../../../shared/types';
import { StandupBoard } from './StandupBoard';

export type ProjectMeetingTab = 'standup' | 'weekly';

export interface ProjectMeetingsShellProps {
  defaultTab?: ProjectMeetingTab;
  projects?: RdProject[];
  onOpenProject?: (projectId: string) => void;
  renderWeekly: () => React.ReactNode;
}

export function ProjectMeetingsShell({
  defaultTab = 'standup',
  projects,
  onOpenProject,
  renderWeekly,
}: ProjectMeetingsShellProps) {
  const [tab, setTab] = useState<ProjectMeetingTab>(defaultTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-project-meetings="true">
      <div
        role="tablist"
        aria-label="项目例会模式"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 20,
          borderBottom: '1px solid var(--border)',
        }}
      >
        {([
          ['standup', '产线早会'],
          ['weekly', '项目周会'],
        ] as const).map(([key, label]) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              data-meeting-tab={key}
              onClick={() => setTab(key)}
              style={{
                background: 'none',
                border: 'none',
                borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
                padding: '8px 2px',
                marginBottom: -1,
                fontSize: 'var(--sw-text-card-title)',
                fontWeight: active ? 600 : 400,
                color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                cursor: 'pointer',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'standup' ? (
        <StandupBoard projects={projects} onOpenProject={onOpenProject} />
      ) : (
        renderWeekly()
      )}
    </div>
  );
}

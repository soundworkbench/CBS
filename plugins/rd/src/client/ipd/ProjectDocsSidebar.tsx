import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Search, X } from 'lucide-react';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type {
  ProjectDocItemDto,
  ProjectDocsStageSummaryDto,
} from './ipdClientTypes.js';
import { resolveDocStatusPill } from './DeliverablePreviewBody.js';

export interface ProjectDocsTreeNavProps {
  stages: ReadonlyArray<ProjectDocsStageSummaryDto>;
  items: ReadonlyArray<ProjectDocItemDto>;
  searchQuery: string;
  onSearchChange: (next: string) => void;
  selectedStage: string;
  onSelectStage: (stageKey: string) => void;
  onlyUploaded: boolean;
  onToggleOnlyUploaded: () => void;
  selectedDocKey: string | null;
  onSelectDoc: (doc: ProjectDocItemDto) => void;
}

export function docItemKey(doc: Pick<ProjectDocItemDto, 'id' | 'nodeKey' | 'deliverableName'>): string {
  return doc.id != null ? `id:${doc.id}` : `${doc.nodeKey}::${doc.deliverableName}`;
}

export function ProjectDocsTreeNav({
  stages,
  items,
  searchQuery,
  onSearchChange,
  selectedStage,
  onSelectStage,
  onlyUploaded,
  onToggleOnlyUploaded,
  selectedDocKey,
  onSelectDoc,
}: ProjectDocsTreeNavProps) {
  const [collapsedStages, setCollapsedStages] = useState<Record<string, boolean>>({});
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});

  const groupedTree = useMemo(() => {
    const stageOrder: string[] = [];
    const stageMap = new Map<
      string,
      {
        stageKey: string;
        stageLabel: string;
        nodes: Array<{
          nodeKey: string;
          nodeCode: string;
          nodeName: string;
          docs: ProjectDocItemDto[];
        }>;
      }
    >();

    for (const item of items) {
      let stageGroup = stageMap.get(item.stageKey);
      if (!stageGroup) {
        stageGroup = { stageKey: item.stageKey, stageLabel: item.stageLabel, nodes: [] };
        stageMap.set(item.stageKey, stageGroup);
        stageOrder.push(item.stageKey);
      }
      let nodeGroup = stageGroup.nodes.find((n) => n.nodeKey === item.nodeKey);
      if (!nodeGroup) {
        nodeGroup = {
          nodeKey: item.nodeKey,
          nodeCode: item.nodeCode,
          nodeName: item.nodeName,
          docs: [],
        };
        stageGroup.nodes.push(nodeGroup);
      }
      nodeGroup.docs.push(item);
    }

    return stageOrder.map((k) => stageMap.get(k)!);
  }, [items]);

  const toggleStage = (stageKey: string) => {
    setCollapsedStages((prev) => ({ ...prev, [stageKey]: !prev[stageKey] }));
  };

  const toggleNode = (nodeKey: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  };

  return (
    <nav
      data-testid="project-docs-tree-nav"
      aria-label="项目文档目录"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '14px 12px',
        borderRight: '1px solid var(--border)',
        background: 'var(--card)',
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      {/* Search box */}
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <Search
          size={14}
          aria-hidden="true"
          style={{ position: 'absolute', left: 10, color: 'var(--muted-foreground)', pointerEvents: 'none' }}
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="搜索交付件或节点…"
          aria-label="搜索项目文档"
          data-testid="docs-search-input"
          style={{
            width: '100%',
            height: 32,
            padding: '0 28px 0 30px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--background)',
            color: 'var(--foreground)',
            fontSize: 12.5,
            boxSizing: 'border-box',
          }}
        />
        {searchQuery && (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => onSearchChange('')}
            style={{
              position: 'absolute',
              right: 6,
              border: 0,
              background: 'transparent',
              color: 'var(--muted-foreground)',
              cursor: 'pointer',
              padding: 2,
              display: 'inline-flex',
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Stage filter pills */}
      <div
        role="group"
        aria-label="阶段筛选"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}
      >
        <button
          type="button"
          data-docs-stage-pill="all"
          aria-pressed={selectedStage === ''}
          onClick={() => onSelectStage('')}
          style={{
            height: 24,
            padding: '0 9px',
            borderRadius: 999,
            border: '1px solid var(--border)',
            background: selectedStage === '' ? 'var(--primary)' : 'var(--muted)',
            color: selectedStage === '' ? 'var(--primary-foreground)' : 'var(--foreground)',
            fontSize: 11.5,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          全部
        </button>
        {stages.map((st) => {
          const active = selectedStage === st.stageKey;
          return (
            <button
              key={st.stageKey}
              type="button"
              data-docs-stage-pill={st.stageKey}
              aria-pressed={active}
              onClick={() => onSelectStage(st.stageKey)}
              style={{
                height: 24,
                padding: '0 9px',
                borderRadius: 999,
                border: '1px solid var(--border)',
                background: active ? 'var(--primary)' : 'var(--muted)',
                color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
                fontSize: 11.5,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {st.stageLabel} {st.uploadedCount}/{st.totalCount}
            </button>
          );
        })}
      </div>

      {/* Only uploaded toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 2px' }}>
        <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
          共 {items.length} 份交付件
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={onlyUploaded}
          data-testid="docs-only-uploaded-toggle"
          onClick={onToggleOnlyUploaded}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            border: '1px solid var(--border)',
            borderRadius: 999,
            padding: '3px 10px',
            background: onlyUploaded ? 'var(--accent)' : 'var(--background)',
            color: onlyUploaded ? 'var(--foreground)' : 'var(--muted-foreground)',
            fontSize: 11.5,
            fontWeight: onlyUploaded ? 600 : 500,
            cursor: 'pointer',
          }}
        >
          <span>仅看已上传</span>
          <span>{onlyUploaded ? '开' : '关'}</span>
        </button>
      </div>

      {/* Pure indentation + chevron expand tree (ZERO vertical connector lines) */}
      <div style={{ flex: '1 1 auto', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {groupedTree.length === 0 ? (
          <div style={{ padding: '20px 8px', textAlign: 'center', fontSize: 12.5, color: 'var(--muted-foreground)' }}>
            当前筛选条件下暂无匹配文档。
          </div>
        ) : (
          groupedTree.map((stage) => {
            const stageCollapsed = Boolean(collapsedStages[stage.stageKey]);
            return (
              <div key={stage.stageKey} data-docs-tree-stage={stage.stageKey}>
                <button
                  type="button"
                  aria-expanded={!stageCollapsed}
                  onClick={() => toggleStage(stage.stageKey)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 6px',
                    border: 0,
                    borderRadius: 'var(--radius-sm, 6px)',
                    background: 'transparent',
                    color: 'var(--foreground)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  {stageCollapsed ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                  <span style={{ flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {stage.stageLabel}
                  </span>
                </button>

                {!stageCollapsed &&
                  stage.nodes.map((node) => {
                    const nodeCollapsed = Boolean(collapsedNodes[node.nodeKey]);
                    return (
                      <div key={node.nodeKey} style={{ paddingLeft: 14 }}>
                        <button
                          type="button"
                          aria-expanded={!nodeCollapsed}
                          onClick={() => toggleNode(node.nodeKey)}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '5px 6px',
                            border: 0,
                            borderRadius: 'var(--radius-sm, 6px)',
                            background: 'transparent',
                            color: 'var(--muted-foreground)',
                            fontSize: 12,
                            fontWeight: 500,
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          {nodeCollapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {node.nodeCode ? `${node.nodeCode} ` : ''}{node.nodeName}
                          </span>
                        </button>

                        {!nodeCollapsed &&
                          node.docs.map((doc) => {
                            const key = docItemKey(doc);
                            const active = key === selectedDocKey;
                            const pill = resolveDocStatusPill(doc.status, doc.lastVerifiedStatus, doc.hasContent);
                            return (
                              <button
                                key={key}
                                type="button"
                                data-docs-tree-item={key}
                                aria-current={active ? 'true' : undefined}
                                onClick={() => onSelectDoc(doc)}
                                style={{
                                  width: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 6,
                                  padding: '6px 8px 6px 20px',
                                  border: 0,
                                  borderRadius: 'var(--radius-sm, 6px)',
                                  background: active ? 'var(--accent)' : 'transparent',
                                  color: active ? 'var(--foreground)' : 'var(--foreground)',
                                  fontWeight: active ? 600 : 400,
                                  fontSize: 12.5,
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                }}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                  <FileText size={12} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--muted-foreground)' }} />
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {doc.deliverableName}
                                  </span>
                                </span>
                                <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
                              </button>
                            );
                          })}
                      </div>
                    );
                  })}
              </div>
            );
          })
        )}
      </div>
    </nav>
  );
}

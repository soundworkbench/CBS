import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderTree,
  Layers,
  PanelLeftClose,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { CatalogNode, PlmPartsCatalogTree } from '../../shared/plm/parts-catalog';
import { formatCount } from './PlmBomPicker';

const SHORTCUT_DISPLAY_LABELS: Record<string, string> = {
  all: '全部物料',
  preferred_cbb: '优选 CBB',
  unclassified: '待清洗未归类',
};

const DEFAULT_SHORTCUTS: CatalogNode[] = [
  { key: 'all', label: '全部物料', count: 0 },
  { key: 'preferred_cbb', label: '优选 CBB', count: 0 },
  { key: 'unclassified', label: '待清洗未归类', count: 0 },
];

export interface PlmPartsCatalogTreeProps {
  tree: PlmPartsCatalogTree | null;
  treeCounts: Record<string, number>;
  selectedNodeKey: string;
  loading?: boolean;
  error?: string | null;
  onSelectNode: (nodeKey: string) => void;
  onCollapse: () => void;
  onRetry?: () => void;
}

function shortcutIcon(key: string) {
  if (key === 'preferred_cbb') return <Sparkles size={14} aria-hidden="true" />;
  if (key === 'unclassified') return <Wrench size={14} aria-hidden="true" />;
  return <Layers size={14} aria-hidden="true" />;
}

export function PlmPartsCatalogTreePanel({
  tree,
  treeCounts,
  selectedNodeKey,
  loading = false,
  error = null,
  onSelectNode,
  onCollapse,
  onRetry,
}: PlmPartsCatalogTreeProps) {
  const [filterText, setFilterText] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    electronics: true,
    mechanical: true,
  });

  const shortcuts = useMemo(() => {
    const raw = tree?.shortcuts?.length ? tree.shortcuts : DEFAULT_SHORTCUTS;
    return raw.map((node) => ({
      ...node,
      displayLabel: SHORTCUT_DISPLAY_LABELS[node.key] ?? node.label,
    }));
  }, [tree]);

  const normalizedFilter = filterText.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    const groups = tree?.groups ?? [];
    if (!normalizedFilter) return groups;
    return groups
      .map((group) => {
        const groupMatches =
          group.label.toLowerCase().includes(normalizedFilter) ||
          group.key.toLowerCase().includes(normalizedFilter);
        const matchingChildren = group.children.filter(
          (child) =>
            child.label.toLowerCase().includes(normalizedFilter) ||
            child.key.toLowerCase().includes(normalizedFilter),
        );
        if (!groupMatches && matchingChildren.length === 0) return null;
        return {
          ...group,
          children: groupMatches ? group.children : matchingChildren,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [tree, normalizedFilter]);

  const getCount = (node: CatalogNode): number => {
    if (Object.prototype.hasOwnProperty.call(treeCounts, node.key)) {
      return treeCounts[node.key] ?? 0;
    }
    return node.count ?? 0;
  };

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !(prev[groupKey] ?? false),
    }));
  };

  return (
    <nav
      className="plm-catalog-sidebar"
      aria-label="物料分类目录"
      data-plm-catalog-sidebar="true"
    >
      <div className="plm-catalog-sidebar-head">
        <span className="plm-catalog-sidebar-title">
          <FolderTree size={14} aria-hidden="true" />
          <span>分类目录</span>
        </span>
        <button
          type="button"
          className="plm-catalog-icon-btn"
          aria-label="收起分类目录"
          aria-expanded="true"
          title="收起分类目录"
          data-plm-catalog-collapse="true"
          onClick={onCollapse}
        >
          <PanelLeftClose size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="plm-catalog-shortcuts" role="group" aria-label="快捷分类入口">
        {shortcuts.map((node) => {
          const active = selectedNodeKey === node.key;
          const count = getCount(node);
          return (
            <button
              key={node.key}
              type="button"
              className={`plm-catalog-node plm-catalog-node--shortcut${active ? ' is-active' : ''}`}
              aria-current={active ? 'true' : undefined}
              data-plm-catalog-node={node.key}
              data-active={active ? 'true' : undefined}
              onClick={() => onSelectNode(node.key)}
            >
              <span className="plm-catalog-node-label">
                {shortcutIcon(node.key)}
                <span className="plm-catalog-node-text">{node.displayLabel}</span>
              </span>
              <span className="plm-catalog-node-count" data-plm-node-count={node.key}>
                {formatCount(count)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="plm-catalog-filter">
        <input
          type="text"
          className="plm-catalog-filter-input"
          aria-label="筛选分类目录"
          placeholder="快搜分类…"
          value={filterText}
          onChange={(event) => setFilterText(event.target.value)}
        />
      </div>

      <div className="plm-catalog-tree-scroll" role="tree" aria-label="SAP 与 IEC 分类树">
        {error && !tree ? (
          <div className="plm-catalog-tree-empty" role="alert">
            <span>{error}</span>
            {onRetry && (
              <button
                type="button"
                className="plm-catalog-retry-btn"
                onClick={onRetry}
              >
                重试
              </button>
            )}
          </div>
        ) : loading && !tree ? (
          <div className="plm-catalog-tree-empty" role="status">
            正在加载分类目录…
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="plm-catalog-tree-empty">
            {normalizedFilter ? '无匹配分类' : '暂无分类节点'}
          </div>
        ) : (
          visibleGroups.map((group) => {
            const hasChildren = group.children.length > 0;
            const isExpanded = Boolean(
              normalizedFilter ||
                expandedGroups[group.key] ||
                group.children.some((c) => c.key === selectedNodeKey),
            );
            const groupActive = selectedNodeKey === group.key;
            const groupCount = getCount(group);

            return (
              <div key={group.key} className="plm-catalog-group" role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined}>
                <div className={`plm-catalog-group-row${groupActive ? ' is-active' : ''}`}>
                  {hasChildren ? (
                    <button
                      type="button"
                      className="plm-catalog-chevron"
                      aria-label={isExpanded ? `收起${group.label}` : `展开${group.label}`}
                      aria-expanded={isExpanded}
                      onClick={() => toggleGroup(group.key)}
                    >
                      {isExpanded ? (
                        <ChevronDown size={13} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={13} aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <span className="plm-catalog-chevron-spacer" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    className="plm-catalog-node plm-catalog-node--group"
                    aria-current={groupActive ? 'true' : undefined}
                    data-plm-catalog-node={group.key}
                    data-active={groupActive ? 'true' : undefined}
                    onClick={() => onSelectNode(group.key)}
                  >
                    <span className="plm-catalog-node-text">{group.label}</span>
                    <span className="plm-catalog-node-count" data-plm-node-count={group.key}>
                      {formatCount(groupCount)}
                    </span>
                  </button>
                </div>

                {hasChildren && isExpanded && (
                  <div className="plm-catalog-children" role="group">
                    {group.children.map((child) => {
                      const childActive = selectedNodeKey === child.key;
                      const childCount = getCount(child);
                      return (
                        <button
                          key={child.key}
                          type="button"
                          role="treeitem"
                          className={`plm-catalog-node plm-catalog-node--child${childActive ? ' is-active' : ''}`}
                          aria-current={childActive ? 'true' : undefined}
                          data-plm-catalog-node={child.key}
                          data-active={childActive ? 'true' : undefined}
                          onClick={() => onSelectNode(child.key)}
                        >
                          <span className="plm-catalog-node-text">{child.label}</span>
                          <span className="plm-catalog-node-count" data-plm-node-count={child.key}>
                            {formatCount(childCount)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </nav>
  );
}

import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, Input } from '@soundworkbench/workbench-kit/patterns';
import { injectEbomTreeStyles } from '../styles/ebom-tree.theme';

injectEbomTreeStyles();

// Both sources supply rows in depth-first order. Search uses the current
// ancestor path, never the material code (which can repeat across branches).
export function selectTreeRows<T>(
  rows: T[], depth: (row: T) => number, collapsed: (row: T) => boolean, matches?: (row: T) => boolean,
): Array<{ entry: T; match?: boolean }> {
  if (!matches) {
    let hiddenLevel = Infinity;
    return rows.flatMap(entry => {
      const level = depth(entry);
      if (level > hiddenLevel) return [];
      hiddenLevel = collapsed(entry) ? level : Infinity;
      return [{ entry }];
    });
  }
  const ancestors: number[] = [];
  const included = new Set<number>();
  const hits = rows.map((entry, index) => {
    while (ancestors.length && depth(rows[ancestors.at(-1)!]!) >= depth(entry)) ancestors.pop();
    const hit = matches(entry);
    if (hit) {
      included.add(index);
      for (const parent of ancestors) included.add(parent);
    }
    ancestors.push(index);
    return hit;
  });
  return rows.flatMap((entry, i) => included.has(i) ? [{ entry, match: hits[i] }] : []);
}

export function EbomTreeTools({
  query,
  onChange,
  levels,
  onCollapse,
  onExpand,
  onExpandLevel,
  activeLevel = null,
  draft = false,
}: {
  query: string;
  onChange: (query: string) => void;
  levels: number;
  onCollapse?: () => void;
  onExpand?: () => void;
  onExpandLevel?: (level: 1 | 2) => void;
  activeLevel?: 'all' | 'collapsed' | 1 | 2 | null;
  draft?: boolean;
}) {
  const hasLevelControls = Boolean(onExpand || onCollapse || onExpandLevel);
  return <div className="rd-ebom-tools">
    <Input id={draft ? undefined : 'plmBomSearch'} type="search"
      aria-label={draft ? '筛选草稿 EBOM 节点' : '筛选当前 EBOM 节点'} placeholder="搜索料号或名称"
      value={query} onChange={e => onChange(e.target.value)} />
    {hasLevelControls && (
      <div className="rd-ebom-level-group" role="group" aria-label="BOM 层级展开控制" data-plm-level-controls="true">
        {onExpandLevel && (
          <Button
            size="sm"
            variant={activeLevel === 1 ? 'secondary' : 'outline'}
            data-plm-expand-level="1"
            aria-pressed={activeLevel === 1}
            onClick={() => onExpandLevel(1)}
          >
            1 级
          </Button>
        )}
        {onExpandLevel && (
          <Button
            size="sm"
            variant={activeLevel === 2 ? 'secondary' : 'outline'}
            data-plm-expand-level="2"
            aria-pressed={activeLevel === 2}
            onClick={() => onExpandLevel(2)}
          >
            2 级
          </Button>
        )}
        {onExpand && (
          <Button
            size="sm"
            variant={activeLevel === 'all' ? 'secondary' : 'outline'}
            data-plm-expand-level="all"
            aria-pressed={activeLevel === 'all'}
            onClick={onExpand}
          >
            全部展开
          </Button>
        )}
        {onCollapse && (
          <Button
            size="sm"
            variant={activeLevel === 'collapsed' ? 'secondary' : 'outline'}
            data-plm-expand-level="0"
            aria-pressed={activeLevel === 'collapsed'}
            onClick={onCollapse}
          >
            全部收起
          </Button>
        )}
      </div>
    )}
    <span className="text-xs text-muted-foreground">{levels} 层</span>
  </div>;
}

export function EbomLevel({ depth, label, sap, collapsed, onToggle }: {
  depth: number;
  label: string;
  sap?: string;
  collapsed: boolean;
  onToggle?: () => void;
}) {
  return <div className="rd-ebom-level">
    <span aria-hidden="true" className="rd-ebom-indent" style={{ width: depth * 16 }} />
    {onToggle ? <Button size="icon-sm" variant="ghost" data-plm-tree-toggle={sap}
      aria-label={sap ? (collapsed ? '展开子级' : '收起子级') : (collapsed ? '展开子项' : '折叠子项')}
      aria-expanded={!collapsed} onClick={event => { event.stopPropagation(); onToggle(); }}>
      {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
    </Button> : <span className="rd-ebom-leaf" />}
    {label}
  </div>;
}

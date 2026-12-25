import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Boxes,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileText,
  Layers,
  Package,
} from 'lucide-react';
import {
  CategoryTreeSidebar as BomCategoryTree,
  type CategoryTreeNode,
  type CategoryTreeShortcut,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type { DraftBomStatus } from '../../shared/draft-ebom/types';
import type {
  PlmBomCatalogFilter,
  PlmBomCatalogItem,
  PlmBomCatalogNode,
  PlmBomCatalogTree,
} from '../../shared/plm/bom-catalog';
import { canceled, errorText } from '../api/feedback';
import { fetchPlmBomCatalogTree } from './plmApi.js';
import { formatCount } from './PlmBomPicker.js';
import type { ClientPlmBomSelection } from './plmClientTypes.js';

const CATALOG_PAGE_SIZE = 20;
const NARROW_BREAKPOINT_PX = 1360;
const EXPANDED_WIDTH_PX = 220;

function readIsNarrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.innerWidth === 'number' && window.innerWidth > 0) {
    return window.innerWidth < NARROW_BREAKPOINT_PX;
  }
  return Boolean(window.matchMedia?.(`(max-width: ${NARROW_BREAKPOINT_PX - 1}px)`).matches);
}

function shortcutIcon(key: PlmBomCatalogTree['shortcuts'][number]['key']): React.ReactNode {
  if (key === 'finished') return <Package size={14} aria-hidden="true" />;
  if (key === 'pcba_semi') return <Cpu size={14} aria-hidden="true" />;
  if (key === 'drafts') return <FileText size={14} aria-hidden="true" />;
  return <Layers size={14} aria-hidden="true" />;
}

function shortcutTone(
  key: PlmBomCatalogTree['shortcuts'][number]['key'],
): CategoryTreeShortcut['tone'] {
  if (key === 'finished') return 'info';
  if (key === 'pcba_semi') return 'ok';
  if (key === 'drafts') return 'warn';
  return 'neutral';
}

const DRAFT_STATUS_LABELS: Record<DraftBomStatus, string> = {
  draft: '草稿编辑中',
  frozen: '已冻结基线',
  promoted_to_sap: '已转 SAP 正式',
};

function draftStatusTone(status: DraftBomStatus | null): 'ok' | 'info' | 'warn' {
  if (status === 'promoted_to_sap') return 'ok';
  if (status === 'frozen') return 'info';
  return 'warn';
}

function dedupeKeywords(entries: readonly (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of entries) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    result.push(trimmed);
  }
  return result;
}

function mapCatalogNode(
  node: PlmBomCatalogNode,
  showHitCounts: boolean,
  activeQuery: string,
): CategoryTreeNode {
  const children = node.children?.map((child) =>
    mapCatalogNode(child, showHitCounts, activeQuery),
  );
  const keepForQuery = showHitCounts && node.hitCount > 0 ? activeQuery : undefined;
  return {
    id: node.id,
    label: node.label,
    count: node.count,
    hitCount: showHitCounts ? node.hitCount : undefined,
    keywords: dedupeKeywords([node.id, ...(node.keywords ?? []), keepForQuery]),
    children: children && children.length > 0 ? children : undefined,
  };
}

export interface PlmBomCatalogPaneProps {
  apiClient?: APIClientLike | null;
  bomSelection: ClientPlmBomSelection;
  activeDraftBomId?: number | null;
  isDraftMode?: boolean;
  /** Automatically collapses the sidebar to yield width when 3D split view is open. */
  split3dOpen?: boolean;
  onSelectBom: (selection: ClientPlmBomSelection) => void;
  onSelectDraft: (item?: PlmBomCatalogItem) => void;
}

export function PlmBomCatalogPane({
  apiClient,
  bomSelection,
  activeDraftBomId = null,
  isDraftMode = false,
  split3dOpen = false,
  onSelectBom,
  onSelectDraft,
}: PlmBomCatalogPaneProps) {
  const [collapsed, setCollapsed] = useState<boolean>(
    () => split3dOpen || readIsNarrowViewport(),
  );
  const prevSplit3dRef = useRef<boolean>(split3dOpen);
  const preSplitCollapsedRef = useRef<boolean | null>(null);
  const [activeGroupKey, setActiveGroupKey] = useState<string>(
    isDraftMode ? 'shortcut:drafts' : 'all',
  );
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  const [catalog, setCatalog] = useState<PlmBomCatalogTree | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const treeWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (split3dOpen && !prevSplit3dRef.current) {
      preSplitCollapsedRef.current = collapsed;
      setCollapsed(true);
    } else if (!split3dOpen && prevSplit3dRef.current) {
      if (preSplitCollapsedRef.current === false && !readIsNarrowViewport()) {
        setCollapsed(false);
      }
      preSplitCollapsedRef.current = null;
    }
    prevSplit3dRef.current = split3dOpen;
  }, [split3dOpen, collapsed]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      if (readIsNarrowViewport()) {
        setCollapsed(true);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const ctrl = new AbortController();
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);

    const filter: PlmBomCatalogFilter = {
      page,
      pageSize: CATALOG_PAGE_SIZE,
    };
    if (activeGroupKey) {
      filter.groupKey = activeGroupKey;
    }
    if (debouncedQuery) {
      filter.q = debouncedQuery;
    }

    fetchPlmBomCatalogTree(filter, { client: apiClient, signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted || seq !== reqSeqRef.current) return;
        setCatalog(res ?? null);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || seq !== reqSeqRef.current || canceled(err)) return;
        setError(errorText(err, 'BOM 目录加载失败'));
      })
      .finally(() => {
        if (!ctrl.signal.aborted && seq === reqSeqRef.current) {
          setLoading(false);
        }
      });

    return () => ctrl.abort();
  }, [apiClient, activeGroupKey, debouncedQuery, page, retryNonce]);

  const showHitCounts = debouncedQuery.length > 0;

  const { shortcuts, treeNodes } = useMemo(() => {
    const rawShortcuts = Array.isArray(catalog?.shortcuts) ? catalog.shortcuts : [];
    const rawGroups = Array.isArray(catalog?.groups) ? catalog.groups : [];

    const mappedShortcuts: CategoryTreeShortcut[] = rawShortcuts.map((entry) => ({
      id: entry.id,
      label: entry.label,
      icon: shortcutIcon(entry.key),
      tone: shortcutTone(entry.key),
      count: entry.count,
      hitCount: showHitCounts ? entry.hitCount : undefined,
      keywords: dedupeKeywords([
        entry.id,
        entry.key,
        ...(entry.keywords ?? []),
        showHitCounts && entry.hitCount > 0 ? debouncedQuery : undefined,
      ]),
    }));

    const mappedNodes: CategoryTreeNode[] = rawGroups.map((group) =>
      mapCatalogNode(group, showHitCounts, debouncedQuery),
    );

    return { shortcuts: mappedShortcuts, treeNodes: mappedNodes };
  }, [catalog, debouncedQuery, showHitCounts]);

  const draftShortcutIds = useMemo(() => {
    const rawShortcuts = Array.isArray(catalog?.shortcuts) ? catalog.shortcuts : [];
    return rawShortcuts
      .filter((entry) => entry.key === 'drafts' || entry.id === 'shortcut:drafts')
      .map((entry) => entry.id);
  }, [catalog]);

  useLayoutEffect(() => {
    const root = treeWrapRef.current;
    if (!root) return;
    const rows = root.querySelectorAll<HTMLElement>('.sw-ct-shortcuts [role="treeitem"]');
    const idSet = new Set(draftShortcutIds);
    rows.forEach((row) => {
      if (row.dataset.id && idSet.has(row.dataset.id)) {
        row.setAttribute('data-plm-bom-draft', 'true');
      } else {
        row.removeAttribute('data-plm-bom-draft');
      }
    });
  }, [draftShortcutIds, shortcuts, collapsed]);

  const items = Array.isArray(catalog?.items) ? catalog.items : [];
  const total = typeof catalog?.total === 'number' ? catalog.total : items.length;
  const currentPage = typeof catalog?.page === 'number' ? catalog.page : page;
  const pageSize = typeof catalog?.pageSize === 'number' ? catalog.pageSize : CATALOG_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const isDraftGroupSelected =
    activeGroupKey === 'shortcut:drafts' ||
    activeGroupKey === 'drafts' ||
    activeGroupKey.startsWith('draft:');

  const handleTreeSelect = useCallback(
    (id: string | null) => {
      const nextId = id || 'all';
      setActiveGroupKey(nextId);
      setPage(1);
      if (nextId === 'shortcut:drafts' || nextId === 'drafts') {
        onSelectDraft();
        return;
      }
      if (nextId.startsWith('draft:')) {
        const draftId = Number(nextId.slice('draft:'.length));
        const matched = items.find((item) => item.isDraft && item.draftBomId === draftId);
        onSelectDraft(matched);
      }
    },
    [items, onSelectDraft],
  );

  const handleTreeSearchChange = useCallback((event: React.FormEvent<HTMLDivElement>) => {
    const target = event.target as HTMLInputElement | null;
    if (target?.tagName === 'INPUT' && target.type === 'search') {
      setSearchInput(target.value);
      setPage(1);
    }
  }, []);

  const handleTreeSearchClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element | null)?.closest('.sw-cv-clear')) {
      setSearchInput('');
      setPage(1);
    }
  }, []);

  const handleTreeSearchKeyDownCapture = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLInputElement | null;
      if (event.key === 'Escape' && target?.tagName === 'INPUT' && target.type === 'search') {
        setSearchInput('');
        setPage(1);
      }
    },
    [],
  );

  const handlePickItem = useCallback(
    (item: PlmBomCatalogItem) => {
      if (item.isDraft) {
        onSelectDraft(item);
        return;
      }
      const targetId = item.sapCode || item.productId || item.bomKey;
      onSelectBom({
        mode: 'sap',
        productId: targetId,
        material: item.sapCode || targetId,
        plant: item.plant ?? undefined,
        bomKey: item.bomKey,
        label: item.productName,
      });
    },
    [onSelectBom, onSelectDraft],
  );

  const isItemActive = useCallback(
    (item: PlmBomCatalogItem): boolean => {
      if (item.isDraft) {
        return Boolean(isDraftMode && activeDraftBomId != null && item.draftBomId === activeDraftBomId);
      }
      if (isDraftMode) return false;
      if (item.bomKey && bomSelection.bomKey) {
        return item.bomKey === bomSelection.bomKey;
      }
      const targetId = item.sapCode || item.productId;
      return Boolean(targetId && bomSelection.productId === targetId);
    },
    [activeDraftBomId, bomSelection.bomKey, bomSelection.productId, isDraftMode],
  );

  return (
    <aside
      className={`plm-bom-catalog-pane${collapsed ? ' plm-bom-catalog-pane--collapsed' : ''}`}
      style={{ width: collapsed ? 44 : EXPANDED_WIDTH_PX, flexShrink: 0 }}
      data-plm-bom-catalog="true"
      data-collapsed={collapsed ? 'true' : undefined}
      aria-label="工程 BOM 目录"
    >
      <div
        className="plm-bom-catalog-tree"
        ref={treeWrapRef}
        onChange={handleTreeSearchChange}
        onClick={handleTreeSearchClick}
        onKeyDownCapture={handleTreeSearchKeyDownCapture}
      >
        <BomCategoryTree
          title="BOM 目录"
          shortcuts={shortcuts}
          nodes={treeNodes}
          selectedId={activeGroupKey}
          onSelect={handleTreeSelect}
          allowDeselect={false}
          searchable
          searchPlaceholder="搜索 BOM 料号 / 名称 / 工厂…"
          showHitCounts={showHitCounts}
          defaultExpandedLevel={1}
          collapsible
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          width={EXPANDED_WIDTH_PX}
          loading={loading && !catalog}
          error={error}
          onRetry={() => setRetryNonce((n) => n + 1)}
          emptyMessage="暂无 BOM 目录"
        />
      </div>

      {!collapsed && (
        <div
          className="plm-bom-catalog-section"
          data-plm-bom-catalog-list="true"
        >
          <div className="plm-bom-catalog-header">
            <span className="plm-bom-catalog-header-title">
              <Boxes size={13} aria-hidden="true" />
              <span>BOM 父件清单</span>
            </span>
            <span className="plm-bom-catalog-header-count">{formatCount(total)} 份</span>
          </div>

          <div
            className="plm-bom-catalog-list"
            role="listbox"
            aria-label="BOM 父件清单"
          >
            {loading && items.length === 0 ? (
              <div className="plm-bom-catalog-state">
                正在加载 BOM 父件…
              </div>
            ) : error && items.length === 0 ? (
              <div className="plm-bom-catalog-state">
                <span>{error}</span>
                <Button size="sm" variant="outline" onClick={() => setRetryNonce((n) => n + 1)}>
                  重试
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="plm-bom-catalog-state">
                <span>
                  {debouncedQuery
                    ? `未找到匹配「${debouncedQuery}」的 BOM`
                    : isDraftGroupSelected
                      ? '暂无研发草稿 BOM'
                      : '当前分组暂无 BOM'}
                </span>
                {isDraftGroupSelected && !debouncedQuery && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-plm-open-draft-editor="true"
                    onClick={() => onSelectDraft()}
                  >
                    进入研发草稿编辑器
                  </Button>
                )}
              </div>
            ) : (
              items.map((item) => {
                const active = isItemActive(item);
                const code = item.sapCode || item.bomKey || item.productId;
                const plant = item.plant?.trim();
                const rev = item.baseRev?.trim();
                const showRev = Boolean(rev && rev !== '—' && rev !== '-');
                const statusLabel = item.isDraft
                  ? DRAFT_STATUS_LABELS[item.draftStatus ?? 'draft']
                  : null;
                return (
                  <button
                    key={item.bomKey || `${item.productId}-${item.plant ?? ''}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-plm-bom-item={code}
                    data-plm-bom-draft={item.isDraft ? 'true' : undefined}
                    data-state={active ? 'active' : 'inactive'}
                    className={`plm-bom-catalog-item${active ? ' plm-bom-catalog-item--active' : ''}`}
                    onClick={() => handlePickItem(item)}
                  >
                    <div className="plm-bom-catalog-item-head">
                      <span
                        className="plm-bom-catalog-title"
                        title={item.productName}
                      >
                        {item.productName}
                      </span>
                      {statusLabel && (
                        <StatusPill tone={draftStatusTone(item.draftStatus)}>
                          {statusLabel}
                        </StatusPill>
                      )}
                    </div>
                    <div className="plm-bom-catalog-meta">
                      <span className="plm-bom-catalog-code">{code}</span>
                      {plant && (
                        <>
                          {' '}
                          <span className="plm-bom-catalog-meta-item">工厂 {plant}</span>
                        </>
                      )}
                      {showRev && (
                        <>
                          {' '}
                          <span className="plm-bom-catalog-meta-item">v{rev}</span>
                        </>
                      )}
                      {' '}
                      <span className="plm-bom-catalog-meta-item">
                        {formatCount(typeof item.lineCount === 'number' ? item.lineCount : 0)} 行
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {totalPages > 1 && (
            <div
              className="plm-bom-catalog-pager"
              data-plm-bom-catalog-pager="true"
            >
              <span>
                {formatCount(currentPage)} / {formatCount(totalPages)}
              </span>
              <div className="plm-bom-catalog-pager-actions">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="上一页 BOM"
                  disabled={currentPage <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="下一页 BOM"
                  disabled={currentPage >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger, Button, CollectionView, DetailDrawer,
  EntityLink, Label, StatusPill, Textarea, toast,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues, type CollectionSortOption,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit';
import type { DirectoryEntry } from '../../shared/directory.js';
import { moduleRoutes } from '../presentation.js';
import { useCatalogDraft, type HubViewer } from '../lib/viewer.js';

type Props = {
  viewer: HubViewer | null;
  entries: DirectoryEntry[];
  stages?: Record<string, string>;
  selected: string | null;
  listPath: string;
  label: string;
  navigateHost?: (path: string) => void;
};

const UNSET_STAGE = '未设置';

function stageTone(stage: string): StatusPillProps['tone'] {
  if (stage === '已启用') return 'ok';
  if (stage === '试运行') return 'info';
  return 'neutral';
}

function isModuleDeepLink(path: string): boolean {
  return new URL(path, 'https://example.org').searchParams.has('module');
}

function isPlainClick(event: React.MouseEvent<HTMLElement>): boolean {
  return !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0;
}

export function Catalog({ viewer, entries, stages, selected, listPath, label, navigateHost }: Props) {
  const [draft, updateDraft] = useCatalogDraft(viewer);
  const [openId, setOpenId] = useState<string | null>(selected);

  useEffect(() => {
    setOpenId(selected);
  }, [selected]);

  const groups = useMemo(() => Array.from(new Set(entries.map(item => item.group))), [entries]);
  const hasMultipleGroups = groups.length >= 2;
  const routes = useMemo(() => moduleRoutes(viewer), [viewer]);

  const explicitStageOf = (item: DirectoryEntry) => {
    if (!stages || !Object.hasOwn(stages, item.id)) return undefined;
    const value = stages[item.id];
    return value && value !== UNSET_STAGE ? value : undefined;
  };
  const stageOf = (item: DirectoryEntry) => explicitStageOf(item) ?? UNSET_STAGE;
  const renderStage = (item: DirectoryEntry) => {
    const stage = explicitStageOf(item);
    if (!stage) return <span className="hub-stage-empty">{UNSET_STAGE}</span>;
    return <StatusPill tone={stageTone(stage)}>{stage}</StatusPill>;
  };

  const stageOptions = useMemo(() => {
    if (!stages) return [];
    const counts = new Map<string, number>();
    for (const item of entries) {
      const value = stageOf(item);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) => ({ value, label: value, count }));
  }, [entries, stages]);

  function openDetail(id: string) {
    setOpenId(id);
  }

  function closeDetail() {
    setOpenId(null);
    if (selected && navigateHost) navigateHost(listPath);
  }

  function updateNote(id: string, text: string) {
    updateDraft(latest => {
      const notes = { ...latest.notes };
      if (text) notes[id] = text;
      else delete notes[id];
      return { ...latest, notes };
    });
  }

  const filters = useMemo<CollectionFilterDef<DirectoryEntry>[]>(() => {
    const defs: CollectionFilterDef<DirectoryEntry>[] = [];
    if (stages) {
      defs.push({
        key: 'stage',
        label: '建设阶段',
        pinned: true,
        options: stageOptions,
        getValue: item => stageOf(item),
      });
    }
    if (hasMultipleGroups) {
      defs.push({
        key: 'group',
        label: '分组',
        pinned: true,
        options: groups.map(value => ({ value, label: value })),
        getValue: item => item.group,
      });
    }
    if (viewer) {
      defs.push({
        key: 'onlyDrafts',
        label: '仅看有草稿的模块',
        type: 'boolean',
        pinned: true,
        getValue: item => Object.hasOwn(draft.notes, item.id),
      });
    }
    return defs;
  }, [stages, stageOptions, hasMultipleGroups, groups, viewer, draft.notes]);

  const activeFilters = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    for (const def of filters) {
      const chosen = draft.filters[def.key];
      if (!chosen?.length) continue;
      if (def.options) {
        const valid = new Set(def.options.map(option => option.value));
        const kept = chosen.filter(value => valid.has(value));
        if (kept.length) next[def.key] = kept;
      } else {
        next[def.key] = chosen;
      }
    }
    return next;
  }, [filters, draft.filters]);

  const columns = useMemo<CollectionColumnOption<DirectoryEntry>[]>(() => {
    const list: CollectionColumnOption<DirectoryEntry>[] = [
      {
        key: 'name',
        label: '模块',
        primary: true,
        locked: true,
        render: item => {
          const route = routes.get(item.id);
          if (!route) {
            return (
              <button
                type="button"
                className="sw-cv-open"
                data-record-id={item.id}
                aria-haspopup="dialog"
                onClick={() => openDetail(item.id)}
              >
                {item.name}
              </button>
            );
          }
          const deepLink = isModuleDeepLink(route);
          return (
            <span className="hub-module-name">
              <EntityLink
                href={route}
                onClick={event => {
                  if (!isPlainClick(event)) return;
                  if (deepLink) {
                    event.preventDefault();
                    openDetail(item.id);
                    navigateHost?.(route);
                  } else if (navigateHost) {
                    event.preventDefault();
                    navigateHost(route);
                  }
                }}
              >
                {item.name}
              </EntityLink>
              {!deepLink && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${item.name}详情`}
                  onClick={() => openDetail(item.id)}
                >
                  详情
                </Button>
              )}
            </span>
          );
        },
      },
    ];
    if (hasMultipleGroups) {
      list.push({ key: 'group', label: '分组', render: item => item.group });
    }
    if (stages) {
      list.push({
        key: 'stage',
        label: '建设阶段',
        render: item => renderStage(item),
      });
    }
    if (viewer) {
      list.push({
        key: 'note',
        label: '备注草稿',
        defaultHidden: true,
        render: item => (
          <Button
            size="sm"
            variant="ghost"
            aria-label={item.name + '备注'}
            onClick={() => openDetail(item.id)}
          >
            {Object.hasOwn(draft.notes, item.id) ? '继续编辑' : '写备注'}
          </Button>
        ),
      });
    }
    return list;
  }, [routes, navigateHost, hasMultipleGroups, stages, viewer, draft.notes]);

  const sortOptions = useMemo<CollectionSortOption<DirectoryEntry>[]>(() => {
    const options: CollectionSortOption<DirectoryEntry>[] = [
      { key: 'name', label: '模块', getValue: item => item.name },
    ];
    if (hasMultipleGroups) options.push({ key: 'group', label: '分组', getValue: item => item.group });
    if (stages) {
      options.push({
        key: 'stage',
        label: '建设阶段',
        getValue: item => stageOf(item),
      });
    }
    return options;
  }, [hasMultipleGroups, stages]);

  const visibleColumns = useMemo(
    () =>
      columns
        .filter(column => {
          if (column.locked || column.primary) return true;
          return Object.hasOwn(draft.columnVisibility, column.key)
            ? draft.columnVisibility[column.key]
            : !column.defaultHidden;
        })
        .map(column => column.key),
    [columns, draft.columnVisibility],
  );

  const openIndex = openId ? entries.findIndex(item => item.id === openId) : -1;
  const openEntry = openIndex >= 0 ? entries[openIndex] : undefined;
  const openNote = openEntry && Object.hasOwn(draft.notes, openEntry.id) ? draft.notes[openEntry.id] : '';
  const openRoute = openEntry ? routes.get(openEntry.id) : undefined;
  const openFullRoute = openRoute && !isModuleDeepLink(openRoute) ? openRoute : undefined;

  return (
    <>
      <CollectionView<DirectoryEntry>
        label={label}
        items={entries}
        getItemId={item => item.id}
        searchable
        searchPlaceholder={stages ? '搜索模块、分组或阶段' : '搜索模块或分组'}
        getSearchText={item =>
          [item.id, item.name, item.group, stages ? stageOf(item) : ''].filter(Boolean).join(' ')
        }
        search={draft.query}
        onSearchChange={query => updateDraft(latest => ({ ...latest, query }))}
        filters={filters}
        filterValues={activeFilters}
        onFilterValuesChange={next =>
          updateDraft(latest => {
            const merged: Record<string, readonly string[]> = { ...latest.filters };
            for (const def of filters) {
              if (next[def.key]?.length) merged[def.key] = next[def.key]!;
              else delete merged[def.key];
            }
            return { ...latest, filters: merged };
          })
        }
        sortOptions={sortOptions}
        columns={columns}
        visibleColumns={visibleColumns}
        onVisibleColumnsChange={keys =>
          updateDraft(latest => {
            const next = { ...latest.columnVisibility };
            for (const column of columns) {
              if (!column.locked && !column.primary) next[column.key] = keys.includes(column.key);
            }
            return { ...latest, columnVisibility: next };
          })
        }
        emptyTitle={entries.length ? '没有匹配的模块' : '暂无模块'}
      />

      <DetailDrawer
        open={Boolean(openEntry)}
        onOpenChange={open => {
          if (!open) closeDetail();
        }}
        title={openEntry?.name ?? ''}
        description={openEntry ? (stages ? `${openEntry.group} · ${stageOf(openEntry)}` : openEntry.group) : undefined}
        code={openEntry?.id}
        status={openEntry && stages ? renderStage(openEntry) : undefined}
        recordKey={openEntry?.id}
        size="sm"
        fullDetailHref={openFullRoute}
        fullDetailLabel="进入模块"
        onOpenFullDetail={
          openFullRoute && navigateHost
            ? event => {
                if (!isPlainClick(event)) return;
                event.preventDefault();
                navigateHost(openFullRoute);
              }
            : undefined
        }
        onPrev={openIndex > 0 ? () => setOpenId(entries[openIndex - 1]!.id) : undefined}
        onNext={openIndex >= 0 && openIndex < entries.length - 1 ? () => setOpenId(entries[openIndex + 1]!.id) : undefined}
        position={openIndex >= 0 && entries.length > 1 ? { current: openIndex + 1, total: entries.length } : undefined}
        footer={
          viewer && openEntry ? (
            <>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={!openNote}>丢弃草稿</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>丢弃这条备注草稿？</AlertDialogTitle>
                  <AlertDialogDescription>丢弃后无法恢复。</AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        updateNote(openEntry.id, '');
                        closeDetail();
                        toast.success('已丢弃草稿');
                      }}
                    >
                      丢弃
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <Button onClick={closeDetail}>完成</Button>
            </>
          ) : undefined
        }
      >
        {openEntry && (
          <div className="hub-notes">
            {viewer ? (
              <>
                <Label htmlFor="hub-note-draft">备注草稿</Label>
                <p>草稿仅在本次登录期间保留，刷新网页或退出后清除。请勿填写个人信息。</p>
                <Textarea
                  id="hub-note-draft"
                  autoFocus
                  rows={7}
                  aria-label="备注草稿"
                  value={openNote}
                  onChange={event => updateNote(openEntry.id, event.target.value)}
                />
              </>
            ) : (
              <p>分组：{openEntry.group}{stages ? ` · 建设阶段：${stageOf(openEntry)}` : ''}</p>
            )}
          </div>
        )}
      </DetailDrawer>
    </>
  );
}

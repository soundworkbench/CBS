import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import React, { useEffect, useState } from 'react';
import { BookmarkPlus, Pin, Star, Trash2, X } from 'lucide-react';
import type {
  SavedViewDeleteResponse,
  SavedViewFilters,
  SavedViewRecord,
  SavedViewScope,
  SavedViewSortSpec,
  SavedViewUpsertInput,
} from '../../shared/power-ux/index';
import {
  deleteSavedViewApi,
  fetchSavedViews,
  upsertSavedViewApi,
} from './powerUxApi';

const BRAND = 'var(--cs-brand)';
const BORDER = '1px solid var(--cs-border-subtle)';
const SURFACE = 'var(--cs-surface)';
const SURFACE_MUTED = 'var(--cs-subtle)';
const TEXT_PRIMARY = 'var(--cs-text-heading)';
const TEXT_SECONDARY = 'var(--cs-muted)';

export interface SavedViewsBarProps {
  scope: SavedViewScope;
  currentFilters: SavedViewFilters;
  currentSort?: SavedViewSortSpec | null;
  activeViewId?: number | null;
  initialViews?: SavedViewRecord[];
  onFetchViews?: (scope: SavedViewScope) => Promise<SavedViewRecord[]>;
  onSaveView?: (input: SavedViewUpsertInput) => Promise<SavedViewRecord>;
  onDeleteView?: (id: number) => Promise<SavedViewDeleteResponse>;
  onApplyView: (view: SavedViewRecord | null) => void;
}

function sortViews(list: SavedViewRecord[]): SavedViewRecord[] {
  return [...list].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.id - a.id;
  });
}

export function SavedViewsBar({
  scope,
  currentFilters,
  currentSort = null,
  activeViewId = null,
  initialViews,
  onFetchViews,
  onSaveView,
  onDeleteView,
  onApplyView,
}: SavedViewsBarProps) {
  const [views, setViews] = useState<SavedViewRecord[]>(() =>
    initialViews ? sortViews(initialViews) : [],
  );
  const [savingFormOpen, setSavingFormOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [pinOnSave, setPinOnSave] = useState(true);
  const [defaultOnSave, setDefaultOnSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (initialViews) {
      setViews(sortViews(initialViews));
      setErrorMsg(null);
      return;
    }
    let cancelled = false;
    setViews([]);
    setErrorMsg(null);
    const load = async () => {
      try {
        const list = onFetchViews
          ? await onFetchViews(scope)
          : (await fetchSavedViews(scope)).items;
        if (!cancelled) setViews(sortViews(list));
      } catch (err: any) {
        if (!cancelled) setErrorMsg(errorText(err, '加载个人视图失败'));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [scope, initialViews, onFetchViews]);

  const commitUpsert = async (payload: SavedViewUpsertInput): Promise<SavedViewRecord | null> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const saved = onSaveView
        ? await onSaveView(payload)
        : await upsertSavedViewApi(payload);
      setViews((prev) => {
        const nextList = prev
          .map((item) => {
            if (item.id === saved.id) return saved;
            if (saved.isDefault && item.isDefault) {
              return { ...item, isDefault: false };
            }
            return item;
          })
          .filter((item) => item.id !== saved.id);
        return sortViews([...nextList, saved]);
      });
      return saved;
    } catch (err: any) {
      setErrorMsg(errorText(err, '保存个人视图失败'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = viewName.trim();
    if (!trimmed) {
      setErrorMsg('请输入视图名称');
      return;
    }
    const saved = await commitUpsert({
      scope,
      name: trimmed,
      filters: currentFilters,
      sort: currentSort,
      isPinned: pinOnSave,
      isDefault: defaultOnSave,
    });
    if (saved) {
      setViewName('');
      setDefaultOnSave(false);
      setSavingFormOpen(false);
      onApplyView(saved);
    }
  };

  const handleTogglePin = async (view: SavedViewRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    await commitUpsert({
      id: view.id,
      scope: view.scope,
      name: view.name,
      filters: view.filters,
      sort: view.sort,
      isPinned: !view.isPinned,
      isDefault: view.isDefault,
      lockVersion: view.lockVersion,
    });
  };

  const handleToggleDefault = async (view: SavedViewRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    await commitUpsert({
      id: view.id,
      scope: view.scope,
      name: view.name,
      filters: view.filters,
      sort: view.sort,
      isPinned: view.isPinned,
      isDefault: !view.isDefault,
      lockVersion: view.lockVersion,
    });
  };

  const handleDelete = async (view: SavedViewRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusy(true);
    setErrorMsg(null);
    try {
      if (onDeleteView) {
        await onDeleteView(view.id);
      } else {
        await deleteSavedViewApi(view.id);
      }
      setViews((prev) => prev.filter((item) => item.id !== view.id));
      if (activeViewId === view.id) {
        onApplyView(null);
      }
    } catch (err: any) {
      setErrorMsg(errorText(err, '删除个人视图失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="saved-views-bar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '8px 10px',
        border: BORDER,
        borderRadius: 10,
        background: SURFACE,
        fontSize: 12,
        color: TEXT_PRIMARY,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <button
          type="button"
          data-testid="saved-view-all-btn"
          aria-pressed={activeViewId === null}
          onClick={() => onApplyView(null)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 28,
            padding: '0 10px',
            border: activeViewId === null ? `1px solid ${BRAND}` : BORDER,
            borderRadius: 999,
            background: activeViewId === null ? BRAND : SURFACE_MUTED,
            color: activeViewId === null ? 'var(--cs-on-brand)' : TEXT_PRIMARY,
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          <span>全部</span>
        </button>

        {views.map((view) => {
          const isActive = activeViewId === view.id;
          return (
            <div
              key={view.id}
              data-testid={`saved-view-chip-${view.id}`}
              data-active={isActive ? 'true' : 'false'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 28,
                padding: '0 6px 0 10px',
                border: isActive ? `1px solid ${BRAND}` : BORDER,
                borderRadius: 999,
                background: isActive ? 'var(--cs-selected)' : SURFACE,
              }}
            >
              <button
                type="button"
                data-testid={`saved-view-select-${view.id}`}
                onClick={() => onApplyView(view)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  color: isActive ? BRAND : TEXT_PRIMARY,
                  fontSize: 12,
                  fontWeight: isActive ? 600 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {view.isDefault ? (
                  <span
                    aria-hidden="true"
                    title="默认视图"
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      background: BRAND,
                    }}
                  />
                ) : null}
                <span>{view.name}</span>
              </button>

              <button
                type="button"
                aria-label={view.isPinned ? `取消置顶视图 ${view.name}` : `置顶视图 ${view.name}`}
                data-testid={`saved-view-pin-${view.id}`}
                disabled={busy}
                onClick={(e) => void handleTogglePin(view, e)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 20,
                  height: 20,
                  border: 'none',
                  borderRadius: 999,
                  background: 'transparent',
                  color: view.isPinned ? BRAND : TEXT_SECONDARY,
                  cursor: 'pointer',
                }}
              >
                <Pin size={11} />
              </button>

              <button
                type="button"
                aria-label={view.isDefault ? `取消默认视图 ${view.name}` : `设为默认视图 ${view.name}`}
                data-testid={`saved-view-default-${view.id}`}
                disabled={busy}
                onClick={(e) => void handleToggleDefault(view, e)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 20,
                  height: 20,
                  border: 'none',
                  borderRadius: 999,
                  background: 'transparent',
                  color: view.isDefault ? 'var(--cs-warning-fg)' : TEXT_SECONDARY,
                  cursor: 'pointer',
                }}
              >
                <Star size={11} />
              </button>

              <button
                type="button"
                aria-label={`删除视图 ${view.name}`}
                data-testid={`saved-view-delete-${view.id}`}
                disabled={busy}
                onClick={(e) => void handleDelete(view, e)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 20,
                  height: 20,
                  border: 'none',
                  borderRadius: 999,
                  background: 'transparent',
                  color: TEXT_SECONDARY,
                  cursor: 'pointer',
                }}
              >
                <Trash2 size={11} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          data-testid="saved-view-open-save-btn"
          onClick={() => {
            setErrorMsg(null);
            setSavingFormOpen((v) => !v);
          }}
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            height: 28,
            padding: '0 10px',
            border: BORDER,
            borderRadius: 999,
            background: SURFACE_MUTED,
            color: TEXT_PRIMARY,
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <BookmarkPlus size={13} aria-hidden="true" />
          <span>保存当前筛选</span>
        </button>
      </div>

      {savingFormOpen ? (
        <form
          data-testid="saved-view-save-form"
          onSubmit={(e) => void handleSaveCurrent(e)}
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingTop: 6,
            borderTop: BORDER,
          }}
        >
          <input
            type="text"
            aria-label="个人视图名称"
            data-testid="saved-view-name-input"
            value={viewName}
            onChange={(e) => setViewName(e.target.value)}
            placeholder="输入视图名称（如：我负责的 P0 任务）"
            maxLength={80}
            style={{
              height: 28,
              minWidth: 210,
              padding: '0 9px',
              border: BORDER,
              borderRadius: 6,
              background: SURFACE,
              color: TEXT_PRIMARY,
              fontSize: 12,
            }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <Checkbox
              data-testid="saved-view-pin-checkbox"
              checked={pinOnSave}
              onCheckedChange={(next) => setPinOnSave(next === true)}
            />
            <span>置顶</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <Checkbox
              data-testid="saved-view-default-checkbox"
              checked={defaultOnSave}
              onCheckedChange={(next) => setDefaultOnSave(next === true)}
            />
            <span>设为默认</span>
          </label>
          <button
            type="submit"
            data-testid="saved-view-submit-btn"
            disabled={busy}
            style={{
              height: 28,
              padding: '0 12px',
              border: `1px solid ${BRAND}`,
              borderRadius: 6,
              background: BRAND,
              color: 'var(--cs-on-brand)',
              fontSize: 12,
              fontWeight: 500,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            保存视图
          </button>
          <button
            type="button"
            aria-label="取消保存视图"
            onClick={() => setSavingFormOpen(false)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 28,
              height: 28,
              border: BORDER,
              borderRadius: 6,
              background: SURFACE,
              color: TEXT_SECONDARY,
              cursor: 'pointer',
            }}
          >
            <X size={13} />
          </button>
        </form>
      ) : null}

      {errorMsg ? (
        <div data-testid="saved-views-error" style={{ fontSize: 11, color: 'var(--cs-danger-fg)' }}>
          {errorMsg}
        </div>
      ) : null}
    </div>
  );
}

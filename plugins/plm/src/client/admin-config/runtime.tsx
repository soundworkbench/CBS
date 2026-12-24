import React, { useEffect, useState } from 'react';
import { Button, WorkbenchColumnToggle } from '@soundworkbench/workbench-kit/patterns';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import {
  factoryLayout, headings, LEGACY_COLUMN_SPLITS, locked, reconcileLayout, type Dictionary, type Ledger, type Layout, type Option, type RuntimeSettings,
} from '../../shared/adminConfig';

const pending = new Map<string, Promise<RuntimeSettings>>();
const refreshEvent = 'rd-config-refresh';

export function invalidateConfig() {
  pending.clear();
  window.dispatchEvent(new Event(refreshEvent));
}

function useSettings() {
  const { userId, roles } = useWorkbenchCapabilities();
  const identity = userId && JSON.stringify([userId, roles]);
  const [state, set] = useState<{ identity: string; settings: RuntimeSettings }>();
  useEffect(() => {
    if (!identity) return;
    let current: Promise<RuntimeSettings> | undefined;
    function load() {
      if (!identity) return;
      const key = identity;
      const task = pending.get(key) ?? requestAccessControlAction<RuntimeSettings>('adminConfigRuntime');
      pending.set(key, task);
      current = task;
      void task.then(settings => {
        if (current === task && settings?.projects?.columns) set({ identity: key, settings });
      }).catch(() => {}).finally(() => {
        if (pending.get(key) === task) pending.delete(key);
      });
    }
    load();
    window.addEventListener(refreshEvent, load);
    return () => { current = undefined; window.removeEventListener(refreshEvent, load); };
  }, [identity]);
  return state?.identity === identity ? state?.settings : undefined;
}

export function usePlatformLines() {
  return useSettings()?.platform_lines;
}

export function useDictionary(key: Dictionary) {
  const items = useSettings()?.[key];
  const lookup = (code: string) => items?.find(item => item.option_code === code);
  return {
    items,
    label: (code: string, fallback?: string) => lookup(code)?.label ?? fallback ?? code,
    tone: (code: string) => lookup(code)?.tone,
    choices(fallback: { value: string; label: string }[], previous?: string) {
      if (!items) return fallback;
      const result = items.filter(item => item.enabled || item.option_code === previous)
        .map(({ option_code, label, enabled }) => ({ value: option_code, label, disabled: !enabled }));
      if (previous && !lookup(previous)) result.push({ value: previous, label: previous, disabled: true });
      return result;
    },
  };
}

export function useEnabledDefault<T extends string>(items: Option[] | undefined, code: T, set: (code: T) => void) {
  useEffect(() => {
    if (!items || items.some(item => item.enabled && item.option_code === code)) return;
    const first = items.find(item => item.enabled && item.option_code !== 'risk');
    if (first) set(first.option_code as T);
  }, [items, code, set]);
}

function readPersonal(storage: string, key: Ledger): Layout | undefined {
  if (!storage) return;
  try {
    const raw = JSON.parse(localStorage.getItem(storage) ?? 'null') as { filters?: unknown; columns?: unknown } | null;
    if (!raw || typeof raw.filters !== 'boolean' || !Array.isArray(raw.columns) || !raw.columns.length) return;
    const hasRecognized = raw.columns.some(
      (c: unknown) => Boolean(c && typeof c === 'object' && typeof (c as { key?: unknown }).key === 'string' &&
        (Object.hasOwn(headings[key], (c as { key: string }).key) || Object.hasOwn(LEGACY_COLUMN_SPLITS[key], (c as { key: string }).key))),
    );
    if (!hasRecognized) return;
    return reconcileLayout(key, raw);
  } catch { /* Storage may be disabled. */ }
}

export function columnWidth(width: string) {
  return width === 'wide' ? 200 : width === 'compact' ? 76 : 120;
}

export function useLedger(key: Ledger, external?: Record<string, boolean>, clearExternal?: (reset: boolean) => void) {
  const { userId } = useWorkbenchCapabilities();
  const storage = userId ? 'rd:ledger:' + encodeURIComponent(userId) + ':' + key : '';
  const defaults = useSettings()?.[key] ?? factoryLayout(key);
  const [local, setLocal] = useState(() => ({ storage, layout: readPersonal(storage, key) }));
  const personal = local.storage === storage ? local.layout : readPersonal(storage, key);
  const layout = personal ?? (external ? factoryLayout(key) : defaults);
  const core = locked[key];
  const columns = layout.columns.map(c => ({
    ...c, visible: core.includes(c.key) || (external?.[c.key] ?? c.visible),
  }));
  const visibility = Object.fromEntries(columns.map(c => [c.key, c.visible]));
  function update(next?: Layout) {
    setLocal({ storage, layout: next });
    if (storage) {
      try {
        if (next) localStorage.setItem(storage, JSON.stringify(next));
        else localStorage.removeItem(storage);
      } catch { /* Keep the in-memory preference. */ }
    }
    clearExternal?.(!next);
    if (!next) invalidateConfig();
  }
  function change(next: Record<string, boolean>) {
    update({ ...layout, columns: columns.map(c => ({ ...c, visible: core.includes(c.key) || next[c.key] !== false })) });
  }
  const controls = <>
    <Button size="sm" variant="ghost" aria-pressed={layout.filters}
      onClick={() => update({ columns, filters: !layout.filters })}>{layout.filters ? '收起筛选' : '展开筛选'}</Button>
    <Button size="sm" variant="ghost" onClick={() => update()}>重置视图</Button>
  </>;
  const toggle = <><WorkbenchColumnToggle columns={columns.map(c => ({
    key: c.key, label: headings[key][c.key], locked: core.includes(c.key),
  }))} visibility={visibility} onChange={change} />{controls}</>;
  return {
    toggle, controls, change, visibility, filters: layout.filters,
    visible: (id: string) => visibility[id] !== false,
    columns: columns.filter(c => c.visible),
    order<T extends { key?: string; id?: string; header?: unknown; size?: number }>(source: T[], tanstack = false): T[] {
      const values: T[] = source.filter(c => c.key === 'select');
      for (const c of columns) {
        const col = source.find(item => (item.key ?? item.id) === c.key);
        if (!col || !c.visible) continue;
        if (typeof col.header === 'string') {
          values.push(
            tanstack
              ? { ...col, size: col.size ?? columnWidth(c.width) }
              : { ...col, header: <span data-col-width={c.width}>{col.header}</span> },
          );
        } else {
          values.push(col);
        }
      }
      return values;
    },
  };
}
export type LedgerView = ReturnType<typeof useLedger>;

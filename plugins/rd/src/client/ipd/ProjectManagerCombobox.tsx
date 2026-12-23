import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { extractSnapshotMemberNames, sanitizeManagerName } from '../components/projectMemberNames';
import type { IpdEmployeeDirectoryItem } from './ipdClientTypes.js';
import { fetchIpdEmployeeDirectory } from './ipdEngineApi.js';
import { fieldControlStyle, IPD_TOKENS } from './ipdStyles.js';

export { extractSnapshotMemberNames, sanitizeManagerName };

export interface ProjectManagerComboboxProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSelectItem?: (item: IpdEmployeeDirectoryItem) => void;
  preloadedItems?: ReadonlyArray<IpdEmployeeDirectoryItem>;
  fallbackMembers?: readonly string[];
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
  style?: React.CSSProperties;
}

export function ProjectManagerCombobox({
  value,
  onChange,
  onSelectItem,
  preloadedItems,
  fallbackMembers,
  placeholder = '搜索并选择项目经理',
  disabled = false,
  'aria-label': ariaLabel = '项目经理',
  'data-testid': testId,
  style,
}: ProjectManagerComboboxProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [directoryItems, setDirectoryItems] = useState<string[]>([]);
  const [directoryRecords, setDirectoryRecords] = useState<IpdEmployeeDirectoryItem[]>([]);
  const [directorySource, setDirectorySource] = useState<'directory' | 'project_fallback' | 'empty'>('empty');
  const [loaded, setLoaded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (preloadedItems) {
      const records = preloadedItems.filter((item) => Boolean(sanitizeManagerName(item?.name)));
      const cleanNames = records
        .map((item) => sanitizeManagerName(item.name))
        .filter((name): name is string => Boolean(name));
      setDirectoryRecords(records);
      setDirectoryItems(cleanNames);
      setDirectorySource(cleanNames.length > 0 ? 'directory' : 'empty');
      setLoaded(true);
      return;
    }
    if (!open && loaded) return;
    const controller = new AbortController();
    fetchIpdEmployeeDirectory({ limit: 200 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const records = Array.isArray(res?.items) ? res.items : [];
        const cleanNames = records
          .map((item) => sanitizeManagerName(item?.name))
          .filter((name): name is string => Boolean(name));
        setDirectoryRecords(records);
        setDirectoryItems(cleanNames);
        setDirectorySource(res?.source ?? (cleanNames.length > 0 ? 'directory' : 'empty'));
        setLoaded(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded(true);
      });
    return () => controller.abort();
  }, [open, loaded, preloadedItems]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(value);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, value]);

  const allCandidates = useMemo(() => {
    const seen = new Map<string, string>();
    const sourceList =
      directoryItems.length > 0
        ? directoryItems
        : (fallbackMembers ?? [])
            .map((name) => sanitizeManagerName(name))
            .filter((name): name is string => Boolean(name));
    for (const name of sourceList) {
      if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
    }
    const cleanCurrent = sanitizeManagerName(value);
    if (cleanCurrent && !seen.has(cleanCurrent.toLowerCase())) {
      seen.set(cleanCurrent.toLowerCase(), cleanCurrent);
    }
    return Array.from(seen.values());
  }, [directoryItems, fallbackMembers, value]);

  const effectiveSource: 'directory' | 'project_fallback' | 'empty' =
    directoryItems.length > 0
      ? directorySource
      : allCandidates.length > 0
        ? 'project_fallback'
        : 'empty';

  const filteredOptions = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term || (value && term === value.trim().toLowerCase())) {
      return allCandidates;
    }
    return allCandidates.filter((name) => name.toLowerCase().includes(term));
  }, [allCandidates, query, value]);

  const selectName = (name: string) => {
    const clean = sanitizeManagerName(name) ?? '';
    onChange(clean);
    if (onSelectItem && clean) {
      const matched = directoryRecords.find(
        (rec) => (sanitizeManagerName(rec.name) ?? '').toLowerCase() === clean.toLowerCase(),
      );
      onSelectItem(
        matched ?? {
          userId: null,
          name: clean,
          source: effectiveSource === 'directory' ? 'directory' : 'project_fallback',
        },
      );
    }
    setQuery(clean);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((prev) =>
        filteredOptions.length === 0 ? -1 : (prev + 1) % filteredOptions.length,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((prev) =>
        filteredOptions.length === 0
          ? -1
          : (prev - 1 + filteredOptions.length) % filteredOptions.length,
      );
    } else if (event.key === 'Enter' && open) {
      if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
        event.preventDefault();
        selectName(filteredOptions[activeIndex]!);
      } else if (filteredOptions.length === 1) {
        event.preventDefault();
        selectName(filteredOptions[0]!);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery(value);
      setActiveIndex(-1);
    }
  };

  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', width: '100%' }}
      data-manager-combobox-source={effectiveSource}
    >
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <Search
          size={13}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '10px',
            color: IPD_TOKENS.textMuted,
            pointerEvents: 'none',
          }}
        />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          data-testid={testId}
          disabled={disabled}
          value={query}
          placeholder={placeholder}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            if (!open) setOpen(true);
            setActiveIndex(0);
            if (!next.trim()) onChange('');
          }}
          onKeyDown={handleKeyDown}
          style={{
            ...fieldControlStyle,
            paddingLeft: '30px',
            paddingRight: value ? '50px' : '28px',
            ...style,
          }}
        />
        {value && !disabled && (
          <button
            type="button"
            aria-label="清空项目经理"
            onClick={() => {
              onChange('');
              setQuery('');
              inputRef.current?.focus();
            }}
            style={{
              position: 'absolute',
              right: '24px',
              border: 'none',
              background: 'transparent',
              color: IPD_TOKENS.textMuted,
              cursor: 'pointer',
              padding: '2px',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          aria-label="展开项目经理列表"
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setOpen((prev) => !prev);
            inputRef.current?.focus();
          }}
          style={{
            position: 'absolute',
            right: '6px',
            border: 'none',
            background: 'transparent',
            color: IPD_TOKENS.textMuted,
            cursor: disabled ? 'not-allowed' : 'pointer',
            padding: '2px',
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          <ChevronDown size={14} />
        </button>
      </div>

      {open && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel}候选列表`}
          data-testid={testId ? `${testId}-listbox` : undefined}
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            zIndex: 60,
            maxHeight: '210px',
            overflowY: 'auto',
            background: 'var(--popover, var(--card))',
            color: 'var(--popover-foreground, var(--foreground))',
            border: `1px solid ${IPD_TOKENS.border}`,
            borderRadius: '6px',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
            padding: '4px',
          }}
        >
          {effectiveSource === 'project_fallback' && (
            <div
              style={{
                fontSize: '11px',
                color: IPD_TOKENS.textMuted,
                padding: '4px 8px 6px',
                borderBottom: `1px solid ${IPD_TOKENS.border}`,
                marginBottom: '4px',
              }}
            >
              员工目录暂无数据，已展示同步项目成员
            </div>
          )}
          {filteredOptions.length === 0 ? (
            <div
              style={{
                padding: '8px 10px',
                fontSize: '12px',
                color: IPD_TOKENS.textMuted,
              }}
            >
              未找到匹配的项目经理
            </div>
          ) : (
            filteredOptions.map((name, idx) => {
              const selected = name === value;
              const active = idx === activeIndex;
              return (
                <div
                  key={name}
                  role="option"
                  aria-selected={selected}
                  data-manager-option={name}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectName(name);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '4px',
                    fontSize: '12.5px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: active || selected ? IPD_TOKENS.brandSoft : 'transparent',
                    fontWeight: selected ? 600 : 400,
                  }}
                >
                  <span>{name}</span>
                  {selected && (
                    <span style={{ fontSize: '11px', color: IPD_TOKENS.brand }}>已选</span>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

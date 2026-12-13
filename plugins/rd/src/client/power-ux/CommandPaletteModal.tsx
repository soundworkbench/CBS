import { errorText } from '../api/feedback';
import { Overlay } from '../ui/Overlay';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Command,
  CornerDownLeft,
  Database,
  FolderKanban,
  ListChecks,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  COMMAND_SEARCH_GROUP_LABELS,
  COMMAND_SEARCH_GROUPS,
} from '../../shared/power-ux/commandGroups';
import {
  type CommandPaletteSearchResponse,
  type CommandSearchGroup,
  type CommandSearchItem,
} from '../../shared/power-ux/index';
import { searchCommandPaletteApi } from './powerUxApi';

const BRAND = 'var(--cs-brand)';
const BORDER = '1px solid var(--cs-border-subtle)';
const SURFACE = 'var(--cs-surface)';
const SURFACE_MUTED = 'var(--cs-subtle)';
const TEXT_PRIMARY = 'var(--cs-text-heading)';
const TEXT_SECONDARY = 'var(--cs-muted)';

export interface CommandPaletteModalProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSearch?: (query: string) => Promise<CommandPaletteSearchResponse>;
  onSelectItem?: (item: CommandSearchItem) => void;
  debounceMs?: number;
  enableGlobalShortcut?: boolean;
  placeholder?: string;
}

const GROUP_DOT_COLOR: Record<CommandSearchGroup, string> = {
  actions: BRAND,
  projects: 'var(--cs-info-fg)',
  tasks: 'var(--cs-success-fg)',
  issues: 'var(--cs-warning-fg)',
  parts: 'var(--cs-muted)',
};

function GroupIcon({ group }: { group: CommandSearchGroup }) {
  switch (group) {
    case 'actions':
      return <Sparkles size={14} strokeWidth={1.7} aria-hidden="true" />;
    case 'projects':
      return <FolderKanban size={14} strokeWidth={1.7} aria-hidden="true" />;
    case 'tasks':
      return <ListChecks size={14} strokeWidth={1.7} aria-hidden="true" />;
    case 'issues':
      return <AlertCircle size={14} strokeWidth={1.7} aria-hidden="true" />;
    case 'parts':
      return <Database size={14} strokeWidth={1.7} aria-hidden="true" />;
  }
}

export function CommandPaletteModal({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  onSearch,
  onSelectItem,
  debounceMs = 120,
  enableGlobalShortcut = true,
  placeholder = '搜索项目、任务、问题、SAP 料号或输入跳转指令…',
}: CommandPaletteModalProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<CommandPaletteSearchResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setInternalOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  // Global Cmd+K / Ctrl+K toggle
  useEffect(() => {
    if (!enableGlobalShortcut) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        (event as unknown as { keyCode?: number }).keyCode === 229 ||
        typeof event.key !== 'string'
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault();
        setOpen(!isOpen);
        return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableGlobalShortcut, isOpen, setOpen]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setActiveIndex(0);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  // Trigger search when open or query changes
  useEffect(() => {
    if (!isOpen) return;
    const seq = ++reqSeqRef.current;
    const execute = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = onSearch
          ? await onSearch(query)
          : await searchCommandPaletteApi({ q: query });
        if (reqSeqRef.current !== seq) return;
        setResult(res);
        setActiveIndex(0);
      } catch (err: any) {
        if (reqSeqRef.current !== seq) return;
        setErrorMsg(errorText(err, '快捷检索失败，请稍后重试'));
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    };

    if (debounceMs <= 0) {
      void execute();
      return;
    }
    const timer = window.setTimeout(() => {
      void execute();
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, query, onSearch, debounceMs]);

  const sections = useMemo(() => {
    if (!result) return [] as Array<{ group: CommandSearchGroup; items: CommandSearchItem[] }>;
    return COMMAND_SEARCH_GROUPS.map((group) => ({
      group,
      items: result.groups[group] ?? [],
    })).filter((sec) => sec.items.length > 0);
  }, [result]);

  const flatItems = useMemo(
    () => sections.flatMap((sec) => sec.items),
    [sections],
  );

  const handleSelect = useCallback(
    (item: CommandSearchItem) => {
      onSelectItem?.(item);
      setOpen(false);
    },
    [onSelectItem, setOpen],
  );

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      event.nativeEvent.isComposing ||
      (event as unknown as { keyCode?: number }).keyCode === 229 ||
      typeof event.key !== 'string'
    ) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = flatItems[activeIndex];
      if (target) {
        handleSelect(target);
      }
    }
  };

  if (!isOpen) return null;

  let runningIndex = 0;

  return (
    <Overlay
      onRequestClose={() => setOpen(false)} dismissOnBackdrop initialFocus="input"
      aria-label="全局快捷命令面板"
      data-testid="command-palette-backdrop"
      style={{
        position: 'fixed',
        inset: 0,

        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '10vh',
        paddingLeft: 16,
        paddingRight: 16,
        background: 'rgba(15, 23, 42, 0.34)',
      }}
    >
      <div
        data-testid="command-palette-modal"
        style={{
          width: 'min(640px, 100%)',
          maxHeight: '72vh',
          background: SURFACE,
          border: BORDER,
          borderRadius: 12,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.16)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          color: TEXT_PRIMARY,
          fontSize: 13,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: BORDER,
          }}
        >
          <Search size={16} color={TEXT_SECONDARY} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={placeholder}
            aria-label="全局命令搜索框"
            data-testid="command-palette-input"
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: TEXT_PRIMARY,
              fontSize: 14,
            }}
          />
          {query ? (
            <button
              type="button"
              aria-label="清空搜索词"
              onClick={() => setQuery('')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                border: BORDER,
                borderRadius: 6,
                background: SURFACE,
                color: TEXT_SECONDARY,
                cursor: 'pointer',
              }}
            >
              <X size={13} />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="关闭命令面板"
            data-testid="command-palette-close"
            onClick={() => setOpen(false)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 24,
              padding: '0 7px',
              border: BORDER,
              borderRadius: 6,
              background: SURFACE_MUTED,
              color: TEXT_SECONDARY,
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            ESC
          </button>
        </div>

        <div
          role="listbox"
          aria-label="快捷搜索结果"
          data-testid="command-palette-results"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '8px 8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {errorMsg ? (
            <div
              data-testid="command-palette-error"
              style={{
                padding: '12px 14px',
                border: BORDER,
                borderRadius: 8,
                background: SURFACE_MUTED,
                color: 'var(--cs-danger-fg)',
                fontSize: 12,
              }}
            >
              {errorMsg}
            </div>
          ) : null}

          {loading && flatItems.length === 0 ? (
            <div
              data-testid="command-palette-loading"
              style={{ padding: '24px 12px', textAlign: 'center', color: TEXT_SECONDARY }}
            >
              正在检索项目、任务、问题与 SAP 物料…
            </div>
          ) : null}

          {!loading && !errorMsg && flatItems.length === 0 ? (
            <div
              data-testid="command-palette-empty"
              style={{ padding: '28px 12px', textAlign: 'center', color: TEXT_SECONDARY }}
            >
              未找到与「{query || '当前条件'}」匹配的快捷指令或业务记录
            </div>
          ) : null}

          {sections.map((section) => (
            <div key={section.group} data-testid={`command-group-${section.group}`}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 8px 6px',
                  fontSize: 11,
                  fontWeight: 600,
                  color: TEXT_SECONDARY,
                  letterSpacing: '0.02em',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    background: GROUP_DOT_COLOR[section.group],
                  }}
                />
                <span>{COMMAND_SEARCH_GROUP_LABELS[section.group]}</span>
                <span style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>
                  {section.items.length}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {section.items.map((item) => {
                  const idx = runningIndex++;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-testid={`command-item-${item.id}`}
                      data-active={isActive ? 'true' : 'false'}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item)}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                        border: isActive ? `1px solid ${BRAND}` : '1px solid transparent',
                        borderRadius: 8,
                        background: isActive ? 'var(--cs-selected)' : 'transparent',
                        color: TEXT_PRIMARY,
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            border: BORDER,
                            background: isActive ? BRAND : SURFACE_MUTED,
                            color: isActive ? 'var(--cs-on-brand)' : TEXT_SECONDARY,
                            flexShrink: 0,
                          }}
                        >
                          <GroupIcon group={item.group} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 500,
                              color: TEXT_PRIMARY,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.title}
                          </div>
                          {item.subtitle ? (
                            <div
                              style={{
                                fontSize: 11,
                                color: TEXT_SECONDARY,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.subtitle}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {item.badge ? (
                          <span
                            style={{
                              padding: '2px 7px',
                              border: BORDER,
                              borderRadius: 999,
                              background: SURFACE,
                              color: TEXT_SECONDARY,
                              fontSize: 11,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                        {isActive ? (
                          <CornerDownLeft size={13} color={BRAND} aria-hidden="true" />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderTop: BORDER,
            background: SURFACE_MUTED,
            fontSize: 11,
            color: TEXT_SECONDARY,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>↑↓ 选择</span>
            <span>↵ 执行</span>
            <span>ESC 关闭</span>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Command size={12} aria-hidden="true" />
            <span>K 随时唤起</span>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

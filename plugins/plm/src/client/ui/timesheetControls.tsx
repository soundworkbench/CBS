import { RdSelect } from './RdSelect';
import React, { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import {
  Button as KitButton,
  Input as KitInput,
  Checkbox as KitCheckbox,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkbenchDataTable,
} from '@soundworkbench/workbench-kit/patterns';
export { Tabs, TabsList, TabsTrigger, TabsContent } from '@soundworkbench/workbench-kit/patterns';

type Children = { children: ReactNode };
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean; iconStart?: ReactNode; variant?: 'ghost' | 'secondary' | 'danger'; size?: 'sm';
};
export function Button({ loading, iconStart, variant, size, children, disabled, ...props }: ButtonProps) {
  return <KitButton type="button" {...props} disabled={loading || disabled} aria-busy={loading}
    variant={variant === 'secondary' ? 'outline' : variant === 'ghost' ? 'ghost' : 'default'}
    data-danger={variant === 'danger'} data-size={size}>{iconStart}{children}</KitButton>;
}
export function Card({ title, actions, children }: Children & { title: string; actions?: ReactNode }) {
  return <section className="cs-card"><header className="cs-card-header">
    <div><h3>{title}</h3></div>{actions}</header>{children}</section>;
}
export function CardBody({ children }: Children) { return <div className="cs-card-body">{children}</div>; }
export function Input({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label>{label}<KitInput {...props} /></label>;
}
export function Checkbox({ label, onCheckedChange, ...props }: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string; onCheckedChange: (next: boolean) => void;
}) {
  return <label><KitCheckbox {...props} onCheckedChange={value => onCheckedChange(value === true)} />{label}</label>;
}
export function Select({ label, ...props }: React.ComponentProps<typeof RdSelect> & { label: string }) {
  const id = useId();
  return <div>
    <label htmlFor={id}>{label}</label>
    <RdSelect id={id} className="cs-select-trigger" {...props} />
  </div>;
}

export interface ComboboxOption {
  value: string;
  label: string;
  secondary?: string;
  keywords?: readonly string[];
}

export interface SearchableComboboxProps {
  label: string;
  'aria-label'?: string;
  value: string;
  options: readonly ComboboxOption[];
  onValueChange: (nextValue: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  required?: boolean;
  dataCombobox?: string;
}

export function SearchableCombobox({
  label,
  'aria-label': ariaLabel,
  value,
  options,
  onValueChange,
  placeholder = '请选择',
  searchPlaceholder = '搜索…',
  emptyLabel = '未找到匹配项',
  disabled = false,
  required = false,
  dataCombobox,
}: SearchableComboboxProps) {
  const id = useId();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filtered = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return options;
    return options.filter((opt) => {
      const hay = [opt.label, opt.value, opt.secondary ?? '', ...(opt.keywords ?? [])]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [options, search]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    if (search.trim()) {
      setActiveIndex(0);
    } else {
      const selectedIdx = filtered.findIndex((opt) => opt.value === value);
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
    }
  }, [open, search, filtered, value]);

  useEffect(() => {
    if (!open) return;
    const node = optionRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled && nextOpen) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch('');
    }
  };

  const commitValue = (nextValue: string) => {
    setOpen(false);
    setSearch('');
    if (nextValue !== value) {
      onValueChange(nextValue);
    }
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex] ?? filtered[0];
      if (target) commitValue(target.value);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setSearch('');
      triggerRef.current?.focus();
    }
  };

  const displayText = selected?.label ?? (value.trim() ? value : placeholder);
  const isPlaceholder = !selected && !value.trim();

  return (
    <div className="rd-combobox-field" data-combobox={dataCombobox}>
      <label htmlFor={id}>{label}</label>
      <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open && !disabled}
            aria-haspopup="listbox"
            aria-controls={open ? listboxId : undefined}
            aria-label={ariaLabel ?? label}
            aria-required={required || undefined}
            disabled={disabled}
            data-slot="combobox-trigger"
            data-combobox-trigger={dataCombobox}
            data-value={value}
            className="cs-select-trigger rd-combobox-trigger"
            onKeyDown={handleTriggerKeyDown}
          >
            <span className={isPlaceholder ? 'rd-combobox-value rd-combobox-placeholder' : 'rd-combobox-value'}>
              {displayText}
            </span>
            <ChevronsUpDown size={14} className="rd-combobox-chevron" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="rd-combobox-popover"
          data-combobox-popover={dataCombobox}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            searchInputRef.current?.focus();
          }}
        >
          <div className="rd-combobox-search">
            <Search size={14} className="rd-combobox-search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              className="rd-combobox-search-input"
              data-combobox-search={dataCombobox}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
          </div>
          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel ?? label}
            className="rd-combobox-list"
          >
            {filtered.length === 0 ? (
              <div className="rd-combobox-empty" role="status">
                {emptyLabel}
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    ref={(el) => { optionRefs.current[idx] = el; }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-active={idx === activeIndex ? 'true' : undefined}
                    data-option-value={opt.value}
                    className="rd-combobox-option"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commitValue(opt.value)}
                  >
                    <span className="rd-combobox-option-text">
                      <span className="rd-combobox-option-label">{opt.label}</span>
                      {opt.secondary && (
                        <span className="rd-combobox-option-meta">{opt.secondary}</span>
                      )}
                    </span>
                    <span className="rd-combobox-check-slot" aria-hidden="true">
                      {isSelected && <Check size={14} className="rd-combobox-check" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function buildProjectComboboxOptions(
  projects: ReadonlyArray<{ projectId: string; projectName: string; productLine?: string }>,
): ComboboxOption[] {
  return projects.map((project) => {
    const meta = [project.projectId, project.productLine].filter(Boolean).join(' · ');
    return {
      value: project.projectId,
      label: project.projectName,
      secondary: meta || undefined,
      keywords: [project.projectId, project.projectName, project.productLine ?? ''],
    };
  });
}

export function buildDepartmentComboboxOptions(params: {
  serverDepartments?: ReadonlyArray<{ code: string; name: string; parentName?: string }>;
  fallbackDepartments: ReadonlyArray<{ code: string; name: string; parentName?: string }>;
  defaultDepartment?: string;
  currentDepartment?: string;
  historyDepartments?: ReadonlyArray<string | undefined>;
}): ComboboxOption[] {
  const map = new Map<string, ComboboxOption>();
  const addDept = (code: string, name: string, parentName?: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (map.has(key)) return;
    map.set(key, {
      value: trimmed,
      label: trimmed,
      secondary: parentName?.trim() || undefined,
      keywords: [trimmed, code, parentName ?? ''],
    });
  };
  const base =
    params.serverDepartments && params.serverDepartments.length > 0
      ? params.serverDepartments
      : params.fallbackDepartments;
  for (const item of base) addDept(item.code, item.name, item.parentName);
  if (params.defaultDepartment) addDept(params.defaultDepartment, params.defaultDepartment);
  if (params.currentDepartment) addDept(params.currentDepartment, params.currentDepartment);
  for (const dept of params.historyDepartments ?? []) {
    if (dept) addDept(dept, dept);
  }
  return Array.from(map.values());
}
export function TableCellText({description, children}: Children & {description?: ReactNode}) {
  return <div>{children}{description && <small>{description}</small>}</div>;
}
export type DataColumn<T> = {
  id: string; header: string; sortable?: boolean; filterable?: boolean; align?: 'right' | 'center';
  accessor?: (row: T) => string | number | null; cell?: (row: T) => ReactNode;
};
export function DataTable<T>({ data, columns, caption, searchPlaceholder, loading, getRowId, emptyTitle, pageSize }: {
  caption: string; columns: DataColumn<T>[]; data: T[]; getRowId: (row:T) => string;
  loading: boolean; pageSize: number; searchMode: string; filterMode: string; searchPlaceholder: string; emptyTitle: string;
}) {
  return <WorkbenchDataTable<T> label={caption} rows={data} rowKey={getRowId} pageSize={pageSize}
      searchPlaceholder={searchPlaceholder} loading={loading} empty={emptyTitle}
      facets={columns.filter(c => c.filterable).map(c => ({ key: c.id, label: c.header }))}
      columns={columns.map(c => ({
        key: c.id,
        header: c.align ? <span data-align={c.align}>{c.header}</span> : c.header,
        accessor: c.accessor,
        sortable: !!c.sortable,
        cell: row => <div data-align={c.align}>{c.cell ? c.cell(row) : c.accessor?.(row)}</div>,
      }))} />;
}

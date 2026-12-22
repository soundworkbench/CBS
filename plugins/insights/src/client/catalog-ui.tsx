import {
  Button, Tabs, TabsList, TabsTrigger, WorkbenchColumnToggle, WorkbenchDataTableToolbar, WorkbenchFacetedFilter,
  type WorkbenchColumn, type WorkbenchDataTableToolbarProps,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import type { CatalogFacet } from '../shared/catalog';

export function CatalogToolbar({ placeholder, query, onSearch, onClear, active, actions, ...toolbar }:
  Omit<WorkbenchDataTableToolbarProps, 'search'> & {
    placeholder: string; query: string; onSearch(value: string): void;
    active?: boolean; onClear?(): void;
  }) {
  const [term, setTerm] = React.useState(query);
  const [composing, setComposing] = React.useState(false);
  const commit = React.useRef(onSearch);
  React.useEffect(() => { commit.current = onSearch; }, [onSearch]);
  React.useEffect(() => {
    if (composing || term.trim() === query) return;
    if (!term.trim()) return commit.current('');
    const timer = window.setTimeout(() => commit.current(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term, composing, query]);

  return <form role="search" aria-label={placeholder} onSubmit={event => {
    event.preventDefault();
    if (!composing && term.trim() !== query) onSearch(term.trim());
  }}>
    <WorkbenchDataTableToolbar {...toolbar} search={{
      'aria-label': placeholder, placeholder, value: term, maxLength: 120,
      onChange: event => setTerm(event.currentTarget.value),
      onCompositionStart: () => setComposing(true),
      onCompositionEnd: event => { setTerm(event.currentTarget.value); setComposing(false); },
    }} actions={<>
      {(active || term || query) && <Button size="sm" variant="ghost" onClick={() => {
        setTerm(''); onSearch(''); onClear?.();
      }}>清除筛选 ×</Button>}
      {actions}
    </>} />
  </form>;
}

export function catalogParams(filters: Readonly<Record<string, readonly string[]>>) {
  const params: Record<string, string> = {};
  const multiple: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(filters)) {
    if (values.length === 1) params[key] = values[0];
    if (values.length > 1) multiple[key] = [...values];
  }
  if (Object.keys(multiple).length) params.facets = JSON.stringify(multiple);
  return params;
}

export function labeledOptions(labels: Record<string, string>, counts: CatalogFacet[] = []) {
  return Object.entries(labels).map(([code, label]) => ({
    code, label, count: counts.find(item => item.code === code)?.count ?? 0,
  }));
}

export function Facet({ label, options = [], value, onChange }: {
  label: string; options?: CatalogFacet[]; value: string[]; onChange(value: string[]): void;
}) {
  const choices = options.map(({ code, label, count }) => ({ value: code, label, count }));
  // A search can remove the last match for a selected option. Keep it removable.
  for (const code of value) {
    if (!choices.some(item => item.value === code)) choices.push({ value: code, label: code, count: 0 });
  }
  return <WorkbenchFacetedFilter title={label} options={choices} value={value} onChange={onChange}
    searchPlaceholder={`搜索${label}`} disabled={!choices.length} />;
}

export function useCatalogColumns<Row>(columns: (WorkbenchColumn<Row> & { header: string })[]) {
  const [visibility, setVisibility] = React.useState<Record<string, boolean>>({});
  return {
    visible: columns.filter(({ key }) => visibility[key] !== false),
    toggle: <WorkbenchColumnToggle visibility={visibility} onChange={setVisibility}
      columns={columns.map(({ key, header }, index) => ({ key, label: header, locked: index === 0 }))} />,
  };
}

export function Initial({ value }: { value: string }) {
  const letter = Array.from(value.trim())[0]?.toLocaleUpperCase() ?? '·';
  return <span aria-hidden="true" className="cry-ins-initial">{letter}</span>;
}

export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { code: T; label: React.ReactNode }[]; onChange(value: T): void;
}) {
  return <Tabs value={value} onValueChange={(code) => onChange(code as T)}>
    <TabsList aria-label={label}>
      {options.map(({ code, label }) => <TabsTrigger key={code} value={code} aria-controls={undefined}
        onClick={(event) => { if (!event.detail && code !== value) onChange(code); }}>
        {label}
      </TabsTrigger>)}
    </TabsList>
  </Tabs>;
}

export function ViewTabs({ label, table, change }: {
  label: string; table: boolean; change(table: boolean): void;
}) {
  return <Segments label={label} value={table ? 'table' : 'cards'}
    options={[{ code: 'cards', label: '卡片' }, { code: 'table', label: '表格' }]}
    onChange={(value) => change(value === 'table')} />;
}

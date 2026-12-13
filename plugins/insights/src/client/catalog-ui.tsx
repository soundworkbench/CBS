import { Button, Tabs, TabsList, TabsTrigger, WorkbenchDataTableToolbar, type WorkbenchDataTableToolbarProps } from '@soundworkbench/workbench-kit';
import React from 'react';
import type { CatalogFacet } from '../shared/catalog';

export function CatalogToolbar({ placeholder, initialQuery = '', onSearch, actions, ...toolbar }: Omit<WorkbenchDataTableToolbarProps, 'search'> & {
  placeholder: string; initialQuery?: string; onSearch(value: string): void;
}) {
  const [term, setTerm] = React.useState(initialQuery);
  return <form role="search" aria-label={placeholder} onSubmit={(event) => {
    event.preventDefault();
    onSearch(term.trim());
  }}>
    <WorkbenchDataTableToolbar {...toolbar} search={{
      'aria-label': placeholder, placeholder, value: term, maxLength: 120,
      onChange: (event) => { setTerm(event.target.value); if (!event.target.value) onSearch(''); },
    }} actions={<>{actions}<Button size="sm" variant="outline" type="submit">搜索</Button></>} />
  </form>;
}

export function FacetChips({ label, options, value, onChange, limit = 10, counts = false }: {
  label: string; options: CatalogFacet[]; value: string; onChange(value: string): void; limit?: number; counts?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  if (!options.length && !value) return null;
  const long = options.length > limit;
  const visible = !long || expanded ? options : options.filter(item => item.code === value);
  return <div className="cry-ins-facet">
    <span className="cry-ins-facet-label">{label}</span>
    <div className="cry-ins-chips" role="group" aria-label={label}>
      {visible.map(({ code, label, count }) => <Button size="sm" variant="outline" key={code} aria-pressed={value === code}
        onClick={() => onChange(value === code ? '' : code)}>{label}{counts && <small>{count}</small>}</Button>)}
      {long && <Button size="sm" variant="ghost" className="cry-ins-link-button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : `展开 ${options.length} 项`}</Button>}
      {value && !visible.some(({ code }) => code === value) &&
        <Button size="sm" variant="outline" aria-pressed="true" onClick={() => onChange('')}>清除筛选 ×</Button>}
    </div>
  </div>;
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

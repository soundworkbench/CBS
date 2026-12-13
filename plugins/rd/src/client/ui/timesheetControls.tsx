import { RdSelect } from './RdSelect';
import React, { createContext, useContext, useId, useState, type ReactNode } from 'react';

// Standalone controls for hosts without an organization-specific design system.
type Children = { children: ReactNode };
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean; iconStart?: ReactNode; variant?: 'ghost' | 'secondary' | 'danger'; size?: 'sm';
};
export function Button({ loading, iconStart, variant, size, children, disabled, ...props }: ButtonProps) {
  return <button type="button" {...props} disabled={loading || disabled} aria-busy={loading}
    data-variant={variant} data-size={size}>{iconStart}{children}</button>;
}
export function Card({ title, actions, children }: Children & { title: string; actions?: ReactNode }) {
  return <section className="cs-card"><header className="cs-card-header">
    <div><h3>{title}</h3></div>{actions}</header>{children}</section>;
}
export function CardBody({ children }: Children) { return <div className="cs-card-body">{children}</div>; }
export function Input({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label>{label}<input {...props} /></label>;
}
export function Checkbox({ label, onCheckedChange, ...props }: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string; onCheckedChange: (next: boolean) => void;
}) {
  return <label><input type="checkbox" {...props} onChange={e => onCheckedChange(e.currentTarget.checked)} />{label}</label>;
}
export function Select({ label, ...props }: React.ComponentProps<typeof RdSelect> & { label: string }) {
  const id = useId();
  return <div>
    <label htmlFor={id}>{label}</label>
    <RdSelect id={id} className="cs-select-trigger" {...props} />
  </div>;
}
type TabState = { value: string; onValueChange: (next: string) => void };
const TabContext = createContext<TabState | null>(null);
export function Tabs({children, ...state}: Children & TabState) {
  return <TabContext.Provider value={state}>{children}</TabContext.Provider>;
}
export function TabsList({variant, indicatorMode, ...props}: React.HTMLAttributes<HTMLDivElement> & {variant: string; indicatorMode: string}) {
  return <div role="tablist" data-variant={variant} data-indicator={indicatorMode} {...props} />;
}
export function TabsTrigger({value, ...props}: React.ButtonHTMLAttributes<HTMLButtonElement> & {value: string}) {
  const current = useContext(TabContext)!;
  return <button {...props} type="button" role="tab" aria-selected={current.value === value}
    onClick={() => current.onValueChange(value)}
    onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!props.disabled) current.onValueChange(value);
      }
    }} />;
}
export function TabsContent({value, ...props}: React.HTMLAttributes<HTMLDivElement> & {value: string}) {
  const active = useContext(TabContext)?.value === value;
  return <div className="cs-tabs-content" role="tabpanel" hidden={!active} data-state={active ? 'active' : 'inactive'} {...props} />;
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
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState({ id: '', ascending: true });
  const [page, setPage] = useState(0);
  const category = columns.find(c => c.filterable);
  const order = columns.find(c => c.id === sort.id)?.accessor;
  const list = data.filter(row =>
    (!filter || String(category?.accessor?.(row)) === filter) &&
    columns.some(c => String(c.accessor?.(row) ?? '').toLowerCase().includes(query.trim().toLowerCase())));
  if (order) list.sort((a,b) => String(order(a)).localeCompare(String(order(b)), undefined, {numeric:true}) * (sort.ascending ? 1 : -1));
  const current = Math.max(0, Math.min(page, Math.ceil(list.length / pageSize) - 1));
  return <section aria-busy={loading}>
    <div className="cs-table-toolbar"><input type="search" aria-label={searchPlaceholder} placeholder={searchPlaceholder}
      value={query} onChange={e => {setQuery(e.currentTarget.value);setPage(0);}} />
      {category?.accessor && <RdSelect aria-label={category.header} value={filter} onValueChange={(nextValue) => {setFilter(nextValue);setPage(0);}}
        options={[
          { value: '', label: '全部' },
          ...[...new Set(data.map(category.accessor))].map((v) => ({ value: String(v), label: v })),
        ]}
      />}
    </div>
    <table><caption>{caption}</caption>
      <thead><tr>{columns.map(c => <th key={c.id}>{c.sortable ?
        <button type="button" onClick={() => setSort({id:c.id, ascending:sort.id !== c.id || !sort.ascending})}>{c.header}</button>
        : c.header}</th>)}</tr></thead>
      <tbody>{list.slice(current*pageSize,(current+1)*pageSize).map(row => <tr key={getRowId(row)}>
        {columns.map(c => <td style={{textAlign:c.align}} key={c.id}>{c.cell ? c.cell(row) : c.accessor?.(row)}</td>)}</tr>)}</tbody>
    </table>
    {!list.length && <p role="status">{loading ? '加载中' : emptyTitle}</p>}
    {list.length > pageSize && <div><button type="button" disabled={!current} onClick={() => setPage(current-1)}>上一页</button>
      <button type="button" disabled={(current+1)*pageSize>=list.length} onClick={() => setPage(current+1)}>下一页</button></div>}
  </section>;
}

import { RdSelect } from './RdSelect';
import React, { useId, type ReactNode } from 'react';
import {
  Button as KitButton, Input as KitInput, Checkbox as KitCheckbox, WorkbenchDataTable,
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
  return <div className="cs-table-toolbar">
    <WorkbenchDataTable<T> label={caption} rows={data} rowKey={getRowId} pageSize={pageSize}
      searchPlaceholder={searchPlaceholder} loading={loading} empty={emptyTitle}
      facets={columns.filter(c => c.filterable).map(c => ({ key: c.id, label: c.header }))}
      columns={columns.map(c => ({
        key: c.id, header: c.header, accessor: c.accessor, sortable: !!c.sortable,
        cell: row => <div data-align={c.align}>{c.cell ? c.cell(row) : c.accessor?.(row)}</div>,
      }))} />
  </div>;
}

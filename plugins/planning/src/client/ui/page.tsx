import React from 'react';
import { Button, Tabs, TabsList, TabsTrigger, TabsContent, WorkbenchDataTableToolbar, type WorkbenchDataTableToolbarProps } from '@soundworkbench/workbench-kit';
import { Card } from './cards';

export { WorkbenchPageHeader, Select, Input } from '@soundworkbench/workbench-kit/patterns';

export function Metrics({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return <div className="plan-metrics">
    {items.map(({ label, value }) => <Card key={label} title={label}><strong>{value}</strong></Card>)}
  </div>;
}

// Route changes stay real links so users can open a view in another tab.
export function RouteTabs({ label, children }: React.PropsWithChildren<{ label: string }>) {
  return <nav className="plan-tabs plan-link-tabs" aria-label={label}>{children}</nav>;
}

export function ViewTabs<T extends string>({ label, value, options, onChange, children }: React.PropsWithChildren<{
  label: string; value: T; options: readonly { value: T; label: string; disabled?: boolean }[]; onChange(value: T): void;
}>) {
  return <Tabs value={value} onValueChange={(next) => {
    const selected = options.find((option) => option.value === next);
    if (selected) onChange(selected.value);
  }} className="plan-tab-view">
    <TabsList aria-label={label}>
      {options.map((option) => <TabsTrigger key={option.value} value={option.value} disabled={option.disabled}>
        {option.label}
      </TabsTrigger>)}
    </TabsList>
    <TabsContent value={value}>{children}</TabsContent>
  </Tabs>;
}

export type ToolbarProps = Pick<WorkbenchDataTableToolbarProps, 'filters' | 'summary' | 'pagination'> & {
  label: string; value: string; onChange(value: string): void; placeholder?: string;
  onReset?(): void;
};

export function DataTableToolbar({ label, value, onChange, placeholder, filters, onReset, summary, pagination, children }:
  React.PropsWithChildren<ToolbarProps>) {
  return <div className="plan-table-toolbar" role="group" aria-label={label + '工具栏'}>
    <WorkbenchDataTableToolbar search={{ 'aria-label': label, placeholder: placeholder ?? label, value,
      onChange: event => onChange(event.target.value) }}
      filters={<>{filters}{(value || onReset) && <Button type="button" variant="ghost" onClick={() => {
        onChange('');
        onReset?.();
      }}>重置</Button>}</>}
      actions={children} summary={summary} pagination={pagination} />
  </div>;
}

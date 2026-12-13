import React from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Button, Input } from '@soundworkbench/workbench-kit';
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
  return <Tabs.Root value={value} onValueChange={(next) => {
    const selected = options.find((option) => option.value === next);
    if (selected) onChange(selected.value);
  }} className="plan-tab-view">
    <Tabs.List className="plan-tabs" aria-label={label}>
      {options.map((option) => <Tabs.Trigger key={option.value} value={option.value} disabled={option.disabled}>
        {option.label}
      </Tabs.Trigger>)}
    </Tabs.List>
    <Tabs.Content value={value}>{children}</Tabs.Content>
  </Tabs.Root>;
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange(value: boolean): void; label: string }) {
  return <label className="plan-choice">
    <CheckboxPrimitive.Root aria-label={label} checked={checked} onCheckedChange={(next) => onChange(next === true)}>
      <CheckboxPrimitive.Indicator>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 8l3 3 7-7" />
        </svg>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
    {label}
  </label>;
}

export function DataTableToolbar({ label, value, onChange, placeholder, children }: React.PropsWithChildren<{
  label: string; value: string; onChange(value: string): void; placeholder?: string;
}>) {
  return <div className="plan-table-toolbar" role="group" aria-label={label + '工具栏'}>
    <Input type="search" aria-label={label} placeholder={placeholder ?? label} value={value}
      onChange={(event) => onChange(event.target.value)} />
    {value && <Button variant="ghost" onClick={() => onChange('')}>重置</Button>}
    {children}
  </div>;
}

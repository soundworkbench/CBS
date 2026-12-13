import React from 'react';
import { Badge } from '@soundworkbench/workbench-kit';

export function Card({ title, children, actions, className = '' }: React.PropsWithChildren<{
  title?: React.ReactNode; actions?: React.ReactNode; className?: string;
}>) {
  return <section className={'sw-card border-border ' + className} data-slot="card">
    {(title || actions) && <div className="plan-card-header" data-slot="card-header">
      {title && <h3>{title}</h3>}{actions}
    </div>}
    {children}
  </section>;
}

export function StatusBadge({ status, children }: React.PropsWithChildren<{ status: string }>) {
  return <Badge variant="outline" data-tone={status}>{children}</Badge>;
}

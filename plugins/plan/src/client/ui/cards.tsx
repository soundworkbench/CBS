import React from 'react';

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

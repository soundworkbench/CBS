import React from 'react';
import type { CatalogFacet } from '../shared/catalog';

export function CatalogSearch({ placeholder, onSearch }: { placeholder: string; onSearch(value: string): void }) {
  const [term, setTerm] = React.useState('');
  return <form className="cry-ins-toolbar cry-ins-catalog-search" onSubmit={(event) => {
    event.preventDefault();
    onSearch(term.trim());
  }}>
    <input data-slot="input" type="search" aria-label={placeholder} value={term} maxLength={120} placeholder={placeholder}
      onChange={(event) => { setTerm(event.target.value); if (!event.target.value) onSearch(''); }} />
    <button data-slot="button" type="submit">搜索</button>
  </form>;
}

export function FacetChips({ label, options, value, onChange, limit = 10, counts = false }: {
  label: string; options: CatalogFacet[]; value: string; onChange(value: string): void; limit?: number; counts?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  if (!options.length && !value) return null;
  const visible = expanded ? options : options.filter((item, i) => i < limit || item.code === value);
  return <div className="cry-ins-facet">
    <span className="cry-ins-facet-label">{label}</span>
    <div className="cry-ins-chips" role="group" aria-label={label}>
      {visible.map(({ code, label, count }) => <button data-slot="button" type="button" key={code} aria-pressed={value === code}
        onClick={() => onChange(value === code ? '' : code)}>{label}{counts && <small>{count}</small>}</button>)}
      {options.length > limit && <button data-slot="button" type="button" className="cry-ins-link-button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : `展开 ${options.length - limit} 项`}</button>}
      {value && !visible.some(({ code }) => code === value) &&
        <button data-slot="button" type="button" aria-pressed="true" onClick={() => onChange('')}>清除筛选 ×</button>}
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
  const selected = options.findIndex(({ code }) => code === value);
  return <div className="sw-tabs" role="tablist" data-slot="tabs-list" aria-label={label}
    onKeyDown={(event) => {
      const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      const index = Array.from(tabs).indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      let next: number;
      switch (event.key) {
        case 'ArrowRight': next = (index + 1) % tabs.length; break;
        case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
        case 'Home': next = 0; break;
        case 'End': next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }}>
    {options.map(({ code, label }, index) => <button key={code} type="button" role="tab" data-slot="tabs-trigger"
      tabIndex={index === Math.max(selected, 0) ? 0 : -1} aria-selected={value === code}
      data-state={value === code ? 'active' : 'inactive'} onClick={() => onChange(code)}>
      {label}
    </button>)}
  </div>;
}

export function ViewTabs({ label, table, change }: {
  label: string; table: boolean; change(table: boolean): void;
}) {
  return <Segments label={label} value={table ? 'table' : 'cards'}
    options={[{ code: 'cards', label: '卡片' }, { code: 'table', label: '表格' }]}
    onChange={(value) => change(value === 'table')} />;
}

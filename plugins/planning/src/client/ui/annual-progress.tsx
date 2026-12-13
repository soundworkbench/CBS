import React, { type MouseEvent } from 'react';

type Section = { number: string; title: string; group: string; status: string };

export function sectionGroups<T extends Section>(sections: T[]) {
  const groups = new Map<string, T[]>();
  for (const section of sections) {
    const group = groups.get(section.group) ?? [];
    group.push(section);
    groups.set(section.group, group);
  }
  return [...groups];
}

export function sectionTone(status: string) {
  if (status === '已确认') return 'done';
  if (['已有数据', '已预填', '已填待确认'].includes(status)) return 'data';
  if (/^待(?:销售|人力|财务)/.test(status)) return 'waiting';
  return 'todo';
}

export function AnnualProgress<T extends Section>({ sections, label, href, onPick }: {
  sections: T[]; label: string; href(section: string): string;
  onPick?: (event: MouseEvent<HTMLAnchorElement>, section: string) => void;
}) {
  return <nav className="plan-progress" aria-label={label}>
    {sectionGroups(sections).map(([name, items]) => {
      const waiting = ['销售', '人力', '财务'].map((team) => ({
        team, count: items.filter(({ status }) => status.startsWith('待' + team)).length,
      })).filter(({ count }) => count > 0);
      return <div key={name} className="plan-progress-group">
        <div><strong>{name}</strong><span>{items.filter(({ status }) => status === '已确认').length}/{items.length}</span></div>
        <div className="plan-progress-pills">
          {items.map((section) => <a key={section.number} data-tone={sectionTone(section.status)}
            href={href(section.number)} onClick={onPick && ((event) => onPick(event, section.number))}
            title={section.title + ' · ' + section.status} aria-label={section.title + ' · ' + section.status} />)}
        </div>
        {waiting.length > 0 && <small>{waiting.map(({ team, count }) => '待' + team + ' ' + count).join(' · ')}</small>}
      </div>;
    })}
  </nav>;
}

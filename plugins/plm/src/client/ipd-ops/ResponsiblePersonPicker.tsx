import React, { useEffect, useId, useState } from 'react';
import { personName } from '../../shared/ipd-ops/person';
import { fetchIpdEmployeeDirectory } from '../ipd/ipdEngineApi';
import { CARD_STYLE, INPUT_STYLE, IPD_OPS_TOKENS } from './sharedStyles';

export type Person = { name: string; userId?: string | null; departmentName?: string };

export function ownerFields(person: Person) {
  return { ownerName: person.name, ownerUserId: person.userId ?? null,
    ...(person.departmentName && { ownerDepartmentName: person.departmentName }) };
}

export function assigneeFields(person: Person) {
  return { assigneeName: person.name, assigneeUserId: person.userId ?? null,
    ...(person.departmentName && { assigneeDepartmentName: person.departmentName }) };
}

interface Props {
  id?: string;
  label: string;
  value: Person;
  onChange: (next: Person) => void;
  disabled?: boolean;
  above?: boolean;
  testId?: string;
  placeholder?: string;
}

export function ResponsiblePersonPicker({ id, label, value, onChange, disabled, testId, above, placeholder }: Props) {
  const listId = useId();
  // Only selecting an option or using the clear button commits a change.
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<Person[]>([]);
  const [message, setMessage] = useState('');
  const [active, setActive] = useState(-1);
  const selected = personName(value.name);
  const open = query !== null && !disabled;
  const search = (query === selected ? '' : query ?? '').trim();
  const close = () => {
    setQuery(null);
    setActive(-1);
  };
  const select = (person: Person) => {
    onChange(person);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setItems([]);
    setMessage('正在查询员工目录…');
    const timer = setTimeout(async () => {
      try {
        const result = await fetchIpdEmployeeDirectory({ search, limit: 100 }, controller.signal);
        if (controller.signal.aborted) return;
        const options = result.items.flatMap(({ name, userId, departmentName }) => {
          const clean = personName(name);
          return clean ? [{ name: clean, userId, departmentName }] : [];
        });
        setItems(options);
        setMessage(options.length ? '' : '未找到匹配的员工');
      } catch {
        if (!controller.signal.aborted) setMessage('员工目录暂不可用，请稍后重试');
      }
    }, search ? 150 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, search]);

  useEffect(() => {
    if (active >= 0) document.getElementById(listId + '-' + active)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, listId]);

  return (
    <div style={{ position: 'relative', minWidth: 0 }}>
      <input id={id} type="text" role="combobox" data-person-picker autoComplete="off" aria-label={label} data-testid={testId}
        aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list"
        aria-activedescendant={open && items[active] ? listId + '-' + active : undefined}
        disabled={disabled} value={open ? query ?? selected : selected}
        title={value.departmentName}
        placeholder={placeholder ?? '搜索姓名或部门'} maxLength={64}
        style={{ ...INPUT_STYLE, width: '100%', paddingRight: 28 }}
        onFocus={e => { setQuery(selected); e.target.select(); }}
        onClick={() => { if (!open) setQuery(selected); }}
        onChange={e => { setQuery(e.target.value); setActive(-1); }}
        onBlur={close}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (open && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) setQuery(selected);
            else if (items.length) setActive(e.key === 'ArrowDown'
              ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1);
          } else if (open && e.key === 'Enter') {
            e.preventDefault();
            const option = items[active] ?? (items.length === 1 ? items[0] : undefined);
            if (option) select(option);
          }
        }}
      />
      {selected && !disabled && <button type="button" aria-label="清空责任人"
        style={{ position: 'absolute', right: 4, top: 5, background: 'transparent', border: 0,
          color: IPD_OPS_TOKENS.textSecondary, cursor: 'pointer' }}
        onClick={() => select({ name: '', userId: null })}>×</button>}
      {open && <div role="listbox" id={listId} aria-label={label + '候选列表'}
        style={{ ...CARD_STYLE, position: 'absolute', zIndex: 60, ...(above ? { bottom: '100%' } : { top: '100%' }), left: 0, minWidth: '100%',
          maxHeight: 200, overflowY: 'auto', padding: 4, fontSize: 13 }}>
        {message && <div role="status">{message}</div>}
        {items.map((item, index) => {
          const duplicate = items.some(other => other !== item && other.name === item.name);
          return <div key={item.userId ?? item.name + ':' + item.departmentName} role="option" id={listId + '-' + index}
            aria-selected={value.userId ? value.userId === item.userId : selected === item.name && value.departmentName === item.departmentName}
            onMouseDown={e => e.preventDefault()} onClick={() => select(item)} onMouseEnter={() => setActive(index)}
            style={{ padding: '6px 8px', cursor: 'pointer', background: index === active ? IPD_OPS_TOKENS.surfaceMuted : undefined }}>
            {item.name}{item.departmentName ? ' · ' + item.departmentName : duplicate && item.userId ? ' · #' + item.userId.slice(-4) : ''}
          </div>;
        })}
      </div>}
    </div>
  );
}

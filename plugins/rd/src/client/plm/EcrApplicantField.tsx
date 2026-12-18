import React, { useEffect, useState } from 'react';
import { searchPlmEmployeeDirectory } from './plmApi.js';

export function ApplicantField({ value, onChange, disabled }: {
  value: string;
  onChange: (name: string) => void;
  disabled: boolean;
}) {
  const id = React.useId();
  const [query, setQuery] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    setNames([]);
    if (query === null || !/^[\p{L}\p{M} ·.'’-]*$/u.test(query)) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchPlmEmployeeDirectory(query, 20);
        if (active) setNames([...new Set(result.items.map(item => item.name.trim()).filter(Boolean))]);
      } catch {
        // Manual entry remains available when the directory is unavailable.
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="plm-field" style={{ minWidth: 0 }}>
      <label htmlFor={id}>申请人</label>
      <input
        id={id}
        className="plm-input"
        list={id + '-names'}
        autoComplete="off"
        disabled={disabled}
        maxLength={80}
        placeholder="输入姓名或选择成员，留空使用本人姓名"
        value={value}
        onFocus={() => setQuery('')}
        onChange={event => {
          onChange(event.target.value);
          setQuery(event.target.value.trim());
        }}
      />
      <datalist id={id + '-names'}>
        {names.map(name => <option key={name} value={name} />)}
      </datalist>
    </div>
  );
}

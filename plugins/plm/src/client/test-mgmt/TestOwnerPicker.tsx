import React, { useEffect, useMemo, useState } from 'react';
import { RdSelect } from '../ui/RdSelect';
import type { TestEmployeeOption, TestMgmtApiClient } from './testMgmtApi';

export interface TestOwnerPickerProps {
  api: TestMgmtApiClient;
  id: string;
  ariaLabel?: string;
  enabled: boolean;
  ownerUserId: string | null;
  ownerName: string;
  disabled?: boolean;
  onChange: (next: { ownerUserId: string | null; ownerName: string }) => void;
}

export function TestOwnerPicker({
  api,
  id,
  ariaLabel = '负责人',
  enabled,
  ownerUserId,
  ownerName,
  disabled,
  onChange,
}: TestOwnerPickerProps) {
  const [employees, setEmployees] = useState<TestEmployeeOption[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled || loaded) return;
    let cancelled = false;
    void api
      .listEmployees({ limit: 200 })
      .then((list) => {
        if (!cancelled) {
          setEmployees(list);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled, loaded]);

  const encodedValue = useMemo(() => {
    if (ownerUserId) return `uid:${ownerUserId}`;
    if (ownerName.trim()) return `name:${ownerName.trim()}`;
    return '';
  }, [ownerUserId, ownerName]);

  const options = useMemo(() => {
    const list: Array<{ value: string; label: string }> = [{ value: '', label: '未指定负责人' }];
    const seen = new Set<string>();
    for (const emp of employees) {
      const value = emp.userId ? `uid:${emp.userId}` : `name:${emp.name}`;
      if (seen.has(value)) continue;
      seen.add(value);
      const label = emp.departmentName ? `${emp.name}（${emp.departmentName}）` : emp.name;
      list.push({ value, label });
    }
    if (encodedValue && !seen.has(encodedValue)) {
      list.push({ value: encodedValue, label: ownerName.trim() || ownerUserId || '当前负责人' });
    }
    return list;
  }, [employees, encodedValue, ownerName, ownerUserId]);

  const handleValueChange = (val: string) => {
    if (!val) {
      onChange({ ownerUserId: null, ownerName: '' });
      return;
    }
    if (val.startsWith('uid:')) {
      const uid = val.slice(4);
      const matched = employees.find((e) => e.userId === uid);
      onChange({ ownerUserId: uid, ownerName: matched?.name ?? ownerName });
      return;
    }
    const name = val.startsWith('name:') ? val.slice(5) : val;
    const matched = employees.find((e) => e.name === name);
    onChange({ ownerUserId: matched?.userId ?? null, ownerName: name });
  };

  return (
    <RdSelect
      id={id}
      aria-label={ariaLabel}
      value={encodedValue}
      disabled={disabled}
      onValueChange={handleValueChange}
      options={options}
    />
  );
}

import React from 'react';
import { TASK_TEXT_MAX_LENGTH, type IpdTaskRecord } from '../../shared/ipd-ops/index';
import { IPD_OPS_TOKENS, TEXTAREA_STYLE } from './sharedStyles';

const fields = [
  ['description', '任务描述'],
  ['progress', '任务进展'],
] as const;

export function TaskTextFields({ task }: { task?: IpdTaskRecord }) {
  return <>
    {fields.map(([name, label]) => (
      <label key={name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>{label}</span>
        <textarea aria-label={label} name={name} rows={3} maxLength={TASK_TEXT_MAX_LENGTH}
          defaultValue={task?.[name] ?? ''} style={TEXTAREA_STYLE} />
      </label>
    ))}
  </>;
}

export function readTaskText(form: HTMLFormElement, task?: IpdTaskRecord) {
  const data = new FormData(form);
  const patch: Partial<Pick<IpdTaskRecord, 'description' | 'progress'>> = {};
  for (const [name] of fields) {
    const value = String(data.get(name) ?? '').trim();
    if (value !== (task?.[name] ?? '').replace(/\r\n?/g, '\n').trim()) patch[name] = value || null;
  }
  return patch;
}

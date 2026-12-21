import React from 'react';
import { FormField } from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import { INPUT_STYLE } from './sharedStyles';

// Keep the task drawer independent of the full workflow template bundle.
const PRODUCT_DEV_FLOW_ROLES = [
  'ID代表', '产品经理', '品质代表', '工程代表', '市场经理', '测试代表', '生产',
  '硬件代表', '系统工程师', '结构代表', '软件代表', '采购代表', '销售代表', '项目经理',
];

export function TaskRole({ value, onChange, disabled }: {
  value: string; onChange: (role: string) => void; disabled: boolean;
}) {
  const roles = new Set(['', '研发工程师', ...PRODUCT_DEV_FLOW_ROLES, value]);
  return (
    <FormField label="负责角色">
      <RdSelect
        aria-label="负责角色"
        disabled={disabled}
        value={value}
        onValueChange={onChange}
        options={Array.from(roles, role => ({ value: role, label: role || '未指定' }))}
        style={{ ...INPUT_STYLE, width: '100%' }}
      />
    </FormField>
  );
}

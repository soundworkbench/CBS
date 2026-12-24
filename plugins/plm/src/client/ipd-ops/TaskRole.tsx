import React from 'react';
import { FormField } from '@soundworkbench/workbench-kit';
import { productDevFlowRoleLabels } from '../../shared/access-control/roles';
import { RdSelect } from '../ui/RdSelect';
import { INPUT_STYLE } from './sharedStyles';

// Keep the task drawer independent of the full workflow template bundle.
const PRODUCT_DEV_FLOW_ROLES = productDevFlowRoleLabels;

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

import React, { useState } from 'react';
import {
  Button, Checkbox, Label, WorkbenchDataCard, WorkbenchDataTable, WorkbenchDataTableToolbar,
  WorkbenchPageHeader, WorkbenchPageShell, WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { ontologyWords } from './i18n';
import styles from '@ontology/style';

type Preview = 'default' | 'loading' | 'empty' | 'error';

// Keep the gallery independent of the host API, viewer cache and business page hooks.
export function DesignSystem({ chinese }: { chinese: boolean }) {
  const [preview, setPreview] = useState<Preview>('default');
  const [disabled, setDisabled] = useState(false);
  const [filter, setFilter] = useState('');
  const [clicks, setClicks] = useState(0);
  const title = ontologyWords(chinese).components;
  const search = chinese ? '筛选组件' : 'Filter components';
  const rows = [
    { name: 'Button', purpose: chinese ? '触发操作' : 'Trigger an action' },
    { name: 'Checkbox', purpose: chinese ? '切换选项' : 'Toggle an option' },
    { name: 'WorkbenchTabs', purpose: chinese ? '切换视图' : 'Switch views' },
  ];
  const keyword = filter.trim().toLowerCase();
  return <section className="cry-ont-root" aria-label={title}>
    <style>{styles}</style>
    <WorkbenchPageShell>
      <WorkbenchPageHeader title={title} description={chinese
        ? '所有示例均在当前页面运行，刷新后恢复初始状态。'
        : 'Examples run locally and reset when you refresh the page.'} />
      <WorkbenchDataCard title={chinese ? '按钮与复选框' : 'Buttons and checkboxes'}
        actions={<Label><Checkbox checked={disabled} onCheckedChange={value => setDisabled(value === true)} />
          {chinese ? '禁用按钮' : 'Disable buttons'}</Label>}>
        <div className="ont-actions p-4">
          <Button type="button" disabled={disabled} onClick={() => setClicks(value => value + 1)}>
            {chinese ? '点击示例' : 'Try button'}
          </Button>
          <Button type="button" variant="outline" disabled={disabled} onClick={() => setClicks(0)}>
            {chinese ? '重置' : 'Reset'}
          </Button>
          <output className="self-center">{chinese ? `已点击 ${clicks} 次` : `Clicks · ${clicks}`}</output>
        </div>
      </WorkbenchDataCard>
      <WorkbenchDataCard title={chinese ? '表格与筛选' : 'Table and filter'}
        toolbar={<WorkbenchTabs<Preview> label={chinese ? '表格状态' : 'Table state'} value={preview} onChange={setPreview}
          items={[
            { key: 'default', label: chinese ? '默认' : 'Default' },
            { key: 'loading', label: chinese ? '加载中' : 'Loading' },
            { key: 'empty', label: chinese ? '空数据' : 'Empty' },
            { key: 'error', label: chinese ? '失败' : 'Error' },
          ]} />}>
        <WorkbenchDataTable label={chinese ? '组件目录' : 'Component catalog'} rowKey={row => row.name}
          toolbar={<WorkbenchDataTableToolbar search={{ 'aria-label': search, placeholder: search, value: filter,
            onChange: event => setFilter(event.target.value) }} />}
          rows={preview === 'empty' ? [] : rows.filter(row => (row.name + ' ' + row.purpose).toLowerCase().includes(keyword))}
          pagination={null} loading={preview === 'loading'} empty={chinese ? '没有匹配的组件' : 'No matching components'}
          error={preview === 'error' ? (chinese ? '示例加载失败' : 'Example failed to load') : undefined}
          onRetry={() => setPreview('default')} columns={[
            { key: 'name', header: chinese ? '组件' : 'Component', cell: row => row.name },
            { key: 'purpose', header: chinese ? '用途' : 'Purpose', cell: row => row.purpose },
          ]} />
      </WorkbenchDataCard>
    </WorkbenchPageShell>
  </section>;
}

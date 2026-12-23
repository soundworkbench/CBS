import React, { useState } from 'react';
import { Button, Input, Select } from '@soundworkbench/workbench-kit';
import { rmaSlaHours, type QmsRmaSla } from '../../shared/runtimeSettings';
import type { RmaRegistration } from '../api';
import { channelLabels, choices, severityLabels } from './rmaLabels';

const fields = [
  ['title', '客诉标题', 200], ['partCode', '料号', 80], ['partName', '品名', 200],
  ['serialNo', '序列号', 100], ['lotNo', '批次', 100], ['linkedPlmIssueCode', '研发缺陷编号', 80],
] as const;

export function RmaRegistrationForm({ busy, sla, submit }: {
  busy: boolean; sla: QmsRmaSla; submit(data: RmaRegistration): void;
}) {
  const [draft, setDraft] = useState<RmaRegistration>({
    title: '', partCode: '', sourceChannel: 'customer_complaint', severity: 'single_unit',
    serialNo: '', lotNo: '', customerRef: '',
  });
  const ref = draft.customerRef.trim();
  const invalid = !/^[A-Za-z0-9_-]*$/.test(ref) || /\d{7}/.test(ref.replace(/[-_]/g, ''));
  const ready = !!draft.title.trim() && !!draft.partCode.trim() && !invalid && !busy;
  return <form className="qms-form-stack" onSubmit={e => {
    e.preventDefault();
    if (ready) submit({ ...draft, customerRef: ref, linkedPlmIssueCode: draft.linkedPlmIssueCode?.trim() || undefined });
  }}>
    <div className="qms-form-row-2">
      <div className="qms-field">来源渠道
        <Select<RmaRegistration['sourceChannel']> label="来源渠道" value={draft.sourceChannel} options={choices(channelLabels)}
          onValueChange={sourceChannel => setDraft({ ...draft, sourceChannel })} />
      </div>
      <div className="qms-field">严重级别 · SLA {rmaSlaHours(sla, draft.severity)}h
        <Select<RmaRegistration['severity']> label="严重级别" value={draft.severity} options={choices(severityLabels).map(({ value, label }) =>
          ({ value, label: label + ' · ' + rmaSlaHours(sla, value) + 'h' }))}
          onValueChange={severity => setDraft({ ...draft, severity })} />
      </div>
      {fields.map(([key, label, max]) => <label className="qms-field" key={key}>{label}
        <Input required={key === 'title' || key === 'partCode'} maxLength={max} value={draft[key] ?? ''}
          onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      </label>)}
    </div>
    <label className="qms-field">脱敏客户代号
      <Input maxLength={80} value={draft.customerRef} aria-invalid={invalid} aria-describedby="qms-ref-help"
        onChange={e => setDraft({ ...draft, customerRef: e.target.value })} />
    </label>
    <span id="qms-ref-help" className="qms-muted-text">严禁填写手机号或邮箱，仅支持英文字母、数字、下划线和连字符。</span>
    {invalid && <span role="alert">客户代号格式不合规，请删除联系方式及连续七位以上数字。</span>}
    <Button type="submit" disabled={!ready}>提交客诉</Button>
  </form>;
}

import React, { useCallback, useState } from 'react';
import { Button, Checkbox, DetailDrawer, Input, Select, Textarea } from '@soundworkbench/workbench-kit';
import {
  QMS_AUDIT_TYPES, QMS_CLAUSE_RESULTS, QMS_FINDING_SEVERITIES, QMS_STANDARD_SETS,
  type QmsAudit, type QmsAuditFinding, type QmsAuditSummary,
} from '../../shared/compliance';
import { createAudit, createAuditFinding, getAudit, updateAuditChecklist } from '../api';
import { AuditSelection } from './AuditSelection';
import { auditTypes, results, severities, standards } from './auditLabels';
import { options, ReadState, useComplianceQuery, useComplianceWrite } from './compliance';

export type AuditTarget = 'create' | 'finding' | number;
type EditorProps = { busy: boolean; submit(write: () => Promise<string>): void };

function PlanForm({ busy, submit }: EditorProps) {
  const [auditType, setType] = useState<QmsAudit['auditType']>('internal');
  const [standardSet, setStandard] = useState<QmsAudit['standardSet']>('iso9001');
  return <form className="qms-form-stack" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    submit(async () => {
      const { item } = await createAudit({ auditType, standardSet, title: String(data.get('title')).trim(),
        plannedDate: String(data.get('date')), auditScope: String(data.get('scope')).trim() });
      return '已新建审核计划 ' + item.auditCode;
    });
  }}>
    <label className="qms-field">项目名称<Input name="title" required maxLength={200} /></label>
    <div className="qms-form-row-2">
      <div className="qms-field">审核类型
        <Select<typeof auditType> label="审核类型" value={auditType} onValueChange={setType} options={options(QMS_AUDIT_TYPES, auditTypes)} />
      </div>
      <div className="qms-field">标准体系
        <Select<typeof standardSet> label="标准体系" value={standardSet} onValueChange={setStandard} options={options(QMS_STANDARD_SETS, standards)} />
      </div>
    </div>
    <label className="qms-field">计划日期<Input name="date" type="date" required /></label>
    <label className="qms-field">审核范围<Textarea name="scope" maxLength={2000} /></label>
    <Button type="submit" disabled={busy}>保存审核计划</Button>
  </form>;
}

function FindingForm({ plan, busy, submit }: EditorProps & { plan: QmsAuditSummary }) {
  const [clauseCode, setClause] = useState(plan.checklistJson[0]?.clauseCode ?? '');
  const [severity, setSeverity] = useState<QmsAuditFinding['severity']>('minor_nc');
  const [description, setDescription] = useState('');
  const [evidence, setEvidence] = useState('');
  return <form className="qms-form-stack" onSubmit={event => {
    event.preventDefault();
    submit(async () => {
      const { item } = await createAuditFinding({
        auditId: plan.id, rowVersion: plan.rowVersion, clauseCode, severity,
        description: description.trim(), evidenceSummary: evidence.trim(),
      });
      return '已登记不符合项 ' + item.findingCode;
    });
  }}>
    <div className="qms-field">关联条款
      <Select label="关联条款" value={clauseCode} onValueChange={setClause}
        options={plan.checklistJson.map(c => ({ value: c.clauseCode, label: c.clauseCode + ' · ' + c.clauseTitle }))} />
    </div>
    <div className="qms-field">发现等级
      <Select<typeof severity> label="发现等级" value={severity} onValueChange={setSeverity} options={options(QMS_FINDING_SEVERITIES, severities)} />
    </div>
    <label className="qms-field">问题描述<Textarea required maxLength={2000} value={description}
      onChange={e => setDescription(e.target.value)} /></label>
    <label className="qms-field">证据摘要<Textarea maxLength={2000} value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
    <Button type="submit" disabled={busy || !clauseCode || !description.trim()}>保存不符合项</Button>
  </form>;
}

function Checklist({ plan, edit, busy, submit }: EditorProps & { plan: QmsAuditSummary; edit: boolean }) {
  const [clauses, setClauses] = useState(plan.checklistJson);
  const [enabled, setEnabled] = useState(plan.readOnlyPackEnabled);
  const [codes, setCodes] = useState(plan.packEvidenceCodesJson.join('\n'));
  const canMark = edit && plan.status !== 'closed';
  const changed = clauses.filter((c, i) => c.result !== plan.checklistJson[i].result || c.note !== plan.checklistJson[i].note);
  const whitelist = [...new Set(codes.split(/\r?\n/).map(code => code.trim()).filter(Boolean))];
  const invalid = whitelist.length > 200 || whitelist.some(code => code.length > 80);
  return <div className="qms-form-stack">
    <h3 className="qms-section-title">{plan.auditCode} · {plan.title}</h3>
    {plan.auditScope && <p className="qms-compliance-text">{plan.auditScope}</p>}
    <div className="qms-muted-text">{standards[plan.standardSet]} · 已闭环 {plan.closedFindingCount} / {plan.findingCount}</div>
    <h3 className="qms-section-title">条款检查表</h3>
    {clauses.map((clause, i) => <div className="qms-field" key={clause.clauseCode}>
      <div className="qms-inline-row">
        {clause.clauseCode} · {clause.clauseTitle}
        {canMark ? <Select<typeof clause.result> label={'条款打标 ' + clause.clauseCode} value={clause.result} disabled={busy}
          options={options(QMS_CLAUSE_RESULTS, results)}
          onValueChange={result => setClauses(rows => rows.map((row, j) => j === i ? { ...row, result } : row))} />
          : <span>{results[clause.result]}</span>}
      </div>
      {canMark ? <Input aria-label={'检查备注 ' + clause.clauseCode} value={clause.note ?? ''} placeholder="检查备注（选填）"
        maxLength={2000} disabled={busy} onChange={event => {
          const note = event.target.value;
          setClauses(rows => rows.map((row, j) => j === i ? { ...row, note } : row));
        }} /> : clause.note}
    </div>)}
    {edit && <>
      <label className="qms-field">白名单证据编号
        <Textarea placeholder="每行一个受控文件编号或裁决凭证编号" disabled={busy} value={codes}
          onChange={event => setCodes(event.target.value)} />
      </label>
      {invalid && <span role="alert">最多 200 个编号，每个编号不超过 80 个字符。</span>}
      <label className="qms-inline-row">
        <Checkbox checked={enabled} disabled={busy} onCheckedChange={value => setEnabled(value === true)} />
        启用只读迎审资料包
      </label>
      <Button disabled={busy || invalid} onClick={() => submit(async () => {
        await updateAuditChecklist({ id: plan.id, rowVersion: plan.rowVersion,
          checklistJson: canMark && changed.length ? changed : undefined,
          readOnlyPackEnabled: enabled, packEvidenceCodesJson: whitelist });
        return '已保存检查表与迎审配置 ' + plan.auditCode;
      })}>保存检查表与迎审配置</Button>
    </>}
  </div>;
}

function PlanDetail({ id, ...props }: EditorProps & { id: number; edit: boolean }) {
  const detail = useComplianceQuery(useCallback((signal: AbortSignal) => getAudit(id, signal), [id]));
  return detail.data ? <Checklist plan={detail.data.item} {...props} /> : <ReadState {...detail} />;
}

export function AuditDrawer({ target, edit, close, done }: {
  target: AuditTarget; edit: boolean; close(): void; done(message: string): void;
}) {
  const { busy, error, save } = useComplianceWrite();
  const props: EditorProps = { busy, submit: write => save(async () => done(await write())) };
  return <DetailDrawer open size="md" onOpenChange={open => { if (!open && !busy) close(); }}
    title={target === 'create' ? '新建审核计划' : target === 'finding' ? '登记不符合项' : '审核计划详情'}
    footer={error && <div role="alert">{error}</div>}>
    {target === 'create' && edit && <PlanForm {...props} />}
    {target === 'finding' && edit && <AuditSelection>{plan => <FindingForm plan={plan} {...props} />}</AuditSelection>}
    {typeof target === 'number' && <PlanDetail id={target} edit={edit} {...props} />}
  </DetailDrawer>;
}

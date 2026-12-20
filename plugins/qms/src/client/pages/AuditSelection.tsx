import React, { useCallback, useState } from 'react';
import { Select } from '@soundworkbench/workbench-kit';
import type { QmsAuditSummary } from '../../shared/compliance';
import { QMS_DECISION_TYPE_LABELS, QMS_DECISION_VERDICT_LABELS, QMS_TRUST_LEVEL_LABELS } from '../../shared/inspection';
import { getAuditReadOnlyPack, listAudits } from '../api';
import { findingStatuses, results, severities } from './auditLabels';
import { levelLabels, ReadState, useComplianceQuery } from './compliance';

async function selectableAudits(pack: boolean, signal: AbortSignal) {
  const plans: QmsAuditSummary[] = [];
  for (let page = 1; ; page++) {
    const result = await listAudits({ page, pageSize: 100, readOnlyPackEnabled: pack || undefined }, signal);
    plans.push(...result.items);
    if (signal.aborted || !result.items.length || plans.length >= result.total) break;
  }
  return plans.filter(plan => pack ? plan.readOnlyPackEnabled : plan.status !== 'closed');
}

export function AuditSelection({ pack = false, children }: {
  pack?: boolean; children(plan: QmsAuditSummary): React.ReactNode;
}) {
  const [id, setId] = useState('');
  const list = useComplianceQuery(useCallback((signal: AbortSignal) => selectableAudits(pack, signal), [pack]));
  if (!list.data) return <ReadState {...list} />;
  const plan = list.data.find(row => String(row.id) === id) ?? list.data[0];
  if (!plan) return <p role="status">{pack ? '暂无启用迎审的审核，受控资料已隔离。' : '暂无可登记的审核，请先新建审核计划。'}</p>;
  return <div className="qms-form-stack">
    <div className="qms-inline-row">{pack ? '只读迎审资料包' : '所属审核'}
      <Select label={pack ? '选择迎审审核' : '所属审核'} value={String(plan.id)} onValueChange={setId}
        options={list.data.map(row => ({ value: String(row.id), label: row.auditCode + ' · ' + row.title }))} />
    </div>
    <React.Fragment key={plan.id}>{children(plan)}</React.Fragment>
  </div>;
}

export function ReadOnlyPack({ plan }: { plan: QmsAuditSummary }) {
  const query = useComplianceQuery(useCallback((signal: AbortSignal) => getAuditReadOnlyPack(plan.id, signal), [plan.id]));
  const pack = query.data;
  if (!pack) return <ReadState {...query} />;
  if (!plan.readOnlyPackEnabled || pack.audit.auditCode !== plan.auditCode) {
    return <div role="alert">迎审资料与所选审核不匹配，资料已隔离。</div>;
  }
  const allowed = new Set(plan.packEvidenceCodesJson);
  const documents = pack.documents.filter(row => allowed.has(row.docCode));
  const proofs = pack.decisionProofs.filter(row => allowed.has(row.proofCode));
  return <div className="qms-form-row-2 qms-pack" aria-label="只读迎审资料">
    <section className="qms-section-box">
      <h3 className="qms-section-title">审核条款</h3>
      {pack.audit.checklistJson.map(row => <div key={row.clauseCode}>
        {row.clauseCode} · {row.clauseTitle} · {results[row.result]}
        {row.note && <p className="qms-muted-text">{row.note}</p>}
      </div>)}
    </section>
    <section className="qms-section-box">
      <h3 className="qms-section-title">发现项摘要</h3>
      {!pack.findings.length && '暂无发现项'}
      {pack.findings.map(row => <div key={row.findingCode}>
        {row.findingCode} · {row.clauseCode} · {severities[row.severity]} · {findingStatuses[row.status]}
        <p>{row.description}</p>{row.evidenceSummary && <p className="qms-muted-text">{row.evidenceSummary}</p>}
      </div>)}
    </section>
    <section className="qms-section-box">
      <h3 className="qms-section-title">受控文档</h3>
      {!documents.length && '白名单内暂无生效文件'}
      {documents.map(row => <div key={row.docCode}>
        {row.docCode} · {row.revision} · {levelLabels[row.docLevel]} · {row.title}
        <p className="qms-compliance-text">{row.contentSummary}</p>
      </div>)}
    </section>
    <section className="qms-section-box">
      <h3 className="qms-section-title">不可变裁决凭证</h3>
      {!proofs.length && '白名单内暂无裁决凭证'}
      {proofs.map(row => <div key={row.proofCode}>
        {row.proofCode} · {QMS_DECISION_TYPE_LABELS[row.decisionType]} · {QMS_DECISION_VERDICT_LABELS[row.verdict]}
        <p>{QMS_TRUST_LEVEL_LABELS[row.trustLevel]} · 规则版本 {row.ruleVersion} · {row.issuedAt.slice(0, 10)}</p>
        <code className="qms-muted-text">SHA-256 · {row.canonicalSha256}</code>
      </div>)}
    </section>
  </div>;
}

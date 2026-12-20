import React, { useEffect, useState } from 'react';
import { canonicalizeJson } from '../../shared/canonicalizeJson';
import type { QmsDecisionProof, QmsProofVerification } from '../../shared/inspection';
import type { QmsRmaCase, QmsRmaExternalReport } from '../../shared/rma';
import { fetchQmsDecisionProofDetail } from '../api';
import { DecisionProofBlock, formatIsoDateTime } from '../components/DecisionProofBlock';
import { blameLabels, errorMessage } from './rmaLabels';

async function verifyOffline(proof: QmsDecisionProof): Promise<QmsProofVerification> {
  if (!globalThis.crypto?.subtle) throw new Error('请在安全上下文中离线验签');
  const { id, canonicalSha256: expectedSha256, ...payload } = proof;
  const bytes = new TextEncoder().encode(canonicalizeJson(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actualSha256 = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  return {
    valid: actualSha256 === expectedSha256, expectedSha256, actualSha256,
    ruleVersion: proof.ruleVersion, trustLevel: proof.trustLevel,
  };
}

// Only a proof for this exact customer-facing snapshot can be verified or exported.
function reportProof(proof: QmsDecisionProof, item: QmsRmaCase, report: QmsRmaExternalReport) {
  const { id, proofCode, decisionType, subjectType, subjectId, subjectCode, ruleVersion,
    trustLevel, verdict, checksJson, canonicalSha256, issuedBy, issuedAt } = proof;
  const { rmaCode, partName, serialNo, blameCategory, rootCauseSummary, preventiveAction, issuedAt: date } = report;
  const inputSnapshotJson = { rmaCode, partName, serialNo, blameCategory, rootCauseSummary, preventiveAction, issuedAt: date };
  const { capaClosed, exVerified } = checksJson;
  const safeProof = {
    id, proofCode, decisionType, subjectType, subjectId, subjectCode, ruleVersion, trustLevel, verdict,
    inputSnapshotJson, checksJson: { capaClosed, exVerified }, canonicalSha256, issuedBy, issuedAt,
  };
  if (id !== item.proofId || proofCode !== item.proofCode || decisionType !== 'rma_external_report'
    || subjectType !== 'qms_rma_cases' || subjectId !== item.id || subjectCode !== item.rmaCode
    || rmaCode !== item.rmaCode || canonicalizeJson(safeProof) !== canonicalizeJson(proof)) {
    throw new Error('凭证与当前对外报告不匹配，已禁止导出');
  }
  return safeProof;
}

export function RmaReport({ item, report }: { item: QmsRmaCase; report: QmsRmaExternalReport }) {
  const [proof, setProof] = useState<QmsDecisionProof | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!item.proofId) return;
    const controller = new AbortController();
    fetchQmsDecisionProofDetail({ id: item.proofId }, controller.signal).then(result => {
      if (!controller.signal.aborted) setProof(reportProof(result.item, item, report));
    }).catch(err => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    });
    return () => controller.abort();
  }, [item, report]);

  return <section className="qms-form-stack">
    <div className="qms-section-box">
      <h3 className="qms-section-title">对外整改说明 · {report.rmaCode}</h3>
      <span>{report.partName || '未填写品名'} · {report.serialNo || '未填写序列号'} · {blameLabels[report.blameCategory]}</span>
      <div>根因摘要：{report.rootCauseSummary}</div>
      <div>预防措施：{report.preventiveAction}</div>
      <span className="qms-muted-text">签发于 {formatIsoDateTime(report.issuedAt)} UTC · {item.proofCode}</span>
    </div>
    <DecisionProofBlock proof={proof} error={error} loading={!!item.proofId && !proof && !error}
      showSnapshots={false} onVerify={verifyOffline} verifyLabel="离线验签复算" exportLabel="导出 JSON" />
  </section>;
}

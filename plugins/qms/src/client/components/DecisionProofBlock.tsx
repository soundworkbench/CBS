import React, { useState } from 'react';
import { canonicalizeJson } from '../../shared/canonicalizeJson';
import { CheckCircle2, Download, ShieldCheck, ShieldX } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import {
  QMS_DECISION_TYPE_LABELS,
  QMS_DECISION_VERDICT_LABELS,
  QMS_TRUST_LEVEL_LABELS,
  type QmsDecisionProof,
  type QmsDecisionVerdict,
  type QmsProofVerification,
  type QmsTrustLevel,
} from '../../shared/inspection';

export async function verifyOffline(proof: QmsDecisionProof): Promise<QmsProofVerification> {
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

export function trustLevelTone(level: QmsTrustLevel): 'ok' | 'info' | 'warn' {
  if (level === 'constitutional_proven') return 'ok';
  if (level === 'certified_rule') return 'info';
  return 'warn';
}

export function decisionVerdictTone(verdict: QmsDecisionVerdict): 'ok' | 'danger' | 'warn' {
  if (verdict === 'pass') return 'ok';
  if (verdict === 'blocked') return 'danger';
  return 'warn';
}

export function formatIsoDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
}

export function downloadProofJson(proof: QmsDecisionProof): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob([JSON.stringify(proof, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${proof.proofCode}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export interface DecisionProofBlockProps {
  readonly proof: QmsDecisionProof | null;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onVerify: (proof: QmsDecisionProof) => Promise<QmsProofVerification>;
  readonly onExport?: (proof: QmsDecisionProof) => void;
  readonly showSnapshots?: boolean;
  readonly allowOffline?: boolean;
  readonly verifyLabel?: string;
  readonly exportLabel?: string;
}

export function DecisionProofBlock({
  proof,
  loading = false,
  error = null,
  onVerify,
  onExport = downloadProofJson,
  showSnapshots = true,
  allowOffline = false,
  verifyLabel = '复算验签',
  exportLabel = '导出凭证 (.json)',
}: DecisionProofBlockProps) {
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<QmsProofVerification | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleVerify = async (verify = onVerify) => {
    if (!proof) return;
    setVerifying(true);
    setVerifyError(null);
    setVerification(null);
    try {
      const res = await verify(proof);
      setVerification(res);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : '复算验签失败，请稍后重试');
    } finally {
      setVerifying(false);
    }
  };

  if (loading) {
    return (
      <div className="qms-section-box" data-testid="qms-decision-proof-block">
        <h3 className="qms-section-title">可离线复核裁决凭证</h3>
        <div className="qms-muted-text">正在加载裁决凭证…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="qms-section-box" data-testid="qms-decision-proof-block">
        <h3 className="qms-section-title">可离线复核裁决凭证</h3>
        <Alert variant="destructive" role="alert">
          <AlertTitle>凭证加载失败</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!proof) {
    return (
      <div className="qms-section-box" data-testid="qms-decision-proof-block">
        <h3 className="qms-section-title">可离线复核裁决凭证</h3>
        <div className="qms-muted-text">暂无关联裁决凭证</div>
      </div>
    );
  }

  return (
    <div className="qms-section-box" data-testid="qms-decision-proof-block">
      <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
        <h3 className="qms-section-title">可离线复核裁决凭证</h3>
        <div className="qms-inline-row">
          <StatusPill tone={trustLevelTone(proof.trustLevel)}>
            {QMS_TRUST_LEVEL_LABELS[proof.trustLevel]}
          </StatusPill>
          <StatusPill tone={decisionVerdictTone(proof.verdict)}>
            {QMS_DECISION_VERDICT_LABELS[proof.verdict]}
          </StatusPill>
        </div>
      </div>

      <div className="qms-detail-kv">
        <div className="qms-kv-item">
          <span className="qms-kv-label">凭证编号</span>
          <span className="qms-kv-value qms-code-mono">{proof.proofCode}</span>
        </div>
        <div className="qms-kv-item">
          <span className="qms-kv-label">裁决类型</span>
          <span className="qms-kv-value">{QMS_DECISION_TYPE_LABELS[proof.decisionType]}</span>
        </div>
        <div className="qms-kv-item">
          <span className="qms-kv-label">规则版本</span>
          <span className="qms-kv-value qms-code-mono">{proof.ruleVersion}</span>
        </div>
        <div className="qms-kv-item">
          <span className="qms-kv-label">签发人 / 时间</span>
          <span className="qms-kv-value">
            {proof.issuedBy} · {formatIsoDateTime(proof.issuedAt)}
          </span>
        </div>
      </div>

      <div className="qms-token-box">
        <span className="qms-kv-label">规范摘要哈希 (SHA-256)</span>
        <div className="qms-token-value">{proof.canonicalSha256}</div>
      </div>

      <div className="qms-inline-row">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={verifying}
          onClick={() => void handleVerify()}
        >
          <ShieldCheck size={14} aria-hidden />
          {verifying ? '正在复算验签…' : verifyLabel}
        </Button>
        {allowOffline && <Button type="button" size="sm" variant="outline" disabled={verifying}
          onClick={() => void handleVerify(verifyOffline)}>离线验签复算</Button>}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onExport(proof)}
        >
          <Download size={14} aria-hidden />
          {exportLabel}
        </Button>
      </div>

      {verifyError ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>验签异常</AlertTitle>
          <AlertDescription>{verifyError}</AlertDescription>
        </Alert>
      ) : null}

      {verification ? (
        <Alert variant={verification.valid ? 'default' : 'destructive'} role="status">
          <AlertTitle>
            <span className="qms-inline-row">
              {verification.valid ? <CheckCircle2 size={14} aria-hidden /> : <ShieldX size={14} aria-hidden />}
              {verification.valid ? '验签通过：凭证摘要完整未篡改' : '验签不通过：凭证摘要与规范复算不一致'}
            </span>
          </AlertTitle>
          <AlertDescription>
            <div>可信度分级：{QMS_TRUST_LEVEL_LABELS[verification.trustLevel]} · 规则版本：{verification.ruleVersion}</div>
            <div className="qms-code-mono">复算摘要：{verification.actualSha256}</div>
          </AlertDescription>
        </Alert>
      ) : null}

      {showSnapshots ? (
        <div className="qms-form-stack">
          <div className="qms-field">
            <span className="qms-kv-label">输入规范快照</span>
            <pre className="qms-json-pre">{JSON.stringify(proof.inputSnapshotJson, null, 2)}</pre>
          </div>
          <div className="qms-field">
            <span className="qms-kv-label">规则核验明细</span>
            <pre className="qms-json-pre">{JSON.stringify(proof.checksJson, null, 2)}</pre>
          </div>
        </div>
      ) : null}
    </div>
  );
}

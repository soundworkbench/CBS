import React from 'react';
import type {
  PlmCertType,
  PlmComplianceCert,
  PlmQualitySeverity,
  PlmQualityStage,
  PlmQualityStatus,
  PlmRequirementTestResult,
} from '../../../shared/plm/index.js';

export type PlmQualitySubTab = 'quality' | 'rtm' | 'certs' | 'rma_pilot' | 'dfmea_lab';

export const QUALITY_SUBTABS: Array<{ key: PlmQualitySubTab; label: string }> = [
  { key: 'quality', label: '质量整改' },
  { key: 'rtm', label: '需求追踪' },
  { key: 'certs', label: '认证与二供' },
  { key: 'rma_pilot', label: 'RMA试制' },
  { key: 'dfmea_lab', label: 'DFMEA' },
];

export const QUALITY_STAGES: PlmQualityStage[] = ['EVT', 'DVT', 'PVT', '量产'];
export const QUALITY_SEVERITIES: PlmQualitySeverity[] = ['S0致命', 'S1严重', 'S2一般'];
export const QUALITY_STATUS_LABELS: Record<PlmQualityStatus, string> = {
  open: '待分析',
  analyzing: '8D 分析中',
  capa_pending: 'CAPA 整改中',
  verifying: '验证回归中',
  closed: '已闭环',
};

export const CERT_TYPES: PlmCertType[] = [
  '防爆Ex',
  'CE',
  'FCC',
  '计量型式批准',
  'EMC',
  'RoHS',
  'REACH',
];

export const TEST_RESULT_LABELS: Record<PlmRequirementTestResult, string> = {
  pending: '待验证',
  pass: '通过',
  fail: '不通过',
};

export function renderSeverityBadge(sev: PlmQualitySeverity) {
  if (sev === 'S0致命') {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        S0 致命
      </span>
    );
  }
  if (sev === 'S1严重') {
    return (
      <span className="cs-badge cs-badge--warning">
        <i className="cs-dot" />
        S1 严重
      </span>
    );
  }
  return <span className="cs-badge">S2 一般</span>;
}

export function renderQualityStatusBadge(st: PlmQualityStatus) {
  if (st === 'closed') {
    return (
      <span className="cs-badge cs-badge--success">
        <i className="cs-dot" />
        已闭环
      </span>
    );
  }
  if (st === 'verifying') {
    return (
      <span className="cs-badge cs-badge--info">
        <i className="cs-dot" />
        验证回归中
      </span>
    );
  }
  return (
    <span className="cs-badge cs-badge--warning">
      <i className="cs-dot" />
      {QUALITY_STATUS_LABELS[st] ?? st}
    </span>
  );
}

export function renderCertExpiryBadge(cert: PlmComplianceCert) {
  if (cert.status === 'expired' || cert.daysRemaining < 0) {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        已过期 {Math.abs(cert.daysRemaining)} 天
      </span>
    );
  }
  if (cert.status === 'expiring_soon' || cert.daysRemaining <= 90) {
    return (
      <span className="cs-badge cs-badge--warning">
        <i className="cs-dot" />
        临期 · 剩 {cert.daysRemaining} 天
      </span>
    );
  }
  return (
    <span className="cs-badge cs-badge--success">
      <i className="cs-dot" />
      有效 · 剩 {cert.daysRemaining} 天
    </span>
  );
}

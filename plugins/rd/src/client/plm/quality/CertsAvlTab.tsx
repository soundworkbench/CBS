import { Button, StatusPill, Table, WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import type { PlmComplianceCert, PlmRequirementRecord } from '../../../shared/plm/index.js';
import { CertResources, renderCertExpiryBadge, TEST_RESULT_LABELS } from './qualityShared.js';

export interface AvlGovernancePromptState {
  rec: PlmRequirementRecord;
  code: 'SOD_VIOLATION' | 'LIFECYCLE_LOCKED';
  message: string;
}

export interface CertsAvlTabProps {
  readOnly?: boolean;
  filteredCerts: PlmComplianceCert[];
  filteredAvl: PlmRequirementRecord[];
  certStatusFilter: 'ALL' | 'expiring_soon' | 'expired' | 'valid';
  certStats: { expiringSoonCount: number; expiredCount: number };
  certAlertTotal: number;
  busyKey: string | null;
  avlGovernancePrompt: AvlGovernancePromptState | null;
  avlEcnNo: string;
  avlOverrideReason: string;
  onCertStatusFilterChange: (next: 'ALL' | 'expiring_soon' | 'expired' | 'valid') => void;
  onOpenCertDrawer: (existing: PlmComplianceCert | null) => void;
  onOpenAvlDrawer: (existing: PlmRequirementRecord | null) => void;
  onAvlEcnNoChange: (val: string) => void;
  onAvlOverrideReasonChange: (val: string) => void;
  onApproveAvl: (
    rec: PlmRequirementRecord,
    opts?: { ecnNo?: string; overrideReason?: string },
  ) => void;
  onCancelAvlPrompt: () => void;
}

export function CertsAvlTab({
  readOnly,
  filteredCerts,
  filteredAvl,
  certStatusFilter,
  certStats,
  certAlertTotal,
  busyKey,
  avlGovernancePrompt,
  avlEcnNo,
  avlOverrideReason,
  onCertStatusFilterChange,
  onOpenCertDrawer,
  onOpenAvlDrawer,
  onAvlEcnNoChange,
  onAvlOverrideReasonChange,
  onApproveAvl,
  onCancelAvlPrompt,
}: CertsAvlTabProps) {
  return (
    <div className="plm-drawer-stack" style={{ gap: 0 }} data-plm-certs-avl-section="true">
      {/* Certs Section */}
      <div className="plm-bar">
        <div className="plm-bar-left" style={{ gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13.5 }}>产品与关键件合规认证</strong>
          <WorkbenchFacetedFilter
            title="证书状态"
            options={[
              { value: 'expiring_soon', label: '90 天临期预警' },
              { value: 'expired', label: '已过期' },
              { value: 'valid', label: '有效' },
            ]}
            value={certStatusFilter === 'ALL' ? [] : [certStatusFilter]}
            onChange={(next) =>
              onCertStatusFilterChange(
                (next[next.length - 1] ?? 'ALL') as 'ALL' | 'expiring_soon' | 'expired' | 'valid',
              )
            }
          />
          {certAlertTotal > 0 && (
            <StatusPill tone="warn">
              {certStats.expiringSoonCount} 临期 · {certStats.expiredCount} 过期
            </StatusPill>
          )}
        </div>
        {!readOnly && <div className="plm-bar-right">
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            data-plm-drawer-trigger="true"
            onClick={() => onOpenCertDrawer(null)}
          >
            + 登记认证
          </button>
        </div>}
      </div>

      <Table className="cs-table" data-plm-table="certs">
        <thead>
          <tr>
            <th>报告名称 / 编号</th>
            <th>报告类型 / 细分类型</th>
            <th>对象 / 料号</th>
            <th>供应商或委托方 / 发证机构</th>
            <th>签发 / 到期日期</th>
            <th>有效期预警</th>
            <th>原报告与附件</th>
          </tr>
        </thead>
        <tbody>
          {filteredCerts.length === 0 ? (
            <tr>
              <td colSpan={7} className="plm-empty">暂无合规认证记录</td>
            </tr>
          ) : (
            filteredCerts.map((c) => (
              <tr
                key={c.id}
                className="is-click"
                data-plm-cert-row={c.sourceSystem ? c.id : c.certNo}
                onClick={() => onOpenCertDrawer(c)}
              >
                <td style={{ maxWidth: 260, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="rd-cell-clamp-2"
                    title={c.reportName || c.certNo || c.certType}
                    style={{ whiteSpace: 'normal', height: 'auto', textAlign: 'start', paddingInline: 0 }}
                  >
                    {c.reportName || c.certNo || c.certType}
                  </Button>
                  {c.reportName && c.certNo && <small className="plm-code">{c.certNo}</small>}
                </td>
                <td>
                  <div className="rd-col-nowrap">{c.certType}</div>
                  {c.reportSubtype && <small className="plm-muted rd-cell-clamp-2" title={c.reportSubtype}>{c.reportSubtype}</small>}
                </td>
                <td>
                  <div className="rd-cell-clamp-2" title={[c.objectCategory, c.productName].filter(Boolean).join(' / ') || undefined}>
                    {[c.objectCategory, c.productName].filter(Boolean).join(' / ') || '—'}
                  </div>
                  {c.material && <small className="plm-code rd-col-nowrap">{c.material}</small>}
                </td>
                <td>
                  <div className="rd-cell-clamp-2" title={c.supplierOrClient || c.authority || undefined}>
                    {c.supplierOrClient || c.authority || '—'}
                  </div>
                  {c.supplierOrClient && c.authority && <small className="plm-muted rd-cell-clamp-2" title={c.authority}>{c.authority}</small>}
                </td>
                <td className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  <div>{c.issuedAt?.slice(0, 10) || '—'}</div>
                  <div>{c.expiresAt?.slice(0, 10) || '—'}</div>
                </td>
                <td>
                  <div className="rd-cell-inline">
                    {renderCertExpiryBadge(c)}
                    {c.safetyCritical && <StatusPill tone="danger">安规关键件</StatusPill>}
                  </div>
                </td>
                <td className="rd-col-nowrap"><CertResources cert={c} compact /></td>
              </tr>
            ))
          )}
        </tbody>
      </Table>

      {/* 2nd-Source AVL Qualification Section */}
      <div className="plm-bar" style={{ borderTop: '1px solid var(--border)' }}>
        <div className="plm-bar-left">
          <strong style={{ fontSize: 13.5 }}>二供替代料认证队列（AVL Qualification）</strong>
        </div>
        {!readOnly && <div className="plm-bar-right">
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            data-plm-drawer-trigger="true"
            onClick={() => onOpenAvlDrawer(null)}
          >
            + 登记二供认证
          </button>
        </div>}
      </div>

      {avlGovernancePrompt && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 16px 12px' }}>
          <div>{avlGovernancePrompt.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="plm-input"
              style={{ flex: '1 1 180px' }}
              placeholder="关联活动 ECN 编号（已发布物料必填，如 ECN-2026-041）"
              value={avlEcnNo}
              onChange={(e) => onAvlEcnNoChange(e.target.value)}
            />
            {avlGovernancePrompt.code === 'SOD_VIOLATION' && (
              <input
                type="text"
                className="plm-input"
                style={{ flex: '1 1 200px' }}
                placeholder="试点自审特批原因（至少 4 个字）"
                value={avlOverrideReason}
                onChange={(e) => onAvlOverrideReasonChange(e.target.value)}
              />
            )}
            <button
              type="button"
              className="cs-btn cs-btn--primary plm-btn-sm"
              disabled={
                busyKey === avlGovernancePrompt.rec.reqNo ||
                (avlGovernancePrompt.code === 'LIFECYCLE_LOCKED' && !avlEcnNo.trim()) ||
                (avlGovernancePrompt.code === 'SOD_VIOLATION' &&
                  avlOverrideReason.trim().length < 4)
              }
              onClick={() =>
                onApproveAvl(avlGovernancePrompt.rec, {
                  ecnNo: avlEcnNo,
                  overrideReason: avlOverrideReason,
                })
              }
            >
              确认提交入库
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={onCancelAvlPrompt}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <Table className="cs-table" data-plm-table="avl-qual">
        <thead>
          <tr>
            <th>认证单号 / 项目</th>
            <th>目标料号</th>
            <th>二供厂商 / MPN</th>
            <th>验证状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {filteredAvl.length === 0 ? (
            <tr>
              <td colSpan={5} className="plm-empty">
                暂无二供认证记录，点击右上角「+ 登记二供认证」发起替代料验证队列
              </td>
            </tr>
          ) : (
            filteredAvl.map((r) => {
              const isApproved = r.status === 'approved' || r.status === '已入库 AVL';
              const isBusy = busyKey === r.reqNo;
              return (
                <tr
                  key={r.reqNo}
                  className="is-click"
                  data-plm-req-row={r.reqNo}
                  onClick={readOnly ? undefined : () => onOpenAvlDrawer(r)}
                >
                  <td>
                    <strong>{r.title}</strong>
                    <small className="plm-code">{r.reqNo}</small>
                  </td>
                  <td>
                    <span className="plm-code">{r.material || '—'}</span>
                  </td>
                  <td>
                    <strong>{r.supplierName || '—'}</strong>
                    {r.mpn && <small className="plm-code">{r.mpn}</small>}
                  </td>
                  <td>
                    <StatusPill tone={isApproved ? 'ok' : r.testResult === 'pass' ? 'info' : r.testResult === 'fail' ? 'danger' : 'warn'}>
                      {isApproved ? '已入库 AVL' : TEST_RESULT_LABELS[r.testResult] ?? r.status}
                    </StatusPill>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {isApproved ? (
                      <span className="plm-muted">已同步至物料 AVL</span>
                    ) : (
                      <button
                        type="button"
                        className="cs-btn cs-btn--primary plm-btn-xs"
                        data-plm-avl-approve={r.reqNo}
                        disabled={readOnly || isBusy || r.testResult !== 'pass'}
                        title={
                          r.testResult !== 'pass'
                            ? '需先完成二供测试并将验证结果置为「通过」'
                            : '批准写入正式 AVL 清单'
                        }
                        onClick={() => onApproveAvl(r)}
                      >
                        {isBusy ? '入库中…' : '批准入库 AVL'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </Table>
    </div>
  );
}

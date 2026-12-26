import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, StatusPill } from '@soundworkbench/workbench-kit';
import { PLM_CERT_TYPES, safeReportLink } from '../../../shared/plm/certReports.js';
export { certMatchesQuery } from '../../../shared/plm/certReports.js';
import React from 'react';
import { createPortal } from 'react-dom';
import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { errorText } from '../../api/feedback';
import { OverlayHostContext } from '../../ui/overlayHost';
import { OVERLAY_LAYER, useOverlay } from '../../ui/overlayStack';
import { formatFileSize, formatMimeLabel } from '../../ui/formatFileSize';
import { fetchPlmVaultFileBlob } from '../plmApi.js';
import { encryptedUpload, triggerBlobDownload, VaultPreviewMedia } from '../vault/vaultShared.js';
import type {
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

export const CERT_TYPES = PLM_CERT_TYPES;

export const TEST_RESULT_LABELS: Record<PlmRequirementTestResult, string> = {
  pending: '待验证',
  pass: '通过',
  fail: '不通过',
};

export function renderSeverityBadge(sev: PlmQualitySeverity) {
  if (sev === 'S0致命') {
    return <StatusPill tone="danger">S0 致命</StatusPill>;
  }
  if (sev === 'S1严重') {
    return <StatusPill tone="warn">S1 严重</StatusPill>;
  }
  return <StatusPill tone="quiet">S2 一般</StatusPill>;
}

export function renderQualityStatusBadge(st: PlmQualityStatus) {
  if (st === 'closed') {
    return <StatusPill tone="ok">已闭环</StatusPill>;
  }
  if (st === 'verifying') {
    return <StatusPill tone="info">验证回归中</StatusPill>;
  }
  return <StatusPill tone="warn">{QUALITY_STATUS_LABELS[st] ?? st}</StatusPill>;
}

export function renderCertExpiryBadge(cert: PlmComplianceCert) {
  const days = cert.daysRemaining;
  if (!cert.expiresAt || days == null) {
    return cert.sourceSystem
      ? <StatusPill tone="ok">长期有效（无到期日）</StatusPill>
      : <StatusPill tone="quiet">未登记到期日</StatusPill>;
  }
  if (days < 0) return <StatusPill tone="danger">已过期 {Math.abs(days)} 天</StatusPill>;
  if (days === 0) return <StatusPill tone="warn">今日到期 · 剩 0 天</StatusPill>;
  if (days <= 90) return <StatusPill tone="warn">临期 · 剩 {days} 天</StatusPill>;
  return <StatusPill tone="ok">有效 · 剩 {days} 天</StatusPill>;
}

const reportExtensions = new Map([
  ['application/pdf', 'pdf'], ['image/png', 'png'], ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'], ['image/gif', 'gif'], ['image/bmp', 'bmp'],
]);

function CertReportDialog({ close, children }: React.PropsWithChildren<{ close: () => void }>) {
  const host = React.useContext(OverlayHostContext);
  const ref = React.useRef<HTMLDivElement>(null);
  useOverlay(true, ref, { requestClose: close });
  const dialog = (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent ref={ref} aria-describedby={undefined}
        style={{ width: 'min(92vw, 960px)', whiteSpace: 'normal', zIndex: OVERLAY_LAYER }}>
        <DialogHeader><DialogTitle>认证原件</DialogTitle></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
  return host ? createPortal(dialog, host) : dialog;
}

export function CertVaultActions({ fileId }: { fileId: string }) {
  const { capabilities: { canDownloadVault } } = useWorkbenchCapabilities();
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState<Blob>();
  const [url, setUrl] = React.useState('');
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    if (!preview) return;
    const objectUrl = URL.createObjectURL(preview);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [preview]);

  const open = async (inline: boolean) => {
    setBusy(true);
    try {
      const { blob, mimeType } = await fetchPlmVaultFileBlob(fileId, inline);
      const mime = mimeType.split(';')[0].trim().toLowerCase();
      if (mime === 'application/json' || await encryptedUpload(blob)) {
        throw new Error('原件为终端加密文件，请联系上传人替换为授权明文。');
      }
      const extension = reportExtensions.get(mime);
      if (!blob.size || mime === 'text/html') throw new Error('未获取到原件，请确认登录状态和文件权限。');
      if (inline) {
        if (!extension) throw new Error('此文件格式暂不支持在线预览。');
        setPreview(blob.slice(0, blob.size, mime));
      } else {
        triggerBlobDownload(blob, `认证原件-${fileId}.${extension ?? 'bin'}`);
      }
    } catch (err) {
      setError(errorText(err, inline ? '预览原件失败' : '下载原件失败'));
    } finally {
      setBusy(false);
    }
  };
  const close = () => { setPreview(undefined); setUrl(''); setError(''); };
  return (
    <span className="rd-cell-inline rd-col-nowrap" onClick={event => event.stopPropagation()}>
      <Button type="button" size="sm" variant="link" disabled={busy} onClick={() => open(true)}>在线预览</Button>
      {canDownloadVault && (
        <Button type="button" size="sm" variant="link" disabled={busy} onClick={() => open(false)}>下载原件</Button>
      )}
      {(error || (preview && url)) && (
        <CertReportDialog close={close}>
          {error ? <p role="alert">{error}</p> :
            <VaultPreviewMedia blobUrl={url} fileName="认证原件" image={preview?.type.startsWith('image/') ?? false} />}
        </CertReportDialog>
      )}
    </span>
  );
}

function ReportLink({ href, label, title }: { href?: string; label: string; title?: string }) {
  if (!safeReportLink(href)) return null;
  return (
    <a href={href} title={title} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>
      {label}
    </a>
  );
}

export function CertResources({ cert, compact }: { cert: PlmComplianceCert; compact?: boolean }) {
  const files = cert.attachments ?? [];
  const hasLink = safeReportLink(cert.externalUrl);
  const vault = cert.fileId && <CertVaultActions key={cert.fileId} fileId={cert.fileId} />;
  const missing = <StatusPill tone="quiet">仅同步文件名 · 暂未同步原文件</StatusPill>;
  if (!vault && !cert.externalUrl && !files.length) return <>—</>;
  if (compact) {
    if (vault) return vault;
    const primary = hasLink ? files.find(file => file.url === cert.externalUrl) : files.find(file => safeReportLink(file.url));
    const href = hasLink ? cert.externalUrl : primary?.url;
    if (!href) return missing;
    const title = primary?.name || cert.reportName || '查看原报告';
    const sizeText = primary?.size != null ? formatFileSize(primary.size) : '';
    const extraText = files.length > 1 ? `共 ${files.length} 个附件` : '';
    const meta = [sizeText, extraText].filter(Boolean).join(' · ');
    return (
      <div className="rd-cell-inline rd-col-nowrap" title={title}>
        <ReportLink href={href} label="查看原报告" title={title} />
        {meta && <small className="plm-muted rd-col-nowrap">{meta}</small>}
      </div>
    );
  }
  return (
    <div style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
      {vault}
      {!vault && !hasLink && !files.length && missing}
      {hasLink && <ReportLink href={cert.externalUrl} label="查看原报告" title={cert.reportName || '查看原报告'} />}
      {files.map((file, index) => (
        <div key={index}>
          {safeReportLink(file.url)
            ? <ReportLink href={file.url} label={file.name} title={file.name} />
            : <><span>{file.name}</span> {!vault && missing}</>}
          <small className="plm-muted">
            {[formatMimeLabel(file.mimeType, file.name), file.size != null ? formatFileSize(file.size) : ''].filter(Boolean).join(' · ')}
          </small>
        </div>
      ))}
    </div>
  );
}

export function CertDetails({ cert }: { cert: PlmComplianceCert }) {
  const fields = [
    ['报告名称', cert.reportName], ['证书编号', cert.certNo],
    ['报告类型', cert.certType], ['细分类型', cert.reportSubtype],
    ['对象类别', cert.objectCategory], ['产品与料号', [cert.productName, cert.material].filter(Boolean).join(' / ')],
    ['供应商或委托方', cert.supplierOrClient], ['发证机构', cert.authority],
    ['签发日期', cert.issuedAt?.slice(0, 10)], ['到期日期', cert.expiresAt?.slice(0, 10)],
    ['来源渠道', cert.sourceChannel || cert.sourceSystem], ['同步日期', cert.syncedAt?.slice(0, 10)],
  ];
  return (
    <section className="plm-drawer-stack" style={{ overflowWrap: 'anywhere' }}>
      <div className="plm-row-actions">
        {renderCertExpiryBadge(cert)}
        {cert.sourceSystem && <StatusPill tone="info">外部同步 · 只读</StatusPill>}
        {cert.safetyCritical && <StatusPill tone="danger">安规关键件</StatusPill>}
      </div>
      <dl className="plm-grid-2">
        {fields.map(([label, value]) => (
          <div key={label} style={{ minWidth: 0 }}>
            <dt className="plm-muted">{label}</dt>
            <dd style={{ margin: 0 }}>{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <strong>原报告与附件</strong>
      <CertResources cert={cert} />
      {cert.note && <p>{cert.note}</p>}
    </section>
  );
}

import { qualityBulkImportAllowedRoles } from '../../../shared/access-control/roles';

export const QUALITY_BULK_IMPORT_ALLOWED_ROLES = qualityBulkImportAllowedRoles;

const QUALITY_BULK_IMPORT_ROLE_SET = new Set<string>(QUALITY_BULK_IMPORT_ALLOWED_ROLES);

export const QUALITY_BULK_IMPORT_DENIED_REASON = '仅质量/合规管理或管理员可批量导入';

export function hasQualityBulkImportRole(roles: readonly string[] | null | undefined): boolean {
  if (!Array.isArray(roles)) return false;
  return roles.some((role) => QUALITY_BULK_IMPORT_ROLE_SET.has(String(role ?? '').trim().toLowerCase()));
}

export function QualityBulkImportButton({
  canImport,
  onOpen,
}: {
  canImport: boolean;
  onOpen: () => void;
}) {
  const hintId = React.useId();
  const reason = canImport ? undefined : QUALITY_BULK_IMPORT_DENIED_REASON;
  return (
    <span
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
      title={reason}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-plm-quality-bulk-import-btn="true"
        disabled={!canImport}
        title={reason}
        aria-describedby={canImport ? undefined : hintId}
        onClick={canImport ? onOpen : undefined}
      >
        批量导入（认证 / AVL）
      </Button>
      {!canImport && (
        <small
          id={hintId}
          data-plm-quality-bulk-import-hint="true"
          style={{ color: 'var(--sw-muted-text)', fontSize: 12 }}
        >
          {QUALITY_BULK_IMPORT_DENIED_REASON}
        </small>
      )}
    </span>
  );
}

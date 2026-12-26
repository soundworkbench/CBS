import { errorText } from '../../api/feedback';
import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { encryptedUpload, readBlobAsBase64 } from '../vault/vaultShared.js';
import { Checkbox, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../../ui/RdSelect';
import React, { useEffect, useState, type FormEvent } from 'react';
import {
  convertPlmQualityToEcr,
  createPlmCert,
  createPlmQualityIssue,
  createPlmRequirement,
  updatePlmCert,
  updatePlmQualityIssue,
  updatePlmRequirement,
  uploadPlmVaultFile,
} from '../plmApi.js';
import type {
  PlmCertType,
  PlmComplianceCert,
  PlmEcr,
  PlmQualityIssue,
  PlmQualitySeverity,
  PlmQualityStage,
  PlmQualityStatus,
  PlmRequirementRecord,
  PlmRequirementRecordType,
  PlmRequirementTestResult,
} from '../../../shared/plm/index.js';
import {
  CERT_TYPES,
  CertVaultActions,
  QUALITY_SEVERITIES,
  QUALITY_STAGES,
  QUALITY_STATUS_LABELS,
  renderSeverityBadge,
} from './qualityShared.js';

export function PlmQualityDetailDrawer({
  issue,
  onUpdated,
  onConvertedEcr,
  onJumpToEcr,
  onToast,
}: {
  issue: PlmQualityIssue;
  onUpdated: (item: PlmQualityIssue) => void;
  onConvertedEcr: (item: PlmQualityIssue, ecr: PlmEcr) => void;
  onJumpToEcr?: (ecrNo: string) => void;
  onToast?: (msg: string) => void;
}) {
  const [status, setStatus] = useState<PlmQualityStatus>(issue.status);
  const [severity, setSeverity] = useState<PlmQualitySeverity>(issue.severity);
  const [rootCause, setRootCause] = useState(issue.rootCause || '');
  const [capaAction, setCapaAction] = useState(issue.capaAction || '');
  const [resolvedRev, setResolvedRev] = useState(issue.resolvedRev || '');
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);

  useEffect(() => {
    setStatus(issue.status);
    setSeverity(issue.severity);
    setRootCause(issue.rootCause || '');
    setCapaAction(issue.capaAction || '');
    setResolvedRev(issue.resolvedRev || '');
  }, [issue]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await updatePlmQualityIssue({
        issueNo: issue.issueNo,
        status,
        severity,
        rootCause: rootCause.trim(),
        capaAction: capaAction.trim(),
        resolvedRev: resolvedRev.trim() || null,
      });
      onUpdated(res.issue);
      onToast?.(`已更新缺陷 ${res.issue.issueNo}`);
    } catch (err) {
      onToast?.(errorText(err, '更新缺陷失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleToEcr = async () => {
    setConverting(true);
    try {
      const res = await convertPlmQualityToEcr({ issueNo: issue.issueNo });
      onConvertedEcr(res.issue, res.ecr);
      onToast?.(`已生成关联变更申请 ${res.ecr.ecrNo}`);
    } catch (err) {
      onToast?.(errorText(err, '转 ECR 失败'));
    } finally {
      setConverting(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSave} data-plm-quality-detail={issue.issueNo}>
      <div className="cs-node-row">
        <div className="cs-node-head">
          <span className="plm-code">{issue.issueNo}</span>
          {renderSeverityBadge(issue.severity)}
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">关联物料 / 阶段</span>
          <strong className="plm-code">
            {issue.material} · {issue.stage}
          </strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">责任人</span>
          <span>{issue.ownerName || '—'}</span>
        </div>
        {issue.linkedEcrNo && (
          <div className="cs-deliv-row">
            <span className="plm-muted">已关联 ECR</span>
            <button
              type="button"
              className="plm-crosslink-btn plm-code"
              onClick={() => onJumpToEcr?.(issue.linkedEcrNo!)}
            >
              {issue.linkedEcrNo} →
            </button>
          </div>
        )}
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmQStatus">当前状态</label>
          <RdSelect
            id="plmQStatus"
            className="cs-select"
            style={{ width: '100%' }}
            value={status}
            onValueChange={(nextValue) => setStatus(nextValue as PlmQualityStatus)}
            options={(Object.keys(QUALITY_STATUS_LABELS) as PlmQualityStatus[]).map((k) => ({ value: k, label: QUALITY_STATUS_LABELS[k] }))}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmQSev">严重等级</label>
          <RdSelect
            id="plmQSev"
            className="cs-select"
            style={{ width: '100%' }}
            value={severity}
            onValueChange={(nextValue) => setSeverity(nextValue as PlmQualitySeverity)}
            options={QUALITY_SEVERITIES.map((s) => ({ value: s, label: s }))}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmQRoot">8D 根因分析（Root Cause）</label>
        <Textarea
          id="plmQRoot"
          className="plm-textarea"
          rows={3}
          placeholder="描述失效机理、实验复现路径与根本原因"
          value={rootCause}
          onChange={(e) => setRootCause(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmQCapa">纠正与预防措施（CAPA）</label>
        <Textarea
          id="plmQCapa"
          className="plm-textarea"
          rows={3}
          placeholder="填写结构/硬件/工艺整改方案及防呆验证点"
          value={capaAction}
          onChange={(e) => setCapaAction(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmQRev">解决版本（可选）</label>
        <input
          id="plmQRev"
          className="plm-input"
          type="text"
          placeholder="如 B.2 / DVT-2"
          value={resolvedRev}
          onChange={(e) => setResolvedRev(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button type="submit" className="cs-btn cs-btn--primary" disabled={saving}>
          {saving ? '保存中…' : '保存 8D / CAPA'}
        </button>
        {!issue.linkedEcrNo && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            data-plm-quality-to-ecr="true"
            disabled={converting}
            onClick={() => void handleToEcr()}
          >
            {converting ? '转换中…' : '一键转 ECR'}
          </button>
        )}
      </div>
    </form>
  );
}

export function PlmQualityCreateDrawer({
  defaultMaterial,
  onCreated,
  onCancel,
  onToast,
}: {
  defaultMaterial: string;
  onCreated: (item: PlmQualityIssue) => void;
  onCancel: () => void;
  onToast?: (msg: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [material, setMaterial] = useState(defaultMaterial || '');
  const [stage, setStage] = useState<PlmQualityStage>('DVT');
  const [severity, setSeverity] = useState<PlmQualitySeverity>('S1严重');
  const [ownerName, setOwnerName] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [capaAction, setCapaAction] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !material.trim()) return;
    setSubmitting(true);
    try {
      const res = await createPlmQualityIssue({
        title: title.trim(),
        material: material.trim(),
        stage,
        severity,
        ownerName: ownerName.trim() || undefined,
        rootCause: rootCause.trim() || undefined,
        capaAction: capaAction.trim() || undefined,
      });
      onCreated(res.issue);
      onToast?.(`已登记质量缺陷 ${res.issue.issueNo}`);
    } catch (err) {
      onToast?.(errorText(err, '登记缺陷失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-plm-quality-create-form="true">
      <div className="plm-field">
        <label htmlFor="plmNewQTitle">缺陷现象描述</label>
        <input
          id="plmNewQTitle"
          className="plm-input"
          type="text"
          required
          placeholder="例如：高低温循环 -20℃ 下外壳密封圈微渗漏"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmNewQMat">关联物料 / 机型</label>
          <input
            id="plmNewQMat"
            className="plm-input"
            type="text"
            required
            placeholder="例如：FERT... 整机或组件料号"
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmNewQOwner">责任工程师</label>
          <input
            id="plmNewQOwner"
            className="plm-input"
            type="text"
            placeholder="姓名或小组"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmNewQStage">发现阶段</label>
          <RdSelect
            id="plmNewQStage"
            className="cs-select"
            style={{ width: '100%' }}
            value={stage}
            onValueChange={(nextValue) => setStage(nextValue as PlmQualityStage)}
            options={QUALITY_STAGES.map((s) => ({ value: s, label: s }))}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmNewQSev">严重等级</label>
          <RdSelect
            id="plmNewQSev"
            className="cs-select"
            style={{ width: '100%' }}
            value={severity}
            onValueChange={(nextValue) => setSeverity(nextValue as PlmQualitySeverity)}
            options={QUALITY_SEVERITIES.map((s) => ({ value: s, label: s }))}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmNewQRoot">初步根因分析（可选）</label>
        <Textarea
          id="plmNewQRoot"
          className="plm-textarea"
          rows={2}
          value={rootCause}
          onChange={(e) => setRootCause(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmNewQCapa">临时/纠正措施（可选）</label>
        <Textarea
          id="plmNewQCapa"
          className="plm-textarea"
          rows={2}
          value={capaAction}
          onChange={(e) => setCapaAction(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button type="submit" className="cs-btn cs-btn--primary" disabled={submitting}>
          {submitting ? '提交中…' : '登记质量缺陷'}
        </button>
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

export function PlmCertFormDrawer({
  existing,
  defaultMaterial,
  onSaved,
  onCancel,
  onToast,
}: {
  existing?: PlmComplianceCert | null;
  defaultMaterial: string;
  onSaved: (cert: PlmComplianceCert, isNew: boolean) => void;
  onCancel: () => void;
  onToast?: (msg: string) => void;
}) {
  const [certNo, setCertNo] = useState(existing?.certNo ?? '');
  const [certType, setCertType] = useState<PlmCertType>(existing?.certType ?? '防爆Ex');
  const [material, setMaterial] = useState(existing?.material ?? defaultMaterial ?? '');
  const [productName, setProductName] = useState(existing?.productName ?? '');
  const [authority, setAuthority] = useState(existing?.authority ?? '');
  const [issuedAt, setIssuedAt] = useState(
    existing?.issuedAt ? existing.issuedAt.slice(0, 10) : new Date().toISOString().slice(0, 10),
  );
  const [expiresAt, setExpiresAt] = useState(
    existing?.expiresAt ? existing.expiresAt.slice(0, 10) : '',
  );
  const [safetyCritical, setSafetyCritical] = useState<boolean>(existing?.safetyCritical ?? true);
  const { capabilities: { canManageVault } } = useWorkbenchCapabilities();
  const [uploaded, setUploaded] = useState<{ fileId: string; fileName: string; sapCode: string }>();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileId = uploaded?.fileId ?? existing?.fileId;
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);

  const uploadReport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || uploading || saving || !canManageVault) return;
    setUploadError('');
    setUploading(true);
    try {
      const sapCode = material.trim();
      if (!sapCode) throw new Error('请先填写归属料号 / 机型。');
      if (!/\.(pdf|png|jpe?g)$/i.test(file.name) || !file.size || file.size > 15 * 1024 * 1024) {
        throw new Error('请选择非空且不超过 15 MB 的 PDF、PNG 或 JPG 文件。');
      }
      if (await encryptedUpload(file)) throw new Error('已拦截终端加密文件，请上传授权明文。');
      const result = await uploadPlmVaultFile({
        sapCode, fileName: file.name, fileCategory: 'cert', mimeType: file.type || undefined,
        contentBase64: await readBlobAsBase64(file),
      });
      setUploaded({ fileId: result.file.fileId, fileName: file.name, sapCode });
    } catch (err) {
      setUploadError(errorText(err, '原报告上传失败，请重新选择文件。'));
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (uploading || saving) return;
    if (uploaded && uploaded.sapCode !== material.trim()) {
      setUploadError('归属料号已变更，请重新上传原报告。');
      return;
    }
    if (!productName.trim() || !authority.trim() || !expiresAt) return;
    setSaving(true);
    try {
      if (existing) {
        const res = await updatePlmCert({
          certNo: existing.certNo,
          fileId: uploaded?.fileId,
          certType,
          productName: productName.trim(),
          authority: authority.trim(),
          issuedAt,
          expiresAt,
          safetyCritical,
          note: note.trim(),
        });
        onSaved(res.cert, false);
        onToast?.(`已更新认证证书 ${res.cert.certNo}`);
      } else {
        const res = await createPlmCert({
          certNo: certNo.trim() || undefined,
          fileId,
          certType,
          material: material.trim(),
          productName: productName.trim(),
          authority: authority.trim(),
          issuedAt,
          expiresAt,
          safetyCritical,
          note: note.trim() || undefined,
        });
        onSaved(res.cert, true);
        onToast?.(`已登记认证证书 ${res.cert.certNo}`);
      }
    } catch (err) {
      onToast?.(errorText(err, '保存认证记录失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit}>
      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmCertType">认证类型</label>
          <RdSelect
            id="plmCertType"
            className="cs-select"
            style={{ width: '100%' }}
            value={certType}
            onValueChange={(nextValue) => setCertType(nextValue as PlmCertType)}
            options={CERT_TYPES.map((t) => ({ value: t, label: t }))}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmCertNo">证书编号（留空自动生成）</label>
          <input
            id="plmCertNo"
            className="plm-input"
            type="text"
            disabled={Boolean(existing)}
            placeholder="如 CNEx24.1088X"
            value={certNo}
            onChange={(e) => setCertNo(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmCertMat">归属料号 / 机型</label>
          <Input
            id="plmCertMat"
            className="plm-input"
            type="text"
            required
            disabled={Boolean(existing) || uploading}
            placeholder="例如：FERT... 整机料号"
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmCertProd">产品名称</label>
          <input
            id="plmCertProd"
            className="plm-input"
            type="text"
            required
            placeholder="例如：本安防爆声学检测整机"
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmCertAuth">发证机构</label>
        <input
          id="plmCertAuth"
          className="plm-input"
          type="text"
          required
          placeholder="如 南阳防爆研究所 / TÜV Rheinland"
          value={authority}
          onChange={(e) => setAuthority(e.target.value)}
        />
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmCertIssue">签发日期</label>
          <input
            id="plmCertIssue"
            className="plm-input"
            type="date"
            required
            value={issuedAt}
            onChange={(e) => setIssuedAt(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmCertExp">到期日期（自动 90 天临期预警）</label>
          <input
            id="plmCertExp"
            className="plm-input"
            type="date"
            required
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </div>
      </div>

      {(canManageVault || fileId) && (
        <div className="plm-field">
          {canManageVault && <>
            <label htmlFor="plmCertReport">{fileId ? '替换原报告附件' : '原报告附件（可选）'}</label>
            <Input id="plmCertReport" type="file" accept=".pdf,.png,.jpg,.jpeg"
              disabled={uploading || saving} onChange={uploadReport} />
            <small className="plm-muted">{uploading ? '正在上传…' : '支持 PDF、PNG、JPG，最大 15 MB'}</small>
          </>}
          {uploadError && <span role="alert">{uploadError}</span>}
          {uploaded && <div className="plm-row-actions">
            <span className="rd-cell-clamp-2" title={uploaded.fileName}>{uploaded.fileName}</span>
            <button type="button" className="cs-btn cs-btn--secondary" disabled={uploading || saving}
              onClick={() => { setUploaded(undefined); setUploadError(''); }}>
              {existing?.fileId ? '撤销替换' : '取消关联'}
            </button>
          </div>}
          {fileId && <CertVaultActions key={fileId} fileId={fileId} />}
        </div>
      )}

      <label className="cs-switch-wrap">
        <Checkbox
          checked={safetyCritical}
          onCheckedChange={(next) => setSafetyCritical(next === true)}
        />
        <span>标记为「安规关键件」（ECR 变更时自动触发安规预警）</span>
      </label>

      <div className="plm-field">
        <label htmlFor="plmCertNote">备注（可选）</label>
        <input
          id="plmCertNote"
          className="plm-input"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button type="submit" className="cs-btn cs-btn--primary" disabled={saving || uploading}>
          {saving ? '保存中…' : existing ? '保存证书修改' : '登记认证证书'}
        </button>
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

export function PlmRequirementFormDrawer({
  recordType,
  existing,
  defaultMaterial,
  onSaved,
  onCancel,
  onToast,
}: {
  recordType: PlmRequirementRecordType;
  existing?: PlmRequirementRecord | null;
  defaultMaterial: string;
  onSaved: (record: PlmRequirementRecord, isNew: boolean) => void;
  onCancel: () => void;
  onToast?: (msg: string) => void;
}) {
  const [title, setTitle] = useState(existing?.title ?? '');
  const [material, setMaterial] = useState(existing?.material ?? defaultMaterial ?? '');
  const [specTarget, setSpecTarget] = useState(existing?.specTarget ?? '');
  const [designRef, setDesignRef] = useState(existing?.designRef ?? '');
  const [testCaseRef, setTestCaseRef] = useState(existing?.testCaseRef ?? '');
  const [testResult, setTestResult] = useState<PlmRequirementTestResult>(
    existing?.testResult ?? 'pending',
  );
  const [supplierName, setSupplierName] = useState(existing?.supplierName ?? '');
  const [mpn, setMpn] = useState(existing?.mpn ?? '');
  const [ownerName, setOwnerName] = useState(existing?.ownerName ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);

  const isAvl = recordType === 'avl_qual';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      if (existing) {
        const res = await updatePlmRequirement({
          reqNo: existing.reqNo,
          title: title.trim(),
          specTarget: specTarget.trim(),
          designRef: designRef.trim(),
          testCaseRef: testCaseRef.trim(),
          testResult,
          supplierName: supplierName.trim(),
          mpn: mpn.trim(),
          ownerName: ownerName.trim(),
          note: note.trim(),
        });
        onSaved(res.record, false);
        onToast?.(`已更新 ${res.record.reqNo}`);
      } else {
        const res = await createPlmRequirement({
          recordType,
          productId: defaultMaterial || material.trim() || '',
          material: material.trim(),
          title: title.trim(),
          specTarget: specTarget.trim() || undefined,
          designRef: designRef.trim() || undefined,
          testCaseRef: testCaseRef.trim() || undefined,
          testResult,
          supplierName: supplierName.trim() || undefined,
          mpn: mpn.trim() || undefined,
          ownerName: ownerName.trim() || undefined,
          note: note.trim() || undefined,
        });
        onSaved(res.record, true);
        onToast?.(`已新增 ${res.record.reqNo}`);
      }
    } catch (err) {
      onToast?.(errorText(err, '保存失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit}>
      <div className="plm-field">
        <label htmlFor="plmReqTitle">{isAvl ? '二供认证项目标题' : '需求标题'}</label>
        <input
          id="plmReqTitle"
          className="plm-input"
          type="text"
          required
          placeholder={
            isAvl ? '例如：国产 MEMS 麦芯二供试产验证' : '例如：整机本安防爆温度组别 T4 达标'
          }
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmReqMat">归属物料 / 料号</label>
          <input
            id="plmReqMat"
            className="plm-input"
            type="text"
            placeholder="例如：FERT... 整机或组件料号"
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmReqRes">验证结果</label>
          <RdSelect
            id="plmReqRes"
            className="cs-select"
            style={{ width: '100%' }}
            value={testResult}
            onValueChange={(nextValue) => setTestResult(nextValue as PlmRequirementTestResult)}
            options={[
              { value: 'pending', label: '待验证' },
              { value: 'pass', label: '通过' },
              { value: 'fail', label: '不通过' },
            ]}
          />
        </div>
      </div>

      {isAvl ? (
        <div className="plm-grid-2">
          <div className="plm-field">
            <label htmlFor="plmAvlSup">候选供应商</label>
            <input
              id="plmAvlSup"
              className="plm-input"
              type="text"
              required
              placeholder="如 敏芯微电子"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmAvlMpn">原厂型号（MPN）</label>
            <input
              id="plmAvlMpn"
              className="plm-input"
              type="text"
              placeholder="如 MSA2718-A"
              value={mpn}
              onChange={(e) => setMpn(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="plm-field">
            <label htmlFor="plmReqSpecTgt">需求规格指标</label>
            <input
              id="plmReqSpecTgt"
              className="plm-input"
              type="text"
              placeholder="如 测量范围 30–130 dBA，±0.7 dB"
              value={specTarget}
              onChange={(e) => setSpecTarget(e.target.value)}
            />
          </div>
          <div className="plm-grid-2">
            <div className="plm-field">
              <label htmlFor="plmReqDesign">设计交付件</label>
              <input
                id="plmReqDesign"
                className="plm-input"
                type="text"
                placeholder="原理图 / 结构图 / 固件版本"
                value={designRef}
                onChange={(e) => setDesignRef(e.target.value)}
              />
            </div>
            <div className="plm-field">
              <label htmlFor="plmReqTc">测试用例编号</label>
              <input
                id="plmReqTc"
                className="plm-input"
                type="text"
                placeholder="如 TC-DVT-012"
                value={testCaseRef}
                onChange={(e) => setTestCaseRef(e.target.value)}
              />
            </div>
          </div>
        </>
      )}

      <div className="plm-field">
        <label htmlFor="plmReqOwn">责任人 / 备注</label>
        <input
          id="plmReqOwn"
          className="plm-input"
          type="text"
          placeholder="责任工程师"
          value={ownerName}
          onChange={(e) => setOwnerName(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmReqNote">说明（可选）</label>
        <input
          id="plmReqNote"
          className="plm-input"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button type="submit" className="cs-btn cs-btn--primary" disabled={saving}>
          {saving ? '保存中…' : existing ? '保存更新' : isAvl ? '登记二供验证' : '新增需求条目'}
        </button>
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

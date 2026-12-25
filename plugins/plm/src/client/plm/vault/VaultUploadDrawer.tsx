import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { parseVaultFileNote, vaultLevelLabel } from '../../../shared/plm/vault';
import { errorText } from '../../api/feedback';
import { RdSelect } from '../../ui/RdSelect';
import React, { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  completePlmVaultChunkUpload,
  fetchPlmVaultFileBlob,
  initPlmVaultChunkUpload,
  uploadPlmVaultChunk,
  uploadPlmVaultFile,
} from '../plmApi.js';
import type { PlmVaultFile, PlmVaultFileCategory } from '../../../shared/plm/index.js';
import {
  encryptedUpload,
  templateNumber,
  formatBytes,
  readBlobAsBase64,
  renderVaultLifecycleBadge,
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
  VaultPreviewMedia,
} from './vaultShared.js';

const DIRECT_UPLOAD_THRESHOLD_BYTES = 8 * 1024 * 1024; // <= 8MB uses fast single-request upload
const MAX_CHUNKED_UPLOAD_BYTES = 200 * 1024 * 1024; // > 8MB up to 200MB uses chunked streaming upload
const CLIENT_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2MB per chunk

export interface PlmVaultUploadDrawerProps {
  defaultSapCode?: string;
  reviseTarget?: PlmVaultFile | null;
  onUploaded: (file: PlmVaultFile) => void;
  onCancel: () => void;
  onToast?: (msg: string) => void;
}

export function PlmVaultUploadDrawer({
  defaultSapCode = '',
  reviseTarget = null,
  onUploaded,
  onCancel,
  onToast,
}: PlmVaultUploadDrawerProps) {
  const [sapCode, setSapCode] = useState(reviseTarget?.sapCode || defaultSapCode);
  const [fileCategory, setFileCategory] = useState<PlmVaultFileCategory>(
    reviseTarget?.fileCategory || 'pdf_2d',
  );
  const [cadTool, setCadTool] = useState(reviseTarget?.cadTool || 'SolidWorks');
  const [version, setVersion] = useState(reviseTarget ? '' : 'A.1');
  const [ecnNo, setEcnNo] = useState('');
  const [docNumber, setDocNumber] = useState(templateNumber(reviseTarget?.note) ?? '');
  const [note, setNote] = useState('');
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    pct: number;
    label: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isMajorRevision = reviseTarget?.lifecycle === '已发布';

  useEffect(() => {
    if (reviseTarget) {
      setSapCode(reviseTarget.sapCode);
      setFileCategory(reviseTarget.fileCategory);
      setCadTool(reviseTarget.cadTool || 'SolidWorks');
      setVersion('');
    }
  }, [reviseTarget]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setPickedFile(null);
    if (!f) return;
    if (!f.size) {
      setErrorMsg('文件为空，请选择非空明文文件');
      return;
    }
    if (f.size > MAX_CHUNKED_UPLOAD_BYTES) {
      setErrorMsg('单个文件大小不能超过 200MB');
      return;
    }
    setErrorMsg(null);
    setPickedFile(f);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sapCode.trim()) {
      setErrorMsg('请填写归属 SAP 料号');
      return;
    }
    if (!pickedFile) {
      setErrorMsg('请先选择要上传的受控文件');
      return;
    }
    if (isMajorRevision && !ecnNo.trim()) {
      setErrorMsg('已发布图档升大版必须填写处于「评审中」或「待推 SAP」的关联 ECN 变更单号');
      return;
    }

    setErrorMsg(null);
    setUploading(true);
    setUploadProgress(null);

    try {
      if (await encryptedUpload(pickedFile)) {
        setErrorMsg('已拦截终端加密文件，请在授权终端导出明文受控版后重传');
        return;
      }
      const commonMeta = {
        sapCode: sapCode.trim(),
        fileName: pickedFile.name,
        fileCategory,
        cadTool,
        version: !reviseTarget ? version.trim() || 'A.1' : undefined,
        mimeType: pickedFile.type || 'application/octet-stream',
        note: [docNumber.trim() && '模板编号：' + docNumber.trim(), note.trim()].filter(Boolean).join(' · ') || undefined,
        docMasterId: reviseTarget?.docMasterId || undefined,
        revAction: reviseTarget ? (isMajorRevision ? ('major' as const) : ('minor' as const)) : undefined,
        ecnNo: ecnNo.trim() || undefined,
      };

      let createdFile: PlmVaultFile;
      if (pickedFile.size <= DIRECT_UPLOAD_THRESHOLD_BYTES) {
        setUploadProgress({ pct: 35, label: '上传并计算 SHA-256…' });
        const contentBase64 = await readBlobAsBase64(pickedFile);
        const res = await uploadPlmVaultFile({
          ...commonMeta,
          contentBase64,
        });
        createdFile = res.file;
      } else {
        const totalChunks = Math.max(1, Math.ceil(pickedFile.size / CLIENT_CHUNK_SIZE_BYTES));
        setUploadProgress({ pct: 2, label: `初始化分片上传（共 ${totalChunks} 片）…` });
        const initRes = await initPlmVaultChunkUpload({
          ...commonMeta,
          totalSize: pickedFile.size,
          totalChunks,
        });
        const chunkSize = Math.min(
          initRes.chunkSize || CLIENT_CHUNK_SIZE_BYTES,
          CLIENT_CHUNK_SIZE_BYTES,
        );
        const actualTotalChunks = Math.max(1, Math.ceil(pickedFile.size / chunkSize));
        for (let idx = 0; idx < actualTotalChunks; idx++) {
          const start = idx * chunkSize;
          const end = Math.min(pickedFile.size, start + chunkSize);
          const sliceBase64 = await readBlobAsBase64(pickedFile.slice(start, end));
          await uploadPlmVaultChunk({
            uploadId: initRes.uploadId,
            chunkIndex: idx,
            chunkBase64: sliceBase64,
          });
          const pct = Math.min(95, Math.round(((idx + 1) / actualTotalChunks) * 90) + 5);
          setUploadProgress({
            pct,
            label: `分片流式上传 ${pct}%（${idx + 1}/${actualTotalChunks}）…`,
          });
        }
        setUploadProgress({ pct: 98, label: '服务端流式合并并计算 SHA-256…' });
        const doneRes = await completePlmVaultChunkUpload(initRes.uploadId);
        createdFile = doneRes.file;
      }

      setUploadProgress({ pct: 100, label: '入库完成' });
      onUploaded(createdFile);
      onToast?.(
        `已上传受控文件 ${createdFile.fileName}（版本 ${createdFile.version} · SHA-256 已生成）`,
      );
    } catch (err) {
      setErrorMsg(errorText(err, '上传文件失败'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-plm-vault-upload-form="true">
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      {reviseTarget && (
        <div className="cs-alert cs-alert--info" data-plm-revise-banner={reviseTarget.docMasterId}>
          <div>
            <strong>升版文档主对象：</strong>
            <span className="plm-code">{reviseTarget.docMasterId}</span>（当前 {reviseTarget.version} ·{' '}
            {reviseTarget.lifecycle === 'WIP' ? '设计中' : reviseTarget.lifecycle}）
          </div>
          <div style={{ fontSize: 12, marginTop: 4 }}>
            {isMajorRevision
              ? '当前最新为「已发布」受控版本：本次上传将校验活动 ECN 后创建新大版设计稿（原发布版本保持生效直至新大版发布）。'
              : '当前最新版本处于设计中：本次上传将自动递增小版迭代号并标记旧设计稿 为已替代。'}
          </div>
        </div>
      )}

      <div className="plm-field">
        <label htmlFor="plmVaultFileInput">
          选择文件（支持最大 200MB：&le;8MB 极速直传，&gt;8MB 自动切换分片流式上传）
        </label>
        <input
          id="plmVaultFileInput"
          type="file"
          className="plm-input"
          accept=".pdf,.step,.stp,.iges,.igs,.brep,.stl,.obj,.dxf,.dwg,.zip,.rar,.7z,.gerber,.gbr,.pho,.rep,.drl,.lst,.gtl,.gbl,.png,.jpg,.jpeg,.svg,.csv,.xlsx,.xls,.docx,.pptx,.txt,.log,.sldprt,.sldasm,.prt,.dsn,.brd,.pcb,.pcbdoc,.schdoc,.cry"
          onChange={handleFileChange}
        />
        {pickedFile && (
          <div className="cs-node-meta">
            已选：{pickedFile.name}（{formatBytes(pickedFile.size)}
            {pickedFile.size > DIRECT_UPLOAD_THRESHOLD_BYTES ? ' · 将启用分片流式上传' : ''}）
          </div>
        )}
      </div>

      {uploadProgress && (
        <div className="cs-node-row" data-plm-upload-progress="true">
          <div className="cs-deliv-row">
            <span>{uploadProgress.label}</span>
            <strong className="plm-code">{uploadProgress.pct}%</strong>
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 999,
              background: 'var(--border)',
              overflow: 'hidden',
              marginTop: 4,
            }}
          >
            <div
              style={{
                width: `${uploadProgress.pct}%`,
                height: '100%',
                background: 'var(--cs-brand)',
                transition: 'width 180ms ease',
              }}
            />
          </div>
        </div>
      )}

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmVaultSap">归属 SAP 料号</label>
          <input
            id="plmVaultSap"
            className="plm-input"
            type="text"
            required
            readOnly={Boolean(reviseTarget)}
            placeholder="例如：FERT... 整机或组件料号"
            value={sapCode}
            onChange={(e) => setSapCode(e.target.value)}
          />
        </div>
        {reviseTarget ? (
          <div className="plm-field">
            <label htmlFor="plmVaultEcn">
              {isMajorRevision ? '关联活动 ECN 单号（必填）' : '关联 ECN 单号（可选）'}
            </label>
            <input
              id="plmVaultEcn"
              className="plm-input"
              type="text"
              required={isMajorRevision}
              placeholder="例如：ECN-2026-001"
              value={ecnNo}
              onChange={(e) => setEcnNo(e.target.value)}
            />
          </div>
        ) : (
          <div className="plm-field">
            <label htmlFor="plmVaultVer">初始版本号</label>
            <input
              id="plmVaultVer"
              className="plm-input"
              type="text"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmVaultCat">文件类别</label>
          <RdSelect
            id="plmVaultCat"
            className="cs-select"
            style={{ width: '100%' }}
            value={fileCategory}
            onValueChange={(nextValue) => setFileCategory(nextValue as PlmVaultFileCategory)}
            options={VAULT_CATEGORIES.map((c) => ({ value: c, label: VAULT_CATEGORY_LABELS[c] }))}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmVaultTool">设计工具</label>
          <RdSelect
            id="plmVaultTool"
            className="cs-select"
            style={{ width: '100%' }}
            value={cadTool}
            onValueChange={(nextValue) => setCadTool(nextValue)}
            options={[
              { value: 'SolidWorks', label: 'SolidWorks' },
              { value: 'UG', label: 'UG' },
              { value: 'Cadence', label: 'Cadence' },
              { value: 'Altium', label: 'Altium' },
              { value: '通用文档', label: '通用文档' },
            ]}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmVaultDocNo">受控模板编号（可选）</label>
        <input id="plmVaultDocNo" className="plm-input" value={docNumber}
          maxLength={80} pattern="[A-Za-z0-9._\-]+" placeholder="填写模板分配的文档编号"
          onChange={e => setDocNumber(e.target.value)} />
      </div>
      <div className="plm-field">
        <label htmlFor="plmVaultNote">变更说明（可选）</label>
        <input
          id="plmVaultNote"
          className="plm-input"
          type="text"
          placeholder="例如：DVT 结构评审封版工程图"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={uploading || !pickedFile}
          data-plm-submit-vault-upload="true"
        >
          {uploading
            ? uploadProgress?.label || '上传并计算 SHA-256…'
            : reviseTarget
              ? '确认升版上传'
              : '上传入库'}
        </button>
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

export interface PlmVaultPreviewDrawerProps {
  file: PlmVaultFile;
  onDownload: (file: PlmVaultFile) => void;
}

export function PlmVaultPreviewDrawer({ file, onDownload }: PlmVaultPreviewDrawerProps) {
  const { capabilities: { canDownloadVault } } = useWorkbenchCapabilities();
  const metadata = file.metadata ?? parseVaultFileNote(file.note, file.fileName);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>(file.mimeType || '');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoading(true);
    setErrorMsg(null);
    setBlobUrl(null);
    if (!/\.(pdf|png|jpe?g|gif|bmp|webp)$/i.test(file.fileName)) {
      setLoading(false);
      return;
    }
    fetchPlmVaultFileBlob(file.fileId, true)
      .then(({ blob, mimeType: mt }) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
        setMimeType(mt);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(errorText(err, '预览加载失败'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.fileId]);

  const isPdf = mimeType.toLowerCase().includes('pdf') || /\.pdf$/i.test(file.fileName);
  const isImg =
    mimeType.toLowerCase().startsWith('image/') ||
    /\.(png|jpg|jpeg|svg|webp)$/i.test(file.fileName);

  return (
    <div className="plm-drawer-stack" data-plm-vault-preview={file.fileId} style={{ minWidth: 0, maxWidth: '100%' }}>
      <div className="cs-node-row" style={{ minWidth: 0, maxWidth: '100%' }}>
        <div className="cs-node-head">
          <span className="cs-node-name">{file.fileName}</span>
          {renderVaultLifecycleBadge(file.lifecycle)}
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">归属料号 / 版本</span>
          <strong className="plm-code">
            {file.sapCode} · {file.version}
          </strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">文档主对象 ID</span>
          <span className="plm-code" style={{ fontSize: 12 }}>
            {file.docMasterId}
          </span>
        </div>
        {Object.entries({
          归档路径: metadata.archivePath, 密级: metadata.confidentiality && vaultLevelLabel[metadata.confidentiality],
          用途: metadata.purpose, 来源: metadata.source, 'SHA-256 校验码': file.sha256,
        }).map(([label, value]) => <div className="cs-deliv-row" key={label} style={{ minWidth: 0, maxWidth: '100%', alignItems: 'flex-start' }}>
          <span className="plm-muted" style={{ flexShrink: 0 }}>{label}</span>
          <span
            className="plm-code"
            style={{
              minWidth: 0,
              maxWidth: '100%',
              flex: '1 1 auto',
              textAlign: 'right',
              overflowWrap: 'anywhere',
              wordBreak: 'break-all',
              whiteSpace: 'normal',
            }}
          >{value || '—'}</span>
        </div>)}
      </div>

      {loading ? (
        <div className="plm-empty">正在安全加载预览…</div>
      ) : errorMsg ? (
        <div className="cs-alert cs-alert--danger">{errorMsg}</div>
      ) : blobUrl && (isImg || isPdf) ? (
        <VaultPreviewMedia blobUrl={blobUrl} fileName={file.fileName} image={isImg} />
      ) : (
        <div className="plm-empty">该文件类型不支持内嵌预览。</div>
      )}

      {canDownloadVault && <div className="plm-detail-actions">
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          onClick={() => onDownload(file)}
        >
          安全下载原件
        </button>
      </div>}
    </div>
  );
}

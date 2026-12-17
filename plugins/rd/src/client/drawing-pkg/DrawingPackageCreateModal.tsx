import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useState } from 'react';
import { Plus, Send, Upload, X } from 'lucide-react';
import {
  DEFAULT_CRAFT_FOLDERS,
  DRAWING_PACKAGE_TEMPLATE_FOLDERS,
  DRAWING_PACKAGE_TEMPLATE_LABELS,
  DRAWING_PACKAGE_TEMPLATES,
  STAGE_STAMP_LABELS,
  type AttachDrawingFileInput,
  type CreateDrawingPackageInput,
  type DrawingPackage,
  type DrawingPackageTemplate,
  type PackageSignerAssignment,
  type StageStamp,
} from '../../shared/drawing-pkg/index.js';
import { BORDER_SUBTLE } from './drawingPkgShared.js';

export interface CreateDrawingPackageModalProps {
  open: boolean;
  submitting: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSubmit: (input: CreateDrawingPackageInput) => Promise<boolean>;
}

const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  padding: '7px 10px',
  fontSize: 13,
  backgroundColor: 'var(--card)',
  color: 'var(--foreground)',
  fontFamily: 'inherit',
};

const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  fontWeight: 500,
  color: 'var(--foreground)',
  marginBottom: 4,
};

export function CreateDrawingPackageModal({
  open,
  submitting,
  errorMessage = null,
  onClose,
  onSubmit,
}: CreateDrawingPackageModalProps) {
  const [packageCode, setPackageCode] = useState('');
  const [productCode, setProductCode] = useState('');
  const [productName, setProductName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [stageStamp, setStageStamp] = useState<StageStamp>('sample');
  const [version, setVersion] = useState('V1.0');
  const [folderTemplate, setFolderTemplate] = useState<DrawingPackageTemplate>('structural');
  const [foldersText, setFoldersText] = useState(DEFAULT_CRAFT_FOLDERS.slice(0, 3).join(', '));
  const [localError, setLocalError] = useState<string | null>(null);

  const handleTemplateChange = (nextTemplate: DrawingPackageTemplate) => {
    setFolderTemplate(nextTemplate);
    setFoldersText(DRAWING_PACKAGE_TEMPLATE_FOLDERS[nextTemplate].join(', '));
  };

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const cleanPkgCode = packageCode.trim();
    const cleanProdCode = productCode.trim();
    const cleanProdName = productName.trim();
    const cleanPkgName = packageName.trim();
    if (!cleanPkgCode || !cleanProdCode || !cleanProdName || !cleanPkgName) {
      setLocalError('请填写图纸包编号、产品型号、产品名称与图纸包名称');
      return;
    }
    const craftFolders = foldersText
      .split(/[,，、\n]/)
      .map((s: string) => s.trim())
      .filter(Boolean);
    const ok = await onSubmit({
      package_code: cleanPkgCode,
      product_code: cleanProdCode,
      product_name: cleanProdName,
      package_name: cleanPkgName,
      stage_stamp: stageStamp,
      version: version.trim() || 'V1.0',
      craft_folders: craftFolders.length > 0 ? craftFolders : undefined,
      sign_before_download: true,
    });
    if (ok) {
      setPackageCode('');
      setProductCode('');
      setProductName('');
      setPackageName('');
      setVersion('V1.0');
      setFolderTemplate('structural');
      setFoldersText(DEFAULT_CRAFT_FOLDERS.slice(0, 3).join(', '));
      onClose();
    }
  };

  return (
    <Overlay
      onRequestClose={onClose} canClose={() => !(submitting)} protectChanges
      aria-label="新建结构图纸发布包"
      data-drawing-pkg-create-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.36)',

        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: 'min(500px, 95vw)',
          backgroundColor: 'var(--card)',
          border: BORDER_SUBTLE,
          borderRadius: 12,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxShadow: '0 16px 40px rgba(15, 23, 42, 0.14)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>新建结构图纸发布包</h3>
          <button
            type="button"
            aria-label="关闭新建图纸包弹窗"
            onClick={onClose}
            style={{
              border: BORDER_SUBTLE,
              background: 'transparent',
              borderRadius: 6,
              padding: 5,
              cursor: 'pointer',
              color: 'var(--muted-foreground)',
            }}
          >
            <X size={15} />
          </button>
        </div>

        {(localError || errorMessage) && (
          <div
            role="alert"
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              fontSize: 12,
              color: 'var(--cs-danger-fg)',
              backgroundColor: 'var(--cs-danger-bg)',
            }}
          >
            {localError || errorMessage}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="dp-create-code" style={LABEL_STYLE}>
              图纸包编号 *
            </label>
            <input
              id="dp-create-code"
              data-dp-input="package_code"
              style={INPUT_STYLE}
              placeholder="如 PKG-LAB1876-V01"
              value={packageCode}
              onChange={(e) => setPackageCode(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="dp-create-version" style={LABEL_STYLE}>
              发布版本 *
            </label>
            <input
              id="dp-create-version"
              data-dp-input="version"
              style={INPUT_STYLE}
              placeholder="V1.0"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="dp-create-prod-code" style={LABEL_STYLE}>
              产品型号 / SAP 料号 *
            </label>
            <input
              id="dp-create-prod-code"
              data-dp-input="product_code"
              style={INPUT_STYLE}
              placeholder="如 LAB1876 或 7019998265"
              value={productCode}
              onChange={(e) => setProductCode(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="dp-create-prod-name" style={LABEL_STYLE}>
              产品名称 *
            </label>
            <input
              id="dp-create-prod-name"
              data-dp-input="product_name"
              style={INPUT_STYLE}
              placeholder="如 工业测量设备"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label htmlFor="dp-create-pkg-name" style={LABEL_STYLE}>
            图纸包名称 *
          </label>
          <input
            id="dp-create-pkg-name"
            data-dp-input="package_name"
            style={INPUT_STYLE}
            placeholder="如 样机结构全套受控图纸包"
            value={packageName}
            onChange={(e) => setPackageName(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="dp-create-template" style={LABEL_STYLE}>
            图档目录模板
          </label>
          <RdSelect
            id="dp-create-template"
            data-dp-input="folder_template"
            style={INPUT_STYLE}
            value={folderTemplate}
            onValueChange={(nextValue) =>
              handleTemplateChange(nextValue as DrawingPackageTemplate)
            }
            options={DRAWING_PACKAGE_TEMPLATES.map((tpl) => ({
              value: tpl,
              label: DRAWING_PACKAGE_TEMPLATE_LABELS[tpl],
            }))}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="dp-create-stage" style={LABEL_STYLE}>
              受控红章阶段 *
            </label>
            <RdSelect
              id="dp-create-stage"
              data-dp-input="stage_stamp"
              style={INPUT_STYLE}
              value={stageStamp}
              onValueChange={(nextValue) => setStageStamp(nextValue as StageStamp)}
              options={(['sample', 'trial', 'formal'] as const).map((st) => ({ value: st, label: STAGE_STAMP_LABELS[st] }))}
            />
          </div>
          <div>
            <label htmlFor="dp-create-folders" style={LABEL_STYLE}>
              工艺 / 专业子目录（逗号分隔）
            </label>
            <input
              id="dp-create-folders"
              data-dp-input="craft_folders"
              style={INPUT_STYLE}
              value={foldersText}
              onChange={(e) => setFoldersText(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '7px 14px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              background: 'var(--card)',
              color: 'var(--foreground)',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            取消
          </button>
          <button
            type="submit"
            data-dp-create-submit="true"
            disabled={submitting}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 14px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: 'var(--foreground)',
              color: 'var(--primary-foreground)',
              fontSize: 13,
              fontWeight: 500,
              cursor: submitting ? 'not-allowed' : 'pointer',
            }}
          >
            <Plus size={14} />
            {submitting ? '创建中…' : '创建草稿图纸包'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

export interface DraftPackageActionsPanelProps {
  pkg: DrawingPackage;
  fileCount: number;
  submitting: boolean;
  onAttachFile?: (packageCode: string, input: AttachDrawingFileInput) => Promise<boolean>;
  onSubmitSignoff?: (
    packageCode: string,
    signers: PackageSignerAssignment[],
    expectedLockVersion: number,
  ) => Promise<boolean>;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取本地图纸文件失败'));
    reader.readAsDataURL(file);
  });
}

export function DraftPackageActionsPanel({
  pkg,
  fileCount,
  submitting,
  onAttachFile,
  onSubmitSignoff,
}: DraftPackageActionsPanelProps) {
  const defaultFolder = pkg.craft_folders[0] ?? '机加工';
  const [craftSubfolder, setCraftSubfolder] = useState(defaultFolder);
  const [drawingNo, setDrawingNo] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [signerRole, setSignerRole] = useState('结构负责人');
  const [signerUserId, setSignerUserId] = useState('');
  const [signerName, setSignerName] = useState('结构负责人');
  const [panelError, setPanelError] = useState<string | null>(null);

  const handleUploadAttach = async () => {
    if (!onAttachFile || !selectedFile) {
      setPanelError('请先选择待上传的 PDF 或 CAD 图档文件');
      return;
    }
    setPanelError(null);
    try {
      const contentBase64 = await readFileAsBase64(selectedFile);
      const ok = await onAttachFile(pkg.package_code, {
        file_name: selectedFile.name,
        craft_subfolder: craftSubfolder || defaultFolder,
        drawing_no: drawingNo.trim() || null,
        size_bytes: selectedFile.size,
        content_base64: contentBase64,
        expected_lock_version: pkg.lock_version,
      });
      if (ok) {
        setSelectedFile(null);
        setDrawingNo('');
      }
    } catch (err) {
      setPanelError(errorText(err, '上传挂接图档失败'));
    }
  };

  const handleSubmitForSignoff = async () => {
    if (!onSubmitSignoff) return;
    setPanelError(null);
    const cleanUid = signerUserId.trim();
    if (!cleanUid) {
      setPanelError('请填写会签人用户 ID（需满足职责分离，不可与包负责人相同）');
      return;
    }
    await onSubmitSignoff(
      pkg.package_code,
      [
        {
          signer_role: signerRole.trim() || '结构负责人',
          signer_user_id: cleanUid,
          signer_name: signerName.trim() || signerRole.trim() || '会签评审人',
        },
      ],
      pkg.lock_version,
    );
  };

  return (
    <section
      aria-label="草稿图纸包上传与发起会签"
      data-draft-pkg-actions="true"
      style={{
        border: BORDER_SUBTLE,
        borderRadius: 10,
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 600 }}>草稿操作：上传图档与提交会签</div>

      {panelError && (
        <div style={{ fontSize: 12, color: 'var(--cs-danger-fg)' }} role="alert">
          {panelError}
        </div>
      )}

      {onAttachFile && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            paddingBottom: 10,
            borderBottom: BORDER_SUBTLE,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <RdSelect
              aria-label="选择工艺子目录"
              data-draft-attach-folder="true"
              style={INPUT_STYLE}
              value={craftSubfolder}
              onValueChange={(nextValue) => setCraftSubfolder(nextValue)}
              options={(pkg.craft_folders.length > 0 ? pkg.craft_folders : DEFAULT_CRAFT_FOLDERS).map((f: string) => ({ value: f, label: f }))}
            />
            <input
              aria-label="图号"
              data-draft-attach-drawing-no="true"
              style={INPUT_STYLE}
              placeholder="图号（可选）"
              value={drawingNo}
              onChange={(e) => setDrawingNo(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="file"
              data-draft-attach-file-input="true"
              accept=".pdf,.step,.stp,.iges,.igs,.brep,.stl,.obj,.dxf,.dwg,.zip,.rar,.7z,.gerber,.gbr,.pho,.rep,.drl,.lst,.gtl,.gbl,.png,.jpg,.jpeg,.svg,.csv,.xlsx,.xls,.docx,.pptx,.txt,.log,.sldprt,.sldasm,.prt,.dsn,.brd,.pcb,.pcbdoc,.schdoc,.cry"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              style={{ flex: '1 1 200px', fontSize: 12 }}
            />
            <button
              type="button"
              data-draft-attach-submit="true"
              disabled={submitting || !selectedFile}
              onClick={() => void handleUploadAttach()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '6px 12px',
                borderRadius: 8,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--card)',
                color: 'var(--foreground)',
                fontSize: 12,
                cursor: submitting || !selectedFile ? 'not-allowed' : 'pointer',
              }}
            >
              <Upload size={13} />
              上传并挂入图纸包
            </button>
          </div>
        </div>
      )}

      {onSubmitSignoff && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--foreground)' }}>
            指定会签评审人后即可锁定图档并发起会签（当前已挂接 {fileCount} 份图档）：
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            <input
              aria-label="会签角色"
              data-draft-signer-role="true"
              style={INPUT_STYLE}
              value={signerRole}
              onChange={(e) => setSignerRole(e.target.value)}
              placeholder="会签角色"
            />
            <input
              aria-label="会签人用户 ID"
              data-draft-signer-uid="true"
              style={INPUT_STYLE}
              value={signerUserId}
              onChange={(e) => setSignerUserId(e.target.value)}
              placeholder="会签人用户 ID *"
            />
            <input
              aria-label="会签角色称谓"
              data-draft-signer-name="true"
              style={INPUT_STYLE}
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              placeholder="角色称谓"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              data-draft-submit-signoff-btn="true"
              disabled={submitting || fileCount === 0}
              onClick={() => void handleSubmitForSignoff()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 14px',
                borderRadius: 8,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--foreground)',
                color: 'var(--primary-foreground)',
                fontSize: 13,
                cursor: submitting || fileCount === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              <Send size={13} />
              提交会签
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

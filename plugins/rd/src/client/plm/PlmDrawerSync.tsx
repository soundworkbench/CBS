import { errorText } from '../api/feedback';
import React, { type MutableRefObject } from 'react';
import type {
  PlmBomResponse,
  PlmCadFile,
  PlmCcbDepartment,
  PlmCreateEcnInput,
  PlmEcn,
  PlmEcnAction,
  PlmEcr,
  PlmEcrAction,
  PlmEcrTransitionInput,
  PlmEcrCreateInput,
  PlmEcrNotifyDispatchResponse,
  PlmBomOverviewResponse,
  PlmPart,
  PlmReleasePackage,
  PlmVaultFile,
} from '../../shared/plm/index.js';
import { fetchPlmVaultFileBlob } from './plmApi.js';
import type { ClientPlmBomSelection } from './plmClientTypes.js';
import { type PlmDrawerPayload } from './PlmDetailContent.js';
import type { PlmChangeSubTab } from './PlmEcnBoard.js';
import type { Plm3dViewerFileRef } from './Plm3dViewerModal.js';
import type { ActiveDrawerKind, PlmTabKey } from './usePlmWorkspaceState.js';
import { deferPanel } from '../deferPanel';

const PlmBaselineDiffDrawer = deferPanel(() => import('./PlmBaselineDiffDrawer.js').then(m => m.PlmBaselineDiffDrawer));
const PlmCadImportDrawer = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmCadImportDrawer));
const PlmEcnDetailContent = deferPanel(() => import('./PlmEcnBoard.js').then(m => m.PlmEcnDetailContent));
const PlmNewEcnFormContent = deferPanel(() => import('./PlmEcnBoard.js').then(m => m.PlmNewEcnFormContent));
const PlmPartDetailContent = deferPanel(() => import('./PlmPartDetailContent.js').then(m => m.PlmPartDetailContent));
const PlmEcrDetailContent = deferPanel(() => import('./PlmEcrBoard.js').then(m => m.PlmEcrDetailContent));
const PlmNewEcrFormContent = deferPanel(() => import('./PlmEcrBoard.js').then(m => m.PlmNewEcrFormContent));
const PlmEcrNotifyPreviewDrawer = deferPanel(() => import('./PlmEcrBoard.js').then(m => m.PlmEcrNotifyPreviewDrawer));
const PlmPartRequestDrawer = deferPanel(() => import('./PlmPartRequestDrawer.js').then(m => m.PlmPartRequestDrawer));
const PlmReleasePkgCreateDrawer = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmReleasePkgCreateDrawer));
const PlmReleasePkgDetailDrawer = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmReleasePkgDetailDrawer));
const PlmVaultPreviewDrawer = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmVaultPreviewDrawer));
const PlmVaultUploadDrawer = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmVaultUploadDrawer));

export interface BuildPlmDrawerArgs {
  activeDrawer: ActiveDrawerKind;
  activeDrawerRef: MutableRefObject<ActiveDrawerKind>;
  parts: PlmPart[];
  ecns: PlmEcn[];
  ecrs: PlmEcr[];
  vaultFiles: PlmVaultFile[];
  releasePkgs: PlmReleasePackage[];
  overview: PlmBomOverviewResponse | null;
  bomResponse: PlmBomResponse | null;
  productTypeLabels?: Record<string, string | undefined>;
  bomSelection: ClientPlmBomSelection;
  busyFileKey: string | null;
  transitioningEcn: boolean;
  signingDept: PlmCcbDepartment | null;
  verifyingClose: boolean;
  creatingEcn: boolean;
  transitioningEcr: boolean;
  signingEcrNode?: boolean;
  dispatchingEcrNotify?: boolean;
  creatingEcr: boolean;
  updatingEcr?: boolean;
  canWrite?: boolean;
  setTab: (tab: PlmTabKey) => void;
  setChangeSubTab: (sub: PlmChangeSubTab) => void;
  setActiveDrawer: (next: ActiveDrawerKind) => void;
  setActive3dFile: (file: Plm3dViewerFileRef | null) => void;
  setVaultFiles: React.Dispatch<React.SetStateAction<PlmVaultFile[]>>;
  setReleasePkgs: React.Dispatch<React.SetStateAction<PlmReleasePackage[]>>;
  onOpenPartDetail?: (sapCode: string) => void;
  onPartDataChanged?: (sapCode: string) => void;
  onOpenDrawer: (content: PlmDrawerPayload | null, immediate?: boolean) => void;
  onJumpToFlow?: (projectId: string) => void;
  onJumpToProductTree?: (productName: string) => void;
  onToast?: (message: string) => void;
  handleToggleCadLock: (part: PlmPart, file: PlmCadFile) => Promise<void>;
  handleTransitionEcn: (
    ecn: PlmEcn,
    action: PlmEcnAction,
    comment?: string,
    overrideReason?: string,
  ) => Promise<void>;
  handleSignoffEcn: (
    ecn: PlmEcn,
    dept: PlmCcbDepartment,
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => Promise<void>;
  handleVerifyCloseEcn: (ecn: PlmEcn, batchOrWo: string, note?: string) => Promise<void>;
  handleCreateEcn: (input: PlmCreateEcnInput) => Promise<void>;
  handleCreateEcr: (input: PlmEcrCreateInput) => Promise<void>;
  handleUpdateEcr?: (ecrNo: string, input: PlmEcrCreateInput) => Promise<void>;
  handleTransitionEcr: (
    ecr: PlmEcr,
    action: PlmEcrAction,
    opts?: Omit<PlmEcrTransitionInput, 'action' | 'ecrNo'>,
  ) => Promise<void>;
  handleSignoffEcrNode?: (
    ecr: PlmEcr,
    nodeId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => Promise<void>;
  handleDispatchEcrNotify?: (
    ecr: PlmEcr,
    mode: 'dry_run' | 'mark_notified',
    note?: string,
  ) => Promise<PlmEcrNotifyDispatchResponse | undefined>;
  handleSelectBom: (sel: ClientPlmBomSelection) => void;
  loadVaultData: () => Promise<void>;
}

export function buildPlmDrawerPayload(args: BuildPlmDrawerArgs): PlmDrawerPayload | null {
  const {
    activeDrawer,
    activeDrawerRef,
    parts,
    ecns,
    ecrs,
    vaultFiles,
    releasePkgs,
    overview,
    bomResponse,
    productTypeLabels,
    bomSelection,
    busyFileKey,
    transitioningEcn,
    signingDept,
    verifyingClose,
    creatingEcn,
    transitioningEcr,
    signingEcrNode,
    dispatchingEcrNotify,
    creatingEcr,
    updatingEcr = false,
    canWrite = true,
    setTab,
    setChangeSubTab,
    setActiveDrawer,
    setActive3dFile,
    setVaultFiles,
    setReleasePkgs,
    onOpenDrawer,
    onOpenPartDetail,
    onPartDataChanged,
    onJumpToFlow,
    onJumpToProductTree,
    onToast,
    handleToggleCadLock,
    handleTransitionEcn,
    handleSignoffEcn,
    handleVerifyCloseEcn,
    handleCreateEcn,
    handleCreateEcr,
    handleUpdateEcr,
    handleTransitionEcr,
    handleSignoffEcrNode,
    handleDispatchEcrNotify,
    handleSelectBom,
    loadVaultData,
  } = args;

  if (!activeDrawer) return null;

  if (activeDrawer.kind === 'part') {
    const part = activeDrawer.part ?? parts.find((p) => p.sap === activeDrawer.sap);
    if (!part) return null;
    const canExpandAsTopBom = Boolean(part.hasBom || activeDrawer.hasSubBom);
    const subtitleParts = [
      part.sap,
      part.productType ? part.productType : `版本 ${part.rev}`,
      part.plants && part.plants.length > 0 ? `工厂 ${part.plants.join('/')}` : part.tool,
    ].filter(Boolean);

    return {
      swapKey: `plm-part${activeDrawer.engineeringOnly ? '-engineering' : ''}:${part.sap}`,
      title: activeDrawer.engineeringOnly ? '工程主数据补录' : part.name,
      subtitle: subtitleParts.join(' · '),
      headerAction: !activeDrawer.engineeringOnly && onOpenPartDetail && (
        <button
          type="button"
          className="cs-sheet-ghost-action"
          data-sheet-expand-detail="true"
          onClick={() => onOpenPartDetail(part.sap)}
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path d="M9.5 2.5h4v4M13.5 2.5L8.75 7.25M6.5 13.5h-4v-4M2.5 13.5l4.75-4.75" />
          </svg>
          <span>完整详情</span>
        </button>
      ),
      body: (
        <PlmPartDetailContent
          part={part}
          productTypeLabels={productTypeLabels ?? bomResponse?.productTypeLabels}
          engineeringOnly={activeDrawer.engineeringOnly}
          onPartDataChanged={onPartDataChanged}
          whereUsed={activeDrawer.whereUsed ?? undefined}
          vaultFiles={vaultFiles}
          busyFileKey={busyFileKey}
          onToggleCadLock={handleToggleCadLock}
          onOpen3dViewer={(file) => setActive3dFile(file)}
          onVault3dUploaded={(file) => {
            setVaultFiles((prev) => [file, ...prev.filter((x) => x.fileId !== file.fileId)]);
            void loadVaultData();
            const curDrawer = activeDrawerRef.current;
            if (curDrawer?.kind === 'part' && curDrawer.sap === file.sapCode) {
              onToast?.(`已上传 3D 模型 ${file.fileName}，正在打开三维看图`);
              setActive3dFile(file);
            } else {
              onToast?.(`已上传 3D 模型 ${file.fileName}（归属料号 ${file.sapCode}）`);
            }
          }}
          onSelectEcn={(ecnId) => {
            setTab('ecn');
            setChangeSubTab('ecn');
            setActiveDrawer({ kind: 'ecn', id: ecnId });
          }}
          onJumpToProductTree={onJumpToProductTree}
          onSelectProductBom={(pid, opts) => {
            handleSelectBom({
              productId: pid,
              plant: opts?.plant,
              bomKey: opts?.bomKey,
              label: opts?.label,
            });
          }}
          onToast={onToast}
        />
      ),
      footer: !activeDrawer.engineeringOnly && (
        <div className="plm-detail-actions">
          {canExpandAsTopBom && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-expand-top-bom={part.sap}
              onClick={() => {
                handleSelectBom({
                  productId: part.sap,
                  plant: part.plants?.[0],
                  label: part.name,
                });
              }}
            >
              作为顶层展开 EBOM
            </button>
          )}
          <button
            type="button"
            className={canExpandAsTopBom ? 'cs-btn cs-btn--secondary' : 'cs-btn cs-btn--primary'}
            onClick={() => {
              setTab('ecn');
              setActiveDrawer(null);
              onOpenDrawer(null);
            }}
          >
            查看工程变更 ECN
          </button>
          {onJumpToProductTree && part.usedIn[0] && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              onClick={() => {
                onOpenDrawer(null);
                setActiveDrawer(null);
                onJumpToProductTree(part.usedIn[0]!);
              }}
            >
              产品树查看
            </button>
          )}
        </div>
      ),
    };
  }

  if (activeDrawer.kind === 'ecn') {
    const ecn = ecns.find((e) => e.id === activeDrawer.id);
    if (!ecn) return null;
    return {
      swapKey: `plm-ecn:${ecn.id}`,
      title: ecn.id,
      subtitle: ecn.title,
      body: (
        <PlmEcnDetailContent
          ecn={ecn}
          transitioning={transitioningEcn}
          signingDept={signingDept}
          verifyingClose={verifyingClose}
          onTransition={handleTransitionEcn}
          onSignoff={handleSignoffEcn}
          onVerifyClose={handleVerifyCloseEcn}
          onSelectPartSap={(sap) => setActiveDrawer({ kind: 'part', sap })}
        />
      ),
      footer: (
        <div className="plm-detail-actions">
          {onJumpToFlow && ecn.feishuProjId && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              data-plm-jump-flow={ecn.feishuProjId}
              onClick={() => {
                onOpenDrawer(null);
                setActiveDrawer(null);
                onJumpToFlow(ecn.feishuProjId!);
              }}
            >
              前往开发流程
            </button>
          )}
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            onClick={() => {
              setTab('sap');
              setActiveDrawer(null);
              onOpenDrawer(null);
            }}
          >
            查看 SAP 抛转队列
          </button>
        </div>
      ),
    };
  }

  if (activeDrawer.kind === 'new_ecn') {
    const curBom = overview?.bomSummaries.find(
      (b) =>
        b.id === bomSelection.productId ||
        b.material === bomSelection.productId ||
        (bomSelection.bomKey && b.bomKey === bomSelection.bomKey),
    );
    return {
      swapKey: 'plm-new-ecn',
      title: '发起工程变更（ECN）',
      subtitle: '受影响物料将自动执行 Where-Used 影响分析',
      body: (
        <PlmNewEcnFormContent
          parts={parts}
          defaultProjectId={curBom?.feishuProjId || ''}
          defaultProjectName={curBom?.productName || bomResponse?.bom?.productName || ''}
          submitting={creatingEcn}
          onSubmit={handleCreateEcn}
          onCancel={() => {
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'ecr') {
    const ecr = ecrs.find((e) => e.ecrNo === activeDrawer.ecrNo);
    if (!ecr) return null;
    const isEditableDraft =
      canWrite && ecr.status === 'draft' && !ecr.isHistoricalImport && Boolean(handleUpdateEcr);
    return {
      swapKey: `plm-ecr:${ecr.ecrNo}:${isEditableDraft ? 'draft' : 'detail'}`,
      title: isEditableDraft ? `编辑变更草稿 · ${ecr.ecrNo}` : `会签详情 · ${ecr.ecrNo}`,
      subtitle: ecr.title,
      width: 640,
      body: isEditableDraft ? (
        <PlmNewEcrFormContent
          key={ecr.ecrNo}
          initialEcr={ecr}
          parts={parts}
          submitting={updatingEcr}
          onSubmit={(input) => handleUpdateEcr!(ecr.ecrNo, input)}
          onCancel={() => {
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
        />
      ) : (
        <PlmEcrDetailContent
          key={ecr.ecrNo}
          ecr={ecr}
          transitioning={transitioningEcr}
          signingNode={signingEcrNode}
          onTransition={handleTransitionEcr}
          onSignoffNode={handleSignoffEcrNode}
          onOpenNotifyPreview={(target) => setActiveDrawer({ kind: 'ecr_notify', ecrNo: target.ecrNo })}
          onSelectPartSap={(sap) => setActiveDrawer({ kind: 'part', sap })}
          onJumpToEcn={(ecnId) => {
            setChangeSubTab('ecn');
            setActiveDrawer({ kind: 'ecn', id: ecnId });
          }}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'ecr_notify') {
    const ecr = ecrs.find((e) => e.ecrNo === activeDrawer.ecrNo);
    if (!ecr) return null;
    return {
      swapKey: `plm-ecr-notify:${ecr.ecrNo}`,
      title: `部门通告预览 · ${ecr.ecrNo}`,
      subtitle: ecr.title,
      width: 640,
      body: (
        <PlmEcrNotifyPreviewDrawer
          ecr={ecr}
          dispatching={dispatchingEcrNotify}
          onDispatch={async (target, mode, note) =>
            handleDispatchEcrNotify ? handleDispatchEcrNotify(target, mode, note) : undefined
          }
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'new_ecr') {
    return {
      swapKey: 'plm-new-ecr',
      title: '发起设计变更评审单 (JL-QA-005 V1.5)',
      subtitle: '质量人员 (DQE) 强制必复核 · 涉及认证变更自动锁定三角色加签',
      width: 640,
      body: (
        <PlmNewEcrFormContent
          parts={parts}
          submitting={creatingEcr}
          onSubmit={handleCreateEcr}
          onCancel={() => {
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'part_request') {
    return {
      swapKey: 'plm-part-request',
      title: '新料查重与预编码申请',
      subtitle: '实时检索 SAP 主数据防呆查重',
      body: (
        <PlmPartRequestDrawer
          onSelectExistingSap={(sap) => setActiveDrawer({ kind: 'part', sap })}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'baseline') {
    if (!bomResponse) return null;
    const { bom } = bomResponse;
    return {
      swapKey: JSON.stringify(['plm-baseline', bom.id, bom.bomKey, bom.plant, activeDrawer.mode]),
      title: activeDrawer.mode === 'freeze' ? '冻结 BOM 阶段基线' : 'BOM 基线双版本红线对比',
      subtitle: `${bom.productName} (${bom.material || bom.id})`,
      body: (
        <PlmBaselineDiffDrawer
          productId={bom.id}
          productName={bom.productName}
          bomKey={bom.bomKey}
          plant={bom.plant}
          initialMode={activeDrawer.mode}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'cad_import') {
    const productName =
      bomResponse?.bom?.productName || bomSelection.label || bomSelection.productId;
    return {
      swapKey: `plm-cad-import:${bomSelection.productId}`,
      title: '导入 CAD BOM 自动校对',
      subtitle: '比对 SolidWorks / UG / Cadence / Altium CSV 与 SAP 主数据',
      body: (
        <PlmCadImportDrawer
          defaultParentMaterial={bomResponse?.bom?.material || bomSelection.productId}
          defaultParentName={productName}
          onSelectPartSap={(sap) => setActiveDrawer({ kind: 'part', sap })}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'vault_upload') {
    const reviseTarget = activeDrawer.reviseTarget ?? null;
    return {
      swapKey: reviseTarget ? `plm-vault-revise:${reviseTarget.docMasterId}` : 'plm-vault-upload',
      title: reviseTarget ? `升版上传 · ${reviseTarget.docMasterId}` : '上传受控图档至电子仓',
      subtitle: reviseTarget
        ? `当前 ${reviseTarget.version} (${reviseTarget.lifecycle}) · 自动维护不可变版本链与 SHA-256 指纹`
        : '支持 ≤200MB 大文件分片流式上传、自动计算 SHA-256 指纹与不可变版本链管理',
      body: (
        <PlmVaultUploadDrawer
          defaultSapCode={bomResponse?.bom?.material || bomSelection.productId || parts[0]?.sap || ''}
          reviseTarget={reviseTarget}
          onUploaded={(file) => {
            setVaultFiles((prev) => [file, ...prev.filter((x) => x.fileId !== file.fileId)]);
            void loadVaultData();
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
          onCancel={() => {
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'vault_preview') {
    const file = activeDrawer.file;
    return {
      swapKey: `plm-vault-preview:${file.fileId}`,
      title: file.fileName,
      subtitle: `${file.sapCode} · ${file.version}`,
      body: (
        <PlmVaultPreviewDrawer
          file={file}
          onDownload={async (f) => {
            try {
              const { blob } = await fetchPlmVaultFileBlob(f.fileId, false);
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = f.fileName;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (err) {
              onToast?.(errorText(err, '下载失败'));
            }
          }}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'pkg_create') {
    return {
      swapKey: 'plm-pkg-create',
      title: '创建供应商受控外发包',
      subtitle: '仅允许勾选「已发布」受控图档，自动附加动态水印',
      body: (
        <PlmReleasePkgCreateDrawer
          vaultFiles={vaultFiles}
          onCreated={(pkg) => {
            setReleasePkgs((prev) => [pkg, ...prev]);
            setActiveDrawer({ kind: 'pkg_detail', pkgNo: pkg.pkgNo });
          }}
          onCancel={() => {
            setActiveDrawer(null);
            onOpenDrawer(null);
          }}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  if (activeDrawer.kind === 'pkg_detail') {
    const pkg = releasePkgs.find((p) => p.pkgNo === activeDrawer.pkgNo);
    if (!pkg) return null;
    return {
      swapKey: `plm-pkg:${pkg.pkgNo}`,
      title: pkg.pkgNo,
      subtitle: `${pkg.supplierName} · 下载 ${pkg.downloadCount}/${pkg.maxDownloads}`,
      body: (
        <PlmReleasePkgDetailDrawer
          pkg={pkg}
          vaultFiles={vaultFiles}
          onUpdated={(updated) => {
            setReleasePkgs((prev) => prev.map((x) => (x.pkgNo === updated.pkgNo ? updated : x)));
          }}
          onRefreshVault={() => void loadVaultData()}
          onToast={onToast}
        />
      ),
      footer: null,
    };
  }

  return null;
}

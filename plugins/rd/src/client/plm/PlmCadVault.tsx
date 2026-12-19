import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { Table, WorkbenchDataCard } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  PlmCadFile,
  PlmPart,
  PlmReleasePackage,
  PlmVaultFile,
} from '../../shared/plm/index.js';
import { PlmVaultPanel, type PlmVaultPanelMode } from './PlmVaultPanel.js';
import { deferPanel } from '../deferPanel';

export {
  PlmCadImportDrawer,
  PlmReleasePkgCreateDrawer,
  PlmReleasePkgDetailDrawer,
  PlmVaultPreviewDrawer,
  PlmVaultUploadDrawer,
} from './PlmVaultPanel.js';

const DocRmaPilotPanel = deferPanel(() => import('../doc-rma-pilot/index.js').then(m => m.DocRmaPilotPanel));
const DrawingDiffWorkbench = deferPanel(() => import('../drawing-diff/index.js').then(m => m.DrawingDiffWorkbench));
const DrawingPackagesView = deferPanel(() => import('../drawing-pkg/index.js').then(m => m.DrawingPackagesView));
const GitVaultWorkbenchLazy = deferPanel(() => import('./vault/GitVaultWorkbenchLazy.js').then(m => m.GitVaultWorkbenchLazy));

export type PlmVaultSubTab =
  | PlmVaultPanelMode
  | 'version_space'
  | 'merge_review'
  | 'history_baseline'
  | 'dlp_guard'
  | 'drawing_packages'
  | 'drawing_diff'
  | 'doc_templates';

const VAULT_SUBTABS: Array<{ key: PlmVaultSubTab; label: string }> = [
  { key: 'vault', label: '受控电子仓' },
  { key: 'version_space', label: '版本空间' },
  { key: 'merge_review', label: '合并评审' },
  { key: 'history_baseline', label: '历史基线' },
  { key: 'dlp_guard', label: '防泄密' },
  { key: 'drawing_packages', label: '受控图纸包' },
  { key: 'packages', label: '外发受控包' },
  { key: 'bridge', label: 'CAD集成' },
  { key: 'drawing_diff', label: '图档比对' },
  { key: 'doc_templates', label: '受控文档' },
];

const DLP_TAB_ROLES = new Set(['doc_control', 'rd_builder', 'plm_admin', 'rd_admin', 'admin', 'root']);
const WORKBENCH_WRITE_ROLE_SET = new Set(
  WORKBENCH_WRITE_ALLOWED_ROLES.map((r) => r.toLowerCase()),
);

const CAD_TOOLS = ['ALL', 'SolidWorks', 'UG', 'Cadence', 'Altium'] as const;
const CAD_DISCIPLINE_OPTIONS = [
  { value: 'ALL', label: '全部专业' },
  { value: 'structural', label: '结构 CAD' },
  { value: 'hardware', label: '硬件 ECAD' },
] as const;
type CadDisciplineFilter = (typeof CAD_DISCIPLINE_OPTIONS)[number]['value'];
const CAD_PURPOSE_OPTIONS = [
  { value: 'ALL', label: '全部用途' },
  { value: 'ecad_sch', label: '原理图' },
  { value: 'ecad_pcb', label: 'PCB 版图' },
  { value: 'ecad_gerber', label: 'Gerber 制板' },
  { value: 'ecad_assembly', label: '装配与坐标' },
  { value: 'ecad_fab_spec', label: '制板要求' },
  { value: 'structural_3d', label: '结构三维' },
  { value: 'drawing_2d', label: '二维工程图' },
] as const;
type CadPurposeFilter = (typeof CAD_PURPOSE_OPTIONS)[number]['value'];
const LOCK_FILTERS = [
  { value: 'ALL', label: '全部' },
  { value: 'checked_out', label: '已检出' },
  { value: 'controlled', label: '已受控' },
] as const;

export type PlmVaultView = 'files' | 'locks';

export interface PlmCadVaultProps {
  parts: PlmPart[];
  vaultFiles: PlmVaultFile[];
  vaultTotal?: number;
  vaultRefreshVersion?: number;
  onVaultTotalChange?: (total: number) => void;
  releasePkgs: PlmReleasePackage[];
  subTab: PlmVaultSubTab;
  vaultView?: PlmVaultView;
  onVaultViewChange?: (view: PlmVaultView) => void;
  uploadAction?: React.ReactNode;
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  busyFileKey: string | null;
  loading?: boolean;
  onChangeSubTab: (next: PlmVaultSubTab) => void;
  onToggleLock: (part: PlmPart, file: PlmCadFile) => void;
  onSelectPart: (part: PlmPart) => void;
  onRefreshVault: () => void;
  onVaultFileUpdated: (file: PlmVaultFile) => void;
  onOpenUploadDrawer: (reviseTarget?: PlmVaultFile) => void;
  onOpenPreviewDrawer: (file: PlmVaultFile) => void;
  onOpen3dViewer?: (file: PlmVaultFile) => void;
  onOpenCreatePkgDrawer: () => void;
  onSelectPkg: (pkg: PlmReleasePackage) => void;
  onOpenCadImport: () => void;
  onToast?: (msg: string) => void;
}

interface FlatCadRow {
  part: PlmPart;
  file: PlmCadFile;
  isNative: boolean;
}

function usePillThumb(depKey: string) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = containerRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setRect({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [depKey]);

  return { containerRef, rect };
}

function isNativeCadFile(file: PlmCadFile): boolean {
  if (file.category === 'native') return true;
  return /\.(sldasm|sldprt|prt|dsn|brd|pcb|schdoc|pcbdoc|olb|intlib|pho|drl|gtl|gbl|cry)$/i.test(
    file.fileName,
  );
}

function inferCadFileDiscipline(file: PlmCadFile): 'structural' | 'hardware' {
  const text = `${file.fileName} ${file.fileType} ${file.tool}`.toLowerCase();
  if (
    /\.(dsn|brd|pcb|schdoc|pcbdoc|pho|rep|drl|lst|gtl|gbl|gerber|gbr|cry)$/i.test(file.fileName) ||
    /cadence|altium|gerber|原理图|pcb|坐标|制板/.test(text)
  ) {
    return 'hardware';
  }
  return 'structural';
}

function matchesCadFilePurpose(file: PlmCadFile, purpose: CadPurposeFilter): boolean {
  if (purpose === 'ALL') return true;
  const name = file.fileName.toLowerCase();
  const type = file.fileType.toLowerCase();
  if (purpose === 'ecad_sch') {
    return /\.(dsn|schdoc)$/i.test(name) || /原理图|schematic|\bsch\b/.test(`${name} ${type}`);
  }
  if (purpose === 'ecad_pcb') {
    return /\.(brd|pcb|pcbdoc)$/i.test(name) || /\bpcb\b|版图|layout/.test(`${name} ${type}`);
  }
  if (purpose === 'ecad_gerber') {
    return /\.(gerber|gbr|pho|rep|drl|lst|gtl|gbl)$/i.test(name) || /gerber|光绘/.test(`${name} ${type}`);
  }
  if (purpose === 'ecad_assembly') {
    return /坐标|位号|贴片|\bcpl\b|\bpnp\b|\bsmt\b|装配与坐标/.test(`${name} ${type}`);
  }
  if (purpose === 'ecad_fab_spec') {
    return /制板要求|工艺要求|阻抗|叠层|fab/.test(`${name} ${type}`);
  }
  if (purpose === 'structural_3d') {
    return /\.(step|stp|sldprt|sldasm|prt|iges|igs|stl|obj|brep)$/i.test(name);
  }
  if (purpose === 'drawing_2d') {
    return /\.(pdf|dxf|dwg)$/i.test(name);
  }
  return true;
}

export function PlmCadVault({
  parts,
  vaultFiles,
  vaultTotal,
  vaultRefreshVersion,
  onVaultTotalChange,
  releasePkgs,
  subTab,
  vaultView: controlledVaultView,
  onVaultViewChange,
  uploadAction,
  searchQuery,
  onSearchChange,
  busyFileKey,
  loading = false,
  onChangeSubTab,
  onToggleLock,
  onSelectPart,
  onRefreshVault,
  onVaultFileUpdated,
  onOpenUploadDrawer,
  onOpenPreviewDrawer,
  onOpen3dViewer,
  onOpenCreatePkgDrawer,
  onSelectPkg,
  onOpenCadImport,
  onToast,
}: PlmCadVaultProps) {
  const capCtx = useWorkbenchCapabilities();
  const canManageVault = Boolean(capCtx?.capabilities?.canManageVault);
  const canWriteVault = Boolean(
    capCtx?.isAdmin ||
      capCtx?.capabilities?.canManageAccess ||
      capCtx?.capabilities?.canWriteWorkbench ||
      (Array.isArray(capCtx?.roles) &&
        capCtx.roles.some((r) => WORKBENCH_WRITE_ROLE_SET.has(String(r ?? '').trim().toLowerCase()))),
  );
  const canViewDlp = Boolean(
    capCtx?.capabilities?.canManageAccess ||
      capCtx?.isAdmin ||
      (Array.isArray(capCtx?.roles) &&
        capCtx.roles.some((r) => DLP_TAB_ROLES.has(String(r ?? '').trim().toLowerCase()))),
  );
  const [localVaultView, setLocalVaultView] = useState<PlmVaultView>('files');
  const vaultView = controlledVaultView ?? localVaultView;
  const setVaultView = onVaultViewChange ?? setLocalVaultView;
  const [toolFilter, setToolFilter] = useState<(typeof CAD_TOOLS)[number]>('ALL');
  const [disciplineFilter, setDisciplineFilter] = useState<CadDisciplineFilter>('ALL');
  const [purposeFilter, setPurposeFilter] = useState<CadPurposeFilter>('ALL');
  const [lockFilter, setLockFilter] = useState<'ALL' | 'checked_out' | 'controlled'>('ALL');

  const [localVaultTotal, setLocalVaultTotal] = useState<number | null>(null);
  useEffect(() => {
    setLocalVaultTotal(null);
  }, [vaultTotal]);
  const resolvedVaultTotal =
    localVaultTotal ??
    (typeof vaultTotal === 'number' && vaultTotal >= vaultFiles.length
      ? vaultTotal
      : vaultFiles.length);

  const handleVaultTotalChange = (nextTotal: number) => {
    setLocalVaultTotal(nextTotal);
    onVaultTotalChange?.(nextTotal);
  };

  const toolPill = usePillThumb(`cad-tool:${toolFilter}:${vaultView}:${subTab}`);
  const lockPill = usePillThumb(`cad-lock:${lockFilter}:${vaultView}:${subTab}`);

  const query = searchQuery.trim().toLowerCase();

  const rows = useMemo<FlatCadRow[]>(() => {
    const list: FlatCadRow[] = [];
    for (const part of parts) {
      for (const file of part.files) {
        if (toolFilter !== 'ALL' && file.tool !== toolFilter && part.tool !== toolFilter) {
          continue;
        }
        if (disciplineFilter !== 'ALL' && inferCadFileDiscipline(file) !== disciplineFilter) {
          continue;
        }
        if (purposeFilter !== 'ALL' && !matchesCadFilePurpose(file, purposeFilter)) {
          continue;
        }
        if (lockFilter !== 'ALL' && file.lockState !== lockFilter) {
          continue;
        }
        if (query) {
          const hay =
            `${file.fileName} ${file.fileType} ${file.rev} ${part.sap} ${part.name} ${file.checkedOutBy ?? ''}`.toLowerCase();
          if (!hay.includes(query)) continue;
        }
        list.push({
          part,
          file,
          isNative: isNativeCadFile(file),
        });
      }
    }
    return list;
  }, [parts, toolFilter, disciplineFilter, purposeFilter, lockFilter, query]);

  const checkedOutCount = useMemo(
    () =>
      parts.reduce(
        (acc, p) => acc + p.files.filter((f) => f.lockState === 'checked_out').length,
        0,
      ),
    [parts],
  );

  const viewToggle = (
    <div className="plm-seg-inline">
      <button
        type="button"
        className={`plm-seg-btn ${vaultView === 'files' ? 'is-active' : ''}`}
        onClick={() => setVaultView('files')}
      >
        电子仓文件
      </button>
      <button
        type="button"
        className={`plm-seg-btn ${vaultView === 'locks' ? 'is-active' : ''}`}
        onClick={() => setVaultView('locks')}
      >
        检入锁
        {checkedOutCount > 0 && <span> ({checkedOutCount})</span>}
      </button>
    </div>
  );

  return (
    <>
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <TabList className="sw-tabs" data-variant="pill" data-plm-vault-subtab="true" aria-label="图档视图">
          {VAULT_SUBTABS.filter(
            (t) => (canManageVault || t.key !== 'packages') && (canViewDlp || t.key !== 'dlp_guard'),
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={subTab === t.key}
              data-plm-subtab={t.key}
              data-state={subTab === t.key ? 'active' : 'inactive'}
              onClick={() => onChangeSubTab(t.key)}
            >
              {t.label}
              {t.key === 'vault' && resolvedVaultTotal > 0 && (
                <span className="plm-facet-cnt" data-plm-vault-tab-count="true">
                  {resolvedVaultTotal.toLocaleString('zh-CN')}
                </span>
              )}
              {t.key === 'packages' && releasePkgs.length > 0 && (
                <span className="plm-facet-cnt">{releasePkgs.length}</span>
              )}
            </button>
          ))}
        </TabList>
      </div>

      <WorkbenchDataCard className="cs-enter" data-plm-panel="cad">
        {(subTab === 'packages' || (subTab === 'vault' && vaultView === 'locks')) && (
          <div className="plm-bar plm-bar--subhead">
            <div className="plm-bar-left">
              {onSearchChange && (
                <input
                  id="plmVaultSearch"
                  type="search"
                  className="plm-inline-search"
                  placeholder="搜索受控文件、外发供应商或料号…"
                  aria-label="搜索图档与外发仓"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                />
              )}
            </div>
            <div className="plm-bar-right" style={{ gap: 8 }}>
              {subTab === 'vault' && vaultView === 'locks' && viewToggle}
            </div>
          </div>
        )}

      {subTab === 'version_space' ||
      subTab === 'merge_review' ||
      subTab === 'history_baseline' ||
      subTab === 'dlp_guard' ? (
        <div data-plm-git-vault-mount={subTab}>
          <GitVaultWorkbenchLazy mode={subTab} canWrite={canWriteVault} onToast={onToast} />
        </div>
      ) : subTab === 'drawing_packages' ? (
        <div style={{ padding: '12px 16px 20px' }} data-plm-drawing-packages-panel="true">
          <DrawingPackagesView />
        </div>
      ) : subTab === 'drawing_diff' ? (
        <div style={{ padding: '12px 16px 20px' }} data-plm-drawing-diff-mount="true">
          <DrawingDiffWorkbench />
        </div>
      ) : subTab === 'doc_templates' ? (
        <div style={{ padding: '12px 16px 20px' }} data-plm-doc-templates-mount="true">
          <DocRmaPilotPanel initialTab="doc_templates" embedded onToast={onToast} />
        </div>
      ) : subTab === 'vault' && vaultView === 'locks' ? (
        <>
          <div className="plm-bar">
            <div className="plm-bar-left">
              <div className="cs-tabs-pill" ref={toolPill.containerRef} data-plm-vault-tool="true">
                {toolPill.rect.ready && (
                  <i
                    className="cs-tab-pill-thumb"
                    aria-hidden="true"
                    style={{
                      transform: `translate3d(${toolPill.rect.left}px, 0, 0) scaleX(${toolPill.rect.width / 100})`,
                    }}
                  />
                )}
                {CAD_TOOLS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="cs-tab-pill"
                    data-plm-cad-filter-tool={t}
                    data-state={toolFilter === t ? 'active' : 'inactive'}
                    onClick={() => setToolFilter(t)}
                  >
                    {t === 'ALL' ? '全部' : t}
                  </button>
                ))}
              </div>
            </div>

            <div className="plm-bar-right" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <RdSelect
                aria-label="按专业筛选图档"
                data-plm-cad-discipline-filter="true"
                className="cs-select"
                style={{ minWidth: 110, fontSize: 12 }}
                value={disciplineFilter}
                onValueChange={(nextValue) => setDisciplineFilter(nextValue as CadDisciplineFilter)}
                options={CAD_DISCIPLINE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
              />
              <RdSelect
                aria-label="按用途筛选图档"
                data-plm-cad-purpose-filter="true"
                className="cs-select"
                style={{ minWidth: 118, fontSize: 12 }}
                value={purposeFilter}
                onValueChange={(nextValue) => setPurposeFilter(nextValue as CadPurposeFilter)}
                options={CAD_PURPOSE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
              />
              <div className="cs-tabs-pill" ref={lockPill.containerRef} data-plm-vault-lock="true">
                {lockPill.rect.ready && (
                  <i
                    className="cs-tab-pill-thumb"
                    aria-hidden="true"
                    style={{
                      transform: `translate3d(${lockPill.rect.left}px, 0, 0) scaleX(${lockPill.rect.width / 100})`,
                    }}
                  />
                )}
                {LOCK_FILTERS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="cs-tab-pill"
                    data-plm-lock-filter={opt.value}
                    data-state={lockFilter === opt.value ? 'active' : 'inactive'}
                    onClick={() => setLockFilter(opt.value)}
                  >
                    {opt.label}
                    {opt.value === 'checked_out' && checkedOutCount > 0
                      ? ` (${checkedOutCount})`
                      : ''}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading && rows.length === 0 ? (
            <div className="plm-empty">正在加载 CAD 检入锁定…</div>
          ) : (
            <Table className="cs-table" data-plm-table="cad">
              <thead>
                <tr>
                  <th>图档名称与类型</th>
                  <th>归属物料</th>
                  <th>设计工具</th>
                  <th>版本</th>
                  <th>检入锁定状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="plm-empty">
                      当前筛选条件下无匹配受控图档
                    </td>
                  </tr>
                ) : (
                  rows.map(({ part, file, isNative }) => {
                    const key = `${part.sap}:${file.fileName}`;
                    const isBusy = busyFileKey === key;
                    const isCheckedOut = file.lockState === 'checked_out';

                    return (
                      <tr
                        key={key}
                        className="is-click"
                        data-plm-cad-row={file.fileName}
                        data-plm-lock-state={file.lockState}
                        onClick={() => onSelectPart(part)}
                      >
                        <td>
                          <div className="plm-file-cell">
                            <span className="plm-file-name">{file.fileName}</span>
                            <span className="plm-file-sub">
                              <span
                                className={`plm-cad-kind ${
                                  isNative ? 'plm-cad-kind--native' : 'plm-cad-kind--neutral'
                                }`}
                              >
                                {isNative ? '原生 CAD' : '受控派生'}
                              </span>
                              <span>{file.fileType}</span>
                            </span>
                          </div>
                        </td>
                        <td>
                          <strong>{part.name}</strong>
                          <small className="plm-code">{part.sap}</small>
                        </td>
                        <td>
                          <span className="plm-tool">{file.tool}</span>
                        </td>
                        <td>
                          <span className="plm-rev">{file.rev}</span>
                        </td>
                        <td>
                          {isCheckedOut ? (
                            <span className="cs-badge cs-badge--warning">
                              <i className="cs-dot" />
                              {file.checkedOutBy ? `${file.checkedOutBy} 检出` : '已检出'}
                            </span>
                          ) : (
                            <span className="cs-badge cs-badge--success">
                              <i className="cs-dot" />
                              已受控
                            </span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="cs-btn plm-btn-sm cs-btn--secondary"
                            data-plm-cad-lock-btn={file.fileName}
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleLock(part, file);
                            }}
                          >
                            {isBusy ? '处理中…' : isCheckedOut ? '检入升版' : '检出锁定'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </Table>
          )}
        </>
      ) : (
        <PlmVaultPanel
          mode={subTab}
          vaultFiles={vaultFiles}
          vaultTotal={resolvedVaultTotal}
          vaultRefreshVersion={vaultRefreshVersion}
          onVaultTotalChange={handleVaultTotalChange}
          releasePkgs={releasePkgs}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          fileActions={<>{viewToggle}{canManageVault && uploadAction}</>}
          loading={loading}
          onRefreshVault={onRefreshVault}
          onFileUpdated={onVaultFileUpdated}
          onOpenUploadDrawer={onOpenUploadDrawer}
          onOpenPreviewDrawer={onOpenPreviewDrawer}
          onOpen3dViewer={onOpen3dViewer}
          onOpenCreatePkgDrawer={onOpenCreatePkgDrawer}
          onSelectPkg={onSelectPkg}
          onOpenCadImport={onOpenCadImport}
          onToast={onToast}
        />
      )}
      </WorkbenchDataCard>
    </>
  );
}

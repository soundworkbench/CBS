import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { Button, WorkbenchDataCard } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useEffect, useLayoutEffect, useState } from 'react';
import type {
  PlmCadFile,
  PlmPart,
  PlmReleasePackage,
  PlmVaultFile,
} from '../../shared/plm/index.js';
import { PlmVaultPanel } from './PlmVaultPanel.js';
import { deferPanel } from '../deferPanel';

import type { PlmVaultSubTab } from './vault/routes';
export type { PlmVaultSubTab } from './vault/routes';
import { Laptop } from 'lucide-react';
import { VaultSheet } from './vault/VaultSheet';
import { CadBridgePanel } from './vault/CadBridgePanel';
import { GitVaultWorkbenchLazy } from './vault/lazy';
import { useDrawingDirectory } from './vault/directory';

export {
  PlmCadImportDrawer,
  PlmReleasePkgCreateDrawer,
  PlmReleasePkgDetailDrawer,
  PlmVaultPreviewDrawer,
  PlmVaultUploadDrawer,
} from './PlmVaultPanel.js';

const DocRmaPilotPanel = deferPanel(() => import('../doc-rma-pilot/index.js').then(m => m.DocRmaPilotPanel));
const DrawingPackagesView = deferPanel(() => import('../drawing-pkg/index.js').then(m => m.DrawingPackagesView));

const VAULT_SUBTABS = [
  { key: 'vault', label: '图档库' },
  { key: 'merge_review', label: '合并评审' },
  { key: 'history_baseline', label: '基线外发' },
] as const;

const WORKBENCH_WRITE_ROLE_SET = new Set(
  WORKBENCH_WRITE_ALLOWED_ROLES.map((r) => r.toLowerCase()),
);

export interface PlmCadVaultProps {
  parts: PlmPart[];
  vaultFiles: PlmVaultFile[];
  vaultTotal?: number;
  vaultRefreshVersion?: number;
  onVaultTotalChange?: (total: number) => void;
  releasePkgs: PlmReleasePackage[];
  subTab: PlmVaultSubTab;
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

export function PlmCadVault(props: PlmCadVaultProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const { subTab, onChangeSubTab, onToast, vaultFiles, vaultTotal, vaultRefreshVersion } = props;
  const { capabilities, isAdmin, roles } = useWorkbenchCapabilities();
  const canWrite = Boolean(isAdmin || capabilities.canManageAccess || capabilities.canWriteWorkbench ||
    roles?.some(role => WORKBENCH_WRITE_ROLE_SET.has(role.trim().toLowerCase())));
  const active = subTab === 'merge_review' || subTab === 'history_baseline' ? subTab : 'vault';
  const [sync, setSync] = useState(subTab === 'bridge');
  const [templates, setTemplates] = useState(subTab === 'doc_templates');
  const [releaseSearch, setReleaseSearch] = useState('');
  const [count, setCount] = useState<number>();
  useEffect(() => {
    setSync(subTab === 'bridge');
    setTemplates(subTab === 'doc_templates');
  }, [subTab]);
  useEffect(() => setCount(undefined), [vaultTotal]);
  const total = count ?? Math.max(vaultTotal ?? 0, vaultFiles.length);
  const directory = useDrawingDirectory(active === 'vault' || (active === 'merge_review' && !canWrite), vaultRefreshVersion);
  const panelProps = {
    ...props, vaultTotal: total, canWrite,
    onFileUpdated: props.onVaultFileUpdated,
    onVaultTotalChange: (value: number) => {
      setCount(value);
      props.onVaultTotalChange?.(value);
    },
  };

  return <>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12, flexWrap: 'nowrap' }}>
      <TabList className="sw-tabs" data-variant="pill" data-plm-vault-subtab="true" aria-label="图档视图">
        {VAULT_SUBTABS.map(({ key, label }) => (
          <button key={key} type="button" role="tab" aria-label={label} aria-selected={active === key}
            data-plm-subtab={key} data-state={active === key ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab(key)}>
            {label}
            {key === 'vault' && total > 0 && <span className="plm-facet-cnt" data-plm-vault-tab-count="true">
              {total.toLocaleString('zh-CN')}
            </span>}
          </button>
        ))}
      </TabList>
      <Button size="sm" variant="outline" type="button" style={{ flexShrink: 0 }} onClick={() => setSync(true)}>
        <Laptop size={15} aria-hidden />桌面同步
      </Button>
    </div>
    {active === 'vault' ? (
      <div className="cs-enter" data-plm-panel="cad">
        <PlmVaultPanel {...panelProps} mode="vault" key={subTab}
          directory={directory} initialSection={subTab} onTemplates={() => setTemplates(true)} />
      </div>
    ) : active === 'merge_review' ? (
      <div className="cs-enter flex flex-col gap-3" data-plm-panel="cad">
        <WorkbenchDataCard>
          <GitVaultWorkbenchLazy key={active} mode={active} canWrite={canWrite} onToast={onToast} />
        </WorkbenchDataCard>
        <section aria-label="图纸包会签">
          <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>图纸包会签</h3>
          {canWrite ? <DrawingPackagesView /> : <WorkbenchDataCard>
            <div style={{ padding: 12 }}>
              {directory.error || directory.items.map(pkg => <p key={pkg.package_code}>
                {pkg.package_name} · {pkg.version} · {({ draft: '草稿', in_signoff: '会签中', approved: '已批准', released: '已签发', superseded: '已替代' })[pkg.status]}
              </p>)}
              {!directory.error && !directory.items.length && '暂无图纸包'}
            </div>
          </WorkbenchDataCard>}
        </section>
      </div>
    ) : (
      <WorkbenchDataCard className="cs-enter" data-plm-panel="cad">
        <GitVaultWorkbenchLazy key={active} mode={active} canWrite={canWrite} onToast={onToast} />
        {capabilities.canManageVault && <section style={{ padding: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input className="plm-inline-search" type="search" placeholder="搜索外发供应商或料号"
              value={releaseSearch} onChange={e => setReleaseSearch(e.target.value)} />
            <Button size="sm" variant="outline" type="button"
              data-plm-pkg-create-btn="true" onClick={props.onOpenCreatePkgDrawer}>生成外发受控包</Button>
          </div>
          <PlmVaultPanel {...panelProps} mode="packages" searchQuery={releaseSearch} />
        </section>}
      </WorkbenchDataCard>
    )}
    {sync && <VaultSheet title="桌面同步" onClose={() => setSync(false)}>
      {canWrite && <div style={{ marginBottom: 12 }}>
        <Button size="sm" variant="outline" type="button"
          onClick={() => { setSync(false); props.onOpenCadImport(); }}>导入 CAD BOM 校对</Button>
      </div>}
      <CadBridgePanel onOpenCadImport={props.onOpenCadImport} onToast={onToast} />
    </VaultSheet>}
    {templates && canWrite && <VaultSheet title="受控文档模板编号" onClose={() => setTemplates(false)} wide>
      <DocRmaPilotPanel initialTab="doc_templates" embedded onToast={onToast} />
    </VaultSheet>}
  </>;
}

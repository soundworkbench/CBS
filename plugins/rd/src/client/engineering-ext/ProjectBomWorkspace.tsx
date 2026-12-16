import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import engineeringExtCss from './engineering-ext.css?raw';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert,
  Button,
  StatusPill,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  GitCompare,
  Layers,
  Link2,
  Lock,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import type {
  PlmBomResponse,
  PlmBomSummaryCard,
  PlmPart,
} from '../../shared/plm/index';
import type {
  RdProductRecord,
  RdProductVersionRecord,
} from '../../shared/product-workbench/types';
import {
  fetchProjectProductLinks,
  PRODUCT_LINK_ROLE_LABELS as LINK_ROLE_LABELS,
  PRODUCT_VERSION_TRACK_LABELS as VERSION_TRACK_LABELS,
  type ProjectProductLinksResult,
  type ResolvedProjectProductLink,
} from '../components/projectDetailModel';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import { deferPanel } from '../deferPanel';
import { fetchPlmBom, fetchPlmBomOverview } from '../plm/plmApi';
import { PlmBomTree } from '../plm/PlmBomTree';
import type { ClientPlmBomSelection } from '../plm/plmClientTypes';
import type { PlmTabKey } from '../plm/PlmView';
import { RdSelect } from '../ui/RdSelect';

const BomRollupPanel = deferPanel(() =>
  import('../bom-rollup/index').then((m) => m.BomRollupPanel),
);
const PlmBaselineDiffDrawer = deferPanel(() =>
  import('../plm/PlmBaselineDiffDrawer').then((m) => m.PlmBaselineDiffDrawer),
);
const PlmCrossLinkCard = deferPanel(() =>
  import('../plm/PlmCrossLinkCard').then((m) => m.PlmCrossLinkCard),
);

const ENGINEERING_EXT_STYLE_ID = 'swb-rd-engineering-ext-styles';

export function ensureEngineeringExtStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(ENGINEERING_EXT_STYLE_ID);
  if (existing) {
    if (existing.textContent !== engineeringExtCss) {
      existing.textContent = engineeringExtCss;
    }
    return;
  }
  const style = document.createElement('style');
  style.id = ENGINEERING_EXT_STYLE_ID;
  style.textContent = engineeringExtCss;
  document.head.appendChild(style);
}

export function useEngineeringExtStyles(): void {
  useLayoutEffect(() => {
    ensureEngineeringExtStyles();
  }, []);
}

export {
  fetchProjectProductLinks,
  type ProjectProductLinksResult,
  type ResolvedProjectProductLink,
};

interface ProductVersionsListResponse {
  items?: RdProductVersionRecord[];
}

export interface ResolvedVersionBomTarget {
  activeLink: ResolvedProjectProductLink | null;
  selection: ClientPlmBomSelection | null;
  missingVersionBomKey: boolean;
}

/**
 * Pure resolver mapping explicit product/version links to a PLM BOM selection.
 * Strictly returns `selection: null` if unlinked or if neither version `bom_key`
 * nor explicit `primary_sap_code` is configured.
 */
export function resolveVersionBomSelection(
  links: readonly ResolvedProjectProductLink[],
  selectedLinkId?: number | null,
): ResolvedVersionBomTarget {
  if (links.length === 0) {
    return { activeLink: null, selection: null, missingVersionBomKey: false };
  }
  const activeLink =
    (selectedLinkId != null ? links.find((item) => item.link.id === selectedLinkId) : undefined) ??
    links.find((item) => item.link.is_primary) ??
    links[0]!;

  const bomKey = activeLink.targetVersion?.bom_key?.trim() || undefined;
  const bomPlant = activeLink.targetVersion?.bom_plant?.trim() || undefined;
  const primarySap = activeLink.product.primary_sap_code?.trim() || undefined;
  const label = activeLink.targetVersion
    ? `${activeLink.product.display_name} · ${activeLink.targetVersion.version_code}`
    : activeLink.product.display_name;

  if (bomKey) {
    return {
      activeLink,
      selection: {
        productId: primarySap || bomKey,
        bomKey,
        plant: bomPlant,
        label,
      },
      missingVersionBomKey: false,
    };
  }

  if (primarySap) {
    return {
      activeLink,
      selection: {
        productId: primarySap,
        plant: bomPlant,
        label,
      },
      missingVersionBomKey: true,
    };
  }

  return {
    activeLink,
    selection: null,
    missingVersionBomKey: true,
  };
}

export type ProjectBomWorkspaceTabKey = 'tree' | 'baselines' | 'rollup';

export interface ProjectBomWorkspaceProps {
  projectId: string;
  projectName?: string;
  projectSource?: 'native' | 'meegle';
  readOnly?: boolean;
  apiClient?: APIClientLike | null;
  canViewBusinessFinancials?: boolean;
  linkedProducts?: ResolvedProjectProductLink[];
  linkedProductsLoading?: boolean;
  catalogProducts?: RdProductRecord[];
  fallbackPartCode?: string;
  initialTab?: ProjectBomWorkspaceTabKey;
  onLinkedProductsChanged?: () => void | Promise<void>;
  onNavigateToPlm?: (target: {
    productId?: string;
    tab?: PlmTabKey | string;
    subTab?: string;
  }) => void;
  onToast?: (msg: string) => void;
}

export function ProjectBomWorkspace({
  projectId,
  projectName,
  projectSource = 'native',
  readOnly = false,
  apiClient,
  canViewBusinessFinancials,
  linkedProducts: providedLinks,
  linkedProductsLoading: providedLinksLoading,
  catalogProducts: providedCatalog,
  fallbackPartCode,
  initialTab = 'tree',
  onLinkedProductsChanged,
  onNavigateToPlm,
  onToast,
}: ProjectBomWorkspaceProps) {
  useEngineeringExtStyles();
  const { capabilities } = useWorkbenchCapabilities();
  const isMeegle = projectSource === 'meegle';
  const isReadOnly = readOnly || isMeegle;
  const allowFinancials = canViewBusinessFinancials ?? capabilities.canViewBusinessFinancials;

  const [internalLinks, setInternalLinks] = useState<ResolvedProjectProductLink[]>([]);
  const [internalCatalog, setInternalCatalog] = useState<RdProductRecord[]>([]);
  const [internalLinksLoading, setInternalLinksLoading] = useState(providedLinks === undefined);
  const [linksError, setLinksError] = useState<string | null>(null);

  const [selectedLinkId, setSelectedLinkId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<ProjectBomWorkspaceTabKey>(initialTab);
  const [baselineMode, setBaselineMode] = useState<'freeze' | 'diff'>('diff');

  const [bomSummaries, setBomSummaries] = useState<PlmBomSummaryCard[]>([]);
  const [bomResponse, setBomResponse] = useState<PlmBomResponse | null>(null);
  const [bomLoading, setBomLoading] = useState(false);
  const [bomError, setBomError] = useState<string | null>(null);
  const [selectedSap, setSelectedSap] = useState<string | null>(null);
  const [bomReloadSeq, setBomReloadSeq] = useState(0);

  // Explicit binding form state when project has no linked product
  const [bindProductId, setBindProductId] = useState('');
  const [bindVersions, setBindVersions] = useState<RdProductVersionRecord[]>([]);
  const [bindVersionId, setBindVersionId] = useState('');
  const [binding, setBinding] = useState(false);
  const [bindError, setBindError] = useState<string | null>(null);

  const loadLinks = useCallback(
    async (signal?: AbortSignal) => {
      if (providedLinks !== undefined) return;
      setInternalLinksLoading(true);
      setLinksError(null);
      try {
        const res = await fetchProjectProductLinks(projectId, apiClient, signal);
        if (signal?.aborted) return;
        setInternalLinks(res.links);
        setInternalCatalog(res.catalogProducts);
      } catch (err) {
        if (signal?.aborted) return;
        setInternalLinks([]);
        setLinksError(errorText(err, '加载产品关联关系失败'));
      } finally {
        if (!signal?.aborted) setInternalLinksLoading(false);
      }
    },
    [apiClient, projectId, providedLinks],
  );

  useEffect(() => {
    if (providedLinks !== undefined) {
      setInternalLinksLoading(false);
      return;
    }
    const ctrl = new AbortController();
    void loadLinks(ctrl.signal);
    return () => ctrl.abort();
  }, [loadLinks, providedLinks]);

  const effectiveLinks = providedLinks ?? internalLinks;
  const effectiveCatalog = providedCatalog ?? internalCatalog;
  const effectiveLinksLoading = providedLinksLoading ?? internalLinksLoading;

  const { activeLink, selection: resolvedSelection, missingVersionBomKey } = useMemo(
    () => resolveVersionBomSelection(effectiveLinks, selectedLinkId),
    [effectiveLinks, selectedLinkId],
  );

  const [manualSelection, setManualSelection] = useState<ClientPlmBomSelection | null>(null);
  useEffect(() => {
    setManualSelection(null);
  }, [projectId, selectedLinkId, resolvedSelection?.productId, resolvedSelection?.bomKey, resolvedSelection?.plant]);

  const activeSelection = manualSelection ?? resolvedSelection;

  // Load target versions when user selects a product to explicitly bind
  useEffect(() => {
    if (!bindProductId) {
      setBindVersions([]);
      setBindVersionId('');
      return;
    }
    const productIdNum = Number.parseInt(bindProductId, 10);
    if (!Number.isSafeInteger(productIdNum) || productIdNum <= 0) return;
    const ctrl = new AbortController();
    requestAction<ProductVersionsListResponse>({
      action: 'productVersionsList',
      method: 'GET',
      params: { product_id: productIdNum },
      client: apiClient,
      signal: ctrl.signal,
    })
      .then(({ data }) => {
        if (ctrl.signal.aborted) return;
        const list = Array.isArray(data?.items) ? data.items : [];
        setBindVersions(list);
        setBindVersionId(list[0] ? String(list[0].id) : '');
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setBindVersions([]);
          setBindVersionId('');
        }
      });
    return () => ctrl.abort();
  }, [apiClient, bindProductId]);

  // Load BOM summaries & multi-level EBOM once explicit selection is available
  useEffect(() => {
    if (!activeSelection) {
      setBomResponse(null);
      setBomError(null);
      setBomLoading(false);
      return;
    }
    let active = true;
    setBomLoading(true);
    setBomError(null);
    Promise.all([
      fetchPlmBom(activeSelection.productId, {
        bomKey: activeSelection.bomKey,
        plant: activeSelection.plant,
      }),
      fetchPlmBomOverview().catch(() => null),
    ])
      .then(([bomRes, overviewRes]) => {
        if (!active) return;
        setBomResponse(bomRes);
        if (overviewRes?.bomSummaries) {
          setBomSummaries(overviewRes.bomSummaries);
        }
      })
      .catch((err) => {
        if (!active) return;
        setBomResponse(null);
        setBomError(errorText(err, '加载项目目标版本 BOM 失败'));
      })
      .finally(() => {
        if (active) setBomLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSelection?.productId, activeSelection?.bomKey, activeSelection?.plant, bomReloadSeq]);

  const handleExplicitBind = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isReadOnly || !bindProductId || binding) return;
    const productIdNum = Number.parseInt(bindProductId, 10);
    const versionIdNum = bindVersionId ? Number.parseInt(bindVersionId, 10) : null;
    if (!Number.isSafeInteger(productIdNum) || productIdNum <= 0) {
      setBindError('请选择需要绑定的受控产品');
      return;
    }
    setBinding(true);
    setBindError(null);
    try {
      await requestAction({
        action: 'productProjectLinkCreate',
        method: 'POST',
        data: {
          product_id: productIdNum,
          project_work_item_id: projectId,
          target_version_id:
            versionIdNum && Number.isSafeInteger(versionIdNum) ? versionIdNum : null,
          link_role: 'primary_delivery',
          is_primary: true,
          note: `由项目 ${projectName || projectId} BOM 工作区显式建立绑定`,
        },
        client: apiClient,
      });
      onToast?.('已建立产品与研发项目显式绑定');
      if (onLinkedProductsChanged) {
        await onLinkedProductsChanged();
      } else {
        await loadLinks();
      }
    } catch (err) {
      setBindError(errorText(err, '创建显式绑定失败'));
    } finally {
      setBinding(false);
    }
  };

  const handleSelectPart = (part: PlmPart) => {
    setSelectedSap(part.sap);
    onNavigateToPlm?.({ tab: 'parts', productId: part.sap });
  };

  const handleSelectPartSap = (sap: string) => {
    setSelectedSap(sap);
    onNavigateToPlm?.({ tab: 'parts', productId: sap });
  };

  const workspaceTabs = [
    { key: 'tree' as const, label: '多级 BOM 与图档' },
    { key: 'baselines' as const, label: '基线冻结与对比' },
    { key: 'rollup' as const, label: '成本卷算' },
  ];

  const bomLabel =
    bomResponse?.bom?.productName ||
    activeSelection?.label ||
    activeLink?.product.display_name ||
    projectName ||
    projectId;

  return (
    <section
      className="rd-eng-page"
      data-project-bom-workspace={projectId}
      data-project-source={projectSource}
    >
      {isMeegle && (
        <div className="rd-eng-banner" data-tone="info" data-bom-meegle-readonly="true">
          <Lock size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            飞书存量只读项目：仅支持查看显式关联产品 BOM、受控图档与基线对比，禁止冻结基线或修改绑定关系。
          </span>
        </div>
      )}

      {linksError && (
        <Alert variant="destructive" onRetry={() => void loadLinks()}>
          {linksError}
        </Alert>
      )}

      {effectiveLinksLoading ? (
        <div className="rd-eng-card" role="status">
          <span className="rd-eng-card-sub">正在查询显式产品-项目关联与目标版本 BOM…</span>
        </div>
      ) : effectiveLinks.length === 0 ? (
        <div className="rd-eng-card" data-bom-unlinked-prompt="true">
          <div className="rd-eng-card-head">
            <div>
              <h3 className="rd-eng-card-title">未显式关联产品与目标版本</h3>
              <p className="rd-eng-card-sub">
                系统严格按显式绑定关系（rd_product_project_links → rd_product_versions）解析项目 BOM，不按项目名称或料号自动猜测。
              </p>
            </div>
            <span data-unlinked-product-badge="true">
              <StatusPill tone="warn">未显式关联产品</StatusPill>
            </span>
          </div>

          {!isReadOnly && effectiveCatalog.length > 0 && (
            <form className="rd-eng-bind-grid" onSubmit={(e) => void handleExplicitBind(e)}>
              <div className="rd-eng-field">
                <span className="rd-eng-field-label">选择受控产品</span>
                <RdSelect
                  aria-label="选择要绑定的受控产品"
                  value={bindProductId}
                  onValueChange={setBindProductId}
                  options={[
                    { value: '', label: '请选择产品主档…' },
                    ...effectiveCatalog
                      .filter((p) => p.id != null)
                      .map((p) => ({
                        value: String(p.id),
                        label: `${p.display_name} (${p.product_code})`,
                      })),
                  ]}
                />
              </div>
              <div className="rd-eng-field">
                <span className="rd-eng-field-label">目标产品版本（可选）</span>
                <RdSelect
                  aria-label="选择目标产品版本"
                  value={bindVersionId}
                  onValueChange={setBindVersionId}
                  disabled={!bindProductId || bindVersions.length === 0}
                  options={[
                    { value: '', label: bindProductId ? '选择目标版本（可选）…' : '请先选择产品' },
                    ...bindVersions.map((v) => ({
                      value: String(v.id),
                      label: `${v.version_code} · ${VERSION_TRACK_LABELS[v.version_track] ?? v.version_track}${v.bom_key ? ` (${v.bom_key})` : ''}`,
                    })),
                  ]}
                />
              </div>
              <div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!bindProductId || binding}
                  data-bom-explicit-bind-btn="true"
                >
                  <Link2 size={14} aria-hidden="true" />
                  <span>{binding ? '正在绑定…' : '建立显式绑定'}</span>
                </Button>
              </div>
            </form>
          )}

          {bindError && (
            <div className="rd-eng-banner" data-tone="danger" role="alert">
              {bindError}
            </div>
          )}

          <PlmCrossLinkCard
            readOnly={isReadOnly}
            productId={fallbackPartCode}
            feishuProjId={projectId}
            onNavigateToPlm={(target) => onNavigateToPlm?.(target)}
          />
        </div>
      ) : (
        <>
          {/* Explicit Version & BOM Context Strip */}
          <div className="rd-eng-meta-bar" data-bom-resolved-version="true">
            <div className="rd-eng-meta-group">
              <Layers size={15} aria-hidden="true" />
              {effectiveLinks.length > 1 ? (
                <div className="rd-eng-switcher">
                  <RdSelect
                    aria-label="切换关联产品版本"
                    value={String(activeLink?.link.id ?? '')}
                    onValueChange={(val) => {
                      const num = Number.parseInt(val, 10);
                      if (Number.isSafeInteger(num)) setSelectedLinkId(num);
                    }}
                    options={effectiveLinks.map((item) => ({
                      value: String(item.link.id),
                      label: `${item.product.display_name}${item.targetVersion ? ` · ${item.targetVersion.version_code}` : ''}`,
                    }))}
                  />
                </div>
              ) : (
                <span className="rd-eng-meta-kv">
                  <span>关联产品</span>
                  <strong>{activeLink?.product.display_name}</strong>
                  <span className="rd-eng-mono">({activeLink?.product.product_code})</span>
                </span>
              )}

              {activeLink?.targetVersion && (
                <span className="rd-eng-meta-kv" data-bom-version-code={activeLink.targetVersion.version_code}>
                  <span>目标版本</span>
                  <strong>{activeLink.targetVersion.version_code}</strong>
                  <StatusPill tone="info">
                    {VERSION_TRACK_LABELS[activeLink.targetVersion.version_track] ??
                      activeLink.targetVersion.version_track}
                  </StatusPill>
                </span>
              )}

              <span className="rd-eng-meta-kv">
                <span>关系角色</span>
                <strong>
                  {LINK_ROLE_LABELS[activeLink?.link.link_role ?? ''] ??
                    activeLink?.link.link_role}
                </strong>
              </span>

              {activeSelection?.bomKey && (
                <span className="rd-eng-meta-kv" data-bom-key={activeSelection.bomKey}>
                  <span>BOM 键</span>
                  <strong className="rd-eng-mono">{activeSelection.bomKey}</strong>
                </span>
              )}

              {activeSelection?.plant && (
                <span className="rd-eng-meta-kv" data-bom-plant={activeSelection.plant}>
                  <span>工厂</span>
                  <strong className="rd-eng-mono">{activeSelection.plant}</strong>
                </span>
              )}

              {activeLink?.targetVersion?.frozen_baseline_no && (
                <span className="rd-eng-meta-kv">
                  <span>冻结基线</span>
                  <strong className="rd-eng-mono">{activeLink.targetVersion.frozen_baseline_no}</strong>
                </span>
              )}
            </div>

            <div className="rd-eng-meta-group">
              <StatusPill tone="quiet">
                <ShieldCheck size={12} aria-hidden="true" />
                <span>SAP 正本只读</span>
              </StatusPill>
            </div>
          </div>

          {missingVersionBomKey && (
            <div className="rd-eng-banner" data-tone="warn" data-bom-missing-key="true">
              <span>
                {activeSelection
                  ? `当前目标版本尚未配置显式 bom_key，暂按产品主料号 ${activeSelection.productId} 展示 SAP BOM。`
                  : '当前显式关联的目标版本尚未绑定 bom_key 或主整机料号，请先在产品版本管理中补齐 BOM 映射。'}
              </span>
            </div>
          )}

          {/* Workspace Sub-Tabs */}
          <div className="rd-eng-tabs-row">
            <WorkbenchTabs<ProjectBomWorkspaceTabKey>
              label="项目 BOM 工作区视角"
              value={activeTab}
              onChange={setActiveTab}
              items={workspaceTabs}
            />
            {activeSelection && activeTab === 'tree' && (
              <div className="rd-eng-meta-group">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setBaselineMode('diff');
                    setActiveTab('baselines');
                  }}
                >
                  <GitCompare size={14} aria-hidden="true" />
                  <span>阶段基线红线对比</span>
                </Button>
              </div>
            )}
          </div>

          {activeTab === 'tree' && activeSelection && (
            <PlmBomTree
              bomSummaries={bomSummaries}
              bomSelection={activeSelection}
              bomResponse={bomResponse}
              bomLoading={bomLoading}
              bomError={bomError}
              onRetryBom={() => setBomReloadSeq((n) => n + 1)}
              viewMode="tree"
              searchQuery=""
              selectedSap={selectedSap}
              apiClient={apiClient}
              enableLinkedDocs
              onChangeViewMode={() => {}}
              onSelectBom={(nextSel) => setManualSelection(nextSel)}
              onSelectPart={handleSelectPart}
              onSelectPartSap={handleSelectPartSap}
              onOpenLinkedDoc={(sapCode) =>
                onNavigateToPlm?.({ tab: 'cad', productId: sapCode })
              }
              onOpenBaselineFreeze={
                !isReadOnly
                  ? () => {
                      setBaselineMode('freeze');
                      setActiveTab('baselines');
                    }
                  : undefined
              }
              onOpenBaselineDiff={() => {
                setBaselineMode('diff');
                setActiveTab('baselines');
              }}
              onToast={onToast}
            />
          )}

          {activeTab === 'tree' && !activeSelection && (
            <PlmCrossLinkCard
              readOnly={isReadOnly}
              productId={fallbackPartCode}
              feishuProjId={projectId}
              onNavigateToPlm={(target) => onNavigateToPlm?.(target)}
            />
          )}

          {activeTab === 'baselines' && (
            <div className="rd-eng-card" data-project-bom-baselines="true">
              {activeSelection ? (
                <PlmBaselineDiffDrawer
                  productId={activeSelection.productId}
                  productName={bomLabel}
                  bomKey={activeSelection.bomKey}
                  plant={activeSelection.plant}
                  initialMode={isReadOnly ? 'diff' : baselineMode}
                  onToast={onToast}
                />
              ) : (
                <div className="rd-eng-card-sub">
                  当前目标版本尚未配置 BOM 映射，无法进行 EVT/DVT/PVT/MP 阶段基线冻结或对比。
                </div>
              )}
            </div>
          )}

          {activeTab === 'rollup' && (
            <div data-project-bom-rollup="true">
              {!allowFinancials ? (
                <div className="rd-eng-redacted-card" data-bom-cost-redacted="true" role="status">
                  <div className="rd-eng-redacted-head">
                    <ShieldOff size={16} aria-hidden="true" />
                    <span>BOM 成本卷算已按角色权限脱敏隔离</span>
                  </div>
                  <p className="rd-eng-redacted-desc">
                    当前账号未开通经营财务查看权限（canViewBusinessFinancials = false），采购底价、目标成本与整机 BOM 成本卷算已严格隐藏，不会向服务端发起成本卷算查询。
                  </p>
                </div>
              ) : (
                <BomRollupPanel
                  apiClient={apiClient}
                  initialProductSapCode={activeSelection?.productId ?? ''}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

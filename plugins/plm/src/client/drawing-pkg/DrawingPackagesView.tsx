import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderTree,
  Lock,
  Plus,
  ShieldCheck,
  Stamp,
} from 'lucide-react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionDisplayMode,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { drawingPackagePage, type ListDrawingPackagesFilter } from '../../shared/drawing-pkg/list';
import { errorText } from '../api/feedback';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import {
  DRAWING_DISCIPLINE_LABELS,
  DRAWING_DISCIPLINES,
  DRAWING_PACKAGE_STATUS_LABELS,
  DRAWING_PURPOSE_LABELS,
  DRAWING_PURPOSES,
  STAGE_STAMP_SHORT_LABELS,
  type DrawingPackagesListResponse,
  type CreateDrawingPackageInput,
  type DrawingPackage,
  type DrawingPackageDetailResponse,
  type DrawingPackageFile,
  type PackageSignerAssignment,
} from '../../shared/drawing-pkg/index.js';
import {
  uploadDrawingFile,
  type DrawingFileUpload,
  createDrawingPackageApi,
  decideDrawingPkgSignoffApi,
  type DrawingPkgApiClientConfig,
  fetchDrawingPackageDetail,
  fetchDrawingPackages,
  releaseDrawingPackageApi,
  submitDrawingPkgSignoffApi,
} from './drawingPkgApi.js';
import { CreateDrawingPackageModal } from './DrawingPackageCreateModal.js';
import {
  BORDER_SUBTLE,
  STATUS_DOT_COLOR,
  StatusDot,
} from './drawingPkgShared.js';
import { PackageSignoffDrawer } from './PackageSignoffDrawer.js';

export interface DrawingPackagesViewProps {
  initialPackages?: DrawingPackage[];
  apiConfig?: DrawingPkgApiClientConfig;
  onFetchDetail?: (packageCode: string) => Promise<DrawingPackageDetailResponse>;
  onDecideSignoff?: (
    packageCode: string,
    decision: 'approved' | 'rejected',
    comment: string,
  ) => Promise<DrawingPackageDetailResponse | void>;
  onReleasePackage?: (packageCode: string) => Promise<DrawingPackageDetailResponse | void>;
  onPreviewOrDownloadFile?: (
    packageCode: string,
    file: DrawingPackageFile,
    mode: 'preview' | 'download',
  ) => Promise<void> | void;
}

function getLockBadgeMeta(pkg: DrawingPackage): {
  label: string;
  kind: 'stamped' | 'locked' | 'unlocked';
  tone: 'ok' | 'warn' | 'quiet';
} {
  if (pkg.status === 'released') {
    return { label: '已盖受控红章', kind: 'stamped', tone: 'ok' };
  }
  if (pkg.sign_before_download && pkg.status !== 'approved') {
    return { label: '会签后可下载', kind: 'locked', tone: 'warn' };
  }
  return { label: '已解锁可下载', kind: 'unlocked', tone: 'quiet' };
}

const PAGE_SIZE = 50;
const DISPLAY_MODES: readonly [CollectionDisplayMode, ...CollectionDisplayMode[]] = ['list', 'cards'];

export function DrawingPackagesView({
  initialPackages,
  apiConfig,
  onFetchDetail,
  onDecideSignoff,
  onReleasePackage,
  onPreviewOrDownloadFile,
}: DrawingPackagesViewProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const [seed, setSeed] = useState(initialPackages);
  const [response, setResponse] = useState<DrawingPackagesListResponse | null>(null);
  const [loadingList, setLoadingList] = useState(!initialPackages);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ListDrawingPackagesFilter>({ limit: PAGE_SIZE, offset: 0 });
  const [displayMode, setDisplayMode] = useState<CollectionDisplayMode>('list');
  const changeFilter = useCallback(
    (changes: ListDrawingPackagesFilter) =>
      setFilter((prev) => ({ ...prev, ...changes, offset: 0 })),
    [],
  );
  const selectedProduct = filter.product_code || 'ALL';
  const offset = filter.offset ?? 0;

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<DrawingPackageDetailResponse | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [createSubmitting, setCreateSubmitting] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const loadRequestIdRef = useRef<number>(0);

  useEffect(() => setSeed(initialPackages), [initialPackages]);

  useEffect(() => {
    if (initialPackages) return;
    let cancelled = false;
    setLoadingList(true);
    setListError(null);
    fetchDrawingPackages(filter, apiConfig)
      .then((res) => {
        if (cancelled) return;
        if (offset > 0 && offset >= res.total) {
          setFilter((prev) => ({ ...prev, offset: 0 }));
          return;
        }
        setResponse(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setResponse(null);
        setListError(errorText(err, '加载受控图纸包列表失败'));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => { cancelled = true; };
  }, [initialPackages, apiConfig, filter, offset]);

  // Embedded views can supply a complete fixture instead of using the network.
  const page = useMemo(() => {
    if (!seed) return response;
    const local = drawingPackagePage(filter);
    seed.forEach(local.add);
    return local.result();
  }, [seed, filter, response]);
  const packages = page?.items ?? [];
  const productGroups = page?.productCounts ?? [];
  const total = page?.total ?? 0;

  const syncPackageRow = useCallback((updatedPkg: DrawingPackage) => {
    const update = (pkg: DrawingPackage) =>
      pkg.package_code === updatedPkg.package_code ? updatedPkg : pkg;
    setSeed((prev) => prev?.map(update));
    setResponse((prev) => prev && { ...prev, items: prev.items.map(update) });
  }, []);

  const loadDetail = useCallback(
    async (packageCode: string) => {
      const requestId = ++loadRequestIdRef.current;
      setDrawerOpen(true);
      setDrawerLoading(true);
      setDrawerError(null);
      try {
        const detail = onFetchDetail
          ? await onFetchDetail(packageCode)
          : await fetchDrawingPackageDetail(packageCode, apiConfig);
        if (requestId !== loadRequestIdRef.current) return;
        setActiveDetail(detail);
        syncPackageRow(detail.package);
      } catch (err) {
        if (requestId !== loadRequestIdRef.current) return;
        setDrawerError(errorText(err, '加载图纸包详情失败'));
      } finally {
        if (requestId === loadRequestIdRef.current) {
          setDrawerLoading(false);
        }
      }
    },
    [onFetchDetail, apiConfig, syncPackageRow],
  );

  const handleDecideSignoff = useCallback(
    async (
      packageCode: string,
      decision: 'approved' | 'rejected',
      comment: string,
    ): Promise<boolean> => {
      setDrawerSubmitting(true);
      setDrawerError(null);
      try {
        if (onDecideSignoff) {
          const maybeDetail = await onDecideSignoff(packageCode, decision, comment);
          if (maybeDetail) {
            setActiveDetail(maybeDetail);
            syncPackageRow(maybeDetail.package);
          } else {
            await loadDetail(packageCode);
          }
        } else {
          const res = await decideDrawingPkgSignoffApi(
            { package_code: packageCode, decision, comment: comment || null },
            apiConfig,
          );
          syncPackageRow(res.package);
          await loadDetail(packageCode);
        }
        return true;
      } catch (err) {
        setDrawerError(errorText(err, '会签审批提交失败'));
        return false;
      } finally {
        setDrawerSubmitting(false);
      }
    },
    [onDecideSignoff, apiConfig, loadDetail, syncPackageRow],
  );

  const handleCreatePackage = useCallback(
    async (input: CreateDrawingPackageInput): Promise<boolean> => {
      setCreateSubmitting(true);
      setCreateError(null);
      try {
        const created = await createDrawingPackageApi(input, apiConfig);
        setSeed((prev) => prev && [created, ...prev.filter((p) => p.package_code !== created.package_code)]);
        setFilter((prev) => ({ ...prev, offset: 0 }));
        await loadDetail(created.package_code);
        return true;
      } catch (err) {
        setCreateError(errorText(err, '新建受控图纸包失败'));
        return false;
      } finally {
        setCreateSubmitting(false);
      }
    },
    [apiConfig, loadDetail],
  );

  const handleAttachFile = useCallback(
    async (input: DrawingFileUpload): Promise<boolean> => {
      setDrawerSubmitting(true);
      setDrawerError(null);
      try {
        await uploadDrawingFile(input, apiConfig);
        await loadDetail(input.drawing.drawing_package_id);
        setFilter((prev) => ({ ...prev }));
        return true;
      } catch (err) {
        setDrawerError(errorText(err, '上传挂接图档失败'));
        return false;
      } finally {
        setDrawerSubmitting(false);
      }
    },
    [apiConfig, loadDetail],
  );

  const handleSubmitSignoff = useCallback(
    async (
      packageCode: string,
      signers: PackageSignerAssignment[],
      expectedLockVersion: number,
    ): Promise<boolean> => {
      setDrawerSubmitting(true);
      setDrawerError(null);
      try {
        const res = await submitDrawingPkgSignoffApi(
          {
            package_code: packageCode,
            signers,
            expected_lock_version: expectedLockVersion,
          },
          apiConfig,
        );
        syncPackageRow(res.package);
        await loadDetail(packageCode);
        return true;
      } catch (err) {
        setDrawerError(errorText(err, '提交会签失败'));
        return false;
      } finally {
        setDrawerSubmitting(false);
      }
    },
    [apiConfig, loadDetail, syncPackageRow],
  );

  const handleReleasePackage = useCallback(
    async (packageCode: string): Promise<boolean> => {
      setDrawerSubmitting(true);
      setDrawerError(null);
      try {
        if (onReleasePackage) {
          const maybeDetail = await onReleasePackage(packageCode);
          if (maybeDetail) {
            setActiveDetail(maybeDetail);
            syncPackageRow(maybeDetail.package);
          } else {
            await loadDetail(packageCode);
          }
        } else {
          const res = await releaseDrawingPackageApi(packageCode, apiConfig);
          syncPackageRow(res.package);
          await loadDetail(packageCode);
        }
        return true;
      } catch (err) {
        setDrawerError(errorText(err, '签发盖章失败'));
        return false;
      } finally {
        setDrawerSubmitting(false);
      }
    },
    [onReleasePackage, apiConfig, loadDetail, syncPackageRow],
  );

  const filters = useMemo<readonly CollectionFilterDef<DrawingPackage>[]>(() => [
    {
      key: 'discipline',
      label: '专业',
      pinned: true,
      options: DRAWING_DISCIPLINES.filter((d) => d !== 'all').map((d) => ({
        value: d,
        label: DRAWING_DISCIPLINE_LABELS[d],
      })),
    },
    {
      key: 'purpose',
      label: '用途',
      pinned: true,
      options: DRAWING_PURPOSES.filter((p) => p !== 'all').map((p) => ({
        value: p,
        label: DRAWING_PURPOSE_LABELS[p],
      })),
    },
    {
      key: 'stage_stamp',
      label: '章型',
      pinned: true,
      options: (['sample', 'trial', 'formal'] as const).map((stage) => ({
        value: stage,
        label: STAGE_STAMP_SHORT_LABELS[stage],
      })),
    },
    {
      key: 'craft_folder',
      label: '工艺目录',
      options: (page?.craftFolders ?? []).map((name) => ({ value: name, label: name })),
    },
  ], [page?.craftFolders]);

  const filterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (filter.discipline && filter.discipline !== 'all') next.discipline = [filter.discipline];
    if (filter.purpose && filter.purpose !== 'all') next.purpose = [filter.purpose];
    if (filter.stage_stamp && filter.stage_stamp !== 'ALL') next.stage_stamp = [filter.stage_stamp];
    if (filter.craft_folder) next.craft_folder = [filter.craft_folder];
    return next;
  }, [filter.discipline, filter.purpose, filter.stage_stamp, filter.craft_folder]);

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    const pickLast = (arr?: readonly string[]) => (arr && arr.length > 0 ? arr[arr.length - 1]! : undefined);
    changeFilter({
      discipline: pickLast(next.discipline) ?? 'all',
      purpose: pickLast(next.purpose) ?? 'all',
      stage_stamp: pickLast(next.stage_stamp) ?? 'ALL',
      craft_folder: pickLast(next.craft_folder) ?? '',
    });
  }, [changeFilter]);

  const handleClearAllFilters = useCallback(() => {
    setFilter({ limit: PAGE_SIZE, offset: 0 });
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<DrawingPackage>[]>(() => [
    {
      key: 'package_name',
      label: '图纸包名称',
      primary: true,
      locked: true,
      pinned: 'left',
      minWidth: 200,
      filter: 'text',
      filterValueGetter: (pkg) => `${pkg.package_name} ${pkg.package_code}`.trim(),
      render: (pkg) => (
        <div
          className="rd-cell-clamp-2"
          data-drawing-pkg-row={pkg.package_code}
          title={pkg.package_name}
          style={{ fontWeight: 600 }}
        >
          {pkg.package_name}
        </div>
      ),
    },
    {
      key: 'product_code',
      label: '产品编码',
      width: 112,
      minWidth: 92,
      maxWidth: 160,
      filter: 'text',
      filterValueGetter: (pkg) => pkg.product_code || '',
      render: (pkg) => <span className="rd-col-nowrap">{pkg.product_code || '—'}</span>,
    },
    {
      key: 'craft_folders',
      label: '工艺子目录',
      width: 200,
      minWidth: 150,
      maxWidth: 320,
      filter: 'text',
      filterValueGetter: (pkg) => pkg.craft_folders.join(' '),
      render: (pkg) => (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {pkg.craft_folders.slice(0, 4).map((folder) => (
            <StatusPill key={folder} tone="quiet">{folder}</StatusPill>
          ))}
          {pkg.craft_folders.length > 4 && (
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)', padding: '2px 4px' }}>
              +{pkg.craft_folders.length - 4}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'stage_stamp',
      label: '受控红章',
      width: 108,
      minWidth: 92,
      maxWidth: 148,
      filter: 'text',
      filterValueGetter: (pkg) => STAGE_STAMP_SHORT_LABELS[pkg.stage_stamp],
      render: (pkg) => (
        <StatusPill tone="quiet">
          <Stamp size={12} aria-hidden />
          <span>{STAGE_STAMP_SHORT_LABELS[pkg.stage_stamp]}</span>
        </StatusPill>
      ),
    },
    {
      key: 'status',
      label: '流程状态',
      width: 104,
      minWidth: 88,
      maxWidth: 140,
      filter: 'text',
      filterValueGetter: (pkg) => DRAWING_PACKAGE_STATUS_LABELS[pkg.status],
      render: (pkg) => (
        <span
          data-pkg-status={pkg.status}
          className="rd-col-nowrap"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}
        >
          <StatusDot color={STATUS_DOT_COLOR[pkg.status]} />
          {DRAWING_PACKAGE_STATUS_LABELS[pkg.status]}
        </span>
      ),
    },
    {
      key: 'download_control',
      label: '下载控制',
      width: 132,
      minWidth: 112,
      maxWidth: 172,
      filter: 'text',
      filterValueGetter: (pkg) => getLockBadgeMeta(pkg).label,
      render: (pkg) => {
        const lockBadge = getLockBadgeMeta(pkg);
        return (
          <StatusPill tone={lockBadge.tone} data-lock-badge={lockBadge.kind}>
            {lockBadge.kind === 'stamped' ? (
              <ShieldCheck size={12} aria-hidden />
            ) : lockBadge.kind === 'locked' ? (
              <Lock size={12} aria-hidden />
            ) : (
              <CheckCircle2 size={12} aria-hidden />
            )}
            <span>{lockBadge.label}</span>
          </StatusPill>
        );
      },
    },
    {
      key: 'file_count',
      label: '文件数',
      align: 'right',
      width: 80,
      minWidth: 68,
      maxWidth: 112,
      filter: 'number',
      filterValueGetter: (pkg) => pkg.file_count,
      render: (pkg) => (
        <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {pkg.file_count}
        </span>
      ),
    },
  ], []);

  const sidebar = useMemo(() => (
    <nav
      aria-label="产品型号目录"
      style={{
        padding: 8,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div
        style={{
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--muted-foreground)',
          padding: '4px 8px 6px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <FolderTree size={12} aria-hidden />
        产品型号 ({productGroups.length})
      </div>
      <button
        type="button"
        data-product-filter="ALL"
        onClick={() => changeFilter({ product_code: undefined })}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '7px 10px',
          borderRadius: 7,
          border: selectedProduct === 'ALL' ? BORDER_SUBTLE : '1px solid transparent',
          fontSize: 12,
          cursor: 'pointer',
          backgroundColor: selectedProduct === 'ALL' ? 'var(--muted)' : 'transparent',
          fontWeight: selectedProduct === 'ALL' ? 600 : 400,
          color: 'inherit',
        }}
      >
        <span>全部产品</span>
        <span style={{ color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
          {productGroups.reduce((sum, group) => sum + group.count, 0)}
        </span>
      </button>
      {productGroups.map((prod) => {
        const active = selectedProduct === prod.code;
        return (
          <button
            key={prod.code}
            type="button"
            data-product-filter={prod.code}
            onClick={() => changeFilter({ product_code: prod.code })}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 10px',
              borderRadius: 7,
              border: active ? BORDER_SUBTLE : '1px solid transparent',
              fontSize: 12,
              cursor: 'pointer',
              textAlign: 'left',
              backgroundColor: active ? 'var(--muted)' : 'transparent',
              fontWeight: active ? 600 : 400,
              color: 'inherit',
            }}
          >
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {prod.code}
            </span>
            <span style={{ color: 'var(--muted-foreground)', marginLeft: 6, fontVariantNumeric: 'tabular-nums' }}>
              {prod.count}
            </span>
          </button>
        );
      })}
    </nav>
  ), [productGroups, selectedProduct, changeFilter]);

  const getCardProps = useCallback((pkg: DrawingPackage) => {
    const lockBadge = getLockBadgeMeta(pkg);
    return {
      title: pkg.package_name,
      subtitle: `${pkg.product_code || '—'} · ${pkg.version}`,
      badge: <StatusPill tone={lockBadge.tone} data-lock-badge={lockBadge.kind}>{lockBadge.label}</StatusPill>,
      meta: [
        { label: '流程状态', value: DRAWING_PACKAGE_STATUS_LABELS[pkg.status] },
        { label: '受控红章', value: STAGE_STAMP_SHORT_LABELS[pkg.stage_stamp] },
        { label: '文件数', value: String(pkg.file_count) },
      ],
    };
  }, []);

  return (
    <div
      className="swb-rd-root"
      data-drawing-packages-view="true"
      data-drawing-pkg-table="true"
      style={{
        color: 'var(--foreground)',
        fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
      }}
    >
      <CollectionView<DrawingPackage>
        label="受控图纸包"
        manual
        items={packages}
        getItemId={(pkg) => pkg.package_code}
        totalCount={total}
        pageSize={PAGE_SIZE}
        offset={offset}
        onPageChange={(nextOffset) => setFilter((prev) => ({ ...prev, offset: nextOffset }))}
        sidebar={sidebar}
        sidebarCollapsible
        sidebarTitle="产品型号"
        sidebarActiveLabel={selectedProduct === 'ALL' ? '全部产品' : selectedProduct}
        sidebarActive={selectedProduct !== 'ALL'}
        searchable
        searchPlaceholder="搜索产品型号、包编号、工艺子目录或负责人…"
        search={filter.q ?? ''}
        onSearchChange={(q) => changeFilter({ q })}
        filters={filters}
        filterValues={filterValues}
        onFilterValuesChange={handleFilterValuesChange}
        onClearAllFilters={handleClearAllFilters}
        columns={columns}
        modes={DISPLAY_MODES}
        displayMode={displayMode}
        onDisplayModeChange={setDisplayMode}
        getCardProps={getCardProps}
        activeId={drawerOpen ? activeDetail?.package.package_code ?? null : null}
        onActiveIdChange={(id) => {
          if (id) void loadDetail(id);
          else setDrawerOpen(false);
        }}
        loading={loadingList}
        loadingMessage="正在加载受控图纸包…"
        error={listError}
        onRetry={() => setFilter((prev) => ({ ...prev }))}
        emptyTitle="当前筛选条件下暂无匹配的受控图纸包"
        emptyDescription="可切换左侧产品型号、调整筛选条件或新建受控图纸包"
        density="compact"
        tableEngine="grid"
        exportable={{ fileName: '受控图纸包.csv' }}
        actions={
          <Button
            size="sm"
            type="button"
            data-drawing-pkg-new-btn="true"
            onClick={() => {
              setCreateError(null);
              setCreateModalOpen(true);
            }}
          >
            <Plus size={14} aria-hidden />
            <span>新建图纸包</span>
          </Button>
        }
      />

      {/* Right-Hand Signoff & Craft Files Drawer */}
      <PackageSignoffDrawer
        detail={activeDetail}
        open={drawerOpen}
        loading={drawerLoading}
        submitting={drawerSubmitting}
        errorMessage={drawerError}
        apiConfig={apiConfig}
        onClose={() => setDrawerOpen(false)}
        onAttachFile={handleAttachFile}
        onSubmitSignoff={handleSubmitSignoff}
        onDecideSignoff={handleDecideSignoff}
        onReleasePackage={handleReleasePackage}
        onPreviewOrDownloadFile={onPreviewOrDownloadFile}
      />

      <CreateDrawingPackageModal
        open={createModalOpen}
        submitting={createSubmitting}
        errorMessage={createError}
        onClose={() => setCreateModalOpen(false)}
        onSubmit={handleCreatePackage}
      />
    </div>
  );
}

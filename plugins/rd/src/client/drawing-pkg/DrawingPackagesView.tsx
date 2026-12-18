import { drawingPackagePage, type ListDrawingPackagesFilter } from '../../shared/drawing-pkg/list';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderTree,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Stamp,
} from 'lucide-react';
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
} {
  if (pkg.status === 'released') {
    return { label: '已盖受控红章', kind: 'stamped' };
  }
  if (pkg.sign_before_download && pkg.status !== 'approved') {
    return { label: '会签后可下载', kind: 'locked' };
  }
  return { label: '已解锁可下载', kind: 'unlocked' };
}

const PAGE_SIZE = 50;

export function DrawingPackagesView({
  initialPackages,
  apiConfig,
  onFetchDetail,
  onDecideSignoff,
  onReleasePackage,
  onPreviewOrDownloadFile,
}: DrawingPackagesViewProps) {
  const [seed, setSeed] = useState(initialPackages);
  const [response, setResponse] = useState<DrawingPackagesListResponse | null>(null);
  const [loadingList, setLoadingList] = useState(!initialPackages);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ListDrawingPackagesFilter>({ limit: PAGE_SIZE, offset: 0 });
  const changeFilter = (changes: ListDrawingPackagesFilter) =>
    setFilter((prev) => ({ ...prev, ...changes, offset: 0 }));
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
  const pageNumber = Math.floor(offset / PAGE_SIZE) + 1;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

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

  return (
    <div
      className="swb-rd-root"
      data-drawing-packages-view="true"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        color: 'var(--foreground)',
        fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
      }}
    >
      {/* Top Toolbar — single search input + stage stamp filter */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 16px',
          borderRadius: 10,
          border: BORDER_SUBTLE,
          backgroundColor: 'var(--card)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: '1 1 280px',
            maxWidth: 460,
            padding: '6px 10px',
            borderRadius: 8,
            border: BORDER_SUBTLE,
            backgroundColor: 'var(--muted)',
          }}
        >
          <Search size={14} style={{ color: 'var(--muted-foreground)', flexShrink: 0 }} />
          <input
            type="search"
            data-drawing-pkg-search="true"
            aria-label="搜索受控图纸包"
            value={filter.q ?? ''}
            onChange={(e) => changeFilter({ q: e.target.value })}
            placeholder="搜索产品型号、包编号、工艺子目录或负责人…"
            style={{
              border: 'none',
              outline: 'none',
              background: 'transparent',
              width: '100%',
              fontSize: 13,
              color: 'inherit',
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', overflowX: 'auto', whiteSpace: 'nowrap' }}>
          <RdSelect
            aria-label="按专业筛选"
            data-drawing-pkg-discipline-filter="true"
            className="cs-select"
            style={{ width: 104, fontSize: 12 }}
            value={filter.discipline ?? 'all'}
            onValueChange={(nextValue) => changeFilter({ discipline: nextValue })}
            options={DRAWING_DISCIPLINES.map((d) => ({
              value: d,
              label: DRAWING_DISCIPLINE_LABELS[d],
            }))}
          />
          <RdSelect
            aria-label="按用途筛选"
            data-drawing-pkg-purpose-filter="true"
            className="cs-select"
            style={{ width: 134, fontSize: 12 }}
            value={filter.purpose ?? 'all'}
            onValueChange={(nextValue) => changeFilter({ purpose: nextValue })}
            options={DRAWING_PURPOSES.map((p) => ({
              value: p,
              label: DRAWING_PURPOSE_LABELS[p],
            }))}
          />
          <RdSelect
            aria-label="按工艺目录筛选"
            data-drawing-pkg-folder-filter="true"
            className="cs-select"
            style={{ width: 116, fontSize: 12 }}
            value={filter.craft_folder ?? ''}
            onValueChange={(craft_folder) => changeFilter({ craft_folder })}
            options={[
              { value: '', label: '全部目录' },
              ...(page?.craftFolders ?? []).map((name) => ({ value: name, label: name })),
            ]}
          />
          <RdSelect
            aria-label="按章型筛选"
            data-drawing-pkg-stage-filter="true"
            className="cs-select"
            style={{ width: 104, fontSize: 12 }}
            value={filter.stage_stamp ?? 'ALL'}
            onValueChange={(stage_stamp) => changeFilter({ stage_stamp })}
            options={(['ALL', 'sample', 'trial', 'formal'] as const).map((stage) => ({
              value: stage, label: stage === 'ALL' ? '全部章型' : STAGE_STAMP_SHORT_LABELS[stage],
            }))}
          />
          <button
            type="button"
            data-drawing-pkg-new-btn="true"
            onClick={() => {
              setCreateError(null);
              setCreateModalOpen(true);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '6px 12px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: 'var(--foreground)',
              color: 'var(--primary-foreground)',
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
              marginLeft: 4,
            }}
          >
            <Plus size={13} />
            新建图纸包
          </button>
        </div>
      </div>

      {listError && (
        <div
          role="alert"
          data-drawing-pkg-list-error="true"
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: BORDER_SUBTLE,
            backgroundColor: 'var(--muted)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: 'var(--cs-danger-fg)',
          }}
        >
          <StatusDot color="var(--cs-danger-fg)" />
          <span>{listError}</span>
        </div>
      )}

      {/* Main Explorer: Product Rail -> Drawing Packages -> Craft Subfolders */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(180px, 220px) minmax(0, 1fr)',
          gap: 16,
          alignItems: 'start',
        }}
      >
        {/* Left Product Tree */}
        <nav
          aria-label="产品型号目录"
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 10,
            padding: 10,
            backgroundColor: 'var(--card)',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--muted-foreground)',
              padding: '4px 8px 6px',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <FolderTree size={12} />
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
              border: BORDER_SUBTLE,
              fontSize: 12,
              cursor: 'pointer',
              backgroundColor:
                selectedProduct === 'ALL'
                  ? 'var(--muted)'
                  : 'transparent',
              fontWeight: selectedProduct === 'ALL' ? 600 : 400,
              color: 'inherit',
            }}
          >
            <span>全部产品</span>
            <span style={{ color: 'var(--muted-foreground)' }}>{productGroups.reduce((sum, group) => sum + group.count, 0)}</span>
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
                  backgroundColor: active
                    ? 'var(--muted)'
                    : 'transparent',
                  fontWeight: active ? 600 : 400,
                  color: 'inherit',
                }}
              >
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {prod.code}
                </span>
                <span style={{ color: 'var(--muted-foreground)', marginLeft: 6 }}>{prod.count}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Packages Table */}
        <div
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 10,
            backgroundColor: 'var(--card)',
            overflowX: 'auto',
          }}
        >
          <table
            data-drawing-pkg-table="true"
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: 13,
            }}
          >
            <thead>
              <tr style={{ borderBottom: BORDER_SUBTLE, textAlign: 'left', color: 'var(--muted-foreground)' }}>
                <th className="rd-col-nowrap" style={{ padding: '10px 14px', fontWeight: 500 }}>产品 / 图纸包</th>
                <th className="rd-col-nowrap" style={{ padding: '10px 12px', fontWeight: 500 }}>工艺子目录</th>
                <th className="rd-col-nowrap" style={{ padding: '10px 12px', fontWeight: 500 }}>受控红章</th>
                <th className="rd-col-nowrap" style={{ padding: '10px 12px', fontWeight: 500 }}>流程状态</th>
                <th className="rd-col-nowrap" style={{ padding: '10px 12px', fontWeight: 500 }}>下载控制</th>
                <th className="rd-col-nowrap" style={{ padding: '10px 14px', fontWeight: 500, textAlign: 'right' }}>文件数</th>
              </tr>
            </thead>
            <tbody>
              {loadingList ? (
                <tr>
                  <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: 'var(--muted-foreground)' }}>
                    正在加载受控图纸包…
                  </td>
                </tr>
              ) : packages.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: 'var(--muted-foreground)' }}>
                    当前筛选条件下暂无匹配的受控图纸包
                  </td>
                </tr>
              ) : (
                packages.map((pkg) => {
                  const lockBadge = getLockBadgeMeta(pkg);
                  return (
                    <tr
                      key={pkg.package_code}
                      data-drawing-pkg-row={pkg.package_code}
                      onClick={() => loadDetail(pkg.package_code)}
                      style={{
                        borderBottom: BORDER_SUBTLE,
                        cursor: 'pointer',
                      }}
                    >
                      <td style={{ padding: '12px 14px' }}>
                        <div className="rd-cell-clamp-2" title={pkg.package_name} style={{ fontWeight: 600 }}>{pkg.package_name}</div>
                        <div
                          style={{
                            marginTop: 2,
                            fontSize: 12,
                            color: 'var(--muted-foreground)',
                            display: 'flex',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)' }}>
                            {pkg.package_code}
                          </span>
                          <span>{pkg.product_code}</span>
                          <span>{pkg.version}</span>
                          <span>{pkg.owner_name}</span>
                        </div>
                      </td>

                      <td style={{ padding: '12px 12px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {pkg.craft_folders.slice(0, 4).map((folder) => (
                            <span
                              key={folder}
                              style={{
                                padding: '2px 7px',
                                borderRadius: 5,
                                border: BORDER_SUBTLE,
                                fontSize: 11,
                                color: 'var(--foreground)',
                                backgroundColor: 'var(--muted)',
                              }}
                            >
                              {folder}
                            </span>
                          ))}
                          {pkg.craft_folders.length > 4 && (
                            <span style={{ fontSize: 11, color: 'var(--muted-foreground)', padding: '2px 4px' }}>
                              +{pkg.craft_folders.length - 4}
                            </span>
                          )}
                        </div>
                      </td>

                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '2px 8px',
                            borderRadius: 6,
                            border: BORDER_SUBTLE,
                            fontSize: 12,
                          }}
                        >
                          <Stamp size={12} />
                          {STAGE_STAMP_SHORT_LABELS[pkg.stage_stamp]}
                        </span>
                      </td>

                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        <span
                          data-pkg-status={pkg.status}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                          }}
                        >
                          <StatusDot color={STATUS_DOT_COLOR[pkg.status]} />
                          {DRAWING_PACKAGE_STATUS_LABELS[pkg.status]}
                        </span>
                      </td>

                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        <span
                          data-lock-badge={lockBadge.kind}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '2px 8px',
                            borderRadius: 6,
                            border: BORDER_SUBTLE,
                            fontSize: 12,
                            color:
                              lockBadge.kind === 'stamped'
                                ? 'var(--cs-success-fg)'
                                : lockBadge.kind === 'locked'
                                  ? 'var(--cs-warning-fg)'
                                  : 'var(--foreground)',
                          }}
                        >
                          {lockBadge.kind === 'stamped' ? (
                            <ShieldCheck size={12} />
                          ) : lockBadge.kind === 'locked' ? (
                            <Lock size={12} />
                          ) : (
                            <CheckCircle2 size={12} />
                          )}
                          {lockBadge.label}
                        </span>
                      </td>

                      <td
                        style={{
                          padding: '12px 14px',
                          textAlign: 'right',
                          fontVariantNumeric: 'tabular-nums',
                          color: 'var(--foreground)',
                        }}
                      >
                        {pkg.file_count}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          <nav aria-label="图纸包分页" data-drawing-pkg-pagination="true"
            style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, padding: 12, fontSize: 12 }}>
            <span aria-live="polite">共 {total} 条 · 第 {pageNumber} / {pageCount} 页</span>
            <button type="button" disabled={loadingList || offset === 0}
              onClick={() => setFilter({ ...filter, offset: offset - PAGE_SIZE })}>上一页</button>
            <button type="button" disabled={loadingList || pageNumber >= pageCount}
              onClick={() => setFilter({ ...filter, offset: offset + PAGE_SIZE })}>下一页</button>
          </nav>
        </div>
      </div>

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

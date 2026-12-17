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
  inferPackageDiscipline,
  matchesPackagePurpose,
  STAGE_STAMP_SHORT_LABELS,
  type AttachDrawingFileInput,
  type CreateDrawingPackageInput,
  type DrawingDiscipline,
  type DrawingPackage,
  type DrawingPackageDetailResponse,
  type DrawingPackageFile,
  type DrawingPurpose,
  type PackageSignerAssignment,
  type StageStamp,
} from '../../shared/drawing-pkg/index.js';
import {
  attachDrawingFileApi,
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

export function DrawingPackagesView({
  initialPackages,
  apiConfig,
  onFetchDetail,
  onDecideSignoff,
  onReleasePackage,
  onPreviewOrDownloadFile,
}: DrawingPackagesViewProps) {
  const [packages, setPackages] = useState<DrawingPackage[]>(initialPackages ?? []);
  const [loadingList, setLoadingList] = useState<boolean>(!initialPackages);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedProduct, setSelectedProduct] = useState<string>('ALL');
  const [selectedStage, setSelectedStage] = useState<'ALL' | StageStamp>('ALL');
  const [selectedDiscipline, setSelectedDiscipline] = useState<DrawingDiscipline>('all');
  const [selectedPurpose, setSelectedPurpose] = useState<DrawingPurpose>('all');

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<DrawingPackageDetailResponse | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [createSubmitting, setCreateSubmitting] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const loadRequestIdRef = useRef<number>(0);

  useEffect(() => {
    if (initialPackages) {
      setPackages(initialPackages);
      setLoadingList(false);
      setListError(null);
      return;
    }
    let cancelled = false;
    setLoadingList(true);
    setListError(null);
    fetchDrawingPackages({}, apiConfig)
      .then((res) => {
        if (!cancelled) setPackages(res.items);
      })
      .catch((err) => {
        if (!cancelled) {
          setPackages([]);
          setListError(errorText(err, '加载结构图纸发布包列表失败'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialPackages, apiConfig]);

  const productGroups = useMemo(() => {
    const map = new Map<string, { code: string; name: string; count: number }>();
    for (const pkg of packages) {
      const existing = map.get(pkg.product_code);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(pkg.product_code, {
          code: pkg.product_code,
          name: pkg.product_name,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [packages]);

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (selectedProduct !== 'ALL' && pkg.product_code !== selectedProduct) return false;
      if (selectedStage !== 'ALL' && pkg.stage_stamp !== selectedStage) return false;
      if (selectedDiscipline !== 'all' && inferPackageDiscipline(pkg) !== selectedDiscipline) {
        return false;
      }
      if (selectedPurpose !== 'all' && !matchesPackagePurpose(pkg, selectedPurpose)) {
        return false;
      }
      if (!q) return true;
      return (
        pkg.package_code.toLowerCase().includes(q) ||
        pkg.product_code.toLowerCase().includes(q) ||
        pkg.product_name.toLowerCase().includes(q) ||
        pkg.package_name.toLowerCase().includes(q) ||
        pkg.owner_name.toLowerCase().includes(q) ||
        pkg.craft_folders.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [packages, searchQuery, selectedProduct, selectedStage, selectedDiscipline, selectedPurpose]);

  const syncPackageRow = useCallback((updatedPkg: DrawingPackage) => {
    setPackages((prev) =>
      prev.map((p) => (p.package_code === updatedPkg.package_code ? updatedPkg : p)),
    );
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
        setPackages((prev) => [
          created,
          ...prev.filter((p) => p.package_code !== created.package_code),
        ]);
        await loadDetail(created.package_code);
        return true;
      } catch (err) {
        setCreateError(errorText(err, '新建结构图纸发布包失败'));
        return false;
      } finally {
        setCreateSubmitting(false);
      }
    },
    [apiConfig, loadDetail],
  );

  const handleAttachFile = useCallback(
    async (packageCode: string, input: AttachDrawingFileInput): Promise<boolean> => {
      setDrawerSubmitting(true);
      setDrawerError(null);
      try {
        await attachDrawingFileApi(packageCode, input, apiConfig);
        await loadDetail(packageCode);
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
            aria-label="搜索结构图纸发布包"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <RdSelect
            aria-label="按专业筛选"
            data-drawing-pkg-discipline-filter="true"
            className="cs-select"
            style={{ minWidth: 112, fontSize: 12 }}
            value={selectedDiscipline}
            onValueChange={(nextValue) => setSelectedDiscipline(nextValue as DrawingDiscipline)}
            options={DRAWING_DISCIPLINES.map((d) => ({
              value: d,
              label: DRAWING_DISCIPLINE_LABELS[d],
            }))}
          />
          <RdSelect
            aria-label="按用途筛选"
            data-drawing-pkg-purpose-filter="true"
            className="cs-select"
            style={{ minWidth: 124, fontSize: 12 }}
            value={selectedPurpose}
            onValueChange={(nextValue) => setSelectedPurpose(nextValue as DrawingPurpose)}
            options={DRAWING_PURPOSES.map((p) => ({
              value: p,
              label: DRAWING_PURPOSE_LABELS[p],
            }))}
          />
          {(['ALL', 'sample', 'trial', 'formal'] as const).map((stage) => {
            const active = selectedStage === stage;
            const label = stage === 'ALL' ? '全部章型' : STAGE_STAMP_SHORT_LABELS[stage];
            return (
              <button
                key={stage}
                type="button"
                onClick={() => setSelectedStage(stage)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: BORDER_SUBTLE,
                  fontSize: 12,
                  cursor: 'pointer',
                  fontWeight: active ? 600 : 400,
                  backgroundColor: active
                    ? 'var(--muted)'
                    : 'var(--card)',
                  color: active
                    ? 'var(--foreground)'
                    : 'var(--foreground)',
                }}
              >
                {label}
              </button>
            );
          })}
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
            onClick={() => setSelectedProduct('ALL')}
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
            <span style={{ color: 'var(--muted-foreground)' }}>{packages.length}</span>
          </button>
          {productGroups.map((prod) => {
            const active = selectedProduct === prod.code;
            return (
              <button
                key={prod.code}
                type="button"
                data-product-filter={prod.code}
                onClick={() => setSelectedProduct(prod.code)}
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
                <th style={{ padding: '10px 14px', fontWeight: 500 }}>产品 / 图纸包</th>
                <th style={{ padding: '10px 12px', fontWeight: 500 }}>工艺子目录</th>
                <th style={{ padding: '10px 12px', fontWeight: 500 }}>受控红章</th>
                <th style={{ padding: '10px 12px', fontWeight: 500 }}>流程状态</th>
                <th style={{ padding: '10px 12px', fontWeight: 500 }}>下载控制</th>
                <th style={{ padding: '10px 14px', fontWeight: 500, textAlign: 'right' }}>文件数</th>
              </tr>
            </thead>
            <tbody>
              {loadingList ? (
                <tr>
                  <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: 'var(--muted-foreground)' }}>
                    正在加载结构图纸发布包…
                  </td>
                </tr>
              ) : filteredPackages.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: 'var(--muted-foreground)' }}>
                    当前筛选条件下暂无匹配的结构图纸发布包
                  </td>
                </tr>
              ) : (
                filteredPackages.map((pkg) => {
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
                        <div style={{ fontWeight: 600 }}>{pkg.package_name}</div>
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

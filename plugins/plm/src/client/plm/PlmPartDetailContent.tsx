import { Gallery } from '../plm-media/Gallery';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import React, { useEffect, useMemo, useState } from 'react';
import { RD_PART_MASTER_EDIT_ROLES, type PartMasterEnrichedRecord } from '../../shared/part-master/index.js';
import type {
  PlmCadFile,
  PlmPart,
  PlmVaultFile,
  PlmWhereUsedResult,
} from '../../shared/plm/index.js';
import { useWorkbenchCapabilities, useWorkbenchRoleAccess } from '../access-control/index.js';
import { fetchPartMasterDetailApi, PartEngineeringEditor } from '../part-master/index.js';
import { PartParametricForm } from '../parametric-lib/index.js';
import { getSapTypeMeta } from './plmClientTypes.js';
import { fetchAllPlmVaultFiles, fetchPlmPartDetail, fetchPlmWhereUsed } from './plmApi.js';
import { is3dViewableFileName } from './viewer3d/fileTypes';
import type { Plm3dViewerFileRef } from './Plm3dViewerModal.js';
import { PlmPart3dCard, sortAttached3dFiles } from './PlmPart3dCard.js';

function buildFallbackEnrichedPart(part: PlmPart): PartMasterEnrichedRecord {
  return {
    sap_code: part.sap,
    name: part.name,
    product_type: part.productType ?? null,
    product_group: part.productGroup ?? null,
    base_unit: part.baseUnit ?? part.unit ?? null,
    plants_json: part.plants ?? [],
    lifecycle: part.lifecycle,
    sap_sync_status: part.sapSyncStatus,
    sap_changed_at: part.sapChangedAt ?? null,
    data_source: part.dataSource ?? 'seed',
    product_old_id: null,
    material_shelf: null,
    custom_attr1: null,
    low_level_code: null,
    procurement_type: null,
    sap_deletion_flag: String(part.lifecycle) === '已停用/冻结',
    serial_profile: null,
    batch_managed: false,
    purchase_text: null,
    spec: part.spec ?? '',
    eng_category: null,
    mfr_brand: null,
    mpn: null,
    package_spec: null,
    preferred_grade: null,
    compliance_tags_json: [],
    datasheet_file_id: null,
    owner_name: part.owner && part.owner !== 'SAP S/4HANA' ? part.owner : null,
    avl_json: part.avl ?? [],
    eng_lock_version: 1,
    updated_at: part.updatedAt ?? null,
  };
}

export interface PlmPartDetailProps {
  part: PlmPart;
  productTypeLabels?: Record<string, string | undefined>;
  whereUsed?: PlmWhereUsedResult | null;
  engineeringOnly?: boolean;
  onPartDataChanged?: (sapCode: string) => void;
  vaultFiles?: PlmVaultFile[];
  busyFileKey?: string | null;
  onToggleCadLock: (part: PlmPart, file: PlmCadFile) => void;
  onOpen3dViewer?: (file: Plm3dViewerFileRef) => void;
  onVault3dUploaded?: (file: PlmVaultFile) => void;
  onSelectEcn?: (ecnId: string) => void;
  onJumpToProductTree?: (productName: string) => void;
  onSelectProductBom?: (
    productId: string,
    opts?: { plant?: string; bomKey?: string; label?: string },
  ) => void;
  onToast?: (msg: string) => void;
}

export function PlmPartDetailContent({
  part,
  productTypeLabels,
  whereUsed: initialWhereUsed,
  engineeringOnly = false,
  onPartDataChanged,
  vaultFiles = [],
  busyFileKey,
  onToggleCadLock,
  onOpen3dViewer,
  onVault3dUploaded,
  onSelectEcn,
  onJumpToProductTree,
  onSelectProductBom,
  onToast,
}: PlmPartDetailProps) {
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = capabilities.canWriteWorkbench;
  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [whereUsed, setWhereUsed] = useState<PlmWhereUsedResult | null>(
    initialWhereUsed ?? null,
  );
  const [linked, setLinked] = useState<PlmPart>();
  const modelFiles = part.modelFiles ?? (linked?.sap === part.sap ? linked.modelFiles : undefined);
  const [loadingWu, setLoadingWu] = useState(false);
  const [enrichedPart, setEnrichedPart] = useState<PartMasterEnrichedRecord | null>(null);
  const [enrichmentError, setEnrichmentError] = useState(false);
  const [enrichmentAttempt, setEnrichmentAttempt] = useState(0);
  const [partVaultFiles, setPartVaultFiles] = useState<PlmVaultFile[]>([]);
  const fallbackEnrichedPart = useMemo(() => buildFallbackEnrichedPart(part), [part]);
  const activeEnrichedPart =
    enrichedPart && enrichedPart.sap_code === part.sap ? enrichedPart : fallbackEnrichedPart;

  useEffect(() => {
    if (engineeringOnly) return;
    let cancelled = false;
    setPartVaultFiles([]);
    fetchAllPlmVaultFiles({ sapCode: part.sap })
      .then((res) => {
        if (!cancelled) {
          setPartVaultFiles(res.items ?? res.files ?? []);
        }
      })
      .catch(() => {
        // Non-fatal: fall back to prop vaultFiles
      });
    return () => {
      cancelled = true;
    };
  }, [part.sap, engineeringOnly]);

  useEffect(() => {
    let cancelled = false;
    setEnrichedPart(null);
    setEnrichmentError(false);
    fetchPartMasterDetailApi(part.sap)
      .then((res) => {
        if (cancelled) return;
        if (res?.sap_code === part.sap) setEnrichedPart(res);
        else setEnrichmentError(true);
      })
      .catch(() => {
        if (!cancelled) setEnrichmentError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [part.sap, enrichmentAttempt]);

  useEffect(() => {
    setWhereUsed(initialWhereUsed ?? null);
    if (initialWhereUsed || engineeringOnly) return;
    let cancelled = false;
    setLoadingWu(true);
    const request = ['FERT','HALB','9001','9002'].includes(part.productType ?? '') && !part.modelFiles
      ? fetchPlmPartDetail(part.sap).then(result => {
        if (!cancelled) setLinked(result.part);
        return result.whereUsed;
      })
      : fetchPlmWhereUsed(part.sap, { maxDepth: 5 });
    request
      .then((res) => {
        if (!cancelled) setWhereUsed(res);
      })
      .catch(() => {
        // Fallback to part.usedIn gracefully
      })
      .finally(() => {
        if (!cancelled) setLoadingWu(false);
      });
    return () => {
      cancelled = true;
    };
  }, [part.sap, part.productType, part.modelFiles, initialWhereUsed, engineeringOnly]);

  const displayLifecycle = activeEnrichedPart.lifecycle || part.lifecycle;
  const displaySpec = part.specNormalized || activeEnrichedPart.spec?.trim() || part.spec?.trim() || '未清洗';
  const displayOwner =
    activeEnrichedPart.owner_name ??
    (part.owner && part.owner !== 'SAP S/4HANA' ? part.owner : null);
  const displayAvl =
    enrichedPart?.sap_code === part.sap ? activeEnrichedPart.avl_json : part.avl;

  const lifecycleBadgeClass =
    displayLifecycle === '已发布'
      ? 'cs-badge cs-badge--success'
      : displayLifecycle === '变更中'
        ? 'cs-badge cs-badge--warning'
        : displayLifecycle.startsWith('已停用')
          ? 'cs-badge cs-badge--danger'
          : 'cs-badge';

  const sapTypeCode = (part.productType ?? '').trim().toUpperCase();
  const sapType = getSapTypeMeta(
    part.productType,
    sapTypeCode ? productTypeLabels?.[sapTypeCode] : undefined,
  );
  const isSapLive = part.dataSource === 'sap_live';
  const usedProducts = whereUsed?.usedInProducts ?? part.usedIn;
  const sapParents = whereUsed?.sapParents ?? [];
  const topLevelProducts = whereUsed?.topLevelProducts ?? [];
  const bomRefs = whereUsed?.bomRefs ?? [];
  const hasAnyWhereUsed =
    sapParents.length > 0 ||
    topLevelProducts.length > 0 ||
    bomRefs.length > 0 ||
    usedProducts.length > 0;

  const sapParentRows = useMemo(
    () => sapParents.map((row, idx) => ({ ...row, _rowKey: `${row.bomKey}-${row.level}-${idx}` })),
    [sapParents],
  );
  type SapParentRow = (typeof sapParentRows)[number];
  const sapParentColumns = useMemo<readonly WorkbenchColumn<SapParentRow>[]>(() => [
    {
      key: 'level',
      header: '层级',
      cell: (p) => (
        <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
          L{p.level}
        </span>
      ),
    },
    {
      key: 'parentMaterial',
      header: '父级物料（点击展开 EBOM）',
      cell: (p) => {
        const pType = getSapTypeMeta(
          p.productType,
          p.productType ? productTypeLabels?.[p.productType.trim().toUpperCase()] : undefined,
        );
        return (
          <button
            type="button"
            title={`展开 ${p.parentMaterial} (${p.parentName}) 的多级 EBOM`}
            onClick={() =>
              onSelectProductBom?.(p.parentMaterial, {
                plant: p.plant,
                bomKey: p.bomKey,
                label: p.parentName,
              })
            }
            style={{
              border: 'none',
              background: 'transparent',
              padding: 0,
              textAlign: 'left',
              cursor: onSelectProductBom ? 'pointer' : 'default',
              color: 'inherit',
              font: 'inherit',
              display: 'block',
              width: '100%',
            }}
          >
            <span
              className="plm-wu-parent-name"
              title={p.parentName || p.parentMaterial}
            >
              {p.parentName || p.parentMaterial}
            </span>
            <span
              style={{
                display: 'inline-block',
                maxWidth: 170,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--muted-foreground)',
                verticalAlign: 'bottom',
              }}
              title={p.parentMaterial}
            >
              {p.parentMaterial}
            </span>
            {pType && (
              <span style={{ marginLeft: 6 }}>
                <StatusPill tone="quiet">{pType.label}</StatusPill>
              </span>
            )}
          </button>
        );
      },
    },
    {
      key: 'plant',
      header: '工厂',
      cell: (p) => (
        <span
          style={{
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums',
            color: p.plant ? undefined : 'var(--muted-foreground)',
          }}
        >
          {p.plant ?? '—'}
        </span>
      ),
    },
    {
      key: 'qty',
      header: '用量',
      align: 'right',
      cell: (p) => (
        <span className="plm-qty" style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {p.qty} {p.unit}
        </span>
      ),
    },
  ], [onSelectProductBom, productTypeLabels]);

  const mergedPartVaultFiles = useMemo(() => {
    const byId = new Map<string, PlmVaultFile>();
    for (const vf of partVaultFiles) {
      if (vf.sapCode === part.sap) byId.set(vf.fileId, vf);
    }
    for (const vf of vaultFiles) {
      if (vf.sapCode === part.sap && !byId.has(vf.fileId)) byId.set(vf.fileId, vf);
    }
    for (const vf of modelFiles ?? []) byId.set(vf.fileId,vf);
    return Array.from(byId.values());
  }, [partVaultFiles, vaultFiles, part.sap, modelFiles]);

  const attached3dFiles = sortAttached3dFiles(
    mergedPartVaultFiles.filter(
      (vf) => vf.lifecycle !== '已作废' && is3dViewableFileName(vf.fileName),
    ),
  );
  const primary3dFile = attached3dFiles[0] ?? null;

  const findMatchingVault3dForCadRow = (cadFileName: string): PlmVaultFile | null => {
    if (!is3dViewableFileName(cadFileName) || attached3dFiles.length === 0) return null;
    const lower = cadFileName.trim().toLowerCase();
    return (
      attached3dFiles.find((vf) => vf.fileName.trim().toLowerCase() === lower) ??
      primary3dFile
    );
  };

  const engineeringEditor = (
    <div style={{ marginTop: 12 }} data-plm-part-master-enrichment={part.sap}>
      <PartEngineeringEditor
        key={`${activeEnrichedPart.sap_code}:${enrichedPart?.sap_code === part.sap ? 'live' : 'fallback'}`}
        part={activeEnrichedPart}
        readOnly={!canEditPartMaster}
        onSaved={(res) => {
          setEnrichedPart(res.part);
          onPartDataChanged?.(part.sap);
        }}
        onToast={onToast}
      />
    </div>
  );
  const parametricEditor = (
    <div style={{ marginTop: 12 }} data-plm-part-parametric-form="true">
      <PartParametricForm
        key={part.sap}
        sapCode={part.sap}
        partName={activeEnrichedPart.name || part.name}
        partSpec={activeEnrichedPart.spec || part.spec || ''}
        initialMpn={activeEnrichedPart.mpn ?? ''}
        onSaved={() => onPartDataChanged?.(part.sap)}
      />
    </div>
  );

  if (engineeringOnly) {
    if (!canEditPartMaster) return null;
    return <div data-plm-part-detail={part.sap}>
      {parametricEditor}
      {enrichedPart?.sap_code === part.sap ? engineeringEditor : enrichmentError ? (
        <div role="alert">
          工程主数据暂不可用
          <button type="button" className="cs-btn cs-btn--secondary" onClick={() => setEnrichmentAttempt((attempt) => attempt + 1)}>重试</button>
        </div>
      ) : <p role="status">正在加载工程主数据…</p>}
    </div>;
  }

  return (
    <div data-plm-part-detail={part.sap}>
      <Gallery key={part.sap} part={part} canEdit={canEditPartMaster} onChanged={() => onPartDataChanged?.(part.sap)} />
      <PlmPart3dCard
        part={part}
        attached3dFiles={attached3dFiles}
        canUpload={canWrite}
        onOpen3dViewer={onOpen3dViewer}
        onVault3dUploaded={onVault3dUploaded}
        onToast={onToast}
      />

      <div className="cs-node-row">
        <div className="cs-node-head">
          <div className="cs-node-name">主数据与 SAP S/4HANA 属性</div>
          <span className={lifecycleBadgeClass} data-plm-lifecycle-badge="true">
            <i className="cs-dot" />
            {displayLifecycle}
          </span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">SAP 料号</span>
          <strong className="plm-code">{part.sap}</strong>
        </div>
        {sapType && (
          <div className="cs-deliv-row">
            <span className="plm-muted">物料类型</span>
            <span className={sapType.className}>{sapType.label}</span>
          </div>
        )}
        {part.productGroup && (
          <div className="cs-deliv-row">
            <span className="plm-muted">物料组</span>
            <strong className="plm-code">{part.productGroup}</strong>
          </div>
        )}
        <div className="cs-deliv-row">
          <span className="plm-muted">基本单位</span>
          <strong>{part.baseUnit || part.unit || '—'}</strong>
        </div>
        {part.plants && part.plants.length > 0 && (
          <div className="cs-deliv-row">
            <span className="plm-muted">所属工厂</span>
            <strong className="plm-code">{part.plants.join(' / ')}</strong>
          </div>
        )}
        {displaySpec && (
          <div className="cs-deliv-row">
            <span className="plm-muted">规格描述</span>
            <span style={{ textAlign: 'right' }}>{displaySpec}</span>
          </div>
        )}
        {!isSapLive && (
          <>
            <div className="cs-deliv-row">
              <span className="plm-muted">复用等级</span>
              <strong>{part.reuse}</strong>
            </div>
            <div className="cs-deliv-row">
              <span className="plm-muted">图档锁定</span>
              <strong>{part.lockLabel}</strong>
            </div>
          </>
        )}
        <div className="cs-deliv-row">
          <span className="plm-muted">SAP 同步</span>
          <strong>{part.sapSyncStatus}</strong>
        </div>
        {displayOwner && displayOwner !== 'SAP S/4HANA' && (
          <div className="cs-deliv-row">
            <span className="plm-muted">责任归属</span>
            <span>{displayOwner}</span>
          </div>
        )}
      </div>

      {engineeringEditor}

      {!!modelFiles?.length && <div className="cs-node-row">
        <div className="cs-node-name">产品型号关联图档（只读）</div>
        {modelFiles.map(file => <div className="plm-detail-file" key={file.fileId}>
          <span>{file.sapCode} · {file.fileName} · {file.version}</span>
          {onOpen3dViewer && is3dViewableFileName(file.fileName) &&
            <button type="button" className="rd-row-link" onClick={() => onOpen3dViewer(file)}>3D 看图</button>}
        </div>)}
      </div>}
      {part.files.length > 0 && (
        <div className="cs-node-row">
          <div className="cs-node-name">受控图档与检入锁定（{part.files.length}）</div>
          {part.files.map((file) => {
            const fileKey = `${part.sap}:${file.fileName}`;
            const isBusy = busyFileKey === fileKey;
            const isCheckedOut = file.lockState === 'checked_out';
            const matchedVault3d = findMatchingVault3dForCadRow(file.fileName);
            return (
              <div className="plm-detail-file" key={file.fileName}>
                <div className="plm-detail-file-meta">
                  <span className="plm-file-name">{file.fileName}</span>
                  <span className="plm-file-sub">
                    <span>{file.fileType}</span>
                    <span>·</span>
                    <span>{file.rev}</span>
                    {isCheckedOut && file.checkedOutBy && (
                      <>
                        <span>·</span>
                        <span style={{ color: 'var(--cs-warning-fg)' }}>
                          {file.checkedOutBy} 检出
                        </span>
                      </>
                    )}
                  </span>
                </div>
                <div className="plm-row-actions">
                  {matchedVault3d && onOpen3dViewer && (
                    <button
                      type="button"
                      className="cs-btn cs-btn--primary plm-btn-sm"
                      data-plm-drawer-cad-3d={file.fileName}
                      onClick={() => onOpen3dViewer(matchedVault3d)}
                    >
                      3D 看图
                    </button>
                  )}
                  {canWrite && (
                    <button
                      type="button"
                      className={`cs-btn plm-btn-sm ${
                        isCheckedOut ? 'cs-btn--primary' : 'cs-btn--secondary'
                      }`}
                      data-plm-drawer-lock={file.fileName}
                      disabled={isBusy}
                      onClick={() => onToggleCadLock(part, file)}
                    >
                      {isBusy ? '处理中…' : isCheckedOut ? '检入升版' : '检出锁定'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {displayAvl.length > 0 && (
        <div className="cs-node-row">
          <div className="cs-node-name">优选供应商 / 替代料（AVL）</div>
          {displayAvl.map((sup, i) => (
            <div className="cs-deliv-row" key={`${sup.vendor}-${i}`}>
              <span>
                {sup.vendor}
                {sup.mpn ? ` · ${sup.mpn}` : ''}
              </span>
              <span
                className={`cs-badge ${
                  sup.status === 'approved'
                    ? 'cs-badge--success'
                    : sup.status === 'pending_ecn'
                      ? 'cs-badge--warning'
                      : 'cs-badge--danger'
                }`}
              >
                {sup.role}
                {sup.status === 'pending_ecn' ? ' · 待 ECN' : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="cs-node-row" data-plm-where-used="true">
        <div className="cs-node-head">
          <div className="cs-node-name">
            Where-Used 反向追溯
            {sapParents.length > 0
              ? `（${sapParents.length} 条父级）`
              : usedProducts.length > 0
                ? `（${usedProducts.length} 款产品）`
                : ''}
          </div>
          {loadingWu && <span className="plm-muted">反查中…</span>}
        </div>

        {topLevelProducts.length > 0 && (
          <div style={{ marginTop: 4 }} data-plm-top-level-products="true">
            <div className="cs-node-meta" style={{ marginBottom: 6 }}>
              顶层受影响成品（{topLevelProducts.length}）
            </div>
            <div className="cs-rel-chips">
              {topLevelProducts.map((prod) => {
                const pType = getSapTypeMeta(
                  prod.productType,
                  prod.productType ? productTypeLabels?.[prod.productType.trim().toUpperCase()] : undefined,
                );
                return (
                  <button
                    key={`${prod.material}-${prod.plant ?? ''}`}
                    type="button"
                    className="cs-rel-chip"
                    title={`点击展开 ${prod.material} · ${prod.name} 的 EBOM`}
                    onClick={() => {
                      if (onSelectProductBom) {
                        onSelectProductBom(prod.material, {
                          plant: prod.plant,
                          label: prod.name,
                        });
                      } else if (onJumpToProductTree) {
                        onJumpToProductTree(prod.name);
                      }
                    }}
                  >
                    <span>{prod.name || prod.material}</span>
                    <span style={{ marginLeft: 4, fontVariantNumeric: 'tabular-nums', color: 'var(--muted-foreground)' }}>
                      {prod.material}
                    </span>
                    {pType && (
                      <span style={{ marginLeft: 4 }}>
                        <StatusPill tone="quiet">{pType.label}</StatusPill>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {sapParentRows.length > 0 && (
          <div className="plm-wu-table-wrap" data-plm-where-used-sap-parents="true">
            <WorkbenchDataTable<SapParentRow>
              label="Where-Used 父级物料"
              rows={sapParentRows}
              rowKey={(p) => p._rowKey}
              columns={sapParentColumns}
              pagination={null}
            />
          </div>
        )}

        {(bomRefs.length > 0 || (sapParents.length === 0 && usedProducts.length > 0)) && (
          <div className="cs-rel-chips" style={{ marginTop: sapParents.length > 0 ? 8 : 0 }}>
            {bomRefs.length > 0
              ? bomRefs.map((ref) => (
                  <button
                    key={`${ref.productId}-${ref.lvl}`}
                    type="button"
                    className="cs-rel-chip"
                    onClick={() => {
                      if (onSelectProductBom) {
                        onSelectProductBom(ref.productId, { label: ref.productName });
                      } else if (onJumpToProductTree) {
                        onJumpToProductTree(ref.productName);
                      }
                    }}
                  >
                    {ref.productName} ×{ref.qty}
                  </button>
                ))
              : usedProducts.map((u) => (
                  <button
                    key={u}
                    type="button"
                    className="cs-rel-chip"
                    onClick={() => onJumpToProductTree?.(u)}
                  >
                    {u}
                  </button>
                ))}
          </div>
        )}

        {!loadingWu && !hasAnyWhereUsed && (
          <div className="cs-node-meta">未在任何上级 BOM 中被引用（顶层成品或独立物料）</div>
        )}

        {whereUsed && whereUsed.ecnRefs.length > 0 && (
          <div className="cs-rel-chips" style={{ marginTop: 6 }}>
            {whereUsed.ecnRefs.map((ref) => (
              <button
                key={ref.id}
                type="button"
                className="cs-rel-chip"
                onClick={() => onSelectEcn?.(ref.id)}
              >
                {ref.id} · {ref.op}（{ref.status}）
              </button>
            ))}
          </div>
        )}
      </div>

      {parametricEditor}

      {part.history.length > 0 && (
        <div className="cs-node-row">
          <div className="cs-node-name">版本演进</div>
          <div className="plm-history-list">
            {part.history.map((h, i) => (
              <div className="plm-history-item" key={`${h.rev}-${i}`}>
                <span className="plm-rev">{h.rev}</span>
                <span>{h.summary}</span>
                <span style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>{h.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

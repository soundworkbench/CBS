import { RdSelect } from '../../ui/RdSelect';
import React from 'react';
import { is3dViewableFileName } from '../viewer3d/fileTypes';
import type {
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
  PlmVaultHistoryResponse,
} from '../../../shared/plm/index.js';
import {
  formatBytes,
  isPreviewableFile,
  renderVaultLifecycleBadge,
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
} from './vaultShared.js';

export interface VaultFilesTableProps {
  loading: boolean;
  errorMsg?: string | null;
  onRetry?: () => void;
  filteredFiles: PlmVaultFile[];
  totalCount?: number;
  currentPage?: number;
  pageSize?: number;
  totalPages?: number;
  catFilter: 'ALL' | PlmVaultFileCategory;
  lcFilter: 'ALL' | PlmVaultFileLifecycle;
  busyFileId: string | null;
  expandedHistoryFileId: string | null;
  historyMap: Record<string, PlmVaultHistoryResponse>;
  historyLoadingMaster: string | null;
  sodReleaseTarget: { file: PlmVaultFile; message: string } | null;
  sodOverrideReason: string;
  onCatFilterChange: (next: 'ALL' | PlmVaultFileCategory) => void;
  onLcFilterChange: (next: 'ALL' | PlmVaultFileLifecycle) => void;
  onPrevPage?: () => void;
  onNextPage?: () => void;
  onSodOverrideReasonChange: (val: string) => void;
  onCancelSodPrompt: () => void;
  onOpenUploadDrawer: (reviseTarget?: PlmVaultFile) => void;
  onOpenPreviewDrawer: (file: PlmVaultFile) => void;
  onOpen3dViewer?: (file: PlmVaultFile) => void;
  onToggleHistory: (fileId: string, docMasterId: string) => void;
  onDownloadFile: (file: PlmVaultFile) => void;
  onReleaseAction: (
    file: PlmVaultFile,
    action: 'release' | 'obsolete',
    overrideReason?: string,
  ) => void;
}

function formatCount(n: number): string {
  return n.toLocaleString('zh-CN');
}

export function VaultFilesTable({
  loading,
  errorMsg = null,
  onRetry,
  filteredFiles,
  totalCount,
  currentPage = 1,
  pageSize = 50,
  totalPages,
  catFilter,
  lcFilter,
  busyFileId,
  expandedHistoryFileId,
  historyMap,
  historyLoadingMaster,
  sodReleaseTarget,
  sodOverrideReason,
  onCatFilterChange,
  onLcFilterChange,
  onPrevPage,
  onNextPage,
  onSodOverrideReasonChange,
  onCancelSodPrompt,
  onOpenUploadDrawer,
  onOpenPreviewDrawer,
  onOpen3dViewer,
  onToggleHistory,
  onDownloadFile,
  onReleaseAction,
}: VaultFilesTableProps) {
  const resolvedTotal = typeof totalCount === 'number' ? totalCount : filteredFiles.length;
  const resolvedTotalPages = Math.max(
    1,
    typeof totalPages === 'number' ? totalPages : Math.ceil(resolvedTotal / Math.max(1, pageSize)),
  );
  const pageStart = resolvedTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const pageEnd =
    resolvedTotal === 0
      ? 0
      : Math.min(resolvedTotal, (currentPage - 1) * pageSize + filteredFiles.length);

  return (
    <div data-plm-vault-files="true">
      <div className="plm-bar">
        <div className="plm-bar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
          <RdSelect
            className="cs-select"
            aria-label="按文件类别筛选"
            value={catFilter}
            onValueChange={(nextValue) => onCatFilterChange(nextValue as 'ALL' | PlmVaultFileCategory)}
            options={[
              { value: 'ALL', label: '全部类别' },
              ...VAULT_CATEGORIES.map((c) => ({ value: c, label: VAULT_CATEGORY_LABELS[c] })),
            ]}
          />
          <RdSelect
            className="cs-select"
            aria-label="按受控状态筛选"
            value={lcFilter}
            onValueChange={(nextValue) => onLcFilterChange(nextValue as 'ALL' | PlmVaultFileLifecycle)}
            options={[
              { value: 'ALL', label: '全部状态' },
              { value: 'WIP', label: 'WIP' },
              { value: '已发布', label: '已发布' },
              { value: '已作废', label: '已作废' },
            ]}
          />
        </div>
        <div className="plm-bar-right">
          <span className="plm-meta-line" data-plm-vault-total-count="true">
            共 <strong>{formatCount(resolvedTotal)}</strong> 份受控文件
          </span>
        </div>
      </div>

      {errorMsg && (
        <div
          className="cs-alert cs-alert--danger"
          role="alert"
          data-plm-vault-error="true"
          style={{
            margin: '0 16px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>受控电子仓加载失败：{errorMsg}</span>
          {onRetry && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              data-plm-vault-retry="true"
              onClick={onRetry}
            >
              重试
            </button>
          )}
        </div>
      )}

      {sodReleaseTarget && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 16px 12px' }}>
          <div>{sodReleaseTarget.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input
              type="text"
              className="plm-input"
              placeholder="试点自审特批原因（至少 4 个字，记入受控备注）"
              value={sodOverrideReason}
              onChange={(e) => onSodOverrideReasonChange(e.target.value)}
            />
            <button
              type="button"
              className="cs-btn cs-btn--primary plm-btn-sm"
              disabled={
                busyFileId === sodReleaseTarget.file.fileId || sodOverrideReason.trim().length < 4
              }
              onClick={() => onReleaseAction(sodReleaseTarget.file, 'release', sodOverrideReason)}
            >
              特批发布
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={onCancelSodPrompt}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <div className="cs-table-wrap">
        <table className="cs-table" data-plm-table="vault-files">
          <thead>
            <tr>
              <th>受控文件 / 类别</th>
              <th>归属 SAP 料号</th>
              <th>版本 / 大小</th>
              <th>SHA-256 摘要</th>
              <th>受控状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && filteredFiles.length === 0 ? (
              <tr>
                <td colSpan={6} className="plm-empty">
                  正在加载受控电子仓…
                </td>
              </tr>
            ) : filteredFiles.length === 0 ? (
              <tr>
                <td colSpan={6} className="plm-empty">
                  当前筛选条件下暂无受控文件
                </td>
              </tr>
            ) : (
              filteredFiles.map((f) => {
                const isBusy = busyFileId === f.fileId;
                const previewable = isPreviewableFile(f);
                const viewable3d = is3dViewableFileName(f.fileName);
                const isExpanded = expandedHistoryFileId === f.fileId;
                const historyData = historyMap[f.docMasterId];
                const loadingHist = historyLoadingMaster === f.docMasterId;

                return (
                  <React.Fragment key={f.fileId}>
                    <tr data-plm-vault-row={f.fileId}>
                      <td>
                        <div className="plm-file-cell">
                          <span className="plm-file-name">
                            {f.sapCode === 'DEMO-3D-SAMPLE' && (
                              <span
                                className="cs-badge cs-badge--info"
                                style={{ marginRight: 6, fontSize: 11 }}
                              >
                                演示样件
                              </span>
                            )}
                            {f.fileName}
                          </span>
                          <span className="plm-file-sub">
                            <span>{VAULT_CATEGORY_LABELS[f.fileCategory] ?? f.fileCategory}</span>
                            <span>·</span>
                            <span>{f.cadTool || '通用文档'}</span>
                            <span>·</span>
                            <span className="plm-code" style={{ fontSize: 11 }}>
                              {f.docMasterId}
                            </span>
                          </span>
                          {f.note && (
                            <small
                              className="plm-muted"
                              style={{ display: 'block', marginTop: 2, fontSize: 11.5 }}
                              title={f.note}
                            >
                              {f.note}
                            </small>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="plm-code">{f.sapCode}</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="plm-rev">{f.version}</span>
                          <button
                            type="button"
                            className="cs-btn cs-btn--secondary plm-btn-xs"
                            data-plm-vault-history-btn={f.fileId}
                            onClick={() => onToggleHistory(f.fileId, f.docMasterId)}
                          >
                            {isExpanded ? '收起版本' : '历史版本'}
                          </button>
                        </div>
                        <small className="plm-muted" style={{ display: 'block', marginTop: 2 }}>
                          {formatBytes(f.sizeBytes)}
                          {!f.isLatest && f.supersededByFileId ? ' · 已替代' : ''}
                          {f.ecnNo ? ` · ${f.ecnNo}` : ''}
                        </small>
                      </td>
                      <td>
                        <span className="plm-code" style={{ fontSize: 11 }} title={f.sha256}>
                          {f.sha256 ? `${f.sha256.slice(0, 12)}…` : '—'}
                        </span>
                      </td>
                      <td>{renderVaultLifecycleBadge(f.lifecycle)}</td>
                      <td>
                        <div className="plm-row-actions">
                          {viewable3d && onOpen3dViewer && (
                            <button
                              type="button"
                              className="cs-btn cs-btn--primary plm-btn-xs"
                              data-plm-3d-open={f.fileId}
                              onClick={() => onOpen3dViewer(f)}
                            >
                              3D 看图
                            </button>
                          )}
                          {previewable && (
                            <button
                              type="button"
                              className="cs-btn cs-btn--secondary plm-btn-xs"
                              data-plm-drawer-trigger="true"
                              onClick={() => onOpenPreviewDrawer(f)}
                            >
                              预览
                            </button>
                          )}
                          <button
                            type="button"
                            className="cs-btn cs-btn--secondary plm-btn-xs"
                            disabled={isBusy}
                            onClick={() => onDownloadFile(f)}
                          >
                            下载
                          </button>
                          {f.isLatest && f.lifecycle !== '已作废' && (
                            <button
                              type="button"
                              className="cs-btn cs-btn--secondary plm-btn-xs"
                              data-plm-drawer-trigger="true"
                              data-plm-vault-revise-btn={f.fileId}
                              onClick={() => onOpenUploadDrawer(f)}
                            >
                              升版上传
                            </button>
                          )}
                          {f.lifecycle === 'WIP' && f.isLatest && !f.supersededByFileId && (
                            <button
                              type="button"
                              className="cs-btn cs-btn--primary plm-btn-xs"
                              disabled={isBusy}
                              onClick={() => onReleaseAction(f, 'release')}
                            >
                              发布受控
                            </button>
                          )}
                          {f.lifecycle === '已发布' && (
                            <button
                              type="button"
                              className="cs-btn cs-btn--secondary plm-btn-xs"
                              disabled={isBusy}
                              onClick={() => onReleaseAction(f, 'obsolete')}
                            >
                              作废
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr data-plm-vault-history-row={f.docMasterId}>
                        <td colSpan={6} style={{ background: 'var(--cs-subtle)' }}>
                          <div style={{ padding: '6px 8px' }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                marginBottom: 6,
                              }}
                            >
                              <strong style={{ fontSize: 12 }}>
                                不可变版本链 · <span className="plm-code">{f.docMasterId}</span>
                              </strong>
                              <span className="plm-muted" style={{ fontSize: 11 }}>
                                {historyData ? `共 ${historyData.total} 个受控版本` : '加载版本链…'}
                              </span>
                            </div>
                            {loadingHist ? (
                              <div className="cs-node-meta">正在读取受控版本历史…</div>
                            ) : historyData && historyData.items.length > 0 ? (
                              <div className="plm-history-list">
                                {historyData.items.map((rev) => (
                                  <div className="plm-history-item" key={rev.fileId}>
                                    <span className="plm-rev">{rev.version}</span>
                                    {renderVaultLifecycleBadge(rev.lifecycle)}
                                    {rev.isLatest ? (
                                      <span className="cs-badge cs-badge--info">当前最新</span>
                                    ) : (
                                      <span className="plm-muted" style={{ fontSize: 11 }}>
                                        已替代 → {rev.supersededByFileId || '—'}
                                      </span>
                                    )}
                                    <span className="plm-code" style={{ fontSize: 11 }}>
                                      {rev.fileId}
                                    </span>
                                    {rev.ecnNo && (
                                      <span className="plm-code" style={{ fontSize: 11 }}>
                                        ECN: {rev.ecnNo}
                                      </span>
                                    )}
                                    <span className="plm-muted" style={{ fontSize: 11 }}>
                                      {rev.uploadedBy} · {rev.uploadedAt.replace('T', ' ').slice(0, 16)}
                                    </span>
                                    <button
                                      type="button"
                                      className="cs-btn cs-btn--secondary plm-btn-xs"
                                      style={{ marginLeft: 'auto' }}
                                      onClick={() => onDownloadFile(rev)}
                                    >
                                      下载该版
                                    </button>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="cs-node-meta">暂无更多历史版本记录</div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="plm-pagination" data-plm-vault-pagination="true">
        <span>
          共 <strong>{formatCount(resolvedTotal)}</strong> 份受控文件 · 每页 {pageSize} 条
          {resolvedTotal > 0 && ` · 当前第 ${formatCount(pageStart)}–${formatCount(pageEnd)} 条`}
        </span>
        <div className="plm-pagination-controls">
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-prev="true"
            disabled={currentPage <= 1 || loading || !onPrevPage}
            onClick={onPrevPage}
          >
            上一页
          </button>
          <span className="plm-pagination-page" data-plm-vault-page-info="true">
            第 {formatCount(currentPage)} / {formatCount(resolvedTotalPages)} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-next="true"
            disabled={currentPage >= resolvedTotalPages || loading || !onNextPage}
            onClick={onNextPage}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}

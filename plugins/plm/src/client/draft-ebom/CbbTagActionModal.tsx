import { errorText } from '../api/feedback';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { Checkbox, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Check, Download, Tag, X } from 'lucide-react';
import {
  CBB_REUSE_GRADES,
  type CbbBatchTagResult,
  type CbbPlanningExportPayload,
  type CbbReuseGrade,
  type CbbTagRecordResult,
} from '../../shared/draft-ebom/index';
import { useDraftEbomApi, type DraftEbomApiClient } from './draftEbomApi';
import {
  DRAFT_EBOM_TOKENS,
  INPUT_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './styles';

export interface CbbTagCandidateItem {
  sapCode: string;
  name: string;
  productType?: string;
  currentReuseGrade?: string | null;
  distinctFinishedCount?: number;
  ownerName?: string | null;
  linkedPlatforms?: string[];
}

export interface CbbTagActionModalProps {
  open: boolean;
  items: CbbTagCandidateItem[];
  defaultReuseGrade?: CbbReuseGrade;
  defaultOwnerName?: string;
  api?: DraftEbomApiClient;
  onClose: () => void;
  onTagged?: (result: CbbTagRecordResult | CbbBatchTagResult) => void;
  onExported?: (payload: CbbPlanningExportPayload) => void;
}

const GRADE_DESCRIPTIONS: Record<CbbReuseGrade, string> = {
  'CBB 复用': '跨平台核心共用模块，新项目优先强制复用',
  优选标准件: '成熟优选器件/标准件，推荐新设计直接选用',
  专用件: '特定整机专用物料，仅限目标项目使用',
};

const GRADE_DOT_COLOR: Record<CbbReuseGrade, string> = {
  'CBB 复用': DRAFT_EBOM_TOKENS.success,
  优选标准件: DRAFT_EBOM_TOKENS.info,
  专用件: DRAFT_EBOM_TOKENS.neutral,
};

function triggerJsonDownload(payload: CbbPlanningExportPayload): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return;
  }
  const dateTag = payload.exportedAt.slice(0, 10);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json; charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `soundworkbench-cbb-planning-catalog-${dateTag}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function CbbTagActionModal({
  open,
  items,
  defaultReuseGrade = 'CBB 复用',
  defaultOwnerName = '',
  api: injectedApi,
  onClose,
  onTagged,
  onExported,
}: CbbTagActionModalProps) {
  const hookApi = useDraftEbomApi();
  const api = injectedApi ?? hookApi;

  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(
    () => new Set(items.map((i) => i.sapCode)),
  );
  const [reuseGrade, setReuseGrade] = useState<CbbReuseGrade>(defaultReuseGrade);
  const [ownerName, setOwnerName] = useState(defaultOwnerName);
  const [cbbNote, setCbbNote] = useState('');
  const [platformsText, setPlatformsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [exportedPayload, setExportedPayload] = useState<CbbPlanningExportPayload | null>(null);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useEffect(() => {
    if (open) {
      setSelectedCodes(new Set(items.map((i) => i.sapCode)));
      setReuseGrade(defaultReuseGrade);
      setOwnerName(defaultOwnerName || items[0]?.ownerName || '');
      setPlatformsText(items[0]?.linkedPlatforms?.join(', ') || '');
      setErrorMsg(null);
      setSuccessMsg(null);
      setExportedPayload(null);
    }
  }, [open, items, defaultReuseGrade, defaultOwnerName]);

  const toggleCode = useCallback((sapCode: string) => {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(sapCode)) next.delete(sapCode);
      else next.add(sapCode);
      return next;
    });
  }, []);

  const candidateColumns = useMemo<readonly WorkbenchColumn<CbbTagCandidateItem>[]>(() => [
    {
      key: 'select',
      header: '',
      cell: (item) => (
        <Checkbox
          aria-label={`选择 ${item.sapCode}`}
          checked={selectedCodes.has(item.sapCode)}
          onCheckedChange={() => toggleCode(item.sapCode)}
        />
      ),
    },
    {
      key: 'sapCode',
      header: 'SAP 料号',
      cell: (item) => (
        <span style={{ fontFamily: 'monospace', fontSize: 12 }}>
          {item.sapCode}
        </span>
      ),
    },
    {
      key: 'name',
      header: '物料名称',
      cell: (item) => item.name,
    },
    {
      key: 'currentReuseGrade',
      header: '当前分级',
      cell: (item) => (
        <span style={{ color: DRAFT_EBOM_TOKENS.textSecondary, fontSize: 12 }}>
          {item.currentReuseGrade || '未分级'}
        </span>
      ),
    },
  ], [selectedCodes, toggleCode]);

  if (!open) return null;

  const parsedPlatforms = platformsText
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCodes = Array.from(selectedCodes);
    if (targetCodes.length === 0) {
      setErrorMsg('请至少选择一个需要认领回标的物料');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (targetCodes.length === 1) {
        const res = await api.tagCbbMaterial({
          sapCode: targetCodes[0]!,
          reuseGrade,
          ownerName: ownerName.trim() || undefined,
          cbbNote: cbbNote.trim() || undefined,
          linkedPlatforms: parsedPlatforms.length > 0 ? parsedPlatforms : undefined,
        });
        setSuccessMsg(`已完成 ${res.sapCode} 认领并回标为「${res.reuseGrade}」`);
        onTagged?.(res);
      } else {
        const res = await api.batchTagCbbMaterials({
          sapCodes: targetCodes,
          reuseGrade,
          ownerName: ownerName.trim() || undefined,
          cbbNote: cbbNote.trim() || undefined,
          linkedPlatforms: parsedPlatforms.length > 0 ? parsedPlatforms : undefined,
        });
        setSuccessMsg(
          `批量认领完成：成功回标 ${res.updatedCount}/${res.total} 项为「${reuseGrade}」${
            res.failedCount > 0 ? `，失败 ${res.failedCount} 项` : ''
          }`,
        );
        onTagged?.(res);
      }
    } catch (err: any) {
      setErrorMsg(errorText(err, 'CBB 认领回标失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleExportCatalog = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const payload = await api.exportCbbPlanningCatalog({
        sapCodes: selectedCodes.size > 0 ? Array.from(selectedCodes) : undefined,
      });
      setExportedPayload(payload);
      triggerJsonDownload(payload);
      onExported?.(payload);
    } catch (err: any) {
      setErrorMsg(errorText(err, '导出标准 CBB 清单失败'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !(busy || exporting)) onClose();
      }}
    >
      <DialogContent
        aria-label="CBB 物料认领与复用打标"
        showCloseButton={false}
        data-cbb-tag-modal="true"
        style={{
          maxWidth: 'min(680px, 96vw)',
          width: '96vw',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <DialogHeader
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: NEUTRAL_BORDER,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag size={16} color={DRAFT_EBOM_TOKENS.brand} />
            <div>
              <DialogTitle style={{ fontSize: 15, fontWeight: 600, color: DRAFT_EBOM_TOKENS.textPrimary, margin: 0 }}>
                一键认领并回标 CBB 复用等级
              </DialogTitle>
              <DialogDescription style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary, margin: 0 }}>
                回写至物料主数据 reuse_grade 并记录认证审计日志，可导出标准清单反哺规划中心
              </DialogDescription>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭 CBB 打标弹窗"
            disabled={busy || exporting}
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: DRAFT_EBOM_TOKENS.textSecondary,
              cursor: busy || exporting ? 'not-allowed' : 'pointer',
              padding: 4,
            }}
          >
            <X size={16} />
          </button>
        </DialogHeader>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          data-form="cbb-tag-action"
          style={{
            padding: 18,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {/* Target Materials Selection */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: DRAFT_EBOM_TOKENS.textSecondary }}>
              待认领物料（已选 {selectedCodes.size} / {items.length}）
            </div>
            <div style={{ border: NEUTRAL_BORDER, borderRadius: 8, maxHeight: 168, overflowY: 'auto' }}>
              <WorkbenchDataTable<CbbTagCandidateItem>
                label="待认领物料"
                rows={items}
                rowKey={(item) => item.sapCode}
                selected={(item) => selectedCodes.has(item.sapCode)}
                columns={candidateColumns}
                pagination={null}
                empty="暂无待认领物料"
              />
            </div>
          </div>

          {/* Reuse Grade Segmented Selector */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: DRAFT_EBOM_TOKENS.textSecondary }}>
              目标复用等级
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {CBB_REUSE_GRADES.map((grade) => {
                const active = reuseGrade === grade;
                return (
                  <button
                    key={grade}
                    type="button"
                    data-reuse-grade-option={grade}
                    onClick={() => setReuseGrade(grade)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      border: active
                        ? `1px solid ${DRAFT_EBOM_TOKENS.brand}`
                        : NEUTRAL_BORDER,
                      borderRadius: 8,
                      background: active
                        ? DRAFT_EBOM_TOKENS.surfaceActive
                        : DRAFT_EBOM_TOKENS.surface,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontWeight: 600,
                        fontSize: 13,
                        color: active ? DRAFT_EBOM_TOKENS.brand : DRAFT_EBOM_TOKENS.textPrimary,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          background: GRADE_DOT_COLOR[grade],
                        }}
                      />
                      {grade}
                    </span>
                    <span style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary }}>
                      {GRADE_DESCRIPTIONS[grade]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Owner & Linked Platforms */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary }}>
                责任角色 / 工程师（可选）
              </span>
              <input
                aria-label="责任角色"
                placeholder="如：硬件工程师 / 结构负责人"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary }}>
                适用产品平台（逗号分隔）
              </span>
              <input
                aria-label="适用产品平台"
                placeholder="如：DEMO5110, DEMO5113"
                value={platformsText}
                onChange={(e) => setPlatformsText(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary }}>
              CBB 复用备注（写入审计与版本履历）
            </span>
            <Textarea
              aria-label="CBB 复用备注"
              rows={2}
              placeholder="说明适用场景、替代建议或平台评审结论"
              value={cbbNote}
              onChange={(e) => setCbbNote(e.target.value)}
              style={{ ...TEXTAREA_STYLE, fontFamily: 'inherit', fontSize: 13 }}
            />
          </label>

          {errorMsg ? (
            <div
              role="alert"
              style={{
                padding: '8px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 7,
                background: DRAFT_EBOM_TOKENS.dangerBg,
                color: DRAFT_EBOM_TOKENS.danger,
                fontSize: 12,
              }}
            >
              {errorMsg}
            </div>
          ) : null}

          {successMsg ? (
            <div
              data-cbb-success="true"
              style={{
                padding: '8px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 7,
                background: DRAFT_EBOM_TOKENS.successBg,
                color: DRAFT_EBOM_TOKENS.success,
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Check size={14} />
              <span>{successMsg}</span>
            </div>
          ) : null}

          {exportedPayload ? (
            <div
              data-cbb-export-summary="true"
              style={{
                padding: '8px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 7,
                background: DRAFT_EBOM_TOKENS.surfaceMuted,
                fontSize: 12,
                color: DRAFT_EBOM_TOKENS.textSecondary,
              }}
            >
              已生成标准规划清单（{exportedPayload.schema}）：共 {exportedPayload.totalCount} 项（CBB 复用{' '}
              {exportedPayload.summary.cbbReuseCount} / 优选标准件 {exportedPayload.summary.preferredCount}）
            </div>
          ) : null}

          <DialogFooter
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingTop: 10,
              borderTop: NEUTRAL_BORDER,
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              data-action="export-cbb-json"
              style={SECONDARY_BTN_STYLE}
              disabled={exporting || busy}
              onClick={() => void handleExportCatalog()}
            >
              <Download size={14} />
              <span>{exporting ? '导出中...' : '导出标准 CBB 清单 JSON'}</span>
            </button>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={SECONDARY_BTN_STYLE} onClick={onClose} disabled={busy}>
                关闭
              </button>
              <button
                type="submit"
                data-action="submit-cbb-tag"
                style={PRIMARY_BTN_STYLE}
                disabled={busy || selectedCodes.size === 0}
              >
                {busy ? '回标中...' : selectedCodes.size > 1 ? `批量认领并回标 (${selectedCodes.size})` : '一键认领并回标'}
              </button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

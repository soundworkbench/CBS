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
import React, { useLayoutEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Upload, X } from 'lucide-react';
import type {
  DraftBomCsvImportInput,
  DraftBomCsvImportResult,
} from '../../shared/draft-ebom/index';
import {
  DRAFT_EBOM_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './styles';

export interface DraftEbomCsvModalProps {
  open: boolean;
  draftBomId: number;
  draftCode: string;
  expectedLockVersion?: number;
  onClose: () => void;
  onImportCsv: (input: DraftBomCsvImportInput) => Promise<DraftBomCsvImportResult>;
  onApplied?: (result: DraftBomCsvImportResult) => void;
}

const SAMPLE_CSV = [
  'Item,Parent,SAP,TempCode,Name,Spec,Qty,Unit,RefDes,Category,Notes',
  '0010,,7003001136,,主控 PCBA 组件,4层沉金 FR4,1,PCS,,PCBA,核心主板',
  '0020,0010,7004002136,,贴片电阻 10k 0603,1% 1/10W,2,PCS,"R1,R2",器件,上拉电阻',
  '0030,0010,,TMP-MIC-01,新选型 MEMS 传感器,信噪比 68dB,6,PCS,"C10-C15",器件,待建 SAP 料号',
].join('\n');

const DIFF_LABELS: Record<'add' | 'update' | 'unchanged', string> = {
  add: '新增',
  update: '更新',
  unchanged: '无变更',
};

export function DraftEbomCsvModal({
  open,
  draftBomId,
  draftCode,
  expectedLockVersion,
  onClose,
  onImportCsv,
  onApplied,
}: DraftEbomCsvModalProps) {
  const [csvText, setCsvText] = useState('');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [preview, setPreview] = useState<DraftBomCsvImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  type CsvPreviewRow = DraftBomCsvImportResult['rows'][number];
  const previewColumns = useMemo<readonly WorkbenchColumn<CsvPreviewRow>[]>(() => [
    {
      key: 'itemNo',
      header: '序号',
      cell: (r) => r.itemNo,
    },
    {
      key: 'sapCode',
      header: '料号 / 状态',
      cell: (r) =>
        r.matchStatus === 'matched_sap' ? (
          <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.sapCode}</span>
        ) : (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: DRAFT_EBOM_TOKENS.textPrimary,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: DRAFT_EBOM_TOKENS.amber,
              }}
            />
            <span>{r.tempPartCode || '未建 SAP 料号'}</span>
          </span>
        ),
    },
    {
      key: 'partName',
      header: '物料名称',
      cell: (r) => r.partName,
    },
    {
      key: 'qty',
      header: '用量',
      align: 'right',
      cell: (r) => (
        <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {r.qty} {r.unit}
        </span>
      ),
    },
    {
      key: 'refDes',
      header: '位号 (RefDes)',
      cell: (r) => (
        <>
          <div style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.refDes || '-'}</div>
          {r.refDesWarning ? (
            <div style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.amber }}>
              {r.refDesWarning}
            </div>
          ) : null}
        </>
      ),
    },
    {
      key: 'diffAction',
      header: '差异',
      cell: (r) => DIFF_LABELS[r.diffAction],
    },
  ], []);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(typeof reader.result === 'string' ? reader.result : '');
      setPreview(null);
      setErrorMsg(null);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleDryRun = async () => {
    if (!csvText.trim()) {
      setErrorMsg('请先粘贴或选择 CAD/ECAD 导出的 CSV BOM 内容');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await onImportCsv({
        draftBomId,
        csvText,
        dryRun: true,
        replaceExisting,
      });
      setPreview(res);
    } catch (err: any) {
      setErrorMsg(errorText(err, 'CSV 解析预览失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!csvText.trim()) {
      setErrorMsg('CSV 内容为空，无法落库');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await onImportCsv({
        draftBomId,
        csvText,
        dryRun: false,
        replaceExisting,
        expectedLockVersion,
      });
      setPreview(res);
      onApplied?.(res);
      onClose();
    } catch (err: any) {
      setErrorMsg(errorText(err, 'CSV 落库失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        aria-label="导入 CAD/ECAD CSV 落库"
        showCloseButton={false}
        data-draft-ebom-modal="csv-import"
        style={{
          maxWidth: 'min(760px, 96vw)',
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
            <FileSpreadsheet size={16} color={DRAFT_EBOM_TOKENS.brand} />
            <div>
              <DialogTitle style={{ fontSize: 15, fontWeight: 600, color: DRAFT_EBOM_TOKENS.textPrimary, margin: 0 }}>
                导入 CAD/ECAD CSV 落库
              </DialogTitle>
              <DialogDescription style={{ fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary, margin: 0 }}>
                目标草稿 BOM：{draftCode}（仅写入草稿表，绝不修改 SAP 正式 BOM）
              </DialogDescription>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭导入弹窗"
            disabled={busy}
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: DRAFT_EBOM_TOKENS.textSecondary,
              cursor: busy ? 'not-allowed' : 'pointer',
              padding: 4,
            }}
          >
            <X size={16} />
          </button>
        </DialogHeader>

        <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <label
              style={{
                ...SECONDARY_BTN_STYLE,
                cursor: 'pointer',
              }}
            >
              <Upload size={14} />
              <span>选择 CSV 文件</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
            </label>
            <button
              type="button"
              style={SECONDARY_BTN_STYLE}
              onClick={() => {
                setCsvText(SAMPLE_CSV);
                setPreview(null);
                setErrorMsg(null);
              }}
            >
              填入示例 CSV
            </button>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: DRAFT_EBOM_TOKENS.textSecondary,
                cursor: 'pointer',
              }}
            >
              <Checkbox
                checked={replaceExisting}
                onCheckedChange={(next) => {
                  setReplaceExisting(next === true);
                  setPreview(null);
                }}
              />
              <span>覆盖当前草稿全部明细行</span>
            </label>
          </div>

          <Textarea
            aria-label="CSV BOM 文本"
            rows={7}
            placeholder="粘贴 OrCAD / Altium / SolidWorks 导出的 CSV（支持 Item,Parent,SAP,TempCode,Name,Spec,Qty,Unit,RefDes,Category,Notes）"
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setPreview(null);
            }}
            style={TEXTAREA_STYLE}
          />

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

          {preview ? (
            <div
              data-csv-preview-panel="true"
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>
                <span style={{ padding: '3px 10px', border: NEUTRAL_BORDER, borderRadius: 999 }}>
                  解析 {preview.totalParsed} 行
                </span>
                <span style={{ padding: '3px 10px', border: NEUTRAL_BORDER, borderRadius: 999 }}>
                  已匹配 SAP：{preview.matchedSapCount}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '3px 10px',
                    border: NEUTRAL_BORDER,
                    borderRadius: 999,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      background: DRAFT_EBOM_TOKENS.amber,
                    }}
                  />
                  未入 SAP 新料：{preview.newPartCount}
                </span>
                <span style={{ padding: '3px 10px', border: NEUTRAL_BORDER, borderRadius: 999 }}>
                  新增 {preview.addedCount} / 更新 {preview.updatedCount}
                </span>
                {preview.refDesWarningCount > 0 ? (
                  <span
                    style={{
                      padding: '3px 10px',
                      border: NEUTRAL_BORDER,
                      borderRadius: 999,
                      color: DRAFT_EBOM_TOKENS.amber,
                    }}
                  >
                    位号告警：{preview.refDesWarningCount}
                  </span>
                ) : null}
                {preview.formulaSanitizedCount > 0 ? (
                  <span
                    style={{
                      padding: '3px 10px',
                      border: NEUTRAL_BORDER,
                      borderRadius: 999,
                      color: DRAFT_EBOM_TOKENS.textSecondary,
                    }}
                  >
                    公式注入已消毒：{preview.formulaSanitizedCount}
                  </span>
                ) : null}
              </div>

              <div style={{ border: NEUTRAL_BORDER, borderRadius: 8, overflowX: 'auto', maxHeight: 240 }}>
                <WorkbenchDataTable<CsvPreviewRow>
                  label="CSV 导入差异预览"
                  rows={preview.rows}
                  rowKey={(r) => `${r.lineNo}-${r.itemNo}`}
                  columns={previewColumns}
                  pagination={null}
                  empty="暂无解析明细行"
                  stickyHeader
                />
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 18px',
            borderTop: NEUTRAL_BORDER,
            background: DRAFT_EBOM_TOKENS.surfaceMuted,
          }}
        >
          <button type="button" style={SECONDARY_BTN_STYLE} onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            data-csv-action="dry-run"
            style={SECONDARY_BTN_STYLE}
            onClick={handleDryRun}
            disabled={busy}
          >
            {busy ? '解析中...' : '差异预览'}
          </button>
          <button
            type="button"
            data-csv-action="apply"
            style={PRIMARY_BTN_STYLE}
            onClick={handleApply}
            disabled={busy}
          >
            {busy ? '落库中...' : '确认落库'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

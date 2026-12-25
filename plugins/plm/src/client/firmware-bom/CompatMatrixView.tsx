import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  FIRMWARE_KIND_LABELS,
  HW_FW_COMPAT_STATUS_LABELS,
  HW_FW_COMPAT_STATUSES,
  type FirmwareReleaseRecord,
  type HwFwCompatUpsertInput,
  type ProductSoftwareBomEntry,
  type ProductSoftwareBomResponse,
} from '../../shared/firmware-bom/index';
import { CompatUpsertForm } from './CompatUpsertForm';
import {
  BORDER_SUBTLE,
  BTN_DANGER_SUBTLE_STYLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  COMPAT_DOT_COLOR,
  INPUT_STYLE,
  shortSha256,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './firmwareBomStyles';

export interface CompatMatrixViewProps {
  productSapCode: string;
  availableProductCodes: string[];
  bom: ProductSoftwareBomResponse | null;
  firmwares: FirmwareReleaseRecord[];
  loading: boolean;
  saving: boolean;
  errorMessage: string | null;
  copiedHash: string | null;
  onProductCodeChange: (code: string) => void;
  onQueryProduct: (code: string) => void;
  onCopySha256: (hash: string) => void;
  onUpsertCompat: (input: HwFwCompatUpsertInput) => Promise<void>;
  onDeleteCompat: (compatId: number, lockVersion: number) => Promise<void>;
}

const LIST_ONLY_MODES = ['list'] as const;
const getCompatRowId = (entry: ProductSoftwareBomEntry) => String(entry.compat_id);

interface CompatBoardGridProps {
  boardLabel: string;
  entries: readonly ProductSoftwareBomEntry[];
  saving: boolean;
  copiedHash: string | null;
  onCopySha256: (hash: string) => void;
  onDeleteCompat: (compatId: number, lockVersion: number) => Promise<void>;
}

const CompatBoardGrid = React.memo(function CompatBoardGrid({
  boardLabel, entries, saving, copiedHash, onCopySha256, onDeleteCompat,
}: CompatBoardGridProps) {
  const handlersRef = useRef({ onCopySha256, onDeleteCompat });
  handlersRef.current = { onCopySha256, onDeleteCompat };

  const items = useMemo(() => entries, [entries]);

  const columns = useMemo<readonly CollectionColumnOption<ProductSoftwareBomEntry>[]>(
    () => [
      {
        key: 'compat_status',
        label: '配套状态',
        width: 136,
        minWidth: 118,
        filter: true,
        filterValueGetter: (entry) => HW_FW_COMPAT_STATUS_LABELS[entry.compat_status],
        render: (entry) => {
          const isBlocked = entry.compat_status === 'blocked_incompatible';
          return (
            <span
              data-testid={`compat-row-${entry.compat_id}`}
              data-compat-status={entry.compat_status}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500,
                whiteSpace: 'nowrap', color: isBlocked ? 'var(--cs-danger-fg)' : TEXT_PRIMARY,
              }}
            >
              <StatusDot color={COMPAT_DOT_COLOR[entry.compat_status]} />
              {HW_FW_COMPAT_STATUS_LABELS[entry.compat_status]}
            </span>
          );
        },
      },
      {
        key: 'firmware_code',
        label: '固件编码与版本',
        primary: true,
        minWidth: 196,
        filter: true,
        filterValueGetter: (entry) =>
          `${entry.firmware.firmware_code} ${entry.firmware.version} ${entry.firmware.target_mcu}`,
        render: (entry) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontWeight: 600, fontSize: 13, color: TEXT_PRIMARY }}>
              {entry.firmware.firmware_code}{' '}
              <span style={{ fontWeight: 500, color: TEXT_SECONDARY }}>{entry.firmware.version}</span>
            </div>
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>
              {FIRMWARE_KIND_LABELS[entry.firmware.firmware_kind]} · {entry.firmware.target_mcu}
            </div>
          </div>
        ),
      },
      {
        key: 'min_bootloader_ver',
        label: '最低 Bootloader',
        width: 136,
        minWidth: 112,
        render: (entry) => <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>{entry.min_bootloader_ver || '—'}</span>,
      },
      {
        key: 'test_report_ref',
        label: '验证报告',
        width: 136,
        minWidth: 112,
        filter: true,
        filterValueGetter: (entry) => entry.test_report_ref || '',
        render: (entry) => <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>{entry.test_report_ref || '—'}</span>,
      },
      {
        key: 'sha256',
        label: 'SHA-256',
        width: 144,
        minWidth: 128,
        render: (entry) => (
          <button
            type="button"
            onClick={() => handlersRef.current.onCopySha256(entry.firmware.sha256)}
            title={entry.firmware.sha256}
            style={{
              ...BTN_SECONDARY_STYLE, padding: '3px 8px', fontSize: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            {shortSha256(entry.firmware.sha256)}
            {copiedHash === entry.firmware.sha256 ? <Check size={12} /> : <Copy size={12} />}
          </button>
        ),
      },
      {
        key: 'notes',
        label: '备注',
        minWidth: 168,
        filter: true,
        filterValueGetter: (entry) => entry.notes || '',
        render: (entry) => <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>{entry.notes || '—'}</span>,
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 76,
        minWidth: 68,
        render: (entry) => (
          <button
            type="button"
            aria-label={`删除配套 ${entry.compat_id}`}
            style={{ ...BTN_DANGER_SUBTLE_STYLE, padding: '4px 8px' }}
            disabled={saving}
            onClick={() => void handlersRef.current.onDeleteCompat(entry.compat_id, entry.lock_version)}
          >
            <Trash2 size={12} />
          </button>
        ),
      },
    ],
    [copiedHash, saving],
  );

  return (
    <CollectionView<ProductSoftwareBomEntry>
      label={boardLabel}
      manual
      items={items}
      getItemId={getCompatRowId}
      totalCount={items.length}
      columns={columns}
      modes={LIST_ONLY_MODES}
      defaultDisplayMode="list"
      tableEngine="grid"
      density="compact"
      searchable={false}
      emptyTitle="该板卡暂无配套固件记录"
    />
  );
});

export function CompatMatrixView({
  productSapCode,
  availableProductCodes,
  bom,
  firmwares,
  loading,
  saving,
  errorMessage,
  copiedHash,
  onProductCodeChange,
  onQueryProduct,
  onCopySha256,
  onUpsertCompat,
  onDeleteCompat,
}: CompatMatrixViewProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const [formOpen, setFormOpen] = useState(false);

  const handleSaveCompat = async (input: HwFwCompatUpsertInput) => {
    await onUpsertCompat(input);
    setFormOpen(false);
  };

  const boardGroups = useMemo(
    () =>
      (bom?.boards ?? []).map((board) => ({
        board,
        key: `${board.hw_board_sap_code}-${board.hw_rev}`,
        entries: [
          ...board.default_ship_entries,
          ...board.verified_entries,
          ...board.blocked_entries,
        ],
      })),
    [bom],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="compat-matrix-view">
      <div style={{ ...CARD_STYLE, padding: 12 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: 1 }}>
            <input
              aria-label="整机 FERT 料号"
              data-testid="product-sap-input"
              style={{ ...INPUT_STYLE, width: 220 }}
              placeholder="输入整机 FERT 料号，如 7019991500"
              value={productSapCode}
              onChange={(e) => onProductCodeChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && productSapCode.trim()) {
                  e.preventDefault();
                  onQueryProduct(productSapCode.trim());
                }
              }}
            />
            {availableProductCodes.length > 0 && (
              <RdSelect
                aria-label="快速选择整机料号"
                data-testid="product-sap-select"
                style={{ ...INPUT_STYLE, width: 190 }}
                value={productSapCode}
                onValueChange={(nextValue) => {
                  onProductCodeChange(nextValue);
                  if (nextValue) onQueryProduct(nextValue);
                }}
                options={[
                  { value: '', label: '选择已配置整机...' },
                  ...availableProductCodes.map((code) => ({ value: code, label: code })),
                ]}
              />
            )}
            <button
              type="button"
              data-testid="query-product-bom-btn"
              style={BTN_PRIMARY_STYLE}
              disabled={loading || !productSapCode.trim()}
              onClick={() => onQueryProduct(productSapCode.trim())}
            >
              <Search size={13} />
              查询软硬配套清单
            </button>
            <button
              type="button"
              style={BTN_SECONDARY_STYLE}
              disabled={loading || !productSapCode.trim()}
              onClick={() => onQueryProduct(productSapCode.trim())}
            >
              <RefreshCw size={13} />
              刷新
            </button>
          </div>
          <button
            type="button"
            data-testid="open-compat-form-btn"
            style={BTN_SECONDARY_STYLE}
            onClick={() => setFormOpen((prev) => !prev)}
          >
            <Plus size={13} />
            新增配套映射
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: TEXT_SECONDARY }}>
          {HW_FW_COMPAT_STATUSES.map((status) => (
            <span key={status} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <StatusDot color={COMPAT_DOT_COLOR[status]} />
              {HW_FW_COMPAT_STATUS_LABELS[status]}
            </span>
          ))}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            border: '1px solid var(--border)',
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 12,
          }}
        >
          {errorMessage}
        </div>
      )}

      {formOpen && (
        <CompatUpsertForm
          defaultProductSapCode={productSapCode || availableProductCodes[0] || ''}
          firmwares={firmwares}
          saving={saving}
          onCancel={() => setFormOpen(false)}
          onSubmit={handleSaveCompat}
        />
      )}

      {bom && bom.alerts.length > 0 && (
        <div
          role="alert"
          data-testid="blocked-compat-alerts"
          style={{
            border: '1px solid var(--border)',
            borderRadius: 10,
            backgroundColor: 'var(--cs-danger-bg)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--cs-danger-fg)',
            }}
          >
            <AlertTriangle size={15} />
            产线烧录防呆拦截告警（{bom.alerts.length} 条）
          </div>
          {bom.alerts.map((alert) => (
            <div key={`${alert.code}-${alert.compat_id}`} style={{ fontSize: 12, color: 'var(--cs-danger-fg)' }}>
              • {alert.message}
            </div>
          ))}
        </div>
      )}

      {bom && bom.product_part && (
        <div
          data-testid="product-part-summary"
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 10,
            backgroundColor: SURFACE_MUTED,
            padding: '8px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            fontSize: 12,
            color: TEXT_SECONDARY,
          }}
        >
          <span style={{ fontWeight: 600, color: TEXT_PRIMARY }}>
            {bom.product_part.sap_code} · {bom.product_part.part_name}
          </span>
          {bom.product_part.product_type && <span>类型：{bom.product_part.product_type}</span>}
          {bom.product_part.part_rev && <span>版本：{bom.product_part.part_rev}</span>}
          {bom.product_part.part_lifecycle && <span>状态：{bom.product_part.part_lifecycle}</span>}
        </div>
      )}

      {bom && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
          {[
            { label: '配套板卡版本数', value: bom.summary.total_boards, color: TEXT_PRIMARY },
            { label: '出厂默认固件', value: bom.summary.default_ship_count, color: 'var(--cs-success-fg)' },
            { label: '已验证兼容', value: bom.summary.verified_count, color: 'var(--primary)' },
            { label: '禁止不兼容拦截', value: bom.summary.blocked_count, color: 'var(--cs-danger-fg)' },
          ].map((stat) => (
            <div
              key={stat.label}
              style={{
                border: BORDER_SUBTLE,
                borderRadius: 10,
                backgroundColor: SURFACE_BASE,
                padding: '10px 12px',
              }}
            >
              <div style={{ fontSize: 12, color: TEXT_MUTED }}>{stat.label}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: stat.color, marginTop: 2 }}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {!bom || bom.boards.length === 0 ? (
        <div
          style={{
            ...CARD_STYLE,
            alignItems: 'center',
            padding: 28,
            color: TEXT_MUTED,
            fontSize: 13,
          }}
        >
          {loading
            ? '正在加载整机软硬配套软件 BOM...'
            : '暂无该整机料号的软硬配套记录，可输入 FERT 料号查询或点击「新增配套映射」配置'}
        </div>
      ) : (
        boardGroups.map(({ board, key, entries }) => (
          <div
            key={key}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div
              style={{
                padding: '8px 12px',
                backgroundColor: SURFACE_MUTED,
                border: BORDER_SUBTLE,
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: TEXT_PRIMARY }}>
                  PCBA {board.hw_board_sap_code}
                  {board.board_part?.part_name ? ` · ${board.board_part.part_name}` : ''}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    padding: '2px 7px',
                    borderRadius: 999,
                    border: BORDER_SUBTLE,
                    backgroundColor: SURFACE_BASE,
                    color: TEXT_SECONDARY,
                  }}
                >
                  硬件版本 {board.hw_rev}
                </span>
                {(board.board_part?.sap_deletion_flag ||
                  board.board_part?.part_lifecycle === '已停用' ||
                  board.board_part?.part_lifecycle === '已停用/冻结') && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--cs-warning-fg)',
                    }}
                  >
                    <StatusDot color="var(--cs-warning-fg)" />
                    料号已停用/冻结
                  </span>
                )}
              </div>
              {board.has_blocked_warning && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--cs-danger-fg)',
                  }}
                >
                  <StatusDot color="var(--cs-danger-fg)" />
                  含禁止刷写组合
                </span>
              )}
            </div>
            <CompatBoardGrid
              boardLabel={`PCBA ${board.hw_board_sap_code} 配套矩阵`}
              entries={entries}
              saving={saving}
              copiedHash={copiedHash}
              onCopySha256={onCopySha256}
              onDeleteCompat={onDeleteCompat}
            />
          </div>
        ))
      )}
    </div>
  );
}

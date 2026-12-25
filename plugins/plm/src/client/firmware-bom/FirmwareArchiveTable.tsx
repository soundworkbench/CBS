import {
  CollectionView,
  DetailDrawer,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, Edit3, Lock, ShieldCheck } from 'lucide-react';
import {
  FIRMWARE_KIND_LABELS,
  FIRMWARE_LIFECYCLE_LABELS,
  formatFileSizeBytes,
  type FirmwareLifecycleState,
  type FirmwareReleaseRecord,
} from '../../shared/firmware-bom/index';
import {
  BTN_DANGER_SUBTLE_STYLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  formatShortDate,
  LIFECYCLE_DOT_COLOR,
  shortSha256,
  StatusDot,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './firmwareBomStyles';

const LIST_ONLY_MODES = ['list'] as const;
const getFirmwareRowId = (fw: FirmwareReleaseRecord) => String(fw.id);

export interface FirmwareArchiveTableProps {
  firmwares: FirmwareReleaseRecord[];
  loading: boolean;
  copiedHash: string | null;
  onCopySha256: (hash: string) => void;
  onEdit: (fw: FirmwareReleaseRecord) => void;
  onTransition: (fw: FirmwareReleaseRecord, target: FirmwareLifecycleState) => void;
}

export function FirmwareArchiveTable({
  firmwares,
  loading,
  copiedHash,
  onCopySha256,
  onEdit,
  onTransition,
}: FirmwareArchiveTableProps) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const handlersRef = useRef({ onCopySha256, onEdit, onTransition });
  handlersRef.current = { onCopySha256, onEdit, onTransition };

  const items = useMemo(() => firmwares, [firmwares]);
  const selected = useMemo(
    () => firmwares.find((item) => item.id === selectedId) ?? null,
    [firmwares, selectedId],
  );
  const showRelease = useMemo(
    () => firmwares.some((item) => item.released_at || item.released_by_name?.trim()),
    [firmwares],
  );

  const handleActiveIdChange = useCallback((id: string | null) => {
    setSelectedId(id != null ? Number(id) : null);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<FirmwareReleaseRecord>[]>(() => {
    const base: CollectionColumnOption<FirmwareReleaseRecord>[] = [
      {
        key: 'firmware_code',
        label: '固件编码与版本',
        primary: true,
        width: 196,
        minWidth: 164,
        filter: true,
        filterValueGetter: (fw) => `${fw.firmware_code} ${fw.version}`,
        render: (fw) => (
          <div data-testid={`firmware-row-${fw.id}`} style={{ textAlign: 'left', lineHeight: 1.35 }}>
            <div style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600, color: TEXT_PRIMARY }}>
              {fw.firmware_code}
            </div>
            <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{fw.version}</div>
          </div>
        ),
      },
      {
        key: 'target_mcu',
        label: '类型 / 目标芯片',
        width: 156,
        minWidth: 132,
        filter: true,
        filterValueGetter: (fw) => `${FIRMWARE_KIND_LABELS[fw.firmware_kind]} ${fw.target_mcu}`,
        render: (fw) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>
              {FIRMWARE_KIND_LABELS[fw.firmware_kind]}
            </div>
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>{fw.target_mcu}</div>
          </div>
        ),
      },
      {
        key: 'file_name',
        label: '受控镜像文件',
        minWidth: 196,
        filter: true,
        render: (fw) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>{fw.file_name}</div>
            <div style={{ fontSize: 12, color: TEXT_MUTED, fontVariantNumeric: 'tabular-nums' }}>
              {formatFileSizeBytes(fw.file_size_bytes)}
              {fw.vault_file_id ? ` · Vault #${fw.vault_file_id}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'sha256',
        label: 'SHA-256 摘要',
        width: 148,
        minWidth: 132,
        render: (fw) => (
          <div onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              data-testid={`copy-sha256-${fw.id}`}
              title={fw.sha256}
              onClick={() => handlersRef.current.onCopySha256(fw.sha256)}
              style={{
                ...BTN_SECONDARY_STYLE,
                padding: '3px 8px',
                fontSize: 12,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              {shortSha256(fw.sha256)}
              {copiedHash === fw.sha256 ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </div>
        ),
      },
      {
        key: 'lifecycle_state',
        label: '受控状态',
        width: 116,
        minWidth: 100,
        filter: true,
        filterValueGetter: (fw) => FIRMWARE_LIFECYCLE_LABELS[fw.lifecycle_state],
        render: (fw) => (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              fontWeight: 500,
              whiteSpace: 'nowrap',
            }}
          >
            <StatusDot color={LIFECYCLE_DOT_COLOR[fw.lifecycle_state]} />
            {FIRMWARE_LIFECYCLE_LABELS[fw.lifecycle_state]}
          </span>
        ),
      },
    ];

    if (showRelease) {
      base.push({
        key: 'released_at',
        label: '发布信息',
        width: 136,
        minWidth: 116,
        render: (fw) => (
          <div style={{ fontSize: 12, color: TEXT_MUTED, lineHeight: 1.35 }}>
            <div>{fw.released_by_name}</div>
            <div style={{ fontVariantNumeric: 'tabular-nums' }}>{formatShortDate(fw.released_at)}</div>
          </div>
        ),
      });
    }

    base.push({
      key: 'actions',
      label: '操作',
      align: 'right',
      width: 184,
      minWidth: 160,
      render: (fw) => {
        const isLocked =
          fw.lifecycle_state === 'released' || fw.lifecycle_state === 'obsolete';
        return (
          <div
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
            onClick={(event) => event.stopPropagation()}
          >
            {!isLocked && (
              <button
                type="button"
                data-testid={`edit-fw-${fw.id}`}
                style={{ ...BTN_SECONDARY_STYLE, padding: '4px 8px' }}
                onClick={() => {
                  setSelectedId(null);
                  handlersRef.current.onEdit(fw);
                }}
              >
                <Edit3 size={12} />
                编辑
              </button>
            )}
            {fw.lifecycle_state === 'draft' && (
              <button
                type="button"
                data-testid={`promote-testing-${fw.id}`}
                style={{ ...BTN_PRIMARY_STYLE, padding: '4px 9px' }}
                onClick={() => handlersRef.current.onTransition(fw, 'testing')}
              >
                提交测试
                <ArrowRight size={12} />
              </button>
            )}
            {fw.lifecycle_state === 'testing' && (
              <button
                type="button"
                data-testid={`promote-released-${fw.id}`}
                style={{ ...BTN_PRIMARY_STYLE, padding: '4px 9px' }}
                onClick={() => handlersRef.current.onTransition(fw, 'released')}
              >
                <ShieldCheck size={12} />
                正式发布
              </button>
            )}
            {fw.lifecycle_state === 'released' && (
              <button
                type="button"
                data-testid={`promote-obsolete-${fw.id}`}
                style={{ ...BTN_DANGER_SUBTLE_STYLE, padding: '4px 9px' }}
                onClick={() => handlersRef.current.onTransition(fw, 'obsolete')}
              >
                废止
              </button>
            )}
            {fw.lifecycle_state === 'obsolete' && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 12,
                  color: TEXT_MUTED,
                }}
              >
                <Lock size={12} />
                已锁定
              </span>
            )}
          </div>
        );
      },
    });

    return base;
  }, [showRelease, copiedHash]);

  return (
    <>
      <CollectionView<FirmwareReleaseRecord>
        label="固件版本归档库"
        manual
        items={items}
        getItemId={getFirmwareRowId}
        totalCount={items.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        searchable={false}
        loading={loading}
        loadingMessage="正在加载嵌入式固件归档库..."
        emptyTitle="暂无符合条件的固件归档"
        activeId={selectedId != null ? String(selectedId) : null}
        onActiveIdChange={handleActiveIdChange}
      />
      {selected && (
        <DetailDrawer
          open
          onOpenChange={(next) => {
            if (!next) setSelectedId(null);
          }}
          recordKey={`firmware_code-${selected.id}`}
          title={`${selected.firmware_code} · ${selected.version}`}
          description={`固件归档 · ${FIRMWARE_LIFECYCLE_LABELS[selected.lifecycle_state]}`}
          size="sm"
          nonModal
          footer={<span className="cs-node-meta">创建人 · {selected.created_by_name} · 更新于 {formatShortDate(selected.updated_at)}</span>}
        >
          <dl style={{ margin: 0, overflowWrap: 'anywhere' }}>
            {[
              ['固件类型', FIRMWARE_KIND_LABELS[selected.firmware_kind]],
              ['目标芯片', selected.target_mcu],
              ['受控镜像文件', selected.file_name],
              ['文件大小', formatFileSizeBytes(selected.file_size_bytes)],
              ['电子仓文件', selected.vault_file_id ? `#${selected.vault_file_id}` : null],
              ['SHA-256 摘要', selected.sha256],
              ['发布人', selected.released_by_name],
              ['发布时间', selected.released_at && formatShortDate(selected.released_at)],
              ['发布说明', selected.release_notes],
            ].map(([label, value]) => value ? (
              <div key={label} className="cs-node-row">
                <dt className="cs-node-meta">{label}</dt>
                <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{value}</dd>
              </div>
            ) : null)}
          </dl>
        </DetailDrawer>
      )}
    </>
  );
}

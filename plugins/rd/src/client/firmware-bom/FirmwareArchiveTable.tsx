import React from 'react';
import { ArrowRight, Check, Copy, Edit3, Lock, ShieldCheck } from 'lucide-react';
import {
  FIRMWARE_KIND_LABELS,
  FIRMWARE_LIFECYCLE_LABELS,
  formatFileSizeBytes,
  type FirmwareLifecycleState,
  type FirmwareReleaseRecord,
} from '../../shared/firmware-bom/index';
import {
  BORDER_SUBTLE,
  BTN_DANGER_SUBTLE_STYLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatShortDate,
  LIFECYCLE_DOT_COLOR,
  shortSha256,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './firmwareBomStyles';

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
  return (
    <div style={{ ...CARD_STYLE, padding: 0, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ fontSize: 11, color: TEXT_MUTED, backgroundColor: SURFACE_MUTED }}>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>固件编码与版本</th>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>类型 / 目标芯片</th>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>受控镜像文件</th>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>SHA-256 摘要</th>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>受控状态</th>
              <th style={{ padding: '9px 12px', fontWeight: 500 }}>发布信息</th>
              <th style={{ padding: '9px 12px', fontWeight: 500, textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {firmwares.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  style={{ padding: 28, textAlign: 'center', fontSize: 13, color: TEXT_MUTED }}
                >
                  {loading ? '正在加载嵌入式固件归档库...' : '暂无符合条件的固件归档'}
                </td>
              </tr>
            ) : (
              firmwares.map((fw) => {
                const isLocked =
                  fw.lifecycle_state === 'released' || fw.lifecycle_state === 'obsolete';
                return (
                  <tr
                    key={fw.id}
                    data-testid={`firmware-row-${fw.id}`}
                    style={{ borderTop: BORDER_SUBTLE, backgroundColor: SURFACE_BASE }}
                  >
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: TEXT_PRIMARY }}>
                        {fw.firmware_code}
                      </div>
                      <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{fw.version}</div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                        {FIRMWARE_KIND_LABELS[fw.firmware_kind]}
                      </div>
                      <div style={{ fontSize: 11, color: TEXT_MUTED }}>{fw.target_mcu}</div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>{fw.file_name}</div>
                      <div style={{ fontSize: 11, color: TEXT_MUTED }}>
                        {formatFileSizeBytes(fw.file_size_bytes)}
                        {fw.vault_file_id ? ` · Vault #${fw.vault_file_id}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <button
                        type="button"
                        data-testid={`copy-sha256-${fw.id}`}
                        title={fw.sha256}
                        onClick={() => onCopySha256(fw.sha256)}
                        style={{
                          ...BTN_SECONDARY_STYLE,
                          padding: '3px 8px',
                          fontSize: 11,
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        }}
                      >
                        {shortSha256(fw.sha256)}
                        {copiedHash === fw.sha256 ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                    </td>
                    <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                          fontWeight: 500,
                        }}
                      >
                        <StatusDot color={LIFECYCLE_DOT_COLOR[fw.lifecycle_state]} />
                        {FIRMWARE_LIFECYCLE_LABELS[fw.lifecycle_state]}
                      </span>
                    </td>
                    <td style={{ padding: '9px 12px', fontSize: 11, color: TEXT_MUTED }}>
                      <div>{fw.released_by_name || fw.created_by_name}</div>
                      <div>{formatShortDate(fw.released_at || fw.updated_at)}</div>
                    </td>
                    <td style={{ padding: '9px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {!isLocked && (
                          <button
                            type="button"
                            data-testid={`edit-fw-${fw.id}`}
                            style={{ ...BTN_SECONDARY_STYLE, padding: '4px 8px' }}
                            onClick={() => onEdit(fw)}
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
                            onClick={() => onTransition(fw, 'testing')}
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
                            onClick={() => onTransition(fw, 'released')}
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
                            onClick={() => onTransition(fw, 'obsolete')}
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
                              fontSize: 11,
                              color: TEXT_MUTED,
                            }}
                          >
                            <Lock size={12} />
                            已锁定
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

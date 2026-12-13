import React from 'react';
import { AlertTriangle, BatteryCharging, Lock } from 'lucide-react';
import {
  hasLithiumBatteryFlag,
  SAP_FROZEN_LIFECYCLE,
  SAP_PROCUREMENT_TYPE_LABELS,
  type PartMasterEnrichedRecord,
} from '../../shared/part-master/index.js';
import {
  BORDER_SUBTLE,
  CARD_STYLE,
  StatusDot,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './partMasterShared.js';

export interface PartSapReadonlyCardProps {
  part: PartMasterEnrichedRecord;
  complianceTags?: readonly string[];
}

export function PartSapReadonlyCard({ part, complianceTags }: PartSapReadonlyCardProps) {
  const isLithium = hasLithiumBatteryFlag(
    part.custom_attr1,
    complianceTags ?? part.compliance_tags_json,
  );
  const procurementLabel = part.procurement_type
    ? SAP_PROCUREMENT_TYPE_LABELS[part.procurement_type.toUpperCase()] ?? part.procurement_type
    : '—';

  const sapRows: Array<{ label: string; value: string; mono?: boolean; danger?: boolean }> = [
    { label: '旧料号', value: part.product_old_id || '—', mono: true },
    { label: '货架码', value: part.material_shelf || '—', mono: true },
    { label: '扩展属性 1', value: part.custom_attr1 || '—' },
    { label: 'BOM 低层码', value: part.low_level_code || '—', mono: true },
    { label: '采购类型', value: procurementLabel },
    { label: '序列号配置', value: part.serial_profile || '未启用', mono: true },
    { label: '批次管理', value: part.batch_managed ? '已启用' : '未启用' },
    {
      label: '删除冻结标记',
      value: part.sap_deletion_flag ? SAP_FROZEN_LIFECYCLE : '正常在用',
      danger: part.sap_deletion_flag,
    },
  ];

  return (
    <section
      aria-label="SAP S/4HANA 只读扩展属性"
      data-part-sap-readonly="true"
      style={CARD_STYLE}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
            fontWeight: 600,
            color: TEXT_PRIMARY,
          }}
        >
          <Lock size={13} color={TEXT_MUTED} />
          <span>SAP S/4HANA 扩展属性</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {isLithium && (
            <span
              data-part-lithium-badge="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 8px',
                borderRadius: 999,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--cs-warning-bg)',
                color: 'var(--cs-warning-fg)',
                fontSize: 11,
                fontWeight: 500,
              }}
            >
              <StatusDot color="var(--cs-warning-fg)" />
              <BatteryCharging size={12} />
              带锂电池
            </span>
          )}
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              color: TEXT_MUTED,
              fontSize: 11,
            }}
          >
            SAP 只读同步
          </span>
        </div>
      </div>

      {part.sap_deletion_flag && (
        <div
          role="alert"
          data-part-deletion-alert="true"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 8,
            border: '1px solid var(--cs-border)',
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 12,
          }}
        >
          <StatusDot color="var(--cs-danger-fg)" />
          <AlertTriangle size={14} />
          <span>
            SAP 已标记删除冻结（当前生命周期：{part.lifecycle || SAP_FROZEN_LIFECYCLE}），新项目禁止选型引用
          </span>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '8px 14px',
        }}
      >
        {sapRows.map((item) => (
          <div
            key={item.label}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: 8,
              paddingBottom: 6,
              borderBottom: BORDER_SUBTLE,
              fontSize: 12,
            }}
          >
            <span style={{ color: TEXT_MUTED, flexShrink: 0 }}>{item.label}</span>
            <span
              style={{
                color: item.danger ? 'var(--cs-danger-fg)' : TEXT_PRIMARY,
                fontWeight: 500,
                fontFamily: item.mono ? 'ui-monospace, SFMono-Regular, monospace' : 'inherit',
                textAlign: 'right',
                wordBreak: 'break-word',
              }}
            >
              {item.value}
            </span>
          </div>
        ))}
      </div>

      {part.purchase_text && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            border: BORDER_SUBTLE,
            backgroundColor: SURFACE_MUTED,
            fontSize: 12,
            color: TEXT_SECONDARY,
            whiteSpace: 'pre-wrap',
          }}
        >
          <div style={{ fontSize: 11, color: TEXT_MUTED, marginBottom: 4 }}>SAP 采购长文本</div>
          {part.purchase_text}
        </div>
      )}
    </section>
  );
}

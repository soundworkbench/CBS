import { TabList } from '../ui/TabList';
import React from 'react';
import { deferPanel } from '../deferPanel';

const BomRollupPanel = deferPanel(() => import('../bom-rollup/index.js').then(m => m.BomRollupPanel));
const BomSubstitutePanel = deferPanel(() => import('../bom-substitute/index.js').then(m => m.BomSubstitutePanel));
const DraftEbomEditorView = deferPanel(() => import('../draft-ebom/index.js').then(m => m.DraftEbomEditorView));
const FirmwareBomPanel = deferPanel(() => import('../firmware-bom/index.js').then(m => m.FirmwareBomPanel));

export type PlmEbomSourceMode = 'sap' | 'draft' | 'substitutes' | 'firmware' | 'cost_rollup';

export const PLM_EBOM_MODE_OPTIONS: ReadonlyArray<{
  key: PlmEbomSourceMode;
  label: string;
  hint: string;
}> = [
  {
    key: 'sap',
    label: 'SAP正本',
    hint: '只读展开 SAP S/4HANA 多级正式 BOM（6 级穿透）',
  },
  {
    key: 'draft',
    label: '研发草稿',
    hint: 'NPI 研发阶段在线编排草稿 BOM、CAD/ECAD CSV 导入与基线冻结',
  },
  {
    key: 'substitutes',
    label: '替代料管理',
    hint: 'BOM 行级局部替代、防爆/安规关键件禁替硬护栏与拦截审计',
  },
  {
    key: 'firmware',
    label: '固件清单',
    hint: '受控固件版本归档（SHA-256 核验）与硬件板卡配套软件 BOM 矩阵',
  },
  {
    key: 'cost_rollup',
    label: '成本与风险',
    hint: '单机 BOM 目标成本卷算与单供 / 停产 / 防爆风险热力图（严禁暴露采购合同底价）',
  },
];

export interface PlmEbomModeBarProps {
  ebomSourceMode: PlmEbomSourceMode;
  onChangeMode: (mode: PlmEbomSourceMode) => void;
}

export function PlmEbomModeBar({ ebomSourceMode, onChangeMode }: PlmEbomModeBarProps) {
  return (
    <div
      data-plm-ebom-mode-bar="true"
      style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
    >
      <TabList
        className="sw-tabs"
        data-variant="pill"
        data-plm-ebom-mode-switch="true"
        aria-label="BOM 数据模式切换"
      >
        {PLM_EBOM_MODE_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            role="tab"
            aria-selected={ebomSourceMode === opt.key}
            data-plm-ebom-mode={opt.key}
            data-state={ebomSourceMode === opt.key ? 'active' : 'inactive'}
            onClick={() => onChangeMode(opt.key)}
          >
            {opt.label}
          </button>
        ))}
      </TabList>
    </div>
  );
}

export interface PlmEbomAuxPanelProps {
  ebomSourceMode: Exclude<PlmEbomSourceMode, 'sap'>;
  activeProductSap: string;
  onToast?: (msg: string) => void;
}

export function PlmEbomAuxPanel({
  ebomSourceMode,
  activeProductSap,
  onToast,
}: PlmEbomAuxPanelProps) {
  if (ebomSourceMode === 'draft') {
    return (
      <div data-plm-draft-ebom-mount="true">
        <DraftEbomEditorView />
      </div>
    );
  }
  if (ebomSourceMode === 'substitutes') {
    return (
      <div data-plm-bom-substitute-mount="true" style={{ padding: '4px 0' }}>
        <BomSubstitutePanel initialParentSapCode={activeProductSap} />
      </div>
    );
  }
  if (ebomSourceMode === 'cost_rollup') {
    return (
      <div data-plm-bom-rollup-mount="true" style={{ padding: '4px 0' }}>
        <BomRollupPanel initialProductSapCode={activeProductSap} />
      </div>
    );
  }
  return (
    <div data-plm-firmware-bom-mount="true" style={{ padding: '4px 0' }}>
      <FirmwareBomPanel initialProductSapCode={activeProductSap} onToast={onToast} />
    </div>
  );
}

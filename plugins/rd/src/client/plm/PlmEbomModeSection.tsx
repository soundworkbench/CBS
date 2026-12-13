import { TabList } from '../ui/TabList';
import React, { useLayoutEffect, useRef, useState } from 'react';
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = containerRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setRect({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [ebomSourceMode]);

  const activeMeta =
    PLM_EBOM_MODE_OPTIONS.find((opt) => opt.key === ebomSourceMode) ?? PLM_EBOM_MODE_OPTIONS[0]!;

  return (
    <div
      className="plm-bar plm-bar--subhead"
      data-plm-ebom-mode-bar="true"
      style={{ paddingBottom: 8 }}
    >
      <div className="plm-bar-left">
        <TabList
          className="cs-tabs-pill"
          ref={containerRef}
          data-plm-ebom-mode-switch="true"
          aria-label="EBOM 数据模式切换"
        >
          {rect.ready && (
            <i
              className="cs-tab-pill-thumb"
              aria-hidden="true"
              style={{
                transform: `translate3d(${rect.left}px, 0, 0) scaleX(${rect.width / 100})`,
              }}
            />
          )}
          {PLM_EBOM_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              role="tab"
              aria-selected={ebomSourceMode === opt.key}
              className="cs-tab-pill"
              data-plm-ebom-mode={opt.key}
              data-state={ebomSourceMode === opt.key ? 'active' : 'inactive'}
              onClick={() => onChangeMode(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </TabList>
      </div>
      <div className="plm-bar-right">
        <span className="plm-muted" style={{ fontSize: 12 }}>
          {activeMeta.hint}
        </span>
      </div>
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

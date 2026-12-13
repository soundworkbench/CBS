import { TabList } from '../ui/TabList';
import React from 'react';
import { deferPanel } from '../deferPanel';

const ParametricSearchPanel = deferPanel(() => import('../parametric-lib/index.js').then(m => m.ParametricSearchPanel));

export type PlmPartsSubMode = 'master' | 'parametric';

export interface PlmPartsSubBarProps {
  partsSubMode: PlmPartsSubMode;
  onChangeMode: (mode: PlmPartsSubMode) => void;
}

export function PlmPartsSubBar({ partsSubMode, onChangeMode }: PlmPartsSubBarProps) {
  return (
    <div
      className="plm-bar plm-bar--subhead"
      data-plm-parts-subbar="true"
      style={{ paddingBottom: 8 }}
    >
      <div className="plm-bar-left">
        <TabList className="cs-tabs-pill" aria-label="物料主数据子视图">
          <button
            type="button"
            role="tab"
            aria-selected={partsSubMode === 'master'}
            className="cs-tab-pill"
            data-plm-parts-mode="master"
            data-state={partsSubMode === 'master' ? 'active' : 'inactive'}
            onClick={() => onChangeMode('master')}
          >
            物料主数据
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={partsSubMode === 'parametric'}
            className="cs-tab-pill"
            data-plm-parts-mode="parametric"
            data-state={partsSubMode === 'parametric' ? 'active' : 'inactive'}
            onClick={() => onChangeMode('parametric')}
          >
            参数化选型
          </button>
        </TabList>
      </div>
      <div className="plm-bar-right">
        <span className="plm-muted" style={{ fontSize: 12 }}>
          {partsSubMode === 'parametric'
            ? 'IEC 61360 20 类器件分类参数化选型检索（SI 单位归一化范围筛选）'
            : 'SAP S/4HANA 物料主数据全量分页台账与工程属性增强'}
        </span>
      </div>
    </div>
  );
}

export interface PlmParametricSearchMountProps {
  onSelectPartSap?: (sap: string) => void;
}

export function PlmParametricSearchMount({ onSelectPartSap }: PlmParametricSearchMountProps) {
  return (
    <div style={{ padding: '12px 16px 20px' }} data-plm-parametric-search-panel="true">
      <ParametricSearchPanel
        onSelectPart={(hit) => {
          if (hit.sap_code) {
            onSelectPartSap?.(hit.sap_code);
          }
        }}
      />
    </div>
  );
}

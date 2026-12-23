import React from 'react';
import { deferPanel } from '../deferPanel';

const ParametricSearchPanel = deferPanel(() => import('../parametric-lib/index.js').then(m => m.ParametricSearchPanel));

export type PlmPartsSubMode = 'master' | 'parametric';

export interface PlmPartsSubBarProps {
  partsSubMode: PlmPartsSubMode;
  onChangeMode: (mode: PlmPartsSubMode) => void;
}

/**
 * Legacy split sub-bar retired: 「物料主数据」与「参数化选型」已收口为统一物料目录视图（PlmPartsCatalogView）。
 */
export function PlmPartsSubBar(_props: PlmPartsSubBarProps) {
  return null;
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

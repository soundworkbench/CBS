import { StatusPill, WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';
import { SingleFacet } from '../ui/tableFilters';
import React from 'react';
import type { PlmBomResponse } from '../../shared/plm/index.js';
import { getSapTypeMeta } from './plmClientTypes.js';
import { formatCount } from './PlmBomPicker.js';

export interface PlmBomMetaRowProps {
  viewMode: 'tree' | 'parts';
  bom: PlmBomResponse['bom'] | null;
  bomDiff: PlmBomResponse['diffSummary'] | null;
  bomResponse: PlmBomResponse | null;
  isSapLiveBom: boolean;
  rawBomRowCount: number;
  cadTool: string;
  cadFilterOptions: readonly (keyof typeof CAD_FILTER_LABELS)[];
  cadPill: {
    containerRef: React.RefObject<HTMLDivElement>;
    rect: { left: number; width: number; ready: boolean };
  };
  onChangeCadTool: (tool: keyof typeof CAD_FILTER_LABELS) => void;
  partFacets: { types: string[]; bom: string[]; sources: string[] };
  visiblePartFilterOptions: ReadonlyArray<{ key: string; label: string }>;
  facetCounts: Record<string, number>;
  changeFacet: (key: 'types' | 'bom' | 'sources') => (values: string[]) => void;
}

const CAD_FILTER_LABELS = { ALL: '全部', SolidWorks: 'SW', UG: 'UG', Cadence: 'OrCAD', Altium: 'AD' } as const;

export function PlmBomMetaRow({
  viewMode,
  bom,
  bomDiff,
  bomResponse,
  isSapLiveBom,
  rawBomRowCount,
  cadTool,
  cadFilterOptions,
  cadPill,
  onChangeCadTool,
  partFacets,
  visiblePartFilterOptions,
  facetCounts,
  changeFacet,
}: PlmBomMetaRowProps) {
  const activeBomTypeCode = (bom?.productType ?? '').trim().toUpperCase();
  const activeBomType = getSapTypeMeta(
    bom?.productType,
    activeBomTypeCode ? bomResponse?.productTypeLabels?.[activeBomTypeCode] : undefined,
  );

  if (viewMode === 'tree') {
    return (
      <div className="rd-ebom-meta-inline" data-plm-bom-meta="true">
        {isSapLiveBom && bom ? (
          <>
            <strong className="plm-code">{bom.material || bom.id}</strong>
            {activeBomType && (
              <span className={activeBomType.className}>{activeBomType.label}</span>
            )}
            {bom.plant && (
              <>
                <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
                <span>
                  工厂 <strong>{bom.plant}</strong>
                </span>
              </>
            )}
            {bom.bomUsage && (
              <>
                <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
                <span>用途 {bom.bomUsage}</span>
              </>
            )}
            <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
            <span>{bom.bomVersionStatus || bom.sapStatus}</span>
          </>
        ) : (
          <div data-plm-cad-filter="true">
            <SingleFacet
              title="设计工具"
              value={cadTool}
              onChange={(next) => onChangeCadTool(next as keyof typeof CAD_FILTER_LABELS)}
              options={cadFilterOptions
                .filter((tool) => tool !== 'ALL')
                .map((tool) => ({ value: tool, label: CAD_FILTER_LABELS[tool] }))}
            />
          </div>
        )}

        {bom && (
          <>
            {!isSapLiveBom && bomDiff && (
              <>
                <span>
                  基线 <strong>{bomDiff.baseRev}</strong>
                </span>
                <span className="rd-ebom-meta-sep" aria-hidden="true">→</span>
                <span className="plm-meta-accent">{bomDiff.draftRev}</span>
                <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
                <span>{bomDiff.sapStatus}</span>
              </>
            )}
            <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
            <span>
              组件 <strong>{formatCount(rawBomRowCount)}</strong> 项
            </span>
            {typeof bomResponse?.maxDepthReached === 'number' && bomResponse.maxDepthReached > 0 && (
              <>
                <span className="rd-ebom-meta-sep" aria-hidden="true">·</span>
                <span>展开至 L{bomResponse.maxDepthReached}</span>
              </>
            )}
            {bomResponse?.truncated && (
              <StatusPill tone="warn">已截断</StatusPill>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div data-plm-part-type-filter="true">
        <WorkbenchFacetedFilter title="物料类型" value={partFacets.types} onChange={changeFacet('types')}
          options={visiblePartFilterOptions.map(({key, label}) => ({ value: key, label, count: facetCounts[key] }))} />
      </div>
      <WorkbenchFacetedFilter title="BOM" value={partFacets.bom} onChange={changeFacet('bom')}
        options={[{value:'yes',label:'含 BOM'}, {value:'no',label:'无 BOM'}]} />
      {(facetCounts.SEED > 0 || partFacets.sources.length > 0) &&
        <WorkbenchFacetedFilter title="数据来源" value={partFacets.sources} onChange={changeFacet('sources')}
          options={[{value:'sap_live',label:'SAP',count:facetCounts.SAP}, {value:'seed',label:'PLM 样机',count:facetCounts.SEED}]} />}
    </>
  );
}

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
  partFilter: string;
  visiblePartFilterOptions: ReadonlyArray<{ key: string; label: string }>;
  facetCounts: Record<string, number>;
  partFilterPill: {
    containerRef: React.RefObject<HTMLDivElement>;
    rect: { left: number; width: number; ready: boolean };
  };
  partsLoading: boolean;
  totalParts: number;
  onChangePartFilter: (key: any) => void;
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
  partFilter,
  visiblePartFilterOptions,
  facetCounts,
  partFilterPill,
  partsLoading,
  totalParts,
  onChangePartFilter,
}: PlmBomMetaRowProps) {
  const activeBomType = getSapTypeMeta(bom?.productType);

  if (viewMode === 'tree') {
    return (
      <div className="plm-bar" data-plm-bom-meta="true">
        <div className="plm-bar-left">
          {isSapLiveBom && bom ? (
            <div className="plm-meta-line">
              <strong className="plm-code">{bom.material || bom.id}</strong>
              {activeBomType && (
                <span className={activeBomType.className}>{activeBomType.code}</span>
              )}
              {bom.plant && (
                <>
                  <span>·</span>
                  <span>
                    工厂 <strong>{bom.plant}</strong>
                  </span>
                </>
              )}
              {bom.bomUsage && (
                <>
                  <span>·</span>
                  <span>用途 {bom.bomUsage}</span>
                </>
              )}
              <span>·</span>
              <span>{bom.bomVersionStatus || bom.sapStatus}</span>
            </div>
          ) : (
            <div className="cs-tabs-pill" ref={cadPill.containerRef} data-plm-cad-filter="true">
              {cadPill.rect.ready && (
                <i
                  className="cs-tab-pill-thumb"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${cadPill.rect.left}px, 0, 0) scaleX(${cadPill.rect.width / 100})`,
                  }}
                />
              )}
              {cadFilterOptions.map((tool) => (
                <button
                  key={tool}
                  type="button"
                  className="cs-tab-pill"
                  data-plm-cad-tool={tool}
                  aria-label={tool === 'ALL' ? '全部工具' : tool}
                  title={tool === 'ALL' ? undefined : tool}
                  data-state={cadTool === tool ? 'active' : 'inactive'}
                  onClick={() => onChangeCadTool(tool)}
                >
                  {CAD_FILTER_LABELS[tool]}
                </button>
              ))}
            </div>
          )}
        </div>

        {bom && (
          <div className="plm-meta-line">
            {!isSapLiveBom && bomDiff && (
              <>
                <span>
                  基线 <strong>{bomDiff.baseRev}</strong>
                </span>
                <span>→</span>
                <span className="plm-meta-accent">{bomDiff.draftRev}</span>
                <span>·</span>
                <span>{bomDiff.sapStatus}</span>
                <span>·</span>
              </>
            )}
            <span>
              组件 <strong>{formatCount(rawBomRowCount)}</strong> 项
            </span>
            {typeof bomResponse?.maxDepthReached === 'number' && bomResponse.maxDepthReached > 0 && (
              <>
                <span>·</span>
                <span>展开至 L{bomResponse.maxDepthReached}</span>
              </>
            )}
            {bomResponse?.truncated && (
              <span className="cs-badge cs-badge--warning">已截断</span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="plm-bar" data-plm-parts-filter-bar="true">
      <div className="plm-bar-left">
        <div className="cs-tabs-pill" ref={partFilterPill.containerRef} data-plm-part-type-filter="true">
          {partFilterPill.rect.ready && (
            <i
              className="cs-tab-pill-thumb"
              aria-hidden="true"
              style={{
                transform: `translate3d(${partFilterPill.rect.left}px, 0, 0) scaleX(${partFilterPill.rect.width / 100})`,
              }}
            />
          )}
          {visiblePartFilterOptions.map((opt) => {
            const cnt = facetCounts[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                className="cs-tab-pill"
                data-plm-part-filter={opt.key}
                data-state={partFilter === opt.key ? 'active' : 'inactive'}
                onClick={() => onChangePartFilter(opt.key)}
              >
                {opt.label}
                {typeof cnt === 'number' && cnt > 0 && opt.key !== 'ALL' ? (
                  <span className="plm-facet-cnt">{formatCount(cnt)}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="plm-meta-line" data-plm-parts-total="true">
        {partsLoading && <span>检索中…</span>}
        <span>
          共 <strong>{formatCount(totalParts)}</strong> 条物料
        </span>
      </div>
    </div>
  );
}

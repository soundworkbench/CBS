import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { MeasureState, SectionAxis } from './sceneEngine.js';

export interface SectionExplodeDockProps {
  explodeOpen: boolean;
  explodePct: number;
  onExplodePctChange: (pct: number) => void;
  sectionOpen: boolean;
  sectionAxis: SectionAxis;
  sectionRatio: number;
  sectionCoordMm: number;
  sectionFlip: boolean;
  onSectionAxisChange: (axis: SectionAxis) => void;
  onSectionRatioChange: (ratio: number) => void;
  onToggleSectionFlip: () => void;
  measureOpen: boolean;
  measurePoints: MeasureState;
  measureDelta: { dist: number; dx: number; dy: number; dz: number } | null;
  onClearMeasure: () => void;
}

export function SectionExplodeDock({
  explodeOpen,
  explodePct,
  onExplodePctChange,
  sectionOpen,
  sectionAxis,
  sectionRatio,
  sectionCoordMm,
  sectionFlip,
  onSectionAxisChange,
  onSectionRatioChange,
  onToggleSectionFlip,
  measureOpen,
  measurePoints,
  measureDelta,
  onClearMeasure,
}: SectionExplodeDockProps) {
  return (
    <div className="plm-3d-dock" data-plm-3d-dock="true">
      {explodeOpen && (
        <div className="plm-3d-dock-row" data-plm-3d-explode-bar="true">
          <span className="plm-3d-dock-label">爆炸视图</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={explodePct}
            aria-label="爆炸视图展开比例"
            className="plm-3d-slider"
            onChange={(e) => onExplodePctChange(Number(e.target.value))}
          />
          <span className="plm-3d-dock-val">{explodePct}%</span>
          <button
            type="button"
            className="plm-3d-mini-btn"
            onClick={() => onExplodePctChange(0)}
            title="复位装配"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      )}

      {sectionOpen && (
        <div className="plm-3d-dock-row" data-plm-3d-section-bar="true">
          <span className="plm-3d-dock-label">剖切面</span>
          <div className="plm-3d-axis-group">
            {(['x', 'y', 'z'] as const).map((axis) => (
              <button
                key={axis}
                type="button"
                className={`plm-3d-axis-btn ${sectionAxis === axis ? 'is-active' : ''}`}
                data-plm-3d-axis={axis}
                onClick={() => onSectionAxisChange(axis)}
              >
                {axis.toUpperCase()}
              </button>
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={sectionRatio}
            aria-label="剖切面位置"
            className="plm-3d-slider"
            onChange={(e) => onSectionRatioChange(Number(e.target.value))}
          />
          <span className="plm-3d-dock-val">{sectionCoordMm.toFixed(1)} mm</span>
          <button
            type="button"
            className={`plm-3d-mini-btn ${sectionFlip ? 'is-active' : ''}`}
            onClick={onToggleSectionFlip}
          >
            翻转方向
          </button>
        </div>
      )}

      {measureOpen && (
        <div className="plm-3d-dock-row" data-plm-3d-measure-bar="true">
          <span className="plm-3d-dock-label">两点测距</span>
          <span className="plm-3d-measure-text">
            {!measurePoints.p1
              ? '请点击模型表面选取第 1 个测点'
              : !measurePoints.p2
                ? `已选 P1 (${measurePoints.p1.x.toFixed(1)}, ${measurePoints.p1.y.toFixed(1)}, ${measurePoints.p1.z.toFixed(1)})，请选取第 2 个测点`
                : measureDelta
                  ? `空间距离 ${measureDelta.dist.toFixed(2)} mm · ΔX ${measureDelta.dx.toFixed(1)} / ΔY ${measureDelta.dy.toFixed(1)} / ΔZ ${measureDelta.dz.toFixed(1)} mm`
                  : ''}
          </span>
          {(measurePoints.p1 || measurePoints.p2) && (
            <button type="button" className="plm-3d-mini-btn" onClick={onClearMeasure}>
              清除测量
            </button>
          )}
        </div>
      )}
    </div>
  );
}

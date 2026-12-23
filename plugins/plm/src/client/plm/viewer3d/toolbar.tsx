import React from 'react';
import {
  Box,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  MessageSquarePlus,
  Ruler,
  Scissors,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Plm3dViewerFileRef, StandardView, TreeItemState } from './sceneEngine.js';

export interface ViewerHeaderToolbarProps {
  file: Plm3dViewerFileRef;
  modelDims: { x: number; y: number; z: number } | null;
  showTree: boolean;
  explodeOpen: boolean;
  sectionOpen: boolean;
  measureOpen: boolean;
  showMarkups: boolean;
  markupsCount: number;
  openMarkupsCount: number;
  onToggleTree: () => void;
  onToggleExplode: () => void;
  onToggleSection: () => void;
  onToggleMeasure: () => void;
  onToggleMarkups?: () => void;
  onDownload?: () => void;
  onClose: () => void;
}

export function ViewerHeaderToolbar({
  file,
  modelDims,
  showTree,
  explodeOpen,
  sectionOpen,
  measureOpen,
  showMarkups,
  markupsCount,
  openMarkupsCount,
  onToggleTree,
  onToggleExplode,
  onToggleSection,
  onToggleMeasure,
  onToggleMarkups,
  onDownload,
  onClose,
}: ViewerHeaderToolbarProps) {
  return (
    <header className="plm-3d-header" data-plm-3d-header="true">
      <div className="plm-3d-title-group">
        <button
          type="button"
          className="plm-3d-ghost-btn"
          data-plm-3d-back="true"
          onClick={onClose}
        >
          ← 返回图档仓
        </button>
        <Box size={15} strokeWidth={1.8} className="plm-3d-brand-icon" />
        <strong className="plm-3d-filename" title={file.fileName}>
          {file.fileName}
        </strong>
        {file.version && <span className="plm-3d-ver-pill">{file.version}</span>}
        {file.sapCode && <span className="plm-code plm-3d-meta-chip">{file.sapCode}</span>}
        {modelDims && (
          <span className="plm-3d-dims" title="三维模型外包络尺寸 (mm)">
            {modelDims.x} × {modelDims.y} × {modelDims.z} mm
          </span>
        )}
      </div>

      <div className="plm-3d-tools">
        <button
          type="button"
          className={`plm-3d-tool-btn ${showTree ? 'is-active' : ''}`}
          data-plm-3d-tool="tree"
          onClick={onToggleTree}
          title="装配结构树"
        >
          <Layers size={14} strokeWidth={1.8} />
          <span>结构树</span>
        </button>
        <button
          type="button"
          className={`plm-3d-tool-btn ${explodeOpen ? 'is-active' : ''}`}
          data-plm-3d-tool="explode"
          onClick={onToggleExplode}
          title="多部件爆炸视图"
        >
          <SlidersHorizontal size={14} strokeWidth={1.8} />
          <span>爆炸</span>
        </button>
        <button
          type="button"
          className={`plm-3d-tool-btn ${sectionOpen ? 'is-active' : ''}`}
          data-plm-3d-tool="section"
          onClick={onToggleSection}
          title="XYZ 实时剖切面"
        >
          <Scissors size={14} strokeWidth={1.8} />
          <span>剖切</span>
        </button>
        <button
          type="button"
          className={`plm-3d-tool-btn ${measureOpen ? 'is-active' : ''}`}
          data-plm-3d-tool="measure"
          onClick={onToggleMeasure}
          title="两点表面测距 (mm)"
        >
          <Ruler size={14} strokeWidth={1.8} />
          <span>测距</span>
        </button>
        {onToggleMarkups && <button
          type="button"
          className={`plm-3d-tool-btn ${showMarkups ? 'is-active' : ''}`}
          data-plm-3d-tool="markups"
          onClick={onToggleMarkups}
          title="3D 批注与评审面板"
        >
          <MessageSquarePlus size={14} strokeWidth={1.8} />
          <span>批注</span>
          {markupsCount > 0 && (
            <span className="plm-3d-count-pill">{openMarkupsCount || markupsCount}</span>
          )}
        </button>}
      </div>

      <div className="plm-3d-right-actions">
        {onDownload && (
          <>
            <button
              type="button"
              className="plm-3d-ghost-btn"
              data-plm-3d-download="true"
              onClick={onDownload}
            >
              下载原件
            </button>
            <span className="plm-3d-vsep" aria-hidden="true" />
          </>
        )}
        <button
          type="button"
          className="plm-3d-close-btn"
          data-plm-3d-close="true"
          aria-label="关闭 3D 看图"
          title="关闭预览 (Esc)"
          onClick={onClose}
        >
          <X size={16} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}

export interface ViewerAssemblyTreeProps {
  treeItems: TreeItemState[];
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  onToggleVisibility: (partId: string) => void;
  onShowAllParts: () => void;
}

export function ViewerAssemblyTree({
  treeItems,
  selectedPartId,
  onSelectPart,
  onToggleVisibility,
  onShowAllParts,
}: ViewerAssemblyTreeProps) {
  return (
    <aside className="plm-3d-side plm-3d-side--left" data-plm-3d-tree="true">
      <div className="plm-3d-side-head">
        <strong>装配结构树（{treeItems.length}）</strong>
        <button type="button" className="plm-3d-link-btn" onClick={onShowAllParts}>
          全部显示
        </button>
      </div>
      <div className="plm-3d-tree-list">
        {treeItems.length === 0 ? (
          <div className="plm-3d-side-empty">等待模型解析…</div>
        ) : (
          treeItems.map((item) => {
            const isSelected = selectedPartId === item.id;
            return (
              <div
                key={item.id}
                className={`plm-3d-tree-row ${isSelected ? 'is-selected' : ''} ${
                  item.visible ? '' : 'is-hidden'
                }`}
                data-plm-3d-part={item.name}
              >
                <button
                  type="button"
                  className="plm-3d-tree-main"
                  onClick={() => onSelectPart(isSelected ? null : item.id)}
                  title={`${item.name} (${item.triangleCount} 面片)`}
                >
                  <i className="plm-3d-swatch" style={{ backgroundColor: item.colorHex }} />
                  <span className="plm-3d-tree-name">{item.name}</span>
                  <span className="plm-3d-tree-tri">{item.triangleCount}△</span>
                </button>
                <button
                  type="button"
                  className="plm-3d-eye-btn"
                  aria-label={item.visible ? `隐藏 ${item.name}` : `显示 ${item.name}`}
                  onClick={() => onToggleVisibility(item.id)}
                >
                  {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

export interface ViewerViewbarProps {
  activeView: StandardView | null;
  showWireframe: boolean;
  onApplyView: (view: StandardView) => void;
  onToggleWireframe: () => void;
}

export function ViewerViewbar({
  activeView,
  showWireframe,
  onApplyView,
  onToggleWireframe,
}: ViewerViewbarProps) {
  return (
    <div className="plm-3d-viewbar" data-plm-3d-viewbar="true">
      {(
        [
          { key: 'iso', label: '等轴测' },
          { key: 'front', label: '前' },
          { key: 'top', label: '顶' },
          { key: 'right', label: '右' },
        ] as const
      ).map((v) => (
        <button
          key={v.key}
          type="button"
          className={`plm-3d-view-btn ${activeView === v.key ? 'is-active' : ''}`}
          data-plm-3d-view={v.key}
          onClick={() => onApplyView(v.key)}
        >
          {v.label}
        </button>
      ))}
      <span className="plm-3d-view-sep" />
      <button
        type="button"
        className="plm-3d-view-btn"
        title="重置适配视角"
        onClick={() => onApplyView('iso')}
      >
        <Maximize2 size={12} />
        <span>重置适配</span>
      </button>
      <button
        type="button"
        className={`plm-3d-view-btn ${showWireframe ? 'is-active' : ''}`}
        data-plm-3d-wireframe="true"
        onClick={onToggleWireframe}
      >
        线框叠加
      </button>
    </div>
  );
}

export function ViewerPickBanner({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="plm-3d-pick-banner" role="status">
      <Crosshair size={14} />
      <span>点击模型表面任意位置放置 3D 批注锚点（按 Esc 取消）</span>
      <button type="button" className="plm-3d-link-btn" onClick={onCancel}>
        取消
      </button>
    </div>
  );
}

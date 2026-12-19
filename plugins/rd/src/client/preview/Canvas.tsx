import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Board } from '../../shared/drawingPreview';
import type { parseDrawing } from './dxf';

const fit = { x: 0, y: 0, zoom: 1 };
const BOARD_LAYERS: readonly { name: string; color: string; border?: boolean }[] = [
  { name: '基板', color: 'rgb(86 101 116)' },
  { name: '铜层', color: 'rgb(196 120 66)' },
  { name: '阻焊', color: 'rgb(8 118 85)' },
  { name: '丝印', color: 'rgb(241 245 249)', border: true },
  { name: '锡膏', color: 'rgb(170 185 206)' },
];

export function Canvas({ drawing, board, toolbarSlot, layersSlot }: {
  drawing?: ReturnType<typeof parseDrawing>;
  board?: Board;
  toolbarSlot?: HTMLElement | null;
  layersSlot?: HTMLElement | null;
}) {
  const [side, setSide] = useState<'top' | 'bottom'>('top');
  const [view, setView] = useState(fit);
  const [hidden, hide] = useState<string[]>([]);
  const drag = useRef<{ x: number; y: number }>();
  const toggle = (name: string) => hide(list => list.includes(name) ? list.filter(n => n !== name) : [...list, name]);
  const zoom = (by: number) => setView(v => ({ ...v, zoom: Math.min(50, Math.max(.1, v.zoom * by)) }));
  const layerItems = drawing
    ? drawing.layers.map((l, i) => ({
        name: l.name,
        color: BOARD_LAYERS[i % BOARD_LAYERS.length]!.color,
        border: false,
      }))
    : BOARD_LAYERS;
  const layers = layerItems.map(l => l.name);
  const [image, setImage] = useState('');
  useEffect(() => {
    if (!board) return;
    const css = ['.rd_fr4', '.rd_cu,.rd_cf', '.rd_sm', '.rd_ss', '.rd_sp']
      .map((selector, i) => hidden.includes(layers[i]) ? selector + '{display:none}' : '').join('');
    const source = board[side].replace('</style>', css + '</style>');
    const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
    setImage(url);
    return () => URL.revokeObjectURL(url);
  }, [board, side, hidden]);

  const toolbar = (
    <div className="rd-pv-tools" data-rd-pv-canvas-tools="true">
      {board && (
        <button type="button" className="rd-pv-tool-btn" onClick={() => setSide(side === 'top' ? 'bottom' : 'top')}>
          {side === 'top' ? '正面 · 翻至背面' : '背面 · 翻至正面'}
        </button>
      )}
      <div className="rd-pv-zoom-grp">
        <button type="button" className="rd-pv-icon-btn" aria-label="缩小" onClick={() => zoom(.8)}>−</button>
        <span className="rd-pv-zoom-val">{Math.round(view.zoom * 100)}%</span>
        <button type="button" className="rd-pv-icon-btn" aria-label="放大" onClick={() => zoom(1.25)}>＋</button>
      </div>
      <button type="button" className="rd-pv-tool-btn" onClick={() => setView(fit)}>自适应居中</button>
      {!!drawing?.omitted && <small>{drawing.omitted} 个图元未显示</small>}
    </div>
  );

  const layerControls = (
    <div className="rd-pv-layers" aria-label="图层" data-rd-pv-layers="true">
      <div className="rd-pv-sec-head">
        <span>图层开关</span>
        <button
          type="button"
          className="rd-pv-link-btn"
          disabled={hidden.length === 0}
          onClick={() => hide([])}
        >
          一键全开
        </button>
      </div>
      <div className="rd-pv-layer-list">
        {layerItems.map(item => {
          const on = !hidden.includes(item.name);
          return (
            <label key={item.name} className={`rd-pv-layer-row${on ? '' : ' is-off'}`}>
              <span
                className={`rd-pv-dot${item.border ? ' is-light' : ''}`}
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span className="rd-pv-layer-name">{item.name}</span>
              <input
                type="checkbox"
                className="rd-pv-switch-input"
                checked={on}
                onChange={() => toggle(item.name)}
              />
              <span className="rd-pv-switch-track" aria-hidden="true" />
            </label>
          );
        })}
      </div>
    </div>
  );

  return <>
    {toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar}
    {layersSlot ? createPortal(layerControls, layersSlot) : layerControls}
    <div className="rd-pv-stage" onWheel={e => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
      }}
      onPointerMove={e => {
        if (drag.current) setView({ ...view, x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}>
      <div style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')' }}>
        {drawing && <svg viewBox={drawing.viewBox} width="100%" height="100%" aria-label="DXF 矢量图">
          {drawing.layers.map(l => !hidden.includes(l.name) && <g key={l.name} data-layer={l.name}>
            <path d={l.path} stroke="currentColor" fill="none" vectorEffect="non-scaling-stroke" />
            {l.labels.map((p, i) => <text key={i} x={p.x} y={p.y} fontSize={p.size} fill="currentColor"
              transform={'rotate(' + p.angle + ' ' + p.x + ' ' + p.y + ')'}>{p.text}</text>)}
          </g>)}
        </svg>}
        {board && image && <img alt={side === 'top' ? '电路板正面' : '电路板背面'} src={image} />}
      </div>
    </div>
  </>;
}

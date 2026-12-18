import React, { useEffect, useRef, useState } from 'react';
import type { Board } from '../../shared/drawingPreview';
import type { parseDrawing } from './dxf';

const fit = { x: 0, y: 0, zoom: 1 };
export function Canvas({ drawing, board }: { drawing?: ReturnType<typeof parseDrawing>; board?: Board }) {
  const [side, setSide] = useState<'top' | 'bottom'>('top');
  const [view, setView] = useState(fit);
  const [hidden, hide] = useState<string[]>([]);
  const drag = useRef<{ x: number; y: number }>();
  const toggle = (name: string) => hide(list => list.includes(name) ? list.filter(n => n !== name) : [...list, name]);
  const zoom = (by: number) => setView(v => ({ ...v, zoom: Math.min(50, Math.max(.1, v.zoom * by)) }));
  const layers = drawing?.layers.map(l => l.name) ?? ['基板', '铜层', '阻焊', '丝印', '锡膏'];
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
  return <>
    <div className="rd-pv-tools">
      {board && <button type="button" onClick={() => setSide(side === 'top' ? 'bottom' : 'top')}>
        {side === 'top' ? '正面 · 翻至背面' : '背面 · 翻至正面'}
      </button>}
      <button type="button" aria-label="缩小" onClick={() => zoom(.8)}>−</button>
      <span>{Math.round(view.zoom * 100)}%</span>
      <button type="button" aria-label="放大" onClick={() => zoom(1.25)}>＋</button>
      <button type="button" onClick={() => setView(fit)}>自适应居中</button>
      {!!drawing?.omitted && <small>{drawing.omitted} 个图元未显示</small>}
    </div>
    <div className="rd-pv-layers" aria-label="图层">
      {layers.map(name => <label key={name}><input type="checkbox" checked={!hidden.includes(name)}
        onChange={() => toggle(name)} />{name}</label>)}
    </div>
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

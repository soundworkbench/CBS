import DxfParser, { type IEntity } from 'dxf-parser';
import { dxfLimit } from '../../shared/drawingPreview';

type Point = { x: number; y: number; bulge?: number };
type Shape = IEntity & {
  vertices?: Point[]; center?: Point; radius?: number; startAngle?: number; endAngle?: number;
  majorAxisEndPoint?: Point; axisRatio?: number; shape?: boolean; fitPoints?: Point[];
  name?: string; block?: string; position?: Point; rotation?: number; xScale?: number; yScale?: number;
  text?: string; textHeight?: number; height?: number; startPoint?: Point;
};
type Transform = (p: Point) => Point;
const turn = 2 * Math.PI;
const origin = { x: 0, y: 0 };

function arc(center: Point, axis: Point, ratio: number, from: number, sweep: number) {
  const count = Math.max(2, Math.ceil(96 * Math.abs(sweep) / turn));
  if (!Number.isFinite(count) || count > 192) throw Error('圆弧参数无效');
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = from + sweep * i / count;
    return {
      x: center.x + axis.x * Math.cos(a) - axis.y * ratio * Math.sin(a),
      y: center.y + axis.y * Math.cos(a) + axis.x * ratio * Math.sin(a),
    };
  });
}

function* geometry(e: Shape) {
  if (e.center && (e.radius || e.majorAxisEndPoint)) {
    const from = e.startAngle ?? 0;
    const sweep = (e.endAngle ?? turn) - from;
    yield* arc(e.center, e.majorAxisEndPoint ?? { x: e.radius!, y: 0 }, e.axisRatio ?? 1,
      from, sweep <= 0 ? sweep + turn : sweep);
    return;
  }
  const points = e.vertices || e.fitPoints || [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[i + 1] ?? (e.shape ? points[0] : null);
    yield p;
    if (p.bulge && q) {
      const b = p.bulge, k = (1 - b * b) / (4 * b);
      const center = { x: (p.x + q.x) / 2 - (q.y - p.y) * k, y: (p.y + q.y) / 2 + (q.x - p.x) * k };
      yield* arc(center, { x: p.x - center.x, y: p.y - center.y }, 1, 0, 4 * Math.atan(b));
    }
  }
  if (e.shape && points.length) yield points[0];
}

export function parseDrawing(text: string) {
  if (text.length > dxfLimit || text.includes('\0')) throw Error('仅支持 10 MiB 以内的文本 DXF');
  const doc = new DxfParser().parseSync(text);
  if (!doc?.entities) throw Error('无法读取 DXF');
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  let entities = 0, points = 0, omitted = 0;
  const layers = new Map<string, {
    paths: string[];
    labels: { x: number; y: number; size: number; text: string; angle: number }[];
  }>();
  function track({ x, y }: Point) {
    if (++points > 600000 || !Number.isFinite(x + y)) throw Error('坐标无效或图纸过于复杂');
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, -y);
    bottom = Math.max(bottom, -y);
    return { x, y: -y };
  }
  function draw(e: Shape, transform: Transform, parent: string, depth: number) {
    if (++entities > 60000 || depth > 12) throw Error('图纸过于复杂');
    const name = e.layer && e.layer !== '0' ? e.layer : parent;
    const key = e.type === 'INSERT' ? e.name : e.type === 'DIMENSION' ? e.block : undefined;
    if (key && Object.hasOwn(doc!.blocks ?? {}, key)) {
      const block = doc!.blocks[key];
      const base = block.position || origin, at = e.position || origin;
      const angle = (e.rotation || 0) * turn / 360;
      const c = Math.cos(angle), s = Math.sin(angle);
      const map = (p: Point) => {
        const x = (p.x - base.x) * (e.xScale ?? 1), y = (p.y - base.y) * (e.yScale ?? 1);
        return transform({ x: at.x + x * c - y * s, y: at.y + x * s + y * c });
      };
      for (const item of block.entities || []) draw(item, map, name, depth + 1);
      return;
    }
    if (!layers.has(name)) layers.set(name, { paths: [], labels: [] });
    const layer = layers.get(name)!;
    const anchor = e.startPoint || e.position;
    if (anchor && e.text) {
      const pos = track(transform(anchor));
      const axis = transform({ x: anchor.x + (e.textHeight || e.height || 1), y: anchor.y });
      const size = Math.hypot(axis.x - pos.x, axis.y + pos.y);
      const angle = -(e.rotation || 0) - Math.atan2(axis.y + pos.y, axis.x - pos.x) * 360 / turn;
      layer.labels.push({ ...pos, size, text: e.text, angle });
      return;
    }
    const coords: string[] = [];
    for (const p of geometry(e)) {
      const { x, y } = track(transform(p));
      coords.push(x + ',' + y);
    }
    if (coords.length > 1) layer.paths.push('M' + coords.join(' '));
    else omitted++;
  }
  for (const e of doc.entities) draw(e, p => p, '0', 0);
  if (!points) throw Error('没有可显示的几何图元');
  const pad = Math.max(right - left, bottom - top, 1) * .04;
  const viewBox = [left - pad, top - pad, right - left + pad * 2, bottom - top + pad * 2].join(' ');
  return { layers: [...layers].map(([name, l]) => ({ name, path: l.paths.join(''), labels: l.labels })), viewBox, omitted };
}

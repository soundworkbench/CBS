import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { classifyLayer, renderBoard, sanitizeBoard, stitchOutlineClipPaths } from '../src/server/preview/engineering';
import { processPreview } from '../src/server/preview/process';
import type { Board, PreviewEntry } from '../src/shared/drawingPreview';

const prefix = 'gerber/DEMO-PANEL-V03_';
const layers = {
  'Soldermask_Top.art': 'top/soldermask',
  'Soldermask_Bottom.art': 'bottom/soldermask',
  'Silkscreen_Top.art': 'top/silkscreen',
  'Silkscreen_Bottom.art': 'bottom/silkscreen',
  'Pastemask_Top.art': 'top/solderpaste',
  'Pastemask_Bottom.art': 'bottom/solderpaste',
  'TOP.art': 'top/copper',
  'BOTTOM.art': 'bottom/copper',
  'GND02.art': 'inner/copper',
  'GND05.art': 'inner/copper',
  'PWR03.art': 'inner/copper',
  'ART03.art': 'inner/copper',
  'ART04.art': 'inner/copper',
  'IN02.art': 'inner/copper',
  'Outline.art': 'all/outline',
  'holes.drl': 'all/drill',
  'holes.ncd': 'all/drill',
  'holes.xln': 'all/drill',
};

it.each(Object.entries(layers))('identifies prefixed Allegro %s as %s', (suffix, layer) => {
  const [side, type] = layer.split('/');
  expect(classifyLayer(prefix + suffix)).toEqual({ side, type });
});

const excluded = [
  prefix + 'Drill-1-6.art', prefix + 'DrillPTH.art', prefix + 'slots.rou', 'board.rou',
  'gerber/place.txt', prefix + 'place.txt', prefix + 'ADT.art', prefix + 'ADB.art',
  prefix + 'TOP.ipc', prefix + 'BOTTOM.xlsx', prefix + 'Drill.pdf', 'outline/DESKTOP.art',
];

it.each(excluded)('excludes %s from the layer list', name => {
  expect(classifyLayer(name)).toBeNull();
});

it('accepts dot and hyphen boundaries on the basename only', () => {
  expect(classifyLayer('drill/x.Soldermask-Top.ART')).toEqual({ side: 'top', type: 'soldermask' });
  expect(classifyLayer('outline/x-PM.Bottom.art')).toEqual({ side: 'bottom', type: 'solderpaste' });
  expect(classifyLayer('soldermask_top/x-BOTTOM.art')).toEqual({ side: 'bottom', type: 'copper' });
});

const gerber = '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.2*%\nD10*X0Y0D02*X10000Y0D01*X10000Y10000D01*X0Y10000D01*X0Y0D01*M02*';
const drill = 'M48\nMETRIC,TZ\nT1C0.8\n%\nT1\nX5000Y5000\nM30\n';

function outline(d: string) {
  return '<svg version="1.1" clip-rule="evenodd"><defs><clipPath id="rd_top_outline">' +
    '<path d="' + d + '" fill="none"/></clipPath></defs><path d="M0 0 H50 M50 0 V50 H0 Z"/></svg>';
}

it('joins both Allegro Outline.art branches through the detached upper arc without clipping the board diagonally', () => {
  const left = 'M 66.63 149.60 V 5917.75 H 3270.22';
  const right = 'M 66.63 149.60 H 3658.91 V 5917.75';
  const edge = 'M 3658.91 5917.75 A 200 200 0 0 1 3270.22 5917.75';
  const hole = 'M 500 500 a 50 50 0 1 0 100 0 a 50 50 0 1 0 -100 0 z';
  const stitched = stitchOutlineClipPaths(outline([left, right, edge, hole].join(' ')));
  const ring = 'M 66.63 149.6 L 66.63 5917.75 L 3270.22 5917.75 A 200 200 0 0 0 3658.91 5917.75 ' +
    'L 3658.91 149.6 L 66.63 149.6 Z';
  expect(stitched).toBe(outline(ring + ' ' + hole));
  expect(sanitizeBoard(stitched)).toContain('d="' + ring + ' ' + hole + '"');
  expect(stitchOutlineClipPaths(stitched)).toBe(stitched);
});

it('reverses relative curves and repeated coordinates and keeps the next relative hole in place', () => {
  const d = 'm10,20 20,0 h20 v40 m-40,-40 c0,5 5,15 10,20 q10,10 20,20 a5,5 0 1 0 10,0 m10,10 5,0 0,5z';
  expect(stitchOutlineClipPaths(outline(d))).toBe(outline(
    'M 10 20 L 30 20 L 50 20 L 50 60 A 5 5 0 1 1 40 60 Q 30 50 20 40 C 15 35 10 25 10 20 Z ' +
    'M 60 70 L 65 70 L 65 75 Z',
  ));
});

it('bridges only small gaps on complete rings and leaves slots and unrelated fragments intact', () => {
  const slot = 'M0 0 L20 30 L1 0';
  const loose = 'M200 20 H300 M305 20 H400 V90';
  const d = 'M0 0 100 0 M101 0 V100 H0 V1';
  expect(stitchOutlineClipPaths(outline([d, slot, loose].join(' ')))).toBe(
    outline('M 0 0 L 100 0 L 101 0 L 101 100 L 0 100 L 0 1 Z ' + slot + ' ' + loose),
  );
  expect(stitchOutlineClipPaths(outline(loose))).toBe(outline(loose));
  expect(stitchOutlineClipPaths(outline('M0 0 H100 M100 0 A5 5'))).toBe(outline('M0 0 H100 M100 0 A5 5'));
});

it('uses the original Gerber units for metric and mixed-unit clips', () => {
  const d = 'M0 0 H1000 M1040 0 V1000 H0 V0';
  const metric = outline(d).replace('<svg ', '<svg width="1mm" ');
  expect(stitchOutlineClipPaths(metric)).toContain('L 1000 0 L 1040 0 L 1040 1000 L 0 1000 L 0 0 Z');
  const mixed = metric.replace('<clipPath ', '<clipPath transform="scale(25.4,25.4)" ');
  expect(stitchOutlineClipPaths(mixed)).toBe(mixed);
});

it('keeps real Excellon holes and skips drill drawings, routes and disguised Gerber lines', async () => {
  expect(classifyLayer('board.drl')).toEqual({ side: 'all', type: 'drill' });
  const files = new Map([
    ['top.art', Buffer.from(gerber)], ['bottom.art', Buffer.from(gerber)],
    ['board.drl', Buffer.from(drill)],
  ]);
  const board = await renderBoard(files);
  expect(board.top).toContain('rd_top_drill');
  expect(board.bottom).toContain('rd_bottom_drill');

  const diagonal = '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.2*%\nD10*X0Y0D02*X10000Y10000D01*M02*';
  files.set(prefix + 'Drill-1-6.art', Buffer.from(diagonal));
  files.set('board.rou', Buffer.from(drill));
  files.set('drawing.drl', Buffer.from(diagonal));
  files.set('mixed.ncd', Buffer.from('M48\n%FSLAX24Y24*%\n'));
  files.set('holes.txt', Buffer.from('M48\n%MOMM*%\n'));
  files.set('other.xln', Buffer.from('X0Y0D02*X10000Y10000D01*M02*'));
  expect(await renderBoard(files)).toEqual(board);
});

it('lists the exact layers and renders toggleable mask, silk and paste on both sides', async () => {
  const zip = new JSZip();
  for (const [suffix, layer] of Object.entries(layers)) {
    zip.file(prefix + suffix, layer === 'all/drill' ? drill : gerber);
  }
  for (const name of excluded) zip.file(name, 'unrelated\0');
  const source = { name: 'panel.zip', bytes: await zip.generateAsync({ type: 'nodebuffer' }) };
  const entries = (await processPreview({ ...source, mode: 'list' })).data as PreviewEntry[];
  expect(entries.filter(e => e.layer).map(e => [e.name, e.layer]))
    .toEqual(Object.entries(layers).map(([suffix, layer]) => [prefix + suffix, layer]));

  const board = (await processPreview({ ...source, mode: 'board' })).data as Board;
  for (const side of ['top', 'bottom'] as const) {
    for (const [type, code] of [['soldermask', 'sm'], ['silkscreen', 'ss'], ['solderpaste', 'sp']]) {
      expect(board[side]).toContain(`id="rd_${side}_${type}"`);
      expect(board[side]).toContain(`href="#rd_${side}_${type}"`);
      expect(board[side]).toContain(`class="rd_${code}"`);
    }
  }
});

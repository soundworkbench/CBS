import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { classifyLayer, renderBoard } from '../src/server/preview/engineering';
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

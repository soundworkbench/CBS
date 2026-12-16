import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const requireFromKit = createRequire(new URL('../../../packages/workbench-kit/package.json', import.meta.url));

// This contract includes both the original shell exports and the downstream icon names.
const expectedIcons = [
  'Activity', 'AlertCircle', 'AlertTriangle', 'Archive', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ArrowRightLeft', 'ArrowUp', 'ArrowUpRight', 'AtSign', 'Award', 'BarChart3', 'BatteryCharging',
  'BellRing', 'Blocks', 'BookOpen', 'BookmarkPlus', 'Box', 'Boxes', 'Briefcase', 'Building2',
  'Calculator', 'Calendar', 'Check', 'CheckCircle2', 'ChevronDown', 'ChevronLeft', 'ChevronRight',
  'ChevronUp', 'ChevronsUpDown', 'CircleCheck', 'CircleDot', 'ClipboardCheck', 'ClipboardList',
  'Clock', 'Command', 'Compass', 'Copy', 'CornerDownLeft', 'Cpu', 'Crosshair', 'Database',
  'Download', 'Edit3', 'ExternalLink', 'Eye', 'EyeOff', 'FileCheck', 'FileSpreadsheet', 'FileText',
  'Filter', 'FlaskConical', 'Folder', 'FolderKanban', 'FolderPlus', 'FolderTree', 'Gauge', 'Gavel',
  'GitBranch', 'GitCompare', 'GitPullRequestCreate', 'Globe', 'Hash', 'History', 'House', 'Inbox', 'Laptop',
  'Layers', 'LayoutDashboard', 'LayoutGrid', 'Link2', 'ListChecks', 'Loader2', 'Lock', 'Maximize2',
  'Megaphone', 'MessageSquare', 'MessageSquarePlus', 'Milestone', 'Network', 'Newspaper', 'Package',
  'PackageCheck', 'PanelLeftIcon', 'Pencil', 'PieChart', 'Pin', 'Play', 'Plus', 'Printer', 'Radar', 'RefreshCw',
  'Repeat2', 'Rocket', 'RotateCcw', 'Ruler', 'Save', 'Scissors', 'Search', 'Send', 'Settings', 'Share2',
  'Shield', 'ShieldAlert', 'ShieldCheck', 'ShieldOff', 'SlidersHorizontal', 'Sparkles', 'Stamp', 'Star', 'Swords',
  'Tag', 'Target', 'Terminal', 'Trash2', 'TrendingUp', 'Unlink', 'Upload', 'UserRoundCheck', 'Users', 'Wifi',
  'WifiOff', 'Wrench', 'X', 'XCircle',
];

it('loads and renders every shared Lucide icon by its original AMD export name', async () => {
  const { window } = new JSDOM('', { runScripts: 'outside-only' });
  try {
    window.eval(readFileSync(require.resolve('requirejs/require.js'), 'utf8'));
    window.requirejs.config({ waitSeconds: 1 });
    window.define('react', [], () => require('react'));
    window.define('react-dom', [], () => require('react-dom'));
    window.define('react-router-dom', [], () => require('react-router-dom'));
    window.define('@nocobase/client', [], () => ({ Plugin: class {} }));
    window.eval(readFileSync(new URL('../dist/client/index.js', import.meta.url), 'utf8'));

    const icons = await new Promise((resolve, reject) => {
      window.requirejs(['lucide-react'], resolve, reject);
    });
    const upstreamIcons = requireFromKit('lucide-react');

    expect(Object.keys(icons).sort()).toEqual(expectedIcons);
    for (const name of expectedIcons) {
      const svg = renderToStaticMarkup(createElement(icons[name]));
      expect(svg, name).toMatch(/^<svg[ >]/);
      expect(svg, name).toBe(renderToStaticMarkup(createElement(upstreamIcons[name])));
    }
  } finally {
    window.close();
  }
});

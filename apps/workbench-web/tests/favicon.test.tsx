import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyRuntimeConfigToDocument,
  DEFAULT_RUNTIME_CONFIG,
  sanitizeFaviconUrl,
  type RuntimeConfig,
} from '../src/runtime-config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

function makeConfig(assets: Partial<RuntimeConfig['assets']>): RuntimeConfig {
  return {
    ...DEFAULT_RUNTIME_CONFIG,
    assets: {
      staticBaseUrl: assets.staticBaseUrl ?? '',
      manifest: assets.manifest ?? [],
      mounts: assets.mounts ?? {},
    },
  };
}

describe('workbench-web favicon assets and runtime-config injection', () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />';
  });

  it('declares default SVG favicon in index.html without referencing non-existent png/ico', () => {
    const html = readFileSync(path.join(appRoot, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(html).not.toMatch(/href=["'][^"']*\.(?:png|ico)["']/i);
  });

  it('provides a valid UTF-8 neutral public/favicon.svg without NUL bytes', () => {
    const raw = readFileSync(path.join(appRoot, 'public/favicon.svg'));
    expect(raw.includes(0)).toBe(false);
    const svg = raw.toString('utf8');
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 16 16"');
    expect(svg).toContain('#334155');
    expect(svg).not.toContain('#170057');
  });

  it('applies all 4 favicon slots from config.assets.mounts', () => {
    const cfg = makeConfig({
      mounts: {
        faviconSvg: '/org-assets/brand.svg',
        faviconPng: '/org-assets/brand-32.png',
        faviconIco: 'https://cdn.example.com/brand/favicon.ico',
        appleTouchIcon: '/org-assets/apple-touch-icon.png',
      },
    });

    applyRuntimeConfigToDocument(cfg, document);

    const svgLink = document.head.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    expect(svgLink?.getAttribute('href')).toBe('/org-assets/brand.svg');
    expect(svgLink?.getAttribute('data-sw-runtime-favicon')).toBeNull();

    const pngLink = document.head.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/png"]');
    expect(pngLink?.getAttribute('href')).toBe('/org-assets/brand-32.png');
    expect(pngLink?.getAttribute('sizes')).toBe('32x32');
    expect(pngLink?.getAttribute('data-sw-runtime-favicon')).toBe('1');

    const icoLink = document.head.querySelector<HTMLLinkElement>('link[rel="shortcut icon"]');
    expect(icoLink?.getAttribute('href')).toBe('https://cdn.example.com/brand/favicon.ico');
    expect(icoLink?.getAttribute('data-sw-runtime-favicon')).toBe('1');

    const appleLink = document.head.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    expect(appleLink?.getAttribute('href')).toBe('/org-assets/apple-touch-icon.png');
    expect(appleLink?.getAttribute('data-sw-runtime-favicon')).toBe('1');
  });

  it('supports mounts.favicon alias when faviconSvg is absent', () => {
    const cfg = makeConfig({
      mounts: {
        favicon: '/org-assets/alias.svg',
      },
    });
    applyRuntimeConfigToDocument(cfg, document);
    const svgLink = document.head.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    expect(svgLink?.getAttribute('href')).toBe('/org-assets/alias.svg');
  });

  it('falls back to config.assets.manifest and safely joins relative paths with staticBaseUrl', () => {
    const cfg = makeConfig({
      staticBaseUrl: 'https://cdn.example.com/static/org/',
      manifest: [
        { id: 'favicon-svg', path: 'icons/favicon.svg' },
        { id: 'favicon-png', path: '/static/org/favicon-32.png' },
        { id: 'favicon-ico', path: 'icons/favicon.ico' },
        { id: 'apple-touch-icon', path: 'icons/apple-touch-icon.png' },
      ],
    });

    applyRuntimeConfigToDocument(cfg, document);

    expect(
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
    ).toBe('https://cdn.example.com/static/org/icons/favicon.svg');
    expect(
      document.head.querySelector('link[rel="icon"][type="image/png"]')?.getAttribute('href'),
    ).toBe('/static/org/favicon-32.png');
    expect(
      document.head.querySelector('link[rel="shortcut icon"]')?.getAttribute('href'),
    ).toBe('https://cdn.example.com/static/org/icons/favicon.ico');
    expect(
      document.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
    ).toBe('https://cdn.example.com/static/org/icons/apple-touch-icon.png');
  });

  it('supports manifest id="favicon" fallback and root-relative staticBaseUrl join', () => {
    const cfg = makeConfig({
      staticBaseUrl: '/static/tenant',
      manifest: [{ id: 'favicon', path: 'brand.svg' }],
    });

    applyRuntimeConfigToDocument(cfg, document);

    expect(
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
    ).toBe('/static/tenant/brand.svg');
  });

  it('rejects unsafe URLs across mounts and manifest', () => {
    const unsafeUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:image/svg+xml,<svg/>',
      '//example.invalid/evil.svg',
      '/static/icon with space.svg',
      '/static/icon\n.svg',
      '/static/icon\x00.svg',
      '/static/icon"quote.svg',
      "/static/icon'quote.svg",
      '/static/icon<tag>.svg',
      '/static/../secret.svg',
      'relative/no-base.svg',
      'https://example.com/icon.svg?bad=1&x=<script>',
    ];

    for (const bad of unsafeUrls) {
      expect(sanitizeFaviconUrl(bad), `expected reject for ${JSON.stringify(bad)}`).toBeNull();
    }

    expect(sanitizeFaviconUrl('/static/org/icon_v1.2-test~1%20.svg')).toBe('/static/org/icon_v1.2-test~1%20.svg');
    expect(sanitizeFaviconUrl('https://cdn.example.com/brand/favicon.svg')).toBe('https://cdn.example.com/brand/favicon.svg');
    expect(sanitizeFaviconUrl('http://localhost:8080/favicon.ico')).toBe('http://localhost:8080/favicon.ico');

    const cfg = makeConfig({
      staticBaseUrl: '/static/org',
      mounts: {
        faviconSvg: 'javascript:alert(1)',
        faviconPng: '//example.invalid/icon.png',
        faviconIco: 'data:image/x-icon;base64,AAABAAE=',
        appleTouchIcon: '/bad/icon<>.png',
      },
      manifest: [
        { id: 'favicon-svg', path: 'javascript:alert(1)' },
        { id: 'favicon-png', path: '../escape.png' },
      ],
    });

    applyRuntimeConfigToDocument(cfg, document);

    expect(
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
    ).toBe('/favicon.svg');
    expect(document.head.querySelectorAll('link[data-sw-runtime-favicon="1"]').length).toBe(0);
  });

  it('restores default /favicon.svg and removes dynamic links when overrides are cleared', () => {
    const overridden = makeConfig({
      mounts: {
        faviconSvg: '/org/custom.svg',
        faviconPng: '/org/custom.png',
        faviconIco: '/org/custom.ico',
        appleTouchIcon: '/org/apple.png',
      },
    });
    applyRuntimeConfigToDocument(overridden, document);

    expect(
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
    ).toBe('/org/custom.svg');
    expect(document.head.querySelectorAll('link[data-sw-runtime-favicon="1"]').length).toBe(3);

    // Partial removal: keep only appleTouchIcon
    applyRuntimeConfigToDocument(
      makeConfig({ mounts: { appleTouchIcon: '/org/apple-v2.png' } }),
      document,
    );
    expect(
      document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
    ).toBe('/favicon.svg');
    expect(document.head.querySelector('link[rel="icon"][type="image/png"]')).toBeNull();
    expect(document.head.querySelector('link[rel="shortcut icon"]')).toBeNull();
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe('/org/apple-v2.png');

    // Full removal: back to DEFAULT_RUNTIME_CONFIG
    applyRuntimeConfigToDocument(DEFAULT_RUNTIME_CONFIG, document);
    const svgLinks = document.head.querySelectorAll('link[rel="icon"][type="image/svg+xml"]');
    expect(svgLinks.length).toBe(1);
    expect(svgLinks[0]?.getAttribute('href')).toBe('/favicon.svg');
    expect(document.head.querySelectorAll('link[data-sw-runtime-favicon="1"]').length).toBe(0);
  });

  it('creates and cleans up dynamic SVG link when head has no static default link', () => {
    document.head.innerHTML = '';

    applyRuntimeConfigToDocument(makeConfig({ mounts: { faviconSvg: '/org/only.svg' } }), document);
    const dynamicSvg = document.head.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    expect(dynamicSvg?.getAttribute('href')).toBe('/org/only.svg');
    expect(dynamicSvg?.getAttribute('data-sw-runtime-favicon')).toBe('1');

    applyRuntimeConfigToDocument(DEFAULT_RUNTIME_CONFIG, document);
    expect(document.head.querySelectorAll('link').length).toBe(0);
  });
});

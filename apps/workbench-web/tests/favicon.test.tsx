import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyRuntimeConfigToDocument,
  DEFAULT_RUNTIME_CONFIG,
  sanitizeRuntimeAssetUrl,
  type RuntimeConfig,
} from '../src/runtime-config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const publicDir = path.join(appRoot, 'public');

function seedDefaultFaviconLinks(doc: Document): void {
  const specs: Array<Record<string, string>> = [
    { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
    { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
    { rel: 'shortcut icon', href: '/favicon.ico' },
  ];
  for (const attrs of specs) {
    const link = doc.createElement('link');
    for (const [k, v] of Object.entries(attrs)) {
      link.setAttribute(k, v);
    }
    doc.head.appendChild(link);
  }
}

describe('neutral default favicon assets & index.html', () => {
  it('declares SVG, 32x32 PNG, and ICO favicon links in index.html', () => {
    const html = readFileSync(path.join(appRoot, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(html).toContain('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />');
    expect(html).toContain('<link rel="shortcut icon" href="/favicon.ico" />');
  });

  it('ships valid neutral favicon.svg, favicon-32x32.png, and favicon.ico in public/', () => {
    const svg = readFileSync(path.join(publicDir, 'favicon.svg'), 'utf8');
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 16 16"');
    expect(svg).toContain('#334155');
    expect(svg.toLowerCase()).not.toContain('#170057');

    const png = readFileSync(path.join(publicDir, 'favicon-32x32.png'));
    expect(png.length).toBeGreaterThan(32);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(32);
    expect(png.readUInt32BE(20)).toBe(32);

    const ico = readFileSync(path.join(publicDir, 'favicon.ico'));
    expect(ico.length).toBeGreaterThan(22);
    expect(ico.readUInt16LE(0)).toBe(0); // reserved
    expect(ico.readUInt16LE(2)).toBe(1); // type = ICO
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(1); // image count
    expect(ico[6]).toBe(32); // width
    expect(ico[7]).toBe(32); // height
    const offset = ico.readUInt32LE(18);
    expect(ico.subarray(offset, offset + 8).toString('hex')).toBe('89504e470d0a1a0a');
  });
});

describe('applyRuntimeConfigToDocument favicon overrides', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.documentElement.style.cssText = '';
    seedDefaultFaviconLinks(document);
  });

  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('keeps default index.html favicons unchanged when no override config is present', () => {
    applyRuntimeConfigToDocument(DEFAULT_RUNTIME_CONFIG, document);
    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('/favicon.svg');
    expect(document.head.querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')?.getAttribute('href')).toBe('/favicon-32x32.png');
    expect(document.head.querySelector('link[rel="shortcut icon"]')?.getAttribute('href')).toBe('/favicon.ico');
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')).toBeNull();
  });

  it('applies mounts overrides and creates missing apple-touch-icon link', () => {
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      assets: {
        staticBaseUrl: '',
        manifest: [],
        mounts: {
          favicon: '/brand/custom-icon.svg',
          faviconPng: 'https://cdn.example.com/assets/icon-32.png',
          faviconIco: '/brand/custom.ico',
          appleTouchIcon: '/brand/apple-touch-icon.png',
        },
      },
    };
    applyRuntimeConfigToDocument(cfg, document);

    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('/brand/custom-icon.svg');
    expect(document.head.querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')?.getAttribute('href')).toBe('https://cdn.example.com/assets/icon-32.png');
    expect(document.head.querySelector('link[rel="shortcut icon"]')?.getAttribute('href')).toBe('/brand/custom.ico');
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe('/brand/apple-touch-icon.png');
  });

  it('prefers faviconSvg over favicon when both are set in mounts', () => {
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      assets: {
        staticBaseUrl: '',
        manifest: [],
        mounts: {
          favicon: '/brand/fallback.svg',
          faviconSvg: '/brand/preferred.svg',
        },
      },
    };
    applyRuntimeConfigToDocument(cfg, document);
    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('/brand/preferred.svg');
  });

  it('falls back to manifest entries and joins non-root paths with staticBaseUrl', () => {
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      assets: {
        staticBaseUrl: 'https://static.example.org/org-assets/',
        mounts: {},
        manifest: [
          { id: 'favicon-svg', path: 'icons/logo.svg' },
          { id: 'favicon-png', path: '/direct/logo-32.png' },
          { id: 'favicon-ico', path: 'icons/logo.ico' },
          { id: 'apple-touch-icon', path: 'icons/apple.png' },
        ],
      },
    };
    applyRuntimeConfigToDocument(cfg, document);

    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('https://static.example.org/org-assets/icons/logo.svg');
    expect(document.head.querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')?.getAttribute('href')).toBe('/direct/logo-32.png');
    expect(document.head.querySelector('link[rel="shortcut icon"]')?.getAttribute('href')).toBe('https://static.example.org/org-assets/icons/logo.ico');
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe('https://static.example.org/org-assets/icons/apple.png');
  });

  it('creates favicon links when document.head starts empty', () => {
    document.head.innerHTML = '';
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      assets: {
        staticBaseUrl: '/static',
        mounts: {},
        manifest: [{ id: 'favicon', path: 'v1/icon.svg' }],
      },
    };
    applyRuntimeConfigToDocument(cfg, document);
    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('/static/v1/icon.svg');
  });

  it('rejects unsafe URLs in mounts and manifest without altering default favicons', () => {
    const unsafeUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'data:image/svg+xml,<svg/>',
      '//evil.example.com/favicon.svg',
      '/bad/path\nnewline.svg',
      '/bad/path\rreturn.svg',
      '/bad/quote"icon.svg',
      "/bad/single'icon.svg",
      '/bad/<script>.svg',
      'relative/without-base.svg',
    ];

    for (const bad of unsafeUrls) {
      expect(sanitizeRuntimeAssetUrl(bad)).toBeNull();
    }

    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      assets: {
        staticBaseUrl: 'https://static.example.org',
        mounts: {
          favicon: 'javascript:alert(1)',
          faviconPng: '//evil.example.com/p.png',
          faviconIco: 'data:image/x-icon;base64,AAAA',
          appleTouchIcon: '/bad/icon"onload=alert(1)',
        },
        manifest: [
          { id: 'favicon', path: 'javascript:alert(1)' },
          { id: 'apple-touch-icon', path: 'icons/<bad>.png' },
        ],
      },
    };
    applyRuntimeConfigToDocument(cfg, document);

    expect(document.head.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href')).toBe('/favicon.svg');
    expect(document.head.querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')?.getAttribute('href')).toBe('/favicon-32x32.png');
    expect(document.head.querySelector('link[rel="shortcut icon"]')?.getAttribute('href')).toBe('/favicon.ico');
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')).toBeNull();
  });
});

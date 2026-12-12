import { afterEach, describe, expect, it, vi } from 'vitest';
import organization from '../../../org/default/organization.json';
import { enhanceLoginBranding } from '../src/client/login-branding';

interface FakeText {
  nodeType: 3;
  nodeValue: string;
}

class FakeElement {
  readonly nodeType = 1 as const;
  tagName: string;
  className: string;
  parent: FakeElement | null = null;
  childNodes: Array<FakeElement | FakeText> = [];
  dataset: Record<string, string> = {};
  hidden = false;
  href: string | null = null;
  getAttribute() { return this.href; }
  hasAttribute() { return this.href !== null; }
  setAttribute(_key: string, value: string) { this.href = value; }
  removeAttribute() { this.href = null; }
  style: { display: string } = { display: '' };

  constructor(tag: string, className = '', children: Array<FakeElement | string> = []) {
    this.tagName = tag.toUpperCase();
    this.className = className;
    for (const child of children) {
      if (typeof child === 'string') {
        this.childNodes.push({ nodeType: 3, nodeValue: child });
      } else {
        child.parent = this;
        this.childNodes.push(child);
      }
    }
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get textContent(): string {
    return this.childNodes
      .map((node) => (node.nodeType === 3 ? node.nodeValue : node.textContent))
      .join('');
  }

  set textContent(value: string) {
    this.childNodes = [{ nodeType: 3, nodeValue: value }];
  }

  matchesSelector(selector: string): boolean {
    return selector.split(',').some((raw) => {
      const part = raw.trim();
      if (part === 'a[href]') return this.tagName === 'A' && !!this.href;
      if (part === '.nb-brand') return this.className.split(' ').includes('nb-brand');
      if (part === '*') return true;
      if (part.startsWith('[class*="') && part.endsWith('"]')) {
        return this.className.includes(part.slice(9, -2));
      }
      if (part === '[data-sw-branding="true"]') return this.dataset.swBranding === 'true';
      if (part === '[data-sw-branding="powered-by"]') return this.dataset.swBranding === 'powered-by';
      return this.tagName === part.toUpperCase();
    });
  }

  closest(selector: string): FakeElement | null {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor.matchesSelector(selector)) return cursor;
      cursor = cursor.parent;
    }
    return null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const hits: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) hits.push(child);
        visit(child);
      }
    };
    visit(this);
    return hits;
  }
}

describe('enhanceLoginBranding', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('brands leaf heading text in place, hides anchor-wrapped Powered by NocoBase, preserves forms, and restores cleanly', () => {
    const h1 = new FakeElement('h1', '', ['NocoBase']);
    const originalTextNode = h1.childNodes[0] as FakeText;
    const titleWrapper = new FakeElement('div', 'nb-auth-title', [h1]);
    const username = new FakeElement('input');
    const submitBtn = new FakeElement('button', 'nb-title-btn', ['NocoBase']);
    const form = new FakeElement('form', '', [username, submitBtn]);
    const footerLink = new FakeElement('a', '', ['NocoBase']);
    footerLink.href = 'https://example.org/';
    const poweredBy = new FakeElement('div', 'nb-powered-by', ['Powered by ', footerLink]);
    poweredBy.style.display = 'flex';
    const body = new FakeElement('body', '', [titleWrapper, form, poweredBy]);

    let observerCallback: (() => void) | undefined;
    const triggerObserver = () => {
      observerCallback?.();
    };
    const disconnect = vi.fn();
    vi.stubGlobal('MutationObserver', class {
      constructor(cb: () => void) {
        observerCallback = cb;
      }
      observe() {}
      disconnect = disconnect;
    });
    const fakeDocument = {
      title: 'Sign in - NocoBase',
      body,
      querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    };
    vi.stubGlobal('document', fakeDocument);

    const cleanup = enhanceLoginBranding(organization.brandName);

    // Heading replaced in-place preserving child element and Text node identity
    expect(titleWrapper.children).toEqual([h1]);
    expect(h1.childNodes[0]).toBe(originalTextNode);
    expect(h1.textContent).toBe(organization.brandName);
    expect(h1.dataset.swBranding).toBe('true');
    expect(titleWrapper.dataset.swBranding).toBeUndefined();

    // Powered by NocoBase with child <a> hidden with both hidden and display:none
    expect(poweredBy.hidden).toBe(true);
    expect(footerLink.href).toBeNull();
    expect(poweredBy.style.display).toBe('none');
    expect(poweredBy.dataset.swBranding).toBe('powered-by');

    // Form controls remain untouched
    expect(submitBtn.textContent).toBe('NocoBase');
    expect(form.hidden).toBe(false);
    expect(username.hidden).toBe(false);

    // Document title branded
    expect(fakeDocument.title).toBe(`Sign in - ${organization.brandName}`);

    // Late-mounted flat footer node handled via MutationObserver
    const lateFooter = new FakeElement('footer', '', ['Powered by NocoBase']);
    lateFooter.parent = body;
    body.childNodes.push(lateFooter);
    triggerObserver();
    expect(lateFooter.hidden).toBe(true);
    expect(lateFooter.style.display).toBe('none');

    // Cleanup restores heading, title, footers and disconnects observer
    cleanup();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(h1.textContent).toBe('NocoBase');
    expect(h1.dataset.swBranding).toBeUndefined();
    expect(poweredBy.hidden).toBe(false);
    expect(footerLink.href).toBe('https://example.org/');
    expect(poweredBy.style.display).toBe('flex');
    expect(poweredBy.dataset.swBranding).toBeUndefined();
    expect(lateFooter.hidden).toBe(false);
    expect(lateFooter.style.display).toBe('');
    expect(fakeDocument.title).toBe('Sign in - NocoBase');
  });

  it('handles late nested ReadPretty headings and head-only updates without restoring login on navigation', () => {
    const head = new FakeElement('head');
    const body = new FakeElement('body');
    const doc = { head, body, title: 'Loading...', querySelectorAll: (selector: string) => body.querySelectorAll(selector) };
    const location = { pathname: '/signin' };
    vi.stubGlobal('window', { location });
    vi.stubGlobal('document', doc);
    const observe = vi.fn();
    let flush!: () => void;
    vi.stubGlobal('MutationObserver', class {
      constructor(cb: () => void) { flush = cb; }
      observe = observe;
      disconnect() {}
    });
    const cleanup = enhanceLoginBranding('  Example\t  Name ', ' 登录\t');
    expect(observe.mock.calls.map(([target]) => target)).toContain(head);
    const leaf = new FakeElement('div', '', ['NocoBase']);
    const h1 = new FakeElement('h1', '', [new FakeElement('div', 'ant-description-textarea', [leaf])]);
    const original = leaf.childNodes[0];
    body.childNodes.push(h1);
    flush();
    expect(h1.textContent).toBe('Example Name');
    expect(leaf.childNodes[0]).toBe(original);
    doc.title = '登录 - NocoBase';
    flush();
    expect(doc.title).toBe('登录 - Example Name');
    leaf.textContent = 'NocoBase';
    flush();
    expect(h1.textContent).toBe('Example Name');
    location.pathname = '/rd';
    doc.title = 'Next page';
    flush();
    cleanup();
    expect(doc.title).toBe('Next page');
  });

  it('is a safe no-op when brandName is empty or document is unavailable', () => {
    expect(() => enhanceLoginBranding('')()).not.toThrow();
    expect(() => enhanceLoginBranding('   ')()).not.toThrow();
    expect(() => enhanceLoginBranding('SoundWorkbench')()).not.toThrow();
  });
});

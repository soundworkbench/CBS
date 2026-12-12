import { normalizeDocumentTitle } from '../../../../packages/workbench-kit/src/document-title';

const controls = 'form,input,textarea,select,button,[contenteditable="true"]';

export function isLoginPath(pathname: string): boolean {
  return /^\/(?:signin|login)\/?$/.test(pathname);
}

// ReadPretty.TextArea wraps the heading text in two divs. Keep React's nodes intact.
function brandText(root: HTMLElement): Text | undefined {
  if (root.textContent?.trim() !== 'NocoBase') return;
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 3 && child.nodeValue?.trim() === 'NocoBase') return child as Text;
    if (child.nodeType === 1) {
      const match = brandText(child as HTMLElement);
      if (match) return match;
    }
  }
}

export function enhanceLoginBranding(brandName?: string, signIn = 'Sign in'): () => void {
  if (typeof document === 'undefined' || !brandName?.trim()) return () => undefined;
  const name = normalizeDocumentTitle(brandName);
  const title = normalizeDocumentTitle(`${signIn} - ${name}`);
  const originalTitle = document.title;
  const onLogin = () => typeof window === 'undefined' || isLoginPath(window.location.pathname);
  const headings = new Map<Text, { original: string; element: HTMLElement }>();
  const footers = new Map<HTMLElement, { hidden: boolean; display: string }>();
  const links = new Map<HTMLAnchorElement, string>();

  function apply() {
    if (!onLogin()) return;
    if (document.title !== title) document.title = title;
    for (const node of Array.from(document.querySelectorAll<HTMLElement>('h1,h2,[class*="logo"],[class*="title"]'))) {
      if (node.closest(controls) || node.querySelector(controls) || node.querySelector('h1,h2')) continue;
      const text = brandText(node);
      if (!text || text.nodeValue === name) continue;
      headings.set(text, { original: text.nodeValue!, element: node });
      text.nodeValue = name;
      node.dataset.swBranding = 'true';
    }

    for (const node of Array.from(document.querySelectorAll<HTMLElement>('.nb-brand,footer,[class*="powered-by"]'))) {
      if (node.textContent?.trim() !== 'Powered by NocoBase' || node.closest(controls) || node.querySelector(controls)) continue;
      if (!footers.has(node)) footers.set(node, { hidden: node.hidden, display: node.style.display });
      node.hidden = true;
      node.style.display = 'none';
      node.dataset.swBranding = 'powered-by';
      for (const link of Array.from(node.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
        links.set(link, link.getAttribute('href')!);
        link.removeAttribute('href');
      }
    }
  }

  apply();
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(apply);
  const options = { childList: true, subtree: true, characterData: true };
  if (document.body) observer?.observe(document.body, options);
  // The host schedules its title update in a timer after the login form mounts.
  if (document.head) observer?.observe(document.head, options);

  return () => {
    observer?.disconnect();
    headings.forEach(({ original, element }, text) => {
      if (text.nodeValue === name) text.nodeValue = original;
      delete element.dataset.swBranding;
    });
    footers.forEach(({ hidden, display }, node) => {
      node.hidden = hidden;
      node.style.display = display;
      delete node.dataset.swBranding;
    });
    links.forEach((href, link) => {
      if (!link.hasAttribute('href')) link.setAttribute('href', href);
    });
    if (onLogin() && document.title === title) document.title = originalTitle;
  };
}

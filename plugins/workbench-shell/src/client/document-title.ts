import { normalizeDocumentTitle } from '../../../../packages/workbench-kit/src/document-title';
import { inChinese, shellOrganization } from '../shared/catalog';
import type { WorkbenchDomain } from '../shared/registration';
import { pathWithin } from '../shared/validation-lite';

const chineseTitles: Record<string, string> = {
  my: '我的', hub: '经营工作台', rd: '产品工作台', planning: '规划工作台',
  insights: '洞察工作台', design: '设计工作台', platform: '底座工作台',
};

export function workbenchTitle(
  domain: WorkbenchDomain,
  chinese = inChinese,
  brandName?: string,
  brandShortName?: string,
): string {
  const localized = chinese && Object.hasOwn(chineseTitles, domain.id) ? chineseTitles[domain.id] : undefined;
  const title = localized ?? domain.displayTitle ?? domain.shortName;
  const shortBrand = typeof brandShortName === 'string' && brandShortName.trim()
    ? brandShortName.trim()
    : undefined;
  if (shortBrand) {
    return normalizeDocumentTitle(`${title} · ${shortBrand}`);
  }
  const runtimeBrand = typeof brandName === 'string' && brandName.trim()
    ? brandName.trim()
    : (typeof document !== 'undefined' ? document.documentElement?.getAttribute?.('data-sw-brand')?.trim() : undefined);
  const effectiveBrand = runtimeBrand || shellOrganization.brandName;
  return normalizeDocumentTitle(`${title} - ${effectiveBrand}`);
}

export function maintainWorkbenchTitle(
  domain: WorkbenchDomain,
  brandName?: string,
  chinese = inChinese,
  brandShortName?: string,
): () => void {
  return maintainTitle(
    workbenchTitle(domain, chinese, brandName, brandShortName),
    () => pathWithin(window.location.pathname, domain.basePath),
  );
}

export function maintainTitle(title: string, active: () => boolean = () => true): () => void {
  const apply = () => {
    if (active() && document.title !== title) document.title = title;
  };
  apply();
  // Login and native page effects may still write a title after the route commits.
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(apply);
  if (document.head) observer?.observe(document.head, { childList: true, characterData: true, subtree: true });
  // The next route owns its title. Restoring an old value here could clobber it.
  return () => observer?.disconnect();
}

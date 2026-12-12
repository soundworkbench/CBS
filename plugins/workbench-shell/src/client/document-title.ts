import { normalizeDocumentTitle } from '../../../../packages/workbench-kit/src/document-title';
import { inChinese, shellOrganization } from '../shared/catalog';
import { pathWithin, type WorkbenchDomain } from '../shared/registration';

const chineseTitles: Record<string, string> = {
  my: '我的', hub: '经营工作台', rd: '研发工作台', planning: '规划工作台',
  insights: '洞察工作台', platform: '数智底座',
};

export function workbenchTitle(domain: WorkbenchDomain, chinese = inChinese): string {
  const localized = chinese && Object.hasOwn(chineseTitles, domain.id) ? chineseTitles[domain.id] : undefined;
  return normalizeDocumentTitle(`${localized ?? domain.displayTitle ?? domain.shortName} - ${shellOrganization.brandName}`);
}

export function maintainWorkbenchTitle(domain: WorkbenchDomain): () => void {
  return maintainTitle(workbenchTitle(domain), () => pathWithin(window.location.pathname, domain.basePath));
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

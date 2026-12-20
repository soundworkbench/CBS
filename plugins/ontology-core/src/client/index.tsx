import { normalizeDocumentTitle } from '../../../../packages/workbench-kit/src/document-title';
import React from 'react';
import { OntologyRoute } from './OntologyRoute';
import { ontologyWords } from './i18n';
import { Plugin } from '@nocobase/client';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { registerPlatform } from './adapters';
import { OntologyWorkbenchApp } from './OntologyWorkbenchApp';
import { usingHost } from './host-api';
import organization from '../../../../org/default/organization.json';

export class PluginOntologyCoreClient extends Plugin {
  async load() {
    const viewer = () => workbenchRegistry.viewerV1?.getSnapshot() ?? null;
    const api = usingHost(this.app.apiClient, viewer);
    const language = this.app.i18n;
    const locale = () => language?.language || organization.locale;
    const subscribe = (listener: () => void) => {
      language?.on('languageChanged', listener);
      return () => language?.off('languageChanged', listener);
    };
    const useLocale = () => React.useSyncExternalStore(subscribe, locale, locale);
    let unregister = registerPlatform(api, locale());
    if (unregister) subscribe(() => {
      unregister?.();
      unregister = registerPlatform(api, locale());
    });
    const OntologyWorkbenchBlock = () => <OntologyWorkbenchApp api={api} locale={useLocale()} />;
    function OntologyWorkbenchPage() {
      const currentLocale = useLocale();
      React.useLayoutEffect(() => {
        // The shell owns managed titles. Only a standalone page needs a fallback.
        if (document.querySelector('.sw-shell-root[data-sw-domain="platform"]')) return;
        const title = normalizeDocumentTitle(ontologyWords(currentLocale.toLowerCase().startsWith('zh')).title);
        const previousTitle = document.title;
        if (previousTitle === title) return;
        document.title = title;
        return () => {
          if (document.title === title) document.title = previousTitle;
        };
      }, [currentLocale]);
      return <OntologyRoute api={api} locale={currentLocale} />;
    }
    this.app.router.add('ontology-workbench', { path: '/ontology-workbench', Component: OntologyWorkbenchPage });
    this.app.router.add('ontology-workbench:legacy', { path: '/ontology-workbench/*', Component: OntologyWorkbenchPage });
    this.app.router.add('ontology-workbench:platform-root', { path: '/platform', Component: OntologyWorkbenchPage });
    this.app.router.add('ontology-workbench:platform', { path: '/platform/*', Component: OntologyWorkbenchPage });
    this.app.addComponents({ OntologyWorkbenchBlock });
  }
}

export {
  buildOwnerLineOptions,
  formatOwnerLine,
  resolveOwnerLineLabels,
  type OwnerLineLabels,
} from './owner-lines';

export default PluginOntologyCoreClient;

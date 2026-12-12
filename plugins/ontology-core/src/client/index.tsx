import { normalizeDocumentTitle } from '../../../../packages/workbench-kit/src/document-title';
import React from 'react';
import { OntologyRoute } from './OntologyRoute';
import { Plugin } from '@nocobase/client';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { ontologyWorkbenchRegistration } from '../shell-registration';
import { OntologyWorkbenchApp } from './OntologyWorkbenchApp';
import { usingHost } from './host-api';
import organization from '../../../../org/default/organization.json';

export class PluginOntologyCoreClient extends Plugin {
  async load() {
    const viewer = () => workbenchRegistry.viewerV1?.getSnapshot() ?? null;
    const api = usingHost(this.app.apiClient, viewer);
    if (!workbenchRegistry.getSnapshot().some(({ id }) => id === ontologyWorkbenchRegistration.id)) {
      const prefetch = async (path: string) => {
        if (!viewer()?.permissions.includes(path)) return;
        if (path === '/platform') await api.call('listConflicts', { offset: 0 });
        if (path === '/platform/crosswalk') await api.call('listCrosswalk', { offset: 0 });
      };
      workbenchRegistry.register(workbenchRegistry.supportsPrefetch
        ? { ...ontologyWorkbenchRegistration, prefetch } : ontologyWorkbenchRegistration);
    }
    const OntologyWorkbenchBlock = () => <OntologyWorkbenchApp api={api} />;
    function OntologyWorkbenchPage() {
      React.useLayoutEffect(() => {
        // The shell owns managed titles. Only a standalone page needs a fallback.
        if (document.querySelector('.sw-shell-root[data-sw-domain="platform"]')) return;
        const title = normalizeDocumentTitle(organization.locale === 'zh-CN' ? '数智底座' : 'Ontology Workbench');
        const previousTitle = document.title;
        if (previousTitle === title) return;
        document.title = title;
        return () => {
          if (document.title === title) document.title = previousTitle;
        };
      }, []);
      return <OntologyRoute api={api} />;
    }
    this.app.router.add('ontology-workbench', { path: '/ontology-workbench', Component: OntologyWorkbenchPage });
    this.app.router.add('ontology-workbench:legacy', { path: '/ontology-workbench/*', Component: OntologyWorkbenchPage });
    this.app.router.add('ontology-workbench:platform', { path: '/platform/*', Component: OntologyWorkbenchPage });
    this.app.addComponents({ OntologyWorkbenchBlock });
  }
}

export default PluginOntologyCoreClient;

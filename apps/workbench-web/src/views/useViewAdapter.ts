import { useEffect } from 'react';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { workbenchDomainSchema } from '../../../../plugins/workbench-shell/src/shared/validation-lite';
import { useAPIClient, type APIClient } from '../nocobase-compat';

// Standalone views mount without running the native plugins' load() hooks.
// Only register the mounted view's read adapter. Importing a chunk is inert.
export function useViewAdapter(id: string, read: (path: string, client: APIClient) => Promise<void>) {
  const client = useAPIClient();
  useEffect(() => {
    const viewer = workbenchRegistry.viewerV1?.getSnapshot();
    const domain = viewer?.bootstrap.domains.find(item => item.id === id);
    if (!viewer || !domain || !workbenchRegistry.supportsPrefetch ||
        workbenchRegistry.getSnapshot().some(item => item.id === id)) return;
    try {
      return workbenchRegistry.register({
        ...workbenchDomainSchema.parse(domain),
        async prefetch(path) {
          if (workbenchRegistry.viewerV1?.getSnapshot() === viewer && viewer.permissions.includes(path)) {
            await read(path, client);
          }
        },
      });
    } catch {
      // An overlapping host registration must not prevent the page from mounting.
    }
  }, [client, id, read]);
}

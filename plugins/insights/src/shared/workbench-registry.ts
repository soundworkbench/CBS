import { pathWithin, workbenchRegistrationSchema, type WorkbenchRegistration } from './workbench-registration';

export interface WorkbenchRegistry {
  readonly viewerV1?: import('../client/viewer').ViewerStore;
  readonly supportsPrefetch?: boolean;
  register(registration: WorkbenchRegistration & { prefetch?(path: string): Promise<void> }): () => void;
  getSnapshot(): readonly WorkbenchRegistration[];
  subscribe(listener: () => void): () => void;
}

function routes(registration: WorkbenchRegistration): string[] {
  return [registration.basePath, ...(registration.legacyPaths ?? [])];
}

export function createWorkbenchRegistry(): WorkbenchRegistry {
  let snapshot: readonly WorkbenchRegistration[] = [];
  const listeners = new Set<() => void>();

  function publish(next: readonly WorkbenchRegistration[]) {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  return {
    register(registration) {
      const parsed = workbenchRegistrationSchema.parse(registration);
      const paths = routes(parsed);
      const conflicts = snapshot.some((existing) => existing.id === parsed.id ||
        routes(existing).some((base) => paths.some((path) => pathWithin(path, base) || pathWithin(base, path))));
      if (conflicts) throw new Error(`Conflicting workbench registration: ${parsed.id}`);

      publish([...snapshot, parsed]);
      return () => {
        if (snapshot.includes(parsed)) publish(snapshot.filter((item) => item !== parsed));
      };
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

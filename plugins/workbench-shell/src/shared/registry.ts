import type { WorkbenchRegistration } from './registration';
import { pathWithin, workbenchRegistrationSchema } from './validation-lite';

export interface WorkbenchRegistry {
  readonly supportsPrefetch?: boolean;
  register(registration: WorkbenchRegistration): () => void;
  getSnapshot(): readonly WorkbenchRegistration[];
  subscribe(listener: () => void): () => void;
}

export function createWorkbenchRegistry(): WorkbenchRegistry {
  let registrations: readonly WorkbenchRegistration[] = [];
  const listeners = new Set<() => void>();
  const publish = (next: readonly WorkbenchRegistration[]) => {
    registrations = next;
    for (const listener of listeners) listener();
  };
  const routes = (domain: WorkbenchRegistration) => [domain.basePath, ...(domain.legacyPaths ?? [])];

  return {
    supportsPrefetch: true,
    register(registration) {
      const domain = workbenchRegistrationSchema.parse(registration);
      if (registrations.some((existing) => existing.id === domain.id ||
        routes(existing).some((base) => routes(domain).some((path) =>
          pathWithin(path, base) || pathWithin(base, path))))) {
        throw new Error('Conflicting workbench registration: ' + domain.id);
      }
      publish([...registrations, domain]);
      return () => publish(registrations.filter((existing) => existing !== domain));
    },
    getSnapshot: () => registrations,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

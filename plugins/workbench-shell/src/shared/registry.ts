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
  const overlaps = (a: string, b: string) => pathWithin(a, b) || pathWithin(b, a);
  const legacyConflictsWithBase = (legacy: string, base: string) => legacy === base || pathWithin(base, legacy);
  const conflicts = (existing: WorkbenchRegistration, domain: WorkbenchRegistration) => {
    if (existing.id === domain.id || overlaps(existing.basePath, domain.basePath)) return true;
    const existingLegacy = existing.legacyPaths ?? [];
    const domainLegacy = domain.legacyPaths ?? [];
    return existingLegacy.some((legacy) => legacyConflictsWithBase(legacy, domain.basePath)) ||
      domainLegacy.some((legacy) => legacyConflictsWithBase(legacy, existing.basePath)) ||
      existingLegacy.some((a) => domainLegacy.some((b) => overlaps(a, b)));
  };

  return {
    supportsPrefetch: true,
    register(registration) {
      const domain = workbenchRegistrationSchema.parse(registration);
      if (registrations.some((existing) => conflicts(existing, domain))) {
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

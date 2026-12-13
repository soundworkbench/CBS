import { z } from 'zod';
import { hasContactData } from '../../../workbench-shell/src/shared/registration.js';

const label = z.string().trim().min(1).max(100).refine(text => !hasContactData(text));
const entry = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,95}$/),
  name: label,
  group: label,
}).strict();
export type DirectoryEntry = z.infer<typeof entry>;

export function directory(input: unknown) {
  const entries = z.array(entry).max(1000).parse(input);
  if (new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('Duplicate catalog ID');
  return entries;
}

export function findEntries(entries: DirectoryEntry[], query: string) {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query);
  if (!term || term.length > 100 || hasContactData(term)) return [];
  return entries.filter(item => [item.id, item.name, item.group].some(value => normalize(value).includes(term)));
}

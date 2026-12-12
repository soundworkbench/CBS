import { z } from 'zod';

export const rdSchemaName = z.string().max(63).regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/);

const schema = z.object({
  SAP_LIVE_WRITE_ENABLED: z.literal('false').default('false'),
  ONTOLOGY_SPLINK_WORKER_URL: z.string().url().default('http://127.0.0.1:18790').refine((value) => {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
      !url.search && !url.hash;
  }, 'Expected an HTTP(S) service URL without credentials'),
  ONTOLOGY_SPLINK_TIMEOUT_MS: z.coerce.number().int().positive().max(300_000).default(60_000),
  ONTOLOGY_ACTION_REQUIRE_CONFIRMATION: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  ONTOLOGY_READONLY_RD_SCHEMA: rdSchemaName.default('public'),
});

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error('Invalid ontology environment: ' + parsed.error.issues.map((issue) => issue.path.join('.')).join(', '));
  }
  return parsed.data;
}

export type OntologyConfig = ReturnType<typeof readConfig>;

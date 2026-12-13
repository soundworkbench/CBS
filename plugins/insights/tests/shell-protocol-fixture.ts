import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import * as schema from '../src/shared/workbench-registration';
import { createWorkbenchRegistry } from '../src/shared/workbench-registry';

type Protocol = Pick<typeof schema,
  'workbenchDomainSchema' | 'workbenchRegistrationSchema' | 'shellSearchResultSchema' | 'shellPendingSummarySchema'
> & { createWorkbenchRegistry: typeof createWorkbenchRegistry };

export function shellProtocol(): Protocol {
  const reference = process.env.INSIGHTS_SHELL_PROTOCOL_DIR;
  if (!reference) return { ...schema, createWorkbenchRegistry };
  const { outputFiles } = buildSync({
    stdin: {
      contents: "export * from './registration'; export { createWorkbenchRegistry } from './registry';",
      resolveDir: reference,
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', external: ['zod'],
  });
  const module = { exports: {} };
  runInNewContext(outputFiles[0].text, {
    module, exports: module.exports, require: createRequire(import.meta.url), URL,
  });
  return module.exports as Protocol;
}

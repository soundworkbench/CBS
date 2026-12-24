import { mergeConfig } from 'vitest/config';
import config from '../../../vitest.config';

// Extend the repository suite to include tests colocated with the server module.
export default mergeConfig(config, { test: { include: ['src/server/ipd-ops/**/*.test.ts'] } });

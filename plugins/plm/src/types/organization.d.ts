import type { InsightAdapterEnv } from '../server/intel-intake/ssrf-guard';

declare global {
  namespace NodeJS {
    interface ProcessEnv extends InsightAdapterEnv {}
  }
}

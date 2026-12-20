import { deferPanel } from '../../deferPanel';

export const GitVaultWorkbenchLazy = deferPanel(() => import('./GitVaultWorkbenchLazy.js').then(m => m.GitVaultWorkbenchLazy));

import type { DirectoryEntry } from './directory.js';
export type WorkspaceMode = 'run' | 'build';
export type AuthUser = { name: string };
export type AuthMeResponse = { authenticated: boolean; user: AuthUser };
export type HubSummaryResponse = { entries: DirectoryEntry[] };
export type BuildOverviewResponse = { stages: Record<string, string> };

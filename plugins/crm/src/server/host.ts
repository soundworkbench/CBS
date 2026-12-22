import type { RoleState } from '../../../workbench-shell/src/server/roles';

export interface CrmDatabase {
  sequelize: {
    query(sql: string, options?: { transaction?: object; bind?: unknown[] }): Promise<[unknown[], unknown]>;
    transaction<T>(callback: (transaction: object) => Promise<T>): Promise<T>;
  };
  getRepository(name: 'rolesUsers'): {
    find(options: object): Promise<{ roleName: string; default?: boolean }[]>;
  };
  getCollection(name: 'roles'): {
    model: { findOrCreate(options: object): Promise<unknown> };
  };
}

export interface Session extends RoleState {
  currentUser?: { id?: unknown; isGuest?: boolean; apiKey?: unknown };
  apiKey?: unknown;
  impersonating?: boolean;
  impersonatorId?: unknown;
}

export interface Context {
  state: Session;
  headers?: Record<string, unknown>;
  action?: { resourceName?: string };
  body?: unknown;
  withoutDataWrapping?: boolean;
  set(name: string, value: string): void;
}

export interface CrmApp {
  resourceManager: {
    use(handler: (ctx: Context, next: () => Promise<void>) => Promise<void>, options: object): void;
    define(resource: { name: string; actions: Record<string, (ctx: Context) => Promise<void>> }): void;
  };
  acl: { allow(resource: string, actions: string[], role: 'loggedIn'): void };
}

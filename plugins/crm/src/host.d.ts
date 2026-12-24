declare module '@crm/style' {
  const css: string;
  export default css;
}

declare module '@nocobase/client' {
  export class Plugin {
    app: {
      router: {
        add(name: string, route: { path: string; Component: import('react').ComponentType }): void;
        router?: { navigate?(path: string, options: { replace: boolean }): void };
      };
    };
  }
}

declare module '@nocobase/database' {
  export interface Database {
    collection(definition: object): unknown;
    getCollection(name: string): unknown;
    getRepository(name: string): {
      find(options: object): Promise<Record<string, unknown>[]>;
      findOne(options: object): Promise<unknown>;
      create(options: object): Promise<unknown>;
    };
    sequelize: {
      transaction<T>(fn: (tx: object) => Promise<T>): Promise<T>;
      query(sql: string, options: { transaction: object }): Promise<unknown>;
    };
  }
}

declare module '@nocobase/server' {
  export interface ActionContext {
    state: {
      currentUser?: { id?: unknown };
      currentRole?: unknown;
      currentRoles?: unknown;
      authTokenRole?: unknown;
      isApiKey?: boolean;
      impersonating?: boolean;
    };
    action?: { resourceName?: string; actionName?: string };
    headers: Record<string, unknown>;
    request: { method: string };
    query?: Record<string, unknown>;
    body?: unknown;
    set(name: string, value: string): void;
    throw(status: number, code: string): never;
  }
  export type Handler = (ctx: ActionContext, next: () => Promise<void>) => Promise<void>;
  export class Plugin {
    db: import('@nocobase/database').Database;
    app: {
      use(handler: (ctx: never, next: () => Promise<unknown>) => Promise<unknown>, options: { tag: string; before: string[] }): void;
      resourceManager: {
        define(config: { name: string; actions: Record<string, Handler>; only: string[] }): void;
        use(handler: Handler, options: { tag: string; before: string; after: string }): void;
      };
      acl: {
        allow(resource: string, actions: string[], role: 'loggedIn'): void;
        use(handler: Handler): void;
      };
    };
  }
}

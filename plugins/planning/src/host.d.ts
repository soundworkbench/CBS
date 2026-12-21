declare module '@nocobase/utils' {
  export function getAuthCookieName(type: 'role' | 'authToken', appName?: string): string;
}

declare module '@nocobase/server' {
  type Sequelize = import('./server/database').HostSequelize;
  type Middleware = ReturnType<typeof import('./server/mcp/http').planningMcpMiddleware>;

  interface Database {
    collection(definition: object): unknown;
    sequelize: Sequelize;
    options: { schema?: string };
    getRepository(name: 'users'): { find(options: object): Promise<{ username?: string }[]> } | undefined;
    getRepository(name: string): { find(options: object): Promise<{ roleName: string }[]>; create(options: object): Promise<unknown> } | undefined;
  }

  export class Plugin {
    app: {
      db: Database;
      use(middleware: Middleware, order: { tag: string; before: string[] }): unknown;
      resourceManager: {
        define(options: { name: string; actions: Record<string, import('./server/workbench/routes').WorkbenchAction> }): void;
        use(middleware: ReturnType<typeof import('./server/workbench/roles').prepareWorkbenchRoles>,
          order: { tag: string; after: string; before: string }): void;
      };
      acl: {
        allow(resource: string, actions: string[], role: 'loggedIn'): void;
        use(middleware: (ctx: { action?: { resourceName?: string }; throw(status: number): never }, next: () => Promise<unknown>) => Promise<void>): void;
      };
    };
    db: Database;
  }

  export class Migration {
    app: Plugin['app'];
  }
}

declare module '@nocobase/client' {
  type Location = import('./client/Workbench').Location;
  type Router = {
    state: { location: Location };
    subscribe(listener: () => void): () => void;
    navigate(path: string, options: { replace: true }): Promise<void>;
  };
  type Component = import('react').ComponentType;
  export class Plugin {
    app: {
      apiClient: import('./client/api').HostApiClient;
      router: { router?: Router; add(name: string, route: { path: string; Component: Component }): void };
      addComponents?(components: Record<string, Component>): void;
    };
  }
}

declare module '@planning/scoped-css' {
  const styles: string;
  export default styles;
}

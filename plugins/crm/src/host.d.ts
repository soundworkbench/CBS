declare module '@nocobase/server' {
  export class Plugin {
    app: import('./server/host').CrmApp;
    db: import('./server/host').CrmDatabase;
  }
}

declare module '@nocobase/client' {
  export class Plugin {
    app: {
      apiClient: {
        request(options: { url: string; method: 'get'; signal: AbortSignal }): Promise<{
          data?: { data?: { canAccess?: boolean } };
        }>;
      };
      router: {
        router?: { navigate(path: string, options: { replace: boolean }): Promise<void> };
        add(name: string, route: { path: string; Component: () => JSX.Element | null }): void;
      };
    };
  }
}
declare module '@crm/style' {
  const css: string;
  export default css;
}

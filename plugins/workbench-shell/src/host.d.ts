declare module '@nocobase/server' {
  export class Plugin {
    app: import('./server/index').HostApp;
    db: import('./server/index').HostDatabase;
  }
}

declare module '@nocobase/client' {
  export function useCurrentUserContext(): import('./client/viewer').HostProfile | undefined;
  export class Plugin {
    app: import('./client/index').ClientHost;
  }
}

declare module '@nocobase/server' {
  export class Plugin {
    app: import('./server/plugin').HostApp;
    db: import('./server/store').HostDatabase;
  }
}

declare module '@nocobase/client' {
  export class Plugin {
    app: import('./client/host-api').ClientHost;
  }
}

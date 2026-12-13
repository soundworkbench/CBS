declare module '@nocobase/server' {
  export class Plugin {
    app: import('./server/plugin').ServerHost;
    db: import('./server/plugin').PluginDatabase;
  }
}

declare module '@nocobase/client' {
  export class Plugin {
    app: import('./client').ClientHost;
  }
}

declare module '@insights/style' {
  const css: string;
  export default css;
}

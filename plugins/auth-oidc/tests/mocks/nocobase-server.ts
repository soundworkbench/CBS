export class Plugin {
  app: Record<string, unknown>;
  db: unknown;
  constructor(app: { db: unknown }) {
    this.app = app;
    this.db = app.db;
  }
}

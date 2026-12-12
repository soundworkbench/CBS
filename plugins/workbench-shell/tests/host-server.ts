import type { HostApp, HostDatabase } from '../src/server/index';

export class Plugin {
  constructor(public app: HostApp, public db: HostDatabase) {}
}

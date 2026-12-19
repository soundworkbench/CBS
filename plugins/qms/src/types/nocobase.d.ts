declare module '@nocobase/database' {
  export interface CollectionFieldOptions {
    type: string;
    name: string;
    unique?: boolean;
    allowNull?: boolean;
    defaultValue?: unknown;
    index?: boolean;
    interface?: string;
    uiSchema?: {
      type?: string;
      title?: string;
      'x-component'?: string;
      'x-component-props'?: Record<string, unknown>;
      enum?: Array<{ value: string; label: string; color?: string }>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  }

  export interface CollectionOptions {
    name: string;
    title?: string;
    createdAt?: boolean;
    updatedAt?: boolean;
    indexes?: Array<{
      fields: string[];
      unique?: boolean;
      name?: string;
    }>;
    fields: CollectionFieldOptions[];
    [key: string]: unknown;
  }

  export interface Repository {
    find(options?: Record<string, unknown>): Promise<unknown[]>;
    findOne(options?: Record<string, unknown>): Promise<unknown | null>;
    count(options?: Record<string, unknown>): Promise<number>;
    create(options: Record<string, unknown>): Promise<unknown>;
    update(options: Record<string, unknown>): Promise<unknown>;
    destroy(options: Record<string, unknown>): Promise<unknown>;
  }

  export interface Collection {
    name: string;
    model: {
      findAll(options?: Record<string, unknown>): Promise<unknown[]>;
      findOne(options?: Record<string, unknown>): Promise<unknown | null>;
      count(options?: Record<string, unknown>): Promise<number>;
      create(values: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
      update(values: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
      destroy(options?: Record<string, unknown>): Promise<number>;
      addHook?(hookName: string, fn: (...args: unknown[]) => unknown): void;
      [key: string]: unknown;
    };
    repository: Repository;
  }

  export class Database {
    sequelize?: {
      getDialect?(): string;
      query(sql: string, options?: Record<string, unknown>): Promise<unknown>;
      transaction?<T>(fn: (t: unknown) => Promise<T>): Promise<T>;
      [key: string]: unknown;
    };
    collection(options: CollectionOptions): Collection;
    getCollection(name: string): Collection | undefined;
    getRepository(name: string): Repository | undefined;
    [key: string]: unknown;
  }

  export function defineCollection(options: CollectionOptions): CollectionOptions;
}

declare module '@nocobase/server' {
  import type { Database } from '@nocobase/database';

  export interface ActionContext {
    method?: string;
    header?: Record<string, string | string[] | undefined>;
    headers?: Record<string, string | string[] | undefined>;
    get?(field: string): string;
    request?: {
      method?: string;
      header?: Record<string, string | string[] | undefined>;
      headers?: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
      query?: Record<string, unknown>;
      path?: string;
      url?: string;
      ip?: string;
      get?(field: string): string;
      [key: string]: unknown;
    };
    response?: {
      status?: number;
      body?: unknown;
      header?: Record<string, string | string[] | undefined>;
      headers?: Record<string, string | string[] | undefined>;
      set?(field: string | Record<string, string | string[]>, value?: string | string[]): void;
      get?(field: string): string;
      append?(field: string, value: string | string[]): void;
      remove?(field: string): void;
      [key: string]: unknown;
    };
    action?: {
      resourceName?: string;
      actionName?: string;
      params?: Record<string, unknown>;
    };
    state: Record<string, unknown>;
    status: number;
    body: unknown;
    withoutDataWrapping?: boolean;
    set?(field: string | Record<string, string | string[]>, value?: string | string[]): void;
    [key: string]: unknown;
  }

  interface ActionManager {
    isDefined?(name: string): boolean;
    getAction?(resource: string, name: string): {
      clone(): {
        resourceName: string;
        actionName: string;
        params?: Record<string, unknown>;
        mergeParams(params: Record<string, unknown>): void;
        setContext(ctx: ActionContext): void;
        execute(ctx: ActionContext, next: () => Promise<void>): Promise<void>;
      };
    } | undefined;
  }

  export interface ServerApplication {
    on?(event: string, listener: (payload: unknown) => Promise<void>): void;
    off?(event: string, listener: (payload: unknown) => Promise<void>): void;
    db: Database;
    resourceManager: ActionManager & {
      use(
        middleware: (ctx: ActionContext, next: () => Promise<void>) => Promise<void>,
        options: { tag: string; after: string; before: string },
      ): void;
    };
    log?: {
      info?(...args: unknown[]): void;
      warn?(...args: unknown[]): void;
      error?(...args: unknown[]): void;
    };
    resourcer: ActionManager & {
      define(options: {
        name: string;
        actions: Record<string, (ctx: ActionContext, next: () => Promise<void>) => Promise<void>>;
      }): void;
      use?(middleware: (ctx: ActionContext, next: () => Promise<void>) => Promise<void>): void;
    };
    acl: {
      allow(resource: string, actions: string | string[], condition?: string): void;
    };
    [key: string]: unknown;
  }

  export class Plugin {
    app: ServerApplication;
    db: Database;
    beforeLoad?(): Promise<void> | void;
    load?(): Promise<void> | void;
    afterDisable?(): Promise<void> | void;
  }
}

declare module '@nocobase/client' {
  import type { ComponentType } from 'react';

  export interface ClientRouter {
    add(name: string, route: { path: string; Component: ComponentType }): void;
    router?: {
      state?: { location?: { pathname: string; search: string; hash: string } };
      navigate?: (to: string, opts?: { replace?: boolean }) => void;
    };
  }

  export interface ClientApplication {
    router: ClientRouter;
    [key: string]: unknown;
  }

  export class Plugin {
    app: ClientApplication;
    load?(): Promise<void> | void;
    afterDisable?(): Promise<void> | void;
  }
}

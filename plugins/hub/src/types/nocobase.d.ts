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
    sortable?: boolean | string;
    autoGenId?: boolean;
    createdAt?: boolean;
    updatedAt?: boolean;
    createdBy?: boolean;
    updatedBy?: boolean;
    indexes?: Array<{
      fields: string[];
      unique?: boolean;
      name?: string;
    }>;
    fields: CollectionFieldOptions[];
    [key: string]: unknown;
  }

  export interface Repository {
    find(options?: Record<string, unknown>): Promise<any[]>;
    findOne(options?: Record<string, unknown>): Promise<any | null>;
    count(options?: Record<string, unknown>): Promise<number>;
    create(options: Record<string, unknown>): Promise<any>;
    createMany?(options: Record<string, unknown>): Promise<any[]>;
    update(options: Record<string, unknown>): Promise<any>;
    destroy(options: Record<string, unknown>): Promise<any>;
    updateOrCreate?(options: Record<string, unknown>): Promise<any>;
  }

  export interface Collection {
    name: string;
    model: {
      sync(options: { force: boolean; alter: boolean }): Promise<unknown>;
      findAll(options?: Record<string, unknown>): Promise<any[]>;
      findOne(options?: Record<string, unknown>): Promise<any | null>;
      count(options?: Record<string, unknown>): Promise<number>;
      create(values: Record<string, unknown>, options?: Record<string, unknown>): Promise<any>;
      bulkCreate(values: Array<Record<string, unknown>>, options?: Record<string, unknown>): Promise<any[]>;
      update(values: Record<string, unknown>, options?: Record<string, unknown>): Promise<any>;
      destroy(options?: Record<string, unknown>): Promise<number>;
      upsert?(values: Record<string, unknown>, options?: Record<string, unknown>): Promise<any>;
      [key: string]: any;
    };
    repository: Repository;
  }

  export class Database {
    sequelize: {
      transaction<T>(fn: (t: any) => Promise<T>): Promise<T>;
      transaction(): Promise<{ commit(): Promise<void>; rollback(): Promise<void> }>;
      query(sql: string, options?: Record<string, unknown>): Promise<any>;
      [key: string]: any;
    };
    collection(options: CollectionOptions): Collection;
    getCollection(name: string): Collection | undefined;
    getRepository(name: string): Repository;
    import(options: { directory: string }): Promise<any>;
    sync(options?: Record<string, unknown>): Promise<void>;
    [key: string]: any;
  }

  export function defineCollection(options: CollectionOptions): CollectionOptions;
}

declare module '@nocobase/server' {
  import type { Database } from '@nocobase/database';

  export interface ActionContext {
    action: {
      params: {
        values?: Record<string, unknown>;
        filterByTk?: string | number;
        filter?: Record<string, unknown>;
        [key: string]: unknown;
      };
      [key: string]: any;
    };
    request: {
      method: string;
      url?: string;
      query: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
      headers: Record<string, string | string[] | undefined>;
      [key: string]: any;
    };
    state: {
      currentUser?: {
        id: number | string;
        nickname?: string;
        username?: string;
        email?: string;
        roles?: Array<string | { name?: string; roleName?: string }>;
        [key: string]: unknown;
      };
      currentRole?: string;
      currentRoles?: Array<string | { name?: string; roleName?: string }>;
      [key: string]: unknown;
    };
    headers: Record<string, string | string[] | undefined>;
    status: number;
    body: unknown;
    db: Database;
    auth?: {
      check?(): Promise<any>;
      [key: string]: any;
    };
    throw?(status: number, message?: string): never;
    [key: string]: any;
  }

  export type ActionHandler = (ctx: ActionContext, next: () => Promise<void>) => Promise<void> | void;

  export interface Application {
    db: Database;
    resourceManager: object;
    resourcer: {
      define(options: {
        name: string;
        actions: Record<string, ActionHandler | { handler: ActionHandler; [key: string]: unknown }>;
        [key: string]: unknown;
      }): void;
      registerActionHandlers?(handlers: Record<string, ActionHandler>): void;
      [key: string]: any;
    };
    acl: {
      allow(resourceName: string, actionNames: string | string[],
        condition?: string | ((ctx: any) => boolean | Promise<boolean>)): void;
      registerSnippet?(snippet: Record<string, unknown>): void;
      [key: string]: any;
    };
    log?: {
      info(...args: unknown[]): void;
      warn(...args: unknown[]): void;
      error(...args: unknown[]): void;
      debug?(...args: unknown[]): void;
    };
    on?(event: string, listener: (...args: any[]) => any): void;
    [key: string]: any;
  }

  export class Plugin {
    app: Application;
    db: Database;
    options: Record<string, unknown>;
    constructor(app: Application, options?: Record<string, unknown>);
    afterAdd(): Promise<void> | void;
    beforeLoad(): Promise<void> | void;
    load(): Promise<void> | void;
    install(options?: Record<string, unknown>): Promise<void> | void;
    afterEnable(): Promise<void> | void;
    afterDisable(): Promise<void> | void;
    upgrade?(): Promise<void> | void;
    afterStart?(): Promise<void> | void;
    remove(): Promise<void> | void;
  }
}

declare module '@nocobase/client' {
  import type { ComponentType, ReactNode } from 'react';

  export interface APIClientLike {
    request<T = any>(config: {
      url?: string;
      method?: string;
      params?: Record<string, unknown>;
      signal?: AbortSignal;
      data?: unknown;
      headers?: Record<string, string>;
      [key: string]: unknown;
    }): Promise<{ data: T; status?: number }>;
    resource?(name: string): {
      [action: string]: (params?: Record<string, unknown>) => Promise<{ data: any }>;
    };
    auth?: {
      getToken?(): string | null;
    setToken?(token: string | null): void;
      getRole?(): string | null;
      [key: string]: unknown;
    };
    [key: string]: any;
  }

  export interface ClientApplication {
    router: {
      add(name: string, route: { path: string; Component?: ComponentType<any>; element?: ReactNode; [key: string]: unknown }): void;
      router?: {
        state?: { location?: Pick<Location, 'pathname' | 'search' | 'hash'> };
        navigate(path: string, options?: { replace?: boolean }): Promise<void>;
        subscribe?(listener: () => void): () => void;
      };
      [key: string]: any;
    };
    addComponents(components: Record<string, ComponentType<any>>): void;
    schemaInitializerManager?: {
      has?(name: string): boolean;
      get?(name: string): { add?(name: string, item: Record<string, unknown>): void; [key: string]: any } | undefined;
      addItem?(initializerName: string, itemName: string, item: Record<string, unknown>): void;
      [key: string]: any;
    };
    pluginSettingsManager?: {
      add(name: string, options: Record<string, unknown>): void;
      [key: string]: any;
    };
    addPinnedPlugin?: (options: Record<string, unknown>) => void;
    apiClient?: APIClientLike;
    [key: string]: any;
  }

  export class Plugin {
    app: ClientApplication;
    router: ClientApplication['router'];
    schemaInitializerManager: ClientApplication['schemaInitializerManager'];
    pluginSettingsManager: ClientApplication['pluginSettingsManager'];
    constructor(options: any, app: ClientApplication);
    afterAdd(): Promise<void> | void;
    beforeLoad(): Promise<void> | void;
    load(): Promise<void> | void;
  }

  export function useAPIClient(): APIClientLike;
  export function useCurrentUserContext(): { loading?: boolean; data?: { data?: Record<string, any> | null } } | null | undefined;
}

declare module 'antd' {
  import type { ComponentType } from 'react';
  export const Button: ComponentType<any>;
  export const Tooltip: ComponentType<any>;
}

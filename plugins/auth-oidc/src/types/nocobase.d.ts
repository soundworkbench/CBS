declare module '@nocobase/server' {
  export interface ActionContext {
    req?: Pick<import('node:http').IncomingMessage, 'headersDistinct'>;
    request?: {
      method?: string;
      headers?: Record<string, string | string[] | undefined>;
      query?: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
      protocol?: string;
      secure?: boolean;
      ip?: string;
    };
    method?: string;
    headers?: Record<string, string | string[] | undefined>;
    query?: Record<string, string | string[] | undefined>;
    action?: {
      params?: Record<string, unknown>;
    };
    status: number;
    body: unknown;
    withoutDataWrapping?: boolean;
    get?: (field: string) => string;
    set: (field: string, value: string | string[]) => void;
    append?: (field: string, value: string | string[]) => void;
    redirect: (url: string) => void;
    app?: NocoBaseApplication;
    db?: NocoBaseDatabase;
    logger?: NocoBaseLogger;
  }

  export type ActionHandler = (ctx: ActionContext, next: () => Promise<void>) => Promise<void> | void;

  export interface NocoBaseLogger {
    info?: (...args: unknown[]) => void;
    warn?: (...args: unknown[]) => void;
    error?: (...args: unknown[]) => void;
    debug?: (...args: unknown[]) => void;
  }

  export interface NocoBaseRepository {
    findOne(options?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
    find?(options?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
    count?(options?: Record<string, unknown>): Promise<number>;
    create(options: { values: Record<string, unknown>; transaction?: object }): Promise<Record<string, unknown>>;
    update?(options: { filterByTk?: unknown; filter?: Record<string, unknown>; values: Record<string, unknown>; transaction?: object }): Promise<unknown>;
  }

  export interface NocoBaseCollection {
    repository: NocoBaseRepository;
    model?: { findAll?: () => Promise<unknown[]> };
  }

  export interface NocoBaseDatabase {
    getRepository(name: string): NocoBaseRepository | undefined;
    getCollection?(name: string): NocoBaseCollection | undefined;
    sequelize?: {
      query?(sql: string, options: { type: 'SELECT' } | { bind: string[] }): Promise<unknown>;
      transaction?<T>(callback: (transaction: object) => Promise<T>): Promise<T>;
    };
  }

  export interface NocoBaseAuthInstance {
    signNewToken?(userId: number | string, options?: Record<string, unknown>): Promise<string> | string;
    check?(): Promise<Record<string, unknown> | null>;
  }

  export interface NocoBaseAuthManager {
    jwt: {
      sign(payload: Record<string, unknown>): string | Promise<string>;
      decode?(token: string): Promise<Record<string, unknown>> | Record<string, unknown>;
    };
    get?(name: string, ctx: ActionContext): Promise<NocoBaseAuthInstance> | NocoBaseAuthInstance;
    registerTypes(
      authType: string,
      authConfig: {
        auth: unknown;
        title?: string;
      },
    ): void;
  }

  export interface NocoBaseApplication {
    db: NocoBaseDatabase;
    logger?: NocoBaseLogger;
    authManager: NocoBaseAuthManager;
    resourcer: {
      define(options: {
        name: string;
        actions: Record<string, ActionHandler | { handler: ActionHandler }>;
      }): void;
    };
    acl: {
      allow(resourceName: string, actionNames: string | string[], condition?: string): void;
    };
    on?(event: string, listener: (...args: unknown[]) => unknown): void;
  }

  export class Plugin {
    app: NocoBaseApplication;
    db: NocoBaseDatabase;
    log?: NocoBaseLogger;
    constructor(app: NocoBaseApplication, options?: Record<string, unknown>);
    afterAdd(): Promise<void> | void;
    beforeLoad(): Promise<void> | void;
    load(): Promise<void> | void;
    install(): Promise<void> | void;
    afterEnable(): Promise<void> | void;
    afterDisable(): Promise<void> | void;
    remove(): Promise<void> | void;
  }
}

declare module '@nocobase/auth' {
  import type { ActionContext, NocoBaseCollection, NocoBaseRepository } from '@nocobase/server';

  export interface AuthConfig {
    authenticator: Record<string, unknown>;
    userCollection?: NocoBaseCollection;
    ctx: ActionContext;
  }

  export class BaseAuth {
    ctx: ActionContext;
    authenticator: Record<string, unknown>;
    userCollection: NocoBaseCollection;
    readonly userRepository: NocoBaseRepository;
    constructor(config: AuthConfig);
    validate(): Promise<Record<string, unknown> | null>;
    check(): Promise<Record<string, unknown> | null>;
    signNewToken?(userId: number | string, options?: Record<string, unknown>): Promise<string> | string;
    signIn(): Promise<{ user: Record<string, unknown>; token: string }>;
    signOut(): Promise<void>;
  }
}

declare module '@nocobase/client' {
  import type React from 'react';

  export interface APIClientAuth {
    token?: string;
    getToken?(): string | null | undefined;
    setToken(token: string): void;
    setAuthenticator?(name: string): void;
    setRole?(role: string): void;
  }

  export interface APIClient {
    auth: APIClientAuth;
    request<T = unknown>(config: {
      url: string;
      method?: string;
      params?: Record<string, unknown>;
      data?: unknown;
      withCredentials?: boolean;
      skipAuth?: boolean;
    }): Promise<{ data?: T }>;
  }

  export interface AuthenticatorRecord {
    name: string;
    authType: string;
    title?: string;
    description?: string;
    options?: {
      public?: Record<string, unknown>;
      [key: string]: unknown;
    };
  }

  export interface AuthTypeRegistration {
    label?: string;
    title?: string;
    getAuthType?: () => string;
    components?: {
      SignInButton?: React.ComponentType<{ authenticator?: AuthenticatorRecord }>;
      SignInForm?: React.ComponentType<{ authenticator?: AuthenticatorRecord }>;
      SignUpForm?: React.ComponentType<{ authenticator?: AuthenticatorRecord }>;
      AdminSettingsForm?: React.ComponentType<Record<string, unknown>>;
    };
  }

  export interface ClientApplication {
    router?: { router?: { subscribe(listener: () => void): () => void } };
    apiClient: APIClient;
    pm: {
      get(plugin: string | unknown): {
        registerType?(authType: string, options: AuthTypeRegistration): void;
      } | undefined;
    };
    addProvider?(component: React.ComponentType<{ children?: React.ReactNode }>, props?: Record<string, unknown>): void;
    addComponents?(components: Record<string, React.ComponentType<any>>): void;
  }

  export class Plugin {
    app: ClientApplication;
    constructor(app: ClientApplication, options?: Record<string, unknown>);
    afterAdd(): Promise<void> | void;
    beforeLoad(): Promise<void> | void;
    load(): Promise<void> | void;
  }

  export function useAPIClient(): APIClient;
}

declare module 'antd' {
  import type React from 'react';
  export const Alert: React.ComponentType<Record<string, unknown>>;
  export const Button: React.ComponentType<Record<string, unknown>>;
  export const Descriptions: React.ComponentType<Record<string, unknown>> & {
    Item: React.ComponentType<Record<string, unknown>>;
  };
  export const Space: React.ComponentType<Record<string, unknown>>;
  export const Tag: React.ComponentType<Record<string, unknown>>;
  export const Typography: {
    Text: React.ComponentType<Record<string, unknown>>;
    Paragraph: React.ComponentType<Record<string, unknown>>;
  };
}

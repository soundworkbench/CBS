import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const pluginRoot = resolve(__dirname, '..');
const requireFromRoot = createRequire(import.meta.url);

describe('Built NocoBase 2.2.57 bundles (server CJS + client UMD/AMD + externalVersion)', () => {
  it('verifies dist/externalVersion.js matches NocoBase 2.2.57 host runtime', () => {
    const ext = requireFromRoot(resolve(pluginRoot, 'dist/externalVersion.js'));
    expect(ext).toEqual({
      react: '18.2.0',
      'react-dom': '18.2.0',
      antd: '5.24.2',
      '@nocobase/client': '2.2.57',
    });
  });

  it('loads server.js cleanly as CommonJS with mocked @nocobase/server & @nocobase/auth', async () => {
    const Module = requireFromRoot('node:module');
    const originalLoad = Module._load;

    class MockPlugin {
      app: unknown;
      db: unknown;
      constructor(app: { db: unknown }) {
        this.app = app;
        this.db = app.db;
      }
    }

    class MockBaseAuth {
      ctx: unknown;
      authenticator: unknown;
      userCollection: { repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> } };
      constructor(config: {
        ctx: unknown;
        authenticator: unknown;
        userCollection?: { repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> } };
      }) {
        this.ctx = config.ctx;
        this.authenticator = config.authenticator;
        this.userCollection = config.userCollection as {
          repository: { findOne: (q?: Record<string, unknown>) => Promise<unknown> };
        };
      }
      get userRepository() {
        return this.userCollection.repository;
      }
      async check() {
        return this.userRepository.findOne({ filter: { id: 101 } });
      }
    }

    const serverEntryPath = resolve(pluginRoot, 'server.js');
    const distServerPath = resolve(pluginRoot, 'dist/server/index.js');
    delete requireFromRoot.cache[serverEntryPath];
    delete requireFromRoot.cache[distServerPath];

    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === '@nocobase/server') {
        return { Plugin: MockPlugin };
      }
      if (request === '@nocobase/auth') {
        return { BaseAuth: MockBaseAuth };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    try {
      const serverMod = requireFromRoot(serverEntryPath);
      const PluginClass = serverMod.default;
      expect(typeof PluginClass).toBe('function');

      const authenticators: Array<Record<string, unknown>> = [];
      const registerTypes = vi.fn();
      const defineResource = vi.fn();
      const allowAcl = vi.fn();
      const appEvents = new Map<string, () => Promise<void>>();

      const usersRepo = {
        async findOne({ filter }: { filter: { id?: number } }) {
          return { id: filter?.id ?? 101, username: 'oidc_test', nickname: 'Test User' };
        },
      };

      const mockApp = {
        db: {
          getCollection(name: string) {
            if (name === 'users') {
              return { repository: usersRepo };
            }
            return undefined;
          },
          getRepository(name: string) {
            if (name === 'users') {
              return usersRepo;
            }
            if (name === 'authenticators') {
              return {
                async findOne({ filter }: { filter: { name: string } }) {
                  return authenticators.find((a) => a.name === filter.name) ?? null;
                },
                async create({ values }: { values: Record<string, unknown> }) {
                  authenticators.push(values);
                  return values;
                },
              };
            }
            return undefined;
          },
        },
        authManager: {
          registerTypes,
          jwt: { sign: vi.fn(() => 'jwt') },
        },
        resourcer: {
          define: defineResource,
        },
        acl: {
          allow: allowAcl,
        },
        on(event: string, listener: () => Promise<void>) {
          appEvents.set(event, listener);
        },
      };

      const instance = new PluginClass(mockApp);
      await instance.load();

      expect(registerTypes).toHaveBeenCalledWith(
        'workbench-oidc',
        expect.objectContaining({
          auth: expect.any(Function),
        }),
      );

      // P0-1 regression test: instantiate registered WorkbenchOidcAuth WITHOUT userCollection
      // (exactly how NocoBase authManager instantiates authenticators) and verify check() works
      const registeredAuthClass = registerTypes.mock.calls[0]?.[1]?.auth as new (cfg: {
        authenticator: Record<string, unknown>;
        ctx: Record<string, unknown>;
      }) => { userCollection: unknown; userRepository: unknown; check(): Promise<Record<string, unknown>> };
      const authInstance = new registeredAuthClass({
        authenticator: { name: 'workbench-oidc', authType: 'workbench-oidc' },
        ctx: { db: mockApp.db },
      });
      expect(authInstance.userCollection).toBeDefined();
      expect(authInstance.userRepository).toBe(usersRepo);
      const checkedUser = await authInstance.check();
      expect(checkedUser).toEqual({ id: 101, username: 'oidc_test', nickname: 'Test User' });
      expect(defineResource).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'workbenchOidc',
          actions: expect.objectContaining({
            login: expect.any(Function),
            callback: expect.any(Function),
            exchange: expect.any(Function),
            status: expect.any(Function),
          }),
        }),
      );
      expect(allowAcl).toHaveBeenCalledWith(
        'workbenchOidc',
        ['login', 'callback', 'exchange', 'status'],
        'public',
      );

      // Idempotent authenticator auto-creation on afterEnable()
      await instance.afterEnable();
      await instance.afterEnable();
      expect(authenticators).toHaveLength(1);
      expect(authenticators[0].name).toBe('workbench-oidc');
      expect(authenticators[0].authType).toBe('workbench-oidc');
      expect(authenticators[0].enabled).toBe(true);
    } finally {
      Module._load = originalLoad;
      delete requireFromRoot.cache[serverEntryPath];
      delete requireFromRoot.cache[distServerPath];
    }
  });

  it('loads dist/client/index.js via NAMED AMD define("@soundworkbench/plugin-auth-oidc", ...) with ZERO bundled React', async () => {
    const clientCode = readFileSync(resolve(pluginRoot, 'dist/client/index.js'), 'utf8');

    // Confirm zero bundled React internals and zero react/jsx-runtime leak
    expect(clientCode).not.toContain('SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED');
    expect(clientCode).not.toContain('react/jsx-runtime');
    expect(clientCode).toContain('define("@soundworkbench/plugin-auth-oidc"');

    let definedId: string | null = null;
    let definedDeps: string[] = [];
    let definedFactory: ((...args: unknown[]) => Record<string, unknown>) | null = null;

    const defineStub = Object.assign(
      (id: string, deps: string[], factory: (...args: unknown[]) => Record<string, unknown>) => {
        definedId = id;
        definedDeps = deps;
        definedFactory = factory;
      },
      { amd: true },
    );

    const sandbox: Record<string, unknown> = {
      define: defineStub,
      console,
      URL,
      URLSearchParams,
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    vm.runInNewContext(clientCode, sandbox, { filename: 'dist/client/index.js' });

    expect(definedId).toBe('@soundworkbench/plugin-auth-oidc');
    expect(definedDeps).toEqual(expect.arrayContaining(['react', 'antd', '@nocobase/client']));
    expect(definedDeps.every((d) => ['react', 'react-dom', 'antd', '@nocobase/client'].includes(d))).toBe(true);
    expect(definedFactory).not.toBeNull();

    class MockClientPlugin {
      app: unknown;
      constructor(app: unknown) {
        this.app = app;
      }
    }

    const mockDeps: Record<string, unknown> = {
      react: {
        createElement: vi.fn(),
        Fragment: Symbol('Fragment'),
        useEffect: vi.fn(),
        useState: vi.fn(() => [false, vi.fn()]),
      },
      'react-dom': {},
      antd: {
        Alert: () => null,
        Button: () => null,
        Descriptions: Object.assign(() => null, { Item: () => null }),
        Space: () => null,
        Tag: () => null,
        Typography: { Text: () => null, Paragraph: () => null },
      },
      '@nocobase/client': {
        Plugin: MockClientPlugin,
        useAPIClient: vi.fn(),
      },
    };

    const clientExports = definedFactory!(...definedDeps.map((d) => mockDeps[d]));
    const ClientPluginClass = clientExports.default as new (app: unknown) => { load(): Promise<void> };
    expect(typeof ClientPluginClass).toBe('function');

    // Simulate the callback landing page and verify single-flight exchange.
    const setToken = vi.fn();
    const setAuthenticator = vi.fn();
    const removeItem = vi.fn();
    const replaceLocation = vi.fn();
    const requestMock = vi.fn(async () => ({
      data: {
        data: {
          token: 'nb.exchanged.jwt.token',
          user: { id: 101, username: 'oidc_abc', nickname: 'Test User', email: 'fixture@example.com' },
          authenticator: 'workbench-oidc',
        },
      },
    }));

    const registerType = vi.fn();
    const addComponents = vi.fn();
    const mockClientApp = {
      addProvider: vi.fn(),
      apiClient: {
        auth: { setToken, setAuthenticator },
        request: requestMock,
      },
      pm: {
        get: (name: string) => (name === 'auth' ? { registerType } : undefined),
      },
      addComponents,
    };

    // Provide mocked window inside the VM context (not host global)
    sandbox.window = {
      localStorage: { removeItem },
      location: {
        pathname: '/signin',
        search: '?oidc_ticket=1&redirect=%2Frd-workbench',
        replace: replaceLocation,
        assign: vi.fn(),
      },
      history: {
        replaceState: vi.fn(),
      },
    };

    const clientPlugin = new ClientPluginClass(mockClientApp);
    await clientPlugin.load();

    // Auto-exchange completed once, saved token, navigated cleanly to the configured home
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'workbenchOidc:exchange',
        method: 'post',
        withCredentials: true,
      }),
    );
    expect(setToken).toHaveBeenCalledWith('nb.exchanged.jwt.token');
    expect(removeItem).toHaveBeenCalledExactlyOnceWith('NOCOBASE_ROLE');
    expect(setAuthenticator).toHaveBeenCalledWith('workbench-oidc');
    expect(replaceLocation).toHaveBeenCalledWith('/rd-workbench');

    expect(mockClientApp.addProvider).toHaveBeenCalledWith(expect.any(Function));

    // Registered auth type with SignInButton & AdminSettingsForm
    expect(registerType).toHaveBeenCalledWith(
      'workbench-oidc',
      expect.objectContaining({
        components: expect.objectContaining({
          SignInButton: expect.any(Function),
          AdminSettingsForm: expect.any(Function),
        }),
      }),
    );

    // Also verify direct landing on /rd-workbench?tab=plm&oidc_complete=1 cleans URL via replaceState
    const resetFn = clientExports.resetClientExchangeState as () => void;
    resetFn();
    const replaceStateMock = vi.fn();
    sandbox.window = {
      location: {
        pathname: '/rd-workbench',
        search: '?tab=plm&oidc_complete=1',
        replace: vi.fn(),
        assign: vi.fn(),
      },
      history: {
        replaceState: replaceStateMock,
      },
    };
    await clientPlugin.load();
    expect(replaceStateMock).toHaveBeenCalledWith(null, '', '/rd-workbench?tab=plm');
  });
});

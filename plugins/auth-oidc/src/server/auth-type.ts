import { BaseAuth, type AuthConfig } from '@nocobase/auth';
import { LOGIN_PATH } from './constants';

export class WorkbenchOidcAuth extends BaseAuth {
  constructor(config: AuthConfig) {
    const userCollection =
      config.userCollection ??
      config.ctx?.db?.getCollection?.('users') ??
      config.ctx?.app?.db?.getCollection?.('users');

    super({
      ...config,
      userCollection,
    });
  }

  /**
   * Direct passwordless signIn via /api/auth:signIn is intentionally disabled;
   * OIDC authentication enters via /api/workbenchOidc:login -> :callback -> :exchange.
   * Standard JWT validation on subsequent requests is inherited from BaseAuth.check().
   */
  async validate(): Promise<Record<string, unknown> | null> {
    const err = new Error(`Please sign in via Feishu OIDC (${LOGIN_PATH})`) as Error & {
      status?: number;
    };
    err.status = 400;
    throw err;
  }
}

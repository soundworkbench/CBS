import { oidc } from '../../../../org/default/organization.json';

export const AUTH_TYPE = oidc.authType;
export const RESOURCE_NAME = oidc.resourceName;
export const SIGN_IN_LABEL = oidc.signInLabel;
export const DISPLAY_NAME = oidc.displayName;
export const SIGNING_NAMESPACE = oidc.signingNamespace;

export const STATE_COOKIE_NAME = oidc.cookiePrefix + '_state';
export const TICKET_COOKIE_NAME = oidc.cookiePrefix + '_ticket';

export const STATE_COOKIE_PURPOSE = SIGNING_NAMESPACE + '-nb-oidc-state-v1';
export const TICKET_COOKIE_PURPOSE = SIGNING_NAMESPACE + '-nb-oidc-ticket-v1';

export const STATE_TTL_SECONDS = 10 * 60; // 10 minutes
export const TICKET_TTL_SECONDS = 60; // 60 seconds, single-use
export const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OIDC_HTTP_TIMEOUT_MS = 6000; // 6 seconds

export const LOGIN_PATH = '/api/' + RESOURCE_NAME + ':login';
export const CALLBACK_PATH = '/api/' + RESOURCE_NAME + ':callback';
export const EXCHANGE_PATH = '/api/' + RESOURCE_NAME + ':exchange';
export const STATUS_PATH = '/api/' + RESOURCE_NAME + ':status';

export const DEFAULT_CLIENT_ID = 'nocobase';
export const DEFAULT_AUTH_BASE_URL = oidc.authBaseUrl;
export const DEFAULT_APP_BASE_URL = oidc.appBaseUrl;
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = oidc.allowedOrigins;
export const DEFAULT_ROLE = oidc.defaultRole;
export const DEFAULT_RETURN_TO = oidc.defaultReturnTo;

export const DEFAULT_ALLOWLIST_TABLE = oidc.allowlistTable;

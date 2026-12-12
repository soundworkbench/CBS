# OpenID Connect for NocoBase 2.2.57

The plugin uses Authorization Code with PKCE S256, verifies RS256 ID tokens using the issuer's JWKS, and exchanges a short-lived, single-use HttpOnly cookie for the standard NocoBase token. Existing accounts keep their assigned roles when they sign in again.

Configure the issuer and primary app origin with `NOCOBASE_OIDC_AUTH_BASE_URL` and `NOCOBASE_OIDC_APP_BASE_URL`. Add secondary app origins with the comma-separated `NOCOBASE_OIDC_ALLOWED_ORIGINS` setting or the organization profile's `oidc.allowedOrigins`. Use HTTP(S) origins with no path, query, fragment or credentials. Register the exact callback URL for each allowed origin at the issuer. The plugin's status action reports the matching callback for allowed requests and the primary callback otherwise.

At the public ingress, preserve the external authority in `Host` and overwrite `X-Forwarded-Proto` with the external scheme. Strip inbound `X-Forwarded-Host` or replace it with the same authority passed in `Host`. Preserve these values at intermediate hops, including over HTTP. Restrict upstream access to trusted proxies. Requests with conflicting or repeated headers are rejected. HTTPS sessions use `__Host-` state and ticket cookies.

Supply `NOCOBASE_OIDC_CLIENT_SECRET` at runtime. Optional settings include `NOCOBASE_OIDC_CLIENT_ID`, `NOCOBASE_OIDC_DEFAULT_ROLE` and `NOCOBASE_OIDC_RETURN_TO`. The neutral resource is `workbenchOidc`.

The static `NOCOBASE_OIDC_ALLOWLIST` accepts exact provider IDs and verified email addresses. Active database rules can also grant access. An applicable disabled database rule takes precedence. PostgreSQL's missing-table response permits static fallback. Other database errors block sign-in.

`NOCOBASE_OIDC_ALLOWLIST_TABLE` defaults to `wb_access_allowlist` in the neutral package. Use an ASCII SQL identifier of up to 63 characters beginning with a letter or underscore. The table uses the columns `identifier_type`, `identifier_value`, `default_role` and `status`. An invalid identifier disables sign-in.

Build with `npm run build` and run `npm test` from this workspace. Package with `npm run pack:tgz`. An assembler can supply `org/active/organization.json` at build time to configure branding and preserve existing authenticator and callback identifiers.

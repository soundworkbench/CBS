// Default public QA surface. Extending the read set needs an endpoint review.
const readEndpoints = new Set([
  'app:getInfo', 'auth:check', 'workbenchShell:search',
  'plmWorkbench:accessMembersList', 'plmWorkbench:plmSapSync',
]);
const hostBackgroundPosts = new Set(['/api/auth:syncCookies']);

export function validateLiveToken(token, nowMs = Date.now()) {
  if (typeof token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(token)) {
    throw new Error('现网只读模式需要有效的会话 JWT');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('现网只读模式拒绝无效 JWT');
  }
  if (payload && Object.hasOwn(payload, 'jti')) {
    throw new Error('live-readonly 模式禁止使用含 jti 的可续期登录会话，请改用不可续期只读 API Key 或使用 --target isolated');
  }
  const exp = payload?.exp;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= 0) {
    throw new Error('现网只读模式要求 JWT 含有效 exp');
  }
  const remaining = exp - nowMs / 1000;
  if (remaining < 15 * 60) throw new Error('现网只读模式拒绝临期或已过期 JWT');
}

export function hasRenewalHeader(headers) {
  return Object.keys(headers ?? {}).some((name) => name.toLowerCase() === 'x-new-token');
}

export function decideLiveRequest(method, url, origin) {
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.username || url.password) return 'block';
  const path = url.pathname;
  if (method === 'POST' && hostBackgroundPosts.has(path)) return 'suppress';
  if (method !== 'GET') return 'block';
  if (path.startsWith('/api/')) return readEndpoints.has(path.slice(5)) ? 'allow' : 'block';
  if (/^\/(?:rd(?:\/.*)?|assets\/.*|static\/.*|favicon(?:[/.].*)?|global\.css|browser-checker\.js)$/u.test(path)) return 'allow';
  return 'block';
}

export function resolveReadRedirect(current, location, redirects, allows) {
  if (!location || redirects >= 5) throw new Error('重定向链超限或缺少 Location');
  if (typeof location !== 'string' || /[\s\u0000-\u001f\u007f]/u.test(location)) {
    throw new Error('重定向地址格式无效');
  }
  const next = new URL(location, current);
  if (!allows(next)) throw new Error('重定向越过同源只读白名单');
  return next;
}

export async function restrictLive(context, origin, issues, suppressed, { checkSession, onFatal, signal }) {
  const inFlight = new Set();
  let stopped = false;
  const isStopped = () => stopped || signal?.aborted;
  const allows = (url) => decideLiveRequest('GET', url, origin) === 'allow';

  function stop(kind) {
    stopped = true;
    issues.push({ kind });
    onFatal(kind);
  }

  async function handle(route) {
    if (isStopped()) {
      await route.abort('blockedbyclient').catch(() => {});
      return;
    }
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const decision = decideLiveRequest(method, url, origin);
    if (decision === 'suppress') {
      suppressed.add(url.pathname);
      await route.fulfill({ json: { data: {} } });
      return;
    }
    if (decision === 'allow') {
      let response;
      try {
        let currentUrl = url;
        for (let redirects = 0; ; redirects += 1) {
          if (isStopped()) break;
          try {
            checkSession();
          } catch {
            stop('live-session-expiry');
            break;
          }
          response = await route.fetch({ url: currentUrl.href, method: 'GET', maxRedirects: 0, timeout: 15_000 });
          const headers = response.headers();
          if (hasRenewalHeader(headers)) {
            if (!isStopped()) stop('x-new-token');
            break;
          }
          if (isStopped()) break;
          const status = response.status();
          if (status < 300 || status >= 400) {
            await route.fulfill({ response });
            return;
          }
          try {
            currentUrl = resolveReadRedirect(currentUrl, headers.location, redirects, allows);
          } catch {
            issues.push({ kind: 'blocked-redirect' });
            break;
          }
          await response.dispose().catch(() => {});
          response = undefined;
        }
      } catch {
        if (!isStopped()) issues.push({ kind: 'readonly-request-failed' });
      } finally {
        await response?.dispose().catch(() => {});
      }
    } else {
      const apiPath = /^\/api\/[\w:.-]+$/u.test(url.pathname);
      issues.push({ kind: 'blocked-request', method, path: url.origin === origin && apiPath ? url.pathname : '[站外或非 API]' });
    }
    await route.abort('blockedbyclient').catch(() => {});
  }
  await context.route('**/*', (route) => {
    const operation = handle(route);
    inFlight.add(operation);
    return operation.finally(() => inFlight.delete(operation));
  });
  const socket = new URL(origin);
  socket.protocol = socket.protocol === 'https:' ? 'wss:' : 'ws:';
  socket.pathname = '/ws';
  await context.routeWebSocket('**/*', (route) => {
    const url = new URL(route.url());
    if (url.origin === socket.origin && url.pathname === socket.pathname) suppressed.add('/ws');
    else issues.push({ kind: 'blocked-websocket' });
  });
  return () => Promise.allSettled(inFlight);
}

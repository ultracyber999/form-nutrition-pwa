import { readJson } from './_lib/body';
import { acceptsRequest, connected, databaseReady, diagnose, errorResponse, json, object, requireAuthenticatedOwner, requireVerifiedOwner, upstream } from './_lib/owner';

export const config = { runtime: 'edge' };
const routes = new Map([['user', 'GET'], ['token', 'POST'], ['magiclink', 'POST'], ['logout', 'POST']]);

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const route = url.searchParams.get('path') ?? '';
  if (routes.get(route) !== request.method) return json({ error: 'auth_route_not_allowed' }, 400);
  const settings = connected();
  if (!settings) return json({ error: 'auth_not_configured' }, 503);
  if (!acceptsRequest(request, settings)) return json({ error: 'origin_forbidden' }, 403);

  if (route === 'user' || route === 'logout') {
    const owner = await (route === 'logout' ? requireAuthenticatedOwner(request) : requireVerifiedOwner(request));
    if (!owner.ok) return errorResponse(owner);
    if (route === 'user') return json({ id: settings.ownerId });
    try {
      const result = await upstream(settings, '/auth/v1/logout?scope=global', { method: 'POST', headers: owner.headers });
      if (result.ok) return json({ revoked: true });
    } catch {
      // Provider diagnostics never include raw auth responses.
    }
    diagnose('auth_unavailable');
    return json({ error: 'logout_unavailable' }, 502);
  }

  let body: unknown;
  try {
    body = await readJson(request, 20_000);
  } catch (error) {
    return error instanceof RangeError ? json({ error: 'bounded_payload_exceeded' }, 413) : json({ error: 'malformed_json' }, 400);
  }
  if (!object(body)) return json({ error: 'json_object_required' }, 400);

  if (route === 'magiclink') {
    if (typeof body.email !== 'string' || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      return json({ error: 'invalid_email' }, 400);
    }
    try {
      const redirect = new URL(url.searchParams.get('redirect_to') ?? '');
      if (redirect.origin !== settings.origin || redirect.username || redirect.password || redirect.search || redirect.hash) {
        return json({ error: 'redirect_not_allowed' }, 400);
      }
    } catch {
      return json({ error: 'redirect_not_allowed' }, 400);
    }
    if (body.email.toLowerCase() === settings.ownerEmail) {
      try {
        const callback = encodeURIComponent(settings.origin + '/');
        const sent = await upstream(settings, '/auth/v1/otp?redirect_to=' + callback, {
          method: 'POST', body: JSON.stringify({ email: settings.ownerEmail, create_user: false }),
        });
        if (!sent.ok) diagnose('login_delivery_failed');
      } catch {
        diagnose('login_delivery_failed');
      }
    }
    return json({ accepted: true });
  }

  if (typeof body.refresh_token !== 'string' || !/^[A-Za-z0-9._~-]{1,4096}$/.test(body.refresh_token)) {
    return json({ error: 'invalid_refresh_token' }, 400);
  }
  try {
    const result = await upstream(settings, '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: JSON.stringify({ refresh_token: body.refresh_token }),
    });
    if ([400, 401, 403].includes(result.status)) return json({ error: 'session_expired' }, 401);
    if (result.status === 429) return json({ error: 'rate_limited' }, 429);
    if (!result.ok) throw new Error('auth_unavailable');
    const payload: unknown = await result.json();
    if (!object(payload) || !object(payload.user) || payload.user.id !== settings.ownerId) {
      return json({ error: 'cross_owner_forbidden' }, 403);
    }
    const { access_token, refresh_token, expires_in } = payload;
    if (typeof access_token !== 'string' || !/^[A-Za-z0-9._~-]+$/.test(access_token) ||
        typeof refresh_token !== 'string' || !/^[A-Za-z0-9._~-]+$/.test(refresh_token) ||
        typeof expires_in !== 'number' || !Number.isSafeInteger(expires_in) || expires_in <= 0) {
      throw new Error('auth_unavailable');
    }
    if (!await databaseReady(settings, { authorization: `Bearer ${access_token}` })) {
      diagnose('readiness_unavailable');
      return json({ error: 'owner_database_not_ready' }, 503);
    }
    return json({ access_token, refresh_token, expires_in, user: { id: settings.ownerId } });
  } catch {
    diagnose('auth_unavailable');
    return json({ error: 'auth_request_failed' }, 502);
  }
}

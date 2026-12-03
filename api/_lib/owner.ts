export type Failure = { ok: false; status: number; error: string };
type Environment = 'staging' | 'production';
export type Connected = {
  environment: Environment;
  origin: string;
  base: string;
  anonKey: string;
  ownerId: string;
  ownerEmail: string;
};
export type Owner = { ok: true; settings: Connected; headers: Record<string, string> };
type UpstreamRequest = Omit<RequestInit, 'headers'> & { headers?: Record<string, string> };

export function failure(status: number, error: string): Failure {
  return { ok: false, status, error };
}

export function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { ...headers, 'cache-control': 'no-store' } });
}

export function errorResponse(result: Failure) {
  return json({ error: result.error }, result.status);
}

export function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function publishableKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return false;
  try {
    const payload: unknown = JSON.parse(atob((key.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/')));
    return object(payload) && payload.role === 'anon';
  } catch {
    return false;
  }
}

export function connected(): Connected | null {
  const environment = process.env.NIVNE_API_ENV;
  const origin = process.env.NIVNE_APP_ORIGIN;
  const base = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const ownerId = process.env.NIVNE_OWNER_USER_ID;
  const ownerEmail = process.env.NIVNE_OWNER_EMAIL;
  const vercel = process.env.VERCEL_ENV;
  if (environment !== 'staging' && environment !== 'production') return null;
  if (vercel && !(vercel === 'preview' && environment === 'staging') && !(vercel === 'production' && environment === 'production')) return null;
  if (!origin || !base || !anonKey || !publishableKey(anonKey) || !ownerId || !ownerEmail ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ownerId) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return null;
  try {
    if (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) return null;
    const provider = new URL(base);
    if (provider.protocol !== 'https:' || ![provider.origin, provider.origin + '/'].includes(base) || provider.origin === origin) return null;
    return { environment, origin, base: provider.origin, anonKey, ownerId, ownerEmail: ownerEmail.toLowerCase() };
  } catch {
    return null;
  }
}

export function acceptsRequest(request: Request, settings: Connected): boolean {
  const origin = request.headers.get('origin');
  return new URL(request.url).origin === settings.origin && (origin === null || origin === settings.origin);
}

export function bearer(request: Request) {
  const authorization = request.headers.get('authorization') ?? '';
  return /^Bearer [A-Za-z0-9._~-]+$/i.test(authorization) ? authorization : null;
}

export async function upstream(settings: Connected, path: string, init: UpstreamRequest = {}) {
  return fetch(settings.base + path, {
    ...init, redirect: 'error', cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(4000),
    headers: { apikey: settings.anonKey, 'content-type': 'application/json', ...init.headers },
  });
}

export function diagnose(event: 'auth_unavailable' | 'readiness_unavailable' | 'quota_unavailable' |
  'sync_unavailable' | 'account_unavailable' | 'login_delivery_failed') {
  console.warn(JSON.stringify({ component: 'nivne_api', event }));
}

export async function databaseReady(settings: Connected, headers: Record<string, string>) {
  const response = await upstream(settings, '/rest/v1/rpc/nivne_owner_ready', {
    method: 'POST', headers, body: JSON.stringify({ expected_environment: settings.environment }),
  });
  return response.ok && await response.json() === true;
}

export async function requireAuthenticatedOwner(request: Request): Promise<Owner | Failure> {
  const settings = connected();
  if (!settings) return failure(503, 'owner_authentication_not_configured');
  if (!acceptsRequest(request, settings)) return failure(403, 'origin_forbidden');
  const authorization = bearer(request);
  if (!authorization) return failure(401, 'authentication_required');
  const headers = { authorization };
  try {
    const response = await upstream(settings, '/auth/v1/user', { headers });
    if (response.status === 401 || response.status === 403) return failure(401, 'authentication_expired_or_invalid');
    if (!response.ok) throw new Error('auth_unavailable');
    const user: unknown = await response.json();
    if (!object(user) || typeof user.id !== 'string') throw new Error('auth_unavailable');
    if (user.id !== settings.ownerId) return failure(403, 'cross_owner_forbidden');
    return { ok: true, settings, headers };
  } catch {
    diagnose('auth_unavailable');
    return failure(502, 'authentication_verification_failed');
  }
}

export async function requireVerifiedOwner(request: Request): Promise<Owner | Failure> {
  const owner = await requireAuthenticatedOwner(request);
  if (!owner.ok) return owner;
  try {
    if (await databaseReady(owner.settings, owner.headers)) return owner;
  } catch {
    // The same fixed failure response covers invalid and unavailable readiness checks.
  }
  diagnose('readiness_unavailable');
  return failure(503, 'owner_database_not_ready');
}

export async function consumeQuota(owner: Owner, task: 'minimax' | 'food_lookup' | 'usda_food_search' | 'sync_pull') {
  try {
    const response = await upstream(owner.settings, '/rest/v1/rpc/nivne_consume_task_quota', {
      method: 'POST', headers: owner.headers, body: JSON.stringify({ task }),
    });
    if (response.ok) {
      const used: unknown = await response.json();
      if (used === -1) return failure(429, 'quota_exceeded');
      if (typeof used === 'number' && Number.isSafeInteger(used) && used > 0) return null;
    }
  } catch {
    // Fail closed before making a quota-protected request.
  }
  diagnose('quota_unavailable');
  return failure(503, 'quota_unavailable');
}

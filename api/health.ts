import { errorResponse, json, requireVerifiedOwner } from './_lib/owner';

export const config = { runtime: 'edge' };

export default async function handler(request: Request) {
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
  const probe = new URL(request.url).searchParams.get('probe');
  if (probe === null || probe === 'live') return json({ status: 'alive' });
  if (probe !== 'ready') return json({ error: 'unknown_probe' }, 400);
  const owner = await requireVerifiedOwner(request);
  return owner.ok ? json({ status: 'ready' }) : errorResponse(owner);
}

import { readJson } from './_lib/body';
import { diagnose, errorResponse, json, object, requireVerifiedOwner, upstream } from './_lib/owner';

export const config = { runtime: 'edge' };
const confirmation = 'DELETE_CLOUD_DATA';

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'DELETE') return json({ error: 'method_not_allowed' }, 405);
  const owner = await requireVerifiedOwner(request);
  if (!owner.ok) return errorResponse(owner);
  const deleting = request.method === 'DELETE';
  if (deleting) {
    const body = await readJson(request, 256).catch(() => null);
    if (!object(body) || body.confirmation !== confirmation) return json({ error: 'explicit_confirmation_required' }, 400);
  }
  const rpc = deleting ? 'nivne_delete_owner_data' : 'nivne_export_owner_data';
  try {
    const response = await upstream(owner.settings, `/rest/v1/rpc/${rpc}`, {
      method: 'POST', headers: owner.headers, body: deleting ? JSON.stringify({ confirmation }) : '{}',
    });
    const payload: unknown = await response.json();
    if (response.ok && deleting && payload === true) return json({ deleted: true, cloudAccessDisabled: true });
    if (response.ok && !deleting && object(payload) && payload.format === 'nivne-cloud-export-v1') {
      return json(payload, 200, { 'content-disposition': 'attachment; filename="nivne-cloud-export.json"' });
    }
    if (object(payload) && payload.code === 'P0001' && payload.message === 'recent_authentication_required') {
      return json({ error: 'recent_authentication_required' }, 403);
    }
    if (object(payload) && payload.code === '54000') return json({ error: 'export_exceeds_online_limit' }, 413);
  } catch {
    // Never relay vendor error bodies or record contents.
  }
  diagnose('account_unavailable');
  return json({ error: 'account_operation_failed' }, 502);
}

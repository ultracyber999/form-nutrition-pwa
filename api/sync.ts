import { readJson } from './_lib/body';
import { consumeQuota, diagnose, errorResponse, json, object, requireVerifiedOwner, upstream } from './_lib/owner';

export const config = { runtime: 'edge' };
const MAX_BODY = 200_000;
const MAX_SEQUENCE = BigInt(Number.MAX_SAFE_INTEGER);
const ENTITY_TYPES = new Set([
  'profile', 'goal', 'nutritionPlan', 'foodVersion', 'foodEntry', 'diaryDay', 'measurement',
  'dailyCheckin', 'mealTemplate', 'workoutTemplate', 'recipe', 'coachReview', 'canonicalWorkout', 'liveState',
]);

function validOp(op: unknown) {
  return object(op) &&
    typeof op.entityType === 'string' && ENTITY_TYPES.has(op.entityType) &&
    typeof op.entityId === 'string' && op.entityId.length >= 1 && op.entityId.length <= 120 &&
    (op.operation === 'create' || op.operation === 'update' || op.operation === 'delete') &&
    typeof op.baseVersion === 'number' && Number.isInteger(op.baseVersion) && op.baseVersion >= 0 && op.baseVersion < 2147483647 &&
    op.schemaVersion === 1 && object(op.payload) &&
    typeof op.mutationId === 'string' && op.mutationId.length >= 1 && op.mutationId.length <= 120;
}

export default async function handler(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const op = params.get('op');
  if (op !== 'pull' && op !== 'push') return json({ error: 'unknown_operation' }, 400);
  if (request.method !== (op === 'pull' ? 'GET' : 'POST')) return json({ error: 'method_not_allowed' }, 405);
  const owner = await requireVerifiedOwner(request);
  if (!owner.ok) return errorResponse(owner);
  const { settings, headers } = owner;
  try {
    if (op === 'pull') {
      const cursor = params.get('cursor') ?? '0';
      if (!/^\d{1,16}$/.test(cursor) || BigInt(cursor) > MAX_SEQUENCE) return json({ error: 'invalid_cursor' }, 400);
      const quota = await consumeQuota(owner, 'sync_pull');
      if (quota) return errorResponse(quota);
      const query = new URLSearchParams({
        select: 'entity_type,entity_id,version,schema_version,payload,updated_at,deleted_at,change_sequence',
        owner_id: `eq.${settings.ownerId}`, change_sequence: `gt.${cursor}`, order: 'change_sequence.asc', limit: '500',
      });
      const result = await upstream(settings, `/rest/v1/nivne_entities?${query}`, { headers });
      if (result.ok) {
        const rows: unknown = await result.json();
        if (Array.isArray(rows)) return json(rows);
      }
    } else {
      let body: unknown;
      try {
        body = await readJson(request, MAX_BODY);
      } catch (error) {
        return error instanceof RangeError ? json({ error: 'bounded_payload_exceeded' }, 413) : json({ error: 'malformed_json' }, 400);
      }
      if (!object(body) || !Array.isArray(body.operations) || body.operations.length < 1 ||
          body.operations.length > 100 || !body.operations.every(validOp)) return json({ error: 'invalid_operations' }, 400);
      const result = await upstream(settings, '/rest/v1/rpc/nivne_apply_sync_operations', {
        method: 'POST', headers, body: JSON.stringify({ ops: body.operations }),
      });
      if (result.ok) {
        const rows: unknown = await result.json();
        if (Array.isArray(rows)) return json(rows);
      } else {
        const error: unknown = await result.json().catch(() => null);
        if (object(error) && error.code === '22023') return json({ error: 'invalid_operations' }, 400);
        if (object(error) && error.code === 'P0001' && error.message === 'quota_exceeded') return json({ error: 'quota_exceeded' }, 429);
      }
    }
  } catch {
    // Database and transport diagnostics are represented by a fixed error code.
  }
  diagnose('sync_unavailable');
  return json({ error: 'sync_request_failed' }, 502);
}

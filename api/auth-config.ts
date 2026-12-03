import { acceptsRequest, connected, json } from './_lib/owner';

export const config = { runtime: 'edge' };

export default function handler(request: Request) {
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
  const settings = connected();
  const enabled = Boolean(settings && acceptsRequest(request, settings));
  return json({
    enabled, supabaseUrl: null, anonKey: null,
    visionEnabled: enabled && process.env.NIVNE_ENABLE_MINIMAX === 'true' && process.env.NIVNE_ENABLE_MINIMAX_VISION === 'true',
    foodLookupEnabled: enabled && process.env.NIVNE_ENABLE_OPEN_FOOD_FACTS === 'true',
  });
}

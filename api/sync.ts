/* Owner-authenticated Supabase sync proxy. The user's bearer token is forwarded to Supabase so RLS remains authoritative; no service-role key is used. */
export const config={runtime:'edge'};
const MAX_BODY=200_000,TIMEOUT_MS=10000,WINDOW_MS=60000,MAX_REQUESTS=60;
const hits=new Map<string,number[]>();
function limited(key:string){const now=Date.now();const rows=(hits.get(key)??[]).filter(t=>now-t<WINDOW_MS);if(rows.length>=MAX_REQUESTS)return true;rows.push(now);hits.set(key,rows);return false;}
function json(value:unknown,status=200){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});}
function validOp(op:unknown):op is {entityType:string;entityId:string;baseVersion:number;schemaVersion:number;payload:unknown;mutationId:string}{
 if(!op||typeof op!=='object')return false;const row=op as Record<string,unknown>;
 return (row.operation==='create'||row.operation==='update'||row.operation==='delete')&&typeof row.entityType==='string'&&row.entityType.length<=80&&typeof row.entityId==='string'&&row.entityId.length<=120&&typeof row.baseVersion==='number'&&Number.isInteger(row.baseVersion)&&row.baseVersion>=0&&typeof row.schemaVersion==='number'&&Number.isInteger(row.schemaVersion)&&row.schemaVersion>0&&typeof row.mutationId==='string'&&row.mutationId.length<=120&&row.payload!==undefined;
}
export default async function handler(request:Request):Promise<Response>{
 const url=new URL(request.url);
 const supabaseUrl=process.env.SUPABASE_URL,anonKey=process.env.SUPABASE_ANON_KEY;
 if(!supabaseUrl||!anonKey)return json({error:'sync_not_configured'},503);
 const token=request.headers.get('authorization')??'';
 if(!/^Bearer\s+\S+/.test(token))return json({error:'authentication_required'},401);
 const ip=request.headers.get('x-forwarded-for')??'unknown';
 if(limited(ip))return json({error:'rate_limited'},429);
 const base=supabaseUrl.replace(/\/$/,'');
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),TIMEOUT_MS);
 const headers={apikey:anonKey,authorization:token,'content-type':'application/json'};
 try{
  const userResponse=await fetch(`${base}/auth/v1/user`,{headers:{apikey:anonKey,authorization:token},signal:controller.signal});
  if(!userResponse.ok)return json({error:'authentication_required'},401);
  const user=await userResponse.json() as {id?:string};
  if(typeof user.id!=='string'||!user.id)return json({error:'authentication_required'},401);
  if(url.searchParams.get('op')==='pull'){
   if(request.method!=='GET')return json({error:'method_not_allowed'},405);
   const cursor=url.searchParams.get('cursor')??'0';
   if(!/^\d+$/.test(cursor))return json({error:'invalid_cursor'},400);
   const query=new URLSearchParams({select:'entity_type,entity_id,version,schema_version,payload,updated_at,deleted_at,change_sequence',owner_id:`eq.${user.id}`,change_sequence:`gt.${cursor}`,order:'change_sequence.asc',limit:'500'});
   const upstream=await fetch(`${base}/rest/v1/nivne_entities?${query}`,{headers,signal:controller.signal});
   return new Response(await upstream.text(),{status:upstream.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
  }
  if(url.searchParams.get('op')!=='push')return json({error:'unknown_operation'},400);
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const raw=await request.text();
  if(raw.length>MAX_BODY)return json({error:'bounded_payload_exceeded'},413);
  let body:{operations?:unknown};
  try{body=JSON.parse(raw) as {operations?:unknown};}catch{return json({error:'malformed_json'},400);}
  if(!Array.isArray(body.operations)||body.operations.length>100||!body.operations.every(validOp))return json({error:'invalid_operations'},400);
  const upstream=await fetch(`${base}/rest/v1/rpc/nivne_apply_sync_operations`,{method:'POST',headers,signal:controller.signal,body:JSON.stringify({ops:body.operations})});
  return new Response(await upstream.text(),{status:upstream.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 }catch(error){return json({error:error instanceof Error&&error.name==='AbortError'?'sync_timeout':'sync_request_failed'},502);}
 finally{clearTimeout(timeout);}
}

export const config={runtime:'edge'};
const TIMEOUT_MS=10000;
function json(payload:unknown,status=200){return new Response(JSON.stringify(payload),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});}
export default async function handler(request:Request):Promise<Response>{
 const supabaseUrl=process.env.SUPABASE_URL,anonKey=process.env.SUPABASE_ANON_KEY;
 if(!supabaseUrl||!anonKey)return json({error:'auth_not_configured'},503);
 const url=new URL(request.url),path=url.searchParams.get('path')??'';
 const allowed:Record<string,{method:string;upstream:string}>={
  user:{method:'GET',upstream:'/auth/v1/user'},
  token:{method:'POST',upstream:'/auth/v1/token?grant_type=refresh_token'},
  magiclink:{method:'POST',upstream:'/auth/v1/magiclink'},
  logout:{method:'POST',upstream:'/auth/v1/logout?scope=global'}
 };
 const route=allowed[path];
 if(!route||request.method!==route.method)return json({error:'auth_route_not_allowed'},400);
 let upstream=route.upstream;
 if(path==='magiclink'){
  const redirect=url.searchParams.get('redirect_to')??'';
  try{
   const redirectUrl=new URL(redirect);
   const host=request.headers.get('x-forwarded-host')??request.headers.get('host')??'';
   if(!host||redirectUrl.host!==host||redirectUrl.protocol!=='https:')return json({error:'redirect_not_allowed'},400);
   upstream+=`?redirect_to=${encodeURIComponent(redirect)}`;
  }catch{return json({error:'redirect_not_allowed'},400);}
 }
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),TIMEOUT_MS);
 try{
  const headers:Record<string,string>={apikey:anonKey,'content-type':'application/json'};
  const authorization=request.headers.get('authorization');
  if(authorization)headers.authorization=authorization;
  const body=request.method==='POST'?await request.text():null;
  if(body&&body.length>20_000)return json({error:'bounded_payload_exceeded'},413);
  const response=await fetch(`${supabaseUrl.replace(/\/$/,'')}${upstream}`,{method:route.method,headers,body,signal:controller.signal});
  return new Response(await response.text(),{status:response.status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
 }catch(error){return json({error:error instanceof Error&&error.name==='AbortError'?'auth_timeout':'auth_request_failed'},502);}
 finally{clearTimeout(timeout);}
}

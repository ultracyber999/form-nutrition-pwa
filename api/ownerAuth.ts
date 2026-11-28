export type OwnerAuthResult={ok:true;userId:string}|{ok:false;status:number;error:string};
function baseHost(request:Request){return new URL(request.url).host;}
export async function requireVerifiedOwner(request:Request):Promise<OwnerAuthResult>{
 const origin=request.headers.get('origin');
 if(origin){try{if(new URL(origin).host!==baseHost(request))return{ok:false,status:403,error:'origin_forbidden'};}catch{return{ok:false,status:403,error:'origin_forbidden'};}}
 const authorization=request.headers.get('authorization')??'';
 if(!/^Bearer\s+\S+/.test(authorization))return{ok:false,status:401,error:'authentication_required'};
 const supabaseUrl=process.env.SUPABASE_URL,anonKey=process.env.SUPABASE_ANON_KEY,ownerId=process.env.NIVNE_OWNER_USER_ID;
 if(!supabaseUrl||!anonKey||!ownerId)return{ok:false,status:503,error:'owner_authentication_not_configured'};
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),8000);
 try{
  const response=await fetch(`${supabaseUrl.replace(/\/$/,'')}/auth/v1/user`,{headers:{apikey:anonKey,authorization},signal:controller.signal});
  if(!response.ok)return{ok:false,status:401,error:'authentication_expired_or_invalid'};
  const user=await response.json() as unknown;
  if(!user||typeof user!=='object'||Array.isArray(user)||typeof (user as {id?:unknown}).id!=='string')return{ok:false,status:401,error:'authentication_invalid_response'};
  const id=(user as {id:string}).id;
  if(id!==ownerId)return{ok:false,status:403,error:'cross_owner_forbidden'};
  return{ok:true,userId:id};
 }catch{return{ok:false,status:502,error:'authentication_verification_failed'};}
 finally{clearTimeout(timeout);}
}

function json(payload:unknown,status=200){return new Response(JSON.stringify(payload),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});}
export default function handler(request:Request){
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const supabaseUrl=process.env.SUPABASE_URL??'',anonKey=process.env.SUPABASE_ANON_KEY??'',ownerId=process.env.NIVNE_OWNER_USER_ID??'';
 return json({enabled:Boolean(supabaseUrl&&anonKey&&ownerId),supabaseUrl:null,anonKey:null,visionEnabled:process.env.NIVNE_ENABLE_MINIMAX_VISION==='true',foodLookupEnabled:process.env.NIVNE_ENABLE_OPEN_FOOD_FACTS==='true'});
}

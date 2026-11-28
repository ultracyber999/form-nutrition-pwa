type AuthConfig={enabled:boolean;supabaseUrl:string|null;anonKey:string|null};
type StoredSession={accessToken:string;refreshToken:string;expiresAt:number;userId:string;email:string|null};
const key='nivne.auth.session.v1';
let configPromise:Promise<AuthConfig>|null=null;

function readStored():StoredSession|null{
 try{const row=JSON.parse(localStorage.getItem(key)??'null') as StoredSession|null;return row&&typeof row.accessToken==='string'?row:null;}catch{return null;}
}
export function storeSession(session:StoredSession|null){if(session)localStorage.setItem(key,JSON.stringify(session));else localStorage.removeItem(key);}
function captureRedirect(){
 if(typeof window==='undefined'||!window.location.hash.includes('access_token='))return;
 const params=new URLSearchParams(window.location.hash.slice(1));
 const access=params.get('access_token'),refresh=params.get('refresh_token');
 if(!access||!refresh)return;
 const expiresIn=Number(params.get('expires_in')??3600);
 storeSession({accessToken:access,refreshToken:refresh,expiresAt:Date.now()+expiresIn*1000,userId:'',email:null});
 history.replaceState(null,'',window.location.pathname+window.location.search);
}
captureRedirect();
export async function authConfig():Promise<AuthConfig>{
 configPromise??=fetch('/api/auth-config').then(async r=>r.ok?await r.json() as AuthConfig:{enabled:false,supabaseUrl:null,anonKey:null}).catch(()=>({enabled:false,supabaseUrl:null,anonKey:null}));
 return configPromise;
}
export async function session():Promise<StoredSession|null>{
 const row=readStored();if(!row)return null;
 if(row.expiresAt>Date.now()+30_000){
  if(!row.userId){
   const config=await authConfig();
   if(config.enabled){
    try{const response=await fetch(`/api/supabase-auth?path=user`,{headers:{authorization:`Bearer ${row.accessToken}`}});if(response.ok){const user=await response.json() as {id?:string;email?:string};if(user.id){const next={...row,userId:user.id,email:user.email??row.email};storeSession(next);return next;}}}catch{return null;}
   }
  }
  return row;
 }
 const config=await authConfig();if(!config.enabled||!row.refreshToken)return row.accessToken?row:null;
 try{
  const response=await fetch(`/api/supabase-auth?path=token`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refresh_token:row.refreshToken})});
  if(!response.ok)return null;
  const payload=await response.json() as {access_token?:string;refresh_token?:string;expires_in?:number;user?:{id?:string;email?:string}};
  if(!payload.access_token)return null;
  const next={accessToken:payload.access_token,refreshToken:payload.refresh_token??row.refreshToken,expiresAt:Date.now()+(payload.expires_in??3600)*1000,userId:payload.user?.id??row.userId,email:payload.user?.email??row.email};
  storeSession(next);return next;
 }catch{return null;}
}
export async function authorizationHeader():Promise<Record<string,string>>{
 const row=await session();return row?{authorization:`Bearer ${row.accessToken}`}:{};
}
export async function sendMagicLink(email:string):Promise<{ok:boolean;message:string}>{
 const config=await authConfig();
 if(!config.enabled)return{ok:false,message:'התחברות ענן אינה מוגדרת בשרת; המצב המקומי נשאר פעיל'};
 const emailValid=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
 if(!emailValid)return{ok:false,message:'כתובת דוא״ל אינה תקינה'};
 try{
  const redirect=encodeURIComponent(window.location.origin+window.location.pathname);
  const response=await fetch(`/api/supabase-auth?path=magiclink&redirect_to=${redirect}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email})});
  return response.ok?{ok:true,message:'נשלח קישור התחברות לדוא״ל אם החשבון קיים'}:{ok:false,message:'שליחת קישור ההתחברות נכשלה'};
 }catch{return{ok:false,message:'שליחת קישור ההתחברות נכשלה'};}
}
export async function signOut():Promise<void>{
 const row=readStored();
 try{
  if(row?.accessToken)await fetch('/api/supabase-auth?path=logout',{method:'POST',headers:{authorization:`Bearer ${row.accessToken}`,'content-type':'application/json'},body:'{}'});
 }catch{/* local session is still cleared below; revocation failure is not hidden from sync because the token is removed */}
 finally{storeSession(null);}
}
export async function authFetch(input:string,init:RequestInit={}){
 const auth=await authorizationHeader();
 return fetch(input,{...init,headers:{...auth,...(init.headers as Record<string,string>|undefined)}});
}

import { beforeEach, expect, it, vi } from 'vitest';
import { session, signOut, storeSession } from './auth-client';
const memory=new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{value:{getItem:(key:string)=>memory.get(key)??null,setItem:(key:string,value:string)=>void memory.set(key,value),removeItem:(key:string)=>void memory.delete(key),clear:()=>memory.clear()},configurable:true});
const row={accessToken:'a',refreshToken:'r',expiresAt:Date.now()+600000,userId:'',email:null};
beforeEach(()=>{memory.clear();vi.unstubAllGlobals();});
it('late initial user lookup cannot recreate a session after signout',async()=>{
 storeSession(row);
 vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(url.includes('auth-config'))return Promise.resolve(new Response('{"enabled":true,"supabaseUrl":null,"anonKey":null}'));
  if(url.includes('path=user'))return new Promise<Response>(resolve=>setTimeout(()=>resolve(new Response('{"id":"11111111-1111-4111-8111-111111111111"}')),20));
  return Promise.resolve(new Response('{}'));
 }));
 const pending=session();
 await signOut();
 expect(await pending).toBeNull();
 expect(localStorage.getItem('nivne.auth.session.v1')).toBeNull();
});
it('signout clears locally even when revocation network fails',async()=>{
 storeSession({...row,userId:'11111111-1111-4111-8111-111111111111'});
 vi.stubGlobal('fetch',vi.fn(()=>Promise.reject(new TypeError('offline'))));
 const result=await signOut();
 expect(result.remoteRevoked).toBe(false);
 expect(localStorage.getItem('nivne.auth.session.v1')).toBeNull();
});

it('transient refresh failure can retry successfully without stale overwrite',async()=>{
 storeSession({...row,accessToken:'expired',expiresAt:Date.now()-1000,userId:'11111111-1111-4111-8111-111111111111'});
 let calls=0;
 vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(url.includes('auth-config'))return Promise.resolve(new Response('{"enabled":true,"supabaseUrl":null,"anonKey":null}'));
  if(url.includes('path=token')){
   calls+=1;
   if(calls===1)return Promise.reject(new TypeError('transient'));
   return Promise.resolve(new Response(JSON.stringify({access_token:'fresh',refresh_token:'fresh-r',expires_in:3600,user:{id:'11111111-1111-4111-8111-111111111111'}})));
  }
  return Promise.resolve(new Response('{}'));
 }));
 expect(await session()).toBeNull();
 const retry=await session();
 expect(retry?.accessToken).toBe('fresh');
 expect(calls).toBe(2);
});
it('stale refresh response cannot overwrite a newer replacement session',async()=>{
 storeSession({...row,accessToken:'expired',expiresAt:Date.now()-1000,userId:'11111111-1111-4111-8111-111111111111'});
 vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(url.includes('auth-config'))return Promise.resolve(new Response('{"enabled":true,"supabaseUrl":null,"anonKey":null}'));
  if(url.includes('path=token'))return new Promise<Response>(resolve=>setTimeout(()=>resolve(new Response(JSON.stringify({access_token:'stale-token',expires_in:3600,user:{id:'11111111-1111-4111-8111-111111111111'}}))),20));
  return Promise.resolve(new Response('{}'));
 }));
 const pending=session();
 storeSession({accessToken:'new-account-token',refreshToken:'new-r',expiresAt:Date.now()+600000,userId:'22222222-2222-4222-8222-222222222222',email:null});
 expect(await pending).toBeNull();
 expect((JSON.parse(localStorage.getItem('nivne.auth.session.v1')??'{}') as {accessToken?:string}).accessToken).toBe('new-account-token');
});

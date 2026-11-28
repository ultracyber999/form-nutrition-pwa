/* eslint-disable no-undef */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

fs.mkdirSync('.tmp/api-validation', { recursive: true });
const esbuildPackage=fs.readdirSync('node_modules/.pnpm').find(name=>name.startsWith('esbuild@'));
if(!esbuildPackage)throw new Error('esbuild package not found');
const esbuildBin=`node_modules/.pnpm/${esbuildPackage}/node_modules/esbuild/bin/esbuild`;
for (const name of ['minimax-live', 'food-lookup', 'sync', 'usda-food-search']) {
  execFileSync(esbuildBin, [`api/${name}.ts`, '--bundle', '--format=esm', '--platform=node', `--outfile=.tmp/api-validation/${name}.mjs`], { stdio: 'pipe' });
}
const results=[];
function check(name,pass,details={}){results.push({name,status:pass?'PASS':'FAIL',details});if(!pass)throw new Error(name);}
const mini=(await import('../.tmp/api-validation/minimax-live.mjs')).default;
const food=(await import('../.tmp/api-validation/food-lookup.mjs')).default;
const authedPost=(body,headers={})=>post(body,{authorization:'Bearer synthetic-owner-token',...headers});
const post=(body,headers={})=>new Request('https://local.test/api/minimax-live',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});

delete process.env.MINIMAX_API_KEY;delete process.env.MINIMAX_API_BASE_URL;
process.env.SUPABASE_URL='https://auth.test';process.env.SUPABASE_ANON_KEY='synthetic-anon';process.env.NIVNE_OWNER_USER_ID='owner-user-id';
let response=await mini(post({text:'20 קילו 8',consent:false}));
check('minimaxExplicitConsentRequired',response.status===403,{status:response.status});
response=await mini(authedPost({text:'20 קילו 8',consent:true}));
check('minimaxMissingCredentialsFailsClosed',response.status===503,{status:response.status});

process.env.MINIMAX_API_KEY='synthetic-test-key';process.env.MINIMAX_API_BASE_URL='https://provider.test';
const originalFetch=globalThis.fetch;
let calls=[];
globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'other-model'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{"normalizedText":"","uncertainty":"unsupported"}'}}]}),{status:200});};
response=await mini(authedPost({text:'20 קילו 8',consent:true,context:{revision:1}}));
check('minimaxExactModelEntitlementRequired',response.status===503&&!calls.some(call=>call.url.endsWith('/chat/completions')),{status:response.status,calls:calls.length});

globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'MiniMax-M3.1-Flash'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{"normalizedText":"20 קילו 8 חזרות","uncertainty":"synthetic"}'}}]}),{status:200});};
calls=[];response=await mini(authedPost({text:'20 קילו 8',consent:true,context:{revision:1}}));
const completionCall=calls.find(call=>call.url.endsWith('/chat/completions'));
const upstreamBody=JSON.parse(String(completionCall?.options?.body??'{}'));
check('minimaxServerProxyUsesSecretOnlyServerSideAndBoundedPayload',response.status===200&&upstreamBody.model==='MiniMax-M3.1-Flash'&&String(calls.find(call=>call.url.endsWith('/models'))?.options?.headers?.authorization??'')==='Bearer synthetic-test-key'&&upstreamBody.max_tokens<=700&&String(upstreamBody.messages?.[1]?.content??'').includes('Context JSON'),{status:response.status,model:upstreamBody.model,maxTokens:upstreamBody.max_tokens});


globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'not-MiniMax-M3.1-Flash-but-contains-name'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{"normalizedText":"","uncertainty":"unsupported"}'}}]}),{status:200});};
calls=[];response=await mini(authedPost({text:'20 קילו 8',consent:true}));
check('minimaxSubstringModelNameDoesNotSatisfyExactEntitlement',response.status===503&&!calls.some(call=>call.url.endsWith('/chat/completions')),{status:response.status});
globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'MiniMax-M3.1-Flash'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'not JSON'}}]}),{status:200});};
calls=[];response=await mini(authedPost({text:'20 קילו 8',consent:true}));
check('minimaxMalformedProviderContentRejected',response.status===502,{status:response.status});

// Vision mode uses the documented OpenAI-compatible multimodal content shape and stays bounded/manual-verification-only.
globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'MiniMax-M3.1-Flash'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{"exerciseCandidates":[{"name":"Cable row","equipment":"cable","confidence":0.4}],"uncertainty":"synthetic"}'}}]}),{status:200});};
calls=[];response=await mini(authedPost({text:'identify visible candidate',consent:true,mode:'vision',task:'exercise_candidate',imageDataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='}));
const visionBody=JSON.parse(String(calls.find(call=>call.url.endsWith('/chat/completions'))?.options?.body??'{}'));
const visionContent=visionBody.messages?.[1]?.content;
check('minimaxVisionUsesDocumentedMultimodalShapeAndModel',response.status===200&&Array.isArray(visionContent)&&visionContent.some(part=>part.type==='image_url')&&visionContent.some(part=>part.type==='text')&&visionBody.model==='MiniMax-M3.1-Flash',{status:response.status,contentTypes:Array.isArray(visionContent)?visionContent.map(part=>part.type):null});
response=await mini(authedPost({text:'identify visible candidate',consent:true,mode:'vision',imageDataUrl:'data:image/svg+xml;base64,aGVsbG8='}));
check('minimaxVisionRejectsUnsupportedImageType',response.status===400,{status:response.status});
response=await mini(new Request('https://local.test/api/minimax-live',{method:'POST',headers:{'content-type':'application/json'},body:'{not-json'}));
check('minimaxMalformedRequestJsonRejected',response.status===400,{status:response.status});
response=await mini(authedPost({text:'identify visible candidate',consent:true,mode:'vision',imageDataUrl:'data:image/png;base64,AAAA'}));
check('minimaxRejectsPngWithInvalidMagicBytes',response.status===400,{status:response.status});
response=await mini(authedPost({text:'identify visible candidate',consent:true,mode:'vision',imageDataUrl:`data:image/png;base64,${'A'.repeat(4_500_001)}`}));
check('minimaxRejectsOversizedImagePayloadBeforeProvider',response.status===400,{status:response.status});
globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'MiniMax-M3.1-Flash'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'x'.repeat(120000)}}]}),{status:200});};
calls=[];response=await mini(authedPost({text:'20 קילו 8',consent:true}));
check('minimaxOversizedProviderResponseRejected',response.status===502,{status:response.status});

globalThis.fetch=originalFetch;

response=await food(new Request('https://local.test/api/food-lookup?gtin=7290000000000&consent=true'));
check('foodLookupRejectsBadGtinCheckDigit',response.status===400,{status:response.status});
globalThis.fetch=async()=>new Response(JSON.stringify({status:1,product:{product_name:'Synthetic Product',brands:'Fixture',code:'7290000000008',serving_quantity:30,nutriments:{'energy-kcal_100g':250,proteins_100g:12,carbohydrates_100g:20,fat_100g:8,fiber_100g:3}}}),{status:200});
response=await food(new Request('https://local.test/api/food-lookup?gtin=7290000000008&consent=true'));
const payload=await response.json();
check('foodLookupNormalizesCandidateWithProvenance',response.status===200&&payload.candidate.nutrientsPer100g.carbG===20&&payload.candidate.requiresConfirmation===true&&payload.candidate.provenance.source==='open-food-facts',{status:response.status,provenance:payload.candidate?.provenance?.source});
globalThis.fetch=originalFetch;


const sync=(await import('../.tmp/api-validation/sync.mjs')).default;
delete process.env.SUPABASE_URL;delete process.env.SUPABASE_ANON_KEY;
response=await sync(new Request('https://local.test/api/sync?op=pull',{headers:{authorization:'Bearer synthetic-user-token'}}));
check('syncMissingConfigurationFailsClosed',response.status===503,{status:response.status});
process.env.SUPABASE_URL='https://supabase.test';process.env.SUPABASE_ANON_KEY='synthetic-anon-key';
response=await sync(new Request('https://local.test/api/sync?op=pull'));
check('syncRequiresBearerAuthentication',response.status===401,{status:response.status});
calls=[];
globalThis.fetch=async(url,options)=>{
 calls.push({url:String(url),options});
 if(String(url).includes('/rest/v1/rpc/nivne_consume_api_quota'))return new Response('1',{status:200});if(String(url).includes('/auth/v1/user'))return new Response(JSON.stringify({id:'owner-user-id'}),{status:200});
 if(String(url).includes('/rest/v1/nivne_entities'))return new Response(JSON.stringify([]),{status:200});
 if(String(url).includes('/rpc/nivne_apply_sync_operations'))return new Response(JSON.stringify([{entity_type:'foodEntry',entity_id:'a',action:'applied',remote_version:3,base_version:2,local_mutation_id:'m1'}]),{status:200});
 return new Response('not found',{status:404});
};
response=await sync(new Request('https://local.test/api/sync?op=pull&cursor=0',{headers:{authorization:'Bearer synthetic-user-token'}}));
const pullUrl=calls.find(call=>call.url.includes('/rest/v1/nivne_entities'))?.url??'';
check('syncPullForwardsUserJwtAndFiltersOwner',response.status===200&&pullUrl.includes('owner_id=eq.owner-user-id')&&String(calls[1]?.options?.headers?.authorization??'')==='Bearer synthetic-user-token'&&!String(calls[1]?.options?.headers?.apikey??'').includes('service'),{status:response.status,pullUrl});
response=await sync(new Request('https://local.test/api/sync?op=push',{method:'POST',headers:{authorization:'Bearer synthetic-user-token','content-type':'application/json'},body:JSON.stringify({operations:[{entityType:'foodEntry',entityId:'a',baseVersion:2,schemaVersion:1,payload:{version:3},mutationId:'m1'}]})}));
const rpcCall=calls.find(call=>call.url.includes('/rpc/nivne_apply_sync_operations'));
check('syncPushUsesAtomicOwnerScopedRpcNotServiceRole',response.status===200&&Boolean(rpcCall)&&String(rpcCall?.options?.headers?.authorization??'')==='Bearer synthetic-user-token',{status:response.status,authorization:String(rpcCall?.options?.headers?.authorization??'')==='Bearer synthetic-user-token'});
globalThis.fetch=originalFetch;


const usda=(await import('../.tmp/api-validation/usda-food-search.mjs')).default;
delete process.env.USDA_FDC_API_KEY;
response=await usda(new Request('https://local.test/api/usda-food-search',{method:'POST',body:JSON.stringify({query:'chicken',consent:true})}));
check('usdaUnauthenticatedRequestRejectedBeforeUpstream',response.status===401||response.status===503,{status:response.status});
globalThis.fetch=async(url)=>String(url).includes('/auth/v1/user')?new Response(JSON.stringify({id:'owner-user-id'}),{status:200}):new Response('unexpected upstream',{status:500});
response=await usda(new Request('https://local.test/api/usda-food-search',{method:'POST',headers:{authorization:'Bearer synthetic-owner-token'},body:JSON.stringify({query:'chicken',consent:true})}));
check('usdaMissingKeyFailsClosed',response.status===503,{status:response.status});
process.env.USDA_FDC_API_KEY='synthetic-usda-key';
globalThis.fetch=async(url)=>String(url).includes('/auth/v1/user')?new Response(JSON.stringify({id:'owner-user-id'}),{status:200}):new Response(JSON.stringify({foods:[{description:'Chicken, synthetic',brandName:null,fdcId:123,dataType:'SR Legacy',foodNutrients:[{nutrientNumber:'208',value:150},{nutrientNumber:'203',value:20},{nutrientNumber:'205',value:0},{nutrientNumber:'204',value:6},{nutrientNumber:'291',value:0}]}]}),{status:200});
response=await usda(new Request('https://local.test/api/usda-food-search',{method:'POST',headers:{authorization:'Bearer synthetic-owner-token'},body:JSON.stringify({query:'chicken',consent:true})}));
const usdaPayload=await response.json();
check('usdaNormalizesCandidatesWithConfirmationAndProvenance',response.status===200&&usdaPayload.candidates?.[0]?.externalId==='123'&&usdaPayload.candidates?.[0]?.nutrientsPer100g?.proteinG===20&&usdaPayload.requiresConfirmation===true,{status:response.status,protein:usdaPayload.candidates?.[0]?.nutrientsPer100g?.proteinG});
globalThis.fetch=originalFetch;

fs.mkdirSync('docs/evidence/nivne-live', { recursive: true });
fs.writeFileSync('docs/evidence/provider-boundary-mock-results.json',`${JSON.stringify({mode:'mocked provider boundary only; no live provider credential or network verification',results},null,2)}\n`);
console.log(JSON.stringify({total:results.length,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length}));

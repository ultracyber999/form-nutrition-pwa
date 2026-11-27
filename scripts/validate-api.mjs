/* eslint-disable no-undef */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

fs.mkdirSync('.tmp/api-validation', { recursive: true });
const esbuildPackage=fs.readdirSync('node_modules/.pnpm').find(name=>name.startsWith('esbuild@'));
if(!esbuildPackage)throw new Error('esbuild package not found');
const esbuildBin=`node_modules/.pnpm/${esbuildPackage}/node_modules/esbuild/bin/esbuild`;
for (const name of ['minimax-live', 'food-lookup']) {
  execFileSync(esbuildBin, [`api/${name}.ts`, '--bundle', '--format=esm', '--platform=node', `--outfile=.tmp/api-validation/${name}.mjs`], { stdio: 'pipe' });
}
const results=[];
function check(name,pass,details={}){results.push({name,status:pass?'PASS':'FAIL',details});if(!pass)throw new Error(name);}
const mini=(await import('../.tmp/api-validation/minimax-live.mjs')).default;
const food=(await import('../.tmp/api-validation/food-lookup.mjs')).default;
const post=(body,headers={})=>new Request('https://local.test/api/minimax-live',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});

delete process.env.MINIMAX_API_KEY;delete process.env.MINIMAX_API_BASE_URL;
let response=await mini(post({text:'20 קילו 8',consent:false}));
check('minimaxExplicitConsentRequired',response.status===403,{status:response.status});
response=await mini(post({text:'20 קילו 8',consent:true}));
check('minimaxMissingCredentialsFailsClosed',response.status===503,{status:response.status});

process.env.MINIMAX_API_KEY='synthetic-test-key';process.env.MINIMAX_API_BASE_URL='https://provider.test';
const originalFetch=globalThis.fetch;
let calls=[];
globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'other-model'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{}'}}]}),{status:200});};
response=await mini(post({text:'20 קילו 8',consent:true,context:{revision:1}}));
check('minimaxExactModelEntitlementRequired',response.status===503&&calls.length===1,{status:response.status,calls:calls.length});

globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});if(String(url).endsWith('/models'))return new Response(JSON.stringify({data:[{id:'MiniMax-M3.1-Flash'}]}),{status:200});return new Response(JSON.stringify({choices:[{message:{content:'{"intent":"log_set"}'}}]}),{status:200});};
calls=[];response=await mini(post({text:'20 קילו 8',consent:true,context:{revision:1}}));
const upstreamBody=JSON.parse(String(calls[1]?.options?.body??'{}'));
check('minimaxServerProxyUsesSecretOnlyServerSideAndBoundedPayload',response.status===200&&upstreamBody.model==='MiniMax-M3.1-Flash'&&String(calls[0]?.options?.headers?.authorization??'')==='Bearer synthetic-test-key'&&upstreamBody.max_tokens<=700,{status:response.status,model:upstreamBody.model,maxTokens:upstreamBody.max_tokens});
globalThis.fetch=originalFetch;

response=await food(new Request('https://local.test/api/food-lookup?gtin=7290000000000'));
check('foodLookupRejectsBadGtinCheckDigit',response.status===400,{status:response.status});
globalThis.fetch=async()=>new Response(JSON.stringify({status:1,product:{product_name:'Synthetic Product',brands:'Fixture',code:'7290000000008',serving_quantity:30,nutriments:{'energy-kcal_100g':250,proteins_100g:12,carbohydrates_100g:20,fat_100g:8,fiber_100g:3}}}),{status:200});
response=await food(new Request('https://local.test/api/food-lookup?gtin=7290000000008'));
const payload=await response.json();
check('foodLookupNormalizesCandidateWithProvenance',response.status===200&&payload.candidate.nutrientsPer100g.carbG===20&&payload.candidate.requiresConfirmation===true&&payload.candidate.provenance.source==='open-food-facts',{status:response.status,provenance:payload.candidate?.provenance?.source});
globalThis.fetch=originalFetch;

fs.mkdirSync('docs/evidence/nivne-live', { recursive: true });
fs.writeFileSync('docs/evidence/provider-boundary-mock-results.json',`${JSON.stringify({mode:'mocked provider boundary only; no live provider credential or network verification',results},null,2)}\n`);
console.log(JSON.stringify({total:results.length,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length}));

/* Server-side USDA FoodData Central search proxy. API key remains server-only; candidates require explicit owner confirmation before persistence. */
import { readJson } from './_lib/body';
import { consumeQuota, errorResponse, json, object, requireVerifiedOwner } from './_lib/owner';
export const config={runtime:'edge'};
const TIMEOUT_MS=8000;
function nutrient(rows:unknown,numbers:number[]):number|null{
 if(!Array.isArray(rows))return null;
 for(const row of rows){if(!row||typeof row!=='object')continue;const item=row as Record<string,unknown>;const number=typeof item.nutrientNumber==='string'?Number(item.nutrientNumber):typeof item.nutrientId==='number'?item.nutrientId:null;if(number!==null&&numbers.includes(number)){const value=typeof item.value==='number'?item.value:null;if(value!==null&&Number.isFinite(value)&&value>=0)return value;}}
 return null;
}
export default async function handler(request:Request):Promise<Response>{
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 let body:unknown;
 try{
  body=await readJson(request,2000);
 }catch(error){return error instanceof RangeError?json({error:'bounded_query_exceeded'},413):json({error:'malformed_json'},400);}
 if(!object(body))return json({error:'json_object_required'},400);
 if(body.consent!==true)return json({error:'explicit_consent_required'},403);
 if(typeof body.query!=='string'||!body.query.trim()||body.query.length>160)return json({error:'bounded_query_required'},400);
 const auth=await requireVerifiedOwner(request);
 if(!auth.ok)return errorResponse(auth);
 const key=process.env.USDA_FDC_API_KEY;
 if(!key||process.env.NIVNE_ENABLE_USDA_FDC!=='true')return json({error:'usda_not_configured'},503);
 const quota=await consumeQuota(auth,'usda_food_search');
 if(quota)return errorResponse(quota);
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),TIMEOUT_MS);
 try{
  const upstream=await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}&pageSize=10`,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},signal:controller.signal,body:JSON.stringify({query:body.query.trim(),pageSize:10,dataType:['Foundation','SR Legacy','Survey (FNDDS)','Branded']})});
  if(!upstream.ok)return json({error:'usda_lookup_failed',status:upstream.status},502);
  const payload=await upstream.json() as {foods?:unknown};
  const candidates=(Array.isArray(payload.foods)?payload.foods:[]).map(food=>{
   if(!food||typeof food!=='object')return null;const row=food as Record<string,unknown>;
   const nutrients=row.foodNutrients;
   return {name:typeof row.description==='string'?row.description.slice(0,160):null,brand:typeof row.brandName==='string'?row.brandName.slice(0,160):null,externalId:typeof row.fdcId==='number'||typeof row.fdcId==='string'?String(row.fdcId):null,dataType:typeof row.dataType==='string'?row.dataType:null,nutrientsPer100g:{kcal:nutrient(nutrients,[208,1008]),proteinG:nutrient(nutrients,[203,1003]),carbG:nutrient(nutrients,[205,1005]),fatG:nutrient(nutrients,[204,1004]),fiberG:nutrient(nutrients,[291,1079])},requiresConfirmation:true};
  }).filter(row=>row!==null&&typeof row.name==='string'&&row.externalId!==null);
  return json({status:'candidates',candidates,provenance:{source:'usda-fdc',license:'USDA public data; verify specific dataset terms before redistribution',retrievedAt:new Date().toISOString()},requiresConfirmation:true});
 }catch(error){return json({error:error instanceof Error&&error.name==='AbortError'?'usda_timeout':'usda_request_failed'},502);}
 finally{clearTimeout(timeout);}
}

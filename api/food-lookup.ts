/* Server-side food lookup proxy. Keeps third-party food network access off the client and preserves provenance. */
export const config={runtime:'edge'};
const WINDOW_MS=60000,MAX_REQUESTS=30;const hits=new Map<string,number[]>();
function limited(key:string){const now=Date.now();const rows=(hits.get(key)??[]).filter(t=>now-t<WINDOW_MS);if(rows.length>=MAX_REQUESTS)return true;rows.push(now);hits.set(key,rows);return false;}
function json(value:unknown,status=200){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});}
function validGtin(value:string){if(!/^\d+$/.test(value)||![8,12,13,14].includes(value.length)||!/[1-9]/.test(value))return false;const digits:number[]=[];for(let index=0;index<value.length;index+=1)digits.push(value.charCodeAt(index)-48);const check=digits.at(-1)??-1;const sum=digits.slice(0,-1).reverse().reduce((acc,digit,index)=>acc+digit*(index%2===0?3:1),0);return (sum+check)%10===0;}
export default async function handler(request:Request):Promise<Response>{
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const url=new URL(request.url);const gtin=url.searchParams.get('gtin')??'';
 if(url.searchParams.get('consent')!=='true')return json({error:'explicit_consent_required'},403);
 if(limited(request.headers.get('x-forwarded-for')??'unknown'))return json({error:'rate_limited'},429);
 if(!validGtin(gtin))return json({error:'invalid_gtin'},400);
 if(process.env.NIVNE_ENABLE_OPEN_FOOD_FACTS!=='true')return json({error:'external_food_lookup_disabled',message:'Open Food Facts lookup is disabled by server policy for this isolated staging artifact.'},503);
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),8000);
 try{
  const response=await fetch(`https://world.openfoodfacts.org/api/v2/product/${gtin}.json`,{signal:controller.signal,headers:{accept:'application/json','user-agent':'FORM-private-nutrition-app/0.1 contact-config-required'}});
  if(response.status===404)return json({status:'not_found',gtin},404);
  if(!response.ok)return json({error:'upstream_error',status:response.status},502);
  const payload=await response.json() as {status?:number;product?:{product_name?:string;brands?:string;code?:string;nutriments?:Record<string,unknown>;serving_quantity?:number}};
  const product=payload.product;
  if(payload.status!==1||!product?.product_name||!product.code)return json({status:'not_found',gtin},404);
  const num=(key:string)=>typeof product.nutriments?.[key]==='number'?product.nutriments[key]:null;
  return json({status:'candidate',candidate:{name:product.product_name,brand:product.brands??null,gtin:product.code,nutrientsPer100g:{kcal:num('energy-kcal_100g'),proteinG:num('proteins_100g'),carbG:num('carbohydrates_100g'),fatG:num('fat_100g'),fiberG:num('fiber_100g')},servingGrams:typeof product.serving_quantity==='number'?product.serving_quantity:null,provenance:{source:'open-food-facts',sourceId:product.code,license:'ODbL-1.0; attribution and share-alike obligations must be reviewed before redistribution',retrievedAt:new Date().toISOString()},requiresConfirmation:true}});
 }catch(error){return json({error:error instanceof Error&&error.name==='AbortError'?'lookup_timeout':'lookup_failed'},502);}
 finally{clearTimeout(timeout);}
}

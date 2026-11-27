export type FoodProvenance={source:'israeli-national'|'usda-fdc'|'open-food-facts';sourceId:string;license:string;retrievedAt:string;raw?:unknown};
export type RemoteFoodCandidate={name:string;brand:string|null;gtin:string|null;nutrientsPer100g:{kcal:number|null;proteinG:number|null;carbG:number|null;fatG:number|null;fiberG:number|null};provenance:FoodProvenance;requiresConfirmation:true};
export function openFoodFactsProductUrl(gtin:string){if(!/^\d{8,14}$/.test(gtin))throw new Error('invalid_gtin');return `https://world.openfoodfacts.org/api/v2/product/${gtin}.json`;}
export function usdaSearchUrl(query:string,apiKeyPresent:boolean){if(!apiKeyPresent)throw new Error('usda_api_key_required');return `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(query)}&pageSize=10`;}
export function israeliNationalContract(){return {status:'contract-only-until-license-and-endpoint-verified',required:['dataset license','authoritative endpoint','nutrient field mapping','update cadence','provenance identifiers']} as const;}
export function normalizeOpenFoodFactsProduct(json:unknown,retrievedAt:string):RemoteFoodCandidate|null{
 const row=json as {status?:number;product?:{product_name?:string;brands?:string;code?:string;nutriments?:Record<string,unknown>}};const p=row.product;
 if(row.status!==1||!p?.product_name||!p.code)return null;
 const num=(key:string)=>typeof p.nutriments?.[key]==='number'?p.nutriments[key]:null;
 return {name:p.product_name,brand:p.brands??null,gtin:p.code,nutrientsPer100g:{kcal:num('energy-kcal_100g'),proteinG:num('proteins_100g'),carbG:num('carbohydrates_100g'),fatG:num('fat_100g'),fiberG:num('fiber_100g')},provenance:{source:'open-food-facts',sourceId:p.code,license:'ODbL-1.0; verify attribution/share-alike obligations before redistribution',retrievedAt,raw:p},requiresConfirmation:true};
}

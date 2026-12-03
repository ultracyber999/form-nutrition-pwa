#!/usr/bin/env node
/* USDA Foundation Foods adapter: official JSON zip -> provenance-preserving JSONL input for food-catalog-etl.
   Macro mapping uses FDC nutrient IDs, not nutrient numbers: protein 1003/203, fat 1004/204,
   carbohydrate-by-difference 1005/205, traditional energy 1008/208, fiber 1079/291,
   Atwater general 2047/957 and Atwater specific 2048/958. */
import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import {execFileSync} from 'node:child_process';
const args=process.argv.slice(2);const arg=(name,fallback=null)=>{const i=args.indexOf(`--${name}`);return i>=0?args[i+1]:fallback};
const zip=arg('input');const output=arg('output','.tmp/usda-foundation-raw.jsonl');const manifestPath=arg('manifest','.tmp/usda-foundation-manifest.json');const release=arg('release','2026-10-29');const mapPath=arg('hebrew-map','scripts/data-usda-foundation-hebrew-map.json');
export function classifyUsdaFoundationPreparation(description){
 const d=description.toLowerCase();
 const raw=/(^|[, ]\s*)raw\b|uncooked|unprepared/.test(d);
 const cooked=/\bcooked\b|braised|roasted|grilled|boiled|baked|fried|pan-fried|broiled|steamed|heated/.test(d);
 const restaurant=/restaurant|fast food/.test(d);
 const multi=/tamale|pupusas|onion rings|fried rice|sweet and sour/.test(d);
 const packaged=/commercial|pre-packaged|canned|bottled|ready-to-serve|pickles|process cheese|frankfurter|sausage|deli meat/.test(d);
 const dried=/\bdried\b/.test(d);
 if(raw&&cooked)return 'unknown';
 if(restaurant||multi)return 'prepared';
 if(cooked)return 'cooked';
 if(packaged)return 'packaged';
 if(dried)return 'prepared';
 if(raw)return 'raw';
 return 'unknown';
}
function main(){
 if(!zip)throw new Error('--input zip is required');
 const tmp=path.join('.tmp','usda-foundation-extract');fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
 execFileSync('unzip',['-oq',zip,'-d',tmp]);
 const jsonFile=fs.readdirSync(tmp).find(name=>name.endsWith('.json'));if(!jsonFile)throw new Error('USDA zip contains no JSON');
 const payload=JSON.parse(fs.readFileSync(path.join(tmp,jsonFile),'utf8'));
 const rows=payload.FoundationFoods;if(!Array.isArray(rows))throw new Error('FoundationFoods array missing');
 const hebrewMap=fs.existsSync(mapPath)?JSON.parse(fs.readFileSync(mapPath,'utf8')):{};
 const macroIds={proteinG:1003,fatG:1004,carbG:1005,fiberG:1079};
 const energyIds={traditional:1008,specificAtwater:2048,generalAtwater:2047};
 const detail=(item)=>({amount:typeof item.amount==='number'?item.amount:null,unit:item.nutrient?.unitName??'',dataPoints:typeof item.dataPoints==='number'?item.dataPoints:null,derivation:item.foodNutrientDerivation?.description??null,measured:item.foodNutrientDerivation?.code==='A'?true:null,sourceId:typeof item.nutrient?.id==='number'?item.nutrient.id:null,sourceNumber:typeof item.nutrient?.number==='string'?item.nutrient.number:null,sourceName:typeof item.nutrient?.name==='string'?item.nutrient.name:null});
 const out=[];const rejected=[];
for(const food of rows){
 try{
  const details={};const byId=new Map();
  for(const item of food.foodNutrients??[]){
   const nutrientId=typeof item.nutrient?.id==='number'?item.nutrient.id:null;
   if(nutrientId===null)continue;
   const d=detail(item);details[`fdc-${nutrientId}`]=d;byId.set(nutrientId,d);
  }
  const qualityIssues=[];const nutrientsPer100g={kcal:null,proteinG:null,carbG:null,fatG:null,fiberG:null};
  for(const [key,id] of Object.entries(macroIds)){
   const value=byId.get(id)?.amount??null;
   if(typeof value==='number'&&value<0){qualityIssues.push(`negative_source_${key}_preserved_in_provenance`);nutrientsPer100g[key]=null;}
   else nutrientsPer100g[key]=value;
   if(value===null)qualityIssues.push(`missing_source_${key}`);
  }
  const traditional=byId.get(energyIds.traditional)?.amount??null;
  const specific=byId.get(energyIds.specificAtwater)?.amount??null;
  const general=byId.get(energyIds.generalAtwater)?.amount??null;
  const selected=traditional??specific??general;
  const selectedId=traditional!==null?energyIds.traditional:specific!==null?energyIds.specificAtwater:general!==null?energyIds.generalAtwater:null;
  nutrientsPer100g.kcal=typeof selected==='number'&&selected>=0?selected:null;
  if(nutrientsPer100g.kcal===null)qualityIssues.push('missing_or_invalid_source_energy');
  const portions=(food.foodPortions??[]).filter(row=>typeof row.gramWeight==='number'&&row.gramWeight>0).map(row=>({description:[row.amount??row.value??'',row.measureUnit?.name??'',row.modifier??''].filter(Boolean).join(' ').trim()||'serving',gramWeight:row.gramWeight,amount:typeof (row.amount??row.value)==='number'?(row.amount??row.value):null,unit:row.measureUnit?.name??null}));
  const localized=hebrewMap[String(food.fdcId)]??null;
  out.push({
   name:food.description,brand:null,provider:'usda-fdc',license:'CC0-1.0',attribution:'USDA FoodData Central Foundation Foods, CC0',externalId:String(food.fdcId),gtin:null,sourceVersion:release,
   preparationState:classifyUsdaFoundationPreparation(food.description),nutrientsPer100g,micronutrients:details,qualityIssues:[...new Set(qualityIssues)],servingGrams:portions[0]?.gramWeight??null,householdServings:portions,
   localizedNames:localized?{he:localized.nameHe}:undefined,nameHe:localized?.nameHe??null,hebrewAliases:localized?.aliases??[],sourceRelease:release,sourcePublicationDate:food.publicationDate??null,category:food.foodCategory?.description??null,
   energySelection:{policy:'prefer traditional FDC energy 1008; fallback Atwater specific 2048 then Atwater general 2047; no missing energy is invented',selectedFdcId:selectedId,generalAtwaterKcal:general,specificAtwaterKcal:specific}
  });
 }catch(error){rejected.push({fdcId:food.fdcId,error:error instanceof Error?error.message:String(error)});}
}
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,out.map(row=>JSON.stringify(row)).join('\n')+'\n');
const zipHash=crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');const inputHash=crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex');
const manifest={provider:'usda-fdc',license:'CC0-1.0',sourceVersion:release,rowCount:out.length,inputSha256:inputHash,zipSha256:zipHash,sourceUrl:'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip',licenseUrl:'https://fdc.nal.usda.gov/data-documentation/',retrievedAt:new Date().toISOString(),rejectedRows:rejected.length,rejected:rejected.slice(0,20),nutrientIdMapping:{protein:{id:1003,number:'203'},fat:{id:1004,number:'204'},carbohydrateByDifference:{id:1005,number:'205'},traditionalEnergy:{id:1008,number:'208'},fiber:{id:1079,number:'291'},atwaterGeneralEnergy:{id:2047,number:'957'},atwaterSpecificEnergy:{id:2048,number:'958'}}};
fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
console.log(JSON.stringify({rows:out.length,rejected:rejected.length,inputHash,zipHash,output,manifestPath}));
}
if(import.meta.url===`file://${process.argv[1]}`)main();

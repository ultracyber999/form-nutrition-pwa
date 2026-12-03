#!/usr/bin/env node
/* USDA Foundation Foods adapter: official JSON zip -> licensing/provenance-preserving JSONL input for food-catalog-etl. */
import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import {execFileSync} from 'node:child_process';
const args=process.argv.slice(2);const arg=(name,fallback=null)=>{const i=args.indexOf(`--${name}`);return i>=0?args[i+1]:fallback};
const zip=arg('input');const output=arg('output','.tmp/usda-foundation-raw.jsonl');const manifestPath=arg('manifest','.tmp/usda-foundation-manifest.json');const release=arg('release','2026-10-29');
if(!zip)throw new Error('--input zip is required');
const tmp=path.join('.tmp','usda-foundation-extract');fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
execFileSync('unzip',['-oq',zip,'-d',tmp]);
const jsonFile=fs.readdirSync(tmp).find(name=>name.endsWith('.json'));if(!jsonFile)throw new Error('USDA zip contains no JSON');
const payload=JSON.parse(fs.readFileSync(path.join(tmp,jsonFile),'utf8'));
const rows=payload.FoundationFoods;if(!Array.isArray(rows))throw new Error('FoundationFoods array missing');
const macro={kcal:['1008'],proteinG:['1003'],carbG:['1005'],fatG:['1004'],fiberG:['1079']};
function detail(item){return{amount:typeof item.amount==='number'?item.amount:null,unit:item.nutrient?.unitName??'',dataPoints:typeof item.dataPoints==='number'?item.dataPoints:null,derivation:item.foodNutrientDerivation?.description??null,measured:item.foodNutrientDerivation?.code==='A'?true:null};}
const out=[];const rejected=[];
for(const food of rows){
 try{
  const nutrientsPer100g={kcal:null,proteinG:null,carbG:null,fatG:null,fiberG:null};const micronutrients={};
  for(const item of food.foodNutrients??[]){
   const num=String(item.nutrient?.number??'');const value=typeof item.amount==='number'?item.amount:null;const unit=String(item.nutrient?.unitName??'').toLowerCase();
   for(const [key,ids] of Object.entries(macro))if(ids.includes(num)){
    if(num==='1008'&&unit!=='kcal')continue;
    nutrientsPer100g[key]=value;
   }
   micronutrients[`usda-${num}`]=detail(item);
  }
  const portion=(food.foodPortions??[]).find(row=>typeof row.gramWeight==='number'&&row.gramWeight>0);
  out.push({name:food.description,nameHe:null,brand:null,provider:'usda-fdc',license:'CC0-1.0',attribution:'USDA FoodData Central Foundation Foods, CC0',externalId:String(food.fdcId),sourceVersion:release,preparationState:/commercial|prepared|restaurant/i.test(food.description)?'prepared':'raw',nutrientsPer100g,micronutrients,servingGrams:portion?.gramWeight??null,gtin:null,sourceRelease:release,retrievalDate:new Date().toISOString().slice(0,10),sourcePublicationDate:food.publicationDate??null,category:food.foodCategory?.description??null});
 }catch(error){rejected.push({fdcId:food.fdcId,error:error instanceof Error?error.message:String(error)});}
}
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,out.map(row=>JSON.stringify(row)).join('\n')+'\n');
const zipHash=crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');const inputHash=crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex');
const manifest={provider:'usda-fdc',license:'CC0-1.0',sourceVersion:release,rowCount:out.length,inputSha256:inputHash,zipSha256:zipHash,sourceUrl:'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip',licenseUrl:'https://fdc.nal.usda.gov/data-documentation/',retrievedAt:new Date().toISOString(),rejectedRows:rejected.length,rejected:rejected.slice(0,20)};
fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
console.log(JSON.stringify({rows:out.length,rejected:rejected.length,inputHash,zipHash,output,manifestPath}));

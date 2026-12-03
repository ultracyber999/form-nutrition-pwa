#!/usr/bin/env node
/* Licensing-aware catalog ETL scaffold. Does not fetch or redistribute proprietary data. */
import fs from 'node:fs';
import crypto from 'node:crypto';

const args=process.argv.slice(2);
function arg(name,fallback){const index=args.indexOf(`--${name}`);return index>=0?args[index+1]:fallback;}
const input=arg('input',null),output=arg('output','.tmp/food-catalog-normalized.jsonl'),reportPath=arg('report','.tmp/food-catalog-etl-report.json'),timestamp=arg('timestamp','1970-01-01T00:00:00.000Z'),manifestPath=arg('manifest',null);
const allowedLicenses=new Set(['CC0-1.0','ODbL-1.0','public-domain','synthetic-fixture','owner-created']);
const runtimeProviders=new Set(['builtin-generic','user-label','user-estimate','open-food-facts','usda-fdc','minimax-vision','legacy-import','synthetic']);
const nutrientBounds={kcal:10000,proteinG:1000,carbG:1200,fatG:1000,fiberG:300};
function validGtin(value){
 if(typeof value!=='string'||!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)||/^0+$/.test(value))return false;
 const digits=[...value].map(Number);const check=digits.pop();let sum=0;
 digits.reverse().forEach((digit,index)=>{sum+=digit*(index%2===0?3:1);});
 return (10-(sum%10))%10===check;
}
function stable(value){
 if(Array.isArray(value))return `[${value.map(stable).join(',')}]`;
 if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
 return JSON.stringify(value);
}
function validate(row){
 const errors=[];
 if(!row||typeof row!=='object'||Array.isArray(row))return['row_not_object'];
 for(const key of ['name','provider','license','nutrientsPer100g'])if(!(key in row))errors.push(`missing_${key}`);
 if(typeof row.name!=='string'||row.name.trim().length<1||row.name.length>220)errors.push('invalid_name');
 if(typeof row.brand!=='undefined'&&row.brand!==null&&(typeof row.brand!=='string'||row.brand.length>160))errors.push('invalid_brand');
 if(typeof row.provider!=='string'||!runtimeProviders.has(row.provider))errors.push('provider_not_in_runtime_schema');
 if(!allowedLicenses.has(row.license))errors.push('license_not_allowlisted');
 if(typeof row.attribution!=='undefined'&&row.attribution!==null&&typeof row.attribution!=='string')errors.push('invalid_attribution');
 if(typeof row.externalId!=='undefined'&&row.externalId!==null&&(typeof row.externalId!=='string'||row.externalId.length>160))errors.push('invalid_external_id');
 if(typeof row.sourceVersion!=='undefined'&&row.sourceVersion!==null&&(typeof row.sourceVersion!=='string'||row.sourceVersion.length>80))errors.push('invalid_source_version');
 if(typeof row.preparationState!=='undefined'&&!['raw','cooked','prepared','packaged','unknown'].includes(row.preparationState))errors.push('invalid_preparation_state');
 const nutrients=row.nutrientsPer100g;
 if(!nutrients||typeof nutrients!=='object'||Array.isArray(nutrients))errors.push('invalid_nutrients');
 else{
  for(const key of Object.keys(nutrients))if(!(key in nutrientBounds))errors.push(`unknown_nutrient_${key}`);
  for(const [key,max] of Object.entries(nutrientBounds)){
   const value=nutrients[key];
   if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0||value>max))errors.push(`invalid_${key}`);
  }
 }
 if(row.gtin!==undefined&&row.gtin!==null&&!validGtin(row.gtin))errors.push('invalid_gtin_checksum');
 if(row.micronutrients!==undefined&&(typeof row.micronutrients!=='object'||row.micronutrients===null||Array.isArray(row.micronutrients)))errors.push('invalid_micronutrients');
 if(row.qualityIssues!==undefined&&!Array.isArray(row.qualityIssues))errors.push('invalid_quality_issues');
 if(row.householdServings!==undefined&&!Array.isArray(row.householdServings))errors.push('invalid_household_servings');
 if(typeof row.servingGrams!=='undefined'&&row.servingGrams!==null&&(typeof row.servingGrams!=='number'||!Number.isFinite(row.servingGrams)||row.servingGrams<=0||row.servingGrams>5000))errors.push('invalid_serving_grams');
 return errors;
}
function uuidFromDigest(digest,offset){
 const hex=(start,length)=>digest.slice((offset+start)%64,(offset+start)%64+length);
 return `${hex(0,8)}-${hex(8,4)}-4${hex(13,3)}-8${hex(17,3)}-${hex(20,12)}`;
}
export function transform(text,options={}){
 const packageTimestamp=typeof options.timestamp==='string'&&!Number.isNaN(Date.parse(options.timestamp))?options.timestamp:timestamp;
 const normalized=[];const rejected=[];const seen=new Set();const sourceSeen=new Map();
 const lines=text.split(/\n/);
 lines.forEach((line,index)=>{
  if(!line.trim())return;
  let row;
  try{row=JSON.parse(line);}catch{rejected.push({row:index+1,errors:['malformed_json']});return;}
  const errors=validate(row);
  const manifest=options.manifest;
  if(errors.length===0&&manifest&&row&&typeof row==='object'){
   if(row.provider!==manifest.provider)errors.push('manifest_provider_mismatch');
   if(row.license!==manifest.license)errors.push('manifest_license_mismatch');
   if(manifest.sourceVersion!==undefined&&row.sourceVersion!==manifest.sourceVersion)errors.push('manifest_source_version_mismatch');
  }
  const hasExternal=row&&typeof row==='object'&&typeof row.externalId==='string'&&row.externalId.trim().length>0;
  const stableSourceIdentity=hasExternal?`${row.provider}|${row.externalId}`:'';
  const sourceIdentity=hasExternal?`${stableSourceIdentity}|${row.sourceVersion??'unversioned'}`:'';
  if(!errors.length&&hasExternal){
   const sourceFingerprint=JSON.stringify({name:String(row.name??'').trim().toLocaleLowerCase('he-IL'),brand:row.brand??null});
   const previous=sourceSeen.get(sourceIdentity);
   if(previous&&previous!==sourceFingerprint)errors.push('conflicting_external_id');
   sourceSeen.set(sourceIdentity,sourceFingerprint);
  }
  const stableIdentity=hasExternal?stableSourceIdentity:`${row.provider}|fallback|${String(row.name??'').trim().toLocaleLowerCase('he-IL')}|${row.brand??''}`;
  const identity=hasExternal?sourceIdentity:`${stableIdentity}|${row.sourceVersion??'unversioned'}`;
  if(!errors.length&&seen.has(identity))errors.push('duplicate_row');
  if(errors.some(error=>error.startsWith('manifest_')))throw new Error(`catalog manifest mismatch at row ${index+1}`);
  if(errors.length){rejected.push({row:index+1,errors});return;}
  seen.add(identity);
  const digest=crypto.createHash('sha256').update(stableIdentity).digest('hex');
  const versionDigest=crypto.createHash('sha256').update(identity).digest('hex');
  const aliases=[...new Set([row.name.trim(),typeof row.nameHe==='string'?row.nameHe.trim().slice(0,160):null,...(Array.isArray(row.hebrewAliases)?row.hebrewAliases:[])].filter(value=>typeof value==='string'&&value.length>0&&value.length<=160))];
  const semanticContent={identity,name:row.name.trim(),brand:row.brand??null,aliases,preparationState:row.preparationState??'unknown',basis:'per-100g',servingGrams:row.servingGrams??null,householdServings:row.householdServings??[],nutrients:row.nutrientsPer100g,micronutrients:row.micronutrients??{},qualityIssues:row.qualityIssues??[],gtin:row.gtin??null,provider:row.provider,license:row.license,attribution:row.attribution??null,externalId:row.externalId??null,sourceVersion:row.sourceVersion??null,sourcePublicationDate:row.sourcePublicationDate??null,sourceRelease:row.sourceRelease??null,category:row.category??null,localizedNames:row.localizedNames??{},energySelection:row.energySelection??null};
  const contentDigest=crypto.createHash('sha256').update(stable(semanticContent)).digest('hex');
  normalized.push({
   id:uuidFromDigest(contentDigest,0),foodId:uuidFromDigest(digest,8),source:{id:uuidFromDigest(versionDigest,16),provider:row.provider,license:row.license,attribution:typeof row.attribution==='string'?row.attribution:`${row.provider} imported catalog`,externalId:row.externalId??null},
   name:row.name.trim(),brand:typeof row.brand==='string'?row.brand:null,
   aliases,
   preparationState:row.preparationState??'unknown',basis:'per-100g',nutrients:row.nutrientsPer100g,micronutrients:row.micronutrients,gtin:row.gtin??null,qualityIssues:row.qualityIssues??[],householdServings:row.householdServings??[],sourcePublicationDate:row.sourcePublicationDate??null,sourceRelease:row.sourceRelease??null,category:row.category??null,localizedNames:row.localizedNames,energySelection:row.energySelection,servingGrams:row.servingGrams??null,
   version:1,createdAt:packageTimestamp,updatedAt:packageTimestamp,sourceVersion:row.sourceVersion??null
  });
 });
 const inputHash=crypto.createHash('sha256').update(text).digest('hex');
 const outputHash=crypto.createHash('sha256').update(normalized.map(row=>JSON.stringify(row)).join('\n')).digest('hex');
 return {normalized,rejected,inputHash,outputHash};
}
function readManifest(path){
 if(!path)return null;
 const parsed=JSON.parse(fs.readFileSync(path,'utf8'));
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||typeof parsed.provider!=='string'||typeof parsed.license!=='string')throw new Error('catalog manifest must include provider and license');
 return parsed;
}
if(import.meta.url===`file://${process.argv[1]}`){
 if(!input)throw new Error('--input JSONL is required; use scripts/generate-synthetic-food-catalog.mjs first');
 const text=fs.readFileSync(input,'utf8');
 const manifest=readManifest(manifestPath);
 if(manifest?.inputSha256&&manifest.inputSha256!==crypto.createHash('sha256').update(text).digest('hex'))throw new Error('catalog manifest input hash mismatch');
 if(manifest?.rowCount!==undefined&&manifest.rowCount!==text.split(/\n/).filter(Boolean).length)throw new Error('catalog manifest row count mismatch');
 const result=transform(text,{timestamp,manifest});
 if(result.normalized.length===0)throw new Error('catalog package contains no valid rows');
 fs.mkdirSync(output.split('/').slice(0,-1).join('/')||'.',{recursive:true});fs.writeFileSync(output,result.normalized.map(row=>JSON.stringify(row)).join('\n')+(result.normalized.length?'\n':''));
 const macroAvailability=Object.fromEntries(['kcal','proteinG','carbG','fatG','fiberG'].map(key=>[key,result.normalized.filter(row=>typeof row.nutrients?.[key]==='number').length]));
 const preparationDistribution=Object.fromEntries([...new Set(result.normalized.map(row=>row.preparationState))].map(key=>[key,result.normalized.filter(row=>row.preparationState===key).length]));
 const report={macroAvailability,preparationDistribution,qualityIssueRows:result.normalized.filter(row=>(row.qualityIssues??[]).length>0).length,gtinRows:result.normalized.filter(row=>row.gtin).length,inputRows:text.split(/\n/).filter(Boolean).length,outputRows:result.normalized.length,rejectedRows:result.rejected.length,rejected:result.rejected.slice(0,100),inputHash:result.inputHash,outputHash:result.outputHash,licensePolicy:[...allowedLicenses],manifest:manifest?{provider:manifest.provider,license:manifest.license,sourceVersion:manifest.sourceVersion??null}:null,timestamp,generatedAt:new Date().toISOString()};
 fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
 console.log(JSON.stringify({outputRows:report.outputRows,rejectedRows:report.rejectedRows,output,reportPath}));
}

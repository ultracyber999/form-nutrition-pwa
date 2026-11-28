#!/usr/bin/env node
/* Synthetic/licensing-aware catalog ETL scaffold. Does not fetch or redistribute proprietary data. */
import fs from 'node:fs';
import crypto from 'node:crypto';

const args=process.argv.slice(2);
function arg(name,fallback){const index=args.indexOf(`--${name}`);return index>=0?args[index+1]:fallback;}
const input=arg('input',null),output=arg('output','.tmp/food-catalog-normalized.jsonl'),reportPath=arg('report','.tmp/food-catalog-etl-report.json');
const allowedLicenses=new Set(['CC0-1.0','ODbL-1.0','public-domain','synthetic-fixture','owner-created']);
function validate(row,index){
 const errors=[];
 if(!row||typeof row!=='object'||Array.isArray(row))return['row_not_object'];
 for(const key of ['name','provider','license','nutrientsPer100g'])if(!(key in row))errors.push(`missing_${key}`);
 if(typeof row.name!=='string'||row.name.trim().length<1||row.name.length>200)errors.push('invalid_name');
 if(typeof row.provider!=='string'||row.provider.length>80)errors.push('invalid_provider');
 if(!allowedLicenses.has(row.license))errors.push('license_not_allowlisted');
 if(typeof row.externalId!=='undefined'&&row.externalId!==null&&(typeof row.externalId!=='string'||row.externalId.length>160))errors.push('invalid_external_id');
 const nutrients=row.nutrientsPer100g;
 if(!nutrients||typeof nutrients!=='object'||Array.isArray(nutrients))errors.push('invalid_nutrients');
 else for(const key of ['kcal','proteinG','carbG','fatG','fiberG']){
  const value=nutrients[key];
  if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0||value>5000))errors.push(`invalid_${key}`);
 }
 if(typeof row.servingGrams!=='undefined'&&row.servingGrams!==null&&(typeof row.servingGrams!=='number'||row.servingGrams<=0||row.servingGrams>5000))errors.push('invalid_serving_grams');
 return errors.map(error=>`row_${index+1}:${error}`);
}
export function transform(text){
 const rows=text.split(/\n/).filter(Boolean).map(JSON.parse);
 const normalized=[];const errors=[];
 rows.forEach((row,index)=>{
  const rowErrors=validate(row,index);errors.push(...rowErrors);if(rowErrors.length)return;
  const digest=crypto.createHash('sha256').update(`${row.provider}:${row.externalId??row.name}`).digest('hex');
  const uuid=(offset)=>`${digest.slice(offset,offset+8)}-${digest.slice(offset+8,offset+12)}-4${digest.slice(offset+13,offset+16)}-8${digest.slice(offset+17,offset+20)}-${digest.slice(offset+20,offset+32)}`.slice(0,36);
  const now=new Date().toISOString();
  normalized.push({id:uuid(0),foodId:uuid(8),source:{id:uuid(16),provider:row.provider,license:row.license,attribution:`${row.provider} imported catalog`,externalId:row.externalId??null},name:row.name.trim(),brand:typeof row.brand==='string'?row.brand.slice(0,160):null,aliases:[row.name.trim(),typeof row.nameHe==='string'?row.nameHe.trim().slice(0,200):null,String(row.externalId??'')].filter(Boolean),preparationState:typeof row.preparationState==='string'?row.preparationState:'unknown',basis:'per-100g',nutrients:row.nutrientsPer100g,servingGrams:row.servingGrams??null,version:1,createdAt:now,updatedAt:now,sourceVersion:typeof row.sourceVersion==='string'?row.sourceVersion.slice(0,80):null,license:row.license,provider:row.provider,externalId:row.externalId??null});
 });
 return {normalized,errors};
}
if(import.meta.url===`file://${process.argv[1]}`){
 if(!input)throw new Error('--input JSONL is required; use scripts/generate-synthetic-food-catalog.mjs first');
 const result=transform(fs.readFileSync(input,'utf8'));
 fs.mkdirSync(output.split('/').slice(0,-1).join('/')||'.',{recursive:true});fs.writeFileSync(output,result.normalized.map(row=>JSON.stringify(row)).join('\n')+'\n');
 const report={inputRows:result.normalized.length+result.errors.length,outputRows:result.normalized.length,rejectedRows:result.errors.length,errors:result.errors.slice(0,100),licensePolicy:[...allowedLicenses],generatedAt:new Date().toISOString()};
 fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
 console.log(JSON.stringify({outputRows:report.outputRows,rejectedRows:report.rejectedRows,output,reportPath}));
}

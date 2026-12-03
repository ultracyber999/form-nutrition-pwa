/* eslint-disable no-undef */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { transform } from './food-catalog-etl.mjs';

const valid=index=>JSON.stringify({name:`Synthetic ${index}`,provider:'synthetic',license:'synthetic-fixture',externalId:String(index),nutrientsPer100g:{kcal:100,proteinG:null,carbG:20,fatG:null,fiberG:0},sourceVersion:'synthetic-v1'});
const lines=[
 valid(1),
 'not-json',
 '{"bad":true}',
 valid(1),
 JSON.stringify({name:'bad nutrient',provider:'synthetic',license:'synthetic-fixture',nutrientsPer100g:{kcal:10001,proteinG:null,carbG:null,fatG:null,fiberG:null,unknownNutrient:4}}),
 valid(2)
].join('\n');
const result=transform(lines,{timestamp:'2026-01-01T00:00:00.000Z'});
const assert=(name,condition,details={})=>{if(!condition)throw new Error(`${name}: ${JSON.stringify(details)}`);};
assert('malformed lines are quarantined without aborting valid rows',result.normalized.length===2,{normalized:result.normalized.length,rejected:result.rejected});
assert('duplicate rows are rejected per row',result.rejected.some(row=>row.errors.includes('duplicate_row')),result.rejected);
assert('multi-error invalid row counts as one rejected row',result.rejected.length===4,result.rejected);
assert('unknown nutrients and runtime bounds reject rows',result.rejected.some(row=>row.errors.some(error=>error.startsWith('unknown_nutrient'))),result.rejected);
assert('source versions and deterministic timestamps are preserved',result.normalized.every(row=>row.sourceVersion==='synthetic-v1'&&row.createdAt==='2026-01-01T00:00:00.000Z'),result.normalized.slice(0,1));
assert('null nutrients remain null rather than zero',result.normalized[0]?.nutrients.proteinG===null,result.normalized[0]?.nutrients);

const releaseOne=transform([JSON.stringify({name:'Stable food',provider:'synthetic',license:'synthetic-fixture',externalId:'stable',nutrientsPer100g:{kcal:100,proteinG:null,carbG:20,fatG:null,fiberG:0},sourceVersion:'v1',hebrewAliases:['מזון יציב']})].join('\n'),{timestamp:'2026-01-01T00:00:00.000Z'}).normalized[0];
const releaseTwo=transform([JSON.stringify({name:'Stable food',provider:'synthetic',license:'synthetic-fixture',externalId:'stable',nutrientsPer100g:{kcal:100,proteinG:null,carbG:20,fatG:null,fiberG:0},sourceVersion:'v2',hebrewAliases:['מזון יציב']})].join('\n'),{timestamp:'2026-01-01T00:00:00.000Z'}).normalized[0];
assert('food identity is stable across source releases',releaseOne.foodId===releaseTwo.foodId&&releaseOne.id!==releaseTwo.id,{one:releaseOne,two:releaseTwo});
const aliasChanged=transform([JSON.stringify({name:'Stable food',provider:'synthetic',license:'synthetic-fixture',externalId:'stable',nutrientsPer100g:{kcal:100,proteinG:null,carbG:20,fatG:null,fiberG:0},sourceVersion:'v1',hebrewAliases:['שם אחר']})].join('\n'),{timestamp:'2026-01-01T00:00:00.000Z'}).normalized[0];
assert('aliases participate in immutable version content identity',aliasChanged.id!==releaseOne.id,{aliasChanged:aliasChanged.id,original:releaseOne.id});
const zeroGtin=transform([JSON.stringify({name:'bad gtin',provider:'synthetic',license:'synthetic-fixture',externalId:'zero',gtin:'0000000000000',nutrientsPer100g:{kcal:100,proteinG:null,carbG:20,fatG:null,fiberG:0},sourceVersion:'v1'})].join('\n'),{timestamp:'2026-01-01T00:00:00.000Z'});
assert('all-zero GTIN is rejected',zeroGtin.normalized.length===0&&zeroGtin.rejected[0]?.errors.includes('invalid_gtin_checksum'),zeroGtin);

fs.mkdirSync('.tmp/catalog-validation',{recursive:true});
fs.writeFileSync('.tmp/catalog-validation/input.jsonl',lines);
fs.writeFileSync('.tmp/catalog-validation/manifest.json',JSON.stringify({provider:'synthetic',license:'synthetic-fixture',sourceVersion:'synthetic-v1',rowCount:6,inputSha256:(await import('node:crypto')).createHash('sha256').update(lines).digest('hex')}));
execFileSync(process.execPath,['scripts/food-catalog-etl.mjs','--input','.tmp/catalog-validation/input.jsonl','--output','.tmp/catalog-validation/output.jsonl','--report','.tmp/catalog-validation/report.json','--timestamp','2026-01-01T00:00:00.000Z','--manifest','.tmp/catalog-validation/manifest.json'],{stdio:'pipe'});
const report=JSON.parse(fs.readFileSync('.tmp/catalog-validation/report.json','utf8'));
assert('report counts rejected rows rather than error messages',report.inputRows===6&&report.outputRows===2&&report.rejectedRows===4,report);
assert('report includes input and output hashes',typeof report.inputHash==='string'&&report.inputHash.length===64&&typeof report.outputHash==='string'&&report.outputHash.length===64,{inputHash:report.inputHash,outputHash:report.outputHash});
fs.writeFileSync('.tmp/catalog-validation/bad-manifest.json',JSON.stringify({provider:'synthetic',license:'synthetic-fixture',sourceVersion:'wrong',rowCount:6}));
let tamperRejected=false;
try{execFileSync(process.execPath,['scripts/food-catalog-etl.mjs','--input','.tmp/catalog-validation/input.jsonl','--output','.tmp/catalog-validation/tampered.jsonl','--report','.tmp/catalog-validation/tampered-report.json','--manifest','.tmp/catalog-validation/bad-manifest.json'],{stdio:'pipe'});}catch{tamperRejected=true;}
assert('manifest source-version tampering fails closed',tamperRejected);
console.log(JSON.stringify({total:11,passed:11,failed:0}));

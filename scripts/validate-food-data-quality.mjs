#!/usr/bin/env node
/* eslint-disable no-undef */
/* Independent real-food data-quality release gate. Fails catastrophically if known usable source macros disappear. */
import fs from 'node:fs';import crypto from 'node:crypto';
const args=process.argv.slice(2);const arg=(name,fallback)=>{const i=args.indexOf(`--${name}`);return i>=0?args[i+1]:fallback};
const rawPath=arg('raw','docs/evidence/real-food-catalog/usda-foundation-2026-10-29/adapter-output.jsonl');
const normalizedPath=arg('normalized','docs/evidence/real-food-catalog/usda-foundation-2026-10-29/normalized.jsonl');
const manifestPath=arg('manifest','docs/evidence/real-food-catalog/usda-foundation-2026-10-29/manifest.json');
const reportPath=arg('report','docs/evidence/real-food-catalog/usda-foundation-2026-10-29/quality-report.json');
const readJsonl=path=>fs.readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const raw=readJsonl(rawPath),normalized=readJsonl(normalizedPath),manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
const errors=[];if(raw.length!==424)errors.push(`expected 424 raw rows, got ${raw.length}`);if(normalized.length!==raw.length)errors.push('normalized row count differs from raw row count');
const sha=path=>crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex');
if(manifest.inputSha256!==sha(rawPath))errors.push('adapter output hash does not match manifest');
const normByExternal=new Map(normalized.map(row=>[row.source.externalId,row]));const macroKeys=['kcal','proteinG','carbG','fatG','fiberG'];
const distributions=Object.fromEntries(macroKeys.map(key=>[key,{known:0,zero:0,unknown:0}]));
let negativeCarb=0,hebrewLocalized=0,usableAllMacros=0;
for(const row of raw){
 const out=normByExternal.get(row.externalId);if(!out){errors.push(`missing normalized row ${row.externalId}`);continue;}
 let all=true;
 for(const key of macroKeys){
  const source=row.nutrientsPer100g?.[key]??null;
  if(typeof source==='number'&&source>=0){
   if(out.nutrients?.[key]!==source)errors.push(`macro_mismatch_${key}_${row.externalId}`);
  }
  const value=out.nutrients?.[key];
  if(typeof value==='number'){distributions[key].known+=1;if(value===0)distributions[key].zero+=1;}else distributions[key].unknown+=1;
  if(typeof value!=='number')all=false;
 }
 if(all)usableAllMacros+=1;
 const carbDetail=row.micronutrients?.['fdc-1005']?.amount;
 if(typeof carbDetail==='number'&&carbDetail<0){
  negativeCarb+=1;
  if(out.nutrients.carbG!==null)errors.push(`negative carbohydrate became numeric macro ${row.externalId}`);
  if(!(out.qualityIssues??[]).includes('negative_source_carbG_preserved_in_provenance'))errors.push(`negative carbohydrate lacks explicit quality issue ${row.externalId}`);
 }
 if(row.localizedNames?.he)hebrewLocalized+=1;
}
if(negativeCarb!==10)errors.push(`expected 10 negative carbohydrate provenance rows, got ${negativeCarb}`);
if(hebrewLocalized<40)errors.push(`expected at least 40 Hebrew localized rows, got ${hebrewLocalized}`);
const gtins=normalized.map(row=>row.gtin).filter(Boolean);const gtinCollisions=gtins.length-new Set(gtins).size;
if(manifest.nutrientIdMapping?.protein?.id!==1003||manifest.nutrientIdMapping?.protein?.number!=='203')errors.push('manifest protein ID/number mapping incorrect');
if(manifest.nutrientIdMapping?.traditionalEnergy?.id!==1008||manifest.nutrientIdMapping?.traditionalEnergy?.number!=='208')errors.push('manifest energy ID/number mapping incorrect');
const preparationCounts={};for(const row of normalized)preparationCounts[row.preparationState]=(preparationCounts[row.preparationState]??0)+1;
const preparationEvaluation=(await import('./adapt-usda-foundation.mjs')).classifyUsdaFoundationPreparation;
const prepCases=[['Chicken, meat only, cooked, braised','cooked'],['Beef, steak, raw','raw'],['Figs, dried, uncooked','prepared'],['Beans, canned, drained solids','packaged'],['Restaurant, Chinese, fried rice','prepared'],['Kale, frozen, cooked, boiled, drained','cooked'],['Food, cooked, raw','unknown']];
const prepPassed=prepCases.filter(([text,expected])=>preparationEvaluation(text)===expected);
if(prepPassed.length!==prepCases.length)errors.push(`preparation classifier evaluation failed ${prepCases.length-prepPassed.length} cases`);
const heuristicHebrewCases=['חומוס','חזה עוף','בננה','שמן זית','ביצה','חלב','ברוקולי','בצל','פרמזן','טונה','קוטג','אפרסק','תאנים','שום','קמח מלא'];
const hebrewHits=heuristicHebrewCases.filter(query=>normalized.some(row=>(row.aliases??[]).some(alias=>alias.includes(query)))).length;
const report={pass:errors.length===0,errors,rows:{raw:raw.length,normalized:normalized.length,usableAllMacros,hebrewLocalized,negativeCarbohydrateProvenance:negativeCarb},hashes:{adapterOutput:sha(rawPath),normalized:sha(normalizedPath),zipSha256:manifest.zipSha256},nutrientIdMapping:manifest.nutrientIdMapping,macroAvailability:distributions,preparationCounts,preparationEvaluation:{passed:prepPassed.length,total:prepCases.length},hebrewEvaluation:{goldenQueries:heuristicHebrewCases.length,rowsWithDirectAliasHit:hebrewHits,note:'Executable ranking correctness is enforced by packages/data/src/real-food-catalog.test.ts'},gtin:{rows:gtins.length,collisions:gtinCollisions},structuralVsUsability:{structurallyNormalized:normalized.length,usableAllMacros},catastrophicMacroLoss:'none when pass=true'};
fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
console.log(JSON.stringify({pass:report.pass,errors:errors.slice(0,10),reportPath}));
if(errors.length)process.exit(1);

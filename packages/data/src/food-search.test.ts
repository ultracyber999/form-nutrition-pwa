import {describe,expect,it} from 'vitest';
import {FoodDiscoveryService, FoodSearchIndex, getFoodDiscoveryService} from './food-search';
import type {FoodVersion} from '@form/contracts';

const source={id:'00000000-0000-4000-8000-000000000001',provider:'usda-fdc' as const,license:'CC0-1.0' as const,attribution:'test',externalId:null};
function food(id:string,name:string,aliases:string[],gtin:string|null=null):FoodVersion{return{id,foodId:id,gtin,source:{...source,id,externalId:'321358'},name,brand:null,aliases,preparationState:'raw',basis:'per-100g',nutrients:{kcal:100,proteinG:10,carbG:10,fatG:2,fiberG:2},servingGrams:null,version:1,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',sourceVersion:'test'};}
const foods=[
 food('00000000-0000-4000-8000-000000000101','Hummus, commercial',['חומוס','humus'],'00123456789012'),
 food('00000000-0000-4000-8000-000000000102','Chicken, breast, boneless, skinless, raw',['חזה עוף','chicken breast']),
 food('00000000-0000-4000-8000-000000000103','Rice, brown, long grain, unenriched, raw',['אורז חום','brown rice'])
];

describe('FoodSearchIndex production relevance behavior',()=>{
 const index=new FoodSearchIndex(foods);
 it('preserves leading-zero exact barcode identity',()=>{
  expect(index.lookupBarcode('00123456789012')?.name).toBe('Hummus, commercial');
  expect(index.search('00123456789012')).toHaveLength(1);
  expect(index.lookupBarcode('321358')).toBeNull();
  expect(index.search('321358')).toHaveLength(0);
 });
 it('matches exact, prefix, Hebrew aliases and romanized transliteration',()=>{
  expect(index.search('hummus')[0]?.name).toContain('Hummus');
  expect(index.search('חומוס')[0]?.name).toContain('Hummus');
  expect(index.search('khomos')[0]?.name).toContain('Hummus');
  expect(index.search('brown')[0]?.name).toContain('Rice');
 });
 it('uses bounded typo tolerance without selecting unrelated foods',()=>{
  expect(index.search('humus')[0]?.name).toContain('Hummus');
  expect(index.search('humos')[0]?.name).toContain('Hummus');
  expect(index.search('xqz')).toHaveLength(0);
 });
 it('distinguishes results from reliable preselection when a cut is missing',()=>{
  expect(index.discover('uncooked chicken')).toMatchObject({status:'ambiguous',candidateCount:1});
  expect(index.discover('chicken breast raw')).toMatchObject({status:'resolved',candidateCount:1});
  for (const query of ['fried chicken breast','חזה עוף מבושל','raw cooked chicken breast','raw poultry breast']) {
   expect(index.discover(query).matches, query).toHaveLength(0);
  }
 });
 it('keeps aliases, spelling and prefixes from bypassing required identities and preparation',()=>{
  const falsePositive=food('ingredient-only','Chicken noodle soup',['חלב','milk','chicken breast']);
  const service=new FoodDiscoveryService([...foods,falsePositive]);
  expect(service.discover('milk')).toMatchObject({status:'no-match',matches:[]});
  expect(service.discover('chicken breast fried')).toMatchObject({status:'no-match',matches:[]});
  expect(service.discover('chiken breast')).toMatchObject({status:'ambiguous',candidateCount:1});
  expect(service.discover('chiken breast fried').matches).toHaveLength(0);
  expect(service.discover('chicken breast xqzz').matches).toHaveLength(0);
 });
 it('shares one service for a stable catalog snapshot and orders ties by stable food ID',()=>{
  const a=food('a','Chicken breast raw',[]);
  const z=food('z','Chicken breast raw',[]);
  const snapshot=[z,a];
  expect(getFoodDiscoveryService(snapshot)).toBe(getFoodDiscoveryService(snapshot));
  expect(getFoodDiscoveryService([...snapshot])).not.toBe(getFoodDiscoveryService(snapshot));
  expect(new FoodDiscoveryService(snapshot).search('raw chicken breast').map(row=>row.id)).toEqual(['a','z']);
  expect(new FoodDiscoveryService([a,z]).search('raw chicken breast').map(row=>row.id)).toEqual(['a','z']);
 });
 it('books an exact GTIN only when there is a unique valid posting',()=>{
  const colliding=food('duplicate','Chicken raw',[],'00123456789012');
  const service=new FoodDiscoveryService([...foods,colliding]);
  expect(service.barcodeCollisionCount()).toBe(1);
  expect(service.discover('00123456789012')).toMatchObject({status:'no-match',matches:[]});
  expect(service.discover('00123456789011')).toMatchObject({status:'no-match',matches:[]});
 }); it('penalizes nutritionally incomplete rows without treating unknown values as zero',()=>{
  const complete=food('complete','Oats, raw',['שיבולת שועל','oats']);
  const incomplete={...food('incomplete','Oats, raw',['שיבולת שועל','oats']),nutrients:{kcal:100,proteinG:null,carbG:null,fatG:null,fiberG:null}};
  const service=new FoodDiscoveryService([incomplete,complete]);
  expect(service.discover('oats').matches[0]?.food.id).toBe('complete');
  expect(incomplete.nutrients.proteinG).toBeNull();
 });

});

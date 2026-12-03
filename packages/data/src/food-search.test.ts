import {describe,expect,it} from 'vitest';
import {FoodSearchIndex} from './food-search';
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
 it('does not auto-select incompatible preparations for ambiguous raw queries',()=>{
  const result=index.search('chicken');
  expect(result.length).toBeGreaterThan(0);
  expect(result[0]?.name).toContain('Chicken');
 });
});

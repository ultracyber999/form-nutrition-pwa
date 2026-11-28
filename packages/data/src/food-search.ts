import type { FoodVersion } from '@form/contracts';

const normalize=(value:string)=>value.toLocaleLowerCase('he-IL').replace(/[׳'"’`.,()\-_\s]+/g,'');
export class FoodSearchIndex{
 private readonly byToken=new Map<string,Set<string>>();
 private readonly byId=new Map<string,FoodVersion>();
 constructor(private readonly foods:FoodVersion[]){
  for(const food of foods){
   this.byId.set(food.id,food);
   const normalizedNames=[food.name,food.brand??'',...food.aliases].map(normalize).filter(Boolean);
   const tokens=new Set<string>();
   for(const name of normalizedNames){
    if(name)tokens.add(name);
    for(const part of name.match(/[a-z0-9א-ת]+/g)??[])if(part.length>=2)tokens.add(part);
   }
   for(const token of tokens){
    const bucket=this.byToken.get(token)??new Set<string>();bucket.add(food.id);this.byToken.set(token,bucket);
   }
  }
 }
 search(query:string,limit=30):FoodVersion[]{
  const needle=normalize(query.trim());
  if(!needle)return this.foods.slice(0,limit);
  const exact=new Set<string>();
  for(const token of needle.match(/[a-z0-9א-ת]+/g)??[needle])for(const id of this.byToken.get(token)??[])exact.add(id);
  const indexed=[...exact].map((id)=>this.byId.get(id)).filter((food):food is FoodVersion=>Boolean(food)).slice(0,limit);
  if(indexed.length)return indexed;
  return this.foods.filter((food)=>normalize(`${food.name}${food.brand??''}${food.aliases.join(' ')}`).includes(needle)).slice(0,limit);
 }
}

import type { FoodEntry, FoodVersion } from '@form/contracts';
import { scoreFoodForQuery } from '@form/data';

export type MealDraftItem={food:FoodVersion|null;quantityG:number|null;sourceText:string;alternatives:FoodVersion[]};
export type MealDraft={items:MealDraftItem[];mealType:FoodEntry['mealType'];unresolved:string[]};
export const normalizeFoodText=(value:string)=>value.toLocaleLowerCase('he-IL').replace(/[׳'"’`.,()\-_\s]+/g,'');
export function rankFoods(needleRaw:string,foods:FoodVersion[]):FoodVersion[]{
 const scored=foods.flatMap(food=>{
  const score=scoreFoodForQuery(food,needleRaw);
  return score===null?[]:[{food,score}];
 }).sort((a,b)=>a.score-b.score);
 if(!scored.length)return [];
 const best=scored[0]?.score??999;
 if(best>15)return [];
 return scored.filter(row=>row.score<=best+1.5).slice(0,6).map(row=>row.food);
}
function mealType(text:string):FoodEntry['mealType']{
 if(/breakfast|בוקר/.test(text))return 'breakfast';
 if(/dinner|ערב/.test(text))return 'dinner';
 if(/snack|חטיף/.test(text))return 'snack';
 return 'lunch';
}
function parsePart(partRaw:string):{name:string;quantityG:number|null}{
 const part=partRaw.trim().replace(/^(אכלתי|ate|הוסף|add)\s+/i,'').replace(/(לאכילה)?\s*(ל)?ארוחת\s*(בוקר|צהריים|ערב)|for\s+(breakfast|lunch|dinner|snack)/gi,'').trim();
 const before=part.match(/^(\d+(?:\.\d+)?)\s*(גרם|גר׳|g|grams?)\s+(.+)$/i);
 if(before)return {quantityG:Number(before[1]),name:(before[3]??'').trim()};
 const after=part.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*(גרם|גר׳|g|grams?)$/i);
 if(after)return {quantityG:Number(after[2]),name:(after[1]??'').trim()};
 return {quantityG:null,name:part};
}
export function parseConversationalMeal(text:string,foods:FoodVersion[]):MealDraft{
 const cleaned=text.trim().slice(0,1000);
 const pieces=cleaned.split(/\n|\+|,| וגם | and also /i).map(part=>part.trim()).filter(Boolean).slice(0,12);
 const unresolved:string[]=[];
 const items=pieces.map((piece)=>{
  const parsed=parsePart(piece);
  const alternatives=rankFoods(parsed.name,foods);
  if(parsed.quantityG===null||parsed.quantityG<=0||parsed.quantityG>5000)unresolved.push(`${parsed.name}: כמות לא תקינה או חסרה`);
  if(!alternatives.length)unresolved.push(`${parsed.name}: לא נמצא מזון תואם בקטלוג המקומי`);
  const scored=foods.flatMap(food=>{const score=scoreFoodForQuery(food,parsed.name);return score===null?[]:[score]}).sort((a,b)=>a-b);
  if(scored.length>1&&(scored[1]??999)-(scored[0]??999)<0.25)unresolved.push(`${parsed.name}: זיהוי המזון לא חד־משמעי ודורש אישור`);
  return {food:alternatives[0]??null,quantityG:parsed.quantityG,sourceText:piece,alternatives};
 });
 return {items,mealType:mealType(cleaned),unresolved};
}

export type FoodCorrectionIntent={kind:'latest'}|{kind:'label';label:string};
export function parseFoodCorrectionIntent(text:string):{target:FoodCorrectionIntent;quantity:number}|null{
 const quantityPattern='(\\d+(?:\\.\\d+)?)\\s*(?:גרם|g|grams?)';
 const latest=text.match(new RegExp(`(?:תקן|תיקון|correct)(?:\\s+את)?(?:\\s+הרישום)?\\s+האחרון\\s+(?:ל|to)\\s*-?\\s*${quantityPattern}`,'i'));
 if(latest?.[1])return {target:{kind:'latest'},quantity:Number(latest[1])};
 const labelled=text.match(new RegExp(`(?:תקן|תיקון|correct)\\s+את\\s+(.+?)\\s+(?:ל|to)\\s*-?\\s*${quantityPattern}`,'i'));
 const label=labelled?.[1]?.trim();
 if(labelled?.[2]&&label)return {target:{kind:'label',label},quantity:Number(labelled[2])};
 return null;
}

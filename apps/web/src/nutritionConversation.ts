import type { FoodEntry, FoodVersion } from '@form/contracts';

export type MealDraftItem={food:FoodVersion|null;quantityG:number|null;sourceText:string;alternatives:FoodVersion[]};
export type MealDraft={items:MealDraftItem[];mealType:FoodEntry['mealType'];unresolved:string[]};
export const normalizeFoodText=(value:string)=>value.toLocaleLowerCase('he-IL').replace(/[׳'"’`.,()\-_\s]+/g,'');
function levenshtein(a:string,b:string):number{
 if(Math.abs(a.length-b.length)>2)return 99;
 const rows:number[][]=[[...Array(b.length+1).keys()]];
 for(let i=1;i<=a.length;i+=1){
  rows[i]=[i];
  for(let j=1;j<=b.length;j+=1){
   const current=rows[i]??[],previous=rows[i-1]??[];
   current[j]=Math.min((previous[j]??0)+1,(current[j-1]??0)+1,(previous[j-1]??0)+(a[i-1]===b[j-1]?0:1));
  }
 }
 return rows[a.length]?.[b.length]??99;
}
export function rankFoods(needleRaw:string,foods:FoodVersion[]):FoodVersion[]{
 const needle=normalizeFoodText(needleRaw);if(!needle)return [];
 return foods.map((food)=>{
  const names=[food.name,food.brand??'',...food.aliases].filter(Boolean).map(normalizeFoodText);
  let score=999;
  for(const name of names){
   if(name===needle)score=Math.min(score,0);else if(name.includes(needle)||needle.includes(name))score=Math.min(score,1);
   for(const token of needle.match(/[a-zא-ת]+/g)??[])if(token.length>2&&name.includes(token))score=Math.min(score,2);
   score=Math.min(score,10+levenshtein(needle,name));
  }
  if(food.preparationState==='cooked'&&/cooked|מבושל/.test(needleRaw))score-=0.2;
  if(food.preparationState==='raw'&&/raw|נא|טרי/.test(needleRaw))score-=0.2;
  if(food.brand&&/מותג|brand/.test(needleRaw))score-=0.2;
  return {food,score};
 }).filter(row=>row.score<13).sort((a,b)=>a.score-b.score).slice(0,6).map(row=>row.food);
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

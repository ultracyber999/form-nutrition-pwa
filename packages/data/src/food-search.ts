import type { FoodVersion } from '@form/contracts';

const strip=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g,'');
const hebrewFinals=(value:string)=>value.replace(/ך/g,'כ').replace(/ם/g,'מ').replace(/ן/g,'נ').replace(/ף/g,'פ').replace(/ץ/g,'צ');
const romanize=(value:string)=>{
 const map:Record<string,string>={א:'a',ב:'b',ג:'g',ד:'d',ה:'h',ו:'v',ז:'z',ח:'kh',ט:'t',י:'y',כ:'k',ל:'l',מ:'m',נ:'n',ס:'s',ע:'a',פ:'p',צ:'ts',ק:'k',ר:'r',ש:'sh',ת:'t'};
 return Array.from(value).map(ch=>map[ch]??ch).join('');
};
const normalize=(value:string)=>hebrewFinals(strip(value).toLocaleLowerCase('he-IL')).replace(/[׳'"’`.,()\-_\s]+/g,'');
const forms=(value:string)=>{
 const normalized=normalize(value);
 const romanized=romanize(normalized);return new Set([normalized,romanized,romanized.replaceAll('v','o')]);
};
function editDistance(a:string,b:string,max:number):number{
 if(Math.abs(a.length-b.length)>max)return max+1;
 const prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let diagonal=prev[0]??0;prev[0]=i;
  for(let j=1;j<=b.length;j++){
   const old=prev[j]??0;const cost=a[i-1]===b[j-1]?0:1;
   prev[j]=Math.min((prev[j]??0)+1,(prev[j-1]??0)+1,diagonal+cost);diagonal=old;
  }
 }
 return prev[b.length]??max+1;
}
function isValidGtin(value:string):boolean{
 if(!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value))return false;
 const digits=Array.from(value).map(Number);const check=digits.pop()??-1;
 const sum=digits.reverse().reduce((total,digit,index)=>total+digit*(index%2===0?3:1),0);
 return (10-(sum%10))%10===check;
}

export type FoodQueryAnalysis={tokens:string[];preparation:'raw'|'cooked'|null;hasPreparationEvidence:boolean};
const wordNormalize=(value:string)=>hebrewFinals(strip(value).toLocaleLowerCase('he-IL')).replace(/[׳'"’`.,()\-_]+/g,' ');
export function analyzeFoodQuery(query:string):FoodQueryAnalysis{
 const lowered=wordNormalize(query);
 const tokens=(lowered.match(/[a-z0-9א-ת]+/g)??[]).filter(token=>!['אכלתי','ate','gram','grams','גרם','g','with','of','and','the'].includes(token));
 const preparation=/\b(cooked|boiled|baked|fried|grilled|roasted)\b|מבושל|מטוגן|צלוי/.test(lowered)?'cooked':/\braw\b|\bנא\b|טרי/.test(lowered)?'raw':null;
 return {tokens,preparation,hasPreparationEvidence:preparation!==null};
}
function macroCompletenessPenalty(food:FoodVersion):number{
 const values=Object.values(food.nutrients);const missing=values.filter(value=>value===null).length;
 return missing===values.length?8:missing*0.5;
}
const hebrewEnglishConcepts:Record<string,string[]>={אורז:['rice'],שמן:['oil'],שמנ:['oil'],זית:['olive'],עוף:['chicken'],חזה:['breast'],ביצה:['egg'],חלב:['milk'],בננה:['banana'],לחם:['bread'],גבינה:['cheese'],תפוח:['apple'],תמרים:['date','dates'],שום:['garlic'],בצל:['onion'],טונה:['tuna'],קוטג:['cottage'],אפרסק:['peach'],תאנים:['fig','figs'],ברוקולי:['broccoli'],חומוס:['hummus','chickpeas','garbanzo']};
function tokenMatch(token:string,text:string):boolean{
 if(!token)return true;
 const alternatives=[token,...(hebrewEnglishConcepts[token]??[])];
 for(const alternative of alternatives){
  if(text.includes(alternative))return true;
  if(alternative.length>=4&&(text.match(/[a-z0-9א-ת]+/g)??[]).some(part=>editDistance(alternative,part,1)<=1))return true;
 }
 return false;
}
export function scoreFoodForQuery(food:FoodVersion,query:string):number|null{
 const analysis=analyzeFoodQuery(query);
 const tokens=analysis.tokens.filter(token=>!['cooked','raw','boiled','baked','fried','grilled','roasted','מבושל','מטוגן','צלוי','נא','טרי'].includes(token));
 const searchable=wordNormalize(`${food.name} ${food.brand??''} ${food.aliases.join(' ')} ${Object.values(food.localizedNames??{}).join(' ')}`);
 if(tokens.length===0)return null;
 let matched=0;
 for(const token of tokens)if(tokenMatch(token,searchable))matched+=1;
 if(matched<tokens.length)return null;
 const normalizedQuery=wordNormalize(query).replace(/\s+/g,' ').trim();
 const normalizedName=wordNormalize(food.name).replace(/\s+/g,' ').trim();
 let score=10;
 if(normalizedName===normalizedQuery||food.aliases.some(alias=>wordNormalize(alias).replace(/\s+/g,' ').trim()===normalizedQuery))score-=8;
 else if(normalizedName.startsWith(normalizedQuery))score-=5;
 else if(normalizedName.includes(normalizedQuery))score-=3;
 score+=(tokens.length-matched)*6;
 score+=macroCompletenessPenalty(food);
 if(analysis.preparation&&food.preparationState!=='unknown'&&food.preparationState!==analysis.preparation)return null;
 if(analysis.preparation&&food.preparationState==='unknown')score+=2;
 if(tokens.includes('rice')||tokens.includes('אורז')){
  if(/cream of rice|cereal/.test(normalizedName)&&!/cereal/.test(normalizedQuery))score+=7;
 }
 if(tokens.includes('oil')||(tokens.includes('שמן')||tokens.includes('שמנ'))){
  if(/mayonnaise|dressing|sauce/.test(normalizedName)&&!(/mayonnaise|dressing|sauce/.test(normalizedQuery)))return null;
  if(/with olive oil/.test(normalizedName)&&!(/^oil\b|^olive oil\b/.test(normalizedName)))return null;
 }
 if(tokens.includes('chicken')&&/breaded|nuggets|tenders/.test(normalizedName)&&!(/breaded|nuggets|tenders/.test(normalizedQuery)))score+=5;
 if(food.preparationState==='prepared'||food.preparationState==='packaged')score+=0.5;
 return score;
}

type Candidate={food:FoodVersion;score:number};
export class FoodSearchIndex{
 private readonly byToken=new Map<string,Set<string>>();
 private readonly byId=new Map<string,FoodVersion>();
 private readonly barcode=new Map<string,Set<string>>();
 constructor(private readonly foods:FoodVersion[]){
  for(const food of foods){
   this.byId.set(food.id,food);
   if(food.gtin&&isValidGtin(food.gtin)){
    const bucket=this.barcode.get(food.gtin)??new Set<string>();bucket.add(food.id);this.barcode.set(food.gtin,bucket);
   }
   const normalizedNames=[food.name,food.brand??'',...food.aliases].flatMap(value=>[...forms(value)]);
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
 lookupBarcode(code:string):FoodVersion|null{
  const ids=this.barcode.get(code.trim());
  if(!ids||ids.size!==1)return null;
  return this.byId.get([...ids][0]??'')??null;
 }
 barcodeCollisionCount():number{
  return [...this.barcode.values()].filter(ids=>ids.size>1).length;
 }
 search(query:string,limit=30):FoodVersion[]{
  const raw=query.trim();
  const needle=normalize(raw);
  if(!needle)return this.foods.slice(0,limit);
  if(/^\d{6,14}$/.test(raw)){
   const hit=this.lookupBarcode(raw);
   return hit?[hit]:[];
  }
  const semantic=this.foods.flatMap(food=>{
   const score=scoreFoodForQuery(food,raw);
   return score===null?[]:[{food,score}];
  });
  if(semantic.length>0)return semantic.sort((a,b)=>a.score-b.score||(a.food.brand?0:1)-(b.food.brand?0:1)||a.food.name.localeCompare(b.food.name,'he')).map(row=>row.food).slice(0,limit);
  const candidates=new Map<string,Candidate>();
  const add=(food:FoodVersion|undefined,score:number)=>{
   if(!food)return;
   const existing=candidates.get(food.id);
   if(!existing||score<existing.score)candidates.set(food.id,{food,score});
  };
  for(const form of forms(raw)){
   for(const id of this.byToken.get(form)??[])add(this.byId.get(id),0);
   for(const [token,ids] of this.byToken){
    let score:number|null=null;
    if(token.startsWith(form)&&form.length>=2)score=1;
    else if(token.includes(form)&&form.length>=3)score=2;
    else if(form.length>=4&&editDistance(form,token,form.length>=8?2:1)<=(form.length>=8?2:1))score=4;
    if(score!==null)for(const id of ids){const food=this.byId.get(id);add(food,score+(food?macroCompletenessPenalty(food):0)+(/^\d/.test(token)?1:0));}
   }
  }
  return [...candidates.values()].sort((a,b)=>a.score-b.score||(a.food.brand?0:1)-(b.food.brand?0:1)||a.food.name.localeCompare(b.food.name,'he')).map(row=>row.food).slice(0,limit);
 }
}

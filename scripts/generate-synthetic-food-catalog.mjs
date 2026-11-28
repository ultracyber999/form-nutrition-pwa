#!/usr/bin/env node
import fs from 'node:fs';
const count=Number(process.argv[2]??1000),output=process.argv[3]??`.tmp/synthetic-food-catalog-${count}.jsonl`;
if(!Number.isSafeInteger(count)||count<1||count>1000000)throw new Error('count must be 1..1000000');
fs.mkdirSync(output.split('/').slice(0,-1).join('/')||'.',{recursive:true});
const stream=fs.createWriteStream(output);
for(let index=0;index<count;index+=1)stream.write(JSON.stringify({name:`Synthetic Food ${index}`,nameHe:`מזון סינתטי ${index}`,brand:'Fixture',provider:'synthetic',license:'synthetic-fixture',externalId:String(index),servingGrams:100,nutrientsPer100g:{kcal:100+(index%300),proteinG:index%30,carbG:index%60,fatG:index%20,fiberG:index%10},sourceVersion:'synthetic-v1'})+'\n');
await new Promise((resolve,reject)=>{stream.end(resolve);stream.on('error',reject)});
console.log(output);

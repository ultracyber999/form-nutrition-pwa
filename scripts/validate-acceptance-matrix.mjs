#!/usr/bin/env node
/* eslint-disable no-undef */
import fs from 'node:fs';
function parseCsv(text){
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const ch=text[i],next=text[i+1];
  if(quoted&&ch==='"'&&next==='"'){cell+='"';i++;continue;}
  if(ch==='"'){quoted=!quoted;continue;}
  if(!quoted&&ch===','){row.push(cell);cell='';continue;}
  if(!quoted&&(ch==='\n'||ch==='\r')){if(ch==='\r'&&next==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';continue;}
  cell+=ch;
 }
 if(cell||row.length){row.push(cell);rows.push(row);}
 return rows.filter(r=>r.length>1||r[0]);
}
const rows=parseCsv(fs.readFileSync('docs/evidence/nivne-remediation-acceptance-matrix.csv','utf8'));
const header=rows.shift();
const expectedHeader=['id','milestone','acceptance','required_evidence','status','actual_evidence','defect_id','notes'];
if(JSON.stringify(header)!==JSON.stringify(expectedHeader))throw new Error(`matrix header schema mismatch: ${JSON.stringify(header)}`);
const legalStatuses=new Set(['PASS','PARTIAL','BLOCKED','FAIL']);
for(const row of rows){
 if(row.length!==expectedHeader.length)throw new Error(`row ${row[0]??'?'} has ${row.length} columns, expected ${expectedHeader.length}`);
 if(!row[0])throw new Error('row with empty id');
 if(!legalStatuses.has(row[4]))throw new Error(`row ${row[0]} has illegal status: ${row[4]}`);
 if(!row[2]||!row[3])throw new Error(`row ${row[0]} missing acceptance or required_evidence`);
 if(row[4]==='PASS'&&!row[5])throw new Error(`row ${row[0]} is PASS without actual evidence`);
}
const idIndex=0;
const ids=rows.map(row=>row[idIndex]);const dupes=[...new Set(ids.filter((id,index)=>ids.indexOf(id)!==index))];
if(rows.length<106)throw new Error(`original acceptance rows not preserved: ${rows.length}`);
if(dupes.length)throw new Error(`duplicate acceptance ids: ${dupes.join(', ')}`);
console.log(JSON.stringify({pass:true,rows:rows.length,uniqueIds:ids.length}));

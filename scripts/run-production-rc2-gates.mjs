#!/usr/bin/env node
/* eslint-disable no-undef */
/* Consolidated credential-independent RC2 evidence runner. Individual steps write raw reports; this orchestrator only records commands, exit codes and durations. */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
const root=new URL('..',import.meta.url).pathname;
const out=process.env.RC2_GATE_LOG??`${root}/docs/evidence/production-rc2-gate-run.json`;
const steps=[
 ['acceptance-matrix',['node',['scripts/validate-acceptance-matrix.mjs']]],
 ['foundation-data-quality',['node',['scripts/validate-food-data-quality.mjs']]],
 ['expanded-usda-quality',['python3',['scripts/validate_usda_core_quality.py']]],
 ['data-tests',['pnpm',['--filter','@form/data','test','--','--run']]],
 ['web-tests',['pnpm',['--filter','web','test','--','--run']]],
 ['domain-tests',['pnpm',['--filter','@form/domain','test','--','--run']]],
 ['api-boundary',['node',['scripts/validate-api.mjs']]],
 ['food-etl-adversarial',['node',['scripts/validate-food-catalog-etl.mjs']]]
];
const results=[];const started=new Date().toISOString();
for(const [name,[cmd,args]] of steps){
 const t0=Date.now();let exitCode=0,output='';
 try{output=execFileSync(cmd,args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,PATH:`/home/ubuntu/.nvm/versions/node/v24.22.2/bin:${process.env.PATH??''}`},maxBuffer:20*1024*1024});}
 catch(error){exitCode=typeof error.status==='number'?error.status:1;output=`${error.stdout??''}${error.stderr??''}${error.message}`;}
 results.push({name,exitCode,durationMs:Date.now()-t0,outputTail:output.slice(-4000)});
}
const report={startedAt:started,finishedAt:new Date().toISOString(),environment:'local Linux VM, credential-independent gates only',results,summary:{total:results.length,passed:results.filter(row=>row.exitCode===0).length,failed:results.filter(row=>row.exitCode!==0).length}};
fs.writeFileSync(out,JSON.stringify(report,null,2));
console.log(JSON.stringify(report.summary));
if(report.summary.failed)process.exit(1);

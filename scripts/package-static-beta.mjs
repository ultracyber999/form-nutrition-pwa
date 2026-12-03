/* eslint-disable no-undef */
import fs from 'node:fs';import path from 'node:path';import zlib from 'node:zlib';
const root=new URL('..',import.meta.url).pathname,dist=path.join(root,'apps/web/dist'),out=path.join(root,'.tmp/static-beta-clean');fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
if(!fs.existsSync(path.join(dist,'index.html')))throw new Error('apps/web/dist missing; build first');
for(const name of fs.readdirSync(dist)){if(name==='test-utils.js'||name==='api')continue;fs.cpSync(path.join(dist,name),path.join(out,name),{recursive:true});}
const privateMaps=[];function walk(dir){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isDirectory())walk(file);else if(file.endsWith('.map')){privateMaps.push(file);}}}
walk(out);
const mapDir=path.join(root,'.tmp/private-source-maps');fs.rmSync(mapDir,{recursive:true,force:true});fs.mkdirSync(mapDir,{recursive:true});for(const file of privateMaps){const rel=path.relative(out,file);const target=path.join(mapDir,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target);fs.rmSync(file);}
const forbidden=[];function scan(dir){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isDirectory())scan(file);else if(file.endsWith('.map')||file.endsWith('test-utils.js')||file.endsWith('.ts')||file.endsWith('.tsx'))forbidden.push(path.relative(out,file));}}
scan(out);
const assets=[];function collect(dir){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isDirectory())collect(file);else{const data=fs.readFileSync(file);assets.push({file:path.relative(out,file),bytes:data.length,gzipBytes:zlib.gzipSync(data).length});}}}
collect(out);assets.sort((a,b)=>b.bytes-a.bytes);
const report={clean:!forbidden.length,forbidden,totalBytes:assets.reduce((s,a)=>s+a.bytes,0),totalGzipBytes:assets.reduce((s,a)=>s+a.gzipBytes,0),largestAssets:assets.slice(0,12),privateSourceMapCount:privateMaps.length};fs.writeFileSync(path.join(root,'docs/evidence/static-packaging-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(forbidden.length)process.exit(1);

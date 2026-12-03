#!/usr/bin/env python3
"""Build deterministic compact USDA core runtime package from validated per-release normalized JSONL artifacts."""
import argparse,json,hashlib,gzip
KEEP={1003,1004,1005,1007,1008,1079,1093,1092,1087,1089,1114,1090,1095,1258,2000,2047,2048}
def main():
 ap=argparse.ArgumentParser();ap.add_argument('--foundation',required=True);ap.add_argument('--sr-legacy',required=True);ap.add_argument('--fndds',required=True);ap.add_argument('--output',required=True);ap.add_argument('--gzip-output',required=True);ap.add_argument('--manifest',required=True);args=ap.parse_args()
 rows=0;component_counts={};sha=hashlib.sha256()
 with open(args.output,'w',encoding='utf8') as out:
  for component,path in [('foundation',args.foundation),('srLegacy',args.sr_legacy),('fndds',args.fndds)]:
   component_counts[component]=0
   for line in open(path,encoding='utf8'):
    component_counts[component]+=1
    row=json.loads(line);details=row.get('micronutrients') or {}
    row['micronutrients']={k:v for k,v in details.items() if k.startswith('fdc-') and int(k.split('-',1)[1]) in KEEP}
    encoded=json.dumps(row,separators=(',',':'),ensure_ascii=False)+'\n';sha.update(encoded.encode('utf8'));out.write(encoded);rows+=1
 raw=open(args.output,'rb').read()
 with open(args.gzip_output,'wb') as f:
  with gzip.GzipFile(filename='',mode='wb',fileobj=f,compresslevel=9,mtime=0) as gz:gz.write(raw)
 manifest={'packageId':'usda-fdc-core-2026-01','rowCount':rows,'normalizedSha256':sha.hexdigest(),'gzipSha256':hashlib.sha256(open(args.gzip_output,'rb').read()).hexdigest(),'components':{'foundation':{'release':'2026-10-29','rows':component_counts['foundation']},'srLegacy':{'release':'2018-04','rows':component_counts['srLegacy']},'fndds':{'release':'2024-10-31','rows':component_counts['fndds']}},'compactMicronutrientPolicy':'retains macro details plus selected sodium/potassium/calcium/iron/vitamin-D/magnesium/zinc/saturated-fat/sugar/Atwater details; full provenance artifacts are separate','identityPolicy':'deterministic food identity includes provider, source release and external FDC ID; raw external IDs are preserved without treating them as GTINs'}
 open(args.manifest,'w').write(json.dumps(manifest,indent=2))
 print(json.dumps(manifest))
if __name__=='__main__':main()

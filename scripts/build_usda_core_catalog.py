#!/usr/bin/env python3
"""Build deterministic compact USDA core runtime package from validated per-release normalized JSONL artifacts."""
import argparse,json,hashlib,gzip,uuid,os
# Micronutrient FDC IDs derive from the shared contracts nutrient registry (single
# authoritative source); macro/energy IDs are projection constants, not micronutrients.
_MACRO_IDS={1003,1004,1005,1007,1008,1079,1258,2000,2047,2048}
_REGISTRY_PATH=os.path.join(os.path.dirname(__file__),'..','packages','contracts','src','nutrient-registry.json')
_REGISTRY=json.load(open(_REGISTRY_PATH,encoding='utf8'))
_REGISTRY_IDS={entry['usdaFdc']['id'] for entry in _REGISTRY.values() if entry.get('projection')}
KEEP=_MACRO_IDS|_REGISTRY_IDS

def deterministic_uuid(text):
 digest=hashlib.sha256(text.encode('utf8')).hexdigest()
 return str(uuid.UUID(hex=digest[:32],version=4))
def main():
 ap=argparse.ArgumentParser();ap.add_argument('--foundation',required=True);ap.add_argument('--sr-legacy',required=True);ap.add_argument('--fndds',required=True);ap.add_argument('--output',required=True);ap.add_argument('--gzip-output',required=True);ap.add_argument('--manifest',required=True);args=ap.parse_args()
 rows=0;component_counts={};sha=hashlib.sha256()
 with open(args.output,'w',encoding='utf8') as out:
  for component,path in [('foundation',args.foundation),('srLegacy',args.sr_legacy),('fndds',args.fndds)]:
   component_counts[component]=0
   for line in open(path,encoding='utf8'):
    component_counts[component]+=1
    row=json.loads(line);details=row.get('micronutrients') or {}
    full_version_id=row['id']
    row['micronutrients']={k:v for k,v in details.items() if k.startswith('fdc-') and int(k.split('-',1)[1]) in KEEP}
    row['projection']={'kind':'compact-runtime','fullVersionId':full_version_id,'policy':'USDA core compact runtime projection: macros plus selected micronutrient details; full provenance artifact is authoritative'}
    projection_material=json.dumps(row,sort_keys=True,separators=(',',':'),ensure_ascii=False)
    row['id']=deterministic_uuid('nivne-compact-food-version-v1:'+projection_material)
    encoded=json.dumps(row,separators=(',',':'),ensure_ascii=False)+'\n';sha.update(encoded.encode('utf8'));out.write(encoded);rows+=1
 raw=open(args.output,'rb').read()
 with open(args.gzip_output,'wb') as f:
  with gzip.GzipFile(filename='',mode='wb',fileobj=f,compresslevel=9,mtime=0) as gz:gz.write(raw)
 compressed_bytes=len(open(args.gzip_output,'rb').read())
 quality={}
 for line in open(args.output,encoding='utf8'):
  row=json.loads(line)
  for key in ['kcal','proteinG','carbG','fatG','fiberG']:
   quality[key]=quality.get(key,0)+(1 if isinstance((row.get('nutrients') or {}).get(key),(int,float)) else 0)
 manifest={'packageId':'usda-fdc-core-2026-01','rowCount':rows,'normalizedSha256':sha.hexdigest(),'gzipSha256':hashlib.sha256(open(args.gzip_output,'rb').read()).hexdigest(),'compressedBytes':compressed_bytes,'provider':'usda-fdc','license':'CC0-1.0','sourceVersions':['2026-10-29','2018-04','2024-10-31'],'qualityGates':{'minMacroKnown':quality,'maxQuarantined':0},'components':{'foundation':{'release':'2026-10-29','rows':component_counts['foundation']},'srLegacy':{'release':'2018-04','rows':component_counts['srLegacy']},'fndds':{'release':'2024-10-31','rows':component_counts['fndds']}},'compactMicronutrientPolicy':'retains macro details plus selected sodium/potassium/calcium/iron/vitamin-D/vitamin-C/vitamin-B12/magnesium/zinc/saturated-fat/sugar/Atwater details; full provenance artifacts are separate','identityPolicy':'foodId is stable for provider plus external FDC ID across source releases; immutable compact row IDs are derived from complete projected semantic content and link to fullVersionId; raw external IDs are preserved without treating them as GTINs'}
 open(args.manifest,'w').write(json.dumps(manifest,indent=2))
 print(json.dumps(manifest))
if __name__=='__main__':main()

#!/usr/bin/env python3
"""Expanded USDA core data-quality gate over committed compressed evidence artifacts."""
import gzip,json,hashlib,collections,sys
from pathlib import Path
BASE=Path('docs/evidence/real-food-catalog')
COMPONENTS=[('foundation','usda-foundation-2026-10-29'),('sr-legacy','usda-sr-legacy-2018-04'),('fndds','usda-fndds-2024-10-31')]
MACROS=['kcal','proteinG','carbG','fatG','fiberG']
def rows(path):
 with gzip.open(path,'rt',encoding='utf8') as f:
  for line in f:
   if line.strip():yield json.loads(line)
def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
errors=[];report={'components':{},'pass':True}
total_rows=0;total_macro_known=collections.Counter();prep=collections.Counter();quality_rows=0;hebrew_rows=0;hebrew_alias_rows=0;gtin_rows=0;gtin_seen=collections.Counter();energy_counts=collections.Counter()
for key,dirname in COMPONENTS:
 d=BASE/dirname;raw_path=d/'adapter-output.jsonl.gz';norm_path=d/'normalized.jsonl.gz';manifest=json.load(open(d/'manifest.json'))
 if not raw_path.exists() or not norm_path.exists():errors.append(f'{key}: compressed evidence missing');continue
 raw=list(rows(raw_path));norm=list(rows(norm_path))
 by_key={(r.get('sourceVersion'),(r.get('source') or {}).get('externalId')):r for r in norm}
 mismatch=0;negative=0;macro_known=collections.Counter();prep_counts=collections.Counter()
 for row in raw:
  out=by_key.get((row.get('sourceVersion'),row.get('externalId')))
  if not out:continue  # independently quarantined rows are counted below, not treated as successful
  for macro in MACROS:
   source=(row.get('nutrientsPer100g') or {}).get(macro)
   if isinstance(source,(int,float)) and source>=0 and (out.get('nutrients') or {}).get(macro)!=source:
    mismatch+=1;errors.append(f'{key}:{row.get("externalId")}:{macro}: normalized value lost or changed')
  carb=((row.get('micronutrients') or {}).get('fdc-1005') or {}).get('amount')
  if isinstance(carb,(int,float)) and carb<0:
   negative+=1
   if (out.get('nutrients') or {}).get('carbG') is not None:errors.append(f'{key}:{row.get("externalId")}: negative carbohydrate became usable macro')
 for row in norm:
  total_rows+=1
  for macro in MACROS:
   value=(row.get('nutrients') or {}).get(macro)
   if isinstance(value,(int,float)):macro_known[macro]+=1;total_macro_known[macro]+=1
  prep[row.get('preparationState','missing')]+=1;prep_counts[row.get('preparationState','missing')]+=1
  if row.get('qualityIssues'):quality_rows+=1
  if row.get('localizedNames'):hebrew_rows+=1
  if any(any('\u0590'<=ch<='\u05ff' for ch in alias) for alias in row.get('aliases') or []):hebrew_alias_rows+=1
  if row.get('gtin'):gtin_rows+=1;gtin_seen[row['gtin']]+=1
  selected=(row.get('energySelection') or {}).get('selectedFdcId')
  if selected:energy_counts[str(selected)]+=1
 report['components'][key]={'rawRows':len(raw),'normalizedRows':len(norm),'quarantinedRows':len(raw)-len(norm),'macroKnown':dict(macro_known),'preparationCounts':dict(prep_counts),'negativeCarbohydrateProvenance':negative,'macroMismatches':mismatch,'adapterSha256':sha(raw_path),'normalizedSha256':sha(norm_path),'zipSha256':manifest.get('zipSha256')}
core=BASE/'usda-core-2026-01-quality-report.json'
report['totals']={'normalizedRows':total_rows,'macroKnown':dict(total_macro_known),'preparationCounts':dict(prep),'qualityIssueRows':quality_rows,'hebrewLocalizedRows':hebrew_rows,'gtinRows':gtin_rows,'hebrewAliasRows':hebrew_alias_rows,'gtinCollisionCount':sum(count-1 for count in gtin_seen.values() if count>1),'energySelectionCounts':dict(energy_counts)}
report['catastrophicMacroLoss']='none' if not errors else 'present'
report['errors']=errors[:100];report['pass']=not errors
core.write_text(json.dumps(report,indent=2),encoding='utf8')
print(json.dumps({'pass':report['pass'],'errors':errors[:5],'report':str(core),'rows':total_rows}))
if errors:sys.exit(1)

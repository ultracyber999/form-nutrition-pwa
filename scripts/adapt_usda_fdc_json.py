#!/usr/bin/env python3
"""Streaming USDA FDC JSON adapter for SR Legacy and FNDDS survey archives.
Uses verified nutrient IDs (not nutrient numbers), bounded-memory object streaming and deterministic semantic rows."""
import argparse, zipfile, json, hashlib, os, datetime, codecs
from pathlib import Path

MACRO_IDS={'proteinG':1003,'fatG':1004,'carbG':1005,'fiberG':1079}
ENERGY_IDS={'traditional':1008,'specificAtwater':2048,'generalAtwater':2047}

def objects_from_zip_array(zip_path):
    """Yield top-level food objects from the root array using byte scanning; UTF-8 continuation bytes cannot be ASCII braces/quotes."""
    with zipfile.ZipFile(zip_path) as zf:
        stream=zf.open(zf.namelist()[0])
        array_started=False; collecting=False; depth=0; in_string=False; escape=False; buf=bytearray()
        while True:
            chunk=stream.read(1024*1024)
            if not chunk: break
            for byte in chunk:
                if not collecting:
                    if byte==91: array_started=True  # [
                    elif array_started and byte==123:  # {
                        collecting=True; depth=1; in_string=False; escape=False; buf=bytearray([byte])
                    continue
                buf.append(byte)
                if in_string:
                    if escape: escape=False
                    elif byte==92: escape=True
                    elif byte==34: in_string=False
                elif byte==34: in_string=True
                elif byte==123: depth+=1
                elif byte==125:
                    depth-=1
                    if depth==0:
                        yield json.loads(buf.decode('utf8'))
                        collecting=False; buf=bytearray()

def detail(item):
    n=item.get('nutrient') or {}
    deriv=item.get('foodNutrientDerivation') or {}
    return {'amount':item.get('amount') if isinstance(item.get('amount'),(int,float)) else None,'unit':n.get('unitName',''),'dataPoints':item.get('dataPoints') if isinstance(item.get('dataPoints'),int) else None,'derivation':deriv.get('description'),'measured':True if deriv.get('code')=='A' else None,'sourceId':n.get('id') if isinstance(n.get('id'),int) else None,'sourceNumber':str(n.get('number')) if n.get('number') is not None else None,'sourceName':n.get('name')}

def classify(description):
    d=description.lower()
    raw=bool(__import__('re').search(r'(^|[, ]\s*)raw\b|uncooked|unprepared',d))
    cooked=bool(__import__('re').search(r'\bcooked\b|braised|roasted|grilled|boiled|baked|fried|pan-fried|broiled|steamed|heated',d))
    restaurant=bool(__import__('re').search(r'restaurant|fast food',d))
    multi=bool(__import__('re').search(r'tamale|pupusas|onion rings|fried rice|sweet and sour',d))
    packaged=bool(__import__('re').search(r'commercial|pre-packaged|canned|bottled|ready-to-serve|pickles|process cheese|frankfurter|sausage|deli meat|refrigerated dough',d))
    dried=bool(__import__('re').search(r'\bdried\b',d))
    if raw and cooked:return 'unknown'
    if restaurant or multi:return 'prepared'
    if cooked:return 'cooked'
    if packaged:return 'packaged'
    if dried:return 'prepared'
    if raw:return 'raw'
    return 'unknown'

def convert(food, release, hebrew_map):
    details={};by_id={}
    for item in food.get('foodNutrients') or []:
        n=item.get('nutrient') or {}; nutrient_id=n.get('id')
        if not isinstance(nutrient_id,int):continue
        d=detail(item);details[f'fdc-{nutrient_id}']=d;by_id[nutrient_id]=d
    issues=[];nutrients={'kcal':None,'proteinG':None,'carbG':None,'fatG':None,'fiberG':None}
    for key,nutrient_id in MACRO_IDS.items():
        value=(by_id.get(nutrient_id) or {}).get('amount')
        if isinstance(value,(int,float)) and value<0:
            issues.append(f'negative_source_{key}_preserved_in_provenance');nutrients[key]=None
        else:nutrients[key]=value
        if value is None:issues.append(f'missing_source_{key}')
    traditional=(by_id.get(ENERGY_IDS['traditional']) or {}).get('amount')
    specific=(by_id.get(ENERGY_IDS['specificAtwater']) or {}).get('amount')
    general=(by_id.get(ENERGY_IDS['generalAtwater']) or {}).get('amount')
    selected=traditional if traditional is not None else specific if specific is not None else general
    selected_id=ENERGY_IDS['traditional'] if traditional is not None else ENERGY_IDS['specificAtwater'] if specific is not None else ENERGY_IDS['generalAtwater'] if general is not None else None
    nutrients['kcal']=selected if isinstance(selected,(int,float)) and selected>=0 else None
    if nutrients['kcal'] is None:issues.append('missing_or_invalid_source_energy')
    portions=[]
    for row in food.get('foodPortions') or []:
        gram=row.get('gramWeight')
        if isinstance(gram,(int,float)) and 0<gram<=5000:
            amount=row.get('amount',row.get('value'))
            unit=(row.get('measureUnit') or {}).get('name')
            desc=' '.join(str(x) for x in [amount,unit,row.get('modifier') or row.get('portionDescription') or ''] if x not in (None,'')).strip() or 'serving'
            portions.append({'description':desc[:160],'gramWeight':gram,'amount':amount if isinstance(amount,(int,float)) and amount>0 else None,'unit':unit})
    localized=hebrew_map.get(str(food.get('fdcId')))
    row={'name':food.get('description',''),'brand':None,'provider':'usda-fdc','license':'CC0-1.0','attribution':'USDA FoodData Central, CC0','externalId':str(food.get('fdcId')),'gtin':None,'sourceVersion':release,'preparationState':classify(food.get('description','')),'nutrientsPer100g':nutrients,'micronutrients':details,'qualityIssues':sorted(set(issues)),'servingGrams':portions[0]['gramWeight'] if portions else None,'householdServings':portions,'hebrewAliases':localized.get('aliases',[]) if localized else [],'sourceRelease':release,'sourcePublicationDate':food.get('publicationDate'),'category':(food.get('foodCategory') or food.get('wweiaFoodCategory') or {}).get('description') if isinstance((food.get('foodCategory') or food.get('wweiaFoodCategory') or {}),dict) else None,'energySelection':{'policy':'prefer traditional FDC energy 1008; fallback Atwater specific 2048 then Atwater general 2047; no missing energy is invented','selectedFdcId':selected_id,'generalAtwaterKcal':general,'specificAtwaterKcal':specific}}
    if localized:
        row['localizedNames']={'he':localized['nameHe']};row['nameHe']=localized['nameHe']
    return row

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--input',required=True);ap.add_argument('--output',required=True);ap.add_argument('--manifest',required=True);ap.add_argument('--release',required=True);ap.add_argument('--source-url',required=True);ap.add_argument('--hebrew-map',default='scripts/data-usda-foundation-hebrew-map.json');ap.add_argument('--hebrew-concepts',default='scripts/data-usda-hebrew-concepts.json');args=ap.parse_args()
    hebrew_map=json.load(open(args.hebrew_map)) if os.path.exists(args.hebrew_map) else {}
    concept_rules=json.load(open(args.hebrew_concepts)) if os.path.exists(args.hebrew_concepts) else []
    count=0;sha=hashlib.sha256()
    with open(args.output,'w',encoding='utf8') as out:
        for food in objects_from_zip_array(args.input):
            row=convert(food,args.release,hebrew_map)
            if not row.get('hebrewAliases'):
                aliases=[];lower=row['name'].lower()
                for term,hebrew in concept_rules:
                    if term in lower and hebrew not in aliases:aliases.append(hebrew)
                row['hebrewAliases']=aliases[:4]
            line=json.dumps(row,separators=(',',':'),ensure_ascii=False)+'\n';sha.update(line.encode('utf8'));out.write(line);count+=1
    zip_hash=hashlib.sha256(open(args.input,'rb').read()).hexdigest()
    manifest={'provider':'usda-fdc','license':'CC0-1.0','sourceVersion':args.release,'rowCount':count,'inputSha256':sha.hexdigest(),'zipSha256':zip_hash,'sourceUrl':args.source_url,'licenseUrl':'https://fdc.nal.usda.gov/data-documentation/','retrievedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'rejectedRows':0,'nutrientIdMapping':{'protein':{'id':1003,'number':'203'},'fat':{'id':1004,'number':'204'},'carbohydrateByDifference':{'id':1005,'number':'205'},'traditionalEnergy':{'id':1008,'number':'208'},'fiber':{'id':1079,'number':'291'},'atwaterGeneralEnergy':{'id':2047,'number':'957'},'atwaterSpecificEnergy':{'id':2048,'number':'958'}}}
    Path(args.manifest).write_text(json.dumps(manifest,indent=2),encoding='utf8')
    print(json.dumps({'rows':count,'inputHash':sha.hexdigest(),'zipHash':zip_hash,'output':args.output}))
if __name__=='__main__':main()

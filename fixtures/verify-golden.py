#!/usr/bin/env python3
"""Independent Decimal arithmetic oracle for synthetic fixture. Not application tests."""
from decimal import Decimal as D
from pathlib import Path
import json
F=json.loads(Path(__file__).with_name('golden-cases.json').read_text(encoding='utf-8'))

def expected_number(x):
    return None if x is None else D(x)

def volume(case):
    full=counted=estimated=D(0); known=False; incomplete=False
    for s in case['segments']:
        if s.get('warmup'): continue
        if s.get('disputed') or s['load'] is None or s['full'] is None or s['unit']=='bodyweight':
            incomplete=True; continue
        load=D(s['load'])*s['sides']*(D('0.45359237') if s['unit']=='lb' else D(1))+D(s.get('barMass','0'))
        part=D(s.get('partialCount',0))*D(s.get('partialFraction','0'))
        amount=load*(D(s['full'])+part)
        if s.get('approximate'):
            estimated+=amount; incomplete=True; continue
        known=True; full+=load*D(s['full']); counted+=amount
        incomplete |= bool(s.get('unknownPartials') or s.get('barUnknown'))
    return {'fullKgReps':full if known else None,'countedKgReps':counted if known else None,'estimatedKgReps':estimated,'incomplete':incomplete}

def food(c):
    qty=D(c['qty']); unit=c['qtyUnit']; basis=c['basis']
    if unit!=basis:
        if unit=='g' and basis=='serving' and c.get('servingMassG'):
            qty/=D(c['servingMassG'])
        else: return None
    factor=qty/D(c['basisAmount'])
    return {k:None if v is None else factor*D(v) for k,v in c['nutrients'].items()}

def gtin(s):
    if len(s) not in (8,12,13,14) or not s.isascii() or not s.isdigit() or not any(x!='0' for x in s): return False
    return (sum(int(ch)*(3 if i%2==0 else 1) for i,ch in enumerate(reversed(s[:-1])))+int(s[-1]))%10==0

n=0
for c in F['volumeCases']:
    want={k:v if isinstance(v,bool) else expected_number(v) for k,v in c['expected'].items()}
    assert volume(c)==want,(c['id'],volume(c),want); n+=1
    print(c['id'],'PASS')
for c in F['foodCases']:
    want=None if c['expected'] is None else {k:expected_number(v) for k,v in c['expected'].items()}
    assert food(c)==want,(c['id'],food(c),want); n+=1
    print(c['id'],'PASS')
for c in F['gtinCases']:
    assert gtin(c['value'])==c['valid'],c; n+=1
print(f'{n} numerical/GTIN cases verified; {len(F["decisionCases"])} decision cases are specified, not executed.')

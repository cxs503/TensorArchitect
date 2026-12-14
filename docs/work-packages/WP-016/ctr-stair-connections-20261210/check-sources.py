"""Check three historic A503 editions, their local text positions, and the original calculation basis."""
import ast
import hashlib
import json
import math
import operator
import sys
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

import fitz
from PIL import Image

folder = Path(sys.argv[1])
manifest = json.loads((folder / 'sources.json').read_bytes())
sources = {entry['file']: entry for entry in manifest}
for name, entry in sources.items():
    if name == 'level1-panels.pdf':
        continue  # The public index contains a git-crypt blob, not viewable survey evidence.
    data = (folder / name).read_bytes()
    assert len(data) == entry['bytes'] and hashlib.sha256(data).hexdigest() == entry['sha256']
    assert hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest() == entry['gitBlob']

# Positions in displayed PDF points (top left); two callouts share detail 5A.
locations = [
    ('6D', 375, 339, 456, 359, 375, 340, 3),
    ('6C', 411, 612, 492, 631, 411, 628, 2),
    ('5B', 943, 1412, 1027, 1430, 943, 1412, 2),
    ('5A-upper', 1016, 1826, 1068, 1854, 1016, 1818, 2),
    ('5A-lower', 1016, 1947, 1098, 1966, 1016, 2000, 3),
    ('lower-right', 2267, 1892, 2347, 1909, 2267, 1897, 2),
]
editions = [('design-review.pdf',5),('struct-review.pdf',1),('issued-A503.pdf',1)]
citations = []
for stage,(file,number) in enumerate(editions):
    with fitz.open(folder/file) as document:
        page = document[number-1]
        assert round(page.rect.width) == 3024 and round(page.rect.height) == 2160
        lines = [line for block in page.get_text('dict',flags=0)['blocks'] for line in block.get('lines',[])]
        for label,*record in locations:
            x,y = record[2*stage:2*stage+2]
            count = record[-1]
            expected = ['(X) __" x __" SDWS STRUCTURAL', 'See ledger connection type '+('I' if count==3 else 'II'), f'({count}) SDWS22600DB - SDWS'][stage]
            candidates = [ln for ln in lines if abs(ln['bbox'][0]-x)<2 and abs(ln['bbox'][1]-y)<2]
            assert len(candidates)==1 and ''.join(s['text'] for s in candidates[0]['spans']).strip()==expected,(file,label)
            rect = fitz.Rect(candidates[0]['bbox']) + (-5,-5,5,5)
            region = [round(v/size*100,4) for v,size in zip(rect,[3024,2160,3024,2160])]
            citations.append(dict(stage=stage,detail=label,file=file,page=number,quote=expected,region=region,sha256=sources[file]['sha256']))

# Re-evaluate the authors' arithmetic without executing downloaded source code.
def calculation(name):
    values = {}
    operations = {ast.Add:operator.add,ast.Sub:operator.sub,ast.Mult:operator.mul,ast.Div:operator.truediv,ast.Pow:operator.pow}
    def value(node):
        if isinstance(node,ast.Constant) and type(node.value) in (int,float):return node.value
        if isinstance(node,ast.Name):return values[node.id]
        if isinstance(node,ast.BinOp):return operations[type(node.op)](value(node.left),value(node.right))
        if isinstance(node,ast.Call):
            fn = {'min':min,'math.sqrt':math.sqrt}[ast.unparse(node.func)]
            return fn(*(value(a) for a in node.args))
        raise ValueError(ast.dump(node))
    for stmt in ast.parse((folder/name).read_text()).body:
        if isinstance(stmt,ast.Assign):
            assert len(stmt.targets)==1 and isinstance(stmt.targets[0],ast.Name)
            values[stmt.targets[0].id]=value(stmt.value)
    return values

# An independent force / capacity balance in lbf and inches uses the exact SI definition.
lb = 4.4482216152605
stud_pitch_ft, landing_span_m = 1, 1.9
frontal_shear = (1197+4788)*0.3048*landing_span_m/2/(555*lb)
frontal_brace = (0.01*10000)/(3*min(187*4,495)*lb)
references = [
    ('A-connection_check.py','capacity factor','bearingStress','bearingStrength',10000/lb/(2.5*5.25)/425),
    ('B-connection_check.py','LSC','lscCapacityFactor',None,0.2*8400/lb/755),
    ('B-connection_check.py','HUCQ','hucqCapacityFactor',None,8400/lb/2500),
    ('C-connection_check.py','HUC46','hucCapacityFactor',None,5700/lb/1785),
    ('D-corridor_sheathing_connection_check.py','corridor','capacityFactor',None,115*stud_pitch_ft*(32/12)/2/365),
    ('D-frontal_ledger_connection_check.py','frontal shear','shearCapacityFactor',None,frontal_shear),
    ('D-frontal_ledger_connection_check.py','frontal bracing','bracingCapacityFactor',None,frontal_brace),
    ('D-frontal_ledger_connection_check.py','frontal combined','capacityFactor',None,math.hypot(frontal_shear,frontal_brace)),
    ('E-lateral_ledger_to_studs_connection.py','lateral','capacityFactor',None,115*stud_pitch_ft*(24/12)/2/365),
]
checks=[]
for file,label,a,b,independent in references:
    v=calculation(file)
    original=v[a]/v[b] if b else v[a]
    assert math.isclose(original,independent,rel_tol=3e-6),(label,original,independent)
    checks.append(dict(file=file,quantity=label,sourceRatio=original,independentRatio=independent))
with ZipFile(folder/'load_values_check.ods') as book:
    content=ElementTree.fromstring(book.read('content.xml'))
    assert any('24.5625426' in ''.join(cell.itertext()) for cell in content.iter() if cell.tag.endswith('}p'))
may=(folder/'may.md').read_text()
july=(folder/'july.md').read_text()
assert all(t in may for t in ('(3) SDWS22600DB','(2) SDWS22600DB','ledgers that bear multiple joists','ledgers that do not bear joists'))
assert 'Missing fasteners at a few hanger locations' in july and '2020-07-24%2012.11.58.jpg' in july
with Image.open(folder/'site-photo.jpg') as photo:
    assert photo.size==(4032,3024) and photo.getexif()[306]=='2020:07:24 12:11:58'
result=dict(scenarioId='CTR-STAIR-LEDGER',editions=editions,sourceCitations=citations,connectionChecks=checks,
            fieldReportDate='2020-07-24',photoSize=[4032,3024],fieldCloseout=False,asBuiltStairDimensions=False,
            originalReviewOfPlatformOutputs=False,licensedSources='OpeningDesign / CTR, CC BY-SA 4.0')
(folder/'stair-proof.json').write_text(json.dumps(result,indent=2,ensure_ascii=False)+'\n')
print(len(citations),'detail locations;',len(checks),'ratios independently checked')

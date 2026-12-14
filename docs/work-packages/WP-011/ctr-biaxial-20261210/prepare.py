"""Read original CTR section tables and the registered study plan into a production-task input."""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

source, dossier_file, owner, output = sys.argv[1:]
root=Path(source)
dossier=json.loads(Path(dossier_file).read_bytes())
sources=[]
def original(name):
    rows=[d for d in dossier['documents'] if d['originalName']==name]
    data=(root/name).read_bytes()
    if len(rows)!=1 or rows[0]['sha256']!=hashlib.sha256(data).hexdigest():
        raise ValueError('Unmatched original: '+name)
    doc=rows[0]
    sources.append({'id':doc['id'],'name':name,'format':name.split('.')[-1],
        'version':'r'+str(dossier['sourceRevision']),'sha256':doc['sha256'],'status':'selected',
        'intakeRef':{'projectId':owner,'intakeId':dossier['id'],'documentId':doc['id']}})
    return data.decode()
def scalar(pattern,text):
    values=re.findall(pattern,text)
    if len(values)!=1:raise ValueError('Missing or ambiguous source field: '+pattern)
    return float(values[0])
plan=json.loads(original('study.json'))
materials=original('data.tex');layout=original('sections.py')
psi=plan['materials']['psiToMPa'];fc=scalar(r'Concrete grade & C([0-9.]+)',materials)*psi
fy=scalar(r'Reinforcing steel grade & ASTM A615 Gr([0-9.]+)',materials)*1000*psi
diam=scalar(r'(?m)^fi_4=([0-9.]+)$',layout);width=diam*math.sqrt(math.pi)/2
tasks=[]
for key,name,member in [('lower','section.tex','EBwallRCSects'),('upper','section-upper.tex','E1FwallRCSects')]:
    table=original(name)
    b=scalar(r'\$b=\s*([0-9.]+)',table)*1000
    h=scalar(r'\$h=\s*([0-9.]+)',table)*1000
    modulus=scalar(r'E_s=\s*([0-9.]+)',table)*1000
    spacing=scalar(member+r'\.dir2PositvRebarRows=.*?rebLayer_mm\(fi_4,([0-9.]+)\*in2mm,35\)',layout)*25.4
    assert scalar(member+r'\.dir2NegatvRebarRows=.*?rebLayer_mm\(fi_4,([0-9.]+)\*in2mm,35\)',layout)*25.4==spacing
    table_rows=table.split('Layers of main reinforcement:')[1].split('Layers of shear reinforcement:')[0]
    layers=re.findall(r'(?m)^ &\s*(\d+) &\s*[\d.]+ &\s*[\d.]+ &\s*[\d.]+ &\s*[\d.]+ &\s*(-?[\d.]+) &\s*(-?[\d.]+)',table_rows)
    assert len(layers)==2
    patches=[]
    for i,(count,cx,cy) in enumerate(layers):
        n=int(count)
        for j in range(n):
            patches.append({'id':f'layer-{i+1}-bar-{j+1}','xMm':float(cx)*1000+(j-(n-1)/2)*spacing,'yMm':float(cy)*1000,
                'widthMm':width,'depthMm':width,'source':f'{name} / sections.py / study.json；按原层重心及设计间距对称等面积换算'})
    recorded=scalar(r'A_s=([\d.]+)',table)*100
    assert abs(len(patches)*width**2-recorded)<.51
    section={'widthMm':b,'depthMm':h,'source':name,'patches':patches,
        'concrete':{'strengthMPa':fc,'peakStrain':plan['materials']['peakStrain'],'ultimateStrain':plan['materials']['concreteUltimateStrain'],'source':'data.tex C4000 与 study.json 的材料曲线条件'},
        'steel':{'yieldMPa':fy,'modulusMPa':modulus,'ultimateStrain':plan['materials']['steelUltimateStrain'],'source':f'data.tex ASTM A615 Gr60、{name} 弹模与 study.json'}}
    for field in plan['fields']:
        strain={k:field[k] for k in ('center','gradientXPerMm','gradientYPerMm')}
        strain['source']='study.json / '+field['id']+'：本次假定的截面应变场'
        tasks.append({'id':key+'-'+field['id'],'title':('地下室' if key=='lower' else '一层')+'东侧墙 / '+field['id'],
            'input':{'format':'tensorarchitect-rc-biaxial-strain','schemaVersion':1,'section':section,'strain':strain}})
Path(output).write_text(json.dumps({'dossierId':dossier['id'],'sourceRevision':dossier['sourceRevision'],'platformProject':owner,
    'basis':plan['basis'],'sources':sources,'tasks':tasks},ensure_ascii=False,indent=2))

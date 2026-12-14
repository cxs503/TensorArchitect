"""Independent byte, object/host and quantity-link receiving of bounded public fixture.
Not a general IFC parser or regulatory approval."""
import csv, hashlib, json, re, sys
from pathlib import Path
root=Path(sys.argv[1]); inp=root/'input'; out=root/'output'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):return json.loads(p.read_text())
def need(v,msg):
    if not v:raise ValueError(msg)
def check(directory):
    h=read(directory/'finish-handoff.json');m=read(directory/'source-map.json');r=read(directory/'finish-measurement.json');links=read(directory/'finish-source-links.json')
    need(h['modelFileSHA256']==m['modelSHA256']==sha(directory/'model.json'),'model bytes mismatch')
    need(h['admissionSHA256']==sha(inp/'admission.json'),'admission mismatch')
    need(h['projectRevision']==m['projectRevision']==r['projectRevision'] and h['projectSHA256']==r['projectSHA256'],'revision mismatch')
    need(h['optionsSHA256']==r['optionsSHA256'],'options mismatch')
    for f in h['files']:need(sha(directory/f['name'])==f['sha256'],'file digest mismatch: '+f['name'])
    sources={sha(p) for p in inp.iterdir() if p.is_file()};mapping={a['objectId']:a for a in m['mapping']};need(len(mapping)==20,'mapping mismatch')
    for a in mapping.values():
        need(a['sourceSHA256'] in sources and a['reportSHA256'] in sources,'unbound source/report')
        for b in a.get('reviewBindings',[]):need(b['sourceSHA256'] in sources and b['reportSHA256'] in sources,'unbound review witness')
    ifc=(directory/'model.ifc').read_text();objs={};types={};voids={};fills={}
    for row in ifc.splitlines():
        e=re.fullmatch(r'#(\d+)=(IFC[A-Z0-9]+)\((.*)\);',row)
        if not e:continue
        idx,kind,args=e.groups();types[idx]=kind
        if kind in ('IFCSPACE','IFCWALL','IFCDOOR'):
            name=re.match(r"'[^']+',\$,'([^']+)'",args);need(name is not None,'unexpected bounded IFC name');objs[name[1]]=idx
        if kind in ('IFCRELVOIDSELEMENT','IFCRELFILLSELEMENT'):
            rel=re.search(r',#(\d+),#(\d+)$',args);need(rel is not None,'invalid relation');(voids if kind=='IFCRELVOIDSELEMENT' else fills)[rel[2]]=rel[1]
    need(set(objs)==set(mapping),'IFC object mapping mismatch')
    cats={'space':'IFCSPACE','wall':'IFCWALL','door':'IFCDOOR'}
    for oid,a in mapping.items():
        need(types[objs[oid]]==cats[a['category']],'IFC category mismatch')
        if a['category']=='door':
            void=fills[objs[oid]];need(types[void]=='IFCOPENINGELEMENT' and voids[void]==objs[a['hostId']],'IFC host/void/fill mismatch')
    rows=list(csv.DictReader((directory/'multilevel-budget.csv').open()));need(len(rows)==len(links)==len(r['lines'])==56,'row count mismatch')
    opening_links=0
    for i,(link,line,row) in enumerate(zip(links,r['lines'],rows)):
        rid=line['spaceId'];wid=line.get('wallId');level=line['levelId'];need(link['index']==i and link['spaceId']==rid==row['spaceId'] and link['wallId']==wid and (wid or '')==row['wallId'] and link['levelId']==level==row['levelId'] and link['role']==line['role']==row['role'],'row identity mismatch')
        expected=[rid]+([wid] if wid else []);opening=[k for k,a in mapping.items() if a['category']=='door' and a['hostId']==wid] if wid else []
        need(len(opening)<=1 and link['openingId']==(opening[0] if opening else None),'opening link mismatch');expected+=opening;opening_links+=len(opening)
        need(link['sourceObjectIds']==expected and all(mapping[k]['levelId']==level for k in expected),'source scope mismatch')
        need(row['projectSHA256']==h['projectSHA256'] and row['multilevelOptionsSHA256']==h['optionsSHA256'],'row version mismatch')
        need(abs(float(row['areaM2'])-line['areaM2'])<1e-7,'area mismatch')
        need((row['amount']=='' and line['amount'] is None) or (row['amount']!='' and line['amount'] is not None and abs(float(row['amount'])-line['amount'])<1e-7),'amount mismatch')
    need(opening_links==12,'door links incomplete');return {'rows':len(rows),'openingLinks':opening_links,'ifcObjects':len(objs),'voidRelations':len(voids),'fillRelations':len(fills),'files':len(h['files'])}
results={n:check(out/n) for n in ('normal','missing','low')}
# Real saved tamper: change one row's link, keep original receipt. No acceptance.
p=out/'normal'/'finish-source-links.json';old=p.read_bytes();bad=json.loads(old);bad[0]['spaceId']='F1-R0';p.write_text(json.dumps(bad))
try:
    try:check(out/'normal')
    except ValueError as e:need('file digest mismatch' in str(e),'wrong rejection');results['tamperedLinkRejected']=True
    else:raise ValueError('tampered link accepted')
finally:p.write_bytes(old)
(out/'independent-link-receipt.json').write_text(json.dumps(results,indent=2)+'\n');print(json.dumps(results))

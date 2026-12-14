"""Search opposing return branches; synthetic model only, no opening approval."""
import sys,copy,itertools,json,numpy as np
from pathlib import Path
sys.argv=['x','supply-input','tmp'];src=Path('source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py').read_text();exec(src[:src.index('G={')]);exec(src[src.index('sgns='):src.index('# Independent half-space')]);
changed=['r-trunk','r-trunk-upper','r-trunk-upper-y','r-trunk-upper-x','r-d0','r-d1'];fixed={k:obj(e) for k,e in E.items() if k not in changed};adj={frozenset(x) for x in [('r-d0','r-t0'),('r-d1','r-t1'),('r-d0','r-trunk'),('r-d1','r-trunk'),('r-trunk','r-trunk-upper'),('r-trunk-upper','r-trunk-upper-y'),('r-trunk-upper-y','r-trunk-upper-x'),('r-trunk-upper-x','return-box')]}
trials=[]
for x in np.arange(8.,14.51,.25):
 y=4.8;z=2.95;ee={k:copy.deepcopy(E[k]) for k in changed};a=E['r-t0']['geometry'];b=E['r-t1']['geometry'];
 routes={'r-d0':([a['x']+a['width'],y,z],[x,y,z]),'r-d1':([b['x'],y,z],[x,y,z]),'r-trunk':([x,y,z],[x,y,3.6]),'r-trunk-upper':([x,y,0],[x,y,2.2]),'r-trunk-upper-y':([x,y,2.2],[x,.7,2.2]),'r-trunk-upper-x':([x,.7,2.2],[.9,.7,2.2])}
 for k,(a,b) in routes.items():ee[k]['geometry'].update(start=a,end=b)
 if min(np.linalg.norm(np.array(a)-b) for a,b in routes.values())<.35:continue
 gg={k:obj(e) for k,e in ee.items()};hits=[]
 for k,g in gg.items():
  for j,h in fixed.items():
   if frozenset((j,k)) not in adj and sat(g,h):hits.append([k,j])
 for k,j in itertools.combinations(gg,2):
  if frozenset((j,k)) not in adj and sat(gg[k],gg[j]):hits.append([k,j])
 length=sum(float(np.linalg.norm(np.array(a)-b)) for a,b in routes.values());trials.append({'x':x,'hits':hits,'lengthM':length,'objects':ee})
selected=min(trials,key=lambda v:(len(v['hits']),v['lengthM'],v['x']));print('selected',selected['x'],selected['hits'],selected['lengthM']);Path('return-junction-candidate.json').write_text(json.dumps(selected['objects'],indent=2));Path('return-junction-trials.json').write_text(json.dumps([{k:v for k,v in a.items() if k!='objects'} for a in trials],indent=2));assert not selected['hits']

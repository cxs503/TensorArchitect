import sys,copy,itertools,json,numpy as np
from pathlib import Path
sys.argv=['x','vertical-input','tmp'];src=Path('source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py').read_text();exec(src[:src.index('G={')]);exec(src[src.index('sgns='):src.index('# Independent half-space')]);
changed=['trunk','d0','d1','t0','t1']; fixed={k:obj(e) for k,e in E.items() if k not in changed}; bounds={k:(vertices(g).min(0),vertices(g).max(0)) for k,g in fixed.items()}; adj={frozenset(x) for x in [('fan','trunk'),('trunk','trunk-tee-feed'),('trunk-tee-feed','d0'),('trunk-tee-feed','d1'),('d0','t0'),('d1','t1')]};
def hits(ee):
 gg={k:obj(e) for k,e in ee.items()};out=[]
 for k,g in gg.items():
  a,b=vertices(g).min(0),vertices(g).max(0)
  for j,h in fixed.items():
   c,d=bounds[j]
   if frozenset((j,k)) not in adj and np.all(np.minimum(b,d)-np.maximum(a,c)>1e-8) and sat(g,h):out.append((k,j))
 for k,j in itertools.combinations(gg,2):
  if frozenset((j,k)) not in adj and sat(gg[k],gg[j]):out.append((k,j))
 return out
records=[];best=None
for x,y,tx in itertools.product([8.,8.5,9.,9.5,10.,10.5,11.],[1.5,2.,2.5,3.,3.5],[5.5,6.,6.5,7.]):
 ee={k:copy.deepcopy(E[k]) for k in changed};z=2.2;ee['trunk']['geometry']['end']=[x,.7,z];q=copy.deepcopy(ee['trunk']);q.update(id='trunk-tee-feed',name='trunk-tee-feed');q['geometry'].update(start=[x,.7,z],end=[x,y,z]);ee[q['id']]=q
 for n in (0,1):
  g=ee[f't{n}']['geometry'];g['y']=y-.2
  if n==0:g['x']=tx
  port=[g['x']+(.4 if n==0 else 0),y,z];ee[f'd{n}']['geometry'].update(start=[x,y,z],end=port)
 h=hits(ee);length=sum(np.linalg.norm(np.array(v['geometry']['start'])-v['geometry']['end']) for v in ee.values() if v['category']=='duct');score=(len(h),length);records.append({'junction':[x,y,z],'terminal0x':tx,'hits':h,'lengthM':length});
 if best is None or score<best[0]:best=(score,ee,h,[x,y,z,tx])
print('selected',best[0],best[2],best[3]);Path('supply-candidate.json').write_text(json.dumps(best[1],indent=2));Path('supply-search-results.json').write_text(json.dumps({'selected':best[3],'selectedHits':best[2],'trials':records},indent=2))

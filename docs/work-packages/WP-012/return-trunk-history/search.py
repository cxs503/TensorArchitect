import sys,copy,itertools,json,numpy as np
from pathlib import Path
sys.argv=['x','input','tmp'];src=Path('source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py').read_text();exec(src[:src.index('G={')]);exec(src[src.index('sgns='):src.index('# Independent half-space')]);
changed=['r-trunk','r-d0','r-d1','r-t0','r-t1'];fixed={k:obj(e) for k,e in E.items() if k not in changed};adj={tuple(sorted(x)) for x in [('r-trunk','return-box'),('r-trunk','r-d0'),('r-trunk','r-d1'),('r-d0','r-t0'),('r-d1','r-t1')]};fixed_bounds={k:(vertices(g).min(0),vertices(g).max(0)) for k,g in fixed.items()}
def hits(ee):
 gg={k:obj(e) for k,e in ee.items()};out=[]
 for k,g in gg.items():
  a,b=vertices(g).min(0),vertices(g).max(0)
  for j,h in fixed.items():
   c,d=fixed_bounds[j]
   if tuple(sorted((j,k))) not in adj and np.all(np.minimum(b,d)-np.maximum(a,c)>1e-8) and sat(g,h):out.append((k,j))
 for k,j in itertools.combinations(gg,2):
  if tuple(sorted((j,k))) not in adj and sat(gg[k],gg[j]):out.append((k,j))
 return out
base=hits({k:E[k] for k in changed});print('base',base,flush=True)
best=None;records=[]
for x,y,z,ty in itertools.product([1.2,1.8,2.4,2.8,3.5],[1.6,2.5,3.6,4.8,5.8,6.8],[2.55,2.75,2.95],[4.8,5.8,6.8]):
 ee={k:copy.deepcopy(E[k]) for k in changed};node=[x,y,z];ee['r-trunk']['geometry']['start']=node
 for n in [0,1]:
  g=ee[f'r-t{n}']['geometry'];g['y']=ty-.2;g['z']=z-.2;ee[f'r-d{n}']['geometry']['start']=[g['x'],ty,z];ee[f'r-d{n}']['geometry']['end']=node
 h=hits(ee);length=sum(np.linalg.norm(np.array(ee[k]['geometry']['start'])-ee[k]['geometry']['end']) for k in changed[:3]); score=(len(h),length)
 if best is None or score<best[0]:best=(score,ee,h,[x,y,z,ty]);print('best',score,h,best[3],flush=True)
 records.append({'junction':[x,y,z],'terminalY':ty,'overlaps':len(h),'lengthM':length})
print('final',best[0],best[2],best[3]);Path('candidate.json').write_text(json.dumps(best[1],indent=2));Path('search-results.json').write_text(json.dumps({'baseline':base,'selected':best[3],'selectedOverlaps':best[2],'trials':records},indent=2))

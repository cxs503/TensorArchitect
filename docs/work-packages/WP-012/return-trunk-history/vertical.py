import json,copy
from pathlib import Path
p=json.load(open('candidate.json'));g=p['r-trunk']['geometry'];x,y,z=g['start'];g['end']=[x,y,3.6];old=p['r-trunk'];
for k,a,b in [('r-trunk-upper',[x,y,0],[x,y,2.2]),('r-trunk-upper-y',[x,y,2.2],[x,.7,2.2]),('r-trunk-upper-x',[x,.7,2.2],[.9,.7,2.2])]:
 q=copy.deepcopy(old);q.update(id=k,name=k,levelId='L02');q['geometry'].update(start=a,end=b);p[k]=q
Path('vertical-candidate.json').write_text(json.dumps(p,indent=2))

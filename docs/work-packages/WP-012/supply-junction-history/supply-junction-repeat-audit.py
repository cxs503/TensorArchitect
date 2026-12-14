from pathlib import Path
import ezdxf,hashlib,json
from ezdxf.lldxf.tagwriter import TagCollector
R=Path(__file__).parent
counts={};report={}
for a,b in [('supply-input','supply-repeat'),('supply-output','supply-repeat-output')]:
 A=R/a;B=R/b;assert {p.name for p in A.iterdir()}=={p.name for p in B.iterdir()}
 same=0;dxf={}
 for p in A.iterdir():
  q=B/p.name
  if p.read_bytes()==q.read_bytes():same+=1;continue
  assert p.suffix=='.dxf',p.name
  da=ezdxf.readfile(p);db=ezdxf.readfile(q)
  aa=list(da.modelspace());bb=list(db.modelspace());assert len(aa)==len(bb)
  for ea,eb in zip(aa,bb):
   assert TagCollector.dxftags(ea)==TagCollector.dxftags(eb),(p.name,ea.dxftype())
  dxf[p.name]={'modelspaceEntitiesIdentical':len(aa),'fileBytesIdentical':False}
 report[a]={'byteIdenticalFiles':same,'nativeDXFEntityIdentical':dxf}
(R/'supply-repeat-audit.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))

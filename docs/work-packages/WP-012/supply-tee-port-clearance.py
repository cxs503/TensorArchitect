"""Gross fitting envelope screen against unchanged synthetic MEP objects, not installation clearance."""
import json,sys,itertools,numpy as np
from pathlib import Path
root=Path(__file__).resolve().parents[3]; I,O=map(Path,sys.argv[1:]);sys.argv=['x',str(I),str(O)];src=Path(__file__).with_name('full-air-loop-coordination-receipt.py').read_text();exec(src[:src.index('G={')]);exec(src[src.index('sgns='):src.index('# Independent half-space')]);rec=json.loads((O/'tee-receipt.json').read_text());c=np.array(rec['centerM']);parts=[box(c,np.eye(3),[.35,.3,.2]),box(c+[0,-.325,0],np.eye(3),[.3,.025,.2])];others={k:obj(e) for k,e in E.items() if k not in ['trunk-tee-feed','d0','d1']};hits=[]
for i,a in enumerate(parts):
 for k,b in others.items():
  if sat(a,b):hits.append({'envelopePiece':i,'objectId':k})
result={'grossTeeEnvelopePairs':len(parts)*len(others),'hits':hits,'minimumGrossElevationM':float(c[2]-.2),'syntheticScreenM':2.3,'screenPass':bool(c[2]-.2>=2.3),'installationApproved':False,'scope':'tee only versus unchanged MEP objects; not walls/ceiling/clearance, no global clash claim'};(O/'tee-clearance.json').write_text(json.dumps(result,indent=2)+'\n');print(result)

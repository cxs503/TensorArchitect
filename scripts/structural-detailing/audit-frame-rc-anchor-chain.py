import csv, json, math, hashlib, zipfile, io, collections, pathlib, sys, ezdxf
root=pathlib.Path(sys.argv[1]); src=root/'original'; replay=root/'replay'
from functools import lru_cache
@lru_cache(maxsize=None)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):return json.loads(p.read_bytes())
def check(c,m):
 if not c:raise AssertionError(m)
orig=src/'combined-result'; receipt=read(orig/'receipt.json'); a=read(src/'anchor-result/anchors.json'); c=read(src/'result/candidate.json'); model=read(orig/'combined.json'); bars={x['id']:x for x in model['bars']}; chains={x['id']:x for x in c['chains']}
check(len(bars)==3424 and len(chains)==192,'unique bars')
for n,h in receipt['files'].items():check(sha(orig/n)==h,n)
check(sha(src/'anchor-result/receipt.json')==receipt['sourceReceiptSHA256'],'receipt')
for key,p in [('candidateSHA256',src/'result/candidate.json'),('analysisSHA256',src/'feedback/offset-transformed.json'),('anchorSHA256',src/'anchor-result/anchors.json')]:check(model[key]==sha(p),key)
with (root/'endpoints.csv').open() as f: ep={r['endpoint']:r for r in csv.DictReader(f)}
with (root/'section-forces.csv').open() as f:
 forces=collections.defaultdict(list)
 for r in csv.DictReader(f):forces[r['endpoint']].append(r)
check(len(ep)==len(forces)==len(a['rows'])==384,'endpoint coverage')
maxforce=0; maxextension=0; added=0; blocked=collections.Counter(); summary=collections.Counter(); lengths=[]
for r in a['rows']:
 e=ep[r['endpoint']]; fs=forces[r['endpoint']]; b=bars[r['chain']]; chain=chains[r['chain']]; side=r['endpoint'].rsplit('-',1)[1]; i=0 if side=='start' else 1
 check(e['anchorage']=='UNRESOLVED' and e['chain']==r['chain'] and e['member']==r['terminalHost'],'source endpoint identity')
 check({x['case'] for x in fs}=={'G','GX','X'} and len(fs)==3,'cases')
 for x in [e,*fs]:check(x['candidateSHA256']==model['candidateSHA256'] and x['analysisSHA256']==model['analysisSHA256'],'source versions')
 error=abs(max(abs(float(x['compressionPositiveForceN'])) for x in fs)-r['forceN']);maxforce=max(maxforce,error);check(error<1e-7,'force envelope')
 check(math.dist(chain[side+'Mm'],r['originalTipMm'])<1e-7 and math.dist(r['originalTipMm'],[float(e[k]) for k in ('x_mm','y_mm','z_mm')])<1e-7,'original endpoint')
 check(b['endpointStatuses'][i]==r['status'],'status retained');level=float(e['level_mm']);summary[(level,r['status'])]+=1
 if r['status']=='BLOCKED_NO_HOST':
  check(r['newTipMm'] is None and r['anchorHost']=='' and math.dist(b['points'][i],r['originalTipMm'])==0,'blocked geometry retained');blocked[level]+=1
 else:
  check(r['status']=='TRIAL_GEOMETRY_ONLY' and r['anchorHost'] in b['hosts'],'candidate host');check(math.dist(b['points'][i],r['newTipMm'])==0,'tip binding');d=math.dist(r['originalTipMm'],r['newTipMm']);added+=d;lengths.append(d);maxextension=max(maxextension,abs(d-math.dist(r['originalTipMm'],r['planeMm'])-r['requiredTrialMm']))
check(maxextension<1e-7 and abs(added-receipt['addedLengthMm'])<1e-7,'extension length')
with (orig/'quantity.csv').open() as f:q={r['id']:r for r in csv.DictReader(f)}
check(set(q)==set(bars),'quantity ids')
for n in ('engineeringApproved','adoptionAllowed','readyForConstruction'):check(not any(x[n] for x in [a,c,model,receipt]),n)
files={}; totalmass=0
for id,b in bars.items():
 x=q[id]; mass=7850*math.pi*(b['diameter']/2000)**2*b['nominalLength']/1000;totalmass+=mass
 check(abs(mass-float(x['nominalMassKg']))<1e-9 and x['combinedSHA256']==sha(orig/'combined.json'),'quantity')
for d in (orig,replay):
 for n in ('combined.dxf','review.dxf'):
  doc=ezdxf.readfile(d/n);audit=doc.audit();check(doc.units==4 and not audit.errors and not audit.fixes,'CAD audit');seen=set();err=0;delta=0;types=collections.Counter()
  for entity in doc.modelspace():
   id,version,diam=[v.value for v in entity.get_xdata('TA_COMBINED')];b=bars[id];check(id not in seen and version==sha(orig/'combined.json') and diam==b['diameter'],'CAD identity');seen.add(id);types[entity.dxftype()]+=1
   if b['kind']=='LONG':check(entity.dxftype()=='LINE','LINE');pts=[entity.dxf.start,entity.dxf.end]
   else:check(entity.dxftype()=='LWPOLYLINE' and entity.closed,'HOOP');pts=list(entity.vertices_in_wcs());pts.append(pts[0])
   expect=b['points'];check(len(pts)==len(expect),'vertices');shift=(1,2,3) if n=='review.dxf' and id==receipt['editedId'] else (0,0,0)
   err=max(err,max(math.dist(p,[x+y for x,y in zip(t,shift)]) for p,t in zip(pts,expect)))
   delta=max(delta,abs(sum(math.dist(u,v) for u,v in zip(pts,pts[1:]))-float(q[id]['chordLengthMm'])))
  check(seen==set(bars) and err<1e-7 and delta<1e-7,'CAD geometry and quantities');files[str(d.relative_to(root))+'/'+n]={'entities':len(seen),'types':dict(types),'maxCoordinateErrorMm':err,'maxLengthErrorMm':delta,'sha256':sha(d/n)}
result={'originalHashesVerified':{n:sha(orig/n) for n in receipt['files']},'replayByteIdentical':{n:sha(orig/n)==sha(replay/n) for n in [*receipt['files'],'receipt.json']},'endpointCount':len(ep),'forceRows':sum(map(len,forces.values())),'maxForceEnvelopeErrorN':maxforce,'maxExtensionErrorMm':maxextension,'blockedByLevelMm':dict(blocked),'statusByLevel':[{'levelMm':k[0],'status':k[1],'count':v} for k,v in sorted(summary.items())],'addedLengthMm':added,'nominalMassKg':totalmass,'files':files,'approval':False,'realProjectCoverageDenominator':None,'limitations':'historical synthetic receiving only; no new physical analysis, anchorage certification, IFC editing, or construction release'}
(root/'audit.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))

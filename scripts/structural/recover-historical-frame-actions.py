import csv,hashlib,json,zipfile,io,pathlib
p=pathlib.Path('/mnt/data/TensorArchitect-WP010-011-structural-source-backlog-20261214.zip');out=pathlib.Path('/mnt/data/structural_recovery_20261214')
sha=lambda b:hashlib.sha256(b).hexdigest()
with zipfile.ZipFile(p) as z:
 a=zipfile.ZipFile(io.BytesIO(z.read('original-packages/WP011_hoop_coordination_receipt.zip'))); b=a.read('analysis/calculation-4.json');c=json.loads(b); calc=sha(b);assert calc=='f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3'
 members={m['id']:m for m in c['input']['members']};keys=('N','Vy','Vz','T','My','Mz');rows=[]
 for case in c['loadCases']+c['combinations']:
  actual={v['id']:v for v in case['members']}
  assert actual.keys()==members.keys()
  for k,m in members.items():
   for t in actual[k]['samples']: rows.append([c['sourceRevision'],c['sourceModelHash'],calc,case['selection']['id'],k,m['objectId'],m['sectionId'],m['materialId'],t['x'],*t['position'],*[t[f] for f in keys]])
 header=['sourceRevision','sourceModelSHA256','retainedCalculationSHA256','caseId','memberId','objectId','sectionId','materialId','station_m','worldX_m','worldY_m','worldZ_m','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm']; groups={}
 for r in rows:groups.setdefault((r[3],r[4]),[]).append(r)
 witnesses=[]
 for g in groups.values():
  for i,k in enumerate(keys):
   for mode,fn in [('min',min),('max',max)]:witnesses.append([k+'_'+mode,*fn(g,key=lambda r:r[12+i])])
 for name,h,data,want in [('concurrent-actions.csv',header,rows,'e943f00d47dcfb253bf49b79868621321e7083f2f74d1111e4c5d72dbcd88425'),('extrema-witness-vectors.csv',['selector',*header],witnesses,'fd48208c7627ff27555cd8e0626fa1741435c37a081a534592ddbf1fd5a46d77')]:
  f=out/name
  with f.open('w',newline='') as s:csv.writer(s).writerows([h,*data])
  got=sha(f.read_bytes()); print(name,len(data),f.stat().st_size,got,got==want);assert got==want
  with f.open(newline='') as s:assert list(csv.reader(s))==[h,*[[str(x) for x in r] for r in data]]
 a=zipfile.ZipFile(io.BytesIO(z.read('original-packages/WP011_endpoint_section_receiving.zip'))); rb=a.read('endpoint-result/receipt.json');assert sha(rb)=='37ea6ed2481e0d0d8229c6e6963def3a0ded2e1f94b9ecf89099ca098423ed2e';receipt=json.loads(rb);d=out/'endpoint';d.mkdir(exist_ok=True);(d/'receipt.json').write_bytes(rb)
 for n,want in receipt['files'].items():
  b=a.read('endpoint-result/'+n);assert sha(b)==want; (d/n).write_bytes(b);print(n,len(b),want)

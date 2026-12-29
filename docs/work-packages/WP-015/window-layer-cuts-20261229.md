# WP-015/016 — Explicit typed host layer cuts, 2026-12-29

Claim #54 comments 8168565189 and 8168643111. Fixed main 0c42e632f50f1738cdb1b8266ed0d87ac0e54cf6. Prior #795 merged ecb893d4a58c06c4ef16f0b15f5c9f602170cb64. REQ-012/023/027/029; SCN-003/004/006 (partial technical evidence only).

Existing compareWindowFinishRevision and createWindowFinishSheets now accept an explicitly typed fixed-height axis-aligned authored host with a unique wall type (direct or assignment), nonempty construction layers and unique referenced materials. Reuse authoringWallDimensions and the existing BIM drawing layer order from negative to positive local normal. Do not infer installation layers or prices. The existing untyped opening restriction remains. Layer thickness, extents, full rough-host net area and per-layer candidate net volumes in m/m²/m³ are exported in revision.json and sheet index; section geometry includes internal layer boundaries only on solid wall intervals. No installed quantities, price, construction approval, or new shared schema; layer identity mismatch even at same model revision is refused. The existing face/reveal measurement and budget gate remain unchanged.

## Actual execution

Native Git DNS failed. Recovered main push CI 52408506394 publish artifact 18097823138 (SHA256 e2cd4129b42d6845b2d0e35116019c02d1a1b68963d8c463f1dfed45dc3a90a0), both ZIP CRC checks passed, 10/10 publish checksums verified; not full source tree. Original production blobs 3405d8c6b8200599adbb5888fb963d0f12cacceb, 80a3e030078ec61760b4c703a5a67e9ddda67504, f76dad5327d491ca8daf2f956aebf28e55b9e143 match fixed main. Actual tested new blobs de0a52c687766d460e6267c0d6764feee1caae6d, 0f25712e5d44712a14e803e6d122cb78e9482c64, 4db73d001c503b7bcbd99d052b47fc9887dc6960; regression cda8e30e72c052ce15e26514ea4849c77015c375. Node 22.16.0. Baseline same test 0/2, both rejected typed host; new implementation 2/2 (repeated), 10 negative assertions (missing material, zero layer thickness, missing type, stale same-revision layer identity, wrong revision) rejected. Original project and unrelated door reveal unchanged; incomplete budget null. Synthetic interface inputs, not actual native-source replay, normalized whole-building or authenticated receipt.

| Sample | Effective thickness | Before/after full host net area | Before layer m³ | After layer m³ |
|---|---|---|---|---|
| Residential direct type, left face | 0.25 m | 15.12 / 14.52 m² | 1.512, 1.8144, 0.4536 | 1.452, 1.7424, 0.4356 |
| Office assigned type, right face | 0.32 m | 30.72 / 29.52 m² | 2.4576, 4.9152, 1.8432, 0.6144 | 2.3616, 4.7232, 1.7712, 0.5904 |

56 actual DXF/SVG files, four indexes. Independent ezdxf 1.4.4 check 8 section DXFs, 130 native TA_GEOMETRY LINEs, mm paper units, zero audit errors, independently reconstructed interval/section edges and layer interfaces after inverse scale. Reproduce from repository root:

```sh
export TA_LAYER_DIR=$(mktemp -d)
node --test tests/interiors/window-layer-cuts.test.mjs
python - <<'PY'
from pathlib import Path
import json,ezdxf,os
from collections import Counter
count=0
for case,L,H,widths,h,parts in [('residential',6,3,[1,1.5],1.2,[.1,.12,.03]),('office',9,4,[1.8,2.4],2,[.08,.16,.06,.02])]:
 T=sum(parts); v=-T/2; vs=[]
 for t in parts[:-1]:v+=t;vs.append(v)
 for side,width in zip(['before','after'],widths):
  p=Path(os.environ['TA_LAYER_DIR'])/case/side; idx=json.loads((p/'index.json').read_text()); area=L*H-width*h-.8*2.1
  assert abs(idx['hostConstruction']['netHostAreaM2']-area)<1e-8
  for layer,t in zip(idx['hostConstruction']['layers'],parts):assert abs(layer['netVolumeM3']-area*t)<1e-8
  for s,spans in zip(idx['sheets'][-2:], [[(0,.2),(1,2),(2+width,L)],[(0,.8),(.8+h,H)]]):
   ref=s['sourceReferences'][0]; d=ezdxf.readfile(p/(s['id']+'.dxf'));assert d.units==4;assert not d.audit().errors
   def inv(x):return tuple(round((x[i]-ref['paperOriginMm'][i])*ref['scale']/1000+ref['sourceOrigin'][i],5) for i in (0,1))
   def key(a,b):return tuple(sorted((tuple(round(v,5) for v in a),tuple(round(v,5) for v in b))))
   actual=Counter(key(inv(e.dxf.start),inv(e.dxf.end)) for e in d.modelspace().query('LINE') if e.dxf.layer=='TA_GEOMETRY');expected=Counter()
   for a,b in spans:
    xy=[(a,-T/2),(b,-T/2),(b,T/2),(a,T/2)];inter=[((a,v),(b,v)) for v in vs]
    if s['diagram']['cut']['fixedAxis']=='u':xy=[(y,x) for x,y in xy];inter=[((a[1],a[0]),(b[1],b[0])) for a,b in inter]
    expected.update(key(x,y) for x,y in zip(xy,xy[1:]+xy[:1]));expected.update(key(x,y) for x,y in inter)
   assert actual==expected
   count+=sum(actual.values())
  print(case,side,area,[round(area*t,6) for t in parts])
assert count==130
print('8 DXF passed; geometry lines',count)
PY
```

## Handoff and limitations

No shared files, no workbench UI change, no merge/deploy. Existing specialist static test chain extended; exact PR CI and full planning/whole archive replay required, not run locally. No target-client DWG/IFC edit/font/print or professional signature. No new formal SCN-011 evidence. Layer quantities are full rough host, not installed finish quantities or pricing; do not sum with selected finish budget. Still limited to axis-aligned, fixed-height host with rectangular non-overlapping untyped apertures. Frame installation, membrane/waterproof details, joining/thermal bridges, actual full building coordination, complete 33 categories and all formal receiving remain open. Historical IFC source ZIP not recovered this run; no private material used.

## 2026-12-29 — Same numeric revision / different selected host geometry rejection

Claim #54 comment 8171254571; fixed main d41ec58363957def4955d2f55b1b9ac7a899fc08; active draft #800 head fd5e31fa0f6bb442d4432191434660fdd4fd372f, which already contains the integration owner's main synchronization. Recovered the earlier synthetic publish artifact 18097823138 again (SHA256 e2cd4129b42d6845b2d0e35116019c02d1a1b68963d8c463f1dfed45dc3a90a0), CRC twice and 10/10 file length+SHA256 checks; original three exact PR production blobs and original registered test blob matched before modification. Node 22.16.0. This is a scoped recovery, not a full current source tree.

Independent actual pre-fix reproduction: residential 7m x 3.2m and office 11m x 3.8m host, changed window width +0.25m without incrementing revision. Both direct synchronous sheet calls incorrectly accepted; emitted 14 files each, a wider horizontal cut, old net host quantities (18.96 vs 18.685 m²; 35.92 vs 35.545 m²), and old project digest. No private geometry. This is a selected-host writer defect, not proof that the archive receiver accepts arbitrary mixed models. Fix: preserve the selected host source geometry in each before/after candidate result and require exact canonical equality with current host geometry at sheet generation, in addition to existing identity and layer checks. Source fields: selected wall/building/level IDs, building translation, level elevation, endpoint IDs and coordinates, height/thickness, all resolved hosted opening IDs/kinds/offsets/widths/heights/sills (m). Do not infer any design parameter. Legacy candidate results lacking the snapshot require recomputation before issuing new sheets; no historical record rewritten. This is a local geometry check, not a substitute for the archive's full project digest and separate authenticated receipt.

Actual extended registered test: unchanged old production 0/2 (Missing expected exception, first width mutation in both cases), fixed production 2/2; 8 same-revision aperture mutations (width, offset, sill, sibling door width) and 2 missing-snapshot negatives rejected; all original assertions retained. Actual new production blobs 80a35d02273909da7fd813e9359c923553e78b83 / 50dc8019a6c8dd99e311785714be9e334ba57267 / 2e91857254fd144cfa8f97ca3739aae144d1afeb; test 0a32ebd055413c94751b613f0e5ec224f7bff831. Actual pre/post Node log SHA256 d4d85f187459a60bce1d8931864b6b5b1726e80af7f837d91fd1b0eecfd48d2f / 69ea8960b22ce8deeface8dbf599596eea39614f4ff6d9c690b87a5d7893d708. Repeat the existing TA_LAYER_DIR command and independent Python code above: 56 actual DXF/SVG files, 8 cut DXFs and 130 native geometry lines, zero audit errors; independently recomputed per-layer quantities and cut geometry agree. Separate two-case reproduction now rejects both stale calls. No shared API signature or test registration change. Old CI 52421924384 failed scope due to stale base counting integration-owned paths; synchronized head CI 52428644521 platform-plan passed but not the subsequent fix's exact CI. New exact CI/whole archive/workbench tests pending. No target client DWG/IFC, real project, formal approval or signature; SCN-003/004/006/011 not closed. No merge/deploy/private data.

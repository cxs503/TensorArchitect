# Model-linked rough host material schedule, 2026-12-29

WP-015/WP-016; REQ-012/023/027/029; SCN-003/004/006; #54 claim 8174886381. Baseline main 78336664628f16d28fb25a61e2a81d26a745c90f (merged #800). No shared contract, root registration or UI change. Existing registered layer test is extended. Existing window-finish delivery consumes drawing.files and index, so additional material pages are emitted through the existing path; full archive replay/workbench integration still required.

## Production
Existing createWindowFinishSheets(revision,project,side,inputSHA256), source in m, output A3 DXF/SVG in mm. For a supported explicitly typed fixed-height rough host with untyped apertures, reuse the existing production schedule writer. Separate page IDs preserve geometry sheet numbering. Index materialSchedule links wall/type/level/opening IDs, rough gross, aperture deducted and net areas, row material and layer IDs, native page row references, and display precision six decimals. Gross and deducted volume are computed as area times layer thickness; exact net quantity remains in hostConstruction. Recheck prior net area and every net volume, finite values, candidate-only and quantity gate before drawing. No inferred material, installation, price, purchasing or sign-off. Existing unlayered host path unchanged. Scope is selected rough host, not complete building, installed finish, frame/flashing/fixing or procurement.

## Executed
Node 22.16.0, isolated real publish asset tree from #800 artifact 18114412328; outer SHA256 d059256a7812e0cc60b4d521529c7882de45ac3df08bb7e7bd35dd75c5e3d2e4, outer and inner ZIP CRC pass, 10/10 publish file checksums verified. Baseline production and dependency blobs: sheet 2e91857254fd144cfa8f97ca3739aae144d1afeb, revision 50dc8019a6c8dd99e311785714be9e334ba57267, host geometry 80a35d02273909da7fd813e9359c923553e78b83; baseline test 0a32ebd055413c94751b613f0e5ec224f7bff831. Tested local modified production blob 8cadac4d9b8baae79aba8bf7ff268688bb49d982 and test 1056443f2a1e3db91710c55e47a8a7af341f8d9b; remote write blob IDs match.

```sh
TA_LAYER_DIR=/tmp/ta54-results node --test tests/interiors/window-layer-cuts.test.mjs
```

New regression baseline 0/2 (missing schedule), modified 2/2; 8 new negative executions (two cases × four tampered area, volume, infinity and eligibility inputs), existing checks retained. 32 DXF + 32 SVG, four material schedule DXF and four corresponding SVG included. Four schedule DXFs parsed independently with ezdxf; all fourteen native material rows match hand-derived inputs; 4/4 programmatic native TEXT edit/save/reopen on copies, source SHA256 unchanged, zero reported audit errors, units 4 (mm). First independent readback revealed floating-point display tails; final code rounds displayed cells to six decimals while retaining source area/net quantities, and rerun passed.

|case|gross m2|net before/after m2|total net volume before/after m3|
|---|---:|---:|---:|
|residential|18|15.12 / 14.52|3.78 / 3.63|
|office|36|30.72 / 29.52|9.8304 / 9.4464|

Independent readback command after running the test (ezdxf installed):
```python
import ezdxf,glob
from hashlib import sha256
cases={'residential':(6,3,[.1,.12,.03],1,1.5,1.2),'office':(9,4,[.08,.16,.06,.02],1.8,2.4,2)}
count=0
for f in sorted(glob.glob('/tmp/ta54-results/*/*/*material-001.dxf')):
    d=ezdxf.readfile(f); assert d.units==4 and not d.audit().errors
    case,side=f.split('/')[-3:-1]; L,H,parts,w0,w1,h=cases[case]
    w=w0 if side=='before' else w1; gross=L*H; void=w*h+.8*2.1
    texts=[e.dxf.text for e in d.modelspace().query('TEXT')]; idx=texts.index('Net / m3')+1
    for i,t in enumerate(parts):
        a=texts[idx:idx+8]
        assert a[:4]==[str(i+1),'M'+str(i),'Layer '+str(i),['insulation','structure','finish','finish'][i]]
        for x,y in zip(map(float,a[4:]),[t*1000,gross*t,void*t,(gross-void)*t]):
            assert abs(x-y)<1e-6
        assert texts[idx+8].startswith('ROW '+str(i+1)+' |'); idx+=9; count+=1
    old=sha256(open(f,'rb').read()).hexdigest()
    e=next(e for e in d.modelspace().query('TEXT') if e.dxf.text=='Layer 0')
    e.dxf.text='Review layer 0'; p=f+'.roundtrip.dxf'; d.saveas(p)
    assert any(e.dxf.text=='Review layer 0' for e in ezdxf.readfile(p).modelspace().query('TEXT'))
    assert sha256(open(f,'rb').read()).hexdigest()==old
assert count==14
```

## Boundaries
Direct Git DNS fails; no full local source tree planning/check/render run. Exact PR CI pending. This is a new candidate construction/material schedule, not full material performance/finish specification, not a complete 33-category inventory, no actual target DWG/IFC client, font or print acceptance, no approval or project acceptance. SCN-003/004/006 technical increment only; SCN-011 no new signature. No private data, merge or deployment.

# Selected circular pipe slab crossing review drawings (2026-12-28)

WP-016/018; REQ-027/029; SCN-003/004/006 (partial technical evidence only). Claim #54 comment 8152890629. Main cad840ac14d969c15a0ff7ad61beabb172437877; previous draft #780 head fd01aa5a2103964fa0461b0ad24a89a09350bc73. Existing integration-owned paths untouched.

## Runtime contract
`createSlabPenetrationDrawing({project,expectedProjectSHA256,crossings})` consumes the current normalized metre BIM, separate trusted model hash and explicit pipe/slab IDs, geometry source, insulationM, insulationSource, radialAllowanceM, allowanceSource. Reuses checkSlabPenetrations and exportProductionSheetDXF. Returns manifest + manifestSHA256 and actual DXF/CSV file contents + SHA256. Per crossing XY/XZ/YZ projected outlines of actual slab, modeled holes, bare/insulated/required pipe envelope and axis; editable 1:1 modelspace mm; group entity ordinal and source vertices, object digests, model/input and check hashes. Blocked pairs have no DXF, retained in schedule. No geometry or approval mutation. Caller must confirm trusted saved version, archive manifest and files together, and use new version after edits. No claim of exact cut section, physical wall opening, firestop, reinforcement, font/plot, native DWG or actual recipient acceptance. Horizontal slabs with rectangular profile/through holes and full straight circular crossings only.

## Executed
Node 22.16.0: `PENETRATION_OUT=/tmp/penetration-out node --test scripts/project-acceptance/test-slab-penetration-drawing.mjs`: 2/2, 445.01 ms. SHA256 of raw TAP 99db5fc178b77ac02932f646d2b31bff88e1b22d4eeaecd31705fa2c8d1c4ebf.
- Residential (2 floors, localized synthetic crossing): required width 0.140000 -> 0.1467444228515 m, endpoint x +0.10 m.
- Office (3 floors, localized synthetic crossing): 0.180000 -> 0.1902248595505 m, endpoint x +0.15 m.
- Independent analytic full crossing width (D + 2(insulation+allowance))*sqrt(1+slope^2) + slab thickness*abs(slope), each changed crossing clear -> insulation-not-contained; independent crossing check hash and geometry unchanged; original model unchanged. Stale project and duplicate crossing refused; missing insulation isolates one crossing, other still emits 3 DXFs. 24 DXFs + 4 CSVs across two cases before/after. All returned file digests checked.
- Actual Python ezdxf 1.4.4: all 24 DXFs opened, all 600 LINE records compared against source vertex coordinates in mm and layer/ordinal; entity counts and SHA256 checked; edited first LINE endpoint x +1 mm in separate copies, saved and reopened all 24, confirmed edit. Not target client, no fonts/print. Original outputs unmodified.

Independent readback/replay command (after running Node command above):
```python
import ezdxf, pathlib, json, hashlib
n=0; lines=0
for f in pathlib.Path('/tmp/penetration-out').rglob('*.dxf'):
    m=json.loads((f.parent/'manifest.json').read_text())
    v=next(v for e in m['entries'] for v in e['views'] if v['name']==f.name)
    assert hashlib.sha256(f.read_bytes()).hexdigest()==v['sha256']
    d=ezdxf.readfile(f); assert d.units==4
    es=list(d.modelspace()); assert len(es)==v['entityCount']
    for g in v['groups']:
        for i,e in enumerate(es[g['firstEntityOrdinal']-1:g['firstEntityOrdinal']-1+g['entityCount']]):
            assert e.dxftype()=='LINE' and e.dxf.layer==g['layer']
            a,b=g['verticesM'][i],g['verticesM'][(i+1)%len(g['verticesM'])]
            assert all(abs(x*1000-y)<1e-6 for x,y in zip(a,e.dxf.start))
            assert all(abs(x*1000-y)<1e-6 for x,y in zip(b,e.dxf.end))
            lines+=1
    e=next(iter(d.modelspace().query('LINE'))); old=e.dxf.end
    e.dxf.end=(old.x+1,old.y,old.z)
    out=pathlib.Path('/tmp/penetration-edits')/f.parent.parent.name/f.parent.name/f.name
    out.parent.mkdir(parents=True,exist_ok=True); d.saveas(out)
    d2=ezdxf.readfile(out)
    assert abs(next(iter(d2.modelspace().query('LINE'))).dxf.end.x-old.x-1)<1e-8
    n+=1
assert (n,lines)==(24,600)
```

Recovered existing public CI artifact 18047589752, outer SHA256 ad91a06de16a4d6a43eaf5f7385f57f322e4efbfdce74d7d478f2b568e168ed7. Both ZIP CRC and all 10 published checksums checked. Six critical blobs match current main: slab-penetration 7861d6b1d332c5ab4cf2135032857d03f4566781, production-drawings 9c5fe18ef18f1bddd875b49d781c80e2d3adbabf, production-data 5fba825144c8ab2e2b5d526144270a63a27b27ae, building-project edbffbbba8bce6331c88f47537e9c2d96595d794, bim-schema 1739358c5eef128693bce6cf7814008f453a888e, bim-authoring 5901c60710e8a559b8a87a6f8a39beb547315f39. Native Git DNS failed, not full exact tree or plan checks; exact refreshed CI and root registration by integration owner. Source 5674 B blob de682f853b1b9b452c00b6c69ecd257699200e7a; test 4113 B blob 14fdd2be8d0fd3d3e0e61b675822ac7fec25ef4e. No private data, merge, deployment or formal review. SCN-003/004/006 partial, SCN-011 no new evidence. All remain planned.

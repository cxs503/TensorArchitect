# Anchored window revision and finish sheet replay — 2026-12-29

WP-015/016, REQ-012/023/027/029, SCN-003/004/006. Claim #54 comment 8165639816 and 8165682350. Fixed main 157e1de87e426375f11d8a3eaa3dc9c73f8b8859. Candidate only.

Use existing BIM `authoringOpeningDimensions` for start/end/ratio positioning in both the existing finish comparison and native sheet producer; raw anchors stay untouched. Fixed-height, untyped, axis-aligned host scope unchanged. Explicit invalid/missing anchors, unsupported typed or demolished apertures, and foreign/stale receipts refuse. No added construction layers, frame, prices or engineering approval.

Actual scoped Node 22.16.0 execution (recovered #789 publish artifact 18089376328, SHA256 6a20c753f75bf7084de34a8a0a3e0cf7f918b91d065547b580edca3d8b1f91c7, outer and inner CRC, 10/10 publish checksums; selected original blobs matched current base). Direct Git DNS failed; not full-tree CI. New test passed 2/2; 6 rejection cases checked; 56 generated drawings (28 DXF, 28 SVG). Input interface receipts are explicitly synthetic and not replayed source CAD or real coordination execution. Actual finish calculation and drawing exporter executed, not mocks. No private input.

| case | host L m | width m | effective start m | net face delta m2 | candidate known CNY delta |
| --- | ---: | --- | --- | ---: | ---: |
| residential/end | 6 | 1 -> 1.5 | 3.75 -> 3.25 | -0.6 | -30 |
| office/ratio | 10 | 2 -> 3 | 3.2 -> 2.8 | -2 | -100 |

Explicit missing reveal price keeps full total unknown; no formal budget approval. Unrelated door patches and original inputs unchanged. Independent ezdxf 1.4.4 opened eight cut DXFs, verified 80 TA_GEOMETRY LINE endpoints in original metre coordinates by reversing paper transform, and mm drawing units. No external-client edit/save/print claimed.

Reproduce:
```sh
export TA_ANCHOR_DIR=$(mktemp -d)
node --test tests/interiors/window-anchor-replay.test.mjs
python - "$TA_ANCHOR_DIR" <<'PY'
import ezdxf, json, pathlib, sys
root=pathlib.Path(sys.argv[1]); count=0; lines=0
for d in root.glob('*/*'):
 idx=json.loads((d/'index.json').read_text())
 for s in idx['sheets'][-2:]:
  doc=ezdxf.readfile(d/(s['id']+'.dxf')); assert doc.units==4
  ref=s['sourceReferences'][0]; source=ref['sourceOrigin']; paper=ref['paperOriginMm']; factor=1000/ref['scale']
  ents=[e for e in doc.modelspace().query('LINE') if e.dxf.layer=='TA_GEOMETRY']; want=s['diagram']['lines']; assert len(ents)==len(want)
  for e,w in zip(ents,want):
   for v,key in [(e.dxf.start,'a'),(e.dxf.end,'b')]:
    assert all(abs((v[i]-paper[i])/factor+source[i]-w[key][i])<1e-7 for i in range(2))
  lines+=len(ents); count+=1
assert (count,lines)==(8,80)
print('DXF views',count,'LINEs',lines)
PY
```
The existing host-cut test imports the new test; exact full CI and native archive replay remain pending. No changed shared registration, no deployment, no target-client or real commission receiving, no signature. SCN-003/004/006/011 remain open.

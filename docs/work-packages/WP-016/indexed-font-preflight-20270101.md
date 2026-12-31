# Indexed DXF font preflight, 2027-01-01

Claim #54 comment 8260489276; exact main c712f7624004159c5838e67159aa6e01072af105; continuation #908 from 0262949da35d58a53cb009a6c8a35d3cf5817dd9. Prior exact PR run 52997534178 five required jobs successful, publication skipped. Main push 52997340144 successful; 53003809077 canceled separately. No specialist merge/deploy.

## Actual run

Artifact 18344323239 from successful main run, sourceRevision c712f7624004159c5838e67159aa6e01072af105, 10/10 outer publish checksums, 572/609 raw source hashes after unpack (not full git checkout); exact current Git blobs matched bim-drawings.js e165cba415acc87880ed4eebb956e7fd3bb891ed, building-project.js edbffbbba8bce6331c88f47537e9c2d96595d794, native-dwg.js c6a4b2a0eca0622312b92235432c6ae04113014d, native-dwg-normalize.js 3070fd8dd3b4db6aa51c5eb1ea0e0cdd258696f3, native-dwg-worker.js 2799a96c3948583ba829c9e5876370db8be16c08. Native git DNS exit 128. Node 22.16.0, ezdxf 1.4.4, FontTools 4.63.0. New script blob d035d7a24d843d1e1669ba4ffba1b8455265470c, 4979 bytes. Actual existing indexed exporter generates all returned sheets on two independent synthetic before/after projects. This slice reads DXF TEXT only (LINE/TEXT modelspace, no paperspace); SVG font/rendering scope deferred rather than inferred. Original model and source archive preserved. No production font substitution.

| Fixture/revision | Returned sheets | TEXT entities | Old candidate failed sheets | Noto candidate failed sheets | Strict declared-font mismatch rejected sheets |
|---|---:|---:|---:|---:|---:|
| Residential 1 | 5 | 40 | 3 | 0 | 5 |
| Residential 2 | 5 | 40 | 3 | 0 | 5 |
| Office 1 | 6 | 64 | 4 | 0 | 6 |
| Office 2 | 6 | 64 | 4 | 0 | 6 |

Old candidate gbsn00lp.ttf lacks U+00B2 and U+2212 across these indexed sheets. NotoSansCJK-Regular.ttc explicit SC face index 2 (SHA256 b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a) covers all observed non-whitespace TEXT codepoints, not a claim of CAD client compatibility. Candidate mode does not rewrite the DXF; strict mode rejects all unchanged legacy txt styles. Explicit bound font on separately edited residential-2 DXF copies: 5/5 pass coverage; adding U+1F600 to one TEXT on another copy rejects 1/5; missing mapping rejects 5/5; wrong expected archive SHA rejected. Source digest unchanged. Initial serial audit timed out after nine results; completed remaining residential-2 in parallel. Initial negative fixture failed because writing ZipInfo objects mutated offsets in the source handle; corrected to copy by filename, both bound and new-glyph tests ran. No production gates relaxed.

Archive SHA256 (local generated outputs, not persistent binary archive):
- residential-1 c9847c23ef2b58d455e514f16cb889c0402628b036781936f05b38a96e2593f4
- residential-2 9c8b3a16d86fc9b455be5ca7fe4ea77b3af69f839d025fe528f74b5c1d621642
- office-1 784e1058644c4b2a15b6fb21e9e889cafe5f2959dd8e9a1a97a796cfb244b47c
- office-2 e2d097a4d46ea48b6633a9a11ec02dcce37848ec29ef5bf1c851bf90935d5631

## Reproduce

From repository root save this temporary .mjs file and run with Node; it calls the existing exporter (dimensions in metres). ZIP each generated output directory with BIM-drawings-index.json at root. The temporary source is new synthetic validation input, not recovered historical source.

```js
import {createBuildingProject,normalizeBuildingProject} from './dist/core/building-project.js';
import {createBimDrawingSet} from './dist/core/bim-drawings.js';
import {mkdir,writeFile} from 'node:fs/promises';
for(const f of [{kind:'residential',name:'合成住宅',floorCount:1,width:28,depth:18},{kind:'office',name:'合成办公',floorCount:2,width:36,depth:24}]){
 const {kind,...options}=f,p=createBuildingProject(options);
 if(kind==='residential'){p.brief.use='residential';for(const room of p.spaces)if(room.kind==='office'){room.kind='residential';room.name='居住空间 '+room.id;}for(const item of p.program)if(item.kind==='office'){item.kind='residential';item.name='居住空间';}}
 const original=normalizeBuildingProject(p),snapshot=JSON.stringify(original),changed=structuredClone(original);changed.openings.find(o=>o.kind==='window').width*=.8;changed.revision++;
 for(const model of [original,normalizeBuildingProject(changed)]){const d=createBimDrawingSet(model,{allowEmptyViews:true});const dir='/tmp/ta-font/'+kind+'-'+model.revision;await mkdir(dir,{recursive:true});for(const f of d.files)await writeFile(dir+'/'+f.name,f.content);console.log(kind,model.revision,d.sheets.length,dir);}
 if(JSON.stringify(original)!==snapshot)throw Error('mutated source');
}
```

```sh
for d in /tmp/ta-font/*/; do d=${d%/}; (cd "$d" && zip -q -r "$d.zip" .); done
archive=/tmp/ta-font/residential-2.zip
sha=$(sha256sum "$archive" | cut -d' ' -f1)
python scripts/project-acceptance/audit-indexed-font-coverage.py "$archive" '' "$sha" --font STANDARD /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc 2 --candidate
# Repeat without --candidate: nonzero, declared font mismatch. Omit --font: nonzero.
# Repeat with gbsn00lp.ttf face 0: nonzero, glyph gaps.
# Repeat with wrong SHA: nonzero. For bound case, on a copy change STANDARD
# font field to NotoSansCJK-Regular.ttc in every indexed DXF, rezip and hash.
# Append U+1F600 to a TEXT on a separate bound copy: nonzero.
```

Input: indexed archive, directory prefix, expected immutable SHA256 from trusted upstream receipt, explicit local style/font file/face tuples; output JSON per sheet DXF digest, style, font digest, face, unique character count, missing codepoints and blockers. Exit 1 for incomplete glyph coverage or binding; malformed input raises. Candidate result cannot serve as issuance or client acceptance. Scope excludes SHX/bigfont, MTEXT, paper space, special CAD text escapes, complex shaping, clipping, glyph appearance, SVG paper layout and target client support for TTC. No font bytes included. The integration owner should register this preflight as a separate candidate diagnostic and bind actual accepted client font evidence to the issued archive; no automatic substitution. No new DWG conversion, native client edit/save/reopen/print, IFC, project receipt or formal approval in this run. No local full planning checks (release artifact not full checkout); exact new CI required. Four SCNs remain planned.

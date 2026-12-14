# WP-012 exact historical supply tee recovery, 2026-12-15

Work-Package: WP-012. Requirements REQ-016/032; Scenarios SCN-003/008. Refs #53 claim 7707242272, #264, #337, #341, #343, #346. Recovery fixed parent 0098dfc65de76bc9527c975db38ae3082b8af623; historical runtime base 29f95dd4417023807dab460df604aa178fed8b8e. Public synthetic geometry ONLY. Original TensorArchitect-WP012-supply-tee-port-receipt.zip, 324750 B, SHA256 b432b2145d816723c41f5b4dccaef200ea92e92c849366aa2cef2a91f00030bc. ZIP CRC and 77/77 declared SHA256 verified prior to replay; 34/34 frozen runtime JS blobs verified. No shared BIM mutation.

## Original authored source identities (paths relative to this repository; original archive adds source/)

- docs/work-packages/WP-012/supply-tee-port-receipt.py: 8777 bytes, git blob 5f060866bf5d7a5fa69e8da68c7747f65ad24063.
- docs/work-packages/WP-012/supply-tee-port-audit.py: 5596 bytes, git blob ee4170c4e5a91582cac824079ff9683018ff6a0d.
- docs/work-packages/WP-012/supply-tee-port-clearance.py: 1183 bytes, git blob e3376431e53c800b35b4f7d11d289d7063991811.
- tee-audit-first.log: original archive root, 910 bytes, git blob 1be5705c307882c252e4f67e317c313162232a5a; retained under this directory.
- All three source paths absent in fixed main by remote lookup. Shared full-air-loop-coordination-receipt.py original blob 35d27cf3c80af8341c14294d84b96fde4a764ebd; historical-source-receipt.json original blob a558d86178125b34e3e5e2ce1e0c73d0241f4548; already recovered, not duplicated.

## Dependency / isolated replay

Do not merge this recovery as an independently verified platform capability. Requires #343 exact head aa59629e58bced5f458a0bca9d1784f3afb99113 and #346 exact head 74d4ca017853127559dc84885106d6907fa5bbcd. Use their README procedures to reconstruct W (isolated historical runtime and supply-input). All four required original input hashes match the remote #346 recovered-output.sha256 exactly; no duplicated input files. At W, with C the checkout containing this batch, execute:

~~~sh
P="$C/docs/work-packages/WP-012"
D="$P/supply-tee-port-history"
cd "$W"
cp "$P"/supply-tee-port-*.py source/docs/work-packages/WP-012/
node source/docs/work-packages/WP-012/full-air-loop-coordination-replay.mjs supply-input
python source/docs/work-packages/WP-012/supply-tee-port-receipt.py supply-input tee-output
python source/docs/work-packages/WP-012/supply-tee-port-audit.py supply-input tee-output
python source/docs/work-packages/WP-012/supply-tee-port-clearance.py supply-input tee-output
sha256sum -c "$D/recovered-output.sha256"
~~~

Actual local archived replay 2026-12-15: Node 22.16.0, Python 3.13.5, numpy 2.3.5, scipy 1.17.0, ezdxf 1.4.4. All four original commands exited 0, with outputs written to a new directory rather than replacing original archive results. Seven structured output streams match archived bytes exactly; native CAD independent readback passed, DXF whole-file bytes not compared. 21 historical coupled solver keys identical; 37.3893330345033 L/s; tee material volume independent native readback 0.012496000000000609 m3, 420 triangles across four closed material boundaries, flow closure zero, 1837 checks including negative attempts, six actual tamper rejections (vertex, identity, CAD version and 3 source versions). First original audit failure (Vec3 slicing) retained unchanged. 96 gross tee/unchanged-MEP envelope pairs, zero overlap, but tee underside 2.0m fails 2.30m synthetic screen. InstallationApproved=false.

## Scope and failure isolation

Candidate only: explicit 600x400 mm sharp rectangular tee, 10 mm synthetic wall, three open air ports, 350 mm center-to-port, trimmed straight segments, previous equivalent Darcy/K allocations preserved. No qualified manufacturer loss curves, supports, insulation, welds, flanges, IFC, actual net clearance, new pressure solve, annual energy or budget. Only 2/22 synthetic spaces evaluated; actual engineering denominator unknown. No global clash or final construction acceptance. Negative DXFs not deliverables. Current main exact push 49340230588 verify was in progress during claim, 49342104199 cancelled. #346 initial CI failed because Evidence declaration omitted repo path; corrected metadata, head unchanged, replacement CI 49343240494 running. #343 dependent CI previously failed. No full current-main local regression, root registration, remote full replay, merge or deploy performed. Preserve gates; integration owner handles shared registration and acceptance.

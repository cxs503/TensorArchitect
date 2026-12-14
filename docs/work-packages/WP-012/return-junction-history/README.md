# WP-012 historical orthogonal return junction, paired fitting receipt recovery — 2026-12-15

Work-Package: WP-012; REQ-016/032; SCN-003/008. Refs #53 claim 7710687789, #264, #343, #346, #348. Public synthetic fixture only, never actual project data. Historical runtime base 29f95dd4417023807dab460df604aa178fed8b8e; recovery parent 1173486d097022aaecd9dd8a05f40ca2669b0c5a. Original TensorArchitect-WP012-return-junction-orthogonal-receipt.zip (1003274 B, SHA256 a2a565ea4fe214049d8d14c02c474de348e7da4f67b9dd69c86f63b6675049e7), ZIP CRC and 194/194 declared hashes verified against original archive bytes. All seven original authored source paths absent at fixed main. Transported four via exact line deltas against existing Git blobs, then verified full reconstructed original Git blob before committing; other three transferred unchanged. No shared code, model writeback, new physics or approval.

## Original authored file identities (paths relative to this repository; original archive adds source/ for seven scripts)

| File | Bytes | Git blob SHA1 |
| --- | ---: | --- |
| return-junction-orthogonal-audit.py | 5528 | 763bf368d2d9f141ef3ceec0e91aeb1a3bc2a09b |
| return-junction-orthogonal-rebind-supply.py | 8826 | c34fc389885511dc8f4e401453642c619b370552 |
| return-junction-orthogonal-receipt.mjs | 10134 | dcdc4ef7c9c0329273dd5bb30d6cf55b8076829e |
| return-junction-orthogonal-search.py | 2411 | bda242898f191589e6bf6a052363e37beb26837b |
| return-junction-orthogonal-tee-audit.py | 5970 | 0e14a598bf237d8ae2185564c262533a0255911d |
| return-junction-orthogonal-tee.py | 6984 | 03a1ceb2b2e10e8718f8caf314ab33dd877f0409 |
| return-junction-orthogonal-version-audit.py | 2276 | 41dad10782808dcd15238c6e9e1c0e2d603d5273 |
| return-junction-history/return-junction-first-search.py (original root) | 2100 | d564c3de4d793fbdc18229f976c68664e2c3c207 |
| return-junction-history/return-junction-audit-initial-failure.log (original root) | 861 | d868cbe858acfc8aabc9ef41f20497e7323926aa |
| return-junction-history/return-junction-audit-shadow-failure.log (original root) | 83 | b955732fd4009e76fabfeb3335d2af5ee328450b |
| return-junction-history/return-junction-version-audit.json (original root) | 1309 | 7be9e22cd6fc7118ada67a204f752ecd6a0d1ece |

Original seven script bytes total 42129; first rejected-search source 2100 additional bytes. Historical failed trial outputs remain in the original archive; the failing search is also recoverable via retained source. Delta source bases: supply-junction-history/supply-junction-audit.py 747d439643ebee32a8819d5a61bdbf76d62759bd; return-trunk-separation-receipt.mjs 08d78ca6d9ad175dbf54250e6489a2d7258b2f7f; supply-tee-port-receipt.py 5f060866bf5d7a5fa69e8da68c7747f65ad24063; supply-tee-port-audit.py ee4170c4e5a91582cac824079ff9683018ff6a0d. Each target is stored as full original source rather than a delta.

## Dependency and replay gate

Requires merged #343 and #346 historical isolated replay, then #348 accepted; #348 was still draft at exact head 77d56a7190c522e59d720601f8554dd700f7d02f when inspected. Six essential supply-input/output hashes match the #346 remote manifest; the previous supply tee receipt matches #348 manifest exactly. No duplicate large data. Recreate W using prior readmes (isolated runtime and exact supply-input/output plus tee-output); C denotes checkout with this batch and accepted dependencies. In W run the following; do not execute in a real project directory.

~~~sh
P="$C/docs/work-packages/WP-012"
D="$P/return-junction-history"
cd "$W"
cp "$P"/return-junction-orthogonal-* source/docs/work-packages/WP-012/
cp tee-output/tee-receipt.json return-junction-prior-supply-tee-receipt.json
# Negative first search in a separate directory; failure is required.
mkdir -p first-failure-replay
ln -s ../source first-failure-replay/source
ln -s ../supply-input first-failure-replay/supply-input
(cd first-failure-replay; if python "$D/return-junction-first-search.py"; then exit 1; fi; python -c 'import json; t=json.load(open("return-junction-trials.json")); assert len(t)==27 and all(x["hits"] for x in t)')
python source/docs/work-packages/WP-012/return-junction-orthogonal-search.py
node source/docs/work-packages/WP-012/return-junction-orthogonal-receipt.mjs .
cp supply-input/supply-coefficients.json return-junction-input/
python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py return-junction-input return-junction-output
python source/docs/work-packages/WP-012/return-junction-orthogonal-audit.py
python source/docs/work-packages/WP-012/return-junction-orthogonal-tee.py return-junction-input return-junction-return-tee
python source/docs/work-packages/WP-012/return-junction-orthogonal-tee-audit.py return-junction-input return-junction-return-tee
python source/docs/work-packages/WP-012/return-junction-orthogonal-rebind-supply.py return-junction-input return-junction-supply-tee
python source/docs/work-packages/WP-012/supply-tee-port-audit.py return-junction-input return-junction-supply-tee
python source/docs/work-packages/WP-012/supply-tee-port-clearance.py return-junction-input return-junction-supply-tee
python source/docs/work-packages/WP-012/return-junction-orthogonal-version-audit.py
sha256sum -c "$D/recovered-output.sha256"
~~~

Actual local archive replay on 2026-12-15, Node 22.16.0 and ezdxf 1.4.4: all ten original executable commands exited zero, historical 34/34 runtime JS blob identities checked. First search independently rerun in separate directory, exit 1, all 27 trials have overlap. Second search 162 trials, selected 8.0, length 21.8445545818 m, no gross overlap in changed objects. 185 independent numeric checks, max direct loop residual 2.220446049250313e-16, stale coefficient rejected. Return tee 660 native triangles, 2841 checks including negative attempts, 6 actual edit/version rejects; supply tee 420 triangles, 1837 checks, 6 rejects. Return tee native volume 0.01445600000000092 m3, supply 0.012496000000000609 m3, flow closure zero. Both current fitting receipts bound to same input; prior supply receipt rejected, six distinct candidate ports, old shaft request superseded and new request unapproved. 172/194 original archive hashes remain identical after replay; 22 regenerated DXFs differ in whole file bytes, all 10711 modelspace entity tag records compared equal with ezdxf TagCollector. The separate first-failure outputs were not substituted for successful outputs. 44 selected prerequisite and stable output hashes recorded. First original KeyError and erroneous variable-shadowed residual 0.7905739269766444 kept exactly; neither is passed validation.

## Installation refusal and remaining engineering gaps

24 connected-junction details, 19 gross-wall interactions, 34 low-envelope screens, 3 unapproved slab openings; no gross nonadjacent/cross-system overlaps in this synthetic candidate only. Return tee lower elevation 2.75 m and upper 3.30 m, assumed slab underside 3.35 m: only 50 mm before insulation, tolerances and support. Supply tee lower elevation 2.0 m fails 2.3 m synthetic screen. Existing shared cross-system extraction namespace defect not fixed. Logical graph unchanged, no adopted fitting, no qualified manufacturer data or actual net height/installation/IFC/whole-building energy and cost. 2/22 synthetic rooms evaluated, actual denominator unknown. No real scope accepted. Main exact push CI 49365262083 succeeded at recovery inspection; alternate 49366794310 cancelled. Native Git DNS128; no current-main local full regression, remote checkout full replay or root registration. Only owner may accept dependencies, register gates and merge after exact CI. No deployment or real-project access.

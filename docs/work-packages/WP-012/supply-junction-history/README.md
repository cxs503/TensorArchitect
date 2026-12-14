# WP-012 historical supply-junction recovery, 2026-12-15

Work-Package: WP-012. Requirements REQ-016/032; Scenarios SCN-003/008. Refs #53 claim 7705364118, #337, #341, #343, #264. Public synthetic evidence only. Original historical runtime base 29f95dd4417023807dab460df604aa178fed8b8e; recovery parent 70ac39265b3746151d78145c69e06e0b374055b5. Original archive TensorArchitect-WP012-supply-junction-receipt.zip (858158 bytes, SHA256 e5fcaea119967ffbd50bdd9c4ba9381bedf9cc74357bea2835ef30b8ca9061f5). ZIP CRC and all 151 declared SHA256 values verified BEFORE execution. No new physical kernel, shared edits or actual project data.

## Dependency and replay gate

Requires #343 exact head aa59629e58bced5f458a0bca9d1784f3afb99113 for the historical vertical-input reconstruction. Do not merge as standalone integration acceptance while that dependency is pending. All five required vertical-input files are byte-identical between the original supply and return archives and match the remote #343 recovered-output.sha256; they are not duplicated. Use the #343 README to recreate its isolated historical worktree and run its complete replay including checksum verification. The shared historical-source-receipt.json (blob a558d86178125b34e3e5e2ce1e0c73d0241f4548) and original coordination/replay scripts are reused unchanged. In that isolated directory W, with exact #343 dependencies already restored, run (C points to a checkout of this draft; do not execute against a live project):

~~~sh
P="$C/docs/work-packages/WP-012"
D="$P/supply-junction-history"
cd "$W"
cp "$P/supply-junction-receipt.mjs" source/docs/work-packages/WP-012/
cp "$D"/supply-junction-*.py .
python supply-junction-search.py
node source/docs/work-packages/WP-012/supply-junction-receipt.mjs . supply-input > supply-solver.log
python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py supply-input supply-output > supply-coord.log
python supply-junction-audit.py > supply-audit.log
node source/docs/work-packages/WP-012/full-air-loop-coordination-replay.mjs supply-input > supply-replay.log
node source/docs/work-packages/WP-012/supply-junction-receipt.mjs . supply-repeat > supply-repeat.log
python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py supply-repeat supply-repeat-output > supply-repeat-coord.log
python supply-junction-repeat-audit.py
sha256sum -c "$D/recovered-output.sha256"
~~~

Node v22.16.0, NumPy 2.3.5, SciPy 1.17.0, ezdxf 1.4.4. Actual archived local replay on 2026-12-15 exited zero for each original command. 140 search trials, 165 independent numerical checks, maximum direct loop residual 2.220446049250313e-16, 34 runtime JS blobs verified, 21 core fields identical. 20 structured outputs in each of first/repeat runs byte-identical to original; both copies compare 24 archived DXFs against regenerated modelspace tags, 12616 entities match. 126 of 151 original manifest hashes remain equal after execution; 24 regenerated DXFs differ in non-entity file bytes, and repeat-audit JSON differs only in dictionary serialization order (parsed equality checked). Original audit file order is not a deterministic contract. The historical failure log retains the original variable-shadowing TypeError; stale input geometry negative remains rejected. No full current-main tests or remote-checkout replay were executed. The root registration belongs to owner. Native Git ls-remote still exits 128 (DNS). Main exact CI 49313137654 failed and later same-head run 49327366243 cancelled; #343 exact run 49318678346 also failed Build and verify. Do not infer green or waive failures.

## Installation refusal and design boundary

Same synthetic four-path operating point, 37.389333 L/s; 2/22 synthetic rooms evaluated, other 20 unresolved, actual denominator unknown. Search changes common trunk and terminal positions only; selection [8,1.5,2.2,7], changed-objects overlap score zero, total relevant length 15.5918318727 m. Full coordination still reports 1 same-system nonadjacent overlap, 25 undeveloped junctions, 19 gross-wall intersections, 33 low-envelope screens and 3 unapproved slab openings. InstallationApproved=false, installed service null. Synthetic f=0.02 and declared K=0/0.6/0.3/0.3 are not tested manufacturer data. No IFC, actual net height, insulation, supports, maintenance, firestop, annual energy, budget or engineering approval. Negative DXFs are not deliverables. No actual project scope closed.

## Exact original authored files

| Original archive path | Bytes | Git blob SHA1 | SHA256 |
| --- | ---: | --- | --- |
| source/docs/work-packages/WP-012/supply-junction-receipt.mjs | 10262 | 620310bd007e6e6e82a7c27760da2e80fc1ddef4 | 6e736cfd80a220c8142b34ab935fc6b8fbcb49f620b76f24c8c47f6c842fb4c6 |
| supply-junction-search.py | 2105 | 816845e7376b1c53e746c4b029350212a93017b3 | 2879d011a9e3b2c4b965678fd5cfdc599f75b87a76abc2bc579b372e343a152c |
| supply-junction-audit.py | 4216 | 747d439643ebee32a8819d5a61bdbf76d62759bd | bf85ddc0e349a72e86f96371018851f3350d2ce055c5cac1f1cca0b762f7d093 |
| supply-junction-repeat-audit.py | 940 | 188a23bc4bf6bccbd1747c74b0c33c8b2d21462d | f7896161bba90b060aa2bb5ca0c365c460121ec9ae4c36bb52805aa31d9d7916 |
| supply-audit-initial-failure.log | 1000 | cf17ab92262ea2e0402d25a26acd62b5427ad532 | bc36694cfeb400332f075d2f21d075279b066a99c7557b4285c7ca3ad179db3b |

Original files retained unchanged. Recovered-output.sha256 records the exact original stable streams and expected outputs, not new measured performance. This README is a new recovery handoff, not an original report. Do not use candidate geometry as final design.

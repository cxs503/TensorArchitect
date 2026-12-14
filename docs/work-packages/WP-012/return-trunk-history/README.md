# WP-012 historical return-trunk separation recovery — 2026-12-14

Work-Package: WP-012. REQ-016/022/032; SCN-003/008. Refs #53 claim 7703506727, #337, #339, #341, #264. Public synthetic evidence only. This recovers the actual prior adapter, search and independent audit; no new physical solver and no production registration. Historical fixed kernel base 29f95dd4417023807dab460df604aa178fed8b8e; historical inspected main a1f5b91c3a94b8e4c1a8f7d5af6208bf7d8545a3; recovery parent 70ac39265b3746151d78145c69e06e0b374055b5.

Original archive TensorArchitect-WP012-return-trunk-separation-receipt.zip SHA256 152a94580028e36db1a3100b03fe65e32f8c07046beaade9287cde649ba7ea73: ZIP CRC and all 140 declared file digests verified locally before replay. All five original input streams exactly match the recovered full-air-loop-history/recovery-manifest.json on main (#341 merged at 5a1543f7aef4da32e6c7ce7903f115c4c9c90138). No duplicate fixture or shared runtime writes. The original coordination script and replay script already on main are respectively 35d27cf3c80af8341c14294d84b96fde4a764ebd and 197540e73cd6d70a9bcc0ba6849e6ec2f5cec599.

## Recover and replay

Run only in a fresh directory, using a checkout of this proposed change (C below). Node 22.16.0, Python 3, NumPy 2.3.5, SciPy 1.17.0, ezdxf 1.4.4 and xz; Git with the original history available. No installation or write to the current project. The archived scripts expect the original directory layout; reproduce it in an isolated worktree.

~~~sh
C="$PWD"
P="$C/docs/work-packages/WP-012"
H="$P/full-air-loop-history"
D="$P/return-trunk-history"
W="$C/../return-trunk-isolated"
mkdir "$W"
git worktree add --detach "$W/source" 29f95dd4417023807dab460df604aa178fed8b8e
node "$H/restore-fixtures.mjs" "$H" "$W/source" "$W/input"
mkdir -p "$W/source/docs/work-packages/WP-012"
cp "$P/return-trunk-separation-receipt.mjs" "$P/full-air-loop-coordination-receipt.py" "$P/full-air-loop-coordination-replay.mjs" "$W/source/docs/work-packages/WP-012/"
cp "$D/search.py" "$D/vertical.py" "$D/audit.py" "$D/historical-source-receipt.json" "$W/"
cd "$W"
python search.py > search.log
python vertical.py
node source/docs/work-packages/WP-012/return-trunk-separation-receipt.mjs . candidate.json candidate-input > solver.log
node source/docs/work-packages/WP-012/return-trunk-separation-receipt.mjs . vertical-candidate.json vertical-input > vertical-solver.log
python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py candidate-input candidate-output > coord.log
python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py vertical-input vertical-output > vertical-coord.log
python audit.py > audit.log
node source/docs/work-packages/WP-012/full-air-loop-coordination-replay.mjs vertical-input
sha256sum -c "$D/recovered-output.sha256"
cmp audit.log "$D/original-audit.log"
~~~

Acceptance: all commands exit zero, 38 original structured outputs and six historical execution logs byte-identical, plus exact candidates/search/audit records (digests in recovered-output.sha256); the independent audit checks 12 return pressure-loss rows, 34 archived runtime JS blob identities and vertical opening geometry. Existing historical restore checks 35 runtime files including vendor license. 21 joint solver core result fields agree. Actual archived original local replay completed on 2026-12-14; the commands above using a remote checkout have not yet been executed in CI. The build from current main has not passed: push 49313137654, verify step Build and verify failed and publish skipped. The integration owner owns that failure and root registration.

Search 270 combinations; selected diagonal junction [3.5, 5.8, 2.95] and terminal Y 4.8; affected nonadjacent overlap remains 1, length 21.57100716683278 m. Vertical variant adds three duct objects; explicit loss K=0 at split and 0.6 for two elbows are original synthetic assumptions, not qualified fittings. Both cases preserve fixed reference fan and recirculation; not equal service, not proven energy saving. Diagonal/vertical geometry cross-checks 3478/3775 pairs. Both installation statuses remain BLOCKED-INSTALLATION, all installation approval fields null/false. The two room capacities are synthetic calculations only; 20 of 22 spaces remain unresolved, real denominator unknown. Three slab openings are unapproved; gross wall geometry, fittings, clearance, firestop, insulation, supports and manufacturer data remain incomplete. No actual IFC, design or budget approval. Negative CAD edits are not deliverables; DXFs are editable gross-envelope coordination drawings. Both original solver logs end with "stale coefficient rejected", reproduced exactly. No prior thresholds changed.

## Original source identity (exact archived bytes)

| Original path relative to archive | Bytes | Git blob SHA1 | SHA256 |
| --- | ---: | --- | --- |
| source/docs/work-packages/WP-012/return-trunk-separation-receipt.mjs | 10109 | 08d78ca6d9ad175dbf54250e6489a2d7258b2f7f | 64b34ee5c4cfb966b19e1286c2b584d0e3d9fc95d006fda9a0c34f5c36382bc8 |
| search.py | 2075 | 0201a1a4cb0c85ba2ca3b3c65ebbaa0e9def8f25 | bed3a79c043ba79872d2477271df09ee8670e2aeb141a41ab552167da174c9fd |
| vertical.py | 463 | 75191c196086855ff2dea8c226696f71dac8289f | c4b51ce13ce4bb9a05dbee81ab86afe81f7e61f58cc9dd0b66a9e44ca348c0e0 |
| audit.py | 2723 | 00b91366a1890e11de8ada3d3e5334dab4bbd1b3 | bcf761c065fc3688fee708f3f1cdcbce725bb2a4cc6c3aa872cd8ed6317ee088 |
| historical-source-receipt.json | 3748 | a558d86178125b34e3e5e2ce1e0c73d0241f4548 | d86d85abb72c108b4aa95944c817531e4053ce86b4b8291ed31fb683f3203cea |
| audit.log | 285 | 7aa1ba1fc5ef51556314ed9452591be5f574dbd3 | c318c3392978fe482d761554cc538d7d292488c8e394804371dd3a7616352cdc |

Original archive remains read-only. The original input/model/calc and both prior coordination adapters are deduplicated by exact identity, not replaced by approximations. Replay results are not current-main production tests. No root test registration, merge, deployment or real project data.

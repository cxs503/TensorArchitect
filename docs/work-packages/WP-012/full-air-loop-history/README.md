# WP-012 full-air-loop historical source recovery (2026-12-14)

**Draft: partial remote recovery, NOT remote replay-closed, NOT installation or actual project acceptance.** Public synthetic CROSS-350 only. REQ-016/022/032; SCN-003/008. Claim #53 comment 7698045428. Source archive TensorArchitect-WP012-full-air-loop-coordination-receipt.zip SHA256 cc01f96b2b95611ed7bb232811024920783cee8dbd18c45baa25143bf558a427; historical base 29f95dd4417023807dab460df604aa178fed8b8e; recovery parent 82c68e5f532cc2447fa64bbf20d0050fd54c3dd0.

Original scripts at their WP paths are byte-for-byte unchanged (35d27cf3c80af8341c14294d84b96fde4a764ebd, 13832 bytes; 197540e73cd6d70a9bcc0ba6849e6ec2f5cec599, 869 bytes). Two small original input records and original coordination-receipt.json and stale-model-negative.log are retained. Runtime inventory identifies 34 JS blobs plus vendor license, not a current runtime overwrite.

Actual fresh local execution on the archived historical runtime and all original inputs: Node 22.16.0, Python with NumPy 2.3.5, SciPy 1.17.0, ezdxf 1.4.4. Both original commands exited 0; 21 core result keys identical, 3478 independent SAT/LP comparisons, 9 mutated native DXFs rejected; all five structured output files cmp identical (hashes in manifest). Prior stale model rejection log retained unchanged. Engineering outcome remains BLOCKED-INSTALLATION; two calculated rooms, 20 unresolved; no real denominator. Gross boxes do not subtract existing wall openings, not actual installation clearances or structural/fire approval.

For exact replay, extract original archive to isolated directory, verify SHA256SUMS, then from source directory run node docs/work-packages/WP-012/full-air-loop-coordination-replay.mjs ../input; from archive root run python source/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py input replay-new. Compare five data files listed in manifest. Do not substitute ten-room fixture or use current shared runtime in place of archived blobs.

Three large original fixture files are still missing remotely (their exact Git blob queries returned 404 before staging): input/calculation.json, input/input.json, input/model.json. They exist locally in the original recovered archive, not yet stored in this branch. Full remote execution, current integration and root registration are NOT complete. Keep draft and do not merge until owner accepts a fully reproducible transfer and exact current gate. No private files, shared contracts, deployment or publication changes.

## 2026-12-14 incremental fixture recovery

The original synthetic `input/model.json` is now retained losslessly as `model.json.xz` (3572 compressed bytes, Git blob `6fc2ba163913d2a43f32c6fe3b782339954bcae8`). The preceding three-missing-input statement is historical. Restore into a fresh isolated input directory with `xz -dc model.json.xz > input/model.json`, then check SHA256 `fe167f6f790a13b9c710f8da0545c27ca2cb12cf258f9fb961a531d0062bc539` and Git blob `5b5df949376b0e0fb8317d5faf2f389171ee9736` (61023 bytes). `input/input.json` and `input/calculation.json` remain missing from the branch. The draft remains incomplete; no current-runtime or installation acceptance. No changes to thresholds or shared source.

## 2026-12-14 final fixture transfer (historical replay only)

Both remaining original input streams are now represented losslessly by compact recoverable payloads. The statements above about missing input files are retained historical records, not current status. The two XZ payloads are 4036 and 2384 bytes, representing 391385 and 234273 original bytes respectively. The input recipe uses exact repeated JSON subtrees and references to the original model; the calculation extension preserves original extra diagrams, receipt and tables not emitted by the unmodified historical kernel. The restore script verifies all 35 historical runtime blobs before loading the solver and all five original file sizes, SHA256 and Git blob IDs before creating an output directory. This is not a new solver, not a substitute calculation and not an update to shared source.

From a checkout containing these files, with Node 22.16.0, xz, Git, Python (NumPy/SciPy/ezdxf as above), use a fresh isolated runtime worktree and output directories. Example from repository root (choose paths that do not exist):
```sh
H="$PWD/docs/work-packages/WP-012/full-air-loop-history"
R="$PWD/../historical-coordination-runtime"
I="$PWD/../historical-coordination-input"
O="$PWD/../historical-coordination-output"
git worktree add --detach "$R" 29f95dd4417023807dab460df604aa178fed8b8e
node "$H/restore-fixtures.mjs" "$H" "$R" "$I"
mkdir -p "$R/docs/work-packages/WP-012"
cp docs/work-packages/WP-012/full-air-loop-coordination-{replay.mjs,receipt.py} "$R/docs/work-packages/WP-012/"
(cd "$R" && node docs/work-packages/WP-012/full-air-loop-coordination-replay.mjs "$I")
python "$R/docs/work-packages/WP-012/full-air-loop-coordination-receipt.py" "$I" "$O"
```
Compare the five output file digests with recovery-manifest.json. Do not overwrite an existing input directory. Local original archived runtime replay passed, including exact original 625658 missing bytes, five original fixture comparisons, 21 core fields, five structured outputs and original installation rejection; remote exact historical tree contains all 35 inventory identities. Initial local inventory omitted the vendor license (34 vs 35); corrected by including the original license, already present remotely. A deliberately modified compressed recipe fails with exit 1 before output creation. The current main runtime, remote execution and CI registration are still not claimed verified. All 20 uncovered synthetic rooms and installation rejection remain; no actual engineering or release approval. Keep draft for owner review, no shared changes, no production write.

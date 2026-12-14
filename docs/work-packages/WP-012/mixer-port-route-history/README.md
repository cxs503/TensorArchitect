# WP-012 recovered mixer port route (public synthetic only)

Recovery claim #53 comment 7712177348; WP-012 REQ-016/022/032 SCN-003/008. Historical base e7198b11eb9734bc6df41fb95e2804e170ccecde; recovery parent 448642f4df7f7101e5e3895746c27d59a58d6c77. Original archive TensorArchitect-WP012-mixer-port-route-receipt.zip, 1185817 bytes, SHA256 f16c2d6816c6e4b6df3eb61c44740e0f71353195538602b90b632ddeaf4ffae7. CRC and 406 SHA256 entries verified before replay. The 4 original authored scripts were absent from fixed main; Git blob lookups 404 before recovery. Source bytes are unmodified; target path is docs/work-packages/WP-012/ plus filename. Original base paths had no authored delta committed; additions only.

| Original/target Git blob | Bytes | Source |
|---|---:|---|
| 648fd9da7887f267b2c2fb6fe284ffe9731b227b | 18728 | mixer-port-route-receipt.mjs |
| 695414bf2b4dc5e1763ea8d2149f35927e6fde8e | 12458 | mixer-port-route-receipt-audit.py |
| 250631bb814cc719cdda906527fb684cc84dbb57 | 6647 | mixer-port-route-receipt-geometry.py |
| 8919bee5facc78e1d68e3d516a7bee94517c1e5c | 2552 | mixer-port-route-receipt-summary.py |

Original failed logs in this directory (1224 and 1735 bytes respectively) Git blob ac1d38217c4cb08377a2eab8dd52d0fd822d713b and 92c31c496460799f6f635aaed77be699b4bdd87e. Earlier low bisection bound failed upstream return reference, subsequent full bisection interrupted. The original code uses fixed setpoints from completed cases. Do not treat logs as new run.

## Reproduction

From current PR checkout, use a separate temporary directory. Do not replace current runtime. Node 22.16.0, Python with numpy 2.3.5 / ezdxf 1.4.4 (actual local versions). All 34 JS blob IDs and earcut license match the historical base at remote; local archived runtime 34 IDs match. No external fixtures needed; the original adapter creates public synthetic geometry in code. Example commands (requires git repository with historical base available, bash, sha256sum, Python):

```bash
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
wp=docs/work-packages/WP-012
history="$repo/$wp/mixer-port-route-history"
work=$(mktemp -d)
mkdir -p "$work/source/$wp"
while read -r sha path; do
  mkdir -p "$work/source/$(dirname "$path")"
  git -C "$repo" show "e7198b11eb9734bc6df41fb95e2804e170ccecde:$path" > "$work/source/$path"
  test "$(git hash-object "$work/source/$path")" = "$sha"
done < "$history/runtime.gitblobs"
for f in mixer-port-route-receipt.mjs mixer-port-route-receipt-audit.py mixer-port-route-receipt-geometry.py mixer-port-route-receipt-summary.py; do
  cp "$repo/$wp/$f" "$work/source/$wp/$f"
done
cd "$work/source"
node "$wp/mixer-port-route-receipt.mjs" ../replay
for c in BASELINE CANDIDATE BAD-ORDER ROOM-OVERLOAD COIL-FAIL; do
  python "$wp/mixer-port-route-receipt-audit.py" "../replay/$c" > "../replay/$c/audit.log"
  python "$wp/mixer-port-route-receipt-geometry.py" "../replay/$c" > "../replay/$c/geometry.log"
done
python "$wp/mixer-port-route-receipt-summary.py" ../replay
cd ../replay
sha256sum -c "$history/recovered-output.sha256"
```

This command sequence is the recorded isolated replay plus a new historical runtime reconstruction step; full reconstruction from fresh remote checkout not executed locally (native Git DNS exit 128). Actual original archive replay all 12 commands exit zero (one Node, ten per-case audits, one summary); 341/361 outputs byte identical, 20 DXF differences but 1789 modelspace entity tag records identical across those files. 3442 independent numerical comparisons, max scaled error 3.463056926106683e-10; 120 original 2D native DXF sheets, 5 additional 3D straight-wall DXFs; 15 actual CAD edit negatives rejected. 21 selected reproduced output SHA256 entries recorded. Stale thermal inputs rejected by original program. No current-main regression or CI invocation of this isolated historical sequence claimed.

## Engineering boundary

Same total flow 37.986768 L/s; baseline/candidate OA dry-air fraction 57.3757%/50.8946%, pressure 0.894026/1.009856 Pa, cooling 2163.707/2084.606 W. Not equal ventilation service or energy saving. Candidate recirc-mixer 1 m and outdoor-mixer 3.1 m, four port normals 0°, margins 50 mm, 154 local gross-envelope comparisons no overlaps; same-length reordered route correctly rejected due to overlap. Minimum local envelope 2.1 m fails the 2.3 m synthetic screen. All 5 cases installation BLOCKED, installed service null; 2 changed connectors of six, 2 served rooms of 22 synthetic spaces, actual denominator unknown. No actual elbows, IFC, manufacturer data, professional acceptance, shared changes, production writes or deployment. Retain room-overload and zero-coil cases. Main exact push 49377597078 six jobs success at inspection; #350 draft, exact older head CI 49370184359 success; #348 merged. Full exact PR CI and integration owner review required.

# Native profile scope diagnostic — 2026-12-22

WP-007/015/016; REQ-003/004/006/028/029; SCN-002/003/006. Exact base 25385e68fc418cac3c3bccf009858fd11340fccd, #54 claim 7926508428. Independently follow the integration scope clarification while leaving validated #590 unchanged.

The existing direct modelspace metering review now emits additive `profileScopeDiagnostics`: source handle, owner, handle path, block nesting depth, original closed flag, layer, raw extrusion/elevation, OCS-to-WCS axes, origin in m and source scale. Native excluded/open outlines retain the reason and null area; they never enter the admitted geometric ring map. Strict nesting checks the actual polygon boundary intersections and interior, not just bounding boxes or annotated area. Two or more distinct contained single-label outlines indicate a possible aggregate/frame, not an approved plot or room. A single selected-label outline is only a candidate. Scope inspection has a 250,000 edge-check bound and marks incomplete nesting unresolved. Existing quantity, room identity and profile-difference admission gates are unchanged; downstream integration owns any stricter semantic binding to identified room boundaries. Nested block paths continue to use existing separate INSERT diagnostics.

Local execution: the exact new helper (5175 ASCII bytes, SHA256 7b805aa2464ba9d1a012d5801922a057388abc5bc9c9a3f076ae9c2b0a72601e), using the existing segment-intersection predicate, was exercised on an actual public synthetic ezdxf source saved and reopened. 53/53 assertions passed: six closed rings and one open outline on one measurement layer; distinct enclosing-frame evidence, candidate room outline, original native owner, mirrored OCS coordinate replay, open rejection, concave re-entry, boundary contact, all six strict-containment sets independently compared against Shapely, original bytes unchanged. This was a direct helper execution with independently reconstructed ring records, not a complete existing metering script run. Native git DNS unavailable. Added complete native review regression, including actual source pin and explicit selection rejection, pending exact full CI.

```sh
python -m unittest discover -s tests/project-acceptance -p test_dxf_native_profile_scope.py -v
```

No real project data, native DWG/target-client receiving, room/quantity approval, shared registration, merge or deployment.

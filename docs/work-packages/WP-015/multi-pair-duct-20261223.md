# Selected same-level native room pairs: duct coordination candidate (2026-12-23)
WP-015/018; REQ-021/023/024/027/028/029; SCN-003/004/008. Claim #54 comment 7967463086. Exact main parent 72182eceed6e1fd1dbe6a4391755eea0d793e6fa.

The prior receiver used one-pair-per-level measurement even though reviewed native CAD finish delivery supports independent same-level pairs. It now uses the existing independent-pair validation (including opposite-face and opening coverage), groups results once per selected level, checks every measured room against all declared live horizontal rectangular duct segments on that level, and sums the known finish subtotal once. A complete level finish amount requires all pair totals; a complete coordinated amount additionally requires all selected room scopes clear. No new shared interface or duct pricing.

Input remains {project,finishOptions,routes}; normalized project, expected revision and SHA256, explicit selected pair/space/opening IDs, currency and sourced finish selections, segment geometry in metres, wrappingM and requiredClearanceM with explicit sources. Existing output levels[].rooms/checks, uncoveredServiceIds, finishOnlyTotal, coordinatedSelectedFinishTotal, knownSubtotal and version hashes remain. Scope excludes fittings, non-rectangular/sloped routes, cross-level services and approval. Missing route blocks level clearance; missing price does not invent a price or mark geometry obstructed.

Reproduce from repository root:
- node --test --test-name-pattern='native mixed cross-pair' tests/interiors/reviewed-floor-finish-handoff.test.mjs
- node --test tests/mep-layout/authored-finish-duct-coordination.test.mjs
- npm run plan:check
- npm run plan:render -- --check

Existing two native synthetic fixture configurations (depth 4 and 5 m; window revisions .8 to 1.4 and inverse) now include explicit duct in second room pair, 0.4 x 0.2 m, wrapping .02 m, clearance .03 m, elevation 3.05 vs 2.4 m local. Test assertions: four distinct selected rooms, one level, finish subtotal unchanged by duct height, only target room bare conflict, missing route refusal of complete coordination, missing ceiling price retained as known subtotal, source revision mismatch rejected, IFC internal round-trip and input immutability. Existing one-pair-per-level compatibility regression unchanged. Results emitted to TAP console. No standalone file generated in this environment.

Independent Python Decimal calculation actually executed: at z=3.05, bare lower face gaps relative to finished 2.5 m / target 2.45 m are +.45/+ .50 m; after wrapping and required clearance +.40/+.45 m. At z=2.4 they are -.20/-.15 m bare; -.25/-.20 m after allowance. Window revision independent delta formula -2*1.1*deltaWidth*10 + .4*deltaWidth*30 gives -6/+6 CNY respectively. Missing ceiling rate removes 800/1000 CNY from known amounts. Synthetic values, not real engineering prices or regulation.

Actual source/test modified remotely and read back. Native Git DNS still fails in current environment; prior unsynced test bytes not accessible (new reconstruction, not recovered source). Local production, before/after test execution, plan checks and exact CI not yet run at authoring time. Candidate only; wait for exact CI and integration owner. No actual project inputs or approval, no workbench registration, no merge or deployment. No new independent tool.

## Erratum — 2026-12-23

Exact head fbc55130484f85f52f385ce5063fad5468ae2823 CI run 51168618456: release-staging-policy, independent-engineering and blender-bridge passed; platform-plan failed because REQ-028 and REQ-029 are not owned by WP-015/018, verify skipped. Correct declarations to REQ-021/023/024; REQ-027 is not claimed as a new drawing deliverable. SCN-003/004/008 unchanged. This is a metadata correction, not a change of engineering acceptance or gate. Main advanced to 313fe6e71e2c82fac4e2105190a5ac0357af3e9f with four disjoint HVAC paths. Native Git still cannot resolve github.com. Production tests remain unverified until exact CI runs. Claim 7969400933; no real project data, shared changes, merge to main or deployment.

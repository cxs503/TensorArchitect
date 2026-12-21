# Current room-derived file receiving — 2026-12-22

WP-015/016; REQ-021/023/029; SCN-003/006/009; #54 claim 7921847320. Exact base 859eea86a2628fb50563aadddffcb0869311b2fd. Prior exact main run 50852359698 completed successfully. Existing receiving checks pinned ZIP/inventory, editable workspace, request, index and structural/mechanical receipts, but checked presence only for derived equipment CSV and plan/system SVG. A freshly repacked archive is not a replay of those files.

New strict `buildReplayedWindowFinishDelivery(input, archives)` calls the existing receiver and actual `buildRoomOpeningDelivery({...request.mechanical,project})` using the already independently pinned request, project and selected room index for both revisions. It checks association, exact selected room order, MIME, inventory and content equality of the mechanical JSON, equipment CSV and each selected room's two review sheets. Its binding records the replayed output names, exact UTF-8 byte lengths and SHA-256; existing independent native/profile, source, approval and budget gates remain unchanged. The existing `buildWindowFinishDelivery` remains a candidate-only calculation interface with explicit `derivedFiles.state = not-replayed`; it must not count as verified coordinated receiving. No shared producer/registry edits. Integration must adopt the strict entry where coordinated archive receiving is required.

Direct actual source checks in isolated V8: current main HVAC producer blob e081650c8ab910b3a1170f60c062182850979f28, extracted its unmodified SVG renderer and CSV generation statement (and exact shared CSV/HTML functions), then executed the exact proposed comparator on independent synthetic rendering rows, not a full mechanical calculation or native replay. The old presence gate was executed directly, not a complete old archive invocation. Results:

| Case | Old presence gate | New exact comparator |
| --- | --- | --- |
| current producer-rendered files | accept | accept |
| stale equipment.csv | accept | reject |
| changed body with current stamps equipment.csv | accept | reject |
| stale room-1/plan.svg | accept | reject |
| changed body with current stamps room-1/plan.svg | accept | reject |
| stale room-1/system.svg | accept | reject |
| changed body with current stamps room-1/system.svg | accept | reject |
| changed mechanical calculation body | accept | reject |
| wrong MIME | accept | reject |
| missing sheet | reject | reject |
| extra room sheet | accept | reject |

11/11 expectations met. Both modified JavaScript bodies parsed in isolated V8 (static import/export syntax removed for parsing); full Node and native CAD pipeline not run in this environment because native Git lookup failed DNS (exit 128). Existing actual native replay runner now uses strict entry, independently validates four replayed output hashes in Python ZIP receiving, and tries six stale/tampered file substitutions with recomputed manifest and actual ZIP writer; those end-to-end tests are pending exact CI, not claimed passed. Original archives unchanged by intent and regression assertion. Reproduce `python -m unittest discover -s tests/project-acceptance -p test_dxf_window_finish_native_replay.py` and full CI, including existing Node regressions and planning checks. Review SVGs are not DWG, installed equipment design, full-building or professional approval. Synthetic public-only; no merge/deploy, no private inputs.

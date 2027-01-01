# Measured finish-plan boundary dimensions — 2027-01-02

WP-015 / WP-016; REQ-021 / REQ-027 / REQ-029; SCN-003 / SCN-004 / SCN-006. Claim #54 comment 8288701711. Main baseline 3995c781c84f076dc7e8abb6ac305853bacd1878. Existing #935 untouched.

## Scope and interface

Existing buildFinishHorizontalDrawings(result,schedule) now draws measured outer room edges with editable DXF LINE/TEXT entities on TA_TABLE, including each dimension's two witness lines, dimension line and numeric millimetre label. The index plans[].dimensions binds spaceId, scheduleRowIndex, edgeIndex, two world XYZ endpoints in metres, lengthMm and entity ordinals. Existing geometry ordinals are preserved; no invented source geometry, prices or finish construction. Annotation layout requires review; not associative DIMENSION entities, paper space, DWG, client acceptance or professional approval. Existing exact-file replay rejects altered issued bytes; no new shared registration or UI changes.

## Actual validation

Node 22.16.0, Python ezdxf 1.4.4. Recovered artifact 18414658128 from #935 CI 53156375973: outer SHA256 ab9d038f2f10cb552a2456220c06aad2a65ea4cc9590e4becf241eac7fe30f1a, all ten publish checksums and inner asset/source/vendor CRCs validated. Source archive is the earlier CI merge tree; claimed source, test and DXF exporter original blobs matched exact current main (1e4855c57d4429fbd8452a4de33d38eea0f9b49c, a5abfae60fb28b00dff465c0ea990c3c41dbdbe3, 9c5fe18ef18f1bddd875b49d781c80e2d3adbabf). Native Git DNS unavailable; not a full current-main checkout.

Command: node --test --test-name-pattern='reviewed finish revision on floor' tests/interiors/reviewed-floor-finish-handoff.test.mjs

Initial dependency failure missing earcut.js resolved by restoring verified vendor archive. With new tests and old exporter, 0/2 passed (dimensions undefined). After exporter change 2/2 passed in 25.911 s. Two distinct synthetic size configurations, original/revised source DXF -> reviewed BIM -> floor/ceiling files, each two selected rooms. Eight actual DXFs independently opened, 64 edge dimensions checked against known source fixture widths/depths, entity types/positions/lengths/text and mm units; each edited by 1 mm, saved, reopened and audited. Not a target graphical CAD client test.

- Depth 4 -> 5 m: selected subtotal 3691.60 -> 4515.60 CNY; missing ceiling rate known subtotal 3515.60, total null.
- Depth 4.5 -> 5.5 m: selected subtotal 4137.60 -> 4965.60 CNY; missing ceiling rate known subtotal 3865.60, total null.
- Missing price leaves dimensions unchanged. Other floor source objects unchanged; stale model, missing previous receipt, altered map rejected; original source hashes unchanged. Synthetic prices only; whole-project budget remains null.

npm run plan:check and npm run plan:render -- --check passed on recovered source, not full current-main CI. Additional two-window revision regression command timed out after 180 s, no subtest result available; unchanged-dimension and stale DXF replay assertions in that expanded case remain unconfirmed locally. Retain exact full CI and no threshold changes.

Modified code/test blobs 603cef489ae586207d08b4c3df5fce81d3912716 / 8ef7d823377ffbd7a504cd656fc1df65224dca30 (8250 / 61464 bytes). Root CI, complete drawing families, target CAD/DWG edit and print, actual project and formal acceptance remain open. No private project material; no merge or deployment.

# Frozen-stage IFC slab / budget independent readback (2026-12-29)

Integration claim #717 comment 8160888990. Base main 085147b1853c696c55d846e0931ebd363b45d2a8 (merged #786 exact PR CI 52354846316: five necessary jobs success). No product/runtime contract changes; only this restricted receiving tool and evidence. WP-006/016, REQ-027/029, SCN-003/006 candidate evidence.

Actual Python 3.13, standard library Decimal and ZIP/STEP text parsing, no mock. Read two already issued synthetic stage archives produced by #786 regression at ba4c1cc6b9aad7315257958a25fa5d50d42f3a5a, not newly generated whole-project results. Their earlier technical receipt supplied independent expected archive SHA256. Script SHA256 726bbfe04f62d18939ac480b08d2d942e212f5a9b163ff182626a4fafcaa2e5a; exact Git blob 54e142d94a0d0f79b141ee8026780a015a45cdb3. Test command for each original issued stage ZIP (explicit selected native object ID and issued receipt SHA):

    python scripts/project-acceptance/check-stage-slab-ifc.py residence.zip --slab-id slab --expected-sha256 c145fa5e007e67c9a0cf81cef916eed07cbfcfbf42a09700e98d2c62434774f1
    python scripts/project-acceptance/check-stage-slab-ifc.py office.zip --slab-id slab --expected-sha256 cbaadde498e7b76b5a19b0c34c147c8080d3d77d5ab4057f77a12336cbb3acfd

Results (both revision 2; all quantities are raw selected native slab geometry, not finish area or approved engineering quantities):

| Synthetic case | World origin m | Hole m2 | Net m2 | Net m3 / mapped budget base quantity | Absolute area difference m2 | Manifest payloads |
|---|---|---|---|---|---|---|
| Residence | 12,12,0.8 | 0.070 | 47.930 | 9.5860 / 9.586 | 3.6e-16 | 89 |
| Office | 12,12,2.5 | 0.1196 | 47.8804 | 11.970100 / 11.9701 | 1.036e-15 | 95 |

Both archives CRC and all 184 payload byte counts/SHA256 matched; self-manifest covered by external archive pin. STEP tag explicitly matches native object rather than derived storey slab. Restricted swept-solid profile/voids, local placement chain, units, extrusion depth, independent shoelace area and volume agree with native project and mapped budget row. Unknown unit price remains unknown; no total invented. Four negative probes per case: move one native hole vertex 0.01 m, increase thickness 0.01 m, remove hole, wrong archive SHA (all zeros). First three call audit with modified deep-copy native model and unchanged IFC; last calls receive with unchanged ZIP and wrong SHA. All eight rejected; original issued ZIP hashes unchanged.

Limitations: emitted one-entity-per-line IFC4 subset, unrotated placements and vertical polygon extrusions with voids only; not a generic IFC parser/schema validator, geometric kernel, exact solid Boolean validation, client open/edit/save/print, actual full project technical review or professional signoff. No private project input. All four target scenarios remain planned. No new UI action, structural calculation or deployment in this probe. Use the existing workbench-issued ZIP, not a parallel model store. Subsequent integration should bind verified finish basis and user-reviewed model change to direct workbench interaction.

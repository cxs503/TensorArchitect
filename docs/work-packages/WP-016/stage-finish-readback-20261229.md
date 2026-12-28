# Frozen stage mapped finish independent receiving (2026-12-29)

Refs #717 integration claims 8162424799 / 8162495473; base 238b6041e6812d7758686e6ddcfc28db8022f5a0, merged #788 exact CI 52363268348 five required jobs passed. WP-006/016, REQ-027/029, SCN-003/006 candidate evidence only. Reuse the actual #786 issued synthetic stage archives and existing #788 archive/IFC/slab budget readback; no new producer, workspace or runtime contract.

Read resolved input, native project, production report, execution receipt and actual quantity/material CSV. Independently reconstruct explicit room outer rectangle, mapped host slab hole and coplanar face, check patches remain inside room, exclude the void, do not overlap in positive area beyond 1e-8 m2, and sum to net area. Recompute quantities, explicit price amounts, separate face and material totals and missing-price nulls. No fabricated rate, no combining alternative face/material pricing. CLI accepts explicit task, host, hole index, room, surface and exclusion IDs. Restricted to one rectangular room and one mapped rectangular exclusion in metre/CNY stage. Unsupported scope rejected; not a general geometry or budget validator.

Actual Python 3.13 + ezdxf 1.4.4, two previous issued stage archives; code blobs eeb131eefc33a4fefe0f89aff698bcf95842426f (audit) and 162b8cdc9d9413fafdfda65e84395b195c45265f (probe runner). Actual commands (from scripts/project-acceptance with original ZIPs and separate output directories):

    python test-stage-finish-readback.py residence.zip c145fa5e007e67c9a0cf81cef916eed07cbfcfbf42a09700e98d2c62434774f1 finish-review slab target-room floor mapped-hole cad-edits/residence 0
    python test-stage-finish-readback.py office.zip cbaadde498e7b76b5a19b0c34c147c8080d3d77d5ab4057f77a12336cbb3acfd finish-review slab target-room ceiling mapped-hole cad-edits/office 0

| Fixture | Changed face | Net area m2 | Deduction m2 | Face amount CNY | Unchanged opposite face m2 | CAD sheets / entities |
|---|---|---:|---:|---:|---:|---:|
| Residence-labelled, 2 levels | floor | 15.93 | 0.0700 | 1274.4 | 16 | 5 / 249 |
| Office-labelled, 3 levels | ceiling | 29.8804 | 0.1196 | null | 30 | 5 / 247 |

Both fixture briefs use the office template: different sizes/face planes, not independently validated residential-use design. Residence face subtotal 2234.4 CNY, floor layer installed 0.3186 m3 and procurement 0.35046 m3 with 350.46 CNY; office face subtotal 1800 CNY but selected face total null, ceiling layer installed 0.448206 m3, procurement/amount null. Office floor installed 0.6 m3, procurement 0.66 m3, amount 660 CNY. Both material total null. No whole-project budget.

Actual 14/14 deep-copy negatives rejected: wrong model revision, moved hole, removed/duplicate patch, changed quantity CSV, changed material CSV, zero substituted for unknown price, seven each. Both originals remain at issued SHA. In independent ezdxf, all 10 actual interior DXF sheets read/audit, selected LINE endpoint +1 mm, save/reopen, restore/save/reopen; 496 LINE/TEXT signature comparisons (type/layer/geometry or text/insertion/height) match originals, zero audit errors. Not a font/printing or target CAD/BIM client acceptance, no authentic signoff.

No runtime UI change, no private project, no real construction approval or deployment. Local Git DNS unavailable; full plan and CI not locally run; exact PR CI required. Four scenarios remain planned. Next integrate reviewed finish basis directly into the existing workbench rebind operation rather than another standalone drawing producer.

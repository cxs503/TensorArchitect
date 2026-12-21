# Window finish native review sheets — 2026-12-22

Fixed base 14ea2896dd37715d6c708d73279452b7960113b6; WP-015/016 REQ-021/023/027/029 SCN-003/006/009. Strict receiver uses existing finish patches and A3 production writer, retaining the exact source, model, coordination and input digest. Each revision produces one host elevation and one unfolded rectangle per actual selected-window reveal patch, in DXF and SVG plus a source-coordinate index. No fictitious joints, material, price, wall thickness or approval. The index preserves wall-local axes, world origin, level datum and each reveal's world vertices. This is a candidate substrate drawing only, not full construction documentation, native DWG, IFC or target-client printing. The legacy non-replayed entry is unchanged.

Direct isolated V8 execution of actual base wall finish kernel, base production drawing writer and new adapter with JSON-only runtime polyfills: 20/20 assertions passed (both revisions, actual DXF group codes/line positions, reversed wall, nonzero building origin/level, analytical reveal area and foreign revision rejection). The test is not native CAD receiving. The existing native Python end-to-end test now verifies generated DXFs with ezdxf, independent source-to-paper mapping and opening width, edits/saves/reopens a separate drawing, and confirms original bytes unchanged. Full native regression and exact CI have not run locally; native Git DNS failed. Run:

```sh
python -m unittest discover -s tests/project-acceptance -p test_dxf_window_finish_native_replay.py
```

Integration owns the strict receiver selection, production registration and real-project review. No shared interface registration, merge, deployment or private data. Prior missing source ZIP not recovered. No acceptance of the whole building or any private engineering item.

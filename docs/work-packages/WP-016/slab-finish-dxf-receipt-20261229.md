# Slab opening → finish DXF receiving probe, 2026-12-29

Claim #54 comment 8159600248. Fixed main c8ebab1fd8cc1af59428228a467b68bbf94f0036, existing draft #786 head ba4c1cc6b9aad7315257958a25fa5d50d42f3a5a. Integration owner's registration and rebind tests preserved; no runtime or shared path changes.

Recovered published archive 18069329979, source 66154dd58a6f57e02ef1c0d5df1f23c39f26579d, SHA256 65a0704fc795e1c679ec91e49be3a18a7d686fef774cc2b6e96ba1d83aeb4a6a; both ZIP CRCs and 10 published hashes verified. Eleven selected direct dependencies match exact #786 head; production slab-opening-finish.js reconstructed byte for byte and blob b4af3e9b28cd66b288f2d30779cabd63400b348d matched. Not a full source tree or planning gate run; native Git DNS failed.

Actual Node 22.16.0, ezdxf 1.4.4. Reproduce from repository root in a fresh output directory:

    export TA_RECEIPT_DIR="$(mktemp -d)"
    node --test scripts/project-acceptance/test-slab-finish-dxf-receipt.mjs
    python scripts/project-acceptance/check-slab-finish-dxf-receipt.py "$TA_RECEIPT_DIR"

Inputs: actual existing reviseSlabOpeningFinish API; metres, world XY and explicit layer/face mapping, independently pinned model and finish basis. New independent synthetic residence (3 floors, L02, world origin 13.375/17.625 m) floor at 4.6 m, net area 17.96 to 17.93 m2; office (4 floors, L03, origin 19.125/11.375 m) ceiling at 9.7 m, net area 32.9324 to 32.8804 m2. Original model unchanged. Four stale revision/wrong elevation probes rejected. Actual 2/2 Node tests, 648.475 ms overall; 40 real files plus four expected.json records written. Actual ezdxf: 20/20 DXF open, native TEXT edit in separate copy, save, reopen; all original hashes unchanged. 12 actual measured views, 56 geometric line segments inverse-scaled using DXF source-control text to compare to produced geometry, four independently specified hole size checks and four explicit elevation checks. UTF-8 CJK text and declared mm units verified in DXF; installed fonts, rendering/printing, native geometry editing, DWG, IFC and the agreed receiving client NOT tested. First independent readback passed per-file checks but failed a mistaken expected total (64 instead of 4*(8+4+2)=56); corrected count using explicit sheet topology, reran successfully. No tolerance relaxation. The face layout is paper-space-scaled geometry in model-space mm, not unscaled model geometry.

SCN-003/004 local synthetic production evidence, SCN-006 independent DXF programmatic receipt only; no new formal SCN-011 evidence. All four remain planned. No real project, approval, deployment or merge. Root registration of this optional two-runtime receipt probe, full tree gates, target client and actual project acceptance remain integration responsibilities.

# Native two-storey maintenance revision replay — 2026-12-31

WP-018/WP-016, #54 claim 8231797541. Dependent verification of #858 exact parent 4e7433dfcbb81013380e6eb908c9f566c0b3acca. No changes to production or shared registration. Separate dependent draft only to preserve the integration owner's in-progress exact-source CI on #858. Rebase/retarget against current main after #858 is accepted; do not merge before exact CI.

## Reproduce

Node 22.16.0, Python with ezdxf 1.4.4. From repository root:

    node scripts/project-acceptance/replay-maintenance-revision.mjs NEW_OUTPUT_DIRECTORY
    python scripts/project-acceptance/check-maintenance-revision.py NEW_OUTPUT_DIRECTORY

The output directory must not already exist for the first command. Native metric project/level/element IDs and revisions, geometry and explicit source/clearance conditions are inputs. Each case emits three model/check/hash JSON records, three IFC files, 18 actual DXFs, and separate edited DXF copies from the independent reader. The JSON contains the original file SHA256s. No customer data. These are differently sized synthetic office-template models (not a validated residential design).

## Actual local execution

Recovered published bundle artifact 18247907145, verified ZIP SHA256 1fdbd7bbed2322ef63be0fbbd88d98c956dc3efe696c6f83ad1f82e97d22969f and CRC; native Git DNS failed. Seven key source blobs matched exact #858 head: ceiling-maintenance-views d3a5fd3f3b1f2f214bf7accb43a3ee81e6f57887, rectangular-zone-clearance b7694fe2ce02f095204abb5ca263f0347221d878, production-drawings 9c5fe18ef18f1bddd875b49d781c80e2d3adbabf, building-project edbffbbba8bce6331c88f47537e9c2d96595d794, bim-model 9e9c4b343eab5e0cc828c7b304ded2ea504ccdfd, bim-exchange c8fe8a8d0dc4f9582c498ed279ddaf9b70c4fb91, production-data 5fba825144c8ab2e2b5d526144270a63a27b27ae. Not an exact full current-tree checkout.

Actual results (SI metres): compact 24x20 m, 3 m duct: bare signed SAT gap +0.30, 0, -0.05; office 28x18 m, 6 m duct: +0.25, 0, -0.05. Actual states clear-for-declared-envelope -> bare-boundary-review -> bare-envelope-conflict. The changed second-level route is lowered by 0.35/0.30 m respectively; the other level's actual check object and three DXF hashes remain identical in each of two revisions. Both original models immutable. Old model SHA and missing zone source rejected for both cases. Six internal IFC export/import equality checks passed. 36/36 actual DXFs audited, independent projected coordinates and status text verified, +25 mm centreline/point edit saved and reopened, original SHA256 unchanged. First trial 16x12 m was correctly refused by existing office layout capacity gate; selected a feasible 24x20 m sample without relaxing the gate. Initial Python layer oracle omitted TA_ prefix, then corrected to actual exported layers. Initial CLI port missed sys import, fixed and rerun. No production threshold changed.

Exact local tested script blobs 5da2b2f061b5df870fcb80cd1cbdb3f720f0df33 and b5d4042a06173f327867d50d79de2ad7cbe7f1f3. Direct model clearance kernel and projection helper, not the pinned workbench locator/receipt wrapper. IFC check is same-system roundtrip, not external BIM client. No quantity/budget recalculation, target CAD/BIM client, DWG, font rendering or printing, actual engineering project, sign-off, integration or deployment. SCN-003/004/006/011 remain planned. Exact CI and actual receiving are separate requirements.

# Stage object receipt · 2026-12-28 · WP-016

Claim #54 comment 8143648742; PR #768. Observed main c32bc07dd0881596eab6f7d4ec7e47a4944e4678; parent 6e1ea8c449aa7659b4272f815ce9fcb65f1e8244. REQ-027/029; SCN-003/004/006/011 remain planned. Additive receiver; integration owner retains shared registration.

## Scope and reproduction

Node 22.16.0. On a complete checkout, run:
```sh
node --test --test-name-pattern='住宅合成验证' scripts/project-acceptance/test-stage-object-receipt.mjs
node --test --test-name-pattern='办公合成验证' scripts/project-acceptance/test-stage-object-receipt.mjs
node scripts/project-acceptance/stage-object-receipt.mjs archive.zip current-pin.json receipt.json
```

The caller must provide projectId, modelSHA256, workspaceSHA256 and archiveSHA256 from independently retained current records; never derive trusted pins from the received archive. Existing stage receipt replays the register and file bytes first. Object IDs are native model IDs, geometry in metres, drawing metadata carries the existing sheet units. No inferred object geometry coverage: whole-model bindings and explicit task references are distinct; uncredited tasks and projections do not close families. Output JSON is a technical link receipt, not approval.

Actual generated archives before/after 10% window width and 0.5 m horizontal pipe end change in two separate instances of the public demo generator (two-storey and one-storey; labels do not establish independent residential/office design semantics). Uses constructed saved-record fixtures with actual baseline capture, production, archive, and receipt; not actual workbench persistence. In both: 33 families, 28 missing, 4 reference-only, 1 whole-model-input partial, 0 explicit-task credited families. 10 and 5 discipline reference sheets respectively. Uncredited service task has explicit object refs. Independent pump result SHA unchanged; original model unchanged. Four rejection assertions per case: old archive, old model pin, foreign project, absent workspace pin. Two-storey case passed (27.0s in combined invocation), one-storey case passed separately (13.7s). First 3-storey 32x20 attempt and subsequent 2-storey 32x20 attempt timed out after first case, not passed; changed final second fixture to one storey 28x18 to bound this check. No general geometry performance conclusion. No review record changes tested, no budget/structural/HVAC design closure, no target CAD/BIM client run. No private inputs.

Native git DNS failed. Restored release artifact 18030507293 of PR CI 52244258571; SHA256 a613f1f4868a20107191a8edebe37b4d4cf66413a3bd1c9a877915fe170f26c0; outer/inner CRC and ten publish checksums pass. Six key dependency blobs (drawing-register, stage-receipt, production-baseline, bim-model, design-production, project-intake-archive) match both observed main and PR parent. Not exact full checkout or full planning/CI; integration owner must run root gates and register this optional tool. No merge or deploy.

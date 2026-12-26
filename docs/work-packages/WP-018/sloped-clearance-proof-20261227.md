# WP-018: one-sided clearance proof for sloped straight circular pipes

Base: 9418fb260d8e17833f39b5f327b4313e21623427. REQ-021/024; SCN-003/004. Synthetic only.

The finite flat-ended cylinder with outer radius r is a subset of the capsule (axis segment Minkowski sum with closed ball of radius r). A strictly positive native capsule margin after wrapping and the explicitly supplied clearance is sufficient to clear the selected envelope. Negative/zero margin is NOT sufficient to classify a finite-cylinder collision; retain the nonhorizontal object in unreviewed. Horizontal results are unchanged. No access-path, fitting, structural obstacle, code or approval inference.

Input: existing selected pipe geometry start/end XYZ in m, diameter and wrapping in m, zone min/max XYZ and required clearance in m, sources and current project/locator pins. Output: existing round and mixed maintenance reports and receipt; positive nonhorizontal proof includes classificationMethod and null bareRelation/wrappedRelation (not evaluated). Integration owner should ensure consumers accept these nullable relations and retain replay/tool-version compatibility; no shared changes made.

Independent local numerical check (Python Decimal analytic and scipy.optimize.minimize_scalar): for two synthetic sizes (diameter 0.10/0.16 m, rising axis delta z 0.08/0.16 m), both axis XY endpoints inside the zone and lowest endpoint above its top, segment-box distance equals lowest endpoint height above zone. With wrapping 0.02 m and requested clearance 0.05 m, gaps 0.12/0.07/-0.02 m from bare radius produce margins +0.05/0/-0.09 m in both sizes, all six matched within 1e-12 m. Only positive case is clear. This is independent geometry arithmetic, not native module execution. The test extends the existing same two-level synthetic fixture; separate-use building is not verified.

Reproduce: node --test tests/mep-layout/authored-ceiling-round-maintenance.test.mjs; npm run plan:check; npm run plan:render -- --check. Native regression and exact full CI pending; Git clone DNS exit 128. No actual project or target CAD/BIM client acceptance. No deployment or approval.

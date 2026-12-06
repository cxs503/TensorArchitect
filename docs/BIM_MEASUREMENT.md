# Project quantity deductions and measured pricing

This feature computes **project-defined allocation of overlapping native solid volumes**. It leaves the canonical BIM geometric quantity takeoff unchanged. The allocation order is recorded with a rule ID, name, source, basis and confirmation flag. The default order is a software example; it does not implement a national, local or contractual measurement standard.

## Runtime API

The browser-safe entry point is `dist/core/bim-measurement.js`:

~~~js
const measurement = measureBimQuantities(project, {
  priority: ['foundation', 'column', 'beam', 'slab', 'wall'],
  objectPriority: [],
  rule: {
    id: 'PROJECT-CONTRACT-42',
    name: 'Agreed overlap allocation',
    source: 'Project contract appendix 42',
    basis: 'Retain foundation, column, beam, slab and wall volumes in this order.',
    confirmed: true
  }
});
const measuredCost = priceBimMeasurement(project, measurement);
~~~

`objectPriority` is an optional list of stable native object IDs. Listed objects precede category priority. Categories omitted from `priority` follow the listed categories in lexical order. Object ID breaks remaining ties, so reordering source arrays does not change allocation. Existing and new objects participate together; demolished objects, nonphysical spaces and assembly containers are excluded.

The returned measurement includes:

| Field | Meaning |
| --- | --- |
| `projectKey`, `projectRevision`, `projectId` | Source project identity and change detector |
| `reportKey` | Report content change detector; not a cryptographic authenticity signature |
| `rows[].rawVolume` | Original native net solid volume, after that object's explicit holes and hollow sections |
| `rows[].deductedVolume` | Additional overlap allocated to higher-priority native objects |
| `rows[].measuredNetVolume` | Original volume minus the allocation deduction |
| `rows[].status` | `measured`, `unsupported`, `blocked` or `excluded` |
| `rows[].diagnostics` | Unsupported geometry, unknown higher-priority geometry and exclusion reasons |
| `deductions[]` | Lower object, retained owner, both priority indices, marginal volume, before/after volume |
| `totals.knownMeasuredNetVolume` | Sum of measured rows only |
| `totals.measuredNetVolume` | Full native physical total; null if any physical row is unknown |
| `totals.complete` | Completeness within the declared native scope |
| `stats`, `limits`, `tolerance`, `scope` | Work performed, explicit limits, numerical tolerance and exclusions |

Volumes are in m³. `rawVolume` is not the gross enclosing volume. For example, the volume inside a pipe or a slab opening has already been excluded before this calculation.

## Geometry method

Supported native objects provide a partition into nonoverlapping convex polyhedral cells. Boxes, rotated boxes, polygon extrusions with concave boundaries and holes, solid or hollow rectangular sweeps, authored wall cells and other validated native planar cells use the same path.

For a lower-priority object, the algorithm starts with all its original cells. Each higher-priority object's original cells is subtracted sequentially from the **remaining** cells. A convex difference is constructed by clipping against each cutter face plane. Outside pieces are retained and the final intersection is discarded. Both halves of every cut share the computed intersection vertices. Every genuine split checks volume conservation. Each input partition's geometric volume must also agree with the canonical native quantity.

This process allocates each point of an overlap to the first object in the configured order. Three-way and larger joints therefore do not receive repeated pairwise deductions. As a small independently verified example, three 8 m³ solids have original total 24 m³ and retained total 16 m³. The third solid overlaps the first by 3 m³; only 1 additional m³ remains to be allocated to the second. Its deduction is 4 m³.

The calculation is a floating-point Boolean operation on the represented planar geometry. The default numerical distance tolerance is `1e-8 m`; accepted inputs allow `1e-10` through `1e-5 m`. It is not a contractual minimum opening size or minimum deductible volume. Numerical precision and the fidelity of modeled joints still apply.

### Explicit unsupported cases

Circular sweeps have analytic raw quantities but faceted display geometry. Their deduction result is `unsupported` with null measured volume; display facets are not treated as exact analytic cylinders. A lower-priority native object whose bounding box overlaps such a higher-priority object is conservatively `blocked`, also with null measured volume. This includes ambiguous cases where the supported object may lie inside the circular hollow section. The software does not manufacture an exact deduction or zero deduction from insufficient geometry.

External IFC references are excluded from this native measurement scope. `scope.externalReferenceModelCount` records their presence and `externalReferenceModelsIncluded` remains false. Imported mesh clashes, general curved-surface Booleans and per-material-layer deductions are separate capabilities.

The method does not infer steel connection allowances, reinforcement quantities, masonry opening thresholds, formwork rules, procurement waste or fabrication joints. Any such item requires an explicit additional rule and appropriate source geometry.

### Bounded computation

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| Native objects | 2,000 | 10,000 |
| Sweep broad-phase pair tests | 250,000 | 1,000,000 |
| Plane operations | 200,000 | 2,000,000 |
| Cumulative generated convex cells | 100,000 | 500,000 |
| Deduction evidence rows | 10,000 | 100,000 |

Limits can be lowered. Exceeding one throws `MeasurementLimitError`, with code `MEASUREMENT_LIMIT_EXCEEDED`, the limit name and work statistics. **No partial accepted report is returned.** Sparse models use a sweep along X before detailed clipping.

## Measured pricing

`priceBimMeasurement(project, report)` creates a separate lifecycle-shaped `{status, rows, totals, diagnostics}` result. It does not replace ordinary lifecycle pricing or geometric quantity takeoff.

The helper first verifies the exact project key and revision, report content change detector and raw native object volumes. A stale project throws `MEASUREMENT_STALE`. A modified or unsupported report throws `MEASUREMENT_REPORT_CHANGED`. Changes to project unit rates also require recalculation, since the project key includes the configured lifecycle items.

Only lifecycle cost items explicitly configured with `quantitySource: 'netVolume'` and unit `m3` or `m³` receive the measured volume. The rule must have `confirmed: true`. The helper uses the item's existing explicit quantity factor, unit rate, currency and selected objects. Currency totals remain separate. No currency conversion or implicit money rounding is performed.

An entire cost row remains unknown when it includes an unsupported, blocked, excluded or absent object; a composite object with multiple material layers; mixed material identities; a missing rate; an unconfirmed allocation rule; or an incompatible quantity source/unit. The code does not price only the known subset. A single-material row can span multiple categories if its explicit item selects them. If all selected objects have no material assignment, the explicit object-level rate remains the pricing basis; the helper does not infer a material identity.

An unknown cost row contains diagnostics. The returned `knownCost` remains a partial subtotal whenever `unpricedCount` is positive. A per-layer rate cannot be applied to a whole-object volume by proportional scaling, because a localized joint can intersect the layers unevenly.

## Verification and reproduction

Run:

~~~sh
node --test tests/bim-measurement.test.mjs
node scripts/validate-bim-measurement.mjs
~~~

The first command verifies triple-overlap accounting, priority changes, containment, touching faces, concave holes, hollow rectangular profiles, unknown circular quantities, exclusions, quotas, source immutability, stale/tampered pricing reports, mixed units/materials and layered-material pricing rejection.

The second command writes the source-hashed report `docs/bim-measurement-validation.json`. It also writes fixtures and explicit measured-pricing evidence under `artifacts/bim-measurement/`. Its independent Python reference:

- Reconstructs original IFC swept solids directly from project geometry fields, without using the JavaScript meshes or convex partitions.
- Executes actual `IfcBooleanResult` difference trees using IfcOpenShell's native OpenCASCADE geometry backend.
- Separately integrates Shapely polygon differences over all Z intervals for vertical solids.
- Checks each retained object's volume, aggregate volume, and each marginal owner deduction where the planar oracle applies.

The acceptance set contains **14 fixtures, 51 native OpenCASCADE object checks and 45 independent Shapely object checks**. Fixtures include a three-way joint, arbitrary Z rotation, concave profiles with a real void, a hollow rectangular duct, a tilted hollow rectangular beam joint, a large world offset, and eight reproducible rotated four-object cases. The oracle tolerance is `max(2e-7 m³, 2e-7 × reference volume)`. Exact measured error is recorded in the report.

The reference uses the documented [IfcOpenShell geometry processing API](https://docs.ifcopenshell.org/ifcopenshell-python/geometry_processing.html) and [native geometry backend API](https://docs.ifcopenshell.org/autoapi/ifcopenshell/geom/index.html). This acceptance establishes implemented software behavior for these cases; the output is not an approved contractual bill of quantities.

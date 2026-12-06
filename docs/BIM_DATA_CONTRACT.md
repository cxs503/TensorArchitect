# BIM v0.9 implementation contract

Canonical `tensorarchitect-building` uses metres and world Z up. Existing schemaVersion 1 stays unchanged. Explicit upgrade creates schemaVersion 2 with `bim.schemaVersion = 1`. All edits validate atomically. Native element geometry coordinates are **relative to its building XY and level elevation Z**. Rotation is degrees about +Z, box rotation around its lower southwest corner. Segment frame uses direction as local Z; reference = world Z unless parallel (abs(dot)>0.99), then world Y; local X = normalize(cross(reference,direction)), local Y = cross(direction,local X). Rectangle sections are centered on axis. No implicit quantity/price assumptions.

## Persisted BIM data

```
bim: {
 schemaVersion:1,
 materials:[{id,name,color:'#rrggbb',density:null|number,unitCost:null|number,carbonFactor:null|number,description:''}],
 types:[{id,name,category,materialId:null|string,description:'',classification:null|{system,code,name},properties:[]}],
 elements:[{id,name,category,levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'',classification:null,properties:[],geometry:{...}}],
 assignments:[{objectId,typeId:null,materialId:null,systemId:null,phase:'new',classification:null,properties:[]}],
 systems:[{id,name,discipline:'mechanical'|'electrical'|'plumbing',description:''}],
 issues:[{id,title,status:'open'|'in-progress'|'resolved'|'accepted',priority:'low'|'normal'|'high'|'critical',discipline:'coordination',assignedTo:'',description:'',elementIds:[],createdAt:ISO,modifiedAt:ISO,comments:[{id,author,text,createdAt:ISO}],viewpoint:null|{eye:[x,y,z],direction:[x,y,z],up:[x,y,z],scale:positiveNumber}}],
 suppressedDerivedIds:[],
 settings:{clashTolerance:0.001,clearance:0.05,currency:'CNY'}
}
```

Properties are `{set,name,type:'text'|'number'|'boolean',value,unit:''}`. Property key is set + name; instance overrides type. All authored IDs are stable, unique and at most 80 characters (assignments use objectId, one per base object). References to automatically derived stair/slab IDs allow up to 240 characters to preserve composed identifiers. Assignment references base walls, openings, spaces, derived slab IDs `slab-L01`, and stair parts returned by buildingMesh. BIM element metadata lives on the element itself. Type category must match object category. `phase` is new/existing/demolished. Density = kg/m³, unitCost = currency/m³, carbonFactor = kgCO₂e/kg; null means unknown, never zero.

Categories: wall,door,window,space,slab,roof,stair,column,beam,foundation,pipe,duct,cabletray,equipment,railing,furniture. Authored BIM geometry categories: column,beam,foundation,pipe,duct,cabletray,equipment,railing,furniture,slab,roof. Base walls/doors/windows/spaces remain hosted/base geometry. Suppressed derived slabs must exist and must not host a derived stair opening; use custom extrusion for replacements of other slabs/roofs. No silent cascading deletes.

Geometry:

```
{kind:'box',x,y,z,width,depth,height,rotation:0}
{kind:'extrusion',profile:[[x,y],...],holes:[[[x,y],...]],z,height}
{kind:'segment',start:[x,y,z],end:[x,y,z],section:'rectangle',width,height,wallThickness:0}
{kind:'segment',start:[x,y,z],end:[x,y,z],section:'circle',diameter,wallThickness:0}
```

Polygon rings omit repeated endpoint, simple and nonintersecting, holes strictly inside. Positive thickness, dimensions, length; hollow section thickness strictly below half min section dimension. Bounds must be finite and bounded; do not artificially restrict tall risers to one storey. Elements can extend beyond footprint (foundations, external services). Pipe/duct are physical geometry, no hydraulic/thermal/electrical simulation.

## Module API

`bim-schema.js` (root): `BIM_CATEGORIES` array `{id,label,discipline,ifcClass}`, `normalizeBimData(input,baseProject)`, `emptyBimData()`. No imports of building-project or building-io.

`bim-geometry.js` (geometry agent): no imports of project/IO/model, only pinned earcut vendor. `elementGeometry(element,project)` → `{vertices:[[x,y,z]],faces:[[indices]],parts:[{vertices,faces}],bounds:{min:[x,y,z],max:[x,y,z]},quantities:{length,area,grossVolume,netVolume,surfaceArea}}`; vertices world metres; convex parts have their own local indexed vertices/faces. `boxPart(points)` → convex part from 8 existing mesh vertices in existing box order. `geometryClashes(objects,{tolerance=0.001,clearance=0,maxPairs=250000,maxResults=2000})` → `{clashes:[{id,aId,bId,kind:'hard'|'clearance',distance,penetration,point:[x,y,z],method}],testedPairs,truncated,method}`; objects `{id,parts,bounds}`. Accurate convex SAT hard intersections, touching excluded; if clearance approximate explicitly mark method/candidate. `geometrySection(objects,{axis:'x'|'y'|'z',position})` → `[{id,segments:[[[x,y,z],[x,y,z]]]}]`. Include concave + holes + tilted/hollow segments and meaningful tests.

`bim-model.js` (root):
- `enableBimProject(input)` → normalized schema2 project; `createBimProject(options={})` unique project ID; `createBimDemoProject()` populated architecture/structure/MEP demonstrator.
- `applyBimCommands(project,commands,{expectedRevision,allowUnlock=false}={})` → normalized project rev+1. Command shape `{op:'add',collection:'elements'|'materials'|'types'|'systems'|'assignments'|'issues',value}`; update `{op:'update',collection,id,changes}`; remove `{op:'remove',collection,id}`; assignments ID is objectId. Special `{op:'settings',changes}` and `{op:'suppress',id, value:boolean}`. Base object edits use existing applyBuildingCommands.
- `listBimObjects(project)` → descriptors `{id,name,category,discipline,ifcClass,levelId,buildingId,source:'base'|'bim',typeId,materialId,systemId,phase,locked,description,classification,properties,geometry:null|authoredGeometry,bounds,quantities:{length,area,grossVolume,netVolume,surfaceArea},parts,faces:[{points:[[x,y,z]],fill,kind:'bim',id,meshKind,tone:1,alpha:1}]}`. Every physical part is measured; spaces excluded from physical clash. `getBimObject(project,id)` descriptor or null.
- `bimQuantities(project)` → `{rows:[{id,name,category,discipline,levelId,typeId,materialId,count:1,length,area,grossVolume,netVolume,surfaceArea,mass:null|number,cost:null|number,carbon:null|number}],totals:{count,netVolume,area,length,knownMass,knownCost,knownCarbon,unpricedCount,unknownMassCount,unknownCarbonCount},currency,assumptions:[]}`. No cross-category area double-count presented as legal floor area.
- `runBimChecks(project,options={})` → `{checks:[{id,code,title,status,message,objectIds}],clashes,summary:{hardClashes,clearanceCandidates,missingMaterials,openIssues,truncated},method}`.
- `createBimIssueFromClash(project,clash,options={})` → new project (stable deterministic duplicate protection); `compareBimProjects(before,after)` → `{added:[descriptors],removed:[descriptors],modified:[{id,name,fields:[]}],quantityDelta:{netVolume,knownCost},summary:{added,removed,modified}}`.
- `exportBimQuantitiesCSV(project)`; `exportBimScheduleCSV(project)`; `exportBimOBJ(project)` full model geometry.
- `createBimDelivery(project)` is exported from bim-exchange and returns `Promise<Uint8Array>` for the complete ZIP, including all model drawings and SHA-256 manifest.

`bim-exchange.js` (exchange agent): `exportBIMIFC(project,options)`; `importBIMIFC(text)` → `{project,diagnostics,validation}` controlled native roundtrip with independent actual IFC entity checks; `exportBIMBCF(project,options)` → Uint8Array; `importBIMBCF(bytes,project)` → `{issues,diagnostics}` (async permitted); `buildingIFCRegistry(project)` → `{objectId,ifcGuid,ifcClass,...}[]`. Existing exportBuildingIFC must enhance schema2, not silently drop BIM. Preserve v1 GUID algorithm. IFC metadata model importer must reject tampering/missing/changed actual geometry. User authored real properties/material data mapped to actual IFC entities, not just embedded JSON. Official BCF2.1 XSD pinned fixtures permitted.

Do not import bim-model from building-io, because model needs base buildingMesh. Low-level geometry/schema can be imported by both; metadata can be extracted directly/independent helper. All APIs synchronous except BCF ZIP DEFLATE import.

## Acceptance

Old suite stays green. Schema roundtrip preserves v1 unchanged, validates v2 references/lock/atomicity/limits, migrations and persistent sessions. Quantities tested analytically, openings/holes subtract actual geometry, clash SAT not only AABB. IFC independently parsed with IfcOpenShell schema + OCC including hollow/oblique/concave elements, Psets/types/materials/quantities. BCF validated with official2.1 XSD and imported back; relationship IDs match IFC. Browser workflow covers CRUD/model edits/property persistence, views/filters, clash→issue→resolved, quantities, named snapshot diff, export/import, responsive and keyboard operation. Any unsupported arbitrary external IFC is reported clearly.

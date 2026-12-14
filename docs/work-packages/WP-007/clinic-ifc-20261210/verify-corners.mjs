import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

const [repository, directory] = process.argv.slice(2);
const {IfcAPI} = createRequire(path.resolve(repository, 'package.json'))('web-ifc');
const original = fs.readFileSync(path.join(directory, 'architectural.ifc'));
const portablePath = path.join(directory, 'browser-project.json');
const project = JSON.parse(fs.readFileSync(portablePath, 'utf8'));
const digest = createHash('sha256').update(original).digest('hex');
assert.equal(digest, '2ac970ce065ecac4e0c9e5f453a257169e90d0067f419b7e33533a64ef837880');
const source = project.bim.federation.models.find(model => model.sourceSHA256 === digest);
const api = new IfcAPI();
await api.Init();
const handle = api.OpenModel(original, {COORDINATE_TO_ORIGIN:false, CIRCLE_SEGMENTS:32, MEMORY_LIMIT:512*1024*1024});
const report = {sourceSHA256:digest, objects:source.elements.length, rawVertices:0, retained:0,
  triangles:0, orderedCornersMatchedExactly:0, groupBoundariesAndColorsMatched:0, portableBytes:fs.statSync(portablePath).size};

function comparePlacement(placed, geometry, mesh, cursor) {
  const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
  const indices = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
  if (!indices.length) return;
  const group = mesh.groups[cursor.group++], colour = placed.color;
  assert.equal(group.start, cursor.corner);
  assert.equal(group.count, indices.length);
  assert.deepEqual(group.color, [colour.x, colour.y, colour.z, colour.w]);
  report.groupBoundariesAndColorsMatched++;
  report.rawVertices += vertices.length / 6;
  const t = placed.flatTransformation;
  for (const index of indices) {
    const i = index * 6, x = vertices[i], y = vertices[i+1], z = vertices[i+2];
    const projected = [
      t[0]*x + t[4]*y + t[8]*z + t[12],
      -(t[2]*x + t[6]*y + t[10]*z + t[14]),
      t[1]*x + t[5]*y + t[9]*z + t[13]
    ];
    const offset = mesh.indices[cursor.corner++] * 3;
    for (let axis = 0; axis < 3; axis++) assert.ok(projected[axis] === mesh.positions[offset+axis]);
  }
}

try {
  for (const element of source.elements) {
    const line = api.GetLine(handle, element.expressId, false, false);
    assert.equal(element.guid, line.GlobalId.value);
    if (!line.Representation) {
      assert.equal(element.mesh, null);
      continue;
    }
    const flat = api.GetFlatMesh(handle, element.expressId), cursor = {corner:0, group:0};
    try {
      for (let i = 0; i < flat.geometries.size(); i++) {
        const placed = flat.geometries.get(i);
        if (placed.geomType && placed.geomType !== 0) continue;
        const geometry = api.GetGeometry(handle, placed.geometryExpressID);
        try { comparePlacement(placed, geometry, element.mesh, cursor); }
        finally { geometry.delete(); }
      }
    } finally { flat.delete?.(); }
    assert.equal(element.mesh.groups.length, cursor.group);
    assert.equal(element.mesh.indices.length, cursor.corner);
    report.orderedCornersMatchedExactly += cursor.corner;
    report.retained += element.mesh.positions.length / 3;
  }
} finally {
  api.CloseModel(handle);
  api.Dispose();
}
report.triangles = report.orderedCornersMatchedExactly / 3;
console.log(JSON.stringify(report, null, 2));

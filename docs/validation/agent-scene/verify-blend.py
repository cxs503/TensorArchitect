"""Independently reopen and compare the reviewed source fixture's actual mesh.

blender --background /tmp/agent-blender-output/scene.blend --python verify-blend.py -- --directory /tmp/agent-blender-output
"""
import argparse
import bpy
import hashlib
import json
from pathlib import Path
import struct
import sys

parser = argparse.ArgumentParser()
parser.add_argument('--directory', required=True)
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
root = Path(args.directory).resolve()
mesh_bytes = (root / 'mesh.json').read_bytes()
scene_bytes = (root / 'scene.json').read_bytes()
mesh = json.loads(mesh_bytes)
source_hash = hashlib.sha256(scene_bytes).hexdigest()
expected_source = Path(__file__).resolve().parent / 'scene.json'
assert source_hash == hashlib.sha256(expected_source.read_bytes()).hexdigest(), 'Source fixture changed'
scene = bpy.context.scene
assert scene['sourceSceneSHA256'] == source_hash
assert scene['sourceMeshSHA256'] == hashlib.sha256(mesh_bytes).hexdigest()
objects = {o['sourceObjectId']: o for o in scene.objects if 'sourceObjectId' in o}
assert set(objects) == {o['id'] for o in mesh['objects']}
coordinate_error = 0
vertex_count = 0
face_count = 0
for item in mesh['objects']:
    obj = objects[item['id']]
    assert obj.type == 'MESH'
    assert obj['sourceSceneSHA256'] == source_hash
    assert len(obj.data.vertices) == item['vertexCount']
    assert len(obj.data.polygons) == item['faceCount']
    expected_vertices = mesh['vertices'][item['firstVertex']:item['firstVertex'] + item['vertexCount']]
    expected_faces = mesh['faces'][item['firstFace']:item['firstFace'] + item['faceCount']]
    for actual, expected_vertex in zip(obj.data.vertices, expected_vertices):
        coordinate_error = max(coordinate_error, *(abs(actual.co[i] - expected_vertex[i]) for i in range(3)))
    for actual, expected_face in zip(obj.data.polygons, expected_faces):
        assert list(actual.vertices) == [i - item['firstVertex'] for i in expected_face['indices']]
        assert obj.data.materials[actual.material_index].name == 'Source material ' + expected_face['color']
    vertex_count += len(obj.data.vertices)
    face_count += len(obj.data.polygons)
assert coordinate_error < 0.00001
png = (root / 'render.png').read_bytes()
assert png[:8] == b'\x89PNG\r\n\x1a\n'
width, height = struct.unpack('>II', png[16:24])
assert (width, height) == (scene.render.resolution_x, scene.render.resolution_y)
assert scene.render.resolution_percentage == 100
assert scene.camera is not None
assert sum(o.type == 'LIGHT' for o in scene.objects) == 2
render_evidence = json.loads((root / 'render-evidence.json').read_text())
assert hashlib.sha256(png).hexdigest() == render_evidence['files']['render.png']['sha256']
assert hashlib.sha256((root / 'scene.blend').read_bytes()).hexdigest() == render_evidence['files']['scene.blend']['sha256']
result = {
    'format': 'tensorarchitect-agent-blender-readback',
    'executed': True,
    'blenderVersion': bpy.app.version_string,
    'sourceSceneSHA256': source_hash,
    'meshObjectCount': len(objects),
    'vertices': vertex_count,
    'triangles': face_count,
    'maxCoordinateErrorM': coordinate_error,
    'topologyIdentical': True,
    'materialMappingIdentical': True,
    'artifactHashesIdentical': True,
    'imageSize': [width, height],
    'engineeringApproved': False,
    'scope': 'Reopened the actual saved .blend and compared every mesh coordinate, face and material against exported mesh.json. Independent geometry execution fixture, not a new AI task generation.',
}
(root / 'readback-evidence.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
print('AGENT_BLENDER_READBACK_COMPLETE ' + json.dumps(result), flush=True)

"""Read-only saved-model checks for two observed visual defects.

Run from the repository root after generating or obtaining the two case models:

blender -b -t 1 --python-exit-code 1 \
  --python scripts/blender/validate_world_geometry_fixes.py -- \
  --input examples/world-buildings \
  --output docs/world-geometry-fixes-validation.json

Relative paths resolve against the repository root, not the caller's directory.
Without --input, published examples are preferred when both required .blend
files exist; artifacts/world-buildings is the fallback. No .blend is modified.
"""
from pathlib import Path
from datetime import datetime, timezone
import argparse
import hashlib
import itertools
import json
import sys
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]


def repository_path(value):
    value = Path(value)
    return value if value.is_absolute() else ROOT/value


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, help='Directory containing the case subdirectories and their .blend files')
    parser.add_argument('--output', type=Path, default=Path('docs/world-geometry-fixes-validation.json'))
    tail = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    args = parser.parse_args(tail)
    if args.input is None:
        candidates = [ROOT/'examples/world-buildings', ROOT/'artifacts/world-buildings']
        args.input = next((p for p in candidates if all((p/case/(case+'.blend')).is_file() for case in ('fallingwater', 'sesc-pompeia'))), None)
        if args.input is None:
            parser.error('No input directory contains both fallingwater and sesc-pompeia .blend files; provide --input.')
    args.input = repository_path(args.input).resolve()
    args.output = repository_path(args.output).resolve()
    return args


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def world_vertices(obj):
    return [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]


def bounds(vertices):
    return ([min(p[i] for p in vertices) for i in range(3)],
            [max(p[i] for p in vertices) for i in range(3)])


def check_fallingwater(directory):
    path = directory/'fallingwater/fallingwater.blend'
    before = digest(path)
    bpy.ops.wm.open_mainfile(filepath=str(path))
    terrains = [o for o in bpy.context.scene.objects if o.get('feature') == 'estimated_hillside_terrain']
    floors = [o for o in bpy.context.scene.objects if o.get('feature') == 'guesthouse_floor']
    assert len(terrains) == len(floors) == 1
    terrain, floor = terrains[0], floors[0]
    floor_lo, floor_hi = bounds(world_vertices(floor))
    vertices = world_vertices(terrain)
    faces = [tuple(p.vertices) for p in terrain.data.polygons]
    tree = BVHTree.FromPolygons(vertices, faces, all_triangles=False)
    samples = list(itertools.product((floor_lo[0], floor_hi[0]), (floor_lo[1], floor_hi[1])))
    samples.append(((floor_lo[0]+floor_hi[0])/2, (floor_lo[1]+floor_hi[1])/2))
    hits = []
    for x, y in samples:
        location, normal, _, distance = tree.ray_cast(Vector((x, y, floor_lo[2]+.05)), Vector((0, 0, -1)), 30)
        gap = None if location is None else floor_lo[2]-location.z
        hits.append({'sampleXYM': [x, y], 'hitZM': None if location is None else location.z,
                     'verticalGapM': gap, 'passed': gap is not None and abs(gap) < .001 and normal.z > .99})
    water_checks = []
    for water in [o for o in bpy.context.scene.objects if o.get('feature') == 'site_water']:
        water_tree = BVHTree.FromPolygons(world_vertices(water), [tuple(p.vertices) for p in water.data.polygons], all_triangles=False)
        crossings = tree.overlap(water_tree)
        water_checks.append({'object': water.name, 'intersectingFacePairs': len(crossings), 'passed': not crossings})
    passed = all(hit['passed'] for hit in hits) and all(w['passed'] for w in water_checks) and digest(path) == before
    return {'caseId': 'fallingwater', 'passed': passed, 'blendSHA256': before,
            'method': 'Downward rays from all four guesthouse floor footprint corners and the centre must hit the actual terrain surface within 1 mm of the floor underside.',
            'samples': hits, 'waterTerrainIntersections': water_checks,
            'terrainBasis': terrain.get('geometry_basis'), 'blendUnmodified': digest(path) == before}


def check_sesc(directory):
    path = directory/'sesc-pompeia/sesc-pompeia.blend'
    before = digest(path)
    bpy.ops.wm.open_mainfile(filepath=str(path))
    cells = [o for o in bpy.context.scene.objects if o.get('feature') in ('irregular_through_opening', 'square_through_opening')]
    failures = []
    maximum = 0
    for obj in cells:
        vertices = world_vertices(obj)
        low, high = bounds(vertices)
        # Eight bounding corners: the four exact wall-cell corners at each of
        # the two face depths. Their absence caused the observed diamond gaps.
        for corner in itertools.product(*zip(low, high)):
            error = min((vertex-Vector(corner)).length for vertex in vertices)
            maximum = max(maximum, error)
            if error > .00001:
                failures.append({'object': obj.name, 'corner': list(corner), 'errorM': error})
    passed = bool(cells) and not failures and digest(path) == before
    return {'caseId': 'sesc-pompeia', 'passed': passed, 'blendSHA256': before,
            'method': 'Inspect actual saved wall-cell vertices: every rectangular outer boundary retains all four exact corners on both faces; tolerance 0.01 mm.',
            'wallCells': len(cells), 'testedCorners': len(cells)*8, 'maximumCornerDistanceM': maximum,
            'failures': failures, 'blendUnmodified': digest(path) == before}


args = arguments()
cases = [check_fallingwater(args.input), check_sesc(args.input)]
result = {'format': 'tensorarchitect-a-geometry-fix-validation', 'schemaVersion': 1,
          'checkedAt': datetime.now(timezone.utc).isoformat(), 'scriptSHA256': digest(Path(__file__)),
          'passed': all(case['passed'] for case in cases), 'cases': cases,
          'scope': 'Targets two observed presentation-geometry defects; does not establish as-built accuracy or engineering approval.'}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
print(json.dumps(result, ensure_ascii=False))
if not result['passed']:
    raise SystemExit(1)

"""Independently inspect a saved world-case Blender scene and its exported mesh.

The validator opens the delivered .blend; it never imports a builder, rebuilds
geometry, saves the scene or treats source annotations as geometric proof. Open
shells, overlapping assemblies and singular surface poles are permitted research
geometry. Non-finite coordinates, wholly degenerate objects, altered snapshots,
missing case features or an export that differs from the saved model fail.

blender -b --factory-startup --threads 2 --python-exit-code 1 \
  --python scripts/blender/validate_world_scene.py -- \
  --case lotus-temple --input artifacts/world-buildings/lotus-temple

Use --require-current-sources and --require-two-views for a final delivery gate.
Without those flags, a valid archived snapshot and a single-view preview remain
valid; repository source drift and available render views are still reported.
This is artifact/geometry validation, not historical or engineering acceptance.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import sys
import traceback

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


ROOT = Path(__file__).resolve().parents[2]
AREA_CROSS_EPSILON = 1e-10
POSITION_QUANTUM_M = .0001
CHECKS = []
METRICS = {}

# These require actual evaluated objects in addition to their semantic tags.
# They describe selected recognizable features, not a surveyed completeness test.
REQUIRED_FEATURES = {
    'villa-savoye': ['pilotis', 'architectural_ramp', 'curved_glazing'],
    'fallingwater': ['cantilever_terrace', 'stone_core', 'waterfall_sheet'],
    'unite-marseille': ['pilotis', 'loggia_fin', 'recessed_glazing'],
    'sesc-pompeia': ['pedestrian_bridge', 'factory_pitched_roof', 'water_tower'],
    'centre-pompidou': ['external_primary_column', 'gerberette', 'escalator_tube'],
    'sydney-opera-house': ['spherical_roof_shell', 'monumental_steps', 'auditorium_floor'],
    'guggenheim-bilbao': ['atrium_glazing', 'gallery_floor', 'atrium_walkway'],
    'sendai-mediatheque': ['lattice_tube', 'perforated_floor_plate', 'double_skin_facade'],
    'rolex-learning-center': ['undulating_floor_with_patios', 'undulating_roof_with_patios', 'patio_ground'],
    'twa-flight-center': ['wing_shell', 'branching_pier', 'flight_tube'],
    'therme-vals': ['stone_chamber', 'separated_roof_plate', 'indoor_pool'],
    'bibliotheca-alexandrina': ['inclined_disc_roof', 'northlight_glazing', 'stepped_reading_terrace'],
    'marina-bay-sands': ['hotel_floor_plates', 'skypark_deck', 'infinity_pool'],
    'hsbc-hong-kong': ['compound_steel_mast', 'suspension_truss', 'suspended_office_floors'],
    'salk-institute': ['laboratory_service_floor', 'vierendeel_structure', 'central_water_rill'],
    'fagus-factory': ['main_floor_plate', 'corner_curtain_glazing', 'industrial_chimney'],
    'paimio-sanatorium': ['ward_floor', 'ward_window', 'sun_balcony'],
    'lotus-temple': ['external_inner_petal', 'external_outer_petal', 'external_entrance_petal'],
    'beijing-national-stadium': ['main_truss_column', 'interwoven_facade', 'seating_bowl'],
    'kew-palm-house': ['glasshouse_glazing', 'iron_ribs', 'spiral_stair'],
    'markthal-rotterdam': ['inhabited_arch', 'apartment_glazing', 'cable_net_glazing', 'market_stall'],
    'burj-khalifa': ['spiral_setback_glazing', 'tower_floor', '828m_spire'],
    'pantheon-rome': ['hollow_rotunda', 'dome_coffer', 'portico_column', 'open_oculus'],
    'new-gourna': ['mosque_dome', 'khan_vault', 'theatre_seating'],
}


def arguments():
    tail = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case', required=True)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--require-current-sources', action='store_true')
    parser.add_argument('--require-two-views', action='store_true')
    return parser.parse_args(tail)


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()


def check(identifier, passed, **details):
    CHECKS.append({'id': identifier, 'passed': bool(passed), 'details': details})
    return bool(passed)


def close_numbers(a, b, tolerance=1e-4):
    try:
        aa = np.asarray(a, dtype=np.float64)
        bb = np.asarray(b, dtype=np.float64)
        return aa.shape == bb.shape and np.isfinite(aa).all() and np.isfinite(bb).all() and bool(np.all(np.abs(aa-bb) <= tolerance))
    except (TypeError, ValueError):
        return False


def object_bounds(obj):
    points = [obj.matrix_world @ Vector(v) for v in obj.bound_box]
    return [min(p[i] for p in points) for i in range(3)], [max(p[i] for p in points) for i in range(3)]


def scene_bounds(objects):
    boxes = [object_bounds(o) for o in objects if o.type in ('MESH', 'CURVE') and not o.get('world_stage')]
    if not boxes:
        raise ValueError('No architectural mesh or curve in saved scene')
    lo = [min(b[0][i] for b in boxes) for i in range(3)]
    hi = [max(b[1][i] for b in boxes) for i in range(3)]
    return {'min': lo, 'max': hi, 'size': [hi[i]-lo[i] for i in range(3)]}


def triangle_signatures(triangles, normals, colors):
    """Order-independent signatures of evaluated triangles at export precision.

    Positions are quantized to 0.1 mm; flat normals and RGBA to 1e-5. Vertices
    within each triangle are sorted, while normal direction retains winding.
    Two 64-bit accumulators reduce collision risk. This compares the geometry
    payload itself, in addition to file hashes, counts and declared bounds.
    """
    n = len(triangles)
    if not n:
        return np.empty((0, 2), dtype=np.uint64)
    quantized = np.rint(triangles.astype(np.float64)/POSITION_QUANTUM_M).astype(np.int64)
    order = np.lexsort((quantized[:, :, 2], quantized[:, :, 1], quantized[:, :, 0]), axis=1)
    quantized = np.take_along_axis(quantized, order[:, :, None], axis=1).reshape(n, 9)
    colors = np.broadcast_to(np.asarray(colors, dtype=np.float64), (n, 4))
    values = np.concatenate((quantized, np.rint(normals*1e5).astype(np.int64), np.rint(colors*1e5).astype(np.int64)), axis=1).astype(np.uint64)
    a = np.full(n, 14695981039346656037, dtype=np.uint64)
    b = np.full(n, 7809847782465536322, dtype=np.uint64)
    for column in values.T:
        a = (a ^ column)*np.uint64(1099511628211)
        b = (b ^ (column+np.uint64(0x9E3779B97F4A7C15)))*np.uint64(0xC2B2AE3D27D4EB4F)
    return np.column_stack((a, b))


def ordered_signatures(parts):
    result = np.concatenate(parts) if parts else np.empty((0, 2), dtype=np.uint64)
    if len(result):
        result = result[np.lexsort((result[:, 1], result[:, 0]))]
    return result


def evaluated_geometry():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    opaque, transparent = [], []
    by_feature = defaultdict(list)
    stats = {'sceneGeometryObjects': 0, 'exportedObjects': 0, 'evaluatedVertices': 0,
             'rawTriangles': 0, 'validTriangles': 0, 'discardedDegenerateTriangles': 0,
             'opaqueTriangles': 0, 'transparentTriangles': 0, 'stageObjects': 0}
    problems, degenerate, object_stats = [], [], []
    extents_lo = np.full(3, np.inf)
    extents_hi = np.full(3, -np.inf)
    for obj in bpy.context.scene.objects:
        if obj.type not in ('MESH', 'CURVE'):
            continue
        stats['sceneGeometryObjects'] += 1
        stage = bool(obj.get('world_stage'))
        stats['stageObjects'] += int(stage)
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            if mesh is None or not mesh.vertices or not mesh.polygons:
                problems.append({'object': obj.name, 'reason': 'empty evaluated mesh'})
                continue
            mesh.calc_loop_triangles()
            coordinates = np.empty(len(mesh.vertices)*3, dtype=np.float32)
            mesh.vertices.foreach_get('co', coordinates)
            coordinates = coordinates.reshape(-1, 3)
            matrix = np.asarray(evaluated.matrix_world, dtype=np.float32)
            world = coordinates @ matrix[:3, :3].T + matrix[:3, 3]
            if not np.isfinite(world).all() or not np.isfinite(matrix).all():
                problems.append({'object': obj.name, 'reason': 'non-finite world coordinate or transform'})
                continue
            index = np.empty(len(mesh.loop_triangles)*3, dtype=np.int32)
            mesh.loop_triangles.foreach_get('vertices', index)
            triangles = world[index.reshape(-1, 3)]
            cross = np.cross(triangles[:, 1]-triangles[:, 0], triangles[:, 2]-triangles[:, 0])
            double_area = np.linalg.norm(cross, axis=1)
            valid = double_area > AREA_CROSS_EPSILON
            valid_count = int(valid.sum())
            invalid_count = int((~valid).sum())
            if not valid_count:
                problems.append({'object': obj.name, 'reason': 'all evaluated triangles are degenerate'})
            if invalid_count:
                degenerate.append({'object': obj.name, 'triangles': invalid_count, 'total': len(triangles)})
            if not stage:
                stats['evaluatedVertices'] += len(world)
                stats['rawTriangles'] += len(triangles)
                stats['discardedDegenerateTriangles'] += invalid_count
                feature = str(obj.get('feature', ''))
                if feature and valid_count:
                    by_feature[feature].append(obj)
                object_stats.append({'name': obj.name, 'feature': feature, 'vertices': len(world),
                                     'validTriangles': valid_count, 'degenerateTriangles': invalid_count})
            if stage or obj.hide_render:
                continue
            stats['exportedObjects'] += 1
            stats['validTriangles'] += valid_count
            if not valid_count:
                continue
            triangles = triangles[valid]
            normals = cross[valid]/double_area[valid, None]
            extents_lo = np.minimum(extents_lo, triangles.min(axis=(0, 1)))
            extents_hi = np.maximum(extents_hi, triangles.max(axis=(0, 1)))
            materials = np.empty(len(mesh.loop_triangles), dtype=np.int32)
            mesh.loop_triangles.foreach_get('material_index', materials)
            materials = materials[valid]
            for material_index in np.unique(materials):
                selected = materials == material_index
                material = mesh.materials[int(material_index)] if material_index < len(mesh.materials) else None
                # The browser export intentionally uses a name-based transparent
                # presentation pass; this is not an optical-material diagnosis.
                is_glass = material is not None and 'glass' in material.name.lower()
                color = (.2, .42, .52, .30) if is_glass else tuple(material.diffuse_color[:3])+(1,) if material else (.55, .55, .52, 1)
                signatures = triangle_signatures(triangles[selected], normals[selected], color)
                (transparent if is_glass else opaque).append(signatures)
                stats['transparentTriangles' if is_glass else 'opaqueTriangles'] += int(selected.sum())
        finally:
            evaluated.to_mesh_clear()
    stats['actualVertexBounds'] = {'min': extents_lo.tolist(), 'max': extents_hi.tolist()}
    stats['degenerateObjectCount'] = len(degenerate)
    stats['degenerateExamples'] = sorted(degenerate, key=lambda x: x['triangles'], reverse=True)[:20]
    stats['problemObjects'] = problems[:30]
    stats['zeroAreaPolicy'] = 'Singular-pole and partial zero-area triangles are counted and omitted using cross-length > 1e-10, as in the delivery mesh; wholly degenerate or non-finite objects fail. Open or overlapping surfaces do not imply failure.'
    check('evaluated_geometry', not problems and stats['validTriangles'] > 0,
          problems=problems[:30], inspectedGeometryObjects=stats['sceneGeometryObjects'],
          partialDegenerateTriangles=stats['discardedDegenerateTriangles'], policy=stats['zeroAreaPolicy'])
    return stats, by_feature, ordered_signatures(opaque), ordered_signatures(transparent)


def verify_sources(manifest, require_current):
    snapshots = []
    rows, errors, current_drift = [], [], []
    source_records = manifest.get('sourceFiles', {})
    for relative, expected in source_records.items():
        basename = Path(relative).name
        text = bpy.data.texts.get(basename)
        if not text:
            errors.append('Missing embedded source: '+basename)
            continue
        data = text.as_string().encode('utf-8')
        actual = hashlib.sha256(data).hexdigest()
        snapshots.append(data)
        rows.append({'file': relative, 'expectedSHA256': expected, 'embeddedSHA256': actual})
        if actual != expected:
            errors.append('Embedded snapshot hash mismatch: '+basename)
        current = ROOT/relative
        current_hash = digest(current) if current.is_file() else None
        if current_hash != expected:
            current_drift.append({'file': relative, 'currentSHA256': current_hash, 'savedSHA256': expected})
    names = [Path(p).name for p in source_records]
    expected_names = ['world_common.py', 'build_world_cases.py']
    structure = len(source_records) == 4 and names[:2] == expected_names and bool(re.fullmatch(r'world_cases_[abc]\.py', names[2])) and bool(re.fullmatch(r'world-case-sources-[abc]\.json', names[3]))
    check('embedded_source_snapshots', structure and not errors, sources=rows, errors=errors)
    combined = hashlib.sha256(b''.join(snapshots)).hexdigest()
    check('embedded_definition_sha256', structure and combined == manifest.get('sceneDefinitionSHA256'), calculated=combined, expected=manifest.get('sceneDefinitionSHA256'))
    readme = bpy.data.texts.get('READ_ME.txt')
    case_record = None
    try:
        source_json = bpy.data.texts.get(names[-1])
        case_record = json.loads(source_json.as_string())['cases'][manifest['caseId']]
    except (AttributeError, KeyError, IndexError, json.JSONDecodeError):
        pass
    check('embedded_scope_and_sources', bool(readme and readme.as_string().strip()) and bool(case_record and case_record.get('sources')), readmePresent=bool(readme), caseSourceRecordPresent=case_record is not None)
    METRICS['currentSourceDrift'] = current_drift
    METRICS['sourceSnapshotPolicy'] = 'Embedded exact source snapshot and combined definition hash are required; current repository equality is required only with --require-current-sources.'
    if require_current:
        check('current_repository_sources', not current_drift, differences=current_drift)


def safe_file(directory, record):
    name = record.get('filename', '')
    path = (directory/name).resolve()
    if not name or path.parent != directory:
        raise ValueError('Delivered file must be a filename inside the case directory')
    return path


def verify_record(path, record):
    return path.is_file() and path.stat().st_size == record.get('bytes') and digest(path) == record.get('sha256')


def finite_json(value):
    """Keep a failure report writable even when invalid geometry contains NaN."""
    if isinstance(value, dict):
        return {key: finite_json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite_json(item) for item in value]
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def verify_web_mesh(directory, manifest, stats, opaque, transparent):
    record = manifest['webMesh']
    path = safe_file(directory, record)
    check('web_mesh_file_sha256', verify_record(path, record), filename=path.name, expectedSHA256=record.get('sha256'))
    raw = gzip.decompress(path.read_bytes())
    if len(raw) < 12 or raw[:8] != b'TAWMESH1':
        check('web_mesh_format', False, reason='Missing TAWMESH1 header')
        return
    header_size = struct.unpack('<I', raw[8:12])[0]
    header = json.loads(raw[12:12+header_size].decode('utf-8'))
    payload = raw[12+header_size:]
    values = np.frombuffer(payload, dtype='<f4')
    stride = int(header.get('strideFloats', 0))
    valid_format = header.get('format') == 'tensorarchitect-world-mesh' and header.get('schemaVersion') == 1 and header.get('caseId') == manifest['caseId'] and stride == 10 and len(values) % 30 == 0 and header.get('simplified') is False and header.get('engineeringApproved') is False
    check('web_mesh_format', valid_format, header=header, uncompressedBytes=len(raw))
    if not valid_format:
        return
    data = values.reshape(-1, 10)
    finite = bool(np.isfinite(data).all())
    check('web_mesh_finite_payload', finite and len(data) == header.get('vertices') and len(raw) == record.get('uncompressedBytes'), actualVertices=len(data), declaredVertices=header.get('vertices'))
    if not finite:
        return
    count = len(data)//3
    opaque_vertices = int(header.get('opaqueVertices', -1))
    actual_counts = {'objects': stats['exportedObjects'], 'triangles': stats['validTriangles'], 'vertices': stats['validTriangles']*3, 'opaqueVertices': stats['opaqueTriangles']*3}
    count_matches = all(header.get(k) == value and record.get(k) == value for k, value in actual_counts.items())
    check('web_mesh_saved_scene_counts', count_matches and count == stats['validTriangles'], savedScene=actual_counts, header={k: header.get(k) for k in actual_counts})
    header_bounds_ok = all(close_numbers(header.get('bounds', {}).get(k), manifest['bounds'][k]) and close_numbers(record.get('bounds', {}).get(k), manifest['bounds'][k]) for k in ('min', 'max', 'size'))
    payload_lo = data[:, :3].min(axis=0)
    payload_hi = data[:, :3].max(axis=0)
    actual_bounds_ok = close_numbers(payload_lo, stats['actualVertexBounds']['min']) and close_numbers(payload_hi, stats['actualVertexBounds']['max'])
    check('web_mesh_saved_scene_bounds', header_bounds_ok and actual_bounds_ok, payloadMin=payload_lo.tolist(), payloadMax=payload_hi.tolist(), savedSceneVertexBounds=stats['actualVertexBounds'], note='Header bounds use transformed object boxes; payload bounds use actual evaluated vertices.')
    if opaque_vertices < 0 or opaque_vertices % 3 or opaque_vertices > len(data):
        check('web_mesh_triangle_content', False, reason='Invalid opaque vertex partition')
        return
    triangles = data[:, :3].reshape(-1, 3, 3)
    normals = data[:, 3:6].reshape(-1, 3, 3)
    colors = data[:, 6:10].reshape(-1, 3, 4)
    flat_attributes = np.all(normals == normals[:, :1, :]) and np.all(colors == colors[:, :1, :])
    split = opaque_vertices//3
    exported_opaque = ordered_signatures([triangle_signatures(triangles[:split], normals[:split, 0], colors[:split, 0])])
    exported_transparent = ordered_signatures([triangle_signatures(triangles[split:], normals[split:, 0], colors[split:, 0])])
    check('web_mesh_triangle_content', flat_attributes and np.array_equal(opaque, exported_opaque) and np.array_equal(transparent, exported_transparent), opaqueTrianglesCompared=len(exported_opaque), transparentTrianglesCompared=len(exported_transparent), comparison='Order-independent two-lane 64-bit triangle signatures, including positions, flat normals and RGBA', positionToleranceM=POSITION_QUANTUM_M)


def bvh_for(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    vertices, faces = [], []
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            start = len(vertices)
            vertices.extend(evaluated.matrix_world @ v.co for v in mesh.vertices)
            faces.extend(tuple(start+i for i in p.vertices) for p in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    return BVHTree.FromPolygons(vertices, faces, all_triangles=False) if vertices and faces else None


def case_checks(case_id, features, box):
    def count(feature):
        return len(features.get(feature, ()))
    required = REQUIRED_FEATURES.get(case_id)
    check('case_feature_geometry', bool(required) and all(count(k) for k in required), requiredFeatures=required or [], evaluatedCounts={k: count(k) for k in required or []})
    if case_id == 'lotus-temple':
        counts = [count(k) for k in ('external_inner_petal', 'external_outer_petal', 'external_entrance_petal')]
        check('lotus_shell_counts', counts == [9, 9, 9] and count('internal_dome_petal') == 18, externalPetalGroups=counts, externalPetals=sum(counts), internalShells=count('internal_dome_petal'))
    elif case_id == 'beijing-national-stadium':
        groups = Counter()
        for obj in features.get('main_truss_column', ()):
            lo, hi = object_bounds(obj)
            x, y = (lo[0]+hi[0])/2, (lo[1]+hi[1])/2
            angle = math.atan2(y/166.5, x/148)
            groups[round(angle*24/math.tau) % 24] += 1
        check('stadium_twenty_four_truss_assemblies', len(groups) == 24 and all(n == 24 for n in groups.values()), radialAssemblyCount=len(groups), membersPerAssembly=dict(sorted(groups.items())), method='Group nonempty main truss members by their measured elliptical azimuth into 24 radial assemblies; each has 16 chord segments and 8 lacing members.')
    elif case_id == 'burj-khalifa':
        levels = sorted({round(object_bounds(o)[0][2], 4) for o in features.get('tower_floor', ())})
        check('burj_160_floor_plates', count('tower_floor') == 160 and len(levels) == 160, floorObjects=count('tower_floor'), distinctMeasuredElevations=len(levels))
        check('burj_828m_apex', abs(box['max'][2]-828) <= .01, measuredApexM=box['max'][2], expectedM=828, datum='Model finished-ground datum z=0; foundation extends below it.')
    elif case_id == 'pantheon-rome':
        check('pantheon_columns_and_coffers', count('portico_column') == 16 and count('dome_coffer') == 140, porticoShafts=count('portico_column'), cofferObjects=count('dome_coffer'), cofferStatus='Five by 28 is the documented model pattern; validation confirms geometry count, not survey accuracy.')
        dome = [o for name in ('dome_exterior', 'dome_coffer', 'dome_interior', 'open_oculus', 'exterior_dome_steps') for o in features.get(name, ())]
        tree = bvh_for(dome)
        hit = tree.ray_cast(Vector((0, 0, box['max'][2]+2)), Vector((0, 0, -1)), box['size'][2]+5)[0] if tree else None
        check('pantheon_open_oculus', bool(tree) and hit is None, centerRayClear=hit is None, testedObjects=len(dome), note='Tests the central vertical aperture through dome geometry, not the rotunda floor.')
    elif case_id == 'sendai-mediatheque':
        tubes = defaultdict(list)
        for obj in features.get('lattice_tube', ()):
            tubes[int(obj.get('tube_number', 0))].append(obj)
        heights = {}
        for number, objects in tubes.items():
            lows, highs = zip(*(object_bounds(o) for o in objects))
            heights[number] = max(p[2] for p in highs)-min(p[2] for p in lows)
        check('sendai_thirteen_lattice_tubes', set(tubes) == set(range(1, 14)) and all(v > 25 for v in heights.values()), tubeCount=len(tubes), measuredGroupHeightsM=heights, membersPerTube={k: len(v) for k, v in tubes.items()})
    elif case_id == 'rolex-learning-center':
        patios = features.get('patio_ground', ())
        slab_objects = features.get('undulating_floor_with_patios', [])+features.get('undulating_roof_with_patios', [])
        tree = bvh_for(slab_objects)
        centers, blocked = [], []
        for obj in patios:
            lo, hi = object_bounds(obj)
            center = ((lo[0]+hi[0])/2, (lo[1]+hi[1])/2)
            centers.append(center)
            if tree and tree.ray_cast(Vector((*center, box['max'][2]+1)), Vector((0, 0, -1)), box['size'][2]+3)[0] is not None:
                blocked.append(obj.name)
        unique = len({(round(x, 3), round(y, 3)) for x, y in centers})
        check('rolex_fourteen_real_patio_openings', len(patios) == unique == 14 and bool(tree) and not blocked, patioGroundObjects=len(patios), distinctCenters=unique, slabObjects=len(slab_objects), blockedCenterRays=blocked, method='Each patio has a distinct ground mesh and an unobstructed vertical center ray through the roof and structural floor.')
    elif case_id == 'markthal-rotterdam':
        counters = [o for o in features.get('market_stall', ()) if o.name.startswith('Market stall counter')]
        check('markthal_ninety_six_stalls', len(counters) == 96, separateCounterMeshes=len(counters), allStallComponents=count('market_stall'))
    elif case_id == 'paimio-sanatorium':
        check('paimio_seven_storeys_and_sun_terraces', count('ward_floor') == 7 and count('sun_balcony') == 7, wardFloorMeshes=count('ward_floor'), sunBalconySlabs=count('sun_balcony'))
    elif case_id == 'twa-flight-center':
        check('twa_four_roof_shells', count('wing_shell') == 4, roofShells=count('wing_shell'))
    elif case_id == 'hsbc-hong-kong':
        check('hsbc_eight_four_tube_masts', count('compound_steel_mast') == 32, mastTubeMeshes=count('compound_steel_mast'), note='Confirms 32 nonempty tubes; exact steel connections and engineering capacity are outside scope.')
    elif case_id == 'new-gourna':
        check('new_gourna_public_ensemble_scope', count('mosque_dome') >= 1 and count('khan_courtyard') == 1 and count('theatre_stage') == 1, mosqueDomes=count('mosque_dome'), khanCourtyards=count('khan_courtyard'), theatreStages=count('theatre_stage'), scope='Selected mosque, khan and theatre ensemble; not a complete measured village model.')


def verify_renders(directory, manifest, require_two):
    renders = manifest.get('renders', [])
    errors = []
    views = []
    for record in renders:
        views.append(record.get('view'))
        for kind in ('png', 'jpeg'):
            item = record.get(kind, {})
            path = safe_file(directory, item)
            if not verify_record(path, item):
                errors.append('Image file/hash mismatch: '+path.name)
                continue
            if kind == 'png':
                with path.open('rb') as handle:
                    header = handle.read(24)
                dims = struct.unpack('>II', header[16:24]) if len(header) == 24 and header[:8] == b'\x89PNG\r\n\x1a\n' else None
                if dims != (record.get('width'), record.get('height')):
                    errors.append('PNG dimensions mismatch: '+path.name)
                if dims != (bpy.context.scene.render.resolution_x, bpy.context.scene.render.resolution_y):
                    errors.append('PNG dimensions differ from saved scene settings: '+path.name)
    if manifest.get('status') == 'rendered' and not renders:
        errors.append('Rendered manifest has no images')
    if require_two and set(views) != {'exterior', 'opposite'}:
        errors.append('Final delivery requires exterior and opposite renders')
    if len(views) != len(set(views)):
        errors.append('Duplicate render view records')
    METRICS['renderViews'] = views
    check('render_files_and_dimensions', not errors, views=views, errors=errors, requireTwoViews=require_two)


def inspect(args, directory, manifest):
    check('manifest_identity', manifest.get('format') == 'tensorarchitect-world-building' and manifest.get('schemaVersion') == 1 and manifest.get('caseId') == args.case, format=manifest.get('format'), schemaVersion=manifest.get('schemaVersion'), caseId=manifest.get('caseId'))
    blend = safe_file(directory, manifest['blend'])
    before = digest(blend)
    check('saved_blend_sha256', verify_record(blend, manifest['blend']), actualSHA256=before, expectedSHA256=manifest['blend'].get('sha256'))
    bpy.ops.wm.open_mainfile(filepath=str(blend), load_ui=False)
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    definition = str(scene.get('scene_definition_sha256', ''))
    check('saved_scene_identity', scene.get('case_id') == args.case and definition == manifest.get('sceneDefinitionSHA256') and bool(re.fullmatch('[0-9a-f]{64}', definition)), caseId=scene.get('case_id'), definitionSHA256=definition)
    check('research_scope_flags', scene.get('engineering_approved') is False and manifest.get('engineeringApproved') is False and manifest.get('asBuilt') is False and bool(scene.get('reconstruction_scope')), sceneEngineeringApproved=scene.get('engineering_approved'), manifestEngineeringApproved=manifest.get('engineeringApproved'), asBuilt=manifest.get('asBuilt'), scope=scene.get('reconstruction_scope'))
    units = scene.unit_settings
    check('metre_units', units.system == 'METRIC' and units.length_unit == 'METERS' and abs(units.scale_length-1) < 1e-9, system=units.system, lengthUnit=units.length_unit, scaleLength=units.scale_length)
    verify_sources(manifest, args.require_current_sources)
    try:
        stored_info = json.loads(scene.get('model_info_json', ''))
    except json.JSONDecodeError:
        stored_info = None
    check('saved_model_record', stored_info == manifest.get('model') and bool(stored_info and stored_info.get('features')), matchesManifest=stored_info == manifest.get('model'))
    cameras = {name: bpy.data.objects.get('CAM / '+name) for name in ('exterior', 'opposite')}
    camera_details = {}
    camera_ok = True
    for name, obj in cameras.items():
        okay = obj is not None and obj.type == 'CAMERA' and obj in scene.objects.values() and np.isfinite(np.asarray(obj.matrix_world)).all() and obj.data.clip_end > obj.data.clip_start > 0
        camera_ok &= bool(okay)
        camera_details[name] = {'present': obj is not None, 'valid': bool(okay), 'location': list(obj.location) if obj is not None else None}
    check('two_saved_cameras', camera_ok and scene.camera == cameras['exterior'], cameras=camera_details, activeCamera=scene.camera.name if scene.camera else None)
    settings = manifest.get('renderSettings', {})
    settings_ok = scene.render.engine == settings.get('engine') == 'CYCLES' and scene.cycles.device == settings.get('device') == 'CPU' and scene.cycles.samples == settings.get('samples') and scene.cycles.use_denoising == settings.get('denoising') and abs(scene.cycles.adaptive_threshold-settings.get('adaptiveThreshold', -1)) < 1e-6 and scene.cycles.use_adaptive_sampling
    check('saved_cycles_settings', settings_ok, engine=scene.render.engine, device=scene.cycles.device, samples=scene.cycles.samples, denoising=scene.cycles.use_denoising, adaptiveThreshold=scene.cycles.adaptive_threshold)
    objects = list(scene.objects)
    features = dict(Counter(str(o.get('feature')) for o in objects if o.get('feature')))
    wrong_metadata = [o.name for o in objects if o.type in ('MESH', 'CURVE') and not o.get('world_stage') and (o.get('case_id') != args.case or o.get('engineering_approved') is not False)]
    check('saved_object_and_feature_inventory', len(objects) == manifest.get('objects') and sum(o.type == 'MESH' for o in objects) == manifest.get('meshObjects') and features == manifest.get('features') and not wrong_metadata, sceneObjects=len(objects), meshObjects=sum(o.type == 'MESH' for o in objects), featureCounts=features, incorrectMetadataObjects=wrong_metadata[:30])
    box = scene_bounds(objects)
    check('saved_scene_bounds', all(close_numbers(box[k], manifest.get('bounds', {}).get(k)) for k in ('min', 'max', 'size')), measured=box, expected=manifest.get('bounds'))
    stats, by_feature, opaque, transparent = evaluated_geometry()
    METRICS.update(stats)
    METRICS['features'] = features
    METRICS['bounds'] = box
    verify_web_mesh(directory, manifest, stats, opaque, transparent)
    case_checks(args.case, by_feature, box)
    verify_renders(directory, manifest, args.require_two_views)
    check('original_blend_unmodified', digest(blend) == before, beforeSHA256=before, afterSHA256=digest(blend), operation='Read-only open/evaluate; no save operation is performed')
    return before, definition


def main():
    args = arguments()
    directory = args.input.resolve()
    result = {'format': 'tensorarchitect-world-validation', 'schemaVersion': 1,
              'caseId': args.case, 'status': 'failed', 'checks': CHECKS,
              'blendSHA256': None, 'sceneDefinitionSHA256': None,
              'validatorSHA256': digest(__file__),
              'checkedAt': datetime.now(timezone.utc).isoformat(), 'metrics': METRICS,
              'engineeringApproved': False, 'asBuilt': False}
    try:
        manifest = json.loads((directory/'manifest.json').read_text())
        result['sceneDefinitionSHA256'] = manifest.get('sceneDefinitionSHA256')
        result['blendSHA256'], result['sceneDefinitionSHA256'] = inspect(args, directory, manifest)
    except Exception as error:
        check('validator_exception', False, error=str(error), traceback=traceback.format_exc())
    result['status'] = 'passed' if CHECKS and all(c['passed'] for c in CHECKS) else 'failed'
    directory.mkdir(parents=True, exist_ok=True)
    (directory/'validation.json').write_text(json.dumps(finite_json(result), ensure_ascii=False, indent=2, allow_nan=False)+'\n')
    print(json.dumps({'caseId': args.case, 'status': result['status'], 'checks': len(CHECKS),
                      'failures': [c['id'] for c in CHECKS if not c['passed']],
                      'output': str(directory/'validation.json')}))
    if result['status'] != 'passed':
        raise SystemExit(1)


if __name__ == '__main__':
    main()

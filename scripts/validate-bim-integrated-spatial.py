#!/usr/bin/env python3
"""Independent cross-floor fixture check, using raw inputs and GEOS.

The fixture has south-entry U stairs. This is deliberately a bounded reference
calculation, not a second implementation of the generic JavaScript route kernel.
"""
import argparse, json, math, pathlib
from shapely.affinity import translate
from shapely.geometry import Point, Polygon, LineString, box
from shapely.ops import unary_union

EPS = 1e-7

def near(actual, expected, label):
    assert math.isfinite(actual) and abs(actual-expected) <= EPS*max(1, abs(expected)), (label, actual, expected)

def polyline_length(points):
    return sum(math.dist(a, b) for a, b in zip(points, points[1:]))

def validate_integrated_spatial(project, report):
    data = project['bim']['engineering']['spatial']
    assert data['requirements'] and data['nodes'] and data['edges']
    assert report['engineeringApproved'] is False and report['regulatoryComplianceChecked'] is False
    assert report['nodes'] == data['nodes'] and not report['diagnostics'], report.get('diagnostics')
    author = project['bim']['authoring']
    levels = {v['id']: v for v in project['levels']}
    buildings = {v['id']: v for v in project['buildings']}
    types = {v['id']: v for v in project['bim']['types']}
    control = {v['id']: v for v in author['nodes']}
    walls = {v['id']: v for v in author['walls']}
    spaces = {v['id']: v for v in project['spaces']}
    base_walls = {v['id']: v for v in project['walls']}
    raw_stairs, slabs, rooms, doors = {}, {}, {}, {}

    def thickness(item):
        return sum(v['thickness'] for v in types.get(item.get('typeId'), {}).get('construction', {}).get('layers', [])) or item['thickness']

    def world_shape(shape, level_id):
        b = buildings[levels[level_id]['buildingId']]
        return translate(shape, xoff=b['x'], yoff=b['y'])

    def wall_ring(ring, hole=False):
        points, widths = [], []
        for edge in ring:
            wall = walls[edge['wallId']]
            point = control[wall['endNodeId'] if edge['reverse'] else wall['startNodeId']]
            points.append((point['x'], point['y']))
            widths.append(thickness(wall))
        assert max(widths)-min(widths) < EPS, 'This fixture reference assumes one common boundary wall thickness.'
        return Polygon(points).buffer(widths[0]/2 if hole else -widths[0]/2, join_style=2)

    for room in author['rooms']:
        footprint = wall_ring(room['boundary'])
        voids = [wall_ring(ring, True) for ring in room['holeBoundaries']]
        voids.extend(Polygon(ring) for ring in room['extraHoles'])
        footprint = footprint.difference(unary_union(voids))
        # Also verify the persisted derived room boundary used by the browser.
        assert footprint.symmetric_difference(Polygon(room['profile'], room['holes'])).area < EPS
        rooms[room['id']] = {'shape': world_shape(footprint, room['levelId']), 'levelId': room['levelId']}

    for building in buildings.values():
        ordered = sorted((v for v in levels.values() if v['buildingId'] == building['id']), key=lambda v: v['elevation'])
        for lower, upper in zip(ordered, ordered[1:]):
            space = next(s for s in spaces.values() if s['levelId'] == lower['id'] and s['kind'] == 'stair')
            upper_space = next(s for s in spaces.values() if s['levelId'] == upper['id'] and s['kind'] == 'stair')
            assert [space[k] for k in ('x','y','width','depth')] == [upper_space[k] for k in ('x','y','width','depth')]
            rise = upper['elevation']-lower['elevation']
            per_flight = math.ceil(rise/(2*.175)-1e-10)
            riser = rise/(2*per_flight)
            run, span, entry_depth = (per_flight-1)*.28, 2*1.2+.1, 1.2
            x = building['x']+space['x']+(space['width']-span)/2
            y = building['y']+space['y']+entry_depth
            z = lower['elevation']
            left, right, mid = x+.6, x+1.9, z+rise/2
            expected = [[left, y, z]]
            surfaces = []
            for flight, lane, start_y, start_z, direction in [(0,left,y,z,1),(1,right,y+run,mid,-1)]:
                if flight:
                    expected.extend([[left,y+run+.6,mid],[right,y+run+.6,mid],[right,y+run,mid]])
                for step in range(1, per_flight):
                    ya, yb = start_y+direction*(step-1)*.28, start_y+direction*step*.28
                    top = start_z+step*riser
                    expected.extend([[lane,ya,top],[lane,yb,top]])
                    surfaces.append((box(lane-.6,min(ya,yb),lane+.6,max(ya,yb)),top))
                expected.append([lane,start_y+direction*run,start_z+rise/2])
            platform = box(x,y+run,x+span,y+run+1.2)
            surfaces.append((platform,mid))
            retained = world_shape(box(space['x'],space['y'],space['x']+space['width'],space['y']+entry_depth),lower['id'])
            surfaces.extend([(retained,lower['elevation']),(retained,upper['elevation'])])
            rooms[space['id']] = {'shape':retained,'levelId':lower['id']}
            rooms[upper_space['id']] = {'shape':retained,'levelId':upper['id']}
            source_doors = []
            for s in (space,upper_space):
                candidate = []
                for opening in project['openings']:
                    wall = base_walls[opening['wallId']]
                    if wall['levelId'] == s['levelId'] and opening['kind'] == 'door' and abs(wall['y1']-(s['y']-wall['thickness']/2)) < EPS and abs(wall['y2']-wall['y1']) < EPS:
                        candidate.append(opening)
                assert len(candidate) == 1, 'The reference fixture must have one south landing door.'
                source_doors.append(candidate[0])
            stair_id = 'stair-'+space['id']+'-to-'+upper['id']
            host = next(s for s in author['slabs'] if s['replacesDerivedId'] == 'slab-'+lower['id'])
            raw_stairs[stair_id] = {'path':expected,'surfaces':surfaces,'hole':box(x,y,x+span,y+run+1.2),'hostId':host['id'],'rise':rise,'risers':2*per_flight,'riser':riser,'length':rise+2*run+2*.6+1.3,'doorIds':[o['id'] for o in source_doors],'doorHeight':min(o['height'] for o in source_doors),'levels':[lower['id'],upper['id']],'spaces':[space['id'],upper_space['id']]}

    for source in author['slabs']:
        assert source['attachment'] == 'level-top'
        level = levels[source['levelId']]
        footprint = world_shape(Polygon(source['profile'],source['holes']),source['levelId'])
        voids = [v['hole'] for v in raw_stairs.values() if v['hostId'] == source['id']]
        footprint = footprint.difference(unary_union(voids))
        slabs[source['id']] = {'shape':footprint,'bottom':level['elevation']+level['height']-thickness(source),'top':level['elevation']+level['height'],'buildingId':level['buildingId']}

    for source, authored in [(o,False) for o in project['openings']]+[(o,True) for o in author['openings']]:
        if source['kind'] != 'door':
            continue
        wall = (walls if authored else base_walls)[source['wallId']]
        level = levels[wall['levelId']]
        building = buildings[level['buildingId']]
        a, b = ([control[wall['startNodeId']][k] for k in ('x','y')],[control[wall['endNodeId']][k] for k in ('x','y')]) if authored else ([wall['x1'],wall['y1']],[wall['x2'],wall['y2']])
        length = math.dist(a,b)
        tangent = [(b[i]-a[i])/length for i in range(2)]
        normal = [-tangent[1],tangent[0]]
        parameters = types.get(source.get('typeId'),{}).get('parameters',{}) if authored else {}
        width = parameters.get('width',source['width'])
        offset = source['offset']
        if authored and source['anchor'] == 'end':
            offset = length-width-offset
        elif authored and source['anchor'] == 'ratio':
            offset *= length-width
        centre = [building['x']+a[0]+tangent[0]*(offset+width/2),building['y']+a[1]+tangent[1]*(offset+width/2),level['elevation']]
        doors[source['id']] = {'centre':centre,'normal':normal,'tangent':tangent,'thickness':thickness(wall),'width':width-2*parameters.get('frameWidth',.05 if authored else 0),'levelId':level['id'],'kind':wall['kind']}

    stair_reports = {s['id']:s for s in report['stairs']}
    assert set(stair_reports) == set(raw_stairs) and len(raw_stairs) == 2
    stair_checks, headroom_intersections = [], 0
    for stair_id, reference in raw_stairs.items():
        actual = stair_reports[stair_id]
        assert len(actual['path']) == len(reference['path'])
        for p,q in zip(actual['path'],reference['path']):
            for a,b in zip(p,q):
                near(a,b,'Raw source stepped path '+stair_id)
        near(actual['length'],reference['length'],'Stepped path length')
        near(actual['clearWidth'],1.2,'Actual fixture clear flight / landing width')
        near(actual['riserHeight'],reference['riser'],'Actual riser height')
        assert actual['riserCount'] == reference['risers']
        assert [actual['entryDoorId'],actual['exitDoorId']] == reference['doorIds']
        assert actual['slabId'] == reference['hostId']
        vertical = [math.dist(a,b) for a,b in zip(actual['path'],actual['path'][1:]) if abs(a[2]-b[2]) > EPS]
        horizontal = [math.dist(a,b) for a,b in zip(actual['path'],actual['path'][1:]) if abs(a[2]-b[2]) <= EPS]
        assert len(vertical) == 22 and len(horizontal) == 23
        near(sum(vertical),reference['rise'],'Total vertical rise')
        near(sum(horizontal),8.1,'Treads and intermediate landing distance')
        minimum = reference['doorHeight']
        for footprint,top in reference['surfaces']:
            for slab in slabs.values():
                if slab['top'] > top+EPS and footprint.intersection(slab['shape']).area > EPS:
                    headroom_intersections += 1
                    minimum = min(minimum,max(0,slab['bottom']-top))
        near(minimum,2.2,'Independent fixture door / slab headroom')
        near(actual['headroom'],minimum,'Reported stair headroom')
        stair_checks.append({'id':stair_id,'pathPoints':len(actual['path']),'verticalSegments':len(vertical),'horizontalSegments':len(horizontal),'lengthMetres':reference['length'],'clearWidthMetres':1.2,'headroomMetres':minimum,'hostId':reference['hostId']})

    nodes = {n['id']:n for n in data['nodes']}
    edges = {e['id']:e for e in data['edges']}
    checked_edges = {e['id']:e for e in report['edges']}
    assert set(edges) == set(checked_edges), 'No accepted fixture edge may disappear silently.'
    walk_checks = door_checks = floor_support_checks = 0
    for node in nodes.values():
        if node['spaceId']:
            room = rooms[node['spaceId']]
            assert room['shape'].buffer(EPS).covers(Point(node['position'][:2]))
            near(node['position'][2],levels[room['levelId']]['elevation'],'Node on real floor / retained landing')
    for edge in edges.values():
        path = edge['path']
        near(math.dist(path[0],nodes[edge['from']]['position']),0,'Edge starts at associated node')
        near(math.dist(path[-1],nodes[edge['to']]['position']),0,'Edge ends at associated node')
        near(checked_edges[edge['id']]['length'],polyline_length(path),'Independent edge length')
        if edge['kind'] == 'walk':
            room = rooms[edge['spaceId']]
            level = levels[room['levelId']]
            line = LineString([p[:2] for p in path])
            assert room['shape'].buffer(EPS).covers(line), 'Walking path cuts a courtyard / core hole.'
            assert all(abs(p[2]-level['elevation']) < EPS for p in path)
            walk_checks += 1
            lowest = min(l['elevation'] for l in levels.values() if l['buildingId'] == level['buildingId'])
            if level['elevation'] > lowest+EPS:
                floors = unary_union([s['shape'] for s in slabs.values() if s['buildingId'] == level['buildingId'] and abs(s['top']-level['elevation']) < EPS])
                assert floors.buffer(EPS).covers(line), 'Upper-floor path crosses a real slab void.'
                floor_support_checks += 1
        elif edge['kind'] == 'door':
            door = doors[edge['doorId']]
            assert len(path) == 2
            local = [[sum((p[i]-door['centre'][i])*axis[i] for i in range(2)) for axis in (door['tangent'],door['normal'])] for p in path]
            assert local[0][1]*local[1][1] < 0
            for p,(along,across) in zip(path,local):
                near(p[2],door['centre'][2],'Door floor elevation')
                assert abs(along) <= door['width']/2+EPS and door['thickness']/2-EPS <= abs(across) <= door['thickness']/2+.05
            door_checks += 1
        else:
            assert edge['kind'] == 'stair' and edge['stairId'] in raw_stairs
            assert edge['path'] == stair_reports[edge['stairId']]['path']

    # Floyd-Warshall gives an independent all-pairs result, without copying the
    # application's reverse Dijkstra implementation or using its stored lengths.
    identifiers = list(nodes)
    index = {key:i for i,key in enumerate(identifiers)}
    distances = [[0 if i == j else math.inf for j in range(len(nodes))] for i in range(len(nodes))]
    for edge in edges.values():
        i,j = index[edge['from']],index[edge['to']]
        length = polyline_length(edge['path'])
        distances[i][j] = min(distances[i][j],length)
        if not edge['oneWay']:
            distances[j][i] = min(distances[j][i],length)
    for k in range(len(nodes)):
        for i in range(len(nodes)):
            for j in range(len(nodes)):
                distances[i][j] = min(distances[i][j],distances[i][k]+distances[k][j])
    exits = [n for n in nodes.values() if n['kind'] == 'exit']
    assert len(exits) == 1 and exits[0]['spaceId'] is None
    exit_edges = [e for e in edges.values() if exits[0]['id'] in (e['from'],e['to'])]
    assert len(exit_edges) == 1 and exit_edges[0]['kind'] == 'door' and exit_edges[0]['doorId'] == 'A0-D0'
    assert doors['A0-D0']['kind'] == 'external'
    near(exits[0]['position'][2],min(l['elevation'] for l in levels.values()),'Real lowest-floor exterior exit')
    requirement = next(r for r in data['requirements'] if r['kind'] == 'travel-distance')
    assert requirement['threshold'] == 30 and requirement['source'] and requirement['region'] and requirement['effectiveDate']
    result_by_start = {r['startId']:r for r in report['results'] if r['requirementId'] == requirement['id']}
    route_checks, failures = [], 0
    assert len(report['routes']) == 6 and {r['spaceId'] for r in report['routes']} == set(rooms)
    for route in report['routes']:
        expected = min(distances[index[route['startId']]][index[n['id']]] for n in exits)
        assert route['reachable'] and route['exitId'] == exits[0]['id']
        near(route['distance'],expected,'Independent all-pairs route distance')
        near(sum(polyline_length(edges[e]['path']) for e in route['edgeIds']),expected,'Reported route traversed edges')
        passes = expected <= requirement['threshold']+EPS
        result = result_by_start[route['startId']]
        near(result['actual'],expected,'Travel distance result')
        assert result['status'] == ('pass' if passes else 'fail')
        failures += not passes
        route_checks.append({'spaceId':route['spaceId'],'levelId':route['levelId'],'distanceMetres':expected,'reachable':True,'projectThresholdMetres':requirement['threshold'],'thresholdResult':result['status']})
    assert failures == 3 and report['status'] == 'failed'
    assert report['summary']['stairs'] == 2 and report['summary']['reachable'] == 6
    return {'status':'passed','method':'raw fixed-fixture stair coordinates + GEOS room / floor containment + independent Floyd-Warshall','stairs':stair_checks,'walkEdgesChecked':walk_checks,'doorEdgesChecked':door_checks,'upperFloorSupportChecks':floor_support_checks,'fullWidthSlabHeadroomIntersections':headroom_intersections,'routes':route_checks,'reachableStarts':6,'travelDistanceFailuresCorrectlyReported':failures,'projectRuleStatus':report['status'],'engineeringApproved':False,'limitations':['Thresholds are explicit software fixture inputs, not an applicable statutory rule set.','Shortest distances refer to the declared room sample points and the supplied verified graph, not every possible occupied point.','Stair distance uses tread horizontals, riser verticals and a real landing polyline; it is not asserted as a statutory measurement convention.','Slab / door headroom does not include furniture, guardrails, beams, equipment, smoke or occupant dynamics.']}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('project')
    parser.add_argument('report')
    parser.add_argument('--output')
    args = parser.parse_args()
    project = json.loads(pathlib.Path(args.project).read_text())
    engineering = json.loads(pathlib.Path(args.report).read_text())
    result = validate_integrated_spatial(project,engineering.get('spatial',engineering))
    if args.output:
        pathlib.Path(args.output).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))

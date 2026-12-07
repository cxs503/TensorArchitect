#!/usr/bin/env python3
"""Independent authoring acceptance: Shapely 2D analytic quantities and native OCC.
Input directory contains cases.json and one actual IFC per case. No TA JS is
imported by this checker; project geometry is reconstructed from the data contract.
"""
import argparse, json, math, pathlib, hashlib
import ifcopenshell, ifcopenshell.geom, ifcopenshell.validate, ifcopenshell.util.shape
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

def verify_stair_hosts(directory,case):
    """Independent OCC products and formula-derived holes for the fixed U core.
    The stated 175 mm maximum rise / 280 mm tread / 1200 mm landing assumptions
    are the software acceptance basis, not a statutory staircase design rule.
    """
    project=case['project'];author=project['bim']['authoring'];types={t['id']:t for t in project['bim']['types']};levels=sorted(project['levels'],key=lambda l:l['elevation']);objects={o['id']:o for o in case['objects']};registry={o['objectId']:o for o in case['registry']}
    model=ifcopenshell.open(str(directory/case['ifc']));logger=ifcopenshell.validate.json_logger();ifcopenshell.validate.validate(model,logger,express_rules=True);assert not logger.statements,logger.statements[:2]
    settings=ifcopenshell.geom.settings();settings.set('use-world-coords',True);checks=[]
    for object_id,record in objects.items():
        entity=model.by_guid(registry[object_id]['ifcGuid'])
        if record.get('assembly'):assert entity.Representation is None;continue
        shape=ifcopenshell.geom.create_shape(settings,entity);volume=ifcopenshell.util.shape.get_volume(shape.geometry);expected=record['quantities']['netVolume'];assert abs(volume-expected)<=max(1e-6,abs(expected)*1e-7),(object_id,volume,expected)
        checks.append({'objectId':object_id,'ifcClass':entity.is_a(),'occVolume':volume,'volumeAbsoluteError':abs(volume-expected)})
    holes=[]
    for lower,upper in zip(levels,levels[1:]):
        spaces=[s for s in project['spaces'] if s['levelId']==lower['id'] and s['kind']=='stair'];assert len(spaces)==1
        space=spaces[0];assert any(s['levelId']==upper['id'] and all(s[k]==space[k] for k in ['x','y','width','depth']) for s in project['spaces'])
        half_risers=math.ceil((upper['elevation']-lower['elevation'])/(2*.175)-1e-10);run=(half_risers-1)*.28;hole_width=2*1.2+.1;hole_depth=run+1.2
        hole=box(space['x']+(space['width']-hole_width)/2,space['y']+1.2,space['x']+(space['width']+hole_width)/2,space['y']+1.2+hole_depth)
        slab=next(s for s in author['slabs'] if s['replacesDerivedId']=='slab-'+lower['id']);polygon=Polygon(slab['profile'],slab['holes']);assert polygon.contains(hole)
        poly=polygon.difference(hole);thickness=sum(l['thickness'] for l in types[slab['typeId']]['construction']['layers']);quantity=objects[slab['id']]['quantities'];assert abs(quantity['area']-poly.area)<1e-7;assert abs(quantity['netVolume']-poly.area*thickness)<1e-7
        hosts=[r for r in model.by_type('IfcRelVoidsElement') if r.RelatingBuildingElement.GlobalId==registry[slab['id']]['ifcGuid']];assert len(hosts)==1
        void=ifcopenshell.geom.create_shape(settings,hosts[0].RelatedOpeningElement);volume=ifcopenshell.util.shape.get_volume(void.geometry)
        # IFC boolean cutters intentionally overrun each host face by 10 mm;
        # removed material still equals hole area times actual slab thickness.
        assert abs(volume-hole.area*(thickness+.02))<1e-6
        elevations=list(void.geometry.verts)[2::3];assert abs(min(elevations)-(lower['elevation']+lower['height']-thickness-.01))<1e-6;assert abs(max(elevations)-(lower['elevation']+lower['height']+.01))<1e-6
        holes.append({'hostId':slab['id'],'sourceSlabId':slab['replacesDerivedId'],'holeArea':hole.area,'hostThickness':thickness,'remainingSlabArea':poly.area,'removedMaterialVolume':hole.area*thickness,'ifcCutterOverrunPerFace':.01,'occOpeningCutterVolume':volume})
    assert len(model.by_type('IfcStairFlight'))==2*(len(levels)-1)
    return {'name':case['name'],'schemaErrors':0,'representedProductChecks':len(checks),'flightCount':len(model.by_type('IfcStairFlight')),'holes':holes,'checks':checks,'ifcSHA256':hashlib.sha256((directory/case['ifc']).read_bytes()).hexdigest()}

def verify(directory):
    directory=pathlib.Path(directory)
    cases=json.loads((directory/'cases.json').read_text())
    report={'status':'passed','method':'Shapely polygon and offset geometry + native IfcOpenShell OCC','tolerance':{'absoluteVolume':1e-6,'relativeVolume':1e-7,'absoluteArea':2e-5},'cases':[]}
    for case in cases:
        project=case['project']; author=project['bim']['authoring']; types={t['id']:t for t in project['bim']['types']}; levels={l['id']:l for l in project['levels']}; nodes={n['id']:n for n in author['nodes']}; walls={w['id']:w for w in author['walls']}; by_id={o['id']:o for o in case['objects']}
        model=ifcopenshell.open(str(directory/case['ifc'])); logger=ifcopenshell.validate.json_logger();ifcopenshell.validate.validate(model,logger,express_rules=True)
        if logger.statements:raise AssertionError('IFC schema: '+str(logger.statements[:3]))
        registry={v['objectId']:v for v in case['registry']}; settings=ifcopenshell.geom.settings();settings.set('use-world-coords',True)
        def clear_height(level_id):
            level=levels[level_id];slabs=[s for s in author['slabs'] if s['levelId']==level_id and s['attachment']=='level-top'];thickness=level['slabThickness']
            if len(slabs)==1:thickness=sum(x['thickness'] for x in types.get(slabs[0]['typeId'],{}).get('construction',{}).get('layers',[])) or slabs[0]['thickness']
            return level['height']-thickness
        def dimensions(w):
            t=types.get(w['typeId'],{});thickness=sum(x['thickness'] for x in t.get('construction',{}).get('layers',[])) or w['thickness']; l=levels[w['levelId']];height=clear_height(w['levelId']) if w['heightMode']=='level' else w['height'];a=nodes[w['startNodeId']];b=nodes[w['endNodeId']];span=math.hypot(b['x']-a['x'],b['y']-a['y']);return span,thickness,height
        def opening(o):
            w=walls[o['wallId']];span,thickness,height=dimensions(w);p=types.get(o['typeId'],{}).get('parameters',{});width=p.get('width',o['width']);h=p.get('height',o['height']);offset=o['offset'] if o['anchor']=='start' else span-o['offset']-width if o['anchor']=='end' else o['offset']*(span-width);return width,h,offset,p
        expected={}
        for w in author['walls']:
            span,t,h=dimensions(w);holes=[]
            for o in author['openings']:
                if o['wallId']==w['id']:
                    width,height,offset,_=opening(o);holes.append(box(offset,o['sill'],offset+width,o['sill']+height))
            shape=box(0,0,span,h).difference(unary_union(holes));expected[w['id']]={'volume':shape.area*t,'area':shape.area,'surfaceArea':2*shape.area+shape.length*t}
        for o in author['openings']:
            w,h,_,p=opening(o);f=p.get('frameWidth',.05);t=p.get('frameDepth',min(.08,dimensions(walls[o['wallId']])[1]));pt=p.get('panelThickness',.012 if o['kind']=='window' else .04);bottom=f if o['kind']=='window' else 0
            frame_area=2*f*h+(w-2*f)*(f+bottom);panel_area=(w-2*f)*(h-f-bottom);expected[o['id']]={'volume':frame_area*t+panel_area*pt,'area':w*h}
        def boundary(ring,hole=False):
            lines=[]
            for edge in ring:
                w=walls[edge['wallId']];node=nodes[w['endNodeId'] if edge['reverse'] else w['startNodeId']];lines.append((node['x'],node['y']))
            thicknesses=[dimensions(walls[e['wallId']])[1] for e in ring]
            assert max(thicknesses)-min(thicknesses)<1e-10,'fixture reference requires a common wall thickness'
            # GEOS performs offset/intersection independently of the JS line solver.
            return Polygon(lines).buffer(thicknesses[0]/2 if hole else -thicknesses[0]/2,join_style=2)
        for room in author['rooms']:
            poly=boundary(room['boundary']) if room['boundary'] else Polygon(room['profile'])
            holes=[boundary(ring,True) for ring in room.get('holeBoundaries',[])] if room.get('holeBoundaries') else [Polygon(h) for h in room['holes']]
            poly=poly.difference(unary_union(holes));height=clear_height(room['levelId']);expected[room['id']]={'volume':poly.area*height,'area':poly.area,'surfaceArea':2*poly.area+poly.length*height}
        for slab in author['slabs']:
            layers=types.get(slab['typeId'],{}).get('construction',{}).get('layers',[]);t=sum(x['thickness'] for x in layers) or slab['thickness'];poly=Polygon(slab['profile'],slab['holes']);expected[slab['id']]={'volume':poly.area*t,'area':poly.area,'surfaceArea':2*poly.area+poly.length*t}
        checks=[]
        for object_id,reference in expected.items():
            entry=by_id[object_id];entity=model.by_guid(registry[object_id]['ifcGuid']);shape=ifcopenshell.geom.create_shape(settings,entity);occ_volume=ifcopenshell.util.shape.get_volume(shape.geometry);occ_area=ifcopenshell.util.shape.get_area(shape.geometry)
            def close(a,b,tolerance):return abs(a-b)<=max(tolerance,abs(b)*1e-7)
            assert close(entry['quantities']['netVolume'],reference['volume'],1e-6),(object_id,'JS volume',entry['quantities'],reference)
            assert close(occ_volume,reference['volume'],1e-6),(object_id,'OCC volume',occ_volume,reference)
            assert close(entry['quantities']['area'],reference['area'],1e-6),(object_id,'area')
            if 'surfaceArea' in reference:
                assert close(entry['quantities']['surfaceArea'],reference['surfaceArea'],2e-5),(object_id,'JS surface',entry['quantities']['surfaceArea'],reference['surfaceArea'])
                assert close(occ_area,reference['surfaceArea'],2e-5),(object_id,'OCC surface',occ_area,reference['surfaceArea'])
            checks.append({'objectId':object_id,'ifcClass':entity.is_a(),'referenceVolume':reference['volume'],'occVolume':occ_volume,'volumeAbsoluteError':abs(occ_volume-reference['volume'])})
        layer_uses=model.by_type('IfcMaterialLayerSetUsage');assert len(layer_uses)==len(author['walls'])+len(author['slabs'])
        report['cases'].append({'name':case['name'],'objects':len(checks),'schemaErrors':0,'materialLayerUsages':len(layer_uses),'hostedVoids':len(model.by_type('IfcRelVoidsElement')),'checks':checks,'ifcSHA256':hashlib.sha256((directory/case['ifc']).read_bytes()).hexdigest()})
    report['objectChecks']=sum(c['objects'] for c in report['cases'])
    stair_file=directory/'stair-case.json'
    if stair_file.exists():report['stairHostCase']=verify_stair_hosts(directory,json.loads(stair_file.read_text()))
    return report

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('directory');parser.add_argument('--output');args=parser.parse_args();report=verify(args.directory);output=json.dumps(report,ensure_ascii=False,indent=2)+'\n';
    if args.output:pathlib.Path(args.output).write_text(output)
    print(json.dumps({'status':report['status'],'cases':len(report['cases']),'objectChecks':report['objectChecks']}))

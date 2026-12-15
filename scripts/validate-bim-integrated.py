#!/usr/bin/env python3
"""Independent integrated fixture: raw source formulas / GEOS, native OCC,
material arithmetic, actual DXF/SVG documents and delivered ZIP bytes.
No JavaScript geometry routine is imported by this verifier.
"""
import argparse, datetime, hashlib, importlib.util, io, json, math, pathlib
import ifcopenshell, ifcopenshell.geom, ifcopenshell.validate
from ifcopenshell import ifcopenshell_wrapper as wrapper
from shapely.geometry import Polygon, LineString, box
from shapely.ops import unary_union

def load_reader():
    spec=importlib.util.spec_from_file_location('bim_file_reader',pathlib.Path(__file__).with_name('validate-bim-files.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def near(a,b,label,tolerance=1e-6):
    assert math.isfinite(a) and math.isfinite(b) and abs(a-b)<=max(tolerance,abs(b)*1e-7),(label,a,b)

def references(project,reader):
    """Reconstruct fixture quantities from editable parameters, not JS outputs."""
    a=project['bim']['authoring'];types={v['id']:v for v in project['bim']['types']};levels={v['id']:v for v in project['levels']};nodes={v['id']:v for v in a['nodes']};walls={v['id']:v for v in a['walls']};expected={};holes={};dimensions={}
    def thickness(item):return sum(l['thickness'] for l in types.get(item.get('typeId'),{}).get('construction',{}).get('layers',[])) or item['thickness']
    def clear(level_id):return levels[level_id]['height']-thickness(next(s for s in a['slabs'] if s['levelId']==level_id and s['attachment']=='level-top'))
    def wall_dims(w):
        p=nodes[w['startNodeId']];q=nodes[w['endNodeId']];return math.hypot(q['x']-p['x'],q['y']-p['y']),thickness(w),clear(w['levelId']) if w['heightMode']=='level' else w['height']
    def opening(o):
        w=walls[o['wallId']];length,thick,height=wall_dims(w);p=types.get(o['typeId'],{}).get('parameters',{});width=p.get('width',o['width']);h=p.get('height',o['height']);offset=o['offset'] if o['anchor']=='start' else length-width-o['offset'] if o['anchor']=='end' else (length-width)*o['offset'];return width,h,offset,p
    for w in a['walls']:
        length,t,h=wall_dims(w);voids=[]
        for o in a['openings']:
            if o['wallId']==w['id']:
                width,height,offset,_=opening(o);voids.append(box(offset,o['sill'],offset+width,o['sill']+height))
        poly=box(0,0,length,h).difference(unary_union(voids));expected[w['id']]={'volume':poly.area*t,'area':poly.area,'surfaceArea':2*poly.area+poly.length*t};dimensions[w['id']]=length
    for o in a['openings']:
        w,h,_,p=opening(o);f=p.get('frameWidth',.05);t=p.get('frameDepth',min(.08,wall_dims(walls[o['wallId']])[1]));pt=p.get('panelThickness',.012 if o['kind']=='window' else .04);bottom=f if o['kind']=='window' else 0
        expected[o['id']]={'volume':(2*f*h+(w-2*f)*(f+bottom))*t+(w-2*f)*(h-f-bottom)*pt,'area':w*h};dimensions[o['id']]=w
    def boundary(ring,hole=False):
        coords=[];widths=[]
        for edge in ring:
            w=walls[edge['wallId']];n=nodes[w['endNodeId'] if edge['reverse'] else w['startNodeId']];coords.append((n['x'],n['y']));widths.append(thickness(w))
        assert max(widths)-min(widths)<1e-9,'Acceptance fixture uses common boundary thickness'
        return Polygon(coords).buffer(widths[0]/2 if hole else -widths[0]/2,join_style=2)
    for r in a['rooms']:
        shape=boundary(r['boundary']) if r['boundary'] else Polygon(r['profile']);voids=[boundary(ring,True) for ring in r['holeBoundaries']]+[Polygon(h) for h in r['extraHoles']] if r['holeBoundaries'] else [Polygon(h) for h in r['holes']]
        shape=shape.difference(unary_union(voids));height=clear(r['levelId']);expected[r['id']]={'volume':shape.area*height,'area':shape.area,'surfaceArea':2*shape.area+shape.length*height}
    for b in project['buildings']:
        storeys=sorted([l for l in levels.values() if l['buildingId']==b['id']],key=lambda l:l['elevation'])
        for lower,upper in zip(storeys,storeys[1:]):
            s=next(s for s in project['spaces'] if s['levelId']==lower['id'] and s['kind']=='stair');rise=upper['elevation']-lower['elevation'];per_flight=math.ceil(rise/(2*.175)-1e-10);run=(per_flight-1)*.28;span=2*1.2+.1;riser=rise/(2*per_flight)
            hole=box(s['x']+(s['width']-span)/2,s['y']+1.2,s['x']+(s['width']+span)/2,s['y']+1.2+run+1.2);host=next(v for v in a['slabs'] if v['replacesDerivedId']=='slab-'+lower['id']);holes[host['id']]={'shape':hole,'thickness':thickness(host),'level':lower,'sourceSlabId':host['replacesDerivedId']}
            stair_id='stair-'+s['id']+'-to-'+upper['id']
            for i in [1,2]:expected[stair_id+'-flight-'+str(i)]={'volume':(per_flight-1)*1.2*.28*(riser+.15)}
            expected[stair_id+'-landing']={'volume':span*1.2*.18,'area':span*1.2}
    for slab in a['slabs']:
        shape=Polygon(slab['profile'],slab['holes']);thick=thickness(slab)
        if slab['id'] in holes:
            assert shape.contains(holes[slab['id']]['shape']);shape=shape.difference(holes[slab['id']]['shape'])
        expected[slab['id']]={'volume':shape.area*thick,'area':shape.area,'surfaceArea':2*shape.area+shape.length*thick}
    base_walls={w['id']:w for w in project['walls']}
    for w in project['walls']:
        length=math.hypot(w['x2']-w['x1'],w['y2']-w['y1']);voids=[box(o['offset'],o['sill'],o['offset']+o['width'],o['sill']+o['height']) for o in project['openings'] if o['wallId']==w['id']];poly=box(0,0,length,w['height']).difference(unary_union(voids));expected[w['id']]={'volume':poly.area*w['thickness'],'area':poly.area,'surfaceArea':2*poly.area+poly.length*w['thickness']}
    for o in project['openings']:
        t=min(.05,base_walls[o['wallId']]['thickness']/4);expected[o['id']]={'volume':o['width']*o['height']*t,'area':o['width']*o['height']}
    for s in project['spaces']:expected[s['id']]={'volume':s['width']*s['depth']*clear(s['levelId']),'area':s['width']*s['depth']}
    for e in project['bim']['elements']:
        r=reader.source_geometry(e,project);expected[e['id']]={'volume':r['netVolume'],'area':r['netArea'],'surfaceArea':r['surfaceArea']}
    return expected,holes,dimensions

def drawing_validation(files,project,registry,dimensions,reader,project_key):
    import ezdxf
    from lxml import etree
    index=json.loads(files['BIM-drawings-index.json']);assert index['projectId']==project['id'] and index['projectRevision']==project['revision']
    coordination, room_reports = reader.room_pages(files, project, index, project_key)
    assert len(coordination)==len(project['levels'])+4*len(project['buildings'])
    valid={r['objectId'] for r in registry}|{g['id'] for g in project['bim']['authoring']['grids']};ns={'s':'http://www.w3.org/2000/svg'};line_count=dimension_count=hatch_count=hatch_containment=incoming_plans=stair_hole_plan_edges=0;sheets=[]
    author=project['bim']['authoring'];auth_walls={w['id']:w for w in author['walls']};base_walls={w['id']:w for w in project['walls']};nodes={n['id']:n for n in author['nodes']};types={t['id']:t for t in project['bim']['types']};levels={l['id']:l for l in project['levels']};buildings={b['id']:b for b in project['buildings']}
    def wall_material(object_id,cut):
        w=auth_walls.get(object_id) or base_walls.get(object_id)
        if not w:return None
        l=levels[w['levelId']];b=buildings[l['buildingId']];height=cut-l['elevation'];auth=object_id in auth_walls
        p,q=([nodes[w['startNodeId']]['x'],nodes[w['startNodeId']]['y']],[nodes[w['endNodeId']]['x'],nodes[w['endNodeId']]['y']]) if auth else ([w['x1'],w['y1']],[w['x2'],w['y2']]);length=math.dist(p,q);ux=(q[0]-p[0])/length;uy=(q[1]-p[1])/length;thick=sum(v['thickness'] for v in types.get(w.get('typeId'),{}).get('construction',{}).get('layers',[])) or w['thickness']
        def rectangle(start,end):return Polygon([(b['x']+p[0]+u*ux-v*uy,b['y']+p[1]+u*uy+v*ux) for u,v in [(start,-thick/2),(end,-thick/2),(end,thick/2),(start,thick/2)]])
        holes=[]
        for o in (author['openings'] if auth else project['openings']):
            if o['wallId']!=object_id:continue
            parameters=types.get(o.get('typeId'),{}).get('parameters',{});width=parameters.get('width',o['width']);h=parameters.get('height',o['height']);offset=o['offset']
            if auth and o['anchor']=='end':offset=length-width-offset
            elif auth and o['anchor']=='ratio':offset=(length-width)*offset
            if o['sill']<height<o['sill']+h:holes.append(rectangle(offset,offset+width))
        return rectangle(0,length).difference(unary_union(holes))
    for sheet in coordination:
        svg=etree.fromstring(files[sheet['svg']],etree.XMLParser(resolve_entities=False,no_network=True));assert svg.get('width')=='420mm' and svg.get('height')=='297mm';near(float(svg.get('data-scale')),sheet['scale'],'A3 scale');metadata=json.loads(svg.find('s:metadata',ns).text);assert metadata['bounds']==sheet['bounds'] and metadata['objectIds']==sheet['objectIds'];assert metadata['dimensionDisplayPrecisionMm']==1;assert set(sheet['objectIds'])<=valid
        doc=ezdxf.read(io.StringIO(files[sheet['dxf']].decode('utf8')));audit=doc.audit();assert not audit.errors and not audit.fixes;assert doc.header['$INSUNITS']==4;lines=[]
        for entity in doc.modelspace():
            assert entity.has_xdata('TA_BIM');attrs=dict(str(t.value).split('=',1) for t in entity.get_xdata('TA_BIM') if t.code==1000);assert attrs['projectId']==project['id'] and attrs['objectId'] in valid and attrs['viewId']==sheet['id'];assert attrs['projection']=='wireframe-no-hidden-line-removal'
            if attrs['role']=='dimension-value':
                near(float(attrs['measurementMetres']),dimensions[attrs['objectId']],'DXF independent source dimension');near(float(entity.dxf.text),math.floor(dimensions[attrs['objectId']]*1000+.5),'DXF rounded millimetre display');assert -90<entity.dxf.rotation<=90,'Upside-down dimension';dimension_count+=1
            if attrs['role']=='hatch':
                hatch_count+=1
                if svg.get('data-kind')=='plan':
                    footprint=wall_material(attrs['objectId'],float(svg.get('data-cut-position')))
                    if footprint is not None:
                        segment=LineString([[v/1000 for v in list(point)[:2]] for point in [entity.dxf.start,entity.dxf.end]]);assert footprint.buffer(1e-7).covers(segment),'Hatch crosses source wall opening '+attrs['objectId'];hatch_containment+=1
            if entity.dxftype()=='LINE' and attrs['role'] not in ('dimension','drawing-header'):lines.append((attrs,list(entity.dxf.start)[:2],list(entity.dxf.end)[:2]))
        svg_lines=svg.findall(".//s:g[@id='bim-model-geometry']/s:line",ns);assert len(svg_lines)==len(lines);lower,upper=sheet['bounds']['min'],sheet['bounds']['max'];factor=1000/sheet['scale'];origin=[25+(362-(upper[0]-lower[0])*factor)/2,43+(187-(upper[1]-lower[1])*factor)/2]
        for element,(attrs,p,q) in zip(svg_lines,lines):
            assert element.get('data-object-id')==attrs['objectId'] and element.get('data-role')==attrs['role']
            for point,xattr,yattr in [(p,'x1','y1'),(q,'x2','y2')]:
                world=[lower[0]+(float(element.get(xattr))-origin[0])/factor,upper[1]-(float(element.get(yattr))-origin[1])/factor]
                for actual,expected in zip(point,world):near(actual,expected*1000,'SVG / DXF world millimetres',max(1e-4,sheet['scale']*1e-7))
            line_count+=1
        for element in svg.findall(".//s:text[@data-role='dimension-value']",ns):
            expected=dimensions[element.get('data-object-id')];near(float(element.get('data-measurement-metres')),expected,'SVG independent source dimension');near(float(element.text),math.floor(expected*1000+.5),'SVG rounded millimetre display')
        for axis,role in [(0,'horizontal-dimension'),(1,'vertical-dimension')]:
            element=svg.find(".//s:text[@data-role='"+role+"']",ns);expected=upper[axis]-lower[axis];near(float(element.get('data-measurement-metres')),expected,'SVG exact overall bounds');near(float(element.text.removesuffix(' mm')),math.floor(expected*1000+.5),'SVG rounded overall display')
        if sheet['view']['kind']=='plan':
            level=levels[sheet['view']['levelId']];building=buildings[level['buildingId']];ordered=sorted((l for l in levels.values() if l['buildingId']==building['id']),key=lambda l:l['elevation']);position=ordered.index(level)
            if position:
                lower_level=ordered[position-1];space=next(s for s in project['spaces'] if s['levelId']==lower_level['id'] and s['kind']=='stair');stair_id='stair-'+space['id']+'-to-'+level['id'];host=next(s for s in author['slabs'] if s['replacesDerivedId']=='slab-'+lower_level['id']);required={stair_id+'-flight-1',stair_id+'-flight-2',stair_id+'-landing',host['id']};assert required<={attrs['objectId'] for attrs,_,_ in lines},'Upper plan omits actual incoming stairs / floor host'
                per_flight=math.ceil((level['elevation']-lower_level['elevation'])/(2*.175)-1e-10);span=2*1.2+.1;x=building['x']+space['x']+(space['width']-span)/2;y=building['y']+space['y']+1.2;depth=(per_flight-1)*.28+1.2;ring=[(x,y),(x+span,y),(x+span,y+depth),(x,y+depth)];host_lines=[(a,b) for attrs,a,b in lines if attrs['objectId']==host['id'] and attrs['role']=='projection']
                for p,q in zip(ring,ring[1:]+ring[:1]):
                    a,b=([v*1000 for v in point] for point in (p,q));assert any(min(math.dist(a,c)+math.dist(b,d),math.dist(a,d)+math.dist(b,c))<1e-4 for c,d in host_lines),'Upper plan omits actual retained floor hole boundary';stair_hole_plan_edges+=1
                incoming_plans+=1
        sheets.append({'id':sheet['id'],'scale':sheet['scale'],'modelLines':len(lines),'dxfAuditErrors':0,'dxfAuditFixes':0})
    assert b'window.print()' in files['BIM-drawing-book.html'];assert dimension_count>0 and hatch_count>0 and hatch_containment>0
    return {'status':'passed','reader':'lxml + ezdxf + Shapely','sheets':sheets+room_reports,'roomPages':room_reports,'crossFormatLines':line_count,'independentDimensions':dimension_count,'dimensionDisplayPrecisionMm':1,'dimensionMetadata':'unrounded source measurement','incomingStairPlanViews':incoming_plans,'independentStairHolePlanEdges':stair_hole_plan_edges,'hatchLines':hatch_count,'independentWallHatchContainmentChecks':hatch_containment,'printableBook':'A3 landscape HTML','projection':'wireframe-no-hidden-line-removal'}

def verify(directory):
    directory=pathlib.Path(directory);reader=load_reader();files,project,integrity=reader.read_delivery(directory/'bim-integrated-delivery.zip');case=json.loads((directory/'case.json').read_text());assert project==case['project'];quantities=json.loads(files['quantities.json']);registry=json.loads(files['ifc-guid-registry.json']);reg={r['objectId']:r for r in registry};objects={o['id']:o for o in case['objects']};rows={r['id']:r for r in quantities['rows']};assert objects.keys()==rows.keys()
    model=ifcopenshell.file.from_string(files['model.ifc'].decode('utf8'));logger=ifcopenshell.validate.json_logger();ifcopenshell.validate.validate(model,logger,express_rules=True);assert not logger.statements,logger.statements[:3]
    settings=ifcopenshell.geom.settings();settings.set('iterator-output',wrapper.NATIVE);settings.set('use-world-coords',True)
    def measure(entity):
        owner=ifcopenshell.geom.create_shape(settings,entity);body=owner.geometry.as_compound();assert body.is_manifold(),entity;return body.volume().to_double(),body.area().to_double()
    expected,holes,dimensions=references(project,reader);assert set(expected)=={o['id'] for o in objects.values() if not o['assembly']};checks=[];qto_count=0;material_count=0;material_layers=[]
    materials={m['id']:m for m in project['bim']['materials']};types={t['id']:t for t in project['bim']['types']}
    for object_id,o in objects.items():
        entity=model.by_guid(reg[object_id]['ifcGuid']);assert entity.is_a()==reg[object_id]['ifcClass'];row=rows[object_id]
        if o['assembly']:assert entity.Representation is None and not row['physical'];continue
        reference=expected[object_id];volume,area=measure(entity);near(volume,reference['volume'],'OCC / independent source '+object_id);near(row['netVolume'],reference['volume'],'JS / independent source '+object_id)
        if 'area' in reference:near(row['area'],reference['area'],'JS area '+object_id)
        if 'surfaceArea' in reference:near(area,reference['surfaceArea'],'OCC surface '+object_id);near(row['surfaceArea'],reference['surfaceArea'],'JS surface '+object_id)
        qsets=reader.quantity_sets(entity);net_volumes=[q['NetVolume'][3] for q in qsets.values() if 'NetVolume' in q]
        for value in net_volumes:near(value,reference['volume'],'IFC QTO '+object_id)
        if o['source'] in ['authoring','bim']:assert net_volumes,'Missing IFC net volume '+object_id
        if net_volumes:qto_count+=1
        if row['physical']:
            assert o['materialId'];relations=[r.RelatingMaterial for r in entity.HasAssociations if r.is_a('IfcRelAssociatesMaterial')];assert len(relations)==1;layers=types.get(o['typeId'],{}).get('construction',{}).get('layers',[])
            if layers:
                usage=relations[0];assert usage.is_a('IfcMaterialLayerSetUsage');actual=usage.ForLayerSet.MaterialLayers;assert len(actual)==len(layers)
                for index,(source,target) in enumerate(zip(layers,actual)):
                    assert target.Material.Category==source['materialId'];near(target.LayerThickness,source['thickness'],'IFC layer thickness');layer_volume=reference['volume']*source['thickness']/sum(l['thickness'] for l in layers);material_layers.append({'objectId':object_id,'layerIndex':index,'materialId':source['materialId'],'netVolume':layer_volume})
                material_rows=[(materials[l['materialId']],reference['volume']*l['thickness']/sum(v['thickness'] for v in layers)) for l in layers]
            else:
                assert relations[0].is_a('IfcMaterial') and relations[0].Category==o['materialId'];material_rows=[(materials[o['materialId']],reference['volume'])]
            for key in ['mass','cost','carbon']:
                values=[None if (m['density'] is None if key=='mass' else m['unitCost'] is None if key=='cost' else m['density'] is None or m['carbonFactor'] is None) else v*(m['density'] if key=='mass' else m['unitCost'] if key=='cost' else m['density']*m['carbonFactor']) for m,v in material_rows]
                if any(v is None for v in values):assert row[key] is None
                else:near(row[key],sum(values),'weighted material '+key+' '+object_id)
                if layers:near(row['known'+key[0].upper()+key[1:]],sum(v or 0 for v in values),'partial known '+key+' '+object_id)
            material_count+=1
        checks.append({'id':object_id,'ifcClass':entity.is_a(),'referenceVolume':reference['volume'],'occNativeVolume':volume,'volumeAbsoluteError':abs(volume-reference['volume']),'ifcNetVolumeQto':bool(net_volumes)})
    actual_layers={(r['objectId'],r['layerIndex']):r for r in quantities['materialLayers']};assert len(actual_layers)==len(material_layers)
    for layer in material_layers:
        actual=actual_layers[(layer['objectId'],layer['layerIndex'])];assert actual['materialId']==layer['materialId'];near(actual['netVolume'],layer['netVolume'],'material layer volume')
    near(quantities['totals']['netVolume'],sum(expected[o['id']]['volume'] for o in objects.values() if rows[o['id']]['physical']),'total physical volume');assert quantities['totals']['unknownMassCount']==0
    hole_checks=[]
    for object_id,h in holes.items():
        entity=model.by_guid(reg[object_id]['ifcGuid']);relations=[r for r in model.by_type('IfcRelVoidsElement') if r.RelatingBuildingElement==entity];assert len(relations)==1;volume,_=measure(relations[0].RelatedOpeningElement);near(volume,h['shape'].area*(h['thickness']+.02),'actual IFC stair cutter');assert h['sourceSlabId'] not in objects
        hole_checks.append({'hostId':object_id,'sourceSlabId':h['sourceSlabId'],'area':h['shape'].area,'slabThickness':h['thickness'],'removedMaterialVolume':h['shape'].area*h['thickness'],'cuttingSolidVolume':volume,'overrunPerFace':.01})
    assert len(model.by_type('IfcStairFlight'))==4 and len(hole_checks)==2
    for stair in model.by_type('IfcStair'):
        parts=[item for r in stair.IsDecomposedBy for item in r.RelatedObjects];assert sum(p.is_a('IfcStairFlight') for p in parts)==2 and sum(p.is_a('IfcSlab') for p in parts)==1
    bcf_path=directory/'issues.bcfzip';bcf_path.write_bytes(files['issues.bcfzip']);bcf=reader.validate_bcf(bcf_path,{e.GlobalId for e in model.by_type('IfcRoot')})
    schedules=reader.validate_schedules(files,project,registry,quantities);drawings=drawing_validation(files,project,registry,dimensions,reader,case['projectKey'])
    spec=importlib.util.spec_from_file_location('integrated_spatial_reference',pathlib.Path(__file__).with_name('validate-bim-integrated-spatial.py'));spatial_module=importlib.util.module_from_spec(spec);spec.loader.exec_module(spatial_module);engineering=json.loads((directory/'engineering-report.json').read_text());spatial=spatial_module.validate_integrated_spatial(project,engineering['spatial'])
    return {'kind':'integrated-bim-independent-acceptance','schemaVersion':1,'status':'passed','executedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'engineeringApproved':False,'projectId':project['id'],'sourceProjectSHA256':hashlib.sha256(files['project.tensorarchitect-building.json']).hexdigest(),'reader':{'ifc':'IfcOpenShell '+ifcopenshell.version,'geometry':'native OpenCascade manifold bodies, analytic volume / area; not tessellation','reference':'raw parameter formulas and Shapely / GEOS polygon offsets and subtraction'},'objects':len(objects),'physicalObjects':material_count,'representedProductChecks':len(checks),'ifcSchemaErrors':0,'ifcQuantityProducts':qto_count,'materialLayerRows':len(material_layers),'totals':quantities['totals'],'checks':checks,'stairVoids':hole_checks,'delivery':integrity,'bcf':bcf,'schedules':schedules,'drawings':drawings,'spatialIndependent':spatial,'limitations':['This is a fixed software acceptance model, not a project design or regulatory approval.','Material rates, density and carbon factors are explicitly declared assumptions; unknown unit rates and carbon factors remain null.','Physical quantities do not deduct intersections between different components.','Two-sided IFC stair cutters extend 10 mm beyond each host face; removed material uses the real slab thickness.','Drawings are measured coordination wireframes without hidden-line removal or native CAD associative dimensions.','Separate engineering reports retain their own association, assumptions and approval status.']}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('directory');parser.add_argument('--output',required=True);args=parser.parse_args();report=verify(args.directory);pathlib.Path(args.output).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'status':report['status'],'objects':report['objects'],'physicalObjects':report['physicalObjects'],'occProducts':report['representedProductChecks'],'layers':report['materialLayerRows'],'drawingLines':report['drawings']['crossFormatLines']}))

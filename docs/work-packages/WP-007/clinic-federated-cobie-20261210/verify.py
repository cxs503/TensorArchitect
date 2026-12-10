"""Independent receipt checks using raw Excel XML, IFC geometry and the saved project."""
from collections import Counter
from pathlib import Path
from zipfile import ZipFile
from io import BytesIO
import hashlib,json,re,sys
import xml.etree.ElementTree as ET
import ifcopenshell,ifcopenshell.geom,ifcopenshell.util.shape,numpy as np

root=Path(sys.argv[1]);read=lambda name:json.loads((root/name).read_text())
r=read('component-review.json')
key='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
rel='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
def component_cells(raw):
    with ZipFile(BytesIO(raw)) as z:
        workbook=ET.fromstring(z.read('xl/workbook.xml'))
        sheet=next(x for x in workbook.iter(key+'sheet') if x.get('name')=='Component')
        relationships=ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
        target=next(x.get('Target') for x in relationships if x.get('Id')==sheet.get(rel))
        part=target.lstrip('/') if target.startswith('/') else 'xl/'+target
        shared=[''.join(t.text or '' for t in el.iter(key+'t')) for el in ET.fromstring(z.read('xl/sharedStrings.xml'))]
        table={}
        with z.open(part) as stream:
            for _,row in ET.iterparse(stream,events=('end',)):
                if row.tag!=key+'row':continue
                vals={}
                for cell in row.findall(key+'c'):
                    column=re.match(r'[A-Z]+',cell.get('r'))[0]; v=cell.findtext(key+'v')
                    if v is not None:vals[column]=shared[int(v)] if cell.get('t')=='s' else v
                if vals:table[int(row.get('r'))]=vals
                row.clear()
        header=table.pop(1)
        return {n:{header[k]:v for k,v in cells.items() if k in header} for n,cells in table.items()}

with ZipFile(root/'project-received.zip') as z:
    docs=json.loads(z.read('source-files.json'));manifest=json.loads(z.read('manifest.json'))
    assert manifest['projectId']==r['projectId'] and manifest['sourceRevision']>r['sourceRevision']
    assert len(docs)==8
    by_id={d['documentId']:d for d in docs}
    for s in r['sources']:
        d=by_id[s['documentId']];assert d['originalName']==s['originalName'] and d['sha256']==s['sha256']
        raw=z.read(d['path']);assert hashlib.sha256(raw).hexdigest()==s['sha256']
    att=next(d for d in docs if d['originalName']=='component-review.json')
    assert z.read(att['path'])==(root/'component-review.json').read_bytes()
    tables=[]
    for stage in ('design','handover'):
        data=r['stages'][stage];rows=component_cells(z.read(by_id[data['documentId']]['path']));tables.append(rows)
        assert set(rows)=={x['row'] for x in data['rows']}
        for x in data['rows']:
            d=rows[x['row']]
            assert [d.get(k) for k in ('Name','ExtIdentifier')]==[x['name'],x['identifier']]
            assert d['ExtObject'].strip().upper()==x['declaredClass']
    for diff in r['changesToMatchedRows']:
        a,b=tables[0][diff['designRow']],tables[1][diff['handoverRow']]
        assert a['ExtIdentifier']==b['ExtIdentifier']==diff['identifier']
        assert {k for k in a.keys()|b.keys() if a.get(k)!=b.get(k)}==set(diff['fields'])
    source=next(s for s in docs if s['originalName']=='Clinic_Electrical.ifc')
    import tempfile
    with tempfile.NamedTemporaryFile(suffix='.ifc') as tmp:
        tmp.write(z.read(source['path']));tmp.flush();m=ifcopenshell.open(tmp.name)
        p=read('electrical-received.json');mdl,=p['bim']['federation']['models']
        assert mdl['sourceSHA256']==source['sha256']
        recorded={e['guid']:e for e in mdl['elements']};products=m.by_type('IfcProduct')
        assert len(products)==len(recorded) and {x.GlobalId for x in products}==set(recorded)
        sel={r['identifier'] for r in r['stages']['handover']['rows'] if r['status']=='class-conflict'}
        assert sel==set(mdl['geometryGuids'])=={g for g,e in recorded.items() if e['mesh']}
        settings=ifcopenshell.geom.settings();settings.set(settings.USE_WORLD_COORDS,True);errors=[]
        for obj in products:
            e=recorded[obj.GlobalId]
            assert (obj.id(),obj.is_a().upper())==(e['expressId'],e['ifcClass'])
            if obj.GlobalId not in sel:
                assert e['geometryStatus']==('outside-selection' if obj.Representation else 'no-representation')
                continue
            shape=ifcopenshell.geom.create_shape(settings,obj)
            ref=ifcopenshell.util.shape.get_vertices(shape.geometry)
            actual=np.asarray(e['mesh']['positions']).reshape(-1,3)
            errors.append(float(max(np.abs(actual.min(0)-ref.min(0)).max(),np.abs(actual.max(0)-ref.max(0)).max())))
        assert max(errors)<.001
        with ZipFile(root/'electrical-class.bcfzip') as bcf:
            view,=[n for n in bcf.namelist() if n.endswith('.bcfv')]
            xml=ET.fromstring(bcf.read(view));assert {c.get('IfcGuid') for c in xml.findall('Components/Selection/Component')}==sel
        issue,=[i for i in p['bim']['issues'] if i['title']=='核对电气清单中 25 个设备的 IFC 类别']
        assert issue['status']=='open' and set(issue['elementIds'])=={'IFCREF:'+mdl['id']+':'+str(recorded[g]['expressId']) for g in sel}
print(json.dumps({'archiveDocuments':len(docs),'worksheetXmlRows':sum(map(len,tables)),'matchedChangedRows':len(r['changesToMatchedRows']),
                  'matchedChangedFields':dict(Counter(k for x in r['changesToMatchedRows'] for k in x['fields'])),
                  'occBoundsCompared':len(errors),'maxWorldBoundsErrorMetres':max(errors),'verifiedBcfGuids':len(sel)},indent=2))

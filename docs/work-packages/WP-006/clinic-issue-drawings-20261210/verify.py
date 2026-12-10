"""Independently compare both downloaded issue plans with the original IFC coordinate geometry and BCF selections."""
import hashlib
import json
from collections import defaultdict
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
from zipfile import ZipFile
import xml.etree.ElementTree as ET

import ezdxf
import fitz
from lxml import html
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape as shape
import numpy as np

root, inputs = map(Path, sys.argv[1:3])
settings = ifcopenshell.geom.settings()
settings.set('use-world-coords', True)
ns = {'s': 'http://www.w3.org/2000/svg'}


def gap(left, right):
    """Maximum endpoint difference in either direction for two undirected segments."""
    return min(np.max(np.abs(left - right)), np.max(np.abs(left - right[::-1])))


def distance(a, b):
    assert len(a) and len(b)
    return max(max(min(gap(a1, b1) for b1 in b) for a1 in a), max(min(gap(b1, a1) for a1 in a) for b1 in b))


def hash_bytes(b):
    return hashlib.sha256(b).hexdigest()


checked = {}
all_lines = {}
with ZipFile(inputs / 'revised-intake.zip') as intake, TemporaryDirectory() as tmp:
    sources = json.loads(intake.read('source-files.json'))
    for rev, count, bcfname in [('A', 25, 'electrical-class.bcfzip'), ('B', 24, 'received.bcfzip')]:
        with ZipFile(inputs / bcfname) as bcf:
            viewname, = [s for s in bcf.namelist() if s.endswith('.bcfv')]
            guids = {c.get('IfcGuid') for c in ET.fromstring(bcf.read(viewname)).findall('Components/Selection/Component')}
        with ZipFile(root / ('issue-' + rev + '.zip')) as z:
            assert z.testzip() is None
            index = json.loads(z.read('drawing-index.json'))
            assert index['engineeringApproved'] is False and index['dxfUnits'] == 'mm'
            for file in index['files']:
                content = z.read(file['name'])
                assert hash_bytes(content) == file['sha256'] and len(content) == file['bytes']
            dwg = ezdxf.read(StringIO(z.read('issue-plan.dxf').decode()))
            svg = ET.fromstring(z.read('issue-plan.svg'))
            listing = html.fromstring(z.read('object-register.html').decode('utf-8'))
            listed = {int(tr[0].text_content()):tr[3].text_content() for tr in listing.xpath('//tbody/tr')}
            assert listed == {o['numberOnSheet']:o['ifcGuid'] for o in index['objects']}
        src, = index['sources']
        rawfile, = [s for s in sources if s['sha256'] == src['sha256']]
        raw = intake.read(rawfile['path'])
        assert hash_bytes(raw) == src['sha256']
        assert src['transform'] == {'translation':[0,0,0], 'rotationZ':0}
        name = Path(tmp) / 'electric.ifc'
        name.write_bytes(raw)
        model = ifcopenshell.open(str(name))
        assert guids == {o['ifcGuid'] for o in index['objects']} and len(guids) == len(index['objects']) == count
        audit = dwg.audit()
        assert not audit.errors and not audit.fixes and dwg.header['$INSUNITS'] == 4
        assert svg.get('width') == '420mm' and svg.get('height') == '297mm'
        meta = json.loads(svg.find('s:metadata',ns).text)
        assert meta['projectRevision'] == index['projectRevision'] and meta['issueModifiedAt'] == index['issueModifiedAt']
        scale = index['scale']
        lower, upper = map(np.array, (meta['bounds']['min'], meta['bounds']['max']))
        factor = 1000 / scale
        paper_origin = np.array([25.,43.]) + (np.array([362.,187.])-(upper-lower)*factor)/2
        def as_model(p):
            x,y = (np.array(p) - paper_origin) / factor
            return [lower[0]+x, upper[1]-y]
        svg_by_id, dxf_by_id = defaultdict(list), defaultdict(list)
        for line in svg.findall('.//s:line[@data-role="projection"]',ns):
            assert line.get('data-source-sha256') == src['sha256']
            ends = [as_model([float(line.get('x'+i)),float(line.get('y'+i))]) for i in ('1','2')]
            svg_by_id[line.get('data-ifc-guid')].append(np.array(ends))
        ids = {row['ifcGuid']:row for row in index['objects']}
        labels = {}
        for entity in dwg.modelspace():
            tags = dict(tag.value.split('=', 1) for tag in entity.get_xdata('TA_BIM') if tag.code == 1000)
            assert tags['projectId'] == index['projectId'] and int(tags['projectRevision']) == index['projectRevision']
            if tags['role'] in ('projection', 'object-label'):
                guid = tags['ifcGuid']
                assert tags['sourceSHA256'] == src['sha256'] and tags['objectId'] == ids[guid]['objectId']
                assert int(tags['expressId']) == ids[guid]['expressId'] and int(tags['numberOnSheet']) == ids[guid]['numberOnSheet']
                if tags['role'] == 'projection':
                    assert entity.dxftype() == 'LINE'
                    dxf_by_id[guid].append(np.array([list(entity.dxf.start)[:2], list(entity.dxf.end)[:2]])/1000)
                else:
                    assert entity.dxf.text == tags['numberOnSheet']
                    labels[guid] = int(entity.dxf.text)
        assert set(labels) == guids == set(svg_by_id) == set(dxf_by_id)
        assert set(labels.values()) == set(range(1,count+1))
        svg_labels=svg.findall('.//s:text[@data-role="object-label"]',ns)
        assert {x.get('data-ifc-guid'):int(x.text) for x in svg_labels} == labels
        label_xy=[(float(x.get('x')),float(x.get('y'))) for x in svg_labels]
        for i,(x,y) in enumerate(label_xy):
            assert all(abs(x-other_x)>=6.99 or abs(y-other_y)>=4.99 for other_x,other_y in label_xy[:i])
        assert src['filename'] in svg.find('s:title',ns).text
        max_native, max_svg = 0., 0.
        for guid in sorted(guids):
            item = model.by_guid(guid)
            assert item.id() == ids[guid]['expressId'] and item.is_a().upper() == ids[guid]['ifcClass']
            solid = ifcopenshell.geom.create_shape(settings,item)
            vertices = shape.get_vertices(solid.geometry)
            edges = shape.get_edges(solid.geometry)
            segments = [vertices[[i,j],:2] for i,j in edges if np.linalg.norm(vertices[i,:2]-vertices[j,:2])>1e-7]
            max_native = max(max_native,distance(dxf_by_id[guid],segments))
            assert len(dxf_by_id[guid]) == len(svg_by_id[guid])
            max_svg = max(max_svg,distance(svg_by_id[guid],dxf_by_id[guid]))
        assert max_native < .001 and max_svg < .00001,(rev,max_native,max_svg)
        all_lines[rev] = dxf_by_id
        with fitz.open(root / ('issue-'+ rev +'.pdf')) as pdf:
            assert len(pdf)==1
            page=pdf[0]
            paper=[page.rect.width*25.4/72, page.rect.height*25.4/72]
            assert max(abs(size-mm) for size,mm in zip(paper,(420,297))) < 1 and page.get_drawings()
        checked[rev]={'objects':count,'projectionLines':sum(map(len,dxf_by_id.values())),'sourceSHA256':src['sha256'],
            'maxDxfVsSourceMetres':float(max_native),'maxSvgVsDxfMetres':float(max_svg),'labels':len(labels),
            'dxfAuditErrors':len(audit.errors),'dxfAuditFixes':len(audit.fixes),'paperMillimetres':paper,'scale':scale}
delta = json.loads((inputs/'model-delta.json').read_bytes())
assert set(all_lines['A'])-set(all_lines['B'])=={delta['guid']}
assert set(all_lines['B'])<=set(all_lines['A'])
common=max(distance(all_lines['A'][k],v) for k,v in all_lines['B'].items())
assert common < .00001
print(json.dumps({'revisions':checked,'sharedObjects':len(all_lines['B']),'maxSharedProjectionChangeMetres':float(common),
    'removedFromQASelection':delta['guid'],'engineeringApproved':False},indent=2))

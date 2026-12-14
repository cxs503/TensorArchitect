"""Read quantity CSVs, scaled DXF geometry, issue digests and coverage in independently opened deliveries."""
import csv
import hashlib
import io
import json
import math
import sys
from pathlib import Path
from zipfile import ZipFile

import ezdxf
from shapely.geometry import LineString
from shapely.ops import polygonize

basis=json.loads(Path(sys.argv[1]).read_bytes())
result=[]
for name in sys.argv[2:]:
    with ZipFile(name) as archive:
        def read(n):return json.loads(archive.read(n))
        assert archive.testzip() is None
        index=read('delivery-index.json') if 'delivery-index.json' in archive.namelist() else {'files':[]}
        for row in read('manifest.json')['files']+index['files']:
            assert hashlib.sha256(archive.read(row['name'])).hexdigest()==row['sha256']
        task,=read('production-report.json')['tasks']
        model=task['result']['results']['materialTakeoff']
        assert task['status']=='calculated' and task['association']=='current-reference'
        assert model['selectedMaterialTotal'] is None and model['missingAssemblies'][0]['surface']=='floor'
        quantities,=[n for n in archive.namelist() if n.endswith('/horizontal-finish-materials.csv')]
        rows=list(csv.reader(io.StringIO(archive.read(quantities).decode('utf-8-sig'))))
        assert len(rows)==3 and [r[0] for r in rows[1:]]==['ACT-600','DEFAULT']
        for row,material in zip(rows[1:],basis['layersFromLowerFace']):
            assert row[4:]==['',''] and math.isclose(float(row[3]),material['netVolumeM3'],abs_tol=1e-8)
        sheet,=[s for s in read('drawing-index.json') if s['title'].endswith('吊顶完成面平面')]
        assert sheet['sourceInputSHA256']==task['inputSHA256']
        doc=ezdxf.read(io.StringIO(archive.read(sheet['dxf']).decode('utf-8-sig')))
        assert doc.header['$INSUNITS']==4
        factor=sheet['sourceReferences'][0]['scale']/1000
        shape,=polygonize([LineString([tuple(v.dxf.start)[:2],tuple(v.dxf.end)[:2]]) for v in doc.modelspace().query('LINE') if v.dxf.layer=='TA_GEOMETRY'])
        area=shape.area*factor**2
        assert math.isclose(area,basis['geometryAreaM2'],abs_tol=2e-5)
        result.append(dict(name=Path(name).name,sourceRevision=model['projectRevision'],digest=model['projectSHA256'],dxfAreaM2=area,
            csvNetVolumesM3=[float(row[3]) for row in rows[1:]],sheets=len(read('drawing-index.json')),estimatedPurchaseCost=None))
print(json.dumps(result,indent=2))

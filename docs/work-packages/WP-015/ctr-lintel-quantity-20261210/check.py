"""Independently read both generated models, CAD sections and actual downloaded budget packages."""
import argparse
import csv
from hashlib import sha256
import json
import math
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import ifcopenshell
import ifcopenshell.geom
from ifcopenshell.util.shape import get_volume

def verify(root,received):
    record=json.loads((root/'model-receipt.json').read_bytes())
    phases=[]
    for tag,entry in zip(('initial','revised'),record['rows'],strict=True):
        stage=root/tag
        bim=ifcopenshell.open(str(stage/'model.ifc'))
        beam,=bim.by_type('IfcBeam')
        shape=ifcopenshell.geom.create_shape(ifcopenshell.geom.settings(),beam)
        volume=get_volume(shape.geometry)
        assert math.isclose(volume,entry['quantityM3'],rel_tol=1e-10)
        cad=ezdxf.readfile(stage/'section.dxf');audit=cad.audit()
        assert cad.units==4 and not audit.errors and not audit.fixes
        lines=cad.modelspace().query('LINE[layer=="TA_BEAM"]');assert len(lines)>=4
        pts=[p for line in lines for p in (line.dxf.start,line.dxf.end)]
        span=max(p.x for p in pts)-min(p.x for p in pts)
        height=max(p.y for p in pts)-min(p.y for p in pts)
        assert math.isclose(span,7620) and math.isclose(span/1000*height/1000*0.25,volume,rel_tol=1e-10)
        for suffix in ('','-received'):
            folder=received/(tag+suffix)
            with (folder/'budget.csv').open(encoding='utf-8-sig',newline='') as f:
                row,=csv.DictReader(f)
            assert row['项目编号']==record['projectId'] and row['模型版本键']==entry['modelKey']
            assert int(row['模型修订'])==entry['modelRevision'] and row['单价']==row['已计算金额']==''
            assert row['关联构件']==entry['objectId'] and math.isclose(float(row['数量']),volume,rel_tol=1e-10)
            with ZipFile(folder/'construction.zip') as z:
                assert z.testzip() is None
                manifest=json.loads(z.read('manifest.json'));assert manifest['projectKey']==entry['modelKey']
                for item in manifest['files']:
                    raw=z.read(item['name']);assert len(raw)==item['sizeBytes'] and sha256(raw).hexdigest()==item['sha256']
                report=json.loads(z.read('construction-review.json'))
                assert report['budget']['totalCost'] is None and report['engineeringApproved'] is False
                omitted=report['drawings']['index']['omittedViews'];assert len(omitted)==1
                assert any(item['id']=='empty-drawing-0' and item['status']=='pending' for item in report['checks'])
                assert math.isclose(report['budget']['rows'][0]['calculatedQuantity'],volume,rel_tol=1e-10)
        phases.append({'stage':tag,'modelRevision':entry['modelRevision'],'sourceRevision':entry['sourceRevision'],'ifcGlobalId':beam.GlobalId,
                       'volumeM3':volume,'drawingSpanMM':span,'drawingDepthMM':height,'issuedCoordinationSheets':len(report['drawings']['index']['sheets']),
                       'omittedViews':omitted,'contractUnitRate':None})
    assert phases[0]['ifcGlobalId']==phases[1]['ifcGlobalId']
    delta=phases[1]['volumeM3']-phases[0]['volumeM3']
    assert math.isclose(delta,-.20955,abs_tol=1e-10)
    return {'phases':phases,'grossBeamDeltaM3':delta,'receivingLibraryRecomputedBoth':True,'finalCost':None,'professionalApproval':False}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('model_output',type=Path);parser.add_argument('browser_output',type=Path)
    args=parser.parse_args();print(json.dumps(verify(args.model_output,args.browser_output),indent=2))

import csv,json,sys
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.ifcopenshell_wrapper as wrapper
base,browser=map(Path,sys.argv[1:])
m=json.loads((base/'model-receipt.json').read_text());ind=json.loads((base/'independent.json').read_text())
receipt=json.loads((browser/'received.json').read_text())
assert receipt['geometryInspector'] and receipt['undoRedo'] and receipt['editedFileRoundTrip']
conf=ifcopenshell.geom.settings();conf.set('iterator-output',wrapper.NATIVE)
def volume(doc):
    beam,=doc.by_type('IfcBeam');shape=ifcopenshell.geom.create_shape(conf,beam)
    return beam.GlobalId,shape.geometry.as_compound().volume().to_double(),len(beam.HasOpenings)
guid=ind['checks'][0]['beamGUID']
g,v,holes=volume(ifcopenshell.open(str(browser/'edited.ifc')));assert (g,holes)==(guid,2) and abs(v-m['rows'][1]['netM3'])<1e-9
checks=[]
for row in m['rows']:
 for tag in [row['phase'],row['phase']+'-received']:
    folder=browser/tag
    with (folder/'budget.csv').open(encoding='utf-8-sig',newline='') as f:record,=csv.DictReader(f)
    assert record['清单ID']=='B4-WOOD' and record['模型版本键']==row['key']
    assert record['项目编号']==m['projectId'] and int(record['模型修订'])==row['revision']
    assert abs(float(record['数量'])-row['netM3'])<1e-6 and not record['已计算金额']
    with ZipFile(folder/'construction.zip') as z:
        manifest=json.loads(z.read('manifest.json'));assert manifest['projectKey']==row['key'] and manifest['projectRevision']==row['revision']
        for item in manifest['files']:
            assert sha256(z.read(item['name'])).hexdigest()==item['sha256']
        g,v,holes=volume(ifcopenshell.file.from_string(z.read('model.ifc').decode()))
        assert g==guid and abs(v-row['netM3'])<1e-9 and holes==(2 if row['phase']=='response' else 0)
        assert not manifest['engineeringApproved'] and not manifest['readyForConstruction']
        checks.append(dict(tag=tag,modelKey=row['key'],grossM3=row['grossM3'],receivedNetM3=v,verifiedFiles=len(manifest['files']),voids=holes))
(browser/'independent.json').write_text(json.dumps({'browserEditsMatchIFC':True,'beamGUID':guid,'receipts':checks,'professionalApproval':False},indent=2)+'\n')

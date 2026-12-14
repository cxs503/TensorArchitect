"""Execute the reader from the actual downloadable project tools, keeping published inputs intact."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

baseline, manual, output = map(Path,sys.argv[1:4])
expected = 'b11d6fe844bc7120968ff7831f420819ad6d9bdbfd0e2f345e7f30c7f6a72cb1'
with ZipFile(output/'project-tools.zip') as tools:
    members={r['name']:r for r in json.loads(tools.read('manifest.json'))['files']}
    for tool in ['cobie-component-readback.py','cobie-document-readback.py','dxf-linear-dimensions.py','dxf-grid-interval-review.py']:
        path='scripts/project-acceptance/'+tool
        data=tools.read(path)
        assert sha256(data).hexdigest()==members[path]['sha256']
        (output/tool).write_bytes(data)
subprocess.run([sys.executable,'-B',str(output/'cobie-document-readback.py'),str(baseline),
                '--design','2013-10-09-Clinic-Design-v14-WORKING-01.xlsx','--handover','2013-10-09-Clinic-Handover-v14.xlsx',
                '--om-zip',str(manual),'--om-sha256',expected,'--output',str(output/'document-review.json')], check=True)
review=json.loads((output/'document-review.json').read_text())
with ZipFile(manual) as source:
    inventory={r['path']:r for r in review['members']}
    for floor in ['1st','2nd']:
        name='V2-SD-05-'+floor+'FloorHotWaterRiserDiagram.pdf'
        data=source.read('doc/'+name)
        assert sha256(data).hexdigest()==inventory['doc/'+name]['sha256']
        (output/name).write_bytes(data)

#!/usr/bin/env python3
"""Independent CAD receiving check of the actual Node-generated synthetic sections."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import ezdxf

GENERATOR = r"""
import {fixture,bind} from './tests/mep-layout/ceiling-service-access.test.mjs';
import {createCeilingServiceAccess} from './dist/core/mep-layout/ceiling-service-access.js';
import {writeFile,mkdir} from 'node:fs/promises';
const root=process.argv[1];
for(let j=0;j<24;j++){
  const f=fixture(),g=f.assemblyRequest.coordinationInput.project.bim.elements[0].geometry;
  const rotation=(j%4)*90,theta=rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);
  g.width=.45+(j%6)*.07;g.depth=.6+(j%5)*.05;g.rotation=rotation;
  g.x=3-(g.width*c-g.depth*s)/2;g.y=3-(g.width*s+g.depth*c)/2;
  const r=await createCeilingServiceAccess(await bind(f)),dir=root+'/'+j;
  await mkdir(dir,{recursive:true});await writeFile(dir+'/manifest.json',JSON.stringify(r.manifest));
  for(const v of r.files)await writeFile(dir+'/'+v.name,v.content);
}
"""


def verify(root):
    count = comparisons = 0
    max_error = 0.0
    edit = None
    for folder in sorted(root.iterdir()):
        manifest = json.loads((folder / 'manifest.json').read_text())
        assert manifest['selectedAccessClear'] and not manifest['readyForConstruction']
        for section in manifest['sections']:
            path = folder / section['name']
            original_hash = hashlib.sha256(path.read_bytes()).hexdigest()
            assert original_hash == section['sha256']
            doc = ezdxf.readfile(path)
            assert doc.units == 4
            entities = list(doc.modelspace())
            assert len(entities) == section['entityCount']
            count += 1
            for group in section['groups']:
                for i in range(4):
                    entity = entities[group['firstEntityOrdinal'] - 1 + i]
                    assert entity.dxftype() == 'LINE' and entity.dxf.layer == group['layer']
                    for actual, expected in [(entity.dxf.start, group['verticesM'][i]),
                                             (entity.dxf.end, group['verticesM'][(i+1)%4])]:
                        for k in range(2):
                            delta = abs(actual[k] / 1000 - expected[k])
                            assert delta <= 1e-8
                            comparisons += 1
                            max_error = max(max_error, delta)
                        assert actual.z == 0
            reopened_path = path.with_suffix('.reopen.dxf')
            doc.saveas(reopened_path)
            reopened = ezdxf.readfile(reopened_path)
            assert reopened.units == 4
            restored = list(reopened.modelspace())
            assert len(restored) == len(entities)
            for before, after in zip(entities, restored):
                assert before.dxftype() == after.dxftype() and before.dxf.layer == after.dxf.layer
                if before.dxftype() == 'LINE':
                    assert before.dxf.start.isclose(after.dxf.start, abs_tol=1e-5)
                    assert before.dxf.end.isclose(after.dxf.end, abs_tol=1e-5)
                elif before.dxftype() == 'TEXT':
                    assert before.dxf.text == after.dxf.text
            if folder.name == '0' and section['horizontalAxis'] == 'X':
                group = next(g for g in section['groups'] if g['kind'] == 'reservation')
                ordinal = group['firstEntityOrdinal'] - 1
                entity = entities[ordinal]
                old = entity.dxf.end.x
                entity.dxf.end = (old+100, entity.dxf.end.y, 0)
                target = path.with_suffix('.edited.dxf')
                doc.saveas(target)
                again = ezdxf.readfile(target)
                assert again.units == 4
                assert abs(list(again.modelspace())[ordinal].dxf.end.x-old-100) < 1e-8
                assert hashlib.sha256(target.read_bytes()).hexdigest() != original_hash
                assert hashlib.sha256(path.read_bytes()).hexdigest() == original_hash
                edit = [old, old+100]
    assert count == 48 and comparisons == 5376 and edit is not None
    return {'receiver': 'ezdxf '+ezdxf.__version__, 'drawings': count,
            'coordinateComparisons': comparisons, 'maxErrorM': max_error,
            'editMm': edit, 'originalDigestPreserved': True}


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='ceiling-service-access-') as directory:
        subprocess.run(['node', '--input-type=module', '-e', GENERATOR, directory],
                       cwd=Path(__file__).resolve().parents[2], check=True, stdout=subprocess.DEVNULL)
        print(json.dumps(verify(Path(directory)), indent=2))

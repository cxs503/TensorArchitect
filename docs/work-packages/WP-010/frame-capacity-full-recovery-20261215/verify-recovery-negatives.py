"""Exercise the historical recovery gate without modifying the verified archive."""
import importlib.util
import io
import json
import pathlib
import sys
import tempfile
import zipfile

spec = importlib.util.spec_from_file_location('recover', sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
raw = pathlib.Path(sys.argv[2]).read_bytes()
module.verify_delivery(raw)
results = []
for target in ('manifest.json', 'README.txt'):
    modified = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(raw)) as source, zipfile.ZipFile(modified, 'w') as dest:
        for name in source.namelist():
            dest.writestr(name, source.read(name) + (b' ' if name == target else b''))
    try:
        module.verify_delivery(modified.getvalue())
    except ValueError as error:
        results.append({'target': target, 'rejected': True, 'message': str(error)})
    else:
        raise AssertionError('tamper accepted: ' + target)
with tempfile.TemporaryDirectory() as directory:
    output = pathlib.Path(directory) / 'invalid-output'
    try:
        module.recover(pathlib.Path(sys.argv[2]), output)
    except ValueError as error:
        assert not output.exists()
        results.append({'target': 'wrong-workbench', 'rejected': True, 'message': str(error), 'outputExists': False})
    else:
        raise AssertionError('wrong archive accepted')
print(json.dumps(results, indent=2))

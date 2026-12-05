"""Package portable, versioned source without credentials or deployment identity."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import re

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
if not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', version):
    raise ValueError('Invalid package version')
out = root / f'dist/downloads/TensorArchitect-v{version}-source.zip'
out.parent.mkdir(parents=True, exist_ok=True)
included = [root / name for name in ['README.md', 'package.json', '.gitignore', 'LICENSE']]
for folder in ['dist', 'tests', 'docs', 'scripts', 'examples', '.github']:
    directory = root / folder
    if directory.exists():
        included.extend(p for p in directory.rglob('*') if p.is_file())
with ZipFile(out, 'w', ZIP_DEFLATED) as archive:
    for p in sorted(set(included)):
        rel = p.relative_to(root)
        if (not p.is_file() or p == out or 'downloads' in rel.parts
                or '__pycache__' in rel.parts or '.openai' in rel.parts
                or '.sites-local' in rel.parts or p.name.startswith('qa-')):
            continue
        archive.write(p, 'TensorArchitect/' + rel.as_posix())
print(str(out))

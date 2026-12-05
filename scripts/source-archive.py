"""Package portable source without credentials, deployment identity or recursive archives."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
out = root / 'dist/downloads/TensorArchitect-v0.1.0-source.zip'
out.parent.mkdir(parents=True, exist_ok=True)
included = [root/'README.md', root/'package.json', root/'.gitignore']
if (root/'LICENSE').is_file():
    included.append(root/'LICENSE')
for folder in ['dist', 'tests', 'docs', 'scripts', '.github']:
    directory = root / folder
    if directory.exists():
        included.extend(p for p in directory.rglob('*') if p.is_file())
with ZipFile(out, 'w', ZIP_DEFLATED) as archive:
    for p in sorted(set(included)):
        rel = p.relative_to(root)
        if p == out or 'downloads' in rel.parts or p.name.startswith('qa-') or '__pycache__' in rel.parts:
            continue
        if p.exists():
            archive.write(p, 'TensorArchitect/' + str(rel))
print(str(out))

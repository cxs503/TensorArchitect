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
for destination in [root / 'dist', out.parent, out]:
    if destination.is_symlink():
        raise ValueError('Source archive destination must not be a symbolic link')
out.parent.mkdir(parents=True, exist_ok=True)
excluded_parts = {'downloads', '__pycache__', '.openai', '.sites-local', 'artifacts', 'node_modules'}


def excluded(relative):
    return (any(part in excluded_parts or part.startswith(('.env', '.dev.vars')) for part in relative.parts)
            or relative.parts[:2] == ('dist', 'server')
            # These directories contain generated copies/binary model deliveries;
            # the source docs and reconstruction builders are included separately.
            or relative.parts[:2] == ('dist', 'docs')
            or relative.parts[:2] == ('examples', 'world-buildings')
            # The separately downloadable editable Blender binary is generated
            # from the included project data and scripts; avoid duplicating it
            # inside the source ZIP and therefore inside the static Worker.
            or relative.suffix == '.blend'
            or relative.name == 'project-worker-validation.json'
            or relative.name.startswith('qa-'))


def source_files(directory):
    if directory.is_symlink() or not directory.is_dir():
        return
    for entry in directory.iterdir():
        if entry.is_symlink() or excluded(entry.relative_to(root)):
            continue
        if entry.is_dir():
            yield from source_files(entry)
        elif entry.is_file():
            yield entry


included = [root / name for name in ['README.md', 'package.json', 'package-lock.json', 'drizzle.config.ts', '.gitignore', 'LICENSE']]
for folder in ['dist', 'tests', 'docs', 'scripts', 'examples', '.github', 'server', 'db', 'drizzle']:
    included.extend(source_files(root / folder))
with ZipFile(out, 'w', ZIP_DEFLATED) as archive:
    for p in sorted(set(included)):
        rel = p.relative_to(root)
        if p.is_symlink() or not p.is_file() or p == out or excluded(rel):
            continue
        archive.write(p, 'TensorArchitect/' + rel.as_posix())
print(str(out))

"""Rebuild the distributed project tools and run the footprint CLI from its extracted ZIP."""
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = Path('docs/work-packages/WP-007/footprint-review-20261210')


class DistributedFootprintTests(unittest.TestCase):
    def test_manifest_and_standalone_replay_from_download_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)/'downloads/TensorArchitect-project-tools.zip'
            builder = """import {packageProjectTools} from './scripts/package-project-tools.mjs';
                         packageProjectTools(undefined,process.argv[1]);"""
            subprocess.run(['node','--input-type=module','-e',builder,str(output)],cwd=ROOT,check=True)
            extract = Path(tmp)/'unpacked'
            with ZipFile(output) as archive:
                names = archive.namelist()
                self.assertEqual(len(names),len(set(names)))
                manifest = json.loads(archive.read('manifest.json'))
                self.assertEqual({entry['name'] for entry in manifest['files']}, set(names)-{'manifest.json'})
                for entry in manifest['files']:
                    raw = archive.read(entry['name'])
                    self.assertEqual(entry['bytes'],len(raw),entry['name'])
                    self.assertEqual(entry['sha256'],hashlib.sha256(raw).hexdigest(),entry['name'])
                archive.extractall(extract)
            instructions = (extract/FIXTURE/'README.md').read_text(encoding='utf-8')
            start = (extract/'README.txt').read_text(encoding='utf-8')
            self.assertIn((FIXTURE/'README.md').as_posix(),start)
            self.assertIn('python -m pip install -r requirements-cad.txt',start)
            self.assertEqual((extract/'requirements-cad.txt').read_text().strip(),'ezdxf==' + version('ezdxf'))
            args = [sys.executable,'-I','scripts/project-acceptance/dxf-footprint-review.py',
                    str(FIXTURE/'synthetic-floor.dxf')]
            for name in ('selection','projection','review'):
                path = FIXTURE/(name+'.json')
                digest = hashlib.sha256((extract/path).read_bytes()).hexdigest()
                self.assertIn('--' + name + '-sha256 ' + digest,instructions)
                args.extend(['--'+name,str(path),'--'+name+'-sha256',digest])
            # Isolated Python ignores the repository, current-directory imports and PYTHONPATH.
            run = subprocess.run(args,cwd=extract,capture_output=True,text=True)
            self.assertEqual(run.returncode,2,run.stderr)
            packet = json.loads(run.stdout)
            self.assertEqual(packet,json.loads((extract/FIXTURE/'packet.json').read_text(encoding='utf-8')))
            self.assertEqual(packet['boundary']['netAreaM2'],15)
            self.assertEqual(packet['reviewStatus'],'pending')
            self.assertFalse(packet['engineeringApproved'])


if __name__ == '__main__':
    unittest.main()

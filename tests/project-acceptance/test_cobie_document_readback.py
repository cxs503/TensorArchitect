import hashlib
import importlib.util
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile, ZipInfo
from openpyxl import Workbook

path = Path(__file__).resolve().parents[2]/'scripts/project-acceptance/cobie-document-readback.py'
spec = importlib.util.spec_from_file_location('document_check', path)
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sheet_book(refs):
    w = Workbook()
    s = w.active
    s.title = 'Document'
    s.append(review.FIELDS)
    for filename, target in refs:
        s.append(['Observations','O&M','Contractor Certified','As Built','System ',target,'doc',filename])
    t = w.create_sheet('System')
    t.append(['Name','Description'])
    for name in ['SYS-A','SYS-B','SYS-B']:
        t.append([name,'Synthetic equipment system'])
    data = BytesIO()
    w.save(data)
    return data.getvalue()


class DocumentReadback(unittest.TestCase):
    def test_exact_case_ambiguity_and_missing_are_distinct_from_object_binding(self):
        names = ['doc/A.pdf','doc/B.pdf','doc/b.pdf']
        members = {name:{} for name in names}
        folded = {'doc/a.pdf':[names[0]],'doc/b.pdf':names[1:]}
        stage = review.read_stage(sheet_book([('A.pdf','SYS-A'),('a.PDF','SYS-B'),('B.PDF','SYS-X'),
                                              ('absent.pdf','SYS-A'),('../A.pdf','SYS-A')]),members,folded)
        rows = stage['rows']
        self.assertEqual([r['fileStatus'] for r in rows],['exact','case-only','ambiguous-case','missing','invalid-reference'])
        self.assertEqual([r['targetStatus'] for r in rows[:3]],['unique','multiple-rows','missing-row'])
        self.assertEqual([r['row'] for r in rows],list(range(2,7)))
        self.assertEqual(rows[1]['declared']['SheetName'],'System ')
        self.assertEqual(rows[1]['targetRows'],[3,4])
        self.assertIsNone(rows[2]['memberPath'])
        self.assertEqual(rows[2]['declared']['ApprovalBy'],'Contractor Certified')
        self.assertEqual(review.read_stage(sheet_book([]),{},{})['rows'],[])

    def test_original_zip_is_pinned_and_unreferenced_files_have_distinct_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder)/'original.zip'
            with ZipFile(archive,'w') as z:
                z.writestr('doc/A.pdf',b'fixture one')
                z.writestr('doc/a.pdf',b'fixture two')
            with self.assertRaisesRegex(ValueError,'expected SHA-256'):
                with review.frozen_manual(archive,'0'*64): pass
            sha = hashlib.sha256(archive.read_bytes()).hexdigest()
            with review.frozen_manual(archive,sha) as (z,src):
                members = review.inventory(z)
                self.assertEqual(src['sha256'],sha)
                self.assertNotEqual(members['doc/A.pdf']['sha256'],members['doc/a.pdf']['sha256'])

    def test_nonportable_paths_and_links_do_not_become_source_files(self):
        for unsafe in ['/a.pdf','a/../b.pdf','a//b.pdf','C:/x.pdf','doc/./f.pdf']:
            self.assertIsNone(review.relative_path(unsafe))
        for name,symbolic in [('../x',False),('doc/x',True)]:
            raw=BytesIO()
            with ZipFile(raw,'w') as a:
                item=ZipInfo(name)
                if symbolic:item.external_attr=0o120777 << 16
                a.writestr(item,b'fixture')
            with ZipFile(raw) as a,self.assertRaisesRegex(ValueError,'path or link'):
                review.inventory(a)

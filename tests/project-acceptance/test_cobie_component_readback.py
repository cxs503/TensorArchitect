import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('cobie', Path(__file__).resolve().parents[2] /
                                               'scripts/project-acceptance/cobie-component-readback.py')
cobie = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cobie)


class ComponentReadbackTests(unittest.TestCase):
    def test_duplicate_workbook_and_ifc_ids_are_never_unique_matches(self):
        guids = ['0' + str(i).zfill(21) for i in range(4)]
        def row(n, guid, category='IfcDoor'):
            return n, {'Name':'Door','ExtIdentifier':guid,'ExtObject':category}
        hits = [{'documentId':'one','expressId':42,'ifcClass':'IfcDoor'}]
        index = {guids[0]:hits, guids[1]:hits+[{**hits[0],'documentId':'two'}], guids[2]:hits, guids[3]:hits}
        records, unique = cobie.classify([row(2,guids[0]),row(4,guids[0]),row(5,guids[1]),
                                          row(6,guids[2],'IfcWindow'),row(7,guids[3]),row(8,None)], index)
        self.assertEqual([r['status'] for r in records], ['duplicate-sheet-identifier','duplicate-sheet-identifier',
                         'ambiguous-model-identifier','class-conflict','unique-class-match','missing-valid-identifier'])
        self.assertEqual(set(unique), {guids[3]})
        self.assertEqual(records[2]['modelMatches'], index[guids[1]])

    def test_same_name_requires_document_id(self):
        docs = [{'originalName':'Issue.xlsx','documentId':d} for d in ['before','after']]
        with self.assertRaisesRegex(ValueError,'ambiguous'):
            cobie.choose(docs,'Issue.xlsx','.xlsx')
        self.assertEqual(cobie.choose(docs,'after','.xlsx'),docs[1])

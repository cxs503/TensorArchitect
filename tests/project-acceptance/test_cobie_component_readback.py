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

    def test_direct_mark_conflict_retains_guid_and_all_named_candidates(self):
        model = cobie.ifcopenshell.file(schema='IFC4')
        def entity(kind, **kw):
            return model.create_entity(kind, GlobalId=cobie.ifcopenshell.guid.new(), **kw)
        def assign(obj, value):
            prop = model.create_entity('IfcPropertySingleValue', Name='Mark',
                                       NominalValue=model.create_entity('IfcLabel', value))
            pset = entity('IfcPropertySet', Name='Identity Data', HasProperties=[prop])
            entity('IfcRelDefinesByProperties', RelatedObjects=[obj], RelatingPropertyDefinition=pset)
        a, b = entity('IfcFan'), entity('IfcFan')
        assign(a, 'AHU-2')
        assign(b, 'AHU-1')
        assign(b, 'other')
        marks = list(cobie.occurrence_marks(model, 'electrical', {'AHU-1'}, {a.GlobalId}))
        rows = [{'row':2,'name':'AHU-1','identifier':a.GlobalId,'status':'unique-class-match',
                 'modelMatches':[{'documentId':'electrical','expressId':a.id(),'ifcClass':'IfcFan'}]}]
        report = cobie.review_marks(rows, {'AHU-1','missing'}, marks)
        self.assertEqual(report['missingNames'], ['missing'])
        row = report['rows'][0]
        self.assertEqual(row['occurrenceMarkStatus'], 'conflicting-mark')
        self.assertEqual(row['identifier'], a.GlobalId)
        self.assertEqual([item['identifier'] for item in row['sameNameCandidates']], [b.GlobalId])
        self.assertEqual({p['value'] for p in row['sameNameCandidates'][0]['properties']}, {'AHU-1','other'})

    def test_mark_without_stable_identifier_does_not_resolve_a_row(self):
        marks = [{'documentId':'model','expressId':7,'identifier':'candidate','properties':[{'value':'F1'}]}]
        rows = [{'row':2,'name':'F1','status':'missing-valid-identifier','modelMatches':[]}]
        result = cobie.review_marks(rows, {'F1'}, marks)['rows'][0]
        self.assertEqual(result['occurrenceMarkStatus'], 'unresolved-identifier-or-class')
        self.assertEqual(result['sameNameCandidates'], marks)

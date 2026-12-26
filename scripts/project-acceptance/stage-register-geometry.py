"""Local edit probes for stage register geometry. Only disposable copies are saved.

The supported profile is the platform's millimetre LINE/CIRCLE/TEXT drawings
and IFC4 spatially assigned elements with extruded bodies. These checks do not
establish drawing completeness, solid validity, design compliance or approval.
"""
import importlib.util
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import ezdxf
from ezdxf.lldxf.tagwriter import TagCollector
import ifcopenshell

_spec = importlib.util.spec_from_file_location(
    'stage_file_checks', Path(__file__).resolve().parents[1] / 'validate-engineering-delivery.py')
_files = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_files)
require, sha = _files.require, _files.sha


def _dxf_state(doc):
    require(doc.units == 4, 'Expected millimetre drawing')
    state = {}
    for e in doc.modelspace():
        require(e.dxftype() in {'LINE', 'CIRCLE', 'TEXT'}, 'Unsupported DXF entity')
        key = e.dxf.handle
        require(key and key not in state, 'Missing or duplicate DXF handle')
        # Use the same canonical treatment of optional defaults as saveas
        # (e.g. explicit zero rotation and omitted rotation are identical).
        writer = TagCollector(dxfversion=doc.dxfversion, optional=False)
        e.export_dxf(writer)
        tags = writer.tags
        for tag in tags:
            _files.finite(tag.value)
        state[key] = tuple(tags)
    return state


def check_dxf(path: Path) -> dict:
    """Move one real primitive 1 mm. Retain every other modelspace tag."""
    source = _files.inspect_dxf(path, 'stage.dxf')
    doc = ezdxf.readfile(path)
    before = _dxf_state(doc)
    target = next((e for e in doc.modelspace() if
                   (e.dxftype() == 'LINE' and e.dxf.start != e.dxf.end) or
                   (e.dxftype() == 'CIRCLE' and e.dxf.radius > 0)), None)
    require(target is not None, 'DXF lacks editable nondegenerate geometry')
    key = target.dxf.handle
    target.translate(1., 0., 0.)
    expected = _dxf_state(doc)
    require([k for k in before if before[k] != expected[k]] == [key], 'DXF edit is not isolated')
    with TemporaryDirectory() as directory:
        edited = Path(directory) / 'edited.dxf'
        doc.saveas(edited)
        reopened = ezdxf.readfile(edited)
        require(reopened.dxfversion == doc.dxfversion and _dxf_state(reopened) == expected,
                'DXF save/reopen changed source entities or lost the edit')
        audit = reopened.audit()
        require(not audit.errors and not audit.fixes, 'Edited DXF requires repairs')
        require(sha(edited) != source['sha256'], 'DXF edit did not persist')
    require(sha(path) == source['sha256'], 'Original DXF changed')
    return {'entities': len(before), 'entityClasses': source['entityClasses'],
            'units': 'mm', 'editedType': target.dxftype(), 'translationMm': 1,
            'unchangedEntities': len(before) - 1, 'editedReadback': True,
            'sourceUnchanged': True, 'sha256': source['sha256']}


def _ifc_state(model):
    # IfcOpenShell preserves STEP identifiers on a normal save. Comparing all
    # records by id covers references, placements, representations and profiles
    # as well as assignments and GUIDs, without depending on file/header order.
    rows = {e.id(): str(e) for e in model}
    return rows


def _ifc_elements(model):
    require(model.schema == 'IFC4', 'Unsupported IFC schema')
    roots = model.by_type('IfcRoot')
    ids = {e.GlobalId for e in roots}
    require(len(ids) == len(roots) and all(re.fullmatch(r'[0-3][0-9A-Za-z_$]{21}', g or '')
                                            for g in ids), 'Invalid or duplicate IFC GlobalId')
    projects = model.by_type('IfcProject')
    require(len(projects) == 1, 'Expected one IFC project')
    parent = {}
    for rel in model.by_type('IfcRelAggregates'):
        for child in rel.RelatedObjects:
            require(child not in parent, 'Duplicate IFC aggregate assignment')
            parent[child] = rel.RelatingObject
    for rel in model.by_type('IfcRelContainedInSpatialStructure'):
        for child in rel.RelatedElements:
            require(child not in parent, 'Ambiguous IFC spatial assignment')
            parent[child] = rel.RelatingStructure
    physical = [e for e in model.by_type('IfcElement')
                if not e.is_a('IfcFeatureElement') and not e.is_a('IfcVirtualElement')]
    represented = []
    for e in physical:
        node, seen = e, set()
        while node in parent:
            require(node not in seen, 'IFC spatial cycle')
            seen.add(node)
            node = parent[node]
        require(node == projects[0] and any(p.is_a('IfcBuildingStorey') for p in seen),
                'IFC element has no storey-to-project path')
        if not e.Representation:
            require(e.IsDecomposedBy, 'Unrepresented IFC element')
            continue
        items = [i for rep in e.Representation.Representations
                 if rep.RepresentationIdentifier == 'Body' for i in rep.Items]
        require(items and all(i.is_a('IfcExtrudedAreaSolid') and i.Depth > 0 and i.SweptArea
                              for i in items), 'Unsupported or empty IFC body')
        represented.append(e)
    require(represented, 'IFC has no represented physical product')
    return represented, len(ids)


def check_ifc(path: Path) -> dict:
    """Change one represented element name and verify all STEP records."""
    source = _files.inspect_ifc(path, 'stage.ifc')
    model = ifcopenshell.open(str(path))
    elements, root_count = _ifc_elements(model)
    before = _ifc_state(model)
    target = elements[0]
    target.Name = 'TA-EDIT-B' if target.Name == 'TA-EDIT-A' else 'TA-EDIT-A'
    require(str(target) != before[target.id()], 'IFC edit is missing')
    before[target.id()] = str(target)
    with TemporaryDirectory() as directory:
        edited = Path(directory) / 'edited.ifc'
        model.write(str(edited))
        reopened = ifcopenshell.open(str(edited))
        require(reopened.schema == model.schema and _ifc_state(reopened) == before,
                'IFC save/reopen changed STEP records or lost the edit')
        require(reopened.by_guid(target.GlobalId).Name == target.Name, 'IFC edit did not persist')
        require(sha(edited) != source['sha256'], 'IFC edit did not change the file')
    require(sha(path) == source['sha256'], 'Original IFC changed')
    return {'products': len(model.by_type('IfcProduct')), 'representedElements': len(elements),
            'physicalElements': source['physicalElementCountIncludingAssemblies'],
            'storeys': len(model.by_type('IfcBuildingStorey')), 'globalIds': root_count,
            'schema': model.schema, 'unchangedRecords': len(before) - 1,
            'editedField': 'Name', 'editedReadback': True, 'sourceUnchanged': True,
            'sha256': source['sha256']}

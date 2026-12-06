#!/usr/bin/env python3
"""Validate federated BCF against official XSD and actual source IFC GUIDs."""
from pathlib import Path
import json,zipfile
from lxml import etree
import ifcopenshell
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'artifacts/bim-interop'
SCHEMAS=ROOT/'tests/fixtures/bcf-2.1'
def main():
    parser=etree.XMLParser(resolve_entities=False,no_network=True)
    sources=[OUT/'native-model.ifc',*sorted((ROOT/'tests/fixtures/ifc-external').glob('*.ifc'))]
    guids={e.GlobalId for file in sources for e in ifcopenshell.open(file).by_type('IfcRoot')}
    schemas={name:etree.XMLSchema(etree.parse(str(SCHEMAS/name),parser))for name in ['version.xsd','project.xsd','markup.xsd','visinfo.xsd']}
    files=0;components=[];header_files=[]
    with zipfile.ZipFile(OUT/'coordination.bcfzip')as z:
        for name in z.namelist():
            schema='version.xsd'if name=='bcf.version'else'project.xsd'if name=='project.bcfp'else'markup.xsd'if name.endswith('/markup.bcf')else'visinfo.xsd'if name.endswith('.bcfv')else None
            if not schema:continue
            tree=etree.fromstring(z.read(name),parser);schemas[schema].assertValid(tree);files+=1
            for component in tree.findall('.//Component'):
                guid=component.get('IfcGuid');assert guid in guids,guid;components.append(guid)
            header_files.extend(n.text for n in tree.findall('.//Header/File/Filename'))
    assert len(components)==4 and len(header_files)==4
    print(json.dumps({'status':'passed','xsdFiles':files,'componentGUIDs':components,'sourceFiles':header_files,'validation':'official BCF 2.1 XSD + actual IFC source GlobalIds'}))
if __name__=='__main__':main()

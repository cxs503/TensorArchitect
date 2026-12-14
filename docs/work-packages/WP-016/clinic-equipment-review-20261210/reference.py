"""Read the design and handover records, then locate the two marked IFC occurrences."""
import hashlib, json, sys, tempfile, zipfile
from decimal import Decimal as D
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as ET

import ifcopenshell
import ifcopenshell.geom
from ifcopenshell.util.element import get_container, get_type, get_pset
import numpy as np

NS={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
def workbook(raw, sheets):
    with zipfile.ZipFile(BytesIO(raw)) as z:
        ss=ET.fromstring(z.read('xl/sharedStrings.xml'))
        strings=[''.join(v.text or '' for v in si.findall('.//s:t',NS)) for si in ss]
        book=ET.fromstring(z.read('xl/workbook.xml'))
        rels={e.attrib['Id']:e.attrib['Target'] for e in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
        names={s.attrib['name']:rels[s.attrib['{'+NS['r']+'}id']] for s in book.findall('.//s:sheet',NS)}
        result={}
        for name in sheets:
            rel=names[name]; root=ET.fromstring(z.read(rel.lstrip('/') if rel.startswith('/') else 'xl/'+rel))
            header={}; records=[]
            for row in root.findall('s:sheetData/s:row',NS):
                values={}
                for c in row.findall('s:c',NS):
                    s=c.findtext('s:v','',NS); k=''.join(x for x in c.attrib['r'] if x.isalpha())
                    values[k]=strings[int(s)] if s and c.attrib.get('t')=='s' else s
                n=int(row.attrib['r'])
                if n==1:header=values
                else: records.append((n,{header[k]:v for k,v in values.items() if header.get(k)}))
            result[name]=records
        return result
def main(archive, marked, out):
    review=json.loads(marked.read_bytes()); stages={}; evidence={}
    with zipfile.ZipFile(archive) as z:
        listed=json.loads(z.read('source-files.json'))
        sources={r['originalName']:r for r in listed}
        def original(n):
            r=sources[n]; b=z.read(r['path']); assert hashlib.sha256(b).hexdigest()==r['sha256']
            evidence[n]={k:r[k] for k in ['documentId','sha256','bytes']};return b
        for n in sorted(name for name in sources if name.endswith('.xlsx')):
            role='design' if 'Design' in n else 'handover'
            book=workbook(original(n),['Component','Type','Attribute','Document'])
            extract={}
            for sheet in ['Component','Type','Attribute']:
                name='RowName' if sheet=='Attribute' else 'Name'
                records=[{'row':i,**{k:v for k,v in fields.items() if k in
                  {'Name','TypeName','Space','SheetName','RowName','Value','Unit','ExtIdentifier','ExtObject','ModelNumber'}}}
                  for i,fields in book[sheet]
                  if (fields.get(name) in (('AHU-1','AHU-2','Fan- RAF-1','Fan- RAF-2') if sheet=='Component' else
                    ('AHU','Fan- Centrifugal Air Foil') if sheet=='Type' else ('AHU-1','Fan- RAF-1'))
                    and (sheet!='Attribute' or fields.get('SheetName')=='Component'))]
                extract[sheet]=records
            extract['TestReportRows']=[i for i,row in book['Document'] if row.get('File')=='V2-SD-09-FieldTestReport-AHU1.pdf']
            stages[role]=extract
        electrical='Clinic_Electrical.ifc'; mechanical='Clinic_HVAC.ifc'
        for n in [electrical,mechanical]:(out/n).write_bytes(original(n))
        field='V2-SD-09-FieldTestReport-AHU1.pdf'; original(field)
    states=[{r['Name']:(r['Value'],r['Unit']) for r in stages[role]['Attribute'] if r['RowName']=='AHU-1'} for role in ['design','handover']]
    assert states[0]==states[1]
    state=states[0]; flow,unit=state['Fan Total Air']; pressure,punit=state['Fan Design Ext S.P.']
    assert (unit,punit)==('L/s','kPa')
    qdp=[{'flowLps':float(v),'QtimesDeltaPMW':float(D(v)/1000*D(pressure)*1000/1000000)} for v in flow.split('/')]
    result={}
    f=ifcopenshell.open(str(out/electrical));settings=ifcopenshell.geom.settings();settings.set('use-world-coords',True)
    typeguid=next(r['ExtIdentifier'] for r in stages['handover']['Type'] if r['Name']=='AHU')
    tabguid=next(r['ExtIdentifier'] for r in stages['handover']['Component'] if r['Name']=='AHU-1')
    def describe(f,guid):
        obj=f.by_guid(guid);assigned=get_type(obj);room=get_container(obj)
        values={p.NominalValue.wrappedValue for r in obj.IsDefinedBy
                if r.is_a('IfcRelDefinesByProperties') and r.RelatingPropertyDefinition.is_a('IfcPropertySet')
                and r.RelatingPropertyDefinition.Name=='Identity Data' for p in r.RelatingPropertyDefinition.HasProperties
                if p.is_a('IfcPropertySingleValue') and p.Name=='Mark' and p.NominalValue}
        assert len(values)==1
        tag=next(iter(values))
        sh=ifcopenshell.geom.create_shape(settings,obj); coords=np.array(sh.geometry.verts).reshape((-1,3))
        return {'id':obj.id(),'identifier':guid,'class':obj.is_a(),'occurrenceMark':tag,'space':room.Name,'spaceGuid':room.GlobalId,
                     'assignedType':{'id':assigned.id(),'class':assigned.is_a(),'identifier':assigned.GlobalId},
                     'worldBoundsMetres':[coords.min(axis=0).tolist(),coords.max(axis=0).tolist()]}
    for guid in [tabguid,typeguid]:
        rec=describe(f,guid);result[rec['occurrenceMark']]=rec
    m=ifcopenshell.open(str(out/mechanical))
    mechanical_docs={x['name']:x for x in review['stages']['design']['occurrenceMarkReview']['rows']}
    other={}
    for tag in ['AHU-1','AHU-2']:
        cand=[c for c in mechanical_docs[tag]['sameNameCandidates'] if c['documentId']==evidence[mechanical]['documentId']]
        assert len(cand)==1
        other[tag]=describe(m,cand[0]['identifier'])
        assert other[tag]['occurrenceMark']==tag
    fan=describe(f,'0VU2rHYgPAX8k2yXfmStdn')
    assert fan['occurrenceMark']=='RAF-1' and fan['space']!='2D05'
    assert result['AHU-2']['identifier']==tabguid and result['AHU-1']['identifier']==typeguid
    assert result['AHU-2']['assignedType']==result['AHU-1']['assignedType']
    for role,st in stages.items():
        by_name={r['Name']:r for r in st['Component']}; rows=review['stages'][role]['occurrenceMarkReview']['rows']
        assert len(rows)==4
        for r in rows:
            c=by_name[r['name']];assert (c['row'],c['ExtIdentifier'])==(r['row'],r['identifier'])
            if r['name']=='AHU-1':
                assert r['occurrenceMarkStatus']=='conflicting-mark'
                assert {c['identifier'] for c in r['sameNameCandidates']}=={typeguid,other['AHU-1']['identifier']}
                assert r['identifierLinkedOccurrences'][0]['properties'][0]['value']=='AHU-2'
            else:assert r['occurrenceMarkStatus']=='unresolved-identifier-or-class'
    b1,b2=[np.array(result[n]['worldBoundsMetres']) for n in ('AHU-1','AHU-2')]
    result_json={'projectId':review['projectId'],'sourceRevision':review['sourceRevision'],'archiveSHA256':review['sourceArchiveSHA256'],
       'sources':evidence,'stages':stages,'electricalOccurrences':result,'hvacOccurrences':other,'candidateForPrintedRAF1Tag':fan,'boundingBoxCenterSeparationMetres':float(np.linalg.norm(b1.mean(axis=0)-b2.mean(axis=0))),
       'requestedMarkChecks':{s:r['occurrenceMarkReview'] for s,r in review['stages'].items()},
       'blowerDesignScreen':{'rawPressure':pressure,'pressureUnit':punit,'rawFlow':flow,'flowUnit':unit,'hypotheticalPairedDuty':qdp,'minimumMotorAsListed':list(state['Fan Min. Motor']),'status':'Unit and operating point require confirmation. Q times pressure is a dimensional screen only.'},
       'fieldTest':{'pages':[1,26],'designAndMeasuredByPrintedTag':{'AHU-1':[14120,14655],'RAF-1':[10285,10505]},'flowUnit':'Two printed alternatives; no visible choice on examined rows.','verifiedPhysicalEquipmentLink':False},
       'professionalApproval':False}
    (out/'equipment-review.json').write_text(json.dumps(result_json,ensure_ascii=False,indent=2)+'\n')
if __name__=='__main__':main(*(Path(v) for v in sys.argv[1:]))

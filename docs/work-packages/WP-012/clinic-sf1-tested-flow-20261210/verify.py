"""Recheck the COBie records and compare them to a visually transcribed, pinned field sheet."""
import hashlib
import json
import sys
from decimal import Decimal
from pathlib import Path
from openpyxl import load_workbook

design, handover, sources, output = map(Path, sys.argv[1:5])
def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def records(sheet):
    rows = iter(sheet.values)
    headings = next(rows)
    return [(number, dict(zip(headings, row))) for number, row in enumerate(rows, 2)]

def single(candidates):
    assert len(candidates) == 1
    return candidates[0]

name = 'Fan- SF-1'
editions = {}
for label, path in [('design', design), ('handover', handover)]:
    book = load_workbook(path, read_only=True, data_only=True)
    with_type = single([(i, row) for i, row in records(book['Component']) if row['Name'] == name])
    row_no, component = with_type
    type_no, equipment = single([(i, row) for i, row in records(book['Type']) if row['Name'] == component['TypeName']])
    assert component['Space'] == '2D05' and component['Description'] == 'Supply Fan'
    attrs = {row['Name']: {'row': i, 'value':row['Value'], 'unit':row['Unit']} for i, row in records(book['Attribute'])
             if row['SheetName']=='Component' and row['RowName']==name}
    linked = [{'row':i,'name':row['File'],'role':row['SheetName']} for i,row in records(book['Document'])
              if (row['SheetName'],row['RowName']) in [('Component',name),('Type',equipment['Name'])]]
    assert float(attrs['Total Air']['value']) == 3100 and attrs['Total Air']['unit']=='L/s'
    assert float(attrs['Ext. S.P.']['value']) == 125 and attrs['Ext. S.P.']['unit']=='Pa'
    editions[label] = {'fileSHA256':digest(path),'componentRow':row_no, 'typeRow':type_no,
                       'type':equipment['Name'],'model':equipment['ModelNumber'],'space':component['Space'],
                       'attributes':attrs,'links':linked}
    book.close()
field = 'V2-SD-09-ExhaustFans-SF1.pdf'
manual = 'Fan-Sidewall-ProductData.pdf'
assert {field.casefold(), manual.casefold()} <= {r['name'].casefold() for r in editions['handover']['links']}
assert digest(sources/field) == 'd2927786023bb9899b6fa9c7c677c64d23e53a144682de27d5d731fb0be94744'
assert digest(sources/manual) == '78e75397c8d2c979979589da1fedc2756f5b2dd47d7e9b2cc57f21c92f997b50'
# Original one-page scan, printed page 46. The airflow row explicitly adds L/S to the form.
scan = {'source':field,'sha256':digest(sources/field),'page':1,'printedPage':46,'dateAsPrinted':'6/3/02',
        'tag':'SF-1','roomAsPrinted':'2D-05','manufacturer':'Greenheck','model':'SS1-20-432-A15',
        'flowUnit':'L/s','designFlow':3100,'actualFlow':3000,'fanRPMDesign':1750,'fanRPMActual':'NA',
        'designExternalStaticPa':125,'actualExternalStatic':'NA','designVoltageV':480,'actualVoltageV':460,
        'designCurrentA':2.4,'actualCurrentA':2.0,'motorHP':1.5,'motorRPM':1725,'drive':'Direct Drive'}
assert editions['handover']['model'] == scan['model']
q_design = Decimal(str(editions['handover']['attributes']['Total Air']['value'])) / 1000
q_actual = Decimal(scan['actualFlow']) / 1000
pressure = Decimal(scan['designExternalStaticPa'])
assert q_design * 1000 == scan['designFlow'] and editions['handover']['attributes']['Max Speed']['unit']=='RPM'
out = {'projectId':'dossier-7410ec16-5b0a-4904-9190-a80394fcdedb','equipment':name,'editions':editions,'originalFieldSheet':scan,
       'manual':{'file':manual,'sha256':digest(sources/manual),'pages':5,'contents':'Installation, maintenance, troubleshooting and parts. No model-specific pressure/efficiency curve.'},
       'comparison':{'designFlowM3S':float(q_design),'recordedFlowM3S':float(q_actual),'flowDifferenceLS':int((q_actual-q_design)*1000),
                     'differencePercent':float((q_actual/q_design-1)*100),'designExternalStaticPa':int(pressure),
                     'measuredTotalPressurePa':None,'projectOperatingPoint':None,'annualElectricalKWh':None},
       'unresolved':['No measured pressure or fan RPM in the SF-1 field sheet.','No model-specific total-pressure and efficiency curve or branch resistance records established for this test.',
                     'COBie Max Speed is 45.5 RPM; the field sheet explicitly labels 1750 RPM as design fan speed. Their meanings are unresolved.',
                     'A component-specific acceptance tolerance and this project’s professional signoff have not been provided.'],
       'professionalReceipt':False}
output.write_text(json.dumps(out, ensure_ascii=False, indent=2)+'\n')

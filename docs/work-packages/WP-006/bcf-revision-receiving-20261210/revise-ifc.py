"""Create a software test revision of one public IFC object without changing its geometry."""
import hashlib,json,sys
from pathlib import Path
import ifcopenshell
from ifcopenshell.util.element import replace_attribute
src,out=map(Path,sys.argv[1:3])
source=src/'Clinic_Electrical.ifc'
assert hashlib.sha256(source.read_bytes()).hexdigest()=='70c436de1f1e8a860acfba61b68da1c9243d18dcbbddb98b88b550a642d95d32'
original=ifcopenshell.open(str(source))
guid='3mlsJvN5541AmnAA2SD4t5'
old=original.by_guid(guid);assert old.is_a()=='IfcBuildingElementProxy'
old_id=old.id()
info=old.get_info();keys=('GlobalId','OwnerHistory','Name','Description','ObjectType','ObjectPlacement','Representation','Tag')
new=original.create_entity('IfcFlowTerminal',**{key:info[key] for key in keys});new_id=new.id()
inverse=list(original.get_inverse(old));inverse_ids={e.id() for e in inverse}
for rel in inverse:replace_attribute(rel,old,new)
original.remove(old)
target=out/'Clinic_Electrical-QA-B.ifc';original.write(str(target))
a=ifcopenshell.open(str(source));b=ifcopenshell.open(str(target))
left={o.GlobalId:(o.id(),o.is_a()) for o in a.by_type('IfcProduct')};right={o.GlobalId:(o.id(),o.is_a()) for o in b.by_type('IfcProduct')}
assert len(left)==len(right)==2389 and set(left)==set(right)
assert [g for g in left if left[g]!=right[g]]==[guid]
aobj=a.by_guid(guid);bobj=b.by_guid(guid)
assert inverse_ids=={e.id() for e in b.get_inverse(bobj)}
for k in keys:
 x,y=getattr(aobj,k),getattr(bobj,k)
 assert (x.id() if isinstance(x,ifcopenshell.entity_instance) else x)==(y.id() if isinstance(y,ifcopenshell.entity_instance) else y)
report={'purpose':'simulated IFC classification revision for receiver tests','guid':guid,'oldClass':left[guid][1],'newClass':right[guid][1],
 'oldExpressId':old_id,'newExpressId':new_id,'representation':aobj.Representation.id(),'placement':aobj.ObjectPlacement.id(),
 'sameIncomingRelationIds':sorted(inverse_ids),'otherProductIdentitiesUnchanged':len(left)-1,
 'originalSHA256':hashlib.sha256(source.read_bytes()).hexdigest(),'revisedSHA256':hashlib.sha256(target.read_bytes()).hexdigest(),'revisedBytes':target.stat().st_size}
(out/'model-delta.json').write_text(json.dumps(report,indent=2)+'\n');print(report)

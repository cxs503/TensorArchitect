/** Join measured source object identities to existing coordination drawing membership. */
export function buildFinishDrawingLinks(schedule,index,drawingsIndexSHA256){
  const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
  need(index.format==='tensorarchitect-bim-drawings'&&index.schemaVersion===1&&index.projectId===schedule.projectId&&index.projectRevision===schedule.projectRevision&&index.units==='mm'&&index.worldUnits==='m','Drawing index model revision mismatch');
  need(/^[a-f0-9]{64}$/.test(drawingsIndexSHA256)&&Array.isArray(index.sheets)&&Array.isArray(schedule.rows),'Drawing index or measured rows missing');
  const ids=new Set(),byObject=new Map(),rowIds=new Set(),roomRegisters=new Map(),fileNames=new Set();
  for(const sheet of index.sheets){
    need(typeof sheet.id==='string'&&!ids.has(sheet.id)&&typeof sheet.svg==='string'&&typeof sheet.dxf==='string'&&Array.isArray(sheet.objectIds)&&sheet.view&&typeof sheet.view.kind==='string','Invalid drawing sheet index');
    ids.add(sheet.id);
    for(const name of [sheet.svg,sheet.dxf]){
      need(name.length>0&&!fileNames.has(name),'Duplicate drawing file identity');
      fileNames.add(name);
    }
    if(sheet.view.kind==='room-plan'){
      const register=sheet.roomRegister,levelId=sheet.view.levelId;
      need(register&&register.revision===index.projectRevision&&register.levelId===levelId&&typeof levelId==='string'&&Array.isArray(register.rows),'Room register revision or level mismatch');
      const numbered=new Set(),registered=new Set();
      for(const r of register.rows){
        need(typeof r.objectId==='string'&&sheet.objectIds.includes(r.objectId)&&!registered.has(r.objectId)&&Number.isSafeInteger(r.number)&&r.number>0&&!numbered.has(r.number)&&Number.isFinite(r.areaM2)&&r.areaM2>0,'Invalid room register row');
        need(!roomRegisters.has(r.objectId),'Ambiguous room register identity');
        registered.add(r.objectId);numbered.add(r.number);
        roomRegisters.set(r.objectId,{sheetId:sheet.id,levelId,number:r.number,modelNetProfileAreaM2:r.areaM2,svg:sheet.svg,dxf:sheet.dxf});
      }
      need(registered.size===sheet.objectIds.length,'Room register object coverage mismatch');
    }
    for(const objectId of new Set(sheet.objectIds)){
      const list=byObject.get(objectId)??[];
      list.push({sheetId:sheet.id,kind:sheet.view.kind,levelId:sheet.view.levelId??null,svg:sheet.svg,dxf:sheet.dxf});
      byObject.set(objectId,list);
    }
  }
  const rows=schedule.rows.map(row=>{
    need(Number.isSafeInteger(row.index)&&!rowIds.has(row.index)&&typeof row.levelId==='string'&&Array.isArray(row.sourceObjectIds)&&row.sourceObjectIds.includes(row.spaceId),'Invalid measured row identity');
    rowIds.add(row.index);
    const objects=row.sourceObjectIds.map(objectId=>{
      const views=(byObject.get(objectId)??[]).filter(v=>!['plan','room-plan'].includes(v.kind)||v.levelId===row.levelId);
      return {objectId,views,missingDirectView:views.length===0};
    });
    const roomRegister=roomRegisters.get(row.spaceId)??null;
    need(!roomRegister||roomRegister.levelId===row.levelId,'Measured room register level mismatch');
    return {index:row.index,levelId:row.levelId,spaceId:row.spaceId,role:row.role,objects,roomRegister};
  });
  return {schema:'reviewed-finish-drawing-links/v1',projectId:schedule.projectId,projectRevision:schedule.projectRevision,projectSHA256:schedule.projectSHA256,optionsSHA256:schedule.optionsSHA256,sourceBindingsSHA256:schedule.sourceBindingsSHA256,drawingsIndexSHA256,rows,engineeringApproved:false,readyForConstruction:false,scope:'Object membership and exact room register reference in existing coordination drawing index only; model net profile area is not measured finish area. No finish-specific detail, print or professional approval inferred.'};
}

/** Exact scoped CAD exchange receipt: require every linked drawing, the source
 * index and the measured schedule, but do not infer whole-building coverage. */
export function requiredFinishDrawingFileNames(links){
  const names=new Set(['finish-schedule.json','finish-schedule.csv','finish-drawing-links.json','BIM-drawings-index.json']);
  for(const row of links.rows)for(const object of row.objects)for(const view of object.views){
    names.add(view.svg);names.add(view.dxf);
  }
  return [...names].sort();
}
export function verifyFinishDrawingFileSet(links,expectedFiles,issuedFiles){
  const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
  const names=requiredFinishDrawingFileNames(links);
  need(Array.isArray(issuedFiles)&&issuedFiles.length===names.length,'Drawing file set mismatch');
  const received=new Map();
  for(const file of issuedFiles){
    need(file&&typeof file.name==='string'&&typeof file.content==='string'&&!received.has(file.name),'Invalid or duplicate drawing file');
    received.set(file.name,file.content);
  }
  const expected=new Map(expectedFiles.map(f=>[f.name,f.content]));
  for(const name of names){
    need(typeof expected.get(name)==='string'&&received.has(name),'Required drawing file missing: '+name);
    need(received.get(name)===expected.get(name),'Drawing file replay mismatch: '+name);
  }
  return names;
}

// Reviewed local numerical module. The input scene comes from the dossier-bound GIS importer.
export default function designTrailWidths({sceneJSON,selected,widthM,option}) {
  const scene=JSON.parse(sceneJSON);
  const ids=new Set(selected);
  if (ids.size!==selected.length || !ids.size) throw new Error('路段选择为空或重复。');
  let matched=0;
  const objects=scene.objects.map(object=>{
    if (!ids.has(object.id)) return object;
    if (object.kind!=='trail' || object.geometry.type!=='path') throw new Error('所选对象须为项目步道。');
    matched++;
    return {...object,geometry:{...object.geometry,width:widthM}};
  });
  if (matched!==ids.size) throw new Error('指定的路段未在本项目中找到。');
  return {...scene,name:scene.name+' · '+option,objects,assumptions:[...scene.assumptions,
    '选中路段的方案净宽为 '+widthM+' m；其余路段维持输入设计宽度。']};
}

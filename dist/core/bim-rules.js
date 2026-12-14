/** Explicit information requirements and a supported IDS 1.0 exchange subset. No building-code claims. */
import {normalizeInformationRules} from './bim-engineering-schema.js';

const IFC={wall:'IFCWALL',door:'IFCDOOR',window:'IFCWINDOW',space:'IFCSPACE',slab:'IFCSLAB',roof:'IFCSLAB',stair:'IFCSTAIR',column:'IFCCOLUMN',beam:'IFCBEAM',rebar:'IFCREINFORCINGBAR',foundation:'IFCFOOTING',pipe:'IFCPIPESEGMENT',duct:'IFCDUCTSEGMENT',cabletray:'IFCCABLECARRIERSEGMENT',equipment:'IFCBUILDINGELEMENTPROXY',railing:'IFCRAILING',furniture:'IFCFURNISHINGELEMENT',covering:'IFCCOVERING'};
const hasValue=v=>v!==null&&v!==undefined&&v!=='';
function actualValue(object,requirement){
  if(requirement.facet==='property')return object.properties?.find(p=>p.set===requirement.propertySet&&p.name===requirement.name)?.value;
  if(requirement.facet==='material')return object.material?.name??object.materialName;
  if(requirement.facet==='classification'){const c=object.classification;return c&&(!requirement.name||c.system===requirement.name)?c.code:undefined;}
  const attributes={Name:object.name,GlobalId:object.ifcGuid??object.globalId,Description:object.description,Tag:object.tag??object.id,ObjectType:object.typeName,PredefinedType:object.predefinedType};
  return Object.hasOwn(attributes,requirement.name)?attributes[requirement.name]:undefined;
}
function matches(value,requirement){
  const expected=requirement.value;if(!hasValue(value))return false;
  switch(requirement.operator){case 'exists':return true;case 'equals':return value===expected;case 'notEquals':return value!==expected;case 'min':return typeof value==='number'&&value>=expected;case 'max':return typeof value==='number'&&value<=expected;case 'range':return typeof value==='number'&&value>=expected[0]&&value<=expected[1];case 'oneOf':return expected.includes(value);default:return false;}
}
export function validateInformationRequirements(objects,inputRules){
  if(!Array.isArray(objects))throw new TypeError('信息检查需要实际构件列表');const rules=normalizeInformationRules(inputRules),results=[];
  for(const rule of rules){const a=rule.applicability,selected=objects.filter(o=>(!a.categories.length||a.categories.includes(o.category))&&(!a.ifcClasses.length||a.ifcClasses.map(x=>x.toUpperCase()).includes((o.ifcClass??'').toUpperCase()))&&(!a.objectIds.length||a.objectIds.includes(o.id)));
    if(!selected.length){results.push({ruleId:rule.id,ruleName:rule.name,objectId:null,status:rule.minOccurs===1?'fail':'not-applicable',reason:rule.minOccurs===1?'规则要求至少一个适用构件，但未找到。':'没有适用构件。'});continue;}
    for(const o of selected)for(let i=0;i<rule.requirements.length;i++){const requirement=rule.requirements[i],actual=actualValue(o,requirement),present=hasValue(actual),property=requirement.facet==='property'?o.properties?.find(p=>p.set===requirement.propertySet&&p.name===requirement.name):null;
      const observedType=property?.ifcType??property?.dataType??(['base','bim','authoring'].includes(o.source)?({number:'IFCREAL',boolean:'IFCBOOLEAN',text:'IFCTEXT'})[property?.type]:null),actualDataType=observedType?observedType.toUpperCase():null,typeMatches=requirement.dataType===null||actualDataType===requirement.dataType,match=matches(actual,requirement)&&typeMatches;const passed=requirement.cardinality==='prohibited'?!match:requirement.cardinality==='optional'&&!present?true:match;
      results.push({ruleId:rule.id,ruleName:rule.name,objectId:o.id,requirementIndex:i,status:passed?'pass':'fail',facet:requirement.facet,name:requirement.name,propertySet:requirement.propertySet,operator:requirement.operator,expected:requirement.value,actual:actual??null,expectedDataType:requirement.dataType,actualDataType,reason:passed?'满足此信息要求。':!present?'所需信息缺失。':!typeMatches?'IFC 数据类型不匹配或无法核实。':'信息值不符合此要求。'});
    }
  }
  return {status:!rules.length?'not-configured':results.some(r=>r.status==='fail')?'failed':'passed',standard:'project-information-rules / supported IDS 1.0 subset',geometryChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,summary:{rules:rules.length,objects:objects.length,passed:results.filter(r=>r.status==='pass').length,failed:results.filter(r=>r.status==='fail').length,notApplicable:results.filter(r=>r.status==='not-applicable').length},results};
}

const escapeXML=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const simple=value=>'<ids:simpleValue>'+escapeXML(value)+'</ids:simpleValue>';
function restriction(requirement){
  if(requirement.operator==='exists')return '';
  if(requirement.operator==='notEquals')throw new RangeError('IDS 子集不导出 notEquals；请使用枚举或独立规则。');
  if(requirement.operator==='equals'&&typeof requirement.value==='string')return simple(requirement.value);
  const values=requirement.operator==='oneOf'?requirement.value:[requirement.value],types=new Set(values.map(v=>typeof v));if(types.size>1||values.some(v=>v===null))throw new RangeError('IDS 值枚举需要同一标量类型');
  const numeric=['min','max','range'].includes(requirement.operator)||types.has('number'),base=numeric?'xs:double':types.has('boolean')?'xs:boolean':'xs:string';let facets='';
  if(['oneOf','equals'].includes(requirement.operator))facets=values.map(v=>'<xs:enumeration value="'+escapeXML(v)+'"/>').join('');
  if(requirement.operator==='min'||requirement.operator==='range')facets+='<xs:minInclusive value="'+escapeXML(requirement.operator==='range'?requirement.value[0]:requirement.value)+'"/>';
  if(requirement.operator==='max'||requirement.operator==='range')facets+='<xs:maxInclusive value="'+escapeXML(requirement.operator==='range'?requirement.value[1]:requirement.value)+'"/>';
  return '<xs:restriction base="'+base+'">'+facets+'</xs:restriction>';
}
function requirementXML(r){const value=restriction(r),cardinality=' cardinality="'+r.cardinality+'"';
  if(r.facet==='property'){const dataType=r.dataType;return '<ids:property'+cardinality+(dataType?' dataType="'+dataType+'"':'')+'><ids:propertySet>'+simple(r.propertySet)+'</ids:propertySet><ids:baseName>'+simple(r.name)+'</ids:baseName>'+(value?'<ids:value>'+value+'</ids:value>':'')+'</ids:property>';}
  if(r.facet==='attribute')return '<ids:attribute'+cardinality+'><ids:name>'+simple(r.name)+'</ids:name>'+(value?'<ids:value>'+value+'</ids:value>':'')+'</ids:attribute>';
  if(r.facet==='material')return '<ids:material'+cardinality+'>'+(value?'<ids:value>'+value+'</ids:value>':'')+'</ids:material>';
  return '<ids:classification'+cardinality+'>'+(value?'<ids:value>'+value+'</ids:value>':'')+'<ids:system>'+simple(r.name)+'</ids:system></ids:classification>';
}
export function exportInformationIDS(inputRules,{title='TensorArchitect 项目信息要求',description='仅信息要求检查；不包含几何或法规合规判断。'}={}){
  const rules=normalizeInformationRules(inputRules);if(!rules.length)throw new RangeError('IDS 交付至少需要一项 specification');
  const specifications=rules.map(rule=>{if(rule.applicability.objectIds.length)throw new RangeError('IDS 子集不导出平台私有构件 ID；请使用 IFC 类适用范围。');const fromCategory=rule.applicability.categories.map(c=>IFC[c]);if(fromCategory.some(c=>!c))throw new RangeError('类别没有 IFC 映射');const rawClasses=rule.applicability.ifcClasses.map(c=>c.toUpperCase());const classes=[...new Set(rawClasses.length&&fromCategory.length?rawClasses.filter(c=>fromCategory.includes(c)):rawClasses.length?rawClasses:fromCategory)];if(!classes.length)throw new RangeError('IDS 交换需要明确且非空的 IFC 类适用范围');const entityName=classes.length===1?simple(classes[0]):restriction({operator:'oneOf',value:classes});
    return '<ids:specification name="'+escapeXML(rule.name)+'" identifier="'+escapeXML(rule.id)+'" ifcVersion="IFC4" description="'+escapeXML(rule.description)+'"><ids:applicability minOccurs="'+rule.minOccurs+'" maxOccurs="unbounded"><ids:entity><ids:name>'+entityName+'</ids:name></ids:entity></ids:applicability><ids:requirements>'+rule.requirements.map(requirementXML).join('')+'</ids:requirements></ids:specification>';
  }).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<ids:ids xmlns:ids="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://standards.buildingsmart.org/IDS https://standards.buildingsmart.org/IDS/1.0/ids.xsd"><ids:info><ids:title>'+escapeXML(title)+'</ids:title><ids:description>'+escapeXML(description)+'</ids:description></ids:info><ids:specifications>'+specifications+'</ids:specifications></ids:ids>\n';
}

function decodeXML(text){if(/&(?!(?:#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);)/.test(text))throw new RangeError('IDS XML 不允许自定义实体或裸 &');return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,(_,v)=>{if(v[0]==='#'){const n=v[1]==='x'?parseInt(v.slice(2),16):parseInt(v.slice(1),10);if(!Number.isInteger(n)||n<32&&![9,10,13].includes(n)||n>0x10ffff||n>=0xd800&&n<=0xdfff)throw new RangeError('IDS XML 字符引用无效');return String.fromCodePoint(n);}return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[v];});}
function parseXML(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>2*1024*1024)throw new RangeError('IDS XML 上限 2 MiB');if(/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(text))throw new RangeError('IDS 子集不接受 DTD、实体或 CDATA');const root={name:'#root',attrs:{},namespaces:{},children:[],text:''},stack=[root];let offset=0,nodes=0;
  const tokens=/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<[^>]*>|[^<]+/g;for(const match of text.matchAll(tokens)){if(match.index!==offset)throw new RangeError('IDS XML 存在无法解析的字符');offset+=match[0].length;const token=match[0];if(token.startsWith('<?')||token.startsWith('<!--'))continue;
    if(token.startsWith('</')){const name=token.slice(2,-1).trim();if(stack.length===1||stack.pop().qualifiedName!==name)throw new RangeError('IDS XML 标签不匹配');continue;}
    if(token.startsWith('<')){const m=token.match(/^<([A-Za-z_][\w.:-]*)([\s\S]*?)(\/?)>$/);if(!m)throw new RangeError('IDS XML 标签无效');const attrs=Object.create(null),source=m[2],rx=/\s+([A-Za-z_][\w.:-]*)\s*=\s*("[^"]*"|'[^']*')/g;let position=0;for(const attr of source.matchAll(rx)){if(source.slice(position,attr.index).trim())throw new RangeError('IDS XML 属性无效');if(Object.hasOwn(attrs,attr[1]))throw new RangeError('IDS XML 属性重复');attrs[attr[1]]=decodeXML(attr[2].slice(1,-1));position=attr.index+attr[0].length;}if(source.slice(position).trim())throw new RangeError('IDS XML 属性未闭合');const namespaces={...stack.at(-1).namespaces};for(const [key,value]of Object.entries(attrs))if(key==='xmlns')namespaces['']=value;else if(key.startsWith('xmlns:'))namespaces[key.slice(6)]=value;const pieces=m[1].split(':'),name=pieces.at(-1),ns=namespaces[pieces.length===2?pieces[0]:''];if(!['http://standards.buildingsmart.org/IDS','http://www.w3.org/2001/XMLSchema'].includes(ns))throw new RangeError('IDS XML 节点命名空间无效');const node={qualifiedName:m[1],name,ns,attrs,namespaces,children:[],text:''};stack.at(-1).children.push(node);if(++nodes>10000)throw new RangeError('IDS XML 节点过多');if(!m[3])stack.push(node);if(stack.length>30)throw new RangeError('IDS XML 嵌套过深');
    }else stack.at(-1).text+=decodeXML(token);
  }
  if(offset!==text.length||stack.length!==1||root.children.length!==1||root.text.trim())throw new RangeError('IDS XML 文档不完整');return root.children[0];
}
function one(node,name,required=true){const found=node.children.filter(n=>n.name===name);if(found.length>1||required&&found.length!==1)throw new RangeError('IDS 缺少或重复 '+name);return found[0]??null;}
const childrenOnly=(node,names)=>{for(const child of node.children){if(!names.includes(child.name))throw new RangeError('IDS 子集不支持 '+node.name+'/'+child.name);const expected=['restriction','enumeration','minInclusive','maxInclusive'].includes(child.name)?'http://www.w3.org/2001/XMLSchema':'http://standards.buildingsmart.org/IDS';if(child.ns!==expected)throw new RangeError('IDS 子节点命名空间无效');}if(node.text.trim())throw new RangeError('IDS 节点包含非预期文本');};
function parseRestriction(node,{numeric=false,boolean=false}={}){
  if(!node)return {operator:'exists',value:null};childrenOnly(node,['simpleValue','restriction']);if(node.children.length!==1)throw new RangeError('IDS 值必须是单个 simpleValue 或 restriction');const child=node.children[0];
  if(child.name==='restriction'){const parts=(child.attrs.base??'').split(':'),base=parts.at(-1),uri=child.namespaces[parts.length===2?parts[0]:''];if(uri!=='http://www.w3.org/2001/XMLSchema'||!['string','double','integer','boolean'].includes(base))throw new RangeError('IDS restriction base 未实现');if(['double','integer'].includes(base))numeric=true;if(base==='boolean')boolean=true;}
  const scalar=text=>boolean?(text==='true'||text==='1'?true:text==='false'||text==='0'?false:(()=>{throw new RangeError('IDS 布尔值无效');})()):numeric?(Number.isFinite(Number(text))&&text.trim()?Number(text):(()=>{throw new RangeError('IDS 数值无效');})()):text;
  if(child.name==='simpleValue'){if(child.children.length)throw new RangeError('IDS simpleValue 不允许子节点');return {operator:'equals',value:scalar(child.text)};}
  childrenOnly(child,['enumeration','minInclusive','maxInclusive']);const enumValues=child.children.filter(c=>c.name==='enumeration');if(enumValues.length){if(enumValues.length!==child.children.length)throw new RangeError('IDS 子集不支持混合枚举与范围');return {operator:'oneOf',value:enumValues.map(c=>scalar(c.attrs.value??''))};}
  const lower=one(child,'minInclusive',false),upper=one(child,'maxInclusive',false);if(!lower&&!upper)throw new RangeError('IDS restriction 没有受支持的约束');const convert=x=>{const n=Number(x);if(x===undefined||!Number.isFinite(n))throw new RangeError('IDS 范围值无效');return n;};return lower&&upper?{operator:'range',value:[convert(lower.attrs.value),convert(upper.attrs.value)]}:lower?{operator:'min',value:convert(lower.attrs.value)}:{operator:'max',value:convert(upper.attrs.value)};
}
function fixedValue(node){const parsed=parseRestriction(node);if(parsed.operator!=='equals'||typeof parsed.value!=='string')throw new RangeError('IDS 子集需要固定的属性名称、属性集或分类体系');return parsed.value;}
export function importInformationIDS(text){
  const root=parseXML(text);if(root.name!=='ids'||!Object.entries(root.attrs).some(([k,v])=>k.startsWith('xmlns')&&v==='http://standards.buildingsmart.org/IDS'))throw new RangeError('未识别 IDS 命名空间');childrenOnly(root,['info','specifications']);const specs=one(root,'specifications');childrenOnly(specs,['specification']);
  const rules=specs.children.map((spec,i)=>{childrenOnly(spec,['applicability','requirements']);if(spec.attrs.ifcVersion!=='IFC4')throw new RangeError('IDS 子集当前只接受 IFC4；没有静默降级其他版本。');const applicability=one(spec,'applicability');childrenOnly(applicability,['entity']);const entity=one(applicability,'entity');childrenOnly(entity,['name']);const classes=parseRestriction(one(entity,'name'));if(!['equals','oneOf'].includes(classes.operator))throw new RangeError('IDS 实体适用范围仅支持固定值或枚举');if(applicability.attrs.maxOccurs!==undefined&&applicability.attrs.maxOccurs!=='unbounded')throw new RangeError('IDS 子集不支持有限 maxOccurs 或禁止整个适用集合');const minOccurs=Number(applicability.attrs.minOccurs??0);if(![0,1].includes(minOccurs))throw new RangeError('IDS minOccurs 仅支持 0 或 1');
    const requirements=one(spec,'requirements');childrenOnly(requirements,['property','attribute','material','classification']);const values=requirements.children.map(facet=>{const cardinality=facet.attrs.cardinality??'required',base={facet:facet.name,cardinality,name:'',propertySet:''};
      if(facet.name==='property'){childrenOnly(facet,['propertySet','baseName','value']);base.name=fixedValue(one(facet,'baseName'));base.propertySet=fixedValue(one(facet,'propertySet'));const dataType=facet.attrs.dataType??null;if(dataType!==null&&!['IFCLABEL','IFCTEXT','IFCIDENTIFIER','IFCREAL','IFCINTEGER','IFCBOOLEAN'].includes(dataType))throw new RangeError('IDS 属性数据类型未实现（含计量单位的值需先完成 SI 转换） '+dataType);return {...base,dataType,...parseRestriction(one(facet,'value',false),{numeric:['IFCREAL','IFCINTEGER'].includes(dataType),boolean:dataType==='IFCBOOLEAN'})};}
      if(facet.name==='attribute'){childrenOnly(facet,['name','value']);base.name=fixedValue(one(facet,'name'));if(!['Name','GlobalId','Description','Tag','ObjectType','PredefinedType'].includes(base.name))throw new RangeError('IDS 属性尚未映射 '+base.name);}
      if(facet.name==='material')childrenOnly(facet,['value']);if(facet.name==='classification'){childrenOnly(facet,['system','value']);base.name=fixedValue(one(facet,'system'));}
      return {...base,...parseRestriction(one(facet,'value',false))};
    });return {id:spec.attrs.identifier&&/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(spec.attrs.identifier)?spec.attrs.identifier:'IDS-'+(i+1),name:spec.attrs.name??'IDS 规则 '+(i+1),description:spec.attrs.description??'',applicability:{categories:[],ifcClasses:classes.operator==='equals'?[classes.value]:classes.value,objectIds:[]},requirements:values,minOccurs,source:'IDS 1.0 import; supported information subset'};
  });return {rules:normalizeInformationRules(rules),diagnostics:[],scope:'IFC4; entity applicability; property, attribute, material and classification requirements; simple values, enumerations and inclusive ranges'};
}

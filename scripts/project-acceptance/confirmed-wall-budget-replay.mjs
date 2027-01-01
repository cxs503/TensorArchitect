// WP-016: selected native BIM cost handoff, never a complete/signed budget.
import {createHash} from 'node:crypto';
import {buildingProjectKey,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {calculateConstructionBudget,normalizeConstructionBudget} from '../../dist/core/construction-cost.js';
const require=(ok,msg)=>{if(!ok)throw new Error(msg);};
const fields=['name','discipline','quantity','unit','unitRate','currency','kind','quantitySource','factor','priceSource','priceDate','measurementBasis'];
const token=(...parts)=>JSON.stringify(parts);
export function collectNativeBudget(project,packets,{currency,requiredDisciplines}){
  const p=normalizeBuildingProject(project),key=buildingProjectKey(p),rows=new Map(),sources=new Set(),ids=new Set();
  require(Array.isArray(packets)&&packets.length>0&&currency&&Array.isArray(requiredDisciplines),'explicit scope required');
  for(const packet of packets){
    require(packet.projectId===p.id&&packet.projectRevision===p.revision&&packet.projectKey===key,'stale packet');
    require(typeof packet.sourceId==='string'&&packet.sourceId.trim()&&!sources.has(packet.sourceId),'duplicate/missing source');sources.add(packet.sourceId);
    require(Array.isArray(packet.items)&&packet.items.length>0,'empty packet');
    for(const raw of packet.items){
      require(raw.sourceProjectKey===key,'stale row');
      const row=normalizeConstructionBudget({currency,items:[raw],sourceProjectKey:key},p).items[0];
      require(row.currency===currency&&row.objectIds.length===1&&row.scopeCode&&row.measurementBasis&&row.quantitySource!=='manual','explicit single-object native scope required');
      const sourceRow=token(packet.sourceId,row.id);require(!ids.has(sourceRow),'duplicate source row');ids.add(sourceRow);
      const k=token(row.objectIds[0],row.kind,row.scopeCode),sig=token(...fields.map(f=>row[f]));
      const provenance={sourceId:packet.sourceId,rowId:row.id,discipline:row.discipline};
      if(rows.has(k)){const current=rows.get(k);require(current.sig===sig,'conflicting duplicate scope');current.sources.push(provenance);}
      else rows.set(k,{row,sig,sources:[provenance]});
    }
  }
  const entries=[...rows.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0);
  const items=entries.map(([k,e])=>({...e.row,id:'native-scope-'+createHash('sha256').update(k).digest('hex')}));
  const report=calculateConstructionBudget(p,{currency,scope:'Selected native object cost handoff; not whole-project scope',scopeDeclaredComplete:false,sourceProjectKey:key,items},{requiredDisciplines});
  const ledger=report.rows.map((row,i)=>({...row,scopeIdentity:entries[i][0],provenance:entries[i][1].sources.sort((a,b)=>token(a.sourceId,a.rowId).localeCompare(token(b.sourceId,b.rowId)))}));
  return {...report,rows:ledger,scopeIdentityVersion:2,duplicateCount:ids.size-ledger.length,reviewOnly:true,engineeringApproved:false,readyForConstruction:false};
}

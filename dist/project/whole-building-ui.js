/** Preview against the current, saved project. Packet lifetime is explicit:
 * restore from the original JSON in the stage ZIP, never from another project. */
import {assertCurrentStructuralModel} from '../project-structural-workflow-ui.js';
import {checkJSON,hashJSON,PRODUCTION_MAX_BYTES} from '../core/production-data.js';
import {wholeBuildingHTML} from '../core/project-delivery/whole-building.js';

export function createWholeBuildingReview(controller,readCurrent) {
  let epoch=0, active=null;
  function clear() { epoch++; active=null; }
  async function prepare(packet={}) {
    clear();
    const turn=epoch, start=controller.state(), input=structuredClone(checkJSON(packet));
    function guard() {
      const s=controller.state();
      if(turn!==epoch || start.generation!==s.generation || s.invalidCount || s.exporting || s.busy)
        throw new Error('工程、输入或结构条件已变化，请重新核对本版结构。');
    }
    guard();
    const snapshot=async()=>assertCurrentStructuralModel(start.workspace,await readCurrent());
    const source=await snapshot(); guard();
    const {runWholeBuildingStatic}=await import('../core/structural/whole-building-static.js');
    const result=await runWholeBuildingStatic(start.workspace,input); guard();
    const fresh=await snapshot();
    if (await hashJSON(source)!==await hashJSON(fresh) || result.report.projectSHA256!==source.modelSHA256)
      throw new Error('复算期间保存模型或工程已变更，旧结果已撤销。');
    guard();
    active={turn,generation:start.generation,source,input,reportSHA256:result.reportSHA256};
    return result;
  }
  function capture() {
    const saved=active, turn=epoch;
    function check() {
      if(turn!==epoch || saved && (controller.state().generation!==saved.generation || saved!==active))
        throw new Error('本次结构附加条件已失效，请重新核验或移除后交付。');
    }
    check();
    return {options:saved ? {wholeBuildingPacket:structuredClone(saved.input),
      expectedWholeBuildingReportSHA256:saved.reportSHA256} : {},
      check(baseline) {
        check();
        if(saved && (!baseline?.model?.included || baseline.project.id!==saved.source.projectId ||
          baseline.model.documentId!==saved.source.selectedBuildingId ||
          baseline.model.revision!==saved.source.documentRevision || baseline.model.sha256!==saved.source.documentSHA256))
          throw new Error('当前交付基线与结构预览的工程或模型版本不同。');
      }};
  }
  return {prepare,clear,capture};
}

export function mountWholeBuildingReview({document,controller,readCurrent,download,invalidateExport}) {
  const get=id=>document.getElementById('production-whole-'+id);
  const action=get('check'), file=get('packet'), status=get('status'), host=get('result');
  const reset=get('reset'), gaps=get('gaps'), solver=get('skyline'), pairs=get('joints');
  let pairCSV=null;
  const review=createWholeBuildingReview(controller,readCurrent);
  let generation=controller.state().generation, epoch=0, pending=false, selected=false, csv=null;
  function clear(message) {
    epoch++; pending=false; selected=false; csv=null;
    review.clear(); invalidateExport();
    status.textContent=message;
    host.replaceChildren(); gaps.disabled=pairs.disabled=true; pairCSV=null;
  }
  function render(state,locked=false) {
    if(generation!==state.generation) {
      generation=state.generation;
      if(selected || pending || file.files.length || solver.value!=='input') {
        solver.value='input';
        file.value='';
        clear('生产输入已改变，已撤销结构附件。请核对新版条件后重新复算。');
      }
    }
    action.disabled=locked||pending||state.busy||state.exporting||!!state.invalidCount||!state.workspace.project;
    file.disabled=reset.disabled=solver.disabled=locked||state.exporting||pending;
  }
  file.onchange=()=>clear(file.files.length?'已选择条件。核对计算后才会附入交付包。':'已移除所选条件。');
  solver.onchange=()=>clear('求解方式已变更，请重新核对本版。');
  reset.onclick=()=>{solver.value='input';file.value='';clear('本次交付不附整栋结构资料。');};
  document.addEventListener('tensorarchitect:project-context',()=>{
    solver.value='input';file.value='';clear('工程选择已改变，请重新核对结构。');render(controller.state());
  });
  gaps.onclick=()=>{if(csv)download('whole-building-gaps.csv',csv,'text/csv');};
  pairs.onclick=()=>{if(pairCSV)download('whole-building-joint-pairs.csv',pairCSV,'text/csv');};
  action.onclick=async()=>{
    clear('正在读取同版 BIM 并核对分析范围…');
    const turn=epoch;
    pending=true; render(controller.state());
    try {
      const source=file.files[0];
      if(source && source.size>PRODUCTION_MAX_BYTES)throw new Error('请使用 16 MiB 以内的结构复核 JSON。');
      const packet=source?JSON.parse(await source.text()):{};
      if(turn!==epoch)return;
      if(solver.value==='skyline-v1' && packet?.conditions?.staticSolver!=='skyline-v1') {
        if(!packet?.conditions || typeof packet.conditions!=='object' || Array.isArray(packet.conditions))
          throw new Error('请先选择包含完整计算条件的整栋复核包。');
        if(packet.rcReview!==undefined || packet.cageReview!==undefined || packet.conditions.staticSolver!==undefined)
          throw new Error('已有求解或配筋复核依据，请沿用复核包条件或重建同版复核包。');
        packet.conditions.staticSolver='skyline-v1';
      }
      const result=await review.prepare(packet);
      if(turn!==epoch)return;
      host.innerHTML=wholeBuildingHTML(result.report);
      pairCSV=result.files['joints/pairs.csv']; pairs.disabled=!pairCSV;
      csv=result.files['gaps.csv']; gaps.disabled=false; selected=true;
      status.textContent=(result.report.cases.length?'已复算，导出时再次核验。':'仅有范围与缺项，未产生静力结果。')+
        '本次将附入项目交付包。结果摘要 '+result.reportSHA256.slice(0,12);
    } catch(error) {
      if(turn===epoch) { review.clear(); status.textContent='未附入交付包。'+error.message; }
    } finally {
      if(turn===epoch) { pending=false; render(controller.state()); }
    }
  };
  return {render,capture() {
    if(pending || ((file.files.length || solver.value!=='input') && !selected))throw new Error('请先核对已选的整栋结构条件，或移除条件后导出其他专业。');
    return review.capture();
  }};
}

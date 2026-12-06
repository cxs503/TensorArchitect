import {listBimObjects} from './core/bim-model.js';
import {engineeringReport,buildSpatialRoutes} from './core/bim-engineering.js';
import {measureBimQuantities,priceBimMeasurement} from './core/bim-measurement.js';

self.onmessage=event=>{
  const {requestId,kind,project,options={}}=event.data??{};
  try{
    let result;
    if(kind==='engineering')result=engineeringReport(project,listBimObjects(project),options);
    else if(kind==='spatial')result=buildSpatialRoutes(project,options);
    else if(kind==='measurement'){
      const measurement=measureBimQuantities(project,options);
      result={measurement,cost:priceBimMeasurement(project,measurement)};
    }else throw new Error('未知 BIM 分析任务');
    self.postMessage({requestId,result});
  }catch(error){self.postMessage({requestId,error:{code:error.code??'ANALYSIS_FAILED',message:error.message??String(error)}});}
};

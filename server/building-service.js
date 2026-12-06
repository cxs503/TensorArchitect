/** Building planning agent. Model parameters are executed by the same project kernel as the editor. */
import { normalizeBuildingProject, analyzeBuildingProject, generateBuildingLayout, applyBuildingAlternative, buildingProjectKey, LAYOUT_STRATEGIES, BUILDING_PROJECT_VERSION } from '../dist/core/building-project.js';
import { analyzeBuildingDesignQuality } from '../dist/core/building-quality.js';
import { BUILDING_AREA_POLICY } from '../dist/core/building-area-policy.js';
import { resolveBuildingProfile, buildTypeBrief, evaluateTypeRequirements } from '../dist/core/building-types.js';
import { modelConfiguration, callStructuredModel, parseModelJSON, DesignServiceError, addUsage } from './model-client.js';
import { jsonResponse, readRequestJSON } from './design-service.js';

const IDS = ['A01', 'A02', 'A03'];
// Project history stays with the editor. Candidate adoption retains the current
// authoritative versions, issues and model-run records in the project kernel.
const planningSnapshot = input => {
  const project = normalizeBuildingProject(input);
  return { ...project, versions: [], designRuns: [], issues: [] };
};
const objectSchema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const textSchema = { type: 'string', minLength: 1, maxLength: 600 };
const numberSchema = (minimum, maximum) => ({ type: 'number', minimum, maximum });
const listSchema = { type: 'array', minItems: 1, maxItems: 5, items: textSchema };
const colourSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };

const PLANNER_PROMPT = `你是建筑方案设计 agent。根据项目任务书和真实空间需求提出三套可编辑的建筑平面设计。
你只能输出给定 JSON 契约中的参数与设计说明，不能输出代码、完整项目、合规通过状态或自行修改工程阈值。
horizontal 是中央水平走道双侧布房；vertical 将走道转为纵向；perimeter 是沿建筑一侧走道、单侧布房。
三套方案分别使用这三种策略，且结合任务书调整走道净宽、需求排序、各类空间形状偏好与色彩。三套不能仅改名字。
corridorWidth 必须在 1.2–4.5 m，尽量达到用户设置的 minCorridorWidth，但不能声称满足未提供的法规。
programOrder 必须准确包含每个需求 ID 各一次；roomWeights 必须逐项给出 0.65–1.5 的有限数值。权重仅调整房间形状偏好，不改变目标面积、需求数量或最低面积。执行器按原始目标生成，剩余空间单列，无法容纳时明确失败。
所有房间、走道、墙、洞口和受限楼梯几何由执行器生成并计算。楼梯诊断按已建模净空间与相邻层生成，仍须核对规范、栏杆、构造和专业设计，不要声称已完成工程批准。
必须保留场地、建筑外轮廓、楼层、任务书、类型任务书designProfile、用户阈值、空间需求和锁定对象。
如果提供typeRequirements，须按具体用途的输入、空间需求和待核验专业任务解释方案。医疗工艺、机场运行、工业物流、实验室等级等不能由通用矩形走道布局证明；请在unverified保留相关未验证项，不能声称已经实现。
中文说明解释空间组织、使用流线与色材层次的取舍。不得自行声称具体房间面积、长宽比、日照、通风、节能或规范达标；这些结果只能读取执行器实测输出，未计算的保持未核验。
appearance只表达视觉意向。所有输出简明完整：name不超过40字，intent不超过180字，tradeoffs和unverified各1–3条。`;

const assertObject = (value, allowed, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key)) || allowed.some(key => !Object.hasOwn(value, key))) throw new TypeError(`${label} 字段不完整或包含未知字段。`);
  return value;
};
const text = (value, label, max = 600) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new TypeError(`${label} 必须是 1–${max} 字符的文本。`);
  return value.trim();
};
const stringList = (value, label) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5) throw new TypeError(`${label} 必须为 1–5 条说明。`);
  return value.map(item => text(item, label));
};
const reason = error => error instanceof SyntaxError ? '模型没有返回有效 JSON 对象。' : String(error.message || '模型参数不符合项目约束。').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 260);
const sha = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(n => n.toString(16).padStart(2, '0')).join('');

export function createBuildingProposalSchema(input) {
  const project = normalizeBuildingProject(input), programIds = project.program.map(item => item.id);
  const parameters = objectSchema({ strategy: { type: 'string', enum: LAYOUT_STRATEGIES }, corridorWidth: numberSchema(1.2, 4.5),
    programOrder: { type: 'array', minItems: programIds.length, maxItems: programIds.length, items: { type: 'string', enum: programIds } },
    roomWeights: objectSchema(Object.fromEntries(programIds.map(id => [id, numberSchema(.65, 1.5)]))) });
  const alternative = objectSchema({ name: textSchema, intent: textSchema, parameters,
    appearance: objectSchema(Object.fromEntries(['wall', 'roof', 'glazing', 'accent'].map(key => [key, colourSchema]))),
    tradeoffs: listSchema, unverified: listSchema });
  return objectSchema({ summary: textSchema, alternatives: objectSchema(Object.fromEntries(IDS.map(id => [id, alternative]))) });
}

export function executeBuildingProposal(input, raw) {
  const project = planningSnapshot(input), baseKey = buildingProjectKey(project);
  assertObject(raw, ['summary', 'alternatives'], '模型规划'); text(raw.summary, '任务摘要');
  assertObject(raw.alternatives, IDS, '三套规划');
  const usedStrategies = new Set();
  const alternatives = IDS.map(id => {
    const item = assertObject(raw.alternatives[id], ['name', 'intent', 'parameters', 'appearance', 'tradeoffs', 'unverified'], '候选 '+id);
    const parameters = assertObject(item.parameters, ['strategy', 'corridorWidth', 'programOrder', 'roomWeights'], '布局参数');
    if (usedStrategies.has(parameters.strategy)) throw new TypeError('三套规划必须使用不同的空间组织策略。');
    usedStrategies.add(parameters.strategy);
    assertObject(parameters.roomWeights, project.program.map(item => item.id), '逐项形状偏好');
    assertObject(item.appearance, ['wall', 'roof', 'glazing', 'accent'], '建筑外观');
    const candidate = generateBuildingLayout(project, parameters);
    candidate.appearance = structuredClone(item.appearance);
    const normalized = normalizeBuildingProject(candidate);
    const designQuality = analyzeBuildingDesignQuality(normalized);
    if(!designQuality.readyForDesignReview)throw new RangeError('候选 '+id+' 未满足原始空间数量、用途或目标面积：'+(designQuality.issues?.map(issue=>issue.message).join('；')||'请检查实际面积与任务书'));
    const alternative = { id, name: text(item.name, '方案名称', 120), intent: text(item.intent, '设计意图', 1200),
      parameters: structuredClone(parameters), baseKey, source: 'model-generated', project: normalized,
      analysis: analyzeBuildingProject(normalized), designQuality, tradeoffs: stringList(item.tradeoffs, '设计取舍'), unverified: stringList(item.unverified, '待复核事项'), applicable: true, blockedReason: null };
    // Never trust a provider to preserve locks or control inputs. Adoption is checked here and again in the editor.
    applyBuildingAlternative(project, alternative);
    return alternative;
  });
  const geometric = alternatives.map(a => JSON.stringify([a.project.spaces, a.project.walls, a.project.openings]));
  if (new Set(geometric).size !== 3) throw new TypeError('三套规划未形成三套不同的实际几何。');
  return { summary: raw.summary.trim(), kernelVersion:BUILDING_PROJECT_VERSION, alternatives };
}

function plannerInput(raw) {
  assertObject(raw, ['project', 'brief'], '建筑设计请求');
  const project = planningSnapshot(raw.project), brief = text(raw.brief, '建筑设计任务书', 6000);
  if (!project.program.length || !project.program.some(item => item.count > 0)) throw new TypeError('请先填写具有实际数量的空间需求。');
  if (project.program.length > 24 || project.levels.length > 24 || project.program.reduce((n, p) => n+p.count, 0) > 150) throw new RangeError('本轮模型设计支持最多24类需求、24层和150个需求空间；可继续使用项目编辑与分范围设计。');
  const locked = ['buildings', 'levels', 'spaces', 'walls', 'openings'].flatMap(key => project[key].filter(object => object.locked).map(object => ({ collection: key, id: object.id })));
  // Complete-layout generation cannot promise to preserve arbitrary locked partitions. Fail before billing.
  if (locked.length) throw new TypeError('整栋空间重新布局包含锁定对象，无法安全替换。请保留当前方案并先明确可调整范围；不要用模型自动解除锁定。');
  // A necessary capacity bound can reject an impossible brief before any paid
  // provider call. Passing this bound does not promise the actual layout fits.
  const buildings=new Map(project.buildings.map(b=>[b.id,b]));
  const floorAreas=project.levels.map(level=>{const b=buildings.get(level.buildingId);return b.width*b.depth;});
  const minimumAccepted=program=>Math.max(program.minArea,program.targetArea*(1-BUILDING_AREA_POLICY.areaTolerancePercent/100));
  const requiredArea=project.program.reduce((sum,p)=>sum+p.count*minimumAccepted(p),0),grossArea=floorAreas.reduce((sum,a)=>sum+a,0);
  if(requiredArea>grossArea+1e-6||project.program.some(p=>p.count>0&&minimumAccepted(p)>Math.max(...floorAreas)+1e-6))throw new RangeError('原任务书的房间面积已超过建筑楼层可容纳的几何上界，尚未计入墙体与交通。请先协调任务书和包络；原项目未改变，未调用模型。');
  const profile=project.designProfile?resolveBuildingProfile(project.designProfile):null;
  const context = { brief, typeRequirements:profile?{profile,brief:buildTypeBrief(profile),checks:evaluateTypeRequirements(profile,project).checks}:null, project: { name: project.name, brief: project.brief, designProfile:profile, site: project.site, buildings: project.buildings, levels: project.levels,
    program: project.program, constraints: project.constraints, appearance: project.appearance },
    currentMetrics: analyzeBuildingProject(project).summary, currentDesignQuality:analyzeBuildingDesignQuality(project),
    parameterContract: { strategies: LAYOUT_STRATEGIES, corridorWidth: { min: 1.2, max: 4.5 }, roomWeight: { min: .65, max: 1.5 },
      notes: ['每类需求count为整个项目的总数，执行器分配到楼层。','房间、交通和楼梯区均为净空间，墙厚另计。','roomWeights表达形状偏好；目标面积由原任务书决定，多余空间单列为备用空间。','各房间目标拟合采用明确的软件容差；这不是法规或专业设计合格声明。'] } };
  return { project, brief, context };
}

export async function handleBuildingRequest(request, env = {}, ctx = {}, options = {}) {
  const requestId = 'building-' + crypto.randomUUID();
  try {
    const path = new URL(request.url).pathname, config = modelConfiguration(env);
    if (path === '/api/building/status') {
      if (request.method !== 'GET') return jsonResponse({ error: { code: 'method', message: '此接口只接受 GET。', requestId } }, 405);
      return jsonResponse({ ...config, kernelVersion:BUILDING_PROJECT_VERSION,
        deployment:{sourceRevision:typeof env.DESIGN_SOURCE_REVISION==='string'?env.DESIGN_SOURCE_REVISION:null,kernelSHA256:typeof env.DESIGN_KERNEL_SHA256==='string'?env.DESIGN_KERNEL_SHA256:null},
        capabilities: { projectPlanning: true, targetAreaExecution:true, measuredDesignQuality:true, maxAlternatives: 3, strategies: LAYOUT_STRATEGIES, maxRepairCalls: 1 },
        message: config.configured ? '已连接建筑规划模型；方案将由项目内核生成并校核。' : '模型尚未配置；可以继续使用参数化生成、编辑与交付。' });
    }
    if (path !== '/api/building/generate') return jsonResponse({ error: { code: 'not_found', message: '未知建筑设计接口。', requestId } }, 404);
    if (request.method !== 'POST') return jsonResponse({ error: { code: 'method', message: '此接口只接受 POST。', requestId } }, 405);
    if (!config.configured) throw new DesignServiceError('model_unconfigured', '尚未连接建筑规划模型。', 503);
    const { project, brief, context } = plannerInput(await readRequestJSON(request)), startedAt = new Date().toISOString();
    const messages = [{ role: 'system', content: PLANNER_PROMPT }, { role: 'user', content: JSON.stringify(context) }], attempts = [];
    let result; const validationErrors = [];
    for (let i=0; i<2; i++) {
      const response = await callStructuredModel(env, { messages, schema: createBuildingProposalSchema(project), schemaName: 'building_spatial_design', maxTokens: 4096, timeoutMs: 65000, signal: request.signal }, options.fetchImpl);
      attempts.push(response);
      try { result = executeBuildingProposal(project, parseModelJSON(response.content)); break; }
      catch (error) {
        const diagnostic = reason(error); validationErrors.push(diagnostic);
        if (i===1) { const failure=new DesignServiceError('building_validation', '模型规划两次未通过实际几何执行，原项目未改变。'+diagnostic,422); failure.validationErrors=validationErrors; throw failure; }
        messages.push({ role: 'assistant', content: (typeof response.content === 'string' ? response.content : JSON.stringify(response.content)).slice(0,65000) },
          { role: 'user', content: '执行器拒绝该规划：'+diagnostic+' 请根据原始项目与参数范围重新输出完整三套规划。严禁删除需求、改阈值、复制假计算结果或改写原始项目。' });
      }
    }
    const completedAt = new Date().toISOString(), run = { id: requestId, role: 'building-planner', provider: config.provider,
      model: attempts.at(-1).model, requestedModel: config.model, startedAt, completedAt, latencyMs: Date.parse(completedAt)-Date.parse(startedAt),
      requestIds: attempts.map(item=>item.requestId).filter(Boolean), attempts: attempts.length, repairs: attempts.length-1,
      usage: addUsage(attempts.map(item=>item.usage)), inputHash: await sha(context), outputHash: await sha(result),
      baseKey: buildingProjectKey(project), execution: 'deterministic-building-kernel', kernelVersion:BUILDING_PROJECT_VERSION, alternatives: 3,
      parameters: result.alternatives.map(({id,parameters})=>({id,parameters})) };
    return jsonResponse({ ...result, brief, run });
  } catch (error) {
    const known = error instanceof DesignServiceError, invalid = error instanceof TypeError || error instanceof RangeError;
    return jsonResponse({ error: { code: known ? error.code : invalid ? 'invalid_input' : 'internal_error',
      message: known || invalid ? String(error.message).slice(0,700) : '建筑设计服务暂时不可用，当前项目未改变。', requestId,
      ...(Array.isArray(error.validationErrors) ? { validationErrors: error.validationErrors.slice(0,2) } : {}) } }, known ? error.status : invalid ? 400 : 500);
  }
}

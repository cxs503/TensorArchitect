import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {intakeZip} from '../dist/core/project-intake-archive.js';
import {listDesignCalculators} from '../dist/core/design-calculations.js';
import {createProjectDossier} from '../dist/core/project-dossier.js';

export function packageProjectTools(root=path.resolve(import.meta.dirname,'..'), output=path.join(root,'dist/downloads/TensorArchitect-project-tools.zip')){
  const files=[],sources=['scripts/sketchup/tensorarchitect_export.rb','scripts/cad-delivery.py','docs/SKETCHUP_EXCHANGE.md','docs/PROJECT_DOSSIER.md','docs/PROJECT_INTAKE_TRANSFER.md','docs/PROJECT_PDF.md','docs/DESIGN_CALCULATIONS.md','docs/CAD_DELIVERY.md','examples/project-intake/architect-brief.example.json'];
  const footprintExample = 'docs/work-packages/WP-007/footprint-review-20261210';
  sources.push(
    'scripts/project-acceptance/dxf-instance-intake.py',
    'scripts/project-acceptance/dxf-spatial-candidates.py',
    'scripts/project-acceptance/dxf-boundary-candidates.py',
    'scripts/project-acceptance/dxf-footprint-review.py',
    'scripts/project-acceptance/dxf-linear-dimensions.py',
    'scripts/project-acceptance/cobie-component-readback.py',
    'scripts/project-acceptance/cobie-document-readback.py',
    'scripts/project-acceptance/dxf-grid-interval-review.py',
    'scripts/project-acceptance/dxf-wall-strip-candidates.py',
    'scripts/project-acceptance/dxf-opening-span-review.py',
    'scripts/project-acceptance/dxf-wall-junction-review.py',
    'scripts/project-acceptance/dxf-vertex-load-readback.py',
    'scripts/project-acceptance/survey-scan-readback.py',
    'scripts/thermal/epw-envelope-comparison.py',
    'docs/work-packages/WP-012/ctr-epw-20261210/READER.md',
    'docs/work-packages/WP-007/habs-stair-readback-20261210/READER.md',
    ...['README.md','synthetic-floor.dxf','selection.json','projection.json','review.json','packet.json']
      .map(name => footprintExample + '/' + name)
  );
  for(const file of sources){const filename=path.join(root,file);if(!fs.existsSync(filename))throw new Error('项目工具包缺少 '+file);files.push({name:file,content:new Uint8Array(fs.readFileSync(filename))});}
  files.push({name:'examples/project-dossier.json',content:JSON.stringify(createProjectDossier({id:'new-project-intake',name:'待填写的真实项目',createdAt:'2026-12-07T00:00:00.000Z'}),null,2)+'\n'});
  for(const calculator of listDesignCalculators())files.push({name:'examples/calculations/'+calculator.id+'.json',content:JSON.stringify({demonstration:true,calculatorId:calculator.id,input:calculator.inputExample},null,2)+'\n'});
  files.push({name:'requirements-cad.txt',content:'ezdxf==1.4.5\n'},
    {name:'requirements-cobie.txt',content:'ifcopenshell==0.9.0.post1\nopenpyxl==3.1.5\n'},
    {name:'README.txt',content:'TensorArchitect 项目接收工具包\n\n逐时气象与两版围护 UA 比较见 docs/work-packages/WP-012/ctr-epw-20261210/READER.md。\n\n测绘扫描图量测见 docs/work-packages/WP-007/habs-stair-readback-20261210/READER.md。\n\n1. 先解压此 ZIP。在 SketchUp Desktop 的 Ruby 控制台加载 scripts/sketchup/tensorarchitect_export.rb，按文档导出当前模型；浏览器不原生解析 SKP。\n2. 在项目接收工作区保存原 SKP、任务书和交换 JSON，核对来源、单位、范围及缺项。\n3. Python CAD 工具需安装 requirements-cad.txt，status 检查真实 ODA 执行器；未配置时不产生 DWG。\n4. CAD convert 必须指定新输出文件，实际转换后回读比对，不覆盖原图。\n5. examples 为教学/空白数据，不是客户工程输入。源版本和验收范围见各说明。\n6. DXF 楼层轮廓审阅：在解压目录用 Python 3.12 运行 python -m pip install -r requirements-cad.txt，然后按 '+footprintExample+'/README.md 的命令读取所附 DXF、投影、轮廓选择和标注依据。生成的 JSON 供项目接收页导入。\n7. 跨专业设备清单：在项目接收页保存两阶段 COBie 工作簿和各专业 IFC，导出完整资料 ZIP。在本机用 Python 3.12 安装 requirements-cobie.txt，运行 python scripts/project-acceptance/cobie-component-readback.py 项目.zip --design 设计表.xlsx --handover 移交表.xlsx --ifc 建筑.ifc --ifc 电气.ifc --output 设备复核.json。选项使用原始文件名或资料 ID，重复 --ifc 可添加专业。将结果作为原件添加回项目。结果按 Component 表原始行、IFC GUID、类别和 STEP 编号区分唯一匹配、缺项及冲突。\n\n此包不包含商业 CAD 运行时、客户资料或工程批准。\n8. 运维文档核对：python scripts/project-acceptance/cobie-document-readback.py 项目.zip --design 设计表.xlsx --handover 移交表.xlsx --om-zip 运维.zip --om-sha256 发布方文件摘要 --output 运维核对.json。保留工作表行号、登记原文、目标对象行与包内原件摘要。仅有文件登记或大小写近似匹配仍须核对，专业签收单独留存。\n9. DXF 有限轴线区间：python scripts/project-acceptance/dxf-grid-interval-review.py --help 查看原图、显式选择与各自摘要参数。\n10. DXF 墙带交点：python scripts/project-acceptance/dxf-wall-junction-review.py --help。使用明确选择的有限墙边线、原图与选择文件摘要，输出名义交集和接触候选。实际连接与扣量需由项目复核。\n\n按模型三维折线顶点等分指定外力：运行 scripts/project-acceptance/dxf-vertex-load-readback.py 图纸.dxf 荷载依据 项目资料.json 选择.json。输出列明折线实长、依据指定的加载长度及每个顶点的世界坐标和作用力。'});
  const manifest={format:'tensorarchitect-project-tools',version:1,files:files.map(f=>{const bytes=typeof f.content==='string'?Buffer.from(f.content):f.content;return {name:f.name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}),nativeExecutions:{sketchupDesktop:'not-run-in-build',dwgConversion:'requires-configured-executor'}};
  files.push({name:'manifest.json',content:JSON.stringify(manifest,null,2)+'\n'});
  fs.mkdirSync(path.dirname(output),{recursive:true});const bytes=intakeZip(files);fs.writeFileSync(output,bytes);
  fs.copyFileSync(path.join(root,'scripts/project-acceptance/dxf-linear-dimensions.py'),
    path.join(path.dirname(output),'TensorArchitect-dxf-linear-dimensions.py'));
  return {file:path.relative(root,output),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),members:files.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(packageProjectTools()));

TensorArchitect 施工深化协调包

Synthetic frame capacity 4
项目版本：1
生成时间：2026-12-13T13:57:00.000Z

- 自动生成的是当前输入对应的施工深化协调草案，完整结构、机电、消防与法定审查仍按能力清单列为待完成。
- 二维杆系求解不等于整栋结构设计；稳态管网计算不等于空调、给排水、电气或消防系统设计。
- 规范来源登记与人工确认记录不等于已实现全部规范校核，也不构成签章或身份认证。
- 成本达标、几何一致、计算收敛和工程合规分别记录。
- 图纸、工程量和计算只覆盖当前支持的原生模型；外部参考模型及缺失构件需另行处理。

项目 JSON 可恢复原生模型；construction-context.json 保存独立的工程条件、规范来源、人工待决及预算输入。修改模型后旧条件与人工数量须重新核对。engineering-inputs.json 和 engineering-report.json 对应本次实际执行的受限计算；not-configured、failed、stale 等状态原样保留。

图册 HTML 可打印为 PDF；SVG 为当前模型的可查看图页，DXF 为毫米模型空间几何。所有图纸均保留既有出图范围限制，尚未生成完整结构配筋、机电系统图或经签审节点。IFC 为原生模型交换，专业软件打开与审查需记录实际验收。

budget.csv 和 budget.json 只使用明确清单、数量和单价。knownCost 是已计算小计；totalCost=null 表示范围或价格尚不完整。预算达标不代表工程合规。缺失税费、措施、设备或其他费用应明确新增清单，未自动补零。

manifest.json 绑定本包每个文件的 SHA-256 和项目版本；摘要不是专业签审。请先查看 pending-items.csv 和 construction-review.json 中的完整能力缺口。

# Phase 0 调研与验证

日期：2026-11-27。目标：实用的像素角色生产流程，不实现节点编辑器。基线仓库 `7e04ace` 只有 MIT LICENSE；没有代码可复用。

## 来源与决策

| 候选 | 核对到的内容 | 本项目决定 |
| --- | --- | --- |
| [Pi](https://github.com/earendil-works/pi) / [SDK 及示例](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md) | 旧链接重定向至新仓库；MIT。SDK 可在 Node 嵌入会话，并有持久化会话机制。 | Phase 2 评估；工具白名单和运行时审批必须独立，不能把 Pi 或提示词当权限系统。 |
| [Scenario](https://learn.scenario.com/workflows/approval-and-review-steps) | 商业工作流产品的人工审批与复核。 | 借鉴交互；不作运行时依赖。 |
| [Layer](https://help.layer.ai/articles/5735031800-make-a-sprite-sheet-and-walk-cycle) | 商业产品文档有已批准侧视参考、四帧步态和透明图集的流程；绘制和打包分开。 | 借鉴用同一个已批准参考约束各帧；不集成。 |
| [SpriteKiln](https://github.com/brunocpf/spritekiln) | GPL-3.0；提供 ComfyUI 自定义节点和可复用工作流。上游建议全工作流约 24 GB VRAM 或 48 GB 统一内存，纯图像有更轻路线。 | 不拷贝代码或权重到 MIT 仓库；按独立部署、版本锁定及单独许可审核评估。 |
| [Comfy Sprite Lab](https://github.com/themessie/comfy-sprite-lab) / [第三方声明](https://github.com/themessie/comfy-sprite-lab/blob/main/THIRD_PARTY_NOTICES.md) | 上游展示 Qwen 设计稿、Wan 步态和 48×64 的四方向产物。其示例图保留权利，权重另有许可。 | 优先做 Wan 路线对照，不复制样例、安装脚本或模型；四方向结果不是本项目的标准前/侧/后三视图。 |
| [ComfyUI 接口](https://docs.comfy.org/development/comfyui-server/comms_routes) / [服务源码](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py) | 核对上传、提交、按任务 ID 查历史和下载的接口。 | 首选本地/自托管，可复用导出的 API 工作流；不引入服务源码。部署前固定服务、节点、模型和工作流版本。 |
| [PixelLab v2](https://api.pixellab.ai/v2/docs) | 文档列有角色、旋转及文字驱动动画端点；需供应商授权。 | 做专用像素生成的云对照，不把旋转输出当标准高分辨率角色设定。 |
| [Retro Diffusion v2](https://retrodiffusion.ai/app/guide/api) | API key；异步任务，提供参考输入、动画和计费章节。 | 可作较低本地硬件门槛的像素/动画对照；先核对所选模型能力、报价、限额和输出使用条款，再用授权图实测。 |
| [Aseprite](https://github.com/aseprite/aseprite) / [CLI](https://www.aseprite.org/docs/cli/) | 有批处理及图集导出；不能把其源码可见等同于可再分发。 | 若用户已安装，可作为可选工具；不捆绑，不作为 MVP 强依赖。 |
| [LangGraph interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) | 暂停、检查点及恢复是有用的设计参考；恢复可能重进节点，外部副作用需幂等。 | 以轻量 TS 状态机做业务审批，不引入 Python 工作流运行时。 |
| [Godot SpriteFrames](https://docs.godotengine.org/en/stable/classes/class_spriteframes.html) | AnimatedSprite2D 使用帧库，支持动画速度、逐帧相对时长和循环。 | Phase 4 输出资源和可播放示例；目录或资源能打开不等于已验证动作播放。 |

## 选型依据与证据

本轮 `npm test` 4/4 通过：两项数据契约、一次真实 ImageMagick 转换、一次本机回环 HTTP 测试。回环仅检查上传、排队、轮询和取回产物的交互，不是 ComfyUI 服务或模型推理。

- 三视图：推荐先用经过验证的参考图编辑工作流做同一画布的前/侧/后；检查脸、服饰、配色、附件所在侧、比例与尺度。禁止把旋转原图或简单翻转计为新视角。当前脚本能对接接口，但没有连接配置好的推理环境，未跑出真实候选。
- 像素转换：本轮在 Node.js 24.22.3 + ImageMagick 7.1.1-43 上实际执行。三个等宽的图元测试视角转换为 192×64 RGBA PNG（每格 64×64），检查了透明留白、颜色数上限、锚点元数据与重复运行字节一致；测试不代表真实立绘的可读性或风格达标。普通背景不会被脚本自动移除。
- 动画：优先用固定侧视、同一身份的 Wan 走路工作流作技术样本，输出短循环；可与 PixelLab/Retro Diffusion 的专用资产生成对比。尚无真实运行，可用性不能仅凭上游示例确认。
- 成本、速度和硬件：本地把模型、节点、实际峰值显存及冷/热启动耗时记入台账；云端分开记排队/执行、按模型计费和返回素材条款。真实生成的成本、速度、质量和硬件曲线尚无本项目数据。8 GB 显存设备先验证轻量静图，不默认承诺可运行重型视频工作流。
- 不复制第三方工作流、代码、示例、权重或牌价；选定版本后分别记录代码、权重、产物和部署条件。上游当前可访问不等于依赖可安装、可商用或长期稳定。

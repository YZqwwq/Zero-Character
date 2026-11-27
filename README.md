# Zero-Character

面向 Godot 的 2D 像素角色资产工具。项目目前在 **Phase 0 技术验证**，不是完整的资产生产 CLI。

- [调研、取舍和验证结果](docs/research.md)
- [推荐架构](docs/architecture.md)
- [分阶段实施计划及验收](docs/implementation-plan.md)

## 运行验证脚本

Node.js 24.12+（24 LTS，开发环境实测 24.22.3），或 26 LTS。像素处理与测试另需 ImageMagick 7 的 `magick`（可用 `MAGICK_BIN` 指定路径）。无 npm 依赖。

```bash
npm test
mkdir -p out
npm run probe -- pixel approved-turnaround.png out/pixel-01 64 16
```

像素处理输入必须是前、侧、后等宽三列，不含标题或分隔线；透明背景须在输入中准备好。输出 `pixel.png` 与 `manifest.json`。输出目录不能已存在，避免覆盖结果。

要运行真实生成，先在可信的本地或自托管 ComfyUI 中验证并导出 **API 格式**工作流，而不是画布 JSON。所有节点、模型及权重由该服务安装。将下列节点 ID 换成工作流中的实际值：输入为 `LoadImage`，输出为保存产物的节点。

```bash
export COMFYUI_URL=http://127.0.0.1:8188
npm run probe -- turnaround portrait.png turnaround.api.json 12 40 out/turn-01
# 人工挑选、确认标准三视图后再转换；动画验证也只使用已确认的参考。
npm run probe -- pixel out/turn-01/01.png out/pixel-02 64 16
npm run probe -- animation approved-side.png walk.api.json 7 99 out/walk-01
```

脚本会将参考图发送给指定的 ComfyUI 并排队执行，保存任务 ID、耗时和产物哈希。请只使用自己信任且获准处理该图的服务。若超时，先查 `job.json`，不要直接重复提交。脚本不提供审批、自动恢复、模型选择或角色一致性校验，不能当生产运行时。真实三视图和动画尚未运行；没有附带可假定通用的工作流 JSON。

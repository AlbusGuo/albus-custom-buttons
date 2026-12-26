# Custom Buttons 开发约定

本库 ID 为 albus-custom-buttons. 在多插件工作区内先阅读根 AGENTS.md, 再结合本库 Plugin guidelines.md 与本地开发积累. 独立检出时以实际可用的本库文件为准

## 项目边界

- main.ts 加载设置并注册按钮、命令和编辑器扩展. 写入统一交给 src/utils/settingsWriteQueue.ts, 保留快照合并与串行保存. 按钮组的 kind 和动作 type 分开处理
- 工具栏分别检查 Ribbon、标题栏、笔记和选区. 边注编辑器通过 albus-custom-buttons:register-editor-view 注册. More Bases Views 弹窗关闭后销毁挂载句柄. 图标走 Custom Icons 接口
- 按钮和按钮组使用本库 src/reusable/form-modal 的中型表单与专属样式. 新建和编辑都要确认才提交, 组内确认只更新父草稿. 不通过输入回调或关闭事件写入. 失败保留草稿, 取消不影响原配置. 弹窗外的排序和图标切换保持原语义
- 打包时 build/file-inliner.mjs 合并 src/Styles/styles.css 的引用. CSS 输入变更后要检查实际样式输出

## 构建与验证

- 使用 npm 和本库依赖. npm run dev 用于监听, 代码变更后执行 npm run build. 检查 dist 中的 main.js、manifest.json、styles.css 及必需资源. 构建失败不部署
- 本机同步按构建清单 ID 校验目标路径, 只更新对应产物并验证哈希. 不覆盖 data.json 或用户文件. 分别报告编译、同步与未覆盖的测试
- 临时输出放入 .tmp, 长期复盘仅用本库开发积累.md. 保留原有工作区改动. 未经要求不改其他仓库、不提交、不发布
- 保持设置迁移和命令 ID 稳定. 使用官方 API 和可释放的事件绑定, 避免重复注册. 不隐式收集数据或引入网络依赖, 不提交本地路径、密钥或部署产物

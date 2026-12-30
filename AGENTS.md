# 仓库指南

## 同步后端 DTO

- 每当 KIRAKIRA-Rosales 的 PR 合入 `develop` 或 `production`，以合并提交中的 `src/controller/*ControllerDto.ts` 及其引用类型为准，在 Lycoris 的同名分支同步 `src/api/` 下的请求和响应 DTO。发布到 `production` 时须独立核对。
- 开发时可在配套 PR 中提前同步，后端合并后再核对最终结果。检查字段的增删、改名、类型、可选性和嵌套结构，保留前端的导入路径和文件格式。同步更新调用处，验证受影响的流程，并记录对应的 PR 或提交及尚未同步的差异。无需改动时也要说明核对结果。

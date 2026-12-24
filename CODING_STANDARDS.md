# Coding Standards

评审时据此执行。规则背后的原因见 README「开发与发布」。

## 插件源码

- 每个插件只有一个文件 `plugins/<key>/plugin.js`，目录名必须等于 `meta.key`。
- 修改已发布插件必须递增 `meta.version`（SemVer）。同一版本号换内容、或版本降级，发布会失败。
- 递增版本时同步更新测试中的版本断言（`tests/openai-video.test.mjs`、`tests/video-generation.test.mjs`），并在 README「发布状态」补一条说明。
- 运行时代码使用 `MODEL_NAMES`，不得引用导出的 `meta`；`meta.models` 只能用同步生成的字面量列表 `PREVIEW_MODELS`（`tests/marketplace.test.mjs` 强制）。
- 共享定义只改 `catalog/` 与 `shared/`，然后运行 `npm run sync:catalog`，与同步后的 `plugin.js` 一起提交。不要手改 `BEGIN/END shared video definitions` 之间的内容。
- 共享模块只能用 `export const` / `export function` 的顶层声明，不能有 `import`、`export class`、`export async function` 或 `export { … }`（`tests/sync-catalog.test.mjs` 强制）。
- 时长、计费和参考图规则中与模型相关的部分属于各插件自己；`shared/` 只保留各插件通用的机制（时长区间、素材上限、渠道选项的校验）。

## 契约

- `contract/v1.schema.json` 与 `contract/v1.d.ts` 是宿主基线的逐字节快照，只能整份同步更新，不做本地修改。

## 测试

- `tests/*.test.mjs` 是测试；辅助模块放 `tests/helpers/`，不使用 `.test.mjs` 后缀。
- 修复或新增行为必须附回归用例；发布脚本的校验分支同样需要测试。

## Lint 与依赖

- `npm run check` 必须零告警通过（`oxlint --deny-warnings`、`oxfmt --check`、catalog 同步检查、schema 校验、测试）。
- 未使用参数以 `_` 开头；`catch` 中不用的错误变量命名为 `e`。
- 依赖版本固定在 `package-lock.json`，Node 版本以 `.node-version` 为准，安装用 `npm ci --ignore-scripts`。

## 发布

- 只能发布已合入 main 的完整 40 位 commit SHA，通过 `Publish marketplace` 工作流执行。
- 从 `plugins/` 删除插件即从索引下架；其历史版本仍约束将来重新上架。
- 本地预览要求输出目录为空：先删除旧的 `.release/marketplace/`，或用 `--output` 指定新目录。

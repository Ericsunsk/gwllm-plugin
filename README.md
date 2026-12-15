# gwllm-plugin

独立维护的 [new-api](https://github.com/QuantumNous/new-api) 任务插件仓库，由 Ericsunsk 维护。插件原作者及元数据归属保留为 QuantumNous。

## 安装

在后台「任务插件 → 插件市场」添加第三方源：

```text
https://raw.githubusercontent.com/Ericsunsk/gwllm-plugin/marketplace/index.json
```

选择版本并安装、激活，再在渠道中绑定 `video-generation` 或 `openai-video`，无需重新部署网关。`video-generation` 由本仓库独立维护，主项目不再内嵌其工厂副本；官方内置 Sora、Hailuo 等插件继续由主项目维护。已有相同 key 的安装可通过激活版本更新；本仓库不会自动拉取或修改生产配置。

两个自定义插件共用十个公开模型 ID，包括 `minimax-h3`、`seedance-2.0`、`seedance-2.0-fast`、`seedance-2.0-mini`、`seedance-2.5`、`veo-3.1`、`wan-3.0`、`happywan`、`happywan-prime` 和 `muse-video`。每个模型均提供 `480p`、`720p`、`768p`、`1080p`、`1440p` 和 `4k` 六档。H3 默认使用 `768p`，其他模型默认使用 `720p`。各档位对应的上游模型 ID 在渠道中配置，插件按原样转发。

`video-generation@2.0.5` 和 `openai-video@1.0.4` 新增的两个 HappyWan 模型沿用各自的 `wan-3.0` 配置。`video-generation` 只按分辨率计费，时长由上游决定。`openai-video` 按秒数和分辨率计费，默认 5 秒。请按渠道实际支持的档位配置上游模型映射及价格。

`video-generation@2.0.0` 统一公开模型 ID，是破坏性变更。市场仅提供当前版本，`1.1.0` 不再列于安装索引。升级前需将渠道公开模型列表、分辨率映射键和相应插件价格键改为新 ID；不提供旧名称别名或自动迁移。旧任务保留提交时的模型身份，切换版本前请参照下方兼容性说明。

官方 Hailuo 声明的 `MiniMax-H3` 与这里的 `minimax-h3` 仅大小写不同，当前宿主会拒绝同时启用。使用这些自定义插件前，需由管理员手动停用 Hailuo，再激活自定义插件；本仓库不会自动修改原生插件、宿主规则或启用状态。

## OpenAI Video

`openai-video` 通过 `POST /v1/videos` 提交、`GET /v1/videos/:id` 查询。下载时按需解析重定向，回退路径为 `GET/HEAD /v1/videos/:id/content`。也支持宿主 `/v1/responses` 的 stream、sync、background 模式。JSON 和 multipart 图片上传使用同一请求校验。上游为厂商或另一 New API 网关时均使用这些标准接口。`/v1/videos/generations/:model` 是 `video-generation` 的提交接口。

`openai-video` 将渠道映射的上游 ID 写入 `body.model`，按 `seconds` 和 `resolution` 计费。与 `video-generation` 共用公开模型时，可在 `<pluginKey>::<model>` 下单独配置价格。

当前策略为缺省 5 秒、允许整数 1–3600 秒，实际可用时长由供应商决定。`seconds` 和别名 `duration` 双写必须相同。`size` 和 `resolution` 均接受分辨率名或表内尺寸的横竖两种方向。两者同时提供时必须属于同一档位，两个明确尺寸方向冲突时，请求会被拒绝。

`muse-video` 的分辨率用于站内路由和计费，实际输出尺寸由上游决定。其他模型按明确的像素尺寸决定方向。例如，`size=720p` 配合 `resolution=720x1280` 会发送竖屏 `720x1280`。缺省或仅给分辨率名时，出站使用下表的横向尺寸。

| 分辨率 | 默认出站尺寸 |
| ------ | ------------ |
| 480p   | 854x480      |
| 720p   | 1280x720     |
| 768p   | 1280x768     |
| 1080p  | 1920x1080    |
| 1440p  | 2560x1440    |
| 4k     | 3840x2160    |

请求要求文本提示词，可附带一个 `input_reference` URL 或一个同名上传文件；多图明确拒绝。Responses 输入支持文本和一张参考图。`metadata` 仅透传描述信息，不合并生成参数；其中的 `seconds`、`duration`、`size`、`resolution`、`n`、`quality`、`count`、`batch_size` 会被拒绝。顶层 `n`、`quality`、`count`、`batch_size` 亦不支持。其他未知顶层字段不向上游转发。

这些模型、时长和尺寸是本插件的可编辑配置，需目标供应商实际支持 OpenAI Videos 请求、任务对象及内容下载契约；尚未完成真实供应商端到端验证。官方 Sora 插件仍由主项目维护，本插件不包含 Sora 模型或其专用限制。

## 发布状态

当前可安装版本以 [插件市场索引](https://raw.githubusercontent.com/Ericsunsk/gwllm-plugin/marketplace/index.json) 为准。
各插件独立发布，源码固定到对应的 Git commit，并通过 SHA256 校验完整性。

`openai-video@1.0.11` 和 `video-generation@2.0.12` 在轮询确认任务完成时尝试匿名解析视频下载重定向。允许复用且不带查询参数的直链保存在私有任务状态中，供 GET 和 HEAD 下载复用。声明有效期时，按 `s-maxage`、`max-age`、`Expires` 的顺序取有效期，并结合 `Age` 和 `Date` 计算剩余时间。普通重定向没有声明有效期时默认复用 30 分钟。缺少可复用状态或直链已过期时，在下载时按需解析。解析失败时沿用鉴权下载路径。

`openai-video@1.0.10` 和 `video-generation@2.0.11` 修复视频下载跨域跳转导致的预览失败。每次下载时，插件从已保存的任务数据中按 `download_url`、`metadata.url` 和其他视频地址别名的顺序选择有效地址，发送一次无凭据的 GET（`Range: bytes=0-0`）读取本次重定向。网关以客户端的 GET 或 HEAD 方法无凭据直连有效地址。解析失败时，插件回退到带鉴权的 `/v1/videos/:id/content`。

`openai-video@1.0.9` 和 `video-generation@2.0.10` 修复了 Muse Video 提交时上游返回 `size is invalid` 的问题。两个插件对 `muse-video` 的上游 JSON 和 multipart 请求均省略 `size`，包括客户端显式指定尺寸的情况。

`openai-video@1.0.8` 和 `video-generation@2.0.9` 新增 Muse Video（`muse-video`），默认分辨率为 `720p`。`openai-video` 按秒数和分辨率计费，默认 5 秒。`video-generation` 只按分辨率计费，时长由上游决定。启用时请按渠道实际支持的档位配置模型映射和价格。

`openai-video@1.0.7` 在上游回报 0 秒时保留提交时预留的秒数。有效的分辨率仍会参与结算。

`video-generation@2.0.8` 要求 multipart 中每个已提供的文本字段恰好有一个值。空数组 `[]` 和重复值会被拒绝，`seconds: [""]` 表示传入一个空字符串。对支持指定时长的模型，时长缺省、为 `null` 或空字符串时使用模型默认值，其他输入须为符合模型要求的数字或数字字符串。提交和提取计费用量时缺少 `ctx.model` 会直接报错。

`openai-video@1.0.6` 和 `video-generation@2.0.7` 修复了安装弹窗中「部分插件信息无法读取」的提示。插件市场可直接从源码预览模型列表和支持的接口。

`openai-video@1.0.5` 修复了同时指定分辨率名和像素尺寸时丢失竖屏方向的问题。`video-generation@2.0.6` 在完成结算时分别从 `output`、`result`、`video` 和响应顶层读取有效时长与分辨率。通过 OpenAI Videos multipart 同时提交 `input_reference` URL 和文件时，厂商与 `new_api` 上游均会收到两种参考图。

`video-generation@2.0.4` 修复 `new_api` 上游的内容下载路径，改用宿主标准 `/v1/videos/:id/content`；带上传参考图的提交改为 JSON 文件占位符，由宿主内联后交给上游插件的 native JSON 解码，厂商上游仍使用 multipart。Veo 完成响应给出有效分辨率时，同时更新 `resolution` 和 `quality` 用量事实；分辨率缺失或无效时保留提交时的预留事实。

## 兼容性

本仓库的宿主基线固定为 `Ericsunsk/gwllm@1553a4b9821186f6f9e0964154576fe41ad02c51`。宿主需支持 Task Plugin API v1 的 `modelVariants`、`usageProfiles`、`enumLabels`、`upstreams` 扩展、usage enum 的 `modelVariant: true` 元数据及第三方插件市场源。`modelVariant: true` 表示该计费条件与归一化路由变体一致，用于价格展示中的可用变体筛选，不改变计费事实校验或结算。`minApiVersion: 1` 只表示契约主版本，不保证旧版 v1 宿主可加载；本仓库直接采用上述 stable 基线，不维护旧宿主 fallback。最终安装检查由宿主编译器执行。新增宿主运行时能力或协议契约仍需升级主项目。

后台轮询使用当前激活插件，不按提交版本切换执行。升级前先等待已提交任务完成，再激活新版本；不提供旧任务格式适配或旧版本回退。市场不提供历史版本安装；Git 历史中的源码记录继续保留。

## 开发与发布

使用 `.node-version` 固定的 Node.js，依赖版本及 npm lockfile 固定：

```sh
npm ci --ignore-scripts
npm run check
```

测试和契约校验全部在本仓库运行，不依赖主项目 checkout 或密钥。`contract/v1.schema.json` 和 `contract/v1.d.ts` 成对、逐字节复制自上述宿主基线的 `docs/plugin-api/v1.schema.json` 和 `docs/plugin-api/v1.d.ts`，更新时应同步两份完整快照。Schema 校验和 Node hook 回归不替代实际宿主编译；支持基线的验证还需在锁定的宿主上执行真实 MoeJS 编译和协议烟测。计费数值字段描述遵循「计费对象 + 单价」，单位保留在 `unit`。

两个视频插件共用 `catalog/models.mjs` 中的公开模型 ID、系列和默认分辨率，以及 `catalog/resolutions.mjs` 中的分辨率与像素尺寸。`shared/video-input.mjs` 处理 Responses 文本和图片提取、multipart 元数据解析。`shared/video-output.mjs` 处理视频下载、流式事件和最终输出。各插件单独定义时长、计费和参考图规则。

新增同系列模型时，在 `catalog/models.mjs` 中添加一项，运行 `npm run sync:catalog`，再更新 `tests/video-contract.test.mjs` 中的公开契约和相应行为用例。同步命令只替换当前视频插件 `plugin.js` 中标记的共享代码块，并从模型目录生成专供 `meta.models` 使用的静态列表。运行时代码应使用 `MODEL_NAMES`，引用导出的 `meta` 会导致宿主跳过静态预览。将公共定义与同步后的源码一起提交。`npm run check` 会检查同步状态，并验证各档位的横竖尺寸、模型路由和计费结果。

市场发布和宿主加载使用独立的 `plugins/<key>/plugin.js`，元数据以该文件导出的 `meta` 为准。修改已发布插件必须递增 `meta.version`。新增插件采用同一目录布局并补充行为回归。

下架时删除整个 `plugins/<key>/` 目录，发布该提交后市场索引会移除对应条目。保留目录但缺少 `plugin.js` 会导致校验失败。仓库至少需保留一个插件。重新上架时仍会校验历史版本和源码哈希。

PR 和 main 的 CI 只验证。发布时在 GitHub Actions 手动运行 `Publish marketplace`，选择 main 中已经合并的完整 commit SHA（留空使用工作流提交）。工作流重新验证所选提交，再用工作流所在提交的发布脚本核对 `marketplace` 分支中 `index.json` 的完整历史。每个插件按 SemVer 独立校验，低于历史最高版本或同一版本对应不同 SHA256 时，发布失败。相同版本、相同内容会沿用原路径和 SHA256。工作流原子更新索引，每个插件只列出当前版本，源文件 URL 固定到 40 位 commit SHA。

本地预览发布（只准备本地分支，不推送）：

```sh
node scripts/prepare-release.mjs --revision <40-character-main-SHA>
```

脚本要求发布输入已提交、当前 checkout 与指定 SHA 一致，输出位于被 git 忽略的 `.release/marketplace/`，该目录必须为空（先删除旧预览或用 `--output` 指定新目录）。`npm run index` 只对照 `--previous` 指定的单个索引，不读取 `marketplace` 分支的完整历史，结果仅供参考，正式发布以 `prepare-release.mjs` 为准。本地验收可用 `--remote /path/to/test.git --output .release/test` 指向临时 bare 仓库。

## 许可与来源

采用 [GNU AGPLv3](LICENSE)，保留 [NOTICE](NOTICE) 中 QuantumNous / new-api 的版权、来源及 Section 7 附加条款。插件源码、契约快照、LICENSE 和 NOTICE 初次迁入时保持原样；本仓库新增独立校验、回归测试和市场发布流程。NOTICE 中上游产品依赖说明保留为原始归属记录；本仓库实际开发依赖及版本以 `package-lock.json` 为准。

Frontend design and development by New API contributors.

原项目：<https://github.com/QuantumNous/new-api>

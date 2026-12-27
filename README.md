# gwllm-plugin

独立维护的 [new-api](https://github.com/QuantumNous/new-api) 任务插件仓库，由 Ericsunsk 维护。插件原作者及元数据归属保留为 QuantumNous。

## 安装

在后台「任务插件 → 插件市场」添加第三方源：

```text
https://raw.githubusercontent.com/Ericsunsk/gwllm-plugin/marketplace/index.json
```

选择已发布的插件版本并安装、激活，再在渠道中绑定相应插件，无需重新部署网关。`video-generation` 由本仓库独立维护，主项目不再内嵌其工厂副本；官方内置 Sora、Hailuo 等插件继续由主项目维护。已有相同 key 的安装可通过激活版本更新；本仓库不会自动拉取或修改生产配置。

`doubao@1.5.3` 是基于 QuantumNous 官方 Doubao 插件 `1.5.1` 的自有市场版本，保留原有 Seedance 与 Seedream 能力并加入 Seedance 2.5 Flash 和 Seedance 2.6 系列。`doubao-seedance-2-5-flash-261115` 支持 `480p` 和 `720p`；`doubao-seedance-2-6-261215` 支持 `720p`、`1080p` 和 `4k`；`doubao-seedance-2-6-flash-261215` 支持 `480p`、`720p` 和 `1080p`。三者时长上限为 30 秒。火山方舟渠道可直接使用这些模型 ID；渠道模型映射也可指向对应的 endpoint ID。含参考视频时，预扣倍率按火山方舟发布的各档位输入视频与非输入视频 token 单价计算，完成结算使用上游回报的 token 数。[模型教程](https://www.volcengine.com/docs/82379/2891502?lang=zh) · [模型价格](https://www.volcengine.com/docs/82379/1544106?lang=zh)

两个自定义插件共用[公开模型目录](catalog/models.mjs)，包括 `minimax-h3`、`seedance-2.0`、`seedance-2.0-fast`、`seedance-2.0-mini`、`seedance-2.5`、`seedance-2.6`、`seedance-2.6-flash`、`veo-3.1`、`wan-3.0`、`happywan`、`happywan-prime`、`muse-video` 和 `muse-video-2.0`。每个模型均提供 `480p`、`720p`、`768p`、`1080p`、`1440p` 和 `4k` 六个路由档位。H3 默认使用 `768p`，其他模型默认使用 `720p`。各档位对应的上游模型 ID 在渠道中配置，插件按原样转发。

`video-generation@2.0.5` 和 `openai-video@1.0.4` 新增的两个 HappyWan 模型沿用各自的 `wan-3.0` 配置。`video-generation` 只按分辨率计费，时长由上游决定。`openai-video` 按秒数和分辨率计费，默认 5 秒。请按渠道实际支持的档位配置上游模型映射及价格。

`video-generation@2.0.0` 统一公开模型 ID，是破坏性变更。市场仅提供当前版本，`1.1.0` 不再列于安装索引。升级前需将渠道公开模型列表、分辨率映射键和相应插件价格键改为新 ID；不提供旧名称别名或自动迁移。旧任务保留提交时的模型身份，切换版本前请参照下方兼容性说明。

官方 Hailuo 声明的 `MiniMax-H3` 与这里的 `minimax-h3` 仅大小写不同，当前宿主会拒绝同时启用。使用这些自定义插件前，需由管理员手动停用 Hailuo，再激活自定义插件；本仓库不会自动修改原生插件、宿主规则或启用状态。

## OpenAI Video

`openai-video` 通过 `POST /v1/videos` 提交、`GET /v1/videos/:id` 查询。下载时按需解析重定向，回退路径为 `GET/HEAD /v1/videos/:id/content`。也支持宿主 `/v1/responses` 的 stream、sync、background 模式。上游为厂商或另一 New API 网关时均使用这些标准接口。`/v1/videos/generations/:model` 是 `video-generation` 的提交接口。

`openai-video` 将渠道映射的上游 ID 写入 `body.model`，按 `seconds` 和 `resolution` 计费。与 `video-generation` 共用公开模型时，可在 `<pluginKey>::<model>` 下单独配置价格。

`seconds` 和别名 `duration` 双写时必须相同。省略时长时优先使用渠道的 `defaultSeconds`，否则 `muse-video-2.0` 使用 10 秒，其他模型使用 5 秒。时长必须是 1–3600 的整数。下表列出模型默认限制。`happywan-prime` 和 `veo-3.1` 默认接受 1–3600 秒，实际可用时长由供应商决定。 [渠道配置](#按渠道配置上游视频参数)

| 模型                 | 时长（秒） | 默认参考素材限制                         |
| -------------------- | ---------- | ---------------------------------------- |
| `happywan`           | 4–45       | 最多 50 张图、10 个视频、10 个音频       |
| `wan-3.0`            | 4–30       | 最多 10 张图、5 个视频、5 个音频         |
| `seedance-2.0`       | 4–15       | 最多 9 张图、3 个视频、3 个音频          |
| `seedance-2.0-fast`  | 4–15       | 以供应商限制为准                         |
| `seedance-2.0-mini`  | 4–15       | 最多 9 张图、3 个视频、3 个音频          |
| `seedance-2.5`       | 4–30       | 支持图、视频、音频，数量以供应商限制为准 |
| `seedance-2.6`       | 4–30       | 最多 30 张图、10 个视频、10 个音频       |
| `seedance-2.6-flash` | 4–30       | 最多 10 张图、5 个视频、5 个音频         |
| `muse-video`         | 2–10       | 仅接受 1–9 张图                          |
| `muse-video-2.0`     | 4–30       | 最多 20 张图、5 个视频、5 个音频         |
| `minimax-h3`         | 5–15       | `768p` 最多 9 张图、3 个视频、3 个音频   |

`minimax-h3` 的 `1080p` 和 `1440p` 建议三类素材合计最多 12 项。插件只在 `768p` 设置默认数量上限。

`size` 和 `resolution` 均接受分辨率名或表内的横竖尺寸。两者同时提供时必须属于同一档位，明确尺寸的方向也必须一致。实际可用档位取决于渠道映射。两代 Muse Video 默认省略出站 `size`，所选档位用于路由和计费。其他模型默认保留明确的像素尺寸，例如 `size=720p` 配合 `resolution=720x1280` 会发送竖屏 `720x1280`。下表列出各档的缺省像素尺寸。

| 分辨率 | 默认出站尺寸 |
| ------ | ------------ |
| 480p   | 854x480      |
| 720p   | 1280x720     |
| 768p   | 1280x768     |
| 1080p  | 1920x1080    |
| 1440p  | 2560x1440    |
| 4k     | 3840x2160    |

### 参考素材

请求须包含文本提示词，图、视频和音频可组合提交。下表字段可加一层 `[]` 后缀。空白字符串和空数组视为缺省，数组元素须为非空 URL 字符串。

| 类型 | 字段                                                     |
| ---- | -------------------------------------------------------- |
| 图片 | `input_reference`、`image`、`images`、`reference_images` |
| 视频 | `videos`、`reference_videos`                             |
| 音频 | `audios`、`reference_audios`                             |

`muse-video-2.0` 支持纯文本生成。接入 Meta 时只配置 `720p`，可用比例为 `16:9`（默认）、`9:16`、`4:3`、`3:4`、`1:1` 和 `21:9`。客户端按上表传入 URL，插件默认向厂商发送 JSON，用 `duration` 表示秒数，用 `ratio` 表示指定的比例，并将素材转为 `reference_images`、`reference_videos`、`reference_audios` 对象数组。经另一 New API 网关转发时，插件保留 URL 字符串及所选档位，由最后一跳转换格式。 [Meta 提交接口](https://dev.meta.ai/docs/api-reference/videos/create-video)

`POST /v1/videos` 每类素材只接受一个非空字段。其他模型的 JSON 请求默认保留字段名和 `[]` 写法，并按原样传递单个 URL 或数组及其顺序。

```json
{
  "model": "happywan",
  "prompt": "沿海岸推进镜头",
  "seconds": 8,
  "size": "720p",
  "images": ["https://media.example/first.png", "https://media.example/second.png"],
  "reference_videos": ["https://media.example/clip.mp4"],
  "reference_audios": ["https://media.example/audio.wav"]
}
```

multipart 表单用同名部件发送多个 URL 或上传多份文件，出站默认保留字段名和 `[]` 写法。同一字段只接受一种来源。宿主每个 multipart 请求最多接受 32 个上传文件，JSON URL 数组仍受请求体和模型限制。仅传一个 `input_reference` URL 的旧表单继续以 JSON 出站。

```sh
curl https://gateway.example/v1/videos \
  -H "Authorization: Bearer $GATEWAY_API_KEY" \
  -F 'model=happywan' \
  -F 'prompt=沿海岸推进镜头' \
  -F 'images[]=@first.png' \
  -F 'images[]=@second.png' \
  -F 'reference_videos=https://media.example/first.mp4' \
  -F 'reference_videos=https://media.example/second.mp4'
```

`POST /v1/responses` 从顶层字段和 `input` 依次读取图片，按首次出现顺序去重。顶层 `images` 和 `images[]` 须使用 URL 数组。多个非空顶层图片字段须给出相同的有序列表。出站默认使用 `input_reference` 字段，一张图传字符串，多张传数组。参考视频和音频沿用表中的顶层字段，每类只接受一个非空字段。

```json
{
  "model": "happywan",
  "images": ["https://media.example/first.png"],
  "input": [
    {
      "role": "user",
      "content": [
        { "type": "input_text", "text": "沿海岸推进镜头" },
        { "type": "input_image", "image_url": "https://media.example/second.png" }
      ]
    }
  ],
  "videos": ["https://media.example/clip.mp4"]
}
```

`metadata` 可透传描述信息，也可提供渠道已启用的画面比例。其中的 `seconds`、`duration`、`size`、`resolution`、`n`、`quality`、`count`、`batch_size` 会被拒绝。顶层 `n`、`quality`、`count`、`batch_size` 亦不支持。其他未知顶层字段不向上游转发。 [画面比例](#画面比例)

上传文件和 `data:` URL 声明的 `image/*`、`video/*` 或 `audio/*` 必须与参考字段匹配。缺省 MIME、通用 MIME（如 `application/octet-stream`）和普通 URL 可正常提交。

上游须支持所用的参考字段和请求格式，以及 OpenAI Videos 任务对象和内容下载契约。真实供应商端到端支持仍待验证。

## 按渠道配置上游视频参数

在支持 `DriverContext.config` 的网关中，打开 type-61 任务插件渠道的「插件配置」。`defaults` 提供渠道共用的出站格式，`models` 以小写公开模型 ID 为键设置该模型的格式和限制。每项格式依次采用模型显式值、渠道 `defaults`、插件原值。配置适用于该渠道的 Videos、Responses 和 `video-generation` 原生提交。type-60 New API 渠道使用插件原值。

此 `openai-video` 渠道用 `resolution` 发送档位名，用 `images` 数组发送参考图。

```json
{
  "defaults": {
    "sizeMode": "resolution",
    "sizeField": "resolution",
    "durationField": "duration",
    "imageField": "images",
    "imageFormat": "array"
  },
  "models": {
    "wan-3.0": {
      "defaultSeconds": 8,
      "minSeconds": 4,
      "maxSeconds": 60,
      "maxImages": 15,
      "maxVideos": 5,
      "maxReferences": 18
    },
    "seedance-2.0": { "defaultSeconds": 5, "allowedSeconds": [5, 8, 10, 15] },
    "muse-video": { "sizeMode": "omit", "maxImages": 9 }
  }
}
```

| 出站格式                                    | 效果                                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `sizeMode`                                  | `pixels` 发送像素尺寸，`resolution` 发送档位名，`omit` 省略尺寸字段                             |
| `sizeField`                                 | 在 JSON 和 multipart 中使用 `size` 或 `resolution`                                              |
| `aspectRatioField`                          | 在 JSON 和 multipart 中用 `aspect_ratio` 或 `ratio` 发送画面比例                                |
| `autoAspectRatioMode`                       | 选中 `auto` 时，`send` 发送比例字段（默认），`omit` 省略比例字段                                |
| `resolutionCase`                            | `preserve` 沿用插件原有的档位大小写，`lower` 转为小写，`upper` 转为大写                         |
| `submitFormat`                              | `auto` 沿用插件原有的格式选择，`json` 或 `multipart` 固定上游提交格式                           |
| `durationField`                             | 计秒模型用 `seconds` 或 `duration` 发送秒数                                                     |
| `imageField`、`videoField`                  | 选择参考素材表中对应类型的字段名，可加一层 `[]`                                                 |
| `audioField`                                | `openai-video` 自定义上游参考音频的顶层字段名，缺省时采用对应模型的出站规则                     |
| `imageFormat`、`videoFormat`、`audioFormat` | JSON 出站时，`preserve` 沿用归一化后的形态，`array` 总是使用数组，`scalar` 以单值发送并拒绝多项 |

三个素材格式选项还支持 `urlObjects`，按素材类型发送含 `image_url`、`video_url` 或 `audio_url` 的对象数组，例如 `"reference_images": [{"image_url": "https://media.example/first.png"}]`。这是 `openai-video` 直连 Muse Video 2 厂商时的默认格式。采用 URL 字符串数组的供应商可将对应的格式改为 `array`。

可粘贴 `{"defaults":{"audioField":"audio_urls","audioFormat":"array"}}`，在 JSON 出站时用 `audio_urls` 数组发送参考音频。可在 `models` 下为单个模型覆盖字段名，例如 `"wan-3.0": {"audioField":"sourceTrack"}`。

`audioField` 以英文字母开头，主体为 1–64 个英文字母、数字、下划线或连字符，末尾可加一层 `[]`，例如 `sound-urls[]`。插件在提交前拒绝与模型、提示词、时长、尺寸或其他素材等保留字段冲突的名称。

`resolutionCase` 只处理实际发送的档位名，例如 `1080p` 和 `4K`。`video-generation` 的 H3 和 Seedance 系列可配置时长。其余模型忽略 `defaults.durationField`。

固定为 JSON 时，宿主将上传文件编码为 data URL。`openai-video` 的 `preserve` 以单值发送归一化后的单个 URL 或上传文件，以数组发送仍为数组的 URL 或多份上传。Responses 合并并去重后的单张图片归一化为单值。入站和出站字段名的 `[]` 后缀只影响字段名。`video-generation` 的 `preserve` 沿用 `images` 数组。两插件的数组均保留素材顺序。固定为 multipart 时，纯文本、URL 和上传文件均可提交，多个 URL 使用重复部件。只有 `openai-video` 支持参考视频和音频的字段及形态配置。

- `maxImages`、`maxVideos`、`maxAudios` 逐项替换模型的默认数量上限，`0` 禁用可选素材。`openai-video` 可用正数上限开启协议支持的素材，其 `maxReferences` 限制图、视频和音频的合计数量，URL 和文件均计入。`video-generation` 用 `maxImages` 限制全部参考图。
- `minImages` 设置参考图最少数量，URL 和上传文件合计。`muse-video` 在 `openai-video` 中与 H3 在 `video-generation` 中的最低值为 `1`，其余模型为 `0`。`maxReferencesByResolution` 用小写档位名逐项替换 `openai-video` 的 `maxReferences` 或 `video-generation` 的 `maxImages`。`openai-video` 的图、视频和音频各类上限同时生效。
- `minSeconds`、`maxSeconds`、`defaultSeconds` 及 `allowedSeconds` 元素均为 1–3600 的整数。`allowedSeconds` 必须非空且元素唯一，提交的秒数必须在列表内。显式端点必须涵盖全部列表值，省略的端点采用列表最小值或最大值。`video-generation` 的 Seedance 默认只接受 5 秒，可直接设置 `allowedSeconds: [5, 8, 10]` 来替换。
- 计秒模型可用 `maxSecondsByResolution` 逐项替换档位的最长时长，取值同样为 1–3600 的整数秒。`allowedSeconds` 与档位上限同时生效。素材和时长的档位表只覆盖列出的档位，其余档位使用模型级配置或插件原值。
- 省略请求时长时使用 `defaultSeconds`，缺省时采用模型默认值。配置的默认值必须符合显式设置的模型级时长端点和允许列表。所选档位排除这个默认值时，客户端须明确请求允许的秒数。`video-generation` 将 `null` 和空字符串视为省略，优先采用有值的 `duration`，其次是 `seconds`。

下面的 `openai-video` 渠道固定发送大写档位和 JSON。Seedance 至少需要两张参考图，`1080p` 档最多接收三项参考素材，允许 5 或 8 秒。该档省略时长时使用 5 秒。

```json
{
  "defaults": { "sizeMode": "resolution", "resolutionCase": "upper", "submitFormat": "json" },
  "models": {
    "seedance-2.0": {
      "minImages": 2,
      "maxReferencesByResolution": { "1080p": 3 },
      "maxSecondsByResolution": { "1080p": 8 },
      "allowedSeconds": [5, 8, 10, 15]
    }
  }
}
```

网关在保存时校验模型 ID、字段名和单项取值。插件按请求档位校验素材限制，实际出站为 JSON 且 `imageFormat` 为 `scalar` 时最多接收一张图。`minImages` 超过有效上限时，错误会指出冲突的配置、公开模型与档位。

插件发现配置冲突或请求超出素材限制时，在预扣前返回 HTTP 400。JSON 文件内联预检需要升级网关。升级后，网关在预扣前检查单件大小、合计大小和插件声明的上限。`video-generation` 为单件设置 20 MiB 上限。超限时 `/v1/videos` 返回 HTTP 400 `plugin_request_invalid`，请求当场结束，跳过重试、上游提交和任务创建。

仍在预扣后处理 JSON 文件内联的网关可能在超限后重试其他可用渠道。备用渠道提交成功时会创建任务并计费。请求最终失败时可能返回 HTTP 500，已预扣的钱包和令牌额度全额退还。

预扣采用实际发送的时长，出站字段和形态可独立于选路和计费档位配置。`openai-video` 按上游报告的 `(0, 3600]` 秒结算，接受正小数。`video-generation` 采用提交档位的有效区间内的整数秒，包含区间内未列于 `allowedSeconds` 的值。结算区间在提交时保存。旧任务没有区间快照时使用模型默认区间。缺少有效报告时保留预扣秒数。

两插件从完成响应顶层及 `output`、`result`、`video` 中依次查找有效的 `resolution`、`size` 或同一对象内的 `width` 和 `height`。方形及超宽尺寸可按档位表的短边识别，例如 `720x720` 和 `1680x720` 均属于 `720p`。缺少有效尺寸时保留预扣档位。

### 画面比例

此配置可用于任一插件的供应商渠道。两个模型都发送档位名。缺省时，Seedance 2.0 发送 `ratio: "auto"`，Seedance 2.0 Fast 省略比例字段，由上游决定画面比例。

```json
{
  "defaults": { "sizeMode": "resolution", "aspectRatioField": "aspect_ratio" },
  "models": {
    "seedance-2.0": {
      "aspectRatioField": "ratio",
      "autoAspectRatioMode": "send",
      "allowedAspectRatios": ["16:9", "9:16", "1:1", "5:3", "21:9", "auto"],
      "defaultAspectRatio": "auto"
    },
    "seedance-2.0-fast": {
      "autoAspectRatioMode": "omit",
      "defaultAspectRatio": "auto"
    }
  }
}
```

配置 `aspectRatioField`、`allowedAspectRatios` 或 `defaultAspectRatio` 可启用比例处理。全部比例选项省略时，插件沿用原有的比例和尺寸规则。名单和默认值接受两个正整数组成的 `W:H` 字符串，以及严格小写的 `auto`。名单须非空且写法唯一，并约束默认值和选中的比例。数值按约分匹配，出站采用名单中的写法，例如用 `21:9` 匹配请求的 `7:3`。名单含 `auto` 时，客户端可显式请求 `auto`，默认值可省略。无名单时可单独设置 `defaultAspectRatio: "auto"`。

请求顶层或 `metadata` 的 `aspect_ratio` 或 `ratio` 优先，其次是明确像素尺寸、模型默认比例、缺省出站像素尺寸。显式 `auto` 可覆盖数值默认比例，与明确像素同用时则按像素比例匹配名单。`854x480` 视为 `16:9`，`1280x768` 视为 `5:3`，竖向尺寸采用对应的倒数。比例别名相互冲突、数值比例与明确像素冲突或超出名单时，插件在预扣前拒绝。设置名单后，若只发送档位或省略尺寸，客户端须明确提供比例或像素尺寸，或者为模型设置默认比例。

启用比例后，`video-generation` 在所有出站模式校验 `resolution`、`size` 和 `metadata.resolution`。档位必须相同，明确像素尺寸也须一致。`resolution: "720p"` 可与 `metadata.resolution: "720x1280"` 合用为竖屏。若同时设置 `resolution: "720p"` 和 `size: "1080p"`，会在预扣前拒绝。

需要发送比例字段时，插件依次采用 `aspectRatioField`、客户端的比例别名或 `aspect_ratio`。选中 `auto` 时，`send` 仅在顶层发送一次，`omit` 则清除顶层与 `metadata` 的比例字段。选中数值比例且按像素出站时，只有配置了 `aspectRatioField` 才会额外发送比例字段。

`sizeMode: "resolution"` 发送档位名，`sizeMode: "omit"` 及 Muse Video 的默认行为省略尺寸。选中 `auto` 且客户端省略尺寸时，像素出站省略尺寸字段。选中 `auto` 且客户端明确给出档位时，默认按像素出站的 `openai-video` 普通模型按 `sizeField` 和 `resolutionCase` 发送该档位。此时若显式设置 `sizeMode: "pixels"`，两插件均在预扣前拒绝，可改用 `resolution` 或 `omit`。选路和预扣采用所选档位及适用秒数。

选中数值比例时，像素出站优先使用档位表中的横向或竖向尺寸，其他比例按档位短边生成，任一边最多 3840 像素。尺寸无法表达所选比例时，可改用 `sizeMode: "resolution"` 或 `"omit"`，通过比例字段传递。请求使用像素尺寸时，请选择档位表内的尺寸。请求方形或超宽画面时，建议同时给出档位和比例，例如 `{"size":"720p","aspect_ratio":"1:1"}`。

## 发布状态

当前可安装版本以 [插件市场索引](https://raw.githubusercontent.com/Ericsunsk/gwllm-plugin/marketplace/index.json) 为准。
各插件独立发布，源码固定到对应的 Git commit，并通过 SHA256 校验完整性。

`doubao@1.5.3` 基于 QuantumNous 官方 Doubao 插件 `1.5.1`，新增 `doubao-seedance-2-5-flash-261115`、`doubao-seedance-2-6-261215` 和 `doubao-seedance-2-6-flash-261215`。Seedance 2.5 Flash 支持 `480p`、`720p`；Seedance 2.6 主型号支持 `720p`、`1080p`、`4k`；2.6 Flash 支持 `480p`、`720p`、`1080p`。三者最长 30 秒。详情见[火山方舟官方教程](https://www.volcengine.com/docs/82379/2891502?lang=zh)和[模型价格](https://www.volcengine.com/docs/82379/1544106?lang=zh)。

`openai-video@1.0.20` 和 `video-generation@2.0.21` 拒绝跨主机跳转到可识别的回环、链路本地和私网地址。私网同主机跳转仍受网关媒体 SSRF 策略约束。`video-generation` 依次检查 `id`、`task_id`、`taskId`、`request_id`，取首个去除首尾空白后非空的字符串或有限数值（含 `0`）作为任务 ID。任务结果仅保留有效的 HTTP(S) 视频链接，支持 IPv6 字面量、国际化域名和媒体片段。

`openai-video@1.0.19` 和 `video-generation@2.0.20` 新增 [Muse Video 2](https://dev.meta.ai/docs/muse-video)（`muse-video-2.0`）。`openai-video` 按秒数和分辨率计费，默认 10 秒、`720p`。`video-generation` 沿用 Muse 系列的按分辨率计费方式，时长由上游决定，适用于支持 `/v1/videos/generations/:model` 的供应商。

`openai-video@1.0.18` 和 `video-generation@2.0.19` 新增 `seedance-2.6` 和 `seedance-2.6-flash`，默认 `720p`、5 秒。按渠道实际支持的档位填写上游 ID 和价格。`video-generation` 沿用 Seedance 的 5 秒限制，支持长视频的渠道可在对应模型下设置 `"minSeconds": 4, "maxSeconds": 30`。

截至 2026-12-19，火山方舟已开放 [Seedance 2.6](https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedance-2-6)（720p、1080p、4K）。[Flash](https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedance-2-6-flash) 公布了 720p 和 1080p 两档，API 仍标注为即将开放。启用前请确认供应商已支持对应插件的提交协议。[官方说明](https://docs.volcengine.com/docs/ark/seedance-2-5-and-2-6?lang=zh)

`openai-video@1.0.17` 和 `video-generation@2.0.18` 统一了画面比例匹配和上游尺寸选择逻辑。

`openai-video@1.0.16` 和 `video-generation@2.0.17` 支持按渠道选择画面比例的出站字段，并按公开模型配置允许的比例及默认值。模型支持 `auto` 时，可配置发送自动比例或省略比例字段。 [画面比例](#画面比例)

`openai-video@1.0.15` 支持按渠道或模型自定义参考音频的出站字段名。`video-generation@2.0.16` 同步共享校验代码，参考素材仅支持图片。

`openai-video@1.0.14` 和 `video-generation@2.0.15` 支持渠道级出站默认值、按公开模型设置时长和参考素材限制，以及按档位覆盖最长时长和素材上限。`openai-video` 增加参考素材合计上限。 [渠道配置](#按渠道配置上游视频参数)

`openai-video@1.0.13` 和 `video-generation@2.0.14` 支持按渠道和公开模型改写出站字段、分别放宽或收紧时长端点和素材数量上限。

`openai-video@1.0.12` 支持多图、视频和音频参考素材，在预扣前校验模型的时长和参考数量限制，以及素材声明的 MIME 类型。无效分辨率的错误包含格式示例。

`video-generation@2.0.13` 在 OpenAI Videos 和 Responses 接口收到无法转发的已知参考字段时退出选路，并校验参考图声明的 MIME 类型。两款插件的 Responses 接口均要求非空 `images` 和 `images[]` 使用数组。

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

基础功能的宿主基线为 `Ericsunsk/gwllm@1553a4b9821186f6f9e0964154576fe41ad02c51`。宿主需支持 Task Plugin API v1 的 `modelVariants`、`usageProfiles`、`enumLabels`、`upstreams` 扩展、usage enum 的 `modelVariant: true` 元数据及第三方插件市场源。`modelVariant: true` 表示该计费条件与归一化路由变体一致，用于价格展示中的可用变体筛选。`minApiVersion: 1` 表示契约主版本，最终安装检查由宿主编译器执行。

后台轮询使用当前激活插件，不按提交版本切换执行。升级前先等待已提交任务完成，再激活新版本；不提供旧任务格式适配或旧版本回退。市场不提供历史版本安装；Git 历史中的源码记录继续保留。

## 开发与发布

使用 `.node-version` 固定的 Node.js，依赖版本及 npm lockfile 固定：

```sh
npm ci --ignore-scripts
npm run check
```

测试和契约校验全部在本仓库运行。`contract/v1.schema.json` 和 `contract/v1.d.ts` 是与当前宿主源码匹配的完整快照，从宿主 `docs/plugin-api/` 成对、逐字节复制。宿主契约验证包含实际网关的 MoeJS 编译和协议回归。计费数值字段描述遵循「计费对象 + 单价」，单位保留在 `unit`。

两个视频插件共用 `catalog/models.mjs` 中的公开模型 ID、系列和默认分辨率，以及 `catalog/resolutions.mjs` 中的分辨率与像素尺寸。`shared/video-input.mjs` 处理参考字段、Responses 文本和图片提取、multipart 元数据解析和供应商渠道配置。`shared/video-output.mjs` 处理视频下载、流式事件和最终输出。各插件单独定义时长、计费和参考素材规则。

新增同系列模型时，在 `catalog/models.mjs` 中添加一项，运行 `npm run sync:catalog`，再更新 `tests/video-contract.test.mjs` 中的公开契约和相应行为用例。同步命令只替换当前视频插件 `plugin.js` 中标记的共享代码块，并从模型目录生成专供 `meta.models` 使用的静态列表。运行时代码应使用 `MODEL_NAMES`，引用导出的 `meta` 会导致宿主跳过静态预览。将公共定义与同步后的源码一起提交。`npm run check` 会检查同步状态，并验证各档位的横竖尺寸、模型路由和计费结果。

市场发布和宿主加载使用独立的 `plugins/<key>/plugin.js`，元数据以该文件导出的 `meta` 为准。修改已发布插件必须递增 `meta.version`。新增插件采用同一目录布局并补充行为回归。

轮询得到 `SUCCESS` 后或下载时，如果有有效探测源且缺少可复用直链，两个视频插件会发起探测。两处均使用 `utils.fetch`，探测源主机须在白名单内。白名单涵盖渠道 Base URL 的主机、`meta.allowedHosts` 和渠道 URL 配置中的主机，两个视频插件均未声明后两项。与渠道 Base URL 同主机的探测源可返回跨域的公网 S3 或 CDN 直链，满足缓存条件时可复用。未获准的跨域探测源在下载时同样受限，插件会回退到带渠道鉴权的 `/v1/videos/:id/content`。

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

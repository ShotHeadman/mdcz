import { DEFAULT_LLM_BASE_URL } from "@mdcz/shared/llm";
import type { Messages } from "../en";

export const settingsFields: Messages["settingsFields"] = {
  sections: {
    scrape: { label: "刮削设置" },
    network: { label: "网络连接" },
    translate: { label: "翻译服务" },
    llm: { label: "AI 模型", aliases: ["ai", "llm", "模型", "指令", "助手"] },
    naming: { label: "命名规则" },
    download: { label: "下载选项" },
    mediaServer: { label: "媒体服务器", aliases: ["媒体服务器", "Jellyfin", "Emby", "人物", "演员"] },
    automation: {
      label: "集成与安全",
      aliases: [
        "集成",
        "安全",
        "密码",
        "管理员密码",
        "自动化",
        "下载器",
        "qBittorrent",
        "CloudDrive",
        "API Key",
        "通知",
        "推送",
      ],
    },
    system: { label: "界面与快捷键", aliases: ["系统", "界面", "快捷键"] },
  },
  fields: {
    "translate.deeplApiKey": {
      label: "DeepL API Key",
      description: "以 :fx 结尾的 Free Key 使用 Free 接口，其余使用 Pro 接口。",
    },
    "translate.baiduService": {
      label: "百度翻译服务",
      description: "需在百度翻译开放平台开通对应服务；通用文本翻译使用密钥，大模型文本翻译使用 API Key。",
    },
    "translate.baiduAppId": { label: "百度翻译 APPID", description: "在百度翻译开放平台「开发者信息」页面查看。" },
    "translate.baiduSecretKey": { label: "百度翻译密钥", description: "在「开发者信息」页面查看。" },
    "translate.baiduApiKey": { label: "百度翻译 API Key", description: "在管理控制台「API Key 管理」页面创建。" },
    "paths.defaultScanExcludeDirs": {
      label: "排除目录",
      description: "扫描媒体库时自动跳过这些文件夹。",
      aliases: ["排除目录", "扫描排除"],
    },
    "paths.actorPhotoFolder": {
      label: "本地演员头像库目录",
      description: "仅当“人物头像来源顺序”启用“本地”时读取，用于本地头像覆盖和媒体服务器头像同步。",
      aliases: ["头像", "演员"],
    },
    "paths.sceneImagesFolder": { label: "剧照目录名" },
    "scrape.sites": {
      label: "启用站点与优先级",
      description: "选择启用的刮削站点并调整优先级，排在前面的站点优先采用。",
      aliases: ["网站优先级", "站点优先级", "排序"],
    },
    "scrape.r18MetadataLanguage": { label: "R18.dev 元数据语言" },
    "scrape.filenameIgnoreTokens": {
      label: "番号识别忽略词",
      description: "识别番号前自动忽略这些文字（不会修改原文件名）。输入后按回车、逗号或空格添加。",
    },
    "scrape.aiNumberFallback": {
      label: "AI 兜底识别番号",
      description: "所有站点均未找到番号时，由 AI 模型从文件名重新提取（仅采纳文件名中真实包含的番号）。",
      aliases: ["ai", "llm"],
    },
    "scrape.filenameBlacklistTokens": {
      label: "自动扫描黑名单词",
      description: "自动扫描时跳过名称包含这些词的文件和文件夹（不区分大小写）。输入后按回车、逗号或空格添加。",
    },
    "scrape.filenameSubtitleTokens": {
      label: "中文字幕识别词",
      description: "内置：C、CH、CHS、UC、中文、中字、中文字幕 等。",
      aliases: ["字幕", "识别词"],
    },
    "scrape.filenameUmrTokens": {
      label: "无码破解识别词 (UMR)",
      // A non-breaking hyphen keeps the built-in word C-U on one line.
      description: "内置：UMR、破解、C\u2011U。",
      aliases: ["UMR", "破解", "识别词"],
    },
    "scrape.filenameLeakTokens": {
      label: "流出识别词",
      description: "默认无内置词。",
      aliases: ["流出", "识别词"],
    },
    "scrape.filenameUncensoredTokens": {
      label: "无码识别词",
      description: "内置：U、UC。",
      aliases: ["无码", "识别词"],
    },
    "scrape.minVideoSizeMb": {
      label: "最小视频大小 (MB)",
      description: "小于该大小的视频不进入刮削候选，0 表示不限制；STRM 文件不受影响。",
    },
    "scrape.threadNumber": { label: "并发线程数" },
    "scrape.javdbDelaySeconds": { label: "JavDB 请求延迟(秒)" },
    "scrape.restAfterCount": { label: "连续刮削后休息(条数)" },
    "scrape.restDuration": { label: "休息时长" },
    "network.proxyType": { label: "代理类型" },
    "network.proxy": { label: "代理地址" },
    "network.directSites": { label: "直连站点（绕过代理）" },
    "network.timeout": { label: "超时时间(秒)" },
    "network.retryCount": { label: "重试次数" },
    "network.javdbUrl": {
      label: "JavDB 地址",
      description: "留空使用官网 https://javdb.com；官网无法访问时可填写防屏蔽镜像地址。",
      aliases: ["镜像", "防屏蔽", "网址", "域名"],
    },
    "network.javbusUrl": {
      label: "JavBus 地址",
      description: "留空使用官网 https://www.javbus.com；官网无法访问时可填写防屏蔽镜像地址。",
      aliases: ["镜像", "防屏蔽", "网址", "域名"],
    },
    "network.javdbCookie": { label: "JavDB Cookie", aliases: ["凭证"] },
    "network.javbusCookie": { label: "JavBus Cookie", aliases: ["凭证"] },
    "network.fantiaCookie": { label: "Fantia Cookie", aliases: ["凭证"] },
    "aggregation.fieldPriorities.title": {
      label: "标题来源顺序",
      aliases: ["标题", "字段来源"],
    },
    "aggregation.fieldPriorities.plot": {
      label: "简介来源顺序",
      aliases: ["简介", "剧情"],
    },
    "aggregation.fieldPriorities.actors": {
      label: "演员来源顺序",
      aliases: ["演员"],
    },
    "aggregation.fieldPriorities.genres": {
      label: "类型来源顺序",
      aliases: ["类型", "标签"],
    },
    "aggregation.fieldPriorities.thumb_url": {
      label: "缩略图来源顺序",
      aliases: ["缩略图"],
    },
    "aggregation.fieldPriorities.poster_url": {
      label: "海报来源顺序",
      aliases: ["海报"],
    },
    "aggregation.fieldPriorities.scene_images": {
      label: "剧照来源顺序",
      aliases: ["剧照"],
    },
    "aggregation.fieldPriorities.studio": {
      label: "片商来源顺序",
      aliases: ["片商"],
    },
    "aggregation.fieldPriorities.director": {
      label: "导演来源顺序",
      aliases: ["导演"],
    },
    "aggregation.fieldPriorities.publisher": {
      label: "发行商来源顺序",
      aliases: ["发行商"],
    },
    "aggregation.fieldPriorities.series": {
      label: "系列来源顺序",
      aliases: ["系列"],
    },
    "aggregation.fieldPriorities.release_date": {
      label: "发行日期来源顺序",
      aliases: ["发行日期"],
    },
    "aggregation.fieldPriorities.durationSeconds": {
      label: "时长来源顺序",
      aliases: ["时长"],
    },
    "aggregation.fieldPriorities.rating": {
      label: "评分来源顺序",
      aliases: ["评分"],
    },
    "aggregation.fieldPriorities.trailer_url": {
      label: "预告片来源顺序",
      aliases: ["预告片"],
    },
    "aggregation.maxParallelCrawlers": {
      label: "聚合并行站点数",
      description: "同一影片聚合抓取时，最多同时请求多少个站点。",
      aliases: ["并行站点", "聚合并发"],
    },
    "aggregation.perCrawlerTimeoutMs": {
      label: "单站超时 (ms)",
      aliases: ["单站超时"],
    },
    "aggregation.globalTimeoutMs": {
      label: "全局超时 (ms)",
      description: "单部影片聚合抓取的总超时时间，必须大于单站超时。",
      aliases: ["全局超时"],
    },
    "download.downloadThumb": { label: "下载横版缩略图" },
    "download.downloadPoster": { label: "下载海报" },
    "download.tagBadges": {
      label: "海报角标",
      description:
        "根据影片标签自动在海报角落添加角标。修改标签或角标设置后，执行维护任务（重新合并、原地更新或本地整理）时会自动重新绘制。",
      aliases: ["角标", "标签角标", "封面角标", "角标类型", "左上", "右上", "左下", "右下"],
    },
    "download.tagBadgeCorners.subtitle": { label: "中字角标位置" },
    "download.tagBadgeCorners.censored": { label: "有码角标位置" },
    "download.tagBadgeCorners.umr": { label: "破解角标位置" },
    "download.tagBadgeCorners.leak": { label: "流出角标位置" },
    "download.tagBadgeCorners.uncensored": { label: "无码角标位置" },
    "download.tagBadgeCorners.fullHd": { label: "1080P 角标位置" },
    "download.tagBadgeCorners.fourK": { label: "4K 角标位置" },
    "download.tagBadgeCorners.eightK": { label: "8K 角标位置" },
    "download.tagBadgeSizePercent": {
      label: "角标大小 (%)",
      description: "相对默认大小（海报短边的 8%）的比例。",
      aliases: ["角标大小", "角标尺寸", "badge size"],
    },
    "download.tagBadgeOpacity": {
      label: "角标不透明度 (%)",
      aliases: ["角标透明度", "透明度", "opacity"],
    },
    "download.tagBadgeInsetPercent": {
      label: "角标边距 (%)",
      description: "按海报短边的百分比计算；媒体库圆角海报会遮挡贴边的角标，可用此项避开。",
      aliases: ["角标边距", "角标偏移", "圆角", "margin"],
    },
    "download.tagBadgeImageOverrides": {
      label: "覆盖角标图片",
      description:
        "开启后，用用户数据目录 watermark 文件夹中的同名自定义图片替换内置角标；未提供图片的角标仍使用内置样式。",
      aliases: ["覆盖角标", "角标图片", "水印"],
    },
    "download.downloadFanart": { label: "下载背景图" },
    "download.downloadSceneImages": {
      label: "下载剧照",
      description: "多部影片共用同一文件夹时自动跳过（防止混淆）。",
    },
    "download.downloadTrailer": { label: "下载预告片" },
    "download.sceneImageConcurrency": {
      label: "剧照下载并发",
      aliases: ["剧照并发"],
    },
    "download.generateNfo": {
      label: "生成 NFO",
      description: "媒体服务器从 NFO 文件读取影片的标题、简介、演员等信息。",
    },
    "download.nfoIgnoreFields": {
      label: "NFO 忽略字段",
      description: "选择不写入 NFO 的可选字段；标题、番号、演员等核心字段始终保留。",
      aliases: [
        "简介",
        "发行信息",
        "时长",
        "技术信息",
        "评分",
        "片商",
        "导演",
        "发行商",
        "系列",
        "类型",
        "标签",
        "海报",
        "缩略图",
        "背景图",
        "剧照",
        "预告片",
        "来源",
        "番号",
      ],
    },
    "download.keepThumb": { label: "保留已有横版缩略图" },
    "download.keepPoster": { label: "保留已有海报" },
    "download.keepFanart": { label: "保留已有背景图" },
    "download.keepSceneImages": { label: "保留已有剧照" },
    "download.keepTrailer": { label: "保留已有预告片" },
    "titleRepair.enabled": {
      label: "标题与简介屏蔽词还原",
      description:
        "将官方标题和简介中的避讳符号（●、〇 等）还原为原始词汇（例如把「催●」还原为「催眠」），翻译前生效；原始标题仍会保留在 NFO 中。",
      aliases: ["标题修复", "遮蔽标题", "简介屏蔽词", "屏蔽词还原"],
    },
    "titleRepair.stripTrailingActors": {
      label: "去除标题末尾的演员名",
      description: "部分站点把演员名附在标题末尾（如「…… 三上悠亜」）；开启后按本片演员名单移除。",
      aliases: ["标题演员", "女优名"],
    },
    "naming.nfoTitleTemplate": {
      label: "NFO 标题模板",
      description: "NFO 文件中标题（title）的格式，点击问号查看可用的占位符。",
    },
    "naming.actorNameMax": { label: "演员名最大数量" },
    "naming.actorNameMore": { label: "演员名超出后缀" },
    "naming.actorFallbackToStudio": {
      label: "演员为空时使用片商或卖家",
      description: "如需显示来源，可在模板中使用 {actorFallbackPrefix}{actor}。",
    },
    "naming.releaseRule": {
      label: "发行日期格式",
      description: "用于模板中的 {date}；YYYY、MM、DD 分别代表年、月、日。",
    },
    "naming.folderNameMax": { label: "文件夹名最大长度", aliases: ["长度上限"] },
    "naming.fileNameMax": { label: "文件名最大长度", aliases: ["长度上限"] },
    "naming.cnwordStyle": {
      label: "中文字幕标记",
      description: "整理命名时追加的后缀；识别文件名用的词在「刮削设置 › 文件名标记识别」中设置。",
      aliases: ["中字", "版本后缀"],
    },
    "naming.umrStyle": {
      label: "无码破解标记 (UMR)",
      description: "整理命名时追加的后缀；识别文件名用的词在「刮削设置 › 文件名标记识别」中设置。",
      aliases: ["版本后缀"],
    },
    "naming.leakStyle": {
      label: "流出标记",
      description: "整理命名时追加的后缀；识别文件名用的词在「刮削设置 › 文件名标记识别」中设置。",
      aliases: ["版本后缀"],
    },
    "naming.uncensoredStyle": {
      label: "无码标记",
      description: "整理命名时追加的后缀；识别文件名用的词在「刮削设置 › 文件名标记识别」中设置。",
      aliases: ["版本后缀"],
    },
    "naming.censoredStyle": { label: "有码标记", aliases: ["版本后缀"] },
    "naming.partStyle": {
      label: "分盘样式",
      description: "一部影片分成多个文件时，保留原始后缀，或统一改写为 CD / PART / DISC 风格。",
    },
    "aggregation.behavior.maxSceneImages": {
      label: "最多保留剧照数",
      aliases: ["最多剧照"],
    },
    "aggregation.behavior.maxActors": {
      label: "最多保留演员数",
      aliases: ["最多演员"],
    },
    "aggregation.behavior.maxGenres": {
      label: "最多保留标签数",
      aliases: ["最多标签"],
    },
    "translate.enableTranslation": {
      label: "启用内容翻译",
      description: "DeepL、百度等传统机器翻译质量有限，推荐使用 LLM。",
    },
    "translate.fields": {
      label: "翻译字段",
      aliases: ["翻译范围", "只翻译简介"],
    },
    "translate.engine": { label: "翻译引擎", aliases: ["翻译引擎"] },
    "llm.modelName": { label: "模型名称", aliases: ["模型", "llm"] },
    "llm.brief": {
      label: "启用指令",
      description: "通过自然语言生成待确认的任务草稿。",
      aliases: ["助手", "指令", "提示"],
    },
    "llm.briefModel": {
      label: "指令模型",
      aliases: ["指令模型", "独立模型", "助手模型", "llm", "brief"],
    },
    "llm.briefSendKey": {
      label: "发送快捷键",
      description: "另一组按键用于输入换行。",
      aliases: ["回车", "发送", "快捷键", "换行", "enter", "ctrl", "cmd"],
    },
    "llm.apiKey": {
      label: "API 密钥",
      description: "使用官方 OpenAI 接口时必填。",
      aliases: ["密钥"],
    },
    "llm.baseUrl": {
      label: "API 地址",
      description: `默认 ${DEFAULT_LLM_BASE_URL}；Gemini 示例：https://generativelanguage.googleapis.com/v1beta/openai；Ollama 示例：http://127.0.0.1:11434/v1`,
      aliases: ["api 地址"],
    },
    "llm.apiFormat": { label: "接口协议" },
    "llm.serviceType": {
      label: "服务类型",
      description: "使用自定义中转地址时，请手动选择对应的服务类型（如 Google 或 DeepSeek）。",
    },
    "translate.llmPrompt": { label: "LLM 翻译提示词", aliases: ["提示词"] },
    "llm.temperature": {
      label: "温度",
      description: "控制输出随机性（0–2），值越低结果越稳定；留空使用服务端默认值。",
    },
    "llm.reasoning": { label: "推理强度", aliases: ["思考", "推理强度", "llm"] },
    "llm.outputFormat": {
      label: "输出格式",
      description:
        "限制模型返回的数据格式。「不指定」兼容性最好；若模型支持，「严格 JSON 结构」最稳定。如服务不支持所选格式，请求会报错。",
    },
    "llm.timeout": { label: "请求超时(秒)" },
    "llm.maxRetries": { label: "最大重试次数" },
    "llm.maxRequestsPerSecond": { label: "每秒最大请求数" },
    "translate.targetLanguage": { label: "目标语言", aliases: ["语言"] },
    "personSync.personOverviewSources": { label: "人物简介来源顺序" },
    "personSync.personImageSources": { label: "人物头像来源顺序" },
    "personSync.downloadActorPhotos": {
      label: "下载演员头像",
      description:
        "保存到影片目录的 .actors 文件夹，供媒体服务器读取或同步。若已使用其他方式管理演员头像，可关闭此项以加快刮削速度。",
      aliases: ["演员头像", "人物头像", "头像", ".actors"],
    },
    "personSync.syncAfterPublish": {
      label: "刮削后同步人物",
      description:
        "新影片入库媒体服务器后，自动同步关联演员的简介与头像：新出现的演员直接写入 MDCz 资料并锁定，已有演员仅补全缺失项。需先开启上方的「入库后增量刷新目录」。",
    },
    "personSync.bioLabelLanguage": {
      label: "人物简介标签语言",
      description: "MDCz 写入人物简介的标签（如身高、血型）所用的语言。",
    },
    "jellyfin.url": { label: "Jellyfin 服务器地址" },
    "jellyfin.apiKey": { label: "Jellyfin API Key" },
    "jellyfin.userId": {
      label: "Jellyfin 用户 ID",
      description: "必须是 UUID。用于人物列表读取，留空则按服务端默认处理。",
    },
    "jellyfin.useProxy": {
      label: "使用代理连接 Jellyfin",
      description: "仅在服务器需要通过代理访问时开启。",
      aliases: ["代理", "直连", "proxy", "jellyfin"],
    },
    "jellyfin.lockOverviewAfterSync": {
      label: "同步后锁定人物简介",
      description: "同步后在 Jellyfin 中锁定人物简介字段，防止后续刷新元数据时被覆盖。",
    },
    "emby.url": { label: "Emby 服务器地址" },
    "emby.apiKey": { label: "Emby API Key" },
    "emby.userId": { label: "Emby 用户 ID", description: "用于人物列表读取，留空则按服务端默认处理。" },
    "emby.useProxy": {
      label: "使用代理连接 Emby",
      description: "仅在服务器需要通过代理访问时开启。",
      aliases: ["代理", "直连", "proxy", "emby"],
    },
    "emby.notifyAfterPublish": {
      label: "入库后增量刷新目录",
      description: "请求 Emby 仅刷新影片所在目录，无需扫描整个媒体库即可显示。",
    },
    "jellyfin.notifyAfterPublish": {
      label: "入库后增量刷新目录",
      description: "请求 Jellyfin 仅刷新影片所在目录，无需扫描整个媒体库即可显示。",
    },
    "automation.pathMappings": {
      label: "下载器路径映射",
      description:
        "下载器与 MDCz 不在同一容器或主机时，将下载器里的路径转换为 MDCz 可访问的路径（多条规则时优先匹配更长的路径前缀）。",
      aliases: ["远程路径", "Docker"],
    },
    "automation.qbittorrent.url": {
      label: "qBittorrent WebUI 地址",
      description: "例如 http://qbittorrent:8080。留空则停止轮询。",
      aliases: ["下载器", "种子"],
    },
    "automation.qbittorrent.apiKey": {
      label: "qBittorrent API Key",
      description: "qBittorrent 5.2 及以上可用，优先于用户名和密码。",
    },
    "automation.qbittorrent.username": {
      label: "qBittorrent 用户名",
      description: "适用于 qBittorrent 5.2 以下版本；若已对 MDCz 所在 IP 设置跳过验证，可留空。",
    },
    "automation.qbittorrent.password": { label: "qBittorrent 密码" },
    "automation.qbittorrent.category": {
      label: "分类",
      description:
        "MDCz 仅处理该分类中下载完成的种子。分类的保存路径必须位于某个媒体库的来源目录内；若同时使用了 MoviePilot 等工具，请避免监控同一分类或路径以防止文件冲突。",
    },
    "notifications.webhookUrl": {
      label: "Webhook 地址",
      description: "任务开始和结束时，向此地址发送 JSON 格式的回调通知。",
    },
    "notifications.webhookSecret": {
      label: "Webhook 密钥",
      description: "用于校验请求来源，将随请求通过 x-mdcz-webhook-secret 请求头发送。",
    },
    "notifications.channels": {
      label: "通知渠道",
      description: "刮削完成时发送通知消息；开启每日摘要后也通过这些渠道发送。",
    },
    "notifications.telegramBotToken": { label: "Telegram Bot Token" },
    "notifications.telegramChatId": { label: "Telegram Chat ID" },
    "notifications.barkUrl": { label: "Bark 地址", description: "包含设备 Key 的 Bark 推送地址。" },
    "notifications.ntfyUrl": { label: "ntfy 主题地址", description: "例如 https://ntfy.sh/your-topic。" },
    "notifications.ntfyToken": { label: "ntfy 访问令牌", description: "公开主题可留空。" },
    "notifications.dailyDigest": {
      label: "每日摘要",
      description: "汇总前一天新增入库的影片数与待处理文件数。",
    },
    "notifications.digestHour": { label: "摘要发送时间（0-23 时）", description: "服务端本地时间。" },
    "shortcuts.startOrStopScrape": { label: "开始/停止刮削", aliases: ["快捷键"] },
    "shortcuts.retryScrape": { label: "重新刮削" },
    "shortcuts.openFolder": { label: "打开所在目录" },
    "shortcuts.editNfo": { label: "编辑 NFO" },
    "shortcuts.playVideo": { label: "播放视频" },
    "ui.showLogsPanel": { label: "显示日志面板" },
    "ui.useCustomTitleBar": { label: "使用自定义标题栏", description: "切换后需要重启应用" },
    "ui.closeToTray": {
      label: "关闭窗口时最小化到托盘",
      description: "任务会在后台继续运行。",
      aliases: ["托盘", "关闭到托盘", "后台运行"],
    },
    "ui.startMinimizedToTray": {
      label: "启动时最小化到托盘",
      aliases: ["静默启动", "启动到托盘"],
    },
    "ui.hideDock": { label: "隐藏 Dock 图标" },
    "ui.hideMenu": { label: "隐藏菜单栏" },
    "ui.hideWindowButtons": { label: "隐藏窗口按钮" },
  },
  llmReasoningDescription: {
    google:
      "选「服务端默认」时由模型自行决定。Gemini 2.5 Pro 与 Gemini 3 系列不支持关闭推理，其余模型是否支持取决于服务端。",
    deepseek:
      "选「服务端默认」时由模型自行决定；开启后可用默认强度或指定 low / high / max。开启思考模式时，温度设置不会生效。",
    default: "选「服务端默认」时由模型自行决定；具体支持哪些挡位或能否关闭，取决于所用模型和服务端。",
  },
  search: {
    filterByGroup: (group: string) => `按分组筛选: ${group}`,
    modifiedTokenHint: "仅显示已偏离默认值的设置",
    groupTokenHint: "按分组筛选，例如 @group:数据源",
  },
  quote: (label: string) => `“${label}”`,
};

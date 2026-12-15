import { DEFAULT_LLM_BASE_URL } from "@mdcz/shared/llm";
import type { FieldAnchor, FieldKey } from "@mdcz/shared/settingsRegistry";

export interface FieldText {
  label: string;
  description?: string;
  /** Extra search terms; settings search matches the text of every locale. */
  aliases?: string[];
}

export interface SectionText {
  label: string;
  aliases?: string[];
}

const PRIORITY_ALIASES = ["aggregation", "priority"];

const sections: Record<FieldAnchor, SectionText> = {
  scrape: { label: "Scraping", aliases: ["scrape", "crawler", "site", "sites", "source", "sources", "rate", "limit"] },
  network: { label: "Network", aliases: ["network", "proxy", "cookie", "retry", "timeout"] },
  translate: { label: "Translation", aliases: ["translate", "translation", "translator", "language"] },
  llm: { label: "AI model", aliases: ["ai", "llm", "model", "openai", "brief", "assistant"] },
  naming: { label: "Naming", aliases: ["naming", "name", "template", "rule", "rules"] },
  download: { label: "Downloads", aliases: ["download", "asset", "poster", "fanart", "nfo"] },
  mediaServer: { label: "Media servers", aliases: ["media server", "jellyfin", "emby", "person", "actor"] },
  automation: {
    label: "Integrations & security",
    aliases: [
      "integration",
      "security",
      "password",
      "automation",
      "downloader",
      "qbittorrent",
      "clouddrive",
      "api key",
      "webhook",
      "telegram",
      "bark",
      "ntfy",
      "notification",
    ],
  },
  system: { label: "Interface & shortcuts", aliases: ["system", "ui", "interface", "shortcut", "hotkey"] },
};

const fields: Record<FieldKey, FieldText> = {
  "translate.deeplApiKey": {
    label: "DeepL API key",
    description: "Free keys ending in :fx use the Free API; other keys use the Pro API.",
  },
  "translate.baiduService": {
    label: "Baidu translation service",
    description:
      "Enable the service on the Baidu Translate Open Platform first. General text translation uses the secret key; LLM text translation uses an API key.",
  },
  "translate.baiduAppId": {
    label: "Baidu translation APPID",
    description: "Shown on the Developer Information page of the Baidu Translate Open Platform.",
  },
  "translate.baiduSecretKey": {
    label: "Baidu translation secret key",
    description: "Shown on the Developer Information page.",
  },
  "translate.baiduApiKey": {
    label: "Baidu translation API key",
    description: "Create it under API Key Management in the console.",
  },
  "paths.defaultScanExcludeDirs": {
    label: "Excluded directories",
    description: "These folders are skipped automatically when scanning the library.",
    aliases: ["scan exclude", "exclude dirs"],
  },
  "paths.actorPhotoFolder": {
    label: "Local actor photo directory",
    description:
      "Only read when “Local” is enabled in the person photo source order; used for local photo overrides and media server photo sync.",
    aliases: ["actor", "photo"],
  },
  "paths.sceneImagesFolder": { label: "Scene image folder name" },
  "scrape.sites": {
    label: "Enabled sites & priority",
    description: "Choose which sites to scrape and set their priority order; earlier sites take precedence.",
    aliases: [
      "site priority",
      "order",
      "DMM",
      "FANZA",
      "DMM TV",
      "MGStage",
      "Prestige",
      "Faleno",
      "Dahlia",
      "KM Produce",
      "Sokmil",
      "Kingdom",
      "JavDB",
      "JavBus",
      "Jav321",
      "AVBase",
      "FC2",
      "FC2Hub",
      "FC2CMADB",
      "H0930",
      "H4610",
      "PPVDataBank",
      "R18.dev",
      "AVWikiDB",
      "JAV Mania",
    ],
  },
  "scrape.r18MetadataLanguage": { label: "R18.dev metadata language" },
  "scrape.filenameIgnoreTokens": {
    label: "Code detection ignore words",
    description: "Ignored before detecting the movie code; files are never renamed. Add with Enter, comma or space.",
  },
  "scrape.aiNumberFallback": {
    label: "AI number fallback",
    description:
      "When no site matches the number, asks the AI model to re-extract it from the filename (uses only numbers actually in the filename).",
    aliases: ["ai", "llm"],
  },
  "scrape.filenameBlacklistTokens": {
    label: "Auto-scan blacklist words",
    description:
      "Files and folders whose names contain these words are excluded from automatic scans; matching is case-insensitive. Add with Enter, comma or space.",
  },
  "scrape.filenameSubtitleTokens": {
    label: "Chinese subtitle words",
    description: "Built in: C, CH, CHS, UC, 中文, 中字, 中文字幕 and more.",
  },
  "scrape.filenameUmrTokens": {
    label: "Cracked (UMR) words",
    // A non-breaking hyphen keeps the built-in word C-U on one line.
    description: "Built in: UMR, 破解, C\u2011U.",
  },
  "scrape.filenameLeakTokens": {
    label: "Leak words",
    description: "None built in.",
  },
  "scrape.filenameUncensoredTokens": {
    label: "Uncensored words",
    description: "Built in: U, UC.",
  },
  "scrape.minVideoSizeMb": {
    label: "Minimum video size (MB)",
    description:
      "Videos smaller than this size are excluded from scraping candidates. 0 means no limit; STRM files are unaffected.",
  },
  "scrape.threadNumber": { label: "Concurrent threads" },
  "scrape.javdbDelaySeconds": { label: "JavDB request delay (s)" },
  "scrape.restAfterCount": { label: "Pause after consecutive scrapes (items)" },
  "scrape.restDuration": { label: "Pause duration" },
  "network.proxyType": { label: "Proxy type" },
  "network.proxy": { label: "Proxy address" },
  "network.directSites": { label: "Direct sites (bypass proxy)" },
  "network.timeout": { label: "Timeout (s)" },
  "network.retryCount": { label: "Retry count" },
  "network.javdbUrl": {
    label: "JavDB URL",
    description: "Leave empty to use https://javdb.com. Enter a mirror address if the official site is blocked.",
    aliases: ["mirror", "domain", "javdb", "url"],
  },
  "network.javbusUrl": {
    label: "JavBus URL",
    description: "Leave empty to use https://www.javbus.com. Enter a mirror address if the official site is blocked.",
    aliases: ["mirror", "domain", "javbus", "url"],
  },
  "network.javdbCookie": { label: "JavDB Cookie", aliases: ["cookie", "javdb", "credentials"] },
  "network.javbusCookie": { label: "JavBus Cookie", aliases: ["cookie", "javbus", "credentials"] },
  "network.fantiaCookie": { label: "Fantia Cookie", aliases: ["cookie", "fantia", "credentials"] },
  "aggregation.fieldPriorities.title": {
    label: "Title source order",
    aliases: [...PRIORITY_ALIASES, "title", "field source"],
  },
  "aggregation.fieldPriorities.plot": {
    label: "Plot source order",
    aliases: [...PRIORITY_ALIASES, "plot", "summary"],
  },
  "aggregation.fieldPriorities.actors": {
    label: "Actor source order",
    aliases: [...PRIORITY_ALIASES, "actors", "cast"],
  },
  "aggregation.fieldPriorities.genres": {
    label: "Genre source order",
    aliases: [...PRIORITY_ALIASES, "genres", "tags"],
  },
  "aggregation.fieldPriorities.thumb_url": {
    label: "Thumbnail source order",
    aliases: [...PRIORITY_ALIASES, "thumb", "thumbnail"],
  },
  "aggregation.fieldPriorities.poster_url": {
    label: "Poster source order",
    aliases: [...PRIORITY_ALIASES, "poster", "cover"],
  },
  "aggregation.fieldPriorities.scene_images": {
    label: "Scene image source order",
    aliases: [...PRIORITY_ALIASES, "scene images", "extrafanart"],
  },
  "aggregation.fieldPriorities.studio": {
    label: "Studio source order",
    aliases: [...PRIORITY_ALIASES, "studio", "maker"],
  },
  "aggregation.fieldPriorities.director": {
    label: "Director source order",
    aliases: [...PRIORITY_ALIASES, "director"],
  },
  "aggregation.fieldPriorities.publisher": {
    label: "Publisher source order",
    aliases: [...PRIORITY_ALIASES, "publisher", "label"],
  },
  "aggregation.fieldPriorities.series": {
    label: "Series source order",
    aliases: [...PRIORITY_ALIASES, "series"],
  },
  "aggregation.fieldPriorities.release_date": {
    label: "Release date source order",
    aliases: [...PRIORITY_ALIASES, "release date", "date"],
  },
  "aggregation.fieldPriorities.durationSeconds": {
    label: "Duration source order",
    aliases: [...PRIORITY_ALIASES, "duration", "runtime"],
  },
  "aggregation.fieldPriorities.rating": {
    label: "Rating source order",
    aliases: [...PRIORITY_ALIASES, "rating", "score"],
  },
  "aggregation.fieldPriorities.trailer_url": {
    label: "Trailer source order",
    aliases: [...PRIORITY_ALIASES, "trailer", "preview"],
  },
  "aggregation.maxParallelCrawlers": {
    label: "Parallel sites per aggregation",
    description: "Maximum number of sites queried at the same time when aggregating one movie.",
    aliases: ["aggregation", "parallel crawler"],
  },
  "aggregation.perCrawlerTimeoutMs": {
    label: "Per-site timeout (ms)",
    aliases: ["aggregation", "timeout", "single crawler timeout"],
  },
  "aggregation.globalTimeoutMs": {
    label: "Global timeout (ms)",
    description: "Total time allowed to aggregate one movie; must be greater than the per-site timeout.",
    aliases: ["aggregation", "timeout", "global timeout"],
  },
  "download.downloadThumb": { label: "Download landscape thumbnail" },
  "download.downloadPoster": { label: "Download poster" },
  "download.tagBadges": {
    label: "Poster badges",
    description:
      "Automatically add corner badges to posters based on movie tags. After changing tags or badge settings, maintenance tasks (Re-merge, Refresh in place, Organize locally) redraw badges on existing posters.",
    aliases: [
      "badge",
      "badges",
      "mark",
      "corner",
      "badge types",
      "badge position",
      "top left",
      "top right",
      "bottom left",
      "bottom right",
    ],
  },
  "download.tagBadgeCorners.subtitle": { label: "Subtitle badge corner", aliases: ["Chinese subtitles"] },
  "download.tagBadgeCorners.censored": { label: "Censored badge corner" },
  "download.tagBadgeCorners.umr": { label: "UMR badge corner" },
  "download.tagBadgeCorners.leak": { label: "Leak badge corner" },
  "download.tagBadgeCorners.uncensored": { label: "Uncensored badge corner" },
  "download.tagBadgeCorners.fullHd": { label: "1080P badge corner", aliases: ["fullhd"] },
  "download.tagBadgeCorners.fourK": { label: "4K badge corner", aliases: ["2160p"] },
  "download.tagBadgeCorners.eightK": { label: "8K badge corner" },
  "download.tagBadgeSizePercent": {
    label: "Badge size (%)",
    description: "Relative to the default size (8% of the poster's short side).",
    aliases: ["badge size", "badge scale"],
  },
  "download.tagBadgeOpacity": {
    label: "Badge opacity (%)",
    aliases: ["badge opacity", "transparency"],
  },
  "download.tagBadgeInsetPercent": {
    label: "Badge margin (%)",
    description:
      "A percentage of the poster's short side. Media servers that round poster corners clip badges placed flush in the corner; a margin keeps them clear.",
    aliases: ["badge margin", "badge inset", "rounded corners", "offset"],
  },
  "download.tagBadgeImageOverrides": {
    label: "Custom badge images",
    description:
      "When on, matching images from the watermark folder in the user data directory replace built-in badges; badges without a matching image keep the built-in style.",
    aliases: ["watermark", "badge image", "custom badge", "poster badge image"],
  },
  "download.downloadFanart": { label: "Download fanart" },
  "download.downloadSceneImages": {
    label: "Download scene images",
    description: "Skipped when multiple movies share a folder (prevents mixing).",
  },
  "download.downloadTrailer": { label: "Download trailer" },
  "download.sceneImageConcurrency": {
    label: "Scene image download concurrency",
    aliases: ["scene images", "download concurrency", "parallel"],
  },
  "download.generateNfo": {
    label: "Generate NFO",
    description: "Media servers read the title, plot, actors and other details of a movie from its NFO file.",
    aliases: ["nfo", "metadata file"],
  },
  "download.nfoIgnoreFields": {
    label: "Excluded NFO fields",
    description:
      "Optional fields that are not written to NFO files; core fields such as title, code and actors are always kept.",
    aliases: [
      "nfo",
      "leave out",
      "metadata file",
      "num",
      "number",
      "plot",
      "release",
      "runtime",
      "technical",
      "rating",
      "studio",
      "director",
      "publisher",
      "series",
      "genres",
      "tags",
      "poster",
      "thumb",
      "fanart",
      "sceneImages",
      "trailer",
      "source",
    ],
  },
  "download.keepThumb": { label: "Keep existing thumbnail" },
  "download.keepPoster": { label: "Keep existing poster" },
  "download.keepFanart": { label: "Keep existing fanart" },
  "download.keepSceneImages": { label: "Keep existing scene images" },
  "download.keepTrailer": { label: "Keep existing trailer" },
  "titleRepair.enabled": {
    label: "Restore masked words in titles and plots",
    description:
      "Restore censorship symbols (●, 〇, etc.) in official titles and plots to the original words (e.g. 「催●」 → 「催眠」) before translation; the original title is still kept in the NFO.",
    aliases: ["title repair", "masked title", "masked plot"],
  },
  "titleRepair.stripTrailingActors": {
    label: "Remove actor names from title end",
    description:
      'Some sites append actor names to the title (e.g. "… Yua Mikami"); when enabled they are removed based on the movie\'s actor list.',
    aliases: ["title actors", "actress name"],
  },
  "naming.nfoTitleTemplate": {
    label: "NFO title template",
    description: "Format for the title field in NFO files. Click the help icon to view available placeholders.",
  },
  "naming.actorNameMax": { label: "Maximum actor names" },
  "naming.actorNameMore": { label: "Suffix for extra actors" },
  "naming.actorFallbackToStudio": {
    label: "Use studio or seller when no actors",
    description: "Use {actorFallbackPrefix}{actor} in templates to show the source.",
  },
  "naming.releaseRule": {
    label: "Release date format",
    description: "Used for {date} in templates; YYYY, MM and DD stand for the year, month and day.",
  },
  "naming.folderNameMax": { label: "Maximum folder name length" },
  "naming.fileNameMax": { label: "Maximum file name length" },
  "naming.cnwordStyle": {
    label: "Chinese subtitle marker",
    description:
      "Suffix appended when organizing; recognition words for file names are set under Scraping › File name markers.",
    aliases: ["Chinese subtitles", "version suffix"],
  },
  "naming.umrStyle": {
    label: "UMR marker",
    description:
      "Suffix appended when organizing; recognition words for file names are set under Scraping › File name markers.",
    aliases: ["version suffix"],
  },
  "naming.leakStyle": {
    label: "Leak marker",
    description:
      "Suffix appended when organizing; recognition words for file names are set under Scraping › File name markers.",
    aliases: ["version suffix"],
  },
  "naming.uncensoredStyle": {
    label: "Uncensored marker",
    description:
      "Suffix appended when organizing; recognition words for file names are set under Scraping › File name markers.",
    aliases: ["version suffix"],
  },
  "naming.censoredStyle": { label: "Censored marker", aliases: ["version suffix"] },
  "naming.partStyle": {
    label: "Part style",
    aliases: ["multi-part"],
    description:
      "When a movie is split into several files, keep their original suffixes or rewrite them all as CD / PART / DISC.",
  },
  "aggregation.behavior.maxSceneImages": {
    label: "Maximum scene images",
    aliases: ["aggregation", "scene images", "max"],
  },
  "aggregation.behavior.maxActors": {
    label: "Maximum actors",
    aliases: ["aggregation", "actors", "max"],
  },
  "aggregation.behavior.maxGenres": {
    label: "Maximum tags",
    aliases: ["aggregation", "genres", "tags"],
  },
  "translate.enableTranslation": {
    label: "Translate content",
    description: "Classic machine translation (DeepL, Baidu) is limited in quality, so an LLM is recommended.",
  },
  "translate.fields": {
    label: "Fields to translate",
    aliases: ["translation scope"],
  },
  "translate.engine": { label: "Translation engine", aliases: ["translator", "translation"] },
  "llm.modelName": { label: "Model name", aliases: ["model", "openai", "llm"] },
  "llm.brief": {
    label: "Enable Brief",
    description: "Draft confirmable tasks from natural language.",
    aliases: ["assistant", "brief", "prompt"],
  },
  "llm.briefModel": {
    label: "Brief model",
    aliases: ["brief model", "dedicated model", "assistant model", "llm", "brief"],
  },
  "llm.briefSendKey": {
    label: "Send shortcut",
    description: "The alternate key combination inserts a new line.",
    aliases: ["enter", "ctrl", "cmd", "send", "shortcut", "keyboard"],
  },
  "llm.apiKey": {
    label: "API key",
    description: "Required for the official OpenAI endpoint.",
    aliases: ["api key", "token", "openai key"],
  },
  "llm.baseUrl": {
    label: "API URL",
    description: `Default: ${DEFAULT_LLM_BASE_URL}. Gemini: https://generativelanguage.googleapis.com/v1beta/openai. Ollama: http://127.0.0.1:11434/v1`,
    aliases: ["base url", "endpoint"],
  },
  "llm.apiFormat": { label: "API protocol" },
  "llm.serviceType": {
    label: "Service type",
    description: "Select Google or DeepSeek explicitly for custom endpoints.",
  },
  "translate.llmPrompt": { label: "LLM translation prompt", aliases: ["prompt"] },
  "llm.temperature": {
    label: "Temperature",
    description:
      "Controls output randomness (0–2); lower values are more consistent. Leave blank for the server default.",
  },
  "llm.reasoning": { label: "Reasoning effort", aliases: ["reasoning", "thinking", "llm"] },
  "llm.outputFormat": {
    label: "Output format",
    description:
      "Asks the service to return answers in a set format. Not specified works with every service; Strict JSON structure is the most reliable where the model supports it. A service that doesn't support the chosen format rejects the request.",
  },
  "llm.timeout": { label: "Request timeout (s)" },
  "llm.maxRetries": { label: "Max retries" },
  "llm.maxRequestsPerSecond": { label: "Max requests per second" },
  "translate.targetLanguage": { label: "Target language", aliases: ["language", "locale"] },
  "personSync.personOverviewSources": { label: "Person overview source order" },
  "personSync.personImageSources": { label: "Person photo source order" },
  "personSync.downloadActorPhotos": {
    label: "Download actor photos",
    description:
      "Saved to each movie's .actors folder for media servers to read or sync. If you already manage actor photos another way, turn this off to speed up scraping.",
    aliases: ["actor photo", "avatar", "person photo", ".actors"],
  },
  "personSync.syncAfterPublish": {
    label: "Sync actors after scraping",
    description:
      "Wait for each server to scan the new movies, then sync their actors. Actors the run added get MDCz's info and photo in place of what the server matched by name, and are locked; actors the server already had only get what they miss. Applies to servers with folder refresh after organizing turned on.",
  },
  "personSync.bioLabelLanguage": {
    label: "Actor bio label language",
    description: "Language of the labels MDCz writes into actor bios, such as height and blood type.",
  },
  "jellyfin.url": { label: "Jellyfin server URL", aliases: ["media server", "jellyfin", "server"] },
  "jellyfin.apiKey": { label: "Jellyfin API Key" },
  "jellyfin.userId": {
    label: "Jellyfin user ID",
    description: "Must be a UUID. Used to read the person list; leave empty to use the server default.",
  },
  "jellyfin.useProxy": {
    label: "Use proxy for Jellyfin",
    description: "Turn on only when the server must be reached through the proxy.",
    aliases: ["proxy", "direct", "jellyfin"],
  },
  "jellyfin.lockOverviewAfterSync": {
    label: "Lock person overview after sync",
    description: "Locks the biography field in Jellyfin after syncing so metadata refreshes won't overwrite it.",
  },
  "emby.url": { label: "Emby server URL", aliases: ["media server", "emby", "server"] },
  "emby.apiKey": { label: "Emby API Key" },
  "emby.userId": {
    label: "Emby user ID",
    description: "Used to read the person list; leave empty to use the server default.",
  },
  "emby.useProxy": {
    label: "Use proxy for Emby",
    description: "Turn on only when the server must be reached through the proxy.",
    aliases: ["proxy", "direct", "emby"],
  },
  "emby.notifyAfterPublish": {
    label: "Refresh folder after organizing",
    description: "Ask Emby to scan just the movie's folder so it appears without a full library refresh.",
  },
  "jellyfin.notifyAfterPublish": {
    label: "Refresh folder after organizing",
    description: "Ask Jellyfin to scan just the movie's folder so it appears without a full library refresh.",
  },
  "automation.pathMappings": {
    label: "Downloader path mappings",
    description:
      "When the downloader runs in another container or host, translate the paths it reports into paths MDCz can read. The longest matching prefix wins.",
    aliases: ["remote path", "docker", "qbittorrent"],
  },
  "automation.qbittorrent.url": {
    label: "qBittorrent web UI URL",
    description: "For example http://qbittorrent:8080. Leave empty to stop polling.",
    aliases: ["qbittorrent", "downloader", "torrent"],
  },
  "automation.qbittorrent.apiKey": {
    label: "qBittorrent API key",
    description: "qBittorrent 5.2 or newer. Used instead of the username and password.",
  },
  "automation.qbittorrent.username": {
    label: "qBittorrent username",
    description: "For older versions. Leave empty if qBittorrent skips authentication for MDCz's address.",
  },
  "automation.qbittorrent.password": { label: "qBittorrent password" },
  "automation.qbittorrent.category": {
    label: "Category",
    description:
      "MDCz processes completed torrents in this category only. Its save path must be inside a library's source directory. Avoid sharing this category or path with tools like MoviePilot to prevent file conflicts.",
  },
  "notifications.webhookUrl": {
    label: "Webhook URL",
    description: "Sends a JSON callback to this URL when each task starts and finishes.",
    aliases: ["webhook"],
  },
  "notifications.webhookSecret": {
    label: "Webhook secret",
    description: "Used to verify requests; sent in the x-mdcz-webhook-secret header.",
  },
  "notifications.channels": {
    label: "Notification channels",
    description: "Send a notification when a scrape finishes, and the daily digest when enabled.",
  },
  "notifications.telegramBotToken": { label: "Telegram bot token" },
  "notifications.telegramChatId": { label: "Telegram chat ID" },
  "notifications.barkUrl": { label: "Bark URL", description: "Your Bark push URL, including the device key." },
  "notifications.ntfyUrl": { label: "ntfy topic URL", description: "For example https://ntfy.sh/your-topic." },
  "notifications.ntfyToken": { label: "ntfy access token", description: "Leave empty for public topics." },
  "notifications.dailyDigest": {
    label: "Daily digest",
    description: "Reports the movies added in the last day and how many files are pending.",
  },
  "notifications.digestHour": { label: "Digest hour (0-23)", description: "Server local time." },
  "shortcuts.startOrStopScrape": {
    label: "Start/stop scraping",
    aliases: ["hotkey", "shortcut"],
  },
  "shortcuts.retryScrape": { label: "Scrape again" },
  "shortcuts.openFolder": { label: "Open containing folder" },
  "shortcuts.editNfo": { label: "Edit NFO" },
  "shortcuts.playVideo": { label: "Play video" },
  "ui.showLogsPanel": { label: "Show log panel", aliases: ["logs", "log panel"] },
  "ui.useCustomTitleBar": {
    label: "Use custom title bar",
    description: "Requires restarting the app after switching.",
    aliases: ["title bar", "window chrome"],
  },
  "ui.closeToTray": {
    label: "Close to system tray",
    description: "Running tasks continue in the background.",
    aliases: ["tray", "background"],
  },
  "ui.startMinimizedToTray": {
    label: "Start minimized to tray",
    aliases: ["tray", "silent start"],
  },
  "ui.hideDock": { label: "Hide Dock icon" },
  "ui.hideMenu": { label: "Hide menu bar" },
  "ui.hideWindowButtons": { label: "Hide window buttons" },
};

export const settingsFields = {
  sections,
  fields,
  llmReasoningDescription: {
    google:
      "Server default lets the model decide. Gemini 2.5 Pro and the Gemini 3 series cannot disable reasoning; support for other models depends on the server.",
    deepseek:
      "Server default lets the model decide; enable to use default effort or pick low / high / max. Temperature has no effect in thinking mode.",
    default:
      "Server default lets the model decide; whether disabling or specific effort levels are supported depends on the model and server.",
  },
  search: {
    filterByGroup: (group: string) => `Filter by group: ${group}`,
    modifiedTokenHint: "Only show settings that differ from their defaults",
    groupTokenHint: "Filter by group, e.g. @group:network",
  },
  quote: (label: string) => `“${label}”`,
};

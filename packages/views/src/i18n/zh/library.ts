import type { Messages } from "../en";

export const library: Messages["library"] = {
  edit: {
    action: "编辑",
    all: (count: number) => `编辑全部 ${count} 部`,
    title: (count: number) => `编辑 ${count} 部影片`,
    description: "修改将直接写入对应影片的 NFO 文件与媒体库，操作不可撤回。请核对下方的变更预估。",
    field: "字段",
    operation: "操作",
    operations: { set: "设置", clear: "清空", add: "添加", remove: "移除", rename: "重命名" },
    genres: "标签",
    from: "原值",
    removeTarget: "移除项",
    to: "新值",
    value: "值",
    excluded: "已在设置中设为“NFO 忽略字段”",
    estimate: (changed: number, unchanged: number) => `变更预估：${changed} 部将修改 · ${unchanged} 部无变动`,
    noChange: "无变化",
    oldValue: "原值",
    newValue: "新值",
    confirm: (count: number) => `更改 ${count} 部影片`,
    loading: "正在收集影片…",
    running: (current: number, total: number) => `正在编辑 ${current} / ${total} 部影片…`,
    completed: "编辑完成",
    failed: "编辑失败",
    result: (changed: number, unchanged: number, skipped: number, failed: number) =>
      `已更改 ${changed} 部 · 无变化 ${unchanged} 部 · 跳过 ${skipped} 部（无 NFO）· 失败 ${failed} 部`,
    newEdit: "开始新的编辑",
    close: "关闭",
  },
  filter: {
    all: "全部",
    available: "可用",
    unavailable: "不可用",
    partial: "部分可用",
    unchecked: "未检查",
  },
  metrics: {
    movies: "影片数",
    files: "文件数",
  },
  allLibraries: "全部媒体库",
  libraryAriaLabel: "媒体库",
  view: { list: "列表", wall: "海报墙" },
  sort: {
    ariaLabel: "排序方式",
    fields: {
      createdAt: "入库时间",
      number: "番号",
      title: "标题",
    },
    order: {
      asc: "升序",
      desc: "降序",
    },
  },
  health: {
    title: "健康状况",
    issues: {
      missingPoster: "缺少海报",
      missingBackdrop: "缺少背景图",
      missingSynopsis: "缺少简介",
      noNfo: "没有 NFO",
      duplicate: "番号重复",
    },
    fix: (count: number) => `从站点刷新 ${count} 部`,
    fixHint: "打开刷新结果的预览，应用之前不会写入任何内容。",
    ignored: "已忽略",
    ignore: (count: number) => `忽略 ${count} 部`,
    ignoreHint: "忽略后不再计入健康状况，可在“已忽略”中恢复。",
    restore: (count: number) => `取消忽略 ${count} 部`,
    restoreHint: "取消忽略后，这些影片将重新进行健康检查。",
    fixStarted: (count: number) => `正在预览 ${count} 部影片的刷新`,
    mixedRoots: "所选影片位于不同媒体目录，批量刷新仅支持同一目录。请筛选后重试。",
    clear: "清除筛选",
  },
  facets: {
    title: "按条件浏览",
    actors: "演员",
    studios: "片商",
    tags: "标签",
    none: "暂无可浏览的内容",
  },
  searchAriaLabel: "搜索媒体库",
  searchPlaceholder: "搜索标题、番号、演员或相对路径...",
  refresh: "刷新",
  listAriaLabel: "媒体库影片列表",
  checkingAvailability: "正在检查可用性",
  noConfirmedEntries: (unknownCount: number) => `暂无已确认条目，另有 ${unknownCount} 条尚未检查`,
  noMatchingEntries: "暂无匹配条目",
  nothingIndexed: "还没有收录影片。刮削或导入的影片会显示在这里。",
  loadMore: "加载更多",

  // Entry card
  parts: (count: number) => `${count} 个分盘`,
  partsMissing: (missing: number, total: number) => `${total} 个分盘缺失 ${missing} 个`,
  fileActions: "文件操作",
  entryActions: "影片操作",
  refreshFromSites: "从站点刷新",
  scrapeInfo: "刮削信息",
  openFolder: "打开所在目录",
  removeFromLibrary: "从媒体库移除",
  removeUnavailable: (count: number) => `清理不可用 (${count})`,
  multiSelect: "多选",
  exitMultiSelect: "退出多选",
  selectEntry: (id: string) => `选择 ${id}`,
  selectAll: (count: number) => `全选（${count} 部）`,
  selectedCount: (count: number) => `已选 ${count} 部影片`,
  availabilityNotChecked: "可用性尚未检查",

  // Availability labels
  availability: {
    partial: "部分可用",
    unavailable: "全部不可用",
  },

  // Delete dialog
  removeDialogTitle: "从媒体库移除",
  removeDialogDescription: (movieCount: number, fileCount: number, assetCount: number) =>
    `将移除 ${movieCount} 部影片的 ${fileCount} 个视频文件记录和 ${assetCount} 个资源记录，磁盘上的文件不会被删除。`,
  removing: "正在移除...",
  confirmRemove: "确认移除",

  // File rows
  fileStatus: {
    available: "可用",
    unavailable: "不可用",
    unchecked: "未检查",
  },
  copyPath: "复制路径",
  openLocation: "打开位置",
  relink: "重新关联",
  removeFile: "从媒体库移除",

  // Relink / remove file dialog
  relinkFileTitle: "重新关联文件",
  removeFileDescription:
    "将从媒体库移除该文件记录，并删除 MDCz 为它创建的 .strm 文件或符号链接；视频本身与其他分盘文件仍会保留。",
  mediaFolderLabel: (name: string) => `所在媒体目录：${name}`,
  newRelativePath: "新相对路径",
  confirm: "确认",
};

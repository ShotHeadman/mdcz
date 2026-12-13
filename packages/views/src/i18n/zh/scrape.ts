import type { Messages } from "../en";

export const scrape: Messages["scrape"] = {
  stages: {
    discovering: "扫描视频文件",
    prepare: "抓取元数据",
    "check-output": "检查冲突",
    execute: "整理归档",
    search: "搜索中",
    download: "下载资产",
    completed: "未找到待处理视频",
  },

  // ScrapeStartErrorDialog
  incompleteTitle: "刮削任务未能完成",
  incompleteDesc: "请查看任务结果，处理以下问题后重试：",
  understood: "我知道了",

  // UncensoredConfirmDialog
  uncensored: {
    title: "确认无码类型",
    description: "请手动确认以下影片类型",
    batchSetTo: "批量设为：",
    skip: "跳过",
    confirm: "确认",
    noItemsToSubmit: "没有可提交的条目",
    options: {
      umr: "破解",
      leak: "流出",
      uncensored: "无码",
    },
  },

  // ScrapeWorkbenchAdapter
  taskQueued: "任务已排队",
  scanningVideoFiles: "正在扫描视频文件",
  stoppingWaitingCurrent: "正在停止，等待当前文件处理完成",
  noVideosFound: "未找到可处理视频",
  allVideosInLibrary: "目录中的视频均已在库中",
  allVideosInLibraryHint:
    "按目录刮削默认跳过已入库影片。如需重新刮削，请前往媒体库操作，或在下方“预览文件”中手动勾选。",
  taskStopped: "任务已停止",
  taskInterrupted: "任务已中断",
  preparingTask: "正在准备任务",
  taskInterruptedHint: "可重新刮削此目录。",

  // ResultTreeAdapter
  numberCopied: "已复制番号",
  copyNumberFailed: "复制番号失败",
  rescrapeFailed: "重新刮削失败",
  confirmRemoveGroup: (count: number, number: string) =>
    `确定从媒体库移除 ${count} 项记录吗？MDCz 为它们创建的 .strm 文件或符号链接也会删除。\n${number}`,
  confirmRemoveSingle: (path: string) =>
    `确定从媒体库移除记录吗？MDCz 为它创建的 .strm 文件或符号链接也会删除。\n${path}`,
  operationFailed: "操作失败",
  unrecognizedNumber: "未识别番号",
  copyNumber: "复制番号",
  copyPath: "复制路径",
  rescrape: "重新刮削",
  rescrapeByUrl: "按 URL 重新刮削",
  rescrapeByNumber: "按番号重新刮削（移除固定详情页）",
  removeFromLibrary: "从媒体库移除",
  openSourceFolder: "打开源目录",
  openMetadataFolder: "打开元数据目录",
  editNfo: "编辑 NFO",
  play: "播放",
  metrics: {
    total: "总计",
    success: "成功",
    failed: "失败",
  },
  rescrapeByUrlFailed: "按 URL 重新刮削失败",

  // DetailPanelAdapter
  emptyMessage: "请选择一个项目以查看详情",
  loadNfoFailed: (error: string) => `加载 NFO 失败: ${error}`,
  checkFormContent: "请检查表单内容",
  nfoSaved: "NFO 已保存",
  saveNfoFailed: (error: string) => `保存 NFO 失败: ${error}`,
  discardNfoChanges: "放弃未保存的 NFO 修改？",
  discardPosterChanges: "放弃未保存的封面修改？",
  coverSaved: "封面已保存",
  saveCoverFailed: (error: string) => `保存封面失败: ${error}`,
};

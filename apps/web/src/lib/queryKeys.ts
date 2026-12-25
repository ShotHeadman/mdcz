export const queryKeys = {
  auth: {
    status: ["auth", "status"] as const,
  },
  setup: {
    status: ["setup", "status"] as const,
  },
  config: {
    all: ["config"] as const,
    current: ["config", "current"] as const,
    defaults: ["config", "defaults"] as const,
    profiles: ["config", "profiles"] as const,
  },
  activity: {
    list: ["activity", "list"] as const,
  },
  overview: {
    all: ["overview"] as const,
    summary: ["overview", "summary"] as const,
    sites: ["overview", "sites"] as const,
  },
  library: {
    all: ["library"] as const,
    list: (filters: object) => ["library", "list", filters] as const,
    summary: (libraryId: string | undefined) => ["library", "summary", libraryId ?? ""] as const,
    nameMappings: ["library", "name-mappings"] as const,
    stageNames: ["library", "stage-names"] as const,
  },
  libraries: {
    all: ["libraries"] as const,
    fileCheck: (id: string) => ["libraries", "fileCheck", id] as const,
  },
  integrations: {
    status: ["integrations", "status"] as const,
  },
  libraryEdit: ["library-edit"] as const,
  personSync: ["person-sync"] as const,
  pending: {
    all: ["pending"] as const,
    detail: (id: string) => ["pending", "detail", id] as const,
  },
  logs: {
    all: ["logs"] as const,
    list: (taskIds: readonly string[]) => ["logs", "list", ...taskIds] as const,
  },
  mediaRoots: {
    all: ["mediaRoots"] as const,
    list: ["mediaRoots", "list"] as const,
  },
  browser: {
    all: ["browser"] as const,
    list: (rootId: string) => ["browser", "list", rootId] as const,
  },
  system: {
    about: ["system", "about"] as const,
  },
  scrape: {
    results: ["scrape", "result"] as const,
    result: (resultId: string) => ["scrape", "result", resultId] as const,
    history: (taskId?: string) =>
      taskId ? (["scrape", "history", taskId] as const) : (["scrape", "history"] as const),
  },
};

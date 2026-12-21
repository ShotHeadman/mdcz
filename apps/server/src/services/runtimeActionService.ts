import { type CrawlerProvider, probeSiteConnectivity } from "@mdcz/runtime/crawler";
import { LlmApiClient, type LlmJsonSchema, toLlmTextRequest } from "@mdcz/runtime/llm";
import { checkEmbyConnection, checkJellyfinConnection } from "@mdcz/runtime/mediaserver";
import { checkConfiguredSiteCookies, type NetworkClient } from "@mdcz/runtime/network";
import {
  type BadgedImage,
  ensureWatermarkDirectory,
  type PosterBadgePreviewInput,
  PosterWatermarkService,
} from "@mdcz/runtime/scrape";
import { type TranslateTestInput, testTranslation } from "@mdcz/runtime/translate";
import type { Configuration, LlmConnectionSettings } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import { missingLlmSetting } from "@mdcz/shared/llm";
import type {
  AppEnsureWatermarkDirectoryResponse,
  AppPreviewPosterBadgesResponse,
  CrawlerListSitesResponse,
  CrawlerProbeSiteConnectivityInput,
  LlmTestResponse,
  MediaServerTestInputDto,
  MediaServerTestResponse,
  NetworkCheckCookiesInput,
  NetworkCheckCookiesResponse,
  SiteConnectivityProbeResponse,
  TranslateTestResponse,
} from "@mdcz/shared/serverDtos";
import type { ServerConfigService } from "./configService";

const LLM_PING_SCHEMA: LlmJsonSchema = {
  name: "ping",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["ok"],
    properties: { ok: { type: "boolean" } },
  },
};

export class RuntimeActionService {
  constructor(
    private readonly config: ServerConfigService,
    private readonly networkClient: NetworkClient,
    private readonly crawlerProvider: CrawlerProvider,
  ) {}

  async ensureWatermarkDirectory(): Promise<AppEnsureWatermarkDirectoryResponse> {
    return {
      path: await ensureWatermarkDirectory(this.config.runtimePaths.dataDir),
    };
  }

  async previewPosterBadges(
    input: PosterBadgePreviewInput &
      Pick<Configuration["download"], "downloadPoster" | "tagBadges" | "landscapeBadges">,
  ): Promise<AppPreviewPosterBadgesResponse> {
    const service = new PosterWatermarkService({ dataDir: this.config.runtimePaths.dataDir });
    const draw = async (image: BadgedImage) =>
      `data:image/png;base64,${(await service.renderPreview(image, input)).toString("base64")}`;
    const [poster, landscape] = await Promise.all([
      input.downloadPoster && input.tagBadges ? draw("poster") : undefined,
      input.landscapeBadges ? draw("landscape") : undefined,
    ]);
    return { poster, landscape };
  }

  async listCrawlerSites(): Promise<CrawlerListSitesResponse> {
    return { sites: this.crawlerProvider.listSites((await this.config.get()).scrape.sites) };
  }

  async probeSiteConnectivity(input: CrawlerProbeSiteConnectivityInput): Promise<SiteConnectivityProbeResponse> {
    const result = await probeSiteConnectivity(input.site, await this.config.get(), this.networkClient);
    if (result.ok) this.crawlerProvider.resetSite(input.site);
    return result;
  }

  async checkCookies(input?: NetworkCheckCookiesInput): Promise<NetworkCheckCookiesResponse> {
    const saved = await this.config.get();
    const overrides = input
      ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
      : undefined;
    const effective = overrides ? { ...saved, network: { ...saved.network, ...overrides } } : saved;
    return await checkConfiguredSiteCookies(effective, this.networkClient);
  }

  async testTranslation(input: TranslateTestInput): Promise<TranslateTestResponse> {
    return await testTranslation(input, await this.config.get(), this.networkClient);
  }

  async testLlm(settings: LlmConnectionSettings): Promise<LlmTestResponse> {
    const missing = missingLlmSetting(settings);
    if (missing) return { status: missing };
    try {
      const prompt = settings.outputFormat === "none" ? "Reply with OK." : 'Reply with JSON: {"ok": true}';
      await new LlmApiClient(this.networkClient).generateText(
        toLlmTextRequest(settings, prompt, settings.outputFormat === "json_schema" ? LLM_PING_SCHEMA : undefined),
      );
      return { status: "ok" };
    } catch (error) {
      return { status: "failed", error: toErrorMessage(error) };
    }
  }

  async testMediaServer(input: MediaServerTestInputDto): Promise<MediaServerTestResponse> {
    const saved = await this.config.get();
    const effective =
      input.server === "emby"
        ? {
            ...saved,
            emby: {
              ...saved.emby,
              url: input.url,
              apiKey: input.apiKey,
              ...(input.userId !== undefined ? { userId: input.userId } : {}),
              ...(input.useProxy !== undefined ? { useProxy: input.useProxy } : {}),
            },
          }
        : {
            ...saved,
            jellyfin: {
              ...saved.jellyfin,
              url: input.url,
              apiKey: input.apiKey,
              ...(input.userId !== undefined ? { userId: input.userId } : {}),
              ...(input.useProxy !== undefined ? { useProxy: input.useProxy } : {}),
            },
          };
    const result =
      input.server === "emby"
        ? await checkEmbyConnection(this.networkClient, effective)
        : await checkJellyfinConnection(this.networkClient, effective);
    const failedStep = result.steps.find((step) => step.status === "error");
    return {
      ok: result.success,
      serverName: result.serverInfo?.serverName,
      version: result.serverInfo?.version,
      personCount: result.personCount,
      error: failedStep?.detail,
    };
  }
}

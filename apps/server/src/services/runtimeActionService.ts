import { type CrawlerProvider, probeSiteConnectivity } from "@mdcz/runtime/crawler";
import { checkConfiguredSiteCookies, type NetworkClient } from "@mdcz/runtime/network";
import { ensureWatermarkDirectory, type PosterBadgePreviewInput, PosterWatermarkService } from "@mdcz/runtime/scrape";
import { type TranslateTestInput, testTranslation } from "@mdcz/runtime/translate";
import type {
  AppEnsureWatermarkDirectoryResponse,
  AppPreviewPosterBadgesResponse,
  CrawlerListSitesResponse,
  CrawlerProbeSiteConnectivityInput,
  NetworkCheckCookiesResponse,
  SiteConnectivityProbeResponse,
  TranslateTestResponse,
} from "@mdcz/shared/serverDtos";
import type { ServerConfigService } from "./configService";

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

  async previewPosterBadges(input: PosterBadgePreviewInput): Promise<AppPreviewPosterBadgesResponse> {
    const image = await new PosterWatermarkService({ dataDir: this.config.runtimePaths.dataDir }).renderPreview(input);
    return { imageDataUrl: `data:image/png;base64,${image.toString("base64")}` };
  }

  async listCrawlerSites(): Promise<CrawlerListSitesResponse> {
    return { sites: this.crawlerProvider.listSites((await this.config.get()).scrape.sites) };
  }

  async probeSiteConnectivity(input: CrawlerProbeSiteConnectivityInput): Promise<SiteConnectivityProbeResponse> {
    const result = await probeSiteConnectivity(input.site, await this.config.get(), this.networkClient);
    if (result.ok) this.crawlerProvider.resetSite(input.site);
    return result;
  }

  async checkCookies(): Promise<NetworkCheckCookiesResponse> {
    return await checkConfiguredSiteCookies(await this.config.get(), this.networkClient);
  }

  async testTranslation(input: TranslateTestInput): Promise<TranslateTestResponse> {
    return await testTranslation(input, await this.config.get(), this.networkClient);
  }
}

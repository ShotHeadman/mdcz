import { DlGetchuCrawler } from "@mdcz/runtime/crawler/sites/dlgetchu";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";
import { FixtureNetworkClient, withGateway } from "./fixtures";

const site = Website.DLGETCHU;
const detailUrl = "https://dl.getchu.com/i/item4040000";

const EUC_JP_TOKENS: Record<string, readonly number[]> = {
  サークル: [0xa5, 0xb5, 0xa1, 0xbc, 0xa5, 0xaf, 0xa5, 0xeb],
  作者: [0xba, 0xee, 0xbc, 0xd4],
  配信開始日: [0xc7, 0xdb, 0xbf, 0xae, 0xb3, 0xab, 0xbb, 0xcf, 0xc6, 0xfc],
  作品形式: [0xba, 0xee, 0xc9, 0xca, 0xb7, 0xc1, 0xbc, 0xb0],
  趣向: [0xbc, 0xf1, 0xb8, 0xfe],
  作品内容: [0xba, 0xee, 0xc9, 0xca, 0xc6, 0xe2, 0xcd, 0xc6],
  動画: [0xc6, 0xb0, 0xb2, 0xe8],
  スマホ対応: [0xa5, 0xb9, 0xa5, 0xde, 0xa5, 0xdb, 0xc2, 0xd0, 0xb1, 0xfe],
  コスプレハード: [0xa5, 0xb3, 0xa5, 0xb9, 0xa5, 0xd7, 0xa5, 0xec, 0xa5, 0xcf, 0xa1, 0xbc, 0xa5, 0xc9],
  フェチ: [0xa5, 0xd5, 0xa5, 0xa7, 0xa5, 0xc1],
  お姉さん: [0xa4, 0xaa, 0xbb, 0xd0, 0xa4, 0xb5, 0xa4, 0xf3],
  "エラーが発生しました。": [
    0xa5, 0xa8, 0xa5, 0xe9, 0xa1, 0xbc, 0xa4, 0xac, 0xc8, 0xaf, 0xc0, 0xb8, 0xa4, 0xb7, 0xa4, 0xde, 0xa4, 0xb7, 0xa4,
    0xbf, 0xa1, 0xa3,
  ],
};

const EUC_JP_TOKEN_PATTERN = new RegExp(`(${Object.keys(EUC_JP_TOKENS).join("|")})`, "gu");
const encodeEucJp = (template: string): Uint8Array =>
  Buffer.concat(template.split(EUC_JP_TOKEN_PATTERN).map((part) => Buffer.from(EUC_JP_TOKENS[part] ?? part)));

const buildDetailHtml = (itemId = "4040000", options: { ogUrl?: string | null; ogImage?: string } = {}): string => `
  <html>
    <head>
      <meta http-equiv="Content-Type" content="text/html; charset=EUC-JP">
      <meta property="og:title" content="Sample Title&amp;#9825;" />
      ${options.ogUrl === null ? "" : `<meta property="og:url" content="${options.ogUrl ?? `https://dl.getchu.com/i/item${itemId}`}" />`}
      <meta property="og:image" content="${options.ogImage ?? `https://dl.getchu.com/data/item_img/40400/${itemId}/${itemId}top.jpg`}" />
    </head>
    <body>
      <table>
        <tr>
          <td>
            <div class="bold">Site Navigation Header</div>
            <table>
              <tr>
                <td><img src="/images/shosai_tl_new.gif" alt=""></td>
                <td><div class="bold" style="color: #333333;">Sample Title&#9825;</div></td>
              </tr>
            </table>
            <img src="/data/item_img/40400/${itemId}/${itemId}top.jpg" alt="">
          </td>
        </tr>
      </table>
      <table>
        <tbody>
          <tr><td class="bluetext">サークル</td><td><a href="/search/dojin_circle_detail.php?id=1">Circle A</a></td></tr>
          <tr><td class="bluetext">作者</td><td>Author A</td></tr>
          <tr><td class="bluetext">配信開始日</td><td>2022/02/23</td></tr>
          <tr>
            <td class="bluetext">作品形式</td>
            <td class="item-key">
              <a href="/search?g=1">動画</a>
              <a href="/search?g=2">コスプレハード</a>
              <a href="/search?g=3">スマホ対応</a>
            </td>
          </tr>
          <tr>
            <td class="bluetext">趣向</td>
            <td class="item-key">
              <a href="/search?g=4">フェチ</a>
              <a href="/search?g=5">お姉さん</a>
              <a href="/search?g=6">フェチ</a>
            </td>
          </tr>
          <tr>
            <td class="bluetext">作品内容</td>
            <td>First line.<br><br>Second line.</td>
          </tr>
        </tbody>
      </table>
      <table>
        <tr>
          <td><a href="/data/item_img/40400/${itemId}/${itemId}_2977.jpg" class="highslide"><img src="/data/item_img/40400/${itemId}/${itemId}_2977.jpg"></a></td>
          <td><a href="/data/item_img/40400/${itemId}/${itemId}_2978.jpg" class="highslide"><img src="/data/item_img/40400/${itemId}/${itemId}_2978.jpg"></a></td>
        </tr>
      </table>
      <a href="https://dl.getchu.com/i/item4072711"><img src="/data/item_img/40727/4072711/4072711small.jpg"></a>
    </body>
  </html>
`;

describe("DlGetchuCrawler", () => {
  it("decodes EUC-JP item pages and parses DL Getchu metadata from a single request", async () => {
    const client = new FixtureNetworkClient(new Map([[detailUrl, encodeEucJp(buildDetailHtml())]]));
    const crawler = new DlGetchuCrawler(withGateway(client));
    const { result } = await crawler.crawl({ number: "DLGETCHU-4040000", site });

    expect(client.requests.map(({ url }) => url)).toEqual([detailUrl]);
    expect(result).toMatchObject({
      success: true,
      data: {
        website: site,
        number: "GETCHU-4040000",
        title: "Sample Title♡",
        actors: [],
        studio: "Circle A",
        director: "Author A",
        publisher: "Circle A",
        genres: ["動画", "コスプレハード", "フェチ", "お姉さん"],
        plot: "First line.\n\nSecond line.",
        release_date: "2022-02-23",
        thumb_url: "https://dl.getchu.com/data/item_img/40400/4040000/4040000top.jpg",
        scene_images: [
          "https://dl.getchu.com/data/item_img/40400/4040000/4040000_2977.jpg",
          "https://dl.getchu.com/data/item_img/40400/4040000/4040000_2978.jpg",
        ],
      },
    });
    expect(result.success && result.data.poster_url).toBeUndefined();
  });

  it("strips trailing slashes on manual URLs and distinguishes mismatched, missing and broken pages", async () => {
    const okClient = new FixtureNetworkClient(
      new Map([[detailUrl, encodeEucJp(buildDetailHtml("4040000", { ogUrl: null, ogImage: "" }))]]),
    );
    const okCrawler = new DlGetchuCrawler(withGateway(okClient));
    const okResponse = await okCrawler.crawl({
      number: "GETCHU-4040000",
      site,
      options: { detailUrl: `${detailUrl}/?ref=search` },
    });
    expect(okClient.requests.map(({ url }) => url)).toEqual([`${detailUrl}?ref=search`]);
    expect(okResponse.result).toMatchObject({
      success: true,
      data: {
        number: "GETCHU-4040000",
        thumb_url: "https://dl.getchu.com/data/item_img/40400/4040000/4040000top.jpg",
      },
    });

    const bareClient = new FixtureNetworkClient(new Map([[detailUrl, encodeEucJp(buildDetailHtml())]]));
    const bareCrawler = new DlGetchuCrawler(withGateway(bareClient));
    for (const number of ["4040000", "ITEM40400"]) {
      const { result } = await bareCrawler.crawl({ number, site });
      expect(result).toMatchObject({ success: false, reason: "not_found" });
    }
    expect(bareClient.requests).toEqual([]);

    for (const [fixture, reason] of [
      [encodeEucJp(buildDetailHtml("4072636")), "not_found"],
      [encodeEucJp("<html><head><title>エラーが発生しました。</title></head><body></body></html>"), "not_found"],
      [
        new TextEncoder().encode("<html><head><title>Just a moment...</title></head><body>Cloudflare</body></html>"),
        "cloudflare",
      ],
      [new TextEncoder().encode("<html><body>お住まいの地域からはご利用になれません</body></html>"), "region_blocked"],
      [
        "<html><head><meta property='og:url' content='https://dl.getchu.com/' /></head><body></body></html>",
        "parse_error",
      ],
    ] as const) {
      const crawler = new DlGetchuCrawler(withGateway(new FixtureNetworkClient(new Map([[detailUrl, fixture]]))));
      const { result } = await crawler.crawl({ number: "GETCHU-4040000", site, options: { detailUrl } });
      expect(result).toMatchObject({ success: false, reason });
    }
  });
});

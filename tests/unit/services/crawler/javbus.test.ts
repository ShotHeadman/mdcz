import { JavbusCrawler } from "@mdcz/runtime/crawler/sites/javbus";
import { SiteError } from "@mdcz/runtime/network";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";

import { FixtureNetworkClient, withGateway } from "./fixtures";

describe("JavbusCrawler", () => {
  it("requests details first, then searches censored and uncensored listings, matching exact number variants", async () => {
    const cases = [
      {
        number: "ABP-123",
        searchUrl: "https://www.javbus.com/search/ABP-123",
        detailUrl: "https://www.javbus.com/ABP-123",
        searchHtml: `
          <html><body>
            <a class="movie-box" href="https://www.javbus.com/SSIS-999"></a>
            <a class="movie-box" href="https://www.javbus.com/ABP-123"></a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h3>ABP-123 The Title</h3>
            <div class="info">
              <p><span class="header">識別碼:</span> <span>ABP-123</span></p>
              <p><span class="header">發行日期:</span> <span>2020-01-02</span></p>
              <p><span class="header">長度:</span> <span>120 分鐘</span></p>
            </div>
            <div class="star-name"><a>Actor A</a></div>
            <div class="star-name"><a>Actor B</a></div>
            <span class="genre"><label><a href="/genre/abc">Genre A</a></label></span>
            <span class="genre"><label><a href="/genre/def">Genre B</a></label></span>
            <a class="bigImage" href="https://www.javbus.com/pics/cover/abc_b.jpg">cover</a>
            <a href="/studio/studio1">StudioName</a>
            <a href="/label/label1">PublisherName</a>
            <a href="/director/director1">DirectorName</a>
            <a href="/series/series1">SeriesName</a>
            <div id="sample-waterfall">
              <a href="/pics/sample1.jpg">1</a>
              <a href="https://www.javbus.com/pics/sample2.jpg">2</a>
            </div>
          </body></html>
        `,
        assert: (data: Awaited<ReturnType<JavbusCrawler["crawl"]>>) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.website).toBe(Website.JAVBUS);
          expect(data.result.data.number).toBe("ABP-123");
          expect(data.result.data.title).toBe("The Title");
          expect(data.result.data.actors).toEqual(["Actor A", "Actor B"]);
          expect(data.result.data.genres).toEqual(["Genre A", "Genre B"]);
          expect(data.result.data.release_date).toBe("2020-01-02");
          expect(data.result.data.thumb_url).toBe("https://www.javbus.com/pics/cover/abc_b.jpg");
          expect(data.result.data.poster_url).toBeUndefined();
          expect(data.result.data.studio).toBe("StudioName");
          expect(data.result.data.publisher).toBe("PublisherName");
          expect(data.result.data.director).toBe("DirectorName");
          expect(data.result.data.series).toBe("SeriesName");
          expect(data.result.data.scene_images).toEqual([
            "https://www.javbus.com/pics/sample1.jpg",
            "https://www.javbus.com/pics/sample2.jpg",
          ]);
        },
      },
      {
        number: "ABP-075",
        searchUrl: "https://www.javbus.com/search/ABP-075",
        detailUrl: "https://www.javbus.com/ABP_075",
        searchHtml: `
          <html><body>
            <a class="movie-box" href="https://www.javbus.com/ABP_075"></a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h3>ABP-075 Title With Underscore URL</h3>
            <div class="info">
              <p><span class="header">識別碼:</span> <span>ABP-075</span></p>
            </div>
          </body></html>
        `,
        assert: (data: Awaited<ReturnType<JavbusCrawler["crawl"]>>) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.number).toBe("ABP-075");
          expect(data.result.data.title).toBe("Title With Underscore URL");
        },
      },
      {
        number: "091026-1276",
        directUrl: "https://www.javbus.com/091026_1276",
        searchUrl: "https://www.javbus.com/search/091026_1276",
        detailUrl: "https://www.javbus.com/091026_1276",
        searchHtml: "",
        detailHtml: `
          <html><body>
            <h3>091026_1276 Muramura Title</h3>
            <p><span class="header">識別碼:</span> <span>091026_1276</span></p>
          </body></html>
        `,
        assert: (data: Awaited<ReturnType<JavbusCrawler["crawl"]>>) => {
          expect(data.result).toMatchObject({
            success: true,
            data: { number: "091026_1276", title: "Muramura Title" },
          });
        },
      },
      {
        number: "RED-123",
        searchUrl: "https://www.javbus.com/search/RED-123",
        detailUrl: "https://www.javbus.com/RED_123",
        searchHtml: new SiteError("not_found", "HTTP 404"),
        extraFixtures: [
          [
            "https://www.javbus.com/uncensored/search/RED-123",
            '<html><body><a class="movie-box" href="https://www.javbus.com/RED_123"></a></body></html>',
          ],
        ] as [string, string][],
        requests: [
          "https://www.javbus.com/RED-123",
          "https://www.javbus.com/search/RED-123",
          "https://www.javbus.com/uncensored/search/RED-123",
          "https://www.javbus.com/RED_123",
        ],
        detailHtml: `
          <html><body>
            <h3>RED-123 Uncensored Title</h3>
            <p><span class="header">識別碼:</span> <span>RED-123</span></p>
          </body></html>
        `,
        assert: (data: Awaited<ReturnType<JavbusCrawler["crawl"]>>) => {
          expect(data.result).toMatchObject({ success: true, data: { number: "RED-123", title: "Uncensored Title" } });
        },
      },
      {
        number: "MIRR-002",
        baseUrl: "https://javbus-mirror.example",
        searchUrl: "https://javbus-mirror.example/search/MIRR-002",
        detailUrl: "https://javbus-mirror.example/MIRR-002",
        searchHtml: `
          <html><body>
            <a class="movie-box" href="/MIRR-002"></a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h3>MIRR-002 Mirror Title</h3>
            <p><span class="header">ID:</span> MIRR-002</p>
            <a class="bigImage" href="/pics/cover/mirror_b.jpg">cover</a>
          </body></html>
        `,
        assert: (data: Awaited<ReturnType<JavbusCrawler["crawl"]>>) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.thumb_url).toBe("https://javbus-mirror.example/pics/cover/mirror_b.jpg");
        },
      },
    ];

    for (const {
      number,
      directUrl: caseDirectUrl,
      searchUrl,
      detailUrl,
      searchHtml,
      detailHtml,
      baseUrl,
      extraFixtures,
      requests,
      assert,
    } of cases) {
      const directUrl = caseDirectUrl ?? `${baseUrl ?? "https://www.javbus.com"}/${number}`;
      const fixtures = new Map<string, unknown>([
        [directUrl, new SiteError("not_found", "HTTP 404")],
        [searchUrl, searchHtml],
        [detailUrl, detailHtml],
        ...(extraFixtures ?? []),
      ]);
      const network = new FixtureNetworkClient(fixtures);
      const crawler = new JavbusCrawler(withGateway(network));

      const response = await crawler.crawl({
        number,
        site: Website.JAVBUS,
        options: { baseUrl },
      });

      expect(response.result.success).toBe(true);
      assert(response as Awaited<ReturnType<JavbusCrawler["crawl"]>>);
      expect(network.requests.map((request) => request.url)).toEqual(
        requests ?? (directUrl === detailUrl ? [directUrl] : [directUrl, searchUrl, detailUrl]),
      );
    }
  });

  it("returns an explicit error when Javbus serves the age verification page", async () => {
    const number = "ABP-075";
    const searchUrl = "https://www.javbus.com/ABP-075";

    const searchHtml = `
      <html>
        <head><title>Age Verification JavBus - JavBus</title></head>
        <body>
          <div id="ageVerify"></div>
          <h4 class="modal-title">你是否已經成年?</h4>
        </body>
      </html>
    `;

    const fixtures = new Map<string, string>([[searchUrl, searchHtml]]);
    const crawler = new JavbusCrawler(withGateway(new FixtureNetworkClient(fixtures)));

    const response = await crawler.crawl({
      number,
      site: Website.JAVBUS,
    });

    expect(response.result.success).toBe(false);
    if (response.result.success) {
      throw new Error("expected failure");
    }

    expect(response.result.error).toContain("age/region verification");
    expect(response.result.error).toContain("forum registration does not resolve this");
    expect(response.result.reason).toBe("login_wall");
    for (const actual of ["ABP-0750", "ABP-076", ""]) {
      const network = new FixtureNetworkClient(
        new Map([[searchUrl, `<h3>Other title</h3><p><span class="header">ID:</span>${actual}</p>`]]),
      );
      const result = await new JavbusCrawler(withGateway(network)).crawl({ number, site: Website.JAVBUS });
      expect(result.result).toMatchObject({ success: false, reason: "not_found" });
      expect(network.requests).toHaveLength(1);
    }
  });
});

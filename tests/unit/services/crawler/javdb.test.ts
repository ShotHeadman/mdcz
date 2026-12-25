import { JavdbCrawler } from "@mdcz/runtime/crawler/sites/javdb";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";

import { FixtureNetworkClient, withGateway } from "./fixtures";

describe("JavdbCrawler", () => {
  it("picks the search result with the same number, parses detail pages, and explains sign-in redirects", async () => {
    const cases = [
      {
        number: "SSIS-243",
        searchUrl: "https://javdb.com/search?q=SSIS-243",
        detailUrl: "https://javdb.com/v/abcd1",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/abcd1">
              <div class="video-title"><strong>SSIS-243</strong> Something</div>
              <div class="meta">meta text</div>
            </a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h2 class="title is-4">
              <strong class="current-title">The JavDB Title</strong>
              <span class="origin-title">Original</span>
            </h2>
            <a class="button is-white copy-to-clipboard" data-clipboard-text="SSIS-243">copy</a>
            <div class="panel-block"><strong>類別:</strong><span><a>TagA</a><a>TagB</a></span></div>
            <div class="panel-block"><strong>片商:</strong><span><a>MakerA</a></span></div>
            <div class="panel-block"><strong>發行:</strong><span><a>PublisherA</a></span></div>
            <div class="panel-block"><strong>系列:</strong><span><a>SeriesA</a></span></div>
            <div class="panel-block"><strong>導演:</strong><span><a>DirectorA</a></span></div>
            <div class="panel-block"><strong>日期:</strong><span>2021/02/03</span></div>
            <div class="panel-block"><strong>時長:</strong><span>135 minute(s)</span></div>
            <div class="panel-block"><strong>評分:</strong><span>4.67分, 由120人評價</span></div>
            <div class="panel-block">
              <strong>演員:</strong>
              <span class="value">
                <a class="actor-female" href="/actors/1">Actor1</a>, <a class="actor-female" href="/actors/2">Actor2</a>
              </span>
            </div>
            <img class="video-cover" src="/covers/cover1.jpg" />
            <video id="preview-video"><source src="//cdn.example.com/trailer.mp4" /></video>
            <div class="tile-images preview-images">
              <a class="tile-item" href="/images/1.jpg">1</a>
              <a class="tile-item" href="https://javdb.com/images/2.jpg">2</a>
            </div>
          </body></html>
        `,
        cookies: "javdb=cookie",
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.website).toBe(Website.JAVDB);
          expect(data.result.data.number).toBe("SSIS-243");
          expect(data.result.data.title).toBe("The JavDB Title");
          expect(data.result.data.rating).toBe(4.67);
          expect(data.result.data.actors).toEqual(["Actor1", "Actor2"]);
          expect(data.result.data.genres).toEqual(["TagA", "TagB"]);
          expect(data.result.data.studio).toBe("MakerA");
          expect(data.result.data.publisher).toBe("PublisherA");
          expect(data.result.data.series).toBe("SeriesA");
          expect(data.result.data.director).toBe("DirectorA");
          expect(data.result.data.release_date).toBe("2021-02-03");
          expect(data.result.data.thumb_url).toBe("https://javdb.com/covers/cover1.jpg");
          expect(data.result.data.poster_url).toBeUndefined();
          expect(data.result.data.trailer_url).toBe("https://cdn.example.com/trailer.mp4");
          expect(data.result.data.scene_images).toEqual([
            "https://javdb.com/images/1.jpg",
            "https://javdb.com/images/2.jpg",
          ]);
        },
      },
      {
        number: "ABF-075",
        searchUrl: "https://javdb.com/search?q=ABF-075",
        detailUrl: "https://javdb.com/v/ner5DV",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/ner5DV">
              <div class="video-title"><strong>ABF-075</strong></div>
              <div class="meta">2024-02-08</div>
            </a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h2 class="title is-4">
              <strong class="current-title">ABF-075 Title</strong>
            </h2>
            <a class="button is-white copy-to-clipboard" data-clipboard-text="ABF-075">copy</a>
            <div class="panel-block">
              <strong>演員:</strong>
              <span class="value">
                <a class="actor-female" href="/actors/c">瀧本雫葉</a>, <a href="/actors/a">吉村卓</a>, <a href="/actors/b">貞松大輔</a>
              </span>
            </div>
          </body></html>
        `,
        cookies: undefined,
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.actors).toEqual(["瀧本雫葉"]);
        },
      },
      {
        number: "PACO-091026_001",
        searchUrl: "https://javdb.com/search?q=091026_001",
        detailUrl: "https://javdb.com/v/paco1",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/carib1"><div class="video-title"><strong>091026-001</strong> Caribbeancom</div></a>
            <a class="box" href="/v/paco1"><div class="video-title"><strong>091026_001</strong> Pacopacomama</div></a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h2 class="title is-4"><strong class="current-title">Pacopacomama Title</strong></h2>
            <a class="button is-white copy-to-clipboard" data-clipboard-text="091026_001">copy</a>
          </body></html>
        `,
        cookies: "javdb=cookie",
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.number).toBe("PACO-091026_001");
          expect(data.result.data.title).toBe("Pacopacomama Title");
        },
      },
      {
        number: "MIDE-999",
        searchUrl: "https://javdb.com/search?q=MIDE-999",
        detailUrl: "https://javdb.com/v/fallback1",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/fallback1">
              <div class="video-title"><strong>MIDE-999</strong></div>
              <div class="meta">2024-03-01</div>
            </a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h2 class="title is-4">
              <strong class="current-title">MIDE-999 Title</strong>
              <a class="button is-white copy-to-clipboard" data-clipboard-text="MIDE-999"></a>
            </h2>
            <div class="panel-block">
              <strong>演員:</strong>
              <span class="value">
                <a href="/actors/a">Actor A</a>
                <a href="/actors/b">Actor B</a>
              </span>
            </div>
            <div class="panel-block">
              <strong>類別:</strong>
              <span class="value">
                <a href="/tags/a">Tag A</a>
                <a href="/tags/b">Tag B</a>
              </span>
            </div>
          </body></html>
        `,
        cookies: undefined,
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.actors).toEqual(["Actor A", "Actor B"]);
          expect(data.result.data.genres).toEqual(["Tag A", "Tag B"]);
        },
      },
      {
        number: "MIRR-001",
        baseUrl: "https://javdb571.com",
        searchUrl: "https://javdb571.com/search?q=MIRR-001",
        detailUrl: "https://javdb571.com/v/mirror1",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/mirror1">
              <div class="video-title"><strong>MIRR-001</strong></div>
            </a>
          </body></html>
        `,
        detailHtml: `
          <html><body>
            <h2 class="title is-4"><strong class="current-title">Mirror Title</strong></h2>
            <a class="button is-white copy-to-clipboard" data-clipboard-text="MIRR-001"></a>
            <img class="video-cover" src="/covers/mirror.jpg" />
          </body></html>
        `,
        cookies: undefined,
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          if (!data.result.success) {
            throw new Error("expected success");
          }
          expect(data.result.data.thumb_url).toBe("https://javdb571.com/covers/mirror.jpg");
        },
      },
      {
        number: "HEYZO-3806",
        searchUrl: "https://javdb.com/search?q=HEYZO-3806",
        detailUrl: "https://javdb.com/v/6dWKWQ",
        searchHtml: `
          <html><body>
            <a class="box" href="/v/6dWKWQ"><div class="video-title"><strong>HEYZO-3806</strong></div></a>
          </body></html>
        `,
        detailHtml: `
          <html><head><title> Sign in | JavDB </title></head><body>
            <div data-auth-page-value="true"><form action="/auth/signin" method="post"><input name="email" /></form></div>
          </body></html>
        `,
        cookies: undefined,
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          expect(data.result).toMatchObject({ success: false, reason: "login_wall" });
        },
      },
      {
        number: "SNOS-461",
        searchUrl: "https://javdb.com/search?q=SNOS-461",
        searchHtml: `
          <html><head><title> Sign in | JavDB </title></head><body>
            <div data-auth-page-value="true"><form action="/auth/signin" method="post"><input name="email" /></form></div>
          </body></html>
        `,
        cookies: undefined,
        assert: (data: ReturnType<JavdbCrawler["crawl"]> extends Promise<infer T> ? T : never) => {
          expect(data.result).toMatchObject({ success: false, reason: "rate_limited" });
        },
      },
    ];

    for (const { number, searchUrl, detailUrl, searchHtml, detailHtml, cookies, baseUrl, assert } of cases) {
      const fixtures = new Map<string, string>([
        [searchUrl, searchHtml],
        ...(detailUrl ? [[detailUrl, detailHtml] as const] : []),
      ]);
      const networkClient = new FixtureNetworkClient(fixtures);
      const crawler = new JavdbCrawler(withGateway(networkClient));

      const response = await crawler.crawl({
        number,
        site: Website.JAVDB,
        options: { cookies, baseUrl },
      });

      expect(networkClient.requests.map(({ headers }) => headers.get("accept-language"))).toEqual(
        [...fixtures.keys()].map(() => "zh-TW,zh;q=0.9"),
      );
      assert(response as Awaited<ReturnType<JavdbCrawler["crawl"]>>);
    }
  });
});

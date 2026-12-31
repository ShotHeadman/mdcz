import { Jav321Crawler } from "@mdcz/runtime/crawler/sites/jav321";
import type { NetworkClient } from "@mdcz/runtime/network";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";

import { withGateway } from "./fixtures";

const createNetworkClient = (searchHtml: string, detailHtmlByUrl: Map<string, string> = new Map()) =>
  ({
    async postText(url: string): Promise<string> {
      if (url !== "https://www.jav321.com/search") {
        throw new Error(`Unexpected POST URL ${url}`);
      }

      return searchHtml;
    },

    async getText(url: string): Promise<string> {
      const fixture = detailHtmlByUrl.get(url);
      if (!fixture) {
        throw new Error(`Unexpected GET URL ${url}`);
      }

      return fixture;
    },
  }) as unknown as NetworkClient;

const detailPage = ({
  id,
  title,
  fields,
  portrait,
  snapshots = [],
  plot = "",
}: {
  id: string;
  title: string;
  fields: string;
  portrait: string;
  snapshots?: string[];
  plot?: string;
}) => `
  <html lang="ja"><head><link rel="canonical" href="https://www.jav321.com/video/${id}"></head><body>
    <div class="panel panel-info">
      <div class="panel-heading"><h1 class="h3">${title} <small>${id} performer</small></h1></div>
      <div class="panel-body">
        <div class="row">
          <div class="col-md-3"><div class="img-box"><img class="img-responsive" src="${portrait}"></div></div>
          <div class="col-md-9">${fields}</div>
        </div>
        <div class="row"><div class="col-md-12"><video></video><script>$("#sample").show();</script></div></div>
        <div class="row"><div class="col-md-12">${plot}</div></div>
      </div>
    </div>
    ${snapshots
      .map(
        (url, index) =>
          `<p><a href="/snapshot/${id}/1/${index}"><div class="img-box"><img class="img-responsive" src="${url}"></div></a></p>`,
      )
      .join("")}
    <div class="panel-body"><div class="row"><div class="col-md-12">Another movie of the series</div></div></div>
  </body></html>`;

describe("Jav321Crawler", () => {
  it("parses detail pages reached directly or through search results", async () => {
    const cases = [
      {
        number: "ABF-075",
        searchHtml: detailPage({
          id: "abf-075",
          title: "ABF title",
          fields: `
            <b>出演者</b>: 瀧本雫葉 &nbsp; 瀧本雫葉 &nbsp; 八掛 うみ &nbsp; <br>
            <b>メーカー</b>: <a href="/company/prestige/1">プレステージ</a><br>
            <b>品番</b>: abf-075<br><b>平均評価</b>: 6<br>`,
          portrait: "https://www.jav321.com/images/prestige/abf/075/pb_p_abf-075.jpg",
          snapshots: [
            "https://www.jav321.com/images/prestige/abf/075/pb_e_abf-075.jpg",
            "https://www.jav321.com//images/prestige/abf/075/cap_e_0_abf-075.jpg",
          ],
        }),
        expected: {
          title: "ABF title",
          number: "ABF-075",
          actors: ["瀧本雫葉", "八掛 うみ"],
          rating: undefined,
          plot: undefined,
          thumb_url: "https://www.jav321.com/images/prestige/abf/075/pb_e_abf-075.jpg",
          scene_images: ["https://www.jav321.com/images/prestige/abf/075/cap_e_0_abf-075.jpg"],
        },
      },
      {
        number: "EBWH-241",
        searchHtml: `<a href="/video/ssis99999">wrong</a><a href="/video/ebwh00241">detail</a>`,
        detailHtmlByUrl: new Map([
          [
            "https://www.jav321.com/video/ebwh00241",
            detailPage({
              id: "ebwh00241",
              title: "EBWH title",
              fields: `
                <b>出演者</b>: <a href="/star/1104926/1">千咲ちな</a> &nbsp; <br>
                <b>品番</b>: ebwh-241<br><b>配信開始日</b>: 2024-01-01<br><b>平均評価</b>: 4<br>`,
              portrait: "https://pics.dmm.co.jp/digital/video/ebwh00241/ebwh00241ps.jpg",
              plot: `First line.<br>
                Second line.<br><a href="https://www.dmm.co.jp/event/">Campaign</a>
                <p class="mg-t6 tx10">Delivery note</p><h2>Feature</h2><ul><li>Sale</li></ul>`,
            }),
          ],
        ]),
        expected: {
          number: "EBWH-241",
          actors: ["千咲ちな"],
          release_date: "2024-01-01",
          rating: 4,
          plot: "First line.\nSecond line.",
          thumb_url: "https://pics.dmm.co.jp/digital/video/ebwh00241/ebwh00241pl.jpg",
          scene_images: [],
        },
      },
      {
        number: "3DSVR-2055",
        searchHtml: detailPage({
          id: "13dsvr02055",
          title: "VR title",
          fields: "<b>品番</b>: dsvr-2055<br>",
          portrait: "https://pics.dmm.co.jp/digital/video/13dsvr02055/13dsvr02055ps.jpg",
        }),
        expected: { number: "3DSVR-2055" },
      },
    ];

    for (const { number, searchHtml, detailHtmlByUrl, expected } of cases) {
      const crawler = new Jav321Crawler(withGateway(createNetworkClient(searchHtml, detailHtmlByUrl)));

      const response = await crawler.crawl({ number, site: Website.JAV321 });

      expect(response.result).toMatchObject({ success: true, data: expected });
    }
  });
});

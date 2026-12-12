import { Fc2CmaDbCrawler } from "@mdcz/runtime/crawler/sites/fc2cmadb";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";
import { FixtureNetworkClient, withGateway } from "./fixtures";

const site = Website.FC2CMADB;
const detailUrl = "https://fc2cmadb.com/articles/4663355";
const page = (article: object) =>
  `<script data-page="app" type="application/json">${JSON.stringify({ props: { article } })}</script>`;

describe("Fc2CmaDbCrawler", () => {
  it("reads the FC2 video number and metadata from a single article request", async () => {
    const cover = "https://contents-thumbnail2.fc2.com/w276/cover.jpg";
    const html = page({
      id: 653520,
      video_id: 4663355,
      title: "  Sample   title ",
      writer: { name: "Seller" },
      tags: [{ name: "Tag" }, { name: " Tag " }, { name: "Second" }],
      release_date: "2025-04-03",
      duration: "51:20",
      image_url: cover,
    });
    const client = new FixtureNetworkClient(new Map([[detailUrl, html]]));
    const crawler = new Fc2CmaDbCrawler(withGateway(client));
    const { result } = await crawler.crawl({ number: "FC2-PPV-4663355", site });

    expect(client.requests.map(({ url }) => url)).toEqual([detailUrl]);
    expect(result).toMatchObject({
      success: true,
      data: {
        website: site,
        number: "FC2-4663355",
        title: "Sample title",
        studio: "Seller",
        publisher: "Seller",
        genres: ["Tag", "Second"],
        release_date: "2025-04-03",
        durationSeconds: 3080,
        thumb_url: cover,
        poster_url: cover,
      },
    });
  });

  it("rejects mismatched manual articles and distinguishes malformed page data", async () => {
    for (const [html, reason] of [
      [page({ id: 4663355, video_id: 1234567, title: "Other title" }), "not_found"],
      [page({ id: 4663355, title: "Missing video number" }), "parse_error"],
      ['<script data-page="app" type="application/json">{</script>', "parse_error"],
    ]) {
      const crawler = new Fc2CmaDbCrawler(withGateway(new FixtureNetworkClient(new Map([[detailUrl, html]]))));
      const { result } = await crawler.crawl({ number: "FC2-4663355", site, options: { detailUrl } });
      expect(result).toMatchObject({ success: false, reason });
    }
  });
});

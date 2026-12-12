import { MinnanoActorSource } from "@mdcz/runtime/actorSource";
import type { NetworkClient } from "@mdcz/runtime/network";
import { describe, expect, it, vi } from "vitest";

const search = (name: string) =>
  `https://www.minnano-av.com/search_result.php?search_scope=actress&search_word=${encodeURIComponent(name)}`;

const profile = (heading: string, aliases: string[]) => `
  <div class="act-profile"><table>
    <tr><td><h2>${heading}</h2></td></tr>
    ${aliases.map((alias) => `<tr><td><span>別名</span><p>${alias}</p></td></tr>`).join("")}
    <tr><td><span>生年月日</span><p>1997年04月06日（現在 <a href="actress_list.php?birthday=1997-04-06">29歳</a>）</p></td></tr>
  </table></div>`;

const list = (rows: [name: string, page: string][]) => `
  <table>${rows
    .map(([name, page]) => `<tr><td class="details"><h2 class="ttl"><a href="${page}">${name}</a></h2></td></tr>`)
    .join("")}</table>`;

const ARINA = profile("橋本ありな （はしもとありな / Hashimoto Arina）", ["新ありな （あらたありな / Arata Arina）"]);

describe("MinnanoActorSource", () => {
  it("lists every name of the one actress a search finds, and none when the name is unknown or shared", async () => {
    const cases = [
      {
        query: "凪ひかる",
        pages: {
          [search("凪ひかる")]: profile("凪ひかる （なぎひかる / Nagi Hikaru）", [
            "有栖花あか （あすかあか / Asuka Aka）",
            "汐世 （しおせ / Shiose）",
          ]),
        },
        profile: { name: "凪ひかる", aliases: ["有栖花あか", "汐世"] },
      },
      {
        query: "新ありな",
        pages: {
          [search("新ありな")]: list([
            ["新ありさ", "actress1.html"],
            ["新ありな", "actress698091.html"],
            ["橋本ありな", "actress698091.html"],
          ]),
          "https://www.minnano-av.com/actress698091.html": ARINA,
        },
        profile: { name: "橋本ありな", aliases: ["新ありな"] },
      },
      {
        query: "青山れな",
        pages: {
          [search("青山れな")]: list([
            ["青山れな", "actress1.html"],
            ["青山れな", "actress2.html"],
          ]),
        },
        profile: undefined,
      },
      { query: "凪光", pages: { [search("凪光")]: list([]) }, profile: undefined },
    ];

    for (const { query, pages, profile: expected } of cases) {
      const networkClient = {
        setDomainLimit: vi.fn(),
        getText: vi.fn(async (url: string) => (pages as Record<string, string>)[url] ?? ""),
      };
      const source = new MinnanoActorSource({ networkClient: networkClient as unknown as NetworkClient });

      const result = await source.lookup({} as never, { name: query });

      expect(result, query).toEqual({ source: "minnano", success: true, profile: expected, warnings: [] });
      expect(networkClient.getText.mock.calls.map(([url]) => url)).toEqual(Object.keys(pages));
    }
  });
});

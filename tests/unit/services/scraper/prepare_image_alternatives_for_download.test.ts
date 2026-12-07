import { prepareImageAlternativesForDownload } from "@mdcz/runtime/scrape";
import { describe, expect, it } from "vitest";

describe("prepareImageAlternativesForDownload", () => {
  it.each([
    {
      name: "mirrors DMM URLs reported by sites that lost the cover to a non-DMM winner",
      thumbUrl: "https://c0.jdbstatic.com/covers/ab/AbCd.jpg",
      alternatives: [
        "https://www.javbus.com/pics/cover/abcd_b.jpg",
        "https://pics.dmm.co.jp/digital/video/abf00125/abf00125pl.jpg",
        "http://pics.dmm.co.jp/mono/movie/adult/118abf125/118abf125pl.jpg",
      ],
      expected: [
        "https://www.javbus.com/pics/cover/abcd_b.jpg",
        "https://pics.dmm.co.jp/digital/video/abf00125/abf00125pl.jpg",
        "https://awsimgsrc.dmm.co.jp/pics_dig/digital/video/abf00125/abf00125pl.jpg",
        "http://pics.dmm.co.jp/mono/movie/adult/118abf125/118abf125pl.jpg",
        "https://awsimgsrc.dmm.co.jp/pics_dig/mono/movie/118abf125/118abf125pl.jpg",
        "https://awsimgsrc.dmm.co.jp/pics_dig/digital/video/abf00125/abf00125pl.jpg",
        "https://awsimgsrc.dmm.co.jp/pics_dig/digital/video/abf125/abf125pl.jpg",
      ],
    },
    {
      name: "adds nothing to a URL that is already the digital mirror",
      thumbUrl: "https://awsimgsrc.dmm.co.jp/pics_dig/digital/video/abf00125/abf00125pl.jpg",
      alternatives: ["https://pics.dmm.co.jp/digital/video/abf00125/abf00125pl.jpg"],
      expected: [
        "https://pics.dmm.co.jp/digital/video/abf00125/abf00125pl.jpg",
        "https://awsimgsrc.dmm.co.jp/pics_dig/digital/video/abf00125/abf00125pl.jpg",
      ],
    },
    {
      name: "leaves non-DMM URLs untouched",
      thumbUrl: "https://image.mgstage.com/images/prestige/abf/125/pl_abf-125.jpg",
      alternatives: ["https://cdn.example.com/abf125pl.jpg"],
      expected: ["https://cdn.example.com/abf125pl.jpg"],
    },
  ])("$name", ({ thumbUrl, alternatives, expected }) => {
    const result = prepareImageAlternativesForDownload(
      { number: "ABF-125", thumb_url: thumbUrl, poster_url: undefined },
      { thumb_url: alternatives },
    );

    expect(result.thumb_url).toEqual(expected);
    expect(result.poster_url).toEqual([]);
  });
});

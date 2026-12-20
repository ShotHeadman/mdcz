import {
  acceptAiNumber,
  expandScrapeRetryItems,
  extractNumber,
  parseFileInfo,
  withPartFromRun,
} from "@mdcz/runtime/scrape/utils/number";
import { describe, expect, it } from "vitest";

describe("acceptAiNumber", () => {
  it.each([
    { name: "www.98T.la@MEYD-911-U", missed: "WWW-98T", answer: "MEYD-911", expected: "MEYD-911" },
    { name: "hd1080-mide00123hhb", missed: "HD-1080", answer: "MIDE-123", expected: "MIDE-123" },
    { name: "www.98T.la@FC2-PPV-1234567", missed: "WWW-98T", answer: "FC2-PPV-1234567", expected: "FC2-1234567" },
    { name: "ＭＥＹＤ－９１１ 新作", missed: "X-1", answer: "meyd-911", expected: "MEYD-911" },
    { name: "三上悠亜 新作 4K60fps", missed: "X-1", answer: "SSIS-123", expected: undefined },
    { name: "www.98T.la@ABP-1234", missed: "WWW-98T", answer: "ABP-123", expected: undefined },
    { name: "www.98T.la@MEYD-911", missed: "WWW-98T", answer: "www.98T", expected: undefined },
    { name: "www.98T.la@MEYD-911", missed: "WWW-98T", answer: "未找到", expected: undefined },
  ])("reads $answer from $name as $expected", ({ name, missed, answer, expected }) => {
    expect(acceptAiNumber(name, missed, answer)).toBe(expected);
  });
});

describe("extractNumber", () => {
  it("preserves explicit hyphenated catalog codes before bare part stripping", () => {
    const cases = [
      { input: "MFC-2001", expected: "MFC-2001" },
      { input: "AFC-2001", expected: "AFC-2001" },
      { input: "S2MBD-047", expected: "S2MBD-047" },
      { input: "H0930-gol205", expected: "H0930-GOL205" },
      { input: "h0930_gol205", expected: "H0930-GOL205" },
      { input: "h0930 gol205", expected: "H0930-GOL205" },
      { input: "H4610-ori696", expected: "H4610-ORI696" },
      { input: "h4610_ori641", expected: "H4610-ORI641" },
      { input: "h4610 ori641", expected: "H4610-ORI641" },
      { input: "1pondo-100524_001", expected: "1PON-100524_001" },
      { input: "1PON-100524_001-C-CD2", expected: "1PON-100524_001" },
      { input: "10musume-100524_01", expected: "10MU-100524_01" },
      { input: "caribbeancom-100524-001", expected: "CARIB-100524-001" },
      { input: "carib-100524_001", expected: "CARIB-100524-001" },
      { input: "100524_001-1pon", expected: "1PON-100524_001" },
      { input: "100524_001", expected: "100524_001" },
      { input: "100524-001", expected: "100524-001" },
      { input: "paco 112426_100", expected: "PACO-112426_100" },
      { input: "pacopacomama-112426_100", expected: "PACO-112426_100" },
      { input: "112426_100-paco", expected: "PACO-112426_100" },
      { input: "caribpr 112426_001", expected: "CARIBPR-112426_001" },
      { input: "caribbeancompr-112426_001", expected: "CARIBPR-112426_001" },
      { input: "muramura 112126_1276", expected: "MURA-112126_1276" },
      { input: "muramura-112126_332", expected: "MURA-112126_332" },
      { input: "kin8tengoku-4278", expected: "KIN8-4278" },
      { input: "kin84278", expected: "KIN8-4278" },
      { input: "c0930-ki261027", expected: "C0930-KI261027" },
      { input: "c0930 hitozuma0051", expected: "C0930-HITOZUMA0051" },
      { input: "nyoshin n3424", expected: "NYOSHIN-N3424" },
      { input: "nyoshin-les001", expected: "NYOSHIN-LES001" },
      { input: "javcarib-100524-001", expected: "CARIB-100524-001" },
      { input: "100524_001-1ponHD", expected: "1PON-100524_001" },
      { input: "112426_100-pacoHD", expected: "PACO-112426_100" },
      { input: "112426_001-caribprHD", expected: "CARIBPR-112426_001" },
      { input: "112126_332-muramuraHD", expected: "MURA-112126_332" },
      { input: "SAMURA-112126_332", expected: "SAMURA-112126" },
      { input: "100524_001-Murakami", expected: "100524_001" },
      { input: "PACO-112426_1000-1PON-100524_001", expected: "1PON-100524_001" },
      { input: "XC0930-KI261027", expected: "XC-0930" },
      { input: "XNYOSHIN-N3424", expected: "N3424" },
      { input: "getchu-4040000", expected: "GETCHU-4040000" },
      { input: "getchu_123456", expected: "GETCHU-123456" },
      { input: "getchu4040000", expected: "GETCHU-4040000" },
      { input: "dlgetchu-4040000", expected: "GETCHU-4040000" },
      { input: "dl_getchu-4040000", expected: "GETCHU-4040000" },
      { input: "item4041234", expected: "GETCHU-4041234" },
      { input: "[DL.Getchu][Circle] Title (item4041234)", expected: "GETCHU-4041234" },
      { input: "[PNME-330][Getchu-4070490] title", expected: "GETCHU-4070490" },
      { input: "[SHC-094][Getchu-item4056783] title", expected: "GETCHU-4056783" },
      { input: "[getchu][Circle] SNSDE-044", expected: "SNSDE-044" },
      { input: "ITEM-123", expected: "ITEM-123" },
      { input: "[A2024_001A] getchu-4061009-C", expected: "GETCHU-4061009" },
      { input: "XGETCHU-4040000", expected: "XGETCHU-4040000" },
    ];

    for (const { input, expected } of cases) {
      expect(extractNumber(input)).toBe(expected);
    }
  });

  it("extracts canonical numbers after stripping naming suffixes", () => {
    const cases = [
      { input: "ABC-123-C-CD1", expected: "ABC-123" },
      { input: "100524-001-DISC-02", expected: "100524-001" },
      { input: "ABC-123-中文字幕", expected: "ABC-123" },
      { input: "MNGS-051ch", expected: "MNGS-051" },
      { input: "FC2-PPV-123456-U", expected: "FC2-123456" },
      { input: "FC-123456", expected: "FC2-123456" },
      { input: "FC2-123456-1", expected: "FC2-123456" },
      { input: "FC2-123456-4", expected: "FC2-123456" },
      { input: "FC2-123456-前番", expected: "FC2-123456" },
      { input: "IDBD-905-4", expected: "IDBD-905" },
      { input: "IDBD-905-A", expected: "IDBD-905" },
      { input: "IDBD-905-H", expected: "IDBD-905" },
      { input: "123-456", expected: "123-456" },
      { input: "[FHD] 300MIUM-688", expected: "300MIUM-688" },
      { input: "[SD] MIDV-123", expected: "MIDV-123" },
      { input: "FHD_MIDV-123", expected: "MIDV-123" },
      { input: "Tokyo-Hot-n1234", expected: "N1234" },
      { input: "Tokyo-Hot_n1234", expected: "N1234" },
      { input: "btbtt12.com@SSIS-888", expected: "SSIS-888" },
      { input: "javdb.com_MIDV-123", expected: "MIDV-123" },
      { input: "hhd800.com-ABP-456", expected: "ABP-456" },
      { input: "www.98t.la@MEYD-911-U", expected: "MEYD-911" },
      { input: "javdb.cc_MIDV-123", expected: "MIDV-123" },
      { input: "thz.me-ABP-456", expected: "ABP-456" },
      { input: "test.xyz@SSIS-888", expected: "SSIS-888" },
      { input: "bt.top-WANZ-123", expected: "WANZ-123" },
      { input: "vip.vip_WWVR-01", expected: "WWVR-01" },
      { input: "av.tv@FC2-1234567", expected: "FC2-1234567" },
      { input: "新作.1080P.24.05.01.100524_001", expected: "100524_001" },
      { input: "WANZ-123", expected: "WANZ-123" },
      { input: "WWVR-01", expected: "WWVR-01" },
      { input: "甘えたいカラダ 真田まこと", expected: "" },
      { input: "sample", expected: "" },
    ];

    for (const { input, expected } of cases) {
      expect(extractNumber(input)).toBe(expected);
    }
  });
});

describe("parseFileInfo", () => {
  it("applies ignored tokens and mapped numbers without changing the original file identity", () => {
    const filePath = "/tmp/[7SiS-001]+ ABF-252-CD2.mkv";

    expect(parseFileInfo(filePath).number).toBe("7SIS-001");
    expect(parseFileInfo(filePath, { filenameIgnoreTokens: ["[7sis-001]+"] })).toMatchObject({
      filePath,
      fileName: "[7SiS-001]+ ABF-252-CD2",
      number: "ABF-252",
      part: {
        number: 2,
        suffix: "-CD2",
      },
    });
    for (const [typed, number] of [
      ["pacopacomama-112426_100", "PACO-112426_100"],
      ["MURAMURA 112126_1276", "MURA-112126_1276"],
      ["KIN8TENGOKU-4278", "KIN8-4278"],
      ["KIN84278", "KIN8-4278"],
      ["Getchu-item4056783", "GETCHU-4056783"],
      ["item4041234", "GETCHU-4041234"],
      ["FC2-PPV 1234567", "FC2-1234567"],
      ["FC2PPV_1234567", "FC2-1234567"],
      ["abf-252", "ABF-252"],
    ]) {
      expect(parseFileInfo(filePath, { numberMappings: { "7sis": typed } }).number).toBe(number);
    }
  });

  it("recognizes configured marker words as whole words and reads the number and part without them", () => {
    const rules = {
      filenameSubtitleTokens: ["-sub"],
      filenameUmrTokens: ["LTX", "restored"],
      filenameLeakTokens: ["流出"],
      filenameUncensoredTokens: ["無碼"],
    };
    const cases = [
      { name: "ABC-123-ltx.mp4", expected: { number: "ABC-123", isSubtitled: false, filenameUncensoredChoice: "umr" } },
      {
        name: "ABC-123-CD1-Restored.mp4",
        expected: { number: "ABC-123", filenameUncensoredChoice: "umr", part: { number: 1, suffix: "-CD1" } },
      },
      { name: "ABC-123.sub.mp4", expected: { number: "ABC-123", subtitleTag: "中文字幕" } },
      { name: "ABC-123-流出.mp4", expected: { isUncensored: true, filenameUncensoredChoice: "leak" } },
      { name: "ABC-123 [無碼].mp4", expected: { isUncensored: true, filenameUncensoredChoice: "uncensored" } },
      { name: "ABC-123-U-LTX.mp4", expected: { filenameUncensoredChoice: "umr" } },
      { name: "ABC-123-LTXS.mp4", expected: { isUncensored: false, filenameUncensoredChoice: undefined } },
    ];

    for (const { name, expected } of cases) {
      expect(parseFileInfo(`/tmp/${name}`, rules), name).toMatchObject(expected);
    }
  });

  it("parses marked parts with their raw text and retries all parts of a movie together", () => {
    const subtitled = { isSubtitled: true, subtitleTag: "中文字幕" };
    for (const [name, expected] of [
      ["ABC-123-C-CD1.mkv", { number: "ABC-123", ...subtitled, part: { number: 1, suffix: "-CD1" } }],
      ["ABC-123-PART1.MP4", { extension: ".MP4", part: { number: 1, suffix: "-PART1" } }],
      ["ABC-123-CEN-DISC2.mp4", { number: "ABC-123", part: { number: 2, suffix: "-DISC2" } }],
      ["FC2-123456-前番.mp4", { number: "FC2-123456", part: { number: 1, suffix: "-前番" } }],
      ["FC2-123456-縦ver ①.mp4", { number: "FC2-123456", part: { number: 1, suffix: "-縦ver ①" } }],
      ["FC2-123456-③-中文字幕.mp4", { number: "FC2-123456", ...subtitled, part: { number: 3, suffix: "-③" } }],
      ["FC2-123456-标题①.mp4", { number: "FC2-123456", part: undefined }],
      ["ABC-123-2.mp4", { number: "ABC-123", part: undefined }],
    ] as const) {
      expect(parseFileInfo(`/tmp/${name}`), name).toMatchObject(expected);
    }

    expect(
      expandScrapeRetryItems(
        [
          { id: "a", rootId: "r", relativePath: "ABC-123-A.mp4" },
          { id: "b", rootId: "r", relativePath: "ABC-123-B.mp4" },
          { id: "c", rootId: "r", relativePath: "FC2-123456-①.mp4" },
          { id: "d", rootId: "r", relativePath: "FC2-123456-②.mp4" },
        ],
        ["a"],
      ),
    ).toEqual(["a", "b"]);
    expect(
      expandScrapeRetryItems(
        [
          { id: "a", rootId: "r", relativePath: "ABC-123-A.mp4" },
          { id: "b", rootId: "r", relativePath: "ABC-123-B.mp4" },
          { id: "c", rootId: "r", relativePath: "FC2-123456-①.mp4" },
          { id: "d", rootId: "r", relativePath: "FC2-123456-②.mp4" },
        ],
        ["c"],
      ),
    ).toEqual(["c", "d"]);
    expect(
      expandScrapeRetryItems(
        [
          { id: "cd1", rootId: "r", relativePath: "ABC-300-CD1.mp4", status: "failed" },
          { id: "cd2", rootId: "r", relativePath: "ABC-300-CD2.mp4", status: "success" },
        ],
        ["cd1"],
      ),
    ).toEqual(["cd1", "cd2"]);
    for (const manualUrl of [undefined, "https://example.test/movie"]) {
      const unnamed = [
        { id: "one", rootId: "r", relativePath: "clip.mp4", manualUrl },
        { id: "two", rootId: "r", relativePath: "other.mp4", manualUrl },
      ];
      expect(expandScrapeRetryItems(unnamed, ["one"], { filenameIgnoreTokens: ["clip", "other"] })).toEqual(["one"]);
    }
    const scoped = [
      { id: "one", rootId: "r", relativePath: "ABC-123-CD1.mp4", manualUrl: "one" },
      { id: "two", rootId: "r", relativePath: "ABC-123-CD2.mp4", manualUrl: "one" },
      { id: "url", rootId: "r", relativePath: "ABC-123-CD3.mp4", manualUrl: "two" },
      { id: "dir", rootId: "r", relativePath: "other/ABC-123-CD2.mp4", manualUrl: "one" },
      { id: "root", rootId: "other", relativePath: "ABC-123-CD2.mp4", manualUrl: "one" },
    ];
    expect(expandScrapeRetryItems(scoped, ["one"])).toEqual(["one", "two"]);
  });

  it("distinguishes uncensored and subtitle suffixes and keeps resolution metadata", () => {
    expect(parseFileInfo("/tmp/ABC-123-U-1080p.mp4")).toMatchObject({
      number: "ABC-123",
      isUncensored: true,
      isSubtitled: false,
      resolution: "1080P",
    });

    expect(parseFileInfo("/tmp/ABC-123 - 800p.mp4")).toMatchObject({ number: "ABC-123", resolution: "800P" });

    expect(parseFileInfo("/tmp/ABC-123-UC.mp4")).toMatchObject({
      number: "ABC-123",
      isUncensored: true,
      filenameUncensoredChoice: "uncensored",
      isSubtitled: true,
      subtitleTag: "中文字幕",
    });
  });

  it("classifies explicit cracked filename tokens without broad text matching", () => {
    for (const input of ["/tmp/ABC-123-C-U.mp4", "/tmp/ABC-123-UMR.mp4", "/tmp/ABC-123-破解.mp4"]) {
      expect(parseFileInfo(input)).toMatchObject({
        number: "ABC-123",
        isUncensored: true,
        filenameUncensoredChoice: "umr",
        isSubtitled: false,
        subtitleTag: undefined,
        part: undefined,
      });
    }

    expect(parseFileInfo("/tmp/ABC-123-破解版本.mp4")).toMatchObject({
      filenameUncensoredChoice: undefined,
    });

    expect(parseFileInfo("/tmp/ABC-123-U.mp4")).toMatchObject({
      filenameUncensoredChoice: "uncensored",
    });
  });

  it("recognizes expanded subtitle markers in filenames", () => {
    for (const input of [
      "/tmp/ABC-123-中文字幕.mp4",
      "/tmp/ABC-123_中文字幕.mkv",
      "/tmp/ABC-123中字.mp4",
      "/tmp/ABC-123-CHS.mp4",
    ]) {
      expect(parseFileInfo(input)).toMatchObject({
        number: "ABC-123",
        isSubtitled: true,
        subtitleTag: "中文字幕",
      });
    }

    expect(parseFileInfo("/tmp/MNGS-051ch.mp4")).toMatchObject({
      number: "MNGS-051",
      isSubtitled: true,
      subtitleTag: "中文字幕",
    });

    expect(parseFileInfo("/tmp/ABC-123-中文字幕.mp4")).toMatchObject({
      isUncensored: false,
    });

    for (const input of [
      "/tmp/ABC-123-中英字幕.mp4",
      "/tmp/ABC-123-繁中.mp4",
      "/tmp/ABC-123-CHT.mp4",
      "/tmp/ABC-123-SUB.mp4",
    ]) {
      expect(parseFileInfo(input)).toMatchObject({
        number: "ABC-123",
        isSubtitled: false,
        subtitleTag: undefined,
      });
    }
  });

  it("reads a bare number or letter as a part only where the folder holds the movie's whole run", () => {
    const partsOf = (names: string[]) => {
      const files = names.map((name) => parseFileInfo(`/tmp/${name}`));
      expect(new Set(files.map((file) => file.number)).size, names.join()).toBe(1);
      return files.map((file) =>
        withPartFromRun(
          file,
          files.map((video) => video.fileName),
        ),
      );
    };

    const tenSuffixes = Array.from({ length: 10 }, (_, index) => `-${index + 1}`);
    for (const [names, suffixes] of [
      [
        ["ABC-123_2.mkv", "ABC-123-1.mp4"],
        ["_2", "-1"],
      ],
      [
        ["SNOS123-1.mp4", "SNOS123-2.mp4"],
        ["-1", "-2"],
      ],
      [
        ["1pondo-100524_001-1.mp4", "1pondo-100524_001-2.mp4"],
        ["-1", "-2"],
      ],
      [
        ["FC2-123456-1-中文字幕.mp4", "FC2-123456-2-中文字幕.mp4"],
        ["-1", "-2"],
      ],
      [
        ["FC2-123456-1080p-1.mp4", "FC2-123456-1080p-2.mp4"],
        ["-1", "-2"],
      ],
      [tenSuffixes.map((suffix) => `IDBD-905${suffix}.mp4`), tenSuffixes],
    ]) {
      expect(
        partsOf(names).map((file) => file.part),
        names.join(),
      ).toEqual(suffixes.map((suffix) => ({ number: Number(suffix.slice(1)), suffix })));
    }
    expect(partsOf(["ABC-123-A.mp4", "ABC-123-b.mp4", "ABC-123-C.mp4"])).toMatchObject([
      { isSubtitled: false, part: { number: 1, suffix: "-A" } },
      { isSubtitled: false, part: { number: 2, suffix: "-b" } },
      { isSubtitled: false, subtitleTag: undefined, part: { number: 3, suffix: "-C" } },
    ]);

    for (const names of [
      ["ABC-123-1.mp4"],
      ["ABC-123-2.mp4", "ABC-123-2.mkv"],
      ["ABC-123.mp4", "ABC-123-2.mp4"],
      ["ABC-123-1.mp4", "ABC-123-3.mp4"],
      ["ABC-123-1.mp4", "ABC-123-B.mp4"],
      ["ABC-123-A.mp4", "ABC-123-C.mp4"],
      ["ABC-123-1.mp4", "ABC-123-2.mp4", "ABC-123-4K.mp4"],
      ["ABC-123-1080p-1.mp4", "ABC-123-4K-2.mp4"],
    ]) {
      expect(
        partsOf(names).map((file) => file.part),
        names.join(),
      ).toEqual(names.map(() => undefined));
    }
    expect(partsOf(["ABC-123-A.mp4", "ABC-123-C.mp4"])[1]).toMatchObject({
      isSubtitled: true,
      subtitleTag: "中文字幕",
    });
  });
});

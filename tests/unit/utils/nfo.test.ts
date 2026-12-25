import { buildMovieTags, parseNfoSnapshot } from "@mdcz/runtime/maintenance";
import { NfoGenerator, nfoIgnoreFieldsToEnabledFields } from "@mdcz/runtime/scrape";
import { defaultConfiguration } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";

describe("parseNfo", () => {
  it("refuses to write an MDCz NFO without an originating website", () => {
    expect(() =>
      new NfoGenerator().buildXml({
        title: "No Source",
        number: "ABC-000",
        actors: [],
        genres: [],
        scene_images: [],
      }),
    ).toThrow("NFO missing website");
  });

  it("reads poster, thumb, and fanart by aspect", () => {
    const xml = `
      <movie>
        <title>中文标题</title>
        <originaltitle>Original Title</originaltitle>
        <uniqueid type="${Website.JAVDB}">ABC-123</uniqueid>
        <thumb aspect="poster">poster.jpg</thumb>
        <thumb aspect="thumb">thumb.jpg</thumb>
        <fanart>
          <thumb>fanart.jpg</thumb>
        </fanart>
      </movie>
    `;

    const result = parseNfoSnapshot(xml).crawlerData;

    expect(result.title).toBe("Original Title");
    expect(result.title_zh).toBe("中文标题");
    expect(result.thumb_url).toBe("thumb.jpg");
    expect(result.poster_url).toBe("poster.jpg");
    expect(result.fanart_url).toBe("fanart.jpg");
    expect(result.scene_images).toEqual([]);
  });

  it("falls back to the first aspectless thumb", () => {
    const xml = `
      <movie>
        <title>Only Thumb</title>
        <uniqueid type="${Website.JAVBUS}">DEF-456</uniqueid>
        <thumb>https://example.com/thumb.jpg</thumb>
      </movie>
    `;

    const result = parseNfoSnapshot(xml).crawlerData;

    expect(result.thumb_url).toBe("https://example.com/thumb.jpg");
    expect(result.poster_url).toBeUndefined();
  });

  it("reads persisted remote asset source urls independently from local file paths", () => {
    const xml = `
      <movie>
        <title>Source Urls</title>
        <uniqueid type="${Website.DMM}">SRC-001</uniqueid>
        <thumb aspect="poster">poster.jpg</thumb>
        <thumb aspect="thumb">thumb.jpg</thumb>
        <fanart>
          <thumb>fanart.jpg</thumb>
        </fanart>
        <mdcz>
          <thumb_source_url>https://example.com/thumb-remote.jpg</thumb_source_url>
          <poster_source_url>https://example.com/poster-remote.jpg</poster_source_url>
          <fanart_source_url>https://example.com/fanart-remote.jpg</fanart_source_url>
          <trailer_source_url>https://example.com/trailer-remote.mp4</trailer_source_url>
          <scene_images>
            <image>https://example.com/scene-001.jpg</image>
            <image>https://example.com/scene-002.jpg</image>
          </scene_images>
        </mdcz>
        <trailer>trailer.mp4</trailer>
      </movie>
    `;

    const result = parseNfoSnapshot(xml).crawlerData;

    expect(result.thumb_url).toBe("thumb.jpg");
    expect(result.poster_url).toBe("poster.jpg");
    expect(result.fanart_url).toBe("fanart.jpg");
    expect(result.thumb_source_url).toBe("https://example.com/thumb-remote.jpg");
    expect(result.poster_source_url).toBe("https://example.com/poster-remote.jpg");
    expect(result.fanart_source_url).toBe("https://example.com/fanart-remote.jpg");
    expect(result.trailer_source_url).toBe("https://example.com/trailer-remote.mp4");
    expect(result.trailer_url).toBe("trailer.mp4");
    expect(result.scene_images).toEqual(["https://example.com/scene-001.jpg", "https://example.com/scene-002.jpg"]);
  });

  it("round-trips standard metadata while preserving the original and translated plot", () => {
    const xml = new NfoGenerator().buildXml(
      {
        title: "Sample",
        number: "ABC-123",
        actors: ["Actor A"],
        actor_profiles: [
          {
            name: "Actor A",
            photo_url: "https://img.example.com/actor-a.jpg",
          },
        ],
        content_type: "VR",
        publisher: "PRESTIGE",
        plot: "Original plot & details",
        plot_zh: "中文简介",
        genres: [],
        scene_images: [],
        website: Website.DMM,
      },
      {
        videoMeta: {
          durationSeconds: 5400,
          width: 1920,
          height: 1080,
          bitrate: 8_000_000,
        },
        buildTags: buildMovieTags,
      },
    );

    const parsed = parseNfoSnapshot(xml).crawlerData;
    expect(parsed.actor_profiles?.[0]).toMatchObject({
      name: "Actor A",
      photo_url: "https://img.example.com/actor-a.jpg",
    });
    expect(parsed.publisher).toBe("PRESTIGE");
    expect(parsed.content_type).toBe("VR");
    expect(parsed.durationSeconds).toBe(5400);
    expect(parsed.plot).toBe("Original plot & details");
    expect(parsed.plot_zh).toBe("中文简介");
  });

  it("uses outline as the plot fallback", () => {
    const xml = `
      <movie>
        <title>Only Outline</title>
        <uniqueid type="${Website.JAVDB}">ABC-999</uniqueid>
        <outline>概要内容</outline>
      </movie>
    `;

    const result = parseNfoSnapshot(xml).crawlerData;

    expect(result.plot).toBe("概要内容");
    expect(result.plot_zh).toBeUndefined();
  });

  it("reads release_date from the NFO", () => {
    const xml = `
      <movie>
        <title>Release Date</title>
        <uniqueid type="${Website.DMM}">ABC-2024</uniqueid>
        <releasedate>2024-01-02</releasedate>
      </movie>
    `;

    expect(parseNfoSnapshot(xml).crawlerData.release_date).toBe("2024-01-02");
  });

  it("ignores legacy extra fanart thumbs instead of restoring them as sample images", () => {
    const xml = `
      <movie>
        <title>Legacy Fanart</title>
        <uniqueid type="${Website.DMM}">ABC-555</uniqueid>
        <fanart>
          <thumb>fanart.jpg</thumb>
          <thumb>https://example.com/scene-001.jpg</thumb>
          <thumb>https://example.com/scene-002.jpg</thumb>
        </fanart>
      </movie>
    `;

    const result = parseNfoSnapshot(xml).crawlerData;

    expect(result.fanart_url).toBe("fanart.jpg");
    expect(result.scene_images).toEqual([]);
  });

  it("keeps local choices, the date added and the elements it doesn't write when it rebuilds an NFO", () => {
    const nfo = parseNfoSnapshot(`
      <movie>
        <title>Local Tags</title>
        <uniqueid type="${Website.DMM}">ABC-321</uniqueid>
        <director>Site Director</director>
        <dateadded>2025-01-01 00:00:00</dateadded>
        <lockedfields>Name|OfficialRating</lockedfields>
        <tag>流出</tag>
        <tag>中文字幕</tag>
        <tag>自定义标签</tag>
        <lockdata>true</lockdata>
        <ratings>
          <rating name="imdb" max="10" default="true"><value>7.100000</value><votes>1024</votes></rating>
        </ratings>
      </movie>
    `);
    const rebuilt = new NfoGenerator().buildXml(nfo.crawlerData, {
      localState: nfo.localState,
      enabledFields: nfoIgnoreFieldsToEnabledFields(["director"]),
      buildTags: buildMovieTags,
    });
    const reparsed = parseNfoSnapshot(rebuilt).localState;

    expect(rebuilt).toContain("<dateadded>2025-01-01 00:00:00</dateadded>");
    expect(rebuilt).toContain("<lockedfields>Name|OfficialRating</lockedfields>");
    expect(rebuilt).toContain("<lockdata>true</lockdata>");
    expect(rebuilt).toContain('<rating name="imdb" max="10" default="true">');
    expect(rebuilt).toContain("<value>7.100000</value>");
    // A field the settings turn off is MDCz's to drop, not someone else's to keep.
    expect(rebuilt).not.toContain("<director>");
    expect(reparsed).toMatchObject({
      uncensoredChoice: "leak",
      tags: ["中文字幕", "自定义标签"],
      lockedFields: ["Name", "OfficialRating"],
      dateAdded: "2025-01-01 00:00:00",
      edits: undefined,
    });
    expect(reparsed?.foreignElements).toEqual(nfo.localState?.foreignElements);
  });

  it("recognizes values edited after publishing, across media-server rewrites and later publishes", () => {
    const generator = new NfoGenerator();
    const site = {
      title: "Source Title",
      number: "ABC-123",
      actors: ["Actor A"],
      actor_profiles: [{ name: "Actor A", photo_url: "https://img.example.com/actor-a.jpg" }],
      genres: ["Pantyhose/Tights", "Drama"],
      series: "Series",
      director: "Site Director",
      rating: 4.67,
      plot: "Line one.<br>\n\nLine two.",
      scene_images: [],
      website: Website.DMM,
    };
    const options = { titleNaming: { ...defaultConfiguration.naming, nfoTitleTemplate: "{number} {title}" } };
    const editsOf = (xml: string) => Object.keys(parseNfoSnapshot(xml).localState?.edits ?? {});

    // Emby's rewrite: actor thumbs dropped, <set><name>, CDATA, and "A/B" genres split and moved.
    const published = generator.buildXml(site, options);
    expect(published).toContain("<rating>9.34</rating>");
    expect(parseNfoSnapshot(published).crawlerData.rating).toBe(4.67);
    const rewritten = published
      .replace("<rating>9.34</rating>", "<rating>9.340000</rating>")
      .replace("<thumb>https://img.example.com/actor-a.jpg</thumb>", "")
      .replace("<set>Series</set>", "<set><name>Series</name></set>")
      .replace(/<plot>([\s\S]*?)<\/plot>/u, "<plot><![CDATA[Line one.\nLine two.]]></plot>")
      .replace(
        /<genre>Pantyhose\/Tights<\/genre>(\s*)(<genre>Drama<\/genre>)/u,
        "$2$1<genre>Pantyhose</genre>$1<genre>Tights</genre>",
      );
    expect(editsOf(rewritten)).toEqual([]);

    // An emptied element holds nothing to protect: it is no edit, and its source text does not stand in for it.
    const emptied = published
      .replace(/<(plot|outline)>[\s\S]*?<\/\1>/gu, "<$1></$1>")
      .replace("<mdcz>", "<mdcz><original_plot>Source plot</original_plot>");
    expect(emptied).toContain("<original_plot>");
    expect(editsOf(emptied)).toEqual([]);
    expect(parseNfoSnapshot(emptied).crawlerData.plot).toBeUndefined();

    const edited = rewritten
      .replace("<rating>9.340000</rating>", "<rating>4.2</rating>")
      .replace("<title>ABC-123 Source Title</title>", "<title>User Title</title>")
      .replace("<director>Site Director</director>", "<director>User Director</director>");
    const snapshot = parseNfoSnapshot(edited);
    expect(editsOf(edited)).toEqual(["title", "director", "rating"]);
    expect(snapshot.crawlerData.rating).toBe(2.1);

    const kept = generator.buildXml(snapshot.crawlerData, { ...options, localState: snapshot.localState });
    expect(kept).toContain("<title>User Title</title>");
    expect(kept).toContain("<rating>4.2</rating>");
    expect(editsOf(kept)).toEqual(["title", "director", "rating"]);

    const siteDirector = { ...snapshot.crawlerData, director: "Site Director", rating: site.rating };
    expect(editsOf(generator.buildXml(siteDirector, { ...options, localState: snapshot.localState }))).toEqual([
      "title",
    ]);

    const editorSaved = generator.mergeEditableXml(published, { ...site, genres: ["Drama"] }, ["genres"], options);
    expect(editsOf(editorSaved)).toEqual(["genre"]);
    expect(editorSaved.match(/<\?xml/gu)).toHaveLength(1);
  });

  it("does not restore mirrored genre tags as localState tags", () => {
    const xml = new NfoGenerator().buildXml(
      {
        title: "Genre Mirror",
        number: "ABC-654",
        actors: [],
        genres: ["Drama", "Mystery"],
        scene_images: [],
        website: Website.DMM,
      },
      {
        localState: {
          tags: ["自定义标签"],
        },
        buildTags: buildMovieTags,
      },
    );

    const parsed = parseNfoSnapshot(xml);

    expect(parsed.crawlerData.genres).toEqual(["Drama", "Mystery"]);
    expect(parsed.localState?.tags).toEqual(["自定义标签"]);
  });

  it("emits poster/thumb/fanart/trailer rows in the aggregation source comment", () => {
    const xml = new NfoGenerator().buildXml(
      {
        title: "Source Comment",
        number: "ABC-001",
        actors: [],
        genres: [],
        scene_images: [],
        website: Website.DMM,
        thumb_url: "https://example.com/thumb.jpg",
        poster_url: "https://example.com/poster.jpg",
        fanart_url: "https://example.com/fanart.jpg",
        trailer_url: "https://example.com/trailer.mp4",
      },
      {
        sources: {
          title: Website.JAVDB,
          thumb_url: Website.JAVBUS,
          poster_url: Website.DMM,
          fanart_url: Website.R18_DEV,
          trailer_url: Website.DMM_TV,
        },
      },
    );

    expect(xml).toContain("poster_url: dmm");
    expect(xml).toContain("thumb_url: javbus");
    expect(xml).toContain("fanart_url: r18_dev");
    expect(xml).toContain("trailer_url: dmm_tv");
  });
});

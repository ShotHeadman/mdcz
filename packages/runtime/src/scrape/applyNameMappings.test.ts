import { configurationSchema } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import { describe, expect, it } from "vitest";
import { applyNameMappings } from "./applyNameMappings";

describe("applyNameMappings", () => {
  const { nameMappings } = configurationSchema.parse({
    nameMappings: {
      actors: [
        { name: "河北彩花", aliases: ["河北彩伽", "河北彩花（河北彩伽）"] },
        { name: "三上悠亚", aliases: ["鬼頭桃菜"] },
      ],
      genres: [{ name: "中出", aliases: ["内射"] }],
      studio: [{ name: "S1 NO.1 STYLE", aliases: ["エスワン ナンバーワンスタイル"] }],
    },
  });
  const data = {
    title: "Example",
    number: "ABC-123",
    actors: ["河北彩伽", "河北彩花", "鬼頭桃菜"],
    actor_profiles: [{ name: "河北彩伽", photo_url: "https://example.com/actor.jpg" }],
    genres: ["内射", "中出", "巨乳"],
    studio: "エスワン ナンバーワンスタイル",
    scene_images: [],
    website: Website.DMM,
  };

  it("writes every mapped value as its name and keeps actors' other spellings as profile aliases", () => {
    const mapped = applyNameMappings(data, nameMappings);

    expect(mapped.actors).toEqual(["河北彩花", "三上悠亚"]);
    expect(mapped.actor_profiles).toEqual([
      { name: "河北彩花", aliases: ["河北彩伽"], photo_url: "https://example.com/actor.jpg" },
      { name: "三上悠亚", aliases: ["鬼頭桃菜"] },
    ]);
    expect(mapped.genres).toEqual(["中出", "巨乳"]);
    expect(mapped.studio).toBe("S1 NO.1 STYLE");
  });

  it("leaves the fields an NFO keeps alone", () => {
    const mapped = applyNameMappings(data, nameMappings, new Set(["actors", "studio"]));

    expect(mapped.actors).toEqual(data.actors);
    expect(mapped.studio).toBe(data.studio);
    expect(mapped.genres).toEqual(["中出", "巨乳"]);
  });
});

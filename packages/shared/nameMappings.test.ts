import { describe, expect, it } from "vitest";
import { createNameResolver, mergeNameMappings, resolveNameCandidates } from "./nameMappings";

describe("name mappings", () => {
  const mappings = [
    { name: "河北彩花", aliases: ["河北彩伽", "河北彩花（河北彩伽）"] },
    { name: "三上悠亚", aliases: ["鬼頭桃菜", "鬼头桃菜"] },
  ];

  it("finds the mapping that lists a name, ignoring width, spacing and case", () => {
    const resolve = createNameResolver([...mappings, { name: "S1 NO.1 STYLE", aliases: ["エスワン"] }]);

    expect(resolve(" 河北彩伽 ")?.name).toBe("河北彩花");
    expect(resolve("s1no.1style")?.name).toBe("S1 NO.1 STYLE");
    expect(resolve("深田えいみ")).toBeUndefined();
  });

  it("merges spellings under one name, folding in the mappings that listed them", () => {
    const merged = mergeNameMappings(
      [...mappings, { name: "鬼頭桃菜(旧)", aliases: ["Momona"] }],
      ["鬼頭桃菜(旧)", "河北彩伽"],
      "三上悠亚",
    );

    expect(merged).toEqual([
      { name: "河北彩花", aliases: ["河北彩花（河北彩伽）"] },
      { name: "三上悠亚", aliases: ["鬼頭桃菜", "鬼头桃菜", "鬼頭桃菜(旧)", "Momona", "河北彩伽"] },
    ]);
    expect(mergeNameMappings(mappings, ["深田えいみ", "深田詠美"], "深田えいみ").at(-1)).toEqual({
      name: "深田えいみ",
      aliases: ["深田詠美"],
    });
  });

  it("uses a mapping when any lookup name matches and keeps the first name otherwise", () => {
    expect(resolveNameCandidates(mappings, [" 旧名字 ", "鬼头桃菜"])).toEqual({
      canonicalName: "三上悠亚",
      aliases: ["三上悠亚", "鬼頭桃菜", "鬼头桃菜", "旧名字"],
    });
    expect(resolveNameCandidates(mappings, ["深田えいみ", "Eimi Fukada"])).toEqual({
      canonicalName: "深田えいみ",
      aliases: ["深田えいみ", "Eimi Fukada"],
    });
  });
});

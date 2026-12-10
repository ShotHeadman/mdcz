import { describe, expect, it } from "vitest";
import { createServerTranslationMappingStore, resolveServerBundledMappingDirectory } from "./translationMappingStore";

describe("server translation mapping store", () => {
  it("resolves distributed mappings", async () => {
    const store = createServerTranslationMappingStore();

    expect(resolveServerBundledMappingDirectory()).toContain("mapping_table");
    await expect(store.findMappedGenreName("16時間以上作品")).resolves.toBe("16小时+");
    // The name mapping tool lists the table as the file writes it.
    const tables = await store.tables();
    expect(tables.genres.find((mapping) => mapping.name === "16小时+")?.aliases).toContain("16時間以上作品");
    expect(tables.removedGenres).toContain("成人奖");
  });
});

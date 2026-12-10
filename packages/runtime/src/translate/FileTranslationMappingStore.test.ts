import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FileTranslationMappingStore } from "./FileTranslationMappingStore";

const storeWith = async (entries: { canonical: string; aliases: string[] }[], remove: string[] = []) => {
  const directory = await mkdtemp(join(tmpdir(), "runtime-translation-mapping-"));
  await writeFile(join(directory, "mapping_info.json"), JSON.stringify({ remove, entries }));
  return new FileTranslationMappingStore(directory);
};

describe("FileTranslationMappingStore", () => {
  it("maps genre terms to their canonical names and removes listed genres", async () => {
    const store = await storeWith([{ canonical: "剧情", aliases: ["Drama"] }], ["Sample"]);

    await expect(store.findMappedGenreName("drama")).resolves.toBe("剧情");
    await expect(store.findMappedGenreName("剧情")).resolves.toBe("剧情");
    await expect(store.findMappedGenreName("sample")).resolves.toBe("");
    await expect(store.findMappedGenreName("unknown")).resolves.toBeNull();
  });

  it("rejects a term listed twice, and the bundled table lists none", async () => {
    const removedAlias = await storeWith([{ canonical: "剧情", aliases: ["Drama"] }], ["drama"]);
    await expect(removedAlias.findMappedGenreName("drama")).rejects.toThrow(/Duplicate mapping term/);

    // The bundled table loads on the first lookup of a scrape; a duplicate must fail here, not in a user's run.
    const bundled = new FileTranslationMappingStore(
      resolve(dirname(fileURLToPath(import.meta.url)), "../../resources/mapping_table"),
    );
    await expect(bundled.findMappedGenreName("")).resolves.toBeNull();
  });
});

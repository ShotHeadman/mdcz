import type { Configuration } from "@mdcz/shared/config";
import type { TranslationTarget } from "@mdcz/shared/enums";

export type LanguageTarget = "zh_cn" | "zh_tw";

export type MachineTranslator = (
  texts: string[],
  target: LanguageTarget,
  config: Configuration,
  signal?: AbortSignal,
) => Promise<Array<string | null>>;

export interface TranslationMappingStore {
  // An empty mapping removes a genre; null means the term is unmapped.
  findMappedGenreName(value: string): Promise<string | null>;
}

export const toTarget = (value: TranslationTarget): LanguageTarget => {
  if (value === "zh-TW") {
    return "zh_tw";
  }
  return "zh_cn";
};

/** The JSON object in a model's reply. Models may wrap it in a code fence or add a sentence, even when told not to. */
export const extractJsonObject = (reply: string | null): string => reply?.match(/\{[\s\S]*\}/u)?.[0] ?? "";

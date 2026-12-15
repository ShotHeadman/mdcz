import { getT } from "@mdcz/views/i18n";

// The Pages demo (`vite build --mode demo`) has no server: scripts/site/record.ts captures every call the WebUI makes
// against the real server, and the demo answers from that recording. No import.meta.env here: the recorder loads this
// file in Node.

export type DemoRecording = Record<string, unknown>;

export const demoCallKey = (path: string, input: unknown): string => `${path}\n${JSON.stringify(input) ?? ""}`;

/** A query the recording never saw (a search, another sort order) gets that procedure's recorded answer. */
export const findDemoAnswer = (
  recording: DemoRecording,
  path: string,
  input: unknown,
  kind: "mutation" | "query",
): { value: unknown } | undefined => {
  const key = demoCallKey(path, input);
  if (key in recording) return { value: recording[key] };
  if (kind === "mutation") return undefined;
  const fallback = Object.keys(recording).find((recorded) => recorded.startsWith(`${path}\n`));
  return fallback === undefined ? undefined : { value: recording[fallback] };
};

let recording: Promise<DemoRecording> | undefined;

export const answerDemoCall = async (path: string, input: unknown, kind: "mutation" | "query"): Promise<unknown> => {
  recording ??= fetch(new URL("demo-data.json", document.baseURI)).then(
    (response) => response.json() as Promise<DemoRecording>,
  );
  const answer = findDemoAnswer(await recording, path, input, kind);
  if (!answer) throw new Error(getT().web.demoUnavailable);
  return answer.value;
};

/** Where the recording keeps a library asset, relative to the demo page; the recorder writes the same path. */
export const demoAssetPath = (input: {
  format?: "avif" | "source" | "webp";
  path: string;
  rootId: string;
  width?: number;
}): string => {
  const segments = input.path.split(/[\\/]+/u).filter(Boolean);
  const file = `assets/${input.rootId}/${segments.join("/")}`;
  if (!input.width) return file;
  const extension = input.format && input.format !== "source" ? input.format : file.split(".").pop();
  return `${file}@${input.width}.${extension}`;
};

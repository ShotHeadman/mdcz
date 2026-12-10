import { describe, expect, it } from "vitest";
import {
  configurationSchema,
  defaultConfiguration,
  NFO_FIELD_OPTIONS,
  type NfoField,
  resolveBriefLlmSettings,
} from "./config";
import { parseConfigurationContent, serializeConfiguration } from "./configCodec";

describe("configuration codec", () => {
  it("round-trips name mappings through TOML and validates them", () => {
    const parsed = parseConfigurationContent(
      '[[nameMappings.actors]]\nname = "河北彩花"\naliases = ["河北彩伽", "河北彩花（河北彩伽）"]\n\n[[nameMappings.studio]]\nname = "S1"\naliases = []\n',
      "toml",
    );

    expect(parsed.nameMappings).toMatchObject({
      actors: [{ name: "河北彩花", aliases: ["河北彩伽", "河北彩花（河北彩伽）"] }],
      genres: [],
      studio: [{ name: "S1", aliases: [] }],
    });
    expect(parseConfigurationContent(serializeConfiguration(parsed, "toml"), "toml")).toEqual(parsed);
    expect(
      configurationSchema.parse({
        nameMappings: { genres: [{ name: " 中出 ", aliases: ["内射", " 内射 ", "中出"] }] },
      }).nameMappings.genres,
    ).toEqual([{ name: "中出", aliases: ["内射"] }]);

    const collision = configurationSchema.safeParse({
      nameMappings: {
        actors: [
          { name: "河北彩花", aliases: ["河北彩伽"] },
          { name: "河北彩伽", aliases: ["别名"] },
        ],
      },
    });

    expect(collision.success).toBe(false);
    if (!collision.success) {
      expect(collision.error.issues[0]?.path).toEqual(["nameMappings", "actors", 1, "name"]);
    }
  });
  it("defaults filename token lists to empty and round-trips configured literal values", () => {
    expect(defaultConfiguration.scrape).toMatchObject({
      filenameIgnoreTokens: [],
      filenameBlacklistTokens: [],
    });

    const configuration = {
      ...defaultConfiguration,
      scrape: {
        ...defaultConfiguration.scrape,
        filenameIgnoreTokens: ["[7SIS-001]+", "AD"],
        filenameBlacklistTokens: ["sample.", "广告"],
      },
    };

    expect(parseConfigurationContent(serializeConfiguration(configuration, "toml"), "toml").scrape).toMatchObject({
      filenameIgnoreTokens: ["[7SIS-001]+", "AD"],
      filenameBlacklistTokens: ["sample.", "广告"],
    });
    expect(parseConfigurationContent("[scrape]\n", "toml").scrape).toMatchObject({
      filenameIgnoreTokens: [],
      filenameBlacklistTokens: [],
    });
  });

  it("defaults, validates, and round-trips NFO fields through every configuration codec", () => {
    const expectedFields: NfoField[] = [
      "num",
      "plot",
      "outline",
      "release",
      "runtime",
      "fileinfo",
      "rating",
      "studio",
      "director",
      "publisher",
      "series",
      "genres",
      "tags",
      "poster",
      "thumb",
      "fanart",
      "sceneImages",
      "trailer",
      "sourceComment",
    ];
    expect(NFO_FIELD_OPTIONS).toEqual(expectedFields);
    expect(defaultConfiguration.download.nfoIgnoreFields).toEqual([]);

    const configuration = {
      ...defaultConfiguration,
      download: {
        ...defaultConfiguration.download,
        nfoIgnoreFields: ["num", "plot", "director"] as NfoField[],
      },
    };

    for (const format of ["toml", "json"] as const) {
      expect(
        parseConfigurationContent(serializeConfiguration(configuration, format), format).download.nfoIgnoreFields,
      ).toEqual(["num", "plot", "director"]);
      expect(
        parseConfigurationContent(
          serializeConfiguration(
            {
              ...configuration,
              download: { ...configuration.download, nfoIgnoreFields: [] },
            },
            format,
          ),
          format,
        ).download.nfoIgnoreFields,
      ).toEqual([]);
      expect(
        parseConfigurationContent(format === "toml" ? "[download]\n" : '{"download":{}}', format).download
          .nfoIgnoreFields,
      ).toEqual([]);
      expect(() =>
        parseConfigurationContent(
          format === "toml"
            ? '[download]\nnfoIgnoreFields = ["actors"]\n'
            : '{"download":{"nfoIgnoreFields":["actors"]}}',
          format,
        ),
      ).toThrow();
    }
  });

  it("defaults, resolves, and round-trips dedicated Brief model settings", () => {
    expect(defaultConfiguration.llm.briefModel).toBeNull();
    expect(resolveBriefLlmSettings(defaultConfiguration.llm).modelName).toBe(defaultConfiguration.llm.modelName);

    const dedicated = {
      ...defaultConfiguration,
      llm: {
        ...defaultConfiguration.llm,
        modelName: "gpt-4o-mini",
        briefModel: {
          ...defaultConfiguration.llm,
          modelName: "deepseek-reasoner",
          serviceType: "deepseek" as const,
          apiKey: "sk-brief",
          baseUrl: "https://api.deepseek.com/v1",
          reasoning: "enabled" as const,
          outputFormat: "json_object" as const,
          temperature: null,
        },
      },
    };

    for (const format of ["toml", "json"] as const) {
      const roundTripped = parseConfigurationContent(serializeConfiguration(dedicated, format), format);
      expect(roundTripped.llm.briefModel).toMatchObject({
        modelName: "deepseek-reasoner",
        serviceType: "deepseek",
        apiKey: "sk-brief",
        reasoning: "enabled",
        outputFormat: "json_object",
        temperature: null,
      });
      expect(resolveBriefLlmSettings(roundTripped.llm).modelName).toBe("deepseek-reasoner");

      const cleared = parseConfigurationContent(
        serializeConfiguration({ ...dedicated, llm: { ...dedicated.llm, briefModel: null } }, format),
        format,
      );
      expect(cleared.llm.briefModel).toBeNull();
      expect(resolveBriefLlmSettings(cleared.llm).modelName).toBe("gpt-4o-mini");
    }
  });
});

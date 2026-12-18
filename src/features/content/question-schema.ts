import { z } from "zod";

export const jlptLevelSchema = z.enum(["N1", "N2", "N3", "N4", "N5"]);
export type SchemaJlptLevel = z.infer<typeof jlptLevelSchema>;

export const explanationLanguages = ["en", "bn", "ja"] as const;
export type SchemaExplanationLanguage = (typeof explanationLanguages)[number];

export const contentStatusSchema = z.enum([
  "draft",
  "needs_review",
  "approved",
  "eligible_for_exam",
  "rejected",
  "retired",
]);

export const readingItemTypes = new Set([
  "short_passages",
  "mid_size_passages",
  "long_passages",
  "integrated_comprehension",
  "thematic_comprehension",
  "information_retrieval",
]);

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function normalizeExplanationLanguageKey(rawKey: string): SchemaExplanationLanguage | null {
  const key = rawKey.trim().toLowerCase();
  if (key === "en" || key === "eng" || key === "english") return "en";
  if (key === "bn" || key === "ban" || key === "bangla" || key === "bengali") return "bn";
  if (key === "ja" || key === "jp" || key === "jpn" || key === "japanese") return "ja";
  return null;
}

export function normalizeLocalizedTextMap(value: unknown): Record<string, string> {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? { en: trimmed } : {};
  }
  const source = asObject(value);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (typeof entry !== "string" || !entry.trim()) continue;
    const mapped = normalizeExplanationLanguageKey(key);
    if (mapped) {
      if (!result[mapped] || key.toLowerCase() === mapped) {
        result[mapped] = entry.trim();
      }
    } else if (key === "correctAnswer" || key === "correct_answer") {
      if (!result.en) result.en = entry.trim();
    } else {
      result[key] = entry.trim();
    }
  }
  return result;
}

const textBlockSchema = z.object({
  type: z.literal("text"),
  text: z.string().min(1),
  ruby: z.array(z.object({ base: z.string().min(1), reading: z.string().min(1) })).optional(),
});

const lineBreakBlockSchema = z.object({
  type: z.literal("line_break"),
});

const rubyBlockSchema = z.object({
  type: z.literal("ruby"),
  base: z.string().min(1),
  reading: z.string().min(1),
});

const blankBlockSchema = z.object({
  type: z.literal("blank"),
});

const emphasisBlockSchema = z.object({
  type: z.literal("emphasis"),
  text: z.string().min(1).optional(),
  content: z.array(z.unknown()).optional(),
});

const imageBlockSchema = z.object({
  type: z.literal("image"),
  assetId: z.string().uuid().optional(),
  url: z.string().optional(),
  alt: z.string().min(1),
});

const audioBlockSchema = z.object({
  type: z.literal("audio"),
  assetId: z.string().uuid(),
  playbackPolicy: z.enum(["once", "limited", "repeatable"]),
});

export const questionContentBlockSchema = z.discriminatedUnion("type", [
  textBlockSchema,
  lineBreakBlockSchema,
  rubyBlockSchema,
  blankBlockSchema,
  emphasisBlockSchema,
  imageBlockSchema,
  audioBlockSchema,
]);

export const localizedTextMapSchema = z.preprocess(
  (input) => normalizeLocalizedTextMap(input),
  z
    .object({
      en: z.string().trim().max(3000).optional(),
      bn: z.string().trim().max(3000).optional(),
      ja: z.string().trim().max(3000).optional(),
    })
    .passthrough()
    .refine((value) => Boolean(value.en || value.bn || value.ja || typeof value.correctAnswer === "string"), {
      message: "Provide an explanation in English (en/eng), Bangla (bn/ban), or Japanese (ja/jp).",
    }),
);

export const perOptionMapSchema = z.record(z.string().min(1), z.string().trim().max(1000));

function preprocessLocalizedOptionMap(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const source = input as Record<string, unknown>;
  const hasLocalizedBuckets = Object.keys(source).some((key) => {
    const lang = normalizeExplanationLanguageKey(key);
    return lang !== null && source[key] && typeof source[key] === "object" && !Array.isArray(source[key]);
  });
  if (!hasLocalizedBuckets) return input;
  const out: Record<string, Record<string, string>> = {};
  for (const [rawKey, bucket] of Object.entries(source)) {
    const lang = normalizeExplanationLanguageKey(rawKey);
    if (!lang || !bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
    out[lang] = { ...(out[lang] ?? {}), ...(bucket as Record<string, string>) };
  }
  return out;
}

export const localizedOptionExplanationsSchema = z.preprocess(
  preprocessLocalizedOptionMap,
  z.union([
    z.object({
      en: perOptionMapSchema.optional(),
      bn: perOptionMapSchema.optional(),
      ja: perOptionMapSchema.optional(),
    }),
    z.record(
      z.string().min(1),
      z.union([
        z.string().trim().max(1000),
        z.preprocess(
          (val) => normalizeLocalizedTextMap(val),
          z.object({
            en: z.string().trim().max(1000).optional(),
            bn: z.string().trim().max(1000).optional(),
            ja: z.string().trim().max(1000).optional(),
          }),
        ),
      ]),
    ),
  ]),
);

const answerOptionSchema = z
  .object({
    id: z.string().min(1).max(12),
    content: z.array(questionContentBlockSchema).min(1).optional(),
    text: z.string().min(1).optional(),
    explanation: z.union([z.string().trim().max(1000), localizedTextMapSchema]).optional(),
    explanations: z.union([z.string().trim().max(1000), localizedTextMapSchema]).optional(),
  })
  .refine((opt) => Boolean(opt.content?.length || opt.text?.trim()), {
    message: "Each option must provide content blocks or text.",
  });

export const answerKeySchema = z.object({
  correct_option_id: z.string().min(1).max(12),
  explanation: localizedTextMapSchema,
  option_explanations: localizedOptionExplanationsSchema.optional(),
  distractor_rationales: localizedOptionExplanationsSchema.optional(),
});

export const stimulusSchema = z.union([
  z.array(questionContentBlockSchema).min(1),
  z.object({
    group_type: z.enum(["passage", "dialogue", "listening_script"]).optional(),
    title: z.string().trim().max(200).optional(),
    content: z.array(questionContentBlockSchema).min(1),
  }),
]);

export const questionMetadataSchema = z
  .object({
    schema_version: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    part_label: z.string().trim().max(120).optional(),
    question_number: z.union([z.number().int().positive(), z.string().trim().max(40)]).optional(),
    grammar_point: z.string().trim().max(240).optional(),
    vocabulary_notes: localizedTextMapSchema.optional(),
    transcript: localizedTextMapSchema.optional(),
    audio_cue: z
      .object({
        start_ms: z.number().int().nonnegative(),
        end_ms: z.number().int().nonnegative().optional(),
        label: z.string().trim().max(120).optional(),
      })
      .optional(),
    points: z.number().positive().max(100).optional(),
  })
  .passthrough();

export const manifestAssetSchema = z.object({
  file: z.string().min(1),
  purpose: z.enum(["question_audio", "question_image", "stimulus_audio", "stimulus_image"]),
  media_type: z.string().optional(),
});

export function normalizeManifestItemType(value: string): string {
  return value.trim().toLowerCase().replaceAll("-", "_");
}

export function resolveSectionCodeForLevel(level: SchemaJlptLevel, rawSection: string): string {
  const normalized = rawSection.trim().toLowerCase().replaceAll("_", "-");
  if (normalized === "listening" || normalized.startsWith("listening-")) return "listening";
  if (level === "N1" || level === "N2") {
    return "language-knowledge-reading";
  }
  if (normalized === "vocabulary" || normalized === "language-knowledge-vocabulary") {
    return "vocabulary";
  }
  return "grammar-reading";
}

export function resolveScoreCategoryForLevel(
  level: SchemaJlptLevel,
  rawCategory: string,
  sectionCode: string,
  itemTypeCode: string,
): string {
  const normalizedSection = sectionCode.trim().toLowerCase();
  if (normalizedSection === "listening" || normalizedSection.startsWith("listening")) {
    return "listening";
  }
  if (level === "N4" || level === "N5") {
    return "language-knowledge-reading";
  }
  const normalizedCat = rawCategory.trim().toLowerCase().replaceAll("_", "-");
  if (normalizedCat === "language-knowledge" || normalizedCat === "reading") {
    return normalizedCat;
  }
  const normalizedType = normalizeManifestItemType(itemTypeCode);
  return readingItemTypes.has(normalizedType) ? "reading" : "language-knowledge";
}

export const questionManifestItemSchema = z
  .object({
    schema_version: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    part_label: z.string().max(120).optional(),
    content_key: z.string().uuid().optional(),
    revision: z.number().int().positive().default(1),
    level: jlptLevelSchema,
    test_section_code: z.string().min(1),
    score_category_code: z.string().min(1),
    item_type_code: z.string().min(1),
    difficulty_estimate: z.number().int().min(1).max(5).nullable().optional(),
    stimulus_group_id: z.string().uuid().optional(),
    stimulus: stimulusSchema.optional(),
    metadata: questionMetadataSchema.optional(),
    prompt: z.array(questionContentBlockSchema).min(1),
    options: z.array(answerOptionSchema).min(2).max(20),
    tags: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).min(1).max(8),
    answer_key: answerKeySchema,
    source_type: z
      .enum(["original", "licensed", "public_domain", "permission_granted", "unconfirmed_reference"])
      .default("original"),
    source_reference: z.string().nullable().optional(),
    rights_notes: z.string().nullable().optional(),
    assets: z.array(manifestAssetSchema).max(20).optional(),
  })
  .superRefine((question, ctx) => {
    const optionIds = question.options.map((option) => option.id);
    if (new Set(optionIds).size !== optionIds.length) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Option IDs must be unique." });
    }
    if (!optionIds.includes(question.answer_key.correct_option_id)) {
      ctx.addIssue({
        code: "custom",
        path: ["answer_key", "correct_option_id"],
        message: "Correct option ID must match one of the options.",
      });
    }
    for (const fieldName of ["option_explanations", "distractor_rationales"] as const) {
      const map = question.answer_key[fieldName];
      if (!map || typeof map !== "object") continue;
      const entriesRecord = map as Record<string, unknown>;
      const isLocalized = Object.keys(entriesRecord).some((key) => {
        const lang = normalizeExplanationLanguageKey(key);
        return lang !== null && entriesRecord[key] && typeof entriesRecord[key] === "object";
      });
      const groups = isLocalized
        ? Object.entries(entriesRecord)
        : [["root", entriesRecord] as const];
      for (const [groupName, entries] of groups) {
        if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
        if (!isLocalized && groupName === "root") {
          for (const optionKey of Object.keys(entries as Record<string, unknown>)) {
            if (!optionIds.includes(optionKey) && optionKey !== "summary") {
              ctx.addIssue({
                code: "custom",
                path: ["answer_key", fieldName, optionKey],
                message: `Explanation references unknown option ID "${optionKey}".`,
              });
            }
          }
          continue;
        }
        for (const optionKey of Object.keys(entries as Record<string, unknown>)) {
          if (!optionIds.includes(optionKey) && optionKey !== "summary") {
            ctx.addIssue({
              code: "custom",
              path: ["answer_key", fieldName, groupName, optionKey],
              message: `Explanation references unknown option ID "${optionKey}".`,
            });
          }
        }
      }
    }
  });

export const questionManifestDocumentSchema = z.object({
  schema_version: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  title: z.string().trim().min(2).max(160).optional(),
  set_title: z.string().trim().min(2).max(160).optional(),
  questions: z.array(questionManifestItemSchema).min(1).max(100),
});

function normalizeRationaleGroup(source: unknown): Record<SchemaExplanationLanguage, Record<string, string>> {
  const root = asObject(source);
  const normalized: Record<SchemaExplanationLanguage, Record<string, string>> = { en: {}, bn: {}, ja: {} };
  const localizedKeys = Object.keys(root).filter((key) => {
    const lang = normalizeExplanationLanguageKey(key);
    return lang !== null && root[key] && typeof root[key] === "object" && !Array.isArray(root[key]);
  });

  if (localizedKeys.length > 0) {
    for (const [rawKey, bucket] of Object.entries(root)) {
      const lang = normalizeExplanationLanguageKey(rawKey);
      if (!lang) continue;
      for (const [optionId, text] of Object.entries(asObject(bucket))) {
        if (typeof text === "string" && text.trim()) {
          normalized[lang][optionId] = text.trim();
        }
      }
    }
    return normalized;
  }

  for (const [optionId, value] of Object.entries(root)) {
    if (optionId === "summary" && typeof value === "string" && value.trim()) {
      normalized.en.summary = value.trim();
      continue;
    }
    if (typeof value === "string" && value.trim()) {
      normalized.en[optionId] = value.trim();
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      const mapped = normalizeLocalizedTextMap(value);
      for (const lang of explanationLanguages) {
        if (mapped[lang]) {
          normalized[lang][optionId] = mapped[lang];
        }
      }
    }
  }
  return normalized;
}

/**
 * Merges `distractor_rationales`, `option_explanations`, and any per-option
 * `option.explanation`/`option.explanations` blocks (normalizing `eng->en`,
 * `ban->bn`, `jp->ja`) into the canonical localized database map.
 */
export function mergeOptionExplanations(
  distractorRationales: unknown,
  optionExplanations: unknown,
  validOptionIds?: string[],
  optionEntries?: ReadonlyArray<{ id: string; explanation?: unknown; explanations?: unknown }>,
): Record<string, Record<string, string>> {
  const base = normalizeRationaleGroup(distractorRationales);
  const overlay = normalizeRationaleGroup(optionExplanations);
  const inlineByLang: Record<SchemaExplanationLanguage, Record<string, string>> = { en: {}, bn: {}, ja: {} };

  for (const option of optionEntries ?? []) {
    const rawInline = option.explanations ?? option.explanation;
    if (!rawInline) continue;
    const mapped = normalizeLocalizedTextMap(rawInline);
    for (const lang of explanationLanguages) {
      if (mapped[lang]) inlineByLang[lang][option.id] = mapped[lang];
    }
  }

  const result: Record<string, Record<string, string>> = {};
  for (const locale of explanationLanguages) {
    const combined = { ...base[locale], ...overlay[locale], ...inlineByLang[locale] };
    const filtered = Object.fromEntries(
      Object.entries(combined).filter(([key, val]) => {
        if (!val.trim()) return false;
        if (!validOptionIds) return true;
        return validOptionIds.includes(key) || key === "summary";
      }),
    );
    if (Object.keys(filtered).length) result[locale] = filtered;
  }
  return result;
}

export function getQuestionExplanationCoverage(input: {
  optionIds: string[];
  explanation: unknown;
  optionExplanations?: unknown;
  distractorRationales?: unknown;
}) {
  const localizedOverall = normalizeLocalizedTextMap(input.explanation);
  const mergedOptions = mergeOptionExplanations(
    input.distractorRationales,
    input.optionExplanations,
    input.optionIds,
  );
  const missingOverallLanguages = explanationLanguages.filter((lang) => !localizedOverall[lang]);
  const optionsMissingByLanguage = Object.fromEntries(
    explanationLanguages.map((lang) => {
      const bucket = mergedOptions[lang] ?? {};
      const missing = input.optionIds.filter((optionId) => !bucket[optionId]?.trim());
      return [lang, missing];
    }),
  ) as Record<SchemaExplanationLanguage, string[]>;

  const hasAllLanguages = missingOverallLanguages.length === 0;
  const hasAllOptionsInAllLanguages = explanationLanguages.every(
    (lang) => optionsMissingByLanguage[lang].length === 0,
  );

  return {
    missingOverallLanguages,
    optionsMissingByLanguage,
    hasAllLanguages,
    hasAllOptionsInAllLanguages,
  };
}

export type QuestionManifestItem = z.infer<typeof questionManifestItemSchema>;
export type QuestionManifestDocument = z.infer<typeof questionManifestDocumentSchema>;

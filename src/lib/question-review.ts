export type ExplanationLanguage = "en" | "bn" | "ja";

export function normalizeExplanationLanguage(value: unknown): ExplanationLanguage {
  if (typeof value !== "string") return "en";
  const normalized = value.trim().toLowerCase();
  if (normalized === "bn" || normalized === "ban" || normalized === "bangla" || normalized === "bengali") {
    return "bn";
  }
  if (normalized === "ja" || normalized === "jp" || normalized === "jpn" || normalized === "japanese") {
    return "ja";
  }
  return "en";
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function contentText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join(" ");
  const row = asRecord(value);
  if (row.type === "line_break") return " ";
  if (row.type === "blank") return "（　　　）";
  if (row.type === "ruby") return `${contentText(row.base ?? row.text)} (${contentText(row.reading ?? row.rt)})`;
  if (row.type === "image") return String(row.alt ?? "Image question");
  if (row.type === "audio") return "Listening question";
  return contentText(row.content ?? row.text ?? row.value ?? "");
}

export function optionText(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((option) => {
    if (!option || typeof option !== "object") return [];
    const row = asRecord(option);
    const content = row.content ?? row.text;
    return [{ id: String(row.id ?? ""), text: contentText(content), content }];
  });
}

const LANGUAGE_ALIASES: Record<ExplanationLanguage, readonly string[]> = {
  en: ["en", "eng", "english"],
  bn: ["bn", "ban", "bangla", "bengali"],
  ja: ["ja", "jp", "jpn", "japanese"],
};

function readLanguageEntry(source: Record<string, unknown>, language: ExplanationLanguage): unknown {
  for (const alias of LANGUAGE_ALIASES[language]) {
    if (alias in source && source[alias] !== undefined && source[alias] !== null) {
      return source[alias];
    }
  }
  return undefined;
}

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  const row = asRecord(value);
  for (const lang of ["en", "bn", "ja"] as const) {
    const candidate = readLanguageEntry(row, lang);
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  const legacy = row.correctAnswer ?? row.correct_answer ?? row.text ?? row.explanation;
  return typeof legacy === "string" ? legacy : "";
}

export function localizedExplanation(value: unknown, language: ExplanationLanguage): string {
  if (typeof value === "string") return value;
  const row = asRecord(value);
  const selected = textValue(readLanguageEntry(row, language));
  if (selected.trim()) return selected;
  for (const fallback of ["en", "ja", "bn"] as const) {
    const text = textValue(readLanguageEntry(row, fallback));
    if (text.trim()) return text;
  }
  const legacyExplanation = textValue(row.correctAnswer ?? row.correct_answer);
  if (legacyExplanation.trim()) return legacyExplanation;
  return textValue(value);
}

export function rationaleForOption(
  value: unknown,
  optionId: string,
  language: ExplanationLanguage,
  legacyValue?: unknown,
): string {
  for (const source of [value, legacyValue]) {
    const row = asRecord(source);
    const hasLocalizedBuckets = (["en", "bn", "ja"] as const).some((lang) => {
      const entry = readLanguageEntry(row, lang);
      return Boolean(entry && typeof entry === "object" && !Array.isArray(entry));
    });

    if (hasLocalizedBuckets) {
      const primaryBucket = asRecord(readLanguageEntry(row, language));
      const selected = textValue(primaryBucket[optionId]);
      if (selected.trim()) return selected;
      for (const fallback of ["en", "ja", "bn"] as const) {
        const text = textValue(asRecord(readLanguageEntry(row, fallback))[optionId]);
        if (text.trim()) return text;
      }
    } else {
      const direct = row[optionId];
      if (direct && typeof direct === "object" && !Array.isArray(direct)) {
        const directRow = asRecord(direct);
        const preferred = textValue(readLanguageEntry(directRow, language));
        if (preferred.trim()) return preferred;
      }
      const selected = textValue(direct);
      if (selected.trim()) return selected;
    }

    if (Array.isArray(row.distractors)) {
      const oldItem = row.distractors.find((item) => asRecord(item).optionId === optionId);
      const oldText = textValue(asRecord(oldItem).rationale ?? asRecord(oldItem).explanation);
      if (oldText.trim()) return oldText;
    }
  }
  return "";
}

/**
 * Resolves the explanation shown when a student clicks an option after an exam.
 * For the correct option, returns its per-option explanation (if authored) combined with
 * the overall answer explanation; for a distractor, returns why that option is wrong.
 */
export function optionExplanationDetail(
  optionId: string,
  correctOptionId: string,
  explanation: unknown,
  distractorRationales: unknown,
  language: ExplanationLanguage,
): { isCorrect: boolean; reason: string; summaryExplanation: string } {
  const isCorrect = optionId === correctOptionId;
  const summaryExplanation = localizedExplanation(explanation, language).trim();
  const specific = rationaleForOption(distractorRationales, optionId, language, explanation).trim();

  if (!isCorrect) {
    const summaryFallback = rationaleForOption(distractorRationales, "summary", language, explanation).trim();
    return { isCorrect: false, reason: specific || summaryFallback, summaryExplanation };
  }

  if (specific && summaryExplanation && specific !== summaryExplanation) {
    return { isCorrect: true, reason: `${specific} ${summaryExplanation}`, summaryExplanation };
  }
  return { isCorrect: true, reason: specific || summaryExplanation, summaryExplanation };
}

export function transcriptFromMetadata(metadata: unknown, language: ExplanationLanguage): string {
  const row = asRecord(metadata);
  const raw = row.transcript ?? row.audio_transcript ?? row.listening_script;
  if (!raw) return "";
  return localizedExplanation(raw, language).trim();
}

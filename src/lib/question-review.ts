export type ExplanationLanguage = "en" | "bn" | "ja";

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function contentText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join(" ");
  const row = asRecord(value);
  if (row.type === "line_break") return " ";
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

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  const row = asRecord(value);
  const translated = [row.en, row.bn, row.ja].find((text) => typeof text === "string" && text.trim());
  if (typeof translated === "string") return translated;
  const legacy = row.correctAnswer ?? row.correct_answer ?? row.text ?? row.explanation;
  return typeof legacy === "string" ? legacy : "";
}

export function localizedExplanation(value: unknown, language: ExplanationLanguage) {
  const row = asRecord(value);
  const selected = textValue(row[language]);
  if (selected.trim()) return selected;
  for (const fallback of ["en", "ja", "bn"] as const) {
    const text = textValue(row[fallback]);
    if (text.trim()) return text;
  }
  const legacyExplanation = textValue(row.correctAnswer);
  if (legacyExplanation.trim()) return legacyExplanation;
  return textValue(value);
}

export function rationaleForOption(value: unknown, optionId: string, language: ExplanationLanguage, legacyValue?: unknown) {
  for (const source of [value, legacyValue]) {
    const row = asRecord(source);
    const localizedShape = ["en", "bn", "ja"].some((key) => row[key] && typeof row[key] === "object");
    const perLanguage = localizedShape ? asRecord(row[language]) : row;
    const selected = textValue(perLanguage[optionId]);
    if (selected.trim()) return selected;
    if (localizedShape) {
      for (const fallback of ["en", "ja", "bn"] as const) {
        const text = textValue(asRecord(row[fallback])[optionId]);
        if (text.trim()) return text;
      }
    }
    if (Array.isArray(row.distractors)) {
      const oldItem = row.distractors.find((item) => asRecord(item).optionId === optionId);
      const oldText = textValue(asRecord(oldItem).rationale ?? asRecord(oldItem).explanation);
      if (oldText.trim()) return oldText;
    }
  }
  return "";
}

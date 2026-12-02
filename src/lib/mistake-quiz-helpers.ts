import type { JlptLevel } from "./jlpt-format";
import type { ExplanationLanguage } from "./question-review";

export type MistakeQuizItem = {
  questionId: string;
  level?: string;
  sectionCode?: string;
  itemTypeCode?: string;
  tagLabels?: string[];
  prompt: unknown;
  options: { id: string; text: string; content?: unknown }[];
  correctOptionId: string;
  explanation: string;
  rationales: Record<string, string>;
  timesWrong: number;
  images: { url: string; media_type: string }[];
};

export type MistakeNotebookRow = {
  question_id: string;
  attempt_id: string;
  level: JlptLevel;
  test_section_code: string;
  item_type_code: string;
  prompt: unknown;
  options: unknown;
  selected_option_id: string;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  wrong_at: string;
  times_wrong: number;
  tag_slugs: string[];
  reviewed_at: string | null;
};

export type QuizTextResolvers = {
  optionText: (value: unknown) => { id: string; text: string; content?: unknown }[];
  localizedExplanation: (value: unknown, language: ExplanationLanguage) => string;
  rationaleForOption: (
    value: unknown,
    optionId: string,
    language: ExplanationLanguage,
    legacyValue?: unknown,
  ) => string;
};

export function planGrantsMistakeQuiz(features: unknown): boolean {
  if (!features || typeof features !== "object" || Array.isArray(features)) return false;
  const record = features as Record<string, unknown>;
  if (record.mistake_quiz === true) return true;
  if (record.mistake_quiz === false) return false;
  return record.demo_only === true && record.full_mistake_notebook === true;
}

export function buildMistakeQuizItems(
  mistakes: MistakeNotebookRow[],
  language: ExplanationLanguage,
  imagesByQuestion: Map<string, { url: string; media_type: string }[]>,
  tagLabels: Map<string, string>,
  resolvers: QuizTextResolvers,
): MistakeQuizItem[] {
  return mistakes.map((item) => {
    const options = resolvers.optionText(item.options);
    return {
      questionId: item.question_id,
      level: item.level,
      sectionCode: item.test_section_code,
      itemTypeCode: item.item_type_code,
      tagLabels: (item.tag_slugs ?? []).map((slug) => tagLabels.get(slug) ?? slug),
      prompt: item.prompt,
      options,
      correctOptionId: item.correct_option_id,
      explanation: resolvers.localizedExplanation(item.explanation, language),
      rationales: Object.fromEntries(
        options.map((option) => [
          option.id,
          resolvers.rationaleForOption(item.distractor_rationales, option.id, language, item.explanation),
        ]),
      ),
      timesWrong: Number(item.times_wrong ?? 1),
      images: imagesByQuestion.get(item.question_id) ?? [],
    };
  });
}

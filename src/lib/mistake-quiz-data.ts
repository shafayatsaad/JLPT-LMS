import type { SupabaseClient } from "@supabase/supabase-js";
import type { JlptLevel } from "@/lib/jlpt-format";
import {
  buildMistakeQuizItems,
  planGrantsMistakeQuiz,
  type MistakeNotebookRow,
  type MistakeQuizItem,
} from "@/lib/mistake-quiz-helpers";
import { localizedExplanation, optionText, rationaleForOption, type ExplanationLanguage } from "@/lib/question-review";
import { getBrowserStorageUrl } from "@/lib/supabase/storage-url";

export type { MistakeNotebookRow, MistakeQuizItem };
export { buildMistakeQuizItems, planGrantsMistakeQuiz };

type AttemptReviewRow = {
  question_id: string;
  level: JlptLevel;
  test_section_code: string;
  item_type_code: string;
  prompt: unknown;
  options: unknown;
  selected_option_id: string | null;
  correct_option_id: string;
  explanation: unknown;
  distractor_rationales: unknown;
  assets?: { storage_path: string; media_type: string; purpose: string }[];
};

export async function getEntitledMistakeQuizLevels(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<JlptLevel>> {
  const nowIso = new Date().toISOString();
  const { data: entitlements, error: entitlementError } = await supabase
    .from("user_entitlements")
    .select("plan_id,target_level")
    .eq("user_id", userId)
    .eq("status", "active")
    .lte("starts_at", nowIso)
    .gt("ends_at", nowIso)
    .limit(50);
  if (entitlementError || !entitlements?.length) return new Set();
  const planIds = Array.from(new Set(entitlements.map((row) => row.plan_id)));
  const { data: plans, error: planError } = await supabase
    .from("plans")
    .select("id,features")
    .in("id", planIds);
  if (planError || !plans?.length) return new Set();
  const featuresByPlan = new Map(plans.map((plan) => [plan.id, plan.features]));
  const unlocked = new Set<JlptLevel>();
  for (const row of entitlements) {
    const level = row.target_level as JlptLevel | null;
    if (!level) continue;
    if (planGrantsMistakeQuiz(featuresByPlan.get(row.plan_id))) {
      unlocked.add(level);
    }
  }
  return unlocked;
}

export async function hasMistakeQuizPremium(
  supabase: SupabaseClient,
  userId: string,
  level?: JlptLevel | null,
): Promise<boolean> {
  const levels = await getEntitledMistakeQuizLevels(supabase, userId);
  return level ? levels.has(level) : levels.size > 0;
}

async function signAssetUrls(
  supabase: SupabaseClient,
  rows: { question_id: string; storage_path: string; media_type: string }[],
) {
  const imagesByQuestion = new Map<string, { url: string; media_type: string }[]>();
  await Promise.all(
    rows.map(async (image) => {
      const { data: signed } = await supabase.storage.from("jlpt-question-assets").createSignedUrl(image.storage_path, 1800);
      const url = getBrowserStorageUrl(signed?.signedUrl);
      if (url) {
        imagesByQuestion.set(image.question_id, [
          ...(imagesByQuestion.get(image.question_id) ?? []),
          { url, media_type: image.media_type },
        ]);
      }
    }),
  );
  return imagesByQuestion;
}

export async function loadMistakeQuizItems(
  supabase: SupabaseClient,
  options: {
    userId?: string;
    level?: JlptLevel | null;
    allowedLevels?: Set<JlptLevel> | null;
    tagSlug?: string | null;
    itemTypeCode?: string | null;
    from?: string | null;
    to?: string | null;
    timezone: string;
    reviewed?: boolean | null;
    language: ExplanationLanguage;
    limit?: number;
    includeUnanswered?: boolean;
  },
): Promise<{ items: MistakeQuizItem[]; error: boolean }> {
  const maxItems = options.limit ?? 200;
  const { data, error } = await supabase.rpc("get_my_mistake_notebook", {
    p_level: options.level ?? null,
    p_tag_slug: options.tagSlug ?? null,
    p_item_type_code: options.itemTypeCode ?? null,
    p_from: options.from ?? null,
    p_to: options.to ?? null,
    p_timezone: options.timezone,
    p_reviewed: options.reviewed === undefined ? null : options.reviewed,
    p_limit: maxItems,
  });
  if (error) return { items: [], error: true };

  const mistakes = ((data ?? []) as MistakeNotebookRow[]).filter(
    (row) => !options.allowedLevels || options.allowedLevels.has(row.level),
  );
  const questionIds = mistakes.map((item) => item.question_id);
  const tagSlugs = Array.from(new Set(mistakes.flatMap((item) => item.tag_slugs ?? [])));

  const [{ data: imageRows }, tagResult] = await Promise.all([
    questionIds.length
      ? supabase.rpc("get_my_mistake_images", { p_question_ids: questionIds })
      : Promise.resolve({ data: [], error: null }),
    tagSlugs.length
      ? supabase.from("tags").select("slug,label").in("slug", tagSlugs)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const imagesByQuestion = await signAssetUrls(
    supabase,
    (imageRows ?? []) as { question_id: string; storage_path: string; media_type: string }[],
  );
  const tagLabels = new Map((tagResult.data ?? []).map((tag) => [tag.slug, tag.label]));
  const items = buildMistakeQuizItems(mistakes, options.language, imagesByQuestion, tagLabels, {
    optionText,
    localizedExplanation,
    rationaleForOption,
  });

  if (!options.includeUnanswered || !options.userId || options.reviewed !== null) {
    return { items, error: false };
  }

  let attemptsQuery = supabase
    .from("exam_attempts")
    .select("id")
    .eq("user_id", options.userId)
    .in("status", ["submitted", "expired"])
    .order("submitted_at", { ascending: false })
    .limit(20);
  if (options.level) attemptsQuery = attemptsQuery.eq("level", options.level);

  const { data: attempts } = await attemptsQuery;
  if (!attempts?.length) return { items, error: false };

  const seenQuestionIds = new Set(items.map((item) => item.questionId));
  const reviewResults = await Promise.all(
    attempts.map((attempt) => supabase.rpc("get_attempt_review", { p_attempt_id: attempt.id })),
  );

  const unansweredRows: AttemptReviewRow[] = [];
  for (const result of reviewResults) {
    for (const row of (result.data ?? []) as AttemptReviewRow[]) {
      if (options.allowedLevels && !options.allowedLevels.has(row.level)) continue;
      if (seenQuestionIds.has(row.question_id)) continue;
      if (row.selected_option_id === row.correct_option_id) continue;
      seenQuestionIds.add(row.question_id);
      unansweredRows.push(row);
    }
  }

  if (!unansweredRows.length) return { items, error: false };

  const unansweredAssetRows = unansweredRows.flatMap((row) =>
    (row.assets ?? [])
      .filter((asset) => asset.media_type.startsWith("image/"))
      .map((asset) => ({ question_id: row.question_id, storage_path: asset.storage_path, media_type: asset.media_type })),
  );
  const unansweredImages = unansweredAssetRows.length
    ? await signAssetUrls(supabase, unansweredAssetRows)
    : new Map<string, { url: string; media_type: string }[]>();

  for (const row of unansweredRows) {
    if (items.length >= maxItems) break;
    const parsedOptions = optionText(row.options);
    items.push({
      questionId: row.question_id,
      level: row.level,
      sectionCode: row.test_section_code,
      itemTypeCode: row.item_type_code,
      tagLabels: [],
      prompt: row.prompt,
      options: parsedOptions,
      correctOptionId: row.correct_option_id,
      explanation: localizedExplanation(row.explanation, options.language),
      rationales: Object.fromEntries(
        parsedOptions.map((option) => [
          option.id,
          rationaleForOption(row.distractor_rationales, option.id, options.language, row.explanation),
        ]),
      ),
      timesWrong: row.selected_option_id ? 1 : 0,
      images: unansweredImages.get(row.question_id) ?? [],
    });
  }

  return { items, error: false };
}

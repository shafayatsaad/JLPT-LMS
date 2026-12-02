import type { SupabaseClient } from "@supabase/supabase-js";
import type { JlptLevel } from "@/lib/jlpt-format";
import {
  buildMistakeQuizItems,
  planGrantsMistakeQuiz,
  type MistakeNotebookRow,
  type MistakeQuizItem,
} from "@/lib/mistake-quiz-helpers";
import type { ExplanationLanguage } from "@/lib/question-review";
import { localizedExplanation, optionText, rationaleForOption } from "@/lib/question-review";
import { getBrowserStorageUrl } from "@/lib/supabase/storage-url";

export type { MistakeNotebookRow, MistakeQuizItem };
export { buildMistakeQuizItems, planGrantsMistakeQuiz };

export async function hasMistakeQuizPremium(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const { data: entitlements, error: entitlementError } = await supabase
    .from("user_entitlements")
    .select("plan_id")
    .eq("user_id", userId)
    .eq("status", "active")
    .lte("starts_at", nowIso)
    .gt("ends_at", nowIso)
    .limit(20);
  if (entitlementError || !entitlements?.length) return false;
  const planIds = entitlements.map((row) => row.plan_id);
  const { data: plans, error: planError } = await supabase
    .from("plans")
    .select("features")
    .in("id", planIds);
  if (planError || !plans?.length) return false;
  return plans.some((plan) => planGrantsMistakeQuiz(plan.features));
}

export async function loadMistakeQuizItems(
  supabase: SupabaseClient,
  options: {
    level?: JlptLevel | null;
    tagSlug?: string | null;
    itemTypeCode?: string | null;
    from?: string | null;
    to?: string | null;
    timezone: string;
    reviewed?: boolean | null;
    language: ExplanationLanguage;
    limit?: number;
  },
): Promise<{ items: MistakeQuizItem[]; error: boolean }> {
  const { data, error } = await supabase.rpc("get_my_mistake_notebook", {
    p_level: options.level ?? null,
    p_tag_slug: options.tagSlug ?? null,
    p_item_type_code: options.itemTypeCode ?? null,
    p_from: options.from ?? null,
    p_to: options.to ?? null,
    p_timezone: options.timezone,
    p_reviewed: options.reviewed === undefined ? null : options.reviewed,
    p_limit: options.limit ?? 200,
  });
  if (error) return { items: [], error: true };
  const mistakes = (data ?? []) as MistakeNotebookRow[];
  if (!mistakes.length) return { items: [], error: false };

  const questionIds = mistakes.map((item) => item.question_id);
  const tagSlugs = Array.from(new Set(mistakes.flatMap((item) => item.tag_slugs ?? [])));
  const [{ data: imageRows }, tagResult] = await Promise.all([
    supabase.rpc("get_my_mistake_images", { p_question_ids: questionIds }),
    tagSlugs.length
      ? supabase.from("tags").select("slug,label").in("slug", tagSlugs)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const imagesByQuestion = new Map<string, { url: string; media_type: string }[]>();
  await Promise.all(
    ((imageRows ?? []) as { question_id: string; storage_path: string; media_type: string }[]).map(async (image) => {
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

  const tagLabels = new Map((tagResult.data ?? []).map((tag) => [tag.slug, tag.label]));
  return {
    items: buildMistakeQuizItems(mistakes, options.language, imagesByQuestion, tagLabels, {
      optionText,
      localizedExplanation,
      rationaleForOption,
    }),
    error: false,
  };
}
